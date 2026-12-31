/**
 * @zakkster/lite-logn -- the three extra loads of the tree comparison (test/tools/TreeABExtra*.mjs): DETERMINISTIC.
 *
 * Nothing here measures speed: every time below is made up, and the only runs are `check`, refusals, controls, and a
 * copy of the parent whose child is a stub.
 *   log       a complete log is accepted, one that lost, repeated or changed any line is not
 *   kernels   one literal per column and loop; BATCH and CHAIN differ in what feeds the index, and look up the same
 *             keys while the mask is 0. With another mask only CHAIN follows the answers: the dependency is real
 *   lists     lookups are permutations of the live keys; the moving blocks against a plain model
 *   main      the parent to its last line on made-up child output: exit code, DONE line, nothing left behind
 *   refusals  no quiet host, a wrong sha256, a column that answers wrong: exit 2, no RAW and no DONE line
 *   check     a complete run: 0 scavenges in every BPlusTree kernel while the boxing kernel shows some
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
import * as X from './tools/TreeABExtra.mjs';
import {
    Blocks, Gets, bindBuilds, childRefusal, fillsOf, kernelName, lookups, movesOf, tablesOf,
} from './tools/TreeABExtraChild.mjs';
import { childEnv, runNode, sha256Hex, stage } from './tools/TreeAB.mjs';
import { Keys, Lists, execArgvOf, sameContents, wearInto } from './tools/TreeABChild.mjs';
import { SCAV_OPS, TEETH, retainLine, scavLine } from './tools/TreeABStat.mjs';
import { walk } from './tools/BPlusTreeWalk.mjs';

const TOOL = fileURLToPath(new URL('./tools/TreeABExtra.mjs', import.meta.url));
const CHILD = fileURLToPath(new URL('./tools/TreeABExtraChild.mjs', import.meta.url));
const LIBRARY = fileURLToPath(new URL('../LogN.js', import.meta.url));
const SRC = readFileSync(LIBRARY, 'utf8');
const SHA = sha256Hex(readFileSync(LIBRARY));
const SPAWN = { skip: process.version === 'v26.8.2' ? false : 'the tool runs on node v26.8.2 only, this is ' +
    process.version };

const SCRATCH = [];
after(() => { for (const d of SCRATCH) rmSync(d, { recursive: true, force: true }); });
function scratch() {
    const d = mkdtempSync(join(tmpdir(), 'treeabx-test-'));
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

// --- log --------------------------------------------------------------------------------------------------

// A made-up log. costOf(column, load, n, proc, round) in ns; every round wobbles by its own factor, all columns alike,
// so each median of ratios is the ratio of the two costs.
function fakeLog(mode, costOf) {
    const lines = [X.HEADERS[mode], 'PROV mode=' + mode, 'BUSY at=start count=0 detail=none'];
    for (const k of X.SCAV_KERNELS) lines.push(scavLine(k, SCAV_OPS, X.isBPlus(k) ? 0 : 16));
    lines.push(scavLine(TEETH, SCAV_OPS, 16), retainLine('scav', 0, 0, 0));
    for (let proc = 0; proc < X.processesOf(mode); proc++) {
        for (const w of X.rowsOf(mode)) {
            if (w.load === 'full' && w.round === 0) {
                lines.push(X.shapeLine({ proc, n: w.n, fill: 'up', entries: w.n, leaves: w.n / 8, height: 4 }),
                    X.shapeLine({ proc, n: w.n, fill: 'rnd', entries: w.n, leaves: w.n / 5, height: 5 }));
            }
            const o = { ...w, proc, sum: -7 }, vals = {};
            for (const c of X.COLUMNS[w.load]) vals[c] = ((costOf ? costOf(c, w.load, w.n, proc, w.round) : 100) *
                (1 + w.round / 8)).toFixed(3);
            if (mode === 'check') lines.push(X.rowLine('STEP', o));
            else lines.push(X.hostLine({ ...o, load1: 1.5 }), X.rowLine('RAW', { ...o, vals }));
        }
        lines.push(retainLine('run', proc, 1000, 1000), 'BUSY at=after-run-' + proc + ' count=0 detail=none');
    }
    if (mode === 'report') lines.push(...X.resultLines(X.parseLog(lines.join('\n'))));
    lines.push(X.doneLine(mode, lines.length));
    return lines;
}
const wrong = (lines) => X.logWrong(lines.join('\n') + '\n');

test('a complete log: 216 RAW lines, 12 trees, 23 counted kernels, 94 result lines, and DONE counts them', () => {
    const log = fakeLog('report'), parsed = X.parseLog(log.join('\n'));
    assert.equal(wrong(log), null);
    assert.deepEqual([parsed.RAW.length, parsed.HOST.length, parsed.SHAPE.length, parsed.SCAV.length], [216, 216, 12,
        23]);
    assert.equal(parsed.results.length, 44 + 50);
    assert.equal(log[log.length - 1], 'DONE lines=' + (log.length - 1) +
        ' rows=216/216 shapes=12/12 scav=23/23 code=0');
    const small = fakeLog('check');
    assert.equal(wrong(small), null);
    assert.match(small[small.length - 1], / rows=12\/12 shapes=4\/4 scav=23\/23 code=0$/);
});

test('a cut log is noticed: any one line gone, any tail gone, a line twice, two swapped, one added', () => {
    for (const mode of X.MODES) {
        const log = fakeLog(mode);
        for (let i = 0; i < log.length; i++) {
            assert.equal(typeof wrong(log.filter((_, k) => k !== i)), 'string', mode + ' without line ' + i);
        }
        for (const keep of [0, 1, 2, 40, log.length >> 1, log.length - 2, log.length - 1]) {
            assert.equal(typeof wrong(log.slice(0, keep)), 'string', mode + ' cut after ' + keep);
        }
        assert.equal(typeof wrong([...log.slice(0, 40), log[39], ...log.slice(40)]), 'string');
        assert.match(wrong([...log, 'BUSY at=x count=0 detail=none']), /does not end with a DONE line/);
        const at = log.findIndex((l) => /^(?:RAW|STEP) .*round=1 /.test(l)), done = log.length - 1;
        // the line count alone does not see these: the DONE line is made to fit
        const refit = (lines) => wrong([...lines, X.doneLine(mode, lines.length)]);
        assert.equal(refit(log.slice(0, done)), null);
        assert.match(refit(log.slice(0, done).filter((_, k) => k !== at)),
            /^(?:RAW #1 must have round 1, got 2|STEP #1 must have load chain, got full)$/);
        for (const re of [/^SHAPE /, /^SCAV /, /^RETAIN /]) {
            const k = log.findIndex((l) => re.test(l));
            assert.notEqual(refit(log.slice(0, done).filter((_, i) => i !== k)), null, String(re));
        }
        assert.match(refit([...log.slice(0, done), 'hello']), /no known kind: hello/);
    }
    const log = fakeLog('report').slice(0, -1), host = log.findIndex((l) => l.startsWith('HOST '));
    log.splice(host, 1);
    assert.match(wrong([...log, X.doneLine('report', log.length)]), /HOST/);
});

test('the results follow the RAW lines, and a changed line shows', () => {
    const cost = { 'bp.BATCH': 50, 'bp.CHAIN': 80, 'tr.CHAIN': 160, rnd: 125, bp: 90, sk: 360 };
    // 1,000,000 costs three times as much, so a median over both sizes shows. sg.CHAIN is four times slower in 5 of its
    // 12 rounds: the median of the ratios does not see that, a ratio of two medians would.
    const log = fakeLog('report', (c, load, n, proc, round) => (cost[c] || 100) * (n === 1000000 ? 3 : 1) *
        (c === 'rnd' && proc === 2 ? 2 : 1) * (c === 'sg.CHAIN' && round < 5 ? 4 : 1));
    assert.equal(wrong(log), null);
    for (const want of [
        'RATIO load=chain n=100000 pair=bp.CHAIN/bp.BATCH r=1.600000,1.600000,1.600000',
        'RATIO load=chain n=1000000 pair=bp.CHAIN/tr.CHAIN r=0.500000,0.500000,0.500000',
        'RATIO load=full n=1000000 pair=rnd/up r=1.250000,1.250000,2.500000',
        'RATIO load=window n=100000 pair=bp/sk r=0.250000,0.250000,0.250000',
        'RATIO load=chain n=100000 pair=bp.CHAIN/sg.CHAIN r=0.800000,0.800000,0.800000',
        'TIME load=chain n=1000000 col=bp.CHAIN ns=405.000,405.000,405.000',
        // 12 rounds from 1 to 2.375 times the cost: the median is 1.6875 times
        'TIME load=chain n=100000 col=bp.CHAIN ns=135.000,135.000,135.000',
        'TIME load=full n=100000 col=rndT ns=168.750,168.750,168.750 per_leaf=5.000,5.000,5.000 height=5,5,5',
    ]) assert.equal(log.filter((l) => l === want).length, 1, want);
    const edit = (re, from, to) => wrong(log.map((l) => (re.test(l) && l.includes(from) ? l.replace(from, to) : l)));
    assert.match(edit(/^RATIO load=full n=100000 pair=rnd\/up /, '1.250000', '1.240000'), /^result line #/);
    assert.match(edit(/^RAW proc=0 load=chain n=100000 /, ' bp.CHAIN=', ' bp.CHAIN=9'), /^result line #/);
    assert.throws(() => edit(/^RAW proc=0 load=chain n=100000 round=0 /, 'order=bp.BATCH,bp.CHAIN',
        'order=bp.CHAIN,bp.BATCH'), /line \d+: the RAW line is not in its one form/);
    assert.throws(() => edit(/^SHAPE .*fill=up/, 'per_leaf=8.000', 'per_leaf=9.000'), /one form/);
    const text = log.join('\n');
    assert.ok(!/verdict=|\bwins?\b|\bPASS|\bFAIL|CLEAR|MISS/i.test(text.split('\n').slice(1).join('\n')));
});

test('the garbage count: a BPlusTree kernel at 1 is refused, a rival is not, a pair must be even', () => {
    const list = (edit) => X.SCAV_KERNELS.concat(TEETH).map((kernel) => ({ kernel, ops: SCAV_OPS,
        scavenges: kernel in edit ? edit[kernel] : kernel === TEETH ? 16 : 0 }));
    assert.equal(X.scavWrong(list({})), null);
    const bp = X.SCAV_KERNELS.filter(X.isBPlus);
    assert.deepEqual(bp, ['chain.bp.BATCH', 'chain.bp.CHAIN', 'chain.bpT.BATCH', 'chain.bpT.CHAIN', 'full.up',
        'full.upT', 'full.rnd', 'full.rndT', 'window.bp', 'window.bpT']);
    for (const k of bp) assert.match(X.scavWrong(list({ [k]: 1 })), /read 1 \(limit 0\)/, k);
    assert.equal(X.scavWrong(list({ 'window.tr': 16, 'chain.sp.BATCH': 16, 'chain.sp.CHAIN': 16 })), null);
    assert.match(X.scavWrong(list({ 'chain.sp.CHAIN': 16 })), /the pair compares boxing/);
    assert.match(X.scavWrong(list({ [TEETH]: 0 })), /teeth read 0/);
    assert.match(X.scavWrong(list({}).slice(1)), /SCAV #0 must have kernel/);
});

test('a child that leaves out or adds a line is not complete', () => {
    const log = fakeLog('report'), from = log.findIndex((l) => l.startsWith('HOST proc=1')),
        to = log.findIndex((l) => l.startsWith('RETAIN lane=run proc=1'));
    const mine = log.slice(from, to + 1), owes = (l) => X.childWrong('report', 'run', 1, l.join('\n'));
    assert.equal(owes(mine), null);
    assert.match(owes(mine.slice(0, -1)), /RETAIN/);
    assert.match(owes(mine.slice(1)), /HOST/);
    assert.match(owes([...mine, 'hello']), /not its own: hello/);
    assert.match(owes([...mine, scavLine(TEETH, SCAV_OPS, 1)]), /SCAV line in lane run/);
    assert.equal(typeof X.childWrong('report', 'run', 0, mine.join('\n')), 'string');
    const check = fakeLog('check'), rows = check.filter((l) => /^(?:STEP|SHAPE) /.test(l));
    assert.equal(X.childWrong('check', 'run', 0, [...rows, retainLine('run', 0, 0, 1048576)].join('\n')), null);
    assert.match(X.childWrong('check', 'run', 0, [...rows, retainLine('run', 0, 0, 1048577)].join('\n')),
        /retained array buffers/);
});

test('the order: in 12 rounds every column holds every place equally often and is ahead of every other in half', () => {
    for (const load of X.LOADS) {
        const cols = X.COLUMNS[load], at = {}, ahead = {};
        for (let round = 0; round < 12; round++) X.orderOf(load, round).forEach((c, p, order) => {
            at[c + p] = (at[c + p] || 0) + 1;
            for (const d of order.slice(p + 1)) ahead[c + '<' + d] = (ahead[c + '<' + d] || 0) + 1;
        });
        assert.equal(Object.keys(at).length, cols.length ** 2);
        assert.ok(Object.values(at).every((x) => x === 12 / cols.length), load);
        for (const c of cols) for (const d of cols) if (c !== d) assert.equal(ahead[c + '<' + d], 6, c + ' ' + d);
    }
});

// --- kernels ----------------------------------------------------------------------------------------------

const staged = stage(SRC);
SCRATCH.push(staged.dir);
const [A, T] = await Promise.all(['A', 'T'].map((b) => import(pathToFileURL(staged.files[b]).href)));
bindBuilds(A, T);
const { make, kernels } = tablesOf();
const play = (f, t, L) => {
    let sum = 0;
    for (let c = 0; c < L.calls; c++) sum = (Math.imul(sum, 31) + f(t, L, c * L.call, L.call)) | 0;
    return sum;
};

test('22 kernels, one literal per column and loop; CHAIN is BATCH but for the value that feeds the index', () => {
    const all = X.LOADS.flatMap((load) => kernels[load]), text = readFileSync(CHILD, 'utf8');
    assert.equal(new Set(all).size, 22);
    for (const f of all) assert.equal(text.split('function ' + f.name + '(').length, 2, f.name);
    const body = (f) => f.toString().replace(f.name, 'kernel');
    for (const load of X.LOADS) {
        assert.deepEqual(kernels[load].map((f) => f.name), X.COLUMNS[load].map((c) => kernelName(load, c)));
        const bodies = new Set(kernels[load].map(body));
        assert.equal(bodies.size, load === 'chain' ? 2 : 1, load);
        if (load !== 'chain') continue;
        const [batch, chain] = bodies;
        assert.deepEqual([batch.split('dep = i;').length, chain.split('dep = r;').length], [2, 2]);
        assert.equal(batch.replace('dep = i;', 'dep = r;'), chain);
    }
});

// Source pins: no checksum and no line of a log shows these faults. Without gc() a column pays for the garbage of the
// one before it; with another tree, kernel or name a time is booked to the wrong column; a clock around some of the
// calls, or cold code in the first rounds, gives times of something else than the documented load; so do the same keys
// in every process, chain trees that were never worn, and code that V8 drops between two loads.
test('the measured round and the warm-up are written as documented', () => {
    const text = readFileSync(CHILD, 'utf8');
    for (const lines of [
        ['        globalThis.gc();', '        const sum = play(KERNELS[load][ci], trees[ci], L);',
            '        ns[names[ci]] = nsPerOp(EL[0], L.ops);'],
        ['    const m = L.call, calls = L.calls;', '    let sum = 0;', '    const t0 = process.hrtime.bigint();',
            '    for (let c = 0; c < calls; c++) sum = fold(sum, kernel(t, L, c * m, m));',
            '    EL[0] = process.hrtime.bigint() - t0;', '    return sum;'],
        ['const WARM_N = 10000;', 'const WARM_ROUNDS = 3;'],
        ["    all(WARM_N, 7000 + 10 * proc, mode === 'check' ? 1 : WARM_ROUNDS, runRound, () => {});"],
        ["            if (ran !== orderOf(load, round).join(',')) fail('measured in the order ' + ran);"],
        ['        all(n, n + 10 * proc, roundsOf(mode), (load, size, round, L, trees) => {'],
        ["            if (mode !== 'check') out(hostLine({ ...o, load1: loadavg()[0] }));"],
        ["    const trees = buildAll('chain', order, (mk) => wearInto(mk(n + n / 20), fill, wear));"],
        ['    for (const mk of MK.window) HELD.push(mk(8).set(0.5, 1));',
            '    HELD.push(new Gets(1, 1), new Lists(1, 1, 1));'],
    ]) assert.equal(text.split('\n' + lines.join('\n') + '\n').length, 2, lines.join('\n'));
});

test('each column is the class and the build it says', () => {
    const want = { bp: [A, 'BPlusTree'], bpT: [T, 'BPlusTree'], tr: [A, 'Treap'], sg: [A, 'Scapegoat'],
        sk: [A, 'SkipList'], sp: [A, 'SplayTree'], up: [A, 'BPlusTree'], upT: [T, 'BPlusTree'],
        rnd: [A, 'BPlusTree'], rndT: [T, 'BPlusTree'] };
    for (const load of X.LOADS) X.COLUMNS[load].forEach((c, i) => {
        const [mod, name] = want[c.split('.')[0]];
        assert.equal(make[load][i](8).constructor, mod[name], load + ' ' + c);
    });
    assert.throws(() => bindBuilds(A, T), /already bound/);
});

test('BATCH and CHAIN look up the same keys in the same order; only CHAIN is steered by the answers', () => {
    // a stand-in for a tree that writes down the keys it is asked for; keys here are their own places in q
    const run = (kernel, mask, answer) => {
        const L = new Gets(400, 100), asked = [];
        L.q = Float64Array.from({ length: 700 }, (_, i) => i);
        L.z[0] = mask;
        play(kernel, { get(k) { asked.push(k); return answer(k); } }, L);
        return asked;
    };
    const one = (k) => (k * 7 + 3) & 255, two = (k) => (k * 5 + 1) & 255, plain = Array.from({ length: 400 },
        (_, i) => i);
    X.COLUMNS.chain.forEach((c, ci) => {
        const f = kernels.chain[ci];
        assert.deepEqual(run(f, 0, one), plain, c);
        assert.deepEqual(run(f, 0, two), plain, c);
        // with a mask that lets bits through, the answers move CHAIN's lookups and not BATCH's
        const a = run(f, 255, one), b = run(f, 255, two);
        assert.notDeepEqual(a, plain, c);
        if (c.endsWith('.BATCH')) assert.deepEqual(a, b, c); else assert.notDeepEqual(a, b, c);
        if (c.endsWith('.CHAIN')) for (let i = 1; i < 100; i++) assert.equal(a[i], i + one(a[i - 1]), c + ' #' + i);
    });
});

// The checksum of a list of lookups on a Map, by the documented formula.
function mapSum(map, L) {
    let sum = 0, s = 0;
    L.q.forEach((k, i) => {
        assert.ok(map.has(k));
        s = (Math.imul(s, 31) + map.get(k)) | 0;
        if ((i + 1) % L.call === 0) { sum = (Math.imul(sum, 31) + s) | 0; s = 0; }
    });
    return sum;
}

test('chain: every column, both loops, gives the checksum of a Map; lookups are permutations of the live keys', () => {
    const n = 2000, keys = new Keys(n, 100, 42), fill = keys.fill(), wear = keys.wear(), map = new Map();
    for (let i = 0; i < n; i++) map.set(fill.aK[i], fill.aV[i]);
    for (let i = 0; i < n; i++) { assert.ok(map.delete(wear.dK[i])); map.set(wear.aK[i], wear.aV[i]); }
    const long = lookups(keys, 5000, 500, 1), part = lookups(keys, 1000, 100, 2), again = lookups(keys, 1000, 100, 2);
    assert.deepEqual([long.calls, long.ops, long.z[0]], [10, 5000, 0]);
    for (const from of [0, n]) assert.equal(new Set(long.q.subarray(from, from + n)).size, n);
    assert.equal(new Set(long.q.subarray(2 * n)).size, 1000);
    assert.equal(new Set(part.q).size, 1000);
    assert.deepEqual(part.q, again.q);
    assert.notDeepEqual(part.q, lookups(keys, 1000, 100, 3).q);
    assert.ok(long.q.every((k) => k % 1 !== 0));
    for (const L of [long, part]) assert.equal(mapSum(map, L), L.sum);
    X.COLUMNS.chain.forEach((c, ci) => {
        const t = wearInto(make.chain[ci](n + 100), fill, wear);
        for (const L of [long, part]) assert.equal(play(kernels.chain[ci], t, L), L.sum, c);
        assert.ok(sameContents(t, keys), c);
    });
});

// --- full -------------------------------------------------------------------------------------------------

test('full: one key set, two fill orders, and lookups in neither; the rising tree has the fuller leaves', () => {
    const n = 5000, keys = new Keys(n, 0, 8), { up, rnd } = fillsOf(keys), L = lookups(keys, n, 500, 9);
    assert.deepEqual(up.aK, rnd.aK.slice().sort());
    assert.notDeepEqual(up.aK, rnd.aK);
    const map = new Map(Array.from(rnd.aK, (k, i) => [k, rnd.aV[i]]));
    up.aK.forEach((k, i) => assert.equal(map.get(k), up.aV[i]));
    assert.equal(mapSum(map, L), L.sum);
    for (const F of [up, rnd]) {           // a shuffled order steps to the next key of the fill about once in n
        const place = new Map(Array.from(F.aK, (k, i) => [k, i]));
        let next = 0;
        for (let i = 1; i < n; i++) if (Math.abs(place.get(L.q[i]) - place.get(L.q[i - 1])) === 1) next++;
        assert.ok(next < 20, next + ' neighbours');
    }
    const shapes = X.COLUMNS.full.map((c, ci) => {
        const t = wearInto(make.full[ci](n), c.startsWith('up') ? up : rnd, new Lists(0, 0, 0));
        assert.equal(play(kernels.full[ci], t, L), L.sum, c);
        return walk(t, Array.from(up.aK, (k, i) => [k, up.aV[i]]));
    });
    assert.deepEqual(shapes[0], shapes[1]);
    assert.deepEqual(shapes[2], shapes[3]);
    assert.ok(n / shapes[0].leaves > 15.9 && n / shapes[2].leaves < 13, shapes[0].leaves + ' ' + shapes[2].leaves);
});

// --- window -----------------------------------------------------------------------------------------------

test('window: the blocks against a plain model, move by move', () => {
    const live = 600, m = live / 2, blocks = new Blocks(live, 7, 5), fill = blocks.fill(), map = new Map();
    const key = blocks.all.aK, inBlock = (k, b) => k >= key[b * m] && k <= key[b * m + m - 1];
    const sorted = (a) => a.every((x, i) => i === 0 || x > a[i - 1]);
    assert.equal(key.length, 9 * m);
    assert.ok(sorted(key) && key.every((k) => k % 1 !== 0));
    fill.aK.forEach((k, i) => { assert.ok(inBlock(k, i < m ? 0 : 1)); map.set(k, fill.aV[i]); });
    const same = () => {
        const now = blocks.now();
        assert.deepEqual([...map].sort((a, b) => a[0] - b[0]), Array.from(now.key, (k, i) => [k, now.val[i]]));
        assert.equal(now.live, live);
    };
    same();
    assert.ok(!sorted(fill.aK.subarray(0, m)) && !sorted(fill.aK.subarray(m)), 'filled in random order');
    let low = 0;
    for (const moves of [1, 2, 1, 3]) {
        const L = blocks.move(moves, 50);
        assert.deepEqual([L.ops, L.call, L.calls, L.dK.length], [2 * moves * m, 50, moves * m / 50, moves * m]);
        let sum = 0;
        for (let i = 0; i < L.dK.length; i++) {
            const b = low + Math.floor(i / m);
            assert.ok(inBlock(L.dK[i], b) && map.delete(L.dK[i]), 'delete #' + i);
            assert.equal(map.size, live - 1);
            assert.ok(inBlock(L.aK[i], b + 2) && !map.has(L.aK[i]), 'insert #' + i);
            map.set(L.aK[i], L.aV[i]);
            if ((i + 1) % 50 === 0) sum = (Math.imul(sum, 31) + (Math.imul(50, 31) + live)) | 0;
        }
        for (let k = 0; k < moves; k++) for (const part of [L.dK, L.aK]) {
            assert.ok(!sorted(part.subarray(k * m, k * m + m)), 'in random order');
        }
        assert.equal(sum, L.sum);
        low += moves;
        assert.equal(blocks.low, low);
        same();
    }
    // a round is at least 100,000 operations from n = 10,000 on, and one move at the two sizes of a report
    assert.deepEqual([...X.SIZES.check, ...X.SIZES.report].map(movesOf), [10, 10, 1, 1]);
});

test('window: every column plays the moves, holds the expected entries and stays a valid tree', () => {
    const live = 3000, blocks = new Blocks(live, 5, 11), fill = blocks.fill(), L = blocks.move(5, 300);
    X.COLUMNS.window.forEach((c, ci) => {
        const t = wearInto(make.window[ci](live), fill, new Lists(0, 0, 0));
        assert.equal(play(kernels.window[ci], t, L), L.sum, c);
        const now = blocks.now();
        assert.ok(sameContents(t, now), c);
        if (c.startsWith('bp')) walk(t, Array.from(now.key, (k, i) => [k, now.val[i]]));
        t.set(now.key[4], -1);
        assert.ok(!sameContents(t, now), c + ' with a wrong value');
    });
});

// --- refusals -----------------------------------------------------------------------------------------------

test('refusals: arguments, node, host, flags', () => {
    const no = (argv, host, version) => X.refusal(argv, version || 'v26.8.2', host);
    assert.equal(no(['check']), null);
    assert.equal(no(['report', SHA], 'quiet'), null);
    for (const host of [undefined, '', 'preliminary', 'QUIET']) assert.match(no(['report', SHA], host), /quiet host/);
    for (const argv of [[], ['run'], ['gate', SHA], ['pilot', SHA], ['check', SHA], ['report'],
        ['report', SHA.slice(0, 12)], ['report', SHA.toUpperCase()], ['report', SHA, 'x']]) {
        assert.equal(typeof no(argv, 'quiet'), 'string', argv.join(' '));
    }
    assert.match(no(['check'], 'quiet', 'v26.8.1'), /needs node v26\.8\.2/);
    const args = ['report', 'run', '0', '/a', '/b'], flags = execArgvOf('run');
    const child = (argv, f, env) => childRefusal(argv, 'v26.8.2', f || flags, env || {});
    assert.equal(child(args), null);
    assert.equal(child(['report', 'scav', '0', '/a', '/b'], execArgvOf('scav')), null);
    assert.match(child(args, []), /execArgv/);
    assert.match(child(args, null, { NODE_OPTIONS: '' }), /NODE_OPTIONS/);
    assert.match(child(args, null, { LOGN_LIB: 'x' }), /LOGN_LIB/);
    assert.match(child(['report', 'run', '3', '/a', '/b']), /proc/);
    assert.match(child(['report', 'time', '0', '/a', '/b']), /unknown lane/);
    assert.match(child(['report', 'run', '0', '/a', 'b']), /absolute/);
    assert.match(child(args.slice(1)), /exactly 5/);
});

test('report without a quiet host, or with a wrong sha256: exit 2 and nothing printed', SPAWN, () => {
    // The sha256 is wrong everywhere, and the call with a quiet host runs on the stub child of runMain(): no timed run
    // starts if one of the two refusals is broken.
    const other = SHA.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    for (const [args, env, why] of [
        [['report', other], {}, /quiet host/],
        [['report', other], { QUIET_LOCK_HOST: 'preliminary' }, /quiet host/],
    ]) {
        const r = runTool(args, env);
        assert.deepEqual([r.code, r.out, r.left], [2, '', []], args.join(' '));
        assert.match(r.err, why);
    }
    const r = runMain('report', undefined, other);
    assert.deepEqual([r.code, r.out, r.left], [2, '', []]);
    assert.match(r.err, /the call names/);
});

test('a column with a wrong answer ends the child with exit 2 and names the column', SPAWN, () => {
    const dir = scratch();
    const run = (name, from, to) => {
        const text = SRC.slice(SRC.indexOf('export class BPlusTree {')), file = join(dir, name);
        assert.equal(text.split(from).length, 2, from);
        writeFileSync(file, SRC.slice(0, SRC.length - text.length) + text.replace(from, to));
        return runNode([...execArgvOf('run'), CHILD, 'check', 'run', '0', staged.files.A, file], 120000);
    };
    const ret = '        if (i < len && lKey[base + i] === key) return this._lVal[base + i];\n';
    const get = run('get.mjs', ret, ret.replace('return this._lVal[base + i]', 'return this._lVal[base]'));
    assert.match(get.why, /^exited 2: .*checksum mismatch load=chain .*got( bpT\.(?:BATCH|CHAIN)=-?\d+){2} -> exit 2$/);
    // keys of the moving window alone: 400 that no delete finds, a block that comes in with wrong values
    const last = '        const last = len - 1;\n';
    const del = run('delete.mjs', last, '        if (key > 3000020000 && key < 3000020400) return false;\n' + last);
    assert.match(del.why, /^exited 2: .*checksum mismatch load=window n=10000 round=0: .*got bpT=-?\d+ -> exit 2$/);
    const val = '        s[1] = value;\n        return this._put();\n';
    const set = run('set.mjs', val, val.replace('= value', '= key > 3000060000 && key < 3000065000 ? 1 : value'));
    assert.match(set.why, /^exited 2: .*: load=window n=10000: bpT does not hold the expected entries -> exit 2$/);
    // right in the 100,000 lookups of the warm-up round, wrong when the tree is read back; full trees have capacity n
    const tired = (cap) => ret.replace('return ', 'return this._cap === ' + cap +
        ' && (this._reads = (this._reads | 0) + 1) > 100000 ? 0 : ');
    const chain = run('chain.mjs', ret, tired(10500)), full = run('full.mjs', ret, tired(10000));
    assert.match(chain.why, /: load=chain n=10000: bpT\.BATCH does not hold the expected entries -> exit 2$/);
    assert.match(full.why, /: load=full n=10000: upT does not hold the expected entries -> exit 2$/);
    for (const r of [get, del, set, chain, full]) assert.ok(!/^STEP/m.test(r.text));
});

// --- main() to its last line --------------------------------------------------------------------------------

// NOTHING IS MEASURED HERE. The parent is a copy of the tool in a temp directory laid out like the package, and the
// TreeABExtraChild.mjs beside it is this stub: it runs no tree and reads no clock, it prints the made-up lines the row
// wrote for it. That is why these rows may set QUIET_LOCK_HOST themselves; no real child is ever copied there.
const FLAGS = 'export function execArgvOf() { return []; }\n';
const STUB = `import { chmodSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
const [, , , lane, proc, a, t] = process.argv, file = new URL('./' + lane + proc + '.json', import.meta.url);
if (!a.endsWith('/A.mjs') || !t.endsWith('/T.mjs')) throw new Error('wrong builds: ' + a + ' ' + t);
const o = JSON.parse(readFileSync(file, 'utf8'));
if (o.lock) chmodSync(dirname(a), 0o500);
process.stdout.write(o.text);
process.exitCode = o.code;
`;
// Runs the copy on the lines of a fakeLog(). `spoil` = { child: 'run2', drop(lines), code, lock } spoils one child.
function runMain(mode, spoil, sha = SHA) {
    const dir = scratch(), tools = join(dir, 'test', 'tools'), log = fakeLog(mode);
    mkdirSync(tools, { recursive: true });
    writeFileSync(join(tools, 'TreeABChild.mjs'), FLAGS);
    writeFileSync(join(tools, 'TreeABExtraChild.mjs'), STUB);
    for (const f of ['TreeABExtra.mjs', 'TreeAB.mjs', 'TreeABStat.mjs', 'BPlusTreeWalk.mjs', 'HeapAB.mjs',
        'HeapABStat.mjs', 'HeapABChild.mjs']) copyFileSync(join(TOOL, '..', f), join(tools, f));
    copyFileSync(LIBRARY, join(dir, 'LogN.js'));
    for (const child of ['scav0', 'run0', 'run1', 'run2']) {
        const o = { code: 0, lock: false, drop: (l) => l, ...(spoil && spoil.child === child ? spoil : {}) };
        const own = log.filter((l) => (child === 'scav0' ? /^SCAV | lane=scav / : / proc=/).test(l) &&
            (child === 'scav0' || (l.includes(' proc=' + child[3] + ' ') && !l.includes(' lane=scav '))));
        writeFileSync(join(tools, child + '.json'), JSON.stringify({ text: o.drop(own).join('\n') + '\n',
            code: o.code, lock: o.lock }));
    }
    return runTool(mode === 'report' ? [mode, sha] : [mode], { QUIET_LOCK_HOST: 'quiet' },
        join(tools, 'TreeABExtra.mjs'));
}

test('main: a complete run ends in its DONE line with exit 0 and leaves no directory', SPAWN, () => {
    for (const mode of X.MODES) {
        const r = runMain(mode), last = r.out.trimEnd().split('\n').pop();
        assert.deepEqual([r.code, r.err, r.left, X.logWrong(r.out)], [0, '', [], null]);
        assert.match(last, mode === 'report' ? /^DONE .* rows=216\/216 / : /^DONE .* rows=12\/12 /);
        assert.equal(r.out.split('\n').filter((l) => /^(?:TIME|RATIO) /.test(l)).length, mode === 'report' ? 94 : 0);
    }
});

test('main: a spoiled child gives exit 2, no DONE and no result line, and nothing is timed after a box', SPAWN, () => {
    const box = (l) => l.map((x) => x.replace(/^(SCAV kernel=full\.up .*)=0$/, '$1=1'));
    for (const [spoil, why] of [
        [{ child: 'run2', drop: (l) => l.slice(0, -1) }, /child run #2 owes one RETAIN/],     // all 216 rows are there
        [{ child: 'run2', drop: (l) => l.slice(0, 40) }, /child run #2 owes one RETAIN/],
        [{ child: 'run1', drop: (l) => l.toSpliced(-2, 1) }, /child run #1 needs 72 RAW lines, got 71/],
        [{ child: 'run0', drop: (l) => l.filter((x) => !/^SHAPE .*fill=rnd/.test(x)) }, /child run #0 SHAPE #1 must/],
        [{ child: 'run2', code: 1 }, /child run #2 exited 1/],
        [{ child: 'scav0', drop: box }, /child scav #0 SCAV full\.up read 1/],
    ]) {
        const r = runMain('report', spoil);
        assert.match(r.err, why);
        assert.deepEqual([r.code, /^(?:DONE|TIME|RATIO) /m.test(r.out), r.left], [2, false, []], String(why));
        assert.equal(/^RAW /m.test(r.out), spoil.child !== 'scav0');
    }
});

// The stub makes the staged directory read-only, so that it cannot be emptied (root could: this row fails as root).
test('main: a staged directory that cannot be removed is reported and does not change the exit code', SPAWN, () => {
    const r = runMain('report', { child: 'run2', lock: true });
    for (const d of r.left) chmodSync(join(r.tmp, d), 0o700);
    assert.equal(r.left.length, 1);
    assert.match(r.err, /^TreeABExtra: \S*logn-treeab-\S+ is not removed: /);
    assert.deepEqual([r.code, X.logWrong(r.out)], [0, null]);
});

// --- check --------------------------------------------------------------------------------------------------

test('check: complete, 0 scavenges per BPlusTree kernel, boxing shows, buffers are back, no time shown', SPAWN, () => {
    const r = runTool(['check'], { NODE_OPTIONS: '', LOGN_LIB: '/nowhere' });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.left, [], 'the staged directory is gone');
    assert.equal(X.logWrong(r.out), null);
    const log = X.parseLog(r.out);
    assert.equal(log.all[0], X.HEADERS.check);
    assert.match(log.all[log.all.length - 1], /^DONE lines=\d+ rows=12\/12 shapes=4\/4 scav=23\/23 code=0$/);
    for (const s of log.SCAV) {
        if (s.kernel === TEETH) assert.ok(s.scavenges > 0, 'a box per operation must show');
        else if (/bp|full/.test(s.kernel)) assert.equal(s.scavenges, 0, s.kernel);
    }
    for (const k of log.RETAIN) assert.ok(k.end - k.start <= 1048576, k.lane + ' grew by ' + (k.end - k.start));
    for (const n of X.SIZES.check) {
        const [up, rnd] = log.SHAPE.filter((s) => s.n === n);
        assert.ok(up.leaves < rnd.leaves && up.height <= rnd.height, 'n ' + n);
    }
    for (const line of log.all) if (!/^(?:PROV|BUSY|SHAPE) /.test(line)) assert.ok(!/=\d+\.\d/.test(line), line);
    assert.ok(r.out.includes('PROV sha256=' + SHA + '\n'));
    assert.ok(r.out.includes('PROV sha256.TreeABExtraChild.mjs=' + sha256Hex(readFileSync(CHILD)) + '\n'));
    const sums = log.STEP.filter((s) => s.load !== 'window').map((s) => s.sum);
    assert.equal(new Set(sums).size, sums.length, 'every round has lookups of its own');
});
