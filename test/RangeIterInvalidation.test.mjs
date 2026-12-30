/**
 * @zakkster/lite-logn -- rangeIter version-stamp invalidation (RESEARCH 22.10), node:test.
 *
 * GATES: a `rangeIter` generator on SkipList / Treap / Scapegoat / SplayTree / SortedArray / BPlusTree
 * checks the structure's version on EVERY resume, before it tests the end of the window. For Treap and Scapegoat the
 * A1S tests also gate "no successor() call after a change" (spy); SkipList is covered by the cells only
 * (there is no method to spy on). So
 * a mutation made mid-iteration (clear / delete of the rest / insert, A1 rows a) or right after the LAST
 * key (A2 rows b) makes the next next() throw '[lite-logn] <Class> mutated during iteration' instead of
 * finishing silently. Also pinned (both builds, no regression): created-but-unstarted iterators (A3),
 * break / return() / done-stays-done (A4), no false positive (A5), window parity against a sorted JS
 * array (A6), the frozen build's exact silent cells = the teeth (A7), and generator retention (A8, child
 * process test/tools/RangeIterRetentionChild.mjs with lite-leak). A9 (0 B/op) is `npm run torture`.
 * BPlusTree is in the LIVE loops only (the frozen build has no such class); its 0..9 fixture is one leaf,
 * so E18 (ADR 0024, keys 1..18, leaves [1] [2..17] [18]) covers writes after a walk has crossed a link.
 *
 * Tier: DETERMINISTIC. Every expected value comes from a sorted JS array or a constant of the spec
 * (.handoff/PLAN-rif.md A1-A8), never from a class method. Seeded mulberry32, independent streams for
 * keys / ops / windows, asserted coverage floors.
 *
 * Frozen build: `git show ab448e016b34e1e1b301ca71eb46598051418ba4:LogN.js` (tag v1.6.3, byte-identical
 * to 633eb0a), sha256-pinned, imported from a mkdtemp folder (skip ONLY for missing git / absent commit).
 * Live-build tests (`../LogN.js`) never skip.
 *
 * REVERT EXPECTATION (A7): with LogN.js reverted to that build, EXACTLY 16 tests fail -- the 14 live
 * "A1 ..." / "A2 ..." cells named in SILENT below (SkipList a2 b1 b2 b3; Treap a1 a2 b1 b2 b3; Scapegoat
 * a1 a2 b1 b2 b3) plus "A1S Treap no successor call after a change" and "A1S Scapegoat no successor call
 * after a change" (the frozen build calls successor() on resume before its check); every other test of the
 * five classes passes. The reverted file also has no BPlusTree, so on top of those 16 every "live
 * BPlusTree" / BPlusTree test, the A6 live total and A8 (the child imports BPlusTree) fail.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as LIVE from '../LogN.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const FROZEN_REF = 'ab448e016b34e1e1b301ca71eb46598051418ba4';
const FROZEN_SHA256 = '3af51d697ffc40bae6a467eda523c3a021dd5bc41a51a0bd6cbb7e88589cbf97';
const CHILD = join(ROOT, 'test', 'tools', 'RangeIterRetentionChild.mjs');
const sha = (b) => createHash('sha256').update(b).digest('hex');

// --- frozen build: git show + sha256 pin + mkdtemp + dynamic import ----------------------------
// `git show <ref>:<file>` with cwd = package root. { buf } on success; { skip: reason } ONLY for a
// missing git binary, no repository, or an absent commit; every other failure throws.
// The commit is asked for on its own (`git cat-file -e <full sha>`: exit 1 and no output when the
// object is absent), because `git show <40 hex>:<path>` cannot tell an absent commit from a path
// that a present commit lacks: git words the first "path 'LogN.js' exists on disk, but not in
// '<sha>'", which no "unknown revision / bad object" pattern matches.
let gitCache = null;
function gitShow() {
    if (gitCache) return gitCache;
    const ref = FROZEN_REF, file = 'LogN.js';
    const opt = { cwd: ROOT, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 };
    const has = spawnSync('git', ['cat-file', '-e', ref], opt);
    if (has.error && has.error.code === 'ENOENT') return (gitCache = { skip: 'git is missing' });
    if (has.error || has.status === null) throw new Error('git cat-file failed: ' + (has.error ? has.error.message : 'signal ' + has.signal));
    if (has.status !== 0) {
        const err = String(has.stderr).trim();
        if (has.status === 1 && err === '') return (gitCache = { skip: 'commit ' + ref + ' is absent (shallow clone): git cat-file -e exits 1' });
        if (/not a git repository/i.test(err)) return (gitCache = { skip: 'no git history: ' + err.split('\n')[0] });
        throw new Error('git cat-file failed (' + has.status + '): ' + err);
    }
    const r = spawnSync('git', ['show', ref + ':' + file], opt);
    if (r.error || r.status === null) throw new Error('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    if (r.status !== 0) throw new Error('git show failed (' + r.status + '): ' + String(r.stderr));
    return (gitCache = { buf: r.stdout });
}
async function loadFrozen() {
    const g = gitShow();
    if (g.skip) return { skip: g.skip };
    assert.equal(sha(g.buf), FROZEN_SHA256, 'git show ' + FROZEN_REF + ':LogN.js bytes differ from the pin');
    const tmp = mkdtempSync(join(tmpdir(), 'logn-rif-frozen-'));
    try {
        const f = join(tmp, 'LogN.mjs');
        writeFileSync(f, g.buf);
        return { mod: await import(pathToFileURL(f).href) };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}
const FROZEN = await loadFrozen();
const FSKIP = FROZEN.skip || false;

// --- helpers ----------------------------------------------------------------------------------
// the frozen build has the first five only; BPlusTree runs in the live loops
const FROZEN_CLASSES = ['SkipList', 'Treap', 'Scapegoat', 'SplayTree', 'SortedArray'];
const CLASSES = [...FROZEN_CLASSES, 'BPlusTree'];
const msgOf = (cls) => '[lite-logn] ' + cls + ' mutated during iteration';
const DONE = { value: undefined, done: true };
const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function empty(mod, cls, cap) {
    const c = cap || 32;
    if (cls === 'SkipList') return new mod.SkipList(c, 7);
    if (cls === 'Treap') return new mod.Treap(c, 11);
    return new mod[cls](c);
}
// keys 0..9 via set(k, k), capacity 32
function make(mod, cls) {
    const m = empty(mod, cls);
    for (let k = 0; k <= 9; k++) m.set(k, k);
    return m;
}
function eqArr(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
}

// A1 rows a (after key 2) and A2 rows b (after key 9)
const CELLS = [
    { id: 'a1', grp: 'A1', label: 'clear after key 2', at: 2, want: [0, 1, 2], act: (m) => m.clear() },
    { id: 'a2', grp: 'A1', label: 'delete 3..9 after key 2', at: 2, want: [0, 1, 2], act: (m) => { for (let k = 3; k <= 9; k++) m.delete(k); } },
    { id: 'a3', grp: 'A1', label: 'set 3.5 after key 2', at: 2, want: [0, 1, 2], act: (m) => m.set(3.5, 1) },
    { id: 'b1', grp: 'A2', label: 'set 9 after key 9', at: 9, want: ALL, act: (m) => m.set(9, 99) },
    { id: 'b2', grp: 'A2', label: 'delete 0 after key 9', at: 9, want: ALL, act: (m) => m.delete(0) },
    { id: 'b3', grp: 'A2', label: 'set 100 after key 9', at: 9, want: ALL, act: (m) => m.set(100, 1) },
];
// Drive rangeIter(0, 9) with next(); after the key `at` is received apply `act`. Returns what was yielded and
// the message of the throw that ended the iteration (null = it finished silently).
function runCell(mod, cls, cell) {
    const m = make(mod, cls);
    const it = m.rangeIter(0, 9);
    const got = [];
    let threw = null;
    for (let n = 0; ; n++) {
        if (n > 64) throw new Error('rangeIter yielded more than 64 values (looping build?)');
        let r;
        try { r = it.next(); } catch (e) { threw = e.message; break; }
        if (r.done) break;
        got.push(r.value);
        if (r.value === cell.at) cell.act(m);
    }
    return { got, threw };
}
// A1S (live): Treap / Scapegoat must not call successor() on a changed structure (spy on the instance)
for (const cls of ['Treap', 'Scapegoat']) {
    test('A1S ' + cls + ' no successor call after a change', () => {
        for (const cell of CELLS) {
            const m = make(LIVE, cls);
            const it = m.rangeIter(0, 9);
            let calls = 0, changed = false, before = 0, after = 0;
            m.successor = function (k) {
                calls++;
                return Object.getPrototypeOf(m).successor.call(this, k);
            };
            let threw = null;
            for (let n = 0; ; n++) {
                if (n > 64) throw new Error('rangeIter yielded more than 64 values (looping build?)');
                let r;
                try { r = it.next(); } catch (e) { threw = e.message; break; }
                if (r.done) break;
                if (r.value === cell.at) { before = calls; cell.act(m); changed = true; calls = 0; }
            }
            after = calls;
            assert.ok(changed, cell.id + ': the change ran');
            assert.equal(threw, msgOf(cls), cell.id + ': throw message');
            assert.equal(after, 0, cell.id + ': successor() calls after the change');
            assert.ok(before >= 1, cell.id + ': control, successor() was called before the change (spy is wired)');
        }
    });
}
// A7 teeth: the frozen build's silent cells (SPEC A7), the other 16 throw
const SILENT = {
    SkipList: ['a2', 'b1', 'b2', 'b3'],
    Treap: ['a1', 'a2', 'b1', 'b2', 'b3'],
    Scapegoat: ['a1', 'a2', 'b1', 'b2', 'b3'],
    SplayTree: [],
    SortedArray: [],
};

// --- A1 / A2 (live, never skipped): 36 cells; 14 of them fail on the frozen build ---------------
for (const cls of CLASSES) {
    for (const cell of CELLS) {
        test(cell.grp + ' ' + cls + ' ' + cell.id + ' ' + cell.label, () => {
            const r = runCell(LIVE, cls, cell);
            assert.deepStrictEqual(r.got, cell.want, 'yielded keys');
            assert.equal(r.threw, msgOf(cls), 'must throw exactly the mutated-during-iteration message');
        });
    }
}

// --- A3 (unchanged behaviour, both builds): mutate an iterator that was never started --------------
const A3 = [
    { label: 'set 5.5', act: (m) => m.set(5.5, 1), want: [0, 1, 2, 3, 4, 5, 5.5, 6, 7, 8, 9] },
    { label: 'clear', act: (m) => m.clear(), want: [] },
    { label: 'delete 3..9', act: (m) => { for (let k = 3; k <= 9; k++) m.delete(k); }, want: [0, 1, 2] },
];
function defineBoth(name, fn) {
    for (const cls of CLASSES) {
        test('live ' + cls + ' ' + name, () => fn(LIVE, cls));
        if (!FROZEN_CLASSES.includes(cls)) continue;
        test('frozen ' + cls + ' ' + name, { skip: FSKIP }, () => fn(FROZEN.mod, cls));
    }
}
for (const c of A3) {
    for (const cls of CLASSES) {
        const f = (mod) => {
            const m = make(mod, cls);
            const it = m.rangeIter(0, 9); // created, not started
            c.act(m);
            assert.deepStrictEqual([...it], c.want, 'unstarted iterator sees the mutated structure, no throw');
        };
        test('A3 live ' + cls + ' c ' + c.label + ' before first next', () => f(LIVE));
        if (FROZEN_CLASSES.includes(cls)) {
            test('A3 frozen ' + cls + ' c ' + c.label + ' before first next', { skip: FSKIP }, () => f(FROZEN.mod));
        }
    }
}

// --- A4 (both builds): break, return(), done stays done ---------------------------------------------
defineBoth('A4 d break at key 4 leaves the map intact', (mod, cls) => {
    const m = make(mod, cls);
    const seen = [];
    for (const k of m.rangeIter(0, 9)) { seen.push(k); if (k === 4) break; }
    assert.deepStrictEqual(seen, [0, 1, 2, 3, 4]);
    assert.equal(m.size, 10);
    assert.deepStrictEqual([...m.rangeIter(0, 9)], ALL);
});
defineBoth('A4 d return() closes; later mutations never throw', (mod, cls) => {
    const m = make(mod, cls);
    const it = m.rangeIter(0, 9);
    it.next(); it.next(); it.next();
    assert.deepStrictEqual(it.return(), DONE);
    m.set(3.5, 1);
    m.delete(0);
    assert.deepStrictEqual(it.next(), DONE);
    assert.deepStrictEqual(it.next(), DONE);
});
defineBoth('A4 d after an A1 throw next() returns done and does not throw again', (mod, cls) => {
    const m = make(mod, cls);
    const it = m.rangeIter(0, 9);
    assert.deepStrictEqual([it.next().value, it.next().value, it.next().value], [0, 1, 2]);
    m.set(3.5, 1);
    assert.throws(() => it.next(), { message: msgOf(cls) });
    assert.deepStrictEqual(it.next(), DONE);
    assert.deepStrictEqual(it.next(), DONE);
});

// --- A5 (both builds): no false positive --------------------------------------------------------------
defineBoth('A5 e empty and non-matching windows yield nothing', (mod, cls) => {
    const e = empty(mod, cls);
    assert.deepStrictEqual([...e.rangeIter(-Infinity, Infinity)], []);
    const m = make(mod, cls);
    assert.deepStrictEqual([...m.rangeIter(20, 30)], []);
    assert.deepStrictEqual([...m.rangeIter(3.25, 3.75)], []);
    assert.deepStrictEqual([...m.rangeIter(-Infinity, -1)], []);
});
defineBoth('A5 e a finished iterator stays done after set / clear', (mod, cls) => {
    const m = make(mod, cls);
    const w = m.rangeIter(20, 30);
    assert.deepStrictEqual(w.next(), DONE);
    m.set(25, 1);
    assert.deepStrictEqual(w.next(), DONE);
    const d = m.rangeIter(0, 9);
    const got = [];
    for (let r = d.next(); !r.done; r = d.next()) got.push(r.value);
    assert.deepStrictEqual(got, ALL);
    m.clear();
    assert.deepStrictEqual(d.next(), DONE);
});
for (const cls of CLASSES.filter((c) => c !== 'SplayTree')) { // SplayTree.get splays and bumps the version by design
    const f = (mod) => {
        const m = make(mod, cls);
        const got = [];
        for (const k of m.rangeIter(0, 9)) {
            got.push(k);
            if (k === 2) { assert.equal(m.get(5), 5); assert.equal(m.size, 10); }
        }
        assert.deepStrictEqual(got, ALL, 'get / size mid-iteration are reads, no throw');
    };
    test('A5 live ' + cls + ' e get and size mid-iteration are not mutations', () => f(LIVE));
    if (FROZEN_CLASSES.includes(cls)) {
        const name = 'A5 frozen ' + cls + ' e get and size mid-iteration are not mutations';
        test(name, { skip: FSKIP }, () => f(FROZEN.mod));
    }
}

// --- A6 (both builds): window parity against a sorted JS array ----------------------------------------
const P_SEEDS = [1, 2, 3, 4];
const P_SIZES = [0, 1, 2, 31, 500, 1000];
function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
}
// Three independent streams per (seed, size): keys, ops (shuffle / delete choice), windows.
function parity(mod, cls) {
    let windows = 0, nonEmpty = 0, longest = 0;
    const bad = [];
    for (const seed of P_SEEDS) {
        for (const n of P_SIZES) {
            const rk = mulberry32((seed * 0x9E3779B1 + n * 7919 + 1) >>> 0);
            const ro = mulberry32((seed * 0x85EBCA6B + n * 104729 + 2) >>> 0);
            const rw = mulberry32((seed * 0xC2B2AE35 + n * 15485863 + 3) >>> 0);
            const keys = [];
            const seen = new Set();
            while (keys.length < n) {
                const k = Math.round(rk() * 40000 - 20000) / 4 + 0; // + 0 folds -0 into 0
                if (!seen.has(k)) { seen.add(k); keys.push(k); }
            }
            const m = empty(mod, cls, 1024);
            const order = keys.slice();
            shuffle(order, ro);
            for (let i = 0; i < order.length; i++) m.set(order[i], order[i]);
            const pick = keys.slice();
            shuffle(pick, ro);
            const del = pick.slice(0, n >> 2);
            const gone = new Set(del);
            for (let i = 0; i < del.length; i++) m.delete(del[i]);
            const ref = keys.filter((k) => !gone.has(k)).sort((a, b) => a - b);
            const wins = [];
            for (let i = 0; i < 20; i++) {
                let a = rw() * 10400 - 5200, b = rw() * 10400 - 5200;
                if (i & 1) { a = Math.round(a * 4) / 4 + 0; b = Math.round(b * 4) / 4 + 0; }
                wins.push(a <= b ? [a, b] : [b, a]);
            }
            const kk = ref.length ? ref[Math.floor(rw() * ref.length)] : 0;
            const mn = ref.length ? ref[0] : 0, mx = ref.length ? ref[ref.length - 1] : 0;
            wins.push([-Infinity, Infinity], [kk, kk], [kk + 0.125, kk + 0.125], [mx + 1, Infinity], [-Infinity, mn]);
            assert.equal(wins.length, 25);
            for (const [lo, hi] of wins) {
                const exp = ref.filter((k) => lo <= k && k <= hi);
                const got = [...m.rangeIter(lo, hi)];
                windows++;
                if (exp.length) nonEmpty++;
                if (exp.length > longest) longest = exp.length;
                if (!eqArr(got, exp)) bad.push(cls + ' seed ' + seed + ' n ' + n + ' [' + lo + ',' + hi + '] got ' + got.length + ' want ' + exp.length);
            }
        }
    }
    return { windows, nonEmpty, longest, bad };
}
const LIVE_WINDOWS = {};
for (const cls of CLASSES) {
    const check = (r) => {
        assert.deepStrictEqual(r.bad, [], 'window mismatches vs the sorted reference');
        assert.equal(r.windows, 600, 'window counter: 4 seeds x 6 sizes x 25');
        assert.ok(r.nonEmpty >= 200, 'coverage floor: >= 200 non-empty windows, got ' + r.nonEmpty);
        assert.ok(r.longest >= 500, 'coverage floor: a window of >= 500 keys, got ' + r.longest);
    };
    test('A6 live ' + cls + ' f 600 windows match the sorted reference', () => {
        const r = parity(LIVE, cls);
        LIVE_WINDOWS[cls] = r.windows;
        check(r);
    });
    if (FROZEN_CLASSES.includes(cls)) {
        test('A6 frozen ' + cls + ' f 600 windows match the sorted reference', { skip: FSKIP },
            () => check(parity(FROZEN.mod, cls)));
    }
}
test('A6 live total is exactly 3600 windows over the six classes', () => {
    let t = 0;
    for (const cls of CLASSES) { assert.equal(LIVE_WINDOWS[cls], 600, cls); t += LIVE_WINDOWS[cls]; }
    assert.equal(t, 3600);
});
test('A6 control: the reference minus its last element is reported as a mismatch', () => {
    const ref = [1, 2, 3, 4];
    assert.equal(eqArr(ref, ref), true);
    assert.equal(eqArr(ref, ref.slice(0, -1)), false);
    assert.equal(eqArr([], [1]), false);
});

// --- A7 (frozen build): the teeth ---------------------------------------------------------------------
const classify = (r) => (r.threw === null ? 'silent' : 'threw');
const alwaysThrew = () => 'threw'; // must-fail control detector
let silentTotal = 0;
for (const cls of FROZEN_CLASSES) {
    for (const cell of CELLS) {
        const silent = SILENT[cls].includes(cell.id);
        if (silent) silentTotal++;
        test('A7 frozen ' + cls + ' ' + cell.id + ' is ' + (silent ? 'SILENT (the defect)' : 'a throw'), { skip: FSKIP }, () => {
            const r = runCell(FROZEN.mod, cls, cell);
            assert.deepStrictEqual(r.got, cell.want, 'yielded keys');
            if (silent) {
                assert.equal(classify(r), 'silent', 'the frozen build finishes without a throw');
                assert.equal(r.threw, null);
            } else {
                assert.equal(classify(r), 'threw');
                assert.equal(r.threw, msgOf(cls));
            }
        });
    }
}
test('A7 exactly 14 frozen cells are silent', { skip: FSKIP }, () => {
    let n = 0;
    for (const cls of FROZEN_CLASSES) {
        for (const cell of CELLS) if (classify(runCell(FROZEN.mod, cls, cell)) === 'silent') n++;
    }
    assert.equal(n, 14);
    assert.equal(silentTotal, 14);
});
test('A7 control: the 14 silent-cell assertions fail against a detector that always reports "threw"', { skip: FSKIP }, () => {
    let failed = 0;
    for (const cls of FROZEN_CLASSES) {
        for (const cell of CELLS) {
            if (!SILENT[cls].includes(cell.id)) continue;
            const r = runCell(FROZEN.mod, cls, cell);
            assert.equal(classify(r), 'silent'); // the real detector passes ...
            try { assert.equal(alwaysThrew(r), 'silent'); } catch { failed++; } // ... the broken one must not
        }
    }
    assert.equal(failed, 14);
});
test('frozen pin: sha256 of git show ' + FROZEN_REF.slice(0, 7) + ':LogN.js', { skip: FSKIP }, () => {
    assert.equal(sha(gitShow().buf), FROZEN_SHA256);
});

// --- E18 (live, BPlusTree only): a walk that crosses leaf links ---------------------------------------
// 2..18 rising then 1 at capacity 64 gives leaves [1] [2..17] [18] (ADR 0024 D-BP5 / D-BP7).
const E18 = Array.from({ length: 18 }, (_, i) => i + 1);
function makeE18() {
    const m = new LIVE.BPlusTree(64);
    for (let k = 2; k <= 18; k++) m.set(k, 2 * k);
    m.set(1, 2);
    return m;
}
test('E18 BPlusTree the fixture is three leaves and an unwritten walk yields 1..18', () => {
    const m = makeE18();
    const lens = [];
    for (let leaf = m._firstLeaf; leaf !== -1; leaf = m._lNext[leaf]) {
        assert.ok(lens.length < 18, 'leaf chain loops');
        lens.push(m._lLen[leaf]);
    }
    assert.deepStrictEqual(lens, [1, 16, 1]);
    assert.deepStrictEqual([...m.rangeIter(-Infinity, Infinity)], E18);
});
test('E18 BPlusTree a write before the first next() is seen, without a throw', () => {
    const m = makeE18();
    const it = m.rangeIter(-Infinity, Infinity);
    m.delete(1);
    assert.deepStrictEqual([...it], E18.slice(1));
});
const E18_WRITES = [
    { label: 'set(2, 0)', act: (m) => m.set(2, 0) },
    { label: 'delete(1)', act: (m) => m.delete(1) },
    { label: 'clear()', act: (m) => m.clear() },
];
// after key 1 and key 17 the next key is in the next leaf; 18 is the last key
for (const at of [1, 17, 18]) {
    for (const w of E18_WRITES) {
        test('E18 BPlusTree ' + w.label + ' after key ' + at + ' makes the next next() throw, then done', () => {
            const m = makeE18();
            const it = m.rangeIter(-Infinity, Infinity);
            for (let i = 0; i < at; i++) assert.deepStrictEqual(it.next(), { value: E18[i], done: false });
            w.act(m);
            assert.throws(() => it.next(), { name: 'Error', message: msgOf('BPlusTree') });
            assert.deepStrictEqual(it.next(), DONE);
        });
    }
}

// --- A8 (live): generator retention, in a child process with lite-leak ----------------------------------
test('A8 retention: 6 classes x 3 cycles x 512 generators all finalize (size 0), control reads 512', () => {
    const r = spawnSync(process.execPath, ['--expose-gc', CHILD], {
        cwd: ROOT, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL',
        stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 20,
    });
    const diag = 'status ' + r.status + ' signal ' + r.signal + ' error ' + (r.error ? r.error.message : 'none') + '\n' + r.stderr + r.stdout;
    assert.equal(r.status, 0, diag);
    const lines = r.stdout.trim().split('\n');
    const o = JSON.parse(lines[lines.length - 1]);
    assert.equal(o.readings.length, 18, diag);
    assert.deepStrictEqual(o.readings, new Array(18).fill(0), 'tracker.size() after every cycle');
    assert.deepStrictEqual(o.thrown, new Array(18).fill(256), 'the 256 invalidated generators per cycle did throw');
    assert.equal(o.control, 512, 'control: referenced generators stay tracked');
});
