// Q-N-D3: the rejected-op snapshot gate. Each case rejects one op, diffs every own field of every object
// involved, and compares the diff with the EXEMPT table (maintainer rulings R1 scratch is not state, R2 a
// rejected op may reshape if contents, sizes and edges are unchanged). Regression pin on v1.6.4.
// A write outside the table is a FINDING: report it, never add it to the table.
//
// Lines with no case, unreachable by construction: EulerTourTree.link's pool-alloc _badLink, SplayTree.set's
// empty-tree _full, PersistentSegTree's _fullNodes (private, not scanned). Out of scope: constructors and
// static build / arena (no prior state), "mutated during iteration" (an aborted read).
// Doors reachable only by editing private state, as the cases below do: BinaryHeap / QuadHeap / PairingHeap /
// FibonacciHeap push _full (the id dup check comes first) and the three arena meld "share kind" throws.
//
// LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on a mutant; that run can never pass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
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
const L = await import(pathToFileURL(libPath).href);
const SOURCE = readFileSync(libPath, 'utf8');

// ---------------------------------------------------------------------------------------------------------
// snapshot / diff
function snap(roots) {
    const out = new Map();
    const seen = new Set();
    const record = (path, v) => {
        const rec = { v };
        out.set(path, rec);
        if (v === null || typeof v !== 'object' || seen.has(v)) return;
        seen.add(v);
        if (ArrayBuffer.isView(v)) rec.copy = v.slice();
        else walk(v, path + '.');
    };
    const walk = (o, prefix) => {
        for (const k of Reflect.ownKeys(o)) record(prefix + String(k), o[k]);
    };
    for (const [name, obj] of roots) {
        if (ArrayBuffer.isView(obj)) record(name, obj);
        else {
            seen.add(obj);
            walk(obj, name === '' ? '' : name + '.');
        }
    }
    return out;
}

function diff(a, b) {
    const d = [];
    for (const field of b.keys()) if (!a.has(field)) d.push({ field, whole: true });
    for (const [field, x] of a) {
        const y = b.get(field);
        if (y === undefined || !Object.is(x.v, y.v)) {
            d.push({ field, whole: true });
        } else if (x.copy !== undefined) {
            const idx = [];
            for (let i = 0; i < x.copy.length; i++) if (!Object.is(x.copy[i], y.copy[i])) idx.push(i);
            if (idx.length !== 0) d.push({ field, idx });
        }
    }
    return d;
}

// ---------------------------------------------------------------------------------------------------------
// the exempt table: rule per field. 'any' = any element, 'not0' = any element but slot 0, 'scalar' = a
// plain value, 'plus1' = a number that grew by exactly 1 (checked in runCase), [i..] = only those indices.
const SPLAY = { _left: 'not0', _right: 'not0', _root: 'scalar', _hl: 'scalar', _hr: 'scalar' };
const LCT = { _l: 'not0', _r: 'not0', _p: 'not0', _rev: 'not0', _agg: 'not0', _stk: 'any' };
const EXEMPT = {
    'Fenwick.set#_badOverflow': { _acc: [0, 1] },
    'Fenwick.setFrom#_badOverflow': { _acc: [0, 1] },
    'Fenwick2D.update#_badOverflow': { _mag: [1] },
    'Fenwick2D.set#_badOverflow': { _mag: [1] },
    'SkipList.set#_full': { _update: 'any' },
    'SkipList.delete#false:absent': { _update: 'any' },
    'Scapegoat.set#_full': { _stack: 'any' },
    'SplayTree.set#_full': SPLAY,
    'SplayTree.delete#false:absent': { ...SPLAY, _version: 'plus1' },
    'LinkCutTree.link#_badLink:cycle': LCT,
    'LinkCutTree.cut#_badCut': LCT,
    'LinkCutTree.pathAggregate#_badPath': LCT,
    'PairingHeap.decreaseKey#_badOwner:chain': { _alias: 'not0' },
    'PairingHeap.decreaseKey#_badDir:chain': { _alias: 'not0' },
    'PairingHeap.remove#_badOwner:chain': { _alias: 'not0' },
    'FibonacciHeap.decreaseKey#_badOwner:chain': { _alias: 'not0' },
    'FibonacciHeap.decreaseKey#_badDir:chain': { _alias: 'not0' },
    'FibonacciHeap.remove#_badOwner:chain': { _alias: 'not0' },
    'BPlusTree.set#_badSet': { _sF64: 'any' },
    'BPlusTree.delete#_badKey': { _sF64: [0] },
    'BPlusTree.has#_badKey': { _sF64: [0] },
    'BPlusTree.rank#_badKey': { _sF64: [0] },
    'BPlusTree.set#_full': { _sF64: 'any', _pNode: 'any', _pIdx: 'any' },
    'BPlusTree.delete#false:absent': { _sF64: 'any', _pNode: 'any', _pIdx: 'any' },
};

function allowed(rule, d) {
    if (rule === undefined) return false;
    if (rule === 'scalar' || rule === 'plus1') return d.whole === true;
    if (d.whole) return false;
    if (rule === 'any') return true;
    if (rule === 'not0') return !d.idx.includes(0);
    return d.idx.every((i) => rule.includes(i));
}

// ---------------------------------------------------------------------------------------------------------
// door scan of the source under test
const MISS_OK = new Set(['get', 'has', 'keyOf', 'select', 'keyAt', 'valueAt', 'successor', 'predecessor',
    'peekMax', 'peekMaxKey']);
const ANSWERS = new Set(['LinkCutTree.connected', 'LinkCutTree.hasEdge', 'EulerTourTree.connected',
    'EulerTourTree.hasEdge']);
const HEADER = /^ {4}(static )?(?:async )?(?:(?:get|set) )?(\*)?(\[[^\]]+\]|[A-Za-z_]\w*)\s*\(/;
// a builder call, an inline throw (with its first literal), or a refusing return
const DOOR = new RegExp([
    /this\.(_bad\w*|_full\w*|_dup|_notMember|_slot)\(/.source,
    /\bthrow\b(?:\s+new\s+\w+\(\s*'([^']*)')?/.source,
    /\breturn (false|undefined);/.source,
].join('|'), 'g');

// Private bodies that hold a public method's doors (ADR 0024 D-BP10: a small door in front of a large body).
// Only the classes listed here are scanned differently; their listed bodies count for the public method.
const PRIVATE_DOORS = { BPlusTree: { _put: 'set', _setSlow: 'set', _remove: 'delete', _has: 'has', _rank: 'rank' } };

function scanDoors(source, table = PRIVATE_DOORS) {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''))
        .replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/\s.*$/gm, '');
    const classes = new Map();
    const lines = new Map();
    const privates = new Map(); // class -> private bodies (no builder, no generator) in which a door is found
    for (const [, cls, body] of text.matchAll(/^export class (\w+)[^\n]*\{\n([\s\S]*?)\n\}/gm)) {
        classes.set(cls, 0);
        const rows = body.split('\n');
        for (let i = 0; i < rows.length; i++) {
            const h = HEADER.exec(rows[i]);
            if (h === null) continue;
            const [, isStatic, star, name] = h;
            let chunk = rows[i];
            if (!/\}\s*$/.test(rows[i])) {
                while (i + 1 < rows.length && rows[i + 1] !== '    }') chunk += '\n' + rows[++i];
            }
            const owner = table[cls]?.[name];
            const method = owner ?? name;
            if (name[0] === '_' && !star && !isStatic && !BUILDER.test(name)) {
                const hit = [...chunk.matchAll(DOOR)].some((m) => !(m[3] !== undefined && MISS_OK.has(owner)));
                if (hit) {
                    if (!privates.has(cls)) privates.set(cls, []);
                    privates.get(cls).push(name);
                }
            }
            if (name === 'constructor' || (name[0] === '_' && owner === undefined) || star) continue;
            if (isStatic && !(cls === 'Treap' && name === 'merge')) continue;
            const id = cls + '.' + method;
            for (const m of chunk.matchAll(DOOR)) {
                let door;
                if (m[1] !== undefined) door = m[1] === '_slot' ? '_badId' : m[1];
                else if (m[3] !== undefined) {
                    if (MISS_OK.has(method) || ANSWERS.has(id)) continue;
                    door = m[3];
                } else door = m[2] ?? '?unreadable throw';
                const key = id + '#' + door;
                lines.set(key, (lines.get(key) ?? 0) + 1);
                classes.set(cls, classes.get(cls) + 1);
            }
        }
    }
    return { classes, lines, privates };
}

// ---------------------------------------------------------------------------------------------------------
// case runner
const KEY = /^(\w+)\.(\[Symbol\.iterator\]|\w+)#(.*)$/;
const BUILDER = /^_(bad|full|dup|notMember)/;
const CASES = [];

// argsList: an array of argument lists, or one function of the state returning a single list
function add(key, make, argsList = [[]], extra = {}) {
    const [, cls, method, rest] = KEY.exec(key);
    const literal = rest.startsWith('[lite-logn]');
    const door = literal ? rest : rest.split(':')[0];
    const scanKey = cls + '.' + method + '#' + door;
    const list = typeof argsList === 'function' ? [argsList] : argsList;
    for (const args of list) CASES.push({ key, scanKey, cls, method, door, make, args, ...extra });
}

function invoke(c, st, args) {
    if (c.call) return c.call(st, args);
    if (c.method === '[Symbol.iterator]') return st.m[Symbol.iterator]();
    return st.m[c.method](...args);
}

// plant(obj, st): a control's extra write, made from inside the door's builder. after(m): made after the call.
function runCase(c, { plant, after } = {}) {
    const st = c.make();
    const args = typeof c.args === 'function' ? c.args(st) : c.args;
    const sibs = st.sibs ?? [];
    const roots = [['', st.m]];
    sibs.forEach((s, i) => { if (s !== st.m) roots.push(['sib' + i, s]); });
    args.forEach((a, i) => {
        const instance = a !== null && typeof a === 'object' && typeof L[a.constructor?.name] === 'function';
        if (ArrayBuffer.isView(a) || Array.isArray(a)) roots.push(['arg' + i, a]);
        else if (instance && a !== st.m && !sibs.includes(a)) roots.push(['other' + i, a]);
    });

    const proto = L[c.cls].prototype;
    const originals = new Map();
    const fired = [];
    for (const name of Object.getOwnPropertyNames(proto)) {
        if (!BUILDER.test(name)) continue;
        const orig = proto[name];
        originals.set(name, orig);
        proto[name] = function record(...a) {
            fired.push(name);
            if (plant && name === c.door) plant(this, st);
            return orig.apply(this, a);
        };
    }
    const before = snap(roots);
    let result;
    let error;
    try {
        result = invoke(c, st, args);
    } catch (e) {
        error = e;
    } finally {
        for (const [name, orig] of originals) proto[name] = orig;
    }
    if (after) after(st.m);
    const diffs = diff(before, snap(roots));

    const label = c.key + ' args ' + String(args.map((a) => (typeof a === 'object' ? '<obj>' : String(a))));
    if (c.door === 'false' || c.door === 'undefined') {
        assert.equal(error, undefined, label + ': threw ' + error?.message);
        assert.equal(String(result), c.door, label);
        assert.deepEqual(fired, [], label);
    } else {
        assert.notEqual(error, undefined, label + ': did not throw');
        if (c.door.startsWith('_')) assert.equal(fired[0], c.door, label + ': ' + error.message);
        else {
            assert.ok(error.message.startsWith(c.door), label + ': ' + error.message);
            assert.deepEqual(fired, [], label);
        }
    }

    const rules = EXEMPT[c.key] ?? {};
    const violations = diffs.filter((d) => !allowed(rules[d.field], d))
        .map((d) => d.field + (d.idx ? '[' + d.idx.slice(0, 6).join(',') + ']' : ''));
    if (rules._version === 'plus1' && st.m._version - before.get('_version').v !== 1) {
        violations.push('_version not +1');
    }
    let oracleError;
    if (c.oracle) {
        try {
            c.oracle(st);
        } catch (e) {
            oracleError = e;
        }
    }
    return { violations, oracleError, fields: diffs.map((d) => d.field), fired, label };
}

// ---------------------------------------------------------------------------------------------------------
// shared values and states
const F = (...a) => Float64Array.from(a);
const BAD_NUM = [NaN, Infinity, '1', null, undefined];
const badIds = (cap) => [-1, cap, 1.5, NaN, '0', undefined];
const OPAQUE = 2 ** 32; // MinMaxHeap / BinomialHeap ids are payloads in [0, 2^32), not slots
const one = (values) => values.map((v) => [v]);
const KEYS = [5, 1, 9, 3, 7, 2, 8, 4];
const ABSENT = [99, -1, 0, 6.5, 4.5, 1.5];

// ---- Fenwick ------------------------------------------------------------------------------------------
const fen = () => ({ m: L.Fenwick.build([1, 2, 3, 4, 5, 6, 7, 8]) });
// Budget MAX_VALUE / 2 ~ 8.99e307: 8e307 fits, a further 2e307 does not.
const fenBig = () => {
    const m = new L.Fenwick(8);
    m.update(0, 8e307);
    return { m };
};
add('Fenwick.update#_badDelta', fen, BAD_NUM.map((v) => [0, v]));
add('Fenwick.update#_badIndex', fen, badIds(8).map((i) => [i, 1]));
add('Fenwick.update#_badOverflow', fenBig, [[1, 2e307], [1, -2e307]]);
add('Fenwick.prefix#_badPrefixIndex', fen, one([-2, 8, 1.5, NaN, '1']));
add('Fenwick.rangeSum#_badRange', fen, [[-1, 3], [0, 8], [1.5, 3], [0, NaN], [5, 2]]);
add('Fenwick.at#_badIndex', fen, one(badIds(8)));
add('Fenwick.set#_badValue', fen, BAD_NUM.map((v) => [0, v]));
add('Fenwick.set#_badIndex', fen, badIds(8).map((i) => [i, 1]));
add('Fenwick.set#_badOverflow', fenBig, [[1, 2e307], [1, -2e307], [2, 2e307]]);
add('Fenwick.setFrom#_badSrc', fen, [[[1, 2], 0], [null, 0]]);
add('Fenwick.setFrom#_badIndex', fen, badIds(8).map((i) => [F(1, 2), i]));
add('Fenwick.setFrom#_badValue', fen, [[F(NaN), 0], [F(1, Infinity), 1], [F(1), 3]]);
add('Fenwick.setFrom#_badOverflow', fenBig, [[F(0, 2e307), 1], [F(0, 0, -2e307), 2]]);
add('Fenwick.search#_badTarget', fen, one([NaN, '1', null, undefined]));
add('Fenwick.searchFrom#_badSrc', fen, [[[1], 0], [null, 0]]);
add('Fenwick.searchFrom#_badSearchIndex', fen, [-1, 1, 1.5, NaN, '0'].map((i) => [F(1), i]));
add('Fenwick.searchFrom#_badTarget', fen, [[F(NaN), 0]]);

// ---- SegmentTree --------------------------------------------------------------------------------------
const seg = (kind) => () => ({ m: L.SegmentTree.build([1, 2, 3, 4, 5, 6, 7], kind) });
const BAD_GCD = [-1, 1.5];
add('SegmentTree.query#_badRange', seg('min'), [[-1, 3], [0, 7], [1.5, 3], [0, '3'], [5, 2]]);
add('SegmentTree.update#_badValue', seg('min'), BAD_NUM.map((v) => [0, v]));
add('SegmentTree.update#_badGcdValue', seg('gcd'), BAD_GCD.map((v) => [0, v]));
add('SegmentTree.update#_badSumValue', seg('sum'), [[0, 1e308], [0, -1e308]]);
add('SegmentTree.update#_badIndex', seg('sum'), badIds(7).map((i) => [i, 1]));
add('SegmentTree.setFrom#_badSrc', seg('min'), [[[1], 0], [null, 0]]);
add('SegmentTree.setFrom#_badIndex', seg('min'), badIds(7).map((i) => [F(1), i]));
add('SegmentTree.setFrom#_badValue', seg('min'), [[F(NaN), 0], [F(1), 2]]);
add('SegmentTree.setFrom#_badGcdValue', seg('gcd'), [[F(-1), 0], [F(1.5), 0]]);
add('SegmentTree.setFrom#_badSumValue', seg('sum'), [[F(1e308), 0], [F(-1e308), 0]]);
add('SegmentTree.at#_badIndex', seg('max'), one(badIds(7)));

// ---- ordered maps -------------------------------------------------------------------------------------
const mapOf = (Name, cap, n) => () => {
    const m = new L[Name](cap);
    const model = new Map();
    for (let i = 0; i < n; i++) {
        m.set(KEYS[i], KEYS[i] * 1.5);
        model.set(KEYS[i], KEYS[i] * 1.5);
    }
    return { m, model };
};
for (const Name of ['SkipList', 'Treap', 'Scapegoat', 'SplayTree', 'SortedArray']) {
    const full = mapOf(Name, 8, 8);
    const half = mapOf(Name, 16, 5);
    const badKey = one(BAD_NUM);
    const badPair = BAD_NUM.map((v) => [v, 1]);
    add(Name + '.set#_badKey', half, badPair);
    add(Name + '.set#_badValue', half, BAD_NUM.map((v) => [100, v]));
    add(Name + '.delete#_badKey', half, badKey);
    add(Name + '.rangeIter#_badBound', half, [[NaN, 1], ['0', 1], [0, NaN], [0, null]]);
    add(Name + '.rangeIter#_badRange', half, [[5, 1]]);
    add(Name + '.successor#_badKey', half, badKey);
    add(Name + '.predecessor#_badKey', half, badKey);
    add(Name + '.get#_badKey', half, badKey);
    if (Name !== 'SplayTree') add(Name + '.set#_full', full, ABSENT.map((k) => [k, 1]));
    if (Name !== 'SkipList') add(Name + '.has#_badKey', half, badKey);
    if (Name === 'Treap' || Name === 'Scapegoat') {
        add(Name + '.rank#_badKey', half, badKey);
        add(Name + '.select#_badRank', half, one([1.5, NaN, '1', undefined]));
    }
    if (Name === 'Treap' || Name === 'Scapegoat' || Name === 'SortedArray') {
        add(Name + '.delete#false', full, one(ABSENT));
        add(Name + '.delete#false', half, one(ABSENT));
    }
}
add('Treap.split#_badKey', mapOf('Treap', 8, 5), one(BAD_NUM));
add('SortedArray.rank#_badKey', mapOf('SortedArray', 8, 5), one(BAD_NUM));
for (const name of ['select', 'keyAt', 'valueAt']) {
    add('SortedArray.' + name + '#_badRank', mapOf('SortedArray', 8, 5), one([1.5, NaN, '1', undefined]));
}

const skipFull = mapOf('SkipList', 8, 8);
add('SkipList.delete#false:absent', skipFull, one(ABSENT));
add('SkipList.delete#false:absent', mapOf('SkipList', 16, 5), one(ABSENT));

// SplayTree oracle: the test's own in-order walk equals the sorted model, and the size agrees.
function splayOracle({ m, model }) {
    const got = [];
    const stack = [];
    let t = m._root;
    while (t !== 0 || stack.length !== 0) {
        while (t !== 0) {
            assert.ok(stack.length <= model.size, 'walk too deep (cycle)');
            stack.push(t);
            t = m._left[t];
        }
        t = stack.pop();
        got.push([m._key[t], m._value[t]]);
        assert.ok(got.length <= model.size, 'walk longer than the model');
        t = m._right[t];
    }
    assert.deepEqual(got, [...model].sort((a, b) => a[0] - b[0]));
    assert.equal(m.size, model.size);
}
const splayAfter = (cap, n, ...touch) => () => {
    const st = mapOf('SplayTree', cap, n)();
    for (const k of touch) st.m.get(k);
    return st;
};
const splayFull = [splayAfter(8, 8), splayAfter(8, 8, 1), splayAfter(8, 8, 9), splayAfter(8, 8, 1, 9, 5),
    splayAfter(8, 8, 9, 1, 4)];
for (const make of splayFull) add('SplayTree.set#_full', make, ABSENT.map((k) => [k, 1]), { oracle: splayOracle });
for (const make of [...splayFull, splayAfter(16, 5), splayAfter(16, 5, 1)]) {
    add('SplayTree.delete#false:absent', make, one(ABSENT), { oracle: splayOracle });
}
add('SplayTree.delete#false:empty', mapOf('SplayTree', 8, 0), one(ABSENT));

// ---- Treap.merge (static, has operands) ---------------------------------------------------------------
const mergeCall = { call: (st, args) => L.Treap.merge(...args) };
const treapParts = () => {
    const [lo, hi] = mapOf('Treap', 8, 8)().m.split(5);
    return { m: lo, sibs: [hi] };
};
const MERGE = 'Treap.merge#[lite-logn] Treap.merge ';
add(MERGE + 'needs two Treap instances', treapParts, (st) => [st.m, null], mergeCall);
add(MERGE + 'needs two Treap instances', treapParts, (st) => [null, st.sibs[0]], mergeCall);
add(MERGE + 'needs two Treap instances', treapParts, [[null, null], [{}, 1]], mergeCall);
add(MERGE + 'requires two treaps sharing an arena (from the same split)', treapParts,
    (st) => [st.m, mapOf('Treap', 8, 3)().m], mergeCall);
add(MERGE + 'requires all keys of a < all keys of b', treapParts, (st) => [st.sibs[0], st.m], mergeCall);

// ---- BinaryHeap / QuadHeap ----------------------------------------------------------------------------
for (const Name of ['BinaryHeap', 'QuadHeap']) {
    const heap = (n, kind = 'min') => () => {
        const m = new L[Name](8, kind);
        for (let i = 0; i < n; i++) m.push(i, KEYS[i]);
        return { m };
    };
    add(Name + '.push#_badId', heap(4), badIds(8).map((i) => [i, 1]));
    add(Name + '.push#_badKey', heap(4), BAD_NUM.map((k) => [6, k]));
    add(Name + '.push#_dup', heap(4), [[0, 1], [3, -1]]);
    // the id dup check precedes the full check, so _full needs a forged count
    add(Name + '.push#_full', () => {
        const st = heap(4)();
        st.m._n = 8;
        return st;
    }, [[6, 1], [7, -1]]);
    add(Name + '.pop#undefined', heap(0));
    add(Name + '.keyOf#_badId', heap(4), one(badIds(8)));
    add(Name + '.has#_badId', heap(4), one(badIds(8)));
    add(Name + '.changeKey#_badId', heap(4), badIds(8).map((i) => [i, 1]));
    add(Name + '.changeKey#_badKey', heap(4), BAD_NUM.map((k) => [1, k]));
    add(Name + '.changeKey#_notMember', heap(4, 'max'), [[6, 1], [7, -1]]);
    add(Name + '.remove#_badId', heap(4), one(badIds(8)));
    add(Name + '.remove#false', heap(4), [[4], [7]]);
    add(Name + '.remove#false', heap(0), [[0]]);
}

// ---- MinMaxHeap ---------------------------------------------------------------------------------------
const mmh = (n) => () => {
    const m = new L.MinMaxHeap(8);
    for (let i = 0; i < n; i++) m.push(i, KEYS[i]);
    return { m };
};
add('MinMaxHeap.push#_badKey', mmh(4), BAD_NUM.map((k) => [1, k]));
add('MinMaxHeap.push#_badId', mmh(4), badIds(OPAQUE).map((i) => [i, 1]));
add('MinMaxHeap.push#_full', mmh(8), [[0, 1], [7, -1]]);
add('MinMaxHeap.popMin#undefined', mmh(0));
add('MinMaxHeap.popMax#undefined', mmh(0));

// ---- arena heaps --------------------------------------------------------------------------------------
// Five heaps on one arena; heap h holds ids h*2 and h*2+1 (keys 1, 2; the first is that heap's root).
function arena(Name, { kind = 'min', chain = false, hop = false, at = 0, filled = true } = {}) {
    return () => {
        const hs = L[Name].arena(16, kind, 5);
        if (filled) {
            hs.forEach((h, i) => {
                h.push(i * 2, 1);
                h.push(i * 2 + 1, 2);
            });
        }
        const root = [0, 1, 2, 3, 4, 5]; // test model: heap id -> owning heap id
        if (chain) {
            hs[2].meld(hs[3]);
            hs[1].meld(hs[2]);
            hs[0].meld(hs[1]);
            root[2] = root[3] = root[4] = 1;
        }
        if (hop) {
            hs[0].meld(hs[1]);
            root[2] = 1;
        }
        return { m: hs[at], sibs: hs, root };
    };
}
const poolDrained = (Name) => () => {
    const st = arena(Name)();
    while (st.m._pool.alloc() !== 0) { /* drain */ }
    return st;
};
// Own find without path halving: every heap id must still resolve to the model's owner.
function aliasOracle({ m, root }) {
    for (let h = 1; h < root.length; h++) {
        let x = h;
        for (let steps = 0; m._alias[x] !== x; steps++) {
            assert.ok(steps < root.length, 'alias cycle at ' + h);
            x = m._alias[x];
        }
        assert.equal(x, root[h], 'owner of heap id ' + h);
    }
}
const meldDoor = (Name, text) => Name + '.meld#[lite-logn] ' + Name + '.meld ' + text;
for (const Name of ['BinomialHeap', 'PairingHeap', 'FibonacciHeap']) {
    const live = arena(Name);
    // at: 1 is consumed once at: 0 has melded it
    const consumed = arena(Name, { hop: true, at: 1 });
    add(Name + '.push#_badKey', live, BAD_NUM.map((k) => [12, k]));
    add(Name + '.push#_badId', live, badIds(Name === 'BinomialHeap' ? OPAQUE : 16).map((i) => [i, 1]));
    add(Name + '.push#_badConsumed', consumed, [[12, 1]]);
    add(Name + '.popMin#_badConsumed', consumed);
    add(Name + '.popMin#undefined', arena(Name, { filled: false }));
    add(Name + '.peekMin#_badConsumed', consumed);
    add(Name + '.peekMinKey#_badConsumed', consumed);
    add(Name + '.clear#_badConsumed', consumed);
    add(Name + '.forEach#_badConsumed', consumed, [[() => {}]]);
    add(Name + '.[Symbol.iterator]#_badConsumed', consumed);
    add(meldDoor(Name, 'needs a ' + Name + ' argument'), live, [[null], [{}], [1]]);
    add(meldDoor(Name, 'cannot meld a heap with itself'), live, (st) => [st.m]);
    add(meldDoor(Name, 'operand was consumed by a prior meld'), consumed, (st) => [st.sibs[3]]);
    add(meldDoor(Name, 'operand was consumed by a prior meld'), arena(Name, { hop: true }), (st) => [st.sibs[1]]);
    add(meldDoor(Name, 'requires two heaps sharing an arena (from ' + Name + '.arena)'), live,
        () => [new L[Name](4)]);
    // arena views share one kind: forge the operand's polarity
    add(meldDoor(Name, 'requires both heaps to share kind (min vs max)'), () => {
        const st = live();
        st.sibs[1]._isMin = false;
        return st;
    }, (st) => [st.sibs[1]]);
}
add('BinomialHeap.push#_full', () => {
    const hs = L.BinomialHeap.arena(4, 'min', 2);
    for (let i = 0; i < 4; i++) hs[i & 1].push(i, i);
    return { m: hs[0], sibs: hs };
}, [[0, 1], [3, -1]]);

for (const Name of ['PairingHeap', 'FibonacciHeap']) {
    const live = arena(Name);
    const max = arena(Name, { kind: 'max' });
    const consumed = arena(Name, { hop: true, at: 1 });
    add(Name + '.push#_dup', live, [[0, 1], [5, -1]]);
    add(Name + '.push#_full', poolDrained(Name), [[12, 1]]); // the dup check precedes: forge a drained pool
    add(Name + '.decreaseKey#_badKey', live, BAD_NUM.map((k) => [0, k]));
    add(Name + '.decreaseKey#_badId', live, badIds(16).map((i) => [i, 0]));
    add(Name + '.decreaseKey#_badConsumed', consumed, [[2, 0]]);
    add(Name + '.decreaseKey#_notMember', live, [[12, 0], [15, 0]]);
    add(Name + '.decreaseKey#_badOwner', live, [[2, 0], [3, 0], [3, 99]]); // ids of heap 1, asked of heap 0
    add(Name + '.decreaseKey#_badDir', live, [[0, 99], [1, 99]]);
    add(Name + '.decreaseKey#_badDir', max, [[0, -99], [1, -99]]);
    add(Name + '.remove#_badId', live, one(badIds(16)));
    add(Name + '.remove#_badConsumed', consumed, [[2]]);
    add(Name + '.remove#false', live, [[12], [15]]);
    add(Name + '.remove#_badOwner', live, [[2], [3], [9]]);
    add(Name + '.has#_badId', live, one(badIds(16)));
    add(Name + '.has#_badConsumed', consumed, [[2]]);
    add(Name + '.keyOf#_badId', live, one(badIds(16)));
    add(Name + '.keyOf#_badConsumed', consumed, [[2]]);
    // one-hop alias: halving rewrites the same value, so these stay byte-exact
    const hopSib = arena(Name, { hop: true, at: 4 });
    add(Name + '.decreaseKey#_badOwner', hopSib, [[2, 0], [3, 0]]);
    add(Name + '.remove#_badOwner', hopSib, [[2], [3]]);
    add(Name + '.decreaseKey#_badDir', arena(Name, { hop: true }), [[2, 99], [3, 99]]);
    // chain 4 -> 3 -> 2 -> 1 (ids 6, 7 were pushed by heap id 4); heap id 5 is a live sibling
    const sib = arena(Name, { chain: true, at: 4 });
    const owner = arena(Name, { chain: true, at: 0 });
    const oracle = { oracle: aliasOracle };
    add(Name + '.decreaseKey#_badOwner:chain', sib, [[6, 0], [7, 0], [4, 0]], oracle);
    add(Name + '.remove#_badOwner:chain', sib, [[6], [7], [4]], oracle);
    add(Name + '.decreaseKey#_badDir:chain', owner, [[6, 99], [7, 99], [4, 99]], oracle);
}

// ---- Fenwick2D ----------------------------------------------------------------------------------------
const f2d = () => ({ m: L.Fenwick2D.build([[1, 2, 3], [4, 5, 6], [7, 8, 9]]) });
// Budget MAX_VALUE / 4 ~ 4.49e307: 4e307 fits, a further 1e307 does not.
const f2dBig = () => {
    const m = new L.Fenwick2D(3, 3);
    m.update(0, 0, 4e307);
    return { m };
};
const badRC = [[-1, 0], [3, 0], [1.5, 0], ['0', 0]];
const badCC = [[0, -1], [0, 3], [0, 1.5], [0, NaN]];
add('Fenwick2D.update#_badDelta', f2d, BAD_NUM.map((v) => [0, 0, v]));
add('Fenwick2D.update#_badRow', f2d, badRC.map((p) => [...p, 1]));
add('Fenwick2D.update#_badCol', f2d, badCC.map((p) => [...p, 1]));
add('Fenwick2D.update#_badOverflow', f2dBig, [[1, 1, 1e307], [2, 2, -1e307]]);
add('Fenwick2D.prefix#_badPrefixRow', f2d, [[-2, 0], [3, 0], [NaN, 0]]);
add('Fenwick2D.prefix#_badPrefixCol', f2d, [[0, -2], [0, 3], [0, '0']]);
add('Fenwick2D.rectSum#_badRect', f2d, [[-1, 0, 1, 1], [0, 3, 1, 1], [0, 0, 3, 1], [0, 0, 1, 1.5],
    [2, 0, 1, 1], [0, 2, 1, 1]]);
add('Fenwick2D.at#_badRow', f2d, badRC);
add('Fenwick2D.at#_badCol', f2d, badCC);
add('Fenwick2D.set#_badValue', f2d, BAD_NUM.map((v) => [0, 0, v]));
add('Fenwick2D.set#_badRow', f2d, badRC.map((p) => [...p, 1]));
add('Fenwick2D.set#_badCol', f2d, badCC.map((p) => [...p, 1]));
add('Fenwick2D.set#_badOverflow', f2dBig, [[1, 1, 1e307], [2, 2, -1e307]]);

// ---- SegmentTree2D ------------------------------------------------------------------------------------
const s2d = (kind) => () => ({ m: L.SegmentTree2D.build([[1, 2, 3], [4, 5, 6]], kind) });
add('SegmentTree2D.query#_badRect', s2d('min'), [[-1, 0, 1, 1], [0, 3, 1, 1], [0, 0, 2, 1], [0, 0, 1, 1.5],
    [1, 0, 0, 1], [0, 2, 1, 1]]);
add('SegmentTree2D.update#_badValue', s2d('min'), BAD_NUM.map((v) => [0, 0, v]));
add('SegmentTree2D.update#_badGcdValue', s2d('gcd'), BAD_GCD.map((v) => [0, 0, v]));
add('SegmentTree2D.update#_badSumValue', s2d('sum'), [[0, 0, 1e308], [1, 2, -1e308]]);
add('SegmentTree2D.update#_badRow', s2d('sum'), [[-1, 0, 1], [2, 0, 1], [0.5, 0, 1]]);
add('SegmentTree2D.update#_badCol', s2d('max'), [[0, -1, 1], [0, 3, 1], [0, NaN, 1]]);
add('SegmentTree2D.at#_badRow', s2d('min'), [[-1, 0], [2, 0]]);
add('SegmentTree2D.at#_badCol', s2d('min'), [[0, -1], [0, 3]]);

// ---- PersistentSegTree --------------------------------------------------------------------------------
const pst = (kind, cap = 4, updates = 1) => () => {
    const m = L.PersistentSegTree.build([1, 2, 3, 4], cap, kind);
    let v = 0;
    for (let i = 0; i < updates; i++) v = m.update(v, 1, 9);
    return { m };
};
const BAD_VERSION = [-1, 2, 1.5, NaN, '0'];
add('PersistentSegTree.query#_badVersion', pst('min'), BAD_VERSION.map((v) => [v, 0, 1]));
add('PersistentSegTree.query#_badRange', pst('min'), [[0, -1, 1], [0, 0, 4], [0, 0.5, 1], [0, 0, '1'], [1, 3, 1]]);
add('PersistentSegTree.at#_badVersion', pst('max'), BAD_VERSION.map((v) => [v, 0]));
add('PersistentSegTree.at#_badIndex', pst('max'), badIds(4).map((i) => [0, i]));
add('PersistentSegTree.update#_badVersion', pst('min'), BAD_VERSION.map((v) => [v, 0, 1]));
add('PersistentSegTree.update#_badValue', pst('min'), BAD_NUM.map((v) => [0, 0, v]));
add('PersistentSegTree.update#_badGcdValue', pst('gcd'), BAD_GCD.map((v) => [0, 0, v]));
add('PersistentSegTree.update#_badSumValue', pst('sum'), [[0, 0, 1e308], [0, 0, -1e308]]);
add('PersistentSegTree.update#_badIndex', pst('sum'), badIds(4).map((i) => [0, i, 1]));
add('PersistentSegTree.update#_fullVersions', pst('min', 2, 2), [[0, 0, 1], [2, 3, 5]]);

// ---- static query structures --------------------------------------------------------------------------
const mst = () => ({ m: new L.MergeSortTree([5, 1, 9, 3, 7]) });
add('MergeSortTree.countLE#_badQuery', mst, [[0.5, 1, 1], [0, '1', 1], [0, 1, NaN]]);
add('MergeSortTree.countLE#_badRange', mst, [[-1, 1, 1], [0, 5, 1], [3, 1, 1]]);
add('MergeSortTree.rangeCount#_badWindow', mst, [[0.5, 1, 0, 1], [0, 1, NaN, 1], [0, 1, 0, '1']]);
add('MergeSortTree.rangeCount#_badRange', mst, [[-1, 1, 0, 1], [0, 5, 0, 1], [3, 1, 0, 1]]);
add('MergeSortTree.rangeCount#_badValueWindow', mst, [[0, 1, 5, 1]]);

const wt = () => ({ m: new L.WaveletTree([5, 1, 9, 3, 7]) });
const wtRebuilt = () => {
    const st = wt();
    st.m.rebuildFrom([2, 8, 4]);
    return st;
};
const WT = 'WaveletTree.rebuildFrom#[lite-logn] WaveletTree';
for (const make of [wt, wtRebuilt]) {
    add(WT + '.rebuildFrom needs an array-like of finite numbers', make, [[null], [5], [undefined], [{}]]);
    add(WT + '.rebuildFrom length must be an integer in [1, ', make,
        [[[]], [[1, 2, 3, 4, 5, 6]], [{ length: 1.5 }]]);
    add(WT + ' value must be a finite number, got ', make,
        [[[1, NaN]], [[1, 'x']], [[Infinity]], [[6, 6, 6, 6, null]]]);
}
add('WaveletTree.access#_badIndex', wt, one([1.5, NaN, '1', -1, 5]));
add('WaveletTree.rank#_badRank', wt, [[NaN, 1], ['1', 1], [1, 1.5], [1, -1], [1, 6]]);
add('WaveletTree.select#_badSelect', wt, [[NaN, 0], [1, 1.5], [1, -1], ['1', 0]]);
add('WaveletTree.quantile#_badQuantile', wt, [[0.5, 1, 0], [0, '1', 0], [0, 1, 0.5]]);
add('WaveletTree.quantile#_badQuantileRange', wt, [[-1, 1, 0], [0, 5, 0], [3, 1, 0], [0, 1, -1], [0, 1, 2]]);
add('WaveletTree.quantileInto#_badOut', wt, [[[0], 0, 0, 1, 0], [null, 0, 0, 1, 0]]);
add('WaveletTree.quantileInto#_badOutIndex', wt, [-1, 1, 0.5, '0'].map((j) => [F(7), j, 0, 1, 0]));
add('WaveletTree.quantileInto#_badQuantile', wt, [[F(7), 0, 0.5, 1, 0], [F(7), 0, 0, 1, NaN]]);
add('WaveletTree.quantileInto#_badQuantileRange', wt, [[F(7), 0, -1, 1, 0], [F(7), 0, 0, 5, 0], [F(7), 0, 0, 1, 2]]);
add('WaveletTree.rangeCount#_badWindow', wt, [[0.5, 1, 0, 1], [0, 1, NaN, 1]]);
add('WaveletTree.rangeCount#_badRangeIdx', wt, [[-1, 1, 0, 1], [0, 5, 0, 1], [3, 1, 0, 1]]);
add('WaveletTree.rangeCount#_badValueWindow', wt, [[0, 1, 5, 1]]);

const cart = () => ({ m: new L.CartesianTree([5, 1, 9, 3, 7]) });
for (const name of ['at', 'parent', 'left', 'right', 'depth']) {
    add('CartesianTree.' + name + '#_badIndex', cart, one(badIds(5)));
}
add('CartesianTree.rangeMinIndex#_badRange', cart, [[0.5, 1], [0, '1'], [-1, 1], [0, 5], [3, 1]]);

// ---- LinkCutTree --------------------------------------------------------------------------------------
// The model is a parent array under the current rooting; sum kind with value 2^i, so the one-argument
// pathAggregate(u) must equal the bitmask of u and its ancestors.
const N = 16;
function modelEvert(par, u) {
    let prev = -1;
    for (let x = u; x !== -1;) {
        const next = par[x];
        par[x] = prev;
        prev = x;
        x = next;
    }
}
function modelRoot(par, u) {
    while (par[u] !== -1) u = par[u];
    return u;
}
function play(ops) {
    const m = new L.LinkCutTree(N, 'sum');
    const par = new Int32Array(N).fill(-1);
    for (let i = 0; i < N; i++) m.setValue(i, 2 ** i);
    for (const [op, a, b] of ops) {
        if (op === 'link') {
            m.link(a, b);
            modelEvert(par, a);
            par[a] = b;
        } else if (op === 'cut') {
            m.cut(a);
            par[a] = -1;
        } else if (op === 'evert') {
            m.evert(a);
            modelEvert(par, a);
        } else if (op === 'path') m.pathAggregate(a);
        else m.findRoot(a);
    }
    return { m, par };
}
function lctOracle({ m, par }) {
    assert.equal(m.edges, par.filter((p) => p !== -1).length, 'edges');
    // Raw checks first: a query splays, and a splay repairs a stale _agg or _p before the loop can read it.
    for (let x = 1; x <= N; x++) {
        const l = m._l[x];
        const r = m._r[x];
        assert.equal(m._agg[x], m._val[x] + m._agg[l] + m._agg[r], 'stale _agg at slot ' + x);
        assert.ok((l === 0 || m._p[l] === x) && (r === 0 || m._p[r] === x), 'broken child link at slot ' + x);
    }
    for (let u = 0; u < N; u++) {
        let mask = 0;
        for (let x = u, steps = 0; x !== -1; x = par[x], steps++) {
            assert.ok(steps < N, 'model cycle');
            mask += 2 ** x;
        }
        assert.equal(m.pathAggregate(u), mask, 'ancestors of ' + u);
    }
}
function mulberry32(seed) {
    let a = seed | 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return (t ^ (t >>> 14)) >>> 0;
    };
}
function randomOps(seed, count) {
    const opRand = mulberry32(seed);
    const argRand = mulberry32(seed ^ 0x5bd1e995);
    const par = new Int32Array(N).fill(-1);
    const ops = [];
    while (ops.length < count) {
        const r = opRand() % 10;
        const a = argRand() % N;
        const b = argRand() % N;
        if (r < 4) {
            if (modelRoot(par, a) === modelRoot(par, b)) continue;
            modelEvert(par, a);
            par[a] = b;
            ops.push(['link', a, b]);
        } else if (r === 4) {
            if (par[a] === -1) continue;
            par[a] = -1;
            ops.push(['cut', a]);
        } else if (r < 7) {
            modelEvert(par, a);
            ops.push(['evert', a]);
        } else if (r < 9) ops.push(['path', a]);
        else ops.push(['root', a]);
    }
    return ops;
}
const CHAIN = [];
for (let i = 1; i < 12; i++) CHAIN.push(['link', i, i - 1]);
for (let i = 13; i < 16; i++) CHAIN.push(['link', i, i - 1]);
const LCT_STATES = [
    [...CHAIN, ['path', 11]],
    [...CHAIN, ['evert', 5]],
    [...CHAIN, ['evert', 11], ['path', 3]],
    [...CHAIN, ['evert', 7], ['root', 2], ['path', 0]],
    [...CHAIN, ['path', 11], ['evert', 0], ['evert', 11]],
    ...[1, 2, 3, 4, 5, 6].map((s) => randomOps(0x1234 * s, 60)),
];
let lctRevStates = 0;
const lctRejects = { link: 0, cut: 0, path: 0 };
for (const ops of LCT_STATES) {
    const make = () => play(ops);
    const probe = make();
    if (probe.m._rev.some((x) => x !== 0)) lctRevStates++;
    const root = Array.from({ length: N }, (_, u) => modelRoot(probe.par, u));
    const same = [];
    const cross = [];
    for (let u = 0; u < N; u++) {
        for (let v = 0; v < N; v++) {
            if (u !== v && (u * 7 + v * 3) % 5 === 0) (root[u] === root[v] ? same : cross).push([u, v]);
        }
    }
    const roots = [...new Set(root)];
    lctRejects.link += same.length;
    lctRejects.cut += roots.length;
    lctRejects.path += cross.length;
    const oracle = { oracle: lctOracle };
    add('LinkCutTree.link#_badLink:cycle', make, same, oracle);
    add('LinkCutTree.cut#_badCut', make, one(roots), oracle);
    add('LinkCutTree.pathAggregate#_badPath', make, cross, oracle);
}

const lct = (kind) => () => {
    const m = new L.LinkCutTree(8, kind);
    for (let i = 0; i < 8; i++) m.setValue(i, i + 1);
    for (let i = 1; i < 5; i++) m.link(i, i - 1);
    m.link(6, 5);
    return { m };
};
add('LinkCutTree.link#_badId', lct('min'), [...badIds(8).map((i) => [i, 0]), ...badIds(8).map((i) => [0, i])]);
add('LinkCutTree.link#_badLink:self', lct('min'), [[0, 0], [4, 4], [7, 7]]);
add('LinkCutTree.cut#_badId', lct('max'), one(badIds(8)));
add('LinkCutTree.evert#_badId', lct('max'), one(badIds(8)));
add('LinkCutTree.findRoot#_badId', lct('sum'), one(badIds(8)));
add('LinkCutTree.connected#_badId', lct('sum'), [...badIds(8).map((i) => [i, 0]), ...badIds(8).map((i) => [0, i])]);
add('LinkCutTree.pathAggregate#_badId', lct('gcd'),
    [[-1], [8], [NaN], ['0'], [-1, 0], [4, 8], [4, null], [4, '0']]);
add('LinkCutTree.setValue#_badValue', lct('min'), BAD_NUM.map((v) => [0, v]));
add('LinkCutTree.setValue#_badGcdValue', lct('gcd'), BAD_GCD.map((v) => [0, v]));
add('LinkCutTree.setValue#_badSumValue', lct('sum'), [[0, 1e308], [4, -1e308]]);
add('LinkCutTree.setValue#_badId', lct('min'), badIds(8).map((i) => [i, 1]));
add('LinkCutTree.at#_badId', lct('min'), one(badIds(8)));

// ---- EulerTourTree ------------------------------------------------------------------------------------
const ett = (kind) => () => {
    const m = new L.EulerTourTree(8, kind);
    for (let i = 0; i < 8; i++) m.setValue(i, i + 1);
    for (let i = 1; i < 5; i++) m.link(i, i - 1);
    m.link(6, 5);
    return { m };
};
const badPairs = [...badIds(8).map((i) => [i, 0]), ...badIds(8).map((i) => [0, i])];
add('EulerTourTree.link#_badId', ett('min'), badPairs);
add('EulerTourTree.link#_badLink', ett('min'), [[0, 0], [7, 7], [4, 0], [5, 6], [1, 3]]);
add('EulerTourTree.cut#_badId', ett('max'), badPairs);
add('EulerTourTree.cut#_badCut', ett('max'), [[0, 2], [4, 0], [0, 5], [7, 6], [3, 3]]);
add('EulerTourTree.setValue#_badValue', ett('min'), BAD_NUM.map((v) => [0, v]));
add('EulerTourTree.setValue#_badGcdValue', ett('gcd'), BAD_GCD.map((v) => [0, v]));
add('EulerTourTree.setValue#_badSumValue', ett('sum'), [[0, 1e308], [4, -1e308]]);
add('EulerTourTree.setValue#_badId', ett('sum'), badIds(8).map((i) => [i, 1]));
add('EulerTourTree.at#_badId', ett('sum'), one(badIds(8)));
add('EulerTourTree.connected#_badId', ett('sum'), badPairs);
add('EulerTourTree.componentAggregate#_badId', ett('sum'), one(badIds(8)));
add('EulerTourTree.componentSize#_badId', ett('sum'), one(badIds(8)));
for (const name of ['subtreeAggregate', 'subtreeSize']) {
    add('EulerTourTree.' + name + '#_badId', ett('sum'), badPairs);
    add('EulerTourTree.' + name + '#_badEdge', ett('sum'), [[0, 2], [4, 0], [7, 6], [3, 3]]);
}
add('EulerTourTree.hasEdge#_badId', ett('sum'), badPairs);

// ---- BPlusTree (A-T9) ---------------------------------------------------------------------------------
// A block of its own: the shared map cases hold 8 keys, one leaf. Keys 0..299 rising give 3 levels
// (leaves and two node levels); capacity 300 is full, capacity 400 is not.
const bpt = (cap) => () => {
    const m = new L.BPlusTree(cap);
    for (let k = 0; k < 300; k++) m.set(k, k * 1.5);
    return { m };
};
const BPT_ABSENT = [-1, 0.5, 16.5, 150.5, 298.5, 300, 1e9, -1e9];
const BPT_BAD_PAIRS = [
    ...BAD_NUM.map((k) => [k, 1]),
    ...BAD_NUM.map((v) => [100, v]),
    ...BAD_NUM.map((v) => [500.5, v]),
    ...BAD_NUM.map((k) => [k, NaN]),
];
for (const cap of [300, 400]) {
    const st = bpt(cap);
    add('BPlusTree.set#_badSet', st, BPT_BAD_PAIRS);
    add('BPlusTree.delete#false:absent', st, one(BPT_ABSENT));
    for (const name of ['get', 'has', 'delete', 'rank', 'successor', 'predecessor']) {
        add('BPlusTree.' + name + '#_badKey', st, one(BAD_NUM));
    }
    add('BPlusTree.select#_badRank', st, one([1.5, NaN, '1', undefined, Infinity]));
    add('BPlusTree.rangeIter#_badBound', st, [[NaN, 1], ['0', 1], [0, NaN], [0, null]]);
    add('BPlusTree.rangeIter#_badRange', st, [[5, 1]]);
}
add('BPlusTree.set#_full', bpt(300), BPT_ABSENT.map((k) => [k, 1]));

test('BPlusTree A-T9: the fixture has 3 levels, 300 keys, and is full only at capacity 300', () => {
    for (const cap of [300, 400]) {
        const { m } = bpt(cap)();
        assert.equal(m.size, 300);
        assert.equal(m._height, 2);
        assert.equal(m.capacity, cap);
    }
});

test('BPlusTree A-T9: exactly 12 case keys', () => {
    const keys = [...new Set(CASES.filter((c) => c.cls === 'BPlusTree').map((c) => c.key))];
    assert.equal(keys.length, 12, keys.join(' '));
});

test('BPlusTree A-T9: set#_badSet reports the key when the key is bad in any way, else the value', () => {
    let keyFirst = 0, valueOnly = 0;
    for (const c of CASES) {
        if (c.key !== 'BPlusTree.set#_badSet') continue;
        const [k] = c.args;
        const keyBad = typeof k !== 'number' || !Number.isFinite(k);
        const r = runCase(c);
        assert.deepEqual(r.fired, ['_badSet', keyBad ? '_badKey' : '_badValue'], r.label);
        if (keyBad) keyFirst++; else valueOnly++;
    }
    assert.ok(keyFirst >= 10 && valueOnly >= 10, 'coverage floor: ' + keyFirst + ' / ' + valueOnly);
});

// ---------------------------------------------------------------------------------------------------------
// private bodies: the table must equal what the scan finds
const sorted = (a) => [...a].sort();
function tableMatches(table) {
    const found = scanDoors(SOURCE, table).privates.get('BPlusTree') ?? [];
    try {
        assert.deepEqual(sorted(found), sorted(Object.keys(table.BPlusTree)));
    } catch {
        return false;
    }
    return true;
}

test('private doors: the table equals the private non-builder, non-generator bodies of BPlusTree with a door', () => {
    const found = scanned.privates.get('BPlusTree') ?? [];
    assert.deepEqual(sorted(found), sorted(Object.keys(PRIVATE_DOORS.BPlusTree)));
});

test('control: a private-door table with any one entry removed is red', () => {
    assert.equal(tableMatches(PRIVATE_DOORS), true, 'the full table matches');
    for (const name of Object.keys(PRIVATE_DOORS.BPlusTree)) {
        const rest = { ...PRIVATE_DOORS.BPlusTree };
        delete rest[name];
        assert.equal(tableMatches({ BPlusTree: rest }), false, name);
    }
});

// ---------------------------------------------------------------------------------------------------------
// rows
const UNREACHABLE = { 'EulerTourTree.link#_badLink': 1, 'SplayTree.set#_full': 1 };
const scanned = scanDoors(SOURCE);
const byKey = new Map();
for (const c of CASES) {
    if (!byKey.has(c.key)) byKey.set(c.key, []);
    byKey.get(c.key).push(c);
}

test('coverage: every exported class is scanned, each with a door', () => {
    const exported = Object.keys(L).filter((k) => /^class\b/.test(String(L[k])));
    assert.notEqual(exported.length, 0);
    assert.deepEqual([...scanned.classes.keys()].sort(), exported.sort());
    for (const [cls, doors] of scanned.classes) assert.ok(doors >= 1, cls + ' has no door');
});

test('coverage: scanned door keys equal case keys, both directions, with enough cases per key', () => {
    const counts = new Map();
    for (const c of CASES) counts.set(c.scanKey, (counts.get(c.scanKey) ?? 0) + 1);
    assert.deepEqual([...scanned.lines.keys()].filter((k) => !counts.has(k)), [], 'door with no case');
    assert.deepEqual([...counts.keys()].filter((k) => !scanned.lines.has(k)), [], 'case with no door');
    for (const [key, lines] of scanned.lines) {
        assert.ok(counts.get(key) >= lines - (UNREACHABLE[key] ?? 0), key + ': fewer cases than source lines');
    }
});

test('coverage: LinkCutTree states have pending reversals and every exempt reject is exercised', () => {
    assert.ok(lctRevStates >= 3, 'states with a pending _rev flag: ' + lctRevStates);
    assert.ok(lctRejects.link >= 50 && lctRejects.cut >= 20 && lctRejects.path >= 50, JSON.stringify(lctRejects));
});

for (const [key, cases] of byKey) {
    test('reject: ' + key, () => {
        for (const c of cases) {
            const r = runCase(c);
            assert.deepEqual(r.violations, [], r.label + ' wrote outside the table');
            assert.equal(r.oracleError, undefined, r.label + ': ' + r.oracleError?.message);
        }
    });
}

test('exempt table: exactly 24 keys, and each key\'s field union equals its list (no stale entry)', () => {
    assert.equal(Object.keys(EXEMPT).length, 24);
    const report = {};
    const want = {};
    for (const [key, rules] of Object.entries(EXEMPT)) {
        const seen = new Set();
        for (const c of byKey.get(key) ?? []) for (const f of runCase(c).fields) seen.add(f);
        report[key] = [...seen].sort();
        want[key] = Object.keys(rules).sort();
    }
    assert.deepEqual(report, want);
});

// ---------------------------------------------------------------------------------------------------------
// controls: a write planted in the door's builder must be caught (or, for the green one, allowed)
const pick = (key, i = 0) => byKey.get(key)[i];
function control(key, plant, expect, i = 0) {
    const base = runCase(pick(key, i));
    assert.deepEqual(base.violations, [], 'unplanted case is clean');
    assert.equal(base.oracleError, undefined, 'unplanted oracle passes');
    let took = false;
    const r = runCase(pick(key, i), {
        plant: (m, st) => {
            const was = snap([['', m]]);
            plant(m, st);
            took = diff(was, snap([['', m]])).length !== 0;
        },
    });
    assert.ok(took, 'the plant changed nothing (a value absorbed by rounding proves nothing)');
    if (expect === 'green') {
        assert.deepEqual(r.violations, []);
        assert.equal(r.oracleError, undefined);
    } else if (expect === 'diff') {
        assert.notDeepEqual(r.violations, [], 'planted write not caught by the diff');
    } else {
        assert.deepEqual(r.violations, [], 'this plant stays inside the allowed fields');
        assert.notEqual(r.oracleError, undefined, 'planted damage not caught by the oracle');
    }
}
const PLANTS = [
    ['_t[1] on Fenwick.set', 'Fenwick.set#_badOverflow', (m) => { m._t[1] = 123; }, 'diff'],
    ['_acc on Fenwick.update', 'Fenwick.update#_badOverflow', (m) => { m._acc[0] = 123; }, 'diff'],
    ['_acc on Fenwick.set is allowed', 'Fenwick.set#_badOverflow', (m) => { m._acc[0] = 123; }, 'green'],
    ['_mag[1] on Fenwick.set', 'Fenwick.set#_badOverflow', (m) => { m._mag[1] = 123; }, 'diff'],
    ['_mag[1] on Fenwick2D _badRow', 'Fenwick2D.update#_badRow', (m) => { m._mag[1] = 123; }, 'diff'],
    ['_mag[0] on Fenwick2D _badOverflow', 'Fenwick2D.update#_badOverflow', (m) => { m._mag[0] /= 2; }, 'diff'],
    ['_next on SkipList _full', 'SkipList.set#_full', (m) => { m._next[0] += 1; }, 'diff'],
];
for (const [name, key, plant, expect] of PLANTS) {
    test('control: ' + name, () => control(key, plant, expect));
}

test('control: a _nCnt write planted in BPlusTree._full is caught', () => {
    control('BPlusTree.set#_full', (m) => { m._nCnt[0]++; }, 'diff');
});

test('control: SplayTree oracle alone catches a lost left subtree', () => {
    // arg 99 splays the maximum to the root, which therefore has a left child
    control('SplayTree.set#_full', (m) => {
        assert.notEqual(m._left[m._root], 0);
        m._left[m._root] = 0;
    }, 'oracle');
});

test('control: LinkCutTree oracle alone catches a flipped reversal flag', () => {
    control('LinkCutTree.link#_badLink:cycle', (m) => {
        // the splay root of the deepest preferred path: a slot whose splay subtree has more than one vertex
        const isSplayRoot = (x) => m._p[x] === 0 || (m._l[m._p[x]] !== x && m._r[m._p[x]] !== x);
        let slot = 0;
        for (let x = 1; x <= N && slot === 0; x++) if (isSplayRoot(x) && (m._l[x] || m._r[x])) slot = x;
        assert.notEqual(slot, 0, 'no splay tree with two vertices');
        m._rev[slot] ^= 1;
    }, 'oracle');
});

test('control: LinkCutTree oracle alone catches a stale _agg that the next splay would repair', () => {
    control('LinkCutTree.link#_badLink:cycle', (m) => { m._agg[1] += 1; }, 'oracle', 127);
});

test('control: alias oracle alone catches an alias pointed at another live heap', () => {
    control('PairingHeap.remove#_badOwner:chain', (m) => { m._alias[4] = 5; }, 'oracle');
});

test('control: a delete#false that bumps _version by 2 is caught by the checker', () => {
    const r = runCase(pick('SplayTree.delete#false:absent'), { after: (m) => { m._version += 1; } });
    assert.deepEqual(r.violations, ['_version not +1']);
});
