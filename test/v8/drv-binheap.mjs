// drv-binheap.mjs -- V8 bytecode driver for BinaryHeap ONLY (lite-utils 1.4.1 bytecode-budget.sh;
// test/LiteUtils.test.mjs section (h), LEDGER #61). Test tooling only: not shipped.
//
//   node drv-binheap.mjs [LogN.js]      (else $LOGN_LIB, else ../../LogN.js relative to this file)
//
// The names push / pop / changeKey / remove / _siftUp / _siftUpAt / _siftDown / _siftDownAt are not
// unique in LogN.js (MinMaxHeap, the meldable heaps and any preset of BinaryHeap define some of
// them), and bytecode-budget counts EVERY compiled function of a name. V8 compiles lazily and this
// driver constructs no class but BinaryHeap, so each name reads "1 match(es)" and the length is
// BinaryHeap's. drv-heap-collide.mjs is the control: one more class, two matches.
// Workload, fail-closed 2-ary layout check (exit 2) and the fixed 5 rounds: heap-work.mjs.
// Output: ONE line, last, written with fs.writeSync:
//   drv-binheap rounds=5 arity=2 acc=<int32>
import { writeSync } from 'node:fs';
import { heapLibUrl, heapWork, heapDie, HEAP_ROUNDS } from './heap-work.mjs';

const mod = await import(heapLibUrl());
if (typeof mod.BinaryHeap !== 'function') heapDie('drv-binheap', heapLibUrl() + ' does not export BinaryHeap');
const acc = heapWork('drv-binheap', mod.BinaryHeap, 2);
writeSync(1, 'drv-binheap rounds=' + HEAP_ROUNDS + ' arity=2 acc=' + acc + '\n');
