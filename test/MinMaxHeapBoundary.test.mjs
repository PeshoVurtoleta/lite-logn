// MinMaxHeap BOUNDARY suite (U-0, int32-safe sift-downs). Written FROM THE ASSERTIONS A1-A8 of
// .handoff/PLAN-u0.md, never from the implementation. Every expected value below comes from the
// ASSERTIONS or from the exact-arithmetic reference defined in this file (2*h+1, 4*h+3..4*h+6,
// Math.floor((m-1)/2)). A2-A7 expected values are never copied from a run of the implementation.
// A8 is different: its tie rules (popMax picks slot 1 when K[1] >= K[2]; min tail swaps on
// key > K[p], max tail on key < K[p]) follow HEAD's contract, so A8 is a parity oracle against
// HEAD's behavior (the right oracle for the byte-identity claim). Heap-order correctness itself
// is owned by test/MinMaxHeap.test.mjs.
//   A1: the proofs as data (guards equal the exact inequalities; every derived index is an int32).
//   A2: popMin on a sparse fake receiver whose live size is near 2^30 / 2^31 (no big allocation).
//   A3: popMax on the same kind of fake receiver (grandchild chain, optional child bump).
//   A4: build-shape _siftDownMinAt.call(recv, h, h) at the grandchild-scan edge (h == gLim).
//   A5: build-shape _siftDownMaxAt.call(recv, h, h).
//   A6: must-fail mutant: the reference with HEAD's `<< 1` index forms touches a negative index.
//   A7: text gate on the MinMaxHeap class text (+ its must-fail control).
//   A8: small-n randomized parity against the exact reference (seeded xorshift32, own streams).
// Rows named "control" are expected GREEN on the old and the new build; they pin the harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MinMaxHeap } from '../LogN.js';

// ============================================================================
// Sparse fake receiver (Proxy over Map)
// ============================================================================

const MOVE_ID = 12345;
const isMinLevel = (i) => ((31 - Math.clz32(i + 1)) & 1) === 0;

// A column: Proxy over a Map. Only touched indices are stored. A get or set of a non-canonical
// integer string, a negative index or an index >= lim THROWS. A Symbol get returns undefined.
function sparseCol(lim, dflt, log) {
    const store = new Map();
    const idx = (prop) => {
        const i = Number(prop);
        if (typeof prop !== 'string' || String(i) !== prop || !Number.isInteger(i) || i < 0 || i >= lim) {
            throw new Error('bad index touched: ' + String(prop));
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
    return { col, store, log };
}

// lim = highest legal index + 1, n = the receiver's live size, kPre / iPre = [[slot, value], ...].
function makeFake(lim, n, kPre, iPre) {
    const K = sparseCol(lim, (i) => (isMinLevel(i) ? 1000 : 5000), { touched: new Set(), writes: 0 });
    const I = sparseCol(lim, (i) => i, { touched: new Set(), writes: 0 });
    for (const [i, v] of kPre) K.store.set(i, v);
    for (const [i, v] of iPre) I.store.set(i, v);
    const recv = Object.create(MinMaxHeap.prototype);
    recv._key = K.col;
    recv._id = I.col;
    recv._n = n;
    recv._cap = 2147483647;
    recv._version = 0;
    return { recv, K, I };
}

// chain(T): the grandparent chain from T up to a slot < 3, reversed (s -> (s - 3) >> 2).
function chainOf(T) {
    const up = [];
    for (let s = T; ; s = (s - 3) >> 2) {
        up.push(s);
        if (s < 3) break;
    }
    return up.reverse();
}

// ============================================================================
// Independent exact-arithmetic reference (min-max heap sift-down, pops)
// ============================================================================
// mode 'exact': 2*h+1, 4*h+3..4*h+6, Math.floor((m-1)/2).
// mode 'wrap' : HEAD's int32 forms (hole<<1)+1, (c1<<1)+1, (c2<<1)+2, (m-1)>>1 (the must-fail mutant).
// opts.minStopGt: the min-side stop is `K[m] > key` instead of `K[m] >= key` (A8 must-fail).

function refSift(r, hole, key, id, isMin, mode, opts) {
    const K = r._key, I = r._id, n = r._n;
    const wrap = mode === 'wrap';
    const better = isMin ? (a, b) => a < b : (a, b) => a > b;
    for (;;) {
        const c1 = wrap ? (hole << 1) + 1 : 2 * hole + 1;
        if (c1 >= n) break;
        const c2 = c1 + 1;
        let m = c1, mGrand = false;
        if (c2 < n && better(K[c2], K[m])) m = c2;
        const gEnd = wrap ? (c2 << 1) + 2 : 4 * hole + 6;
        for (let g = wrap ? (c1 << 1) + 1 : 4 * hole + 3; g < n && g <= gEnd; g++) {
            if (better(K[g], K[m])) { m = g; mGrand = true; }
        }
        const km = K[m];
        const stop = isMin ? (opts && opts.minStopGt ? km > key : km >= key) : km <= key;
        if (stop) break;
        K[hole] = km;
        I[hole] = I[m];
        if (!mGrand) { hole = m; break; }
        const p = wrap ? (m - 1) >> 1 : Math.floor((m - 1) / 2);
        const kp = K[p];
        if (isMin ? key > kp : key < kp) {
            const ip = I[p];
            K[p] = key; I[p] = id;
            key = kp; id = ip;
        }
        hole = m;
    }
    K[hole] = key;
    I[hole] = id;
}

function refSiftAt(r, h, isMin, mode, opts) {
    const key = r._key[h], id = r._id[h];
    refSift(r, h, key, id, isMin, mode, opts);
}

function refPopMin(r, mode, opts) {
    const n = r._n;
    if (n === 0) return undefined;
    const rid = r._id[0];
    r._n = n - 1;
    if (n - 1 > 0) refSift(r, 0, r._key[n - 1], r._id[n - 1], true, mode, opts);
    return rid;
}

function refPopMax(r, mode, opts) {
    const n = r._n;
    if (n === 0) return undefined;
    if (n === 1) { const rid = r._id[0]; r._n = 0; return rid; }
    if (n === 2) { const rid = r._id[1]; r._n = 1; return rid; }
    const mi = r._key[1] >= r._key[2] ? 1 : 2;
    const rid = r._id[mi];
    const last = n - 1;
    r._n = last;
    if (mi < last) refSift(r, mi, r._key[last], r._id[last], false, mode, opts);
    return rid;
}

function sameStores(a, b) {
    assert.deepEqual(a.K.store, b.K.store);
    assert.deepEqual(a.I.store, b.I.store);
}

// ============================================================================
// A1 -- the proofs as data
// ============================================================================

const int32ok = (v) => (v | 0) === v && v >= 0;

test('A1 guards equal the exact inequalities; every derived index is a non-negative int32', () => {
    const ns = [], hsFor = new Map();
    for (let n = 0; n <= 70; n++) { ns.push(n); hsFor.set(n, Array.from({ length: 71 }, (_, h) => h)); }
    const bigN = [];
    for (let d = -2; d <= 2; d++) bigN.push(2 ** 30 + d);
    for (let n = 2 ** 31 - 6; n <= 2 ** 31 - 1; n++) bigN.push(n);
    for (const n of bigN) {
        const hs = new Set([0]);
        for (let d = -3; d <= 1; d++) { hs.add(2 ** 29 + d); hs.add(2 ** 30 + d); }
        for (let d = -2; d <= 1; d++) hs.add(Math.floor(n / 2) + d);
        for (let d = -1; d <= 2; d++) hs.add(Math.floor((n - 4) / 4) + d);
        ns.push(n);
        hsFor.set(n, [...hs].filter((h) => h >= 0));
    }
    let cases = 0, g1True = 0, g2True = 0, bigG2True = 0;
    for (const n of ns) {
        for (const h of hsFor.get(n)) {
            cases++;
            const g1 = h < (n >> 1), g2 = h <= ((n - 4) >> 2);
            assert.equal(g1, 2 * h + 1 < n, 'child guard n=' + n + ' h=' + h);
            assert.equal(g2, 4 * h + 3 < n, 'grandchild guard n=' + n + ' h=' + h);
            if (g1) {
                g1True++;
                const c1 = h + h + 1, c2 = c1 + 1;
                assert.ok(int32ok(c1) && int32ok(c2), 'c1/c2 n=' + n + ' h=' + h);
                assert.ok(c1 < n);
            }
            if (g2) {
                g2True++;
                if (n > 2 ** 30) bigG2True++;
                const c1 = h + h + 1, c2 = c1 + 1;
                assert.ok(int32ok(c1 + c1 + 1) && int32ok(c2 + c2 + 2), 'g0/gEnd n=' + n + ' h=' + h);
                assert.equal(c1 + c1 + 1, 4 * h + 3);
                assert.equal(c2 + c2 + 2, 4 * h + 6);
                for (const m of [4 * h + 3, Math.min(n - 1, 4 * h + 6)]) {
                    const p = (m - 1) >> 1;
                    assert.ok(int32ok(p));
                    assert.equal(p, Math.floor((m - 1) / 2));
                    assert.ok(p === c1 || p === c2, 'parent of m n=' + n + ' h=' + h);
                }
            }
        }
    }
    // coverage floor: the 71 x 71 grid alone is 5041 cases
    assert.ok(cases >= 5041 + 150, 'cases ' + cases);
    assert.ok(g1True > 1000 && g2True > 500, 'guards exercised ' + g1True + ' / ' + g2True);
    assert.ok(bigG2True > 5, 'grandchild guard true at n > 2^30: ' + bigG2True);
});

test('A1 must-fail: the HEAD shift forms differ from the exact forms at the boundary', () => {
    const h = 2 ** 30, n = 2 ** 30 + 1;
    assert.notEqual((h << 1) + 1 >= n, 2 * h + 1 >= n);
    assert.equal((h << 1) + 1 >= n, false); // wrapped negative: 'no child' is missed
    assert.equal(2 * h + 1 >= n, true);
    assert.equal((((2 ** 29 << 1) + 1) << 1) + 1, -2147483645);
});

// ============================================================================
// Row tables (A2 popMin, A3 popMax, A4 build-shape min, A5 build-shape max)
// ============================================================================

const rows = []; // { id, kind, control, mk, real, ref, check }

function addR(id, L, T, control) {
    const c = chainOf(T);
    rows.push({
        id, kind: 'A2', control,
        title: 'A2 ' + id + (control ? ' control' : '') + ' popMin L=' + L + ' T=' + T,
        mk() {
            return makeFake(L + 1, L + 1, [...c.map((s, k) => [s, k]), [L, 3000]], [[L, MOVE_ID]]);
        },
        real: (f) => MinMaxHeap.prototype.popMin.call(f.recv),
        ref: (f, mode) => refPopMin(f.recv, mode),
        check(f, ret) {
            assert.equal(c.length, 16);
            assert.equal(c[0], 0);
            assert.equal(c[15], T);
            assert.equal(ret, 0);
            assert.equal(f.recv._n, L);
            assert.equal(f.recv._version, 1);
            for (let k = 0; k <= 14; k++) {
                assert.equal(f.K.store.get(c[k]), k + 1, 'K at chain ' + k);
                assert.equal(f.I.store.get(c[k]), c[k + 1], 'I at chain ' + k);
            }
            assert.equal(f.K.store.get(T), 3000);
            assert.equal(f.I.store.get(T), MOVE_ID);
            assert.equal(f.K.log.writes, 16);
            assert.equal(f.I.log.writes, 16);
            assert.equal(f.K.store.size, 17);
            assert.equal(f.I.store.size, 17);
            for (const log of [f.K.log, f.I.log]) {
                for (const i of log.touched) assert.ok(i < L || i === L, 'touched ' + i);
                assert.ok(log.touched.size < 200, 'touched ' + log.touched.size);
            }
        },
    });
}

function addM(id, L, T, bump, control) {
    const c = chainOf(T);
    rows.push({
        id, kind: 'A3', control,
        title: 'A3 ' + id + (control ? ' control' : '') + ' popMax L=' + L + ' T=' + T + (bump ? ' bump' : ' no-bump'),
        mk() {
            assert.equal(c.length, 15);
            assert.ok(c[0] === 1 || c[0] === 2);
            if (bump) assert.ok(2 * T + 1 < L);
            const kPre = [...c.map((s, k) => [s, 10000 - k]), [L, 3000]];
            if (bump) kPre.push([2 * T + 1, 4000]);
            return makeFake(L + 1, L + 1, kPre, [[L, MOVE_ID]]);
        },
        real: (f) => MinMaxHeap.prototype.popMax.call(f.recv),
        ref: (f, mode) => refPopMax(f.recv, mode),
        check(f, ret) {
            assert.equal(ret, c[0]);
            assert.equal(f.recv._n, L);
            for (let k = 0; k <= 13; k++) {
                assert.equal(f.K.store.get(c[k]), 9999 - k, 'K at chain ' + k);
                assert.equal(f.I.store.get(c[k]), c[k + 1], 'I at chain ' + k);
            }
            tailMax(f, T, bump, 15, 16);
            for (const log of [f.K.log, f.I.log]) {
                for (const i of log.touched) assert.ok(i < L || i === L, 'touched ' + i);
                assert.ok(log.touched.size < 200, 'touched ' + log.touched.size);
            }
        },
    });
}

// The shared popMax / build-shape-max outcome at T: no bump -> key rests at T; bump -> the
// bumped child 2T+1 (K 4000) moves up into T and the key rests at 2T+1.
function tailMax(f, T, bump, wNo, wBump) {
    if (!bump) {
        assert.equal(f.K.store.get(T), 3000);
        assert.equal(f.I.store.get(T), MOVE_ID);
        assert.equal(f.K.log.writes, wNo);
    } else {
        assert.equal(f.K.store.get(T), 4000);
        assert.equal(f.I.store.get(T), 2 * T + 1);
        assert.equal(f.K.store.get(2 * T + 1), 3000);
        assert.equal(f.I.store.get(2 * T + 1), MOVE_ID);
        assert.equal(f.K.log.writes, wBump);
    }
}

function addB(id, N, T, control) {
    const h = (T - 3) >> 2;
    rows.push({
        id, kind: 'A4', control,
        title: 'A4 ' + id + (control ? ' control' : '') + ' _siftDownMinAt N=' + N + ' T=' + T,
        mk: () => makeFake(N, N, [[T, 15], [h, 3000]], [[h, MOVE_ID]]),
        real: (f) => MinMaxHeap.prototype._siftDownMinAt.call(f.recv, h, h),
        ref: (f, mode) => refSiftAt(f.recv, h, true, mode),
        check(f) {
            assert.ok(T >= 4 * h + 3 && T <= 4 * h + 6, 'T is a grandchild of h');
            assert.equal(f.K.store.get(h), 15);
            assert.equal(f.I.store.get(h), T);
            assert.equal(f.K.store.get(T), 3000);
            assert.equal(f.I.store.get(T), MOVE_ID);
            assert.equal(f.K.log.writes, 2);
            for (const i of f.K.log.touched) assert.ok(i < N);
            assert.ok(f.K.log.touched.size < 200);
        },
    });
}

function addX(id, N, T, bump, control) {
    const h = (T - 3) >> 2;
    rows.push({
        id, kind: 'A5', control,
        title: 'A5 ' + id + (control ? ' control' : '') + ' _siftDownMaxAt N=' + N + ' T=' + T + (bump ? ' bump' : ' no-bump'),
        mk() {
            assert.equal(31 - Math.clz32(h + 1), 27, 'depth 27');
            if (bump) assert.ok(2 * T + 1 < N);
            const kPre = [[T, 9986], [h, 3000]];
            if (bump) kPre.push([2 * T + 1, 4000]);
            return makeFake(N, N, kPre, [[h, MOVE_ID]]);
        },
        real: (f) => MinMaxHeap.prototype._siftDownMaxAt.call(f.recv, h, h),
        ref: (f, mode) => refSiftAt(f.recv, h, false, mode),
        check(f) {
            assert.ok(T >= 4 * h + 3 && T <= 4 * h + 6, 'T is a grandchild of h');
            assert.equal(f.K.store.get(h), 9986);
            assert.equal(f.I.store.get(h), T);
            tailMax(f, T, bump, 2, 3);
            for (const i of f.K.log.touched) assert.ok(i < N);
            assert.ok(f.K.log.touched.size < 200);
        },
    });
}

addR('R0', 2 ** 30, 2 ** 30 - 1, true);
addR('R1', 2 ** 30 + 1, 2 ** 30);
addR('R2', 2 ** 30 + 2, 2 ** 30 + 1);
addR('R3', 2 ** 31 - 2, 2 ** 30 + 2);
addR('R4', 2 ** 31 - 2, 1610612733);
addR('R5', 2 ** 31 - 2, 2 ** 31 - 3); // hole == gLim == 536870910

addM('M0', 2 ** 30 + 1, 2 ** 29, false, true);
addM('M1', 2 ** 30 + 2, 2 ** 29, false);
addM('M2', 2 ** 30 + 2, 2 ** 29, true);
addM('M3', 2 ** 31 - 2, 2 ** 29, false);
addM('M4', 2 ** 31 - 2, 805306368, true);
addM('M5', 2 ** 31 - 2, 2 ** 30 - 2, false);
addM('M6', 2 ** 31 - 2, 2 ** 30 - 2, true);

addB('B0', 2 ** 30, 2 ** 30 - 1, true);
addB('B1', 2 ** 30 + 1, 2 ** 30);
addB('B2', 2 ** 31 - 1, 2 ** 30 + 3);
addB('B3', 2 ** 31 - 1, 2 ** 31 - 2); // h == gLim, T == gEnd

addX('X0', 2 ** 30 + 1, 2 ** 29, false, true);
addX('X1', 2 ** 31 - 1, 2 ** 29, false);
addX('X2', 2 ** 31 - 1, 2 ** 29, true);
addX('X3', 2 ** 31 - 1, 2 ** 30 - 2, false);
addX('X4', 2 ** 31 - 1, 2 ** 30 - 2, true);

// A2 / A3 / A4 / A5: one test per row; the real method, the spec'd outcome, and the exact twin.
for (const row of rows) {
    test(row.title, () => {
        const f = row.mk();
        const ret = row.real(f);
        row.check(f, ret);
        // independent exact reference on a twin fake: stores must deep-equal
        const g = row.mk();
        const rret = row.ref(g, 'exact');
        assert.equal(rret, ret);
        sameStores(f, g);
    });
}

// ============================================================================
// A6 -- must-fail mutant (HEAD's shift forms in the reference)
// ============================================================================

const A6_THROW = ['R1', 'R2', 'R3', 'R4', 'R5', 'M1', 'M3', 'M5', 'B1', 'B2', 'B3', 'X1', 'X3'];
const A6_EQUAL = ['R0', 'M0', 'B0', 'X0'];
for (const id of A6_THROW) {
    test('A6 mutant throws on ' + id, () => {
        const row = rows.find((r) => r.id === id);
        assert.throws(() => row.ref(row.mk(), 'wrap'), /bad index touched: -/);
    });
}
for (const id of A6_EQUAL) {
    test('A6 control: mutant equals the exact reference on ' + id, () => {
        const row = rows.find((r) => r.id === id);
        const a = row.mk(), b = row.mk();
        assert.equal(row.ref(a, 'wrap'), row.ref(b, 'exact'));
        sameStores(a, b);
    });
}

// ============================================================================
// A7 -- text gate on the MinMaxHeap class text
// ============================================================================

const SRC = readFileSync(new URL('../LogN.js', import.meta.url), 'utf8');
const A_START = 'export class MinMaxHeap {';
const A_END = 'export class SplayTree {';
const count = (s, needle) => s.split(needle).length - 1;
const sliceOf = (s) => s.slice(s.indexOf(A_START), s.indexOf(A_END));

// Strip block and line comments so neither spacing nor a decoy comment can satisfy / dodge the gate.
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

// Returns the list of violated clauses of the slice gate (empty list = pass).
function sliceGate(raw) {
    const text = stripComments(raw);
    const bad = [];
    if (/<<\s*1\b/.test(text)) bad.push('<< 1 present');
    for (const need of [
        'const half = n >> 1, gLim = (n - 4) >> 2;',
        'while (hole < half) {',
        'if (hole <= gLim) {',
        'hole + hole + 1',
    ]) {
        if (count(text, need) !== 2) bad.push('2x ' + need);
    }
    return bad;
}

test('A7 text: class anchors each occur once', () => {
    assert.equal(count(SRC, A_START), 1);
    assert.equal(count(SRC, A_END), 1);
    assert.ok(SRC.indexOf(A_START) < SRC.indexOf(A_END));
});

test('A7 text: MinMaxHeap class text bans and requirements', () => {
    assert.deepEqual(sliceGate(sliceOf(SRC)), []);
});

test('A7 text: whole file (stale JSDoc phrase gone, gate named)', () => {
    assert.equal(count(SRC, 'capping capacity at 2^31-1 keeps every derived index'), 0);
    assert.ok(count(SRC, 'test/MinMaxHeapBoundary.test.mjs') >= 1);
});

test('A7 must-fail: shift forms (spacing / decoy comment variants) fail the gate', () => {
    // control for the gate itself: build a known-good slice, then mutate it
    const good = [
        'const half = n >> 1, gLim = (n - 4) >> 2;', 'while (hole < half) {', 'if (hole <= gLim) {',
        'const c1 = hole + hole + 1;', 'for (let g = c1 + c1 + 1; g < n; g++) {}',
    ].map((s) => s + '\n').join('').repeat(2);
    assert.deepEqual(sliceGate(good), []);
    const m1 = good.replace('hole + hole + 1', '(hole << 1) + 1');
    assert.notEqual(m1, good);
    assert.ok(sliceGate(m1).length > 0);
    // tight spacing, while a comment still carries the required phrase (decoy)
    const m2 = '// hole + hole + 1\n' + good.replace('hole + hole + 1', '(hole<<1) + 1');
    assert.ok(sliceGate(m2).length > 0);
    // a block-comment decoy for a required form cannot satisfy the count
    const m3 = good.replace('while (hole < half) {', '/* while (hole < half) { */');
    assert.ok(sliceGate(m3).length > 0);
    const m4 = good.replace('c1 + c1 + 1', '(c1<<1)+1');
    assert.notEqual(m4, good);
    assert.ok(sliceGate(m4).length > 0);
    // and on the real slice when it is in its fixed shape
    const real = sliceOf(SRC);
    if (sliceGate(real).length === 0) {
        assert.ok(sliceGate(real.replace('hole + hole + 1', '(hole << 1) + 1')).length > 0);
        assert.ok(sliceGate('// hole + hole + 1\n' + real.replace('hole + hole + 1', '(hole<<1) + 1')).length > 0);
        if (real.includes('c1 + c1 + 1')) {
            assert.ok(sliceGate(real.replace('c1 + c1 + 1', '(c1<<1)+1')).length > 0);
        }
    }
});

// ============================================================================
// A8 -- small-n randomized parity vs the exact reference
// ============================================================================

// xorshift32 (32-bit exact); one independent stream per (seed, salt).
function xs(seed, salt) {
    let s = (Math.imul(seed, 0x9E3779B1) ^ Math.imul(salt, 0x85EBCA6B)) >>> 0;
    if (s === 0) s = 0x1234567;
    const next = () => {
        s = (s ^ (s << 13)) >>> 0;
        s = (s ^ (s >>> 17)) >>> 0;
        s = (s ^ (s << 5)) >>> 0;
        return s;
    };
    for (let i = 0; i < 8; i++) next();
    return next;
}

// Key pool: ties 0..7, x + 0.5, 2^31 + k, negatives, 0 / -0, small fractions.
function drawKey(r) {
    const cls = r() % 6, v = r();
    switch (cls) {
        case 0: return v % 8;
        case 1: return (v % 64) + 0.5;
        case 2: return 2 ** 31 + (v % 64);
        case 3: return -(v % 64) - 1;
        case 4: return (v & 1) ? -0 : 0;
        default: return ((v % 2001) - 1000) / 8;
    }
}

function a8Run(opts, firstOnly) {
    const out = { mismatches: 0, heaps: 0, builds: 0, pops: 0, classes: new Set() };
    for (let seed = 1; seed <= 16; seed++) {
        const kr = xs(seed, 1), ir = xs(seed, 2), or = xs(seed, 3);
        for (let n = 0; n <= 256; n++) {
            const keys = [], ids = [];
            for (let i = 0; i < n; i++) { keys.push(drawKey(kr)); ids.push(ir()); }
            const real = MinMaxHeap.build(ids, keys, n + 1);
            const ref = { _key: keys.slice(), _id: ids.slice(), _n: n };
            for (let i = (n >> 1) - 1; i >= 0; i--) {
                refSift(ref, i, ref._key[i], ref._id[i], isMinLevel(i), 'exact', opts);
            }
            out.heaps++; out.builds++;
            let bad = false;
            const cmp = () => {
                if (real._n !== ref._n) return false;
                for (let i = 0; i < ref._n; i++) {
                    if (!Object.is(real._key[i], ref._key[i]) || !Object.is(real._id[i], ref._id[i])) return false;
                }
                return true;
            };
            if (!cmp()) bad = true;
            while (!bad && ref._n > 0) {
                const isMin = (or() & 1) === 0;
                const a = isMin ? real.popMin() : real.popMax();
                const b = isMin ? refPopMin(ref, 'exact', opts) : refPopMax(ref, 'exact', opts);
                out.pops++;
                if (!Object.is(a, b) || !cmp()) bad = true;
            }
            if (bad) {
                out.mismatches++;
                if (firstOnly) return out;
            }
        }
    }
    return out;
}

test('A8 small-n parity: build + random popMin / popMax match the exact reference (0 mismatches)', () => {
    const r = a8Run(undefined, false);
    assert.equal(r.mismatches, 0);
    // coverage floor: 16 seeds x n = 0..256 -> 4112 heaps; sum of n over n = 0..256 is 32896 per seed
    assert.equal(r.heaps, 16 * 257);
    assert.equal(r.pops, 16 * 32896);
});

test('A8 must-fail: a reference whose min stop is `K[m] > key` mismatches', () => {
    const r = a8Run({ minStopGt: true }, true);
    assert.ok(r.mismatches > 0, 'mutant survived');
});
