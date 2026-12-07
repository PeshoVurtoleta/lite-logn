// drv-heap-collide.mjs -- the CONTROL of drv-binheap.mjs (test/LiteUtils.test.mjs section (h)).
// Test tooling only: not shipped, not a gate driver.
//
//   node drv-heap-collide.mjs [LogN.js]      (else $LOGN_LIB, else ../../LogN.js relative to this file)
//
// The same BinaryHeap workload (heap-work.mjs), then ONE more class is constructed and filled:
// MinMaxHeap, whose `push` and `_siftUp` share their names with BinaryHeap's. bytecode-budget must
// then read `push: 2 match(es)` and `_siftUp: 2 match(es)` (and still 1 match for the six names
// MinMaxHeap does not define). That is what gives the gate's "1 match(es)" assertion its meaning: a
// driver that lets a second same-named body compile is seen, never averaged in.
// Output: ONE line, last, written with fs.writeSync:
//   drv-heap-collide rounds=5 arity=2 acc=<int32> mm=<int32>
import { writeSync } from 'node:fs';
import { heapLibUrl, heapWork, heapDie, HEAP_ROUNDS } from './heap-work.mjs';

const mod = await import(heapLibUrl());
if (typeof mod.BinaryHeap !== 'function') heapDie('drv-heap-collide', heapLibUrl() + ' does not export BinaryHeap');
if (typeof mod.MinMaxHeap !== 'function') heapDie('drv-heap-collide', heapLibUrl() + ' does not export MinMaxHeap');
const acc = heapWork('drv-heap-collide', mod.BinaryHeap, 2);

const MM_N = 2048;
const mm = new mod.MinMaxHeap(MM_N);
let s = 54321;
let mmAcc = 0;
for (let r = 0; r < HEAP_ROUNDS; r++) {
    for (let i = 0; i < MM_N; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        mm.push(i, (s >>> 12) & 0xFFFFF);
    }
    for (let i = 0; i < MM_N; i++) mmAcc = (Math.imul(mmAcc, 31) + mm.popMin()) | 0;
}
if (mm.size !== 0) heapDie('drv-heap-collide', 'MinMaxHeap did not drain (size ' + mm.size + ')');
writeSync(1, 'drv-heap-collide rounds=' + HEAP_ROUNDS + ' arity=2 acc=' + acc + ' mm=' + mmAcc + '\n');
