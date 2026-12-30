// QuadHeap BOUNDARY suite (C3, G1 / H2). Written FROM THE ASSERTIONS A3 and A4 of
// .handoff/PLAN-c3-quadheap.md, never from the implementation.
//   A3: the first-childless-slot bound `((n - 2) >> 2) + 1` must not wrap at n >= 2^31 - 2;
//       proven WITHOUT allocating a big heap (sparse Proxy-over-Map columns on a fake receiver).
//   A4: n = 0..6, all 874 permutations x min/max x push/build; 4-ary order, exact _pos, sorted
//       drain, stale keys beyond _n never chosen; three local reference mutants must fail the
//       same sweep; text gate on the QuadHeap class text only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QuadHeap } from '../LogN.js';

// ============================================================================
// A3 -- sparse fake receiver
// ============================================================================

const MOVE_ID = 12345;

// A column: Proxy over a Map. Only touched indices are stored. Every index read or written is
// recorded; a non-integer, negative or >= n index throws.
function sparseCol(n, dflt, log) {
    const store = new Map();
    const idx = (prop) => {
        const i = Number(prop);
        if (typeof prop !== 'string' || String(i) !== prop || !Number.isInteger(i) || i < 0 || i >= n) {
            throw new Error('bad index touched: ' + String(prop) + ' (n=' + n + ')');
        }
        return i;
    };
    const col = new Proxy(store, {
        get(t, prop) {
            if (typeof prop === 'symbol') return undefined;
            const i = idx(prop);
            log.touched.add(i);
            return t.has(i) ? t.get(i) : dflt(i);
        },
        set(t, prop, v) {
            const i = idx(prop);
            log.touched.add(i);
            log.writes++;
            t.set(i, v);
            return true;
        },
    });
    return { col, store };
}

// Path slots s_1..s_16 from the root to slot n-1 (excluding slot 0), derived by parent (i-1)>>2.
function lastPath(n) {
    const path = [];
    for (let s = n - 1; s > 0; s = (s - 1) >> 2) path.push(s);
    return path.reverse();
}

// Seed: unset slots hold a "worse" default so the extreme child is always the path child; path
// slots hold the extreme value; the moving key sits at slot 0 and is worse than every path key.
function makeFake(n, min, midStop) {
    const logK = { touched: new Set(), writes: 0 };
    const logI = { touched: new Set(), writes: 0 };
    const logP = { touched: new Set(), writes: 0 };
    const dK = min ? 100 : -100, pk = min ? 1 : -1, mk = min ? 50 : -50;
    const K = sparseCol(n, () => dK, logK);
    const I = sparseCol(n, (i) => i, logI);
    const P = sparseCol(n, () => -1, logP);
    const path = lastPath(n);
    for (const s of path) K.store.set(s, pk);
    K.store.set(0, mk);
    I.store.set(0, MOVE_ID);
    if (midStop) K.store.set(path[7], min ? 60 : -60); // depth-8 slot blocks the sink
    const recv = { _key: K.col, _id: I.col, _pos: P.col, _cap: n, _n: n, _min: min, _version: 0 };
    return { recv, K, I, P, logK, logI, logP, path, pk, mk };
}

// Local reference sift-down (key, id at `hole`), bound supplied by the caller.
function refSiftN(r, hole, key, id, limFn) {
    const K = r._key, I = r._id, P = r._pos, n = r._n, min = r._min;
    const lim = limFn(n);
    while (hole < lim) {
        const child = 4 * hole + 1;
        let c = child;
        for (let j = child + 1; j <= child + 3 && j < n; j++) {
            if (min ? K[j] < K[c] : K[j] > K[c]) c = j;
        }
        const ck = K[c];
        if (min ? key <= ck : key >= ck) break;
        K[hole] = ck;
        const cid = I[c];
        I[hole] = cid;
        P[cid] = hole;
        hole = c;
    }
    K[hole] = key;
    I[hole] = id;
    P[id] = hole;
}

const RIGHT_BOUND = (n) => ((n - 2) >> 2) + 1;
const WRONG_BOUND = (n) => (n + 2) >> 2; // the prototype's wrapping bound (R-4)

const BIG_N = [
    [2 ** 31 - 1, 2],
    [2 ** 31 - 2, 1],
    [2 ** 31 - 3, 4],
    [2 ** 31 - 4, 3],
];

test('A3 last-parent child counts derived from children 4i+1..4i+4', () => {
    for (const [n, want] of BIG_N) {
        const lp = (n - 2) >> 2; // parent of slot n-1
        assert.equal((n - 2) >> 2, (n - 1 - 1) >> 2);
        const first = 4 * lp + 1;
        const have = Math.min(4, n - first); // children 4lp+1..4lp+4 clipped at n-1
        assert.equal(have, want, 'n=' + n);
        assert.ok(n - 1 >= first && n - 1 <= 4 * lp + 4);
        assert.equal(lastPath(n).length, 16, 'depth 16 for n=' + n);
    }
});

for (const [n, kids] of BIG_N) {
    for (const min of [true, false]) {
        const tag = ' n=2^31-' + (2 ** 31 - n) + ' (' + kids + ' last children) ' + (min ? 'min' : 'max');

        for (const [name, run] of [
            ['_siftDown', (r) => QuadHeap.prototype._siftDown.call(r, 0, min ? 50 : -50, MOVE_ID)],
            ['_siftDownAt', (r) => QuadHeap.prototype._siftDownAt.call(r, 0, 0)],
        ]) {
            test('A3 ' + name + ' sinks to slot n-1 in 16 levels,' + tag, () => {
                const f = makeFake(n, min, false);
                run(f.recv);
                const { path } = f;
                assert.equal(path.length, 16);
                assert.equal(path[15], n - 1);
                // moving (key, id) landed at slot n-1
                assert.equal(f.K.store.get(n - 1), f.mk);
                assert.equal(f.I.store.get(n - 1), MOVE_ID);
                assert.equal(f.P.store.get(MOVE_ID), n - 1);
                // each path slot's id moved up exactly one level; _pos consistent
                for (let k = 0; k < 16; k++) {
                    const up = k === 0 ? 0 : path[k - 1];
                    assert.equal(f.P.store.get(path[k]), up, '_pos of shifted id at level ' + (k + 1));
                    if (k < 15) assert.equal(f.K.store.get(path[k]), f.pk);
                    if (k < 15) assert.equal(f.I.store.get(path[k]), path[k + 1]);
                }
                assert.equal(f.K.store.get(0), f.pk);
                assert.equal(f.I.store.get(0), path[0]);
                // 16 shifts + 1 placement = 17 key writes; sparse: nothing else was stored
                assert.equal(f.logK.writes, 17);
                assert.equal(f.P.store.size, 17);
                assert.ok(f.logK.touched.size < 100, 'touched stays sparse');
                for (const i of f.logK.touched) assert.ok(Number.isInteger(i) && i >= 0 && i < n);
                for (const i of f.logP.touched) assert.ok(Number.isInteger(i) && i >= 0 && i < n);
            });
        }

        test('A3 _siftDown mid-path stop (blocker at depth 8),' + tag, () => {
            const f = makeFake(n, min, true);
            QuadHeap.prototype._siftDown.call(f.recv, 0, min ? 50 : -50, MOVE_ID);
            const stop = f.path[6]; // depth-7 slot: its extreme child (depth 8) is worse than the key
            assert.equal(f.K.store.get(stop), f.mk);
            assert.equal(f.I.store.get(stop), MOVE_ID);
            assert.equal(f.P.store.get(MOVE_ID), stop);
            for (let k = 0; k < 7; k++) {
                assert.equal(f.P.store.get(f.path[k]), k === 0 ? 0 : f.path[k - 1]);
            }
            assert.equal(f.P.store.size, 8); // 7 shifted ids + the placed one
            assert.equal(f.logK.writes, 8);
            assert.equal(f.K.store.get(f.path[7]), min ? 60 : -60); // blocker untouched
        });

        test('A3 control: wrong bound (n + 2) >> 2 vs right bound,' + tag, () => {
            // right bound agrees with the real method, whole-store equal
            const real = makeFake(n, min, false);
            QuadHeap.prototype._siftDown.call(real.recv, 0, min ? 50 : -50, MOVE_ID);
            const right = makeFake(n, min, false);
            refSiftN(right.recv, 0, min ? 50 : -50, MOVE_ID, RIGHT_BOUND);
            assert.deepEqual(right.K.store, real.K.store);
            assert.deepEqual(right.I.store, real.I.store);
            assert.deepEqual(right.P.store, real.P.store);
            assert.equal(right.P.store.get(MOVE_ID), n - 1);
            // wrong bound wraps negative for n >= 2^31 - 2: the hole stays at slot 0
            const wrong = makeFake(n, min, false);
            refSiftN(wrong.recv, 0, min ? 50 : -50, MOVE_ID, WRONG_BOUND);
            if (n >= 2 ** 31 - 2) {
                assert.ok(WRONG_BOUND(n) < 0, 'int32 wrap');
                assert.equal(wrong.P.store.get(MOVE_ID), 0);
                assert.notEqual(wrong.P.store.get(MOVE_ID), n - 1);
            } else {
                assert.equal(WRONG_BOUND(n), RIGHT_BOUND(n)); // no wrap below 2^31 - 2
            }
        });
    }
}

// ============================================================================
// A4 -- exhaustive n = 0..6
// ============================================================================

const PERMS = [];
for (let n = 0; n <= 6; n++) {
    const out = [];
    const cur = [];
    const used = new Array(n).fill(false);
    const rec = () => {
        if (cur.length === n) { out.push(cur.slice()); return; }
        for (let v = 0; v < n; v++) {
            if (used[v]) continue;
            used[v] = true; cur.push(v); rec(); cur.pop(); used[v] = false;
        }
    };
    rec();
    PERMS.push(out);
}
const TOTAL_PERMS = PERMS.reduce((a, p) => a + p.length, 0);

// 4-ary order + exact _pos + live count. '' means OK.
function checkState(s, min) {
    const { K, I, P, n } = s;
    for (let i = 0; i < n; i++) {
        if (P[I[i]] !== i) return 'pos';
        if (i > 0) {
            const p = (i - 1) >> 2;
            if (min ? K[p] > K[i] : K[p] < K[i]) return 'order';
        }
    }
    let live = 0;
    for (let id = 0; id < P.length; id++) if (P[id] !== -1) live++;
    return live === n ? '' : 'live';
}

const realAd = {
    make: (min, cap) => new QuadHeap(cap, min ? 'min' : 'max'),
    push: (h, id, k) => h.push(id, k),
    pop: (h) => h.pop(),
    build: (min, ids, keys, cap) => QuadHeap.build(min ? 'min' : 'max', ids, keys, cap),
    state: (h) => ({ K: h._key, I: h._id, P: h._pos, n: h._n }),
};

// Reference 4-ary heap; bound / build start / fast-path guard are parameters. The backing arrays
// are size 8 and the dead region holds a WRONG-extreme sentinel, so a read at slot n is visible.
const GOOD = { lim: RIGHT_BOUND, start: (c) => (c - 2) >> 2, le: false };
function refAd(par) {
    const stale = (min) => (min ? -1e9 : 1e9);
    const better = (min, a, b) => (min ? a < b : a > b);
    const sift = (h, hole, key, id) => {
        const { K, I, P, n, min } = h;
        const lim = par.lim(n), n3 = n - 3;
        while (hole < lim) {
            const child = 4 * hole + 1;
            let c = child;
            if (par.le ? child <= n3 : child < n3) {
                if (better(min, K[child + 1], K[c])) c = child + 1;
                if (better(min, K[child + 2], K[c])) c = child + 2;
                if (better(min, K[child + 3], K[c])) c = child + 3;
            } else {
                for (let j = child + 1; j < n; j++) if (better(min, K[j], K[c])) c = j;
            }
            const ck = K[c];
            if (min ? key <= ck : key >= ck) break;
            K[hole] = ck;
            I[hole] = I[c];
            P[I[c]] = hole;
            hole = c;
        }
        K[hole] = key; I[hole] = id; P[id] = hole;
    };
    const make = (min) => ({
        K: new Float64Array(8).fill(stale(min)), I: new Int32Array(8),
        P: new Int32Array(8).fill(-1), n: 0, min,
    });
    return {
        make,
        push(h, id, key) {
            const { K, I, P, min } = h;
            let hole = h.n++;
            while (hole > 0) {
                const p = (hole - 1) >> 2;
                if (min ? key >= K[p] : key <= K[p]) break;
                K[hole] = K[p]; I[hole] = I[p]; P[I[p]] = hole;
                hole = p;
            }
            K[hole] = key; I[hole] = id; P[id] = hole;
        },
        pop(h) {
            if (h.n === 0) return undefined;
            const rid = h.I[0];
            h.P[rid] = -1;
            const n = --h.n;
            if (n > 0) sift(h, 0, h.K[n], h.I[n]);
            h.K[n] = stale(h.min);
            return rid;
        },
        build(min, ids, keys) {
            const h = make(min);
            const count = ids.length;
            for (let i = 0; i < count; i++) { h.K[i] = keys[i]; h.I[i] = ids[i]; h.P[ids[i]] = i; }
            h.n = count;
            for (let i = par.start(count); i >= 0; i--) sift(h, i, h.K[i], h.I[i]);
            return h;
        },
        state: (h) => ({ K: h.K, I: h.I, P: h.P, n: h.n }),
    };
}
// ref `make(min, cap)` ignores cap
const refMake = (par) => { const a = refAd(par); const m = a.make; a.make = (min) => m(min); return a; };

// Sweep every permutation x kind x mode; returns counters. A case fails on any bad state.
function sweep(ad) {
    let cases = 0, fails = 0, checks = 0, perms = 0;
    for (let n = 0; n <= 6; n++) {
        const ids = [];
        for (let i = 0; i < n; i++) ids.push(i);
        for (const perm of PERMS[n]) {
            perms++;
            const idOfKey = [];
            for (let i = 0; i < n; i++) idOfKey[perm[i]] = i;
            for (const min of [true, false]) {
                for (const mode of ['push', 'build']) {
                    cases++;
                    let bad = false;
                    const cap = Math.max(n, 1);
                    let h;
                    const check = () => { checks++; if (checkState(ad.state(h), min) !== '') bad = true; };
                    if (mode === 'push') {
                        h = ad.make(min, cap);
                        check();
                        for (let i = 0; i < n; i++) { ad.push(h, i, perm[i]); check(); }
                    } else {
                        h = ad.build(min, ids, perm, cap);
                        check();
                    }
                    for (let j = 0; j < n; j++) {
                        const want = min ? j : n - 1 - j;
                        if (ad.pop(h) !== idOfKey[want]) bad = true;
                        check();
                    }
                    if (ad.pop(h) !== undefined) bad = true;
                    if (bad) fails++;
                }
            }
        }
    }
    return { cases, fails, checks, perms };
}

test('A4 permutation count is 874 = sum of k! for k = 0..6', () => {
    assert.equal(TOTAL_PERMS, 874);
    assert.deepEqual(PERMS.map((p) => p.length), [1, 1, 2, 6, 24, 120, 720]);
});

test('A4 first childless slot for n = 0..6 is 0,0,1,1,1,1,2', () => {
    const want = [0, 0, 1, 1, 1, 1, 2];
    for (let n = 0; n <= 6; n++) {
        assert.equal(RIGHT_BOUND(n), want[n], 'n=' + n);
        // independent: count slots that have a child (4i+1 < n); the first childless = that count
        let internal = 0;
        while (4 * internal + 1 < n) internal++;
        assert.equal(internal, want[n], 'n=' + n);
    }
});

test('A4 QuadHeap: all 874 perms x min/max x push/build, order + _pos + sorted drain', () => {
    const r = sweep(realAd);
    assert.equal(r.perms, 874);
    assert.equal(r.cases, 874 * 4);
    assert.equal(r.fails, 0);
    assert.ok(r.checks > 874 * 4 * 2, 'coverage floor: ' + r.checks);
});

test('A4 stale keys beyond _n are never chosen (pop down, push back, poke, drain)', () => {
    const stale = (min) => (min ? -1e9 : 1e9); // wrong-extreme for its kind
    let drains = 0;
    for (let n = 1; n <= 6; n++) {
        for (const perm of PERMS[n]) {
            const idOfKey = [];
            for (let i = 0; i < n; i++) idOfKey[perm[i]] = i;
            for (const min of [true, false]) {
                for (let m = 0; m <= n; m++) {
                    const h = new QuadHeap(8, min ? 'min' : 'max');
                    for (let i = 0; i < n; i++) h.push(i, perm[i]);
                    const popped = [];
                    for (let j = 0; j < m; j++) popped.push(h.pop());
                    for (const id of popped) h.push(id, perm[id]); // push back
                    // white-box: poke a wrong-extreme stale key into every dead slot, before each pop
                    for (let j = 0; j < n; j++) {
                        for (let s = h._n; s < h._cap; s++) h._key[s] = stale(min);
                        const want = min ? j : n - 1 - j;
                        assert.equal(h.pop(), idOfKey[want]);
                        assert.equal(checkState({ K: h._key, I: h._id, P: h._pos, n: h._n }, min), '');
                    }
                    assert.equal(h.pop(), undefined);
                    drains++;
                }
            }
        }
    }
    assert.equal(drains, 2 * (1 * 2 + 2 * 3 + 6 * 4 + 24 * 5 + 120 * 6 + 720 * 7));
});

test('A4 reference heap with correct parameters passes the same sweep', () => {
    const r = sweep(refMake(GOOD));
    assert.equal(r.perms, 874);
    assert.equal(r.cases, 874 * 4);
    assert.equal(r.fails, 0);
});

const MUTANTS = [
    ['bound n >> 2', { ...GOOD, lim: (n) => n >> 2 }],
    ['build start (count >> 2) - 1', { ...GOOD, start: (c) => (c >> 2) - 1 }],
    ['fast-path guard child <= n3', { ...GOOD, le: true }],
];
for (const [name, par] of MUTANTS) {
    test('A4 mutant must fail the sweep: ' + name, () => {
        const r = sweep(refMake(par));
        assert.equal(r.cases, 874 * 4);
        assert.ok(r.fails > 0, 'mutant survived the n = 0..6 sweep');
    });
}

// ============================================================================
// A4 -- text gate on the QuadHeap class text only
// ============================================================================

const SRC = readFileSync(new URL('../LogN.js', import.meta.url), 'utf8');
const ANCHOR = 'export class QuadHeap {';
const LAST_METHOD = '\n    _notMember(id) {\n';
const count = (s, needle) => s.split(needle).length - 1;

test('A4 text: anchor line occurs exactly once', () => {
    assert.equal(count(SRC, ANCHOR), 1);
});

test('A4 text: QuadHeap class text bans and requirements', () => {
    assert.equal(count(SRC, ANCHOR), 1);
    // The class text ends at its own closing line, the first line that is exactly `}`: classes behind
    // QuadHeap are not part of this gate. LAST_METHOD proves that the cut is not too early.
    const from = SRC.indexOf(ANCHOR);
    const close = SRC.indexOf('\n}\n', from);
    assert.ok(close > from, 'closing line of QuadHeap not found');
    const text = SRC.slice(from, close + 3);
    assert.equal(count(text, LAST_METHOD), 1, 'the cut does not reach the last method of QuadHeap');
    assert.equal(count(text, '((n - 2) >> 2) + 1'), 2, 'one per sift-down');
    assert.equal(count(text, 'child + 3'), 0);
    assert.equal(count(text, '(n + 2) >> 2'), 0);
    assert.equal(count(text, '>> 1'), 0);
    assert.equal(count(text, ' extends '), 0);
});
