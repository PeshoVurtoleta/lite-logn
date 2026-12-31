/**
 * @zakkster/lite-logn -- tree comparison tool: the run shape, the verdict and the log grammar (PURE).
 *
 * TreeAB.mjs is the parent, TreeABChild.mjs the measuring child. This module reads no file, no env and no clock
 * and spawns nothing: every export is a constant or a function of its arguments, so a test and a reviewer can
 * judge a saved log with it. The exact decimals (nsPerOp, ratioOf), the statistic (pairStat) and the measuring
 * order (columnOrder) are HeapABStat.mjs's.
 *
 * Columns, 11 of them in 12 slots, one slot empty (`-`), so that every column holds every place of the order once
 * in 12 rounds:
 *   bp   BPlusTree of the given LogN.js          bpT  the same class of a second, byte-equal copy
 *   bpS  BPlusTree of the slow mutant            tr sg sk sp      Treap, Scapegoat, SkipList, SplayTree
 *                                                trT sgT skT spT  the same four of the second copy
 *
 * Loads: WRITES, HALF (gated) and RISING (reported, no bar); what each one does is in TreeABChild.mjs.
 *
 * The verdict of one CELL (gated load x size x rival, 16 of them):
 *   r     the 3 process medians of bp / rival, a ratio being taken inside one round of one process
 *   e     the largest |median - 1| over the 3 process medians of bpT / bp and the 3 of the rival's twin / rival; the
 *         process medians, not the median of all rounds, so one process with uneven twins is enough to raise it
 *   VOID  if e > 0.20, or if any process median of bpS / bp is <= 1.25: the run cannot tell equal from different
 *   CLEAR if max(r) x (1 + e) <= bar      MISS if min(r) x (1 - e) > bar      OPEN otherwise
 * All of it is compared in whole millionths, i.e. on exactly the 6 decimals a log line prints.
 *
 * The GATE line exists only for a log with all 168 RAW lines in their one order. Exit code: 0 = 16 CLEAR, 1 = any
 * MISS, 2 = everything else (refused, crashed, incomplete, or OPEN / VOID without a MISS). The verdict word of the GATE
 * line is the worst one present, in the order MISS, VOID, OPEN, CLEAR: a run with VOID and OPEN cells says VOID.
 */

import { columnOrder, pairStat, ratioOf } from './HeapABStat.mjs';

export const TREE_NODE = 'v26.8.2';        // the only node the tool measures on
export const MODES = Object.freeze(['check', 'pilot', 'gate']);
export const LOADS = Object.freeze(['WRITES', 'HALF', 'RISING']);
export const GATED = Object.freeze(['WRITES', 'HALF']);
export const BARS = Object.freeze({ WRITES: 0.80, HALF: 0.90 });
export const SIZES = Object.freeze([100000, 1000000]);
export const CHECK_SIZES = Object.freeze([1000, 10000]);
export const COLUMNS = Object.freeze(['bp', 'bpT', 'bpS', 'tr', 'trT', 'sg', 'sgT', 'sk', 'skT', 'sp', 'spT']);
export const SLOTS = 12;                   // places in the measuring order; the last slot is empty
export const EMPTY = '-';
export const RIVALS = Object.freeze(['tr', 'sg', 'sk', 'sp']);
export const E_MAX = 0.20;                 // a twin further off than this voids the cell
export const SLOW_MIN = 1.25;              // every process must see the slow mutant above this
export const RETAIN_MAX = 1048576;         // bytes a child's arrayBuffers may grow by (1 MiB)
export const SCAV_MAX = 0;                 // scavenges a bp, bpT or bpS kernel may show in the scav lane
export const SCAV_OPS = 1048576;           // 2^20 counted operations per kernel there
export const SCAV_KERNELS = Object.freeze(['bp.WRITES', 'bpT.WRITES', 'bpS.WRITES', 'bp.HALF', 'bpT.HALF', 'bpS.HALF']);
export const TEETH = 'teeth';              // the kernel that boxes one double per operation: must show more
export const CHECK_HEADER = 'CHECK: small and untimed, not a measurement';
export const PILOT_HEADER = 'PILOT: twin and slow ratios only, no rival ratio';

/** The pairs a pilot may print: no chain of them joins bp to a rival, so a pilot log holds no rival ratio. */
export const CONTROLS = Object.freeze(['bpT/bp', 'bpS/bp', 'trT/tr', 'sgT/sg', 'skT/sk', 'spT/sp']);

const MICRO = 1000000;
const INT_RE = /^-?(?:0|[1-9][0-9]*)$/;
const NS_RE = /^(?:0|[1-9][0-9]*)\.[0-9]{3}$/;
const SIX_RE = /^(?:0|[1-9][0-9]*)\.[0-9]{6}$/;
const TOKEN_RE = /^[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[0-9a-f]{64}$/;

function fail(why) { throw new RangeError('[lite-logn] TreeABStat: ' + why); }
function needMode(mode) {
    if (MODES.indexOf(mode) < 0) fail('unknown mode ' + String(mode) + ' (' + MODES.join(' | ') + ')');
}
function isCount(v) { return Number.isSafeInteger(v) && v >= 0; }

// --- the shape of a run ---------------------------------------------------------------------------

/** The sizes a mode runs. */
export function sizesOf(mode) { needMode(mode); return mode === 'check' ? CHECK_SIZES : SIZES; }

/** Child processes of a mode. */
export function processesOf(mode) { needMode(mode); return mode === 'check' ? 1 : 3; }

/** Rounds of a load per process and size. */
export function roundsOf(mode, load) {
    needMode(mode);
    if (LOADS.indexOf(load) < 0) fail('unknown load ' + String(load) + ' (' + LOADS.join(' | ') + ')');
    if (mode === 'check') return 2;
    return load === 'RISING' ? 4 : 12;
}

/** The rounds one process runs, in run order: { load, n, round }. RISING comes after every gated round. */
export function rowsOf(mode) {
    const sizes = sizesOf(mode), rows = [];
    const add = (load, n) => {
        for (let round = 0; round < roundsOf(mode, load); round++) rows.push({ load, n, round });
    };
    for (const n of sizes) for (const load of GATED) add(load, n);
    for (const n of sizes) add('RISING', n);
    return rows;
}

/** Row lines of a complete run: 168 for gate and pilot. */
export function expectedRows(mode) { return processesOf(mode) * rowsOf(mode).length; }

/** The names measured in a round, in measuring order; `-` is the empty slot. */
export function orderOf(round) {
    return columnOrder(round, SLOTS).map((i) => (i < COLUMNS.length ? COLUMNS[i] : EMPTY));
}

/** Why this process must not run (a message), or null when it may. `host` is env QUIET_LOCK_HOST. */
export function refusal(argv, version, host) {
    if (!Array.isArray(argv) || argv.length === 0) return 'takes check | pilot <sha256> | gate <sha256>';
    const mode = argv[0];
    if (MODES.indexOf(mode) < 0) return 'unknown mode "' + String(mode) + '": one of ' + MODES.join(' | ');
    if (mode === 'check') {
        if (argv.length !== 1) return 'check takes no further argument';
    } else if (argv.length !== 2 || !SHA_RE.test(String(argv[1]))) {
        return mode + ' takes exactly one argument, the full sha256 of LogN.js (64 lower-case hex digits)';
    }
    if (version !== TREE_NODE) return 'needs node ' + TREE_NODE + ', this is ' + String(version);
    if (mode === 'gate' && host !== 'quiet') {
        return 'gate needs a quiet host under quiet-lock.mjs run --strict: QUIET_LOCK_HOST is ' + String(host);
    }
    return null;
}

/** True iff arrayBuffers grew by at most RETAIN_MAX bytes; anything that is not a byte count is false. */
export function retainOk(start, end) { return isCount(start) && isCount(end) && end - start <= RETAIN_MAX; }

// --- the verdict ----------------------------------------------------------------------------------

// A number as whole millionths. Zero is allowed for e only.
function microOf(x, label, zero) {
    if (typeof x !== 'number' || !(x >= 0) || !(x < 1e6)) fail(label + ' must be a number in [0, 1e6), got ' +
        String(x));
    const m = Math.round(x * MICRO);
    if (m === 0 && !zero) fail(label + ' is 0 at 6 decimals');
    return m;
}
function threeMicro(list, label) {
    if (!Array.isArray(list) || list.length !== 3) fail(label + ' needs the medians of exactly 3 processes');
    return list.map((x, i) => microOf(x, label + ' #' + i, false));
}

/** e of a cell: the largest |median - 1| over the process medians of both twins (3 numbers each). */
export function twinError(bpTwin, rivalTwin) {
    const all = threeMicro(bpTwin, 'bp twin').concat(threeMicro(rivalTwin, 'rival twin'));
    let e = 0;
    for (const m of all) e = Math.max(e, Math.abs(m - MICRO));
    return e / MICRO;
}

/** True when the controls hold: e <= E_MAX and all 3 process medians of bpS / bp above SLOW_MIN. */
export function controlsHold(e, slow) {
    const em = microOf(e, 'e', true);
    let held = em <= Math.round(E_MAX * MICRO);
    for (const m of threeMicro(slow, 'slow')) if (!(m > Math.round(SLOW_MIN * MICRO))) held = false;
    return held;
}

/** 'CLEAR' | 'MISS' | 'OPEN' | 'VOID' for r (3 process medians), e, slow (3 process medians) and a bar. */
export function cellVerdict(r, e, slow, bar) {
    const rm = threeMicro(r, 'r'), em = BigInt(microOf(e, 'e', true));
    const barM = BigInt(microOf(bar, 'bar', false)) * 1000000n;
    if (!controlsHold(e, slow)) return 'VOID';
    if (BigInt(Math.max(...rm)) * (1000000n + em) <= barM) return 'CLEAR';
    if (BigInt(Math.min(...rm)) * (1000000n - em) > barM) return 'MISS';
    return 'OPEN';
}

/** The run's verdict and exit code from its 16 cell verdicts: any MISS is 1, 16 CLEAR is 0, the rest is 2. */
export function runVerdict(verdicts) {
    const cells = GATED.length * SIZES.length * RIVALS.length;
    if (!Array.isArray(verdicts) || verdicts.length !== cells) fail('a run has exactly ' + cells + ' cells');
    const c = { CLEAR: 0, MISS: 0, OPEN: 0, VOID: 0 };
    for (const v of verdicts) {
        if (!Object.hasOwn(c, v)) fail('unknown cell verdict ' + String(v));
        c[v]++;
    }
    const verdict = c.MISS > 0 ? 'MISS' : c.VOID > 0 ? 'VOID' : c.OPEN > 0 ? 'OPEN' : 'CLEAR';
    return {
        verdict, clear: c.CLEAR, miss: c.MISS, open: c.OPEN, void: c.VOID,
        code: verdict === 'CLEAR' ? 0 : verdict === 'MISS' ? 1 : 2,
    };
}

// --- log lines ------------------------------------------------------------------------------------

function six(x) {
    const m = microOf(x, 'ratio', true);
    return Math.floor(m / MICRO) + '.' + String(m % MICRO).padStart(6, '0');
}
const list6 = (a) => a.map(six).join(',');

function rowHead(kind, o) {
    if (!isCount(o.proc) || !isCount(o.n) || !isCount(o.round) || LOADS.indexOf(o.load) < 0) fail(kind +
        ': bad proc, load, n or round');
    return kind + ' proc=' + o.proc + ' load=' + o.load + ' n=' + o.n + ' round=' + o.round;
}

/**
 * One round as a line: RAW (gate: `vals` = { column: ns/op }), PAIR (pilot: { 'bpT/bp': ratio, .. }, the
 * CONTROLS and nothing else) or STEP (check: no `vals`, nothing was timed). `sum` is the checksum all columns share.
 */
export function rowLine(kind, o) {
    let s = rowHead(kind, o) + ' order=' + orderOf(o.round).join(',');
    if (!Number.isInteger(o.sum)) fail(kind + ': sum must be an integer');
    const names = kind === 'RAW' ? COLUMNS : kind === 'PAIR' ? CONTROLS : kind === 'STEP' ? []
        : fail('unknown row kind ' + String(kind));
    const vals = o.vals === undefined ? {} : o.vals;
    if (Object.keys(vals).length !== names.length) fail(kind + ' holds exactly ' + (names.join(', ') || 'no value'));
    for (const name of names) {
        const v = vals[name];
        if (kind === 'RAW' && (typeof v !== 'string' || !NS_RE.test(v))) fail('RAW ' + name +
            ' must be a ns/op with 3 decimals, got ' + String(v));
        s += ' ' + name + '=' + (kind === 'RAW' ? v : six(v));
    }
    return s + ' sum=' + o.sum;
}

/** The CONTROLS ratios of a round's { column: ns/op }. */
export function controlRatios(ns) {
    const out = {};
    for (const name of CONTROLS) { const p = name.split('/'); out[name] = ratioOf(ns[p[0]], ns[p[1]]); }
    return out;
}

/** `HOST proc=.. load=.. n=.. round=.. load1=..`: the load average before a timed round. */
export function hostLine(o) {
    if (typeof o.load1 !== 'number' || !(o.load1 >= 0)) fail('HOST load1 must be a number >= 0');
    return rowHead('HOST', o) + ' load1=' + o.load1.toFixed(2);
}

/** `SCAV kernel=.. ops=.. scavenges=..` */
export function scavLine(kernel, ops, scavenges) {
    if (!TOKEN_RE.test(String(kernel)) || !isCount(ops) ||
        !isCount(scavenges)) fail('SCAV: bad kernel, ops or scavenges');
    return 'SCAV kernel=' + kernel + ' ops=' + ops + ' scavenges=' + scavenges;
}

/** `RETAIN lane=.. proc=.. start=.. end=.. ok=..`: a child's arrayBuffers before and after its work, in bytes. */
export function retainLine(lane, proc, start, end) {
    if (!TOKEN_RE.test(String(lane)) || !isCount(proc) || !isCount(start) ||
        !isCount(end)) fail('RETAIN: bad lane, proc, start or end');
    return 'RETAIN lane=' + lane + ' proc=' + proc + ' start=' + start + ' end=' + end + ' ok=' +
        (retainOk(start, end) ? 'yes' : 'no');
}

function doneLine(kind, o) { return kind + ' rows=' + o.rows + '/' + o.want +
    (kind === 'PDONE' ? ' cells=' + o.cells + ' void=' + o.void : '') + ' code=' + o.code; }

/** The last line of a complete check. */
export function checkDone(rows) {
    const want = expectedRows('check');
    if (rows !== want) fail('a check owes ' + want + ' STEP lines, got ' + String(rows));
    return doneLine('DONE', { rows, want, code: 0 });
}

function gateLine(v) {
    return 'GATE verdict=' + v.verdict + ' clear=' + v.clear + ' miss=' + v.miss + ' open=' + v.open + ' void=' +
        v.void + ' code=' + v.code;
}

// --- reading a log ----------------------------------------------------------------------------------

function fieldsOf(line, at) {
    const f = Object.create(null), t = line.split(' ');
    for (let i = 1; i < t.length; i++) {
        const eq = t[i].indexOf('=');
        if (eq <= 0 || t[i].slice(0, eq) in f) fail(at + ': malformed ' + t[0] + ' line at "' + t[i] + '"');
        f[t[i].slice(0, eq)] = t[i].slice(eq + 1);
    }
    return f;
}
function intOf(f, key, at) {
    if (typeof f[key] !== 'string' || !INT_RE.test(f[key])) fail(at + ': ' + key + ' must be an integer, got ' +
        String(f[key]));
    return Number(f[key]);
}
const OWN_ROW = ['proc', 'load', 'n', 'round', 'order', 'sum'];

function parseRow(kind, line, at) {
    const f = fieldsOf(line, at), vals = {};
    for (const k in f) {
        if (OWN_ROW.indexOf(k) >= 0) continue;
        if (kind === 'PAIR' && !SIX_RE.test(f[k])) fail(at + ': ' + k + ' must have 6 decimals');
        vals[k] = kind === 'PAIR' ? Number(f[k]) : f[k];
    }
    const o = { proc: intOf(f, 'proc', at), load: f.load, n: intOf(f, 'n', at), round: intOf(f, 'round', at),
        sum: intOf(f, 'sum', at), vals };
    if (rowLine(kind, o) !== line) fail(at + ': the ' + kind + ' line is not in its one form');
    return o;
}

/**
 * The lines of a log by kind: { check, pilot, RAW, PAIR, STEP } hold parsed rows, { SCAV, RETAIN } parsed lines,
 * `results` the CELL, RISE, CTRL, GATE, PDONE and DONE lines verbatim in order, `last` the last non-empty line,
 * `other` lines of no known kind. A row that does not print back byte for byte throws, naming its line, and so
 * does a row kind that does not belong under the log's header (a RAW line in a pilot, say).
 */
export function parseLog(text) {
    if (typeof text !== 'string') fail('parseLog needs the log text');
    const log = { check: false, pilot: false, RAW: [], PAIR: [], STEP: [], HOST: [], SCAV: [], RETAIN: [],
        results: [], other: [], last: '' };
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
        if (line === '') continue;
        const at = 'line ' + (i + 1), kind = line.split(' ', 1)[0];
        log.last = line;
        if (line === CHECK_HEADER) log.check = true;
        else if (line === PILOT_HEADER) log.pilot = true;
        else if (kind === 'RAW' || kind === 'PAIR' || kind === 'STEP') log[kind].push(parseRow(kind, line, at));
        else if (kind === 'HOST') {
            const f = fieldsOf(line, at), o = { proc: intOf(f, 'proc', at), load: f.load, n: intOf(f, 'n', at),
                round: intOf(f, 'round', at), load1: Number(f.load1) };
            if (hostLine(o) !== line) fail(at + ': the HOST line is not in its one form');
            log.HOST.push(o);
        } else if (kind === 'SCAV') {
            const f = fieldsOf(line, at), o = { kernel: f.kernel, ops: intOf(f, 'ops', at),
                scavenges: intOf(f, 'scavenges', at) };
            if (scavLine(o.kernel, o.ops, o.scavenges) !== line) fail(at + ': the SCAV line is not in its one form');
            log.SCAV.push(o);
        } else if (kind === 'RETAIN') {
            const f = fieldsOf(line, at), o = { lane: f.lane, proc: intOf(f, 'proc', at),
                start: intOf(f, 'start', at), end: intOf(f, 'end', at) };
            if (retainLine(o.lane, o.proc, o.start, o.end) !== line) fail(at +
                ': the RETAIN line is not in its one form');
            log.RETAIN.push(o);
        } else if (/^(?:CELL|RISE|CTRL|GATE|PDONE|DONE)$/.test(kind)) log.results.push(line);
        else if (kind !== 'PROV' && kind !== 'BUSY') log.other.push(line);
    }
    if (log.check && log.pilot) fail('a log has one header, not two');
    const own = log.check ? 'STEP' : log.pilot ? 'PAIR' : 'RAW';
    for (const kind of ['RAW', 'PAIR', 'STEP']) if (kind !== own && log[kind].length !== 0) fail('a ' + kind +
        ' line does not belong in this log (its rows are ' + own + ')');
    return log;
}

/** Why `rows` are not the complete rows of `mode` in their one order (of process `proc` alone, if given), or null. */
export function rowsWrong(rows, mode, proc) {
    const per = rowsOf(mode), first = proc === undefined ? 0 : proc, procs = proc === undefined ? processesOf(mode) : 1;
    const want = per.length * procs;
    for (let i = 0; i < Math.min(rows.length, want); i++) {
        const w = per[i % per.length], p = first + Math.floor(i / per.length), g = rows[i];
        if (g.proc !== p || g.load !== w.load || g.n !== w.n || g.round !== w.round) {
            return 'row #' + i + ' must be proc ' + p + ' ' + w.load + ' n ' + w.n + ' round ' + w.round +
                ', got proc ' + g.proc + ' ' + g.load + ' n ' + g.n + ' round ' + g.round;
        }
    }
    return rows.length === want ? null : 'needs ' + want + ' rows, got ' + rows.length;
}

/**
 * Judges a gate or pilot log from its RAW (pilot: PAIR) lines ALONE; no other line of it is read. Returns
 * { complete, why, lines, code }: `lines` are the result lines the tool itself prints, the GATE (pilot: PDONE) line
 * last. An incomplete log has complete = false, the reason in `why`, no lines and code 2. A pilot's code is 0
 * when the controls of all 16 cells hold, else 2: a pilot has no MISS. Throws on a line that does not parse.
 */
export function recompute(text) {
    const log = parseLog(text);
    if (log.check) fail('a check log holds no measurement');
    const mode = log.pilot ? 'pilot' : 'gate', rows = log.pilot ? log.PAIR : log.RAW;
    const why = rowsWrong(rows, mode);
    if (why !== null) return { complete: false, why, lines: [], code: 2 };
    const medians = (load, n, pair) => {
        const p = pair.split('/'), by = [[], [], []];
        for (const row of rows) {
            if (row.load === load && row.n === n) by[row.proc].push(log.pilot ? row.vals[pair]
                : ratioOf(row.vals[p[0]], row.vals[p[1]]));
        }
        return pairStat(by).processMedians;
    };
    const lines = [], verdicts = [];
    let voids = 0;
    for (const load of GATED) for (const n of SIZES) for (const rival of RIVALS) {
        const bpTwin = medians(load, n, 'bpT/bp'), twin = medians(load, n, rival + 'T/' + rival),
            slow = medians(load, n, 'bpS/bp');
        const e = twinError(bpTwin, twin);
        const tail = ' twin_bp=' + list6(bpTwin) + ' twin_' + rival + '=' + list6(twin) + ' slow=' + list6(slow) +
            ' e=' + six(e);
        const head = ' load=' + load + ' n=' + n + ' rival=' + rival;
        if (log.pilot) {
            const held = controlsHold(e, slow);
            if (!held) voids++;
            lines.push('CTRL' + head + tail + ' verdict=' + (held ? 'HELD' : 'VOID'));
        } else {
            const r = medians(load, n, 'bp/' + rival), v = cellVerdict(r, e, slow, BARS[load]);
            verdicts.push(v);
            lines.push('CELL' + head + ' bar=' + BARS[load].toFixed(2) + ' r=' + list6(r) + tail + ' verdict=' + v);
        }
    }
    if (log.pilot) {
        const code = voids === 0 ? 0 : 2;
        lines.push(doneLine('PDONE', { rows: rows.length, want: expectedRows('pilot'), cells: lines.length,
            void: voids, code }));
        return { complete: true, why: null, lines, code };
    }
    for (const n of SIZES) for (const rival of RIVALS) {
        const e = twinError(medians('RISING', n, 'bpT/bp'), medians('RISING', n, rival + 'T/' + rival));
        lines.push('RISE n=' + n + ' rival=' + rival + ' r=' + list6(medians('RISING', n, 'bp/' + rival)) + ' e=' +
            six(e) + ' reported, no bar');
    }
    const v = runVerdict(verdicts);
    lines.push(gateLine(v));
    return { complete: true, why: null, lines, code: v.code };
}

/**
 * For a reviewer with a saved gate or pilot log: null when it is complete, its printed result lines are exactly
 * the recomputed ones and the last of them ends the log; otherwise what is wrong.
 */
export function auditLog(text) {
    const log = parseLog(text), again = recompute(text);
    if (!again.complete) return again.why;
    for (let i = 0; i < Math.max(again.lines.length, log.results.length); i++) {
        if (again.lines[i] !== log.results[i]) return 'result line #' + i + ' is "' + log.results[i] +
            '", recomputed "' + again.lines[i] + '"';
    }
    return log.last === again.lines[again.lines.length - 1] ? null : 'the log goes on after its last result line';
}

/**
 * Why the output of one child is not complete, or null. `lane` is `run` (one row per round of `mode`, RAW, PAIR or
 * STEP, one HOST line beside every timed one) or `scav` (one SCAV line per kernel, all within SCAV_MAX, then the
 * teeth kernel above it). Each lane ends with one RETAIN line; `check` and `scav` also need it to say ok.
 */
export function childOwes(mode, lane, proc, text) {
    const head = mode === 'check' ? CHECK_HEADER + '\n' : mode === 'pilot' ? PILOT_HEADER + '\n' : '';
    const log = parseLog(head + text);
    if (log.other.length !== 0 || log.results.length !== 0) return 'printed a line that is not its own: ' +
        (log.other[0] || log.results[0]);
    if (log.RETAIN.length !== 1 || log.RETAIN[0].lane !== lane ||
        log.RETAIN[0].proc !== proc) return 'owes exactly one RETAIN line of its own';
    const kept = log.RETAIN[0];
    if (mode === 'check' && !retainOk(kept.start, kept.end)) return 'retained array buffers: start ' + kept.start +
        ' end ' + kept.end;
    const rows = mode === 'check' ? log.STEP : mode === 'pilot' ? log.PAIR : log.RAW;
    if (lane === 'scav') {
        const want = SCAV_KERNELS.concat(TEETH);
        if (rows.length !== 0 || log.SCAV.length !== want.length) return 'owes ' + want.length +
            ' SCAV lines, printed ' + log.SCAV.length;
        for (let i = 0; i < want.length; i++) {
            const s = log.SCAV[i];
            if (s.kernel !== want[i] || s.ops !== SCAV_OPS) return 'SCAV line #' + i + ' must be ' + want[i] +
                ' over ' + SCAV_OPS + ' operations';
            if (s.kernel === TEETH ? !(s.scavenges > SCAV_MAX) : !(s.scavenges <= SCAV_MAX)) return 'SCAV ' +
                s.kernel + ' read ' + s.scavenges + ' (limit ' + SCAV_MAX + ')';
        }
        return null;
    }
    if (log.SCAV.length !== 0) return 'printed a SCAV line in lane ' + lane;
    if (mode !== 'check' && log.HOST.length !== rowsOf(mode).length) return 'owes one HOST line per round, printed ' +
        log.HOST.length;
    return rowsWrong(rows, mode, proc);
}
