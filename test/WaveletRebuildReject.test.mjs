/**
 * @zakkster/lite-logn -- WaveletTree.rebuildFrom rejects without a trace (WT-RB, PLAN A1-A7), node:test.
 *
 * GATES: a FIRST rebuildFrom that throws after the pre-scan (entry bad on its second read, throwing getter,
 * throwing allocation) leaves every own field as it was; a LATER one may change only the elements of
 * _srcScratch / _sortScratch; honest bad input builds no typed array; valid rebuilds keep field parity with
 * the frozen build.
 *
 * Tier: DETERMINISTIC. Query answers come from a brute-force oracle over plain arrays. Seeded, no timing.
 *
 * Frozen build: `git show 42e6a1a01c97980dc5721f2af99b84855d03153d:LogN.js`, sha256-pinned, imported from a
 * mkdtemp folder (its tests skip ONLY for missing git / absent commit). Live-build tests never skip.
 *
 * FAILS ON THE FROZEN BUILD (run with LOGN_REJECT_LIB=<absolute path of that build>):
 *   - the override test
 *   - the seven "A1 ..." tests
 *   - "A4 a throwing allocation k = 1..8 ..."
 *   - "A5 a getter querying the tree ...", "A5 a nested rebuild, outer accepted ...",
 *     "A5 a nested rebuild, outer rejected later ..."
 *   - "A7 ... then a shorter valid rebuild ..." (the rejected call's values stay past m in _srcScratch)
 * The other tests are regression pins: they pass on both builds.
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on another build; that run can never pass.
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
const { WaveletTree } = await import(pathToFileURL(libPath).href);

// --- frozen build -----------------------------------------------------------------------------------------
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const FROZEN_REF = '42e6a1a01c97980dc5721f2af99b84855d03153d';
const FROZEN_SHA256 = 'aa053be7d1aed56aa2d36babe8210d70e4f41baa65dcf1c38a945ee3738d9ce2';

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
    const got = createHash('sha256').update(g.buf).digest('hex');
    assert.equal(got, FROZEN_SHA256, 'git show ' + FROZEN_REF + ':LogN.js bytes differ from the pin');
    const tmp = mkdtempSync(join(tmpdir(), 'logn-wtrb-'));
    try {
        const f = join(tmp, 'LogN.mjs');
        writeFileSync(f, g.buf);
        return { mod: await import(pathToFileURL(f).href) };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}
const FROZEN = await loadFrozen();
const FSKIP = FROZEN.skip || false;

// --- comparator: every own field by reflection ------------------------------------------------------------
const isTyped = (v) => ArrayBuffer.isView(v);

function snap(t) {
    return new Map(Reflect.ownKeys(t).map((k) => {
        const v = t[k];
        return [k, { ref: v, copy: isTyped(v) ? v.slice() : v }];
    }));
}

function sameElements(a, b) {
    if (a.constructor !== b.constructor || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
}

// '<field>:identity|elements|value|added|removed' for every own field of t that differs from `before`.
function diff(t, before) {
    const out = [];
    const keys = Reflect.ownKeys(t);
    for (const k of keys) {
        const s = before.get(k);
        if (s === undefined) { out.push(String(k) + ':added'); continue; }
        const v = t[k];
        if (!Object.is(v, s.ref)) out.push(String(k) + ':identity');
        else if (isTyped(v) && !sameElements(v, s.copy)) out.push(String(k) + ':elements');
    }
    for (const k of before.keys()) if (!keys.includes(k)) out.push(String(k) + ':removed');
    return out;
}

// Names of the own fields that differ between two trees (buffer identity is per tree, so content only).
function fieldDiff(a, b) {
    const ka = Reflect.ownKeys(a), kb = Reflect.ownKeys(b);
    if (ka.join() !== kb.join()) return ['key list'];
    return ka.filter((k) => {
        const x = a[k], y = b[k];
        if (isTyped(x) || isTyped(y)) return !(isTyped(x) && isTyped(y) && sameElements(x, y));
        return !Object.is(x, y);
    }).map(String);
}

// --- query signature and its oracle -----------------------------------------------------------------------
const str = (x) => (Object.is(x, -0) ? '-0' : String(x));

function probes(arr) {
    const d = [...new Set(arr.map((v) => (v === 0 ? 0 : v)))].sort((x, y) => x - y);
    return [...d, 0.125, -Infinity, Infinity];
}

// Every public query of `t`, for the index range of an m-element source and the values of `vals`.
function signature(t, m, vals) {
    const out = [t.length, t.size, t.levels, t.distinct, t.bits];
    const slot = new Float64Array(1);
    for (let i = 0; i < m; i++) out.push(t.access(i));
    for (const v of vals) {
        for (let i = 0; i <= m; i++) out.push(t.rank(v, i));
        for (let k = 0; k <= m; k++) out.push(t.select(v, k));
    }
    for (let lo = 0; lo < m; lo++) {
        for (let hi = lo; hi < m; hi++) {
            for (let k = 0; k <= hi - lo; k++) out.push(t.quantile(lo, hi, k));
            t.quantileInto(slot, 0, lo, hi, (hi - lo) >> 1);
            out.push(slot[0]);
            for (let j = 0; j + 1 < vals.length; j += 3) {
                const a = Math.min(vals[j], vals[j + 1]), b = Math.max(vals[j], vals[j + 1]);
                out.push(t.rangeCount(lo, hi, a, b));
            }
        }
    }
    return out.map(str).join();
}

// The same list computed from a plain array, by definition of each query.
function oracle(source, m, vals) {
    const a = source.map((v) => (v === 0 ? 0 : v));
    const n = a.length;
    const sigma = new Set(a).size;
    const levels = Math.max(1, Math.ceil(Math.log2(sigma)));
    const out = [n, n, levels, sigma, n * levels];
    for (let i = 0; i < m; i++) out.push(a[i]);
    for (const v of vals) {
        for (let i = 0; i <= m; i++) out.push(a.slice(0, i).filter((x) => x === v).length);
        const at = [];
        a.forEach((x, i) => { if (x === v) at.push(i); });
        for (let k = 0; k <= m; k++) out.push(at[k]);
    }
    for (let lo = 0; lo < m; lo++) {
        for (let hi = lo; hi < m; hi++) {
            const s = a.slice(lo, hi + 1).sort((x, y) => x - y);
            for (let k = 0; k <= hi - lo; k++) out.push(s[k]);
            out.push(s[(hi - lo) >> 1]);
            for (let j = 0; j + 1 < vals.length; j += 3) {
                const x = Math.min(vals[j], vals[j + 1]), y = Math.max(vals[j], vals[j + 1]);
                out.push(s.filter((w) => w >= x && w <= y).length);
            }
        }
    }
    return out.map(str).join();
}

// Signature of a tree whose current source is `src` (all indices), and whether it equals the oracle.
const answers = (t, src) => signature(t, src.length, probes(src));
const expected = (src) => oracle(src, src.length, probes(src));

// --- sources ----------------------------------------------------------------------------------------------
function lcg(seed) {
    let s = seed >>> 0;
    return (n) => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return Math.floor((s / 4294967296) * n);
    };
}
const POOL = [-0, 0, 1, -1, 2.5, -7.25, 3, 1e9, -1e300, 42, 0.1, 5];
const values = (rnd, n, pool = POOL.length) => Array.from({ length: n }, () => POOL[rnd(pool)]);

const CAP = 24;
const rnd0 = lcg(0x57b1);
const BASE = values(rnd0, CAP, 6);               // constructor source
const SHORT = values(rnd0, 17);                  // m < cap, with duplicates
const FULL = values(rnd0, CAP);                  // m = cap
const NEXT = values(rnd0, 13);
const BAD = [['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity], ["'x'", 'x'], ['null', null],
    ['undefined', undefined]];
const positions = (m) => [0, m >> 1, m - 1];
const TEXT = '[lite-logn] WaveletTree value must be a finite number, got ';

// Array-like over `src`. From the second read on, entry `at` yields second(). `log` records [i, read, value].
function changing(src, at, second, log = []) {
    const o = { length: src.length };
    const reads = new Array(src.length).fill(0);
    src.forEach((v, i) => Object.defineProperty(o, i, {
        get: () => {
            const r = ++reads[i];
            const out = i === at && r > 1 ? second() : v;
            log.push([i, r, out]);
            return out;
        },
    }));
    return o;
}

function thrownBy(fn) {
    try { fn(); } catch (e) { return { e }; }
    return null;
}

function assertBadValue(fn, bad, label) {
    const t = thrownBy(fn);
    assert.ok(t, label + ': nothing thrown');
    assert.equal(t.e.constructor, TypeError, label);
    assert.equal(t.e.message, TEXT + String(bad), label);
}

// --- typed-array wrapping ---------------------------------------------------------------------------------
const TYPED = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array',
    'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];

// Runs fn with every typed-array global counting constructions; construction number `plantAt` throws.
function counting(fn, plantAt = 0) {
    const saved = TYPED.map((n) => [n, globalThis[n]]);
    const planted = new Error('planted allocation failure');
    let built = 0;
    let thrown = null;
    try {
        for (const [name, Orig] of saved) {
            globalThis[name] = new Proxy(Orig, {
                construct(target, args) {
                    if (++built === plantAt) throw planted;
                    return Reflect.construct(target, args);
                },
            });
        }
        thrown = thrownBy(fn);
    } finally {
        for (const [name, Orig] of saved) globalThis[name] = Orig;
    }
    return { built, thrown, planted };
}

// --- A1: a first call rejected on read 2 ------------------------------------------------------------------
function assertUntouchedFirst(t, before, prior, label) {
    assert.deepEqual(diff(t, before), [], label + ': own fields changed');
    assert.equal(t._rebuildReady, false, label + ': _rebuildReady');
    for (const k of ['_srcScratch', '_sortScratch', '_codes', '_nxt']) assert.equal(t[k], null, label + ': ' + k);
    assert.equal(answers(t, BASE), prior, label + ': queries changed');
}

function a1Bad(Cls, bad) {
    const prior = expected(BASE);
    for (const src of [SHORT, FULL]) {
        for (const at of positions(src.length)) {
            const label = 'm=' + src.length + ' at ' + at;
            const t = new Cls(BASE);
            assert.equal(answers(t, BASE), prior, label + ': before');
            const before = snap(t);
            assertBadValue(() => t.rebuildFrom(changing(src, at, () => bad)), bad, label);
            assertUntouchedFirst(t, before, prior, label);
        }
    }
}

function a1Getter(Cls) {
    const prior = expected(BASE);
    for (const src of [SHORT, FULL]) {
        for (const at of positions(src.length)) {
            const label = 'm=' + src.length + ' at ' + at;
            const t = new Cls(BASE);
            const before = snap(t);
            const mine = new Error('getter failure');
            const got = thrownBy(() => t.rebuildFrom(changing(src, at, () => { throw mine; })));
            assert.ok(got, label + ': nothing thrown');
            assert.equal(got.e, mine, label + ': another error object');
            assertUntouchedFirst(t, before, prior, label);
        }
    }
}

for (const [name, bad] of BAD) {
    test('A1 first call, ' + name + ' on read 2: exact TypeError, no own field changes, queries as before',
        () => a1Bad(WaveletTree, bad));
}
test('A1 first call, a getter throwing on read 2: the same error object, no own field changes',
    () => a1Getter(WaveletTree));

// --- A2: the same sources on a later call -----------------------------------------------------------------
const SCRATCH_ONLY = new Set(['_srcScratch:elements', '_sortScratch:elements']);

for (const [state, prev] of [['m < cap with duplicates', SHORT], ['m = cap', FULL]]) {
    test('A2 later call (' + state + '): only scratch elements may differ, queries as before, next rebuild ok', () => {
        const prior = expected(prev);
        const fresh = expected(NEXT);
        const rejects = BAD.map(([name, bad]) => [name, () => bad, bad]);
        rejects.push(['throwing getter', null, null]);
        let cases = 0;
        for (const [name, second, bad] of rejects) {
            for (const src of [SHORT, FULL]) {
                for (const at of positions(src.length)) {
                    const label = name + ' m=' + src.length + ' at ' + at;
                    const t = new WaveletTree(BASE).rebuildFrom(prev);
                    const before = snap(t);
                    const other = src.map((v) => v + 1000);      // differs from every earlier scratch value
                    const mine = new Error('getter failure');
                    if (second) assertBadValue(() => t.rebuildFrom(changing(other, at, second)), bad, label);
                    else {
                        const got = thrownBy(() => t.rebuildFrom(changing(other, at, () => { throw mine; })));
                        assert.equal(got && got.e, mine, label + ': another error');
                    }
                    assert.deepEqual(diff(t, before).filter((d) => !SCRATCH_ONLY.has(d)), [], label);
                    assert.equal(answers(t, prev), prior, label + ': queries changed');
                    assert.equal(answers(t.rebuildFrom(NEXT), NEXT), fresh, label + ': next rebuild');
                    assert.equal(answers(new WaveletTree(NEXT), NEXT), fresh, label + ': fresh tree');
                    cases++;
                }
            }
        }
        assert.equal(cases, 42);
    });
}

// --- A3: honest bad input ---------------------------------------------------------------------------------
for (const [call, make] of [['first', () => new WaveletTree(BASE)],
    ['later', () => new WaveletTree(BASE).rebuildFrom(SHORT)]]) {
    test('A3 ' + call + ' call, honest bad input: exact error, no own field differs, no typed array built', () => {
        const t = make();
        const before = snap(t);
        const reject = (source, Class, text, label) => {
            const r = counting(() => t.rebuildFrom(source));
            assert.ok(r.thrown, label + ': nothing thrown');
            assert.equal(r.thrown.e.constructor, Class, label);
            assert.equal(r.thrown.e.message, text, label);
            assert.equal(r.built, 0, label + ': typed arrays built');
            assert.deepEqual(diff(t, before), [], label);
        };
        for (const [name, bad] of BAD) {
            for (const at of positions(FULL.length)) {
                const source = FULL.slice();
                source[at] = bad;
                reject(source, TypeError, TEXT + String(bad), name + ' at ' + at);
            }
        }
        const typed = Float64Array.from(SHORT);
        typed[typed.length - 1] = NaN;
        reject(typed, TypeError, TEXT + 'NaN', 'Float64Array');
        const len = '[lite-logn] WaveletTree.rebuildFrom length must be an integer in [1, ' + CAP +
            '] (the constructed length), got ';
        reject([], RangeError, len + '0', 'empty');
        reject(new Array(CAP + 1).fill(1), RangeError, len + (CAP + 1), 'too long');
        reject({ length: 1.5 }, RangeError, len + '1.5', 'fractional length');
        for (const source of [null, undefined, 7, {}]) {
            reject(source, TypeError,
                '[lite-logn] WaveletTree.rebuildFrom needs an array-like of finite numbers', String(source));
        }
    });
}

// --- A4: allocation ---------------------------------------------------------------------------------------
// Regression pin: the frozen build also builds 8 then 0.
// A copy made by slice() or a species constructor passes the wrapped globals, so the buffers are also compared by
// identity: a later call keeps each one (_codes and _nxt may trade places).
const buffers = (t) => Reflect.ownKeys(t).filter((k) => isTyped(t[k])).map((k) => [k, t[k]]);
const pair = (list) => new Set(list.filter(([k]) => k === '_codes' || k === '_nxt').map(([, v]) => v));
test('A4 the first successful rebuild builds 8 typed arrays, later calls build 0 and keep the same buffers', () => {
    const t = new WaveletTree(BASE);
    const first = counting(() => t.rebuildFrom(SHORT));
    assert.equal(first.thrown, null);
    assert.equal(first.built, 8);
    const kept = buffers(t);
    assert.equal(kept.length, 8);
    assert.equal(pair(kept).size, 2);
    for (const src of [FULL, NEXT, SHORT]) {
        const later = counting(() => t.rebuildFrom(src));
        assert.equal(later.thrown, null);
        assert.equal(later.built, 0);
        const now = buffers(t);
        assert.deepEqual(now.map(([k]) => k), kept.map(([k]) => k));
        now.forEach(([k, v], i) => {
            if (k !== '_codes' && k !== '_nxt') assert.equal(v, kept[i][1], k + ': another buffer');
        });
        assert.equal(pair([...now, ...kept]).size, 2, '_codes / _nxt: another buffer');
        assert.equal(answers(t, src), expected(src));
    }
});

function a4Planted(Cls) {
    const prior = expected(BASE);
    for (let k = 1; k <= 8; k++) {
        const t = new Cls(BASE);
        const before = snap(t);
        const r = counting(() => t.rebuildFrom(SHORT), k);
        assert.ok(r.thrown, 'k=' + k + ': nothing thrown');
        assert.equal(r.thrown.e, r.planted, 'k=' + k + ': another error');
        assert.deepEqual(diff(t, before), [], 'k=' + k + ': own fields changed');
        assert.equal(answers(t, BASE), prior, 'k=' + k + ': queries changed');
        const again = counting(() => t.rebuildFrom(SHORT));
        assert.equal(again.thrown, null, 'k=' + k + ': next call');
        assert.equal(again.built, 8, 'k=' + k + ': next call allocates again');
        assert.equal(answers(t, SHORT), expected(SHORT), 'k=' + k + ': next call queries');
    }
}
test('A4 a throwing allocation k = 1..8 of a first call leaves no own field changed', () => a4Planted(WaveletTree));

// --- A5: re-entry from a getter on read 2 of a first call -------------------------------------------------
const OUTER = SHORT;
const INNER = FULL.map((v) => v + 100);
const MID = OUTER.length >> 1;

function a5Query(Cls) {
    const prior = expected(BASE);
    for (const at of positions(OUTER.length)) {
        const t = new Cls(BASE);
        let seen = 'getter never ran';
        t.rebuildFrom(changing(OUTER, at, () => {
            const got = thrownBy(() => { seen = answers(t, BASE); });
            if (got) seen = 'query threw: ' + got.e.message;
            return OUTER[at];
        }));
        assert.equal(seen, prior, 'at ' + at + ': queries during read 2');
        assert.equal(answers(t, OUTER), expected(OUTER), 'at ' + at + ': result');
    }
}

function a5Accepted(Cls) {
    const t = new Cls(BASE);
    let nested = 0;
    t.rebuildFrom(changing(OUTER, MID, () => {
        nested++;
        t.rebuildFrom(INNER);
        return OUTER[MID];
    }));
    assert.equal(nested, 1);
    assert.equal(answers(t, OUTER), expected(OUTER));
    assert.equal(answers(new Cls(OUTER), OUTER), expected(OUTER));
    const clean = new Cls(BASE);
    clean.rebuildFrom(OUTER);
    assert.deepEqual(fieldDiff(t, clean), []);          // covers _blk, which CAP 24 queries only read as 0
}

// The outer call rejects at index `badAt` >= MID, after the nested call made from index MID committed.
function a5Rejected(Cls, badAt) {
    const t = new Cls(BASE);
    let after = null;
    const nest = () => { t.rebuildFrom(INNER); after = snap(t); };
    const source = {
        length: OUTER.length,
    };
    const reads = new Array(OUTER.length).fill(0);
    OUTER.forEach((v, i) => Object.defineProperty(source, i, {
        get: () => {
            const second = ++reads[i] > 1;
            if (second && i === MID) nest();
            return second && i === badAt ? NaN : v;
        },
    }));
    assertBadValue(() => t.rebuildFrom(source), NaN, 'badAt ' + badAt);
    assert.ok(after, 'the nested call never ran');
    assert.deepEqual(diff(t, after), [], 'badAt ' + badAt + ': own fields changed after the nested call');
    assert.equal(answers(t, INNER), expected(INNER));
}

test('A5 a getter querying the tree on read 2 of a first call sees the old answers', () => a5Query(WaveletTree));
test('A5 a nested rebuild, outer accepted: the result is that of the outer source', () => a5Accepted(WaveletTree));
// Regression pin: nothing is written after the nested call here.
test('A5 a nested rebuild, outer rejected at once: the nested result stands', () => a5Rejected(WaveletTree, MID));
test('A5 a nested rebuild, outer rejected later: the nested result stands',
    () => a5Rejected(WaveletTree, OUTER.length - 1));

// --- A6: parity with the frozen build over valid histories ------------------------------------------------
function shapeSource(kind, arr) {
    if (kind === 0) return arr.slice();
    if (kind === 1) return Float64Array.from(arr);
    const o = { length: arr.length };
    arr.forEach((v, i) => { o[i] = v; });
    return o;
}

test('A6 every own field equals the frozen build after each step of seeded valid histories', { skip: FSKIP }, () => {
    const Old = FROZEN.mod.WaveletTree;
    const shape = lcg(0xa6001), data = lcg(0xa6002);
    const cov = { histories: 0, kinds: [0, 0, 0], full: 0, short: 0, later: 0, negZero: 0, dups: 0 };
    const draw = (n) => {
        const wide = shape(3) === 0;
        const arr = wide ? Array.from({ length: n }, () => data(100000) / 8 - 6000) : values(data, n);
        if (arr.some((v) => Object.is(v, -0))) cov.negZero++;
        if (new Set(arr).size < arr.length) cov.dups++;
        return arr;
    };
    for (const cap of [1, 2, 31, 32, 33, 64, 65, 257]) {
        for (let h = 0; h < 56; h++) {
            const label = 'cap ' + cap + ' history ' + h;
            const init = draw(cap);
            const a = new Old(init), b = new WaveletTree(init);
            assert.deepEqual(fieldDiff(b, a), [], label + ': constructor');
            const steps = 1 + shape(4);
            for (let s = 0; s < steps; s++) {
                const m = shape(3) === 0 ? cap : 1 + shape(cap);
                const kind = shape(3);
                const arr = draw(m);
                a.rebuildFrom(shapeSource(kind, arr));
                b.rebuildFrom(shapeSource(kind, arr));
                assert.deepEqual(fieldDiff(b, a), [], label + ' step ' + s);
                cov.kinds[kind]++;
                if (m === cap) cov.full++; else cov.short++;
                if (s > 0) cov.later++;
            }
            cov.histories++;
        }
    }
    assert.ok(cov.histories >= 400, 'histories ' + cov.histories);
    for (const n of [...cov.kinds, cov.full, cov.short, cov.later, cov.negZero, cov.dups]) {
        assert.ok(n >= 100, 'coverage floor: ' + JSON.stringify(cov));
    }
});

// --- A7: a rejected first call, then a valid one ----------------------------------------------------------
function a7(Cls, rejected, valid) {
    for (const at of positions(rejected.length)) {
        const rejects = [
            ['NaN', (t) => t.rebuildFrom(changing(rejected, at, () => NaN))],
            ['getter', (t) => t.rebuildFrom(changing(rejected, at, () => { throw new Error('g'); }))],
        ];
        for (const [name, reject] of rejects) {
            const t = new Cls(BASE), clean = new Cls(BASE);
            assert.ok(thrownBy(() => reject(t)), name + ': nothing thrown');
            t.rebuildFrom(valid);
            clean.rebuildFrom(valid);
            assert.deepEqual(fieldDiff(t, clean), [], name + ' at ' + at);
            assert.equal(answers(t, valid), expected(valid), name + ' at ' + at);
        }
    }
    for (let k = 1; k <= 8; k++) {
        const t = new Cls(BASE), clean = new Cls(BASE);
        assert.ok(counting(() => t.rebuildFrom(rejected), k).thrown, 'k=' + k + ': nothing thrown');
        t.rebuildFrom(valid);
        clean.rebuildFrom(valid);
        assert.deepEqual(fieldDiff(t, clean), [], 'allocation k=' + k);
    }
}
test('A7 a rejected first call, then a longer valid rebuild: equals a tree that never saw the reject',
    () => a7(WaveletTree, SHORT, FULL));
test('A7 a rejected first call, then a shorter valid rebuild: equals a tree that never saw the reject',
    () => a7(WaveletTree, FULL, NEXT));

// --- controls ---------------------------------------------------------------------------------------------
test('control: the changing source is read finite first, then bad', () => {
    const log = [];
    const t = new WaveletTree(BASE);
    assertBadValue(() => t.rebuildFrom(changing(SHORT, MID, () => 'x', log)), 'x', 'control');
    const at = log.filter((e) => e[0] === MID);
    assert.equal(at.length, 2);
    assert.deepEqual(at[0], [MID, 1, SHORT[MID]]);
    assert.deepEqual(at[1], [MID, 2, 'x']);
});

test('control: the comparators see a planted write in every own field', () => {
    for (const make of [() => new WaveletTree(BASE), () => new WaveletTree(BASE).rebuildFrom(SHORT)]) {
        const keys = Reflect.ownKeys(make());
        assert.ok(keys.length >= 18, 'own fields ' + keys.length);
        for (const k of keys) {
            const t = make(), twin = make();
            assert.deepEqual(fieldDiff(t, twin), []);
            const before = snap(t);
            const v = t[k];
            if (isTyped(v)) v[v.length - 1] = v[v.length - 1] === 1 ? 2 : 1;
            else if (typeof v === 'number') t[k] = v + 1;
            else if (typeof v === 'boolean') t[k] = !v;
            else t[k] = new Int32Array(1);
            assert.equal(diff(t, before).length, 1, String(k));
            assert.deepEqual(fieldDiff(t, twin), [String(k)]);
            if (isTyped(v)) {
                const u = make();
                const kept = snap(u);
                u[k] = u[k].slice();
                assert.deepEqual(diff(u, kept), [String(k) + ':identity']);
            }
        }
    }
});

test('control: the wrapped typed-array globals count, plant and are restored', () => {
    const real = TYPED.map((n) => globalThis[n]);
    assert.equal(counting(() => { new Float64Array(1); new Int32Array(1); new Uint32Array(1); }).built, 3);
    const r = counting(() => new Uint32Array(1), 1);
    assert.equal(r.thrown && r.thrown.e, r.planted);
    TYPED.forEach((n, i) => assert.equal(globalThis[n], real[i], n));
});

test('control: the frozen build fails the A1, A4 and A5 checks', { skip: FSKIP }, () => {
    const Old = FROZEN.mod.WaveletTree;
    const checks = BAD.map(([name, bad]) => ['A1 ' + name, () => a1Bad(Old, bad)]);
    checks.push(['A1 getter', () => a1Getter(Old)], ['A4 planted', () => a4Planted(Old)],
        ['A5 query', () => a5Query(Old)], ['A5 accepted', () => a5Accepted(Old)],
        ['A5 rejected later', () => a5Rejected(Old, OUTER.length - 1)]);
    for (const [name, check] of checks) {
        assert.throws(check, assert.AssertionError, name + ' passed on the frozen build');
    }
});
