/**
 * @zakkster/lite-logn -- the 'gcd' fold of all five folding classes (PLAN gcd-inline, task 8).
 *
 * 1. Oracle: seeded op mix against BigInt Euclid over plain-array / edge-set models, compared by Object.is.
 * 2. Raw sign-of-zero pins per storing site (operand order).
 * 3. Static gate on the LogN.js text: which sites may call segGcd, and that segGcdAt / segGcdPull only store
 *    and call nothing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SegmentTree, SegmentTree2D, PersistentSegTree, LinkCutTree, EulerTourTree } from '../LogN.js';

// --- oracle and generators ------------------------------------------------------------

// Exact: every value is a nonnegative integer double (or -0), and a gcd of doubles is again a double.
// BigInt(-0) is 0n and Number(0n) is +0, so an expected fold is never -0.
function bigGcd(a, b) {
    while (b !== 0n) { const r = a % b; a = b; b = r; }
    return a;
}
function fold(values) {
    let acc = 0n;
    for (const v of values) acc = bigGcd(acc, BigInt(v));
    return Number(acc);
}

function prng(seed) { // mulberry32: 32-bit exact
    let s = seed >>> 0;
    const next = () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return (t ^ (t >>> 14)) >>> 0;
    };
    return (n) => next() % n;
}

const GCF = 6442450944; // 3 * 2^31
const CLASSES = [
    () => 0,
    () => -0,
    (r) => [1, 6, 12, 18, 35, 36, 1000][r(7)],
    (r) => 2 ** 31 + r(8),
    (r) => 2 ** 53 - (1 + r(8)),
    (r) => GCF * (1 + r(8)),
    () => 3 * 2 ** 60,
    () => 2 ** 1000,
];
// A pool is the set of value classes one round draws from. Narrow pools keep folds large or zero.
const POOLS = [[0, 1, 2, 3, 4, 5, 6, 7], [0, 1, 5, 6, 7], [0, 1, 1, 0, 5], [5, 6], [0, 1, 4, 3], [1, 2]];

/** Independent value and op streams; counts what was drawn and what the folds returned. */
function harness(seed) {
    const val = prng(seed ^ 0x5EED), op = prng(seed);
    const stats = { drawn: new Array(CLASSES.length).fill(0), ops: {}, folds: 0, big: 0, zero: 0 };
    let pool = POOLS[0];
    return {
        stats,
        op,
        repool() { pool = POOLS[op(POOLS.length)]; },
        value() { const c = pool[val(pool.length)]; stats.drawn[c]++; return CLASSES[c](val); },
        did(name) { stats.ops[name] = (stats.ops[name] || 0) + 1; },
        check(actual, values, where) {
            const expected = fold(values);
            if (!Object.is(actual, expected)) {
                assert.fail(where + ': got ' + (Object.is(actual, -0) ? '-0' : actual) + ', want ' + expected);
            }
            stats.folds++;
            if (expected >= 2 ** 31) stats.big++;
            if (expected === 0) stats.zero++;
        },
        same(actual, expected, where) {
            if (!Object.is(actual, expected)) assert.fail(where + ': raw read ' + actual + ', want ' + expected);
        },
    };
}

function assertCoverage(stats, ops) {
    stats.drawn.forEach((n, c) => assert.ok(n >= 50, 'value class ' + c + ' drawn only ' + n + ' times'));
    for (const name of ops) assert.ok((stats.ops[name] || 0) >= 20, 'op ' + name + ': ' + (stats.ops[name] || 0));
    assert.ok(stats.folds >= 1000, 'folds ' + stats.folds);
    assert.ok(stats.big >= 100, 'folds >= 2^31: ' + stats.big);
    assert.ok(stats.zero >= 50, 'zero folds: ' + stats.zero);
}

// --- per-class drivers. wrap(instance) lets a control sabotage one public method. -------

function driveSegmentTree(wrap) {
    const h = harness(0xA11CE), src = new Float64Array(16);
    for (let round = 0; round < 60; round++) {
        h.repool();
        const n = 1 + h.op(14);
        let m = new Array(n).fill(0), t = wrap(new SegmentTree(n, 'gcd'));
        for (let step = 0; step < 90; step++) {
            const o = h.op(20), i = h.op(n);
            if (o < 6) { m[i] = h.value(); t.update(i, m[i]); h.did('update'); }
            else if (o < 10) { m[i] = src[i] = h.value(); t.setFrom(src, i); h.did('setFrom'); }
            else if (o === 10) { t.clear(); m.fill(0); h.did('clear'); }
            else if (o === 11) {
                m = m.map(() => h.value()); t = wrap(SegmentTree.build(m, 'gcd')); h.did('build');
            } else {
                const lo = h.op(n), hi = lo + h.op(n - lo);
                h.check(t.query(lo, hi), m.slice(lo, hi + 1), 'SegmentTree query ' + round + '/' + step);
                h.same(t.at(i), m[i], 'SegmentTree at');
            }
        }
    }
    return h.stats;
}

function driveSegmentTree2D(wrap) {
    const h = harness(0xB0B);
    for (let round = 0; round < 40; round++) {
        h.repool();
        const R = 1 + h.op(5), C = 1 + h.op(6);
        let m = Array.from({ length: R }, () => new Array(C).fill(0));
        let t = wrap(new SegmentTree2D(R, C, 'gcd'));
        for (let step = 0; step < 90; step++) {
            const o = h.op(20), r = h.op(R), c = h.op(C);
            if (o < 9) { m[r][c] = h.value(); t.update(r, c, m[r][c]); h.did('update'); }
            else if (o === 9) { t.clear(); m.forEach((row) => row.fill(0)); h.did('clear'); }
            else if (o === 10) {
                m = m.map((row) => row.map(() => h.value())); t = wrap(SegmentTree2D.build(m, 'gcd')); h.did('build');
            } else {
                const r2 = r + h.op(R - r), c2 = c + h.op(C - c), cells = [];
                for (let y = r; y <= r2; y++) for (let x = c; x <= c2; x++) cells.push(m[y][x]);
                h.check(t.query(r, c, r2, c2), cells, 'SegmentTree2D query ' + round + '/' + step);
                h.same(t.at(r, c), m[r][c], 'SegmentTree2D at');
            }
        }
    }
    return h.stats;
}

function drivePersistentSegTree(wrap) {
    const h = harness(0xCAFE), CAP = 24;
    for (let round = 0; round < 50; round++) {
        h.repool();
        const n = 1 + h.op(14);
        let vs = [new Array(n).fill(0)], t = wrap(new PersistentSegTree(n, CAP, 'gcd'));
        for (let step = 0; step < 90; step++) {
            const o = h.op(20), i = h.op(n), v = h.op(vs.length);
            if (o < 8) {
                if (vs.length > CAP) continue;
                const next = vs[v].slice();
                next[i] = h.value();
                assert.equal(t.update(v, i, next[i]), vs.length);
                vs.push(next); h.did('update'); h.did('versions');
            } else if (o === 8 && h.op(4) === 0) { t.clear(); vs = [new Array(n).fill(0)]; h.did('clear'); }
            else if (o === 9) {
                const seed = Array.from({ length: n }, () => h.value());
                vs = [seed]; t = wrap(PersistentSegTree.build(seed, CAP, 'gcd')); h.did('build');
            } else {
                const lo = h.op(n), hi = lo + h.op(n - lo);
                h.check(t.query(v, lo, hi), vs[v].slice(lo, hi + 1), 'PersistentSegTree query ' + round + '/' + step);
                h.same(t.at(v, i), vs[v][i], 'PersistentSegTree at');
            }
        }
    }
    return h.stats;
}

function driveLinkCutTree(wrap) {
    const h = harness(0xD00D);
    for (let round = 0; round < 40; round++) {
        h.repool();
        const n = 2 + h.op(11);
        const t = wrap(new LinkCutTree(n, 'gcd'));
        const val = new Array(n).fill(0), par = new Array(n).fill(-1); // rooted forest model
        const chain = (u) => { const out = []; for (let x = u; x !== -1; x = par[x]) out.push(x); return out; };
        const root = (u) => chain(u).at(-1);
        const evert = (u) => {
            const path = chain(u);
            par[u] = -1;
            for (let i = 1; i < path.length; i++) par[path[i]] = path[i - 1];
        };
        for (let step = 0; step < 140; step++) {
            const o = h.op(24), u = h.op(n), v = h.op(n);
            if (o < 5) { val[u] = h.value(); t.setValue(u, val[u]); h.did('setValue'); }
            else if (o < 10) {
                if (root(u) !== root(v)) { t.link(u, v); evert(u); par[u] = v; h.did('link'); }
            } else if (o < 12) {
                if (par[u] !== -1) { t.cut(u); par[u] = -1; h.did('cut'); }
            } else if (o === 12) { t.evert(u); evert(u); h.did('evert'); }
            else if (o === 13 && h.op(5) === 0) { t.clear(); val.fill(0); par.fill(-1); h.did('clear'); }
            else if (o < 19) {
                h.check(t.pathAggregate(u), chain(u).map((x) => val[x]), 'LinkCutTree path(u) ' + round + '/' + step);
                h.same(t.at(u), val[u], 'LinkCutTree at');
                assert.equal(t.findRoot(u), root(u));
            } else if (u === v) h.same(t.pathAggregate(u, u), val[u], 'LinkCutTree path(u, u)');
            else if (root(u) === root(v)) {
                const got = t.pathAggregate(u, v);
                evert(u); // the two-endpoint form re-roots at u
                h.check(got, chain(v).map((x) => val[x]), 'LinkCutTree path(u, v) ' + round + '/' + step);
            }
        }
    }
    return h.stats;
}

function driveEulerTourTree(wrap) {
    const h = harness(0xE77);
    for (let round = 0; round < 40; round++) {
        h.repool();
        const n = 2 + h.op(11);
        const t = wrap(new EulerTourTree(n, 'gcd'));
        const val = new Array(n).fill(0), adj = Array.from({ length: n }, () => new Set());
        const reach = (v, banned) => {
            const seen = [v];
            for (let k = 0; k < seen.length; k++) {
                for (const w of adj[seen[k]]) if (w !== banned && !seen.includes(w)) seen.push(w);
            }
            return seen;
        };
        for (let step = 0; step < 140; step++) {
            const o = h.op(22), u = h.op(n), v = h.op(n);
            if (o < 5) { val[u] = h.value(); t.setValue(u, val[u]); h.did('setValue'); }
            else if (o < 10) {
                if (!reach(u, -1).includes(v)) { t.link(u, v); adj[u].add(v); adj[v].add(u); h.did('link'); }
            } else if (o < 12) {
                if (adj[u].size !== 0) {
                    const w = [...adj[u]][h.op(adj[u].size)];
                    t.cut(u, w); adj[u].delete(w); adj[w].delete(u); h.did('cut');
                }
            } else if (o === 12 && h.op(5) === 0) {
                t.clear(); val.fill(0); adj.forEach((s) => s.clear()); h.did('clear');
            } else if (o < 17) {
                const comp = reach(u, -1).map((x) => val[x]);
                h.check(t.componentAggregate(u), comp, 'EulerTourTree component ' + round + '/' + step);
                h.same(t.at(u), val[u], 'EulerTourTree at');
            } else if (adj[u].size !== 0) {
                const p = [...adj[u]][h.op(adj[u].size)];
                const sub = reach(u, p).map((x) => val[x]);
                h.check(t.subtreeAggregate(u, p), sub, 'EulerTourTree subtree ' + round + '/' + step);
                h.did('subtree');
            }
        }
    }
    return h.stats;
}

// --- 1. oracle ------------------------------------------------------------------------

const sabotage = (method, replacement) => (inst) => {
    const real = inst[method].bind(inst);
    inst[method] = (...args) => replacement(inst, real, args);
    return inst;
};
const asIs = (inst) => inst;

const DRIVERS = [
    ['SegmentTree', driveSegmentTree, ['update', 'setFrom', 'clear', 'build'],
        sabotage('query', (t, real, [lo, hi]) => lo < hi ? t.at(lo) : real(lo, hi))],
    ['SegmentTree2D', driveSegmentTree2D, ['update', 'clear', 'build'],
        sabotage('query', (t, real, [r, c]) => t.at(r, c))],
    ['PersistentSegTree', drivePersistentSegTree, ['update', 'versions', 'clear', 'build'],
        sabotage('query', (t, real, [v, lo]) => t.at(v, lo))],
    ['LinkCutTree', driveLinkCutTree, ['setValue', 'link', 'cut', 'evert', 'clear'],
        sabotage('pathAggregate', (t, real, [u, v]) => v === undefined ? t.at(u) : real(u, v))],
    ['EulerTourTree', driveEulerTourTree, ['setValue', 'link', 'cut', 'clear', 'subtree'],
        sabotage('componentAggregate', (t, real, [v]) => t.at(v))],
];

for (const [name, drive, ops, broken] of DRIVERS) {
    test('gcd oracle: ' + name + ' folds match BigInt Euclid under a seeded op mix', () => {
        assertCoverage(drive(asIs), ops);
    });
    test('gcd oracle control: a ' + name + ' fold that returns one raw value is caught', () => {
        assert.throws(() => drive(broken), assert.AssertionError);
    });
}

test('gcd oracle control: a fold that returns -0 instead of +0 is caught', () => {
    const negZero = sabotage('query', (t, real, args) => { const r = real(...args); return r === 0 ? -0 : r; });
    assert.throws(() => driveSegmentTree(negZero), /got -0, want 0/);
});

// --- 2. raw sign-of-zero pins (operand order) -----------------------------------------
// gcd(a, b) is: while (b !== 0) { r = a % b; a = b; b = r } return a. Both +0 and -0 end the loop at once
// (-0 !== 0 is false), so gcd(zero, zero) returns the FIRST operand: gcd(-0, 0) is -0, gcd(0, -0) is +0.
// Each pin is run mirrored, expecting opposite signs, so a swapped or re-nested operand fails one of the two.

const MIRRORS = [[-0, 0, -0], [0, -0, 0]]; // [first, second, expected]

function pin(actual, expected, where) {
    const show = (v) => Object.is(v, -0) ? '-0' : Object.is(v, 0) ? '+0' : String(v);
    assert.ok(Object.is(actual, expected), where + ': want ' + show(expected) + ', got ' + show(actual));
}

test('gcd sign: SegmentTree build / update / setFrom keep left-child-first order (regression pin)', () => {
    for (const [a, b, want] of MIRRORS) {
        pin(SegmentTree.build([a, b], 'gcd')._t[1], want, 'build');
        const u = new SegmentTree(2, 'gcd');
        u.update(0, a).update(1, b);
        pin(u._t[1], want, 'update');
        const src = Float64Array.of(a, b), s = new SegmentTree(2, 'gcd');
        s.setFrom(src, 0).setFrom(src, 1);
        pin(s._t[1], want, 'setFrom');
    }
});

test('gcd sign: SegmentTree2D update (three stores) and build (two folds) keep their order (regression pin)', () => {
    for (const [a, b, want] of MIRRORS) {
        // Leaf row col-climb: 1x2, _w = 4, node (row 1, col 1) = _t[5] = gcd(left leaf, right leaf).
        pin(new SegmentTree2D(1, 2, 'gcd').update(0, 0, a).update(0, 1, b)._t[5], want, 'update leaf row');
        // Row climb at the leaf column: 2x1, _w = 2, node (row 1, col 1) = _t[3] = gcd(top, bottom).
        pin(new SegmentTree2D(2, 1, 'gcd').update(0, 0, a).update(1, 0, b)._t[3], want, 'update row climb');
        // Row-node col-climb: 2x2, _w = 4, _t[5] = gcd(_t[6], _t[7]); each column is (top value, +0).
        const t = new SegmentTree2D(2, 2, 'gcd');
        t.update(0, 0, a).update(0, 1, b).update(1, 0, 0).update(1, 1, 0);
        pin(t._t[6], a, 'column 0 fold');
        pin(t._t[7], b, 'column 1 fold');
        pin(t._t[5], want, 'update row-node col climb');

        pin(SegmentTree2D.build([[a, b]], 'gcd')._t[5], want, 'build leaf rows');
        pin(SegmentTree2D.build([[a], [b]], 'gcd')._t[3], want, 'build row fold');
    }
});

test('gcd sign: PersistentSegTree _build0 and _copy keep left-child-first order in _val (regression pin)', () => {
    for (const [a, b, want] of MIRRORS) {
        const built = PersistentSegTree.build([a, b], 1, 'gcd');
        pin(built._val[built._roots[0]], want, '_build0');
        const t = new PersistentSegTree(2, 2, 'gcd');
        const v2 = t.update(t.update(0, 0, a), 1, b);
        pin(t._val[t._roots[v2]], want, '_copy');
    }
});

// LinkCutTree / EulerTourTree pull: gcd(gcd(agg[left], val), agg[right]). agg[NIL] is +0 and comes FIRST, so
// gcd(+0, -0) = +0 and an aggregate is never -0. Seeding from val instead (gcd(val, agg[left])) would give -0.
test('gcd sign: LinkCutTree and EulerTourTree aggregates of -0 values stay +0 (regression pin)', () => {
    const l = new LinkCutTree(3, 'gcd'), e = new EulerTourTree(3, 'gcd');
    for (let i = 0; i < 3; i++) {
        l.setValue(i, -0);
        e.setValue(i, -0);
        pin(l._agg[i + 1], 0, 'LinkCutTree _pull single');
        pin(e._agg[i + 1], 0, 'EulerTourTree _pull single');
        pin(l.at(i), -0, 'the stored value is raw');
    }
    l.link(1, 0).link(2, 1);
    e.link(0, 1).link(1, 2);
    for (let i = 0; i < 3; i++) pin(l._agg[i + 1], 0, 'LinkCutTree _pull linked, slot ' + (i + 1));
    for (let i = 0; i < e._agg.length; i++) pin(e._agg[i], 0, 'EulerTourTree _pull linked, slot ' + i);
    pin(l.pathAggregate(2), 0, 'path(u)');
    pin(l.pathAggregate(0, 2), 0, 'path(u, v)');
    pin(l.pathAggregate(1, 1), -0, 'path(u, u) returns the raw value');
    pin(e.componentAggregate(1), 0, 'componentAggregate');
    // _foldRange starts from the +0 identity, so every arm keeps +0.
    for (const [v, p] of [[0, 1], [1, 0], [1, 2], [2, 1]]) pin(e.subtreeAggregate(v, p), 0, 'subtree ' + v + ',' + p);
});

// --- 3. static gate on the LogN.js text ------------------------------------------------

/** Drop // and block comments; keep string and template literals and every newline. (LogN.js has no regex.) */
function stripComments(src) {
    const re = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/g;
    return src.replace(re, (m) => m[0] === '/' ? m.replace(/[^\n]/g, '') : m);
}

/** 'Class.method' (or function name) that encloses offset `at`. */
function owner(code, at) {
    let cls = '', fn = '?';
    for (const line of code.slice(0, at).split('\n')) {
        let m;
        if ((m = /^(?:export )?class (\w+)/.exec(line))) { cls = m[1]; fn = '?'; }
        else if ((m = /^(?:export )?function (\w+)/.exec(line))) { cls = ''; fn = m[1]; }
        else if (cls && (m = /^ {4}(?:static )?(\w+)\(.*\{\s*$/.exec(line))) fn = m[1];
    }
    return cls ? cls + '.' + fn : fn;
}

function callSites(code, name) {
    const out = [];
    for (const m of code.matchAll(new RegExp('\\b' + name + '\\s*\\(', 'g'))) {
        if (!/function\s+$/.test(code.slice(0, m.index))) out.push({ at: m.index, open: m.index + m[0].length - 1 });
    }
    return out;
}

function isStatement(code, site) {
    const before = code.slice(0, site.at).trimEnd();
    if (!(/[;{})]$/.test(before) || /\belse$/.test(before))) return false;
    let depth = 0, i = site.open;
    for (; i < code.length; i++) {
        if (code[i] === '(') depth++;
        else if (code[i] === ')' && --depth === 0) break;
    }
    return /^\s*[;}]/.test(code.slice(i + 1));
}

const COLD = {
    'SegmentTree.build': 1,
    'SegmentTree2D.build': 2,
    'PersistentSegTree._build0': 1,
};

/** Text between the braces of `function name(...)`, or null when there is no such function. */
function body(code, name) {
    const m = new RegExp('\\bfunction\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{').exec(code);
    if (!m) return null;
    const start = m.index + m[0].length;
    for (let i = start, depth = 1; i < code.length; i++) {
        if (code[i] === '{') depth++;
        else if (code[i] === '}' && --depth === 0) return code.slice(start, i);
    }
    return null;
}

/** Every violation of the gate in `src`; [] means it passes. */
function gate(src) {
    const code = stripComments(src), bad = [], found = {};
    let parsed = 0;
    for (const s of callSites(code, 'segGcd')) {
        parsed++;
        const who = owner(code, s.at);
        found[who] = (found[who] || 0) + 1;
    }
    for (const who of new Set([...Object.keys(COLD), ...Object.keys(found)])) {
        const got = found[who] || 0, want = COLD[who] || 0;
        if (got !== want) bad.push('segGcd( in ' + who + ': ' + got + ' call sites, want ' + want);
    }
    for (const name of ['segGcdAt', 'segGcdPull']) {
        const sites = callSites(code, name);
        parsed += sites.length;
        if (sites.length === 0) bad.push(name + '( has no call site');
        for (const s of sites) {
            if (!isStatement(code, s)) bad.push(name + '( used as a value in ' + owner(code, s.at));
        }
    }
    if (parsed === 0) bad.push('zero call sites parsed');
    // A nested helper is charged to V8's inlining budget on every _pull, and the sum / min / max forests
    // then lose inlined callees. So both helper bodies are flat.
    for (const name of ['segGcdAt', 'segGcdPull']) {
        const text = body(code, name);
        if (text === null) { bad.push(name + ' body not found'); continue; }
        for (const m of text.matchAll(/([\w$]+|[\])])\s*\(/g)) {
            if (!['while', 'if', 'for'].includes(m[1])) bad.push(name + ' body contains a call: ' + m[1] + '(');
        }
    }
    return bad;
}

const LIVE = readFileSync(new URL('../LogN.js', import.meta.url), 'utf8');

/** A minimal source that satisfies the gate, so each control below can be seen to flip it. */
const GOOD = [
    'function segGcd(a, b) { return a; }',
    'function segGcdAt(D, d, x, Y, y) {',
    '    let a = D[x], b = Y[y];',
    '    while (b !== 0) { const r = a % b; a = b; b = r; }',
    '    D[d] = a;',
    '}',
    'function segGcdPull(A, x, l, V, r) {',
    '    let a = A[l], b = V[x];',
    '    while (b !== 0) { const q = a % b; a = b; b = q; }',
    '    b = A[r];',
    '    for (; b !== 0;) { const q = a % b; a = b; b = q; }',
    '    if (a !== a) a = 0;',
    '    A[x] = a;',
    '}',
    'export class SegmentTree {',
    '    update(i, value) {',
    '        // t[p] = segGcd(a, b) in a comment is not a site',
    '        if (i) segGcdAt(t, p, c, t, c + 1); else { segGcdPull(t, 1, 2, t, 3) }',
    '    }',
    '    static build(values, kind) {',
    '        t[p] = segGcd(t[c], t[c + 1]);',
    '    }',
    '}',
    'export class SegmentTree2D {',
    '    static build(matrix, kind) {',
    '        a = segGcd(a, b); b = segGcd(a, b);',
    '    }',
    '}',
    'export class PersistentSegTree {',
    '    _build0(lo, hi, seed) {',
    '        V[nn] = segGcd(a, b);',
    '    }',
    '}',
].join('\n');

const OLD_LINE = 't[p] = segGcd(t[c], t[c + 1]);';

/** Insert one line at the top of SegmentTree.update. */
function inUpdate(src, line) {
    const head = /^export class SegmentTree \{[\s\S]*?^ {4}update\(i, value\) \{\n/m;
    assert.match(src, head, 'SegmentTree.update not found');
    return src.replace(head, (m) => m + '        ' + line + '\n');
}

test('gcd static gate: segGcd is cold only; segGcdAt / segGcdPull only store and call nothing', () => {
    assert.deepEqual(gate(LIVE), []);
});

test('gcd static gate control: the conforming sample passes, and each defect in it fails', () => {
    assert.deepEqual(gate(GOOD), []);
    assert.match(gate(inUpdate(GOOD, OLD_LINE)).join('\n'), /segGcd\( in SegmentTree\.update: 1 call sites, want 0/);
    for (const line of ['const z = segGcdAt(t, 1, 2, t, 3);', 'return segGcdAt(t, 1, 2, t, 3);',
        'f(segGcdAt(t, 1, 2, t, 3));', 'segGcdAt(t, 1, 2, t, 3) + 1;', 'z = k ? segGcdPull(t, 1, 2, t, 3) : 0;']) {
        assert.match(gate(inUpdate(GOOD, line)).join('\n'), /used as a value in SegmentTree\.update/, line);
    }
    assert.match(gate(GOOD.replace('V[nn] = segGcd(a, b);', '')).join('\n'), /_build0: 0 call sites, want 1/);
    assert.match(gate('').join('\n'), /zero call sites parsed/);
    assert.deepEqual(gate(inUpdate(GOOD, '/* ' + OLD_LINE + ' */')), []);
});

test('gcd static gate control: a helper body with a call, or a missing helper body, fails', () => {
    const nested = GOOD.replace('    A[x] = a;', '    segGcdAt(A, x, x, A, r);');
    assert.deepEqual(gate(nested), ['segGcdPull body contains a call: segGcdAt(']);
    const inAt = GOOD.replace('    D[d] = a;', '    D[d] = Math.abs(a);');
    assert.deepEqual(gate(inAt), ['segGcdAt body contains a call: abs(']);
    for (const name of ['segGcdAt', 'segGcdPull']) {
        const gone = GOOD.replace('function ' + name + '(', 'function ' + name + 'Gone(');
        assert.ok(gate(gone).includes(name + ' body not found'), name);
    }
});

test('gcd static gate control: LogN.js with one old line put back, or all old lines, fails', () => {
    assert.match(gate(inUpdate(LIVE, OLD_LINE)).join('\n'), /segGcd\( in SegmentTree\.update/);

    const a = '([\\w.]+)'; // the store helpers take plain identifiers, literals or simple index expressions
    const x = '([^,()]+?)';
    const at = new RegExp('(?<!function )\\bsegGcdAt\\(' + a + ', ' + x + ', ' + x + ', ' + a + ', ([^;]+?)\\);', 'g');
    const pull = new RegExp('(?<!function )\\bsegGcdPull\\(' + a + ', ' + x + ', ' + x + ', ' + a + ', ([^;]+?)\\);',
        'g');
    const oldText = LIVE
        .replace(pull, '$1[$2] = segGcd(segGcd($1[$3], $4[$2]), $1[$5]);')
        .replace(at, '$1[$2] = segGcd($1[$3], $4[$5]);');
    assert.ok(gate(oldText).length > 0, 'all-old-lines text passed the gate');
});
