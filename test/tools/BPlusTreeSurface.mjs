// @zakkster/lite-logn -- BPlusTree surface checks READS, ITER, INF, CONTRACT (ADR 0024; A-R1..A-R7, A-T5,
// A-T6, A-T8, A-E2, A-E8). Each check is a function of a module object ({ BPlusTree } and, for CONTRACT only,
// { Scapegoat }) that throws an Error named 'CheckFault' on a fault and returns its counters. Expected values
// come from a sorted array + Map kept here or from constants of the spec; only CONTRACT compares with
// Scapegoat. Deterministic: seeded mulberry32, no clock, no Math.random. A revert shows as a thrown fault.
// The counters that need leaf shapes are read from the columns of D-BP2 and are null without them.
// READS poisons its extreme trees and needs those columns.

import vm from 'node:vm';
import { poison } from './BPlusTreePoison.mjs';

class CheckFault extends Error {}
CheckFault.prototype.name = 'CheckFault';

const fail = (check, msg) => { throw new CheckFault(check + ': ' + msg); };
const show = (v) => (Object.is(v, -0) ? '-0' : Array.isArray(v) ? '[' + v.join(',') + ']' : String(v));
const same = (a, b) => (Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
    : Object.is(a, b));
const eq = (check, got, want, what) => {
    if (!same(got, want)) fail(check, what + ': got ' + show(got) + ', want ' + show(want));
};

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return (t ^ (t >>> 14)) >>> 0;
    };
}

// walk an iterator, bounded so that a broken walk ends as a wrong answer
function drain(check, it, max) {
    const out = [];
    for (;;) {
        const r = it.next();
        if (r.done) return out;
        out.push(r.value);
        if (out.length > max) fail(check, 'rangeIter yields more than ' + max + ' keys');
    }
}

// Leaf chain from _firstLeaf along _lNext: [{ row, len, first }], or null without the columns.
function chain(t) {
    if (!t._lLen || !t._lNext || !t._lKey) return null;
    const out = [];
    let row = t._firstLeaf;
    for (let i = 0; i < t._lLen.length && row >= 0; i++) {
        out.push({ row, len: t._lLen[row], first: t._lKey[row * 16] });
        row = t._lNext[row];
    }
    return out;
}
const lens = (t) => { const c = chain(t); return c === null ? null : c.map((x) => x.len); };

// --- fixtures: value = 2 * key ---------------------------------------------------------------------------
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
function t30(C, cap = 64) {
    const t = new C(cap);
    for (const k of span(1, 30)) t.set(k, 2 * k);
    return t;
}
function e18(C, cap = 64) {
    const t = new C(cap);
    for (const k of span(2, 18)) t.set(k, 2 * k);
    t.set(1, 2);
    return t;
}
function gap(C) {
    const t = t30(C);
    for (let k = 16; k >= 2; k--) t.delete(k);
    return t;
}
// Keys 0..n-1 in rising order leave full leaves and inner rows of 8 children: height 2 from 257 keys on,
// height 3 from 2,177, height 4 from 17,537.
function rising(C, n) {
    const t = new C(n);
    for (let k = 0; k < n; k++) t.set(k, 2 * k);
    return t;
}
const KEYS = { E18: span(1, 18), T30: span(1, 30), GAP: [1, ...span(17, 30)] };

// --- reference map ---------------------------------------------------------------------------------------
class Ref {
    constructor() { this.k = []; this.m = new Map(); }
    lower(x) {
        let lo = 0, hi = this.k.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (this.k[mid] < x) lo = mid + 1; else hi = mid; }
        return lo;
    }
    upper(x) { const i = this.lower(x); return this.k[i] === x ? i + 1 : i; }
    set(k, v) { if (!this.m.has(k)) this.k.splice(this.lower(k), 0, k); this.m.set(k, v); }
    delete(k) {
        if (!this.m.delete(k)) return false;
        this.k.splice(this.lower(k), 1);
        return true;
    }
}

// --- READS ----------------------------------------------------------------------------------------------
function readsFixtures(B) {
    const C = 'READS';
    const q = (t, name, m, arg, want) => eq(C, t[m](arg), want, name + ' ' + m + '(' + show(arg) + ')');
    const rng = (t, name, lo, hi, want) => eq(C, drain(C, t.rangeIter(lo, hi), 100), want,
        name + ' rangeIter(' + show(lo) + ', ' + show(hi) + ')');

    let t = e18(B);
    q(t, 'E18', 'successor', 1, 2); q(t, 'E18', 'predecessor', 2, 1); q(t, 'E18', 'successor', 17, 18);
    q(t, 'E18', 'predecessor', 18, 17); q(t, 'E18', 'successor', 18, undefined);
    q(t, 'E18', 'predecessor', 1, undefined); q(t, 'E18', 'rank', 2, 1); q(t, 'E18', 'rank', 18, 17);
    q(t, 'E18', 'rank', 99, 18); q(t, 'E18', 'select', 0, 1); q(t, 'E18', 'select', 17, 18);
    for (const k of [18, 2 ** 31, 1e300]) q(t, 'E18', 'select', k, undefined);
    rng(t, 'E18', 1.5, 2.5, [2]); rng(t, 'E18', 17.5, Infinity, [18]);

    t = gap(B);
    q(t, 'GAP', 'successor', 1, 17); q(t, 'GAP', 'successor', 2, 17); q(t, 'GAP', 'predecessor', 17, 1);
    q(t, 'GAP', 'predecessor', 16.5, 1); q(t, 'GAP', 'has', 16, false); q(t, 'GAP', 'rank', 17, 1);
    q(t, 'GAP', 'select', 1, 17); q(t, 'GAP', 'select', 14, 30); q(t, 'GAP', 'select', 15, undefined);
    rng(t, 'GAP', 1, 17, [1, 17]); rng(t, 'GAP', 2, 16, []);

    t = t30(B);
    q(t, 'T30', 'has', 5.5, false); q(t, 'T30', 'successor', 5, 6);
    eq(C, t.delete(16), true, 'T30 delete(16)');
    q(t, 'T30', 'predecessor', 17, 15);
    // the last key of the last leaf: its number stays in the slot just past the new length
    t = t30(B);
    eq(C, t.delete(30), true, 'T30 delete(30)');
    q(t, 'T30-30', 'has', 30, false); q(t, 'T30-30', 'get', 30, undefined);
    q(t, 'T30-30', 'successor', 29, undefined); q(t, 'T30-30', 'select', 29, undefined);

    // A-R2: the first leaf is freed
    t = e18(B);
    eq(C, t.delete(1), true, 'E18 delete(1)');
    q(t, 'E18-1', 'predecessor', 2, undefined); q(t, 'E18-1', 'successor', -5, 2); q(t, 'E18-1', 'rank', 2, 0);
    q(t, 'E18-1', 'select', 0, 2);
    rng(t, 'E18-1', -Infinity, Infinity, span(2, 18));
    const seen = [];
    t.forEach((k) => { if (seen.length < 100) seen.push(k); });
    eq(C, seen, span(2, 18), 'E18-1 forEach keys');
}

// A-T5: all lo <= hi, lo < Infinity, over keys, midpoints and both infinities
function readsPairs(B) {
    const C = 'READS';
    let pairs = 0;
    for (const [name, make] of [['E18', e18], ['GAP', gap], ['T30', t30]]) {
        const t = make(B), keys = KEYS[name];
        const pts = [-Infinity, Infinity, ...keys];
        for (let i = 1; i < keys.length; i++) pts.push((keys[i - 1] + keys[i]) / 2);
        pts.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        for (let i = 0; i < pts.length; i++) {
            for (let j = i; j < pts.length; j++) {
                const lo = pts[i], hi = pts[j];
                if (lo === Infinity) continue;
                eq(C, drain(C, t.rangeIter(lo, hi), 100), keys.filter((k) => k >= lo && k <= hi),
                    name + ' rangeIter(' + lo + ', ' + hi + ')');
                pairs++;
            }
        }
    }
    return pairs;
}

// A-R6
function readsForEach(B) {
    const C = 'READS';
    let t = e18(B), calls = [];
    t.forEach((k, v, tree) => {
        eq(C, tree === t, true, 'forEach third argument is the tree');
        if (calls.length < 100) calls.push(k + ':' + v);
    });
    eq(C, calls, span(1, 18).map((k) => k + ':' + 2 * k), 'E18 forEach (k, v)');
    let n = 0;
    t.forEach((k, v) => { if (++n > 100) fail(C, 'forEach does not end'); t.set(k, v + 1); });
    eq(C, t.get(3), 7, 'get(3) after overwriting inside forEach');
    eq(C, new B(64).forEach(null), undefined, 'forEach(null) on an empty tree');
    let threw = null;
    try { t.forEach(null); } catch (e) { threw = e; }
    eq(C, threw instanceof TypeError, true, 'forEach(null) on E18 throws TypeError');
    t = t30(B);
    calls = [];
    t.forEach((k) => {
        if (calls.length > 100) fail(C, 'forEach does not end');
        calls.push(k);
        if (k === 5) t.delete(5);
    });
    eq(C, calls.length, 29, 'T30 forEach calls while deleting key 5');
    eq(C, calls.filter((k) => k === 16).length, 1, 'T30 forEach passes of 16');
    // each call overwrites the NEXT key, across the leaf end too: the walk has to pass the new value
    t = t30(B);
    calls = [];
    t.forEach((k, v) => {
        if (calls.length > 100) fail(C, 'forEach does not end');
        calls.push(k + ':' + v);
        if (k < 30) t.set(k + 1, -k);
    });
    eq(C, calls, span(1, 30).map((k) => k + ':' + (k === 1 ? 2 : 1 - k)), 'T30 forEach while overwriting the next key');
}

// every read on one tree with four node levels
function readsTall(B) {
    const C = 'READS', n = 17600, t = rising(B, n), ref = new Ref();
    ref.k = span(0, n - 1);
    ref.m = new Map(ref.k.map((k) => [k, 2 * k]));
    eq(C, t._height, 4, 'height of the tree of ' + n + ' keys');
    let questions = 0;
    const q = (m, arg, want) => {
        eq(C, t[m](arg), want, 'height 4 ' + m + '(' + arg + ')');
        questions++;
    };
    q('select', n, undefined);
    for (let i = n - 1; i >= 0; i -= 97) {
        q('select', i, ref.k[i]);
        for (const x of [i, i + 0.5]) {
            q('get', x, ref.m.get(x)); q('has', x, ref.m.has(x)); q('rank', x, ref.lower(x));
            q('successor', x, ref.k[ref.upper(x)]); q('predecessor', x, ref.k[ref.lower(x) - 1]);
            eq(C, drain(C, t.rangeIter(x, x + 2), 9), ref.k.slice(ref.lower(x), ref.upper(x + 2)),
                'height 4 rangeIter(' + x + ', ' + (x + 2) + ')');
            questions++;
        }
    }
    return { height: t._height, questions };
}

// A-R3 (+ A-T5 predecessor crossing): differential against Ref
function readsDifferential(B) {
    const C = 'READS';
    const count = { get: 0, has: 0, rank: 0, select: 0, successor: 0, predecessor: 0, rangeIter: 0 };
    const out = { questions: 0, per: count, leaf: null, heightAt5000: 0 };
    const prevLens = new Set();
    let firstThin = 0, lastThin = 0, shaped = false;

    for (const cap of [10, 17, 100, 5000]) {
        const rKey = mulberry32(0x51A7 + cap), rOp = mulberry32(0x0B5E + cap);
        const t = new B(cap), ref = new Ref();
        let stamp = 0, layout = null, step = 0;
        const fresh = () => {
            let k;
            do k = (rKey() % 0x1000000) / 8 + 0.0625; while (ref.m.has(k));
            return k;
        };
        const put = (k) => {
            if (!ref.m.has(k) && ref.k.length === cap) return;
            const v = ++stamp;
            t.set(k, v);
            ref.set(k, v);
        };
        const del = (k) => eq(C, t.delete(k), ref.delete(k), 'cap ' + cap + ' delete(' + k + ')');
        const append = () => put(ref.k.length ? ref.k[ref.k.length - 1] + 1.25 : 0.5);
        const prepend = () => put(ref.k.length ? ref.k[0] - 1.25 : 0.5);
        const atRandom = () => { if (ref.k.length) del(ref.k[rOp() % ref.k.length]); };
        const front = () => { if (ref.k.length) del(ref.k[0]); };

        const point = () => {
            const n = ref.k.length, r = rKey() % 8;
            if (n === 0 || r === 0) return (rKey() % 0x1000000) / 8;
            if (r === 1) return ref.k[0] - (rKey() % 3);
            if (r === 2) return ref.k[n - 1] + (rKey() % 3);
            const i = rKey() % n;
            if (r === 3 && i + 1 < n) return (ref.k[i] + ref.k[i + 1]) / 2;
            return ref.k[i];
        };
        const at = () => 'cap ' + cap + ' step ' + step + ' size ' + ref.k.length + ' ';
        const tally = (name) => {
            count[name]++;
            out.questions++;
            if (layout !== null && layout.length > 0) {
                const a = layout[0].len, z = layout[layout.length - 1].len;
                if (a >= 1 && a <= 7) firstThin++;
                if (z >= 1 && z <= 7) lastThin++;
            }
        };
        const predAt = (x) => {
            tally('predecessor');
            eq(C, t.predecessor(x), ref.k[ref.lower(x) - 1], at() + 'predecessor(' + x + ')');
        };
        const ask = () => {
            const x = point(), n = ref.k.length;
            switch (rOp() % 7) {
                case 0: tally('get'); eq(C, t.get(x), ref.m.get(x), at() + 'get(' + x + ')'); break;
                case 1: tally('has'); eq(C, t.has(x), ref.m.has(x), at() + 'has(' + x + ')'); break;
                case 2: tally('rank'); eq(C, t.rank(x), ref.lower(x), at() + 'rank(' + x + ')'); break;
                case 3: {
                    const k = (rKey() % (n + 4)) - 2;
                    tally('select'); eq(C, t.select(k), ref.k[k], at() + 'select(' + k + ')');
                    break;
                }
                case 4:
                    tally('successor');
                    eq(C, t.successor(x), ref.k[ref.upper(x)], at() + 'successor(' + x + ')');
                    break;
                case 5: predAt(x); break;
                default: {
                    const i = ref.lower(x), j = Math.min(n - 1, i + (rKey() % 40));
                    const hi = j >= 0 && ref.k[j] >= x ? ref.k[j] : x;
                    const want = ref.k.slice(ref.lower(x), ref.upper(hi));
                    tally('rangeIter');
                    eq(C, drain(C, t.rangeIter(x, hi), want.length + 4), want,
                        at() + 'rangeIter(' + x + ', ' + hi + ')');
                }
            }
        };
        const sweep = () => {
            eq(C, t.size, ref.k.length, at() + 'size');
            eq(C, drain(C, t.rangeIter(-Infinity, Infinity), cap + 4), ref.k, at() + 'full rangeIter');
            const seen = [];
            t.forEach((k, v) => { if (seen.length <= cap) seen.push(k + ':' + v); });
            eq(C, seen, ref.k.map((k) => k + ':' + ref.m.get(k)), at() + 'forEach');
        };
        const run = (steps, write, asks) => {
            for (let i = 0; i < steps; i++) {
                write();
                step++;
                layout = chain(t);
                if (layout !== null) shaped = true;
                for (let a = 0; a < asks; a++) ask();
                if (layout !== null && layout.length > 1) {
                    // the key that opens leaf j always sends predecessor into leaf j - 1
                    for (const j of [1, 1 + (rOp() % (layout.length - 1))]) {
                        prevLens.add(layout[j - 1].len);
                        predAt(layout[j].first);
                    }
                }
                if (step % 997 === 0) sweep();
                if (cap === 5000 && t._height > out.heightAt5000) out.heightAt5000 = t._height;
            }
        };
        const mixed = () => {
            const r = rOp() % 10;
            if (r < 3) put(fresh());
            else if (r === 3) append();
            else if (r === 4) prepend();
            else if (r < 8) atRandom();
            else if (r === 8) front();
            else if (ref.k.length) put(ref.k[rOp() % ref.k.length]);
        };

        for (let i = 0; i < 4; i++) ask();                                       // empty tree
        run(cap, append, cap < 5000 ? 8 : 1);                                    // rising fill
        sweep();
        run(Math.min(cap, 1500), front, cap < 100 ? 16 : 3);                     // shave the first leaf
        run(Math.min(cap, 1500), append, cap < 100 ? 16 : 2);
        run(Math.min(cap * 3, 1500), prepend, 2);
        sweep();
        run(cap < 100 ? 1500 : 3000, mixed, cap < 100 ? 3 : 2);
        run(Math.min(cap, 2000), atRandom, 2);
        sweep();
        run(cap, () => put(fresh()), 1);                                         // random fill
        run(Math.min(cap, 1200), front, 2);
        sweep();
        while (ref.k.length) front();
        sweep();
    }
    if (shaped) out.leaf = { firstThin, lastThin, prevLens: [...prevLens].sort((a, b) => a - b) };
    return out;
}

// --- extreme keys: the ends of the doubles, subnormals, keys one bit apart, both zeros --------------------
const MAX = Number.MAX_VALUE, MIN = Number.MIN_VALUE, EPS = Number.EPSILON;
const F64 = new Float64Array(1), I64 = new BigInt64Array(F64.buffer);
/** The double n places above 0 (below for n < 0): the ones at n and n + 1 have no double between them. */
export function nth(n) {
    I64[0] = n < 0n ? -n : n;
    return n < 0n ? -F64[0] : F64[0];
}
export function placeOf(x) {
    F64[0] = Math.abs(x);
    return x < 0 ? -I64[0] : I64[0];
}
const above = (x) => nth(placeOf(x) + 1n), below = (x) => nth(placeOf(x) - 1n);
const POINTS = [-MAX, MAX, -MIN, -0, 0, MIN, 1, 1 + EPS, 1 - EPS / 2, -1];
const VALUES = [MAX, -MAX, MIN, -MIN, 2 ** -1022, -(2 ** -1022 - MIN), -0, 0, 1 + EPS, 1 - EPS / 2, 2 ** 53 - 1,
    -(2 ** 31)];

// n keys: runs of neighbours at -MAX, around -1, 0 (as `zero`) and 1, and up to MAX
function extremeKeys(n, zero) {
    const m = Math.floor(n / 5), half = BigInt(m >> 1), top = placeOf(MAX), one = placeOf(1), out = [];
    for (const [from, count] of [[-top, m], [-one - half, m], [-half, m], [one - half, m],
        [top - BigInt(n - 4 * m) + 1n, n - 4 * m]]) {
        for (let i = 0; i < count; i++) out.push(nth(from + BigInt(i)));
    }
    return out.map((k) => (k === 0 ? zero : k));
}

function readsExtreme(B) {
    const C = 'READS', out = { trees: 0, questions: 0, separators: 0, heights: [] };
    const seps = new Set();                       // every number that was a separator; -0 and 0 are told apart
    const put = (t, ref, k) => {
        const v = VALUES[(ref.k.length * 7 + 3) % VALUES.length];
        t.set(k, v);
        ref.set(k, v);
    };
    const drop = (t, ref, k) => {
        eq(C, t.delete(k), ref.delete(k), 'extreme delete(' + show(k) + ')');
        eq(C, t.delete(k), false, 'extreme second delete(' + show(k) + ')');
    };
    const ask = (t, ref, stride, what) => {
        const n = ref.k.length;
        const q = (m, arg, want) => {
            eq(C, t[m](arg), want, what + ' ' + m + '(' + show(arg) + ')');
            out.questions++;
        };
        const points = POINTS.slice();
        for (let i = 0; i < n; i += stride) {
            const k = ref.k[i];
            points.push(k);
            if (k !== -MAX) points.push(below(k));
            if (k !== MAX) points.push(above(k));
        }
        for (const x of points) {
            const at = ref.lower(x), up = ref.upper(x);
            q('get', x, ref.m.get(x)); q('has', x, ref.m.has(x)); q('rank', x, at);
            q('successor', x, ref.k[up]); q('predecessor', x, ref.k[at - 1]);
            if (up < n) q('select', up, ref.k[up]);
            const hi = ref.k[Math.min(n - 1, at + 20)];
            if (hi >= x) {
                eq(C, drain(C, t.rangeIter(x, hi), 40), ref.k.slice(at, ref.upper(hi)), what + ' rangeIter(' + show(x) +
                    ', ' + show(hi) + ')');
            }
            if (up <= 20) {
                eq(C, drain(C, t.rangeIter(-Infinity, x), 40), ref.k.slice(0, up), what + ' up to ' + show(x));
            }
            if (n - at <= 20) eq(C, drain(C, t.rangeIter(x, Infinity), 40), ref.k.slice(at), what + ' from ' + show(x));
        }
        eq(C, drain(C, t.rangeIter(-Infinity, Infinity), n + 4), ref.k, what + ' all keys');
        const keys = [], values = [];
        t.forEach((k, v) => { if (keys.length <= n) { keys.push(k); values.push(v); } });
        eq(C, keys, ref.k, what + ' forEach keys');
        eq(C, values, ref.k.map((k) => ref.m.get(k)), what + ' forEach values');
        const visit = (row, h) => {
            if (h === 0) return;
            for (let i = 0; i < t._nKeys[row]; i++) seps.add(show(t._nSep[row * 16 + i]));
            for (let i = 0; i <= t._nKeys[row]; i++) visit(t._nChild[row * 16 + i], h - 1);
        };
        visit(t._root, t._height);
    };
    const spoil = (t) => {
        try { poison(t); } catch (e) { fail(C, 'a tree of extreme keys: ' + e.message); }
    };
    // one tree: fill, thin out to a third or less (leaves share and fuse), fill again; poisoned on the way
    const play = (t, order, stride, what) => {
        const ref = new Ref();
        for (const k of order) put(t, ref, k);
        spoil(t);
        ask(t, ref, stride, what + ' filled');
        // the named keys first, while the tree still has its full height
        const gone = ref.k.filter((k) => POINTS.includes(k)).concat(ref.k.filter((k, i) =>
            !POINTS.includes(k) && (i % 3 !== 0 || (i >> 4) % 3 === 1)));
        for (const k of gone) drop(t, ref, k);
        spoil(t);
        ask(t, ref, stride, what + ' thinned');
        for (const k of gone) put(t, ref, k);
        ask(t, ref, stride, what + ' filled again');
        out.trees++;
    };
    const rnd = mulberry32(0xE57);
    const mix = (a) => {
        for (let i = a.length - 1; i > 0; i--) {
            const j = rnd() % (i + 1), x = a[i];
            a[i] = a[j];
            a[j] = x;
        }
        return a;
    };
    for (const [height, n, stride] of [[0, 15, 1], [1, 80, 1], [2, 400, 3], [3, 3000, 41]]) {
        for (const first of [-0, 0]) {
            const t = new B(n), what = 'height ' + height + (Object.is(first, 0) ? ' 0 first' : ' -0 first');
            play(t, mix(extremeKeys(n, first)), stride, what);
            eq(C, t._height, height, what + ': _height');
            out.heights.push(t._height);
            // the same tree after a clear, poisoned, with the other zero, in rising or falling order
            t.clear();
            spoil(t);
            for (const x of [-MAX, -0, 0, MIN, MAX]) {
                eq(C, [t.has(x), t.get(x), t.rank(x), t.successor(x), t.predecessor(x), t.delete(x)],
                    [false, undefined, 0, undefined, undefined, false], what + ' cleared, asked for ' + show(x));
            }
            const keys = extremeKeys(n, -first);
            play(t, Object.is(first, 0) ? keys : keys.reverse(), stride, what + ' cleared');
            // the zero stored first stays, the other one only changes its value
            const zero = t.select(t.rank(0)), size = t.size;
            t.set(-zero, 4);
            eq(C, [t.select(t.rank(0)), t.get(zero), t.size], [zero, 4, size], what + ' set(' + show(-zero) + ')');
        }
    }
    // rising and falling fills that start at each place of a leaf: every key in turn opens one and is a separator
    for (let s = 0; s < 16; s++) {
        const t = new B(80);
        play(t, extremeKeys(80, -0).slice(s), 1, 'rising from ' + s);
        t.clear();
        spoil(t);
        play(t, extremeKeys(80, 0).slice(0, 80 - s).reverse(), 1, 'falling from ' + s);
    }
    for (const x of [above(-MAX), -1, -MIN, -0, 0, MIN, 1, 1 + EPS, below(MAX), MAX]) {
        if (!seps.has(show(x))) fail(C, show(x) + ' was never a separator');
    }
    if (seps.has(show(-MAX))) fail(C, '-MAX_VALUE is a separator, but no key lies below it');
    out.separators = seps.size;
    return out;
}

/** A-R1, A-R2, A-R3, A-R6, A-T5, and the same reads on extreme keys. */
export function READS(mod) {
    const B = mod.BPlusTree;
    readsFixtures(B);
    const pairs = readsPairs(B);
    readsForEach(B);
    const tall = readsTall(B);
    const extreme = readsExtreme(B);
    return { pairs, tall, extreme, ...readsDifferential(B) };
}

// --- ITER -----------------------------------------------------------------------------------------------
const MUTATED = '[lite-logn] BPlusTree mutated during iteration';

function mustThrowThenDone(it, what) {
    const C = 'ITER';
    let err = null, res;
    try { res = it.next(); } catch (e) { err = e; }
    if (err === null) fail(C, what + ': next() did not throw, got ' + show(res.value) + ' done=' + res.done);
    eq(C, err.constructor === Error, true, what + ': plain Error, got ' + err.constructor.name);
    eq(C, err.message, MUTATED, what + ': message');
    eq(C, it.next().done, true, what + ': next() after the throw is done');
}

function advance(it, upto, what) {
    for (let i = 0; i < 100; i++) {
        const r = it.next();
        if (r.done) fail('ITER', what + ': ended before key ' + upto);
        if (r.value === upto) return;
    }
    fail('ITER', what + ': never reaches key ' + upto);
}

const WRITES = {
    set: (t) => t.set(2, 0),
    delete: (t) => t.delete(1),
    clear: (t) => t.clear(),
};

// each kind of write: build, the write, leaf lengths before and after (D-BP5, D-BP7; derived by hand)
const KINDS = [
    ['new key', t30, (t) => t.set(20.5, 1), [16, 14], [16, 15]],
    ['overwrite', t30, (t) => t.set(5, 99), [16, 14], [16, 14]],
    ['append', (C) => t30(C).set(31, 62).set(32, 64), (t) => t.set(33, 66), [16, 16], [16, 16, 1]],
    ['prepend', t30, (t) => t.set(0, 0), [16, 14], [1, 16, 14]],
    ['inner split', e18, (t) => t.set(9.5, 19), [1, 16, 1], [1, 8, 9, 1]],
    ['fast delete', t30, (t) => t.delete(20), [16, 14], [16, 13]],
    ['share', (C) => {
        const t = t30(C);
        for (let k = 30; k >= 25; k--) t.delete(k);
        return t;
    }, (t) => t.delete(24), [16, 8], [11, 12]],
    ['fuse', (C) => {
        const t = t30(C);
        for (let k = 1; k <= 8; k++) t.delete(k);
        for (let k = 30; k >= 25; k--) t.delete(k);
        return t;
    }, (t) => t.delete(24), [8, 8], [15]],
    ['first leaf freed', gap, (t) => t.delete(1), [1, 14], [14]],
    ['clear', t30, (t) => t.clear(), [16, 14], [0]],
];

/** A-R5, A-T6. */
export function ITER(mod) {
    const C = 'ITER', B = mod.BPlusTree;
    const all = (t) => t.rangeIter(-Infinity, Infinity);
    const out = { cells: 0, positions: 0, wraps: 0, kinds: 0, shapes: {}, quiet: 0 };

    // a write between the call and the first next() is allowed
    let t = e18(B), it = all(t);
    t.delete(1);
    eq(C, drain(C, it, 40), span(2, 18), 'write before the first next()');
    for (const [name, write] of Object.entries(WRITES)) {
        t = e18(B); it = all(t);
        write(t);
        const got = drain(C, it, 40);
        eq(C, got, name === 'set' ? span(1, 18) : name === 'delete' ? span(2, 18) : [], name + ' before next()');
    }
    // later writes, also after the last key
    for (const after of [1, 17, 18]) {
        for (const [name, write] of Object.entries(WRITES)) {
            const what = name + ' after key ' + after;
            t = e18(B); it = all(t);
            advance(it, after, what);
            write(t);
            mustThrowThenDone(it, what);
            out.cells++;
        }
    }
    // the stamp is an int32: each kind of write steps it from 2147483647 to -2147483648, also a change
    for (const [name, make, write] of KINDS) {
        const what = name + ' at the int32 wrap';
        t = make(B);
        t._version = 0x7fffffff;
        it = all(t);
        eq(C, it.next().done, false, what + ': first next()');
        write(t);
        eq(C, t._version, -2147483648, what + ': _version');
        mustThrowThenDone(it, what);
        out.wraps++;
    }
    // a write after each key of E18 and of T30; with a finite hi it comes after the last key in range, which
    // lies below hi or equals it
    for (const [name, make] of [['E18', e18], ['T30', t30]]) {
        const keys = KEYS[name];
        for (let i = 0; i < keys.length; i++) {
            for (const hi of [Infinity, keys[i] + 0.5, keys[i]]) {
                const what = name + ' hi ' + hi + ' write after key ' + keys[i];
                t = make(B); it = t.rangeIter(-Infinity, hi);
                advance(it, keys[i], what);
                if (i % 3 === 0) t.set(keys[i], -1);
                else if (i % 3 === 1) t.set(100 + i, 1);
                else eq(C, t.delete(keys[i]), true, what + ': delete');
                mustThrowThenDone(it, what);
                out.positions++;
            }
        }
    }
    for (const [name, make, write, before, after] of KINDS) {
        t = make(B);
        const b = lens(t);
        it = all(t);
        eq(C, it.next().done, false, name + ': first next()');
        write(t);
        mustThrowThenDone(it, name);
        const a = lens(t);
        out.shapes[name] = b === null ? null : { before: b, after: a, wantBefore: before, wantAfter: after };
        out.kinds++;
    }
    // absent deletes, refused sets, a full tree and every read leave the walk alone
    for (const [name, make] of [['E18', (X) => e18(X, 18)], ['T30', (X) => t30(X, 30)], ['GAP', gap]]) {
        t = make(B); it = all(t);
        const keys = KEYS[name], seen = [];
        for (;;) {
            const r = it.next();
            if (r.done) break;
            seen.push(r.value);
            if (seen.length > 40) fail(C, name + ': walk does not end');
            eq(C, t.delete(1000.5), false, name + ' absent delete');
            eq(C, t.delete(5.5), false, name + ' absent delete');
            const refused = [[NaN, 1], [1, NaN], ['1', 1], [Infinity, 1]];
            if (t.size === t.capacity) refused.push([999, 1]);
            for (const [k, v] of refused) {
                let threw = false;
                try { t.set(k, v); } catch (e) { threw = true; }
                eq(C, threw, true, name + ' set(' + show(k) + ', ' + show(v) + ') is refused');
                out.quiet++;
            }
            t.get(17); t.has(17); t.rank(17); t.select(0); t.successor(17); t.predecessor(17);
            let n = 0;
            t.forEach(() => { n++; });
            eq(C, n, keys.length, name + ' forEach between two next()');
            eq(C, drain(C, all(t), 40), keys, name + ' second rangeIter');
        }
        eq(C, seen, keys, name + ' walk with refusals and reads between');
        t.set(1, 0);
        eq(C, it.next().done, true, name + ' an ended walk stays ended');
    }
    return out;
}

// --- INF ------------------------------------------------------------------------------------------------
/** A-R4: run inside a vm time limit, so that a search that never stops is a fault and not a stuck process. */
export function INF(mod, { limitMs = 10000 } = {}) {
    const C = 'INF', B = mod.BPlusTree;
    let cases = 0;
    const body = () => {
        const t = t30(B);
        for (const [height, tree] of [[1, t], [2, rising(B, 300)], [3, rising(B, 2200)]]) {
            eq(C, tree._height, height, 'height of the tree of ' + tree.size + ' keys');
            for (const b of [Infinity, -Infinity]) {
                const it = tree.rangeIter(b, b), what = 'height ' + height + ' rangeIter(' + b + ', ' + b + ')';
                eq(C, drain(C, it, 40), [], what);
                eq(C, it.next().done, true, what + ' stays done');
                cases++;
            }
        }
        let err = null;
        try { t.rangeIter(Infinity, 5); } catch (e) { err = e; }
        eq(C, err !== null && err.name === 'RangeError', true, 'rangeIter(Infinity, 5) throws RangeError at the call');
        eq(C, err.message.startsWith('[lite-logn] BPlusTree '), true, 'rangeIter(Infinity, 5) text: ' + err.message);
        cases++;
    };
    try {
        vm.runInNewContext('body()', { body }, { timeout: limitMs });
    } catch (e) {
        if (e && e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') fail(C, 'no end within ' + limitMs + ' ms');
        throw e;
    }
    return { cases };
}

// --- CONTRACT -------------------------------------------------------------------------------------------
const bad = () => [NaN, Infinity, -Infinity, '5', null, undefined, 1n, Symbol()];

function outcome(t, call) {
    try {
        const v = call(t);
        if (v === t) return { ok: 'THIS' };
        return { ok: typeof v + ' ' + show(v) };
    } catch (e) {
        return { type: e && e.constructor ? e.constructor.name : typeof e, msg: String(e && e.message) };
    }
}

// every own field: typed arrays by content, the rest by identity; returns the changed places
function snapshot(t) {
    const s = new Map();
    for (const k of Object.keys(t)) s.set(k, ArrayBuffer.isView(t[k]) ? t[k].slice() : t[k]);
    return s;
}
function changed(t, s) {
    const out = [];
    for (const k of Object.keys(t)) {
        const a = s.get(k), b = t[k];
        if (ArrayBuffer.isView(b)) {
            if (!ArrayBuffer.isView(a) || a.length !== b.length) out.push(k);
            else for (let i = 0; i < b.length; i++) if (!Object.is(a[i], b[i])) out.push(k + '[' + i + ']');
        } else if (!Object.is(a, b)) out.push(k);
    }
    return out;
}

function publicNames(C) {
    const names = new Set();
    for (let p = C.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        for (const n of Object.getOwnPropertyNames(p)) if (!n.startsWith('_')) names.add(n);
    }
    return [...names].sort();
}

/** A-T8 with A-E2, A-E8, A-R7. */
export function CONTRACT(mod) {
    const C = 'CONTRACT', B = mod.BPlusTree, S = mod.Scapegoat;
    let probes = 0, differences = 0;
    const diffs = [];
    let b = new B(64), s = new S(64);
    // the same call on both; Scapegoat's text with the class name swapped is the expected text
    const probe = (what, call, typeOnly = false) => {
        const x = outcome(b, call), y = outcome(s, call);
        probes++;
        if (y.msg !== undefined) y.msg = y.msg.split('Scapegoat').join('BPlusTree');
        if (x.ok !== y.ok || x.type !== y.type || (!typeOnly && x.msg !== y.msg)) {
            differences++;
            diffs.push(what + ': BPlusTree ' + JSON.stringify(x) + ', Scapegoat ' + JSON.stringify(y));
        }
        return x;
    };
    const flush = () => { if (differences) fail(C, differences + ' differences; first: ' + diffs[0]); };
    const exact = (what, got, type, msg) => {
        eq(C, got.type, type, what + ' error type');
        eq(C, got.msg, msg, what + ' text');
    };
    const range = (lo, hi) => (t) => [...t.rangeIter(lo, hi)];
    // the last two tell the order of the tests: lo before hi, and both types before lo > hi
    const badBounds = [];
    for (const v of [NaN, '1', null, undefined, 1n, Symbol()]) badBounds.push([v, 5], [1, v]);
    badBounds.push(['x', NaN], ['5', 1]);
    const pairs = (t) => {
        const out = [];
        t.forEach((k, v, tree) => out.push(k + ':' + v + ':' + (tree === t)));
        return out;
    };

    // A-E2: texts are constants of the spec; no array buffer is taken
    const before = process.memoryUsage().arrayBuffers;
    for (const v of [0, -1, 1.5, NaN, '8', null, 2 ** 26]) {
        const got = outcome(null, () => new B(v));
        probes++;
        exact('new BPlusTree(' + show(v) + ')', got, 'RangeError',
            '[lite-logn] BPlusTree capacity must be an integer in [1, 2^26-1], got ' + String(v));
    }
    eq(C, process.memoryUsage().arrayBuffers <= before, true, 'arrayBuffers unchanged by refused capacities');

    eq(C, publicNames(B), publicNames(S).filter((n) => n !== 'alpha'), 'public names on the prototype');

    probe('size empty', (t) => t.size);
    probe('capacity', (t) => t.capacity);
    probe('forEach(null) empty', (t) => t.forEach(null), true);
    probe('forEach empty', pairs);
    probe('get empty', (t) => t.get(1));
    probe('delete empty', (t) => t.delete(1));
    probe('select(0) empty', (t) => t.select(0));
    probe('successor empty', (t) => t.successor(1));
    probe('predecessor empty', (t) => t.predecessor(1));
    probe('rank empty', (t) => t.rank(1));
    probe('range empty', range(-Infinity, Infinity));
    for (const k of [5, 1, 9, 3, 7]) probe('set(' + k + ') insert', (t) => t.set(k, 2 * k));
    probe('set overwrite', (t) => t.set(5, 11));
    probe('forEach', pairs);
    probe('forEach(null) non-empty', (t) => t.forEach(null), true);
    probe('overwrite inside forEach', (t) => t.forEach((k, v) => { t.set(k, v + 1); }));
    probe('forEach after overwrite', pairs);
    probe('get hit', (t) => t.get(5));
    // an overwrite with the SAME value is a write too: it ends a walk
    probe('overwrite with the same value during a walk', (t) => {
        const it = t.rangeIter(-Infinity, Infinity);
        it.next();
        t.set(5, t.get(5));
        return it.next().value;
    });
    probe('get miss', (t) => t.get(6));
    probe('has miss', (t) => t.has(6));
    probe('delete miss', (t) => t.delete(6));
    probe('delete hit', (t) => t.delete(9));
    probe('select -1', (t) => t.select(-1));
    for (const k of [99, 2 ** 31, 1e300]) probe('select(' + k + ') past', (t) => t.select(k));

    // all 64 pairs report the KEY (and set(Infinity, 'x')); a good key with a bad value reports the VALUE
    for (const k of bad()) {
        for (const v of [...bad(), 'x']) {
            const what = 'set(' + show(k) + ', ' + show(v) + ')';
            const got = probe(what, (t) => t.set(k, v));
            exact(what, got, 'TypeError', '[lite-logn] BPlusTree key must be a finite number, got ' + String(k));
        }
    }
    for (const v of bad()) {
        const got = probe('set(1, ' + show(v) + ')', (t) => t.set(1, v));
        exact('set(1, ' + show(v) + ')', got, 'TypeError',
            '[lite-logn] BPlusTree value must be a finite number, got ' + String(v));
    }
    for (const k of bad()) {
        for (const m of ['get', 'has', 'delete', 'rank', 'successor', 'predecessor']) {
            probe(m + '(' + show(k) + ')', (t) => t[m](k));
        }
    }
    for (const k of [1.5, NaN, '1', Infinity]) probe('select(' + show(k) + ')', (t) => t.select(k));
    for (const [lo, hi] of badBounds) {
        probe('rangeIter(' + show(lo) + ', ' + show(hi) + ')', (t) => t.rangeIter(lo, hi));
    }
    probe('rangeIter(5, 1)', (t) => t.rangeIter(5, 1));
    probe('after the refusals', pairs);
    flush();

    // A-E8 exact rows and _version steps
    let t = new B(64);
    const key = '[lite-logn] BPlusTree key must be a finite number, got ';
    const val = '[lite-logn] BPlusTree value must be a finite number, got ';
    exact("set('x', NaN)", outcome(t, (u) => u.set('x', NaN)), 'TypeError', key + 'x');
    exact("set(NaN, 'x')", outcome(t, (u) => u.set(NaN, 'x')), 'TypeError', key + 'NaN');
    exact('set(1, null)', outcome(t, (u) => u.set(1, null)), 'TypeError', val + 'null');
    exact('set(1n, 1)', outcome(t, (u) => u.set(1n, 1)), 'TypeError', key + '1');
    const step = (what, call, want) => {
        const v0 = t._version;
        outcome(t, call);
        eq(C, t._version - v0, want, '_version step of ' + what);
    };
    step('insert', (u) => u.set(1, 1), 1);
    step('overwrite', (u) => u.set(1, 2), 1);
    step('overwrite with the same value', (u) => u.set(1, 2), 1);
    step('get', (u) => u.get(1), 0);
    step('delete miss', (u) => u.delete(2), 0);
    step('reject', (u) => u.set(NaN, 1), 0);
    step('delete hit', (u) => u.delete(1), 1);
    step('clear', (u) => u.clear(), 1);

    // full tree
    b = new B(64); s = new S(64);
    for (let k = 0; k < 64; k++) probe('fill ' + k, (u) => u.set(k + 0.5, k));
    const full = probe('set on a full tree', (u) => u.set(1000, 1));
    exact('set on a full tree', full, 'RangeError', '[lite-logn] BPlusTree full (capacity 64)');
    probe('overwrite on a full tree', (u) => u.set(0.5, 7));
    probe('contents after the full refusal', pairs);
    probe('clear returns the tree', (u) => u.clear());
    probe('size after clear', (u) => u.size);
    probe('contents after clear', pairs);
    probe('set after clear', (u) => u.set(2, 3));
    flush();

    // -0 and 0 are one key; the first one stored stays
    for (const [first, second] of [[-0, 0], [0, -0]]) {
        b = new B(64); s = new S(64);
        const name = 'set(' + show(first) + ', 7), set(' + show(second) + ', 8)';
        probe(name + ' first', (u) => u.set(first, 7));
        probe(name + ' second', (u) => u.set(second, 8));
        eq(C, b.size, 1, name + ' size');
        eq(C, b.select(0), first, name + ' select(0)');
        eq(C, b.get(0), 8, name + ' get(0)');
        probe(name + ' select', (u) => u.select(0));
        flush();
    }

    // A-R7: refusals on T30; only _sF64[0] may differ afterwards
    t = t30(B);
    s = t30(S);
    b = t;
    const snap = snapshot(t);
    let refusals = 0;
    const refuse = (what, call) => {
        const got = probe(what, call);
        eq(C, got.type !== undefined, true, what + ' is refused');
        const d = changed(t, snap).filter((p) => p !== '_sF64[0]');
        eq(C, d, [], what + ' changed');
        refusals++;
    };
    for (const k of [NaN, Infinity, -Infinity, '5', null, undefined, Symbol(), 5n]) {
        for (const m of ['has', 'rank', 'successor', 'predecessor']) refuse('T30 ' + m + '(' + show(k) + ')',
            (u) => u[m](k));
    }
    for (const k of [1.5, NaN, '1', Infinity]) refuse('T30 select(' + show(k) + ')', (u) => u.select(k));
    for (const [lo, hi] of badBounds) {
        refuse('T30 rangeIter(' + show(lo) + ', ' + show(hi) + ')', (u) => u.rangeIter(lo, hi));
    }
    refuse('T30 rangeIter(5, 1)', (u) => u.rangeIter(5, 1));
    flush();
    return { probes, differences, refusals };
}
