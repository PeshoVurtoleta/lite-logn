/**
 * @zakkster/lite-logn -- ONE BPlusTree allocation lane in ONE fresh process. test/perf/FullCaller.test.mjs starts
 * it; it prints one JSON line of readings and judges none of them.
 *
 *     node <flags> test/perf/FullCaller.mjs <absolute library path> <lane> <long|short|heap>
 *
 * `long` / `short`: scavenges, counted by measureRun of test/perf/Kinds.mjs under the flags of a Kinds shard.
 *   long   4,096,000 warm-up operations, then exactly 16,777,216 measured ones.
 *   short  1,228,800 warm-up operations, then as many as every Kinds lane.
 * An operation of `write` is one delete and one set, of every other lane one call.
 *   ordinary/<op>  the calls alone in their loop, numbers read from a Float64Array.
 *   crowded/<op>   the same loop behind 16 rounds of the five functions of Fillers.mjs, which take up nearly
 *                  all of the budget V8 has for inlining calls into one function.
 * AFTER the lane the same counter reads a loop that allocates one number per operation, in the same process:
 * `box` over the operations of a Kinds lane, `boxLong` over those of `long`. They are the scale and the control.
 *
 * `heap` (lane ordinary/write only): heapUsed over 1,000,000 writes, needs a 64 MB semi-space, see heapLane.
 *
 * FAILS CLOSED: exit 2 without a line on a missing flag, an unknown lane, a wrong answer of the tree in any
 * chunk, a wrong tree at the end, or (long / short) a major GC. Repo-only: not in package.json files[].
 */

import { PerformanceObserver, constants } from 'node:perf_hooks';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHUNK, MEAS_CHUNKS, WARM_CHUNKS, makeInputs, measureRun, teethOneBox, teethOneBoxState } from './Kinds.mjs';
import { parseFlags, pinnedSemiSpaceOk, pretenuringOff } from './Flags.mjs';
import { mixAdd, mixPair, mixShift, mixSwap, mixTurn } from './Fillers.mjs';

const KEYS = 8192;                       // distinct fractional keys, in a fixed shuffled order
const KEY_MASK = KEYS - 1;
const LIVE = KEYS / 2;                   // keys in the tree at any time
const LIVE_MASK = LIVE - 1;
const PARTS = KEYS / CHUNK;              // the answers repeat after this many chunks
const LENGTHS = {
    long: { warm: 10, chunks: 16777216 / CHUNK },
    short: { warm: 3, chunks: MEAS_CHUNKS },
};

const settle = () => new Promise((r) => setTimeout(r, 60));
let majors = 0;
let minors = 0;
new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
        if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) majors++;
        else if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MINOR) minors++;
    }
}).observe({ entryTypes: ['gc'] });

// --- the lanes: 2048 operations each, one sum of answers per call ------------------------------------------

function write(st, IN, base, sink) {
    const t = st.tree, K = st.K, V = st.V;
    let a = 0;
    for (let j = 0; j < CHUNK; j++) {
        const p = (base + j) & KEY_MASK, q = (p + LIVE) & KEY_MASK;
        if (t.delete(K[p])) a += 1;
        t.set(K[q], V[q]);
    }
    sink[0] = a;
}
function has(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0;
    for (let j = 0; j < CHUNK; j++) if (t.has(K[(base + j) & KEY_MASK])) a += 1;
    sink[0] = a;
}
function rank(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0;
    for (let j = 0; j < CHUNK; j++) a += t.rank(K[(base + j) & KEY_MASK]);
    sink[0] = a;
}

// Written out per operation: a shared loop with a callback would be another caller.
function crowdedWrite(st, IN, base, sink) {
    const t = st.tree, K = st.K, V = st.V;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        const p = (base + j) & KEY_MASK, q = (p + LIVE) & KEY_MASK;
        if (t.delete(K[p])) a += 1;
        t.set(K[q], V[q]);
    }
    st.mix[0] = x;
    sink[0] = a;
}
function crowdedHas(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        if (t.has(K[(base + j) & KEY_MASK])) a += 1;
    }
    st.mix[0] = x;
    sink[0] = a;
}
function crowdedRank(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        a += t.rank(K[(base + j) & KEY_MASK]);
    }
    st.mix[0] = x;
    sink[0] = a;
}
function crowdedSelect(st, IN, base, sink) {
    const t = st.tree;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        const v = t.select((base + j) & LIVE_MASK);
        a += (v === undefined ? 0 : v);
    }
    st.mix[0] = x;
    sink[0] = a;
}
function crowdedGet(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        const v = t.get(K[(base + j) & LIVE_MASK]);
        a += (v === undefined ? 0 : v);
    }
    st.mix[0] = x;
    sink[0] = a;
}
function crowdedSuccessor(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        const v = t.successor(K[(base + j) & KEY_MASK]);
        a += (v === undefined ? 0 : v);
    }
    st.mix[0] = x;
    sink[0] = a;
}
function crowdedPredecessor(st, IN, base, sink) {
    const t = st.tree, K = st.K;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        const v = t.predecessor(K[(base + j) & KEY_MASK]);
        a += (v === undefined ? 0 : v);
    }
    st.mix[0] = x;
    sink[0] = a;
}
// The control of the crowded limits: no tree call, four numbers per operation that V8 has to allocate.
function crowdedFourBoxes(st, IN, base, sink) {
    const K = st.K, box = st.box;
    let a = 0, x = st.mix[0];
    for (let j = 0; j < CHUNK; j++) {
        for (let r = 0; r < 16; r++) { x = mixShift(x); x = mixAdd(x); x = mixPair(x); x = mixSwap(x); x = mixTurn(x); }
        const p = (base + j) & KEY_MASK;
        box[0] = K[p]; box[1] = K[p ^ 1]; box[2] = K[p ^ 2]; box[3] = K[p ^ 3];
        a += box[0] + box[1] + box[2] + box[3];
    }
    st.mix[0] = x;
    sink[0] = a;
}

// `answer(i)` is what operation i of a cycle adds to the sum, computed from the sorted keys, not by the tree.
const LANES = {
    'ordinary/write': { run: write, answer: () => 1 },
    'ordinary/has': { run: has, answer: (i) => (i < LIVE ? 1 : 0) },
    'ordinary/rank': { run: rank, answer: (i, m) => m.below(i) },
    'crowded/write': { run: crowdedWrite, answer: () => 1 },
    'crowded/has': { run: crowdedHas, answer: (i) => (i < LIVE ? 1 : 0) },
    'crowded/rank': { run: crowdedRank, answer: (i, m) => m.below(i) },
    'crowded/select': { run: crowdedSelect, answer: (i, m) => m.sorted[i & LIVE_MASK] },
    'crowded/get': { run: crowdedGet, answer: (i, m) => m.V[i & LIVE_MASK] },
    'crowded/successor': { run: crowdedSuccessor,
        answer: (i, m) => m.sorted[m.below(i) + (i < LIVE ? 1 : 0)] ?? 0 },
    'crowded/predecessor': { run: crowdedPredecessor, answer: (i, m) => m.sorted[m.below(i) - 1] ?? 0 },
    'crowded/four-boxes': { run: crowdedFourBoxes, answer: (i, m) => m.K[i] + m.K[i ^ 1] + m.K[i ^ 2] + m.K[i ^ 3] },
};

function fail(why) { throw new Error('[FullCaller] ' + why); }

// `n` distinct fractional keys in a fixed shuffled order, and a fractional value for each.
function fixture(n) {
    const K = new Float64Array(n), V = new Float64Array(n);
    for (let i = 0; i < n; i++) { K[i] = i * 1.5 + 0.25; V[i] = i + 0.5; }
    let s = 7;
    for (let i = n - 1; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        const j = (s >>> 8) % (i + 1), k = K[i];
        K[i] = K[j];
        K[j] = k;
    }
    return { K, V };
}

function laneState(BPlusTree, lane, length) {
    const { K, V } = fixture(KEYS);
    const tree = new BPlusTree(LIVE);
    for (let i = 0; i < LIVE; i++) tree.set(K[i], V[i]);
    const sorted = K.slice(0, LIVE).sort();
    const below = (i) => { let r = 0; while (r < LIVE && sorted[r] < K[i]) r++; return r; };
    const model = { K, V, sorted, below };
    const want = new Float64Array(PARTS);
    for (let c = 0; c < PARTS; c++) {
        let a = 0;                       // the lane's own order of additions, so the sums agree to the last bit
        for (let j = 0; j < CHUNK; j++) a += lane.answer(c * CHUNK + j, model);
        want[c] = a;
    }
    return { run: lane.run, tree, K, V, want, length, calls: new Int32Array(3),
        box: [{}, {}, {}, {}], mix: Int32Array.of(1) };
}

// The run function handed to measureRun: it turns that function's fixed number of calls into the length of the
// lane. calls = [calls so far, chunks so far, chunks with a wrong sum].
function paced(st, IN, base, sink) {
    const calls = st.calls, len = st.length, c = calls[0]++;
    const m = c - WARM_CHUNKS;
    let n = m < 0 ? len.warm
        : Math.floor((m + 1) * len.chunks / MEAS_CHUNKS) - Math.floor(m * len.chunks / MEAS_CHUNKS);
    for (; n > 0; n--) {
        const at = calls[1]++;
        st.run(st, IN, at * CHUNK, sink, 0);
        if (st.want !== null && sink[0] !== st.want[at % PARTS]) calls[2]++;
    }
}

async function countScavenges(st) {
    const scav = await measureRun(() => st, paced, 'frac');
    const chunks = st.length.warm * WARM_CHUNKS + st.length.chunks;
    if (st.calls[1] !== chunks) fail('ran ' + st.calls[1] + ' chunks, want ' + chunks);
    if (st.calls[2] !== 0) fail(st.calls[2] + ' chunks with a wrong sum of answers');
    return scav;
}

async function scavengeLane(BPlusTree, name, lengthName) {
    const flags = parseFlags(process.execArgv);
    if (!pinnedSemiSpaceOk(flags) || !pretenuringOff(flags)) fail('needs the flags of a Kinds shard');
    const length = LENGTHS[lengthName];
    const st = laneState(BPlusTree, LANES[name], length);
    await settle();
    majors = 0;
    const scav = await countScavenges(st);
    const laneMajors = majors;
    if (laneMajors !== 0) fail(laneMajors + ' major GCs in the lane: its scavenge count is not complete');

    // the tree at the end: `write` moved the window of live keys, no other lane may change anything
    const start = name.endsWith('/write') ? (st.calls[1] * CHUNK) & KEY_MASK : 0;
    if (st.tree.size !== LIVE) fail('size ' + st.tree.size);
    for (let i = 0; i < LIVE; i++) {
        const q = (start + i) & KEY_MASK;
        if (st.tree.get(st.K[q]) !== st.V[q]) fail('wrong value under key ' + st.K[q]);
    }

    const box = await measureRun(teethOneBoxState, teethOneBox, 'frac');
    const boxLong = lengthName !== 'long' ? null : await countScavenges({ run: teethOneBox, box: [{}],
        want: null, calls: new Int32Array(3), length });
    return { ops: length.chunks * CHUNK, scav, box, boxLong,
        inlineLimit: flags.get('max-inlined-bytecode-size') ?? null };
}

// --- heapUsed over 1,000,000 writes -------------------------------------------------------------------------

const HEAP_LIVE = 20000;
const HEAP_WRITES = 1000000;
// Writes between the 1,000 rejected calls and the measured ones. A rejected `set` makes V8 discard the optimized
// body of `set`; until it is compiled again the slower code allocates. On Node 26 V8 also compiles the loop and
// `delete` once more during the second million writes, with or without a rejected call. Both are lumps of memory
// that come once, not garbage per write, and each of them can go over the limit of 1 B per write on some Node line.
// The writes in between keep them out of the count; a smaller lump may still fall into it. A write that goes on
// allocating after a rejected call is counted in full.
const HEAP_SETTLE = 2000000;

function heapWrites(tree, K, V, at, n) {
    let p = at[0];
    for (let i = 0; i < n; i++) {
        let q = p + HEAP_LIVE;
        if (q >= 2 * HEAP_LIVE) q -= 2 * HEAP_LIVE;
        tree.delete(K[p]);
        tree.set(K[q], V[q]);
        if (++p === 2 * HEAP_LIVE) p = 0;
    }
    at[0] = p;
}
function heapBoxes(any, n) { for (let i = 0; i < n; i++) any[0] = i + 0.5; }

async function heapWindow(run) {
    globalThis.gc();
    await settle();
    majors = 0;
    minors = 0;
    const before = process.memoryUsage();
    run();
    const after = process.memoryUsage();
    await settle();
    return { majors, minors, heap: after.heapUsed - before.heapUsed,
        arrayBuffers: after.arrayBuffers - before.arrayBuffers };
}

async function heapLane(BPlusTree) {
    const flags = parseFlags(process.execArgv);
    if (typeof globalThis.gc !== 'function' || flags.get('min-semi-space-size') !== '64' ||
        flags.get('max-semi-space-size') !== '64') fail('heap needs --expose-gc and a 64 MB semi-space');
    const { K, V } = fixture(2 * HEAP_LIVE);
    const tree = new BPlusTree(HEAP_LIVE);
    const at = Int32Array.of(0);
    for (let i = 0; i < HEAP_LIVE; i++) tree.set(K[i], V[i]);
    heapWrites(tree, K, V, at, 4000000);
    let rejects = 0;
    for (let i = 0; i < 1000; i++) { try { tree.set(NaN, 1); } catch { rejects++; } }
    if (rejects !== 1000) fail('rejects ' + rejects);
    heapWrites(tree, K, V, at, HEAP_SETTLE);
    const writes = await heapWindow(() => heapWrites(tree, K, V, at, HEAP_WRITES));
    if (tree.size !== HEAP_LIVE) fail('size ' + tree.size);
    const any = [{}, 'a'];               // a slot of an array of mixed values holds a fractional number boxed
    heapBoxes(any, 4000000);
    const control = await heapWindow(() => heapBoxes(any, HEAP_WRITES));
    return { ops: HEAP_WRITES, writes, control };
}

// -------------------------------------------------------------------------------------------------------------

const [lib, name, lengthName, ...rest] = process.argv.slice(2);
try {
    if (typeof lib !== 'string' || !isAbsolute(lib)) fail('usage: <absolute library path> <lane> <long|short|heap>');
    if (rest.length !== 0 || !Object.hasOwn(LANES, name)) fail('unknown lane ' + String(name));
    if (lengthName !== 'heap' && !Object.hasOwn(LENGTHS, lengthName)) fail('unknown length ' + String(lengthName));
    if (lengthName === 'heap' && name !== 'ordinary/write') fail('heap measures ordinary/write only');
    const { BPlusTree } = await import(pathToFileURL(lib).href);
    const out = lengthName === 'heap' ? await heapLane(BPlusTree) : await scavengeLane(BPlusTree, name, lengthName);
    process.stdout.write(JSON.stringify({ node: process.versions.node, lane: name, length: lengthName, ...out }) + '\n',
        () => process.exit(0));
} catch (e) {
    process.stderr.write(String(e && e.stack ? e.stack : e) + '\n', () => process.exit(2));
}
