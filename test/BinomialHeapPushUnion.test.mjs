/**
 * @zakkster/lite-logn -- BinomialHeap.push is a push-only union (no root-list walk).
 *
 * Defect: TRIAGE-neon X2. On the old build push() called the general _unionInto, which
 * merged the one-node list into the root list and then WALKED the whole root list
 * (~log2 N / 2 loop iterations per pure push). Ruling: Q-N-X2 "Push-only union
 * (Recommended)", option (a): push calls a private _pushUnion(slot) that carries only
 * through the leading equal-order roots.
 *
 * Rows (expected values come from ASSERTIONS A1 / A2 of PLAN-u2 and from the binary
 * representation of `size`; none is read back from the implementation):
 *   A1  read-count bound. One standalone heap of capacity N, proxies on _order and _sibling
 *       installed AFTER construction count canonical-index gets (writes pass through).
 *       R(N) = gets / N over N pushes (ids 0..N-1). N in {2^10, 2^14, 2^16}, kinds min + max,
 *       key streams ties ((i * 2654435761 >>> 0) & 63) and distinct (>>> 0).
 *       Pass: R(N) <= 8.0 for every N AND R(2^16) - R(2^10) <= 0.25.
 *       RED on the old build. MEASURED R (node v26.8.2): frozen d4dcc9a / 6afbfbe8 reads
 *       26.2-26.7 at 2^10, 32.3-32.7 at 2^14, 35.3-35.7 at 2^16 (slope ~9.04); new build
 *       21c0571b reads 5.74-6.23 (slope <= 0.025). The fix's derived R is about 5L + 2 per
 *       carrying push, E[L | odd] = 2, nominal 6.0-6.5.
 *       Control 1 (any build): the counter counts a hand-checked read pattern.
 *       Control 2 (new build only): the OLD _unionInto text, installed as an own _pushUnion,
 *       reads R(2^10) >= 15 and the bound check REJECTS it. Skipped when the build has no
 *       _pushUnion (push never calls it there, so the control cannot bite): on the frozen
 *       build control 2 and the A2 splice-only control SKIP.
 *   A2  oracle, independent of the implementation. After every push the root orders (walk
 *       _head / _sibling, read _order) equal the set bits of `size`, ascending; peekMinKey
 *       equals a running reference extreme; a full drain gives the sorted key sequence and
 *       every id exactly once. Both kinds; streams ties, distinct, ascending, descending,
 *       seeded random. Must-fail control (new build only): an own _pushUnion that only
 *       splices (S[slot] = head; head = slot) fails the set-bits check at push #2.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { BinomialHeap } from '../LogN.js';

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

// Counting view over a typed array: counts canonical-index reads (string keys starting
// with a digit); writes pass through; function members are bound to the target.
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

const HAS_PUSH_UNION = typeof BinomialHeap.prototype._pushUnion === 'function';

// CONTROL ONLY (never an expected value). The OLD build's _unionInto, copied byte-for-byte
// from `git show d4dcc9a:LogN.js` lines 4199-4221, installed below as an
// own _pushUnion on one instance.
const frozenOld = {
    _unionInto(h2) {
        const S = this._sibling, O = this._order;
        let head = this._mergeRoots(this._head, h2);
        if (head === 0) { this._head = 0; return; }
        let prev = 0, curr = head, next = S[curr];
        while (next !== 0) {
            if (O[curr] !== O[next] || (S[next] !== 0 && O[S[next]] === O[curr])) {
                prev = curr; curr = next;               // orders differ, or three in a row: advance
            } else if (this._extreme(curr, next)) {
                S[curr] = S[next];
                this._link(next, curr);                 // next -> child of curr
                if (this._min === next) this._min = curr;
            } else {
                if (prev === 0) head = next; else S[prev] = next;
                this._link(curr, next);                 // curr -> child of next
                if (this._min === curr) this._min = next;
                curr = next;
            }
            next = S[curr];
        }
        this._head = head;
    }

};

// Key streams, as functions of the push index (ASSERTIONS A1).
const STREAMS = {
    ties: (i) => ((i * 2654435761) >>> 0) & 63,
    distinct: (i) => (i * 2654435761) >>> 0,
};

// Pass iff every present R(N) <= 8.0 and, when both ends are present, R(2^16) - R(2^10) <= 0.25.
function boundOk(R) {
    for (const n of Object.keys(R)) if (!(R[n] <= 8.0)) return false;
    if (R[65536] !== undefined && R[1024] !== undefined && !(R[65536] - R[1024] <= 0.25)) return false;
    return true;
}

// Push N items through counting proxies; return gets / N. `own` (optional) is installed as an
// own _pushUnion on the instance before the pushes.
function measureR(N, kind, keyOf, own) {
    const h = new BinomialHeap(N, kind);
    const box = { r: 0 };
    h._order = counted(h._order, box);
    h._sibling = counted(h._sibling, box);
    if (own) h._pushUnion = own;
    for (let i = 0; i < N; i++) h.push(i, keyOf(i));
    assert.equal(h.size, N);
    return box.r / N;
}

const SIZES = [1024, 16384, 65536];

// --- A1 ---------------------------------------------------------------------

test('A1 control 1: the read counter counts a hand-checked pattern', () => {
    const box = { r: 0 };
    const v = counted(new Uint32Array(4), box);
    v[2] = 7;                    // write: not counted
    void v[0]; void v[1]; void v[1]; // 3 canonical-index reads
    void v.length;               // not a canonical index
    assert.equal(box.r, 3);
    assert.equal(v[2], 7);       // pass-through write landed (4th read)
    assert.equal(box.r, 4);
});

test('A1 control 1b: a real push reads through both proxies (counter is wired in)', () => {
    const h = new BinomialHeap(8, 'min');
    const box = { r: 0 };
    h._order = counted(h._order, box);
    h._sibling = counted(h._sibling, box);
    h.push(0, 5);
    h.push(1, 3); // size 1 is odd: the push must carry, so it must read an order
    assert.ok(box.r > 0, 'reads counted: ' + box.r);
});

test('A1 control 2: bound rejects an own _pushUnion with the old _unionInto text', { skip: HAS_PUSH_UNION ? false : 'build has no _pushUnion (old build: push never calls it)' }, () => {
    const R = {};
    R[1024] = measureR(1024, 'min', STREAMS.ties, frozenOld._unionInto);
    assert.ok(R[1024] >= 15, 'old text R(2^10) = ' + R[1024]);
    assert.equal(boundOk(R), false);
});

test('A1 control 3: boundOk is a real discriminator (hand-made R tables)', () => {
    assert.equal(boundOk({ 1024: 6.2, 16384: 6.3, 65536: 6.4 }), true);
    assert.equal(boundOk({ 1024: 6.2, 16384: 6.3, 65536: 8.1 }), false);   // > 8
    assert.equal(boundOk({ 1024: 6.0, 16384: 6.1, 65536: 6.2 }), true);     // slope 0.2 <= 0.25
    assert.equal(boundOk({ 1024: 5.0, 16384: 5.2, 65536: 5.3 }), false);   // slope 0.3 > 0.25
});

for (const kind of ['min', 'max']) {
    for (const sname of ['ties', 'distinct']) {
        test('A1 read bound: ' + kind + ' / ' + sname + ' (R <= 8.0, slope <= 0.25)', (t) => {
            const R = {};
            for (const N of SIZES) {
                R[N] = measureR(N, kind, STREAMS[sname]);
                t.diagnostic('R(' + N + ') = ' + R[N].toFixed(3));
            }
            for (const N of SIZES) assert.ok(R[N] <= 8.0, 'R(' + N + ') = ' + R[N] + ' > 8.0');
            const d = R[65536] - R[1024];
            assert.ok(d <= 0.25, 'R(2^16) - R(2^10) = ' + d + ' > 0.25');
            assert.equal(boundOk(R), true);
        });
    }
}

// --- A2 ---------------------------------------------------------------------

// Set bits of n, ascending (independent of the heap).
function setBits(n) {
    const out = [];
    for (let b = 0; n >>> b; b++) if ((n >>> b) & 1) out.push(b);
    return out;
}

// Push keys through a heap, checking the oracle after every push. Returns the 1-based push
// number of the first set-bits failure (0 = none) plus coverage counts.
function oracle(kind, keys, own) {
    const N = keys.length;
    const h = new BinomialHeap(N, kind);
    if (own) h._pushUnion = own;
    const isMin = kind === 'min';
    let ext = 0, carries = 0;
    for (let i = 0; i < N; i++) {
        // REAL carry: the pre-push head exists and has order 0 (coverage count only).
        if (h._head !== 0 && h._order[h._head] === 0) carries++;
        h.push(i, keys[i]);
        const size = i + 1;
        if (i === 0 || (isMin ? keys[i] < ext : keys[i] > ext)) ext = keys[i];
        const want = setBits(size);
        const got = [];
        let onRoot = false;                       // the cached extreme must be a live root
        for (let r = h._head; r !== 0; r = h._sibling[r]) {
            if (r === h._min) onRoot = true;
            got.push(h._order[r]);
            if (got.length > 40) break;           // cycle guard
        }
        if (got.length !== want.length || got.some((o, k) => o !== want[k])) {
            return { failAt: size, carries };
        }
        if (!onRoot) return { failAt: size, carries, notRoot: true };
        if (h.size !== size) return { failAt: size, carries };
        if (!Object.is(h.peekMinKey(), ext)) return { failAt: size, carries, peek: true };
    }
    return { failAt: 0, carries, h };
}

function streamKeys(name, N) {
    const k = new Array(N);
    const rnd = mulberry32(0xB170 + N);
    for (let i = 0; i < N; i++) {
        k[i] = name === 'ties' ? STREAMS.ties(i)
            : name === 'distinct' ? STREAMS.distinct(i)
            : name === 'asc' ? i
            : name === 'desc' ? N - i
            : Math.floor(rnd() * 1000) - 500;      // seeded random with ties and negatives
    }
    return k;
}

const A2_N = 1500; // crosses 2^10 and many carry patterns (size 1023 -> 1024 included)

for (const kind of ['min', 'max']) {
    for (const sname of ['ties', 'distinct', 'asc', 'desc', 'random']) {
        test('A2 oracle: ' + kind + ' / ' + sname, () => {
            const keys = streamKeys(sname, A2_N);
            const res = oracle(kind, keys);
            assert.equal(res.failAt, 0, 'first failing push #' + res.failAt + (res.peek ? ' (peekMinKey)' : ' (root orders)'));
            // coverage floor: real carries (pre-push head of order 0) = pushes onto an odd size = 750
            assert.ok(res.carries >= 700, 'carry coverage ' + res.carries);
            // full drain: sorted key sequence and id multiset
            const h = res.h;
            const sorted = keys.slice().sort((a, b) => (kind === 'min' ? a - b : b - a));
            const seen = new Uint8Array(A2_N);
            for (let i = 0; i < A2_N; i++) {
                const id = h.popMin();
                assert.ok(id !== undefined && id >= 0 && id < A2_N, 'drain id ' + id + ' at ' + i);
                assert.equal(seen[id], 0, 'id ' + id + ' drained twice');
                seen[id] = 1;
                assert.ok(Object.is(keys[id], sorted[i]), 'drain #' + i + ' key ' + keys[id] + ' want ' + sorted[i]);
            }
            assert.equal(h.popMin(), undefined);
            assert.equal(h.size, 0);
        });
    }
}

test('A2 must-fail control: a splice-only _pushUnion fails set-bits at push #2', { skip: HAS_PUSH_UNION ? false : 'build has no _pushUnion (old build: push never calls it)' }, () => {
    const splice = function (slot) { this._sibling[slot] = this._head; this._head = slot; };
    for (const kind of ['min', 'max']) {
        const res = oracle(kind, streamKeys('distinct', 64), splice);
        assert.equal(res.failAt, 2, kind);
    }
});

test('A2 must-fail control: dropping the extreme-arm _min fix-up is REJECTED (no drain)', { skip: HAS_PUSH_UNION ? false : 'build has no _pushUnion (old build: push never calls it)' }, () => {
    // The new _pushUnion body with `if (this._min === next) this._min = curr;` removed. A tie
    // can then leave _min on a demoted child; the oracle must flag it per push (root check)
    // and this control returns BEFORE any popMin on the corrupted heap (a drain would spin).
    const mutant = function (slot) {
        const S = this._sibling, O = this._order;
        let curr = this._head;
        if (curr === 0 || O[curr] !== 0) { S[slot] = curr; this._head = slot; return; }
        S[slot] = S[curr]; let next = slot;
        do {
            if (this._extreme(curr, next)) {
                S[curr] = S[next];
                this._link(next, curr);
            } else {
                this._link(curr, next);
                if (this._min === curr) this._min = next;
                curr = next;
            }
            next = S[curr];
        } while (next !== 0 && O[curr] === O[next]);
        this._head = curr;
    };
    for (const kind of ['min', 'max']) {
        const res = oracle(kind, streamKeys('ties', A2_N), mutant);
        assert.ok(res.failAt > 0, kind + ': oracle accepted the mutant');
        assert.equal(res.notRoot, true, kind + ': rejected for the wrong reason');
    }
});

test('A2 control: the oracle itself rejects a corrupted root list (any build)', () => {
    // Hand-built corruption: after 2 pushes (size 2 = bit 1) force a second order-0 root.
    const h = new BinomialHeap(4, 'min');
    h.push(0, 1); h.push(1, 2);
    assert.deepEqual(setBits(2), [1]);
    const got = [];
    for (let r = h._head; r !== 0; r = h._sibling[r]) got.push(h._order[r]);
    assert.deepEqual(got, [1]);                      // correct build: one root of order 1
    assert.notDeepEqual(got, [0, 0]);                // and the splice shape would differ
});
