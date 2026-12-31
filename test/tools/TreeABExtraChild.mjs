/**
 * @zakkster/lite-logn -- three more loads for the tree comparison: the measuring CHILD (spawned by TreeABExtra.mjs).
 *
 *     node --expose-gc [lane flags] test/tools/TreeABExtraChild.mjs <mode> <lane> <proc> <A> <T>
 *
 * <mode> check | report; <lane> run | scav; <proc> the 0-based process; <A> <T> the absolute paths of the staged
 * builds: the given LogN.js and its byte-equal copy. The child refuses (exit 2, nothing measured) unless node, its own
 * execArgv and its env are exactly what the lane needs, and any throw is exit 2 too. Exit 0 = every line was printed.
 *
 *   chain    12 columns: BATCH and CHAIN of six trees. Each has a tree of its own, filled and worn alike (TreeABChild's
 *            Keys and wearInto): a splay tree changes under `get`, so the second loop on one tree would find another
 *            tree than the first.
 *   full     4 columns: BPlusTree filled with n keys in rising order (up, upT) and in random order (rnd, rndT).
 *   window   6 columns: a tree with the low and the middle block in it, moved up twice by its own kernel before the
 *            first round, so that every key in it came and will go in the way that is timed.
 *   lookups  100,000 per round, a fresh random permutation of the live keys (of a part of them, if n is larger; more
 *            than one, if n is smaller). A round of window is one move, n operations; ten moves below n = 100,000.
 *   keys     fractional, all different; values are integers. Every column plays the same lists.
 *   round    every column once, in columnOrder(round, columns) order, gc() before each.
 *   oracle   the checksum of every round is computed from the plain key lists before a tree plays them; a column that
 *            differs ends the run with exit 2. After the rounds every tree must hold exactly the expected entries.
 *   clock    process.hrtime.bigint() around the calls of one column in one round. Mode check prints no time.
 *   warm-up  whole unprinted rounds of every load at n = 10,000 before the first printed one: three in report, one in
 *            check.
 *
 * BATCH against CHAIN. Both loops look up q[i + (dep & z)]; z is a byte read from memory and is always 0, so both
 * look up q[i]. The one difference in the text is the last line of the body: `dep = i` in BATCH, `dep = r` in CHAIN. i
 * and r are 32-bit integers that both loops have at hand, and `dep & z` lies in 0..255 for either, so what V8 must do
 * for the index is one AND, one ADD and one bounds check in both. (`at | 0` belongs to it: without it V8 keeps i as a
 * tagged value, and BATCH alone has to check and untag dep every time.) Only in CHAIN does the address of the next key
 * depend on the answer before it. One call of a kernel is 10,000 lookups; the first of each waits for nothing.
 * The splay tree is the exception: `get` moves the key to the root, where the next lookup starts, so sp.BATCH waits for
 * the lookup before it too. sp.CHAIN/sp.BATCH does not show what waiting costs, and bp.BATCH/sp.BATCH compares lookups
 * that can overlap with lookups that cannot.
 *
 * Lane scav is TreeABChild's: a 1 MB semi-space, no background compiles, 4,000,000 warm-up operations or more, then
 * 2^20 inside one v8.GCProfiler window. One boxed key per operation (16 bytes) shows as 16 scavenges or so. All 22
 * kernels are counted, then one that boxes on purpose.
 *
 * Importing this file measures nothing.
 */

import { realpathSync } from 'node:fs';
import { loadavg } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import v8 from 'node:v8';
import { walk } from './BPlusTreeWalk.mjs';
import { columnOrder, nsPerOp } from './HeapABStat.mjs';
import { Keys, Lists, execArgvOf, risingLists, sameContents, wearInto } from './TreeABChild.mjs';
import { SCAV_OPS, TEETH, TREE_NODE, retainLine, scavLine } from './TreeABStat.mjs';
import {
    COLUMNS, LOADS, MODES, SIZES, hostLine, orderOf, processesOf, roundsOf, rowLine, shapeLine,
} from './TreeABExtra.mjs';

const ARGC = 5;
const WARM_N = 10000;
const WARM_ROUNDS = 3;
const QUIESCE_MS = 3000;
const LOOKUPS = 100000;                    // lookups per round of chain and full
const CALLS = 10;                          // kernel calls they are played in
const PRE_MOVES = 2;                       // moves of the window before its first round
const SCAV_N = 16384;                      // tree size of the scav lane
const SCAV_WARM = 4000000;                 // operations of a kernel there before its window opens, rounded up
const SCAV_CALL = 1024;                    // lookups, or pairs of a delete and an insert, per kernel call there

function fail(why) { throw new Error(why); }

/** Why this child must not run (a message), or null when it may. Pure. */
export function childRefusal(argv, version, execArgv, env) {
    if (argv.length !== ARGC) return 'takes exactly ' + ARGC + ' arguments: <mode> <lane> <proc> <A> <T>, got ' +
        argv.length;
    const mode = argv[0], lane = argv[1];
    if (MODES.indexOf(mode) < 0) return 'unknown mode "' + mode + '"';
    if (lane !== 'run' && lane !== 'scav') return 'unknown lane "' + lane + '"';
    const procs = lane === 'scav' ? 1 : processesOf(mode);
    if (!/^[0-9]$/.test(argv[2]) || Number(argv[2]) >= procs) return 'proc must be an integer in [0, ' + procs +
        '), got "' + argv[2] + '"';
    for (let i = 3; i < ARGC; i++) if (!argv[i].startsWith('/')) return 'build path "' + argv[i] + '" must be absolute';
    if (version !== TREE_NODE) return 'needs node ' + TREE_NODE + ', this is ' + String(version);
    const want = execArgvOf(lane).join(' ');
    if (execArgv.join(' ') !== want) return 'execArgv of lane ' + lane + ' must be [' + want + '], got [' +
        execArgv.join(' ') + ']';
    for (const k of Object.keys(env)) {
        if (k === 'NODE_OPTIONS' || k.startsWith('LOGN_')) return k + ' is set: the env must not pick flags or builds';
    }
    return null;
}

// --- the classes under test (bound once per process, from the staged builds) --------------------------

let BP = null, BP_T = null, TR = null, SG = null, SK = null, SP = null;

function mk_bp(cap) { return new BP(cap); }
function mk_bpT(cap) { return new BP_T(cap); }
function mk_tr(cap) { return new TR(cap); }
function mk_sg(cap) { return new SG(cap); }
function mk_sk(cap) { return new SK(cap); }
function mk_sp(cap) { return new SP(cap); }

// --- the 22 kernels: one own literal per column and loop; every return value is an int32 ----------------
// L is a Gets (chain, full) or a Lists (window); a call plays the entries [at, at + m) of it.

function batch_bp(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = i;
    }
    return s;
}
function chain_bp(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = r;
    }
    return s;
}
function batch_bpT(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = i;
    }
    return s;
}
function chain_bpT(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = r;
    }
    return s;
}
function batch_tr(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = i;
    }
    return s;
}
function chain_tr(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = r;
    }
    return s;
}
function batch_sg(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = i;
    }
    return s;
}
function chain_sg(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = r;
    }
    return s;
}
function batch_sk(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = i;
    }
    return s;
}
function chain_sk(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = r;
    }
    return s;
}
function batch_sp(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = i;
    }
    return s;
}
function chain_sp(t, L, at, m) {
    const q = L.q, z = L.z[0], end = at + m;
    let s = 0, dep = 0;
    for (let i = at | 0; i < end; i++) {
        const r = t.get(q[i + (dep & z)]) | 0;
        s = (Math.imul(s, 31) + r) | 0;
        dep = r;
    }
    return s;
}

function full_up(t, L, at, m) {
    const q = L.q, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) s = (Math.imul(s, 31) + t.get(q[i])) | 0;
    return s;
}
function full_upT(t, L, at, m) {
    const q = L.q, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) s = (Math.imul(s, 31) + t.get(q[i])) | 0;
    return s;
}
function full_rnd(t, L, at, m) {
    const q = L.q, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) s = (Math.imul(s, 31) + t.get(q[i])) | 0;
    return s;
}
function full_rndT(t, L, at, m) {
    const q = L.q, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) s = (Math.imul(s, 31) + t.get(q[i])) | 0;
    return s;
}

function window_bp(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) {
        if (t.delete(dK[i])) hit++;
        t.set(aK[i], aV[i]);
    }
    return (Math.imul(hit, 31) + t.size) | 0;
}
function window_bpT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) {
        if (t.delete(dK[i])) hit++;
        t.set(aK[i], aV[i]);
    }
    return (Math.imul(hit, 31) + t.size) | 0;
}
function window_tr(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) {
        if (t.delete(dK[i])) hit++;
        t.set(aK[i], aV[i]);
    }
    return (Math.imul(hit, 31) + t.size) | 0;
}
function window_sg(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) {
        if (t.delete(dK[i])) hit++;
        t.set(aK[i], aV[i]);
    }
    return (Math.imul(hit, 31) + t.size) | 0;
}
function window_sk(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) {
        if (t.delete(dK[i])) hit++;
        t.set(aK[i], aV[i]);
    }
    return (Math.imul(hit, 31) + t.size) | 0;
}
function window_sp(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) {
        if (t.delete(dK[i])) hit++;
        t.set(aK[i], aV[i]);
    }
    return (Math.imul(hit, 31) + t.size) | 0;
}

// Tables indexed by column, in the order of COLUMNS[load]; main() and the test check the names against it.
const MK = {
    chain: [mk_bp, mk_bp, mk_bpT, mk_bpT, mk_tr, mk_tr, mk_sg, mk_sg, mk_sk, mk_sk, mk_sp, mk_sp],
    full: [mk_bp, mk_bpT, mk_bp, mk_bpT],
    window: [mk_bp, mk_bpT, mk_tr, mk_sg, mk_sk, mk_sp],
};
const KERNELS = {
    chain: [batch_bp, chain_bp, batch_bpT, chain_bpT, batch_tr, chain_tr, batch_sg, chain_sg, batch_sk, chain_sk,
        batch_sp, chain_sp],
    full: [full_up, full_upT, full_rnd, full_rndT],
    window: [window_bp, window_bpT, window_tr, window_sg, window_sk, window_sp],
};

/** The name a kernel must have: chain `bp.BATCH` -> batch_bp, full `up` -> full_up, window `bp` -> window_bp. */
export function kernelName(load, column) {
    const p = column.split('.');
    return load === 'chain' ? p[1].toLowerCase() + '_' + p[0] : load + '_' + column;
}

// The scav lane's must-fail control: one new double stored in an array of tagged elements per operation.
function teeth(box, m) {
    for (let i = 0; i < m; i++) box[i & 1023] = i + 0.5;
    return m | 0;
}

// --- lists --------------------------------------------------------------------------------------------

function fmix32(h) {                       // a bijection of the 32-bit integers
    h ^= h >>> 16;
    h = Math.imul(h, 0x85EBCA6B);
    h ^= h >>> 13;
    h = Math.imul(h, 0xC2B2AE35);
    h ^= h >>> 16;
    return h >>> 0;
}
function fold(sum, r) { return (Math.imul(sum, 31) + r) | 0; }

// Random integers in [0, k), from a seed of their own.
class Draws {
    constructor(salt) { this.d = fmix32(salt ^ 0x3C6EF372); }
    below(k) {
        this.d = (Math.imul(this.d, 1664525) + 1013904223) | 0;
        return fmix32(this.d) % k;
    }
}

/** The lookups of a round: keys in lookup order. `z` holds the 0 that the kernels of chain mask `dep` with. */
export class Gets {
    constructor(ops, call) {
        this.q = new Float64Array(ops);
        this.z = new Uint8Array(1);
        this.call = call;                  // entries per kernel call
        this.calls = ops / call;
        this.ops = ops;                    // operations of all calls
        this.sum = 0;                      // the checksum every column must return
    }
}

/**
 * `ops` lookups in calls of `call`: random permutations of the live keys { live, key, val }, one behind the other, the
 * last one cut off where `ops` ends. No key comes twice within one permutation.
 */
export function lookups(keys, ops, call, salt) {
    const L = new Gets(ops, call), n = keys.live, at = new Uint32Array(n), rnd = new Draws(salt);
    for (let i = 0; i < n; i++) at[i] = i;
    let s = 0;
    for (let i = 0; i < ops; i++) {
        const j = i % n, p = j + rnd.below(n - j), c = at[p];
        at[p] = at[j];
        at[j] = c;
        L.q[i] = keys.key[c];
        s = fold(s, keys.val[c]);
        if ((i + 1) % call === 0) { L.sum = fold(L.sum, s); s = 0; }
    }
    return L;
}

/**
 * The moving window: rising keys cut into blocks of `live` / 2. Block `low` is the next to be deleted, low + 1 stands
 * still, low + 2 is the next to come. No tree is involved. There are keys for the fill and `moves` moves.
 */
export class Blocks {
    constructor(live, moves, salt) {
        this.size = live / 2;              // keys per block
        this.live = live;
        this.low = 0;
        this.all = risingLists((moves + 2) * this.size);
        this.rnd = new Draws(salt);
    }

    /** The numbers of the keys of block b, in random order. */
    shuffled(b) {
        const m = this.size, at = new Uint32Array(m);
        for (let i = 0; i < m; i++) at[i] = b * m + i;
        for (let i = m - 1; i > 0; i--) {
            const p = this.rnd.below(i + 1), c = at[p];
            at[p] = at[i];
            at[i] = c;
        }
        return at;
    }

    // Block b goes into L.aK / L.aV from `at` on, in random order.
    come(L, at, b) {
        const s = this.shuffled(b);
        for (let i = 0; i < s.length; i++) { L.aK[at + i] = this.all.aK[s[i]]; L.aV[at + i] = this.all.aV[s[i]]; }
    }

    /** The first two blocks, one behind the other, each in random order. */
    fill() {
        const L = new Lists(0, this.live, 0);
        this.come(L, 0, 0);
        this.come(L, this.size, 1);
        return L;
    }

    /** `moves` moves of the window by one block, in calls of at most `call` pairs: a delete, then an insert. */
    move(moves, call) {
        const m = this.size, L = new Lists(0, moves * m, moves * m);
        L.call = Math.min(call, m);
        L.calls = moves * m / L.call;
        L.ops = 2 * moves * m;
        for (let k = 0; k < moves; k++, this.low++) {
            const s = this.shuffled(this.low);
            for (let i = 0; i < m; i++) L.dK[k * m + i] = this.all.aK[s[i]];
            this.come(L, k * m, this.low + 2);
        }
        for (let c = 0; c < L.calls; c++) L.sum = fold(L.sum, (Math.imul(L.call, 31) + this.live) | 0);
        return L;
    }

    /** The entries the tree must hold now, as sameContents() takes them. */
    now() {
        const from = this.low * this.size, to = from + this.live;
        return { live: this.live, key: this.all.aK.subarray(from, to), val: this.all.aV.subarray(from, to) };
    }
}

const NO_WEAR = new Lists(0, 0, 0);

/** { up, rnd }: the fill() list of `keys` in rising key order and as it is. */
export function fillsOf(keys) {
    const rnd = keys.fill(), n = rnd.aK.length, up = new Lists(0, n, 0);
    const at = new Uint32Array(n).map((_, i) => i).sort((a, b) => rnd.aK[a] - rnd.aK[b]);
    for (let i = 0; i < n; i++) { up.aK[i] = rnd.aK[at[i]]; up.aV[i] = rnd.aV[at[i]]; }
    return { up, rnd };
}

/** Moves of the window in one round: n operations each, 100,000 or more per round from n = 10,000 on. */
export function movesOf(n) { return n >= 100000 ? 1 : 10; }

// --- rounds -----------------------------------------------------------------------------------------

const EL = [0n];                           // elapsed ns of the last play()

function play(kernel, t, L) {
    const m = L.call, calls = L.calls;
    let sum = 0;
    const t0 = process.hrtime.bigint();
    for (let c = 0; c < calls; c++) sum = fold(sum, kernel(t, L, c * m, m));
    EL[0] = process.hrtime.bigint() - t0;
    return sum;
}

// Every column once; returns { column: ns/op }.
function runRound(load, n, round, L, trees) {
    const names = COLUMNS[load], ns = {};
    let wrong = '';
    for (const ci of columnOrder(round, names.length)) {
        globalThis.gc();
        const sum = play(KERNELS[load][ci], trees[ci], L);
        ns[names[ci]] = nsPerOp(EL[0], L.ops);
        if (sum !== L.sum) wrong += ' ' + names[ci] + '=' + sum;
    }
    if (wrong !== '') fail('checksum mismatch load=' + load + ' n=' + n + ' round=' + round + ': expected ' + L.sum +
        ', got' + wrong);
    return ns;
}

// One tree per column, built in an order that differs between processes.
function buildAll(load, order, build) {
    const trees = new Array(COLUMNS[load].length);
    for (const ci of columnOrder(order, trees.length)) trees[ci] = build(MK[load][ci], ci);
    return trees;
}

function checkAll(load, n, trees, keys) {
    for (let ci = 0; ci < trees.length; ci++) {
        if (!sameContents(trees[ci], keys)) fail('load=' + load + ' n=' + n + ': ' + COLUMNS[load][ci] +
            ' does not hold the expected entries');
    }
}

function runChain(n, salt, order, rounds, turn) {
    const keys = new Keys(n, n / 20, salt), fill = keys.fill(), wear = keys.wear();
    const trees = buildAll('chain', order, (mk) => wearInto(mk(n + n / 20), fill, wear));
    for (let round = 0; round < rounds; round++) {
        turn('chain', n, round, lookups(keys, LOOKUPS, LOOKUPS / CALLS, 1000 * (salt + 1) + round), trees);
    }
    checkAll('chain', n, trees, keys);
}

function runFull(n, salt, order, rounds, turn, shape) {
    const keys = new Keys(n, 0, salt), fills = fillsOf(keys);
    const trees = buildAll('full', order, (mk, ci) => wearInto(mk(n), ci < 2 ? fills.up : fills.rnd, NO_WEAR));
    const shapes = trees.map((t) => { const w = walk(t); return { entries: t.size, leaves: w.leaves,
        height: w.height }; });
    for (const ci of [0, 2]) {
        if (JSON.stringify(shapes[ci]) !== JSON.stringify(shapes[ci + 1])) fail('load=full n=' + n + ': ' +
            COLUMNS.full[ci] + ' and its twin have different shapes');
        shape({ n, fill: COLUMNS.full[ci], ...shapes[ci] });
    }
    for (let round = 0; round < rounds; round++) {
        turn('full', n, round, lookups(keys, LOOKUPS, LOOKUPS / CALLS, 1000 * (salt + 2) + round), trees);
    }
    checkAll('full', n, trees, keys);
}

function runWindow(n, salt, order, rounds, turn) {
    const moves = movesOf(n), call = Math.min(n / 20, 5000);
    const blocks = new Blocks(n, PRE_MOVES + rounds * moves, salt), fill = blocks.fill();
    const before = blocks.move(PRE_MOVES, call);
    const trees = buildAll('window', order, (mk, ci) => {
        const t = wearInto(mk(n + n / 20), fill, NO_WEAR);
        if (play(KERNELS.window[ci], t, before) !== before.sum) fail('load=window n=' + n + ': checksum mismatch in ' +
            COLUMNS.window[ci] + ' before the first round');
        return t;
    });
    for (let round = 0; round < rounds; round++) turn('window', n, round, blocks.move(moves, call), trees);
    checkAll('window', n, trees, blocks.now());
}

function out(line) { process.stdout.write(line + '\n'); }

// arrayBuffers after two forced collections: the second starts only once the first one's sweep is done.
function buffersNow() {
    globalThis.gc();
    globalThis.gc();
    return process.memoryUsage().arrayBuffers;
}

async function runLane(mode, proc) {
    const start = buffersNow();
    if (mode !== 'check') await new Promise((r) => setTimeout(r, QUIESCE_MS));
    const all = (n, salt, rounds, turn, shape) => {
        runChain(n, salt, proc, rounds, turn);
        runFull(n, salt + 1, proc, rounds, turn, shape);
        runWindow(n, salt + 2, proc, rounds, turn);
    };
    all(WARM_N, 7000 + 10 * proc, mode === 'check' ? 1 : WARM_ROUNDS, runRound, () => {});
    for (const n of SIZES[mode]) {
        all(n, n + 10 * proc, roundsOf(mode), (load, size, round, L, trees) => {
            const o = { proc, load, n: size, round, sum: L.sum };
            if (mode !== 'check') out(hostLine({ ...o, load1: loadavg()[0] }));
            const ns = runRound(load, size, round, L, trees), ran = Object.keys(ns).join(',');
            // the line prints orderOf(load, round); ns was filled in the order that really ran
            if (ran !== orderOf(load, round).join(',')) fail('measured in the order ' + ran);
            const raw = rowLine('RAW', { ...o, vals: ns });
            out(mode === 'check' ? rowLine('STEP', o) : raw);      // check builds the timed line too, unprinted
        }, (o) => out(shapeLine({ proc, ...o })));
    }
    out(retainLine('run', proc, start, buffersNow()));
}

// --- the scav lane ----------------------------------------------------------------------------------

function countScavenges(run) {
    globalThis.gc();
    const prof = new v8.GCProfiler();
    prof.start();
    run();
    const profile = prof.stop();
    if (profile === undefined || !Array.isArray(profile.statistics)) fail('GCProfiler.stop() returned no statistics');
    return profile.statistics.filter((s) => /^(?:Scavenge|Minor)/.test(String(s.gcType))).length;
}

// Every kernel of one load. A function of its own, so that its lists are dead when it returns.
function scavLoad(load) {
    let warm, counted, build, held;
    if (load === 'window') {
        const moves = Math.ceil(SCAV_WARM / SCAV_N), blocks = new Blocks(SCAV_N, moves + SCAV_OPS / SCAV_N, 3);
        const fill = blocks.fill();
        warm = blocks.move(moves, SCAV_CALL);
        counted = blocks.move(SCAV_OPS / SCAV_N, SCAV_CALL);
        held = blocks.now();
        build = (mk) => wearInto(mk(SCAV_N + SCAV_CALL), fill, NO_WEAR);
    } else {
        const keys = new Keys(SCAV_N, SCAV_CALL, 1), fills = fillsOf(keys);
        const wear = load === 'chain' ? keys.wear() : NO_WEAR;
        warm = lookups(keys, Math.ceil(SCAV_WARM / SCAV_CALL) * SCAV_CALL, SCAV_CALL, 5);
        counted = lookups(keys, SCAV_OPS, SCAV_CALL, 6);
        held = keys;
        build = (mk, ci) => wearInto(mk(SCAV_N + SCAV_CALL), load === 'full' && ci < 2 ? fills.up : fills.rnd, wear);
    }
    for (let ci = 0; ci < COLUMNS[load].length; ci++) {
        const name = load + '.' + COLUMNS[load][ci], t = build(MK[load][ci], ci), run = KERNELS[load][ci];
        if (play(run, t, warm) !== warm.sum) fail('scav: checksum mismatch in the warm-up of ' + name);
        let sum = 0;
        const got = countScavenges(() => { sum = play(run, t, counted); });
        if (sum !== counted.sum || !sameContents(t, held)) fail('scav: checksum mismatch in ' + name);
        out(scavLine(name, counted.ops, got));
    }
}

function runScav() {
    const start = buffersNow();
    for (const load of LOADS) scavLoad(load);
    const box = new Array(1024).fill(null);
    teeth(box, SCAV_OPS);
    out(scavLine(TEETH, SCAV_OPS, countScavenges(() => { teeth(box, SCAV_OPS); })));
    out(retainLine('scav', 0, start, buffersNow()));
}

// --- start ------------------------------------------------------------------------------------------

// One small tree per class and build and one of each kind of list, alive for the life of the process: V8 drops
// optimized code once the last object of a shape it relies on dies, and a load's die before the next load starts.
const HELD = [];

/** Binds the classes to the module namespaces of builds A and T. One call per process. */
export function bindBuilds(A, T) {
    if (HELD.length !== 0) fail('bindBuilds: the builds are already bound');
    const of = (mod, name) => (typeof mod[name] === 'function' ? mod[name] : fail('a build does not export ' + name));
    [BP, TR, SG, SK, SP] = ['BPlusTree', 'Treap', 'Scapegoat', 'SkipList', 'SplayTree'].map((name) => of(A, name));
    BP_T = of(T, 'BPlusTree');
    if (BP === BP_T) fail('bindBuilds: the two builds must be two modules');
    for (const mk of MK.window) HELD.push(mk(8).set(0.5, 1));
    HELD.push(new Gets(1, 1), new Lists(1, 1, 1));
}

/** The kernels and the constructors, { load: [function per column] } each, for tests. */
export function tablesOf() {
    const copy = (o) => Object.fromEntries(LOADS.map((load) => [load, o[load].slice()]));
    return { make: copy(MK), kernels: copy(KERNELS) };
}

async function main() {
    const argv = process.argv.slice(2);
    try {
        const why = childRefusal(argv, process.version, process.execArgv, process.env);
        if (why !== null) fail(why + ' (nothing measured)');
        for (const load of LOADS) {
            if (KERNELS[load].map((f) => f.name).join() !== COLUMNS[load].map((c) => kernelName(load, c)).join()) {
                fail('the kernels of ' + load + ' are not written for its columns');
            }
        }
        const mods = [];
        for (let i = 3; i < ARGC; i++) mods.push(await import(pathToFileURL(argv[i]).href));
        bindBuilds(mods[0], mods[1]);
        if (argv[1] === 'scav') runScav();
        else await runLane(argv[0], Number(argv[2]));
    } catch (err) {
        process.stderr.write('TreeABExtraChild: ' + String(err && err.message).replace(/[\r\n]+/g, ' ') +
            ' -> exit 2\n');
        process.exitCode = 2;
    }
}

function isMain() {
    try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch {
        return false;
    }
}

if (isMain()) main();
