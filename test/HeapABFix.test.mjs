/**
 * @zakkster/lite-logn -- hfix unit: the A/B harness fixes (test/tools/HeapABChild.mjs, HeapAB.mjs) and the
 * QuadHeap order-caveat wording. DETERMINISTIC rows only; nothing here measures anything.
 *
 * Staged oracle: written from the plan assertions A1 A2 A3 A4 A6 and the frozen interface of addendum H1,
 * never from the tool code. Every expected value is a plan fixture or comes from a reference in this file
 * (its own held-class checker, its own OLD busy rule, its own text normaliser). Tools are imported with
 * `import * as`, so the file LOADS against the old tools and each row fails by assertion, never by an
 * import crash.
 *
 *   A1  hold: bindBuilds / heldOf hold 6 / 4 heaps of capacity 8 (pure; fresh module instances per row)
 *   A2  retention: a spawned `--expose-gc` probe, 8 gc() cycles, held stay alive, un-held twins die
 *   A3  order (text gate on HeapABChild.mjs): bindBuilds before dispatch, buffersNow() called 4 times
 *   A4  busyOf (pure, ps text fixtures), the real `ps`, and one E2E `check` with a fake `ps` first on PATH
 *   A6  doc gate: the ruled QuadHeap order-caveat phrase at the claim sites, the old wording nowhere
 *
 * Rows that spawn `check` need node v26.8.2, git and both pinned commits (5df09a8, c2d1631); each skips
 * WITH A REASON otherwise. The real-ps row skips on win32. Pure rows always run.
 * Child env of every spawn = this process's env minus LOGN_LIB and NODE_OPTIONS.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as AB from './tools/HeapAB.mjs';
import { AB_NODE, busyLine, parseLog } from './tools/HeapABStat.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TOOL = join(HERE, 'tools', 'HeapAB.mjs');
const CHILD_FILE = join(HERE, 'tools', 'HeapABChild.mjs');
const LOGN_URL = pathToFileURL(join(ROOT, 'LogN.js')).href;
const SPAWN_TIMEOUT = 600000;

const PINNED_NODE = AB_NODE;
const P_COMMIT = AB.REFS.P.commit;
const C_COMMIT = AB.REFS.C.commit;

// --- skip logic (same tiers as test/HeapAB.test.mjs) -------------------------------------------------
const PIN_SKIP = process.version === PINNED_NODE ? false : 'node ' + process.version + ' is not the pinned ' + PINNED_NODE;
let GIT_SKIP = false;
if (typeof AB.gitShow !== 'function') GIT_SKIP = 'HeapAB.mjs does not export gitShow';
else {
    const gc = AB.gitShow(C_COMMIT, { timeoutMs: 60000 }), gp = AB.gitShow(P_COMMIT, { timeoutMs: 60000 });
    if (gc.skip) GIT_SKIP = 'build c2d1631 unavailable: ' + gc.skip;
    else if (gp.skip) GIT_SKIP = 'build 5df09a8 unavailable: ' + gp.skip;
}
const SPAWN_SKIP = PIN_SKIP || GIT_SKIP;
const PS_SKIP = process.platform === 'win32' ? 'win32 has no POSIX ps' : false;

// --- scratch / spawn ----------------------------------------------------------------------------------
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
const tail = (r) => 'stdout:\n' + String(r.stdout).slice(-2000) + '\nstderr:\n' + String(r.stderr).slice(-2000);

// a missing export is a failed row with a clear message, never an import crash
function need(ns, name, label) {
    assert.equal(typeof ns[name], 'function', label + '.' + name + ' is not exported (H1 interface)');
    return ns[name];
}

// --- module instances ---------------------------------------------------------------------------------
let SEQ = 0;
// four distinct instances of the live LogN.js (P, C, T, S): distinct classes, one file
async function fourBuilds() {
    const tag = ++SEQ, out = [];
    for (let i = 0; i < 4; i++) out.push(await import(LOGN_URL + '?hfix=' + tag + '-' + i));
    return out;
}
// bindBuilds may be called once per module instance of the child: a fresh instance per row
async function freshChild() {
    return import('./tools/HeapABChild.mjs?hfix=' + (++SEQ));
}

// --- A1: the reference checker for what must be held --------------------------------------------------
// plan A1: lanes inl / scav hold 6 = BinaryHeap of P, C, T, S then QuadHeap of C, S; noinl holds 4; each
// capacity 8, size 0. Returns the list of problems (empty = ok).
function holdProblems(held, lane, builds) {
    if (!Array.isArray(held)) return ['heldOf() is not an array'];
    const [P, C, T, S] = builds;
    const want = [P.BinaryHeap, C.BinaryHeap, T.BinaryHeap, S.BinaryHeap];
    if (lane !== 'noinl') want.push(C.QuadHeap, S.QuadHeap);
    const p = [];
    if (held.length !== want.length) p.push('held ' + held.length + ', want ' + want.length);
    for (let i = 0; i < Math.min(held.length, want.length); i++) {
        const h = held[i];
        if (h === null || typeof h !== 'object') { p.push('slot ' + i + ' is not an object'); continue; }
        if (Object.getPrototypeOf(h) !== want[i].prototype) p.push('slot ' + i + ' is the wrong class');
        if (h.capacity !== 8) p.push('slot ' + i + ' capacity ' + h.capacity + ', want 8');
        if (h.size !== 0) p.push('slot ' + i + ' size ' + h.size + ', want 0');
    }
    return p;
}
function goodHeld(lane, builds) {
    const [P, C, T, S] = builds;
    const cls = [P.BinaryHeap, C.BinaryHeap, T.BinaryHeap, S.BinaryHeap];
    if (lane !== 'noinl') cls.push(C.QuadHeap, S.QuadHeap);
    return cls.map((c) => new c(8, 'min'));
}

test('HFIX A1 inl and scav hold 6 heaps (BinaryHeap P C T S, QuadHeap C S), noinl holds 4 and no QuadHeap', async () => {
    for (const lane of ['inl', 'scav', 'noinl']) {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        assert.equal(ch.HOLD_N, 8, 'HOLD_N');
        const builds = await fourBuilds();
        bind(builds[0], builds[1], builds[2], builds[3], lane);
        const held = heldOf();
        assert.deepEqual(holdProblems(held, lane, builds), [], 'lane ' + lane);
        assert.equal(held.length, lane === 'noinl' ? 4 : 6, 'lane ' + lane + ' held count');
    }
});

test('HFIX A1 heldOf() returns a new array on every call', async () => {
    const ch = await freshChild();
    const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
    const b = await fourBuilds();
    bind(b[0], b[1], b[2], b[3], 'inl');
    const a1 = heldOf(), a2 = heldOf();
    assert.notEqual(a1, a2, 'two calls returned the same array object');
    assert.equal(a1.length, 6);
    assert.equal(a2.length, 6);
    for (let i = 0; i < 6; i++) assert.equal(a1[i], a2[i], 'slot ' + i + ' is the same heap in both copies');
    a1.length = 0;
    a2[0] = null;
    assert.deepEqual(holdProblems(heldOf(), 'inl', b), [], 'a caller edit of a copy reached the held set');
});

test('HFIX A1 bindBuilds throws: a second call, C === T (holds nothing), a build without QuadHeap, an unknown lane', async () => {
    const b = await fourBuilds();
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        bind(b[0], b[1], b[2], b[3], 'inl');
        assert.throws(() => bind(b[0], b[1], b[2], b[3], 'inl'), Error, 'a second call must throw');
        assert.throws(() => bind(b[0], b[1], b[2], b[3], 'noinl'), Error, 'a second call (other lane) must throw');
        assert.equal(heldOf().length, 6, 'a refused second call must not change the held set');
    }
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        assert.throws(() => bind(b[0], b[1], b[1], b[3], 'inl'), Error, 'C === T must throw');
        assert.equal(heldOf().length, 0, 'C === T must throw BEFORE holding anything');
    }
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild');
        const noQuad = { BinaryHeap: b[3].BinaryHeap };
        assert.throws(() => bind(b[0], b[1], b[2], noQuad, 'inl'), Error, 'a build without QuadHeap must throw');
    }
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        assert.throws(() => bind(b[0], b[1], b[2], b[3], 'bogus'), Error, 'an unknown lane must throw');
        assert.equal(heldOf().length, 0, 'an unknown lane must hold nothing');
    }
});

test('HFIX A1 control: the held-set checker rejects 5 held, a wrong class in slot 4, capacity 16 (pure, no tool)', async () => {
    const b = await fourBuilds();
    assert.deepEqual(holdProblems(goodHeld('inl', b), 'inl', b), [], 'the reference set must pass');
    assert.deepEqual(holdProblems(goodHeld('noinl', b), 'noinl', b), [], 'the 4-heap noinl set must pass');
    assert.notDeepEqual(holdProblems(goodHeld('inl', b).slice(0, 5), 'inl', b), [], '5 held must be rejected');
    const wrong = goodHeld('inl', b);
    wrong[4] = new b[3].QuadHeap(8, 'min');                  // slot 4 must be C's QuadHeap
    assert.notDeepEqual(holdProblems(wrong, 'inl', b), [], 'a wrong class in slot 4 must be rejected');
    const big = goodHeld('inl', b);
    big[2] = new b[2].BinaryHeap(16, 'min');
    assert.notDeepEqual(holdProblems(big, 'inl', b), [], 'capacity 16 must be rejected');
    assert.notDeepEqual(holdProblems(goodHeld('inl', b), 'noinl', b), [], '6 held under lane noinl must be rejected');
});

// --- A2: retention under gc, in a spawned probe --------------------------------------------------------
// The probe holds only WeakRefs. A WeakRef target survives until the current job ends, so every gc() is
// preceded and followed by a yield to the event loop (setImmediate): by construction nothing is kept by
// the job that created it. The un-held twins are the control: they prove gc() really collects here.
const PROBE_SRC = [
    "const CH = await import(process.argv[2]);",
    "const LOGN = process.argv[3];",
    "const m = [];",
    "for (let i = 0; i < 4; i++) m.push(await import(LOGN + '?probe=' + i));",
    "const [P, C, T, S] = m;",
    "if (typeof CH.bindBuilds !== 'function' || typeof CH.heldOf !== 'function') throw new Error('bindBuilds / heldOf are not exported');",
    "CH.bindBuilds(P, C, T, S, 'inl');",
    "const classes = [P.BinaryHeap, C.BinaryHeap, T.BinaryHeap, S.BinaryHeap, C.QuadHeap, S.QuadHeap];",
    "function mkRefs() {",
    "  const held = CH.heldOf().map((h) => new WeakRef(h));",
    "  const twins = classes.map((c) => { const h = new c(CH.HOLD_N, 'min'); h._key.fill(0); h._id.fill(0); return new WeakRef(h); });",
    "  return { held, twins };",
    "}",
    "const { held, twins } = mkRefs();",
    "const tick = () => new Promise((r) => setImmediate(r));",
    "const alive = (a) => a.filter((w) => w.deref() !== undefined).length;",
    "const ah = [], at = [];",
    "for (let c = 0; c < 8; c++) { await tick(); globalThis.gc(); await tick(); ah.push(alive(held)); at.push(alive(twins)); }",
    "console.log('PROBE ' + JSON.stringify({ ah, at }));",
].join('\n');

test('HFIX A2 over 8 gc() cycles the 6 held heaps stay alive and the 6 un-held twins are collected', () => {
    const dir = scratch('hfix-probe-');
    const file = join(dir, 'probe.mjs');
    writeFileSync(file, PROBE_SRC);
    const r = spawnSync(process.execPath, ['--expose-gc', file, pathToFileURL(CHILD_FILE).href, LOGN_URL], {
        encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL', cwd: ROOT, env: cleanEnv(), maxBuffer: 8 << 20,
    });
    assert.equal(r.error, undefined, 'probe spawn failed: ' + String(r.error));
    assert.equal(r.status, 0, 'probe exited ' + r.status + '\n' + tail(r));
    const m = /^PROBE (.*)$/m.exec(String(r.stdout));
    assert.notEqual(m, null, 'probe printed no PROBE line\n' + tail(r));
    const res = JSON.parse(m[1]);
    assert.deepEqual(res.ah, [6, 6, 6, 6, 6, 6, 6, 6], 'held heaps alive per cycle');
    assert.equal(res.at[7], 0, 'un-held twins alive after cycle 8 (gc must collect them: the control)');
});

// --- A3: text gate on HeapABChild.mjs ------------------------------------------------------------------
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
function bodyOf(code, name) {
    const m = new RegExp('^(?:async )?function ' + name + '\\(', 'm').exec(code);
    if (m === null) return null;
    const end = code.indexOf('\n}\n', m.index);
    return end < 0 ? code.slice(m.index) : code.slice(m.index, end + 2);
}
const occurrences = (hay, needle) => hay.split(needle).length - 1;
// plan A3: in main, bindBuilds( precedes runScav() and runLane(; buffersNow() is CALLED 4 times, all in
// runLane / runScav. Returns the list of problems.
function orderProblems(text) {
    const code = stripComments(text), p = [];
    const main = bodyOf(code, 'main');
    if (main === null) return ['no function main'];
    const b = main.indexOf('bindBuilds('), s = main.indexOf('runScav()'), l = main.indexOf('runLane(');
    if (b < 0) p.push('main never calls bindBuilds(');
    if (s < 0) p.push('main never calls runScav()');
    if (l < 0) p.push('main never calls runLane(');
    if (b >= 0 && s >= 0 && b > s) p.push('bindBuilds( comes after runScav()');
    if (b >= 0 && l >= 0 && b > l) p.push('bindBuilds( comes after runLane(');
    const calls = occurrences(code, 'buffersNow()') - occurrences(code, 'function buffersNow()');
    const lane = bodyOf(code, 'runLane'), scav = bodyOf(code, 'runScav');
    const inside = (lane === null ? 0 : occurrences(lane, 'buffersNow()')) + (scav === null ? 0 : occurrences(scav, 'buffersNow()'));
    if (calls !== 4) p.push('buffersNow() is called ' + calls + ' times, want 4');
    if (inside !== calls) p.push(inside + ' of ' + calls + ' buffersNow() calls are inside runLane / runScav');
    return p;
}

test('HFIX A3 HeapABChild.mjs main binds the builds before the dispatch; buffersNow() has 4 calls, all in runLane / runScav', () => {
    assert.deepEqual(orderProblems(readFileSync(CHILD_FILE, 'utf8')), []);
});

test('HFIX A3 control: the order gate flags a swapped order and a stray buffersNow() call', () => {
    const fn = (name, body, a) => (a ? 'async ' : '') + 'function ' + name + '() {\n' + body + '\n}\n';
    const mk = (mainBody, extra) => 'function buffersNow() {\n  return 1;\n}\n' +
        fn('runLane', '  const s = buffersNow();\n  return buffersNow() - s;', true) +
        fn('runScav', '  const s = buffersNow();\n  return buffersNow() - s;', false) +
        (extra || '') + fn('main', mainBody, true);
    const good = mk('  bindBuilds(P);\n  if (x) runScav();\n  else await runLane(1);');
    assert.deepEqual(orderProblems(good), [], 'the reference text must pass');
    const swapped = mk('  if (x) runScav();\n  else await runLane(1);\n  bindBuilds(P);');
    assert.notDeepEqual(orderProblems(swapped), [], 'a swapped order must be flagged');
    const stray = mk('  bindBuilds(P);\n  if (x) runScav();\n  else await runLane(1);', fn('other', '  return buffersNow();', false));
    assert.notDeepEqual(orderProblems(stray), [], 'a 5th buffersNow() call outside runLane / runScav must be flagged');
});

// --- A4: busyOf ----------------------------------------------------------------------------------------
// H1 row format: `<pid> <ppid> <pcpu> <comm...>`; pcpu may use ',' as the decimal mark.
const psText = (rows) => rows.map((r) => '  ' + r[0] + '  ' + r[1] + '  ' + r[2] + ' ' + r[3]).join('\n') + '\n';
const BUSY_PCPU_REF = 10;
const isNodeComm = (c) => c === 'node' || c.endsWith('/node');
// the OLD rule (the must-fail control): exclude ONLY the own pid, no ppid walk
function oldCount(rows, own) {
    let n = 0;
    for (const r of rows) {
        if (isNodeComm(r[3]) && r[0] !== own && Number(String(r[2]).replace(',', '.')) >= BUSY_PCPU_REF) n++;
    }
    return n;
}
// plan A4: own = 400, chain 1 <- 100 <- 200 (node 10.9) <- 300 (sh) <- 400; 500 node '55,5'; 600 node 9.9; 700 'nodejs' 80
const CHAIN = [
    [1, 0, '0.0', '/sbin/launchd'],
    [100, 1, '0.2', 'zsh'],
    [200, 100, '10.9', 'node'],
    [300, 200, '0.0', 'sh'],
    [400, 300, '35.0', 'node'],
    [500, 1, '55,5', '/usr/local/bin/node'],
    [600, 1, '9.9', 'node'],
    [700, 1, '80.0', 'nodejs'],
];
const CHAIN_DETAIL = '500:55.5 self=400,300,200,100,1 skipped=200:10.9';

test('HFIX A4 busyOf: the ancestor chain through a non-node parent is skipped (count 1, plan detail)', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const r = busyOf(psText(CHAIN), 400);
    assert.equal(r.count, 1);
    assert.equal(r.detail, CHAIN_DETAIL);
});

test('HFIX A4 control: the OLD rule (exclude only the own pid) reads 2 on the same fixture, and busyOf does not', () => {
    assert.equal(oldCount(CHAIN, 400), 2, 'the old rule counts the ancestor node 200 and node 500');
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    assert.notEqual(busyOf(psText(CHAIN), 400).count, oldCount(CHAIN, 400));
});

test('HFIX A4 busyOf: pcpu 10.0 counts and 9.9 does not; nodejs is not node, a comm ending /node is', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const rows = [
        [1, 0, '0.0', 'init'],
        [400, 1, '0.0', 'node'],
        [10, 1, '10.0', 'node'],
        [11, 1, '9.9', 'node'],
        [12, 1, '90.0', 'nodejs'],
        [14, 1, '20.0', '/opt/my dir/node'],
        [15, 1, '50.0', '/usr/bin/xnode'],
        [16, 1, '10.0', '/usr/bin/node'],
        [17, 1, '99.0', 'node-gyp'],
    ];
    const r = busyOf(psText(rows), 400);
    assert.equal(r.count, 3);
    assert.equal(r.detail, '10:10.0,14:20.0,16:10.0 self=400,1 skipped=none');
    assert.equal(busyOf(psText([[1, 0, '0.0', 'init'], [400, 1, '0.0', 'node'], [11, 1, '9.9', 'node']]), 400).detail, 'none self=400,1 skipped=none');
});

test('HFIX A4 busyOf: a pid cycle (400 <-> 300) terminates', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const rows = [[300, 400, '0.0', 'sh'], [400, 300, '1.0', 'node'], [500, 1, '20.0', 'node']];
    const r = busyOf(psText(rows), 400);
    assert.equal(r.count, 1);
    assert.equal(r.detail, '500:20.0 self=400,300 skipped=none');
});

test('HFIX A4 busyOf: with the parent row missing the grandparent node is COUNTED (fail closed)', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const rows = [[1, 0, '0.0', 'init'], [100, 1, '0.0', 'zsh'], [200, 100, '10.9', 'node'], [400, 300, '5.0', 'node']];
    const r = busyOf(psText(rows), 400);
    assert.equal(r.count, 1, 'the node 200 is no proven ancestor, so it counts');
    assert.match(r.detail, /^200:10\.9 self=400(,300)? skipped=none$/);
});

test('HFIX A4 busyOf: no own row, a malformed line, or empty text gives count null (never 0)', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const noOwn = busyOf(psText(CHAIN), 999);
    assert.equal(noOwn.count, null);
    assert.equal(noOwn.detail, 'own pid 999 not in ps output');
    const bad = busyOf(psText(CHAIN) + 'this is not a ps row\n', 400);
    assert.equal(bad.count, null);
    assert.match(bad.detail, /^ps output not understood/);
    const empty = busyOf('', 400);
    assert.equal(empty.count, null);
    assert.ok(typeof empty.detail === 'string' && empty.detail !== '' && !/[\r\n]/.test(empty.detail), 'a one-line reason');
});

test('HFIX A4 every busyOf detail round-trips through HeapABStat busyLine + parseLog', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const fixtures = [
        [psText(CHAIN), 400], [psText(CHAIN), 999], [psText(CHAIN) + 'garbage\n', 400], ['', 400],
        [psText([[300, 400, '0.0', 'sh'], [400, 300, '1.0', 'node'], [500, 1, '20.0', 'node']]), 400],
        [psText([[1, 0, '0.0', 'init'], [400, 1, '0.0', 'node']]), 400],
        [psText([[1, 0, '0.0', 'init'], [400, 1, '0.0', 'node'], [14, 1, '20.0', '/opt/my dir/node']]), 400],
    ];
    for (let i = 0; i < fixtures.length; i++) {
        const r = busyOf(fixtures[i][0], fixtures[i][1]);
        const line = busyLine({ at: 'start', count: r.count, detail: r.detail });
        const back = parseLog(line + '\n').busy;
        assert.equal(back.length, 1, 'fixture ' + i + ' did not parse as one BUSY line: ' + line);
        assert.equal(back[0].at, 'start');
        assert.equal(back[0].count, r.count, 'fixture ' + i + ' count');
        assert.equal(back[0].detail, r.detail, 'fixture ' + i + ' detail');
    }
});

test('HFIX A4 the real ps: PS_ARGS is the H1 list and the second pid of self is process.ppid', { skip: PS_SKIP }, () => {
    assert.deepEqual(AB.PS_ARGS, ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'pcpu=', '-o', 'comm=']);
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const r = spawnSync('ps', AB.PS_ARGS, { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' });
    assert.equal(r.error, undefined, 'ps failed: ' + String(r.error));
    assert.equal(r.status, 0, 'ps exited ' + r.status);
    const res = busyOf(String(r.stdout), process.pid);
    assert.notEqual(res.count, null, 'the real ps output was not understood: ' + res.detail);
    const m = /self=(\d+),(\d+)/.exec(res.detail);
    assert.notEqual(m, null, 'no two-pid self= in: ' + res.detail);
    assert.equal(Number(m[1]), process.pid);
    assert.equal(Number(m[2]), process.ppid);
});

// the E2E row: a fake `ps` first on PATH; ONE extra `check` spawn (test/HeapAB.test.mjs caches its own)
test('HFIX A4 E2E: with a fake ps first on PATH, `HeapAB.mjs check` exits 0 and prints 5 BUSY lines with count=1 and the skipped ancestor', { skip: SPAWN_SKIP || PS_SKIP }, () => {
    const dir = scratch('hfix-fakeps-');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    // the fake ps is spawned BY the tool, so its $PPID is the tool's own pid
    const script = [
        '#!/bin/sh',
        'echo "$PPID" > "' + join(dir, 'ppid.txt') + '"',
        'printf "%s\\n" "$*" > "' + join(dir, 'args.txt') + '"',
        'echo "$PPID 77003 20.0 node"',
        'echo "77003 77002 0.0 sh"',
        'echo "77002 77001 10.9 node"',
        'echo "77004 1 55.0 node"',
        'echo "77005 1 9.9 node"',
        '',
    ].join('\n');
    writeFileSync(join(bin, 'ps'), script);
    chmodSync(join(bin, 'ps'), 0o755);
    const tmp = scratch('hfix-check-tmp-');
    const env = cleanEnv({ PATH: bin + delimiter + (process.env.PATH || ''), TMPDIR: tmp, TMP: tmp, TEMP: tmp });
    const r = spawnSync(process.execPath, [TOOL, 'check'], {
        encoding: 'utf8', timeout: SPAWN_TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT, env, maxBuffer: 64 << 20,
    });
    assert.equal(r.error, undefined, 'spawn failed or timed out: ' + String(r.error));
    assert.equal(r.status, 0, 'check exit ' + r.status + '\n' + tail(r));
    const pid = readFileSync(join(dir, 'ppid.txt'), 'utf8').trim();
    assert.match(pid, /^\d+$/, 'the fake ps never ran');
    assert.equal(readFileSync(join(dir, 'args.txt'), 'utf8').trim(), AB.PS_ARGS.join(' '));
    const lines = String(r.stdout).split('\n').filter((l) => l.startsWith('BUSY '));
    assert.equal(lines.length, 5, 'BUSY lines:\n' + lines.join('\n'));
    const re = new RegExp('^BUSY at=\\S+ count=1 detail=77004:55\\.0 self=' + pid + ',77003,77002(,77001)? skipped=77002:10\\.9$');
    for (const l of lines) assert.match(l, re);
    assert.deepEqual(readdirSync(tmp).filter((x) => x.startsWith('logn-heapab-')), [], 'check left a staged dir behind');
});

// --- A6: the doc gate (addendum H4) --------------------------------------------------------------------
const PHRASE = "unspecified and can differ from BinaryHeap's for the same inputs";
const OLD_WORDING = 'DIFFERENT from';
// whitespace and comment ` * ` line prefixes normalised, so a phrase that wraps across lines still counts
const normDoc = (t) => t.replace(/\r/g, '').replace(/\n[ \t]*\*[ \t]?/g, '\n').replace(/\s+/g, ' ');
// the exact counts at the four shipped claim sites; >= 1 at the two history sites
const A6_SITES = [
    ['LogN.js', 1, 'exact'], ['LogN.d.ts', 1, 'exact'], ['README.md', 1, 'exact'], ['llms.txt', 2, 'exact'],
    ['CHANGELOG.md', 1, 'min'], ['decisions/0023-quadheap.md', 1, 'min'],
];
const A6_NO_OLD = ['LogN.js', 'LogN.d.ts', 'README.md', 'llms.txt'];
function docProblems(name, text) {
    const t = normDoc(text), p = [];
    const site = A6_SITES.find((s) => s[0] === name);
    const n = occurrences(t, PHRASE);
    if (site !== undefined) {
        if (site[2] === 'exact' && n !== site[1]) p.push(name + ': the ruled phrase occurs ' + n + ' times, want exactly ' + site[1]);
        if (site[2] === 'min' && n < site[1]) p.push(name + ': the ruled phrase occurs ' + n + ' times, want >= ' + site[1]);
    }
    if (A6_NO_OLD.includes(name) && occurrences(t, OLD_WORDING) !== 0) p.push(name + ': the old wording "' + OLD_WORDING + '" is still present');
    return p;
}

test('HFIX A6 the ruled QuadHeap order-caveat phrase is at every claim site and the old wording is nowhere shipped', () => {
    const problems = [];
    for (const [name] of A6_SITES) problems.push(...docProblems(name, readFileSync(join(ROOT, name), 'utf8')));
    assert.deepEqual(problems, []);
});

test('HFIX A6 control: the old LogN.js comment (as a fixture) is flagged, the ruled comment is not', () => {
    // the 3-line comment as it stood at 1.6.0 (LogN.js:9781-9783)
    const oldText = [
        ' * Order caveat: forEach / iterator order is heap-array order, unspecified, and DIFFERENT from',
        " * BinaryHeap's for the same inputs. The pop KEY sequence is equal; ids differ only among equal",
        ' * keys (ties are not broken by id).',
    ].join('\n');
    const newText = oldText.replace('unspecified, and DIFFERENT from', 'unspecified and can differ from');
    assert.notEqual(newText, oldText);
    const flagged = docProblems('LogN.js', oldText);
    assert.ok(flagged.length >= 1 && flagged.some((x) => x.includes(OLD_WORDING)), 'the old wording must be flagged: ' + flagged.join('; '));
    assert.deepEqual(docProblems('LogN.js', newText), [], 'the ruled wording must pass');
});
