/**
 * @zakkster/lite-logn -- heap A/B tool: the measuring CHILD process (spawned by HeapAB.mjs).
 *
 *     node --expose-gc [lane flags] test/tools/HeapABChild.mjs <mode> <lane> <proc> <P> <C> <T> <S>
 *
 * <mode> inl | noinl | check | pilot; <lane> inl | noinl, or scav (mode check only); <proc> the 0-based
 * process slot; <P> <C> <T> <S> absolute paths of the four staged builds (see HeapAB.mjs). The
 * child measures what it is told and nothing else: it reads no env to choose anything, and it
 * REFUSES (exit 2, one stderr line, nothing measured) unless its own execArgv is exactly the
 * lane's (execArgvOf), LOGN_LIB and NODE_OPTIONS are both absent from its env, and the node is the
 * pinned one. Any throw after that is exit 2 too. Exit 0 = every line of the lane was printed.
 *
 * Lanes inl / noinl print, per (n, round): one LOAD line, then one RAW line per op; then one
 * RETAIN line. The grammar and the "as printed" arithmetic are HeapABStat.mjs's.
 *   kernels   one OWN function literal per (column, op), written out below: no factory, no class
 *             parameter, no `new Function`. A kernel only ever sees heaps of ONE class of ONE
 *             build, so every heap call site inside it stays monomorphic. The kernels are called
 *             through per-op tables indexed by column.
 *   round     every column once, in columnOrder(round, columns) order; per column a fresh heap
 *             (pre-touched), the chain below, then gc(); HELD keeps one more per column (bindBuilds).
 *   chain     n below the big threshold: `reps` timed (fill, drain) pairs, an untimed refill, one
 *             timed chg batch. n at or above it: one timed fill, one timed chg batch, one timed
 *             drain of at most the pop cap, then clear().
 *   clock     process.hrtime.bigint() around a whole batch; ns/op = nsPerOp(elapsed, ops).
 *   inputs    three 32-bit LCG streams through the murmur3 finalizer; a key is an integer part
 *             that cannot repeat within a round plus an odd multiple of 2^-21, so fill keys and
 *             chg keys are tie-free by construction. Same inputs for every column and process.
 *   oracle    per (n, round) and op, the kernel checksum of every column must be equal (the pop
 *             checksum is the popped-id sequence); a mismatch throws.
 *   warm-up   two untimed rounds at n = 1e4 before the first measured round.
 *   quiesce   gc() and a 3000 ms settle once, before the warm-up (not in mode check).
 * Mode check is the same code at a small size (see sizesOf): it is not a measurement.
 *
 * Mode pilot (controls only) runs a lane exactly as its timed mode -- the same kernels, order,
 * sweep and rounds -- but prints NO ns/op and NO RAW line: per (n, round) and op one PAIR line with
 * the ratios of pilotPairsOf(lane) only. In lane inl the bhP column keeps its place in the rotation
 * and runs the same chain UNCLOCKED (no clock read, no time kept). Mode check prints a PAIR line
 * beside every RAW line; in lane inl it also runs its two warm-up rounds with bhP unclocked, and
 * in both lanes it formats (never prints) the warm-up rounds' PAIR lines, so the pilot's paths are
 * exercised by the structural run.
 *
 * Lane scav (LEDGER #34 / #63 / #65 / #82 shape): a 1 MB semi-space pinned by both flags,
 * --no-concurrent-recompilation and --no-allocation-site-pretenuring, all asserted through
 * execArgvOf. After a warm-up per column it
 * counts the scavenges inside each inl kernel's own calls over 2^18 ops (a v8.GCProfiler window
 * around every kernel call, gc() before each column's windows) and prints one SCAV line per
 * kernel, then a `teeth` kernel that boxes one double per op. Exit 2 unless every kernel reads
 * <= SCAV_MAX and the teeth kernel reads > SCAV_MAX.
 */

import { realpathSync } from 'node:fs';
import { loadavg } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import v8 from 'node:v8';
import {
    AB_NODE, MODES, OPS, SCAV_MAX,
    columnOrder, columnsOf, kOf, lanesOf, loadLine, nsPerOp, orderOf, pairLine, processesOf, rawLine, retainLine,
    scavLine, sweepOf,
} from './HeapABStat.mjs';

export const SCAV_LANE = 'scav';
export const SCAV_OPS = 1 << 18;           // ops per kernel in the scav lane
export const TEETH_KERNEL = 'teeth';       // the SCAV line of the one-box-per-op control
const SCAV_N = 4096;                       // heap size in the scav lane (SCAV_OPS / SCAV_N whole fills)
const WARM_ROUNDS = 2;                     // untimed rounds before the first measured round
const WARM_N = 10000;
const QUIESCE_MS = 3000;
const ARGC = 7;
const INL_COLUMNS = 'bhP,bhC,bhT,bhS,qhC,qhS';   // the column order the kernel tables below are written in

function fail(why) { throw new Error(why); }

/** The exact execArgv of a lane's child (a fresh array). Throws RangeError on an unknown lane. */
export function execArgvOf(lane) {
    if (lane === 'inl') return ['--expose-gc'];
    if (lane === 'noinl') return ['--expose-gc', '--max-inlined-bytecode-size=0'];
    if (lane === SCAV_LANE) {
        return ['--expose-gc', '--no-concurrent-recompilation', '--min-semi-space-size=1',
            '--max-semi-space-size=1', '--no-allocation-site-pretenuring'];
    }
    throw new RangeError('[lite-logn] HeapABChild: unknown lane ' + String(lane));
}

/**
 * The sizes of a mode: ops per timed batch (a power of two: the chg mask), the n from which the
 * chain takes the big path, and the pop cap of that path. Mode check forces the big path at 1e4.
 */
export function sizesOf(mode) {
    if (mode === 'check') return { ops: 1 << 14, bigAt: 10000, popMax: 1 << 13 };
    if (mode === 'inl' || mode === 'noinl' || mode === 'pilot') return { ops: 1 << 20, bigAt: 1000000, popMax: 1 << 21 };
    throw new RangeError('[lite-logn] HeapABChild: unknown mode ' + String(mode));
}

/**
 * Why this child must not measure (a message), or null when it may. Pure: everything it judges is
 * an argument. Order: argument count, mode, lane, proc, node, execArgv, env.
 */
export function childRefusal(argv, version, execArgv, env) {
    if (!Array.isArray(argv) || argv.length !== ARGC) {
        return 'takes exactly ' + ARGC + ' arguments: <mode> <lane> <proc> <P> <C> <T> <S> (got ' +
            (Array.isArray(argv) ? argv.length : 'no argument list') + ')';
    }
    const mode = argv[0], lane = argv[1];
    if (MODES.indexOf(mode) < 0) return 'unknown mode "' + String(mode) + '": one of ' + MODES.join(' | ');
    const scav = lane === SCAV_LANE;
    if (scav ? mode !== 'check' : lanesOf(mode).indexOf(lane) < 0) {
        return 'lane "' + String(lane) + '" is not a lane of mode ' + mode;
    }
    const procs = scav ? 1 : processesOf(mode);
    if (!/^(?:0|[1-9][0-9]*)$/.test(argv[2]) || Number(argv[2]) >= procs) {
        return 'proc must be an integer in [0, ' + procs + '), got "' + String(argv[2]) + '"';
    }
    for (let i = 3; i < ARGC; i++) {
        if (typeof argv[i] !== 'string' || argv[i].charCodeAt(0) !== 47) return 'build path #' + (i - 2) + ' must be absolute, got "' + String(argv[i]) + '"';
    }
    if (version !== AB_NODE) return 'needs node ' + AB_NODE + ', this is ' + String(version);
    const want = execArgvOf(lane).join(' ');
    if (!Array.isArray(execArgv) || execArgv.join(' ') !== want) {
        return 'execArgv of lane ' + lane + ' must be exactly [' + want + '], got [' +
            (Array.isArray(execArgv) ? execArgv.join(' ') : String(execArgv)) + ']';
    }
    if (env === null || typeof env !== 'object') return 'no env to check';
    if ('LOGN_LIB' in env) return 'LOGN_LIB is set: the env must not pick a build';
    if ('NODE_OPTIONS' in env) return 'NODE_OPTIONS is set: the env must not pick node flags';
    return null;
}

// --- the classes under test (bound once, in main, from the four staged builds) ------------------

let BH_P = null, BH_C = null, BH_T = null, BH_S = null, QH_C = null, QH_S = null;

// A fresh heap of n, min kind. Pre-touch: _key and _id are fresh zero pages (the constructor only
// writes _pos), so the first timed fill would pay their page faults. Writing the zeros they hold
// is a semantic no-op and the same for every column.
function mk_bhP(n) { const h = new BH_P(n, 'min'); h._key.fill(0); h._id.fill(0); return h; }
function mk_bhC(n) { const h = new BH_C(n, 'min'); h._key.fill(0); h._id.fill(0); return h; }
function mk_bhT(n) { const h = new BH_T(n, 'min'); h._key.fill(0); h._id.fill(0); return h; }
function mk_bhS(n) { const h = new BH_S(n, 'min'); h._key.fill(0); h._id.fill(0); return h; }
function mk_qhC(n) { const h = new QH_C(n, 'min'); h._key.fill(0); h._id.fill(0); return h; }
function mk_qhS(n) { const h = new QH_S(n, 'min'); h._key.fill(0); h._id.fill(0); return h; }

// --- the 18 kernels: one own literal per (column, op); every return value is an int32 -----------

function push_bhP(h, keys, n) {
    for (let i = 0; i < n; i++) h.push(i, keys[i]);
    return h.size | 0;
}
function push_bhC(h, keys, n) {
    for (let i = 0; i < n; i++) h.push(i, keys[i]);
    return h.size | 0;
}
function push_bhT(h, keys, n) {
    for (let i = 0; i < n; i++) h.push(i, keys[i]);
    return h.size | 0;
}
function push_bhS(h, keys, n) {
    for (let i = 0; i < n; i++) h.push(i, keys[i]);
    return h.size | 0;
}
function push_qhC(h, keys, n) {
    for (let i = 0; i < n; i++) h.push(i, keys[i]);
    return h.size | 0;
}
function push_qhS(h, keys, n) {
    for (let i = 0; i < n; i++) h.push(i, keys[i]);
    return h.size | 0;
}

function pop_bhP(h, m) {
    let s = 0;
    for (let i = 0; i < m; i++) s = (Math.imul(s, 31) + h.pop()) | 0;
    return s;
}
function pop_bhC(h, m) {
    let s = 0;
    for (let i = 0; i < m; i++) s = (Math.imul(s, 31) + h.pop()) | 0;
    return s;
}
function pop_bhT(h, m) {
    let s = 0;
    for (let i = 0; i < m; i++) s = (Math.imul(s, 31) + h.pop()) | 0;
    return s;
}
function pop_bhS(h, m) {
    let s = 0;
    for (let i = 0; i < m; i++) s = (Math.imul(s, 31) + h.pop()) | 0;
    return s;
}
function pop_qhC(h, m) {
    let s = 0;
    for (let i = 0; i < m; i++) s = (Math.imul(s, 31) + h.pop()) | 0;
    return s;
}
function pop_qhS(h, m) {
    let s = 0;
    for (let i = 0; i < m; i++) s = (Math.imul(s, 31) + h.pop()) | 0;
    return s;
}

function chg_bhP(h, ids, keys, m) {
    const mask = (m - 1) | 0;
    for (let j = 0; j < m; j++) h.changeKey(ids[j & mask], keys[j & mask]);
    return h.peek() | 0;
}
function chg_bhC(h, ids, keys, m) {
    const mask = (m - 1) | 0;
    for (let j = 0; j < m; j++) h.changeKey(ids[j & mask], keys[j & mask]);
    return h.peek() | 0;
}
function chg_bhT(h, ids, keys, m) {
    const mask = (m - 1) | 0;
    for (let j = 0; j < m; j++) h.changeKey(ids[j & mask], keys[j & mask]);
    return h.peek() | 0;
}
function chg_bhS(h, ids, keys, m) {
    const mask = (m - 1) | 0;
    for (let j = 0; j < m; j++) h.changeKey(ids[j & mask], keys[j & mask]);
    return h.peek() | 0;
}
function chg_qhC(h, ids, keys, m) {
    const mask = (m - 1) | 0;
    for (let j = 0; j < m; j++) h.changeKey(ids[j & mask], keys[j & mask]);
    return h.peek() | 0;
}
function chg_qhS(h, ids, keys, m) {
    const mask = (m - 1) | 0;
    for (let j = 0; j < m; j++) h.changeKey(ids[j & mask], keys[j & mask]);
    return h.peek() | 0;
}

// Tables indexed by column, in INL_COLUMNS order (lane noinl uses the first four).
const MK = [mk_bhP, mk_bhC, mk_bhT, mk_bhS, mk_qhC, mk_qhS];
const K_PUSH = [push_bhP, push_bhC, push_bhT, push_bhS, push_qhC, push_qhS];
const K_POP = [pop_bhP, pop_bhC, pop_bhT, pop_bhS, pop_qhC, pop_qhS];
const K_CHG = [chg_bhP, chg_bhC, chg_bhT, chg_bhS, chg_qhC, chg_qhS];

// The scav lane's must-fail control: one fresh double stored into a tagged-elements array per op
// (one HeapNumber each), so a lane that cannot see a box per op is caught.
function teeth(box, m) {
    for (let i = 0; i < m; i++) box[i & 1023] = i + 0.5;
    return m | 0;
}

// --- inputs ------------------------------------------------------------------------------------

const LCG_A = 1664525, LCG_C = 1013904223;
const SEED_BASE = 0x1234ABCD;
const INP = { keys: null, chgIds: null, chgKeys: null, ops: 0 };

function fmix32(h) {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85EBCA6B);
    h ^= h >>> 13;
    h = Math.imul(h, 0xC2B2AE35);
    h ^= h >>> 16;
    return h >>> 0;
}

// Fills INP.keys (n fill keys) and INP.chgIds / INP.chgKeys (INP.ops random present ids and fresh
// keys) for one (n, round). The x stream gives every key of the round a distinct integer part.
function genInputs(n, round) {
    const s = fmix32((SEED_BASE ^ Math.imul(n, 0x9E3779B1) ^ Math.imul(round + 1, 0x85EBCA77)) | 0);
    let x = s | 0, y = fmix32(s ^ 0x5BD1E995) | 0, z = fmix32(s ^ 0x27D4EB2F) | 0;
    const keys = INP.keys, ck = INP.chgKeys, ci = INP.chgIds, ops = INP.ops;
    for (let i = 0; i < n; i++) {
        x = (Math.imul(x, LCG_A) + LCG_C) | 0;
        y = (Math.imul(y, LCG_A) + LCG_C) | 0;
        keys[i] = fmix32(x) + ((fmix32(y) >>> 11) | 1) / 2097152;
    }
    for (let i = 0; i < ops; i++) {
        x = (Math.imul(x, LCG_A) + LCG_C) | 0;
        y = (Math.imul(y, LCG_A) + LCG_C) | 0;
        z = (Math.imul(z, LCG_A) + LCG_C) | 0;
        ck[i] = fmix32(x) + ((fmix32(y) >>> 11) | 1) / 2097152;
        ci[i] = fmix32(z) % n;
    }
}

// --- one column's chain, one round ---------------------------------------------------------------

const EL = [0n, 0n, 0n];                   // elapsed ns of the last chain, per op (OPS order)
const SUM = new Int32Array(3);             // its checksums, per op

function runChain(ci, h, n, cfg) {
    const push = K_PUSH[ci], pop = K_POP[ci], chg = K_CHG[ci], keys = INP.keys;
    let ePush = 0n, ePop = 0n, eChg = 0n, sPush = 0, sPop = 0, t0 = 0n, t1 = 0n, r = 0;
    if (!cfg.big) {
        for (let rep = 0; rep < cfg.reps; rep++) {
            t0 = process.hrtime.bigint(); r = push(h, keys, n); t1 = process.hrtime.bigint();
            ePush += t1 - t0; sPush = (Math.imul(sPush, 31) + r) | 0;
            t0 = process.hrtime.bigint(); r = pop(h, n); t1 = process.hrtime.bigint();
            ePop += t1 - t0; sPop = (Math.imul(sPop, 31) + r) | 0;
        }
        push(h, keys, n);                  // untimed refill
    } else {
        t0 = process.hrtime.bigint(); r = push(h, keys, n); t1 = process.hrtime.bigint();
        ePush += t1 - t0; sPush = (Math.imul(sPush, 31) + r) | 0;
    }
    t0 = process.hrtime.bigint(); r = chg(h, INP.chgIds, INP.chgKeys, INP.ops); t1 = process.hrtime.bigint();
    eChg += t1 - t0;
    SUM[2] = r;
    if (cfg.big) {
        t0 = process.hrtime.bigint(); r = pop(h, cfg.popOps); t1 = process.hrtime.bigint();
        ePop += t1 - t0; sPop = (Math.imul(sPop, 31) + r) | 0;
        if (cfg.popOps < n) h.clear();
    }
    EL[0] = ePush; EL[1] = ePop; EL[2] = eChg;
    SUM[0] = sPush; SUM[1] = sPop;
}

// The same chain with NO clock read: the kernels, their order and their arguments are runChain's,
// nothing is timed. EL is zeroed; the checksums are kept (the oracle still covers the column).
function runChainUnclocked(ci, h, n, cfg) {
    const push = K_PUSH[ci], pop = K_POP[ci], chg = K_CHG[ci], keys = INP.keys;
    let sPush = 0, sPop = 0, r = 0;
    if (!cfg.big) {
        for (let rep = 0; rep < cfg.reps; rep++) {
            r = push(h, keys, n);
            sPush = (Math.imul(sPush, 31) + r) | 0;
            r = pop(h, n);
            sPop = (Math.imul(sPop, 31) + r) | 0;
        }
        push(h, keys, n);                  // refill
    } else {
        r = push(h, keys, n);
        sPush = (Math.imul(sPush, 31) + r) | 0;
    }
    r = chg(h, INP.chgIds, INP.chgKeys, INP.ops);
    SUM[2] = r;
    if (cfg.big) {
        r = pop(h, cfg.popOps);
        sPop = (Math.imul(sPop, 31) + r) | 0;
        if (cfg.popOps < n) h.clear();
    }
    EL[0] = 0n; EL[1] = 0n; EL[2] = 0n;
    SUM[0] = sPush; SUM[1] = sPop;
}

function cfgOf(n, size) {
    const big = n >= size.bigAt;
    const reps = big ? 1 : Math.ceil(size.ops / n);
    const popOps = big ? Math.min(n, size.popMax) : n;
    // ops behind each op's elapsed time, in OPS order (push, pop, chg)
    return { big, reps, popOps, opsOf: [n * reps, big ? popOps : n * reps, size.ops] };
}

// Every column once, in columnOrder order. Returns the three { <col>: ns/op } objects (OPS order).
// The column with index `unclocked` (-1 = none) runs the unclocked chain and gets no ns/op.
function runRound(cols, n, round, cfg, unclocked) {
    const order = columnOrder(round, cols.length);
    const ns = [{}, {}, {}];
    const sums = [new Int32Array(cols.length), new Int32Array(cols.length), new Int32Array(cols.length)];
    for (let p = 0; p < order.length; p++) {
        const ci = order[p];
        let h = MK[ci](n);
        if (ci === unclocked) runChainUnclocked(ci, h, n, cfg);
        else runChain(ci, h, n, cfg);
        h = null;
        for (let w = 0; w < 3; w++) {
            if (ci !== unclocked) ns[w][cols[ci]] = nsPerOp(EL[w], cfg.opsOf[w]);
            sums[w][ci] = SUM[w];
        }
        globalThis.gc();
    }
    for (let w = 0; w < 3; w++) {
        for (let ci = 1; ci < cols.length; ci++) {
            if (sums[w][ci] !== sums[w][0]) {
                let text = '';
                for (let k = 0; k < cols.length; k++) text += ' ' + cols[k] + '=' + sums[w][k];
                fail('checksum mismatch op=' + OPS[w] + ' n=' + n + ' round=' + round + ':' + text);
            }
        }
    }
    return ns;
}

function out(line) { process.stdout.write(line + '\n'); }
function settle(ms) { return new Promise((r) => setTimeout(r, ms)); }

// arrayBuffers after two forced collections: the second one starts only once the first one's
// array-buffer sweep has finished, so the reading does not depend on a background sweeper.
function buffersNow() {
    globalThis.gc();
    globalThis.gc();
    return process.memoryUsage().arrayBuffers;
}

async function runLane(mode, lane, proc) {
    const size = sizesOf(mode);
    const cols = columnsOf(lane);
    INP.ops = size.ops;
    INP.chgIds = new Uint32Array(size.ops);
    INP.chgKeys = new Float64Array(size.ops);
    const start = buffersNow();
    if (mode !== 'check') await settle(QUIESCE_MS);
    const pilot = mode === 'pilot', check = mode === 'check';
    const bhP = lane === 'inl' ? cols.indexOf('bhP') : -1;     // the column a pilot leaves unclocked
    if (lane === 'inl' && bhP < 0) fail('lane inl has no bhP column');
    INP.keys = new Float64Array(WARM_N);
    for (let w = 0; w < WARM_ROUNDS; w++) {
        genInputs(WARM_N, 0x10000 + w);
        const ns = runRound(cols, WARM_N, w, cfgOf(WARM_N, size), pilot || check ? bhP : -1);
        // mode check: format (never print) the PAIR lines a pilot would print from this ns map
        if (check) for (let k = 0; k < 3; k++) pairLine({ lane, proc, op: OPS[k], n: WARM_N, round: w, order: orderOf(lane, w), ns: ns[k] });
    }
    const sweep = sweepOf(mode);
    for (let si = 0; si < sweep.length; si++) {
        const n = sweep[si], cfg = cfgOf(n, size), rounds = check ? kOf('check', n) : kOf(lane, n);
        INP.keys = new Float64Array(n);
        for (let round = 0; round < rounds; round++) {
            genInputs(n, round);
            out(loadLine({ lane, proc, n, round, load1: loadavg()[0] }));
            const ns = runRound(cols, n, round, cfg, pilot ? bhP : -1);
            for (let w = 0; w < 3; w++) {
                const o = { lane, proc, op: OPS[w], n, round, order: orderOf(lane, round), ns: ns[w] };
                if (!pilot) out(rawLine(o));
                if (pilot || check) out(pairLine(o));
            }
        }
    }
    INP.keys = null;
    out(retainLine({ lane, proc, start, end: buffersNow() }));
}

// Scavenge-class collections in one GCProfiler result.
function scavengesIn(profile) {
    if (profile === null || typeof profile !== 'object' || !Array.isArray(profile.statistics)) fail('GCProfiler.stop() returned no statistics');
    let c = 0;
    for (let i = 0; i < profile.statistics.length; i++) {
        const t = String(profile.statistics[i].gcType);
        if (t === 'Scavenge' || t.indexOf('Minor') === 0) c++;
    }
    return c;
}

function runScav() {
    if (typeof v8.GCProfiler !== 'function') fail('node:v8 has no GCProfiler: the scav lane cannot count');
    const cols = columnsOf('inl');
    const reps = SCAV_OPS / SCAV_N;
    INP.ops = SCAV_OPS;
    INP.chgIds = new Uint32Array(SCAV_OPS);
    INP.chgKeys = new Float64Array(SCAV_OPS);
    INP.keys = new Float64Array(SCAV_N);
    const start = buffersNow();
    genInputs(SCAV_N, 0);
    const keys = INP.keys, ids = INP.chgIds, ck = INP.chgKeys;
    let over = '';
    for (let ci = 0; ci < cols.length; ci++) {
        const push = K_PUSH[ci], pop = K_POP[ci], chg = K_CHG[ci];
        const h = MK[ci](SCAV_N);
        // warm-up: twice the measured work of every kernel of this column, uncounted
        for (let rep = 0; rep < 2 * reps; rep++) { push(h, keys, SCAV_N); pop(h, SCAV_N); }
        push(h, keys, SCAV_N);
        chg(h, ids, ck, SCAV_OPS);
        chg(h, ids, ck, SCAV_OPS);
        pop(h, SCAV_N);
        globalThis.gc();
        let sPush = 0, sPop = 0, sChg = 0, prof = null;
        for (let rep = 0; rep < reps; rep++) {
            prof = new v8.GCProfiler(); prof.start(); push(h, keys, SCAV_N); sPush += scavengesIn(prof.stop());
            prof = new v8.GCProfiler(); prof.start(); pop(h, SCAV_N); sPop += scavengesIn(prof.stop());
        }
        push(h, keys, SCAV_N);
        prof = new v8.GCProfiler(); prof.start(); chg(h, ids, ck, SCAV_OPS); sChg += scavengesIn(prof.stop());
        pop(h, SCAV_N);
        const got = [sPush, sPop, sChg];
        for (let w = 0; w < 3; w++) {
            out(scavLine({ kernel: cols[ci] + '.' + OPS[w], ops: SCAV_OPS, scavenges: got[w] }));
            if (got[w] > SCAV_MAX) over += ' ' + cols[ci] + '.' + OPS[w] + '=' + got[w];
        }
    }
    const box = new Array(1024).fill(null);
    teeth(box, SCAV_OPS);
    globalThis.gc();
    const prof = new v8.GCProfiler();
    prof.start();
    teeth(box, SCAV_OPS);
    const bite = scavengesIn(prof.stop());
    out(scavLine({ kernel: TEETH_KERNEL, ops: SCAV_OPS, scavenges: bite }));
    INP.keys = null;
    out(retainLine({ lane: SCAV_LANE, proc: 0, start, end: buffersNow() }));
    if (over !== '') fail('scav: kernels above ' + SCAV_MAX + ' scavenges per ' + SCAV_OPS + ' ops:' + over);
    if (!(bite > SCAV_MAX)) fail('scav: the teeth kernel read ' + bite + ' scavenges, need > ' + SCAV_MAX + ': this lane cannot see a box per op');
}

function classOf(mod, name, label) {
    const C = mod[name];
    if (typeof C !== 'function') fail('build ' + label + ' does not export ' + name);
    return C;
}

// --- the hold: one heap per column, alive for the life of the process ---------------------------

export const HOLD_N = 8;                   // capacity of every held heap

// Filled once by bindBuilds, in column order, and never emptied: a round's own heap is dropped
// before each gc() (runRound), a held heap of the same class is not.
const HELD = [];

/**
 * Binds the six classes under test from the four builds' module namespaces -- BinaryHeap of P, C,
 * T and S, QuadHeap of C and S, in every lane -- and then holds one empty min-kind heap of
 * capacity HOLD_N per column of `lane`: 'inl' and 'scav' hold the six columns of INL_COLUMNS,
 * 'noinl' its first four. One call per process, before the lane runs, so the held heaps exist
 * before the lane's first arrayBuffers reading and before every GCProfiler window.
 * Throws Error and leaves the process as it was (a refused second call keeps the first call's
 * binding and hold) on an unknown lane, on a second call, on a build without a class asked of it,
 * and when C and T give the same BinaryHeap.
 */
export function bindBuilds(P, C, T, S, lane) {
    const known = lane === 'inl' || lane === 'noinl' || lane === SCAV_LANE;
    if (!known) fail('bindBuilds: unknown lane ' + String(lane) + ' (inl | noinl | ' + SCAV_LANE + ')');
    const cols = columnsOf(lane === SCAV_LANE ? 'inl' : lane).length;
    if (cols > MK.length) fail('bindBuilds: lane ' + lane + ' has ' + cols + ' columns, the kernel tables ' + MK.length);
    if (BH_P !== null) fail('bindBuilds: the builds are already bound (one call per process)');
    const bhP = classOf(P, 'BinaryHeap', 'P'), bhC = classOf(C, 'BinaryHeap', 'C');
    const bhT = classOf(T, 'BinaryHeap', 'T'), bhS = classOf(S, 'BinaryHeap', 'S');
    const qhC = classOf(C, 'QuadHeap', 'C'), qhS = classOf(S, 'QuadHeap', 'S');
    if (bhC === bhT) fail('builds C and T are the same module: the twin needs its own copy');
    BH_P = bhP; BH_C = bhC; BH_T = bhT; BH_S = bhS; QH_C = qhC; QH_S = qhS;
    try {
        for (let i = 0; i < cols; i++) HELD.push(MK[i](HOLD_N));
    } catch (err) {
        // a constructor that throws leaves the process as it was: unbound, holding nothing
        HELD.length = 0;
        BH_P = null; BH_C = null; BH_T = null; BH_S = null; QH_C = null; QH_S = null;
        throw err;
    }
}

/** The held heaps, in column order: a new array on every call (empty before bindBuilds). */
export function heldOf() {
    return HELD.slice();
}

async function main() {
    const argv = process.argv.slice(2);
    const why = childRefusal(argv, process.version, process.execArgv, process.env);
    if (why !== null) {
        process.stderr.write('HeapABChild: ' + why + ' -> exit 2 (nothing measured)\n');
        process.exitCode = 2;
        return;
    }
    try {
        if (typeof globalThis.gc !== 'function') fail('gc() is not exposed');
        if (columnsOf('inl').join(',') !== INL_COLUMNS || INL_COLUMNS.indexOf(columnsOf('noinl').join(',')) !== 0 ||
            OPS.join(',') !== 'push,pop,chg') {
            fail('HeapABStat columns / ops are not the ones the kernel tables are written for');
        }
        const mode = argv[0], lane = argv[1], proc = Number(argv[2]);
        const P = await import(pathToFileURL(argv[3]).href), C = await import(pathToFileURL(argv[4]).href);
        const T = await import(pathToFileURL(argv[5]).href), S = await import(pathToFileURL(argv[6]).href);
        bindBuilds(P, C, T, S, lane);
        if (lane === SCAV_LANE) runScav();
        else await runLane(mode, lane, proc);
    } catch (err) {
        // A crash is never a verdict: an uncaught throw would exit 1, the "a cell is VOID" code.
        process.stderr.write('HeapABChild: ' + String(err && err.message).replace(/[\r\n]+/g, ' ') + ' -> exit 2\n');
        process.exitCode = 2;
    }
}

// Run ONLY as the process entry point, so HeapAB.mjs can import execArgvOf without measuring.
function isMain() {
    const entry = process.argv[1];
    if (typeof entry !== 'string') return false;
    try { return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isMain()) {
    main();
}
