// drv-quadheap.mjs -- V8 bytecode driver for QuadHeap ONLY (lite-utils 1.4.1 bytecode-budget.sh;
// test/LiteUtils.test.mjs section (i), LEDGER #61). Test tooling only: not shipped.
//
//   node drv-quadheap.mjs [LogN.js]     (else $LOGN_LIB, else ../../LogN.js relative to this file)
//
// The names push / pop / changeKey / remove / _siftUp / _siftUpAt / _siftDown / _siftDownAt are not
// unique in LogN.js (BinaryHeap, MinMaxHeap and the meldable heaps define some or all of them), and
// bytecode-budget counts EVERY compiled function of a name. V8 compiles lazily and this driver
// constructs no class but QuadHeap, so each name reads "1 match(es)" and the length is QuadHeap's.
// Workload, fail-closed 4-ary layout check (exit 2) and the fixed 5 rounds: heap-work.mjs.
// A build with no QuadHeap export is exit 2 with one line on stderr, never a number.
// `acc` is ARITY-BLIND: it hashes the ids the workload pops, and on this workload a 4-ary and a
// 2-ary indexed heap pop the same ids in the same order, so QuadHeap prints the number
// drv-binheap.mjs prints for BinaryHeap (test/LiteUtils.test.mjs pins both to one constant). `acc`
// says the workload ran to the end with those answers; only heap-work's layout check tells a 4-ary
// heap from a 2-ary one.
// Output: ONE line, last, written with fs.writeSync:
//   drv-quadheap rounds=5 arity=4 acc=<int32>
import { writeSync } from 'node:fs';
import { heapLibUrl, heapWork, heapDie, HEAP_ROUNDS } from './heap-work.mjs';

const mod = await import(heapLibUrl());
if (typeof mod.QuadHeap !== 'function') heapDie('drv-quadheap', heapLibUrl() + ' does not export QuadHeap');
const acc = heapWork('drv-quadheap', mod.QuadHeap, 4);
writeSync(1, 'drv-quadheap rounds=' + HEAP_ROUNDS + ' arity=4 acc=' + acc + '\n');
