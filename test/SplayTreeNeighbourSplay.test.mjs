/**
 * @zakkster/lite-logn -- SplayTree successor / predecessor splay the FOUND key.
 *
 * Defect: TRIAGE-neon D1. On the old build, successor / predecessor splayed the QUERY key
 * and then, when the answer was not already the root, WALKED the right (left) subtree to its
 * min (max) without moving that node up. Repeated ordered probes (get(1); successor(1) x N)
 * therefore re-walked a path of ~n nodes on every call: O(n) per call, not amortized O(log n).
 * Ruling: Q-N-D1 "Splay the found key" (option a). The walk branch now splays the stored key
 * it found, so the answer becomes the root and the next probe is O(1)-ish.
 *
 * Rows (expected values come from the ASSERTIONS of PLAN-u1 and from a sorted-array
 * reference written here; none of them is read back from the implementation):
 *   A1  read count does not grow with n. A Proxy counts numeric-index gets on _left / _right
 *       across one successor(1) call (predecessor mirrored). n in {2^14, 2^16}; every
 *       call after a warm one returns the neighbour, leaves it at the root, reads <= 32.
 *       RED on the old build (it reads n + 4 per call and leaves the root alone).
 *       Controls (must PASS on any build): the warm call reads >= n (the counter works);
 *       the old build's walk-only body, pasted below and installed on an instance, reads
 *       >= n per call (so the <= 32 bound really separates the two bodies).
 *   A2  oracle + Law 3. Seeds 1..8 x 20000 ops at capacity 512 against a sorted-array
 *       reference (first-written zero sign wins): every return Object.is-equal; a returned
 *       key is the root afterwards (RED on old for the walked case); an undefined return on
 *       a non-empty tree leaves the max (min) key at the root; _version +1 exactly (no bump
 *       on an empty tree); slot-0 NIL clean; BST order + conservation every 64 ops; coverage
 *       floor per direction (root-is-answer, walked, none each > 0). One value-only row
 *       (no root check) passes on the old build. Must-fail control: a non-strict (>=)
 *       reference mismatches the tree > 0 times. Law 3: bad keys throw [lite-logn], an
 *       empty tree returns undefined, and in both cases the state bytes are identical.
 *   A3  signed zero: the STORED key is returned, so -0 / +0 come back Object.is-identical
 *       and the root key keeps the first-written sign.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { SplayTree } from '../LogN.js';

// --- helpers ----------------------------------------------------------------

// mulberry32 -- seeded 32-bit-exact PRNG (Math.imul + |0 keep every step in int32).
function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Counting view over an Int32Array: counts numeric-index reads (string keys starting with a
// digit); writes pass through. Mirrors .handoff/research/2026-12-10-neon-eval/d1-splay/probe-d1.mjs.
function counted(arr, box) {
    return new Proxy(arr, {
        get(t, p) {
            if (typeof p === 'string' && p.length > 0) {
                const c = p.charCodeAt(0);
                if (c >= 48 && c <= 57) box.r++;
            }
            const v = t[p];
            return typeof v === 'function' ? v.bind(t) : v;
        },
        set(t, p, v) { t[p] = v; return true; },
    });
}

// CONTROL ONLY (never an expected value). The walk-only bodies of the OLD build, copied
// byte-for-byte from .handoff/frozen/u1/LogN-274c4d5-24c46b73.js, successor = lines
// 3584-3595, predecessor = lines 3604-3615.
const walkOnly = {
    successor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return undefined;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        const r = this._root, K = this._key, L = this._left, R = this._right;
        if (K[r] > key) return K[r];              // root is already the smallest key > key
        let t = R[r];                             // else: min of the right subtree
        if (t === 0) return undefined;
        while (L[t] !== 0) t = L[t];
        return K[t];
    },
    predecessor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return undefined;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        const r = this._root, K = this._key, L = this._left, R = this._right;
        if (K[r] < key) return K[r];              // root is already the largest key < key
        let t = L[r];                             // else: max of the left subtree
        if (t === 0) return undefined;
        while (R[t] !== 0) t = R[t];
        return K[t];
    },
};

// Ascending insert + get(1) leaves 1 at the root with 2 as the deep min of its right subtree;
// descending insert + get(n) is the mirror (predecessor of n is n - 1).
function build(dir, n) {
    const t = new SplayTree(n);
    if (dir === 'succ') { for (let i = 1; i <= n; i++) t.set(i, i); t.get(1); }
    else { for (let i = n; i >= 1; i--) t.set(i, i); t.get(n); }
    return t;
}

// Call `method` (own override `fn` when given) `calls` times with `key` under the counting
// proxies; the real arrays are restored in a finally, then per-call data is returned.
function probeCalls(t, dir, key, calls, fn) {
    const L = t._left, R = t._right, K = t._key;
    const box = { r: 0 };
    const reads = [], rets = [], roots = [];
    if (fn) t[dir === 'succ' ? 'successor' : 'predecessor'] = fn;
    t._left = counted(L, box); t._right = counted(R, box);
    try {
        for (let i = 0; i < calls; i++) {
            const before = box.r;
            const got = dir === 'succ' ? t.successor(key) : t.predecessor(key);
            reads.push(box.r - before);
            rets.push(got);
            roots.push(K[t._root]);
        }
    } finally {
        t._left = L; t._right = R;
    }
    return { reads, rets, roots };
}

function snapshot(t) {
    const copy = (a) => Buffer.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return { root: t._root, version: t._version, hl: t._hl, hr: t._hr,
        key: copy(t._key), left: copy(t._left), right: copy(t._right) };
}
function assertSame(a, b, msg) {
    assert.equal(a.root, b.root, msg + ': _root');
    assert.equal(a.version, b.version, msg + ': _version');
    assert.equal(a.hl, b.hl, msg + ': _hl');
    assert.equal(a.hr, b.hr, msg + ': _hr');
    assert.ok(a.key.equals(b.key), msg + ': _key bytes');
    assert.ok(a.left.equals(b.left), msg + ': _left bytes');
    assert.ok(a.right.equals(b.right), msg + ': _right bytes');
}

// --- A1: the read count does not grow with n --------------------------------

for (const dir of ['succ', 'pred']) {
    for (const n of [1 << 14, 1 << 16]) {
        const name = dir === 'succ' ? 'successor' : 'predecessor';
        const key = dir === 'succ' ? 1 : n;
        const want = dir === 'succ' ? 2 : n - 1;

        // RED on the old build: it reads n + 4 per call and never moves the answer up.
        test(`A1 ${name} n=${n}: <= 32 reads per call, answer at the root`, () => {
            const t = build(dir, n);
            const { reads, rets, roots } = probeCalls(t, dir, key, 257);
            for (let i = 0; i < 257; i++) {
                assert.equal(rets[i], want, `call ${i} return`);
                assert.equal(roots[i], want, `call ${i} root key`);
            }
            const steady = reads.slice(1);
            assert.ok(Math.max(...steady) <= 32,
                `max reads per steady call ${Math.max(...steady)} must be <= 32 (n=${n})`);
        });

        // Control: the counter works -- the first (walking) call reads at least n.
        test(`A1 control ${name} n=${n}: the warm call reads >= n (counter works)`, () => {
            const t = build(dir, n);
            const { reads, rets } = probeCalls(t, dir, key, 1);
            assert.equal(rets[0], want);
            assert.ok(reads[0] >= n, `warm call read ${reads[0]}, expected >= ${n}`);
        });

        // Control: the old walk-only body, installed as an own property, reads >= n on every
        // call -- the structure never changes, so the <= 32 bound separates the two bodies.
        test(`A1 control ${name} n=${n}: the old walk-only body reads >= n per call`, () => {
            const t = build(dir, n);
            const { reads, rets } = probeCalls(t, dir, key, 8, walkOnly[name]);
            for (let i = 0; i < 8; i++) {
                assert.equal(rets[i], want, `control call ${i} return`);
                assert.ok(reads[i] >= n, `control call ${i} read ${reads[i]}, expected >= ${n}`);
            }
        });
    }
}

// --- A2: sorted-array oracle (seeded) + Law 3 -------------------------------

const CAP = 512;
const OPS = 20000;
const SOFT_MAX = 480;      // never fill past this many distinct keys (cap 512 has headroom)

// Key stream: exactly two draws per op, whatever the op does.
function pickKey(kr) {
    const a = kr(), b = kr();
    if (a < 0.50) return Math.floor(b * 201);                 // integers 0..200
    if (a < 0.70) return Math.floor(b * 201) + 0.5;           // x + 0.5
    if (a < 0.75) return b < 0.5 ? -0 : 0;                    // signed zeros
    if (a < 0.83) return 2147483648 + Math.floor(b * 50);     // 2^31 + k
    const c = Math.floor(b * 6);                              // absent / out-of-range queries
    if (c === 0) return Math.floor(b * 1e6 % 306) - 5;        // -5..300
    if (c === 1) return Math.floor(b * 1e6 % 300) + 0.25;     // x + 0.25
    if (c === 2) return -1e6;
    if (c === 3) return 1e6;
    if (c === 4) return 2147483648 + 100;
    return -0.5;
}

// Sorted-array reference. Stored keys keep the first-written sign; equality is `===`.
class Ref {
    constructor() { this.k = []; this.v = []; }
    lower(key) { let lo = 0, hi = this.k.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.k[m] < key) lo = m + 1; else hi = m; } return lo; }
    has(key) { const i = this.lower(key); return i < this.k.length && this.k[i] === key; }
    set(key, v) { const i = this.lower(key); if (i < this.k.length && this.k[i] === key) this.v[i] = v; else { this.k.splice(i, 0, key); this.v.splice(i, 0, v); } }
    get(key) { const i = this.lower(key); return i < this.k.length && this.k[i] === key ? this.v[i] : undefined; }
    del(key) { const i = this.lower(key); if (i < this.k.length && this.k[i] === key) { this.k.splice(i, 1); this.v.splice(i, 1); return true; } return false; }
    // strict: first stored key > key; non-strict: first stored key >= key
    succ(key, strict = true) { let i = this.lower(key); if (strict && i < this.k.length && this.k[i] === key) i++; return i < this.k.length ? this.k[i] : undefined; }
    // strict: last stored key < key; the non-strict form is predNonStrict (last key <= key)
    pred(key) { const i = this.lower(key) - 1; return i >= 0 ? this.k[i] : undefined; }
    predNonStrict(key) { const i = this.lower(key); if (i < this.k.length && this.k[i] === key) return this.k[i]; return i > 0 ? this.k[i - 1] : undefined; }
}

// In-order walk of the real arrays (explicit stack): returns the keys, throws on a cycle.
function inOrder(t) {
    const out = [], st = [];
    let n = t._root, guard = 0;
    while (n !== 0 || st.length) {
        while (n !== 0) { st.push(n); n = t._left[n]; if (++guard > CAP * 4) throw new Error('cycle'); }
        n = st.pop();
        out.push(t._key[n]);
        n = t._right[n];
    }
    return out;
}

// The last node on the search path for `key` (the node a top-down splay brings to the root).
function pathLast(t, key) {
    let n = t._root;
    for (;;) {
        const k = t._key[n];
        const next = key < k ? t._left[n] : key > k ? t._right[n] : 0;
        if (next === 0) return n;
        n = next;
    }
}

function runOracle(seed, ops, rootChecks) {
    const opr = mulberry32((Math.imul(seed, 0x9E3779B1) ^ 0xA5A5A5A5) | 0);
    const keyr = mulberry32((Math.imul(seed, 0x85EBCA6B) + 0x1234567) | 0);
    const t = new SplayTree(CAP);
    const ref = new Ref();
    const cov = { succ: { root: 0, walked: 0, none: 0 }, pred: { root: 0, walked: 0, none: 0 } };
    let nonStrictMismatch = 0;
    for (let i = 0; i < ops; i++) {
        const o = opr();
        const key = pickKey(keyr);
        const ctx = `seed ${seed} op ${i} key ${Object.is(key, -0) ? '-0' : key}`;
        if (o < 0.30) {
            if (ref.has(key) || ref.k.length < SOFT_MAX) { t.set(key, i); ref.set(key, i); }
        } else if (o < 0.45) {
            assert.equal(t.delete(key), ref.del(key), ctx + ' delete');
        } else if (o < 0.52) {
            assert.equal(t.get(key), ref.get(key), ctx + ' get');
        } else if (o < 0.57) {
            assert.equal(t.has(key), ref.has(key), ctx + ' has');
        } else {
            const isSucc = o < 0.78;
            const nonEmpty = ref.k.length > 0;
            const v0 = t._version;
            const last = nonEmpty ? pathLast(t, key) : 0;
            const lastKey = nonEmpty ? t._key[last] : 0;
            const want = isSucc ? ref.succ(key) : ref.pred(key);
            const got = isSucc ? t.successor(key) : t.predecessor(key);
            assert.ok(Object.is(got, want), `${ctx} ${isSucc ? 'successor' : 'predecessor'}: got ${got} want ${want}`);
            const alt = isSucc ? ref.succ(key, false) : ref.predNonStrict(key);
            if (!Object.is(got, alt)) nonStrictMismatch++;
            assert.equal(t._version, nonEmpty ? ((v0 + 1) | 0) : v0, ctx + ' version bump');
            const c = cov[isSucc ? 'succ' : 'pred'];
            if (want === undefined) c.none++;
            else if (isSucc ? lastKey > key : lastKey < key) c.root++;
            else c.walked++;
            if (rootChecks && nonEmpty) {
                const rk = t._key[t._root];
                if (want !== undefined) assert.ok(Object.is(rk, want), `${ctx} root key ${rk} must be the returned ${want}`);
                else assert.ok(Object.is(rk, isSucc ? ref.k[ref.k.length - 1] : ref.k[0]), `${ctx} root key must be the ${isSucc ? 'max' : 'min'}`);
            }
        }
        assert.ok(t._left[0] === 0 && t._right[0] === 0, ctx + ' NIL header clean');
        if ((i & 63) === 63) {
            const ks = inOrder(t);
            assert.equal(ks.length, ref.k.length, ctx + ' node count');
            for (let j = 0; j < ks.length; j++) assert.ok(Object.is(ks[j], ref.k[j]), `${ctx} in-order[${j}] ${ks[j]} vs ${ref.k[j]}`);
            assert.equal(t.size, ref.k.length, ctx + ' size');
            assert.equal(t._pool.activeSlots + t._pool.freeListLength, t._pool.capacity, ctx + ' conservation');
        }
    }
    return { cov, nonStrictMismatch };
}

for (let seed = 1; seed <= 8; seed++) {
    // RED on the old build via the root checks (a returned key is not left at the root).
    test(`A2 seed ${seed}: ${OPS} ops, successor / predecessor oracle incl. root + coverage`, () => {
        const { cov } = runOracle(seed, OPS, true);
        for (const d of ['succ', 'pred']) {
            assert.ok(cov[d].root > 0, `${d} root-is-answer coverage ${cov[d].root}`);
            assert.ok(cov[d].walked > 0, `${d} walked coverage ${cov[d].walked}`);
            assert.ok(cov[d].none > 0, `${d} none coverage ${cov[d].none}`);
        }
    });
}

// Value / version / NIL / BST-order checks only (no root check): holds on the old build too.
test('A2 value-only row (no root check): seed 1', () => {
    runOracle(1, OPS, false);
});

// Must-fail control: a non-strict (>=, <=) reference disagrees with the tree, so the strict
// comparison above really discriminates.
test('A2 control: a non-strict reference mismatches the tree > 0 times', () => {
    const { nonStrictMismatch } = runOracle(9, 4000, false);
    assert.ok(nonStrictMismatch > 0, 'non-strict reference never differed: the oracle cannot see strictness');
});

const BAD = [NaN, Infinity, -Infinity, '1', 1n, Symbol('k'), undefined, null];

test('A2 Law 3: bad keys throw [lite-logn] and leave the state bytes identical (non-empty tree)', () => {
    const t = new SplayTree(64);
    for (let i = 1; i <= 40; i++) t.set(i * 3, i);
    t.get(30);
    for (const m of ['successor', 'predecessor']) {
        for (const bad of BAD) {
            const before = snapshot(t);
            assert.throws(() => t[m](bad), /\[lite-logn\]/, `${m}(${String(bad)})`);
            assertSame(before, snapshot(t), `${m}(${String(bad)})`);
        }
    }
});

test('A2 Law 3: an empty tree returns undefined; state bytes identical; bad keys still throw', () => {
    const t = new SplayTree(64);
    for (const m of ['successor', 'predecessor']) {
        for (const key of [0, -0, 5, -1e9, 0.5]) {
            const before = snapshot(t);
            assert.equal(t[m](key), undefined, `${m}(${key}) on empty`);
            assertSame(before, snapshot(t), `${m}(${key}) on empty`);
        }
        for (const bad of BAD) {
            const before = snapshot(t);
            assert.throws(() => t[m](bad), /\[lite-logn\]/, `${m}(${String(bad)}) on empty`);
            assertSame(before, snapshot(t), `${m}(${String(bad)}) on empty`);
        }
    }
});

// --- A3: signed zero --------------------------------------------------------

test('A3 signed zero: set(-0) then set(0) -> the stored -0 comes back, and is the root key', () => {
    const t = new SplayTree(16);
    t.set(-0, 1); t.set(0, 2);
    assert.ok(Object.is(t.successor(-1), -0), 'successor(-1) must be -0');
    assert.ok(Object.is(t._key[t._root], -0), 'root key must be -0');
    assert.ok(Object.is(t.predecessor(1), -0), 'predecessor(1) must be -0');
    assert.ok(Object.is(t._key[t._root], -0), 'root key must stay -0');
});

test('A3 signed zero: set(0) then set(-0) -> the stored +0 comes back, and is the root key', () => {
    const t = new SplayTree(16);
    t.set(0, 1); t.set(-0, 2);
    assert.ok(Object.is(t.successor(-1), 0), 'successor(-1) must be +0');
    assert.ok(Object.is(t._key[t._root], 0), 'root key must be +0');
    assert.ok(Object.is(t.predecessor(1), 0), 'predecessor(1) must be +0');
    assert.ok(Object.is(t._key[t._root], 0), 'root key must stay +0');
});
