/**
 * @zakkster/lite-logn -- tree comparison tool: the measuring CHILD process (spawned by TreeAB.mjs).
 *
 *     node --expose-gc [lane flags] test/tools/TreeABChild.mjs <mode> <lane> <proc> <A> <T> <S>
 *
 * <mode> check | pilot | gate; <lane> run, or scav (mode check only); <proc> the 0-based process; <A> <T> <S> the
 * absolute paths of the staged builds: the given LogN.js, its byte-equal copy, the slow mutant. The child refuses
 * (exit 2, nothing measured) unless node, its own execArgv and its env are exactly what the lane needs, and any
 * throw is exit 2 too. Exit 0 = every line of the lane was printed.
 *
 *   trees     worn: n fills, then n times "delete a random live key, insert a new one". One tree per column, capacity
 *             n + n/20, kept for all gated rounds of its size.
 *   WRITES    n/20 inserts of new keys, then n/20 deletes of random live keys. A round is ten such batches at 100,000
 *             entries and one at 1,000,000, so that it times 100,000 operations at both sizes.
 *   HALF      a fixed cycle of get, insert, get, delete, not a random mix; gets and deletes take random live keys,
 *             inserts new ones. A round is 100,000 operations, on the same trees after WRITES.
 *   RISING    n inserts of rising keys into a new, empty tree whose memory was touched before the clock starts.
 *   keys      fractional, all different, half of them above 2^31; values are integers. Every column plays the same
 *             lists.
 *   kernels   one own function literal per column and load, written out below: no factory, no class parameter. A
 *             kernel only ever sees trees of one class of one build.
 *   round     every column once, in columnOrder(round, 12) order, gc() before each; the 12th slot is empty.
 *   oracle    the lists are played on a plain array first (Keys, below), which gives the checksum of every round
 *             before any tree runs. A column whose checksum differs ends the run with exit 2.
 *   clock     process.hrtime.bigint() around the calls of one column in one round.
 *   warm-up   whole unprinted rounds of every load at n = 10,000 before the first printed one: three in pilot and
 *             gate, one in check.
 * Mode check runs the same code at small sizes and prints no time and no ratio.
 *
 * Lane scav: a 1 MB semi-space, no background compiles. After 4,000,000 warm-up operations a kernel runs
 * 2^20 more inside one v8.GCProfiler window; one byte of garbage per operation would fill the semi-space and show as
 * a scavenge. A last kernel that boxes one double per operation must show more than SCAV_MAX.
 *
 * Importing this file measures nothing. Keys, Lists, wearInto, touch and sameContents are exported for other loads.
 */

import { realpathSync } from 'node:fs';
import { loadavg } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import v8 from 'node:v8';
import { columnOrder, nsPerOp } from './HeapABStat.mjs';
import {
    COLUMNS, EMPTY, GATED, LOADS, MODES, SCAV_KERNELS, SCAV_OPS, SLOTS, TEETH, TREE_NODE,
    controlRatios, hostLine, orderOf, processesOf, retainLine, roundsOf, rowLine, scavLine, sizesOf,
} from './TreeABStat.mjs';

const ARGC = 6;
const WARM_N = 10000;
const WARM_ROUNDS = 3;
const QUIESCE_MS = 3000;
const CHUNKS = 10;                         // kernel calls per round of HALF and RISING
const SCAV_N = 20480;                      // tree size of the scav lane: batches of 1,024 inserts and 1,024 deletes
const SCAV_WARM = 4000000;                 // operations of a kernel there before its window opens
const TABLE_COLUMNS = 'bp,bpT,bpS,tr,trT,sg,sgT,sk,skT,sp,spT';     // the order the kernel tables are written in

function fail(why) { throw new Error(why); }

/** The exact execArgv of a lane's child. Throws on an unknown lane. */
export function execArgvOf(lane) {
    if (lane === 'run') return ['--expose-gc'];
    if (lane === 'scav') {
        return ['--expose-gc', '--no-concurrent-recompilation', '--min-semi-space-size=1',
            '--max-semi-space-size=1', '--no-allocation-site-pretenuring'];
    }
    return fail('unknown lane ' + String(lane));
}

/** Why this child must not run (a message), or null when it may. Pure. */
export function childRefusal(argv, version, execArgv, env) {
    if (argv.length !== ARGC) return 'takes exactly ' + ARGC + ' arguments: <mode> <lane> <proc> <A> <T> <S>, got ' +
        argv.length;
    const mode = argv[0], lane = argv[1];
    if (MODES.indexOf(mode) < 0) return 'unknown mode "' + mode + '"';
    if (lane !== 'run' && !(lane === 'scav' && mode === 'check')) return 'mode ' + mode + ' has no lane "' + lane + '"';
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

let BP = null, BP_T = null, BP_S = null, TR = null, TR_T = null, SG = null;
let SG_T = null, SK = null, SK_T = null, SP = null, SP_T = null;

function mk_bp(cap) { return new BP(cap); }
function mk_bpT(cap) { return new BP_T(cap); }
function mk_bpS(cap) { return new BP_S(cap); }
function mk_tr(cap) { return new TR(cap); }
function mk_trT(cap) { return new TR_T(cap); }
function mk_sg(cap) { return new SG(cap); }
function mk_sgT(cap) { return new SG_T(cap); }
function mk_sk(cap) { return new SK(cap); }
function mk_skT(cap) { return new SK_T(cap); }
function mk_sp(cap) { return new SP(cap); }
function mk_spT(cap) { return new SP_T(cap); }

// --- the 33 kernels: one own literal per column and load; every return value is an int32 ----------------
// L is a Lists; a call plays the entries [at, at + m) of it.

function writes_bp(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_bpT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_bpS(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_tr(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_trT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_sg(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_sgT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_sk(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_skT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_sp(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}
function writes_spT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let hit = 0;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    for (let i = at; i < end; i++) if (t.delete(dK[i])) hit++;
    return (Math.imul(hit, 31) + t.size) | 0;
}

function half_bp(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_bpT(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_bpS(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_tr(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_trT(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_sg(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_sgT(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_sk(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_skT(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_sp(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}
function half_spT(t, L, at, m) {
    const gK = L.gK, aK = L.aK, aV = L.aV, dK = L.dK, end = at + m;
    let s = 0;
    for (let i = at; i < end; i++) {
        s = (Math.imul(s, 31) + t.get(gK[2 * i])) | 0;
        t.set(aK[i], aV[i]);
        s = (Math.imul(s, 31) + t.get(gK[2 * i + 1])) | 0;
        if (t.delete(dK[i])) s = (s + 1) | 0;
    }
    return s;
}

function rising_bp(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_bpT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_bpS(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_tr(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_trT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_sg(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_sgT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_sk(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_skT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_sp(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}
function rising_spT(t, L, at, m) {
    const aK = L.aK, aV = L.aV, end = at + m;
    for (let i = at; i < end; i++) t.set(aK[i], aV[i]);
    return t.size | 0;
}

// Tables indexed by column, in TABLE_COLUMNS order.
const MK = [mk_bp, mk_bpT, mk_bpS, mk_tr, mk_trT, mk_sg,
    mk_sgT, mk_sk, mk_skT, mk_sp, mk_spT];
const KERNELS = {
    WRITES: [writes_bp, writes_bpT, writes_bpS, writes_tr, writes_trT, writes_sg,
        writes_sgT, writes_sk, writes_skT, writes_sp, writes_spT],
    HALF: [half_bp, half_bpT, half_bpS, half_tr, half_trT, half_sg,
        half_sgT, half_sk, half_skT, half_sp, half_spT],
    RISING: [rising_bp, rising_bpT, rising_bpS, rising_tr, rising_trT, rising_sg,
        rising_sgT, rising_sk, rising_skT, rising_sp, rising_spT],
};

// The scav lane's must-fail control: one new double stored in an array of tagged elements per operation.
function teeth(box, m) {
    for (let i = 0; i < m; i++) box[i & 1023] = i + 0.5;
    return m | 0;
}

// --- key lists --------------------------------------------------------------------------------------

function fmix32(h) {                       // a bijection of the 32-bit integers
    h ^= h >>> 16;
    h = Math.imul(h, 0x85EBCA6B);
    h ^= h >>> 13;
    h = Math.imul(h, 0xC2B2AE35);
    h ^= h >>> 16;
    return h >>> 0;
}

/** What one kernel call reads: gets (two per insert), inserts with their values, deletes. */
export class Lists {
    constructor(gets, inserts, deletes) {
        this.gK = new Float64Array(gets);
        this.aK = new Float64Array(inserts);
        this.aV = new Int32Array(inserts);
        this.dK = new Float64Array(deletes);
        this.call = 0;                     // entries per kernel call
        this.calls = 0;
        this.ops = 0;                      // operations of all calls
        this.sum = 0;                      // the checksum every column must return, from play()
    }
}

function fold(sum, r) { return (Math.imul(sum, 31) + r) | 0; }

/**
 * The live keys of a random tree, held in a plain array, and the lists that change them. No tree is involved: the
 * checksums it predicts are the oracle of every column. Key number c is fmix32(c + a start taken from `salt`) plus an
 * odd multiple of 2^-21, so keys are fractional and never repeat; its value is c + 1.
 */
export class Keys {
    constructor(n, room, salt) {
        this.n = n;
        this.start = fmix32(salt + 1);
        this.made = 0;                     // keys handed out so far
        this.draw = fmix32(salt ^ 0x5BD1E995);
        this.key = new Float64Array(n + room);
        this.val = new Int32Array(n + room);
        this.live = 0;
    }

    /** A new key goes live and into L.aK / L.aV at `i`. */
    add(L, i) {
        const c = this.made++;
        const k = fmix32((c + this.start) | 0) + ((fmix32(c ^ 0x27D4EB2F) >>> 11) | 1) / 2097152;
        L.aK[i] = this.key[this.live] = k;
        L.aV[i] = this.val[this.live] = c + 1;
        this.live++;
    }

    /** The place of a random live key. */
    pick() {
        this.draw = (Math.imul(this.draw, 1664525) + 1013904223) | 0;
        return fmix32(this.draw) % this.live;
    }

    /** A random live key goes into L.dK at `i` and is live no more. */
    drop(L, i) {
        const p = this.pick(), last = --this.live;
        L.dK[i] = this.key[p];
        this.key[p] = this.key[last];
        this.val[p] = this.val[last];
    }

    /** n new keys. */
    fill() {
        const L = new Lists(0, this.n, 0);
        for (let i = 0; i < this.n; i++) this.add(L, i);
        return L;
    }

    /** n pairs: a random live key to delete, then a new one to insert. */
    wear() {
        const L = new Lists(0, this.n, this.n);
        for (let i = 0; i < this.n; i++) { this.drop(L, i); this.add(L, i); }
        return L;
    }

    /** `calls` batches of m inserts, then m deletes. */
    writes(calls, m) {
        const L = new Lists(0, calls * m, calls * m);
        L.call = m; L.calls = calls; L.ops = 2 * m * calls;
        for (let c = 0; c < calls; c++) {
            for (let i = 0; i < m; i++) this.add(L, c * m + i);
            for (let i = 0; i < m; i++) this.drop(L, c * m + i);
            L.sum = fold(L.sum, (Math.imul(m, 31) + this.live) | 0);
        }
        return L;
    }

    /** `calls` calls of m rounds of get, insert, get, delete. */
    half(calls, m) {
        const L = new Lists(2 * calls * m, calls * m, calls * m);
        L.call = m; L.calls = calls; L.ops = 4 * m * calls;
        for (let c = 0; c < calls; c++) {
            let s = 0;
            for (let i = c * m; i < (c + 1) * m; i++) {
                let p = this.pick();
                L.gK[2 * i] = this.key[p];
                s = (Math.imul(s, 31) + this.val[p]) | 0;
                this.add(L, i);
                p = this.pick();
                L.gK[2 * i + 1] = this.key[p];
                s = (Math.imul(s, 31) + this.val[p] + 1) | 0;
                this.drop(L, i);
            }
            L.sum = fold(L.sum, s);
        }
        return L;
    }
}

/** n rising fractional keys, for a tree that starts empty. */
export function risingLists(n) {
    const L = new Lists(0, n, 0);
    L.call = n / CHUNKS; L.calls = CHUNKS; L.ops = n;
    for (let i = 0; i < n; i++) {
        L.aK[i] = 3e9 + i + ((fmix32(i) >>> 11) | 1) / 2097152;
        L.aV[i] = i + 1;
    }
    for (let c = 1; c <= CHUNKS; c++) L.sum = fold(L.sum, c * L.call);
    return L;
}

/** Fills tree `t` from a fill() list and wears it with a wear() list. Throws unless every delete hits. */
export function wearInto(t, fill, wear) {
    for (let i = 0; i < fill.aK.length; i++) t.set(fill.aK[i], fill.aV[i]);
    for (let i = 0; i < wear.dK.length; i++) {
        if (!t.delete(wear.dK[i])) fail('wear: delete #' + i + ' found no key');
        t.set(wear.aK[i], wear.aV[i]);
    }
    return t;
}

/** Writes one element per 4 KB of every typed array of `o` back in place: the pages are there before a clock runs. */
export function touch(o) {
    for (const k of Object.keys(o)) {
        const v = o[k];
        if (ArrayBuffer.isView(v)) {
            const step = 4096 / v.BYTES_PER_ELEMENT;
            for (let i = 0; i < v.length; i += step) v[i] = v[i];
        } else if (v !== null && typeof v === 'object') touch(v);
    }
    return o;
}

/** True iff tree `t` holds exactly the live keys of `keys` with their values. */
export function sameContents(t, keys) {
    if (t.size !== keys.live) return false;
    for (let i = 0; i < keys.live; i++) if (t.get(keys.key[i]) !== keys.val[i]) return false;
    return true;
}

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

// Every column once; returns { column: ns/op }. treeOf(ci) gives the column's tree, built before the clock starts.
function runRound(load, n, round, L, treeOf) {
    const order = columnOrder(round, SLOTS), ns = {};
    let wrong = '';
    for (const ci of order) {
        if (ci >= COLUMNS.length) continue;    // the empty slot
        const t = treeOf(ci);
        globalThis.gc();
        const sum = play(KERNELS[load][ci], t, L);
        ns[COLUMNS[ci]] = nsPerOp(EL[0], L.ops);
        if (sum !== L.sum) wrong += ' ' + COLUMNS[ci] + '=' + sum;
    }
    if (wrong !== '') fail('checksum mismatch load=' + load + ' n=' + n + ' round=' + round + ': expected ' + L.sum +
        ', got' + wrong);
    return ns;
}

/** Batches of n/20 + n/20 writes in one round of WRITES: 100,000 timed operations at both sizes of a gate. */
export function batchesOf(n) { return n >= 1000000 ? 1 : 10; }

function listsOf(load, keys) {
    const n = keys.n;
    return load === 'WRITES' ? keys.writes(batchesOf(n), n / 20) : keys.half(CHUNKS, n >= 10000 ? 2500 : 250);
}

// The gated loads at one size: worn trees, WRITES, HALF, then every entry of every tree is read back.
function runGated(n, salt, buildOrder, roundsFor, turn) {
    const keys = new Keys(n, n / 20, salt), fill = keys.fill(), wear = keys.wear(), trees = new Array(COLUMNS.length);
    for (const ci of columnOrder(buildOrder, SLOTS)) {
        if (ci < COLUMNS.length) trees[ci] = wearInto(MK[ci](n + n / 20), fill, wear);
    }
    for (const load of GATED) {
        for (let round = 0; round < roundsFor(load); round++) {
            const L = listsOf(load, keys);
            turn(load, n, round, L, (ci) => trees[ci]);
        }
    }
    for (let ci = 0; ci < COLUMNS.length; ci++) {
        if (!sameContents(trees[ci], keys)) fail('n=' + n + ': ' + COLUMNS[ci] + ' does not hold the live keys');
    }
}

function runRising(n, rounds, turn) {
    const L = risingLists(n);              // the same list every round: each round fills new trees
    for (let round = 0; round < rounds; round++) turn('RISING', n, round, L, (ci) => touch(MK[ci](n)));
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
    const warm = (load, n, round, L, treeOf) => { runRound(load, n, round, L, treeOf); };
    const warmRounds = mode === 'check' ? 1 : WARM_ROUNDS;
    runGated(WARM_N, 7000 + proc, proc, () => warmRounds, warm);
    runRising(WARM_N, warmRounds, warm);
    const print = (load, n, round, L, treeOf) => {
        const o = { proc, load, n, round, sum: L.sum };
        if (mode !== 'check') out(hostLine({ proc, load, n, round, load1: loadavg()[0] }));
        const ns = runRound(load, n, round, L, treeOf), ran = Object.keys(ns).join(',');
        // the line prints orderOf(round); ns was filled in the order that really ran
        if (ran !== orderOf(round).filter((c) => c !== EMPTY).join(',')) fail('measured in the order ' + ran);
        const raw = rowLine('RAW', { ...o, vals: ns }), pair = rowLine('PAIR', { ...o, vals: controlRatios(ns) });
        // mode check builds both timed lines as well and prints neither
        out(mode === 'gate' ? raw : mode === 'pilot' ? pair : rowLine('STEP', o));
    };
    for (const n of sizesOf(mode)) runGated(n, 100 * proc + n, proc, (load) => roundsOf(mode, load), print);
    for (const n of sizesOf(mode)) runRising(n, roundsOf(mode, 'RISING'), print);
    out(retainLine('run', proc, start, buffersNow()));
}

// --- the scav lane ----------------------------------------------------------------------------------

function scavengesIn(profile) {
    if (profile === undefined || !Array.isArray(profile.statistics)) fail('GCProfiler.stop() returned no statistics');
    let c = 0;
    for (const s of profile.statistics) if (/^(?:Scavenge|Minor)/.test(String(s.gcType))) c++;
    return c;
}

function countScavenges(run) {
    globalThis.gc();
    const prof = new v8.GCProfiler();
    prof.start();
    run();
    return scavengesIn(prof.stop());
}

// Every bp, bpT and bpS kernel of one load. A function of its own, so that its lists are dead when it returns.
function scavLoad(load) {
    const m = SCAV_N / 20, per = load === 'WRITES' ? 2 * m : 4 * m;     // per = operations per kernel call
    const keys = new Keys(SCAV_N, m, 1), fill = keys.fill(), wear = keys.wear();
    const make = (ops) => (load === 'WRITES' ? keys.writes(ops / per, m) : keys.half(ops / per, m));
    const warm = make(Math.ceil(SCAV_WARM / per) * per), counted = make(SCAV_OPS);
    for (const kernel of SCAV_KERNELS) {
        const name = kernel.split('.');
        if (name[1] !== load) continue;
        const ci = COLUMNS.indexOf(name[0]), t = wearInto(MK[ci](SCAV_N + m), fill, wear), run = KERNELS[load][ci];
        if (play(run, t, warm) !== warm.sum) fail('scav: checksum mismatch in the warm-up of ' + kernel);
        let sum = 0;
        const got = countScavenges(() => { sum = play(run, t, counted); });
        if (sum !== counted.sum || !sameContents(t, keys)) fail('scav: checksum mismatch in ' + kernel);
        out(scavLine(kernel, counted.ops, got));
    }
}

function runScav() {
    const start = buffersNow();
    for (const load of GATED) scavLoad(load);
    const box = new Array(1024).fill(null);
    teeth(box, SCAV_OPS);
    out(scavLine(TEETH, SCAV_OPS, countScavenges(() => { teeth(box, SCAV_OPS); })));
    out(retainLine('scav', 0, start, buffersNow()));
}

// --- start ------------------------------------------------------------------------------------------

// One small tree per column and one Lists, alive for the life of the process: V8 drops the optimized code of a class
// whose last instance dies, and so it drops the kernels when the last Lists dies. The trees and the lists of a size die
// before the next size starts.
const HELD = [];

/** Binds the 11 columns to the module namespaces of builds A, T and S. One call per process. */
export function bindBuilds(A, T, S) {
    if (HELD.length !== 0) fail('bindBuilds: the builds are already bound');
    const of = (mod, name) => (typeof mod[name] === 'function' ? mod[name] : fail('a build does not export ' + name));
    const all = [A, T, S].map((mod) => of(mod, 'BPlusTree'));
    if (new Set(all).size !== 3) fail('bindBuilds: the three builds must be three modules');
    [BP, BP_T, BP_S] = all;
    [TR, SG, SK, SP] = ['Treap', 'Scapegoat', 'SkipList', 'SplayTree'].map((name) => of(A, name));
    [TR_T, SG_T, SK_T, SP_T] = ['Treap', 'Scapegoat', 'SkipList', 'SplayTree'].map((name) => of(T, name));
    for (let ci = 0; ci < MK.length; ci++) HELD.push(MK[ci](8).set(0.5, 1));
    HELD.push(new Lists(0, 0, 0));
}

/** The kernel table { load: [function per column] } and the constructors per column, for tests. */
export function tablesOf() {
    const { WRITES, HALF, RISING } = KERNELS;
    return { make: MK.slice(), kernels: { WRITES: WRITES.slice(), HALF: HALF.slice(), RISING: RISING.slice() } };
}

async function main() {
    const argv = process.argv.slice(2);
    try {
        const why = childRefusal(argv, process.version, process.execArgv, process.env);
        if (why !== null) fail(why + ' (nothing measured)');
        if (COLUMNS.join(',') !== TABLE_COLUMNS || LOADS.join(',') !== Object.keys(KERNELS).join(',')) {
            fail('the kernel tables are not written for these columns and loads');
        }
        const mods = [];
        for (let i = 3; i < ARGC; i++) mods.push(await import(pathToFileURL(argv[i]).href));
        bindBuilds(mods[0], mods[1], mods[2]);
        if (argv[1] === 'scav') runScav();
        else await runLane(argv[0], Number(argv[2]));
    } catch (err) {
        // Never exit 1 for a crash: 1 means a measured MISS.
        process.stderr.write('TreeABChild: ' + String(err && err.message).replace(/[\r\n]+/g, ' ') + ' -> exit 2\n');
        process.exitCode = 2;
    }
}

function isMain() {
    try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch {
        return false;
    }
}

if (isMain()) main();
