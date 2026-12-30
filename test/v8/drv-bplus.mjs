// drv-bplus.mjs -- V8 bytecode driver for BPlusTree ONLY.
// Test tooling only: not shipped.
//
//   node drv-bplus.mjs [LogN.js]     (else $LOGN_LIB, else ../../LogN.js relative to this file)
//
// The names get / set / delete / clear are not unique in LogN.js (every ordered map defines them).
// V8 compiles lazily and this driver constructs no class but BPlusTree, so of LogN.js only
// BPlusTree's bodies are compiled; no function of this file is named like a method of the class.
// Node's own code compiles functions named `set` and `get` as well, so lite-utils 1.4.1
// bytecode-budget.sh answers NO-VERDICT for those two names (delete, _put, _remove, _setSlow and
// _delSlow read "1 match(es)"). For them read the --print-bytecode record itself: only
// BPlusTree's `set` holds the name `_put` in its constant pool, only its `get` holds `_lKey`.
// A build with no BPlusTree export is exit 2 with one line on stderr, never a number.
//
// One round, on one tree of capacity 4096 with fractional keys:
//   rising fill, emptied from the front      append rule, lazy front delete, first leaf freed
//   falling fill, emptied from the back      prepend rule, repairs at the last leaf
//   shuffled fill, read, overwrite, refuse   every split; a new key on the full tree throws
//   shuffled delete / set pairs, then drain  shares and fuses of leaves and nodes, root replaced
//   refill, clear                            clear() on a tall tree
// plus one bad key and one bad value. Fail closed (exit 2): a wrong size, a missing throw, a tree
// that never had two node levels, or one that is not a single leaf again after a drain. Rounds are
// FIXED at 5: a bytecode length does not depend on tier-up, and `acc` must be one number per build.
// Output: ONE line, last, written with fs.writeSync:
//   drv-bplus rounds=5 acc=<int32>
import { writeSync } from 'node:fs';
import { heapLibUrl, heapDie } from './heap-work.mjs';

const TAG = 'drv-bplus';
const ROUNDS = 5;
const N = 4096;

const mod = await import(heapLibUrl());
if (typeof mod.BPlusTree !== 'function') heapDie(TAG, heapLibUrl() + ' does not export BPlusTree');

// ---- inputs (cold, built once; Math.imul LCG) --------------------------------------------------
const KEYS = new Float64Array(N);       // rising, fractional, unique
const VALS = new Float64Array(N);
const MIX = new Uint32Array(N);         // two shuffles of 0 .. N-1
const MIX2 = new Uint32Array(N);
let seed = 12345;
function draw(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 8) % n;
}
for (let i = 0; i < N; i++) { KEYS[i] = i * 3 + 0.5; VALS[i] = i + 0.25; MIX[i] = i; MIX2[i] = i; }
for (const p of [MIX, MIX2]) {
    for (let i = N - 1; i > 0; i--) { const j = draw(i + 1), x = p[i]; p[i] = p[j]; p[j] = x; }
}

function must(ok, why) { if (!ok) heapDie(TAG, why); }
function throwsOn(tree, k, v) {
    try { tree.set(k, v); } catch { return true; }
    return false;
}
function emptied(tree) { return tree.size === 0 && tree._height === 0; }

function round(tree) {
    let acc = 0;
    for (let i = 0; i < N; i++) tree.set(KEYS[i], VALS[i]);
    must(tree.size === N && tree._height >= 2, 'rising fill: want size ' + N + ' and two node levels');
    for (let i = 0; i < N; i++) if (tree.delete(KEYS[i])) acc = (acc + i) | 0;
    must(emptied(tree), 'emptying from the front left entries or nodes');

    for (let i = N - 1; i >= 0; i--) tree.set(KEYS[i], VALS[i]);
    must(tree.size === N && tree._height >= 2, 'falling fill: want size ' + N + ' and two node levels');
    for (let i = N - 1; i >= 0; i--) if (tree.delete(KEYS[i])) acc = (Math.imul(acc, 31) + i) | 0;
    must(emptied(tree), 'emptying from the back left entries or nodes');

    for (let i = 0; i < N; i++) tree.set(KEYS[MIX[i]], VALS[i]);
    must(tree.size === N && tree._height >= 2, 'shuffled fill: want size ' + N + ' and two node levels');
    for (let i = 0; i < N; i++) acc = (Math.imul(acc, 31) + (tree.get(KEYS[i]) | 0)) | 0;
    for (let i = 0; i < N; i++) tree.set(KEYS[i], VALS[i]);
    must(tree.size === N, 'an overwrite changed the size');
    must(throwsOn(tree, -1, 0), 'a new key on a full tree did not throw');
    must(throwsOn(tree, NaN, 0) && throwsOn(tree, 0, NaN), 'a bad key or value did not throw');
    for (let i = 0; i < N; i++) {
        const k = KEYS[MIX2[i]];
        if (tree.delete(k)) acc = (acc + 1) | 0;
        if (tree.delete(k)) acc = (acc + 1000) | 0;
        tree.set(k + 1, i);
    }
    for (let i = 0; i < N; i++) if (tree.delete(KEYS[MIX[i]] + 1)) acc = (acc + MIX[i]) | 0;
    must(emptied(tree), 'the shuffled drain left entries or nodes');

    for (let i = 0; i < N; i++) tree.set(KEYS[MIX2[i]], VALS[i]);
    tree.clear();
    must(emptied(tree) && tree.get(KEYS[0]) === undefined, 'clear() left entries');
    return acc;
}

const tree = new mod.BPlusTree(N);
must(tree.capacity === N, 'capacity getter');
let total = 0;
for (let r = 0; r < ROUNDS; r++) total = (Math.imul(total, 31) + round(tree)) | 0;
writeSync(1, TAG + ' rounds=' + ROUNDS + ' acc=' + total + '\n');
