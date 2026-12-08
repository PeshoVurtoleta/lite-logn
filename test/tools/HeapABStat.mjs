/**
 * @zakkster/lite-logn -- heap A/B tool: the statistic, the verdict rule and the log grammar (PURE).
 *
 * The pure half of the heap A/B timing tool (the parent is HeapAB.mjs, the measuring child is
 * HeapABChild.mjs, both beside this file). This module reads no file, no env and no clock, spawns
 * nothing and imports nothing -- not the library, not a node built-in -- so a test can import it
 * without measuring anything. Every export is a constant or a function of its arguments only.
 *
 * Tier: REPORTED. The tool gates no script and is in neither `npm test` nor `verify`; its exit
 * code says only whether the run completed and whether the controls held (see runCode). The
 * verdict of a SUBJECT cell (role RI2 / RI3) is printed in its CELL line and counted in a TALLY
 * line; it never reaches the exit code, and nothing here prints PASS or FAIL.
 *
 * Columns (builds, named by commit / sha256 prefix by the parent's PROV lines):
 *   bhP  BinaryHeap of the pre-change build        bhC  BinaryHeap of the current build
 *   bhT  BinaryHeap of a 2nd byte-equal copy of C  bhS  BinaryHeap of the slow mutant of C
 *   qhC  QuadHeap of the current build             qhS  QuadHeap of the slow mutant of C
 *
 * The rule (one cell = one lane x op x n; one pair = column / baseline):
 *   ratio   = column ns/op / baseline ns/op of the SAME process and the SAME round
 *   pooled  = every ratio of the cell; median, q1, q3 by linear interpolation at (count - 1) x p
 *   eps     = max(EPS_FLOOR, 3 x |median(TWIN pair) - 1|)
 *   FASTER  iff median < 1 - eps AND q3 < 1 AND every per-process median < 1
 *   SLOWER  iff median > 1 + eps AND q1 > 1 AND every per-process median > 1
 *   SAME    otherwise
 *   TWIN (bhT / bhC, an A/A pair) is judged at the FIXED EPS_FLOOR: under its own eps it could
 *   never fail. A subject cell is VOID unless its TWIN reads SAME and every SLOW pair it names
 *   reads SLOWER; a pair with a process that has no data is VOID. VOID is not a speed verdict.
 *
 * Mode pilot (controls only): the children print no ns/op. Per timed (process, op, n, round) they
 * print one PAIR line holding only the ratios of pilotPairsOf(lane) -- the TWIN and SLOW pairs --
 * and no chain of those pairs joins the two columns of a subject pair, so a pilot log cannot yield
 * a subject ratio. Its CELL lines are role TWIN / SLOW only; a cell FAILED when its TWIN is not
 * SAME or one of its SLOW pairs is not SLOWER; it ends with PDONE, never DONE.
 *
 * "As printed" rule (so a reader can recompute every CELL and TALLY line from the RAW and LOAD
 * lines alone, in decimal, by hand):
 *   - a ns/op is the STRING its RAW line prints (3 decimals), made by nsPerOp() in exact BigInt
 *     arithmetic, half-up;
 *   - a ratio is that quotient rounded half-up to 6 decimals in exact BigInt arithmetic (ratioOf);
 *   - ratios, quantiles, per-process medians and eps are held as INTEGER millionths; an
 *     interpolated quantile is rounded half-up to a millionth in integer arithmetic;
 *   - the rule compares those integers, i.e. exactly the 6-decimal numbers the CELL line prints;
 *   - a load1 is the 2-decimal string its LOAD line prints; load1_max is the largest of them.
 * No float product or float sum is ever formatted. A ratio-like value crosses a function boundary
 * as a JS Number equal to (integer millionths) / 1e6 -- one correctly rounded division -- and is
 * read back through toFixed(6) on that value itself, which returns the same integer; all rounding
 * and every comparison happen on the integers. A load1 sample is formatted once, by toFixed(2) on
 * the sample itself, and is compared and re-printed from that text.
 */

export const AB_NODE = 'v26.8.2';          // the only node the tool measures on
export const EPS_FLOOR = 0.03;             // the smallest eps of the rule; the TWIN pair's fixed eps
export const SWEEP = Object.freeze([1e3, 1e4, 1e5, 1e6, 1e7]);
export const CHECK_SWEEP = Object.freeze([1e3, 1e4]);
export const MODES = Object.freeze(['inl', 'noinl', 'check', 'pilot']);
export const LANES = Object.freeze(['inl', 'noinl']);
export const OPS = Object.freeze(['push', 'pop', 'chg']);
export const ROLES = Object.freeze(['RI2', 'RI3', 'TWIN', 'SLOW']);
export const PROCESSES = 3;                // process slots of a pair's statistic (proc = 0, 1, 2)
export const RETAIN_MAX = 1048576;         // bytes a child's arrayBuffers may grow by (1 MiB)
export const SCAV_MAX = 0;                 // scavenges an inl kernel may show in the check's scav child: none (the teeth kernel must show more)
export const CHECK_HEADER = 'CHECK: not a measurement';
export const PILOT_HEADER = 'PILOT: controls only, no subject ratio';

const MICRO = 1000000;                     // one ratio unit in millionths
const EPS_FLOOR_MICRO = 30000;             // EPS_FLOOR in millionths
const RATIO_MAX = 1e6;                     // a ratio, a quantile or an eps must be below this
const COLS_INL = Object.freeze(['bhP', 'bhC', 'bhT', 'bhS', 'qhC', 'qhS']);
const COLS_NOINL = Object.freeze(['bhP', 'bhC', 'bhT', 'bhS']);
const VERDICTS = Object.freeze(['FASTER', 'SAME', 'SLOWER', 'VOID']);
const REASONS = Object.freeze(['nodata', 'twin', 'slow']);
const INT_RE = /^(?:0|[1-9][0-9]*)$/;
const NS_RE = /^(?:0|[1-9][0-9]*)\.[0-9]{3}$/;
const LOAD_RE = /^(?:0|[1-9][0-9]*)\.[0-9]{2}$/;
const SIX_RE = /^(?:0|[1-9][0-9]*)\.[0-9]{6}$/;
const TOKEN_RE = /^[A-Za-z0-9_.:-]+$/;
const KEY_RE = /^[A-Za-z0-9_.-]+$/;

function fail(why) { throw new RangeError('[lite-logn] HeapABStat: ' + why); }
function ascending(a, b) { return a - b; }
function isObj(o) { return o !== null && typeof o === 'object' && !Array.isArray(o); }
function isCount(v) { return Number.isSafeInteger(v) && v >= 0; }
function isLine(s) { return typeof s === 'string' && s.indexOf('\n') < 0 && s.indexOf('\r') < 0; }

function mkPair(col, base, role, slow) {
    return Object.freeze({ name: col + '/' + base, col, base, role, slow: Object.freeze(slow) });
}
const PAIRS_INL = Object.freeze([
    mkPair('qhC', 'bhC', 'RI2', ['bhS/bhC', 'qhS/qhC']),
    mkPair('bhC', 'bhP', 'RI3', ['bhS/bhP']),
    mkPair('bhT', 'bhC', 'TWIN', []),
    mkPair('bhS', 'bhC', 'SLOW', []),
    mkPair('qhS', 'qhC', 'SLOW', []),
    mkPair('bhS', 'bhP', 'SLOW', []),
]);
const PAIRS_NOINL = Object.freeze([
    mkPair('bhC', 'bhP', 'RI3', ['bhS/bhP']),
    mkPair('bhT', 'bhC', 'TWIN', []),
    mkPair('bhS', 'bhP', 'SLOW', []),
]);
const TWIN_NAME = 'bhT/bhC';
// The pairs a pilot prints: controls only. No chain of them joins the two columns of a subject pair
// (qhC - bhC, bhC - bhP), so no subject ratio can be derived from PAIR lines.
const PILOT_INL = Object.freeze([
    mkPair('bhT', 'bhC', 'TWIN', []),
    mkPair('bhS', 'bhC', 'SLOW', []),
    mkPair('qhS', 'qhC', 'SLOW', []),
]);
const PILOT_NOINL = Object.freeze([
    mkPair('bhT', 'bhC', 'TWIN', []),
    mkPair('bhS', 'bhP', 'SLOW', []),
]);

// --- run shape ----------------------------------------------------------------------------------

/** The n values of a mode: CHECK_SWEEP for `check`, the full SWEEP otherwise. Throws on an unknown mode. */
export function sweepOf(mode) {
    if (mode === 'check') return CHECK_SWEEP;
    if (mode === 'inl' || mode === 'noinl' || mode === 'pilot') return SWEEP;
    return fail('unknown mode ' + String(mode) + ': one of ' + MODES.join(' | '));
}

/** The lanes a mode runs, in run order. Throws on an unknown mode. */
export function lanesOf(mode) {
    if (mode === 'check' || mode === 'pilot') return LANES;
    if (mode === 'inl') return Object.freeze(['inl']);
    if (mode === 'noinl') return Object.freeze(['noinl']);
    return fail('unknown mode ' + String(mode) + ': one of ' + MODES.join(' | '));
}

/** Measuring child processes per lane of a mode. Throws on an unknown mode. */
export function processesOf(mode) {
    if (mode === 'check') return 1;
    if (mode === 'inl' || mode === 'noinl' || mode === 'pilot') return PROCESSES;
    return fail('unknown mode ' + String(mode) + ': one of ' + MODES.join(' | '));
}

/**
 * Timed rounds per (process, n). `mode` is inl | noinl | check; a lane name is its own mode, so
 * kOf(lane, n) is the round count of a full run of that lane. Throws on an unknown mode, on an n
 * the mode does not run, and on mode pilot (it runs two lanes, each with the lane's own count).
 */
export function kOf(mode, n) {
    if (mode === 'pilot') fail('kOf: mode pilot runs two lanes with their own round counts: ask kOf(lane, n)');
    if (sweepOf(mode).indexOf(n) < 0) {
        fail('kOf: mode ' + mode + ' runs n = ' + sweepOf(mode).join(', ') + ' only, got ' + String(n));
    }
    if (mode === 'check') return 2;
    if (mode === 'inl') return 6;
    return n === 1e7 ? 4 : 8;
}

/** The measured columns of a lane, in the order a RAW line prints them. Throws on an unknown lane. */
export function columnsOf(lane) {
    if (lane === 'inl') return COLS_INL;
    if (lane === 'noinl') return COLS_NOINL;
    return fail('unknown lane ' + String(lane) + ': one of ' + LANES.join(' | '));
}

/**
 * The pairs of a lane, in the order their CELL lines are printed: frozen
 * `{ name: '<col>/<base>', col, base, role, slow }`; `slow` names the SLOW pairs a subject pair
 * (role RI2 / RI3) needs SLOWER, and is empty for a TWIN or SLOW pair. Throws on an unknown lane.
 */
export function pairsOf(lane) {
    if (lane === 'inl') return PAIRS_INL;
    if (lane === 'noinl') return PAIRS_NOINL;
    return fail('unknown lane ' + String(lane) + ': one of ' + LANES.join(' | '));
}

/**
 * The pairs a pilot prints for a lane, in PAIR / CELL print order: the frozen shape of pairsOf
 * (`slow` always empty), roles TWIN and SLOW only. Throws on an unknown lane.
 */
export function pilotPairsOf(lane) {
    if (lane === 'inl') return PILOT_INL;
    if (lane === 'noinl') return PILOT_NOINL;
    return fail('unknown lane ' + String(lane) + ': one of ' + LANES.join(' | '));
}

/** RAW lines of a complete run of a mode: lanes x processes x ops x the rounds of every n; 0 for pilot. */
export function expectedRaw(mode) {
    const sweep = sweepOf(mode);
    if (mode === 'pilot') return 0;
    let rounds = 0;
    for (let i = 0; i < sweep.length; i++) rounds += kOf(mode, sweep[i]);
    return lanesOf(mode).length * processesOf(mode) * OPS.length * rounds;
}

/**
 * PAIR lines of a complete run of a mode: mode pilot prints one per timed (lane, process, op, n,
 * round) of a full inl run plus a full noinl run; mode check one beside every RAW line; modes inl
 * and noinl none. Throws on an unknown mode.
 */
export function expectedPair(mode) {
    if (mode === 'pilot') return expectedRaw('inl') + expectedRaw('noinl');
    if (mode === 'check') return expectedRaw('check');
    sweepOf(mode);
    return 0;
}

// Round r of the two-column ABBA interleave: true = first column first. The same expression as
// WitnessCalib's controlFirst(r); restated here because this module imports nothing.
function abba(r) { return (((r + 1) >> 1) & 1) === 0; }

/**
 * The measuring order of round r (0-based) for C columns: `order[p]` is the INDEX of the column
 * measured at position p. Start s = (2 x (r >> 1)) % C; the columns s, s + 1, ... (mod C) run
 * forward on an ABBA "A" round and reversed on a "B" round. For an EVEN C every column holds every
 * position exactly once in rounds 0 .. C - 1 (and in every later block of C rounds), and C = 2 is
 * the ABBA interleave itself. An odd C has no such guarantee and is refused.
 * @param {number} r round, an integer in [0, 2^30)
 * @param {number} C column count, an even integer in [2, 64]
 * @returns {number[]}
 */
export function columnOrder(r, C) {
    if (!Number.isInteger(r) || r < 0 || r > 0x3FFFFFFF) fail('columnOrder round must be an integer in [0, 2^30), got ' + String(r));
    if (!Number.isInteger(C) || C < 2 || C > 64 || (C & 1) !== 0) fail('columnOrder needs an even column count in [2, 64], got ' + String(C));
    const s = (2 * (r >> 1)) % C;
    const forward = abba(r);
    const order = new Array(C);
    for (let p = 0; p < C; p++) order[forward ? p : C - 1 - p] = (s + p) % C;
    return order;
}

/** The column NAMES of a lane in the measuring order of round r (what a RAW line prints as `order=`). */
export function orderOf(lane, r) {
    const cols = columnsOf(lane);
    const order = columnOrder(r, cols.length);
    for (let p = 0; p < order.length; p++) order[p] = cols[order[p]];
    return order;
}

/** Why this process must not measure (a message), or null when it may. Arguments are judged first. */
export function refusal(argv, version) {
    if (!Array.isArray(argv) || argv.length !== 1) {
        return 'takes exactly one argument, one of ' + MODES.join(' | ') +
            ' (got ' + (Array.isArray(argv) ? argv.length + ')' : 'no argument list)');
    }
    if (typeof argv[0] !== 'string' || MODES.indexOf(argv[0]) < 0) {
        return 'unknown mode "' + String(argv[0]) + '": one of ' + MODES.join(' | ') +
            (argv[0] === 'full' ? ' (there is no full mode: run inl, then noinl)' : '');
    }
    if (version !== AB_NODE) return 'needs node ' + AB_NODE + ', this is ' + String(version);
    return null;
}

// --- exact decimals -----------------------------------------------------------------------------

// A ratio-like Number as integer millionths: the double's own value rounded to 6 decimals.
function microOf(x, label) {
    if (typeof x !== 'number' || !(x > 0) || !(x < RATIO_MAX)) {
        fail(label + ' must be a number in (0, 1e6), got ' + String(x));
    }
    const m = Number(x.toFixed(6).replace('.', ''));
    if (m === 0) fail(label + ' rounds to 0 at 6 decimals: ' + String(x));
    return m;
}

// Integer millionths as text with 6 decimals.
function fix6(m) {
    const f = m % MICRO;
    return ((m - f) / MICRO) + '.' + String(f + MICRO).slice(1);
}

// A ns/op string as integer thousandths (BigInt); 0.000 is a clock that saw nothing.
function milliOf(s, label) {
    if (typeof s !== 'string' || !NS_RE.test(s)) {
        fail(label + ' must be a ns/op as printed (digits, a dot, 3 decimals), got ' + String(s));
    }
    const v = BigInt(s.replace('.', ''));
    if (v === 0n) fail(label + ' is 0.000 ns/op: the clock did not see the batch');
    return v;
}

/**
 * A batch time as its RAW line prints it: elapsed ns / ops, rounded half-up to 3 decimals in exact
 * BigInt arithmetic. Throws unless elapsedNs is a bigint > 0 and ops a safe integer > 0, and when
 * the result would print 0.000.
 * @param {bigint} elapsedNs
 * @param {number} ops
 * @returns {string}
 */
export function nsPerOp(elapsedNs, ops) {
    if (typeof elapsedNs !== 'bigint' || elapsedNs <= 0n) fail('nsPerOp needs elapsed ns as a bigint > 0, got ' + String(elapsedNs));
    if (!Number.isSafeInteger(ops) || ops <= 0) fail('nsPerOp needs ops as an integer > 0, got ' + String(ops));
    const d = BigInt(ops);
    const milli = (2n * 1000n * elapsedNs + d) / (2n * d);
    if (milli === 0n) fail('nsPerOp: ' + elapsedNs + ' ns over ' + ops + ' ops prints 0.000');
    const s = milli.toString();
    return s.length > 3 ? s.slice(0, -3) + '.' + s.slice(-3) : '0.' + ('00' + s).slice(-3);
}

/**
 * One paired ratio: column / baseline, both ns/op AS PRINTED (strings with 3 decimals), rounded
 * half-up to 6 decimals in exact BigInt arithmetic. Throws on any other argument, on a 0.000 side
 * and on a ratio outside (0, 1e6).
 * @param {string} colNs
 * @param {string} baseNs
 * @returns {number}
 */
export function ratioOf(colNs, baseNs) {
    const a = milliOf(colNs, 'ratioOf column'), b = milliOf(baseNs, 'ratioOf baseline');
    const q = (2n * 1000000n * a + b) / (2n * b);
    if (q <= 0n || q >= 1000000000000n) fail('ratioOf: ' + colNs + ' / ' + baseNs + ' is outside (0, 1e6) at 6 decimals');
    return Number(q) / MICRO;
}

function sortedMicro(values, label) {
    if (!Array.isArray(values)) fail(label + ' needs an array of ratios, got ' + String(values));
    const s = new Array(values.length);
    for (let i = 0; i < values.length; i++) s[i] = microOf(values[i], label + ' value #' + i);
    return s.sort(ascending);
}

// The p4 / 4 quantile of ascending integer millionths (count >= 1), rounded half-up to a millionth.
function quantMicro(s, p4) {
    const num = (s.length - 1) * p4;
    const f4 = num % 4, lo = (num - f4) / 4;
    if (f4 === 0) return s[lo];
    const v4 = 4 * s[lo] + f4 * (s[lo + 1] - s[lo]);
    const r = (v4 + 2) % 4;
    return (v4 + 2 - r) / 4;
}

/**
 * A quantile by linear interpolation at (count - 1) x p, of ratios read at 6 decimals; the result
 * is rounded half-up to 6 decimals in integer arithmetic. `values` need not be sorted. Throws on a
 * p outside { 0, 0.25, 0.5, 0.75, 1 }, on an empty or non-array `values` and on a member outside
 * (0, 1e6).
 * @param {number[]} values
 * @param {number} p
 * @returns {number}
 */
export function quantile(values, p) {
    const p4 = p * 4;
    if (!(p4 === 0 || p4 === 1 || p4 === 2 || p4 === 3 || p4 === 4)) fail('quantile p must be 0, 0.25, 0.5, 0.75 or 1, got ' + String(p));
    const s = sortedMicro(values, 'quantile');
    if (s.length === 0) fail('quantile of no values');
    return quantMicro(s, p4) / MICRO;
}

/**
 * The statistic of one pair: `processes[i]` holds the ratios of process i (any order; an empty
 * array = that process has no data). Returns the pooled count, median, q1, q3 and one median per
 * process (null for a process with no data); median / q1 / q3 are null when no process has data.
 * Throws on a non-array, on zero processes, on a non-array member and on a ratio outside (0, 1e6).
 * @param {number[][]} processes
 * @returns {{ count: number, median: number|null, q1: number|null, q3: number|null, processMedians: (number|null)[] }}
 */
export function pairStat(processes) {
    if (!Array.isArray(processes) || processes.length === 0) fail('pairStat needs one array of ratios per process, got ' + String(processes));
    const all = [], pm = new Array(processes.length);
    for (let i = 0; i < processes.length; i++) {
        const s = sortedMicro(processes[i], 'pairStat process #' + i);
        pm[i] = s.length === 0 ? null : quantMicro(s, 2) / MICRO;
        for (let j = 0; j < s.length; j++) all.push(s[j]);
    }
    if (all.length === 0) return { count: 0, median: null, q1: null, q3: null, processMedians: pm };
    all.sort(ascending);
    return {
        count: all.length,
        median: quantMicro(all, 2) / MICRO, q1: quantMicro(all, 1) / MICRO, q3: quantMicro(all, 3) / MICRO,
        processMedians: pm,
    };
}

function checkStat(st, label) {
    if (!isObj(st) || !isCount(st.count) || !Array.isArray(st.processMedians) || st.processMedians.length === 0) {
        fail(label + ' must be a pairStat() result');
    }
    if (st.count === 0) {
        if (st.median !== null || st.q1 !== null || st.q3 !== null) fail(label + ' has count 0 but a median, q1 or q3');
        return;
    }
    microOf(st.median, label + ' median');
    microOf(st.q1, label + ' q1');
    microOf(st.q3, label + ' q3');
}

function hasData(st) {
    if (st.count === 0) return false;
    for (let i = 0; i < st.processMedians.length; i++) if (st.processMedians[i] === null) return false;
    return true;
}

function epsMicro(eps, label) {
    const e = microOf(eps, label);
    if (e < EPS_FLOOR_MICRO) fail(label + ' must be >= EPS_FLOOR ' + EPS_FLOOR + ', got ' + String(eps));
    return e;
}

/**
 * eps of a cell from the median of its TWIN pair: max(EPS_FLOOR, 3 x |median - 1|), exact at 6
 * decimals. Throws on a median that is not a number in (0, 1e6).
 */
export function epsOf(twinMedian) {
    const d = microOf(twinMedian, 'epsOf twin median') - MICRO;
    const e = 3 * (d < 0 ? -d : d);
    return (e > EPS_FLOOR_MICRO ? e : EPS_FLOOR_MICRO) / MICRO;
}

/**
 * The rule on one pair's statistic at a given eps: 'FASTER' | 'SLOWER' | 'SAME', or 'NODATA' when
 * the pair has no ratio or any process has none. Compared at 6 decimals, as the CELL line prints.
 * Throws on a `stat` that is not a pairStat() result and on an eps that is not in [EPS_FLOOR, 1e6).
 * @param {{ count: number, median: number|null, q1: number|null, q3: number|null, processMedians: (number|null)[] }} stat
 * @param {number} eps
 * @returns {'FASTER'|'SLOWER'|'SAME'|'NODATA'}
 */
export function rule(stat, eps) {
    checkStat(stat, 'rule stat');
    const e = epsMicro(eps, 'rule eps');
    if (!hasData(stat)) return 'NODATA';
    const m = microOf(stat.median, 'rule median');
    let faster = m < MICRO - e && microOf(stat.q3, 'rule q3') < MICRO;
    let slower = m > MICRO + e && microOf(stat.q1, 'rule q1') > MICRO;
    for (let i = 0; i < stat.processMedians.length; i++) {
        const v = microOf(stat.processMedians[i], 'rule process median #' + i);
        if (!(v < MICRO)) faster = false;
        if (!(v > MICRO)) slower = false;
    }
    return faster ? 'FASTER' : slower ? 'SLOWER' : 'SAME';
}

function verdictOf(verdict, reason, eps) {
    return { verdict, reason, eps, text: reason === null ? verdict : verdict + '(' + reason + ')' };
}

/**
 * The verdict of one CELL line. `input` = { role, stat, twin, slow }:
 *   role  'RI2' | 'RI3' | 'TWIN' | 'SLOW'
 *   stat  the pair's own pairStat() result
 *   twin  the cell's TWIN-pair statistic (needed by RI2 / RI3 / SLOW; not read for TWIN)
 *   slow  the statistics of the SLOW pairs a subject needs: exactly 2 for RI2, exactly 1 for RI3
 *         (not read for TWIN / SLOW)
 * TWIN: the rule at the FIXED EPS_FLOOR. SLOW: the rule at eps = epsOf(twin median). RI2 / RI3, in
 * this order: VOID(nodata) when stat, twin or any slow lacks data in a process; VOID(twin) unless
 * the TWIN reads SAME at EPS_FLOOR; VOID(slow) unless every slow reads SLOWER at eps; else the
 * rule at eps. A TWIN or SLOW pair without data is VOID(nodata) too.
 * Returns { verdict, reason, eps, text }: verdict 'FASTER' | 'SAME' | 'SLOWER' | 'VOID'; reason
 * null | 'nodata' | 'twin' | 'slow'; eps a number, or null when the TWIN has no median; text the
 * CELL line's token (`SAME`, `VOID(twin)`, ...). Throws on an unknown key, an unknown role, a
 * statistic that is not a pairStat() result and a wrong number of slow statistics.
 */
export function cellVerdict(input) {
    if (!isObj(input)) fail('cellVerdict needs { role, stat, twin, slow }');
    for (const k of Object.keys(input)) {
        if (k !== 'role' && k !== 'stat' && k !== 'twin' && k !== 'slow') fail('cellVerdict: unknown key "' + k + '" (role, stat, twin, slow)');
    }
    const role = input.role, stat = input.stat;
    if (ROLES.indexOf(role) < 0) fail('cellVerdict: unknown role ' + String(role) + ' (' + ROLES.join(' | ') + ')');
    checkStat(stat, 'cellVerdict stat');
    if (role === 'TWIN') {
        const v = rule(stat, EPS_FLOOR);
        return v === 'NODATA' ? verdictOf('VOID', 'nodata', EPS_FLOOR) : verdictOf(v, null, EPS_FLOOR);
    }
    const twin = input.twin;
    checkStat(twin, 'cellVerdict twin');
    const eps = twin.median === null ? null : epsOf(twin.median);
    let slow = [];
    if (role !== 'SLOW') {
        const want = role === 'RI2' ? 2 : 1;
        slow = input.slow;
        if (!Array.isArray(slow) || slow.length !== want) fail('cellVerdict: role ' + role + ' needs exactly ' + want + ' slow statistic(s)');
        for (let i = 0; i < want; i++) checkStat(slow[i], 'cellVerdict slow #' + i);
    }
    let complete = hasData(stat) && hasData(twin);
    for (let i = 0; i < slow.length; i++) if (!hasData(slow[i])) complete = false;
    if (!complete) return verdictOf('VOID', 'nodata', eps);
    if (role === 'SLOW') return verdictOf(rule(stat, eps), null, eps);
    if (rule(twin, EPS_FLOOR) !== 'SAME') return verdictOf('VOID', 'twin', eps);
    for (let i = 0; i < slow.length; i++) if (rule(slow[i], eps) !== 'SLOWER') return verdictOf('VOID', 'slow', eps);
    return verdictOf(rule(stat, eps), null, eps);
}

/**
 * The exit code of a run, from CONTROL facts only: `facts` = { completed, voidCells }. 2 = not
 * completed (refused or crashed); 1 = completed, >= 1 subject cell VOID; 0 = completed, the
 * controls held in every cell. Any other key throws: no subject verdict may be passed in.
 * @param {{ completed: boolean, voidCells: number }} facts
 * @returns {0|1|2}
 */
export function runCode(facts) {
    if (!isObj(facts)) fail('runCode needs { completed, voidCells }');
    for (const k of Object.keys(facts)) {
        if (k !== 'completed' && k !== 'voidCells') fail('runCode: unknown key "' + k + '": it takes completed and voidCells only, never a verdict');
    }
    if (typeof facts.completed !== 'boolean') fail('runCode: completed must be a boolean');
    if (!isCount(facts.voidCells)) fail('runCode: voidCells must be an integer >= 0, got ' + String(facts.voidCells));
    if (!facts.completed) return 2;
    return facts.voidCells === 0 ? 0 : 1;
}

/** True iff a child's arrayBuffers grew by at most RETAIN_MAX bytes; anything unverifiable is false. */
export function retainOk(startBytes, endBytes) {
    if (!isCount(startBytes) || !isCount(endBytes)) return false;
    return endBytes - startBytes <= RETAIN_MAX;
}

// --- log lines ----------------------------------------------------------------------------------

function checkLane(kind, lane) {
    if (LANES.indexOf(lane) < 0) fail(kind + ' lane must be one of ' + LANES.join(' | ') + ', got ' + String(lane));
}
function checkProc(kind, proc) {
    if (!isCount(proc) || proc >= PROCESSES) fail(kind + ' proc must be an integer in [0, ' + PROCESSES + '), got ' + String(proc));
}
function checkN(kind, n) {
    if (SWEEP.indexOf(n) < 0) fail(kind + ' n must be one of ' + SWEEP.join(', ') + ', got ' + String(n));
}
function checkRound(kind, lane, n, round) {
    if (!isCount(round) || round >= kOf(lane, n)) fail(kind + ' round must be an integer in [0, ' + kOf(lane, n) + ') for lane ' + lane + ' n ' + n + ', got ' + String(round));
}
function checkOp(kind, op) {
    if (OPS.indexOf(op) < 0) fail(kind + ' op must be one of ' + OPS.join(' | ') + ', got ' + String(op));
}

/** `PROV <key>=<value>`: one provenance fact; the value is printed verbatim (it may hold spaces and `=`). */
export function provLine(key, value) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) fail('PROV key must match [A-Za-z0-9_.-]+, got ' + String(key));
    if (!isLine(value)) fail('PROV value must be a one-line string (key ' + key + '), got ' + String(value));
    return 'PROV ' + key + '=' + value;
}

/** `LOAD lane=.. proc=.. n=.. round=.. load1=<2 decimals | unknown>`; load1 null prints `unknown`, never 0. */
export function loadLine(o) {
    if (!isObj(o)) fail('loadLine needs { lane, proc, n, round, load1 }');
    checkLane('LOAD', o.lane); checkProc('LOAD', o.proc); checkN('LOAD', o.n); checkRound('LOAD', o.lane, o.n, o.round);
    let text = 'unknown';
    if (o.load1 !== null) {
        if (typeof o.load1 !== 'number' || !(o.load1 >= 0) || !(o.load1 < RATIO_MAX)) fail('LOAD load1 must be a number in [0, 1e6) or null, got ' + String(o.load1));
        text = o.load1.toFixed(2);
    }
    return 'LOAD lane=' + o.lane + ' proc=' + o.proc + ' n=' + o.n + ' round=' + o.round + ' load1=' + text;
}

/**
 * `BUSY at=<token> count=<integer | unknown> detail=<text>`: other busy node processes at one
 * sampling point. count null = the probe failed: it prints `unknown`, never 0.
 */
export function busyLine(o) {
    if (!isObj(o)) fail('busyLine needs { at, count, detail }');
    if (typeof o.at !== 'string' || !TOKEN_RE.test(o.at)) fail('BUSY at must match [A-Za-z0-9_.:-]+, got ' + String(o.at));
    if (o.count !== null && !isCount(o.count)) fail('BUSY count must be an integer >= 0 or null, got ' + String(o.count));
    if (!isLine(o.detail) || o.detail === '') fail('BUSY detail must be a non-empty one-line string');
    return 'BUSY at=' + o.at + ' count=' + (o.count === null ? 'unknown' : o.count) + ' detail=' + o.detail;
}

/**
 * `RAW lane=.. proc=.. op=.. n=.. round=.. order=<names> <col>=<ns/op> ...`: one timed round of one
 * op, every column of the lane in columnsOf() order. `order` must be orderOf(lane, round) and every
 * `ns[col]` a ns/op string with 3 decimals; a missing or extra column throws.
 */
export function rawLine(o) {
    if (!isObj(o)) fail('rawLine needs { lane, proc, op, n, round, order, ns }');
    checkLane('RAW', o.lane); checkProc('RAW', o.proc); checkOp('RAW', o.op); checkN('RAW', o.n); checkRound('RAW', o.lane, o.n, o.round);
    const cols = columnsOf(o.lane);
    const want = orderOf(o.lane, o.round).join(',');
    if (!Array.isArray(o.order) || o.order.join(',') !== want) {
        fail('RAW order of lane ' + o.lane + ' round ' + o.round + ' must be ' + want + ', got ' + String(o.order));
    }
    if (!isObj(o.ns) || Object.keys(o.ns).length !== cols.length) fail('RAW ns must hold exactly the columns ' + cols.join(', '));
    let s = 'RAW lane=' + o.lane + ' proc=' + o.proc + ' op=' + o.op + ' n=' + o.n + ' round=' + o.round + ' order=' + want;
    for (let i = 0; i < cols.length; i++) {
        const v = o.ns[cols[i]];
        if (typeof v !== 'string' || !NS_RE.test(v)) fail('RAW ' + cols[i] + ' must be a ns/op with 3 decimals, got ' + String(v));
        s += ' ' + cols[i] + '=' + v;
    }
    return s;
}

function statText(x, label) { return x === null ? 'na' : fix6(microOf(x, label)); }

/**
 * `CELL lane=.. op=.. n=.. pair=<col>/<base> role=.. count=.. median=.. q1=.. q3=.. pm=.. eps=..
 * load1_max=.. verdict=..` for `o` = { lane, op, n, col, base, role, stat, load1Max, v }: `stat` a
 * pairStat() result with PROCESSES process medians, `load1Max` a number or null (`unknown`), `v` a
 * cellVerdict() result. (col, base, role) must be a pair of the lane.
 */
export function cellLine(o) {
    if (!isObj(o)) fail('cellLine needs { lane, op, n, col, base, role, stat, load1Max, v }');
    checkLane('CELL', o.lane); checkOp('CELL', o.op); checkN('CELL', o.n);
    const pairs = pairsOf(o.lane);
    let known = false;
    for (let i = 0; i < pairs.length; i++) if (pairs[i].col === o.col && pairs[i].base === o.base && pairs[i].role === o.role) known = true;
    if (!known) fail('CELL ' + String(o.col) + '/' + String(o.base) + ' role ' + String(o.role) + ' is not a pair of lane ' + o.lane);
    const st = o.stat, v = o.v;
    checkStat(st, 'CELL stat');
    if (st.processMedians.length !== PROCESSES) fail('CELL stat needs exactly ' + PROCESSES + ' process medians');
    if (!isObj(v) || VERDICTS.indexOf(v.verdict) < 0) fail('CELL v must be a cellVerdict() result');
    if ((v.verdict === 'VOID') !== (v.reason !== null) || (v.reason !== null && REASONS.indexOf(v.reason) < 0)) {
        fail('CELL verdict ' + v.verdict + ' with reason ' + String(v.reason));
    }
    let load = 'unknown';
    if (o.load1Max !== null) {
        if (typeof o.load1Max !== 'number' || !(o.load1Max >= 0) || !(o.load1Max < RATIO_MAX)) fail('CELL load1Max must be a number in [0, 1e6) or null, got ' + String(o.load1Max));
        load = o.load1Max.toFixed(2);
    }
    let pm = '';
    for (let i = 0; i < PROCESSES; i++) pm += (i === 0 ? '' : ',') + statText(st.processMedians[i], 'CELL process median #' + i);
    return 'CELL lane=' + o.lane + ' op=' + o.op + ' n=' + o.n + ' pair=' + o.col + '/' + o.base + ' role=' + o.role +
        ' count=' + st.count + ' median=' + statText(st.median, 'CELL median') + ' q1=' + statText(st.q1, 'CELL q1') +
        ' q3=' + statText(st.q3, 'CELL q3') + ' pm=' + pm +
        ' eps=' + (v.eps === null ? 'na' : fix6(epsMicro(v.eps, 'CELL eps'))) +
        ' load1_max=' + load + ' verdict=' + (v.reason === null ? v.verdict : v.verdict + '(' + v.reason + ')');
}

/** `TALLY lane=.. role=.. cells=.. FASTER=.. SAME=.. SLOWER=.. VOID=..`: counts only; cells must be their sum. */
export function tallyLine(o) {
    if (!isObj(o)) fail('tallyLine needs { lane, role, cells, FASTER, SAME, SLOWER, VOID }');
    checkLane('TALLY', o.lane);
    if (ROLES.indexOf(o.role) < 0) fail('TALLY role must be one of ' + ROLES.join(' | ') + ', got ' + String(o.role));
    if (!isCount(o.cells) || !isCount(o.FASTER) || !isCount(o.SAME) || !isCount(o.SLOWER) || !isCount(o.VOID)) fail('TALLY counts must be integers >= 0');
    if (o.FASTER + o.SAME + o.SLOWER + o.VOID !== o.cells) fail('TALLY cells ' + o.cells + ' is not the sum of its four counts');
    return 'TALLY lane=' + o.lane + ' role=' + o.role + ' cells=' + o.cells + ' FASTER=' + o.FASTER + ' SAME=' + o.SAME +
        ' SLOWER=' + o.SLOWER + ' VOID=' + o.VOID;
}

/**
 * `DONE mode=.. raw=<count>/<expected> subject=.. void=.. code=<0|1>`, the last line of a completed
 * inl, noinl or check run. Throws on mode pilot: a pilot ends with PDONE (pdoneLine) and its
 * expectedRaw is 0, so the raw count alone would not refuse it. Throws unless raw ===
 * expectedRaw(mode) (so a DONE line exists only for a complete RAW set) and voidCells <= subject.
 * code = runCode({ completed: true, voidCells }).
 */
export function doneLine(o) {
    if (!isObj(o)) fail('doneLine needs { mode, raw, subject, voidCells }');
    if (o.mode === 'pilot') fail('DONE: mode pilot has no DONE line, a pilot ends with PDONE (pdoneLine)');
    const expected = expectedRaw(o.mode);
    if (o.raw !== expected) fail('DONE: mode ' + o.mode + ' needs ' + expected + ' RAW lines, got ' + String(o.raw));
    if (!isCount(o.subject) || !isCount(o.voidCells) || o.voidCells > o.subject) fail('DONE: subject and voidCells must be integers with 0 <= voidCells <= subject');
    return 'DONE mode=' + o.mode + ' raw=' + o.raw + '/' + expected + ' subject=' + o.subject + ' void=' + o.voidCells +
        ' code=' + runCode({ completed: true, voidCells: o.voidCells });
}

/**
 * `PAIR lane=.. proc=.. op=.. n=.. round=.. order=<names> <col>/<base>=<ratio> ...`: one timed round
 * of one op as a pilot prints it -- the ratios of pilotPairsOf(lane), 6 decimals, and NOTHING else:
 * no ns/op, no other pair. `o` carries exactly one of
 *   ns      the round's { <col>: ns/op string }: any columns of the lane, at least those the pilot
 *           pairs need (a column the pilot leaves unclocked is simply absent); ratio = ratioOf()
 *   ratios  { '<col>/<base>': number } with EXACTLY the pilot pair names of the lane (what
 *           parseLog hands back); any other pair name throws
 * `order` must be orderOf(lane, round).
 */
export function pairLine(o) {
    if (!isObj(o)) fail('pairLine needs { lane, proc, op, n, round, order } and one of ns / ratios');
    checkLane('PAIR', o.lane); checkProc('PAIR', o.proc); checkOp('PAIR', o.op); checkN('PAIR', o.n); checkRound('PAIR', o.lane, o.n, o.round);
    const want = orderOf(o.lane, o.round).join(',');
    if (!Array.isArray(o.order) || o.order.join(',') !== want) {
        fail('PAIR order of lane ' + o.lane + ' round ' + o.round + ' must be ' + want + ', got ' + String(o.order));
    }
    const pairs = pilotPairsOf(o.lane);
    if ((o.ns === undefined) === (o.ratios === undefined)) fail('PAIR needs exactly one of ns and ratios');
    let s = 'PAIR lane=' + o.lane + ' proc=' + o.proc + ' op=' + o.op + ' n=' + o.n + ' round=' + o.round + ' order=' + want;
    if (o.ns !== undefined) {
        if (!isObj(o.ns)) fail('PAIR ns must be an object of ns/op strings');
        const cols = columnsOf(o.lane);
        for (const k of Object.keys(o.ns)) {
            if (cols.indexOf(k) < 0) fail('PAIR ns holds ' + k + ', which is not a column of lane ' + o.lane);
            if (typeof o.ns[k] !== 'string' || !NS_RE.test(o.ns[k])) fail('PAIR ns ' + k + ' must be a ns/op with 3 decimals, got ' + String(o.ns[k]));
        }
        for (let i = 0; i < pairs.length; i++) {
            const p = pairs[i];
            if (o.ns[p.col] === undefined || o.ns[p.base] === undefined) fail('PAIR ns lacks a column of the pilot pair ' + p.name);
            s += ' ' + p.name + '=' + fix6(microOf(ratioOf(o.ns[p.col], o.ns[p.base]), 'PAIR ' + p.name));
        }
        return s;
    }
    if (!isObj(o.ratios)) fail('PAIR ratios must be an object of ratios by pair name');
    for (const k of Object.keys(o.ratios)) {
        let known = false;
        for (let i = 0; i < pairs.length; i++) if (pairs[i].name === k) known = true;
        if (!known) fail('PAIR may not print ' + k + ': it is not a pilot pair of lane ' + o.lane);
    }
    for (let i = 0; i < pairs.length; i++) {
        const v = o.ratios[pairs[i].name];
        if (v === undefined) fail('PAIR ratios lacks the pilot pair ' + pairs[i].name);
        s += ' ' + pairs[i].name + '=' + fix6(microOf(v, 'PAIR ' + pairs[i].name));
    }
    return s;
}

/**
 * `PDONE pair=<count>/<expected> cells=.. failed=.. code=<0|1>`, the last line of a completed pilot.
 * Throws unless pair === expectedPair('pilot') and 0 <= failed <= cells. `failed` = cells whose
 * TWIN is not SAME or one of whose SLOW pairs is not SLOWER; code = runCode({ completed: true,
 * voidCells: failed }).
 */
export function pdoneLine(o) {
    if (!isObj(o)) fail('pdoneLine needs { pair, cells, failed }');
    const expected = expectedPair('pilot');
    if (o.pair !== expected) fail('PDONE: a pilot needs ' + expected + ' PAIR lines, got ' + String(o.pair));
    if (!isCount(o.cells) || !isCount(o.failed) || o.failed > o.cells) fail('PDONE: cells and failed must be integers with 0 <= failed <= cells');
    return 'PDONE pair=' + o.pair + '/' + expected + ' cells=' + o.cells + ' failed=' + o.failed +
        ' code=' + runCode({ completed: true, voidCells: o.failed });
}

/** `SCAV kernel=<token> ops=<integer> scavenges=<integer>`: scavenges one kernel showed in the scav child. */
export function scavLine(o) {
    if (!isObj(o)) fail('scavLine needs { kernel, ops, scavenges }');
    if (typeof o.kernel !== 'string' || !TOKEN_RE.test(o.kernel)) fail('SCAV kernel must match [A-Za-z0-9_.:-]+, got ' + String(o.kernel));
    if (!isCount(o.ops) || o.ops === 0 || !isCount(o.scavenges)) fail('SCAV needs ops > 0 and scavenges >= 0 as integers');
    return 'SCAV kernel=' + o.kernel + ' ops=' + o.ops + ' scavenges=' + o.scavenges;
}

/**
 * `RETAIN lane=<inl | noinl | scav> proc=.. start=<bytes> end=<bytes> growth=<signed bytes>
 * ok=<yes | no>`: one child's arrayBuffers before its first round and after its last gc().
 */
export function retainLine(o) {
    if (!isObj(o)) fail('retainLine needs { lane, proc, start, end }');
    if (o.lane !== 'scav') checkLane('RETAIN', o.lane);
    checkProc('RETAIN', o.proc);
    if (!isCount(o.start) || !isCount(o.end)) fail('RETAIN start and end must be integers >= 0 (bytes)');
    return 'RETAIN lane=' + o.lane + ' proc=' + o.proc + ' start=' + o.start + ' end=' + o.end +
        ' growth=' + (o.end - o.start) + ' ok=' + (retainOk(o.start, o.end) ? 'yes' : 'no');
}

// --- reading a log ------------------------------------------------------------------------------

// `KIND k1=v1 k2=v2 ...` -> { k1: 'v1', ... }; a token without `=` or a repeated key throws.
function fieldsOf(line, at) {
    const t = line.split(' ');
    const f = Object.create(null);
    for (let i = 1; i < t.length; i++) {
        const eq = t[i].indexOf('=');
        if (eq <= 0) fail(at + ': malformed ' + t[0] + ' line (token "' + t[i] + '")');
        const k = t[i].slice(0, eq);
        if (k in f) fail(at + ': ' + t[0] + ' line repeats ' + k);
        f[k] = t[i].slice(eq + 1);
    }
    return f;
}
function intOf(s, at, name) {
    if (typeof s !== 'string' || !INT_RE.test(s)) fail(at + ': ' + name + ' must be an integer, got ' + String(s));
    const v = Number(s);
    if (!Number.isSafeInteger(v)) fail(at + ': ' + name + ' is too large: ' + s);
    return v;
}
function sixOf(s, at, name) {
    if (s === 'na') return null;
    if (typeof s !== 'string' || !SIX_RE.test(s)) fail(at + ': ' + name + ' must have 6 decimals or be na, got ' + String(s));
    return Number(s);
}
function load2Of(s, at, name) {
    if (s === 'unknown') return null;
    if (typeof s !== 'string' || !LOAD_RE.test(s)) fail(at + ': ' + name + ' must have 2 decimals or be unknown, got ' + String(s));
    return Number(s);
}
// The canonical-form check: a parsed line must print back as itself.
function same(line, again, at, kind) {
    if (line !== again) fail(at + ': ' + kind + ' line is not in canonical form');
}

function parseRaw(line, at) {
    const f = fieldsOf(line, at);
    const ns = {};
    for (const k in f) if (k !== 'lane' && k !== 'proc' && k !== 'op' && k !== 'n' && k !== 'round' && k !== 'order') ns[k] = f[k];
    const o = {
        lane: f.lane, proc: intOf(f.proc, at, 'proc'), op: f.op, n: intOf(f.n, at, 'n'), round: intOf(f.round, at, 'round'),
        order: typeof f.order === 'string' ? f.order.split(',') : null, ns,
    };
    same(line, rawLine(o), at, 'RAW');
    return o;
}

function parseLoad(line, at) {
    const f = fieldsOf(line, at);
    const o = { lane: f.lane, proc: intOf(f.proc, at, 'proc'), n: intOf(f.n, at, 'n'), round: intOf(f.round, at, 'round'), load1: load2Of(f.load1, at, 'load1') };
    same(line, loadLine(o), at, 'LOAD');
    o.text = f.load1;
    return o;
}

function parseCell(line, at) {
    const f = fieldsOf(line, at);
    const pair = typeof f.pair === 'string' ? f.pair.split('/') : [];
    const pmText = typeof f.pm === 'string' ? f.pm.split(',') : [];
    const pm = new Array(pmText.length);
    for (let i = 0; i < pm.length; i++) pm[i] = sixOf(pmText[i], at, 'pm');
    const m = /^(FASTER|SAME|SLOWER)$|^VOID\((nodata|twin|slow)\)$/.exec(String(f.verdict));
    if (m === null || pair.length !== 2 || pm.length !== PROCESSES) fail(at + ': malformed CELL line');
    const o = {
        lane: f.lane, op: f.op, n: intOf(f.n, at, 'n'), col: pair[0], base: pair[1], role: f.role,
        stat: {
            count: intOf(f.count, at, 'count'), median: sixOf(f.median, at, 'median'), q1: sixOf(f.q1, at, 'q1'),
            q3: sixOf(f.q3, at, 'q3'), processMedians: pm,
        },
        load1Max: load2Of(f.load1_max, at, 'load1_max'),
        v: { verdict: m[1] === undefined ? 'VOID' : m[1], reason: m[1] === undefined ? m[2] : null, eps: sixOf(f.eps, at, 'eps'), text: f.verdict },
    };
    same(line, cellLine(o), at, 'CELL');
    o.line = line;
    return o;
}

function parseTally(line, at) {
    const f = fieldsOf(line, at);
    const o = {
        lane: f.lane, role: f.role, cells: intOf(f.cells, at, 'cells'), FASTER: intOf(f.FASTER, at, 'FASTER'),
        SAME: intOf(f.SAME, at, 'SAME'), SLOWER: intOf(f.SLOWER, at, 'SLOWER'), VOID: intOf(f.VOID, at, 'VOID'),
    };
    same(line, tallyLine(o), at, 'TALLY');
    o.line = line;
    return o;
}

function parseDone(line, at) {
    const f = fieldsOf(line, at);
    const raw = typeof f.raw === 'string' ? f.raw.split('/') : [];
    const o = { mode: f.mode, raw: intOf(raw[0], at, 'raw'), subject: intOf(f.subject, at, 'subject'), voidCells: intOf(f.void, at, 'void') };
    if (MODES.indexOf(o.mode) < 0) fail(at + ': DONE mode must be one of ' + MODES.join(' | '));
    same(line, doneLine(o), at, 'DONE');
    o.code = intOf(f.code, at, 'code');
    return o;
}

function parseScav(line, at) {
    const f = fieldsOf(line, at);
    const o = { kernel: f.kernel, ops: intOf(f.ops, at, 'ops'), scavenges: intOf(f.scavenges, at, 'scavenges') };
    same(line, scavLine(o), at, 'SCAV');
    return o;
}

function parseRetain(line, at) {
    const f = fieldsOf(line, at);
    const o = { lane: f.lane, proc: intOf(f.proc, at, 'proc'), start: intOf(f.start, at, 'start'), end: intOf(f.end, at, 'end') };
    same(line, retainLine(o), at, 'RETAIN');
    o.ok = retainOk(o.start, o.end);
    return o;
}

function parsePair(line, at) {
    const f = fieldsOf(line, at);
    const ratios = {};
    for (const k in f) if (k.indexOf('/') >= 0) ratios[k] = sixOf(f[k], at, k);
    const o = {
        lane: f.lane, proc: intOf(f.proc, at, 'proc'), op: f.op, n: intOf(f.n, at, 'n'), round: intOf(f.round, at, 'round'),
        order: typeof f.order === 'string' ? f.order.split(',') : null, ratios,
    };
    same(line, pairLine(o), at, 'PAIR');
    return o;
}

function parsePdone(line, at) {
    const f = fieldsOf(line, at);
    const pair = typeof f.pair === 'string' ? f.pair.split('/') : [];
    const o = { pair: intOf(pair[0], at, 'pair'), cells: intOf(f.cells, at, 'cells'), failed: intOf(f.failed, at, 'failed') };
    same(line, pdoneLine(o), at, 'PDONE');
    o.code = intOf(f.code, at, 'code');
    return o;
}

function parseBusy(line, at) {
    const m = /^BUSY at=([^ ]+) count=([^ ]+) detail=(.*)$/.exec(line);
    if (m === null) fail(at + ': malformed BUSY line');
    const o = { at: m[1], count: m[2] === 'unknown' ? null : intOf(m[2], at, 'count'), detail: m[3] };
    same(line, busyLine(o), at, 'BUSY');
    return o;
}

function parseProv(line, at) {
    const eq = line.indexOf('=');
    if (eq < 0) fail(at + ': malformed PROV line');
    const o = { key: line.slice(5, eq), value: line.slice(eq + 1) };
    same(line, provLine(o.key, o.value), at, 'PROV');
    return o;
}

/**
 * Reads a log text into its lines by kind. A line whose first word is a known kind (PROV, LOAD,
 * BUSY, RAW, PAIR, CELL, TALLY, DONE, PDONE, SCAV, RETAIN, `CHECK:`, `PILOT:`) must be in canonical
 * form (it must print back byte for byte through its formatter), else this throws naming the
 * 1-based line number; any other non-empty line is kept verbatim in `other`. A trailing CR per
 * line is dropped. After the PILOT header three line kinds throw: a RAW line, a DONE line and a
 * CELL line of role RI2 / RI3 -- a pilot log holds no ns/op, no subject cell and no DONE. The same
 * holds the other way round: the PILOT header throws after any of those three, after the CHECK
 * header and when repeated, and the CHECK header throws after the PILOT header.
 * @param {string} text
 * @returns {{ check: boolean, pilot: boolean, prov: object[], load: object[], busy: object[],
 *   raw: object[], pair: object[], cell: object[], tally: object[], done: object[], pdone: object[],
 *   scav: object[], retain: object[], other: string[] }}
 */
export function parseLog(text) {
    if (typeof text !== 'string') fail('parseLog needs the log text as a string');
    const log = {
        check: false, pilot: false, prov: [], load: [], busy: [], raw: [], pair: [], cell: [], tally: [], done: [], pdone: [],
        scav: [], retain: [], other: [],
    };
    const lines = text.split('\n');
    let subjects = 0;               // role RI2 / RI3 CELL lines read so far
    for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
        if (line === '') continue;
        const at = 'line ' + (i + 1);
        const sp = line.indexOf(' ');
        const kind = sp < 0 ? line : line.slice(0, sp);
        if (kind === 'RAW') {
            if (log.pilot) fail(at + ': a RAW line after the PILOT header (a pilot prints no ns/op)');
            log.raw.push(parseRaw(line, at));
        }
        else if (kind === 'PAIR') log.pair.push(parsePair(line, at));
        else if (kind === 'LOAD') log.load.push(parseLoad(line, at));
        else if (kind === 'CELL') {
            const c = parseCell(line, at);
            if (c.role === 'RI2' || c.role === 'RI3') {
                if (log.pilot) fail(at + ': a role ' + c.role + ' CELL line after the PILOT header (a pilot has no subject cell)');
                subjects++;
            }
            log.cell.push(c);
        }
        else if (kind === 'TALLY') log.tally.push(parseTally(line, at));
        else if (kind === 'PROV') log.prov.push(parseProv(line, at));
        else if (kind === 'BUSY') log.busy.push(parseBusy(line, at));
        else if (kind === 'DONE') {
            if (log.pilot) fail(at + ': a DONE line after the PILOT header (a pilot ends with PDONE)');
            log.done.push(parseDone(line, at));
        }
        else if (kind === 'PDONE') log.pdone.push(parsePdone(line, at));
        else if (kind === 'PILOT:') {
            if (line !== PILOT_HEADER) fail(at + ': malformed PILOT header');
            if (log.pilot || log.check) fail(at + ': the PILOT header after another header');
            if (log.raw.length + log.done.length + subjects !== 0) fail(at + ': the PILOT header after a RAW, DONE or subject CELL line');
            log.pilot = true;
        }
        else if (kind === 'SCAV') log.scav.push(parseScav(line, at));
        else if (kind === 'RETAIN') log.retain.push(parseRetain(line, at));
        else if (kind === 'CHECK:') {
            if (line !== CHECK_HEADER) fail(at + ': malformed CHECK header');
            if (log.pilot) fail(at + ': the CHECK header after the PILOT header');
            log.check = true;
        } else log.other.push(line);
    }
    return log;
}

// 'lane|n' -> { c: largest load1 in hundredths (-1 = unknown), text: as printed }; a LOAD printed twice throws.
function loadsOf(load) {
    const loads = new Map(), seen = new Set();
    for (let i = 0; i < load.length; i++) {
        const l = load[i];
        const id = l.lane + '|' + l.n + '|' + l.proc + '|' + l.round;
        if (seen.has(id)) fail('recompute: LOAD lane ' + l.lane + ' proc ' + l.proc + ' n ' + l.n + ' round ' + l.round + ' is printed twice');
        seen.add(id);
        const key = l.lane + '|' + l.n;
        const c = l.load1 === null ? -1 : Number(l.text.replace('.', ''));
        const had = loads.get(key);
        if (had === undefined) loads.set(key, { c, text: l.text });
        else if (had.c !== -1 && (c === -1 || c > had.c)) { had.c = c; had.text = l.text; }
    }
    return loads;
}
function load1MaxOf(loads, lane, n) {
    const top = loads.get(lane + '|' + n);
    return top === undefined || top.c === -1 ? null : Number(top.text);
}
function tallyInto(tally, lane, counts) {
    for (let ri = 0; ri < ROLES.length; ri++) {
        const t = counts.get(ROLES[ri]);
        if (t === undefined) continue;
        tally.push(tallyLine({ lane, role: ROLES[ri], cells: t[0] + t[1] + t[2] + t[3], FASTER: t[0], SAME: t[1], SLOWER: t[2], VOID: t[3] }));
    }
}
function countInto(counts, role, verdict) {
    let t = counts.get(role);
    if (t === undefined) { t = [0, 0, 0, 0]; counts.set(role, t); }
    t[VERDICTS.indexOf(verdict)]++;
}

// recompute() of a pilot log: from its PAIR and LOAD lines alone.
function recomputePilot(parsed) {
    const groups = new Map();       // 'lane|op|n' -> PROCESSES arrays of PAIR ratio objects
    const seen = new Set();
    for (let i = 0; i < parsed.pair.length; i++) {
        const r = parsed.pair[i];
        const id = r.lane + '|' + r.op + '|' + r.n + '|' + r.proc + '|' + r.round;
        if (seen.has(id)) fail('recompute: PAIR lane ' + r.lane + ' proc ' + r.proc + ' op ' + r.op + ' n ' + r.n + ' round ' + r.round + ' is printed twice');
        seen.add(id);
        const key = r.lane + '|' + r.op + '|' + r.n;
        let g = groups.get(key);
        if (g === undefined) {
            g = new Array(PROCESSES);
            for (let p = 0; p < PROCESSES; p++) g[p] = [];
            groups.set(key, g);
        }
        g[r.proc].push(r.ratios);
    }
    const loads = loadsOf(parsed.load);
    const cell = [], tally = [];
    let cells = 0, failed = 0;
    for (let li = 0; li < LANES.length; li++) {
        const lane = LANES[li], pairs = pilotPairsOf(lane);
        const counts = new Map();
        for (let oi = 0; oi < OPS.length; oi++) {
            for (let ni = 0; ni < SWEEP.length; ni++) {
                const op = OPS[oi], n = SWEEP[ni];
                const g = groups.get(lane + '|' + op + '|' + n);
                if (g === undefined) continue;
                const stats = new Map();
                for (let pi = 0; pi < pairs.length; pi++) {
                    const ratios = new Array(PROCESSES);
                    for (let p = 0; p < PROCESSES; p++) {
                        ratios[p] = new Array(g[p].length);
                        for (let k = 0; k < g[p].length; k++) ratios[p][k] = g[p][k][pairs[pi].name];
                    }
                    stats.set(pairs[pi].name, pairStat(ratios));
                }
                const load1Max = load1MaxOf(loads, lane, n);
                let held = true;
                for (let pi = 0; pi < pairs.length; pi++) {
                    const pr = pairs[pi], stat = stats.get(pr.name);
                    const v = pr.role === 'TWIN' ? cellVerdict({ role: pr.role, stat })
                        : cellVerdict({ role: pr.role, stat, twin: stats.get(TWIN_NAME) });
                    cell.push(cellLine({ lane, op, n, col: pr.col, base: pr.base, role: pr.role, stat, load1Max, v }));
                    countInto(counts, pr.role, v.verdict);
                    if (v.verdict !== (pr.role === 'TWIN' ? 'SAME' : 'SLOWER')) held = false;
                }
                cells++;
                if (!held) failed++;
            }
        }
        tallyInto(tally, lane, counts);
    }
    const pair = parsed.pair.length;
    return { cell, tally, pair, cells, failed, pdone: pair === expectedPair('pilot') ? pdoneLine({ pair, cells, failed }) : null };
}

/**
 * Rebuilds every CELL and TALLY line from the RAW and LOAD lines of a log text ALONE (its own CELL,
 * TALLY and DONE lines are parsed but not read): the lines the tool itself prints, byte for byte.
 * Cells: every (lane, op, n) with at least one RAW line, lanes in LANES order, ops in OPS order, n
 * ascending, then every pair of pairsOf(lane). A pair's statistic has PROCESSES process slots; a
 * slot with no RAW line of that cell has no data. load1_max = the largest load1 among the LOAD
 * lines of the cell's (lane, n), or `unknown` when there is none or any of them is `unknown`.
 * TALLY: one line per (lane, role) with at least one cell, roles in ROLES order.
 * Throws when the text does not parse, on a repeated RAW (lane, proc, op, n, round) and on a
 * repeated LOAD (lane, proc, n, round).
 * A PILOT log (its header was seen) is rebuilt from its PAIR and LOAD lines instead, the same way
 * with pilotPairsOf(lane) as the pairs, and returns ANOTHER shape: { cell, tally, pair, cells,
 * failed, pdone } -- `pair` the PAIR line count, `cells` the (lane, op, n) cells, `failed` those
 * whose TWIN is not SAME or one of whose SLOW pairs is not SLOWER (a pair without data fails its
 * cell), `pdone` the PDONE line, or null unless pair === expectedPair('pilot'). A repeated PAIR
 * (lane, proc, op, n, round) throws.
 * @param {string} log
 * @returns {{ cell: string[], tally: string[], raw: number, subject: number, voidCells: number }}
 */
export function recompute(log) {
    const parsed = parseLog(log);
    if (parsed.pilot) return recomputePilot(parsed);
    const groups = new Map();       // 'lane|op|n' -> PROCESSES arrays of RAW ns objects
    const seen = new Set();
    for (let i = 0; i < parsed.raw.length; i++) {
        const r = parsed.raw[i];
        const id = r.lane + '|' + r.op + '|' + r.n + '|' + r.proc + '|' + r.round;
        if (seen.has(id)) fail('recompute: RAW lane ' + r.lane + ' proc ' + r.proc + ' op ' + r.op + ' n ' + r.n + ' round ' + r.round + ' is printed twice');
        seen.add(id);
        const key = r.lane + '|' + r.op + '|' + r.n;
        let g = groups.get(key);
        if (g === undefined) {
            g = new Array(PROCESSES);
            for (let p = 0; p < PROCESSES; p++) g[p] = [];
            groups.set(key, g);
        }
        g[r.proc].push(r.ns);
    }
    const loads = loadsOf(parsed.load);
    const cell = [], tally = [];
    let subject = 0, voidCells = 0;
    for (let li = 0; li < LANES.length; li++) {
        const lane = LANES[li], pairs = pairsOf(lane);
        const counts = new Map();   // role -> [FASTER, SAME, SLOWER, VOID]
        for (let oi = 0; oi < OPS.length; oi++) {
            for (let ni = 0; ni < SWEEP.length; ni++) {
                const op = OPS[oi], n = SWEEP[ni];
                const g = groups.get(lane + '|' + op + '|' + n);
                if (g === undefined) continue;
                const stats = new Map();
                for (let pi = 0; pi < pairs.length; pi++) {
                    const pr = pairs[pi], ratios = new Array(PROCESSES);
                    for (let p = 0; p < PROCESSES; p++) {
                        ratios[p] = new Array(g[p].length);
                        for (let k = 0; k < g[p].length; k++) ratios[p][k] = ratioOf(g[p][k][pr.col], g[p][k][pr.base]);
                    }
                    stats.set(pr.name, pairStat(ratios));
                }
                const load1Max = load1MaxOf(loads, lane, n);
                for (let pi = 0; pi < pairs.length; pi++) {
                    const pr = pairs[pi], slow = new Array(pr.slow.length);
                    for (let k = 0; k < slow.length; k++) slow[k] = stats.get(pr.slow[k]);
                    const stat = stats.get(pr.name);
                    const v = pr.role === 'TWIN' ? cellVerdict({ role: pr.role, stat })
                        : pr.role === 'SLOW' ? cellVerdict({ role: pr.role, stat, twin: stats.get(TWIN_NAME) })
                            : cellVerdict({ role: pr.role, stat, twin: stats.get(TWIN_NAME), slow });
                    cell.push(cellLine({ lane, op, n, col: pr.col, base: pr.base, role: pr.role, stat, load1Max, v }));
                    countInto(counts, pr.role, v.verdict);
                    if (pr.role === 'RI2' || pr.role === 'RI3') {
                        subject++;
                        if (v.verdict === 'VOID') voidCells++;
                    }
                }
            }
        }
        tallyInto(tally, lane, counts);
    }
    return { cell, tally, raw: parsed.raw.length, subject, voidCells };
}
