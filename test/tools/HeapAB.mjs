/**
 * @zakkster/lite-logn -- heap A/B timing tool: the PARENT (stages the builds, spawns the children).
 *
 *     node test/tools/HeapAB.mjs inl | noinl | check | pilot
 *
 * Tier REPORTED: this tool gates no script and is in neither `npm test` nor `verify`. Modes inl
 * and noinl are TIMED runs and go through the suite quiet lock; mode check is the same code at a
 * small size, prints "CHECK: not a measurement" and proves structure only. The statistic, the
 * verdict rule and the grammar of every line printed here are HeapABStat.mjs's; the measuring is
 * HeapABChild.mjs's.
 *
 * Mode pilot (a timed run too): inl then noinl in ONE run, each lane exactly as its own mode, but
 * CONTROLS ONLY. It prints "PILOT: controls only, no subject ratio", PAIR lines in place of RAW
 * lines (the TWIN and SLOW ratios; no ns/op, no subject ratio), TWIN / SLOW CELL lines, TALLY and
 * a last PDONE line with the number of cells whose controls FAILED (TWIN not SAME, or a SLOW pair
 * not SLOWER). It prints no RAW and no DONE line, so a pilot log cannot pass for a measurement.
 *
 * Fixed by construction (LEDGER #61): exactly one argument, node v26.8.2, and builds that are
 * staged ONLY from `git show <40-hex commit>:LogN.js` with a full sha256 assert:
 *   P  the pre-change build (REFS.P)          C  the current build (REFS.C)
 *   T  a second byte-equal copy of C          S  mutate(C), the slow mutant, pinned by MUTANT_SHA256
 * into a fresh `logn-heapab-*` directory under the temp dir, removed in `finally`. The live
 * LogN.js is never measured: its sha256 is only printed, with live_is_C=yes|no. Env is not read,
 * except QUIET_LOCK_HOST / QUIET_LOCK_WHY, which are printed; the children get the env without
 * LOGN_LIB and NODE_OPTIONS, an explicit argv and the lane's execArgv, and assert both themselves.
 *
 * The slow mutant: in EACH of the two class regions, three count-checked insertions (push, pop,
 * changeKey) add read-only walks of the sift path; the only write of each insertion is
 * `this._sink`. push gets one walk up the parent path, pop one walk down the extreme-child path;
 * changeKey gets an up walk then a down walk in BinaryHeap and the up walk only in QuadHeap. An
 * anchor that does not match exactly once in its region throws. `remove` is not touched.
 *
 * Exit code (never a verdict on a subject cell: those are CELL / TALLY lines for a human):
 *   0  ran; the controls held in every cell (mode check: the structure held)
 *   1  ran; at least one subject cell is VOID (mode pilot: the controls failed in at least one cell)
 *   2  refused or crashed (also: an absent commit, no git, a sha256 mismatch, a failed child)
 * A RETAIN line that is not ok is a crash in mode check; in a timed mode it is printed only.
 * The orchestrator, not this tool, labels a cell QUIET or PRELIMINARY from the LOAD / BUSY lines.
 *
 * A BUSY line (at the start, after every child, at the end) is one `ps` (PS_ARGS) read by busyOf:
 * `count` = the OTHER node processes at or above BUSY_PCPU %CPU, `detail` = their `pid:pcpu` list
 * (or `none`), then `self=` and `skipped=`. "Other" leaves out this process and its ancestors:
 * the ppid chain of the same `ps` output, followed from this pid (a wrapper node that launched the
 * run through a shell is a grandparent). `self=` prints that chain; `skipped=` the busy nodes in
 * it, which are not counted. The chain ends at pid <= 1, at a pid `ps` printed no row for and at
 * a pid already in the chain (a cycle), and every process outside it is counted: a chain that cannot be followed hides
 * nothing. `count=unknown` = `ps` failed, a row was not understood, a pid has two rows with
 * different ppids (anywhere in the text: the chain cannot be trusted), or this pid has no row.
 * Rows of one pid with the same ppid are each judged.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    CHECK_HEADER, OPS, PILOT_HEADER, SCAV_MAX,
    busyLine, columnsOf, doneLine, kOf, lanesOf, parseLog, processesOf, provLine, recompute, refusal,
    runCode, sweepOf,
} from './HeapABStat.mjs';
import { SCAV_LANE, SCAV_OPS, TEETH_KERNEL, execArgvOf } from './HeapABChild.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const HERE = fileURLToPath(new URL('.', import.meta.url));
const CHILD = join(HERE, 'HeapABChild.mjs');
const TOOL_FILES = ['HeapAB.mjs', 'HeapABStat.mjs', 'HeapABChild.mjs'];
const GIT_TIMEOUT_MS = 60000;
const PS_TIMEOUT_MS = 10000;
const CHILD_TIMEOUT_MS = { inl: 45 * 60000, noinl: 45 * 60000, check: 5 * 60000, pilot: 45 * 60000 };
const BUSY_PCPU = 10;                      // a node at or above this %CPU is listed in a BUSY line (busyOf)
const CLASSES = ['BinaryHeap', 'QuadHeap'];
const METHODS = ['push', 'pop', 'changeKey'];

/** The two builds, named by COMMIT + full sha256 of `git show <commit>:LogN.js`. */
export const REFS = Object.freeze({
    P: Object.freeze({
        commit: '5df09a8f0b6ed76542551e14a8a66f0099825a0a',
        sha256: '06f7b835c61080190078c5e9549225e2c2025ac6e97f40d015a549acb0bc1018',
    }),
    C: Object.freeze({
        commit: 'c2d16319a4811157d0da1ce21a4dc271bd417962',
        sha256: 'e8e0d2aecae49615ed84e491f6f04fc769dd4175166ff943280ab12e2b2bd506',
    }),
});

/** sha256 of regionOf(<text of build C>, 'BinaryHeap' | 'QuadHeap') as UTF-8. */
export const BH_REGION_SHA256 = 'b7a77044fcf355f2b433635cb03fad4afc2ba8e94839cb317ea9b4075de5afb9';
export const QH_REGION_SHA256 = '9c60922fb9ad938a3255cdbbd721a80b4d19d1eb5de14ebd2eb2d262403a5ab9';

/** sha256 of mutate(<text of build C>) as UTF-8. */
export const MUTANT_SHA256 = '895a9bb63969a70d90d915823b8359bf1e2c494028a6164133029db787d40e57';

function fail(why) { throw new RangeError('[lite-logn] HeapAB: ' + why); }
function crash(why) { throw new Error('[lite-logn] HeapAB: ' + why); }
function sha256Hex(data) { return createHash('sha256').update(data).digest('hex'); }
function flat(s) { return String(s).replace(/[\r\n]+/g, ' ').trim(); }

// --- the slow mutant: anchors and insertions as text -------------------------------------------

const A_PUSH = '        this._siftUp(n, key, id);\n';
const A_POP = '        if (last > 0) this._siftDownAt(0, last);\n';
const A_CHG = '        if (slot === -1) return this._notMember(id);\n';

/** The insertion anchors per class, in METHODS order; each occurs exactly once in its class region of C. */
export const ANCHORS = Object.freeze({
    BinaryHeap: Object.freeze([A_PUSH, A_POP, A_CHG]),
    QuadHeap: Object.freeze([A_PUSH, A_POP, A_CHG]),
});

/** The exact text of one sink write of the mutant; build C does not contain it. */
export const SINK_WRITE = 'this._sink = s;';

// Inserted BEFORE the push anchor: n is the slot the new entry starts from.
const W2_PUSH =
    '        // HeapAB slow mutant: one extra read-only walk from slot n up the parent path to the root.\n' +
    '        const K = this._key;\n' +
    '        let w = n, s = 0;\n' +
    '        while (w > 0) {\n' +
    '            w = (w - 1) >> 1;\n' +
    '            if (K[w] <= key) s = (s + 1) | 0;\n' +
    '        }\n' +
    '        this._sink = s;\n';
const W4_PUSH =
    '        // HeapAB slow mutant: one extra read-only walk from slot n up the parent path to the root.\n' +
    '        const K = this._key;\n' +
    '        let w = n, s = 0;\n' +
    '        while (w > 0) {\n' +
    '            w = (w - 1) >> 2;\n' +
    '            if (K[w] <= key) s = (s + 1) | 0;\n' +
    '        }\n' +
    '        this._sink = s;\n';
// Inserted BEFORE the pop anchor: `last` is the new size; the walk reads child slots below it only.
const W2_POP =
    '        // HeapAB slow mutant: one extra read-only walk from slot 0 down the extreme-child path to a leaf.\n' +
    '        const K = this._key, min = this._min;\n' +
    '        const half = last >> 1;\n' +
    '        let w = 0, s = 0;\n' +
    '        while (w < half) {\n' +
    '            let c = (w << 1) + 1;\n' +
    '            const r = c + 1;\n' +
    '            if (r < last && (min ? (K[r] < K[c]) : (K[r] > K[c]))) c = r;\n' +
    '            s = (s + c) | 0;\n' +
    '            w = c;\n' +
    '        }\n' +
    '        this._sink = s;\n';
const W4_POP =
    '        // HeapAB slow mutant: one extra read-only walk from slot 0 down the extreme-child path to a leaf.\n' +
    '        const K = this._key, min = this._min;\n' +
    '        const lim = ((last - 2) >> 2) + 1;\n' +
    '        let w = 0, s = 0;\n' +
    '        while (w < lim) {\n' +
    '            let c = (w << 2) + 1;\n' +
    '            let ck = K[c];\n' +
    '            const end = c + 4 < last ? c + 4 : last;\n' +
    '            for (let j = c + 1; j < end; j++) {\n' +
    '                const x = K[j];\n' +
    '                if (min ? (x < ck) : (x > ck)) { c = j; ck = x; }\n' +
    '            }\n' +
    '            s = (s + c) | 0;\n' +
    '            w = c;\n' +
    '        }\n' +
    '        this._sink = s;\n';
// Inserted AFTER the changeKey anchor: `slot` is the entry's slot, known to be present.
const W2_CHG =
    '        // HeapAB slow mutant: one extra read-only walk from the slot up the parent path to the root,\n' +
    '        // then from the slot down the extreme-child path to a leaf, before the real sift.\n' +
    '        const K = this._key, min = this._min;\n' +
    '        const n = this._n, half = n >> 1;\n' +
    '        let w = slot, s = 0;\n' +
    '        while (w > 0) {\n' +
    '            w = (w - 1) >> 1;\n' +
    '            if (K[w] <= newKey) s = (s + 1) | 0;\n' +
    '        }\n' +
    '        w = slot;\n' +
    '        while (w < half) {\n' +
    '            let c = (w << 1) + 1;\n' +
    '            const r = c + 1;\n' +
    '            if (r < n && (min ? (K[r] < K[c]) : (K[r] > K[c]))) c = r;\n' +
    '            s = (s + c) | 0;\n' +
    '            w = c;\n' +
    '        }\n' +
    '        this._sink = s;\n';
// The 4-ary changeKey gets the up walk only. With a second (down) walk added, the scav lane read
// the qhS chg kernel at the teeth kernel's own count (one box per op) on node v26.8.2; with the up
// walk alone it reads 0. Presumed cause, not traced: the larger method no longer inlines whole
// into the kernel, and a key that crosses a non-inlined call is boxed.
const W4_CHG =
    '        // HeapAB slow mutant: one extra read-only walk from the slot up the parent path to the root,\n' +
    '        // before the real sift.\n' +
    '        const K = this._key;\n' +
    '        let w = slot, s = 0;\n' +
    '        while (w > 0) {\n' +
    '            w = (w - 1) >> 2;\n' +
    '            if (K[w] <= newKey) s = (s + 1) | 0;\n' +
    '        }\n' +
    '        this._sink = s;\n';
const INSERTS = { BinaryHeap: [W2_PUSH, W2_POP, W2_CHG], QuadHeap: [W4_PUSH, W4_POP, W4_CHG] };
const INSERT_AFTER = [false, false, true];  // per METHODS entry: the insertion goes after its anchor

function countOf(text, part) {
    let c = 0;
    for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + part.length)) c++;
    return c;
}

function spanOf(src, cls) {
    if (typeof src !== 'string') fail('regionOf needs the LogN.js text as a string');
    if (CLASSES.indexOf(cls) < 0) fail('regionOf: unknown class ' + String(cls) + ' (' + CLASSES.join(' | ') + ')');
    const head = 'export class ' + cls + ' {';
    const c = countOf(src, head);
    if (c !== 1) fail('regionOf: `' + head + '` occurs ' + c + ' times, need exactly 1');
    const start = src.indexOf(head);
    const close = src.indexOf('\n}\n', start);
    if (close >= 0) return { start, end: close + 3 };
    if (src.slice(-2) === '\n}' && src.length - 2 >= start) return { start, end: src.length };
    return fail('regionOf: no closing `}` line after `' + head + '`');
}

/**
 * The class region of `cls` ('BinaryHeap' | 'QuadHeap') in a LogN.js text: from the first character
 * of the unique `export class <cls> {` through the end of the first following line that is
 * exactly `}`. Throws RangeError on an unknown class, a start text that does not occur exactly
 * once, and a missing closing line.
 */
export function regionOf(src, cls) {
    const sp = spanOf(src, cls);
    return src.slice(sp.start, sp.end);
}

/**
 * The slow-mutant text of a LogN.js text: three insertions per class region, every other byte
 * unchanged. Throws RangeError when an anchor does not occur exactly once in its class region.
 */
export function mutate(src) {
    let text = src;
    for (let k = 0; k < CLASSES.length; k++) {
        const cls = CLASSES[k], sp = spanOf(text, cls);
        const before = text.slice(sp.start, sp.end);
        const anchors = ANCHORS[cls], inserts = INSERTS[cls];
        for (let i = 0; i < METHODS.length; i++) {
            const c = countOf(before, anchors[i]);
            if (c !== 1) fail('mutate: the ' + METHODS[i] + ' anchor occurs ' + c + ' times in the ' + cls + ' region, need exactly 1');
        }
        let region = before;
        for (let i = 0; i < METHODS.length; i++) {
            const at = region.indexOf(anchors[i]) + (INSERT_AFTER[i] ? anchors[i].length : 0);
            region = region.slice(0, at) + inserts[i] + region.slice(at);
        }
        if (countOf(region, SINK_WRITE) !== METHODS.length) fail('mutate: the ' + cls + ' region must end with exactly ' + METHODS.length + ' sink writes');
        text = text.slice(0, sp.start) + region + text.slice(sp.end);
    }
    return text;
}

// --- staging -----------------------------------------------------------------------------------

function optsOf(opts, keys, who) {
    const o = { git: 'git', root: ROOT, timeoutMs: GIT_TIMEOUT_MS, refs: REFS };
    if (opts === undefined) return o;
    if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) fail(who + ': options must be a plain object');
    for (const k of Object.keys(opts)) {
        if (keys.indexOf(k) < 0) fail(who + ': unknown option "' + k + '" (' + keys.join(', ') + ')');
        if (opts[k] !== undefined) o[k] = opts[k];
    }
    if (typeof o.git !== 'string' || o.git === '' || typeof o.root !== 'string' || o.root === '') fail(who + ': git and root must be non-empty strings');
    if (!Number.isInteger(o.timeoutMs) || o.timeoutMs < 1) fail(who + ': timeoutMs must be an integer >= 1');
    return o;
}

/**
 * `git show <commit>:LogN.js` as text, or the reason there is none. The commit is asked for on its
 * own first (`git cat-file -e`), because `git show <commit>:<path>` cannot tell an absent commit
 * from a path a present commit lacks. Returns { text } or { skip }; `skip` starts with `git is
 * missing`, `commit <40 hex> is absent` or `no git history`. Every other failure, a timeout
 * included, THROWS: a probe failure is never read as "no git".
 * @param {string} commit  40 hex
 * @param {{ git?: string, root?: string, timeoutMs?: number }} [opts]
 */
export function gitShow(commit, opts) {
    const o = optsOf(opts, ['git', 'root', 'timeoutMs'], 'gitShow');
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) fail('gitShow needs a 40-hex commit, got ' + String(commit));
    const run = { cwd: o.root, timeout: o.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 << 20 };
    const has = spawnSync(o.git, ['cat-file', '-e', commit], run);
    if (has.error && has.error.code === 'ENOENT') return { skip: 'git is missing' };
    if (has.error || has.status === null) crash('git cat-file failed: ' + (has.error ? has.error.message : 'signal ' + has.signal));
    if (has.status !== 0) {
        const err = String(has.stderr).trim();
        if (has.status === 1 && err === '') return { skip: 'commit ' + commit + ' is absent (shallow clone): git cat-file -e exits 1' };
        if (/not a git repository/i.test(err)) return { skip: 'no git history: ' + err.split('\n')[0] };
        crash('git cat-file failed (' + has.status + '): ' + flat(err));
    }
    const r = spawnSync(o.git, ['show', commit + ':LogN.js'], run);
    if (r.error || r.status === null) crash('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    if (r.status !== 0) crash('git show failed (' + r.status + '): ' + flat(r.stderr));
    return { text: r.stdout.toString('utf8') };
}

/** Throws an Error naming `label` unless sha256(text as UTF-8) is `sha256`. */
export function assertSha256(text, sha256, label) {
    if (typeof text !== 'string') crash(String(label) + ': no text to hash');
    const got = sha256Hex(Buffer.from(text, 'utf8'));
    if (got !== sha256) crash(String(label) + ': sha256 is ' + got + ', pinned ' + String(sha256));
}

/**
 * Stages the four builds into a fresh `logn-heapab-*` directory under the temp dir and returns
 * { dir, files: { P, C, T, S }, sha256: { P, C, T, S }, remove() }: absolute paths, the sha256 of
 * each file as re-read from disk, and an idempotent remove(). Throws -- after removing its
 * directory -- on a skip reason of gitShow, on a sha256 mismatch (P, C, T against `refs`, S against
 * MUTANT_SHA256) and on any probe failure. `opts` = gitShow's, plus `refs` (default REFS).
 */
export function stage(opts) {
    const o = optsOf(opts, ['git', 'root', 'timeoutMs', 'refs'], 'stage');
    const refs = o.refs;
    if (refs === null || typeof refs !== 'object' || refs.P === null || typeof refs.P !== 'object' ||
        refs.C === null || typeof refs.C !== 'object') fail('stage: refs must be { P: { commit, sha256 }, C: { commit, sha256 } }');
    const go = { git: o.git, root: o.root, timeoutMs: o.timeoutMs };
    const text = {};
    for (const b of ['P', 'C']) {
        const g = gitShow(refs[b].commit, go);
        if (g.skip !== undefined) crash('cannot stage build ' + b + ': ' + g.skip);
        assertSha256(g.text, refs[b].sha256, 'build ' + b + ' (git show ' + refs[b].commit + ':LogN.js)');
        text[b] = g.text;
    }
    text.T = text.C;
    text.S = mutate(text.C);
    assertSha256(text.S, MUTANT_SHA256, 'build S (the slow mutant of C)');
    const want = { P: refs.P.sha256, C: refs.C.sha256, T: refs.C.sha256, S: MUTANT_SHA256 };
    const dir = mkdtempSync(join(tmpdir(), 'logn-heapab-'));
    let removed = false;
    const remove = () => {
        if (removed) return;
        rmSync(dir, { recursive: true, force: true });
        removed = true;
    };
    try {
        const files = {}, sha256 = {};
        for (const b of ['P', 'C', 'T', 'S']) {
            files[b] = join(dir, b + '.mjs');
            writeFileSync(files[b], text[b], 'utf8');
            sha256[b] = sha256Hex(readFileSync(files[b]));
            if (sha256[b] !== want[b]) crash('staged build ' + b + ': sha256 on disk is ' + sha256[b] + ', pinned ' + want[b]);
        }
        return { dir, files, sha256, remove };
    } catch (err) {
        remove();
        throw err;
    }
}

// --- the run -----------------------------------------------------------------------------------

// Printed in the log header and carried by every doc sentence that quotes a cell (plan SPEC U).
const UNPROVEN = [
    'max kind (every heap here is min kind)',
    'x64 and small-cache hosts',
    'a hosted-CI repeat',
    'a second run (one host, one run)',
    'n above 1e7',
    'a cache-aligned layout',
    'QuadHeap non-inlined timing (lane noinl measures bhP / bhC / bhT / bhS only; with inlining off every column pays one equal key box per push / changeKey)',
    'changeKey up-only and down-only (chg is random-direction)',
    'remove, hold, churn and cold-cache workloads',
    'a process that loads one class only (both classes are live in every child)',
    'why a QuadHeap changeKey with a second extra walk boxes its key (presumed: the inlining budget; not traced)',
    'a family-wise guard (the verdict rule is applied to each cell on its own; nothing here bounds the false rate over the cells of a run)',
];

/** The `ps` arguments of the BUSY probe: one row per process, `<pid> <ppid> <pcpu> <comm...>`. */
export const PS_ARGS = Object.freeze(['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'pcpu=', '-o', 'comm=']);

/**
 * What one BUSY line says, from the text `ps` printed for PS_ARGS and this process's pid. Pure.
 * Returns { count, detail }:
 *   count   the node processes (comm `node` or ending `/node`) at or above BUSY_PCPU %CPU that are
 *           neither `ownPid` nor one of its ancestors; null when the text cannot answer.
 *   detail  `<list|none> self=<own,parent,...> skipped=<list|none>`, a list being `pid:pcpu` joined
 *           by `,` in row order (pcpu printed with `.`). `self` is the ancestor chain; `skipped`
 *           the busy nodes in it (ownPid left out), which are not counted. When count is null:
 *           the reason, the first that applies: `ps output not understood (..)`, `pid <p> listed
 *           twice with ppid <a> and <b>` (p = the pid of the first row, in row order, whose ppid
 *           differs from the ppid of that pid's first row; a = the ppid of that first row, b = the
 *           ppid of the differing row; on or off the chain), `own pid <n> not in ps output`.
 * A pid listed twice with the same ppid is not a conflict: every row of it is judged.
 * The chain follows the ppid column from ownPid. A pid <= 1 is listed and ends it; a pid without
 * a row and a pid already listed end it unlisted. Every row outside the chain is judged, so a
 * chain that breaks early can only add to the count.
 */
export function busyOf(psText, ownPid) {
    const lines = String(psText).split('\n');
    const pids = [], pcpus = [], busy = [];
    const parentOf = new Map();
    let bad = 0, clash = '';
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim() === '') continue;
        const m = /^\s*([0-9]+)\s+([0-9]+)\s+([0-9]+(?:[.,][0-9]+)?)\s+(.*)$/.exec(lines[i]);
        if (m === null) { bad++; continue; }
        const pid = Number(m[1]), cpu = m[3].replace(',', '.'), name = m[4].trim();
        pids.push(pid);
        pcpus.push(cpu);
        busy.push((name === 'node' || name.slice(-5) === '/node') && !(Number(cpu) < BUSY_PCPU));
        const ppid = Number(m[2]);
        if (!parentOf.has(pid)) parentOf.set(pid, ppid);
        else if (clash === '' && parentOf.get(pid) !== ppid) clash = 'pid ' + pid + ' listed twice with ppid ' + parentOf.get(pid) + ' and ' + ppid;
    }
    if (bad > 0 || pids.length === 0) return { count: null, detail: 'ps output not understood (' + bad + ' bad lines, ' + pids.length + ' read)' };
    if (clash !== '') return { count: null, detail: clash };
    if (!parentOf.has(ownPid)) return { count: null, detail: 'own pid ' + flat(ownPid) + ' not in ps output' };
    const self = [ownPid], inSelf = new Set(self);
    for (let p = parentOf.get(ownPid); !inSelf.has(p); p = parentOf.get(p)) {
        if (p > 1 && !parentOf.has(p)) break;
        self.push(p);
        inSelf.add(p);
        if (p <= 1) break;
    }
    let count = 0, list = '', skipped = '';
    for (let i = 0; i < pids.length; i++) {
        if (!busy[i] || pids[i] === ownPid) continue;
        const item = pids[i] + ':' + pcpus[i];
        if (inSelf.has(pids[i])) skipped += (skipped === '' ? '' : ',') + item;
        else { count++; list += (list === '' ? '' : ',') + item; }
    }
    return { count, detail: (list === '' ? 'none' : list) + ' self=' + self.join(',') + ' skipped=' + (skipped === '' ? 'none' : skipped) };
}

function busyProbe(at) {
    let count = null, detail = 'ps failed';
    try {
        const r = spawnSync('ps', PS_ARGS, { encoding: 'utf8', timeout: PS_TIMEOUT_MS, killSignal: 'SIGKILL' });
        if (r.error) detail = 'ps failed: ' + flat(r.error.message);
        else if (r.status !== 0) detail = 'ps exited ' + String(r.status);
        else {
            const b = busyOf(r.stdout, process.pid);
            count = b.count;
            detail = b.detail;
        }
    } catch (err) {
        detail = 'ps failed: ' + flat(err && err.message);
    }
    return busyLine({ at, count, detail });
}

// Timed rounds one child of a lane owes: mode check has its own round count, every other mode the lane's.
function roundsOf(mode, lane) {
    const sweep = sweepOf(mode), k = mode === 'check' ? 'check' : lane;
    let rounds = 0;
    for (let i = 0; i < sweep.length; i++) rounds += kOf(k, sweep[i]);
    return rounds;
}

// Spawns one child, prints every stdout line it produced (also when it failed: what was measured
// stays in the log), then throws unless it exited 0 with exactly the lines its lane owes.
function runChild(mode, lane, proc, st, env, print) {
    const args = execArgvOf(lane).concat([CHILD, mode, lane, String(proc), st.files.P, st.files.C, st.files.T, st.files.S]);
    const r = spawnSync(process.execPath, args, {
        env, encoding: 'utf8', timeout: CHILD_TIMEOUT_MS[mode], killSignal: 'SIGKILL', maxBuffer: 64 << 20,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const text = typeof r.stdout === 'string' ? r.stdout : '';
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) if (lines[i] !== '') print(lines[i]);
    const who = 'child ' + lane + ' #' + proc;
    if (r.error) crash(who + ' failed: ' + flat(r.error.message));
    if (r.status !== 0) crash(who + ' exited ' + String(r.status) + (r.signal ? ' (' + r.signal + ')' : '') + ': ' + flat(r.stderr).slice(-600));
    const log = parseLog(text);
    if (log.other.length !== 0 || log.prov.length + log.busy.length + log.cell.length + log.tally.length + log.done.length + log.pdone.length !== 0 || log.check || log.pilot) {
        crash(who + ' printed a line that is not its own: ' + (log.other.length !== 0 ? flat(log.other[0])
            : log.prov.length !== 0 ? 'a PROV line' : log.busy.length !== 0 ? 'a BUSY line'
            : log.cell.length !== 0 ? 'a CELL line' : log.tally.length !== 0 ? 'a TALLY line'
            : log.done.length !== 0 ? 'a DONE line' : log.pdone.length !== 0 ? 'a PDONE line'
            : log.check ? 'the CHECK header' : 'the PILOT header'));
    }
    if (log.retain.length !== 1 || log.retain[0].lane !== lane || log.retain[0].proc !== proc) crash(who + ' owes exactly one RETAIN line of its own');
    if (mode === 'check' && !log.retain[0].ok) crash(who + ' retained array buffers: start ' + log.retain[0].start + ' end ' + log.retain[0].end);
    if (lane === SCAV_LANE) {
        const cols = columnsOf('inl');
        if (log.raw.length + log.pair.length + log.load.length !== 0 || log.scav.length !== cols.length * OPS.length + 1) crash(who + ' owes ' + (cols.length * OPS.length + 1) + ' SCAV lines, printed ' + log.scav.length);
        for (let i = 0; i < log.scav.length; i++) {
            const s = log.scav[i], last = i === log.scav.length - 1;
            const name = last ? TEETH_KERNEL : cols[(i - i % OPS.length) / OPS.length] + '.' + OPS[i % OPS.length];
            if (s.kernel !== name || s.ops !== SCAV_OPS) crash(who + ' SCAV line #' + i + ' must be ' + name + ' over ' + SCAV_OPS + ' ops');
            if (last ? !(s.scavenges > SCAV_MAX) : s.scavenges > SCAV_MAX) crash(who + ' SCAV ' + name + ' read ' + s.scavenges + ' (budget ' + SCAV_MAX + ')');
        }
        return;
    }
    const rounds = roundsOf(mode, lane);
    const raws = mode === 'pilot' ? 0 : rounds * OPS.length;
    const pairs = mode === 'pilot' || mode === 'check' ? rounds * OPS.length : 0;
    if (log.scav.length !== 0 || log.load.length !== rounds || log.raw.length !== raws || log.pair.length !== pairs) {
        crash(who + ' owes ' + rounds + ' LOAD, ' + raws + ' RAW and ' + pairs + ' PAIR lines, printed ' + log.load.length + ', ' + log.raw.length + ' and ' + log.pair.length);
    }
    for (let i = 0; i < log.pair.length; i++) if (log.pair[i].lane !== lane || log.pair[i].proc !== proc) crash(who + ' printed a PAIR line of another lane or process');
    for (let i = 0; i < log.raw.length; i++) if (log.raw[i].lane !== lane || log.raw[i].proc !== proc) crash(who + ' printed a RAW line of another lane or process');
    for (let i = 0; i < log.load.length; i++) if (log.load[i].lane !== lane || log.load[i].proc !== proc) crash(who + ' printed a LOAD line of another lane or process');
}

// `<n>:<rounds>,...`; mode pilot names its two lanes: `inl=<n>:<rounds>,... noinl=<n>:<rounds>,...`.
function kText(mode) {
    const sweep = sweepOf(mode), lanes = mode === 'pilot' ? lanesOf(mode) : [mode];
    let s = '';
    for (let li = 0; li < lanes.length; li++) {
        if (mode === 'pilot') s += (li === 0 ? '' : ' ') + lanes[li] + '=';
        for (let i = 0; i < sweep.length; i++) s += (i === 0 ? '' : ',') + sweep[i] + ':' + kOf(lanes[li], sweep[i]);
    }
    return s;
}

function envText(name) { return typeof process.env[name] === 'string' ? process.env[name] : 'unset'; }

function main() {
    const argv = process.argv.slice(2);
    const why = refusal(argv, process.version);
    if (why !== null) {
        process.stderr.write('HeapAB: ' + why + ' -> exit 2 (nothing measured)\n');
        process.exitCode = 2;
        return;
    }
    const mode = argv[0];
    const printed = [];
    const print = (line) => { printed.push(line); process.stdout.write(line + '\n'); };
    let st = null;
    try {
        st = stage();
        if (mode === 'check') print(CHECK_HEADER);
        if (mode === 'pilot') print(PILOT_HEADER);
        const live = sha256Hex(readFileSync(join(ROOT, 'LogN.js')));
        print(provLine('date_utc', new Date().toISOString().slice(0, 19) + 'Z'));
        print(provLine('mode', mode));
        print(provLine('cpu', flat(cpus().length > 0 ? cpus()[0].model : 'unknown')));
        print(provLine('cores', String(cpus().length)));
        print(provLine('arch', arch()));
        print(provLine('os', platform() + ' ' + release()));
        print(provLine('node', process.version));
        print(provLine('v8', process.versions.v8));
        print(provLine('processes', String(processesOf(mode))));
        print(provLine('K', kText(mode)));
        print(provLine('commit.P', REFS.P.commit));
        print(provLine('commit.C', REFS.C.commit));
        print(provLine('sha256.P', st.sha256.P));
        print(provLine('sha256.C', st.sha256.C));
        print(provLine('sha256.T', st.sha256.T));
        print(provLine('sha256.S', st.sha256.S));
        print(provLine('sha256.live', live));
        print(provLine('live_is_C', live === REFS.C.sha256 ? 'yes' : 'no'));
        for (let i = 0; i < TOOL_FILES.length; i++) print(provLine('sha256.' + TOOL_FILES[i], sha256Hex(readFileSync(join(HERE, TOOL_FILES[i])))));
        print(provLine('QUIET_LOCK_HOST', envText('QUIET_LOCK_HOST')));
        print(provLine('QUIET_LOCK_WHY', envText('QUIET_LOCK_WHY')));
        for (let i = 0; i < UNPROVEN.length; i++) print(provLine('unproven', UNPROVEN[i]));
        const env = { ...process.env };
        delete env.LOGN_LIB;
        delete env.NODE_OPTIONS;
        print(busyProbe('start'));
        const lanes = lanesOf(mode);
        for (let li = 0; li < lanes.length; li++) {
            for (let proc = 0; proc < processesOf(mode); proc++) {
                runChild(mode, lanes[li], proc, st, env, print);
                print(busyProbe('after-' + lanes[li] + '-' + proc));
            }
        }
        if (mode === 'check') {
            runChild(mode, SCAV_LANE, 0, st, env, print);
            print(busyProbe('after-' + SCAV_LANE + '-0'));
        }
        print(busyProbe('end'));
        const text = printed.join('\n');
        let raw = 0, subject = 0, voidCells = 0;
        if (mode === 'check') raw = parseLog(text).raw.length;
        else {
            const rc = recompute(text);
            for (let i = 0; i < rc.cell.length; i++) print(rc.cell[i]);
            for (let i = 0; i < rc.tally.length; i++) print(rc.tally[i]);
            if (mode === 'pilot') {
                // a pilot ends with PDONE: the count of cells whose controls failed is its only result
                if (rc.pdone === null) crash('the pilot printed ' + rc.pair + ' PAIR lines, not a complete set');
                print(rc.pdone);
                process.exitCode = runCode({ completed: true, voidCells: rc.failed });
                return;
            }
            raw = rc.raw; subject = rc.subject; voidCells = rc.voidCells;
        }
        print(doneLine({ mode, raw, subject, voidCells }));
        process.exitCode = runCode({ completed: true, voidCells });
    } catch (err) {
        // A crash is never a verdict: an uncaught throw would exit 1, the "a cell is VOID" code.
        process.stderr.write('HeapAB: ' + flat(err && err.message) + ' -> exit 2\n');
        process.exitCode = runCode({ completed: false, voidCells: 0 });
    } finally {
        if (st !== null) st.remove();
    }
}

/** True only when this file is the process entry point (real paths on both sides). */
export function isMain() {
    const entry = process.argv[1];
    if (typeof entry !== 'string') return false;
    try { return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isMain()) {
    main();
}
