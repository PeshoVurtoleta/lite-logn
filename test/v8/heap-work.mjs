// heap-work.mjs -- the indexed-heap workload shared by the bytecode drivers of test/LiteUtils.test.mjs
// (drv-binheap.mjs, drv-heap-collide.mjs, drv-quadheap.mjs).
// Test tooling only: not shipped, never imported by LogN.js.
//
//   import { heapLibUrl, heapWork, heapDie, HEAP_ROUNDS } from './heap-work.mjs';
//   const mod = await import(heapLibUrl());
//   const acc = heapWork('drv-binheap', mod.BinaryHeap, 2);
//
// heapLibUrl(): the build is process.argv[2], else $LOGN_LIB, else ../../LogN.js relative to this file
// (the rule of drv-hot.mjs). bytecode-budget.sh runs a driver with no argument, so $LOGN_LIB is the
// only channel through the tool: the test sets it explicitly on every spawn and never inherits it.
//
// heapWork(tag, Class, arity) constructs ONLY `Class` (a min and a max heap of capacity 2048, plus
// one Class.build per kind and round), so V8, which compiles lazily, emits bytecode for that class's
// methods and for no same-named method of another class. No function of this file is named like a
// heap method (push, pop, changeKey, remove, _siftUp, _siftUpAt, _siftDown, _siftDownAt).
//
// Fail closed (exit 2, one line on stderr; the tool then reads NO-VERDICT, never WITHIN):
//   - Class is not a function, or arity is not 2 or 4;
//   - a live heap, after its first fill, is not laid out as `arity` (heap order of the private _key
//     column under the parent (i - 1) >> 1 for 2, (i - 1) >> 2 for 4; "both hold" is also refused);
//   - Class.build's result is not laid out as `arity`.
//
// One round, per live heap (N = 2048):
//   fill   push(i, K[i])                                  i = 0 .. N-1
//   hold   topKey + peek + pop + push(id, k + D[i])       N times (D < 0 for a max heap)
//   chg    changeKey(randomId, K2[i])                     N times  (sift up or down)
//   rmv    remove(randomId) + push(id, K3[i])             N / 2 times
//   drain  pop                                            N times (order-sensitive hash -> acc)
//   build  Class.build(kind, ids, K, N), then one pop
// Rounds are FIXED at HEAP_ROUNDS = 5 (no env knob): a bytecode length does not depend on tier-up,
// and `acc` must be one number per (build, class). Deterministic: keys from a fixed Math.imul LCG,
// kept in Float64Arrays (fractional doubles up to 2^32, unique inside K / K2 / K3).
import { writeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const HEAP_ROUNDS = 5;
const N = 2048;
const HALF = N >> 1;

export function heapDie(tag, why) {
    writeSync(2, tag + ': ' + why + '\n');
    process.exit(2);
}

export function heapLibUrl() {
    const lib = process.argv[2] || process.env.LOGN_LIB || '';
    return lib !== '' ? pathToFileURL(lib).href : new URL('../../LogN.js', import.meta.url).href;
}

// ---- inputs (cold, built once) ----------------------------------------------------------------
const IDSEQ = new Uint32Array(N);       // 0 .. N-1, the ids of build()
const IDS2 = new Int32Array(N);         // random ids in [0, N)
const K = new Float64Array(N);          // fill / build keys     r20 * 4096 + i + 0.5
const K2 = new Float64Array(N);         // changeKey keys        r20 * 4096 + i + 0.25
const K3 = new Float64Array(N);         // re-push keys          r20 * 4096 + i + 0.125
const INC = new Float64Array(N);        // hold increments (min heap), > 0, fractional
const NEG = new Float64Array(N);        // hold increments (max heap), < 0
let seed = 12345;
for (let i = 0; i < N; i++) {
    IDSEQ[i] = i;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0; K[i] = ((seed >>> 12) & 0xFFFFF) * 4096 + i + 0.5;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0; K2[i] = ((seed >>> 12) & 0xFFFFF) * 4096 + i + 0.25;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0; K3[i] = ((seed >>> 12) & 0xFFFFF) * 4096 + i + 0.125;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0; IDS2[i] = (seed >>> 12) & (N - 1);
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0; INC[i] = 1 + ((seed >>> 12) & 1023) + 0.5;
    NEG[i] = -INC[i];
}

// Heap order of the private _key column under each parent rule: 2, 4, 6 (both hold), 0 (neither),
// -1 (no Float64Array _key column, or a size outside [2, _key.length]).
function layoutOf(h, min) {
    const key = h._key, n = h.size;
    if (!(key instanceof Float64Array) || !(n >= 2 && n <= key.length)) return -1;
    let ok2 = 2, ok4 = 4;
    for (let i = 1; i < n; i++) {
        const k = key[i], p2 = key[(i - 1) >> 1], p4 = key[(i - 1) >> 2];
        if (min ? (p2 > k) : (p2 < k)) ok2 = 0;
        if (min ? (p4 > k) : (p4 < k)) ok4 = 0;
    }
    return ok2 + ok4;
}

// ---- phases (one function per phase, the heap is the argument) ---------------------------------
function fill(h) {
    for (let i = 0; i < N; i++) h.push(i, K[i]);
}
function hold(h, D) {
    let acc = 0;
    for (let i = 0; i < N; i++) {
        const k = h.topKey();
        const top = h.peek();
        const id = h.pop();
        if (top !== id) acc = (acc + 1) | 0;
        h.push(id, k + D[i]);
        acc = (acc + id) | 0;
    }
    return acc;
}
function chg(h) {
    for (let i = 0; i < N; i++) h.changeKey(IDS2[i], K2[i]);
}
function rmv(h) {
    let acc = 0;
    for (let i = 0; i < HALF; i++) {
        const id = IDS2[i];
        if (h.remove(id)) acc = (acc + 1) | 0;
        h.push(id, K3[i]);
    }
    return acc;
}
function drain(h) {
    let acc = 0;
    for (let i = 0; i < N; i++) acc = (Math.imul(acc, 31) + h.pop()) | 0;
    return acc;
}
function round(Class, hMin, hMax) {
    let acc = 0;
    fill(hMin); fill(hMax);
    acc = (acc + hold(hMin, INC)) | 0;
    acc = (acc + hold(hMax, NEG)) | 0;
    chg(hMin); chg(hMax);
    acc = (acc + rmv(hMin)) | 0;
    acc = (acc + rmv(hMax)) | 0;
    acc = (Math.imul(acc, 31) + drain(hMin)) | 0;
    acc = (Math.imul(acc, 31) + drain(hMax)) | 0;
    acc = (acc + (Class.build('min', IDSEQ, K, N).pop() | 0)) | 0;
    acc = (acc + (Class.build('max', IDSEQ, K, N).pop() | 0)) | 0;
    return acc;
}

/**
 * Run the workload on `Class` only and return its int32 `acc`. Exits 2 (heapDie) when the class is
 * not laid out as `arity`.
 */
export function heapWork(tag, Class, arity) {
    if (typeof Class !== 'function') heapDie(tag, 'the heap class is not a function (got ' + typeof Class + ')');
    if (arity !== 2 && arity !== 4) heapDie(tag, 'arity must be 2 or 4 (got ' + String(arity) + ')');
    const hMin = new Class(N, 'min');
    const hMax = new Class(N, 'max');
    // cold checks before any round: the layout of each live heap after one fill, and of each build
    fill(hMin);
    const layMin = layoutOf(hMin, true);
    fill(hMax);
    const layMax = layoutOf(hMax, false);
    const bMin = layoutOf(Class.build('min', IDSEQ, K, N), true);
    const bMax = layoutOf(Class.build('max', IDSEQ, K, N), false);
    if (layMin !== arity || layMax !== arity || bMin !== arity || bMax !== arity) {
        heapDie(tag, Class.name + ' must be laid out ' + arity + '-ary: layoutOf live min / max = ' + layMin + ' / ' + layMax +
            ', build min / max = ' + bMin + ' / ' + bMax + ' (2 / 4 = that arity, 6 = both, 0 = neither, -1 = no _key column)');
    }
    drain(hMin);
    drain(hMax);
    let total = 0;
    for (let r = 0; r < HEAP_ROUNDS; r++) total = (Math.imul(total, 31) + round(Class, hMin, hMax)) | 0;
    return total;
}
