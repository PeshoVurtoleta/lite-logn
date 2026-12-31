/**
 * @zakkster/lite-logn -- random-access disclosure curve beyond the gated window (ROADMAP C4).
 *
 *     npm run bench:disclose                       # text table on stdout
 *     npm run bench:disclose -- --json out.json    # text on stdout + JSON to a file
 *     npm run bench:disclose -- --json -           # JSON on stdout, text on stderr
 *
 * Tier: REPORTED (LEDGER #40). This script gates nothing and is not part of `verify`.
 * Repo-only (benchmark/ is not in files[]). It imports only ../LogN.js and node: builtins.
 *
 * What it measures: 9 random-access op-rows from 2^14 (inside every row's gated witness
 * window, the anchor) out to 1e7, where the structure no longer fits in cache. The witness
 * (test/witness.mjs) cycles a precomputed index table, small for most rows, which keeps those
 * paths warm; here EVERY op draws a fresh index from an inline LCG, so the curve shows the real cache /
 * TLB cost of a uniformly random access (Law 9). No precomputed index table exists.
 *
 * Statistic: build outside the timer (pointer members filled from a seeded shuffled key
 * order, SortedArray in order); `warm` ops; K batches of B ops; a cell = median (min, max
 * kept) of the K per-batch ns/op. xAnchor = median(n) / median(sizes[0]). perLevel =
 * median / log2(n). bytes = the measured process.memoryUsage().arrayBuffers delta of the
 * built instance (after gc), checked against the row's bytesAt(n) (throw past 1.1x); a cell
 * whose bytesAt(n) exceeds capBytes (default 512 MiB) is skipped BEFORE allocating.
 * scavenges / majors = node:perf_hooks 'gc' entries whose start falls INSIDE a timed batch
 * of that cell (every gc() this script calls is outside those windows).
 *
 * Zero-box kernels: one monomorphic top-level kernel per row; the LCG state lives in an
 * Int32Array(1), the sink in a Float64Array(1); every key / index handed to the API is an
 * integer Smi; kernels return nothing.
 */

import { performance, PerformanceObserver, constants as PERF_CONSTANTS } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import os from 'node:os';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
    SortedArray, SkipList, Treap, Scapegoat, SplayTree, CartesianTree, WaveletTree, BPlusTree,
} from '../LogN.js';

// ---- constants ---------------------------------------------------------------------------

const MIB = 1048576;
const DEFAULT_SIZES = Object.freeze([16384, 1e5, 3e5, 1e6, 3e6, 1e7]);
const DEFAULT_BATCHES = 9;            // K (odd: the median is a real sample)
const DEFAULT_ITERS = 262144;         // B = 2^18 ops per batch
const DEFAULT_WARM = 262144;          // 2^18 warm-up ops per cell
const DEFAULT_CAP_BYTES = 512 * MIB;  // N3: ruled 512 MiB
const MAX_N = 0x03FFFFFE;             // SkipList.set row builds capacity n + 1 <= 2^26 - 1
const MAX_OPS = 0x40000000;           // iters / warm upper bound (2^30)
const LCG_SEED = 0x2545F491;          // kernel LCG start state (reset per cell)
const BYTES_SLACK = 1.1;              // measured bytes may not exceed 1.1 x bytesAt(n)
const HEAP_TA_MAX = 64;               // V8 keeps a typed array of <= 64 bytes on-heap (not in arrayBuffers)

const LCG = new Int32Array(1);        // kernel LCG state
const SINK = new Float64Array(1);     // kernel sink (keeps every result live)
const BUILD_RNG = new Int32Array(1);  // mulberry32 state for the (cold) build data

// ---- statistic ---------------------------------------------------------------------------

/**
 * Median of an odd-length array (or typed array) of finite numbers. Does not mutate the input.
 * Throws RangeError on empty or even-length input (no averaged "median" -- the published value
 * is always a real sample) and on a non-finite entry; TypeError on a non-array-like.
 * @param {ArrayLike<number>} xs
 * @returns {number}
 */
export function median(xs) {
    if (xs === null || typeof xs !== 'object' || typeof xs.length !== 'number') {
        throw new TypeError('[Disclosure] median expects an array of numbers');
    }
    const len = xs.length;
    if (len === 0) throw new RangeError('[Disclosure] median of an empty array');
    if ((len & 1) === 0) throw new RangeError('[Disclosure] median needs an odd length, got ' + len);
    const c = new Float64Array(len);
    for (let i = 0; i < len; i++) {
        const v = xs[i];
        if (typeof v !== 'number' || !Number.isFinite(v)) {
            throw new RangeError('[Disclosure] median entry ' + i + ' is not a finite number: ' + String(v));
        }
        c[i] = v;
    }
    c.sort();
    return c[len >> 1];
}

// ---- build data (cold) -------------------------------------------------------------------

function rnd01() {
    let t = BUILD_RNG[0] = (BUILD_RNG[0] + 0x6D2B79F5) | 0;  // mulberry32
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// A seeded Fisher-Yates permutation of 0..n-1 (build scratch; dropped after the build).
function shuffled(n, seed) {
    BUILD_RNG[0] = seed | 0;
    const a = new Int32Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    for (let i = n - 1; i > 0; i--) {
        const j = (rnd01() * (i + 1)) | 0;
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
}

// ~n-distinct integer values (sigma ~ (1 - 1/e) n), the witness source shape for the static rows.
function randomValues(n, seed) {
    BUILD_RNG[0] = seed | 0;
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = (rnd01() * n) | 0;
    return v;
}

function buildSortedArray(n) {
    const sa = new SortedArray(n);
    for (let i = 0; i < n; i++) sa.set(i, i);                 // in order (append path)
    return sa;
}
function buildSkipListGet(n) {
    const sl = new SkipList(n, (0x51ED ^ n) >>> 0);
    const p = shuffled(n, 0x33A5 ^ n);
    for (let i = 0; i < n; i++) sl.set(p[i], p[i]);
    return sl;
}
function buildSkipListSet(n) {
    const sl = new SkipList(n + 1, (0x71ED ^ n) >>> 0);       // n resident + 1 churn slot
    const p = shuffled(n, 0x99C3 ^ n);
    for (let i = 0; i < n; i++) sl.set(2 * p[i], p[i]);       // EVEN resident keys 0..2n-2
    return sl;
}
function buildTreap(n) {
    const tr = new Treap(n, (0x51ED ^ n) >>> 0);
    const p = shuffled(n, 0x7EA9 ^ n);
    for (let i = 0; i < n; i++) tr.set(p[i], p[i]);
    return tr;
}
function buildScapegoat(n) {
    const sg = new Scapegoat(n);
    const p = shuffled(n, 0x5C49 ^ n);
    for (let i = 0; i < n; i++) sg.set(p[i], p[i]);
    return sg;
}
function buildSplayTree(n) {
    const sp = new SplayTree(n);
    const p = shuffled(n, 0x5B1A ^ n);
    for (let i = 0; i < n; i++) sp.set(p[i], p[i]);
    return sp;
}
function buildCartesianTree(n) {
    return new CartesianTree(randomValues(n, 0x1234 ^ n), 'min');
}
function buildWaveletTree(n) {
    return new WaveletTree(randomValues(n, 0x1234 ^ n));
}
function buildBPlusTree(n) {
    const bt = new BPlusTree(n);
    const p = shuffled(n, 0xB1F1 ^ n);
    for (let i = 0; i < n; i++) bt.set(p[i], p[i]);
    return bt;
}

// ---- bytesAt (exact layout mirrors of the LogN.js constructors) --------------------------

function ab(bytes) { return bytes > HEAP_TA_MAX ? bytes : 0; }

function skipListBytes(cap) {
    let l = 1;
    while ((1 << l) < cap && l < 32) l++;                    // LogN.js _levelCap
    l += 1;
    const cols = l > 32 ? 32 : l;
    return ab(8 * (cap + 1)) * 2 + ab(4 * cols * (cap + 1)) + ab(4 * cols) + ab(4 * cap);
}
function ceilLog2(x) { let b = 0; while (2 ** b < x) b++; return b; }
function expectedDistinct(n) { return Math.round(n * (1 - Math.exp(n * Math.log1p(-1 / n)))); }

const bytesSortedArray = (n) => ab(8 * n) * 2;
const bytesSkipListGet = (n) => skipListBytes(n);
const bytesSkipListSet = (n) => skipListBytes(n + 1);
const bytesTreap = (n) => ab(8 * (n + 1)) * 2 + ab(4 * (n + 1)) * 4 + ab(4 * n);
const bytesScapegoat = (n) => ab(8 * (n + 1)) * 2 + ab(4 * (n + 1)) * 4 + ab(4 * n) * 2;
const bytesSplayTree = (n) => ab(8 * (n + 1)) * 2 + ab(4 * (n + 1)) * 2 + ab(4 * n);
const bytesCartesianTree = (n) => ab(8 * n) + ab(4 * n) * 4 + ab(4 * n * (ceilLog2(n) + 1));
function bytesWaveletTree(n) {
    const sigma = expectedDistinct(n);
    const L = Math.max(1, ceilLog2(sigma));
    const wpl = Math.ceil(n / 32);
    const blocks = Math.ceil(wpl / 4);
    return ab(4 * L * wpl) + ab(4 * L * (blocks + 1)) + ab(8 * sigma) + ab(4 * L);
}
// Leaf columns 2 x 128 + 2 x 4 + 1 B per leaf row, node columns 128 + 2 x 64 + 1 B per node row. The three scratch
// arrays (8, 16 and 32 B) stay on the V8 heap at every n, so they are not in arrayBuffers and not in this sum.
function bytesBPlusTree(n) {
    const leaves = n <= 16 ? 1 : n === 17 ? 2 : (n + 13) >>> 3;
    let nodes = 0;
    for (let x = leaves; x > 1; nodes += x) x = x < 16 ? 1 : x >>> 3;
    return ab(128 * leaves) * 2 + ab(4 * leaves) * 2 + ab(leaves) +
        ab(128 * nodes) + ab(64 * nodes) * 2 + ab(nodes);
}

// ---- kernels (hot; one per row, monomorphic) ---------------------------------------------

function kernelFloor(inst, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += ((s >>> 8) * n) / 16777216 | 0;
    }
    LCG[0] = s;
}

function kernelSortedArrayGet(sa, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += sa.get(((s >>> 8) * n) / 16777216 | 0);
    }
    LCG[0] = s;
}

function kernelSkipListGet(sl, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += sl.get(((s >>> 8) * n) / 16777216 | 0);
    }
    LCG[0] = s;
}

// One op = insert a fresh ODD key between two EVEN resident keys, then delete it (size steady).
function kernelSkipListSet(sl, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        const r = ((s >>> 8) * n) / 16777216 | 0;
        const k = 2 * r + 1;
        sl.set(k, r);
        sl.delete(k);
        SINK[0] += r;
    }
    LCG[0] = s;
}

function kernelTreapGet(tr, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += tr.get(((s >>> 8) * n) / 16777216 | 0);
    }
    LCG[0] = s;
}

function kernelScapegoatGet(sg, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += sg.get(((s >>> 8) * n) / 16777216 | 0);
    }
    LCG[0] = s;
}

function kernelSplayTreeGet(sp, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += sp.get(((s >>> 8) * n) / 16777216 | 0);
    }
    LCG[0] = s;
}

// Fresh [lo, hi] inside the witness window [1, n-2] every op (two draws, ordered).
function kernelCartesianTreeRangeMinIndex(ct, n, iters) {
    const m = n - 2;
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        const a = 1 + (((s >>> 8) * m) / 16777216 | 0);
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        const b = 1 + (((s >>> 8) * m) / 16777216 | 0);
        SINK[0] += a < b ? ct.rangeMinIndex(a, b) : ct.rangeMinIndex(b, a);
    }
    LCG[0] = s;
}

// The widest witness window [1, n-2], a fresh order statistic k in [0, n-3] every op.
function kernelWaveletTreeQuantile(wt, n, iters) {
    const hi = n - 2, span = n - 2;
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += wt.quantile(1, hi, ((s >>> 8) * span) / 16777216 | 0);
    }
    LCG[0] = s;
}

function kernelBPlusTreeGet(bt, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        SINK[0] += bt.get(((s >>> 8) * n) / 16777216 | 0);
    }
    LCG[0] = s;
}

// Must-fail control for the GC counter: the SortedArray.get kernel plus ONE Float64Array(16) per op.
function allocControlKernel(sa, n, iters) {
    let s = LCG[0];
    for (let i = 0; i < iters; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        const box = new Float64Array(16);
        box[0] = sa.get(((s >>> 8) * n) / 16777216 | 0);
        SINK[0] += box[0];
    }
    LCG[0] = s;
}

// ---- rows --------------------------------------------------------------------------------

function row(id, name, op, gatedTop, bytesAt) {
    return Object.freeze({ id, name, op, gatedTop, bytesAt });
}

/**
 * The 9 disclosed rows, in order. name / op equal the matching test/witness.mjs MEMBERS entry;
 * gatedTop = the max of that member's witness sweep (the gated window's top).
 */
export const ROWS = Object.freeze([
    row('SortedArray.get', 'SortedArray', 'get', 262144, bytesSortedArray),             // 2^18, witness.mjs SA_GET_SWEEP
    row('SkipList.get', 'SkipList', 'get', 131072, bytesSkipListGet),                   // 2^17, witness.mjs SL_GET_SWEEP
    row('SkipList.set', 'SkipList', 'set', 16384, bytesSkipListSet),                    // 2^14, witness.mjs SL_SET_SWEEP
    row('Treap.get', 'Treap', 'get', 131072, bytesTreap),                               // 2^17, witness.mjs TR_GET_SWEEP
    row('Scapegoat.get', 'Scapegoat', 'get', 131072, bytesScapegoat),                   // 2^17, witness.mjs SG_GET_SWEEP
    row('SplayTree.get', 'SplayTree', 'get', 131072, bytesSplayTree),                   // 2^17, witness.mjs SP_GET_SWEEP
    row('CartesianTree.rangeMinIndex', 'CartesianTree', 'rangeMinIndex', 262144, bytesCartesianTree), // 2^18, witness.mjs CT_SWEEP
    row('WaveletTree.quantile', 'WaveletTree', 'quantile', 262144, bytesWaveletTree),   // 2^18, witness.mjs WT_SWEEP
    row('BPlusTree.get', 'BPlusTree', 'get', 65536, bytesBPlusTree),                    // 2^16, witness.mjs BP_GET_SWEEP
]);

// Build + kernel per ROWS index (internal; ROWS stays the published descriptor).
const RUNNERS = [
    { build: buildSortedArray, kernel: kernelSortedArrayGet },
    { build: buildSkipListGet, kernel: kernelSkipListGet },
    { build: buildSkipListSet, kernel: kernelSkipListSet },
    { build: buildTreap, kernel: kernelTreapGet },
    { build: buildScapegoat, kernel: kernelScapegoatGet },
    { build: buildSplayTree, kernel: kernelSplayTreeGet },
    { build: buildCartesianTree, kernel: kernelCartesianTreeRangeMinIndex },
    { build: buildWaveletTree, kernel: kernelWaveletTreeQuantile },
    { build: buildBPlusTree, kernel: kernelBPlusTreeGet },
];
const CONTROL_ROW = Object.freeze({
    id: '__allocControl', name: 'SortedArray', op: 'get+Float64Array(16)', gatedTop: 0,
    bytesAt: bytesSortedArray, build: buildSortedArray, kernel: allocControlKernel,
});

// ---- options -----------------------------------------------------------------------------

const OPT_KEYS = ['sizes', 'batches', 'iters', 'warm', 'capBytes', 'allocControl', 'onBuilt'];

function editDistance(a, b) {
    const m = a.length, n = b.length;
    const d = [];
    for (let i = 0; i <= m; i++) { d.push([i]); }
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            const c = a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        }
    }
    return d[m][n];
}
function didYouMean(key, keys) {
    let best = null, bd = Infinity;
    for (const k of keys) { const e = editDistance(key, k); if (e < bd) { bd = e; best = k; } }
    return best !== null && bd <= 3 ? ' (did you mean "' + best + '"?)' : '';
}
function isOpsInt(x, lo) { return typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= MAX_OPS; }

function readOpts(opts) {
    if (opts === undefined) opts = {};
    if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) {
        throw new TypeError('[Disclosure] runDisclosure options must be a plain object');
    }
    const proto = Object.getPrototypeOf(opts);
    if (proto !== Object.prototype && proto !== null) {
        throw new TypeError('[Disclosure] runDisclosure options must be a plain object');
    }
    if (Object.getOwnPropertySymbols(opts).length > 0) {
        throw new TypeError('[Disclosure] runDisclosure options must not carry Symbol keys');
    }
    for (const k of Object.keys(opts)) {
        if (!OPT_KEYS.includes(k)) {
            throw new TypeError('[Disclosure] unknown option "' + k + '"' + didYouMean(k, OPT_KEYS));
        }
    }
    const own = (k) => (Object.hasOwn(opts, k) ? opts[k] : undefined);   // never read through the prototype chain
    const sizes = own('sizes') === undefined ? DEFAULT_SIZES : own('sizes');
    if (!Array.isArray(sizes) || sizes.length === 0) {
        throw new TypeError('[Disclosure] sizes must be a non-empty array');
    }
    for (const n of sizes) {
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 3 || n > MAX_N) {
            throw new RangeError('[Disclosure] every size must be an integer in [3, ' + MAX_N + '], got ' + String(n));
        }
    }
    const batches = own('batches') === undefined ? DEFAULT_BATCHES : own('batches');
    if (!isOpsInt(batches, 1)) throw new RangeError('[Disclosure] batches must be a positive integer, got ' + String(batches));
    const iters = own('iters') === undefined ? DEFAULT_ITERS : own('iters');
    if (!isOpsInt(iters, 1)) throw new RangeError('[Disclosure] iters must be an integer in [1, 2^30], got ' + String(iters));
    const warm = own('warm') === undefined ? DEFAULT_WARM : own('warm');
    if (!isOpsInt(warm, 0)) throw new RangeError('[Disclosure] warm must be an integer in [0, 2^30], got ' + String(warm));
    const capBytes = own('capBytes') === undefined ? DEFAULT_CAP_BYTES : own('capBytes');
    if (typeof capBytes !== 'number' || !Number.isFinite(capBytes) || !(capBytes > 0)) {
        throw new RangeError('[Disclosure] capBytes must be a finite number > 0, got ' + String(capBytes));
    }
    const allocControl = own('allocControl') === undefined ? false : own('allocControl');
    if (typeof allocControl !== 'boolean') throw new TypeError('[Disclosure] allocControl must be a boolean');
    const onBuilt = own('onBuilt') === undefined ? null : own('onBuilt');
    if (onBuilt !== null && typeof onBuilt !== 'function') throw new TypeError('[Disclosure] onBuilt must be a function');
    return { sizes: sizes.slice(), batches, iters, warm, capBytes, allocControl, onBuilt };
}

// ---- harness (cold) ----------------------------------------------------------------------

function resolveGc() {
    if (typeof globalThis.gc === 'function') return globalThis.gc;
    v8.setFlagsFromString('--expose-gc');
    const g = vm.runInNewContext('gc');
    if (typeof g !== 'function') throw new Error('[Disclosure] needs gc(): run under node --expose-gc');
    return g;
}

// Let pending gc perf entries (queued by Node after each GC) reach the observer callback.
async function flush() {
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
}

// gc + flush twice: backing stores of dead ArrayBuffers are released before arrayBuffers is read.
async function settle(gc) {
    gc();
    await flush();
    gc();
    await flush();
}

// K timed batches of `iters` ops; ns/op per batch into nsBuf, window [t0, t1] (ms) into win.
// Synchronous: no gc() and no await between the first t0 and the last t1.
function timeBatches(kernel, inst, n, K, iters, nsBuf, win) {
    for (let b = 0; b < K; b++) {
        const t0 = performance.now();
        kernel(inst, n, iters);
        const t1 = performance.now();
        win[2 * b] = t0;
        win[2 * b + 1] = t1;
        nsBuf[b] = ((t1 - t0) * 1e6) / iters;
    }
}

const GC_MINOR = PERF_CONSTANTS.NODE_PERFORMANCE_GC_MINOR;

async function measureCell(spec, n, o, gc, gcLog, nsBuf, win) {
    const est = spec.bytesAt(n);
    if (!Number.isFinite(est) || !(est > 0)) throw new Error('[Disclosure] ' + spec.id + ' n=' + n + ': bytesAt ' + est + ' is not a finite number > 0');
    if (!(est <= o.capBytes)) return { n, skipped: 'cap', estBytes: est };
    await settle(gc);
    const base = process.memoryUsage().arrayBuffers;
    let inst = spec.build(n);
    await settle(gc);
    const bytes = process.memoryUsage().arrayBuffers - base;
    if (!Number.isFinite(bytes) || !(bytes > 0)) {
        throw new Error('[Disclosure] ' + spec.id + ' n=' + n + ': measured arrayBuffers delta ' + bytes + ' is not > 0');
    }
    if (!(bytes <= BYTES_SLACK * est)) {
        throw new Error('[Disclosure] ' + spec.id + ' n=' + n + ': measured ' + bytes + ' B > ' + BYTES_SLACK +
            ' x bytesAt ' + est + ' B');
    }
    if (o.onBuilt !== null) o.onBuilt(inst, spec.id, n);
    gcLog.length = 0;
    LCG[0] = LCG_SEED;
    SINK[0] = 0;
    if (o.warm > 0) spec.kernel(inst, n, o.warm);
    timeBatches(spec.kernel, inst, n, o.batches, o.iters, nsBuf, win);
    inst = null;                                   // retain nothing past the cell
    await flush();
    let scavenges = 0, majors = 0;
    for (let i = 0; i < gcLog.length; i += 2) {
        const t = gcLog[i];
        for (let b = 0; b < o.batches; b++) {
            if (t >= win[2 * b] && t <= win[2 * b + 1]) {
                if (gcLog[i + 1] === GC_MINOR) scavenges++;
                else majors++;                     // major / incremental / weak-callback: any non-minor GC
                break;
            }
        }
    }
    gcLog.length = 0;
    const med = median(nsBuf);
    let min = Infinity, max = -Infinity;
    for (let b = 0; b < o.batches; b++) {
        if (nsBuf[b] < min) min = nsBuf[b];
        if (nsBuf[b] > max) max = nsBuf[b];
    }
    return {
        n, median: med, min, max, perLevel: med / Math.log2(n), xAnchor: null, bytes,
        scavenges, majors, inWindow: n <= spec.gatedTop,
    };
}

async function measureRow(spec, o, gc, gcLog, nsBuf, win) {
    const cells = [];
    for (const n of o.sizes) cells.push(await measureCell(spec, n, o, gc, gcLog, nsBuf, win));
    const anchor = cells[0].skipped === undefined ? cells[0].median : null;
    for (const c of cells) {
        if (c.skipped === undefined) c.xAnchor = anchor === null ? null : c.median / anchor;
    }
    return { row: spec.id, name: spec.name, op: spec.op, gatedTop: spec.gatedTop, cells };
}

/**
 * Run the disclosure grid. Every option is optional (see the file header for the defaults).
 * @param {{sizes?: number[], batches?: number, iters?: number, warm?: number, capBytes?: number,
 *          allocControl?: boolean, onBuilt?: (instance: object, rowId: string, n: number) => void}} [opts]
 * @returns {Promise<{meta: object, grid: number[], floor: number, rows: object[]}>}
 */
export async function runDisclosure(opts) {
    const o = readOpts(opts);
    median(new Float64Array(o.batches));          // even K fails here (RangeError) before any allocation
    const gc = resolveGc();
    const meta = {
        date: new Date().toISOString(),
        node: process.version,
        arch: process.arch,
        platform: process.platform,
        cpus: os.cpus().length,
        cpuModel: (os.cpus()[0] || { model: 'unknown' }).model,
        totalmem: os.totalmem(),
        load1Start: os.loadavg()[0],
        load1End: null,
        execArgv: process.execArgv.slice(),
        K: o.batches,
        B: o.iters,
        warm: o.warm,
        capBytes: o.capBytes,
        sizes: o.sizes.slice(),
    };
    if (process.env.QUIET_LOCK_HOST !== undefined) meta.QUIET_LOCK_HOST = process.env.QUIET_LOCK_HOST;
    if (process.env.QUIET_LOCK_WHY !== undefined) meta.QUIET_LOCK_WHY = process.env.QUIET_LOCK_WHY;

    const gcLog = [];
    const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
            const kind = e.detail !== undefined && e.detail !== null ? e.detail.kind : e.kind;
            gcLog.push(e.startTime, kind);
        }
    });
    obs.observe({ entryTypes: ['gc'] });
    const nsBuf = new Float64Array(o.batches);
    const win = new Float64Array(2 * o.batches);
    try {
        // Floor: the draw + sink alone, at sizes[0], measured once.
        await settle(gc);
        LCG[0] = LCG_SEED;
        SINK[0] = 0;
        if (o.warm > 0) kernelFloor(null, o.sizes[0], o.warm);
        timeBatches(kernelFloor, null, o.sizes[0], o.batches, o.iters, nsBuf, win);
        const floor = median(nsBuf);
        const rows = [];
        for (let r = 0; r < ROWS.length; r++) {
            const spec = {
                id: ROWS[r].id, name: ROWS[r].name, op: ROWS[r].op, gatedTop: ROWS[r].gatedTop,
                bytesAt: ROWS[r].bytesAt, build: RUNNERS[r].build, kernel: RUNNERS[r].kernel,
            };
            rows.push(await measureRow(spec, o, gc, gcLog, nsBuf, win));
        }
        if (o.allocControl) rows.push(await measureRow(CONTROL_ROW, o, gc, gcLog, nsBuf, win));
        meta.load1End = os.loadavg()[0];
        return { meta, grid: o.sizes.slice(), floor, rows };
    } finally {
        obs.disconnect();
    }
}

// ---- CLI ---------------------------------------------------------------------------------

const FLAGS = ['--json', '--sizes', '--batches', '--iters', '--warm', '--cap-mib', '--alloc-control'];

function flagNumber(flag, s) {
    const v = Number(s);
    if (s === undefined || s === '' || !Number.isFinite(v)) {
        throw new TypeError('[Disclosure] ' + flag + ' needs a number, got ' + String(s));
    }
    return v;
}

/**
 * Parse CLI arguments (process.argv.slice(2)). Returns { json, opts }: json is the --json target
 * (a path, '-' for stdout, or null); opts is a runDisclosure options object. Unknown flags throw
 * with a did-you-mean hint.
 * @param {string[]} argv
 * @returns {{json: string|null, opts: object}}
 */
export function parseArgs(argv) {
    if (!Array.isArray(argv)) throw new TypeError('[Disclosure] parseArgs expects an array of strings');
    let json = null;
    const opts = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--json') {
            const v = argv[++i];
            if (typeof v !== 'string' || v === '') throw new TypeError('[Disclosure] --json needs <path|->');
            json = v;
        } else if (a === '--sizes') {
            const v = argv[++i];
            if (typeof v !== 'string' || v === '') throw new TypeError('[Disclosure] --sizes needs a comma list');
            opts.sizes = v.split(',').map((x) => flagNumber('--sizes', x));
        } else if (a === '--batches') {
            opts.batches = flagNumber(a, argv[++i]);
        } else if (a === '--iters') {
            opts.iters = flagNumber(a, argv[++i]);
        } else if (a === '--warm') {
            opts.warm = flagNumber(a, argv[++i]);
        } else if (a === '--cap-mib') {
            const mib = Number(argv[++i]);
            if (!Number.isFinite(mib) || !(mib > 0)) {
                throw new RangeError('[Disclosure] --cap-mib needs a finite number > 0, got ' + String(argv[i]));
            }
            opts.capBytes = mib * MIB;
        } else if (a === '--alloc-control') {
            opts.allocControl = true;
        } else {
            throw new TypeError('[Disclosure] unknown argument "' + String(a) + '"' + didYouMean(String(a), FLAGS));
        }
    }
    return { json, opts };
}

function pad(s, w) { s = String(s); return s.length >= w ? s : ' '.repeat(w - s.length) + s; }
function fmt(x, d) { return x === null ? '-' : x.toFixed(d); }

function renderText(res) {
    const m = res.meta;
    const out = [];
    out.push('lite-logn C4 disclosure (REPORTED, not gated) -- random access beyond the gated window');
    out.push('date ' + m.date + '  node ' + m.node + '  ' + m.platform + '/' + m.arch + '  cpus ' + m.cpus +
        '  totalmem ' + (m.totalmem / MIB).toFixed(0) + ' MiB');
    out.push('load1 start ' + m.load1Start.toFixed(2) + '  end ' + fmt(m.load1End, 2) + '  K ' + m.K + '  B ' + m.B +
        '  warm ' + m.warm + '  cap ' + (m.capBytes / MIB).toFixed(0) + ' MiB' +
        (m.QUIET_LOCK_HOST !== undefined ? '  host ' + m.QUIET_LOCK_HOST : ''));
    out.push('floor (LCG draw + sink, no structure op) median ' + res.floor.toFixed(2) + ' ns/op');
    out.push('cell = median ns/op over K batches [min, max]; * = inside the gated witness window; xAnchor = median / median(' +
        res.grid[0] + ')');
    out.push('! = GC inside the timed window (scavenges or majors > 0): cell excluded from README per A3');
    for (const r of res.rows) {
        out.push('');
        out.push(r.row + '  (gated window top ' + r.gatedTop + ')');
        out.push(pad('n', 10) + pad('median', 10) + pad('min', 10) + pad('max', 10) + pad('ns/lvl', 9) +
            pad('xAnchor', 9) + pad('MiB', 9) + pad('scav', 6) + pad('major', 6));
        for (const c of r.cells) {
            if (c.skipped !== undefined) {
                out.push(pad(c.n, 10) + '   skipped (' + c.skipped + '): bytesAt ' + (c.estBytes / MIB).toFixed(1) + ' MiB');
                continue;
            }
            const gcMark = c.scavenges > 0 || c.majors > 0 ? '!' : '';
            out.push(pad(c.n, 10) + pad(c.median.toFixed(1) + gcMark + (c.inWindow ? '*' : ' '), 10) + pad(c.min.toFixed(1), 10) +
                pad(c.max.toFixed(1), 10) + pad(c.perLevel.toFixed(2), 9) + pad(fmt(c.xAnchor, 2), 9) +
                pad((c.bytes / MIB).toFixed(1), 9) + pad(c.scavenges, 6) + pad(c.majors, 6));
        }
    }
    return out.join('\n') + '\n';
}

async function main() {
    const { json, opts } = parseArgs(process.argv.slice(2));
    const res = await runDisclosure(opts);
    const text = renderText(res);
    if (json === '-') {
        process.stderr.write(text);
        process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    } else {
        process.stdout.write(text);
        if (json !== null) {
            mkdirSync(dirname(json), { recursive: true });
            writeFileSync(json, JSON.stringify(res, null, 2) + '\n');
            process.stdout.write('JSON written to ' + json + '\n');
        }
    }
}

// CLI only when this file is the process entry point; importing it has no side effects.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main().catch((e) => {
        process.stderr.write(String(e && e.stack ? e.stack : e) + '\n');
        process.exitCode = 1;
    });
}
