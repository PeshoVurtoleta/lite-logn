/**
 * @zakkster/lite-logn -- strict A/B tool (test/tools/HeapAB*.mjs): DETERMINISTIC teeth, assertions R6..R15.
 *
 * Staged oracle, written from the plan assertions + the interface text, never from the tool code.
 * Every expected value below comes from the plan text, the maintainer's rule, or a reference written
 * in this file (its own median / quartile, its own rule, its own column-order property check, its own
 * line templates). Nothing here measures anything: no timing assertion, no number from a run.
 *
 *   R6  the verdict rule (FASTER / SAME / SLOWER / VOID) on 18 synthetic ratios = 3 processes x 6 rounds
 *   R7  runCode: the exit code never carries a subject verdict
 *   R8  the tool pins its host: sha asserts, skip reasons, flags, env strip, refusals, the class-region row
 *   R9  the slow mutant: anchors, sha, sink writes, `remove` untouched, pop order unchanged
 *   R10 the column order
 *   R11 recompute of CELL / TALLY lines from RAW + LOAD lines, and expectedRaw
 *   R12 `check`: scavenge budget, retention budget, no staged dir left behind
 *   R13 pilot: no subject ratio leaks into a printed pair, no DONE line for a pilot
 *   R14 pilot verdict + recompute; R15 `check` PAIR lines
 *
 * Rows under SPAWN_SKIP need node v26.8.2, git and both pinned commits (5df09a8, c2d1631); rows under
 * GIT_SKIP need git and c2d1631 only. Each skips WITH A REASON otherwise. A probe failure THROWS, it
 * never skips. Pure rows always run.
 * Child env of every spawn = this process's env minus LOGN_LIB and NODE_OPTIONS, unless a row tests that.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    AB_NODE, EPS_FLOOR, SWEEP, CHECK_SWEEP, MODES, LANES, OPS, ROLES, PROCESSES,
    RETAIN_MAX, SCAV_MAX, CHECK_HEADER,
    kOf, processesOf, columnsOf, pairsOf, expectedRaw, columnOrder, orderOf, refusal,
    quantile, pairStat, epsOf, rule, cellVerdict, runCode, retainOk,
    provLine, loadLine, rawLine, parseLog, recompute,
} from './tools/HeapABStat.mjs';
import {
    REFS, BH_REGION_SHA256, QH_REGION_SHA256, regionOf, ANCHORS, SINK_WRITE, mutate, MUTANT_SHA256,
    gitShow, assertSha256, stage, isMain,
} from './tools/HeapAB.mjs';
import { cutBuild } from './tools/CutBuild.mjs';
import { oldForEachDoc } from './tools/ForEachDoc.mjs';
import { BinaryHeap as LiveBinaryHeap, QuadHeap as LiveQuadHeap } from '../LogN.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TOOL = join(HERE, 'tools', 'HeapAB.mjs');
const CHILD = join(HERE, 'tools', 'HeapABChild.mjs');
const LIVE_URL = new URL('../LogN.js', import.meta.url);
const SPAWN_TIMEOUT = 600000;

const PINNED_NODE = 'v26.8.2';
const P_COMMIT = '5df09a8f0b6ed76542551e14a8a66f0099825a0a';
const P_SHA = '06f7b835c61080190078c5e9549225e2c2025ac6e97f40d015a549acb0bc1018';
const C_COMMIT = 'c2d16319a4811157d0da1ce21a4dc271bd417962';
const C_SHA = 'e8e0d2aecae49615ed84e491f6f04fc769dd4175166ff943280ab12e2b2bd506';

const sha = (x) => createHash('sha256').update(x).digest('hex');
const countOf = (hay, needle) => hay.split(needle).length - 1;

// --- skip logic ---------------------------------------------------------------------------------
const PIN_SKIP = process.version === PINNED_NODE ? false : 'node ' + process.version + ' is not the pinned ' + PINNED_NODE;
// each of the two commits the tool's stage() needs is probed once; gitShow THROWS on a probe failure
// or a timeout (never a skip). GIT_SKIP is build C alone; SPAWN_SKIP adds the pinned node and build P.
const GIT_C = gitShow(C_COMMIT, { timeoutMs: 60000 });
const GIT_P = gitShow(P_COMMIT, { timeoutMs: 60000 });
const GIT_SKIP = GIT_C.skip ? 'build c2d1631 unavailable: ' + GIT_C.skip : false;
const GIT_P_SKIP = GIT_P.skip ? 'build 5df09a8 unavailable: ' + GIT_P.skip : false;
const SPAWN_SKIP = PIN_SKIP || GIT_SKIP || GIT_P_SKIP;
const C_TEXT = GIT_C.text;

// --- scratch ------------------------------------------------------------------------------------
const SCRATCH = [];
function scratch(prefix) {
    const d = mkdtempSync(join(tmpdir(), prefix));
    SCRATCH.push(d);
    return d;
}
after(() => { for (const d of SCRATCH) rmSync(d, { recursive: true, force: true }); });

function cleanEnv(extra) {
    const e = { ...process.env };
    delete e.LOGN_LIB;
    delete e.NODE_OPTIONS;
    return { ...e, ...(extra || {}) };
}
function spawnNode(args, env) {
    const r = spawnSync(process.execPath, args, {
        encoding: 'utf8', timeout: SPAWN_TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT, env, maxBuffer: 64 << 20,
    });
    assert.equal(r.error, undefined, 'spawn failed or timed out: ' + String(r.error));
    return r;
}
const tail = (r) => 'stdout:\n' + String(r.stdout).slice(-2000) + '\nstderr:\n' + String(r.stderr).slice(-2000);

// ONE `check` spawn per tag, cached (it costs seconds); each gets its own private TMPDIR
const CHECKS = new Map();
function runCheck(tag, extraEnv) {
    if (CHECKS.has(tag)) return CHECKS.get(tag);
    const tmp = scratch('heapab-test-tmp-');
    const r = spawnNode([TOOL, 'check'], cleanEnv({ TMPDIR: tmp, TMP: tmp, TEMP: tmp, ...(extraEnv || {}) }));
    const res = { r, tmp, out: String(r.stdout), err: String(r.stderr) };
    CHECKS.set(tag, res);
    return res;
}
const heapabDirs = (d) => readdirSync(d).filter((x) => x.startsWith('logn-heapab-'));

// --- seeded 32-bit PRNG (mulberry32); every stream is its own generator --------------------------
function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// --- reference statistic (micro-units = ratio x 1e6, integers; half-up) ---------------------------
// quantile k/4 of the ascending array a: linear interpolation at (n - 1) * k / 4, then half-up
function refQ(a, k) {
    const num = (a.length - 1) * k;
    const lo = Math.floor(num / 4);
    const r = num % 4;
    if (r === 0) return a[lo];
    return Math.floor((4 * a[lo] + (a[lo + 1] - a[lo]) * r + 2) / 4);
}
const ascending = (x) => x.slice().sort((p, q) => p - q);
function refStat(procs) {
    const pooled = ascending([].concat(...procs));
    return {
        count: pooled.length,
        med: pooled.length ? refQ(pooled, 2) : null,
        q1: pooled.length ? refQ(pooled, 1) : null,
        q3: pooled.length ? refQ(pooled, 3) : null,
        pm: procs.map((p) => (p.length ? refQ(ascending(p), 2) : null)),
    };
}
const ONE = 1000000;
function refHasData(s) { return s.count > 0 && s.pm.every((x) => x !== null); }
// the maintainer's rule, quoted: FASTER iff median < 1 - eps AND q3 < 1 AND every per-process median < 1;
// SLOWER iff median > 1 + eps AND q1 > 1 AND every per-process median > 1; else SAME
function refRule(s, eps) {
    if (!refHasData(s)) return 'NODATA';
    if (s.med < ONE - eps && s.q3 < ONE && s.pm.every((x) => x < ONE)) return 'FASTER';
    if (s.med > ONE + eps && s.q1 > ONE && s.pm.every((x) => x > ONE)) return 'SLOWER';
    return 'SAME';
}
const FLOOR_M = 30000;
const refEps = (twinMed) => Math.max(FLOOR_M, 3 * Math.abs(twinMed - ONE));
// the cell verdict as the plan words it; returns { text, eps } (eps in micro-units or null)
function refVerdict(role, st, twin, slows) {
    if (role === 'TWIN') {
        return { text: refHasData(st) ? refRule(st, FLOOR_M) : 'VOID(nodata)', eps: FLOOR_M };
    }
    const eps = twin.med === null ? null : refEps(twin.med);
    if (role === 'SLOW') {
        if (!refHasData(st) || !refHasData(twin)) return { text: 'VOID(nodata)', eps };
        return { text: refRule(st, eps), eps };
    }
    if (!refHasData(st) || !refHasData(twin) || slows.some((s) => !refHasData(s))) return { text: 'VOID(nodata)', eps };
    if (refRule(twin, FLOOR_M) !== 'SAME') return { text: 'VOID(twin)', eps };
    if (slows.some((s) => refRule(s, eps) !== 'SLOWER')) return { text: 'VOID(slow)', eps };
    return { text: refRule(st, eps), eps };
}
const six = (m) => (m === null ? 'na' : Math.floor(m / ONE) + '.' + String(m % ONE).padStart(6, '0'));
const mic = (x) => (x === null ? null : Math.round(x * ONE));

// =================================================================================================
// R6 -- the rule
// =================================================================================================
const allOf = (v) => [0, 1, 2].map(() => [v, v, v, v, v, v]);   // 3 processes x 6 rounds = 18 ratios
function judge(role, subj, twin, slows) {
    const need = role === 'RI2' ? 2 : 1;
    const sl = slows || Array.from({ length: need }, () => allOf(1.1));
    return cellVerdict({
        role,
        stat: pairStat(subj),
        twin: pairStat(twin || allOf(1)),
        slow: sl.map((s) => pairStat(s)),
    });
}
const SUBJECTS = ['RI2', 'RI3'];

test('R6 all 0.900 with twin 1.000 -> FASTER (RI2 and RI3)', () => {
    for (const role of SUBJECTS) {
        const v = judge(role, allOf(0.9));
        assert.equal(v.verdict, 'FASTER', role);
        assert.equal(v.reason, null);
        assert.equal(v.text, 'FASTER');
        assert.ok(Math.abs(v.eps - 0.03) < 1e-9, 'eps ' + v.eps);
    }
});

test('R6 all 0.980 -> SAME', () => {
    for (const role of SUBJECTS) {
        const v = judge(role, allOf(0.98));
        assert.equal(v.verdict, 'SAME', role);
        assert.equal(v.text, 'SAME');
    }
});

test('R6 two processes 0.900 + one 1.010 -> SAME', () => {
    const subj = [[0.9, 0.9, 0.9, 0.9, 0.9, 0.9], [0.9, 0.9, 0.9, 0.9, 0.9, 0.9], [1.01, 1.01, 1.01, 1.01, 1.01, 1.01]];
    // by hand: pooled sorted = twelve 0.900 then six 1.010; median 0.900; q3 at index 12.75 = 1.010 (not < 1)
    for (const role of SUBJECTS) assert.equal(judge(role, subj).verdict, 'SAME', role);
    const st = pairStat(subj);
    assert.equal(st.count, 18);
    assert.equal(st.median, 0.9);
    assert.equal(st.q3, 1.01);
    assert.deepEqual(st.processMedians, [0.9, 0.9, 1.01]);
});

test('R6 twin 1.020 -> eps 0.06: 0.950 SAME, 0.930 FASTER', () => {
    const twin = allOf(1.02);
    for (const role of SUBJECTS) {
        const a = judge(role, allOf(0.95), twin);
        assert.equal(a.verdict, 'SAME', role + ' 0.950');
        assert.ok(Math.abs(a.eps - 0.06) < 1e-9, 'eps ' + a.eps);
        const b = judge(role, allOf(0.93), twin);
        assert.equal(b.verdict, 'FASTER', role + ' 0.930');
        assert.ok(Math.abs(b.eps - 0.06) < 1e-9, 'eps ' + b.eps);
    }
});

test('R6 twin 1.040 -> VOID(twin); twin 1.030 stays inside the fixed 0.03 floor', () => {
    for (const role of SUBJECTS) {
        const v = judge(role, allOf(0.9), allOf(1.04));
        assert.equal(v.verdict, 'VOID', role);
        assert.equal(v.reason, 'twin');
        assert.equal(v.text, 'VOID(twin)');
    }
    // the twin is judged at the FIXED floor, never at its own eps: 1.030 is not > 1 + 0.03, 1.031 is
    // (its own eps would be 3 x 0.031 = 0.093, under which a 1.031 twin could never fail)
    for (const role of SUBJECTS) {
        assert.notEqual(judge(role, allOf(0.5), allOf(1.03)).verdict, 'VOID', role + ' twin 1.030');
        const v = judge(role, allOf(0.5), allOf(1.031));
        assert.equal(v.text, 'VOID(twin)', role + ' twin 1.031');
    }
});

test('R6 slow control 1.020 -> VOID(slow)', () => {
    const ri2 = judge('RI2', allOf(0.9), allOf(1), [allOf(1.1), allOf(1.02)]);
    assert.equal(ri2.verdict, 'VOID');
    assert.equal(ri2.reason, 'slow');
    assert.equal(ri2.text, 'VOID(slow)');
    const ri2b = judge('RI2', allOf(0.9), allOf(1), [allOf(1.02), allOf(1.1)]);
    assert.equal(ri2b.text, 'VOID(slow)');
    const ri3 = judge('RI3', allOf(0.9), allOf(1), [allOf(1.02)]);
    assert.equal(ri3.text, 'VOID(slow)');
    assert.equal(ri3.reason, 'slow');
});

test('R6 all 1.100 -> SLOWER', () => {
    for (const role of SUBJECTS) {
        const v = judge(role, allOf(1.1));
        assert.equal(v.verdict, 'SLOWER', role);
        assert.equal(v.text, 'SLOWER');
        assert.equal(v.reason, null);
    }
});

test('R6 a process with no data -> VOID', () => {
    const noProc = [[0.9, 0.9, 0.9, 0.9, 0.9, 0.9], [0.9, 0.9, 0.9, 0.9, 0.9, 0.9], []];
    const st = pairStat(noProc);
    assert.equal(st.count, 12);
    assert.equal(st.processMedians[2], null);
    assert.equal(rule(st, 0.03), 'NODATA');
    for (const role of SUBJECTS) {
        const a = judge(role, noProc);
        assert.equal(a.verdict, 'VOID', role + ' subject');
        assert.equal(a.reason, 'nodata');
        assert.equal(a.text, 'VOID(nodata)');
        assert.equal(judge(role, allOf(0.9), noProc).text, 'VOID(nodata)', role + ' twin');
        const need = role === 'RI2' ? 2 : 1;
        assert.equal(judge(role, allOf(0.9), allOf(1), Array.from({ length: need }, () => noProc)).text, 'VOID(nodata)', role + ' slow');
    }
    // an all-empty pair
    const none = pairStat([[], [], []]);
    assert.equal(none.count, 0);
    assert.equal(none.median, null);
    assert.equal(rule(none, 0.03), 'NODATA');
});

test('R6 mirrored SLOWER edges: q1 > 1 and every per-process median > 1 are both needed', () => {
    // q1 clause: pooled = six 0.900 then twelve 1.100 -> median 1.100 > 1.03, but q1 (index 4.25) = 0.900 <= 1.
    // Spread 2 low + 4 high per process so every per-process median is 1.100 (> 1): ONLY the q1 clause fails.
    const a = [0.9, 0.9, 1.1, 1.1, 1.1, 1.1];
    const q1Fails = [a, a, a];
    const s1 = pairStat(q1Fails);
    assert.equal(s1.median, 1.1);
    assert.equal(s1.q1, 0.9);
    assert.ok(s1.processMedians.every((m) => m === 1.1));
    assert.equal(rule(s1, 0.03), 'SAME');
    for (const role of SUBJECTS) assert.equal(judge(role, q1Fails).verdict, 'SAME', role);
    // per-process clause: process 0 = four 0.900 + two 1.100 (median 0.900), processes 1 and 2 all 1.100.
    // pooled = four 0.900 then fourteen 1.100: median 1.100 > 1.03 and q1 (index 4.25) = 1.100 > 1.
    const procFails = [[0.9, 0.9, 0.9, 0.9, 1.1, 1.1], [1.1, 1.1, 1.1, 1.1, 1.1, 1.1], [1.1, 1.1, 1.1, 1.1, 1.1, 1.1]];
    const s2 = pairStat(procFails);
    assert.equal(s2.median, 1.1);
    assert.equal(s2.q1, 1.1);
    assert.equal(s2.processMedians[0], 0.9);
    assert.equal(rule(s2, 0.03), 'SAME');
    for (const role of SUBJECTS) assert.equal(judge(role, procFails).verdict, 'SAME', role);
    // the matching FASTER clauses (q3 < 1 and every per-process median < 1), same construction mirrored
    const hi = [1.1, 1.1, 0.9, 0.9, 0.9, 0.9];
    const q3Fails = [hi, hi, hi];   // pooled: twelve 0.900 then six 1.100; median 0.900, q3 (index 12.75) = 1.100
    assert.equal(rule(pairStat(q3Fails), 0.03), 'SAME');
    const pFasterFails = [[1.1, 1.1, 1.1, 1.1, 0.9, 0.9], [0.9, 0.9, 0.9, 0.9, 0.9, 0.9], [0.9, 0.9, 0.9, 0.9, 0.9, 0.9]];
    assert.equal(rule(pairStat(pFasterFails), 0.03), 'SAME');
    // and with the clauses met the verdicts are the strict ones
    assert.equal(rule(pairStat(allOf(1.1)), 0.03), 'SLOWER');
    assert.equal(rule(pairStat(allOf(0.9)), 0.03), 'FASTER');
});

test('R6 rule boundaries are strict at 6 decimals; eps below the floor is refused', () => {
    assert.equal(rule(pairStat(allOf(1.03)), 0.03), 'SAME');
    assert.equal(rule(pairStat(allOf(1.030001)), 0.03), 'SLOWER');
    assert.equal(rule(pairStat(allOf(0.97)), 0.03), 'SAME');
    assert.equal(rule(pairStat(allOf(0.969999)), 0.03), 'FASTER');
    assert.equal(rule(pairStat(allOf(1)), 0.03), 'SAME');
    assert.throws(() => rule(pairStat(allOf(1)), 0.02), RangeError);
    assert.throws(() => rule({}, 0.03), RangeError);
});

test('R6 TWIN and SLOW roles: the twin is judged at the fixed floor, a slow pair at the twin eps', () => {
    const same = pairStat(allOf(1));
    for (const [ratio, want] of [[1.0, 'SAME'], [1.04, 'SLOWER'], [0.9, 'FASTER']]) {
        const v = cellVerdict({ role: 'TWIN', stat: pairStat(allOf(ratio)), twin: same, slow: [] });
        assert.equal(v.verdict, want, 'TWIN ' + ratio);
        assert.ok(Math.abs(v.eps - EPS_FLOOR) < 1e-9);
    }
    const tn = cellVerdict({ role: 'TWIN', stat: pairStat([[], [], []]), twin: same, slow: [] });
    assert.equal(tn.text, 'VOID(nodata)');
    // SLOW: twin 1.020 -> eps 0.06; 1.050 is not > 1.06 (SAME), 1.100 is (SLOWER)
    const twin = pairStat(allOf(1.02));
    assert.equal(cellVerdict({ role: 'SLOW', stat: pairStat(allOf(1.05)), twin, slow: [] }).verdict, 'SAME');
    assert.equal(cellVerdict({ role: 'SLOW', stat: pairStat(allOf(1.1)), twin, slow: [] }).verdict, 'SLOWER');
    assert.equal(cellVerdict({ role: 'SLOW', stat: pairStat([[], [], []]), twin, slow: [] }).text, 'VOID(nodata)');
});

test('R6 epsOf = max(0.03, 3 x |twin median - 1|), by hand', () => {
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    assert.ok(near(epsOf(1), 0.03));
    assert.ok(near(epsOf(1.005), 0.03));      // 3 x 0.005 = 0.015 < floor
    assert.ok(near(epsOf(1.01), 0.03));       // 3 x 0.010 = 0.030 = floor
    assert.ok(near(epsOf(1.02), 0.06));
    assert.ok(near(epsOf(0.97), 0.09));       // |0.97 - 1| = 0.03 -> 0.09
    assert.ok(near(epsOf(1.011), 0.033));
    for (const bad of [0, -1, NaN, Infinity, '1', null, undefined]) assert.throws(() => epsOf(bad), RangeError, String(bad));
});

test('R6 quantile: linear interpolation at (count - 1) x p, by hand', () => {
    const v = [1.0, 1.2, 0.9, 1.1];            // ascending 0.9 1.0 1.1 1.2
    const copy = v.slice();
    assert.equal(quantile(v, 0), 0.9);
    assert.equal(quantile(v, 0.25), 0.975);    // index 0.75: 0.9 + 0.75 x 0.1
    assert.equal(quantile(v, 0.5), 1.05);      // index 1.5
    assert.equal(quantile(v, 0.75), 1.125);    // index 2.25: 1.1 + 0.25 x 0.1
    assert.equal(quantile(v, 1), 1.2);
    assert.deepEqual(v, copy, 'input not mutated');
    assert.equal(quantile([0.5], 0.5), 0.5);
    for (const bad of [0.3, 1.5, -0.25, NaN]) assert.throws(() => quantile(v, bad), RangeError, 'p ' + bad);
    assert.throws(() => quantile([], 0.5), RangeError);
    assert.throws(() => quantile([0.9, 0], 0.5), RangeError);
    assert.throws(() => quantile('x', 0.5), RangeError);
});

test('R6 pairStat equals a reference median / q1 / q3 / per-process medians (seeded, coverage floor)', () => {
    const data = mulberry32(0xA11CE);
    let sets = 0, oddPools = 0, evenPools = 0, emptyProc = 0, ties = 0;
    for (let s = 0; s < 400; s++) {
        const procs = [];
        for (let p = 0; p < 3; p++) {
            const len = data() < 0.06 ? 0 : 1 + Math.floor(data() * 8);
            const arr = [];
            for (let i = 0; i < len; i++) arr.push(500000 + Math.floor(data() * 1000000) - (data() < 0.1 ? 499999 : 0));
            procs.push(arr);
        }
        const ref = refStat(procs);
        const st = pairStat(procs.map((a) => a.map((m) => m / ONE)));
        sets++;
        if (ref.count % 2) oddPools++; else evenPools++;
        if (procs.some((a) => a.length === 0)) emptyProc++;
        if (new Set([].concat(...procs)).size < ref.count) ties++;
        assert.equal(st.count, ref.count);
        assert.equal(mic(st.median), ref.med, 'median set ' + s);
        assert.equal(mic(st.q1), ref.q1, 'q1 set ' + s);
        assert.equal(mic(st.q3), ref.q3, 'q3 set ' + s);
        assert.deepEqual(st.processMedians.map(mic), ref.pm, 'process medians set ' + s);
    }
    assert.ok(sets === 400 && oddPools >= 50 && evenPools >= 50 && emptyProc >= 20, 'coverage ' + [oddPools, evenPools, emptyProc, ties]);
});

test('R6 rule equals a reference rule over random statistics (seeded, coverage floor)', () => {
    const data = mulberry32(0xBEEF01);
    const epsStream = mulberry32(0x5EED02);
    const seen = { FASTER: 0, SAME: 0, SLOWER: 0, NODATA: 0 };
    for (let s = 0; s < 600; s++) {
        const center = 850000 + Math.floor(data() * 300000);
        const spread = 1000 + Math.floor(data() * 60000);
        const procs = [];
        for (let p = 0; p < 3; p++) {
            const shift = data() < 0.3 ? Math.floor((data() - 0.5) * 200000) : 0;
            const len = data() < 0.05 ? 0 : 1 + Math.floor(data() * 8);
            const arr = [];
            for (let i = 0; i < len; i++) arr.push(Math.max(1, center + shift + Math.floor((data() - 0.5) * 2 * spread)));
            procs.push(arr);
        }
        const epsM = [30000, 60000, 100000][Math.floor(epsStream() * 3)];
        const want = refRule(refStat(procs), epsM);
        const got = rule(pairStat(procs.map((a) => a.map((m) => m / ONE))), epsM / ONE);
        assert.equal(got, want, 'set ' + s);
        seen[want]++;
    }
    for (const k of ['FASTER', 'SAME', 'SLOWER']) assert.ok(seen[k] >= 20, 'coverage ' + k + ' ' + seen[k]);
    assert.ok(seen.NODATA >= 10, 'coverage NODATA ' + seen.NODATA);
});

// =================================================================================================
// R7 -- the exit code
// =================================================================================================
// 15 RI2 + 15 RI3 subject cells (3 ops x 5 n each), judged by cellVerdict; the VOID count is the only
// thing runCode may be given
function gridVoids(subjectRatio, twinOfCell) {
    let voids = 0;
    const verdicts = [];
    for (const role of SUBJECTS) {
        for (let cell = 0; cell < 15; cell++) {
            const tw = twinOfCell ? twinOfCell(role, cell) : 1;
            const v = judge(role, allOf(subjectRatio), allOf(tw));
            verdicts.push(v.verdict);
            if (v.verdict === 'VOID') voids++;
        }
    }
    return { voids, verdicts };
}

test('R7 every RI2 + RI3 cell SLOWER with controls held -> runCode 0', () => {
    const g = gridVoids(1.1);
    assert.equal(g.verdicts.length, 30);
    assert.ok(g.verdicts.every((v) => v === 'SLOWER'));
    assert.equal(runCode({ completed: true, voidCells: g.voids }), 0);
});

test('R7 all FASTER + one VOID -> runCode 1', () => {
    const g = gridVoids(0.9, (role, cell) => (role === 'RI3' && cell === 7 ? 1.04 : 1));
    assert.equal(g.voids, 1);
    assert.equal(g.verdicts.filter((v) => v === 'FASTER').length, 29);
    assert.equal(runCode({ completed: true, voidCells: g.voids }), 1);
});

test('R7 runCode: not completed is 2; the subject verdict mix never changes the code', () => {
    assert.equal(runCode({ completed: false, voidCells: 0 }), 2);
    assert.equal(runCode({ completed: false, voidCells: 5 }), 2);
    const slower = gridVoids(1.1);
    const faster = gridVoids(0.9);
    const same = gridVoids(0.98);
    for (const g of [slower, faster, same]) assert.equal(g.voids, 0);
    assert.deepEqual(
        [slower, faster, same].map((g) => runCode({ completed: true, voidCells: g.voids })),
        [0, 0, 0]);
    assert.equal(runCode({ completed: true, voidCells: 30 }), 1);
});

test('R7 runCode input carries no subject verdict: any extra key throws, bad fields throw', () => {
    for (const extra of [{ verdict: 'SLOWER' }, { subject: 'FASTER' }, { verdicts: ['SAME'] }, { slower: 30 }, { code: 0 }]) {
        assert.throws(() => runCode({ completed: true, voidCells: 0, ...extra }), RangeError, JSON.stringify(extra));
    }
    assert.throws(() => runCode({ completed: true }), RangeError, 'missing voidCells');
    for (const bad of [-1, 1.5, '0', NaN, null, undefined]) {
        assert.throws(() => runCode({ completed: true, voidCells: bad }), RangeError, 'voidCells ' + String(bad));
    }
    for (const bad of ['yes', 1, 0, null]) assert.throws(() => runCode({ completed: bad, voidCells: 0 }), RangeError, 'completed ' + String(bad));
    for (const bad of [null, 3, 'x', undefined]) assert.throws(() => runCode(bad), RangeError, String(bad));
});

// =================================================================================================
// R8 -- #61 doors: the tool pins its tool, its build and its host
// =================================================================================================
test('R8 constants: modes, pinned node, pinned builds, frozen refs', () => {
    assert.equal(AB_NODE, PINNED_NODE);
    assert.deepEqual([...MODES], ['inl', 'noinl', 'check', 'pilot']);
    assert.deepEqual([...LANES], ['inl', 'noinl']);
    assert.deepEqual([...OPS], ['push', 'pop', 'chg']);
    assert.deepEqual([...ROLES], ['RI2', 'RI3', 'TWIN', 'SLOW']);
    assert.equal(PROCESSES, 3);
    assert.equal(EPS_FLOOR, 0.03);
    assert.equal(CHECK_HEADER, 'CHECK: not a measurement');
    assert.deepEqual([...SWEEP], [1e3, 1e4, 1e5, 1e6, 1e7]);
    assert.deepEqual([...CHECK_SWEEP], [1e3, 1e4]);
    assert.equal(REFS.P.commit, P_COMMIT);
    assert.equal(REFS.P.sha256, P_SHA);
    assert.equal(REFS.C.commit, C_COMMIT);
    assert.equal(REFS.C.sha256, C_SHA);
    assert.ok(Object.isFrozen(REFS));
    assert.equal(isMain(), false, 'importing the tool is not running it');
});

test('R8 assertSha256: one flipped byte throws and names the label (pure)', () => {
    const text = 'export class X {}\n' + 'y'.repeat(100);
    const good = sha(text);
    assert.equal(assertSha256(text, good, 'lbl'), undefined);
    const flipped = text.slice(0, 20) + (text[20] === 'z' ? 'q' : 'z') + text.slice(21);
    assert.throws(() => assertSha256(flipped, good, 'MARKER-LABEL'), (e) => e instanceof Error && /MARKER-LABEL/.test(e.message));
    const badSha = (good[0] === '0' ? '1' : '0') + good.slice(1);
    assert.throws(() => assertSha256(text, badSha, 'lbl'), Error);
});

test('R8 assertSha256 on the real c2d1631 text: one flipped byte -> throw', { skip: SPAWN_SKIP }, () => {
    assert.equal(assertSha256(C_TEXT, C_SHA, 'C'), undefined);
    const i = Math.floor(C_TEXT.length / 2);
    const flipped = C_TEXT.slice(0, i) + (C_TEXT[i] === 'x' ? 'y' : 'x') + C_TEXT.slice(i + 1);
    assert.notEqual(flipped, C_TEXT);
    assert.throws(() => assertSha256(flipped, C_SHA, 'C'), Error);
});

test('R8 gitShow: an absent commit is one of the 3 skip reasons, never a throw', () => {
    const SKIP_RE = /^(git is missing|commit [0-9a-f]{40} is absent|no git history)/;
    const ghost = '0123456789abcdef0123456789abcdef01234567';
    const ab = gitShow(ghost, { root: ROOT, timeoutMs: 60000 });
    assert.equal(ab.text, undefined);
    assert.match(ab.skip, SKIP_RE);
    const bin = join(scratch('heapab-test-nogit-'), 'no-such-git-binary');
    const nogit = gitShow(C_COMMIT, { git: bin, timeoutMs: 60000 });
    assert.equal(nogit.text, undefined);
    assert.match(nogit.skip, /^git is missing/);
    const empty = scratch('heapab-test-norepo-');
    const norepo = gitShow(C_COMMIT, { root: empty, timeoutMs: 60000 });
    assert.equal(norepo.text, undefined);
    assert.match(norepo.skip, SKIP_RE);
    if (!/^git is missing/.test(String(GIT_C.skip))) {
        // git itself exists here: a non-repository root must read "no git history"
        assert.match(norepo.skip, /^no git history/);
        assert.match(ab.skip, new RegExp('^commit ' + ghost + ' is absent'));
    }
});

const NOT_WIN = process.platform === 'win32' ? 'a shell-script fake git needs a POSIX host' : false;
test('R8 gitShow: a probe timeout and an unrecognised failure THROW (never a skip)', { skip: NOT_WIN }, () => {
    const d = scratch('heapab-test-fakegit-');
    const hang = join(d, 'git-hang');
    writeFileSync(hang, '#!/bin/sh\nexec sleep 30\n');
    chmodSync(hang, 0o755);
    const odd = join(d, 'git-odd');
    writeFileSync(odd, '#!/bin/sh\necho "fatal: kaboom unrecognised" >&2\nexit 70\n');
    chmodSync(odd, 0o755);
    assert.throws(() => gitShow(C_COMMIT, { git: hang, timeoutMs: 400 }), Error, 'timeout');
    assert.throws(() => gitShow(C_COMMIT, { git: odd, timeoutMs: 60000 }), Error, 'unrecognised failure');
    // a throw is not an object with .skip: the call must not RETURN
    let returned = false;
    try { gitShow(C_COMMIT, { git: hang, timeoutMs: 400 }); returned = true; } catch { /* expected */ }
    assert.equal(returned, false);
});

test('R8 stage: sha256 of every staged build, mkdtemp dir removed by remove() (idempotent), private TMPDIR', { skip: SPAWN_SKIP }, () => {
    const priv = scratch('heapab-test-stage-');
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = priv;
    try {
        const st = stage();
        try {
            assert.equal(heapabDirs(priv).length, 1, 'a logn-heapab- dir exists while staged');
            assert.ok(st.dir.startsWith(priv) || st.dir.includes('logn-heapab-'));
            assert.equal(sha(readFileSync(st.files.P)), P_SHA);
            assert.equal(sha(readFileSync(st.files.C)), C_SHA);
            assert.equal(sha(readFileSync(st.files.T)), C_SHA);
            assert.equal(sha(readFileSync(st.files.S)), MUTANT_SHA256);
            assert.equal(st.sha256.P, P_SHA);
            assert.equal(st.sha256.C, C_SHA);
            assert.equal(st.sha256.T, C_SHA);
            assert.equal(st.sha256.S, MUTANT_SHA256);
            for (const k of ['P', 'C', 'T', 'S']) assert.ok(st.files[k].startsWith('/') || /^[A-Za-z]:/.test(st.files[k]), 'absolute ' + k);
        } finally { st.remove(); }
        st.remove();
        assert.equal(heapabDirs(priv).length, 0, 'remove() deleted the dir');
    } finally {
        if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    }
});

test('R8 stage: a flipped pin throws and leaves no dir behind', { skip: SPAWN_SKIP }, () => {
    const priv = scratch('heapab-test-stagebad-');
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = priv;
    try {
        const flip = (h) => (h[0] === '0' ? '1' : '0') + h.slice(1);
        for (const which of ['P', 'C']) {
            const refs = { P: { ...REFS.P }, C: { ...REFS.C } };
            refs[which].sha256 = flip(refs[which].sha256);
            assert.throws(() => stage({ refs }), Error, 'flipped ' + which);
            assert.equal(heapabDirs(priv).length, 0, 'no leftover after flipped ' + which);
        }
    } finally {
        if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    }
});

test('R8 refusal: 5 bad argv forms and node v26.8.1 are refused; inl, noinl and check on the pinned node run', () => {
    for (const bad of [[], ['full'], ['inl', 'noinl'], ['INL'], ['']]) {
        const why = refusal(bad, AB_NODE);
        assert.equal(typeof why, 'string', 'argv ' + JSON.stringify(bad));
        assert.ok(why.length > 0);
    }
    for (const m of ['inl', 'noinl', 'check']) {
        assert.equal(refusal([m], AB_NODE), null, m);
        assert.equal(typeof refusal([m], 'v26.8.1'), 'string', m + ' on v26.8.1');
    }
    assert.equal(typeof refusal(['inl'], 'v26.8.1'), 'string');
    assert.equal(typeof refusal(['inl'], ''), 'string');
    // never throws, whatever the input
    for (const odd of [undefined, null, 'inl', 7, { 0: 'inl' }]) {
        assert.doesNotThrow(() => refusal(odd, AB_NODE), String(odd));
        assert.equal(typeof refusal(odd, AB_NODE), 'string', 'non-array argv ' + String(odd));
    }
});

test('R8 CLI: a bad argv exits 2 with one "HeapAB: " stderr line and measures nothing', { skip: PIN_SKIP }, () => {
    const r = spawnNode([TOOL, 'full'], cleanEnv());
    assert.equal(r.status, 2, tail(r));
    assert.match(String(r.stderr), /^HeapAB: /m);
    assert.equal(/^RAW /m.test(String(r.stdout)), false, 'no RAW line');
    const r2 = spawnNode([TOOL], cleanEnv());
    assert.equal(r2.status, 2, tail(r2));
});

test('R8 with LOGN_LIB and NODE_OPTIONS set, `check` still prints the pinned sha lines', { skip: SPAWN_SKIP, timeout: 2 * SPAWN_TIMEOUT }, () => {
    const clean = runCheck('clean');
    const dirty = runCheck('env', {
        LOGN_LIB: join(ROOT, 'no-such-dir', 'LogN.js'),
        NODE_OPTIONS: '--max-old-space-size=256',
    });
    assert.equal(clean.r.status, 0, tail(clean.r));
    assert.equal(dirty.r.status, 0, tail(dirty.r));
    const pins = (res) => {
        const o = {};
        for (const p of parseLog(res.out).prov) o[p.key] = p.value;
        return o;
    };
    for (const p of [pins(clean), pins(dirty)]) {
        assert.equal(p['commit.P'], P_COMMIT);
        assert.equal(p['commit.C'], C_COMMIT);
        assert.equal(p['sha256.P'], P_SHA);
        assert.equal(p['sha256.C'], C_SHA);
        assert.equal(p['sha256.T'], C_SHA);
        assert.equal(p['sha256.S'], MUTANT_SHA256);
        assert.equal(p.node, process.version);
    }
    const keys = (o) => Object.keys(o).filter((k) => k.startsWith('sha256.') || k.startsWith('commit.')).sort();
    assert.deepEqual(keys(pins(dirty)), keys(pins(clean)));
    for (const k of keys(pins(clean))) assert.equal(pins(dirty)[k], pins(clean)[k], k);
});

test('R8 the child run without its required flag exits 2 (and its own flags exit 0)', { skip: SPAWN_SKIP, timeout: 2 * SPAWN_TIMEOUT }, () => {
    const priv = scratch('heapab-test-child-');
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = priv;
    let st;
    try { st = stage(); } finally {
        if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    }
    try {
        const f = st.files;
        const tailArgs = (lane) => [CHILD, 'check', lane, '0', f.P, f.C, f.T, f.S];
        const exits2 = (label, args, env) => {
            const r = spawnNode(args, env || cleanEnv());
            assert.equal(r.status, 2, label + '\n' + tail(r));
            assert.match(String(r.stderr), /^HeapABChild: /m, label);
        };
        exits2('inl without --expose-gc', tailArgs('inl'));
        exits2('noinl with --expose-gc but without --max-inlined-bytecode-size=0', ['--expose-gc', ...tailArgs('noinl')]);
        exits2('inl with an extra --max-inlined-bytecode-size=0', ['--expose-gc', '--max-inlined-bytecode-size=0', ...tailArgs('inl')]);
        exits2('LOGN_LIB set', ['--expose-gc', ...tailArgs('inl')], cleanEnv({ LOGN_LIB: join(ROOT, 'LogN.js') }));
        exits2('NODE_OPTIONS set', ['--expose-gc', ...tailArgs('inl')], cleanEnv({ NODE_OPTIONS: '--max-old-space-size=256' }));
        // control: the same call with the lane's own flags and a clean env runs (so the exits above are the flag / env doors)
        const ok = spawnNode(['--expose-gc', ...tailArgs('inl')], cleanEnv());
        assert.equal(ok.status, 0, tail(ok));
        const parsed = parseLog(String(ok.stdout));
        // check = 3 ops x 2 n x K = 2, one child per lane: expectedRaw('check') / 2 RAW lines from one child
        assert.equal(parsed.raw.length, expectedRaw('check') / 2);
    } finally { st.remove(); }
});

// --- Q5: the live class regions are the measured ones, outside `build` ------------------------------
// BH_REGION_SHA256 / QH_REGION_SHA256 (test/tools/HeapAB.mjs) are the regions of build C = c2d1631, the
// build the A/B measured; they do not move. The live regions differ from them in the static method
// `build` only (its length check), so the live file has constants of its own, here:
//   *_LIVE_SHA256  the whole live class region
//   *_REST_SHA256  the region without `build` and its doc comment (cutBuild), with the two comment passages of
//                  2026-12-30 in their old wording (oldForEachDoc): the same in C and live
// Rule Q5 is unchanged: ANY later red of these rows, the row that pins only the LIVE constants included,
// is Rule Q5 again: re-run the A/B or get a new maintainer ruling, never an edit of a constant alone.
// The one exception, ruled 2026-12-27 (decisions/0023 amendment), covers this change of `build` only:
// no A/B was run for it, because the A/B never calls `build` and every byte outside it is C's.
// A second one, ruled 2026-12-30 (decisions/0023, FE-DOC), covers two comment passages per class, no code.
const LIVE_SRC = readFileSync(LIVE_URL, 'utf8');
const BH_LIVE_SHA256 = '194ce00c7dfdf73ce047aec8557bc07c22aa731bf1eccee507e79251b8a152f4';
const QH_LIVE_SHA256 = '9e631a55c38be46425b4d40a73ca48bfa61acfe26168a6c3c5653d89022e84da';
const BH_REST_SHA256 = 'b112cf59e4d976720703c485e9723e3f66a14206e823b596f054a4f41edd2f04';
const QH_REST_SHA256 = 'a7f0327cd7e6cbe93a49f5522df2008049537496e0a7bdb2ab74776eecffc32f';
const restText = (src, cls) => cutBuild(oldForEachDoc(regionOf(src, cls))).rest;
const restSha = (src, cls) => sha(restText(src, cls));

test('R8 (Q5) the region constants are 64-hex and distinct', () => {
    const all = [BH_REGION_SHA256, QH_REGION_SHA256, BH_LIVE_SHA256, QH_LIVE_SHA256, BH_REST_SHA256, QH_REST_SHA256];
    for (const c of all) assert.match(c, /^[0-9a-f]{64}$/);
    assert.equal(new Set(all).size, all.length);
});

test('R8 (Q5) live BinaryHeap and QuadHeap class regions hash to the two pinned region constants', () => {
    assert.equal(sha(regionOf(LIVE_SRC, 'BinaryHeap')), BH_LIVE_SHA256);
    assert.equal(sha(regionOf(LIVE_SRC, 'QuadHeap')), QH_LIVE_SHA256);
});

test('R8 (Q5) live BinaryHeap and QuadHeap class regions without `build` are the measured text', () => {
    assert.equal(restSha(LIVE_SRC, 'BinaryHeap'), BH_REST_SHA256);
    assert.equal(restSha(LIVE_SRC, 'QuadHeap'), QH_REST_SHA256);
});

test('R8 (Q5) must-fail: one byte flipped inside a region differs; bytes appended after the last class region do not', () => {
    const flipIn = (cls) => {
        const r = regionOf(LIVE_SRC, cls);
        const at = LIVE_SRC.indexOf(r) + Math.floor(r.length / 2);
        return LIVE_SRC.slice(0, at) + (LIVE_SRC[at] === 'x' ? 'y' : 'x') + LIVE_SRC.slice(at + 1);
    };
    const inBH = flipIn('BinaryHeap');
    assert.notEqual(sha(regionOf(inBH, 'BinaryHeap')), BH_LIVE_SHA256, 'flip in BinaryHeap');
    assert.equal(sha(regionOf(inBH, 'QuadHeap')), QH_LIVE_SHA256, 'the other region is unaffected');
    const inQH = flipIn('QuadHeap');
    assert.notEqual(sha(regionOf(inQH, 'QuadHeap')), QH_LIVE_SHA256, 'flip in QuadHeap');
    assert.equal(sha(regionOf(inQH, 'BinaryHeap')), BH_LIVE_SHA256);
    const appended = LIVE_SRC + '\n// appended after the last class\nexport const APPENDED_AFTER_LAST_CLASS = 1;\n';
    assert.equal(sha(regionOf(appended, 'BinaryHeap')), BH_LIVE_SHA256, 'bytes after the last class');
    assert.equal(sha(regionOf(appended, 'QuadHeap')), QH_LIVE_SHA256);
    // text before the first region (a VERSION bump lives outside both regions) does not change them either
    const prefixed = '// prefix line\n' + LIVE_SRC;
    assert.equal(sha(regionOf(prefixed, 'BinaryHeap')), BH_LIVE_SHA256);
    assert.equal(sha(regionOf(prefixed, 'QuadHeap')), QH_LIVE_SHA256);
});

test('R8 (Q5) must-fail: outside `build` a change moves both hashes, inside it only the whole one', () => {
    const HEAD = '\n    static build(kind, ids, keys, capacity) {\n';
    const CLOSE = '\n    }\n';
    for (const [cls, live, rest] of [
        ['BinaryHeap', BH_LIVE_SHA256, BH_REST_SHA256], ['QuadHeap', QH_LIVE_SHA256, QH_REST_SHA256],
    ]) {
        const r = regionOf(LIVE_SRC, cls);
        const wholeOf = (s) => sha(s), restOf = (s) => sha(cutBuild(oldForEachDoc(s)).rest);
        assert.equal(wholeOf(r), live, cls);
        assert.equal(restOf(r), rest, cls);
        // the last character of a member's body, replaced
        const flipIn = (head) => {
            const at = r.indexOf(head);
            assert.ok(at !== -1 && r.indexOf(head, at + 1) === -1, cls + ': exactly one ' + head);
            const end = r.indexOf(CLOSE, at) - 1;
            return r.slice(0, end) + (r[end] === 'x' ? 'y' : 'x') + r.slice(end + 1);
        };
        const outside = flipIn('\n    _siftDownAt(hole, src) {\n');
        assert.notEqual(wholeOf(outside), live, cls + ' _siftDownAt, whole');
        assert.notEqual(restOf(outside), rest, cls + ' _siftDownAt, rest');
        const inside = flipIn(HEAD);
        assert.notEqual(wholeOf(inside), live, cls + ' build, whole');
        assert.equal(restOf(inside), rest, cls + ' build, rest');
        const head = r.indexOf(HEAD);
        const after = r.indexOf(CLOSE, head) + CLOSE.length;
        const added = r.slice(0, after) + '\n    peekTwo() {\n        return 2;\n    }\n' + r.slice(after);
        assert.notEqual(wholeOf(added), live, cls + ' a method after build, whole');
        assert.notEqual(restOf(added), rest, cls + ' a method after build, rest');
        // between the doc comment and the head nothing can hide: the cut throws
        const between = r.slice(0, head) + '\n    static other() {\n    }' + r.slice(head);
        assert.throws(() => cutBuild(between), RangeError, cls);
        // nor can a method that starts on the closing line of `build`
        const hidden = r.slice(0, head) + r.slice(head).replace('\n        return heap;\n    }\n',
            '\n        return heap;\n    } peekTwo(heap) {\n        return heap;\n    }\n');
        assert.throws(() => cutBuild(hidden), RangeError, cls + ' a method on the closing line');
    }
});

test('R8 (Q5) regionOf throws on an unknown class, a missing or doubled start text, and a missing closing line', () => {
    assert.throws(() => regionOf(LIVE_SRC, 'NoSuchHeap'), RangeError);
    assert.throws(() => regionOf('export class Other {\n}\n', 'BinaryHeap'), RangeError);
    assert.throws(() => regionOf('export class BinaryHeap {\n}\nexport class BinaryHeap {\n}\n', 'BinaryHeap'), RangeError);
    assert.throws(() => regionOf('export class BinaryHeap {\n    x() {}\n', 'BinaryHeap'), RangeError);
    // the region is a contiguous substring ending at the first following line that is exactly `}`
    const r = regionOf('abc\nexport class BinaryHeap {\n    m() {\n    }\n}\nexport class Z {\n}\n', 'BinaryHeap');
    assert.equal(r, 'export class BinaryHeap {\n    m() {\n    }\n}\n');
});

test('R8 (Q5) provenance: `git show c2d1631:LogN.js` has the two region hashes of the tool and the live rest', {
    skip: GIT_SKIP,
}, () => {
    assert.equal(sha(C_TEXT), C_SHA);
    assert.equal(sha(regionOf(C_TEXT, 'BinaryHeap')), BH_REGION_SHA256);
    assert.equal(sha(regionOf(C_TEXT, 'QuadHeap')), QH_REGION_SHA256);
    assert.equal(restSha(C_TEXT, 'BinaryHeap'), BH_REST_SHA256);
    assert.equal(restSha(C_TEXT, 'QuadHeap'), QH_REST_SHA256);
    for (const cls of ['BinaryHeap', 'QuadHeap']) {
        assert.equal(restText(LIVE_SRC, cls), restText(C_TEXT, cls), cls);
    }
});

// =================================================================================================
// R9 -- the slow mutant
// =================================================================================================
function methodOf(region, name) {
    const head = '\n    ' + name + '(';
    const at = region.indexOf(head);
    assert.ok(at !== -1 && region.indexOf(head, at + 1) === -1, 'exactly one ' + name + ' method');
    const end = region.indexOf('\n    }\n', at + 1);
    assert.ok(end > at, name + ' has a 4-space closing line');
    return region.slice(at, end + 7);
}
function outsideRegions(src) {
    let s = src;
    for (const c of ['BinaryHeap', 'QuadHeap']) {
        const r = regionOf(s, c);
        const at = s.indexOf(r);
        s = s.slice(0, at) + s.slice(at + r.length);
    }
    return s;
}
function withRegion(src, cls, fn) {
    const r = regionOf(src, cls);
    const at = src.indexOf(r);
    return src.slice(0, at) + fn(r) + src.slice(at + r.length);
}
const CLASSES = ['BinaryHeap', 'QuadHeap'];

test('R9 anchors: 3 per class, distinct, each exactly once in its class region of the live file', () => {
    for (const cls of CLASSES) {
        assert.equal(ANCHORS[cls].length, 3, cls);
        assert.equal(new Set(ANCHORS[cls]).size, 3, cls + ' distinct');
        const region = regionOf(LIVE_SRC, cls);
        for (const a of ANCHORS[cls]) {
            assert.equal(typeof a, 'string');
            assert.ok(a.length > 0);
            assert.equal(countOf(region, a), 1, cls + ' anchor ' + JSON.stringify(a));
        }
    }
    assert.equal(typeof SINK_WRITE, 'string');
    assert.ok(SINK_WRITE.length > 0);
    assert.equal(countOf(LIVE_SRC, SINK_WRITE), 0, 'the sink write text is absent from the live file');
});

test('R9 mutate: an anchor count of 0 or 2 throws RangeError (every anchor of both classes)', () => {
    assert.doesNotThrow(() => mutate(LIVE_SRC));
    for (const cls of CLASSES) {
        for (let i = 0; i < 3; i++) {
            const a = ANCHORS[cls][i];
            const zero = withRegion(LIVE_SRC, cls, (r) => r.replace(a, () => '@' + a.slice(1)));
            assert.equal(countOf(regionOf(zero, cls), a), 0, 'precondition: count 0');
            assert.throws(() => mutate(zero), RangeError, cls + ' anchor ' + i + ' count 0');
            const two = withRegion(LIVE_SRC, cls, (r) => r.replace(a, () => a + a));
            assert.ok(countOf(regionOf(two, cls), a) >= 2, 'precondition: count >= 2');
            assert.throws(() => mutate(two), RangeError, cls + ' anchor ' + i + ' count 2');
        }
    }
});

test('R9 sha256(mutate(C)) === MUTANT_SHA256', { skip: GIT_SKIP }, () => {
    const m = mutate(C_TEXT);
    assert.match(MUTANT_SHA256, /^[0-9a-f]{64}$/);
    assert.equal(sha(m), MUTANT_SHA256);
    assert.notEqual(m, C_TEXT);
    assert.ok(m.length > C_TEXT.length);
    assert.equal(mutate(C_TEXT), m, 'deterministic');
});

test('R9 exactly 6 sink writes: 3 per class region, none in build C', { skip: GIT_SKIP }, () => {
    const m = mutate(C_TEXT);
    assert.equal(countOf(C_TEXT, SINK_WRITE), 0);
    assert.equal(countOf(m, SINK_WRITE), 6);
    for (const cls of CLASSES) assert.equal(countOf(regionOf(m, cls), SINK_WRITE), 3, cls);
});

test('R9 `remove` is byte-equal in both classes, and every byte outside the regions is unchanged', { skip: GIT_SKIP }, () => {
    const m = mutate(C_TEXT);
    for (const cls of CLASSES) {
        const a = methodOf(regionOf(C_TEXT, cls), 'remove');
        const b = methodOf(regionOf(m, cls), 'remove');
        assert.ok(a.length > 20, cls + ' remove found');
        assert.equal(b, a, cls + '.remove');
        // the regions themselves differ (the mutant is not a copy)
        assert.notEqual(regionOf(m, cls), regionOf(C_TEXT, cls), cls + ' region');
    }
    assert.equal(outsideRegions(m), outsideRegions(C_TEXT));
});

// a model heap: the pop order of a tie-free key set is the ascending key order, found by linear scan
function popScript(seed, n) {
    const keyStream = mulberry32(seed ^ 0x9E3779B9);
    const opStream = mulberry32(Math.imul(seed, 7919) + 12345);
    const key = new Array(n);
    for (let i = 0; i < n; i++) key[i] = i;
    for (let i = n - 1; i > 0; i--) {          // Fisher-Yates: key[id] is a permutation, so no ties
        const j = Math.floor(keyStream() * (i + 1));
        const t = key[i]; key[i] = key[j]; key[j] = t;
    }
    const ops = [];          // id >= 0 = push(id, key[id]); -1 = pop
    const expected = [];
    const live = [];
    let next = 0, popsBeforeLastPush = 0, maxLive = 0;
    while (next < n || live.length) {
        if (next < n && (live.length === 0 || opStream() < 0.6)) {
            ops.push(next);
            live.push(next++);
            if (live.length > maxLive) maxLive = live.length;
        } else {
            let best = 0;
            for (let i = 1; i < live.length; i++) if (key[live[i]] < key[live[best]]) best = i;
            expected.push(live[best]);
            live[best] = live[live.length - 1];
            live.pop();
            ops.push(-1);
            if (next < n) popsBeforeLastPush++;
        }
    }
    return { key, ops, expected, popsBeforeLastPush, maxLive };
}
function replay(Cls, sc, n) {
    const h = new Cls(n);
    const got = [];
    for (let i = 0; i < sc.ops.length; i++) {
        const o = sc.ops[i];
        if (o >= 0) h.push(o, sc.key[o]); else got.push(h.pop());
    }
    return got;
}

test('R9 the mutant build pops build C\'s id sequence (both classes, 3 seeds, n = 4096)', { skip: GIT_SKIP }, async () => {
    const n = 4096;
    const dir = scratch('heapab-test-mutant-');
    writeFileSync(join(dir, 'C.mjs'), C_TEXT);
    writeFileSync(join(dir, 'S.mjs'), mutate(C_TEXT));
    const C = await import(pathToFileURL(join(dir, 'C.mjs')).href);
    const S = await import(pathToFileURL(join(dir, 'S.mjs')).href);
    let checked = 0;
    for (const seed of [1, 2, 3]) {
        const sc = popScript(seed, n);
        // coverage floor: the script interleaves, it is not push-all-then-pop-all
        assert.equal(sc.expected.length, n, 'every id popped once');
        assert.ok(sc.popsBeforeLastPush >= 500, 'interleaved pops ' + sc.popsBeforeLastPush);
        assert.ok(sc.maxLive >= 100, 'max live ' + sc.maxLive);
        for (const cls of CLASSES) {
            const fromC = replay(C[cls], sc, n);
            const fromS = replay(S[cls], sc, n);
            assert.deepEqual(fromC, sc.expected, 'build C ' + cls + ' seed ' + seed);
            assert.deepEqual(fromS, fromC, 'mutant ' + cls + ' seed ' + seed);
            checked++;
        }
        assert.deepEqual(replay(LiveBinaryHeap, sc, n), sc.expected, 'live BinaryHeap seed ' + seed);
        assert.deepEqual(replay(LiveQuadHeap, sc, n), sc.expected, 'live QuadHeap seed ' + seed);
    }
    assert.equal(checked, 6);
});

// =================================================================================================
// R10 -- column order
// =================================================================================================
// every column holds every position exactly once over rounds 0..C-1
function latinProperty(orderOfRound, C) {
    const seenAt = Array.from({ length: C }, () => new Array(C).fill(0));   // [column][position]
    for (let r = 0; r < C; r++) {
        const o = orderOfRound(r);
        if (o.length !== C) return false;
        for (let p = 0; p < C; p++) {
            if (!Number.isInteger(o[p]) || o[p] < 0 || o[p] >= C) return false;
            seenAt[o[p]][p]++;
        }
    }
    return seenAt.every((row) => row.every((c) => c === 1));
}
const controlFirstRef = (i) => (((i + 1) >> 1) & 1) === 0;

test('R10 C in {2, 4, 6}: rounds 0..C-1 give every column every position exactly once', () => {
    for (const C of [2, 4, 6]) {
        assert.equal(latinProperty((r) => columnOrder(r, C), C), true, 'C ' + C);
        for (let r = 0; r < C; r++) assert.equal(columnOrder(r, C).length, C);
    }
    // the same through the lane vocabulary: names, not indices
    for (const lane of LANES) {
        const cols = columnsOf(lane);
        const C = cols.length;
        assert.ok(C === 6 || C === 4, lane + ' has ' + C + ' columns');
        const idx = (r) => orderOf(lane, r).map((c) => cols.indexOf(c));
        assert.equal(latinProperty(idx, C), true, lane);
        for (let r = 0; r < 12; r++) assert.deepEqual(orderOf(lane, r), columnOrder(r, C).map((i) => cols[i]), lane + ' r ' + r);
    }
});

test('R10 C = 2 equals (((i + 1) >> 1) & 1) === 0 for i in 0..14', () => {
    let forward = 0, reversed = 0;
    for (let i = 0; i < 15; i++) {
        const want = controlFirstRef(i) ? [0, 1] : [1, 0];
        assert.deepEqual(columnOrder(i, 2), want, 'round ' + i);
        if (controlFirstRef(i)) forward++; else reversed++;
    }
    assert.ok(forward >= 7 && reversed >= 7, 'coverage ' + forward + '/' + reversed);
});

test('R10 must-fail: a plain rotation (i + r) % C breaks the C = 2 reference at round 2', () => {
    const rotation = (r, C) => Array.from({ length: C }, (_, p) => (p + r) % C);
    // round 2: rotation gives [0, 1] (2 % 2 = 0) but the reference for i = 2 is controlFirst(2) = false -> [1, 0]
    assert.equal(controlFirstRef(2), false);
    assert.deepEqual(rotation(2, 2), [0, 1]);
    assert.notDeepEqual(rotation(2, 2), columnOrder(2, 2));
    let firstBreak = -1;
    for (let i = 0; i < 15 && firstBreak === -1; i++) {
        const want = controlFirstRef(i) ? [0, 1] : [1, 0];
        if (JSON.stringify(rotation(i, 2)) !== JSON.stringify(want)) firstBreak = i;
    }
    // rotation agrees with the reference at i = 0 and i = 1, so the first break is i = 2
    assert.equal(firstBreak, 2);
    // honesty note: a rotation does satisfy the per-position property by itself; it is the C = 2 reference that has teeth
    assert.equal(latinProperty((r) => rotation(r, 4), 4), true);
});

test('R10 columnOrder: a fresh array each call; odd C, C out of [2, 64] and a bad round throw', () => {
    const a = columnOrder(0, 4);
    a[0] = 99;
    assert.notEqual(columnOrder(0, 4)[0], 99);
    assert.notEqual(columnOrder(0, 4), columnOrder(0, 4));
    for (const C of [3, 5, 7, 1, 0, 66, 2.5, NaN, '4']) assert.throws(() => columnOrder(0, C), RangeError, 'C ' + String(C));
    for (const r of [-1, 1.5, NaN, 2 ** 30, '1']) assert.throws(() => columnOrder(r, 4), RangeError, 'r ' + String(r));
    assert.doesNotThrow(() => columnOrder(2 ** 30 - 1, 64));
    assert.throws(() => orderOf('check', 0), RangeError);
    assert.throws(() => columnsOf('check'), RangeError);
});

// =================================================================================================
// R11 -- recompute
// =================================================================================================
test('R11 expectedRaw: inl 270, noinl 324, check 24, and no `full` mode (refused)', () => {
    assert.equal(expectedRaw('inl'), 270);
    assert.equal(expectedRaw('noinl'), 324);
    assert.equal(expectedRaw('check'), 24);
    assert.throws(() => expectedRaw('full'), RangeError);
    assert.throws(() => expectedRaw('INL'), RangeError);
    assert.equal(typeof refusal(['full'], AB_NODE), 'string');
    assert.ok(!MODES.includes('full'));
    // by hand: inl = 3 processes x 3 ops x 5 n x 6 rounds; noinl = 3 x 3 x (4 n x 8 rounds + 1 n x 4 rounds);
    // check = 2 lanes x 1 child x 3 ops x 2 n x 2 rounds
    assert.equal(3 * 3 * 5 * 6, 270);
    assert.equal(3 * 3 * (4 * 8 + 4), 324);
    assert.equal(2 * 1 * 3 * 2 * 2, 24);
    assert.equal(processesOf('inl'), 3);
    assert.equal(processesOf('noinl'), 3);
    assert.equal(processesOf('check'), 1);
    for (const n of SWEEP) assert.equal(kOf('inl', n), 6, 'inl K at ' + n);
    for (const n of SWEEP) assert.equal(kOf('noinl', n), n === 1e7 ? 4 : 8, 'noinl K at ' + n);
    for (const n of CHECK_SWEEP) assert.equal(kOf('check', n), 2, 'check K at ' + n);
    assert.throws(() => kOf('check', 1e5), RangeError);
    assert.throws(() => kOf('inl', 12345), RangeError);
    assert.throws(() => kOf('full', 1e3), RangeError);
});

test('R11 pairsOf: print-order structure of each lane (names, roles, slow references)', () => {
    for (const lane of LANES) {
        const pairs = pairsOf(lane);
        const cols = columnsOf(lane);
        const names = pairs.map((p) => p.name);
        assert.equal(new Set(names).size, names.length, lane + ' names distinct');
        assert.equal(pairs.filter((p) => p.role === 'TWIN').length, 1, lane + ' one twin pair');
        for (const p of pairs) {
            assert.equal(p.name, p.col + '/' + p.base);
            assert.ok(cols.includes(p.col) && cols.includes(p.base), p.name + ' columns exist');
            assert.ok(ROLES.includes(p.role), p.name + ' role');
            if (p.role === 'TWIN' || p.role === 'SLOW') assert.equal(p.slow.length, 0, p.name);
            if (p.role === 'RI2') assert.equal(p.slow.length, 2, p.name);
            if (p.role === 'RI3') assert.equal(p.slow.length, 1, p.name);
            for (const s of p.slow) assert.equal(pairs.find((q) => q.name === s).role, 'SLOW', p.name + ' -> ' + s);
        }
    }
    assert.throws(() => pairsOf('check'), RangeError);
});

// --- a synthetic fixture log: obviously made-up numbers, shaped only so that cells differ -----------
const BASE_MILLI = { push: 150000, pop: 250000, chg: 200000 };
const COL_PERMILLE = { bhP: 1000, bhC: 1000, bhT: 1000, bhS: 1200, qhC: 800, qhS: 960 };
function permille(lane, op, col) {
    let v = COL_PERMILLE[col];
    if (lane === 'inl' && op === 'pop' && col === 'bhT') v = 1100;
    if (lane === 'noinl') {
        if (col === 'bhC' || col === 'bhT') v = 1250;
        if (col === 'bhS') v = 1500;
    }
    return v;
}
const nsStr = (m) => Math.floor(m / 1000) + '.' + String(m % 1000).padStart(3, '0');
const FIX_N = 1000;
const FIX_PLAN = [['inl', ['push', 'pop']], ['noinl', ['chg']]];

function fixtureRows(seed) {
    const jitter = mulberry32(seed);
    const loadStream = mulberry32(seed ^ 0x55AA55AA);
    const rows = [];
    const loads = [];
    for (const [lane, ops] of FIX_PLAN) {
        const K = kOf(lane, FIX_N);
        for (let proc = 0; proc < PROCESSES; proc++) {
            for (let round = 0; round < K; round++) {
                loads.push({ lane, proc, n: FIX_N, round, centi: 50 + Math.floor(loadStream() * 250) });
                for (const op of ops) {
                    const ns = {};
                    for (const col of columnsOf(lane)) {
                        const j = Math.floor(jitter() * 9) - 4;                      // -4 .. +4 permille
                        ns[col] = nsStr((BASE_MILLI[op] / 1000) * (permille(lane, op, col) + j));
                    }
                    rows.push({ lane, proc, op, n: FIX_N, round, ns });
                }
            }
        }
    }
    // one load sample the host could not read
    loads.find((l) => l.lane === 'noinl' && l.proc === 1).centi = null;
    return { rows, loads };
}
const ratioMicro = (colStr, baseStr) => {
    const c = BigInt(colStr.replace('.', ''));
    const b = BigInt(baseStr.replace('.', ''));
    return Number((2n * c * 1000000n + b) / (2n * b));          // half-up col / base at 6 decimals
};
function expectedLines(rows, loads) {
    const cell = [], tally = [];
    let subject = 0, voidCells = 0;
    for (const lane of LANES) {
        const laneCells = [];
        for (const op of OPS) {
            for (const n of SWEEP) {
                const here = rows.filter((r) => r.lane === lane && r.op === op && r.n === n);
                if (!here.length) continue;
                const pairs = pairsOf(lane);
                const stats = {};
                for (const p of pairs) {
                    const procs = [];
                    for (let q = 0; q < PROCESSES; q++) procs.push(here.filter((r) => r.proc === q).map((r) => ratioMicro(r.ns[p.col], r.ns[p.base])));
                    stats[p.name] = refStat(procs);
                }
                const ls = loads.filter((l) => l.lane === lane && l.n === n);
                const load1Max = !ls.length || ls.some((l) => l.centi === null)
                    ? 'unknown'
                    : (() => { const m = Math.max(...ls.map((l) => l.centi)); return Math.floor(m / 100) + '.' + String(m % 100).padStart(2, '0'); })();
                const twinName = pairs.find((p) => p.role === 'TWIN').name;
                for (const p of pairs) {
                    const st = stats[p.name];
                    const v = refVerdict(p.role, st, stats[twinName], p.slow.map((s) => stats[s]));
                    const line = 'CELL lane=' + lane + ' op=' + op + ' n=' + n + ' pair=' + p.name + ' role=' + p.role +
                        ' count=' + st.count + ' median=' + six(st.med) + ' q1=' + six(st.q1) + ' q3=' + six(st.q3) +
                        ' pm=' + st.pm.map(six).join(',') + ' eps=' + six(v.eps) + ' load1_max=' + load1Max + ' verdict=' + v.text;
                    cell.push(line);
                    laneCells.push({ role: p.role, text: v.text });
                    if (p.role === 'RI2' || p.role === 'RI3') {
                        subject++;
                        if (v.text.startsWith('VOID')) voidCells++;
                    }
                }
            }
        }
        for (const role of ROLES) {
            const mine = laneCells.filter((c) => c.role === role);
            if (!mine.length) continue;
            const cnt = (f) => mine.filter((c) => f(c.text)).length;
            tally.push('TALLY lane=' + lane + ' role=' + role + ' cells=' + mine.length +
                ' FASTER=' + cnt((t) => t === 'FASTER') + ' SAME=' + cnt((t) => t === 'SAME') +
                ' SLOWER=' + cnt((t) => t === 'SLOWER') + ' VOID=' + cnt((t) => t.startsWith('VOID')));
        }
    }
    return { cell, tally, subject, voidCells };
}
function renderLog(rows, loads, shown) {
    const lines = [provLine('node', 'v0.0.0'), provLine('mode', 'fixture'), provLine('note', 'synthetic numbers = made up')];
    for (const l of loads) lines.push(loadLine({ lane: l.lane, proc: l.proc, n: l.n, round: l.round, load1: l.centi === null ? null : l.centi / 100 }));
    for (const r of rows) lines.push(rawLine({ lane: r.lane, proc: r.proc, op: r.op, n: r.n, round: r.round, order: orderOf(r.lane, r.round), ns: r.ns }));
    if (shown) { lines.push(...shown.cell); lines.push(...shown.tally); }
    return lines.join('\n') + '\n';
}
const FIX = fixtureRows(0xC0FFEE);
const FIX_EXP = expectedLines(FIX.rows, FIX.loads);

test('R11 the fixture itself covers the outcomes (reference only): FASTER, SAME, SLOWER, VOID(twin), an unknown load', () => {
    const verdicts = new Set(FIX_EXP.cell.map((l) => l.match(/verdict=(\S+)$/)[1]));
    for (const v of ['FASTER', 'SAME', 'SLOWER', 'VOID(twin)']) assert.ok(verdicts.has(v), 'fixture lacks ' + v + ': ' + [...verdicts]);
    assert.ok(FIX_EXP.cell.some((l) => l.includes('load1_max=unknown')));
    assert.ok(FIX_EXP.cell.some((l) => /load1_max=\d+\.\d\d /.test(l)));
    assert.ok(FIX_EXP.subject >= 3 && FIX_EXP.voidCells >= 1);
});

test('R11 recompute rebuilds every CELL and TALLY line of a fixture log byte for byte (own templates)', () => {
    const text = renderLog(FIX.rows, FIX.loads, FIX_EXP);
    const parsed = parseLog(text);          // the log's own CELL / TALLY lines must print back through the formatters
    assert.equal(parsed.cell.length, FIX_EXP.cell.length);
    assert.deepEqual(parsed.cell.map((c) => c.line), FIX_EXP.cell);
    assert.deepEqual(parsed.tally.map((t) => t.line), FIX_EXP.tally);
    const rc = recompute(text);
    assert.deepEqual(rc.cell, FIX_EXP.cell);
    assert.deepEqual(rc.tally, FIX_EXP.tally);
    assert.equal(rc.raw, FIX.rows.length);
    assert.equal(rc.subject, FIX_EXP.subject);
    assert.equal(rc.voidCells, FIX_EXP.voidCells);
});

test('R11 recompute reads RAW and LOAD only: a log with no CELL / TALLY lines rebuilds the same lines', () => {
    const bare = renderLog(FIX.rows, FIX.loads, null);
    const rc = recompute(bare);
    assert.deepEqual(rc.cell, FIX_EXP.cell);
    assert.deepEqual(rc.tally, FIX_EXP.tally);
    // and wrong CELL lines in the text are not read (they must still parse)
    const wrong = { cell: FIX_EXP.cell.map((l) => l.replace(/verdict=\S+$/, 'verdict=SAME')), tally: FIX_EXP.tally };
    assert.deepEqual(recompute(renderLog(FIX.rows, FIX.loads, wrong)).cell, FIX_EXP.cell);
});

test('R11 a process with no data: na entries, VOID(nodata), recomputed byte for byte', () => {
    const rows = FIX.rows.filter((r) => !(r.lane === 'noinl' && r.proc === 2));
    const exp = expectedLines(rows, FIX.loads);
    assert.ok(exp.cell.some((l) => /pm=\d+\.\d{6},\d+\.\d{6},na /.test(l)), 'reference prints a na process median');
    assert.ok(exp.cell.some((l) => l.endsWith('verdict=VOID(nodata)')));
    const rc = recompute(renderLog(rows, FIX.loads, exp));
    assert.deepEqual(rc.cell, exp.cell);
    assert.deepEqual(rc.tally, exp.tally);
    assert.equal(rc.raw, rows.length);
    assert.equal(rc.subject, exp.subject);
    assert.equal(rc.voidCells, exp.voidCells);
});

function flipDigits(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
        if (str[i] === '.') continue;
        const d = Number(str[i]);
        const nd = (d + 3) % 10;
        if (i === 0 && nd === 0) continue;
        out.push(str.slice(0, i) + nd + str.slice(i + 1));
    }
    return out;
}
// a RAW digit change whose reference CELL lines differ (or, with `moves` false, do not) from the fixture's
function findFlip(col, moves) {
    for (let ri = 0; ri < FIX.rows.length; ri++) {
        const row = FIX.rows[ri];
        if (row.lane !== 'inl' || row.op !== 'push') continue;
        for (const alt of flipDigits(row.ns[col])) {
            const rows = structuredClone(FIX.rows);
            rows[ri].ns[col] = alt;
            const exp = expectedLines(rows, FIX.loads);
            const same = JSON.stringify(exp.cell) === JSON.stringify(FIX_EXP.cell);
            if (moves ? !same : same) return { ri, alt, rows, exp };
        }
    }
    return null;
}

test('R11 must-fail: a RAW digit flipped so that a printed order statistic moves -> the recomputed CELL line differs', () => {
    const flip = findFlip('bhC', true);
    assert.ok(flip, 'a digit flip of bhC that moves a printed statistic exists in the fixture');
    const stale = renderLog(flip.rows, FIX.loads, FIX_EXP);         // RAW flipped, CELL / TALLY lines left as they were
    const rc = recompute(stale);
    assert.notDeepEqual(rc.cell, FIX_EXP.cell, 'recompute sees the flipped digit');
    assert.deepEqual(rc.cell, flip.exp.cell, 'and equals the reference for the flipped log');
    assert.deepEqual(rc.tally, flip.exp.tally);
    const changed = rc.cell.filter((l, i) => l !== FIX_EXP.cell[i]);
    assert.ok(changed.length >= 1);
    // the flipped log's own (stale) CELL lines no longer equal what recompute rebuilds
    assert.notDeepEqual(parseLog(stale).cell.map((c) => c.line), rc.cell);
});

test('R11 pin: a RAW change that moves no printed statistic leaves every CELL line equal (order statistics only)', () => {
    const flip = findFlip('qhS', false);
    assert.ok(flip, 'a qhS digit change that moves no printed statistic exists in the fixture');
    const rc = recompute(renderLog(flip.rows, FIX.loads, FIX_EXP));
    assert.deepEqual(rc.cell, FIX_EXP.cell);
    assert.deepEqual(rc.tally, FIX_EXP.tally);
});

test('R11 recompute refuses a RAW line printed twice, a LOAD printed twice and a 0.000 ns/op it needs', () => {
    const base = renderLog(FIX.rows, FIX.loads, null);
    const lines = base.split('\n');
    const rawAt = lines.findIndex((l) => l.startsWith('RAW '));
    const loadAt = lines.findIndex((l) => l.startsWith('LOAD '));
    assert.throws(() => recompute(base + lines[rawAt] + '\n'), RangeError, 'duplicate RAW');
    assert.throws(() => recompute(base + lines[loadAt] + '\n'), RangeError, 'duplicate LOAD');
    const zero = lines.slice();
    zero[rawAt] = zero[rawAt].replace(/ bhP=\S+/, ' bhP=0.000');
    assert.notEqual(zero[rawAt], lines[rawAt]);
    assert.throws(() => recompute(zero.join('\n')), RangeError, '0.000 ns/op');
    assert.throws(() => recompute(7), RangeError);
});

test('R11 parseLog refuses a recognised line that does not print back byte for byte, naming its line', () => {
    const lines = renderLog(FIX.rows, FIX.loads, FIX_EXP).split('\n');
    const at = lines.findIndex((l) => l.startsWith('RAW '));
    const bad = lines.slice();
    bad[at] = bad[at].replace(/ bhC=/, '  bhC=');       // a doubled space is outside the grammar
    assert.throws(() => parseLog(bad.join('\n')), (e) => e instanceof RangeError && new RegExp('line ' + (at + 1) + '\\b').test(e.message));
    const odd = parseLog('hello there\nPROV a=b\n');
    assert.deepEqual(odd.other, ['hello there']);
    assert.equal(odd.prov.length, 1);
});

// =================================================================================================
// R12 -- GC + retention
// =================================================================================================
test('R12 retainOk: at most RETAIN_MAX growth; anything unverifiable is false', () => {
    assert.equal(RETAIN_MAX, 1048576);        // 1 MiB
    assert.equal(SCAV_MAX, 0);
    assert.equal(retainOk(0, 1048577), false);
    assert.equal(retainOk(0, 1048576), true);
    assert.equal(retainOk(0, 0), true);
    assert.equal(retainOk(1000, 1000 + 1048576), true);
    assert.equal(retainOk(1000, 1000 + 1048577), false);
    assert.equal(retainOk(2000, 1000), true);                       // a shrink is within budget
    for (const [a, b] of [[-1, 0], [0, -1], [0.5, 1], [1, 1.5], [NaN, 0], [0, NaN], [0, Infinity], ['0', 1], [0, '1'], [null, 0], [undefined, 0], [0, undefined]]) {
        assert.equal(retainOk(a, b), false, JSON.stringify([a, b]));
    }
    assert.doesNotThrow(() => retainOk());
    assert.doesNotThrow(() => retainOk({}, []));
});

const CHECK_OPTS = { skip: SPAWN_SKIP, timeout: 2 * SPAWN_TIMEOUT };

test('R12 `check` completes: exit 0, header first, 24 RAW lines, one DONE line, no CELL or TALLY line', CHECK_OPTS, () => {
    const c = runCheck('clean');
    assert.equal(c.r.status, 0, tail(c.r));
    assert.equal(c.out.split('\n')[0], CHECK_HEADER);
    const p = parseLog(c.out);
    assert.equal(p.check, true);
    assert.equal(p.raw.length, expectedRaw('check'));
    assert.equal(p.cell.length, 0);
    assert.equal(p.tally.length, 0);
    assert.equal(p.done.length, 1);
    assert.equal(p.done[0].mode, 'check');
    assert.equal(p.done[0].raw, expectedRaw('check'));
    assert.equal(p.done[0].code, 0);
});

test('R12 SCAV: every inl kernel reads 0 scavenges, the teeth kernel > 0', CHECK_OPTS, () => {
    const c = runCheck('clean');
    assert.equal(c.r.status, 0, tail(c.r));
    const scav = parseLog(c.out).scav;
    // the inl kernels are named <column>.<op> (the interface example is `bhC.push`)
    const isInl = (k) => /^(bhP|bhC|bhT|bhS|qhC|qhS)\.(push|pop|chg)$/.test(k);
    const inl = scav.filter((s) => isInl(s.kernel));
    const others = scav.filter((s) => !isInl(s.kernel));
    assert.equal(inl.length, 18, 'one SCAV line per inl kernel: ' + scav.map((s) => s.kernel));
    assert.equal(new Set(inl.map((s) => s.kernel)).size, 18);
    for (const s of inl) {
        assert.equal(s.ops, 2 ** 18, s.kernel + ' ops');
        assert.ok(s.scavenges <= SCAV_MAX, s.kernel + ' scavenges ' + s.scavenges);
        // the literal, so this row does not follow a loosened SCAV_MAX
        assert.equal(s.scavenges, 0, s.kernel + ' scavenges ' + s.scavenges);
    }
    assert.equal(others.length, 1, 'exactly one teeth kernel: ' + others.map((s) => s.kernel));
    assert.ok(others[0].scavenges > SCAV_MAX, 'teeth kernel ' + others[0].kernel + ' scavenges ' + others[0].scavenges);
});

test('R12 RETAIN: every child within 1 MiB; lanes inl, noinl and scav all reported', CHECK_OPTS, () => {
    const c = runCheck('clean');
    assert.equal(c.r.status, 0, tail(c.r));
    const ret = parseLog(c.out).retain;
    assert.deepEqual([...new Set(ret.map((x) => x.lane))].sort(), ['inl', 'noinl', 'scav']);
    for (const x of ret) {
        assert.equal(x.ok, true, JSON.stringify(x));
        assert.equal(retainOk(x.start, x.end), true, JSON.stringify(x));
        assert.ok(x.end - x.start <= 1048576, JSON.stringify(x));
    }
});

test('R12 no `logn-heapab-` dir is left in the private TMPDIR a check run was given', CHECK_OPTS, () => {
    const c = runCheck('clean');
    assert.equal(c.r.status, 0, tail(c.r));
    assert.deepEqual(heapabDirs(c.tmp), [], 'leftover dirs in ' + c.tmp);
    const d = runCheck('env', {
        LOGN_LIB: join(ROOT, 'no-such-dir', 'LogN.js'),
        NODE_OPTIONS: '--max-old-space-size=256',
    });
    assert.deepEqual(heapabDirs(d.tmp), [], 'leftover dirs after the env-set run');
});

test('R12 must-fail: the leak count sees a staged dir that is not removed', { skip: SPAWN_SKIP }, () => {
    const priv = scratch('heapab-test-leak-');
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = priv;
    let st;
    try { st = stage(); } finally {
        if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    }
    try {
        assert.equal(heapabDirs(priv).length, 1, 'the counter sees the live dir');
    } finally { st.remove(); }
    assert.equal(heapabDirs(priv).length, 0);
});

// =================================================================================================
// Pilot rows (plan A13): R13 no leak (with doneLine's refusal of mode pilot), R14 verdict, R15 spawn;
// then one more R10 row (precedence balance), one more R14 row (a TWIN alone fails its cell) and, last,
// two R8 rows (the scav lane's flag list and the scav child's flag door).
// Appended as an independent oracle: own union-find, own line templates, own reference statistic.
// No row runs mode `pilot`, `inl` or `noinl`.
// =================================================================================================
import { execArgvOf } from './tools/HeapABChild.mjs';
import { PILOT_HEADER, pilotPairsOf, expectedPair, pairLine, pdoneLine, doneLine } from './tools/HeapABStat.mjs';

const PILOT_NAMES = { inl: ['bhT/bhC', 'bhS/bhC', 'qhS/qhC'], noinl: ['bhT/bhC', 'bhS/bhP'] };
const NS_TOKEN = /(^| )[A-Za-z]+=\d+\.\d{3}( |$)/;   // a RAW ns field: <col>=<int>.ddd
const milliOf = (s) => Number(s.replace('.', ''));

// --- my own union-find over a lane's columns --------------------------------------------------------
function unionFind(cols) {
    const parent = new Map(cols.map((c) => [c, c]));
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    return { find, union(a, b) { parent.set(find(a), find(b)); } };
}
function joined(lane, pairs) {
    const uf = unionFind(columnsOf(lane));
    for (const p of pairs) uf.union(p.col, p.base);
    return uf;
}

test('R13 no leak: the pilot pairs of each lane never join both columns of an RI2 / RI3 pair (own union-find)', () => {
    assert.deepEqual(pilotPairsOf('inl').map((p) => p.name), PILOT_NAMES.inl);
    assert.deepEqual(pilotPairsOf('noinl').map((p) => p.name), PILOT_NAMES.noinl);
    for (const lane of LANES) {
        const printed = pilotPairsOf(lane);
        assert.ok(Object.isFrozen(printed), lane + ' frozen');
        const all = pairsOf(lane);
        for (const p of printed) {
            assert.ok(p.role === 'TWIN' || p.role === 'SLOW', p.name + ' role ' + p.role);
            assert.equal(p.slow.length, 0, p.name);
            const same = all.find((q) => q.name === p.name);
            assert.ok(same, p.name + ' is also a pair of pairsOf');
            assert.equal(same.role, p.role);
        }
        const uf = joined(lane, printed);
        let subjects = 0;
        for (const q of all) {
            if (q.role !== 'RI2' && q.role !== 'RI3') continue;
            subjects++;
            assert.notEqual(uf.find(q.col), uf.find(q.base), lane + ' ' + q.name + ' stays apart');
        }
        assert.ok(subjects >= 1, lane + ' has subject pairs');
    }
    assert.throws(() => pilotPairsOf('check'), RangeError);
    // must-fail: adding inl bhS/bhP to the inl list joins bhC - bhS - bhP, so the RI3 pair bhC/bhP is joined
    const leaky = pilotPairsOf('inl').concat([{ col: 'bhS', base: 'bhP' }]);
    const uf = joined('inl', leaky);
    assert.equal(uf.find('bhC'), uf.find('bhP'), 'union-find sees the leak');
    // and the unmodified list does not
    const ok = joined('inl', pilotPairsOf('inl'));
    assert.notEqual(ok.find('bhC'), ok.find('bhP'));
});

const PL_NS = {
    inl: { bhP: '100.000', bhC: '120.000', bhT: '121.500', bhS: '150.000', qhC: '80.000', qhS: '96.000' },
    noinl: { bhP: '100.000', bhC: '130.000', bhT: '131.000', bhS: '170.000' },
};
function plArgs(lane, ns) {
    return { lane, proc: 1, op: 'pop', n: 10000, round: 3, order: orderOf(lane, 3), ns };
}
function plTemplate(lane, ns) {
    const o = plArgs(lane, ns);
    return 'PAIR lane=' + lane + ' proc=1 op=pop n=10000 round=3 order=' + o.order.join(',') + ' ' +
        pilotPairsOf(lane).map((p) => p.name + '=' + six(ratioMicro(ns[p.col], ns[p.base]))).join(' ');
}
const scaled = (ns, cols, k) => {
    const o = { ...ns };
    for (const c of cols) { const m = milliOf(ns[c]) * k; o[c] = Math.floor(m / 1000) + '.' + String(m % 1000).padStart(3, '0'); }
    return o;
};

test('R13 pairLine is byte-equal after doubling qhC + qhS, tripling bhP (inl) and doubling bhS + bhP (noinl)', () => {
    const base = pairLine(plArgs('inl', PL_NS.inl));
    assert.equal(base, plTemplate('inl', PL_NS.inl), 'own template, inl');
    assert.equal(pairLine(plArgs('inl', scaled(PL_NS.inl, ['qhC', 'qhS'], 2))), base, 'inl: qhC + qhS doubled');
    assert.equal(pairLine(plArgs('inl', scaled(PL_NS.inl, ['bhP'], 3))), base, 'inl: bhP tripled');
    const nb = pairLine(plArgs('noinl', PL_NS.noinl));
    assert.equal(nb, plTemplate('noinl', PL_NS.noinl), 'own template, noinl');
    assert.equal(pairLine(plArgs('noinl', scaled(PL_NS.noinl, ['bhS', 'bhP'], 2))), nb, 'noinl: bhS + bhP doubled');
    // teeth: scaling ONE column of a printed pair does change the line
    assert.notEqual(pairLine(plArgs('inl', scaled(PL_NS.inl, ['qhS'], 2))), base);
    assert.notEqual(pairLine(plArgs('noinl', scaled(PL_NS.noinl, ['bhS'], 2))), nb);
    // the same line from the ratios form
    const ratios = {};
    for (const p of pilotPairsOf('inl')) ratios[p.name] = ratioMicro(PL_NS.inl[p.col], PL_NS.inl[p.base]) / 1e6;
    assert.equal(pairLine({ lane: 'inl', proc: 1, op: 'pop', n: 10000, round: 3, order: orderOf('inl', 3), ratios }), base);
});

test('R13 a PAIR line holds no ns token; pairLine throws on qhC/bhC and bhC/bhP and on both / neither of ns and ratios', () => {
    for (const lane of LANES) {
        const line = pairLine(plArgs(lane, PL_NS[lane]));
        assert.equal(NS_TOKEN.test(line), false, line);
    }
    // teeth for the token test: a RAW line does match it
    assert.equal(NS_TOKEN.test(rawLine({ lane: 'inl', proc: 0, op: 'push', n: 1000, round: 0, order: orderOf('inl', 0), ns: { bhP: '1.000', bhC: '1.000', bhT: '1.000', bhS: '1.000', qhC: '1.000', qhS: '1.000' } })), true);
    const ratiosOf = (lane) => Object.fromEntries(pilotPairsOf(lane).map((p) => [p.name, 1]));
    const call = (lane, ratios) => pairLine({ lane, proc: 0, op: 'push', n: 1000, round: 0, order: orderOf(lane, 0), ratios });
    assert.doesNotThrow(() => call('inl', ratiosOf('inl')));
    assert.throws(() => call('inl', { ...ratiosOf('inl'), 'qhC/bhC': 1 }), RangeError, 'qhC/bhC');
    assert.throws(() => call('inl', { ...ratiosOf('inl'), 'bhC/bhP': 1 }), RangeError, 'bhC/bhP added');
    assert.throws(() => call('noinl', { ...ratiosOf('noinl'), 'bhC/bhP': 1 }), RangeError, 'bhC/bhP noinl');
    const sub = ratiosOf('inl');
    delete sub['bhS/bhC'];
    sub['qhC/bhC'] = 1;
    assert.throws(() => call('inl', sub), RangeError, 'subject pair swapped in');
    const only = { lane: 'inl', proc: 0, op: 'push', n: 1000, round: 0, order: orderOf('inl', 0) };
    assert.throws(() => pairLine(only), RangeError, 'neither ns nor ratios');
    assert.throws(() => pairLine({ ...only, ns: PL_NS.inl, ratios: ratiosOf('inl') }), RangeError, 'both');
});

test('R13 parseLog throws on a RAW, a DONE and a role RI2 | RI3 CELL after PILOT_HEADER (and the header after them)', () => {
    assert.equal(PILOT_HEADER, 'PILOT: controls only, no subject ratio');
    const r = FIX.rows.find((x) => x.lane === 'noinl');
    const raw = rawLine({ lane: r.lane, proc: r.proc, op: r.op, n: r.n, round: r.round, order: orderOf(r.lane, r.round), ns: r.ns });
    const done = 'DONE mode=check raw=24/24 subject=0 void=0 code=0';
    const ri = FIX_EXP.cell.find((l) => /role=RI2 /.test(l));
    const ri3 = FIX_EXP.cell.find((l) => /role=RI3 /.test(l));
    assert.ok(raw && ri && ri3);
    for (const [name, line] of [['RAW', raw], ['DONE', done], ['CELL RI2', ri], ['CELL RI3', ri3]]) {
        assert.doesNotThrow(() => parseLog(line + '\n'), name + ' parses alone');
        assert.throws(() => parseLog(PILOT_HEADER + '\n' + line + '\n'), RangeError, name + ' after the header');
        assert.throws(() => parseLog(line + '\n' + PILOT_HEADER + '\n'), RangeError, name + ' before the header');
    }
    // a TWIN / SLOW CELL line is allowed after the header
    const twin = FIX_EXP.cell.find((l) => /role=TWIN /.test(l));
    assert.doesNotThrow(() => parseLog(PILOT_HEADER + '\n' + twin + '\n'));
    assert.equal(parseLog(PILOT_HEADER + '\n').check, false);
});

test('R13 `pilot-inl` is refused; expectedPair pilot 594, check 24, inl 0, noinl 0; expectedRaw(pilot) 0; kOf(pilot, n) throws', () => {
    assert.equal(typeof refusal(['pilot-inl'], AB_NODE), 'string');
    assert.equal(typeof refusal(['pilot-noinl'], AB_NODE), 'string');
    assert.equal(typeof refusal(['pilot', 'inl'], AB_NODE), 'string');
    assert.equal(refusal(['pilot'], AB_NODE), null);
    assert.equal(typeof refusal(['pilot'], 'v26.8.1'), 'string');
    assert.equal(expectedPair('pilot'), 594);
    assert.equal(expectedPair('check'), 24);
    assert.equal(expectedPair('inl'), 0);
    assert.equal(expectedPair('noinl'), 0);
    assert.throws(() => expectedPair('full'), RangeError);
    // by hand: one PAIR per timed (lane, process, op, n, round) of a full inl run plus a full noinl run
    assert.equal(3 * 3 * 5 * 6 + 3 * 3 * (4 * 8 + 4), 594);
    assert.equal(expectedRaw('pilot'), 0);
    for (const n of [...SWEEP, 12345]) assert.throws(() => kOf('pilot', n), RangeError, 'kOf pilot ' + n);
    assert.equal(kOf('inl', 1000), 6);
    assert.equal(kOf('noinl', 1e7), 4);
    assert.ok(MODES.includes('pilot'));
});

test('R13 doneLine refuses mode pilot at raw 0 (a pilot ends with PDONE); a check DONE line still prints', () => {
    assert.equal(expectedRaw('pilot'), 0);     // so the raw count alone would let a pilot DONE line through
    const pilotOnly = (e) => e instanceof RangeError && /pilot/.test(e.message) && /PDONE/.test(e.message);
    assert.throws(() => doneLine({ mode: 'pilot', raw: 0, subject: 0, voidCells: 0 }), pilotOnly);
    assert.throws(() => doneLine({ mode: 'pilot', raw: 0, subject: 30, voidCells: 1 }), pilotOnly);
    // positive control, by hand from the DONE grammar: mode, raw=<count>/<expected>, subject, void, code
    assert.equal(doneLine({ mode: 'check', raw: 24, subject: 0, voidCells: 0 }), 'DONE mode=check raw=24/24 subject=0 void=0 code=0');
});

// --- R14: a synthetic pilot log -----------------------------------------------------------------------
function pilotFixture(valueOf, loadSeed) {
    const loadStream = mulberry32(loadSeed);
    const rows = [], loads = [];
    for (const lane of LANES) {
        for (const n of SWEEP) {
            const K = kOf(lane, n);
            for (let proc = 0; proc < PROCESSES; proc++) {
                for (let round = 0; round < K; round++) {
                    loads.push({ lane, proc, n, round, centi: 50 + Math.floor(loadStream() * 250) });
                    for (const op of OPS) {
                        const ratios = {};
                        for (const p of pilotPairsOf(lane)) ratios[p.name] = valueOf(lane, op, n, proc, round, p);
                        rows.push({ lane, proc, op, n, round, ratios });
                    }
                }
            }
        }
    }
    return { rows, loads };
}
const baseValue = (lane, op, n, proc, round, p) => (p.role === 'TWIN' ? 1000000 : 1100000);
function pilotExpected(rows, loads) {
    const cell = [], tally = [];
    let cells = 0, failed = 0;
    for (const lane of LANES) {
        const laneCells = [];
        const pairs = pilotPairsOf(lane);
        for (const op of OPS) {
            for (const n of SWEEP) {
                const here = rows.filter((r) => r.lane === lane && r.op === op && r.n === n);
                if (!here.length) continue;
                cells++;
                const stats = {};
                for (const p of pairs) {
                    const procs = [];
                    for (let q = 0; q < PROCESSES; q++) procs.push(here.filter((r) => r.proc === q).map((r) => r.ratios[p.name]));
                    stats[p.name] = refStat(procs);
                }
                const ls = loads.filter((l) => l.lane === lane && l.n === n);
                const load1Max = !ls.length || ls.some((l) => l.centi === null)
                    ? 'unknown'
                    : (() => { const m = Math.max(...ls.map((l) => l.centi)); return Math.floor(m / 100) + '.' + String(m % 100).padStart(2, '0'); })();
                const twin = stats[pairs.find((p) => p.role === 'TWIN').name];
                let bad = false;
                for (const p of pairs) {
                    const st = stats[p.name];
                    const v = refVerdict(p.role, st, twin, []);
                    cell.push('CELL lane=' + lane + ' op=' + op + ' n=' + n + ' pair=' + p.name + ' role=' + p.role +
                        ' count=' + st.count + ' median=' + six(st.med) + ' q1=' + six(st.q1) + ' q3=' + six(st.q3) +
                        ' pm=' + st.pm.map(six).join(',') + ' eps=' + six(v.eps) + ' load1_max=' + load1Max + ' verdict=' + v.text);
                    laneCells.push({ role: p.role, text: v.text });
                    if (p.role === 'TWIN' ? v.text !== 'SAME' : v.text !== 'SLOWER') bad = true;
                }
                if (bad) failed++;
            }
        }
        for (const role of ROLES) {
            const mine = laneCells.filter((c) => c.role === role);
            if (!mine.length) continue;
            const cnt = (f) => mine.filter((c) => f(c.text)).length;
            tally.push('TALLY lane=' + lane + ' role=' + role + ' cells=' + mine.length +
                ' FASTER=' + cnt((t) => t === 'FASTER') + ' SAME=' + cnt((t) => t === 'SAME') +
                ' SLOWER=' + cnt((t) => t === 'SLOWER') + ' VOID=' + cnt((t) => t.startsWith('VOID')));
        }
    }
    const pdone = rows.length === 594 ? 'PDONE pair=594/594 cells=' + cells + ' failed=' + failed + ' code=' + (failed ? 1 : 0) : null;
    return { cell, tally, pair: rows.length, cells, failed, pdone };
}
function renderPilot(rows, loads, shown) {
    const lines = [PILOT_HEADER, provLine('mode', 'pilot')];
    for (const l of loads) lines.push(loadLine({ lane: l.lane, proc: l.proc, n: l.n, round: l.round, load1: l.centi / 100 }));
    for (const r of rows) {
        const ratios = {};
        for (const k of Object.keys(r.ratios)) ratios[k] = r.ratios[k] / ONE;
        lines.push(pairLine({ lane: r.lane, proc: r.proc, op: r.op, n: r.n, round: r.round, order: orderOf(r.lane, r.round), ratios }));
    }
    if (shown) { lines.push(...shown.cell, ...shown.tally); if (shown.pdone) lines.push(shown.pdone); }
    return lines.join('\n') + '\n';
}
const PL_BASE = pilotFixture(baseValue, 0x71107);
function recomputeAgainst(fix, exp) {
    const rc = recompute(renderPilot(fix.rows, fix.loads, exp));
    assert.deepEqual(rc.cell, exp.cell);
    assert.deepEqual(rc.tally, exp.tally);
    assert.equal(rc.pair, exp.pair);
    assert.equal(rc.cells, exp.cells);
    assert.equal(rc.failed, exp.failed);
    assert.equal(rc.pdone, exp.pdone);
    return rc;
}

test('R14 all TWIN 1.000000 and SLOW 1.100000: 75 CELL lines (45 + 30), cells 30, failed 0, code 0', () => {
    assert.equal(PL_BASE.rows.length, 594);
    const exp = pilotExpected(PL_BASE.rows, PL_BASE.loads);
    assert.equal(exp.cell.length, 75);
    assert.equal(exp.cell.filter((l) => l.startsWith('CELL lane=inl ')).length, 45);
    assert.equal(exp.cell.filter((l) => l.startsWith('CELL lane=noinl ')).length, 30);
    assert.ok(exp.cell.every((l) => /role=(TWIN|SLOW) /.test(l)));
    assert.equal(exp.cells, 30);
    assert.equal(exp.failed, 0);
    const text = renderPilot(PL_BASE.rows, PL_BASE.loads, exp);
    const rc = recomputeAgainst(PL_BASE, exp);
    assert.equal(rc.cell.length, 75);
    assert.equal(rc.cells, 30);
    assert.equal(rc.failed, 0);
    assert.equal(rc.pdone, 'PDONE pair=594/594 cells=30 failed=0 code=0');
    const p = parseLog(text);
    assert.equal(p.pair.length, 594);
    assert.equal(p.pdone.length, 1);
    assert.deepEqual(p.pdone[0], { pair: 594, cells: 30, failed: 0, code: 0 });
    assert.equal(runCode({ completed: true, voidCells: rc.failed }), 0);
});

test('R14 one qhS/qhC cell at 1.020000 -> failed 1, code 1', () => {
    const fix = pilotFixture((lane, op, n, proc, round, p) => (
        p.name === 'qhS/qhC' && lane === 'inl' && op === 'push' && n === 1000 ? 1020000 : baseValue(lane, op, n, proc, round, p)), 0x71107);
    const exp = pilotExpected(fix.rows, fix.loads);
    assert.equal(exp.failed, 1);
    assert.equal(exp.pdone, 'PDONE pair=594/594 cells=30 failed=1 code=1');
    const rc = recomputeAgainst(fix, exp);
    assert.equal(rc.failed, 1);
    assert.equal(rc.cells, 30);
    assert.equal(rc.pdone, 'PDONE pair=594/594 cells=30 failed=1 code=1');
    assert.equal(parseLog(renderPilot(fix.rows, fix.loads, exp)).pdone[0].code, 1);
    assert.equal(runCode({ completed: true, voidCells: rc.failed }), 1);
});

test('R14 one TWIN cell at 1.040000 -> failed 1 (the cell counts once)', () => {
    const fix = pilotFixture((lane, op, n, proc, round, p) => (
        p.name === 'bhT/bhC' && lane === 'noinl' && op === 'chg' && n === 1e5 ? 1040000 : baseValue(lane, op, n, proc, round, p)), 0x71107);
    const exp = pilotExpected(fix.rows, fix.loads);
    assert.equal(exp.failed, 1);
    const rc = recomputeAgainst(fix, exp);
    assert.equal(rc.failed, 1);
    assert.equal(rc.cells, 30);
    assert.match(rc.pdone, /^PDONE pair=594\/594 cells=30 failed=1 code=1$/);
    assert.ok(rc.cell.some((l) => / pair=bhT\/bhC role=TWIN .* verdict=SLOWER$/.test(l) && l.includes('op=chg n=100000 ')));
});

test('R14 pdoneLine: pair must equal expectedPair(pilot); failed within cells', () => {
    assert.equal(pdoneLine({ pair: 594, cells: 30, failed: 0 }), 'PDONE pair=594/594 cells=30 failed=0 code=0');
    assert.equal(pdoneLine({ pair: 594, cells: 30, failed: 1 }), 'PDONE pair=594/594 cells=30 failed=1 code=1');
    assert.throws(() => pdoneLine({ pair: 593, cells: 30, failed: 0 }), RangeError);
    assert.throws(() => pdoneLine({ pair: 594, cells: 30, failed: 31 }), RangeError);
    assert.throws(() => pdoneLine({ pair: 594, cells: 30, failed: -1 }), RangeError);
    assert.throws(() => pdoneLine({ pair: 594, cells: 30.5, failed: 0 }), RangeError);
});

// a non-degenerate fixture: every ratio carries a small seeded offset, so order statistics are distinct
const PL_JIT = (() => {
    const j = mulberry32(0x3A11);
    return pilotFixture((lane, op, n, proc, round, p) => (p.role === 'TWIN' ? 1000000 : 1100000) + (Math.floor(j() * 9) - 4) * 1000, 0x9911);
})();

test('R14 recompute rebuilds CELL / TALLY / PDONE byte for byte on a non-degenerate pilot log', () => {
    const exp = pilotExpected(PL_JIT.rows, PL_JIT.loads);
    assert.equal(exp.cells, 30);
    assert.equal(exp.failed, 0);
    assert.equal(exp.cell.length, 75);
    const text = renderPilot(PL_JIT.rows, PL_JIT.loads, exp);
    const p = parseLog(text);                 // its own CELL / TALLY / PDONE lines print back through the formatters
    assert.deepEqual(p.cell.map((c) => c.line), exp.cell);
    assert.deepEqual(p.tally.map((t) => t.line), exp.tally);
    recomputeAgainst(PL_JIT, exp);
    // recompute reads PAIR + LOAD only: the log without its CELL / TALLY / PDONE lines rebuilds the same
    const bare = recompute(renderPilot(PL_JIT.rows, PL_JIT.loads, null));
    assert.deepEqual(bare.cell, exp.cell);
    assert.deepEqual(bare.tally, exp.tally);
    assert.equal(bare.pdone, exp.pdone);
    // a PAIR printed twice and a LOAD printed twice throw
    const lines = text.split('\n');
    assert.throws(() => recompute(text + lines.find((l) => l.startsWith('PAIR ')) + '\n'), RangeError);
    assert.throws(() => recompute(text + lines.find((l) => l.startsWith('LOAD ')) + '\n'), RangeError);
});

test('R14 must-fail: one PAIR digit that moves a printed order statistic -> a recomputed CELL line differs', () => {
    const exp = pilotExpected(PL_JIT.rows, PL_JIT.loads);
    let found = null;
    for (let ri = 0; ri < PL_JIT.rows.length && !found; ri++) {
        const row = PL_JIT.rows[ri];
        if (row.lane !== 'inl' || row.op !== 'push' || row.n !== 1000) continue;
        for (const name of Object.keys(row.ratios)) {
            for (const alt of flipDigits(six(row.ratios[name]))) {
                const rows = structuredClone(PL_JIT.rows);
                rows[ri].ratios[name] = Math.round(Number(alt) * ONE);
                const e2 = pilotExpected(rows, PL_JIT.loads);
                if (JSON.stringify(e2.cell) !== JSON.stringify(exp.cell)) { found = { rows, e2 }; break; }
            }
            if (found) break;
        }
    }
    assert.ok(found, 'a PAIR digit flip that moves a printed statistic exists');
    const stale = renderPilot(found.rows, PL_JIT.loads, exp);       // PAIR flipped, CELL lines left as they were
    const rc = recompute(stale);
    assert.notDeepEqual(rc.cell, exp.cell, 'recompute sees the flipped digit');
    assert.deepEqual(rc.cell, found.e2.cell);
    assert.deepEqual(rc.tally, found.e2.tally);
    assert.notDeepEqual(parseLog(stale).cell.map((c) => c.line), rc.cell);
});

// --- R15: the cached `check` spawn ---------------------------------------------------------------------
test('R15 `check` prints 24 RAW + 24 PAIR lines, each PAIR right after its RAW, no ns token on a PAIR line', { skip: SPAWN_SKIP, timeout: 2 * SPAWN_TIMEOUT }, () => {
    const c = runCheck('clean');
    assert.equal(c.r.status, 0, tail(c.r));
    const lines = c.out.split('\n');
    const rawAt = lines.map((l, i) => (l.startsWith('RAW ') ? i : -1)).filter((i) => i >= 0);
    const pairLines = lines.filter((l) => l.startsWith('PAIR '));
    assert.equal(rawAt.length, expectedRaw('check'));
    assert.equal(pairLines.length, 24);
    assert.equal(pairLines.length, expectedPair('check'));
    for (const i of rawAt) assert.ok(lines[i + 1] && lines[i + 1].startsWith('PAIR '), 'PAIR after RAW line ' + (i + 1));
    for (const l of pairLines) assert.equal(NS_TOKEN.test(l), false, l);
    assert.equal(NS_TOKEN.test(lines[rawAt[0]]), true, 'the token test sees a RAW line');
    const p = parseLog(c.out);
    assert.equal(p.pair.length, 24);
    for (let i = 0; i < 24; i++) {
        const r = p.raw[i], q = p.pair[i];
        for (const k of ['lane', 'proc', 'op', 'n', 'round']) assert.equal(q[k], r[k], 'field ' + k + ' of pair ' + i);
        assert.deepEqual(q.order, r.order);
        assert.deepEqual(Object.keys(q.ratios), pilotPairsOf(r.lane).map((x) => x.name), 'only pilot pairs, in order');
        for (const name of Object.keys(q.ratios)) {
            const [col, base] = name.split('/');
            assert.equal(mic(q.ratios[name]), ratioMicro(r.ns[col], r.ns[base]), 'pair ' + i + ' ' + name);
        }
    }
});

// --- R10 (closes the C = 4, 6 gap): precedence balance -----------------------------------------------
function precedenceCounts(orderOfRound, C, start) {
    const before = Array.from({ length: C }, () => new Array(C).fill(0));   // before[a][b] = rounds with a ahead of b
    for (let r = start; r < start + C; r++) {
        const o = orderOfRound(r);
        for (let p = 0; p < C; p++) for (let q = p + 1; q < C; q++) before[o[p]][o[q]]++;
    }
    return before;
}
const balanced = (before, C) => {
    for (let a = 0; a < C; a++) for (let b = 0; b < C; b++) if (a !== b && before[a][b] !== C / 2) return false;
    return true;
};

test('R10 precedence balance: over an aligned block of C rounds every column is ahead of every other in C / 2 rounds; a plain rotation is not', () => {
    const rotation = (r, C) => Array.from({ length: C }, (_, p) => (p + r) % C);
    for (const C of [4, 6]) {
        for (const start of [0, C, 5 * C]) {
            const b = precedenceCounts((r) => columnOrder(r, C), C, start);
            assert.equal(balanced(b, C), true, 'C ' + C + ' block at ' + start);
        }
        // the mirror pairing (rounds 2k, 2k + 1 read backwards) from the same section
        for (let k = 0; k < 6; k++) assert.deepEqual(columnOrder(2 * k + 1, C), columnOrder(2 * k, C).slice().reverse(), 'mirror C ' + C + ' k ' + k);
        // must-fail: the rotation measures column a before a + 1 in C - 1 of the C rounds
        const rb = precedenceCounts((r) => rotation(r, C), C, 0);
        assert.equal(balanced(rb, C), false, 'rotation C ' + C);
        assert.equal(rb[0][1], C - 1);
        assert.notEqual(rb[0][1], C / 2);
    }
    // the C = 2 rotation is balanced too, so C = 2 is checked by the exact reference elsewhere
    assert.equal(balanced(precedenceCounts((r) => rotation(r, 2), 2, 0), 2), true);
});

test('R14 a TWIN that is not SAME fails its cell by itself: TWIN 1.040000 with SLOW 1.200000 (still SLOWER at eps 0.12) -> failed 1', () => {
    const hit = (lane, op, n) => lane === 'noinl' && op === 'chg' && n === 1e5;
    const fix = pilotFixture((lane, op, n, proc, round, p) => (
        hit(lane, op, n) ? (p.role === 'TWIN' ? 1040000 : 1200000) : baseValue(lane, op, n, proc, round, p)), 0x71107);
    const exp = pilotExpected(fix.rows, fix.loads);
    assert.equal(exp.failed, 1);
    const rc = recomputeAgainst(fix, exp);
    assert.equal(rc.failed, 1);
    assert.equal(rc.pdone, 'PDONE pair=594/594 cells=30 failed=1 code=1');
    // the SLOW pair of that cell still reads SLOWER, so ONLY the TWIN clause fails the cell
    assert.ok(rc.cell.some((l) => l.includes('lane=noinl op=chg n=100000 pair=bhS/bhP role=SLOW ') && l.endsWith('verdict=SLOWER')));
    assert.ok(rc.cell.some((l) => l.includes('lane=noinl op=chg n=100000 pair=bhT/bhC role=TWIN ') && l.endsWith('verdict=SLOWER')));
});

test('R8 the scav lane runs with allocation-site pretenuring off (LEDGER #82)', () => {
    assert.ok(execArgvOf('scav').includes('--no-allocation-site-pretenuring'), execArgvOf('scav').join(' '));
});

test('R8 the scav child without one of its four flags exits 2 (and with exactly its flags exits 0)', { skip: SPAWN_SKIP, timeout: 2 * SPAWN_TIMEOUT }, () => {
    const priv = scratch('heapab-test-scavdoor-');
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = priv;
    let st;
    try { st = stage(); } finally {
        if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    }
    try {
        const f = st.files;
        const tailArgs = [CHILD, 'check', 'scav', '0', f.P, f.C, f.T, f.S];
        const FLAGS = ['--expose-gc', '--no-concurrent-recompilation', '--min-semi-space-size=1',
            '--max-semi-space-size=1', '--no-allocation-site-pretenuring'];
        for (let drop = 1; drop < FLAGS.length; drop++) {
            const r = spawnNode([...FLAGS.filter((_, i) => i !== drop), ...tailArgs], cleanEnv());
            assert.equal(r.status, 2, 'without ' + FLAGS[drop] + '\n' + tail(r));
            assert.match(String(r.stderr), /^HeapABChild: /m, 'without ' + FLAGS[drop]);
        }
        const ok = spawnNode([...FLAGS, ...tailArgs], cleanEnv());
        assert.equal(ok.status, 0, tail(ok));
        assert.equal(parseLog(String(ok.stdout)).scav.length, 19);
    } finally { st.remove(); }
});
