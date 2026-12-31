/**
 * @zakkster/lite-logn -- tree comparison tool, the PARENT: BPlusTree against Treap, Scapegoat, SkipList, SplayTree.
 *
 *     node test/tools/TreeAB.mjs check | pilot <sha256> | gate <sha256>
 *
 * The release bar of ADR 0024: BPlusTree takes at most 0.80 of each shipped tree's time on writes and at most 0.90 on
 * half reads, half writes, at 100,000 and 1,000,000 entries. Tier STATISTICAL: `gate` is one run per release, on a
 * quiet host, and is never repeated for a better result. It is in neither `npm test` nor `npm run verify`.
 *
 *   gate    16 gated cells and the reported rising fill, 3 processes. Refused unless env QUIET_LOCK_HOST is
 *           `quiet`, which `quiet-lock.mjs run --strict` sets.
 *   pilot   the same run, but it prints only the twin and slow ratios: enough to see whether the controls hold,
 *           nothing about BPlusTree against a rival.
 *   check   small and untimed: the same code, the checksums, the garbage count and the retention count. It prints
 *           no time and no ratio.
 *
 * LogN.js of this package is read once. pilot and gate accept it only if its sha256 is the one given. What is
 * measured is staged from that text into a fresh temp directory, removed at the end: A (the text), T (a second
 * copy, for the twins), S (the slow mutant, mutate() below). `sha256.body` is the hash of the text with the VERSION
 * literal blanked: a verdict carries over a version bump only if it is unchanged.
 *
 * Exit code, always beside the last line of the log: 0 = gate: 16 cells CLEAR; pilot: all controls hold; check: all
 * held. 1 = gate, at least one MISS. 2 = refused, crashed, a child that hung or left out a line, a checksum
 * mismatch, or cells OPEN / VOID without a MISS. A code without its GATE (PDONE, DONE) line is no verdict: a
 * wrapper that kills the tool may well report 1. The rule and the log grammar are in TreeABStat.mjs, whose
 * auditLog() checks a saved log.
 *
 * Not covered: other hosts and Node lines, keys that arrive in bursts or clusters, reads alone, ranges, and a
 * process that loads one tree only (all five are live in every child).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PS_ARGS, busyOf } from './HeapAB.mjs';
import { CHECK_HEADER, PILOT_HEADER, checkDone, childOwes, expectedRows, processesOf, recompute,
    refusal } from './TreeABStat.mjs';
import { execArgvOf } from './TreeABChild.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const LIBRARY = fileURLToPath(new URL('../../LogN.js', import.meta.url));
const CHILD = join(HERE, 'TreeABChild.mjs');
const TOOL_FILES = ['TreeAB.mjs', 'TreeABStat.mjs', 'TreeABChild.mjs', 'HeapAB.mjs', 'HeapABStat.mjs'];
const CHILD_TIMEOUT_MS = { check: 3 * 60000, pilot: 20 * 60000, gate: 20 * 60000 };

/** sha256 of regionOf(mutate(LogN.js)). Only an edit inside the class BPlusTree moves it: read the mutant, re-pin. */
export const MUTANT_REGION_SHA256 = '8a2f4d0c6c7037ce05d00da5bd05f73a75b7512786cc97bc0c7f87929b2ec729';

function fail(why) { throw new Error('[lite-logn] TreeAB: ' + why); }
function flat(s) { return String(s).replace(/[\r\n]+/g, ' ').trim(); }
export function sha256Hex(data) { return createHash('sha256').update(data).digest('hex'); }

// --- the slow mutant --------------------------------------------------------------------------------

const REGION_HEAD = 'export class BPlusTree {\n';
// Two read-only walks from the root to a leaf, each down children picked by a generator, not by the key: the rows it
// reads are other rows than those of the real operation, so on a large tree they miss the caches as well. The rows are
// read out in full, slot by slot, to make the function longer than V8 inlines (460 bytes of bytecode). An inlined walk
// eats up the inlining budget of the HALF kernel; one of its two `get` calls is then left out and boxes its key.
const WALK =
    '    /** TreeAB slow mutant: two extra read-only walks to a random leaf. */\n' +
    '    _slowWalk() {\n' +
    '        const nSep = this._nSep, nChild = this._nChild, nKeys = this._nKeys, lKey = this._lKey;\n' +
    '        let s = this._sink, below = 0;\n' +
    '        for (let w = 0; w < 2; w++) {\n' +
    '            let node = this._root;\n' +
    '            for (let d = this._height; d > 0; d--) {\n' +
    '                const p = node << 4;\n' +
    '                if (nSep[p] < 0 || nSep[p + 1] < 0 || nSep[p + 2] < 0 || nSep[p + 3] < 0 ||\n' +
    '                    nSep[p + 4] < 0 || nSep[p + 5] < 0 || nSep[p + 6] < 0 || nSep[p + 7] < 0 ||\n' +
    '                    nSep[p + 8] < 0 || nSep[p + 9] < 0 || nSep[p + 10] < 0 || nSep[p + 11] < 0 ||\n' +
    '                    nSep[p + 12] < 0 || nSep[p + 13] < 0 || nSep[p + 14] < 0 || nSep[p + 15] < 0) below++;\n' +
    '                s = (Math.imul(s, 1664525) + 1013904223) | 0;\n' +
    '                node = nChild[p + (s >>> 8) % (nKeys[node] + 1)];\n' +
    '            }\n' +
    '            const p = node << 4;\n' +
    '            if (lKey[p] < 0 || lKey[p + 1] < 0 || lKey[p + 2] < 0 || lKey[p + 3] < 0 ||\n' +
    '                lKey[p + 4] < 0 || lKey[p + 5] < 0 || lKey[p + 6] < 0 || lKey[p + 7] < 0 ||\n' +
    '                lKey[p + 8] < 0 || lKey[p + 9] < 0 || lKey[p + 10] < 0 || lKey[p + 11] < 0 ||\n' +
    '                lKey[p + 12] < 0 || lKey[p + 13] < 0 || lKey[p + 14] < 0 || lKey[p + 15] < 0) below++;\n' +
    '        }\n' +
    '        this._sink = (s ^ below) | 0;\n' +
    '    }\n' +
    '\n';
const CALL = '        this._slowWalk();\n';

/** The insertions of mutate(): `text` goes right behind `anchor`, which must occur exactly once in the class. */
export const INSERTIONS = Object.freeze([
    ['        this._firstLeaf = 0;                           // leaf of the smallest key\n',
        '        this._sink = 1;\n'],
    ['    get capacity() { return this._cap; }\n\n', WALK],
    ['    get(key) {\n        if (typeof key !== \'number\' || key - key !== 0) return this._badKey(key);\n', CALL],
    ['        if (key - key !== 0 || value - value !== 0) return this._badSet(key, value);\n', CALL],
    ['    _remove() {\n        const key = this._sF64[0];\n        if (key - key !== 0) return this._badKey(key);\n',
        CALL],
].map(([anchor, text]) => Object.freeze({ anchor, text })));

function countOf(text, part) { return text.split(part).length - 1; }

// The class BPlusTree in a LogN.js text: [start, end) from its one head line through the first line that is just `}`.
function spanOf(src) {
    if (countOf(src, REGION_HEAD) !== 1) fail('`' + REGION_HEAD.trim() + '` must occur exactly once');
    const start = src.indexOf(REGION_HEAD), close = src.indexOf('\n}\n', start);
    if (close < 0) fail('the class BPlusTree has no closing line');
    return [start, close + 3];
}

/** The text of the class BPlusTree in a LogN.js text. */
export function regionOf(src) { const [start, end] = spanOf(src); return src.slice(start, end); }

/**
 * The slow mutant of a LogN.js text: `get`, `set` and `delete` of BPlusTree do _slowWalk() as well and answer as
 * before; every byte outside the class is unchanged. Throws unless every anchor occurs exactly once in the class.
 */
export function mutate(src) {
    const [start, end] = spanOf(src), before = src.slice(start, end);
    let region = before;
    for (const { anchor, text } of INSERTIONS) {
        const c = countOf(before, anchor);
        if (c !== 1) fail('mutate: an anchor occurs ' + c + ' times in the class, need exactly 1: ' + flat(anchor));
        region = region.split(anchor).join(anchor + text);
    }
    return src.slice(0, start) + region + src.slice(end);
}

// --- staging ------------------------------------------------------------------------------------------

/** A LogN.js text with its one VERSION literal blanked. */
export function bodyOf(src) {
    const re = /^export const VERSION = '[^'\n]*';$/gm;
    const c = (src.match(re) || []).length;
    if (c !== 1) fail('bodyOf: the VERSION line occurs ' + c + ' times, need exactly 1');
    return src.replace(re, "export const VERSION = '';");
}

/** Reads a library file once: { text, sha256 }. `want`, when given, is the only sha256 accepted. */
export function readLibrary(file, want) {
    const data = readFileSync(file), sha256 = sha256Hex(data);
    if (want !== undefined && sha256 !== want) fail('LogN.js is ' + sha256 + ', the call names ' + want);
    const text = data.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(data)) fail('LogN.js is not plain UTF-8');
    return { text, sha256 };
}

/**
 * Stages a LogN.js text: { dir, files: { A, T, S }, remove() } in a fresh `logn-treeab-*` directory under the temp
 * dir. remove() may be called twice. Throws, leaving no directory behind, when the class in the slow mutant is not the
 * pinned one or a file does not read back equal.
 */
export function stage(text) {
    const texts = { A: text, T: text, S: mutate(text) }, pin = sha256Hex(regionOf(texts.S));
    if (pin !== MUTANT_REGION_SHA256) {
        fail('the class BPlusTree of the slow mutant is ' + pin + ', pinned ' + MUTANT_REGION_SHA256);
    }
    const dir = mkdtempSync(join(tmpdir(), 'logn-treeab-')), files = {};
    const remove = () => rmSync(dir, { recursive: true, force: true });
    try {
        for (const b of Object.keys(texts)) {
            files[b] = join(dir, b + '.mjs');
            writeFileSync(files[b], texts[b], 'utf8');
            if (readFileSync(files[b], 'utf8') !== texts[b]) fail('staged build ' + b + ' does not read back equal');
        }
    } catch (err) {
        remove();
        throw err;
    }
    return { dir, files, remove };
}

// --- children -----------------------------------------------------------------------------------------

/** `env` without NODE_OPTIONS and every LOGN_* name: neither may pick flags or builds for a child. */
export function childEnv(env) {
    const e = { ...env };
    for (const k of Object.keys(e)) if (k === 'NODE_OPTIONS' || k.startsWith('LOGN_')) delete e[k];
    return e;
}

/**
 * Runs node with `args` and returns { text, why }: its stdout, also when it failed, and null or what went wrong. A
 * child that is still running after `timeoutMs` is killed, and that is a failure like any other.
 */
export function runNode(args, timeoutMs) {
    if (!(timeoutMs > 0)) fail('runNode needs a timeout in ms, got ' + String(timeoutMs));
    const r = spawnSync(process.execPath, args, {
        env: childEnv(process.env), encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 << 20,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const text = typeof r.stdout === 'string' ? r.stdout : '';
    if (r.error) return { text, why: r.error.code === 'ETIMEDOUT' ? 'still running after ' + timeoutMs + ' ms, killed'
        : flat(r.error.message) };
    if (r.status !== 0) return { text, why: 'exited ' + (r.signal || r.status) + ': ' + flat(r.stderr).slice(-600) };
    return { text, why: null };
}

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
    process.exitCode = 2;                  // until a last line says otherwise
    try {
        const no = refusal(argv, process.version, process.env.QUIET_LOCK_HOST);
        if (no !== null) fail(no);
        const mode = argv[0], lib = readLibrary(LIBRARY, argv[1]);
        staged = stage(lib.text);
        if (mode === 'check') print(CHECK_HEADER);
        if (mode === 'pilot') print(PILOT_HEADER);
        prov('date_utc', new Date().toISOString().slice(0, 19) + 'Z');
        prov('mode', mode);
        prov('sha256', lib.sha256);
        prov('sha256.body', sha256Hex(bodyOf(lib.text)));
        prov('sha256.S.region', MUTANT_REGION_SHA256);
        for (const f of TOOL_FILES) prov('sha256.' + f, sha256Hex(readFileSync(join(HERE, f))));
        prov('node', process.version);
        prov('v8', process.versions.v8);
        prov('host', (cpus()[0] ? cpus()[0].model : 'unknown') + ', ' + cpus().length + ' cores, ' + arch() + ', ' +
            platform() + ' ' + release());
        prov('QUIET_LOCK_HOST', process.env.QUIET_LOCK_HOST);
        prov('QUIET_LOCK_WHY', process.env.QUIET_LOCK_WHY);
        print(busyLine('start'));
        const child = (lane, proc) => {
            const f = staged.files;
            const args = [...execArgvOf(lane), CHILD, mode, lane, String(proc), f.A, f.T, f.S];
            const got = runNode(args, CHILD_TIMEOUT_MS[mode]);
            for (const line of got.text.split('\n')) if (line !== '') print(line);     // what ran stays in the log
            const why = got.why !== null ? got.why : childOwes(mode, lane, proc, got.text);
            if (why !== null) fail('child ' + lane + ' #' + proc + ' ' + why);
            print(busyLine('after-' + lane + '-' + proc));
        };
        for (let proc = 0; proc < processesOf(mode); proc++) child('run', proc);
        if (mode === 'check') {
            child('scav', 0);
            print(checkDone(expectedRows('check')));
            process.exitCode = 0;
            return;
        }
        const res = recompute(printed.join('\n'));
        if (!res.complete) fail('incomplete run: ' + res.why);
        for (const line of res.lines) print(line);
        process.exitCode = res.code;
    } catch (err) {
        process.stderr.write('TreeAB: ' + flat(err && err.message) + ' -> exit 2\n');
        process.exitCode = 2;
    } finally {
        // The exit code is decided by now. A throw here would turn it into 1, the code of a MISS.
        try { if (staged !== null) staged.remove(); } catch (err) {
            process.stderr.write('TreeAB: ' + staged.dir + ' is not removed: ' + flat(err && err.message) + '\n');
        }
    }
}

function isMain() {
    try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch {
        return false;
    }
}

if (isMain()) main();
