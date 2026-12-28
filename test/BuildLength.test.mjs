/**
 * @zakkster/lite-logn -- the length door of MinMaxHeap.build and SortedArray.build (#79) and of
 * BinaryHeap.build and QuadHeap.build (BHQ-LEN), node:test.
 *
 * GATES: a `length` that is not an integer in range is a tagged throw of an exact class and text, before any
 * entry is read. In v1.6.4 and before, MinMaxHeap.build took -1, -0, 2.5 and -Infinity as its count, and a
 * fractional length above 1 failed inside SortedArray.build's `new Array(n)` with an untagged error.
 * BinaryHeap.build and QuadHeap.build took the same four lengths up to 403197b.
 * Also gated: valid builds and every other refusal match the frozen build.
 *
 * Tier: DETERMINISTIC. Expected values are constants of the spec or come from a sorted JS array. Seeded.
 *
 * Frozen build: `git show 717e96caff48acfb2d2cbcff0e360bc580afc890:LogN.js`, sha256-pinned, imported from a
 * mkdtemp folder (its tests skip ONLY for missing git / absent commit). Live-build tests never skip.
 *
 * REVERT EXPECTATION (measured): with LOGN_REJECT_LIB=<absolute path of that build>, 27 of 71 tests fail:
 * MinMaxHeap, BinaryHeap and QuadHeap length -1, -0.5, -0, 0.5, 2.5, -Infinity, "missing entry" and
 * "length getter"; SortedArray length 2.5 and "length getter"; and the override test itself.
 * With the LogN.js of 403197b: 17 of 71 (the BinaryHeap and QuadHeap 8 each, and the override test).
 * With both heap doors in place: 70 of 70 pass.
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on a mutant; that run can never pass.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const override = process.env.LOGN_REJECT_LIB;
let libPath = fileURLToPath(new URL('../LogN.js', import.meta.url));
if (override !== undefined) {
    if (!isAbsolute(override) || !/\.(mjs|js)$/.test(override) || !existsSync(override)) {
        throw new Error('LOGN_REJECT_LIB must be an absolute path of an existing .mjs / .js copy: ' + override);
    }
    libPath = override;
    test('override build, not a gate verdict', () => assert.fail('LOGN_REJECT_LIB is set: ' + override));
}
const { BinaryHeap, MinMaxHeap, QuadHeap, SortedArray } = await import(pathToFileURL(libPath).href);

// --- frozen build: git show + sha256 pin + mkdtemp + dynamic import (as RangeIterInvalidation) ------------
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const FROZEN_REF = '717e96caff48acfb2d2cbcff0e360bc580afc890';
const FROZEN_SHA256 = '48d851c79bd930454208f21e07cc3140bc5f82d0e5f445e8c1e01684bdf9ef91';
const sha = (b) => createHash('sha256').update(b).digest('hex');

// { buf } on success; { skip: reason } ONLY for a missing git binary, no repository, or an absent commit;
// every other failure throws. The commit is asked for on its own (`git cat-file -e`: exit 1 and no output
// when the object is absent), because `git show <ref>:<path>` words that case like a missing path.
function gitShow() {
    const opt = { cwd: ROOT, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 };
    const has = spawnSync('git', ['cat-file', '-e', FROZEN_REF], opt);
    if (has.error && has.error.code === 'ENOENT') return { skip: 'git is missing' };
    if (has.error || has.status === null) {
        throw new Error('git cat-file failed: ' + (has.error ? has.error.message : 'signal ' + has.signal));
    }
    if (has.status !== 0) {
        const err = String(has.stderr).trim();
        if (has.status === 1 && err === '') return { skip: 'commit ' + FROZEN_REF + ' is absent (shallow clone)' };
        if (/not a git repository/i.test(err)) return { skip: 'no git history: ' + err.split('\n')[0] };
        throw new Error('git cat-file failed (' + has.status + '): ' + err);
    }
    const r = spawnSync('git', ['show', FROZEN_REF + ':LogN.js'], opt);
    if (r.error || r.status === null) {
        throw new Error('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    }
    if (r.status !== 0) throw new Error('git show failed (' + r.status + '): ' + String(r.stderr));
    return { buf: r.stdout };
}
async function loadFrozen() {
    const g = gitShow();
    if (g.skip) return { skip: g.skip };
    assert.equal(sha(g.buf), FROZEN_SHA256, 'git show ' + FROZEN_REF + ':LogN.js bytes differ from the pin');
    const tmp = mkdtempSync(join(tmpdir(), 'logn-buildlength-'));
    try {
        const f = join(tmp, 'LogN.mjs');
        writeFileSync(f, g.buf);
        return { mod: await import(pathToFileURL(f).href), sha256: sha(g.buf) };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}
const FROZEN = await loadFrozen();
const FSKIP = FROZEN.skip || false;

// --- helpers ----------------------------------------------------------------------------------------------
// An array-like whose entries sit behind getters that log '<tag><index>' into `log`. `lengths` is what
// successive reads of .length return; the last one repeats.
function arrayLike(log, tag, lengths, entries) {
    const o = {};
    let r = 0;
    Object.defineProperty(o, 'length', { get: () => lengths[Math.min(r++, lengths.length - 1)] });
    entries.forEach((v, i) => Object.defineProperty(o, i, { get: () => { log.push(tag + i); return v; } }));
    return o;
}

// '' when `e` is exactly this refusal, else what differs.
function errorDiff(e, Class, text) {
    if (e === null || typeof e !== 'object') return 'no error thrown';
    if (e.constructor !== Class) return 'class ' + e.constructor.name + ', expected ' + Class.name;
    if (e.message !== text) return 'text "' + e.message + '", expected "' + text + '"';
    return '';
}

function thrownBy(fn) {
    try { fn(); } catch (e) { return e; }
    return null;
}

// What one build call does: the error class ('accepted' when none), its text, and the entries it read.
function outcome(build) {
    const log = [];
    const e = thrownBy(() => build(log));
    return { name: e === null ? 'accepted' : e.constructor.name, message: e === null ? '' : e.message, log };
}

// '' when every own field matches under Object.is (typed arrays: type, length, every element), else the
// first path that differs.
function fieldDiff(a, b) {
    const ka = Reflect.ownKeys(a), kb = Reflect.ownKeys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return 'own keys';
    for (const k of ka) {
        const x = a[k], y = b[k];
        if (!ArrayBuffer.isView(x)) {
            if (!Object.is(x, y)) return String(k);
            continue;
        }
        if (!ArrayBuffer.isView(y) || x.constructor !== y.constructor || x.length !== y.length) return String(k);
        for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return String(k) + '[' + i + ']';
    }
    return '';
}

function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const SHAPES = [
    ['plain array', (a) => a.slice()],
    ['typed array', (a) => Float64Array.from(a)],
    ['array-like object', (a) => Object.assign({ length: a.length }, a)],
];
const byNumber = (a, b) => a - b;
const show = (v) => (Object.is(v, -0) ? '-0' : typeof v === 'string' ? "'" + v + "'" : String(v));

const IDS = [3, 1, 2, 0];
const KEYS = [40, 10, 30, 20];
const VALUES = [4, 1, 3, 2];
const buildHeap = (log, len, capacity) => MinMaxHeap.build(
    arrayLike(log, 'id', [len], IDS), arrayLike(log, 'key', [len], KEYS), capacity);
const buildSorted = (log, len) => SortedArray.build(
    arrayLike(log, 'key', [len], KEYS), arrayLike(log, 'value', [len], VALUES));

function assertRefused(build, Class, text) {
    const log = [];
    assert.equal(errorDiff(thrownBy(() => build(log)), Class, text), '');
    assert.deepEqual(log, [], 'an entry was read before the length was refused');
}

// --- 1. MinMaxHeap.build (16) -----------------------------------------------------------------------------
const MMH = '[lite-logn] MinMaxHeap.build ';
const MMH_COUNT = MMH + 'count must be an integer in [0, capacity], got ';
for (const [len, Class, text] of [
    [-1, RangeError, MMH_COUNT + '-1'],
    [2.5, RangeError, MMH_COUNT + '2.5'],
    [0.5, RangeError, MMH_COUNT + '0.5'],
    [-0.5, RangeError, MMH_COUNT + '-0.5'],
    [-Infinity, RangeError, MMH_COUNT + '-Infinity'],
    [NaN, RangeError, MMH + 'ids/keys length mismatch (NaN vs NaN)'],
    [2 ** 32, RangeError, MMH + 'count 4294967296 exceeds capacity 8'],
    [Infinity, RangeError, MMH + 'count Infinity exceeds capacity 8'],
    [8.5, RangeError, MMH + 'count 8.5 exceeds capacity 8'],
    ['3', TypeError, MMH + 'needs array-like ids and keys'],
]) {
    test('MinMaxHeap length ' + show(len) + ' is refused', () => {
        assertRefused((log) => buildHeap(log, len, 8), Class, text);
    });
}

test('MinMaxHeap length -0 builds an empty heap of size 0', () => {
    const log = [];
    const h = buildHeap(log, -0, 8);
    assert.ok(Object.is(h.size, 0), 'size is ' + show(h.size));
    assert.equal(h.popMin(), undefined);
    assert.deepEqual(log, []);
});

test('MinMaxHeap missing entry: length 2.5 with only entries 0 and 1 is refused for its length', () => {
    assertRefused((log) => MinMaxHeap.build(
        arrayLike(log, 'id', [2.5], [0, 1]), arrayLike(log, 'key', [2.5], [1, 2]), 8),
    RangeError, MMH_COUNT + '2.5');
});

test('MinMaxHeap length getter: the door tests the value the loop would use', () => {
    assertRefused((log) => MinMaxHeap.build(
        arrayLike(log, 'id', [3, 2.5, 3], IDS), arrayLike(log, 'key', [2.5], KEYS), 8),
    RangeError, MMH_COUNT + '2.5');
});

test('MinMaxHeap length getter: a value read after the door cannot reach the loop or the size', () => {
    const h = MinMaxHeap.build(arrayLike([], 'id', [3, 3, 100], IDS), arrayLike([], 'key', [3], KEYS), 8);
    assert.equal(h.size, 3);
    assert.equal(h.popMin(), 1);
});

test('MinMaxHeap capacity 0 with length -1: the capacity is refused first', () => {
    assertRefused((log) => buildHeap(log, -1, 0), RangeError,
        '[lite-logn] MinMaxHeap capacity must be an integer in [1, 2^31-1], got 0');
});

test('MinMaxHeap lengths 0 and 8 (== capacity) are accepted', () => {
    const none = MinMaxHeap.build([], [], 8);
    assert.ok(Object.is(none.size, 0));
    assert.equal(none.popMin(), undefined);
    const full = MinMaxHeap.build([0, 1, 2, 3, 4, 5, 6, 7], [7, 6, 5, 4, 3, 2, 1, 0], 8);
    assert.equal(full.size, 8);
    assert.equal(full.popMin(), 7);
    assert.equal(full.popMax(), 0);
});

// --- 2. SortedArray.build (12) ----------------------------------------------------------------------------
const SA = '[lite-logn] SortedArray.build ';
const SA_COUNT = SA + 'count must be an integer in [1, 2^31-1], got ';
for (const [len, Class, text] of [
    [-1, RangeError, SA_COUNT + '-1'],
    [-0, RangeError, SA_COUNT + '0'],
    [0.5, RangeError, SA_COUNT + '0.5'],
    [2.5, RangeError, SA_COUNT + '2.5'],
    [2 ** 32, RangeError, SA_COUNT + '4294967296'],
    [Infinity, RangeError, SA_COUNT + 'Infinity'],
    [-Infinity, RangeError, SA_COUNT + '-Infinity'],
    [NaN, RangeError, SA + 'keys / values length mismatch: NaN vs NaN'],
    ['3', TypeError, SA + 'needs two parallel array-likes (keys, values)'],
]) {
    test('SortedArray length ' + show(len) + ' is refused', () => {
        assertRefused((log) => buildSorted(log, len), Class, text);
    });
}

test('SortedArray length getter: the door tests the value the loop would use', () => {
    assertRefused((log) => SortedArray.build(
        arrayLike(log, 'key', [3, 2.5, 3], KEYS), arrayLike(log, 'value', [2.5], VALUES)),
    RangeError, SA_COUNT + '2.5');
});

test('SortedArray length getter: a value read after the door cannot reach the loop or the size', () => {
    const sa = SortedArray.build(arrayLike([], 'key', [3, 3, 100], KEYS), arrayLike([], 'value', [3], VALUES));
    assert.equal(sa.size, 3);
    assert.equal(sa.capacity, 3);
});

test('SortedArray length 1 is accepted', () => {
    const sa = SortedArray.build([5], [50]);
    assert.equal(sa.size, 1);
    assert.equal(sa.get(5), 50);
});

// --- 3. BinaryHeap.build and QuadHeap.build (BHQ-LEN, 16 rows each) ---------------------------------------
const HEAPS = [['BinaryHeap', BinaryHeap], ['QuadHeap', QuadHeap]];
const buildKind = (C, log, len, capacity) => C.build(
    'min', arrayLike(log, 'id', [len], IDS), arrayLike(log, 'key', [len], KEYS), capacity);

for (const [name, C] of HEAPS) {
    const door = '[lite-logn] ' + name + '.build ';
    const count = door + 'count must be an integer in [0, capacity], got ';
    for (const [len, Class, text] of [
        [-1, RangeError, count + '-1'],
        [2.5, RangeError, count + '2.5'],
        [0.5, RangeError, count + '0.5'],
        [-0.5, RangeError, count + '-0.5'],
        [-Infinity, RangeError, count + '-Infinity'],
        [NaN, RangeError, door + 'ids/keys length mismatch (NaN vs NaN)'],
        [2 ** 32, RangeError, door + 'count 4294967296 exceeds capacity 8'],
        [Infinity, RangeError, door + 'count Infinity exceeds capacity 8'],
        [8.5, RangeError, door + 'count 8.5 exceeds capacity 8'],
        ['3', TypeError, door + 'needs array-like ids and keys'],
    ]) {
        test(name + ' length ' + show(len) + ' is refused', () => {
            assertRefused((log) => buildKind(C, log, len, 8), Class, text);
        });
    }

    test(name + ' length -0 builds an empty heap of size 0', () => {
        const log = [];
        const h = buildKind(C, log, -0, 8);
        assert.ok(Object.is(h.size, 0), 'size is ' + show(h.size));
        assert.equal(h.pop(), undefined);
        assert.deepEqual(log, []);
    });

    test(name + ' missing entry: length 2.5 with only entries 0 and 1 is refused for its length', () => {
        assertRefused((log) => C.build(
            'min', arrayLike(log, 'id', [2.5], [0, 1]), arrayLike(log, 'key', [2.5], [1, 2]), 8),
        RangeError, count + '2.5');
    });

    test(name + ' length getter: the door tests the value the loop would use', () => {
        assertRefused((log) => C.build(
            'min', arrayLike(log, 'id', [3, 2.5, 3], IDS), arrayLike(log, 'key', [2.5], KEYS), 8),
        RangeError, count + '2.5');
    });

    test(name + ' length getter: a value read after the door cannot reach the loop or the size', () => {
        const h = C.build('min', arrayLike([], 'id', [3, 3, 100], IDS), arrayLike([], 'key', [3], KEYS), 8);
        assert.equal(h.size, 3);
        assert.equal(h.pop(), 1); // keys 40, 10, 30 at ids 3, 1, 2
    });

    test(name + ' capacity 0 with length -1: the capacity is refused first', () => {
        assertRefused((log) => buildKind(C, log, -1, 0), RangeError,
            '[lite-logn] ' + name + ' capacity must be an integer in [1, 2^31-1], got 0');
    });

    test(name + ' lengths 0 and 8 (== capacity) are accepted', () => {
        const none = C.build('min', [], [], 8);
        assert.ok(Object.is(none.size, 0));
        assert.equal(none.pop(), undefined);
        const ids = [0, 1, 2, 3, 4, 5, 6, 7], keys = [7, 6, 5, 4, 3, 2, 1, 0];
        const min = C.build('min', ids, keys, 8), max = C.build('max', ids, keys, 8);
        assert.equal(min.size, 8);
        assert.equal(min.pop(), 7);
        assert.equal(max.size, 8);
        assert.equal(max.pop(), 0);
    });
}

// --- 4. parity with the frozen build, and controls (10) ---------------------------------------------------
test('MinMaxHeap valid builds match the frozen build and a sorted JS array', { skip: FSKIP }, () => {
    const rnd = mulberry32(0x4d4d4831);
    let builds = 0;
    for (let n = 0; n <= 64; n++) {
        const ids = [], keys = [];
        for (let i = 0; i < n; i++) {
            ids.push(i * 67108859);                          // unique, up to about 2^32
            keys.push(Math.floor(rnd() * 80) / 4 - 10);      // fractional, negative, with duplicates
        }
        const sorted = keys.slice().sort(byNumber);
        for (const [shape, as] of SHAPES) {
            const at = 'n=' + n + ' ' + shape;
            const h = MinMaxHeap.build(as(ids), as(keys), n + 1);
            const f = FROZEN.mod.MinMaxHeap.build(as(ids), as(keys), n + 1);
            assert.equal(fieldDiff(h, f), '', at);
            for (let lo = 0, hi = n - 1, step = 0; lo <= hi; step++) {
                const min = (step & 1) === 0;
                const id = min ? h.popMin() : h.popMax();
                assert.equal(id, min ? f.popMin() : f.popMax(), at + ' step ' + step + ' vs frozen');
                assert.equal(keys[id / 67108859], sorted[min ? lo++ : hi--], at + ' step ' + step + ' vs sorted');
            }
            assert.equal(h.size, 0, at);
            assert.equal(h.popMin(), undefined, at);
            builds++;
        }
    }
    assert.equal(builds, 195);
});

test('SortedArray valid builds match the frozen build and a sorted JS array', { skip: FSKIP }, () => {
    const rnd = mulberry32(0x53413031);
    let builds = 0;
    for (let n = 1; n <= 64; n++) {
        const set = new Set();
        while (set.size < n) set.add(Math.floor(rnd() * 4000) / 4 - 500);
        const keys = [...set];
        const values = keys.map(() => rnd() * 1000 - 500);
        const sorted = keys.map((k, i) => [k, values[i]]).sort((a, b) => a[0] - b[0]);
        for (const [shape, as] of SHAPES) {
            const at = 'n=' + n + ' ' + shape;
            const sa = SortedArray.build(as(keys), as(values));
            const f = FROZEN.mod.SortedArray.build(as(keys), as(values));
            assert.equal(fieldDiff(sa, f), '', at);
            const seen = [], seenFrozen = [];
            sa.forEach((k, v) => seen.push([k, v]));
            f.forEach((k, v) => seenFrozen.push([k, v]));
            assert.deepEqual(seen, sorted, at + ' vs sorted');
            assert.deepEqual(seen, seenFrozen, at + ' vs frozen');
            builds++;
        }
    }
    assert.equal(builds, 192);
});

// Same class, text and entry reads as the frozen build. `args` makes fresh inputs around a read log.
function assertSameRefusals(name, live, frozen, cases) {
    for (const [what, args] of cases) {
        const a = outcome((log) => live.build(...args(log)));
        const b = outcome((log) => frozen.build(...args(log)));
        assert.notEqual(b.name, 'accepted', name + ' ' + what + ': the frozen build accepts it, not a refusal case');
        assert.ok(b.message.startsWith('[lite-logn] ' + name), name + ' ' + what + ': ' + b.message);
        assert.deepEqual(a, b, name + ' ' + what);
    }
}
const BAD_NUMBERS = [undefined, null, '1', NaN, Infinity, -Infinity, 1n, Symbol('s'), {}, true];

test('MinMaxHeap refused inputs keep the frozen class, text and entry reads', { skip: FSKIP }, () => {
    const pair = (ids, keys, cap) => (log) => [
        arrayLike(log, 'id', [ids.length], ids), arrayLike(log, 'key', [keys.length], keys), cap];
    const lengths = (a, b, cap) => (log) => [arrayLike(log, 'id', [a], IDS), arrayLike(log, 'key', [b], KEYS), cap];
    const cases = [
        ['ids null', () => [null, [1], 8]], ['ids undefined', () => [undefined, [1], 8]],
        ['keys null', () => [[1], null, 8]], ['ids a number', () => [5, [1], 8]], ['ids {}', () => [{}, [1], 8]],
        ['mismatch 2 vs 3', lengths(2, 3, 8)], ['mismatch 2.5 vs 3', lengths(2.5, 3, 8)],
        ['mismatch -1 vs 0', lengths(-1, 0, 8)], ['keys length a string', lengths(3, '3', 8)],
        ['9 entries in 8', lengths(9, 9, 8)], ['a missing entry', lengths(5, 5, 8)],
    ];
    for (const len of [NaN, 2 ** 32, Infinity, 8.5, '3']) cases.push(['length ' + show(len), lengths(len, len, 8)]);
    for (const cap of [0, -1, 2.5, NaN, Infinity, 2 ** 31, '8', null, undefined, 8n]) {
        cases.push(['capacity ' + show(cap), lengths(-1, -1, cap)]);
    }
    for (const bad of [...BAD_NUMBERS, -1, 0.5, 2 ** 32]) {
        cases.push(['id ' + String(bad), pair([1, 2, bad, 4], KEYS, 8)]);
    }
    for (const bad of BAD_NUMBERS) cases.push(['key ' + String(bad), pair(IDS, [1, 2, bad, 4], 8)]);
    assertSameRefusals('MinMaxHeap', MinMaxHeap, FROZEN.mod.MinMaxHeap, cases);
    assert.equal(cases.length, 49);
});

test('SortedArray refused inputs keep the frozen class, text and entry reads', { skip: FSKIP }, () => {
    const pair = (keys, values) => (log) => [
        arrayLike(log, 'key', [keys.length], keys), arrayLike(log, 'value', [values.length], values)];
    const lengths = (a, b) => (log) => [arrayLike(log, 'key', [a], KEYS), arrayLike(log, 'value', [b], VALUES)];
    const cases = [
        ['keys null', () => [null, [1]]], ['keys undefined', () => [undefined, [1]]],
        ['values null', () => [[1], null]], ['keys a number', () => [5, [1]]], ['keys {}', () => [{}, [1]]],
        ['mismatch 2 vs 3', lengths(2, 3)], ['mismatch 2.5 vs 3', lengths(2.5, 3)],
        ['values length a string', lengths(3, '3')], ['a missing entry', lengths(5, 5)],
        ['duplicate, adjacent', pair([5, 5], [1, 2])], ['duplicate, apart', pair([1, 5, 3, 5], VALUES)],
        ['duplicate 0 and -0', pair([0, -0], [1, 2])],
    ];
    for (const len of [-1, -0, 0, 0.5, 2 ** 31 - 1, 2 ** 31, 2 ** 32, Infinity, -Infinity, NaN, '3']) {
        cases.push(['length ' + show(len), lengths(len, len)]);
    }
    for (const bad of BAD_NUMBERS) {
        cases.push(['key ' + String(bad), pair([1, 2, bad, 4], VALUES)]);
        cases.push(['value ' + String(bad), pair(KEYS, [1, 2, bad, 4])]);
    }
    assertSameRefusals('SortedArray', SortedArray, FROZEN.mod.SortedArray, cases);
    assert.equal(cases.length, 43);
});

for (const [name, C] of HEAPS) {
    test(name + ' valid builds match the frozen build and a sorted JS array', { skip: FSKIP }, () => {
        const rndKey = mulberry32(0x42484b31), rndId = mulberry32(0x42484932);
        let builds = 0, ties = 0;
        for (let n = 0; n <= 64; n++) {
            const ids = [], keys = [], keyOf = [];
            for (let i = 0; i < n; i++) {
                ids.push(i);
                keys.push(Math.floor(rndKey() * 48) / 4 - 6);    // fractional, negative, with duplicates
            }
            for (let i = n - 1; i > 0; i--) {                    // ids: a seeded permutation of 0..n-1
                const j = Math.floor(rndId() * (i + 1));
                const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
            }
            for (let i = 0; i < n; i++) keyOf[ids[i]] = keys[i];
            ties += n - new Set(keys).size;
            const sorted = keys.slice().sort(byNumber);
            for (const [shape, as] of SHAPES) {
                for (const kind of ['min', 'max']) {
                    const at = 'n=' + n + ' ' + shape + ' ' + kind;
                    const h = C.build(kind, as(ids), as(keys), n + 1);
                    const f = FROZEN.mod[name].build(kind, as(ids), as(keys), n + 1);
                    assert.equal(fieldDiff(h, f), '', at);
                    for (let step = 0; step < n; step++) {
                        const id = h.pop();
                        assert.equal(id, f.pop(), at + ' step ' + step + ' vs frozen');
                        assert.equal(keyOf[id], sorted[kind === 'min' ? step : n - 1 - step],
                            at + ' step ' + step + ' vs sorted');
                    }
                    assert.equal(h.size, 0, at);
                    assert.equal(h.pop(), undefined, at);
                    builds++;
                }
            }
        }
        assert.equal(builds, 390);
        assert.ok(ties > 500, 'duplicate-key coverage: ' + ties);
    });

    test(name + ' refused inputs keep the frozen class, text and entry reads', { skip: FSKIP }, () => {
        const pair = (ids, keys, cap, kind = 'min') => (log) => [
            kind, arrayLike(log, 'id', [ids.length], ids), arrayLike(log, 'key', [keys.length], keys), cap];
        const lengths = (a, b, cap) => (log) => [
            'min', arrayLike(log, 'id', [a], IDS), arrayLike(log, 'key', [b], KEYS), cap];
        const cases = [
            ['ids null', () => ['min', null, [1], 8]], ['ids undefined', () => ['min', undefined, [1], 8]],
            ['keys null', () => ['min', [1], null, 8]], ['ids a number', () => ['min', 5, [1], 8]],
            ['ids {}', () => ['min', {}, [1], 8]],
            ['mismatch 2 vs 3', lengths(2, 3, 8)], ['mismatch 2.5 vs 3', lengths(2.5, 3, 8)],
            ['mismatch -1 vs 0', lengths(-1, 0, 8)], ['keys length a string', lengths(3, '3', 8)],
            ['9 entries in 8', lengths(9, 9, 8)], ['a missing entry', lengths(5, 5, 8)],
            ['duplicate, adjacent', pair([5, 5], [1, 2], 8)], ['duplicate, apart', pair([1, 5, 3, 5], KEYS, 8)],
            ['duplicate 0 and -0', pair([0, -0], [1, 2], 8)],
        ];
        for (const len of [NaN, 2 ** 32, Infinity, 8.5, '3']) {
            cases.push(['length ' + show(len), lengths(len, len, 8)]);
        }
        for (const cap of [0, -1, 2.5, NaN, Infinity, 2 ** 31, '8', null, undefined, 8n]) {
            cases.push(['capacity ' + show(cap), lengths(-1, -1, cap)]);
        }
        for (const kind of ['MIN', 'mid', '', null]) {
            cases.push(['kind ' + show(kind), pair(IDS, KEYS, 8, kind)]);
        }
        for (const bad of [...BAD_NUMBERS, -1, 0.5, 8, 2 ** 32]) {
            cases.push(['id ' + String(bad), pair([1, 2, bad, 4], KEYS, 8)]);
        }
        for (const bad of BAD_NUMBERS) cases.push(['key ' + String(bad), pair(IDS, [1, 2, bad, 4], 8)]);
        assertSameRefusals(name, C, FROZEN.mod[name], cases);
        assert.equal(cases.length, 57);
    });
}

test('frozen build: the pin holds and the defect is there (teeth)', { skip: FSKIP }, () => {
    assert.equal(FROZEN.sha256, FROZEN_SHA256);
    const F = FROZEN.mod;
    for (const len of [-1, -0, 2.5, -Infinity]) {
        const h = F.MinMaxHeap.build(arrayLike([], 'id', [len], IDS), arrayLike([], 'key', [len], KEYS), 8);
        assert.ok(Object.is(h.size, len), 'length ' + show(len) + ' -> size ' + show(h.size));
    }
    const e = thrownBy(() => F.SortedArray.build(
        arrayLike([], 'key', [2.5], KEYS), arrayLike([], 'value', [2.5], VALUES)));
    assert.ok(e instanceof RangeError);
    assert.ok(!e.message.includes('[lite-logn]'), e.message);
    for (const [name] of HEAPS) {
        for (const len of [-1, -0, 2.5, -Infinity]) {
            const h = buildKind(F[name], [], len, 8);
            assert.ok(Object.is(h.size, len), name + ' length ' + show(len) + ' -> size ' + show(h.size));
        }
    }
});

test('must-fail: the comparator and the error matcher report planted differences', () => {
    const heap = () => MinMaxHeap.build(IDS, KEYS, 8);
    assert.equal(fieldDiff(heap(), heap()), '');
    const zero = heap(), negZero = heap();
    zero._n = 0;
    negZero._n = -0;
    assert.equal(fieldDiff(zero, negZero), '_n');
    const changed = heap();
    changed._key[2] += 1;
    assert.equal(fieldDiff(heap(), changed), '_key[2]');
    const text = SA_COUNT + '2.5';
    assert.equal(errorDiff(new RangeError(text), RangeError, text), '');
    assert.notEqual(errorDiff(thrownBy(() => new Array(2.5)), RangeError, text), '');
    assert.notEqual(errorDiff(new TypeError(text), RangeError, text), '');
    assert.notEqual(errorDiff(null, RangeError, text), '');
    const log = [];
    buildHeap(log, 2, 8);
    buildSorted(log, 2);
    for (const [, C] of HEAPS) buildKind(C, log, 2, 8);
    const pairs = ['id0', 'key0', 'id1', 'key1'];
    assert.deepEqual(log, [...pairs, 'key0', 'value0', 'key1', 'value1', ...pairs, ...pairs]);
});
