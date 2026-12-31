/**
 * @zakkster/lite-logn -- the tree comparison tool (test/tools/TreeAB*.mjs): DETERMINISTIC gates A-W7 and A-W8.
 *
 * Nothing here measures speed: every ratio below is made up, and the only runs are `check`, refusals, controls, and a
 * copy of the parent whose child is a stub.
 *   verdict   the rule of a cell on synthetic ratios, and the exit code of a run
 *   log       168 RAW lines or no GATE line; the GATE line comes from the RAW lines alone, against a reference
 *             written in this file
 *   fairness  the order of the columns, one literal per kernel, the key lists against a Map
 *   mutant    the slow mutant answers like the original and does more work
 *   refusals  gate without a quiet host, a wrong sha256, a hung child: exit 2 and no RAW line
 *   main      the parent to its last line on made-up child output: exit code, GATE line, nothing left behind
 *   check     0 scavenges in the bp, bpT and bpS kernels while the boxing kernel shows some; arrayBuffers come back
 * Rows that spawn the tool need node v26.8.2 and skip with that reason elsewhere.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as S from './tools/TreeABStat.mjs';
import {
    INSERTIONS, MUTANT_REGION_SHA256, bodyOf, childEnv, mutate, readLibrary, regionOf, runNode, sha256Hex, stage,
} from './tools/TreeAB.mjs';
import {
    Keys, batchesOf, bindBuilds, childRefusal, execArgvOf, risingLists, sameContents, tablesOf, touch, wearInto,
} from './tools/TreeABChild.mjs';
import { walk } from './tools/BPlusTreeWalk.mjs';

const TOOL = fileURLToPath(new URL('./tools/TreeAB.mjs', import.meta.url));
const CHILD = fileURLToPath(new URL('./tools/TreeABChild.mjs', import.meta.url));
const LIBRARY = fileURLToPath(new URL('../LogN.js', import.meta.url));
const SRC = readFileSync(LIBRARY, 'utf8');
const SHA = sha256Hex(readFileSync(LIBRARY));
const SPAWN = { skip: process.version === 'v26.8.2' ? false : 'the tool runs on node v26.8.2 only, this is ' +
    process.version };

const SCRATCH = [];
after(() => { for (const d of SCRATCH) rmSync(d, { recursive: true, force: true }); });
function scratch() {
    const d = mkdtempSync(join(tmpdir(), 'treeab-test-'));
    SCRATCH.push(d);
    return d;
}
// The tool as a process of its own, with its own temp dir; QUIET_LOCK_HOST only when a row sets it.
function runTool(args, extra, tool = TOOL) {
    const env = childEnv(process.env), tmp = scratch();
    delete env.QUIET_LOCK_HOST;
    const r = spawnSync(process.execPath, [tool, ...args], {
        encoding: 'utf8', timeout: 300000, killSignal: 'SIGKILL', maxBuffer: 64 << 20,
            env: { ...env, TMPDIR: tmp, ...extra },
    });
    assert.equal(r.error, undefined, String(r.error));
    return { code: r.status, out: r.stdout, err: r.stderr, tmp, left: readdirSync(tmp) };
}

// --- verdict --------------------------------------------------------------------------------------------

const SLOW = [2, 2, 2];

test('A-W7 the cell rule on synthetic ratios, bar 0.80', () => {
    assert.equal(S.cellVerdict([0.70, 0.71, 0.72], 0.05, SLOW, 0.80), 'CLEAR');
    assert.equal(S.cellVerdict([0.70, 0.71, 0.72], 0.12, SLOW, 0.80), 'OPEN');
    assert.equal(S.cellVerdict([0.90, 0.91, 0.92], 0.05, SLOW, 0.80), 'MISS');
    assert.equal(S.cellVerdict([0.70, 0.71, 0.72], 0.21, SLOW, 0.80), 'VOID');
    assert.equal(S.cellVerdict([0.90, 0.91, 0.92], 0.21, SLOW, 0.80), 'VOID');
    assert.equal(S.cellVerdict([0.70, 0.71, 0.72], 0.05, [2, 2, 1.25], 0.80), 'VOID');
    assert.deepEqual({ ...S.BARS }, { WRITES: 0.80, HALF: 0.90 });
});

test('A-W7 the edges: each limit counts on its own side, and one process is enough to lose a verdict', () => {
    assert.equal(S.cellVerdict([0.8, 0.1, 0.1], 0, SLOW, 0.80), 'CLEAR');           // max(r)(1 + e) = bar
    assert.equal(S.cellVerdict([0.800001, 0.1, 0.1], 0, SLOW, 0.80), 'OPEN');
    assert.equal(S.cellVerdict([0.800001, 0.9, 0.9], 0, SLOW, 0.80), 'MISS');
    assert.equal(S.cellVerdict([0.8, 0.9, 0.9], 0, SLOW, 0.80), 'OPEN');            // min(r)(1 - e) = bar
    assert.equal(S.cellVerdict([1, 1, 1], 0.2, SLOW, 0.80), 'OPEN');                // e = 0.20 is not void
    assert.equal(S.cellVerdict([0.5, 0.5, 0.5], 0.200001, SLOW, 0.80), 'VOID');
    assert.equal(S.cellVerdict([0.5, 0.5, 0.5], 0, [1.250001, 9, 9], 0.80), 'CLEAR');
    assert.equal(S.cellVerdict([0.5, 0.5, 0.5], 0, [9, 1.25, 9], 0.80), 'VOID');
    assert.equal(S.twinError([1.01, 0.96, 1], [1.02, 1.03, 1]), 0.04);              // below 1 counts like above 1
    assert.equal(S.twinError([1, 1, 1], [1, 1, 1.07]), 0.07);
    for (const bad of [[], [0.7, 0.7], [0.7, 0.7, NaN], [0.7, 0.7, null], [0.7, 0.7, 0], [0.7, 0.7, '0.7']]) {
        assert.throws(() => S.cellVerdict(bad, 0, SLOW, 0.80), RangeError);
        assert.throws(() => S.cellVerdict([0.7, 0.7, 0.7], 0, bad, 0.80), RangeError);
    }
    for (const e of [NaN, null, undefined, -0.1]) assert.throws(() => S.cellVerdict([1, 1, 1], e, SLOW, 0.80),
        RangeError);
});

test('A-W7 the exit code: any MISS is 1, 16 CLEAR is 0, everything else is 2', () => {
    const run = (...some) => S.runVerdict([...some, ...Array(16 - some.length).fill('CLEAR')]);
    assert.deepEqual(run(), { verdict: 'CLEAR', clear: 16, miss: 0, open: 0, void: 0, code: 0 });
    assert.deepEqual(run('MISS', 'VOID'), { verdict: 'MISS', clear: 14, miss: 1, open: 0, void: 1, code: 1 });
    assert.equal(run('OPEN').code, 2);
    assert.equal(run('VOID').code, 2);
    assert.equal(run('MISS', 'OPEN').code, 1);
    assert.throws(() => S.runVerdict(Array(15).fill('CLEAR')), RangeError);
    assert.throws(() => S.runVerdict(Array(16).fill('SAME')), RangeError);
});

// --- log ------------------------------------------------------------------------------------------------

// A made-up run. costOf(column, load, n, proc) in ns; every round wobbles by its own factor, all columns alike, so
// each median of ratios is the ratio of the two costs.
const BASE = { bp: 100, bpT: 100, bpS: 200, tr: 200, trT: 200, sg: 250, sgT: 250, sk: 300, skT: 300, sp: 400,
    spT: 400 };
function fakeLog(kind, costOf) {
    const mode = kind === 'RAW' ? 'gate' : 'pilot', lines = kind === 'RAW' ? [] : [S.PILOT_HEADER];
    for (let proc = 0; proc < 3; proc++) {
        for (const w of S.rowsOf(mode)) {
            const ns = {};
            for (const c of S.COLUMNS) ns[c] = ((costOf ? costOf(c, w.load, w.n, proc) : BASE[c]) * (1 +
                w.round / 8)).toFixed(3);
            lines.push(S.rowLine(kind, { ...w, proc, sum: -7, vals: kind === 'RAW' ? ns : S.controlRatios(ns) }));
        }
    }
    return lines;
}
const gateOf = (lines) => S.recompute(lines.join('\n'));
const lastOf = (res) => res.lines[res.lines.length - 1];

test('A-W7 a full log has 168 RAW lines and ends in a GATE line; 167 of them end in code 2 without one', () => {
    const lines = fakeLog('RAW');
    assert.equal(lines.length, 168);
    assert.equal(S.expectedRows('gate'), 168);
    const res = gateOf(lines);
    assert.equal(lastOf(res), 'GATE verdict=CLEAR clear=16 miss=0 open=0 void=0 code=0');
    assert.equal(res.code, 0);
    assert.equal(res.lines.filter((l) => l.startsWith('CELL ')).length, 16);
    assert.equal(res.lines.filter((l) => l.startsWith('RISE ')).length, 8);
    for (const drop of [0, 1, 84, 167]) {
        const cut = gateOf(lines.filter((_, i) => i !== drop));
        assert.deepEqual([cut.complete, cut.code, cut.lines.length], [false, 2, 0], 'without line ' + drop);
    }
    assert.equal(gateOf([...lines, lines[167]]).code, 2, 'one line twice');
    const swapped = lines.slice();
    [swapped[3], swapped[4]] = [swapped[4], swapped[3]];
    assert.equal(gateOf(swapped).complete, false, 'two lines swapped');
});

test('A-W7 the GATE line follows the RAW lines: one slower rival, one noisy twin, one weak mutant, and a rising fill',
    () => {
    const with1 = (col, factor, load, n, proc) => gateOf(fakeLog('RAW', (c, l, m, p) =>
        BASE[c] * (c === col && l === load && m === n && (proc === undefined || p === proc) ? factor : 1)));
    // bp / tr is 0.50. Treap and its twin at 0.6 of their time: 0.833, a MISS on writes, CLEAR below 0.90.
    const fast = (load) => gateOf(fakeLog('RAW', (c, l, n) => BASE[c] * (/^tr/.test(c) && l === load && n === 1000000
        ? 0.6 : 1)));
    assert.equal(lastOf(fast('WRITES')), 'GATE verdict=MISS clear=15 miss=1 open=0 void=0 code=1');
    assert.equal(lastOf(fast('HALF')), 'GATE verdict=CLEAR clear=16 miss=0 open=0 void=0 code=0');
    assert.equal(lastOf(fast('RISING')), 'GATE verdict=CLEAR clear=16 miss=0 open=0 void=0 code=0');
    // a rival's twin voids its own cell; bp's twin and the mutant void the four cells of that load and size
    assert.equal(lastOf(with1('skT', 1.3, 'HALF', 100000, 1)),
        'GATE verdict=VOID clear=15 miss=0 open=0 void=1 code=2');
    assert.equal(lastOf(with1('bpT', 0.7, 'HALF', 100000, 2)),
        'GATE verdict=VOID clear=12 miss=0 open=0 void=4 code=2');
    assert.equal(lastOf(with1('bpS', 0.6, 'WRITES', 100000, 0)),
        'GATE verdict=VOID clear=12 miss=0 open=0 void=4 code=2');
    assert.match(fast('WRITES').lines[4], new RegExp('^CELL load=WRITES n=1000000 rival=tr bar=0\\.80 ' +
        'r=0\\.833333,0\\.833333,0\\.833333 twin_bp=1\\.000000,1\\.000000,1\\.000000 .* e=0\\.000000 verdict=MISS$'));
});

test('A-W7 the medians: recompute equals a reference on uneven rounds', () => {
    let seed = 11;
    const next = () => { seed = (Math.imul(seed, 48271) >>> 0) % 2147483647; return seed / 2147483647; };
    const costs = new Map(), lines = [];
    for (let proc = 0; proc < 3; proc++) {
        for (const w of S.rowsOf('gate')) {
            const vals = {};
            for (const c of S.COLUMNS) vals[c] = (BASE[c] * (0.9 + 0.2 * next())).toFixed(3);
            costs.set([proc, w.load, w.n, w.round].join(), vals);
            lines.push(S.rowLine('RAW', { ...w, proc, sum: 1, vals }));
        }
    }
    const median12 = (load, n, a, b) => [0, 1, 2].map((proc) => {
        const q = [];
        for (let round = 0; round < 12; round++) {
            const v = costs.get([proc, load, n, round].join());
            q.push(Math.round(Number(v[a]) / Number(v[b]) * 1e6));
        }
        q.sort((x, y) => x - y);
        return Math.floor((q[5] + q[6] + 1) / 2) / 1e6;
    });
    const cells = gateOf(lines).lines.filter((l) => l.startsWith('CELL '));
    let i = 0;
    for (const load of ['WRITES', 'HALF']) for (const n of [100000, 1000000]) for (const x of ['tr', 'sg', 'sk',
        'sp']) {
        const got = Object.fromEntries(cells[i++].split(' ').slice(1).map((t) => t.split('=')));
        const want = median12(load, n, 'bp', x), t1 = median12(load, n, 'bpT', 'bp'),
            t2 = median12(load, n, x + 'T', x);
        const e = Math.max(...t1.concat(t2).map((v) => Math.abs(v - 1)));
        assert.deepEqual([got.load, Number(got.n), got.rival], [load, n, x]);
        assert.deepEqual(got.r.split(',').map(Number), want);
        assert.deepEqual(got.slow.split(',').map(Number), median12(load, n, 'bpS', 'bp'));
        assert.equal(got.e, e.toFixed(6));
        const bar = load === 'WRITES' ? 0.8 : 0.9;
        const verdict = e > 0.2 ? 'VOID' : Math.max(...want) * (1 + e) <= bar ? 'CLEAR'
            : Math.min(...want) * (1 - e) > bar ? 'MISS' : 'OPEN';
        assert.equal(got.verdict, verdict);
    }
    assert.equal(i, 16);
});

test('a saved log is audited from its RAW lines: a changed CELL, GATE or RAW line shows', () => {
    const raw = fakeLog('RAW'), whole = ['PROV mode=gate', ...raw, ...gateOf(raw).lines];
    const audit = (lines) => S.auditLog(lines.join('\n'));
    assert.equal(audit(whole), null);
    const edit = (i, from, to) => audit(whole.map((l, k) => { assert.ok(k !== i || l.includes(from)); return k === i
        ? l.replace(from, to) : l; }));
    assert.match(edit(whole.length - 1, 'clear=16', 'clear=15'), /^result line #24/);
    assert.match(edit(169, 'verdict=CLEAR', 'verdict=MISS'), /^result line #0/);
    assert.match(edit(whole.length - 1, 'GATE', 'NOTE'), /^result line #24 is "undefined"/);
    assert.notEqual(audit([...whole, 'BUSY at=x count=0 detail=none']), null, 'a line after the GATE line');
    const slower = raw.map((l) => (/load=WRITES n=100000 .*/.test(l) ? l.replace(' bp=1', ' bp=9') : l));
    assert.notEqual(audit([...slower, ...whole.slice(169)]), null, 'RAW lines that do not give the CELL lines');
    assert.throws(() => audit([raw[0].replace(' sum=', '  sum=')]), /line 1/);
    assert.throws(() => audit([raw[0].replace('order=bp,', 'order=tr,')]), /one form/);
});

test('a pilot log holds no rival ratio: its pairs never join bp to a rival, and a RAW line in it is refused', () => {
    const group = Object.fromEntries(S.COLUMNS.map((c) => [c, c]));
    for (const pair of S.CONTROLS) {
        const [a, b] = pair.split('/').map((c) => group[c]);
        for (const c of S.COLUMNS) if (group[c] === a) group[c] = b;
    }
    for (const x of S.RIVALS) assert.notEqual(group.bp, group[x], x);
    const pairs = fakeLog('PAIR'), res = gateOf(pairs);
    assert.equal(lastOf(res), 'PDONE rows=168/168 cells=16 void=0 code=0');
    assert.ok(res.lines.slice(0, 16).every((l) => /^CTRL .* verdict=HELD$/.test(l) && !/ r=/.test(l)));
    assert.equal(gateOf(pairs.slice(0, -1)).code, 2);
    assert.throws(() => gateOf([...pairs, fakeLog('RAW')[0]]), RangeError);
    const row = { proc: 0, load: 'HALF', n: 1000, round: 0, sum: 1 };
    assert.throws(() => S.rowLine('PAIR', { ...row, vals: { ...Object.fromEntries(S.CONTROLS.map((p) => [p, 1])),
        'bp/tr': 1 } }), RangeError);
    const weak = gateOf(fakeLog('PAIR', (c) => (c === 'bpS' ? 120 : BASE[c])));
    assert.deepEqual([lastOf(weak), weak.code], ['PDONE rows=168/168 cells=16 void=16 code=2', 2]);
});

test('a child that leaves out, repeats or adds a line is not complete', () => {
    const rows = S.rowsOf('gate').map((w) => ({ ...w, proc: 1, sum: 5,
        vals: Object.fromEntries(S.COLUMNS.map((c) => [c, '10.000'])) }));
    const lines = rows.flatMap((o) => [S.hostLine({ ...o, load1: 1.5 }), S.rowLine('RAW', o)]);
    const kept = S.retainLine('run', 1, 1000, 1000), owes = (l) => S.childOwes('gate', 'run', 1, l.join('\n'));
    assert.equal(owes([...lines, kept]), null);
    assert.match(owes(lines), /RETAIN/);
    assert.match(owes([...lines.slice(0, -1), kept]), /needs 56 rows, got 55/);
    assert.match(owes([...lines.slice(1), kept]), /HOST/);
    assert.match(owes([...lines, 'hello', kept]), /not its own: hello/);
    assert.match(owes([...lines, 'GATE verdict=CLEAR clear=16 miss=0 open=0 void=0 code=0', kept]), /not its own/);
    assert.match(S.childOwes('gate', 'run', 0, [...lines, kept].join('\n')), /RETAIN/);
    const scav = (read, teeth = 16) => S.childOwes('check', 'scav', 0, [
        ...S.SCAV_KERNELS.map((k, i) => S.scavLine(k, S.SCAV_OPS, i === 2 ? read : 0)),
            S.scavLine(S.TEETH, S.SCAV_OPS, teeth),
        S.retainLine('scav', 0, 0, 0)].join('\n'));
    assert.equal(scav(0), null);
    assert.match(scav(1), /bpS\.WRITES read 1/);
    assert.match(scav(0, 0), /teeth read 0/);
});

test('A-W8 arrayBuffers may grow by 1 MiB and not by a byte more; what is no byte count fails', () => {
    assert.equal(S.retainOk(500, 500 + 1048576), true);
    assert.equal(S.retainOk(500, 500 + 1048577), false);
    assert.equal(S.retainOk(500, 0), true);
    for (const bad of [NaN, null, undefined, -1, 0.5]) assert.equal(S.retainOk(0, bad), false);
    const grown = S.retainLine('run', 0, 0, 1048577);
    const steps = S.rowsOf('check').map((w) => S.rowLine('STEP', { ...w, proc: 0, sum: 1 }));
    assert.match(S.childOwes('check', 'run', 0, [...steps, grown].join('\n')), /retained array buffers/);
});

// --- fairness -------------------------------------------------------------------------------------------

test('every column holds every place of the order once in 12 rounds, and is ahead of every other in half of them',
    () => {
    const at = {}, ahead = {};
    for (let round = 0; round < 12; round++) {
        const order = S.orderOf(round);
        assert.deepEqual(order.slice().sort(), [...S.COLUMNS, '-'].sort());
        order.forEach((c, p) => {
            (at[c] = at[c] || new Set()).add(p);
            for (const d of order.slice(p + 1)) ahead[c + '<' + d] = (ahead[c + '<' + d] || 0) + 1;
        });
    }
    for (const c of S.COLUMNS) assert.equal(at[c].size, 12, c);
    for (const c of S.COLUMNS) for (const d of S.COLUMNS) if (c !== d) assert.equal(ahead[c + '<' + d], 6, c +
        ' before ' + d);
});

const staged = stage(SRC);
SCRATCH.push(staged.dir);
const [A, T, SLOWMOD] = await Promise.all(['A', 'T', 'S'].map((b) => import(pathToFileURL(staged.files[b]).href)));
bindBuilds(A, T, SLOWMOD);
const { make, kernels } = tablesOf();

test('33 kernels, one literal per column and load; the 11 of a load differ in their name only', () => {
    const all = S.LOADS.flatMap((load) => kernels[load]);
    assert.equal(new Set(all).size, 33);
    for (const load of S.LOADS) {
        assert.deepEqual(kernels[load].map((f) => f.name), S.COLUMNS.map((c) => load.toLowerCase() + '_' + c));
        assert.equal(new Set(kernels[load].map((f) => f.toString().replace(f.name, 'kernel'))).size, 1, load);
    }
    const text = readFileSync(CHILD, 'utf8');
    for (const f of all) assert.equal(text.split('function ' + f.name + '(').length, 2, f.name);
});

test('each column is the class and the build it says', () => {
    const want = { bp: [A, 'BPlusTree'], bpT: [T, 'BPlusTree'], bpS: [SLOWMOD, 'BPlusTree'], tr: [A, 'Treap'],
        trT: [T, 'Treap'],
        sg: [A, 'Scapegoat'], sgT: [T, 'Scapegoat'], sk: [A, 'SkipList'], skT: [T, 'SkipList'], sp: [A, 'SplayTree'],
            spT: [T, 'SplayTree'] };
    S.COLUMNS.forEach((c, i) => assert.equal(make[i](8).constructor, want[c][0][want[c][1]], c));
    assert.throws(() => bindBuilds(A, T, SLOWMOD), /already bound/);
});

// Source pins: no checksum and no line of a log shows these faults. Without gc() a column pays for the garbage of the
// one before it; with another tree, kernel or name a time is booked to the wrong column; a clock around some of the
// calls, cold code in the first rounds, or code that V8 drops between two loads, gives ratios of something else than
// the documented load.
test('the measured round and the warm-up are written as documented', () => {
    const text = readFileSync(CHILD, 'utf8');
    for (const lines of [
        ['        const t = treeOf(ci);', '        globalThis.gc();',
            '        const sum = play(KERNELS[load][ci], t, L);',
            '        ns[COLUMNS[ci]] = nsPerOp(EL[0], L.ops);'],
        ['    const m = L.call, calls = L.calls;', '    let sum = 0;', '    const t0 = process.hrtime.bigint();',
            '    for (let c = 0; c < calls; c++) sum = fold(sum, kernel(t, L, c * m, m));',
            '    EL[0] = process.hrtime.bigint() - t0;', '    return sum;'],
        ['const WARM_N = 10000;', 'const WARM_ROUNDS = 3;'],
        ['    const warm = (load, n, round, L, treeOf) => { runRound(load, n, round, L, treeOf); };',
            "    const warmRounds = mode === 'check' ? 1 : WARM_ROUNDS;",
            '    runGated(WARM_N, 7000 + proc, proc, () => warmRounds, warm);',
            '    runRising(WARM_N, warmRounds, warm);'],
        ['    for (let ci = 0; ci < MK.length; ci++) HELD.push(MK[ci](8).set(0.5, 1));',
            '    HELD.push(new Lists(0, 0, 0));'],
    ]) assert.equal(text.split('\n' + lines.join('\n') + '\n').length, 2, lines.join('\n'));
});

// Plays a list on a Map in the documented order and returns the checksum by the documented formula.
function mapSum(map, load, L) {
    let sum = 0;
    for (let c = 0; c < L.calls; c++) {
        let s = 0;
        const from = c * L.call, to = from + L.call;
        if (load === 'WRITES') {
            let hit = 0;
            for (let i = from; i < to; i++) { assert.ok(!map.has(L.aK[i])); map.set(L.aK[i], L.aV[i]); }
            for (let i = from; i < to; i++) if (map.delete(L.dK[i])) hit++;
            s = (Math.imul(hit, 31) + map.size) | 0;
        } else {
            for (let i = from; i < to; i++) {
                assert.ok(map.has(L.gK[2 * i]));
                s = (Math.imul(s, 31) + map.get(L.gK[2 * i])) | 0;
                assert.ok(!map.has(L.aK[i]));
                map.set(L.aK[i], L.aV[i]);
                assert.ok(map.has(L.gK[2 * i + 1]));
                s = (Math.imul(s, 31) + map.get(L.gK[2 * i + 1])) | 0;
                assert.ok(map.delete(L.dK[i]));
                s = (s + 1) | 0;
            }
        }
        sum = (Math.imul(sum, 31) + s) | 0;
    }
    return sum;
}

test('the key lists: fractional keys, never repeated; every column and a Map give the predicted checksum', () => {
    const n = 2000, m = n / 20, keys = new Keys(n, m, 42), fill = keys.fill(), wear = keys.wear();
    const w = keys.writes(3, m), h = keys.half(4, 50), rise = risingLists(n), map = new Map(), seen = new Set();
    for (let i = 0; i < n; i++) map.set(fill.aK[i], fill.aV[i]);
    for (let i = 0; i < n; i++) { assert.ok(map.delete(wear.dK[i])); map.set(wear.aK[i], wear.aV[i]); }
    assert.equal(map.size, n);
    for (const L of [fill, wear, w, h]) for (const k of L.aK) { assert.ok(k % 1 !== 0 && !seen.has(k)); seen.add(k); }
    assert.ok([...seen].filter((k) => k > 2 ** 31).length > seen.size / 3);
    assert.deepEqual([w.ops, h.ops, rise.ops], [600, 800, n]);
    assert.equal(mapSum(map, 'WRITES', w), w.sum);
    assert.equal(mapSum(map, 'HALF', h), h.sum);
    for (let i = 1; i < n; i++) assert.ok(rise.aK[i] > rise.aK[i - 1] && rise.aK[i] % 1 !== 0);
    const play = (f, t, L) => {
        let sum = 0;
        for (let c = 0; c < L.calls; c++) sum = (Math.imul(sum, 31) + f(t, L, c * L.call, L.call)) | 0;
        return sum;
    };
    S.COLUMNS.forEach((c, i) => {
        const t = wearInto(make[i](n + m), fill, wear);
        assert.equal(play(kernels.WRITES[i], t, w), w.sum, c);
        assert.equal(play(kernels.HALF[i], t, h), h.sum, c);
        assert.ok(sameContents(t, keys), c);
        t.delete(keys.key[5]);
        assert.ok(!sameContents(t, keys), c + ' with an entry gone');
        const r = touch(make[i](n));
        assert.equal(play(kernels.RISING[i], r, rise), rise.sum, c);
        assert.equal(r.get(rise.aK[n - 1]), n, c);
    });
    // a round of WRITES times 100,000 operations at both sizes of a gate
    for (const size of S.SIZES) assert.equal(batchesOf(size) * size / 10, 100000);
});

// --- mutant ---------------------------------------------------------------------------------------------

test('the slow mutant: five insertions, each anchor once, and every other byte unchanged', () => {
    assert.equal(INSERTIONS.length, 5);
    const mutant = mutate(SRC), start = SRC.indexOf('export class BPlusTree {'), end = SRC.indexOf('\n}\n', start);
    assert.equal(mutant.slice(0, start), SRC.slice(0, start));
    assert.ok(mutant.endsWith(SRC.slice(end)));
    assert.equal(mutant.length, SRC.length + INSERTIONS.reduce((s, x) => s + x.text.length, 0));
    assert.equal(mutant.split('this._slowWalk();').length, 4);
    for (const { anchor } of INSERTIONS) {
        const at = SRC.indexOf(anchor, start);
        assert.throws(() => mutate(SRC.slice(0, at) + SRC.slice(at + anchor.length)), /occurs 0 times/);
        assert.throws(() => mutate(SRC.slice(0, at) + anchor + SRC.slice(at)), /occurs 2 times/);
    }
});

test('the pin of the slow mutant covers the class BPlusTree and nothing else', () => {
    const pinned = (src) => sha256Hex(regionOf(mutate(src))) === MUTANT_REGION_SHA256;
    const change = (src, from, to) => { assert.ok(src.includes(from), from); return src.replace(from, () => to); };
    assert.ok(pinned(SRC));
    assert.ok(regionOf(SRC).startsWith('export class BPlusTree {\n') && regionOf(SRC).endsWith('\n}\n'));
    const treap = SRC.indexOf('export class Treap {');
    const outside = [
        SRC.slice(0, treap) + change(SRC.slice(treap), 'let t = this._root;', 'let t = this._root | 0;'),
        change(SRC, 'export class BPlusTree {', '// a comment outside the class\nexport class BPlusTree {'),
        SRC + '// a comment at the end\n',
    ];
    for (const src of outside) {
        assert.ok(pinned(src));
        const st = stage(src);
        st.remove();
        assert.throws(() => readFileSync(st.files.S), /ENOENT/);
    }
    const bumped = SRC.replace(/^export const VERSION = '[^']*';$/m, "export const VERSION = '99.0.0';");
    assert.notEqual(bumped, SRC);
    assert.ok(pinned(bumped));
    assert.equal(bodyOf(bumped), bodyOf(SRC));
    for (const [from, to] of [['while (key >= nSep', 'while (key > nSep'], ['/** Live entry', '/** Entry']]) {
        const inside = SRC.replace(regionOf(SRC), (region) => change(region, from, to));
        assert.ok(!pinned(inside), from);
        assert.throws(() => stage(inside), /class BPlusTree of the slow mutant is [0-9a-f]{64}, pinned/);
    }
    assert.throws(() => bodyOf(SRC.replace('export const VERSION', 'const VERSION')), /occurs 0 times/);
});

test('the slow mutant answers and is built like the original, and walks on every get, set and delete', () => {
    const n = 3000, keys = new Keys(n, n, 9), fill = keys.fill(), wear = keys.wear();
    const a = wearInto(new A.BPlusTree(2 * n), fill, wear), s = wearInto(new SLOWMOD.BPlusTree(2 * n), fill, wear);
    assert.deepEqual(walk(s), walk(a));
    for (const name of ['_lKey', '_lVal', '_lLen', '_lNext', '_lPrev', '_nSep', '_nChild', '_nCnt',
        '_nKeys']) assert.deepEqual(s[name], a[name], name);
    const read = { rows: 0 }, slots = new Set();
    s._nChild = new Proxy(s._nChild, { get(t, k) { read.rows++; slots.add(k); return Reflect.get(t, k); } });
    const childReads = (f) => { read.rows = 0; f(); return read.rows; };
    const h = s._height, k = keys.key[7];
    assert.ok(h >= 2);
    assert.equal(childReads(() => assert.equal(s.get(k), a.get(k))), 3 * h, 'get: one descent and two more');
    assert.equal(childReads(() => s.has(k)), h, 'control: `has` is not slowed');
    assert.equal(childReads(() => assert.equal(s.get(0.5), undefined)), 3 * h, 'get of an absent key');
    slots.clear();                            // 64 gets of one key: its own descent reads the same h slots each time
    for (let i = 0; i < 64; i++) s.get(k);
    assert.ok(slots.size > 64, 'the extra walks end in different leaves; child slots read: ' + slots.size);
    for (const bad of [NaN, Infinity, '1', undefined]) assert.throws(() => s.get(bad), /key must be a finite number/);
    assert.ok(childReads(() => s.set(k, 5)) === 3 * h && childReads(() => s.delete(0.5)) === 3 * h);
});

// --- refusals -------------------------------------------------------------------------------------------

test('A-W7 refusals: arguments, node, host', () => {
    const no = (argv, host, version) => S.refusal(argv, version || 'v26.8.2', host);
    assert.equal(no(['check']), null);
    assert.equal(no(['pilot', SHA]), null);
    assert.equal(no(['gate', SHA], 'quiet'), null);
    for (const host of [undefined, '', 'preliminary', 'QUIET']) assert.match(no(['gate', SHA], host), /quiet host/);
    for (const argv of [[], ['run'], ['check', SHA], ['pilot'], ['gate'], ['gate', SHA.slice(0, 12)],
        ['gate', SHA.toUpperCase()],
        ['gate', SHA, 'x']]) assert.equal(typeof no(argv, 'quiet'), 'string', argv.join(' '));
    assert.match(no(['check'], 'quiet', 'v26.8.1'), /needs node v26\.8\.2/);
    const args = ['gate', 'run', '0', '/a', '/b', '/c'], flags = ['--expose-gc'];
    assert.equal(childRefusal(args, 'v26.8.2', flags, {}), null);
    assert.match(childRefusal(args, 'v26.8.2', [], {}), /execArgv/);
    assert.match(childRefusal(args, 'v26.8.2', flags, { NODE_OPTIONS: '' }), /NODE_OPTIONS/);
    assert.match(childRefusal(args, 'v26.8.2', flags, { LOGN_LIB: 'x' }), /LOGN_LIB/);
    assert.match(childRefusal(['gate', 'scav', '0', '/a', '/b', '/c'], 'v26.8.2', execArgvOf('scav'), {}), /no lane/);
    assert.match(childRefusal(['gate', 'run', '3', '/a', '/b', '/c'], 'v26.8.2', flags, {}), /proc/);
    assert.deepEqual(childEnv({ A: '1', NODE_OPTIONS: 'x', LOGN_ANY: 'y' }), { A: '1' });
});

test('A-W7 gate without QUIET_LOCK_HOST, or with a wrong sha256: exit 2 and no RAW line', SPAWN, () => {
    // The sha256 is wrong everywhere, and the two calls that only the sha256 stops run on the stub child of runMain():
    // no timed run starts if one of the two refusals is broken.
    const wrong = SHA.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    for (const [args, env, why] of [
        [['gate', wrong], {}, /quiet host/],
        [['gate', wrong], { QUIET_LOCK_HOST: 'preliminary' }, /quiet host/],
    ]) {
        const r = runTool(args, env);
        assert.deepEqual([r.code, r.out, r.left], [2, '', []], args.join(' '));
        assert.match(r.err, why);
    }
    for (const [mode, rows] of [['gate', fakeLog('RAW')], ['pilot', fakeLog('PAIR')]]) {
        const r = runMain(mode, rows, undefined, wrong);
        assert.deepEqual([r.code, r.out, r.left], [2, '', []], mode);
        assert.match(r.err, /the call names/);
    }
    assert.throws(() => readLibrary(LIBRARY, wrong), /the call names/);
    assert.equal(readLibrary(LIBRARY, SHA).text, SRC);
});

test('a hung, a killed and a failing child each give a reason, and what they printed is kept', () => {
    const hung = runNode(['-e', 'console.log("RAW one"); for (;;);'], 1500);
    assert.match(hung.why, /still running after 1500 ms, killed/);
    assert.equal(hung.text, 'RAW one\n');
    assert.match(runNode(['-e', 'process.kill(process.pid, "SIGKILL")'], 60000).why, /SIGKILL/);
    assert.match(runNode(['-e', 'throw new Error("no")'], 60000).why, /^exited 1: .*no/);
    assert.deepEqual(runNode(['-e', 'console.log(1)'], 60000), { text: '1\n', why: null });
    for (const no of [undefined, null, 0, -1, NaN]) assert.throws(() => runNode(['-e', '1'], no), /needs a timeout/);
});

test('a column with a wrong answer ends the child with exit 2 and names the column', SPAWN, () => {
    const dir = scratch(), bad = join(dir, 'bad.mjs');
    const anchor = "        const lVal = this._lVal;\n        const last = len - 1;\n", text = mutate(SRC);
    assert.equal(text.split(anchor).length, 2);
    writeFileSync(bad, text.replace(anchor, '        if (this._size > 990) return false;\n' + anchor));
    const r = runNode([...execArgvOf('run'), CHILD, 'check', 'run', '0', staged.files.A, staged.files.T, bad], 120000);
    assert.match(r.why, /^exited 2: .*(wear: delete|checksum mismatch .* bpS=)/);
    assert.ok(!/^STEP/m.test(r.text));
    const late = join(dir, 'late.mjs');       // wrong only in a full `get`, which no write uses
    const ret = '        if (i < len && lKey[base + i] === key) return this._lVal[base + i];\n';
    assert.equal(text.split(ret).length, 2);
    writeFileSync(late, text.replace(ret, ret.replace('return this._lVal[base + i]', 'return this._lVal[base]')));
    const g = runNode([...execArgvOf('run'), CHILD, 'check', 'run', '0', staged.files.A, staged.files.T, late], 120000);
    assert.match(g.why, /^exited 2: .*checksum mismatch load=HALF .* got bpS=-?\d+ -> exit 2$/);
    const end = join(dir, 'end.mjs');         // right in the 50,000 gets of the warm-up, wrong when it is read back
    const tired = 'return (this._reads = (this._reads | 0) + 1) > 50000 ? 0 : ';
    writeFileSync(end, text.replace(ret, ret.replace('return ', tired)));
    const e = runNode([...execArgvOf('run'), CHILD, 'check', 'run', '0', staged.files.A, staged.files.T, end], 120000);
    assert.match(e.why, /^exited 2: .*n=10000: bpS does not hold the live keys -> exit 2$/);
});

// --- main() to its last line ----------------------------------------------------------------------------

// NOTHING IS MEASURED HERE. The parent is a copy of the tool in a temp directory laid out like the package, and the
// TreeABChild.mjs beside it is this stub: it runs no tree and reads no clock, it prints the made-up lines the row
// wrote for it. That is why these rows may set QUIET_LOCK_HOST themselves; the real child is never copied there.
const STUB = `import { chmodSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
export function execArgvOf() { return []; }
if (process.argv[1] === import.meta.filename) {
    const o = JSON.parse(readFileSync(new URL('./' + process.argv[4] + '.json', import.meta.url), 'utf8'));
    if (o.lock) chmodSync(dirname(process.argv[5]), 0o500);
    process.stdout.write(o.text);
    process.exitCode = o.code;
}
`;
// Runs the copy on the rows of a fakeLog(). `last` spoils the third child: drop(lines), its exit code, or lock.
function runMain(mode, rows, last, sha = SHA) {
    const dir = scratch(), tools = join(dir, 'test', 'tools');
    mkdirSync(tools, { recursive: true });
    writeFileSync(join(tools, 'TreeABChild.mjs'), STUB);
    for (const f of ['TreeAB.mjs', 'TreeABStat.mjs', 'HeapAB.mjs', 'HeapABStat.mjs', 'HeapABChild.mjs']) {
        copyFileSync(join(TOOL, '..', f), join(tools, f));
    }
    copyFileSync(LIBRARY, join(dir, 'LogN.js'));
    for (let proc = 0; proc < 3; proc++) {
        const o = { code: 0, lock: false, drop: (l) => l, ...(proc === 2 ? last : {}) };
        const own = rows.filter((l) => l.includes(' proc=' + proc + ' '))
            .flatMap((l) => [l.replace(/^\w+ (.*) order=.*$/, 'HOST $1 load1=1.50'), l]);
        const text = o.drop([...own, S.retainLine('run', proc, 0, 0)]).join('\n') + '\n';
        writeFileSync(join(tools, proc + '.json'), JSON.stringify({ text, code: o.code, lock: o.lock }));
    }
    return runTool([mode, sha], { QUIET_LOCK_HOST: 'quiet' }, join(tools, 'TreeAB.mjs'));
}
const endOf = (r) => r.out.trimEnd().split('\n').pop();
// Treap and its twin at 0.6 of their time in one cell, in the processes `slow` says: bp / tr is 0.833 there, not 0.50.
const treapFast = (slow) => fakeLog('RAW', (c, load, n, proc) => BASE[c] * (/^tr/.test(c) && load === 'WRITES' &&
    n === 1000000 && slow(proc) ? 0.6 : 1));

test('main: a complete gate exits with the code of its last line, 0, 1 or 2, and leaves no directory', SPAWN, () => {
    for (const [rows, line, code] of [
        [fakeLog('RAW'), 'GATE verdict=CLEAR clear=16 miss=0 open=0 void=0 code=0', 0],
        [treapFast(() => true), 'GATE verdict=MISS clear=15 miss=1 open=0 void=0 code=1', 1],
        [treapFast((proc) => proc === 1), 'GATE verdict=OPEN clear=15 miss=0 open=1 void=0 code=2', 2],
    ]) {
        const r = runMain('gate', rows);
        assert.deepEqual([endOf(r), r.code, r.err, r.left], [line, code, '', []]);
        assert.equal(S.auditLog(r.out), null);
    }
});

test('main: a child that ends early, leaves out one RAW line or exits 1 gives exit 2 and no GATE line', SPAWN, () => {
    for (const [last, why] of [
        [{ drop: (l) => l.slice(0, -1) }, /child run #2 owes exactly one RETAIN/],      // all 168 RAW lines are there
        [{ drop: (l) => l.slice(0, 40) }, /child run #2 owes exactly one RETAIN/],
        [{ drop: (l) => l.toSpliced(-2, 1) }, /child run #2 needs 56 rows, got 55/],
        [{ code: 1 }, /child run #2 exited 1/],
    ]) {
        const r = runMain('gate', fakeLog('RAW'), last);
        assert.match(r.err, why);
        assert.deepEqual([r.code, /^(?:GATE|CELL)/m.test(r.out), r.left], [2, false, []], String(why));
    }
});

test('main: a pilot prints the control ratios, no rival ratio, and exits 0', SPAWN, () => {
    const r = runMain('pilot', fakeLog('PAIR'));
    assert.deepEqual([endOf(r), r.code, r.left], ['PDONE rows=168/168 cells=16 void=0 code=0', 0, []]);
    assert.equal(S.auditLog(r.out), null);
    assert.ok(!/^(?:RAW|CELL|RISE|GATE) | r=| bp\/(?:tr|sg|sk|sp)/m.test(r.out));
});

// The stub makes the staged directory read-only, so that it cannot be emptied (root could: this row fails as root). The
// log is one with code 2: a failed removal that set the code to 0, or let node end with 1, would show.
test('main: a staged directory that cannot be removed is reported and does not change the exit code', SPAWN, () => {
    const r = runMain('gate', treapFast((proc) => proc === 1), { lock: true });
    for (const d of r.left) chmodSync(join(r.tmp, d), 0o700);
    assert.equal(r.left.length, 1);
    assert.match(r.err, /^TreeAB: \S*logn-treeab-\S+ is not removed: /);
    assert.deepEqual([endOf(r), r.code], ['GATE verdict=OPEN clear=15 miss=0 open=1 void=0 code=2', 2]);
});

// --- check ----------------------------------------------------------------------------------------------

test('A-W8 check: 0 scavenges per bp, bpT and bpS kernel, boxing shows, buffers are back, no time shown', SPAWN, () => {
    const r = runTool(['check'], { NODE_OPTIONS: '', LOGN_LIB: '/nowhere' });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.left, [], 'the staged directory is gone');
    const log = S.parseLog(r.out);
    assert.equal(r.out.split('\n')[0], S.CHECK_HEADER);
    assert.equal(log.last, 'DONE rows=12/12 code=0');
    assert.equal(S.rowsWrong(log.STEP, 'check'), null);
    assert.deepEqual(log.SCAV.map((s) => s.kernel), [...S.SCAV_KERNELS, 'teeth']);
    for (const s of log.SCAV) {
        assert.equal(s.ops, 2 ** 20);
        if (s.kernel === 'teeth') assert.ok(s.scavenges > 0, 'a box per operation must show');
        else assert.equal(s.scavenges, 0, s.kernel);
    }
    assert.deepEqual(log.RETAIN.map((k) => k.lane), ['run', 'scav']);
    for (const k of log.RETAIN) assert.ok(k.end - k.start <= 1048576, k.lane + ' grew by ' + (k.end - k.start));
    assert.ok(!/^(?:RAW|PAIR|CELL|GATE)\b/m.test(r.out));
    for (const line of r.out.split('\n')) if (!/^(?:PROV|BUSY) /.test(line)) assert.ok(!/=\d+\.\d/.test(line), line);
    assert.ok(r.out.includes('PROV sha256=' + SHA + '\n'));
});
