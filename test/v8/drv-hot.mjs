// drv-hot.mjs -- V8 diagnostics driver (lite-utils 1.4.1 tools; test/LiteUtils.test.mjs, test/tools/v8-diff.mjs).
// Warms SkipList.set/get/delete, Treap.set/get/delete and EulerTourTree link/cut so TurboFan and
// Maglev compile the _lcgNext callers (and the NodePool alloc/free behind them).
//
//   node drv-hot.mjs [LogN.js]      (else $LOGN_LIB, else ../../LogN.js relative to this file)
//   $LOGN_ROUNDS = rounds (default 200)
//   $LOGN_MARK=1  = allocation-diff mode: 100 warm rounds, then @@LITE-MARK start / end around
//                   ROUNDS measured rounds (written with fs.writeSync, never console.log)
// Deterministic: fixed seeds, keys from a fixed Math.imul LCG kept in an Int32Array.
import { pathToFileURL } from 'node:url';
import { writeSync } from 'node:fs';

const LIB = process.argv[2] || process.env.LOGN_LIB || '';
const url = LIB !== '' ? pathToFileURL(LIB).href : new URL('../../LogN.js', import.meta.url).href;
const { SkipList, Treap, EulerTourTree } = await import(url);

const N = 2048;
const ROUNDS = Number(process.env.LOGN_ROUNDS || 200);
if (!(Number.isInteger(ROUNDS) && ROUNDS >= 1 && ROUNDS <= 100000)) throw new RangeError('LOGN_ROUNDS');
const MARK = process.env.LOGN_MARK === '1';

const keys = new Int32Array(N);
let s = 12345;
for (let i = 0; i < N; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; keys[i] = s & 0xFFFFF; }

const sl = new SkipList(N, 7);
const tr = new Treap(N, 9);
const ett = new EulerTourTree(N, 'sum');

function round() {
    let acc = 0;
    for (let i = 0; i < N; i++) { sl.set(keys[i], i); tr.set(keys[i], i); }
    for (let i = 0; i < N; i++) {
        const v = sl.get(keys[i]); if (v !== undefined) acc = (acc + (v & 7)) | 0;
        const w = tr.get(keys[i]); if (w !== undefined) acc = (acc + (w & 7)) | 0;
    }
    for (let i = 0; i < N; i++) { sl.delete(keys[i]); tr.delete(keys[i]); }
    // ETT: a path 0-1-2-...-(N-1), then cut it all; link allocates arcs via _initArc.
    for (let v = 1; v < N; v++) ett.link(v - 1, v);
    for (let v = 1; v < N; v++) ett.cut(v - 1, v);
    return acc;
}

let total = 0;
if (MARK) {
    for (let r = 0; r < 100; r++) total = (total + round()) | 0;
    writeSync(1, '@@LITE-MARK start\n');
}
for (let r = 0; r < ROUNDS; r++) total = (total + round()) | 0;
if (MARK) writeSync(1, '@@LITE-MARK end\n');
console.log('drv-hot rounds=' + ROUNDS + ' acc=' + total);
