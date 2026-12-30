// Bench file for `alloc-per-op` of @zakkster/lite-utils: ONE cell of test/ForEachAlloc.test.mjs. No clock.
//   LOGN_FOREACH=<class | CTL0 | CTL1 | CTL2>,<frac | int>,<callbacks 1 .. 6>
//   node --expose-gc <flags of the test> alloc-per-op.mjs --json <sizes> test/tools/ForEachAllocBench.mjs
// One op of the lane is one `forEach` walk over ENTRIES entries, so bytes per entry = bytes per op / ENTRIES.
// CTL<k> is an object whose own `forEach` makes exactly k heap numbers per entry: the control. The k numbers
// must differ: V8 makes ONE object for a value that is computed once and stored twice.
import * as L from '../../LogN.js';

export const ENTRIES = 16;
const N = ENTRIES, SIDE = 4;

// N distinct numbers in a scrambled order (an odd multiplier is a permutation of 0 .. 2^20 - 1).
const num = (i, frac) => 1 + ((i * 387421) & 0xfffff) + (frac ? 0.37 : 0);
const map = (f, m) => { for (let i = 0; i < N; i++) m.set(num(i, f), num(i + N, f)); return m; };
const heap = (f, h) => { for (let i = 0; i < N; i++) h.push(i, num(i, f)); return h; };
// one popMin links the forest heaps into trees; the id comes straight back
const forest = (f, h) => { const id = heap(f, h).popMin(); h.push(id, num(2 * N, f)); return h; };
const line = (f, t, op) => { for (let i = 0; i < N; i++) t[op](i, num(i, f)); return t; };
const grid = (f, t, op) => { for (let i = 0; i < N; i++) t[op](i >> 2, i & 3, num(i, f)); return t; };
const control = (k) => {
    const keep = new Array(k * N + 1).fill(null);
    return {
        forEach() {
            for (let i = 0; i < N; i++) for (let j = 0; j < k; j++) keep[k * i + j] = k * i + j + 0.5;
        },
    };
};
const MAKE = {
    BinaryHeap: (f) => heap(f, new L.BinaryHeap(N)), QuadHeap: (f) => heap(f, new L.QuadHeap(N)),
    MinMaxHeap: (f) => heap(f, new L.MinMaxHeap(N)), BinomialHeap: (f) => forest(f, new L.BinomialHeap(N)),
    PairingHeap: (f) => forest(f, new L.PairingHeap(N)), FibonacciHeap: (f) => forest(f, new L.FibonacciHeap(N)),
    Fenwick: (f) => line(f, new L.Fenwick(N), 'set'),
    SegmentTree: (f) => line(f, new L.SegmentTree(N, 'sum'), 'update'),
    Fenwick2D: (f) => grid(f, new L.Fenwick2D(SIDE, SIDE), 'set'),
    SegmentTree2D: (f) => grid(f, new L.SegmentTree2D(SIDE, SIDE, 'sum'), 'update'),
    SkipList: (f) => map(f, new L.SkipList(N)), Treap: (f) => map(f, new L.Treap(N)),
    Scapegoat: (f) => map(f, new L.Scapegoat(N)), SplayTree: (f) => map(f, new L.SplayTree(N)),
    SortedArray: (f) => map(f, new L.SortedArray(N)), BPlusTree: (f) => map(f, new L.BPlusTree(N)),
    CTL0: () => control(0), CTL1: () => control(1), CTL2: () => control(2),
};

// Callbacks with different bodies; each stores into a typed array, so none of them allocates.
const S = new Float64Array(8);
const CB = [
    (a, b) => { S[0] = a; S[1] = b; }, (a, b) => { S[1] = a; S[2] = b; }, (a, b) => { S[2] = a; S[3] = b; },
    (a, b) => { S[3] = a; S[4] = b; }, (a, b) => { S[4] = a; S[5] = b; }, (a, b) => { S[5] = a; S[6] = b; },
];

export const lanes = {};
export function setup() {
    const [cls, kind, cbs, more] = (process.env.LOGN_FOREACH || '').split(',');
    if (!Object.hasOwn(MAKE, cls) || !/^(frac|int)$/.test(kind) || !/^[1-6]$/.test(cbs) || more !== undefined) {
        throw new Error('ForEachAllocBench: LOGN_FOREACH=' + process.env.LOGN_FOREACH);
    }
    const h = MAKE[cls](kind === 'frac'), used = CB.slice(0, +cbs);
    let k = 0;
    lanes.forEach = () => {                 // the callbacks take turns; each one arrives as a value, not a constant
        k = k + 1 === used.length ? 0 : k + 1;
        h.forEach(used[k]);
    };
}
