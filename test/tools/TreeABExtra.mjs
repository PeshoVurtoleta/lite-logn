/**
 * @zakkster/lite-logn -- three more loads for the tree comparison: the PARENT, the run shape and the log grammar.
 *
 *     node test/tools/TreeABExtra.mjs check | report <sha256>
 *
 * Tier REPORTED: it prints times and ratios and judges none of them. It is a command of its own: no run of TreeAB.mjs
 * starts it, reads its log or shares a line with it. `report` is in neither `npm test` nor `npm run verify`.
 *
 *   chain    `get` on a worn tree of n entries, once in a loop where the next lookup waits for the last answer (CHAIN)
 *            and once in a loop where it does not (BATCH). Same keys, same order, same arithmetic. The splay tree is
 *            the exception: `get` moves the key to the root, where the next lookup starts, so sp.BATCH waits for the
 *            lookup before it too. sp.CHAIN/sp.BATCH does not show what waiting costs, and bp.BATCH/sp.BATCH compares
 *            lookups that can overlap with lookups that cannot.
 *   full     BPlusTree only: the same n keys and the same shuffled lookups in a tree filled in rising order (up) and
 *            in one filled in random order (rnd). SHAPE lines give entries per leaf and height, for reading the times.
 *   window   three key blocks of n/2 keys each. The low one is deleted in random order while the high one is inserted
 *            in random order, one delete, one insert, by turns; the middle one stands still. Then the window moves up
 *            by one block. n is the live size: two blocks, less one between a delete and its insert. A time is per
 *            single delete or insert.
 *
 *   report   timed: n = 100,000 and 1,000,000, 3 processes, 12 rounds. Refused unless env QUIET_LOCK_HOST is `quiet`,
 *            which `quiet-lock.mjs run --strict` sets, and unless LogN.js has the sha256 given.
 *   check    small and untimed: the same code and checksums. It prints no time and no ratio.
 *
 * Both modes start with the garbage count (SCAV lines, TreeABExtraChild.mjs): 0 in every BPlusTree kernel. A rival's
 * count is information: 16 is one boxed key per operation, 8 in window one per delete and insert together; the rival's
 * time then includes it. In window every rival boxes one key per delete and insert together and BPlusTree none, so part
 * of that ratio is garbage. BATCH and CHAIN of one column must have the same count, or their pair would compare boxing
 * and not the dependency.
 *
 * Log: RAW (check: STEP) lines, one per round; from them alone TIME and RATIO lines with one median per process,
 * a ratio being taken inside one round. `bpT/bp`, `upT/up` and `rndT/rnd` compare a class with a byte-equal copy of
 * itself: they show how far apart equal things read in this run. The last line, DONE, counts the lines above it and
 * each kind a complete log owes; logWrong() checks a saved log against it.
 *
 * Exit 0 = complete, every checksum equal. 2 = refused, crashed, hung or incomplete, and then there is no DONE line. If
 * the reader of stdout goes away (a closed pipe), node itself ends the run with exit 1.
 *
 * Everything exported here is a constant or a pure function. Staging, the kill of a hung child and the clean child env
 * are TreeAB.mjs's.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PS_ARGS, busyOf } from './HeapAB.mjs';
import { columnOrder, pairStat, ratioOf } from './HeapABStat.mjs';
import { bodyOf, readLibrary, runNode, sha256Hex, stage } from './TreeAB.mjs';
import { execArgvOf } from './TreeABChild.mjs';
import { SCAV_MAX, SCAV_OPS, TEETH, TREE_NODE, retainLine, retainOk, scavLine } from './TreeABStat.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const LIBRARY = fileURLToPath(new URL('../../LogN.js', import.meta.url));
const CHILD = join(HERE, 'TreeABExtraChild.mjs');
const TOOL_FILES = ['TreeABExtra.mjs', 'TreeABExtraChild.mjs', 'TreeAB.mjs', 'TreeABStat.mjs', 'TreeABChild.mjs',
    'BPlusTreeWalk.mjs', 'HeapAB.mjs', 'HeapABStat.mjs'];
const CHILD_TIMEOUT_MS = { check: 3 * 60000, report: 20 * 60000 };

export const MODES = Object.freeze(['check', 'report']);
export const HEADERS = Object.freeze({
    check: 'CHECK: small and untimed, not a measurement',
    report: 'REPORT: times and ratios of three loads, no bar and no verdict',
});
export const LOADS = Object.freeze(['chain', 'full', 'window']);
export const SIZES = Object.freeze({ check: Object.freeze([1000, 10000]), report: Object.freeze([100000, 1000000]) });
const PROCESSES = { check: 1, report: 3 };
const ROUNDS = { check: 2, report: 12 };

const TREES = ['bp', 'bpT', 'tr', 'sg', 'sk', 'sp'];
/** The columns of each load, an even number of them, as columnOrder() needs. */
export const COLUMNS = Object.freeze({
    chain: Object.freeze(TREES.flatMap((c) => [c + '.BATCH', c + '.CHAIN'])),
    full: Object.freeze(['up', 'upT', 'rnd', 'rndT']),
    window: Object.freeze(TREES.slice()),
});
const against = (tail) => ['bpT/bp', 'bp/tr', 'bp/sg', 'bp/sk', 'bp/sp'].map((p) => p.split('/').map((c) => c +
    tail).join('/'));
/** The ratios of each load, column / column. */
export const PAIRS = Object.freeze({
    chain: Object.freeze([...TREES.map((c) => c + '.CHAIN/' + c + '.BATCH'), ...against('.BATCH'),
        ...against('.CHAIN')]),
    full: Object.freeze(['rnd/up', 'rndT/upT', 'upT/up', 'rndT/rnd']),
    window: Object.freeze(against('')),
});
export const FILLS = Object.freeze(['up', 'rnd']);
/** The kernels of the garbage count in their one order: `<load>.<column>`, then the kernel that boxes. */
export const SCAV_KERNELS = Object.freeze(LOADS.flatMap((load) => COLUMNS[load].map((c) => load + '.' + c)));

const MICRO = 1000000;
const INT_RE = /^-?(?:0|[1-9][0-9]*)$/;
const NS_RE = /^(?:0|[1-9][0-9]*)\.[0-9]{3}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

function fail(why) { throw new RangeError('[lite-logn] TreeABExtra: ' + why); }
function flat(s) { return String(s).replace(/[\r\n]+/g, ' ').trim(); }
function isCount(v) { return Number.isSafeInteger(v) && v >= 0; }
function needMode(mode) { if (MODES.indexOf(mode) < 0) fail('unknown mode ' + String(mode)); }

// --- the shape of a run -----------------------------------------------------------------------------

export function processesOf(mode) { needMode(mode); return PROCESSES[mode]; }
export function roundsOf(mode) { needMode(mode); return ROUNDS[mode]; }

/** The rounds one process runs, in run order: { load, n, round }. */
export function rowsOf(mode) {
    needMode(mode);
    const rows = [];
    for (const n of SIZES[mode]) for (const load of LOADS) {
        for (let round = 0; round < ROUNDS[mode]; round++) rows.push({ load, n, round });
    }
    return rows;
}

/** The columns of a load in the measuring order of a round. */
export function orderOf(load, round) {
    return columnOrder(round, COLUMNS[load].length).map((i) => COLUMNS[load][i]);
}

/** True for the kernels that may show no scavenge: every column that is a BPlusTree. */
export function isBPlus(kernel) { return /^full\.|\.bpT?(?:\.|$)/.test(kernel); }

/** Why this process must not run (a message), or null when it may. `host` is env QUIET_LOCK_HOST. */
export function refusal(argv, version, host) {
    if (!Array.isArray(argv) || argv.length === 0) return 'takes check | report <sha256>';
    const mode = argv[0];
    if (MODES.indexOf(mode) < 0) return 'unknown mode "' + String(mode) + '": one of ' + MODES.join(' | ');
    if (mode === 'check') {
        if (argv.length !== 1) return 'check takes no further argument';
    } else if (argv.length !== 2 || !SHA_RE.test(String(argv[1]))) {
        return 'report takes exactly one argument, the full sha256 of LogN.js (64 lower-case hex digits)';
    }
    if (version !== TREE_NODE) return 'needs node ' + TREE_NODE + ', this is ' + String(version);
    if (mode === 'report' && host !== 'quiet') {
        return 'report needs a quiet host under quiet-lock.mjs run --strict: QUIET_LOCK_HOST is ' + String(host);
    }
    return null;
}

// --- log lines --------------------------------------------------------------------------------------

function rowHead(kind, o) {
    if (!isCount(o.proc) || LOADS.indexOf(o.load) < 0 || !isCount(o.n) || !isCount(o.round)) fail(kind +
        ': bad proc, load, n or round');
    return kind + ' proc=' + o.proc + ' load=' + o.load + ' n=' + o.n + ' round=' + o.round;
}

/** One round: RAW with `vals` = { column: ns/op, 3 decimals }, or STEP without. `sum` is the columns' one checksum. */
export function rowLine(kind, o) {
    let s = rowHead(kind, o) + ' order=' + orderOf(o.load, o.round).join(',');
    if (kind !== 'RAW' && kind !== 'STEP') fail('unknown row kind ' + String(kind));
    const names = kind === 'RAW' ? COLUMNS[o.load] : [], vals = o.vals === undefined ? {} : o.vals;
    if (Object.keys(vals).length !== names.length) fail(kind + ' holds ' + (names.join(', ') || 'no value'));
    for (const c of names) {
        if (typeof vals[c] !== 'string' || !NS_RE.test(vals[c])) fail('RAW ' + c +
            ' must be a ns/op with 3 decimals, got ' + String(vals[c]));
        s += ' ' + c + '=' + vals[c];
    }
    if (!Number.isInteger(o.sum)) fail(kind + ': sum must be an integer');
    return s + ' sum=' + o.sum;
}

/** The load average before a timed round. */
export function hostLine(o) {
    if (typeof o.load1 !== 'number' || !(o.load1 >= 0)) fail('HOST load1 must be a number >= 0');
    return rowHead('HOST', o) + ' load1=' + o.load1.toFixed(2);
}

function milli(m) { return Math.floor(m / 1000) + '.' + String(m % 1000).padStart(3, '0'); }

/** One tree of load full: `height` is the number of node levels above the leaves. */
export function shapeLine(o) {
    if (!isCount(o.proc) || !isCount(o.n) || FILLS.indexOf(o.fill) < 0 || !isCount(o.entries) || !(o.leaves > 0) ||
        !isCount(o.leaves) || !isCount(o.height)) fail('SHAPE: bad proc, n, fill, entries, leaves or height');
    return 'SHAPE proc=' + o.proc + ' load=full n=' + o.n + ' fill=' + o.fill + ' entries=' + o.entries +
        ' leaves=' + o.leaves + ' per_leaf=' + milli(Math.round(o.entries * 1000 / o.leaves)) + ' height=' + o.height;
}

/** What a complete log of a mode owes: { rows, shapes, scav }. */
export function owed(mode) {
    return { rows: processesOf(mode) * rowsOf(mode).length,
        shapes: processesOf(mode) * SIZES[mode].length * FILLS.length, scav: SCAV_KERNELS.length + 1 };
}

/** The last line of a complete log; `lines` is the number of lines above it. */
export function doneLine(mode, lines) {
    if (!isCount(lines)) fail('DONE: bad line count');
    const w = owed(mode);
    return 'DONE lines=' + lines + ' rows=' + w.rows + '/' + w.rows + ' shapes=' + w.shapes + '/' + w.shapes +
        ' scav=' + w.scav + '/' + w.scav + ' code=0';
}

// --- reading a log ------------------------------------------------------------------------------------

function fieldsOf(line, at) {
    const f = Object.create(null), t = line.split(' ');
    for (let i = 1; i < t.length; i++) {
        const eq = t[i].indexOf('=');
        if (eq <= 0 || t[i].slice(0, eq) in f) fail(at + ': malformed ' + t[0] + ' line at "' + t[i] + '"');
        f[t[i].slice(0, eq)] = t[i].slice(eq + 1);
    }
    return f;
}
const COUNTS = ['proc', 'n', 'round', 'sum', 'entries', 'leaves', 'height', 'ops', 'scavenges', 'start', 'end'];
const OWN_ROW = ['proc', 'load', 'n', 'round', 'order', 'sum'];
// kind -> the one form of a line, from its own fields: a line that does not print back byte for byte is refused
const FORMS = {
    RAW: (o) => rowLine('RAW', o), STEP: (o) => rowLine('STEP', o), HOST: hostLine, SHAPE: shapeLine,
    SCAV: (o) => scavLine(o.kernel, o.ops, o.scavenges), RETAIN: (o) => retainLine(o.lane, o.proc, o.start, o.end),
};

/**
 * The lines of a log or of one child's output by kind: { RAW, STEP, HOST, SHAPE, SCAV, RETAIN } parsed, `results` the
 * TIME and RATIO lines verbatim, `other` the lines of no known kind, `all` every line. Throws, naming the line, on one
 * that is not in its one form.
 */
export function parseLog(text) {
    if (typeof text !== 'string') fail('parseLog needs the log text');
    const log = { RAW: [], STEP: [], HOST: [], SHAPE: [], SCAV: [], RETAIN: [], results: [], other: [], all: [] };
    text.split('\n').forEach((line, i) => {
        if (line === '') return;
        const at = 'line ' + (i + 1), kind = line.split(' ', 1)[0];
        log.all.push(line);
        if (Object.hasOwn(FORMS, kind)) {
            const f = fieldsOf(line, at), o = { ...f };
            for (const k of COUNTS) if (k in f) {
                if (!INT_RE.test(f[k])) fail(at + ': ' + k + ' must be an integer');
                o[k] = Number(f[k]);
            }
            if (kind === 'HOST') o.load1 = Number(f.load1);
            if (kind === 'RAW' || kind === 'STEP') {
                o.vals = {};
                for (const k in f) if (OWN_ROW.indexOf(k) < 0) o.vals[k] = f[k];
            }
            if (FORMS[kind](o) !== line) fail(at + ': the ' + kind + ' line is not in its one form');
            log[kind].push(o);
        } else if (kind === 'TIME' || kind === 'RATIO') log.results.push(line);
        else if (kind !== 'PROV' && kind !== 'BUSY') log.other.push(line);
    });
    return log;
}

// Why `got` is not `want` in order (of process `proc` alone, if given), by the fields named in `keys`, or null.
function listWrong(what, got, want, keys) {
    for (let i = 0; i < Math.min(got.length, want.length); i++) {
        for (const k of keys) if (got[i][k] !== want[i][k]) return what + ' #' + i + ' must have ' + k + ' ' +
            want[i][k] + ', got ' + got[i][k];
    }
    return got.length === want.length ? null : 'needs ' + want.length + ' ' + what + ' lines, got ' + got.length;
}

// Why the rows, HOST and SHAPE lines of `log` are not those of the processes `procs`, or null.
function runWrong(mode, procs, log) {
    const rows = procs.flatMap((proc) => rowsOf(mode).map((w) => ({ proc, ...w }))), keys = ['proc', 'load', 'n',
        'round'];
    const shapes = procs.flatMap((proc) => SIZES[mode].flatMap((n) => FILLS.map((fill) => ({ proc, n, fill,
        entries: n }))));
    const own = mode === 'check' ? 'STEP' : 'RAW', no = mode === 'check' ? 'RAW' : 'STEP';
    if (log[no].length !== 0) return 'a ' + no + ' line does not belong in mode ' + mode;
    return listWrong(own, log[own], rows, keys) || listWrong('HOST', log.HOST, mode === 'check' ? [] : rows, keys) ||
        listWrong('SHAPE', log.SHAPE, shapes, ['proc', 'n', 'fill', 'entries']);
}

/** Why the SCAV lines are not a complete garbage count that allows the timed lines to be read, or null. */
export function scavWrong(list) {
    const why = listWrong('SCAV', list, SCAV_KERNELS.concat(TEETH).map((kernel) => ({ kernel, ops: SCAV_OPS })),
        ['kernel', 'ops']);
    if (why !== null) return why;
    const read = {};
    for (const s of list) {
        read[s.kernel] = s.scavenges;
        if (s.kernel === TEETH ? !(s.scavenges > SCAV_MAX) : isBPlus(s.kernel) && !(s.scavenges <= SCAV_MAX)) {
            return 'SCAV ' + s.kernel + ' read ' + s.scavenges + ' (limit ' + SCAV_MAX + ')';
        }
    }
    for (const c of TREES) {
        const b = read['chain.' + c + '.BATCH'], h = read['chain.' + c + '.CHAIN'];
        if (b !== h) return 'SCAV chain.' + c + ': BATCH read ' + b + ' and CHAIN ' + h + ', the pair compares boxing';
    }
    return null;
}

/** Why the output of one child is not complete, or null. `lane` is `run` or `scav`; each ends with one RETAIN line. */
export function childWrong(mode, lane, proc, text) {
    const log = parseLog(text), kept = log.RETAIN[0];
    if (log.other.length + log.results.length !== 0) return 'printed a line that is not its own: ' +
        (log.other[0] || log.results[0]);
    if (log.RETAIN.length !== 1 || kept.lane !== lane || kept.proc !== proc) return 'owes one RETAIN line of its own';
    if (mode === 'check' && !retainOk(kept.start, kept.end)) return 'retained array buffers: start ' + kept.start +
        ' end ' + kept.end;
    if (lane === 'run') return log.SCAV.length !== 0 ? 'printed a SCAV line in lane run' : runWrong(mode, [proc], log);
    if (log.RAW.length + log.STEP.length + log.HOST.length + log.SHAPE.length !== 0) return 'lane scav printed a row';
    return scavWrong(log.SCAV);
}

/** The TIME and RATIO lines of a report, from its RAW and SHAPE lines (parseLog) alone. */
export function resultLines(log) {
    const lines = [];
    const medians = (load, n, valueOf) => pairStat([0, 1, 2].map((proc) => log.RAW.filter((r) => r.proc === proc &&
        r.load === load && r.n === n).map(valueOf))).processMedians.map((x) => Math.round(x * MICRO));
    for (const n of SIZES.report) for (const load of LOADS) {
        const head = ' load=' + load + ' n=' + n;
        for (const c of COLUMNS[load]) {
            const ns = medians(load, n, (r) => Number(r.vals[c]));
            const s = load !== 'full' ? [] : log.SHAPE.filter((x) => x.n === n && x.fill === c.replace(/T$/, ''));
            lines.push('TIME' + head + ' col=' + c + ' ns=' + ns.map((m) => milli(Math.floor((m + 500) /
                1000))).join(',') + (load !== 'full' ? '' : ' per_leaf=' + s.map((x) => x.per_leaf).join(',') +
                ' height=' + s.map((x) => x.height).join(',')));
        }
        for (const pair of PAIRS[load]) {
            const p = pair.split('/'), r = medians(load, n, (x) => ratioOf(x.vals[p[0]], x.vals[p[1]]));
            lines.push('RATIO' + head + ' pair=' + pair + ' r=' + r.map((m) => Math.floor(m / MICRO) + '.' +
                String(m % MICRO).padStart(6, '0')).join(','));
        }
    }
    return lines;
}

/**
 * For a saved log: null when it is complete, otherwise what is wrong. Every line counts: the DONE line ends the log and
 * names the number of lines above it, so a log that lost any line, a PROV line too, is noticed. It does not see an
 * edited PROV or BUSY line, or another load in a HOST line: nothing else in the log says what they must hold.
 */
export function logWrong(text) {
    const mode = MODES.find((m) => text.startsWith(HEADERS[m] + '\n'));
    if (mode === undefined) return 'the log does not start with a header line';
    const log = parseLog(text), last = log.all[log.all.length - 1], want = doneLine(mode, log.all.length - 1);
    if (!/^DONE /.test(last)) return 'the log does not end with a DONE line: it was cut or the run failed';
    if (last !== want) return 'the last line is "' + last + '", this log needs "' + want + '"';
    if (log.other.length !== 2) return 'a line of no known kind: ' + log.other[1];
    const procs = Array.from({ length: PROCESSES[mode] }, (_, i) => i);
    const why = scavWrong(log.SCAV) || runWrong(mode, procs, log) || listWrong('RETAIN', log.RETAIN,
        [{ lane: 'scav', proc: 0 }, ...procs.map((proc) => ({ lane: 'run', proc }))], ['lane', 'proc']);
    if (why !== null) return why;
    const results = mode === 'check' ? [] : resultLines(log);
    for (let i = 0; i < Math.max(results.length, log.results.length); i++) {
        if (results[i] !== log.results[i]) return 'result line #' + i + ' is "' + log.results[i] +
            '", the RAW lines give "' + results[i] + '"';
    }
    return null;
}

// --- the run ------------------------------------------------------------------------------------------

function busyLine(at) {
    const r = spawnSync('ps', PS_ARGS, { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' });
    const b = r.error || r.status !== 0 ? { count: null, detail: 'ps failed' } : busyOf(r.stdout, process.pid);
    return 'BUSY at=' + at + ' count=' + (b.count === null ? 'unknown' : b.count) + ' detail=' + b.detail;
}

function main() {
    const argv = process.argv.slice(2), printed = [];
    const print = (line) => { printed.push(line); process.stdout.write(line + '\n'); };
    const prov = (key, value) => print('PROV ' + key + '=' + flat(value));
    let staged = null;
    process.exitCode = 2;                  // until the DONE line says otherwise
    try {
        const no = refusal(argv, process.version, process.env.QUIET_LOCK_HOST);
        if (no !== null) fail(no);
        const mode = argv[0], lib = readLibrary(LIBRARY, argv[1]);
        staged = stage(lib.text);
        print(HEADERS[mode]);
        prov('date_utc', new Date().toISOString().slice(0, 19) + 'Z');
        prov('mode', mode);
        prov('sha256', lib.sha256);
        prov('sha256.body', sha256Hex(bodyOf(lib.text)));
        for (const f of TOOL_FILES) prov('sha256.' + f, sha256Hex(readFileSync(join(HERE, f))));
        prov('node', process.version);
        prov('v8', process.versions.v8);
        prov('host', (cpus()[0] ? cpus()[0].model : 'unknown') + ', ' + cpus().length + ' cores, ' + arch() + ', ' +
            platform() + ' ' + release());
        prov('QUIET_LOCK_HOST', process.env.QUIET_LOCK_HOST);
        prov('QUIET_LOCK_WHY', process.env.QUIET_LOCK_WHY);
        print(busyLine('start'));
        const child = (lane, proc) => {
            const args = [...execArgvOf(lane), CHILD, mode, lane, String(proc), staged.files.A, staged.files.T];
            const got = runNode(args, CHILD_TIMEOUT_MS[mode]);
            for (const line of got.text.split('\n')) if (line !== '') print(line);     // what ran stays in the log
            const why = got.why !== null ? got.why : childWrong(mode, lane, proc, got.text);
            if (why !== null) fail('child ' + lane + ' #' + proc + ' ' + why);
            print(busyLine('after-' + lane + '-' + proc));
        };
        child('scav', 0);                  // first: a kernel that boxes ends the run before anything is timed
        for (let proc = 0; proc < PROCESSES[mode]; proc++) child('run', proc);
        if (mode === 'report') for (const line of resultLines(parseLog(printed.join('\n')))) print(line);
        const done = doneLine(mode, printed.length), wrong = logWrong([...printed, done].join('\n'));
        if (wrong !== null) fail('incomplete run: ' + wrong);
        print(done);
        process.exitCode = 0;
    } catch (err) {
        process.stderr.write('TreeABExtra: ' + flat(err && err.message) + ' -> exit 2\n');
        process.exitCode = 2;
    } finally {
        // The exit code is decided by now, and a throw here would turn it into 1.
        try { if (staged !== null) staged.remove(); } catch (err) {
            process.stderr.write('TreeABExtra: ' + staged.dir + ' is not removed: ' + flat(err && err.message) + '\n');
        }
    }
}

function isMain() {
    try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch {
        return false;
    }
}

if (isMain()) main();
