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
 * p13 boundary rows (review survivors C9, B11, B12, M3, M4): the bindBuilds roll-back (A1), busyOf on a
 * duplicate pid, on a pid <= 1 without a row and on chains that break deeper or loop (A4), and the argv
 * record of the E2E fake ps. The duplicate-pid rows gate ruling F1-Q1 (p13 qa FINDING 1, fixed after
 * 1.6.1): a pid with two rows of DIFFERENT ppids gives count null and names the pid and both ppids;
 * same-ppid rows are each judged. One more E2E row checks that `check` prints that null as count=unknown
 * (p12 review survivor B20). Exceptions to "never from the tool code", where H1 is silent and the row pins
 * what the tool does (AS-BUILT, marked at the row): an own pid given as a string, and the pcpu forms the
 * row pattern reads (`10`) or refuses (`1e2`, `.5`, `5.`).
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

// --- A1 roll-back (p13; review r1 survivor C9) ---------------------------------------------------------
// H1 + review r2 item 2: a constructor that throws while the held heaps are being made leaves the ENTRY
// state -- nothing bound, nothing held -- and what the constructor threw comes back (the same object).
// Fixture: namespace-shaped builds made of the real classes of four live LogN.js instances, every column's
// class replaced by a subclass whose constructor counts itself in `made` and runs hook(column, nth) first.
// Column order (plan A1): 0 bhP, 1 bhC, 2 bhT, 3 bhS, 4 qhC, 5 qhS = [index of the build, class name].
const HOLD_COLS = [[0, 'BinaryHeap'], [1, 'BinaryHeap'], [2, 'BinaryHeap'], [3, 'BinaryHeap'], [1, 'QuadHeap'], [3, 'QuadHeap']];
function hookedBuilds(b, hook) {
    const made = [0, 0, 0, 0, 0, 0];
    const builds = b.map((m) => ({ BinaryHeap: m.BinaryHeap, QuadHeap: m.QuadHeap }));
    for (let col = 0; col < HOLD_COLS.length; col++) {
        const bi = HOLD_COLS[col][0], name = HOLD_COLS[col][1];
        builds[bi][name] = class extends b[bi][name] {
            constructor(n, kind) { made[col]++; hook(col, made[col]); super(n, kind); }
        };
    }
    return { builds, made };
}
// runs fn; a thrown `undefined` is told from no throw
function caught(fn) {
    try { fn(); } catch (e) { return { threw: true, value: e }; }
    return { threw: false, value: undefined };
}
// the columns whose constructor ran when column `col` threw: 0 .. col once each
function madeUpTo(col) {
    const want = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i <= col; i++) want[i] = 1;
    return want;
}

test('HFIX A1 roll-back: a constructor that throws in column qhC (4 heaps made) leaves nothing held, its own error comes back, and the same instance then binds the full set', async () => {
    for (const lane of ['inl', 'scav']) {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        const b = await fourBuilds();
        const boom = new Error('hfix: marked constructor error');
        const fx = hookedBuilds(b, (col) => { if (col === 4) throw boom; });
        const r = caught(() => bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], lane));
        assert.equal(r.threw, true, lane + ': bindBuilds must throw');
        assert.equal(r.value, boom, lane + ': what the constructor threw must come back (the same object)');
        assert.deepEqual(fx.made, [1, 1, 1, 1, 1, 0], lane + ': the fixture must throw AFTER four heaps were made');
        assert.deepEqual(heldOf(), [], lane + ': nothing held after the roll-back');
        // "nothing bound": a bound instance refuses a second call (the row above), so this call passing is the proof
        bind(b[0], b[1], b[2], b[3], lane);
        const held = heldOf();
        assert.equal(held.length, 6, lane + ': the full set, not the full set on top of a partial one');
        assert.deepEqual(holdProblems(held, lane, b), [], lane + ': the held set after the roll-back');
        assert.throws(() => bind(b[0], b[1], b[2], b[3], lane), Error, lane + ': bound now, a further call must throw');
        assert.equal(heldOf().length, 6);
    }
});

// the title names four of the thrown values; the row throws seven (null, undefined, NaN, -0, 0, '', false)
test('HFIX A1 roll-back boundaries: the throw in the first, second and last column of inl / scav / noinl, twice in a row, and a thrown null / undefined / NaN / -0', async () => {
    const b = await fourBuilds();
    for (const [lane, col] of [['inl', 0], ['inl', 1], ['inl', 4], ['inl', 5], ['scav', 0], ['scav', 5], ['noinl', 0], ['noinl', 1], ['noinl', 2], ['noinl', 3]]) {
        const at = lane + ' column ' + col;
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        for (let round = 0; round < 2; round++) {            // twice in a row on the SAME instance
            const boom = new Error('hfix: marked ' + at + ' round ' + round);
            const fx = hookedBuilds(b, (c) => { if (c === col) throw boom; });
            const r = caught(() => bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], lane));
            assert.equal(r.threw, true, at + ': bindBuilds must throw (round ' + round + ')');
            assert.equal(r.value, boom, at + ': the same error object (round ' + round + ')');
            assert.deepEqual(fx.made, madeUpTo(col), at + ': the constructors that ran (round ' + round + ')');
            assert.deepEqual(heldOf(), [], at + ': nothing held (round ' + round + ')');
        }
        bind(b[0], b[1], b[2], b[3], lane);
        assert.deepEqual(holdProblems(heldOf(), lane, b), [], at + ': the held set after two roll-backs');
    }
    // not every thrown value is an Error: each one comes back as itself, and each time nothing stays held
    const ch = await freshChild();
    const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
    const values = [null, undefined, NaN, -0, 0, '', false];
    for (let i = 0; i < values.length; i++) {
        const v = values[i];
        const fx = hookedBuilds(b, (c) => { if (c === 4) throw v; });
        const r = caught(() => bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], 'inl'));
        assert.equal(r.threw, true, 'value ' + i + ': bindBuilds must throw');
        assert.ok(Object.is(r.value, v), 'value ' + i + ': the thrown value must come back as itself');
        assert.deepEqual(heldOf(), [], 'value ' + i + ': nothing held');
    }
    bind(b[0], b[1], b[2], b[3], 'inl');
    assert.deepEqual(holdProblems(heldOf(), 'inl', b), [], 'the held set after ' + values.length + ' roll-backs on one instance');
});

test('HFIX A1 roll-back control: the same fixture with constructors that do not throw binds and holds 6 / 6 / 4; in lane noinl a throwing QuadHeap is never built', async () => {
    const b = await fourBuilds();
    for (const lane of ['inl', 'scav', 'noinl']) {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        const fx = hookedBuilds(b, () => {});
        bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], lane);
        assert.deepEqual(fx.made, lane === 'noinl' ? [1, 1, 1, 1, 0, 0] : [1, 1, 1, 1, 1, 1], lane + ': the fixture reaches the hold loop');
        assert.deepEqual(holdProblems(heldOf(), lane, fx.builds), [], lane + ': the fixture classes are held');
    }
    // one column past the end: noinl has 4 columns, so columns 4 and 5 are never built there
    const ch = await freshChild();
    const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
    const fx = hookedBuilds(b, (c) => { if (c >= 4) throw new Error('hfix: a QuadHeap was built in lane noinl'); });
    bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], 'noinl');
    assert.deepEqual(fx.made, [1, 1, 1, 1, 0, 0]);
    assert.deepEqual(holdProblems(heldOf(), 'noinl', fx.builds), []);
});

test('HFIX A1 roll-back, re-entrant: a constructor that calls bindBuilds is refused with an Error (swallowed: the outer call holds its six once; rethrown: the roll-back); an edit of a mid-hold heldOf() copy reaches nothing', async () => {
    const b = await fourBuilds();
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        let inner = null;
        const fx = hookedBuilds(b, (c) => { if (c === 4) inner = caught(() => bind(b[0], b[1], b[2], b[3], 'inl')); });
        bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], 'inl');
        assert.notEqual(inner, null, 'the constructor of column 4 never ran');
        assert.equal(inner.threw, true, 'a bindBuilds call from inside the hold is a second call: it must throw');
        assert.ok(inner.value instanceof Error, 'the refusal must be an Error');
        assert.equal(heldOf().length, 6, 'the refused inner call must add nothing to the held set');
        assert.deepEqual(holdProblems(heldOf(), 'inl', fx.builds), [], 'the outer call holds its own six');
    }
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        let innerErr = null;
        const fx = hookedBuilds(b, (c) => {
            if (c !== 4) return;
            try { bind(b[0], b[1], b[2], b[3], 'inl'); } catch (e) { innerErr = e; throw e; }
        });
        const r = caught(() => bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], 'inl'));
        assert.equal(r.threw, true, 'the refusal thrown out of the constructor must end the outer call');
        assert.ok(innerErr instanceof Error, 'the inner call must be refused with an Error');
        assert.equal(r.value, innerErr, 'the outer call throws the same object');
        assert.deepEqual(heldOf(), [], 'nothing held');
        bind(b[0], b[1], b[2], b[3], 'inl');
        assert.deepEqual(holdProblems(heldOf(), 'inl', b), [], 'the held set after the roll-back');
    }
    {
        const ch = await freshChild();
        const bind = need(ch, 'bindBuilds', 'HeapABChild'), heldOf = need(ch, 'heldOf', 'HeapABChild');
        const fx = hookedBuilds(b, () => { const copy = heldOf(); copy.length = 0; copy.push(null, 1); });
        bind(fx.builds[0], fx.builds[1], fx.builds[2], fx.builds[3], 'inl');
        assert.deepEqual(holdProblems(heldOf(), 'inl', fx.builds), [], 'a copy edited during the hold reached the held set');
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
        // ruling F1-Q1: a ppid conflict (on the chain, mirrored, on the own pid, off the chain), and same-ppid duplicates
        [psText([[1, 0, '0.0', 'init'], [300, 200, '0.0', 'sh'], [400, 300, '5.0', 'node'], [300, 1, '0.0', 'sh']]), 400],
        [psText([[1, 0, '0.0', 'init'], [300, 1, '0.0', 'sh'], [400, 300, '5.0', 'node'], [300, 200, '0.0', 'sh']]), 400],
        [psText([[1, 0, '0.0', 'init'], [400, 100, '5.0', 'node'], [400, 1, '5.0', 'node']]), 400],
        [psText([[1, 0, '0.0', 'init'], [400, 1, '5.0', 'node'], [600, 1, '0.0', 'sh'], [600, 4294967295, '0.0', 'sh']]), 400],
        [psText([[1, 0, '0.0', 'init'], [400, 1, '5.0', 'node'], [500, 1, '20.0', 'node'], [500, 1, '20.0', 'node']]), 400],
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

// --- A4 boundaries (p13; review r1 survivors B11, B12 and the breaks the row above does not reach) -----
// The H1 rule written here on rows (not text), as the second oracle of the new rows and the source of
// their controls. A pid listed twice follows ruling F1-Q1 by default: two rows of one pid with DIFFERENT
// ppids (anywhere in the rows) give count null and `pid <p> listed twice with ppid <a> and <b>` (the first
// conflict in row order, a = the first-seen ppid); rows with the SAME ppid are each judged. `dup` turns the
// ruling off for the control row only, to show WHY it exists: 'first' = the first row gives the ppid (the
// fail-open rule of 1.6.1), 'last' = the last row does (the other reading). One WRONG variant:
// open = a chain that did not end at a pid <= 1 excuses every busy node (the fail-open reading).
function refBusy(rows, own, opt) {
    const dup = opt && opt.dup, open = Boolean(opt && opt.open);
    const parentOf = new Map();
    for (const r of rows) {
        if (!parentOf.has(r[0])) { parentOf.set(r[0], r[1]); continue; }
        if (parentOf.get(r[0]) === r[1]) continue;
        if (dup === 'last') parentOf.set(r[0], r[1]);
        else if (dup !== 'first') return { count: null, detail: 'pid ' + r[0] + ' listed twice with ppid ' + parentOf.get(r[0]) + ' and ' + r[1] };
    }
    const self = [own];
    let rooted = false;
    for (let p = parentOf.get(own); !self.includes(p); p = parentOf.get(p)) {
        if (p <= 1) { self.push(p); rooted = true; break; }      // listed, then the end
        if (!parentOf.has(p)) break;                             // a missing row: the end, unlisted
        self.push(p);
    }
    const counted = [], skipped = [];
    for (const r of rows) {
        const cpu = String(r[2]).replace(',', '.');
        if (r[0] === own || !isNodeComm(r[3]) || !(Number(cpu) >= BUSY_PCPU_REF)) continue;
        (self.includes(r[0]) || (open && !rooted) ? skipped : counted).push(r[0] + ':' + cpu);
    }
    return { count: counted.length, detail: (counted.join(',') || 'none') + ' self=' + self.join(',') + ' skipped=' + (skipped.join(',') || 'none') };
}

// own = 400. Pid 300 is listed TWICE: its first row says the parent is the busy node 200, its second says 1.
// p13 qa FINDING 1, fixed under ruling F1-Q1: 1.6.1 took the first row (count 0, the busy node 200 skipped
// although the second row of 300 denies that it is an ancestor: FAIL-OPEN). The text cannot say which row
// is true, so busyOf now returns count null and names the pid and both ppids, in either row order.
const DUP = [
    [1, 0, '0.0', 'init'],
    [200, 1, '30.0', 'node'],
    [300, 200, '0.0', 'sh'],
    [400, 300, '5.0', 'node'],
    [300, 1, '0.0', 'sh'],
];
const DUP_MIRROR = [DUP[0], DUP[1], DUP[4], DUP[3], DUP[2]];
const DUP_NULL = { count: null, detail: 'pid 300 listed twice with ppid 200 and 1' };
const DUP_MIRROR_NULL = { count: null, detail: 'pid 300 listed twice with ppid 1 and 200' };
// what the two readings the ruling refuses would print (the control row below)
const DUP_FIRST = { count: 0, detail: 'none self=400,300,200,1 skipped=200:30.0' };
const DUP_LAST = { count: 1, detail: '200:30.0 self=400,300,1 skipped=none' };
// the own pid listed with ppid 100 (a busy node) and with ppid 1
const OWN2 = [[1, 0, '0.0', 'init'], [100, 1, '50.0', 'node'], [400, 100, '90.0', 'node'], [400, 1, '90.0', 'node']];
// a conflict OFF the chain: the chain 400 -> 1 is whole; an idle `sh` 600, no ancestor of anything here,
// is listed with ppid 1 and with ppid 700. The ruling nulls it all the same (a text that lists one pid under
// two parents is not trusted anywhere).
const OFF_CHAIN = [[1, 0, '0.0', 'init'], [400, 1, '5.0', 'node'], [500, 1, '20.0', 'node'], [600, 1, '0.0', 'sh'], [700, 1, '0.0', 'sh'], [600, 700, '0.0', 'sh']];

test('HFIX A4 busyOf, a pid listed twice with two DIFFERENT ppids (ruling F1-Q1, FINDING 1 fixed): count null, the detail names the pid and both ppids, in either row order, on or off the chain', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const cases = [
        ['DUP (the first row of 300 says 200)', DUP, 400, DUP_NULL],
        ['DUP mirrored (the first row of 300 says 1): the row order no longer matters', DUP_MIRROR, 400, DUP_MIRROR_NULL],
        ['the own pid listed with ppid 100 and 1', OWN2, 400, { count: null, detail: 'pid 400 listed twice with ppid 100 and 1' }],
        ['an idle pid off the chain', OFF_CHAIN, 400, { count: null, detail: 'pid 600 listed twice with ppid 1 and 700' }],
        // three rows a, a, b: the conflict is the third row, against the first-seen ppid
        ['rows 1, 1, 200 of pid 300', [[1, 0, '0.0', 'init'], [300, 1, '0.0', 'sh'], [400, 300, '5.0', 'node'], [300, 1, '0.0', 'sh'], [300, 200, '0.0', 'sh']], 400,
            { count: null, detail: 'pid 300 listed twice with ppid 1 and 200' }],
        // two conflicts: the first in ROW order is named (pid 600's second row comes before pid 300's)
        ['two conflicting pids', [[1, 0, '0.0', 'init'], [300, 1, '0.0', 'sh'], [600, 1, '0.0', 'sh'], [400, 300, '5.0', 'node'], [600, 9, '0.0', 'sh'], [300, 8, '0.0', 'sh']], 400,
            { count: null, detail: 'pid 600 listed twice with ppid 1 and 9' }],
        // a conflict and NO own row: the conflict is the reason (it comes first)
        ['a conflict and no own row', DUP, 999, { count: null, detail: 'pid 300 listed twice with ppid 200 and 1' }],
        ['a pid <= 1 is no exception: pid 1 listed with ppid 0 and 5', [[1, 0, '0.0', 'init'], [400, 1, '5.0', 'node'], [1, 5, '0.0', 'init']], 400, { count: null, detail: 'pid 1 listed twice with ppid 0 and 5' }],
    ];
    for (const [label, rows, own, want] of cases) {
        assert.deepEqual(busyOf(psText(rows), own), want, label);
        assert.deepEqual(refBusy(rows, own), want, label + ': the reference disagrees with the literal');
    }
    // a malformed line comes first: a conflict in a text that is not understood is reported as not understood
    const bad = busyOf(psText(DUP) + 'garbage\n', 400);
    assert.equal(bad.count, null);
    assert.match(bad.detail, /^ps output not understood \(1 bad lines, 5 read\)$/);
});

test('HFIX A4 busyOf, a pid listed twice with the SAME ppid is no conflict: every row is judged (unchanged from 1.6.1)', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    // a busy node outside the chain that is listed twice counts twice, in row order (over-counting fails closed)
    const twice = [[1, 0, '0.0', 'init'], [500, 1, '20.0', 'node'], [400, 1, '5.0', 'node'], [500, 1, '11,5', 'node']];
    assert.deepEqual(busyOf(psText(twice), 400), { count: 2, detail: '500:20.0,500:11.5 self=400,1 skipped=none' });
    assert.deepEqual(refBusy(twice, 400), { count: 2, detail: '500:20.0,500:11.5 self=400,1 skipped=none' });
    // byte-identical duplicate rows on the chain (300) and of the own pid: not null, the chain walks through
    const same = [[1, 0, '0.0', 'init'], [300, 1, '0.0', 'sh'], [400, 300, '5.0', 'node'], [300, 1, '0.0', 'sh'], [400, 300, '5.0', 'node'], [500, 1, '20.0', 'node']];
    const want = { count: 1, detail: '500:20.0 self=400,300,1 skipped=none' };
    assert.deepEqual(busyOf(psText(same), 400), want);
    assert.deepEqual(refBusy(same, 400), want);
});

test('HFIX A4 control, the record of WHY ruling F1-Q1 nulls a conflict: on the duplicate-pid fixture a first-row-wins and a last-row-wins reading differ in self AND in count (pure, no tool)', () => {
    const first = refBusy(DUP, 400, { dup: 'first' }), last = refBusy(DUP, 400, { dup: 'last' });
    assert.deepEqual(first, DUP_FIRST);
    assert.deepEqual(last, DUP_LAST);
    assert.notEqual(first.count, last.count, 'the fixture must tell the two readings apart by count');
    assert.notEqual(/self=(\S+)/.exec(first.detail)[1], /self=(\S+)/.exec(last.detail)[1], 'and by self');
    // the ruled reference refuses both: count null, in either row order
    assert.deepEqual(refBusy(DUP, 400), DUP_NULL);
    assert.deepEqual(refBusy(DUP_MIRROR, 400), DUP_MIRROR_NULL);
    // without the second row of 300 all three agree: the difference is the duplicate and nothing else
    assert.deepEqual(refBusy(DUP.slice(0, 4), 400, { dup: 'last' }), refBusy(DUP.slice(0, 4), 400, { dup: 'first' }));
    assert.deepEqual(refBusy(DUP.slice(0, 4), 400), refBusy(DUP.slice(0, 4), 400, { dup: 'first' }));
    // the reference is no strawman: on the plan fixture it gives the plan detail
    assert.deepEqual(refBusy(CHAIN, 400), { count: 1, detail: CHAIN_DETAIL });
});

test('HFIX A4 busyOf: a chain that reaches pid 1 or pid 0 lists it and ends there, with or without a row for it', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    // [rows, own pid, expected]
    const cases = [
        [[[100, 1, '0.2', 'zsh'], [400, 100, '5.0', 'node'], [500, 1, '20.0', 'node']], 400, { count: 1, detail: '500:20.0 self=400,100,1 skipped=none' }],
        [[[100, 0, '0.2', 'zsh'], [400, 100, '5.0', 'node'], [500, 0, '20.0', 'node']], 400, { count: 1, detail: '500:20.0 self=400,100,0 skipped=none' }],
        // the own parent is 1 / 0 itself, and the text holds the own row only
        [[[400, 1, '5.0', 'node']], 400, { count: 0, detail: 'none self=400,1 skipped=none' }],
        [[[400, 0, '5.0', 'node']], 400, { count: 0, detail: 'none self=400,0 skipped=none' }],
        // a busy ancestor node under a root without a row is still skipped, its busy sibling is counted
        [[[200, 1, '10.0', 'node'], [400, 200, '5.0', 'node'], [500, 200, '10.0', 'node']], 400, { count: 1, detail: '500:10.0 self=400,200,1 skipped=200:10.0' }],
        // WITH rows for 1 and 0: the walk ends at 1, pid 0 is never listed
        [[[0, 0, '0.0', 'kernel_task'], [1, 0, '0.0', 'launchd'], [400, 1, '5.0', 'node']], 400, { count: 0, detail: 'none self=400,1 skipped=none' }],
        // pid 1 is its own parent
        [[[1, 1, '0.0', 'init'], [400, 1, '5.0', 'node']], 400, { count: 0, detail: 'none self=400,1 skipped=none' }],
        // the own pid IS 1 (node as the init of a container): its parent 0 is listed, the busy child is counted
        [[[1, 0, '5.0', 'node'], [7, 1, '20.0', 'node']], 1, { count: 1, detail: '7:20.0 self=1,0 skipped=none' }],
    ];
    for (let i = 0; i < cases.length; i++) {
        assert.deepEqual(busyOf(psText(cases[i][0]), cases[i][1]), cases[i][2], 'case ' + i);
        assert.deepEqual(refBusy(cases[i][0], cases[i][1]), cases[i][2], 'case ' + i + ': the reference disagrees with the literal');
    }
});

test('HFIX A4 control: a ppid above 1 without a row (2, 3, 99, 2^31 - 1) ends the chain UNLISTED, where ppid 1 and 0 are listed', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const deep = (gone) => [[100, gone, '0.2', 'zsh'], [400, 100, '5.0', 'node'], [500, 7, '20.0', 'node']];
    const near = (gone) => [[400, gone, '5.0', 'node'], [500, 7, '20.0', 'node']];
    for (const gone of [2, 3, 99, 2147483647]) {
        assert.deepEqual(busyOf(psText(deep(gone)), 400), { count: 1, detail: '500:20.0 self=400,100 skipped=none' }, 'ppid ' + gone + ' of the parent');
        assert.deepEqual(busyOf(psText(near(gone)), 400), { count: 1, detail: '500:20.0 self=400 skipped=none' }, 'own ppid ' + gone);
        assert.deepEqual(refBusy(deep(gone), 400), { count: 1, detail: '500:20.0 self=400,100 skipped=none' });
    }
    for (const root of [1, 0]) {
        assert.deepEqual(busyOf(psText(deep(root)), 400), { count: 1, detail: '500:20.0 self=400,100,' + root + ' skipped=none' }, 'ppid ' + root + ' of the parent');
        assert.deepEqual(busyOf(psText(near(root)), 400), { count: 1, detail: '500:20.0 self=400,' + root + ' skipped=none' }, 'own ppid ' + root);
    }
});

// own = 400 in every fixture: [label, rows, expected]. Whatever is not in `self` is counted.
const BROKEN = [
    ['400 -> 300 (sh) -> 250 (busy node) -> 200 (no row)', [
        [1, 0, '0.0', 'init'],
        [100, 1, '40.0', 'node'],              // above the break: no proven ancestor, so it counts
        [250, 200, '12.0', 'node'],            // below the break, in self: skipped
        [300, 250, '0.0', 'sh'],
        [400, 300, '5.0', 'node'],
        [500, 1, '55.0', 'node'],
    ], { count: 2, detail: '100:40.0,500:55.0 self=400,300,250 skipped=250:12.0' }],
    ['400 -> 300 -> 200 -> 100 -> 50 (no row)', [
        [1, 0, '0.0', 'init'],
        [60, 1, '10.0', 'node'],
        [100, 50, '10.0', 'node'],
        [200, 100, '0.0', 'sh'],
        [300, 200, '11.0', 'node'],
        [400, 300, '5.0', 'node'],
    ], { count: 1, detail: '60:10.0 self=400,300,200,100 skipped=100:10.0,300:11.0' }],
    ['a cycle above the own pid: 400 -> 300 -> 200 -> 300', [
        [1, 0, '0.0', 'init'],
        [200, 300, '15.0', 'node'],
        [300, 200, '0.0', 'sh'],
        [400, 300, '5.0', 'node'],
        [500, 1, '20.0', 'node'],
    ], { count: 1, detail: '500:20.0 self=400,300,200 skipped=200:15.0' }],
    ['a longer cycle: 400 -> 300 -> 200 -> 100 -> 200', [
        [100, 200, '0.0', 'sh'],
        [200, 100, '30.0', 'node'],
        [300, 200, '0.0', 'sh'],
        [400, 300, '5.0', 'node'],
        [500, 100, '20.0', 'node'],
    ], { count: 1, detail: '500:20.0 self=400,300,200,100 skipped=200:30.0' }],
    ['a parent that is its own parent: 400 -> 300 -> 300', [
        [300, 300, '25.0', 'node'],
        [400, 300, '5.0', 'node'],
        [500, 300, '20.0', 'node'],
    ], { count: 1, detail: '500:20.0 self=400,300 skipped=300:25.0' }],
    ['own ppid == own pid', [
        [1, 0, '0.0', 'init'],
        [200, 1, '15.0', 'node'],
        [400, 400, '50.0', 'node'],
    ], { count: 1, detail: '200:15.0 self=400 skipped=none' }],
];

test('HFIX A4 busyOf: the chain breaks DEEPER (listed ancestors, then a missing row): the busy node above the break is COUNTED, the busy node below it is skipped', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    for (const [label, rows, want] of BROKEN.slice(0, 2)) assert.deepEqual(busyOf(psText(rows), 400), want, label);
});

test('HFIX A4 busyOf: a cycle that does not include the own pid ends at the pid already listed; own ppid == own pid lists the own pid once', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    for (const [label, rows, want] of BROKEN.slice(2)) assert.deepEqual(busyOf(psText(rows), 400), want, label);
});

test('HFIX A4 control: a fail-OPEN reference (an unrooted chain excuses every busy node) reads a lower count on every broken-chain fixture (pure, no tool)', () => {
    assert.equal(BROKEN.length, 6);
    for (const [label, rows, want] of BROKEN) {
        assert.deepEqual(refBusy(rows, 400), want, label + ': the reference disagrees with the literal');
        const open = refBusy(rows, 400, { open: true });
        assert.ok(want.count >= 1 && open.count < want.count, label + ': fail-open reads ' + open.count + ', fail-closed ' + want.count);
    }
    // on a chain that does reach pid 1 the two readings agree: only a broken chain tells them apart
    assert.deepEqual(refBusy(CHAIN, 400, { open: true }), refBusy(CHAIN, 400));
});

// AS-BUILT where H1 is silent: the own pid "400" (a string) is not coerced, so it reads `not in ps output`
// although the text has a row 400. The other own pids have no row, which H1 names (count null).
test('HFIX A4 busyOf: an own pid that is null / undefined / NaN / -1 / 400.5 / "400" / 2^53 and a text that is null / undefined / blank give count null (never 0)', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const owns = [null, undefined, NaN, -1, 400.5, '400', 2 ** 53, Infinity];
    for (let i = 0; i < owns.length; i++) {
        const r = busyOf(psText(CHAIN), owns[i]);
        assert.equal(r.count, null, 'own pid ' + i + ': count');
        assert.match(r.detail, /^own pid .* not in ps output$/, 'own pid ' + i + ': detail');
    }
    const texts = [null, undefined, 0, NaN, '\n', ' \n\t\n\n'];
    for (let i = 0; i < texts.length; i++) {
        const r = busyOf(texts[i], 400);
        assert.equal(r.count, null, 'text ' + i + ': count');
        assert.match(r.detail, /^ps output not understood/, 'text ' + i + ': detail');
        assert.ok(!/[\r\n]/.test(r.detail), 'text ' + i + ': a one-line reason');
    }
});

// AS-BUILT where H1 is silent: H1 gives no pcpu grammar beyond "`,` may be the decimal mark". That `10`,
// `100` and `9` are read (and printed as given) and that `1e2`, `.5` and `5.` make the text not understood
// is what the tool's row pattern does, not a contract.
test('HFIX A4 busyOf: pids at 2^30, 2^31 - 1, 2^31, 2^32 - 1, 2^32 and 2^53 - 1 are walked and printed exactly; pcpu 10 counts, 9 and 9,99 do not; a malformed pcpu gives count null', () => {
    const busyOf = need(AB, 'busyOf', 'HeapAB');
    const big = [
        [1, 0, '0.0', 'init'],
        [1073741824, 1, '0.0', 'zsh'],
        [2147483647, 1073741824, '10.0', 'node'],
        [2147483648, 2147483647, '0.0', 'sh'],
        [4294967295, 2147483648, '0.0', 'sh'],
        [4294967296, 4294967295, '12.5', 'node'],
        [9007199254740991, 4294967296, '5.0', 'node'],
        [9007199254740990, 1, '10.0', 'node'],
    ];
    const wantBig = {
        count: 1,
        detail: '9007199254740990:10.0 self=9007199254740991,4294967296,4294967295,2147483648,2147483647,1073741824,1 skipped=2147483647:10.0,4294967296:12.5',
    };
    assert.equal(2 ** 53 - 1, 9007199254740991);
    assert.deepEqual(busyOf(psText(big), 9007199254740991), wantBig);
    assert.deepEqual(refBusy(big, 9007199254740991), wantBig, 'the reference disagrees with the literal');
    const cpu = [[1, 0, '0.0', 'init'], [400, 1, '0', 'node'], [10, 1, '10', 'node'], [11, 1, '9,99', 'node'], [12, 1, '10,0', 'node'], [13, 1, '100', 'node'], [15, 1, '9', 'node']];
    assert.deepEqual(busyOf(psText(cpu), 400), { count: 3, detail: '10:10,12:10.0,13:100 self=400,1 skipped=none' });
    for (const bad of ['1e2', '-1.0', '.5', '5.', 'NaN', '']) {
        const r = busyOf(psText(CHAIN) + psText([[900, 1, bad, 'node']]), 400);
        assert.equal(r.count, null, 'pcpu ' + JSON.stringify(bad) + ': count');
        assert.match(r.detail, /^ps output not understood/, 'pcpu ' + JSON.stringify(bad) + ': detail');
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

// The argv record of the fake ps (p13; review r2 NIT a, survivors M3 and M4): the script APPENDS one argv
// element per line on every call, so `calls` calls with `args` read (args.join('\n') + '\n').repeat(calls),
// byte for byte. Returns the list of problems (empty = ok).
function argvRecordProblems(text, args, calls) {
    if (typeof text !== 'string') return ['the record is not a string'];
    const p = [];
    if (!text.endsWith('\n')) p.push('the record does not end with a newline');
    const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
    const want = args.length * calls;
    if (lines.length !== want) p.push(lines.length + ' argv lines, want ' + want + ' (' + calls + ' calls of ' + args.length + ' arguments)');
    for (let i = 0; i < Math.min(lines.length, want); i++) {
        if (lines[i] === args[i % args.length]) continue;
        p.push('line ' + (i + 1) + ' is ' + JSON.stringify(lines[i]) + ', want ' + JSON.stringify(args[i % args.length]));
        break;
    }
    return p;
}

test('HFIX A4 control: the argv-record checker passes five whole calls only (pure, no tool): joined arguments, the old arguments four times, four calls, six calls all fail', () => {
    const H1_ARGS = ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'pcpu=', '-o', 'comm='];
    const OLD_ARGS = ['-A', '-o', 'pid=', '-o', 'pcpu=', '-o', 'comm='];
    const rec = (args, calls) => (args.join('\n') + '\n').repeat(calls);
    const good = rec(H1_ARGS, 5);
    assert.equal(good.split('\n').length - 1, 45, '5 calls of 9 arguments are 45 lines');
    assert.deepEqual(argvRecordProblems(good, H1_ARGS, 5), [], 'the good record must pass');
    const bad = [
        ['M3: one argument per call, the list joined by spaces', (H1_ARGS.join(' ') + '\n').repeat(5)],
        ['M4: the old three-column arguments four times, then the right ones', rec(OLD_ARGS, 4) + rec(H1_ARGS, 1)],
        ['the old arguments on the LAST call only', rec(H1_ARGS, 4) + rec(OLD_ARGS, 1)],
        ['four calls', rec(H1_ARGS, 4)],
        ['six calls', rec(H1_ARGS, 6)],
        ['one call (what a `>` record keeps)', rec(H1_ARGS, 1)],
        ['no call', ''],
        ['five calls without an argument', '\n'.repeat(5)],
        ['the last newline missing', good.slice(0, -1)],
        ['an empty argument more on the last call', good + '\n'],
        ['two arguments swapped in the third call', rec(H1_ARGS, 2) + rec(['-A', '-o', 'ppid=', '-o', 'pid=', '-o', 'pcpu=', '-o', 'comm='], 1) + rec(H1_ARGS, 2)],
        ['a trailing blank on one argument', good.replace('comm=\n', 'comm= \n')],
        ['not a string', null],
    ];
    for (const [label, text] of bad) {
        assert.notDeepEqual(argvRecordProblems(text, H1_ARGS, 5), [], label + ' must be flagged');
        assert.notEqual(text, good, label);
    }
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
        // one argv element per line, appended: every call and every argument boundary is on record
        'printf "%s\\n" "$@" >> "' + join(dir, 'args.txt') + '"',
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
    // the whole record, untrimmed: 5 calls (one per BUSY line), each with exactly the PS_ARGS elements
    const record = readFileSync(join(dir, 'args.txt'), 'utf8');
    assert.deepEqual(argvRecordProblems(record, AB.PS_ARGS, 5), [], 'the argv record of the fake ps');
    assert.equal(record, (AB.PS_ARGS.join('\n') + '\n').repeat(5));
    const lines = String(r.stdout).split('\n').filter((l) => l.startsWith('BUSY '));
    assert.equal(lines.length, 5, 'BUSY lines:\n' + lines.join('\n'));
    const re = new RegExp('^BUSY at=\\S+ count=1 detail=77004:55\\.0 self=' + pid + ',77003,77002(,77001)? skipped=77002:10\\.9$');
    for (const l of lines) assert.match(l, re);
    assert.deepEqual(readdirSync(tmp).filter((x) => x.startsWith('logn-heapab-')), [], 'check left a staged dir behind');
});

// B20 (p12 review survivor): busyProbe's null -> `count=unknown` path, end to end. The fake ps lists its own
// parent -- the tool's pid -- twice with two different ppids (ruling F1-Q1), so every BUSY line must read
// count=unknown with the named conflict; a probe that maps null to 0, or a busyOf that keeps the first row,
// prints a number instead. Per the tool header, a BUSY line is printed, never judged: check still exits 0.
test('HFIX A4 E2E (B20): a fake ps that lists the tool pid under two ppids makes `HeapAB.mjs check` print 5 BUSY lines with count=unknown and the conflict, exit 0', { skip: SPAWN_SKIP || PS_SKIP }, () => {
    const dir = scratch('hfix-fakeps-dup-');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const script = [
        '#!/bin/sh',
        'echo "$PPID" > "' + join(dir, 'ppid.txt') + '"',
        'printf "%s\\n" "$@" >> "' + join(dir, 'args.txt') + '"',
        'echo "$PPID 77003 20.0 node"',
        'echo "77003 1 0.0 sh"',
        'echo "77004 1 55.0 node"',
        'echo "$PPID 77009 20.0 node"',
        '',
    ].join('\n');
    writeFileSync(join(bin, 'ps'), script);
    chmodSync(join(bin, 'ps'), 0o755);
    const tmp = scratch('hfix-check-dup-tmp-');
    const env = cleanEnv({ PATH: bin + delimiter + (process.env.PATH || ''), TMPDIR: tmp, TMP: tmp, TEMP: tmp });
    const r = spawnSync(process.execPath, [TOOL, 'check'], {
        encoding: 'utf8', timeout: SPAWN_TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT, env, maxBuffer: 64 << 20,
    });
    assert.equal(r.error, undefined, 'spawn failed or timed out: ' + String(r.error));
    const pid = readFileSync(join(dir, 'ppid.txt'), 'utf8').trim();
    assert.match(pid, /^\d+$/, 'the fake ps never ran');
    assert.deepEqual(argvRecordProblems(readFileSync(join(dir, 'args.txt'), 'utf8'), AB.PS_ARGS, 5), [], 'the argv record of the fake ps');
    const lines = String(r.stdout).split('\n').filter((l) => l.startsWith('BUSY '));
    assert.equal(lines.length, 5, 'BUSY lines:\n' + lines.join('\n'));
    const want = ' count=unknown detail=pid ' + pid + ' listed twice with ppid 77003 and 77009';
    for (const l of lines) {
        assert.match(l, /^BUSY at=\S+ count=/);
        assert.equal(l.slice(l.indexOf(' count=')), want, l);
    }
    // the lines read back as null counts with the same detail
    const back = parseLog(lines.join('\n') + '\n').busy;
    assert.equal(back.length, 5);
    for (const b of back) assert.deepEqual([b.count, b.detail], [null, want.slice(' count=unknown detail='.length)]);
    // the tool's exit code with an unknown count (header: BUSY lines are labelled by the orchestrator)
    assert.equal(r.status, 0, 'check exit ' + r.status + '\n' + tail(r));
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
