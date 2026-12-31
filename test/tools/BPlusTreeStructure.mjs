/**
 * @zakkster/lite-logn -- BPlusTree structure checks ORACLE, SHAPES, WORST, POOLS, CLEAR.
 *
 * Each is check(mod) over a module object (mod.BPlusTree): it throws "<CHECK>: ..." on a fault and returns
 * its counters. Expected values come from ADR 0024, assertions A-E / A-T and the test's own sorted array,
 * never from the class. Deterministic: seeded mulberry32, no clock, no Math.random. A revert or a planted
 * fault shows as a throw from the check named for it (the same functions judge the mutant list).
 * Uses only set, delete, get, clear, size, capacity, rank, select and the columns / scalars of D-BP2.
 *
 * ORACLE runs its streams twice: as they are, then with every slot that must not be read overwritten between the
 * operations (BPlusTreePoison.mjs). Both runs have to count the same events. A last part repeats each delete, so
 * that the number left behind the end of a leaf is asked for.
 */
import { live, poison, poisonScratch, POISONED } from './BPlusTreePoison.mjs';
import { walk } from './BPlusTreeWalk.mjs';

export const SEEDS = [0x1b9a11, 0x2c7d03, 0x3e5f29];
export const ORACLE_CAPACITIES = [1, 2, 15, 16, 17, 18, 19, 27, 31, 35, 123, 300];
export const COLUMNS = ['_lKey', '_lVal', '_lLen', '_lNext', '_lPrev', '_nSep', '_nChild', '_nCnt', '_nKeys'];
export const SCALARS = ['_cap', '_leafCap', '_nodeCap', '_root', '_height', '_size', '_version', '_firstLeaf',
    '_leafBump', '_leafFree', '_nodeBump', '_nodeFree'];

export function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function must(cond, what) {
    if (!cond) throw new Error(what);
}
function same(got, want, what) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a !== b) throw new Error(what + ': got ' + a + ', want ' + b);
}
function named(name, fn) {
    try {
        return fn();
    } catch (e) {
        throw new Error(name + ': ' + (e && e.message ? e.message : String(e)), { cause: e });
    }
}
function thrown(fn) {
    try { fn(); } catch (e) { return e; }
    return null;
}
function range(a, b) {
    const out = [];
    if (a <= b) for (let k = a; k <= b; k++) out.push(k);
    else for (let k = a; k >= b; k--) out.push(k);
    return out;
}
function shuffled(a, rng) {
    for (let i = a.length - 1; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        const x = a[i]; a[i] = a[j]; a[j] = x;
    }
    return a;
}

/** Contents and scalars, for "nothing but scratch changed". */
export function snapshot(t) {
    return { cols: COLUMNS.map((n) => t[n].slice()), scalars: SCALARS.map((n) => t[n]) };
}
export function sameAs(t, snap, what) {
    for (let c = 0; c < COLUMNS.length; c++) {
        const a = t[COLUMNS[c]], b = snap.cols[c];
        for (let i = 0; i < b.length; i++) {
            must(Object.is(a[i], b[i]), what + ': ' + COLUMNS[c] + '[' + i + '] changed');
        }
    }
    for (let i = 0; i < SCALARS.length; i++) {
        must(t[SCALARS[i]] === snap.scalars[i], what + ': ' + SCALARS[i] + ' changed');
    }
}

// the test's own ordered map: an array of [key, value] in rising key order, applied beside the tree
export function lower(e, key) {
    let lo = 0, hi = e.length;
    while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (e[m][0] < key) lo = m + 1;
        else hi = m;
    }
    return lo;
}
function has(e, key) {
    const p = lower(e, key);
    return p < e.length && e[p][0] === key;
}
/** set on both, with the A-E8 version rule (+1 insert and overwrite; +0 and only a RangeError when full). */
export function doSet(t, e, key, value) {
    const p = lower(e, key), hit = p < e.length && e[p][0] === key;
    const v0 = t._version;
    if (!hit && e.length === t.capacity) {
        const err = thrown(() => t.set(key, value));
        must(err instanceof RangeError && err.message === '[lite-logn] BPlusTree full (capacity ' + t.capacity + ')',
            'set on a full tree: ' + (err ? err.message : 'no throw'));
        must(t._version === v0, 'a refused set moved _version');
        return 'full';
    }
    t.set(key, value);
    if (hit) e[p][1] = value;
    else e.splice(p, 0, [key, value]);
    must(t._version === v0 + 1, 'set(' + key + ') moved _version by ' + (t._version - v0));
    return hit ? 'overwrite' : 'insert';
}
export function doDelete(t, e, key) {
    const p = lower(e, key), hit = p < e.length && e[p][0] === key;
    const v0 = t._version;
    const r = t.delete(key);
    must(r === hit, 'delete(' + key + ') returned ' + r);
    if (hit) e.splice(p, 1);
    must(t._version === v0 + (hit ? 1 : 0), 'delete(' + key + ') moved _version by ' + (t._version - v0));
    return hit;
}
export function doClear(t, e) {
    const v0 = t._version;
    t.clear();
    e.length = 0;
    must(t._version === v0 + 1, 'clear moved _version by ' + (t._version - v0));
}

// --- ORACLE (A-T1) -----------------------------------------------------------------------------------
function newCounts() {
    return {
        ops: 0, sets: 0, overwrites: 0, inserts: 0, newBeyond: 0, deletes: 0, frontDeletes: 0, absent: 0, full: 0,
        rejected: 0, clears: 0, append: 0, prepend: 0, innerSplit: 0, share: 0, fuse: 0, firstFreed: 0,
        nodeSplit: 0, nodeShare: 0, nodeFuse: 0, rootUp: 0, rootDown: 0,
        firstLens: new Array(17).fill(0), lastLens: new Array(17).fill(0), levels: {},
    };
}
// name the structural events of one operation from the walks before and after it
function observe(c, before, after, op, key, minBefore, maxBefore) {
    const dl = after.leaves - before.leaves, dh = after.height - before.height;
    if (op === 'set' && dl === 1) {
        const last = after.leaves - 1;
        if (after.ids[0] !== before.ids[0]) c.prepend++;
        else if (after.lens[last] === 1 && before.lens[before.leaves - 1] === 16 && key > maxBefore) c.append++;
        else c.innerSplit++;
    }
    if (op === 'delete') {
        if (dl === -1) {
            if (before.lens[0] === 1 && key === minBefore) c.firstFreed++;
            else c.fuse++;
        } else if (dl === 0) {
            let changed = 0;
            for (let i = 0; i < after.leaves; i++) if (after.lens[i] !== before.lens[i]) changed++;
            if (changed >= 2) c.share++;
        }
    }
    if (op !== 'clear') {
        const nodesByRoot = dh;
        const dn = after.nodes - before.nodes - nodesByRoot;
        if (op === 'set' && dn > 0) c.nodeSplit += dn;
        if (op === 'delete' && dn < 0) c.nodeFuse += -dn;
        if (op === 'delete' && dn === 0 && dh === 0) {
            for (let h = 0; h < after.levels.length; h++) {
                const a = after.levels[h], b = before.levels[h];
                let changed = 0;
                for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++;
                if (a.length === b.length && changed >= 2) c.nodeShare++;
            }
        }
        if (dh > 0) c.rootUp++;
        if (dh < 0) c.rootDown++;
    }
}
function ends(c, w) {
    if (w.leaves >= 2) {
        c.firstLens[w.lens[0]]++;
        c.lastLens[w.lens[w.leaves - 1]]++;
    }
    c.levels[w.height + 1] = (c.levels[w.height + 1] || 0) + 1;
}
function askReads(t, e, rng) {
    const n = e.length;
    const min = n ? e[0][0] : 0, max = n ? e[n - 1][0] : 0;
    const probes = [min - 1, max + 1];
    if (n) {
        const i = (rng() * n) | 0;
        probes.push(e[i][0]);
        probes.push(i + 1 < n ? (e[i][0] + e[i + 1][0]) / 2 : e[i][0] + 0.5);
    }
    for (const k of probes) {
        const got = t.rank(k);
        must(got === lower(e, k), 'rank(' + k + ') is ' + got + ', want ' + lower(e, k));
    }
    for (const i of [0, n - 1, n ? (rng() * n) | 0 : 0, n]) {
        const want = i >= 0 && i < n ? e[i][0] : undefined;
        const got = t.select(i);
        must(got === want, 'select(' + i + ') is ' + got + ', want ' + want);
    }
}
// Poison the scratch after every operation; the columns after every p.every-th and after every clear. The slots
// written and the slots in use must fill each column, and the tree must walk as it did before.
function spoil(ctx, op, w) {
    const { t, e, poison: p } = ctx;
    if (op !== 'clear' && ++p.since < p.every) {
        poisonScratch(t);
        return;
    }
    p.since = 0;
    const wrote = poison(t), used = live(t, w);
    for (const name of POISONED) {
        must(wrote[name] + used[name] === t[name].length, 'poison: ' + name + ' wrote ' + wrote[name] + ' beside ' +
            used[name] + ' in use of ' + t[name].length);
        p.wrote[name] += wrote[name];
    }
    same(walk(t, e), w, 'poison: the walk after it');
    p.times++;
    if (op === 'clear') p.clears++;
}
// after one operation: walk, two gets, reads, counters
function judge(ctx, op, key, before) {
    const { t, e, c } = ctx;
    const after = walk(t, e);
    if (ctx.poison) spoil(ctx, op, after);
    observe(c, before.w, after, op, key, before.min, before.max);
    ends(c, after);
    if (e.length) {
        const [k, v] = e[(ctx.rk() * e.length) | 0];
        must(t.get(k) === v, 'get(' + k + ') is ' + t.get(k) + ', want ' + v);
    }
    if (typeof key === 'number' && Number.isFinite(key)) {
        const want = has(e, key) ? e[lower(e, key)][1] : undefined;
        const v0 = t._version;
        must(t.get(key) === want, 'get(' + key + ') is ' + t.get(key) + ', want ' + want);
        must(t._version === v0, 'get moved _version');
    }
    if (ctx.reads) askReads(t, e, ctx.rk);
    c.ops++;
}
function before(ctx) {
    const e = ctx.e;
    return { w: walk(ctx.t, e), min: e.length ? e[0][0] : NaN, max: e.length ? e[e.length - 1][0] : NaN };
}
function step(ctx, op, key) {
    const { t, e, c } = ctx;
    const b = before(ctx);
    if (op === 'set') {
        const max = e.length ? e[e.length - 1][0] : -Infinity, min = e.length ? e[0][0] : Infinity;
        const beyond = e.length > 0 && (key > max || key < min);
        const r = doSet(t, e, key, ++ctx.value);
        c.sets++;
        if (r === 'overwrite') c.overwrites++;
        if (r === 'insert') { c.inserts++; if (beyond) c.newBeyond++; }
        if (r === 'full') c.full++;
    } else if (op === 'delete') {
        const front = e.length > 0 && key === e[0][0];
        if (doDelete(t, e, key)) { c.deletes++; if (front) c.frontDeletes++; } else c.absent++;
    } else {
        doClear(t, e);
        c.clears++;
    }
    judge(ctx, op, key, b);
}
function rejected(ctx, op, key) {
    const { t, e, c } = ctx;
    const v0 = t._version;
    const err = thrown(() => (op === 'set' ? t.set(key, 1) : t.delete(key)));
    must(err instanceof TypeError, op + '(' + String(key) + ') did not throw a TypeError');
    must(t._version === v0, 'a rejected ' + op + ' moved _version');
    walk(t, e);
    c.rejected++;
}
/** One random stream of `ops` operations (phases that grow and shrink), on a tree that may hold entries. */
export function stream(ctx, ops, seed) {
    const ro = mulberry32(seed), rk = mulberry32(seed ^ 0x5a5a5a5a);
    ctx.rk = mulberry32(seed ^ 0x0f0f0f0f);
    const { t, e } = ctx;
    const cap = t.capacity;
    let grow = true;
    const fresh = () => {
        if (e.length === 0) return rk() * 1000;
        const min = e[0][0], max = e[e.length - 1][0];
        const where = ro();
        if (where < 0.18) return max + 1 + rk() * 3;
        if (where < 0.36) return min - 1 - rk() * 3;
        return min + rk() * (max - min);
    };
    const held = () => e[(rk() * e.length) | 0][0];
    for (let i = 0; i < ops; i++) {
        if (e.length >= cap) grow = false;
        else if (e.length <= cap >> 3) grow = true;
        const u = ro();
        if (u < 0.001) step(ctx, 'clear');
        else if (u < 0.004) rejected(ctx, ro() < 0.5 ? 'set' : 'delete', ro() < 0.5 ? NaN : null);
        else if (ro() < (grow ? 0.82 : 0.25)) {
            if (e.length && ro() < 0.27) step(ctx, 'set', held());
            else step(ctx, 'set', fresh());
        } else {
            const where = ro();
            if (e.length === 0 || where < 0.1) step(ctx, 'delete', rk() * 1000 + 0.125);
            else if (where < 0.5) step(ctx, 'delete', e[0][0]);
            else if (where < 0.65) step(ctx, 'delete', e[e.length - 1][0]);
            else step(ctx, 'delete', held());
        }
    }
}
/** Delete everything: 'front', 'back' or 'random'. */
function drain(ctx, how, rng) {
    const { e } = ctx;
    while (e.length) {
        const i = how === 'front' ? 0 : how === 'back' ? e.length - 1 : (rng() * e.length) | 0;
        step(ctx, 'delete', e[i][0]);
    }
}
/** The three 2,500-key runs of A-T1 and A-T3: fill order, then drain order. */
export function runs2500() {
    const rising = range(0, 2499);
    return [
        { name: 'falling', fill: rising.slice().reverse(), drain: rising.slice().reverse() },
        { name: 'rising', fill: rising, drain: rising },
        {
            name: 'random', fill: shuffled(rising.slice(), mulberry32(SEEDS[0])),
            drain: shuffled(rising.slice(), mulberry32(SEEDS[1])),
        },
    ];
}
// all streams of A-T1; with `spoiled` (an object that takes the poison counters) every tree is poisoned as it goes
function streams(mod, reads, spoiled) {
    const c = newCounts();
    const make = (cap, every) => {
        const t = new mod.BPlusTree(cap);
        if (reads) must(typeof t.rank === 'function' && typeof t.select === 'function', 'rank / select missing');
        const ctx = { t, e: [], c, value: 1000000, reads, rk: mulberry32(SEEDS[2]) };
        if (spoiled) {
            ctx.poison = Object.assign(spoiled, { every, since: 0 });
            spoil(ctx, 'clear', walk(t, ctx.e));
        }
        return ctx;
    };
    for (const cap of ORACLE_CAPACITIES) {
        for (let s = 0; s < SEEDS.length; s++) {
            const ctx = make(cap, [1, 5, 17][s]);
            const seed = SEEDS[s] + cap * 7919;
            named('capacity ' + cap + ' seed ' + seed + ' op ' + c.ops, () => {
                stream(ctx, 2000, seed);
                drain(ctx, ['front', 'back', 'random'][s], mulberry32(seed + 1));
            });
        }
    }
    for (const run of runs2500()) {
        const ctx = make(2500, 3);
        named('2500 keys ' + run.name, () => {
            for (const k of run.fill) step(ctx, 'set', k);
            for (const k of run.drain) step(ctx, 'delete', k);
        });
    }
    return c;
}
// Each key of 0..n-1 deleted, deleted again and put back. The last key of a leaf leaves its number in the slot just
// behind the new end: the second delete must not find it there, and set must insert. No stream deletes or sets a key
// again once it is gone, and poison hides this one: NaN equals nothing.
function twice(mod) {
    let refused = 0;
    for (const n of [1, 16, 17, 64, 300]) {
        const t = new mod.BPlusTree(n), e = [];
        for (let k = 0; k < n; k++) doSet(t, e, k, -k);
        for (let k = 0; k < n; k++) {
            must(doDelete(t, e, k), 'delete(' + k + ') of 0..' + (n - 1));
            must(!doDelete(t, e, k), 'the second delete(' + k + ')');
            must(t.get(k) === undefined, 'get(' + k + ') after its delete is ' + t.get(k));
            walk(t, e);
            must(doSet(t, e, k, k) === 'insert', 'set(' + k + ') after its delete');
            walk(t, e);
            refused++;
        }
    }
    return refused;
}
export function oracle(mod, { reads = true } = {}) {
    return named('ORACLE', () => {
        const c = streams(mod, reads, null);
        const p = { times: 0, clears: 0, wrote: Object.fromEntries(POISONED.map((name) => [name, 0])) };
        const again = named('poisoned', () => streams(mod, reads, p));
        same(again, c, 'the poisoned streams count other events');
        c.poison = { times: p.times, clears: p.clears, wrote: p.wrote };
        c.twice = named('twice', () => twice(mod));
        return c;
    });
}

// --- SHAPES (A-E3, A-E4, A-E5, A-E7, A-T2, two repair cases of D-BP5) --------------------------------
function tree(mod, cap) {
    return { t: new mod.BPlusTree(cap), e: [], value: 0 };
}
function put(s, ...keys) {
    for (const k of keys) doSet(s.t, s.e, k, ++s.value);
    return s;
}
function cut(s, ...keys) {
    for (const k of keys) doDelete(s.t, s.e, k);
    return s;
}
function shape(s, lens, what) {
    same(walk(s.t, s.e).lens, lens, what);
}
function full(n, len) {
    return new Array(n).fill(len);
}
export function shapes(mod) {
    return named('SHAPES', () => {
        let n = 0;
        const is = (s, lens, what) => { shape(s, lens, what); n++; };
        // A-E3
        let s = tree(mod, 19);
        put(s, ...range(0, 15)); is(s, [16], 'A-E3 0..15');
        put(s, 16); is(s, [16, 1], 'A-E3 append 16');
        put(s, -1); is(s, [1, 16, 1], 'A-E3 prepend -1');
        put(s, 7.5); is(s, [1, 8, 9, 1], 'A-E3 7.5');
        const inner = put(tree(mod, 19), ...range(0, 16), -1, 2.5);
        is(inner, [1, 8, 9, 1], 'D-BP5 2.5, the new key in the left half');
        const snap = snapshot(s.t);
        must(doSet(s.t, s.e, 100, 1) === 'full', 'A-E3 set(100, 1) was taken');
        sameAs(s.t, snap, 'A-E3 refused set');
        put(s, 3); is(s, [1, 8, 9, 1], 'A-E3 overwrite when full');
        // A-E4
        s = put(tree(mod, 64), ...range(0, 63));
        is(s, full(4, 16), 'A-E4 fill');
        cut(s, ...range(0, 14)); is(s, [1, 16, 16, 16], 'A-E4 delete 0..14');
        cut(s, 15); is(s, [16, 16, 16], 'A-E4 delete 15');
        must(s.t._lPrev[s.t._firstLeaf] === -1, 'A-E4 new first leaf has _lPrev ' + s.t._lPrev[s.t._firstLeaf]);
        // A-E5
        s = put(tree(mod, 64), ...range(0, 63));
        cut(s, ...range(16, 23), ...range(32, 39), ...range(0, 6), 24);
        is(s, [8, 8, 8, 16], 'A-E5 share at 16');
        s = put(tree(mod, 64), ...range(0, 63));
        cut(s, ...range(16, 23), ...range(32, 39), ...range(0, 7), 24);
        is(s, [15, 8, 16], 'A-E5 fuse at 15');
        // A-E7
        const rising = [...full(62, 16), 8];
        s = put(tree(mod, 1000), ...range(0, 999));
        is(s, rising, 'A-E7 rising'); must(s.t._height === 2, 'A-E7 rising _height ' + s.t._height);
        s = put(tree(mod, 1000), ...range(999, 0));
        is(s, [8, ...full(62, 16)], 'A-E7 falling'); must(s.t._height === 2, 'A-E7 falling _height ' + s.t._height);
        doClear(s.t, s.e);
        put(s, ...range(0, 999)); is(s, rising, 'A-E7 rising after clear');
        s = put(tree(mod, 1000), ...range(0, 255));
        must(s.t._height === 1, 'A-E7 256 keys: _height ' + s.t._height);
        put(s, 256); must(s.t._height === 2, 'A-E7 257 keys: _height ' + s.t._height);
        // A-T2: one leaf beyond a full one, drained from the front
        s = put(tree(mod, 19), ...range(0, 16));
        is(s, [16, 1], 'A-T2 0..16');
        cut(s, ...range(0, 14)); is(s, [1, 1], 'A-T2 delete 0..14');
        cut(s, 15); is(s, [1], 'A-T2 delete 15'); must(s.t._height === 0, 'A-T2 _height after 15');
        cut(s, 16); is(s, [0], 'A-T2 delete 16'); must(s.t.size === 0, 'A-T2 size after 16');
        // A-T2: an inner leaf never stays below 8
        s = put(tree(mod, 64), ...range(0, 16), -1, -2);
        is(s, [2, 16, 1], 'A-T2 -1, -2');
        cut(s, ...range(8, 15)); is(s, [2, 8, 1], 'A-T2 delete 8..15');
        cut(s, 7); is(s, [9, 1], 'A-T2 delete 7');
        s = put(tree(mod, 64), ...range(0, 63));
        cut(s, ...range(16, 23), ...range(32, 39), ...range(0, 10), 24);
        is(s, [5, 15, 16], 'A-T2 the right neighbour is fuller');
        // A-T2: node split, a new tree for each place
        for (let j = 0; j <= 15; j++) {
            s = tree(mod, 300);
            put(s, ...range(0, 255).map((i) => i * 10));
            must(walk(s.t, s.e).height === 1, 'A-T2 256 keys height');
            put(s, 160 * j + 55);
            const w = walk(s.t, s.e);
            must(w.height === 2, 'A-T2 j=' + j + ' height ' + w.height);
            same(w.children, [8, 9], 'A-T2 j=' + j + ' children per lower node');
            n++;
        }
        // A-T2 one level up: the root over 16 lower nodes splits at each place j, 7 included. One new key in each of
        // the 8 leaves of node j makes 16 children; 8 more in one of the halves split a leaf again, node j and the root
        for (let j = 0; j <= 15; j++) {
            s = put(tree(mod, 2400), ...range(0, 2175).map((i) => i * 64));
            let w = walk(s.t, s.e);
            same(w.levels, [[...full(15, 8), 16], [16]], 'A-T2 2176 keys children');
            for (let i = 0; w.height === 2 && i < 16; i++) {
                put(s, (128 * j + 7 + (i < 8 ? 16 * i : 0)) * 64 + 1 + i);
                w = walk(s.t, s.e);
            }
            must(w.height === 3, 'A-T2 root place ' + j + ' height ' + w.height);
            same(w.levels[1], [8, 9], 'A-T2 root place ' + j + ' children per upper node');
            n++;
        }
        // A-T2: node repair takes the fuller neighbour
        s = put(tree(mod, 1000), ...range(0, 432));
        same(walk(s.t, s.e).children, [8, 8, 12], 'A-T2 0..432 children');
        cut(s, ...range(144, 176));
        same(walk(s.t, s.e).children, [8, 9, 10], 'A-T2 delete 144..176 children');
        n += 2;
        // D-BP5 one level up, counts by its text. 3,201 rising keys fill 201 leaves: 25 lower nodes under 3 upper ones
        // of 8, 8 and 9 (full nodes split into 8 and 9). The cuts at b bring the first two leaves of the lower node
        // that starts at key b to 7 and 8: they fuse, that node is left with 7 children beside one of 8, they fuse too,
        // and the upper node loses a child. The middle one then has 7. Its right neighbour with 9 is fuller than 8, and
        // 7 + 9 = 16 is shared; between 8 and 8, a tie, the left one is taken, and 8 + 7 = 15 is fused
        const upper = (...from) => {
            const r = put(tree(mod, 3300), ...range(0, 3200));
            same(walk(r.t, r.e).levels[1], [8, 8, 9], 'D-BP5 0..3200 children per upper node');
            for (const b of from) cut(r, ...range(b + 16, b + 23), ...range(b + 8, b + 15), b + 7);
            n++;
            return walk(r.t, r.e).levels[1];
        };
        same(upper(1024), [8, 8, 8], 'D-BP5 upper node, the right neighbour is fuller');
        same(upper(2048, 1024), [15, 8], 'D-BP5 upper node tie');
        // D-BP5, a leaf share of an odd total: 8 - 1 and its left neighbour (16 beside 16, a tie) hold 23, and the
        // right one gets the extra entry
        s = put(tree(mod, 64), ...range(0, 63));
        cut(s, ...range(16, 24));
        shape(s, [11, 12, 16, 16], 'D-BP5 odd share');
        // D-BP5, a node between two equally full ones takes the left one. 25 leaves are 8 + 8 + 9 children; the
        // last leaf goes from 1 to 8 (share of 16) and is fused at 15: 8 + 8 + 8. Then the two first leaves of the
        // middle node (keys 128..159) go down to 8 each and fuse at 15: 7 children beside 8 and 8, fused left.
        s = put(tree(mod, 1000), ...range(0, 384));
        same(walk(s.t, s.e).children, [8, 8, 9], 'D-BP5 0..384 children');
        cut(s, 384, 383);
        same(walk(s.t, s.e).children, [8, 8, 8], 'D-BP5 delete 384, 383 children');
        cut(s, ...range(144, 151), ...range(136, 143));
        same(walk(s.t, s.e).children, [8, 8, 8], 'D-BP5 two leaves of 8, children');
        cut(s, 135);
        same(walk(s.t, s.e).children, [15, 8], 'D-BP5 node tie, children');
        return { shapes: n, repairs: 2 };
    });
}

// --- WORST (A-E6, A-T3) ------------------------------------------------------------------------------
function newMeter(t, lowered) {
    const prev = COLUMNS.map((name) => t[name].slice());
    return {
        t, lowered, prev,
        max: { insert: {}, prepend: {}, delete: {}, front: {} },
    };
}
function sync(m) {
    for (let c = 0; c < COLUMNS.length; c++) m.prev[c].set(m.t[COLUMNS[c]]);
}
// rows whose content differs from the copy; the copy is brought up to date
function changedRows(m) {
    const t = m.t, p = m.prev;
    const lKey = t._lKey, lVal = t._lVal, lLen = t._lLen, lNext = t._lNext, lPrev = t._lPrev;
    const nSep = t._nSep, nChild = t._nChild, nCnt = t._nCnt, nKeys = t._nKeys;
    const [pKey, pVal, pLen, pNext, pPrev, pSep, pChild, pCnt, pKeys] = p;
    let rows = 0;
    for (let r = 0, n = lLen.length; r < n; r++) {
        let d = lLen[r] !== pLen[r] || lNext[r] !== pNext[r] || lPrev[r] !== pPrev[r];
        for (let i = r * 16, e = i + 16; i < e; i++) {
            if (lKey[i] !== pKey[i] || lVal[i] !== pVal[i]) { d = true; pKey[i] = lKey[i]; pVal[i] = lVal[i]; }
        }
        if (d) { rows++; pLen[r] = lLen[r]; pNext[r] = lNext[r]; pPrev[r] = lPrev[r]; }
    }
    for (let r = 0, n = nKeys.length; r < n; r++) {
        let d = nKeys[r] !== pKeys[r];
        for (let i = r * 16, e = i + 16; i < e; i++) {
            if (nSep[i] !== pSep[i] || nChild[i] !== pChild[i] || nCnt[i] !== pCnt[i]) {
                d = true; pSep[i] = nSep[i]; pChild[i] = nChild[i]; pCnt[i] = nCnt[i];
            }
        }
        if (d) { rows++; pKeys[r] = nKeys[r]; }
    }
    return rows;
}
// run one operation and hold its row count against the bound for the real height
function metered(m, op, fn) {
    const t = m.t;
    const L = t._height + 1, first = t._firstLeaf, size = t.size;
    fn();
    const rows = changedRows(m);
    if (op === 'set' && t.size === size) {
        must(rows <= 1, 'overwrite bound: ' + rows + ' rows');
        return rows;
    }
    if (op === 'delete' && t.size === size) {
        must(rows === 0, 'absent delete changed ' + rows + ' rows');
        return rows;
    }
    const moved = t._firstLeaf !== first;
    let kind, limit;
    if (op === 'set') {
        kind = moved ? 'prepend' : 'insert';
        limit = moved ? 2 * L + 1 : 2 * L + 2;
    } else if (L === 1) {
        kind = 'delete';
        limit = 1;
    } else {
        kind = moved ? 'front' : 'delete';
        limit = moved ? 2 * L - 1 : 2 * L;
    }
    // the lowered controls bite from two levels up, so they fail on a real cascade and not on a lone leaf
    if (m.lowered === kind && L >= 2) limit--;
    must(rows <= limit, kind + ' bound: ' + rows + ' rows, limit ' + limit + ' at L = ' + L);
    if (!(m.max[kind][L] >= rows)) m.max[kind][L] = rows;
    return rows;
}
export function worst(mod, { lower: lowered } = {}) {
    return named('WORST', () => {
        const T = mod.BPlusTree;
        const exact = [];
        // A-E6 and A-T3: one operation, its exact row count and whether the height rose or fell
        const one = (label, t, op, key, want, dh) => {
            const m = newMeter(t, lowered);
            const h0 = t._height;
            const rows = metered(m, op, () => (op === 'set' ? t.set(key, 1) : t.delete(key)));
            must(rows === want, label + ': ' + rows + ' rows, want ' + want);
            if (dh !== undefined) must(t._height - h0 === dh, label + ': _height moved by ' + (t._height - h0));
            exact.push(label);
        };
        const fill = (cap, keys) => {
            const t = new T(cap);
            for (const k of keys) t.set(k, k);
            return t;
        };
        one('A-E6 set(0.5)', fill(300, range(0, 255)), 'set', 0.5, 6);
        one('A-E6 set(-1)', fill(300, range(0, 255)), 'set', -1, 5);
        let t = fill(64, range(0, 63));
        for (const k of [...range(16, 23), ...range(32, 39), ...range(0, 7)]) t.delete(k);
        one('A-E5 fuse', t, 'delete', 24, 4);
        t = fill(64, range(0, 63));
        for (const k of [...range(16, 23), ...range(32, 39), ...range(0, 6)]) t.delete(k);
        one('A-E5 share', t, 'delete', 24, 3);
        t = fill(64, range(0, 63));
        for (const k of range(0, 14)) t.delete(k);
        one('A-E4 last delete', t, 'delete', 15, 3);
        one('inner split L=3', fill(3000, range(0, 2175)), 'set', 2150.5, 8, 1);
        one('inner split L=4', fill(25000, range(0, 17535)), 'set', 17510.5, 10, 1);
        one('append L=3', fill(3000, range(0, 2175)), 'set', 2176, 7, 1);
        one('append L=4', fill(25000, range(0, 17535)), 'set', 17536, 9, 1);
        one('prepend L=3', fill(3000, range(30000, 30000 - 2415)), 'set', 30000 - 2416, 7, 1);
        one('prepend L=4', fill(25000, range(30000, 30000 - 21855)), 'set', 30000 - 21856, 9, 1);
        // A-T3: the first leaf freed, deleting from the front
        for (const [cap, top, steps] of [
            [300, 256, [[15, 5, 0], [31, 5, -1]]],
            [3000, 2176, [[15, 7, 0], [143, 7, -1]]],
        ]) {
            t = fill(cap, range(0, top));
            let k = 0;
            for (const [key, want, dh] of steps) {
                while (k < key) t.delete(k++);
                one('first leaf freed 0..' + top + ' key ' + key, t, 'delete', k++, want, dh);
            }
        }
        // A-T3: always the smallest key of the second leaf
        t = fill(3000, range(0, 2176));
        let m = newMeter(t, lowered);
        while (t._lNext[t._firstLeaf] !== -1) {
            const k = t._lKey[t._lNext[t._firstLeaf] * 16];
            metered(m, 'delete', () => must(t.delete(k) === true, 'delete of the second leaf smallest key'));
        }
        const second = Object.assign({}, m.max.delete, m.max.front);
        for (const L of Object.keys(second)) second[L] = Math.max(m.max.delete[L] || 0, m.max.front[L] || 0);
        same([second[4], second[3], second[2]], [8, 6, 4], 'second-leaf maxima at L = 4, 3, 2 (exactly 2L)');
        // A-T3: every operation of the 2,500-key runs
        let ops = 0;
        const seen = { insert: {}, prepend: {}, delete: {}, front: {} };
        for (const run of runs2500()) {
            t = new T(2500);
            m = newMeter(t, lowered);
            sync(m);
            for (const k of run.fill) { metered(m, 'set', () => t.set(k, 1)); ops++; }
            for (const k of run.drain) { metered(m, 'delete', () => t.delete(k)); ops++; }
            for (const kind of Object.keys(seen)) {
                for (const L of Object.keys(m.max[kind])) {
                    seen[kind][L] = Math.max(seen[kind][L] || 0, m.max[kind][L]);
                }
            }
        }
        return { ops, exact: exact.length, max: seen };
    });
}

// --- POOLS (A-E1, A-T4) ------------------------------------------------------------------------------
export const POOL_TABLE = [
    [1, 1, 0], [16, 1, 0], [17, 2, 1], [18, 3, 1], [19, 4, 1], [27, 5, 1], [31, 5, 1], [35, 6, 1], [123, 17, 3],
    [203, 27, 4], [253, 33, 5], [259, 34, 5], [1000, 126, 16], [100000, 12501, 1785], [1000000, 125001, 17856],
];
/** P(C): keys 1..16, 1e9, -1e9, 17, 18, .. up to C keys. */
export function patternP(c) {
    const head = [...range(1, 16), 1e9, -1e9];
    return c <= head.length ? head.slice(0, c) : head.concat(range(17, c - 2));
}
// bumps against the reserved pools (or a planted smaller leaf limit)
function within(t, leafLimit, peak) {
    const leaves = leafLimit ? leafLimit(t.capacity) : t._lLen.length;
    must(t._leafBump <= leaves, 'leaf pool runs out: bump ' + t._leafBump + ' of ' + leaves + ' at C = ' + t.capacity);
    must(t._nodeBump <= t._nKeys.length, 'node pool runs out: bump ' + t._nodeBump + ' of ' + t._nKeys.length +
        ' at C = ' + t.capacity);
    if (t._leafBump > peak.leaf) peak.leaf = t._leafBump;
}
// Grow both ends, thin the edge and inner leaves and the lower nodes, split inside, repeat.
function attack(T, c, rounds, every, leafLimit, stats) {
    const t = new T(c), e = [];
    const peak = { leaf: 0 };
    let value = 0, ops = 0, low = 0, high = 1;
    const check = () => {
        within(t, leafLimit, peak);
        if (++ops % every === 0) walk(t, e);
    };
    const add = (k) => { doSet(t, e, k, ++value); check(); };
    const del = (k) => { doDelete(t, e, k); check(); };
    const keysOf = (r) => Array.from(t._lKey.slice(r * 16, r * 16 + t._lLen[r]));
    for (let round = 0; round < rounds; round++) {
        // both ends
        if (e.length) { low = Math.floor(e[0][0] / 1024) - 1; high = Math.floor(e[e.length - 1][0] / 1024) + 1; }
        for (let flip = 0; e.length < c; flip++) add((flip & 1 ? low-- : high++) * 1024);
        walk(t, e);
        // the first leaf down to one entry (lazy front delete)
        while (e.length > 1 && t._lLen[t._firstLeaf] > 1 && t._lNext[t._firstLeaf] !== -1) del(e[0][0]);
        // inner leaves down to 8 entries
        let w = walk(t, e);
        for (const r of w.ids.slice(1, -1)) {
            const keys = keysOf(r);
            for (let i = keys.length - 1; i >= 8 && t._lLen[r] > 8; i--) del(keys[i]);
        }
        // the lower nodes down to 8 children: take one entry from a leaf of 8 until it fuses
        for (let guard = 0; guard < 4 * c && t._height > 1; guard++) {
            w = walk(t, e);
            let j = 0, target = -1;
            for (const kids of w.levels[0]) {
                if (kids > 8) {
                    for (let i = j + 1; i < j + kids - 1 && target < 0; i++) if (w.lens[i] <= 8) target = w.ids[i];
                }
                j += kids;
                if (target >= 0) break;
            }
            if (target < 0) break;
            del(t._lKey[target * 16]);
        }
        walk(t, e);
        // split inside: midpoints in front of an inner leaf's entries until the tree is full
        for (let n = 1; e.length < c; n++) {
            w = walk(t, e);
            if (w.leaves < 3) break;
            const ids = w.ids;
            const r = ids[1 + ((n * 7) % (ids.length - 2))];
            const keys = keysOf(r);
            let added = 0;
            for (let i = 0; i + 1 < keys.length && e.length < c && added < 9; i++) {
                const mid = (keys[i] + keys[i + 1]) / 2;
                if (mid > keys[i] && mid < keys[i + 1] && !has(e, mid)) { add(mid); added++; }
            }
            if (added === 0) break;
            stats.inner += added;
        }
        walk(t, e);
    }
    stats.ops += ops;
    return peak.leaf;
}
/** Peak leaf bump of P(C); throws when a pool (or `leafLimit`) is passed. */
export function peakLeaves(mod, c, leafLimit) {
    return named('POOLS', () => {
        const t = new mod.BPlusTree(c), e = [];
        const peak = { leaf: 0 };
        let value = 0;
        for (const k of patternP(c)) {
            doSet(t, e, k, ++value);
            within(t, leafLimit, peak);
        }
        const w = walk(t, e);
        must(peak.leaf === t._lLen.length, 'P(' + c + ') used ' + peak.leaf + ' of ' + t._lLen.length + ' leaves');
        if (c === 123) {
            same([t._leafBump, w.leaves, t._nodeBump, w.nodes], [17, 17, 3, 3], 'P(123) leaves and nodes');
        }
        return peak.leaf;
    });
}
export function pools(mod, { leafLimit } = {}) {
    return named('POOLS', () => {
        const T = mod.BPlusTree;
        for (const [c, leaves, nodes] of POOL_TABLE) {
            const t = new T(c);
            same([t._lLen.length, t._nKeys.length], [leaves, nodes], 'reserved [leaves, nodes] at ' + c);
        }
        for (let c = 1; c <= 400; c++) peakLeaves(mod, c, leafLimit);
        const stats = { capacities: 0, ops: 0, inner: 0, patterns: 400 };
        for (let c = 1; c <= 400; c++) {
            attack(T, c, 3, 1, leafLimit, stats);
            stats.capacities++;
        }
        for (const c of [1000, 5000]) {
            attack(T, c, 2, c === 1000 ? 8 : 64, leafLimit, stats);
            stats.capacities++;
        }
        return stats;
    });
}

// --- CLEAR (A-E7, A-E10, A-T7) -----------------------------------------------------------------------
function slotsChanged(t, snap) {
    let n = 0;
    for (let c = 0; c < COLUMNS.length; c++) {
        const a = t[COLUMNS[c]], b = snap.cols[c];
        for (let i = 0; i < b.length; i++) if (!Object.is(a[i], b[i])) n++;
    }
    return n;
}
/** A-E10: `n` fill / drain cycles in shuffled order at capacity 1000; returns the cycles run. */
export function drainCycles(mod, n) {
    const t = new mod.BPlusTree(1000), rng = mulberry32(SEEDS[2]), keys = range(0, 999);
    let cycles = 0;
    for (let i = 0; i < n; i++) {
        shuffled(keys, rng);
        for (let j = 0; j < 1000; j++) t.set(keys[j], j);
        must(t.size === 1000, 'cycle ' + i + ': size ' + t.size + ' after the fill');
        shuffled(keys, rng);
        for (let j = 0; j < 1000; j++) t.delete(keys[j]);
        const end = walk(t, []);
        must(t.size === 0 && t._height === 0 && end.leaves === 1, 'cycle ' + i + ': not an empty tree');
        must(t._leafBump <= 126 && t._nodeBump <= 16, 'cycle ' + i + ': bumps ' + t._leafBump + ', ' + t._nodeBump);
        cycles++;
    }
    return cycles;
}
export function clear(mod, { reads = true } = {}) {
    return named('CLEAR', () => {
        const T = mod.BPlusTree;
        // A-E7
        let s = put(tree(mod, 1000), ...range(999, 0));
        doClear(s.t, s.e);
        walk(s.t, s.e);
        put(s, ...range(0, 999));
        shape(s, [...full(62, 16), 8], 'A-E7 rising after a falling fill and clear');
        // A-T7: both free lists in use, the first leaf not row 0
        s = put(tree(mod, 1000), ...range(999, 0));
        cut(s, ...range(200, 700));
        must(s.t._leafFree !== -1 && s.t._nodeFree !== -1 && s.t._firstLeaf !== 0, 'free lists / first leaf setup');
        const snap = snapshot(s.t);
        const gone = s.e.map((p) => p[0]);
        doClear(s.t, s.e);
        const altered = slotsChanged(s.t, snap);
        must(altered <= 3, 'clear altered ' + altered + ' column slots');
        walk(s.t, s.e);
        for (const k of gone) must(s.t.get(k) === undefined, 'get(' + k + ') after clear');
        if (reads) {
            must(s.t.rank(1e6) === 0, 'rank after clear is ' + s.t.rank(1e6));
            must(s.t.select(0) === undefined, 'select(0) after clear is ' + s.t.select(0));
        }
        // P(123) on a cleared tree of capacity 123 uses 17 / 3 again
        s = put(tree(mod, 123), ...range(999, 999 - 122));
        cut(s, ...range(880, 960));
        doClear(s.t, s.e);
        put(s, ...patternP(123));
        const w = walk(s.t, s.e);
        same([s.t._leafBump, w.leaves, s.t._nodeBump, w.nodes], [17, 17, 3, 3], 'P(123) after clear');
        // the operations of A-T1 on a cleared tree answer as on a new one
        const c = newCounts();
        for (const cap of [19, 300]) {
            const t = new T(cap), e = [];
            for (let k = cap - 1; k >= 0; k--) doSet(t, e, k, k);
            for (let k = 2; k < cap; k += 2) doDelete(t, e, k);
            doClear(t, e);
            stream({ t, e, c, value: 1000000, reads }, 1500, SEEDS[1] + cap);
        }
        // 50 fill / clear cycles: the same column objects
        s = tree(mod, 300);
        const cols = COLUMNS.map((n) => s.t[n]);
        for (let i = 0; i < 50; i++) {
            put(s, ...range(299, 0));
            doClear(s.t, s.e);
        }
        COLUMNS.forEach((n, i) => must(s.t[n] === cols[i] && s.t[n].length === cols[i].length, n + ' was replaced'));
        walk(s.t, s.e);
        // A-E10: 1,000 fill / drain cycles in shuffled order
        const cycles = drainCycles(mod, 1000);
        return { altered, cycles, ops: c.ops, clears: c.clears };
    });
}

// The names BPlusTreeCheckChild.mjs asks for.
export { oracle as ORACLE, shapes as SHAPES, worst as WORST, pools as POOLS, clear as CLEAR };
