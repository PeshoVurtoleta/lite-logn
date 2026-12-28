/**
 * @zakkster/lite-logn -- QuadHeap (4-ary preset of BinaryHeap) correctness suite.
 * Written from the plan ASSERTIONS
 * A5 / A6 / A8 (runtime part), independent of the implementation.
 *
 *   A5  oracle fuzz vs a Map + linear-scan reference, 2 kinds x 6 key classes,
 *       >= 1e5 ops each, white-box 4-ary order check; Floyd build oracle.
 *   A6  twin parity with BinaryHeap (pop KEY sequence; ids when keys unique);
 *       20 throwing calls + 5 quiet no-ops leave every column byte-identical;
 *       error constructor + message equal to the twin's (name swapped).
 *   A8  runtime surface: own names, statics, prototype chain, `arity` getter,
 *       iterator / forEach behaviour.
 *
 * Every expected value comes from the spec, a hand computation (noted inline) or
 * the twin BinaryHeap evaluated at run time -- never from QuadHeap's own output.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { QuadHeap, BinaryHeap } from '../LogN.js';

// --- helpers ----------------------------------------------------------------

// mulberry32: seeded 32-bit-exact PRNG (same as test/BinaryHeap.test.js).
function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function caught(fn) {
    try { fn(); } catch (e) { return e; }
    return null;
}

// White-box 4-ary invariant. Returns null when healthy, else a message.
// parent(i) = (i - 1) >> 2; `_pos[_id[i]] === i`; `_pos` is -1 for every absent id.
function quadOrderProblem(h) {
    const K = h._key, I = h._id, P = h._pos, n = h._n, cap = h._cap;
    const min = h.kind === 'min';
    if (n < 0 || n > cap) return 'n out of range: ' + n;
    for (let i = 0; i < n; i++) {
        if (P[I[i]] !== i) return 'pos[id[' + i + ']] !== ' + i;
        if (i > 0) {
            const p = (i - 1) >> 2;
            if (min ? (K[p] > K[i]) : (K[p] < K[i])) return 'order broken at slot ' + i + ' vs parent ' + p;
        }
    }
    let live = 0;
    for (let id = 0; id < cap; id++) {
        const s = P[id];
        if (s === -1) continue;
        live++;
        if (!(s >= 0 && s < n) || I[s] !== id) return 'pos[' + id + '] = ' + s + ' is not a live slot of id';
    }
    if (live !== n) return 'live pos count ' + live + ' !== n ' + n;
    return null;
}

function snapshot(h) {
    return { key: h._key.slice(), id: h._id.slice(), pos: h._pos.slice(), n: h._n, version: h._version };
}

// Reference extremum over Map<id, key>: key and the full tie set of ids.
function refExt(model, isMin) {
    let key, ids = [];
    for (const [id, k] of model) {
        if (ids.length === 0 || (isMin ? k < key : k > key)) { key = k; ids = [id]; }
        else if (k === key) ids.push(id);
    }
    return { key, ids };
}

function drainKeys(h) {
    const out = [];
    while (h.size > 0) { out.push(h.topKey()); h.pop(); }
    return out;
}

// --- A5: oracle fuzz --------------------------------------------------------

const KEY_CLASSES = {
    int:   (r) => Math.floor(r * 1e6),
    frac:  (r) => Math.floor(r * 1e6) / 64 + 1 / 128,           // odd multiple of 2^-7: never an integer
    big31: (r) => 2 ** 31 + Math.floor(r * 1e6) / 4,            // >= 2^31, quarter steps
    big53: (r) => 2 ** 53 - 1 - Math.floor(r * 1e9),            // exact integers in the 2^53 range
    neg:   (r) => -(1 + Math.floor(r * 1e6) / 3),               // negative, fractional
    ties:  (r) => Math.floor(r * 8),                            // 8 distinct values: heavy ties
};
const CLASS_NAMES = Object.keys(KEY_CLASSES);

function fuzzRun(kind, clsName, seed) {
    const isMin = kind === 'min';
    const keyOf = KEY_CLASSES[clsName];
    const CAP = 256, OPS = 100000, CHECK = 97;
    const h = new QuadHeap(CAP, kind);
    const model = new Map();
    // three independent streams: op choice, id choice, key choice
    const rngOp = mulberry32(seed ^ 0x1111AAAA);
    const rngId = mulberry32(seed ^ 0x2222BBBB);
    const rngKey = mulberry32(seed ^ 0x3333CCCC);
    const bad = [];
    const fail = (m) => { if (bad.length < 5) bad.push(m); };
    const cov = { push: 0, pop: 0, change: 0, removeHit: 0, removeMiss: 0, maxSize: 0, tiePops: 0 };

    const checkpoint = (step) => {
        if (h.size !== model.size) fail('size at ' + step);
        for (let id = 0; id < CAP; id++) {
            if (h.has(id) !== model.has(id)) { fail('has ' + id + ' at ' + step); break; }
            if (h.keyOf(id) !== model.get(id)) { fail('keyOf ' + id + ' at ' + step); break; }
        }
        const ext = refExt(model, isMin);
        if (h.topKey() !== ext.key) fail('topKey at ' + step);
        const pk = h.peek();
        if (ext.ids.length === 0 ? pk !== undefined : !ext.ids.includes(pk)) fail('peek at ' + step);
        const prob = quadOrderProblem(h);
        if (prob) fail(prob + ' at ' + step);
    };

    for (let step = 0; step < OPS; step++) {
        const r = rngOp();
        const id = Math.floor(rngId() * CAP);
        const key = keyOf(rngKey());
        if (r < 0.50) {                                   // push
            if (!model.has(id)) { h.push(id, key); model.set(id, key); cov.push++; }
        } else if (r < 0.70) {                            // pop
            if (model.size === 0) {
                if (h.pop() !== undefined) fail('pop on empty at ' + step);
            } else {
                const ext = refExt(model, isMin);
                if (ext.ids.length > 1) cov.tiePops++;
                const got = h.pop();
                if (!model.has(got)) fail('popped a non-member at ' + step);
                else {
                    if (model.get(got) !== ext.key) fail('popped key !== extremum at ' + step);
                    if (!ext.ids.includes(got)) fail('popped id not in tie set at ' + step);
                    model.delete(got);
                }
                cov.pop++;
            }
        } else if (r < 0.85) {                            // changeKey
            if (model.has(id)) { h.changeKey(id, key); model.set(id, key); cov.change++; }
        } else {                                          // remove
            const had = model.has(id);
            if (h.remove(id) !== had) fail('remove result at ' + step);
            if (had) { model.delete(id); cov.removeHit++; } else cov.removeMiss++;
        }
        if (model.size > cov.maxSize) cov.maxSize = model.size;
        if (step < 2000) {
            const prob = quadOrderProblem(h);
            if (prob) fail(prob + ' at ' + step);
        }
        if (step % CHECK === 0) checkpoint(step);
    }
    checkpoint(OPS);
    // final drain: key sequence must equal the reference's extremum chain
    while (model.size > 0) {
        const ext = refExt(model, isMin);
        const got = h.pop();
        if (model.get(got) !== ext.key || !ext.ids.includes(got)) { fail('drain mismatch'); break; }
        model.delete(got);
    }
    if (h.pop() !== undefined) fail('drain tail');
    return { bad, cov };
}

let seedCounter = 0xC3A50000;
for (const kind of ['min', 'max']) {
    for (const cls of CLASS_NAMES) {
        const seed = seedCounter++;
        test('A5 oracle fuzz ' + kind + '/' + cls + ' (1e5 ops, Map + linear scan)', () => {
            const { bad, cov } = fuzzRun(kind, cls, seed);
            assert.deepEqual(bad, []);
            // coverage floors (expected rates ~27000 / ~20000 / ~7000 / ~7000 of 1e5)
            assert.ok(cov.push >= 15000, 'pushes ' + cov.push);
            assert.ok(cov.pop >= 12000, 'pops ' + cov.pop);
            assert.ok(cov.change >= 4000, 'changeKeys ' + cov.change);
            assert.ok(cov.removeHit >= 2000, 'remove hits ' + cov.removeHit);
            assert.ok(cov.removeMiss >= 2000, 'remove misses ' + cov.removeMiss);
            // 4-ary depth: 1 + 4 + 16 + 64 = 85 slots -> need > 85 for 5 levels' worth of sifts
            assert.ok(cov.maxSize >= 86, 'max size ' + cov.maxSize);
            if (cls === 'ties') assert.ok(cov.tiePops >= 3000, 'tie pops ' + cov.tiePops);
        });
    }
}

test('A5 control: the 4-ary order checker has teeth (a valid BINARY heap is rejected)', () => {
    // Hand-built: array [0, 9, 1, 10, 11, 2] is a valid binary min heap (slot 5's
    // binary parent is slot 2 with key 1 <= 2) and Floyd leaves it unchanged, but
    // under 4-ary parent (5 - 1) >> 2 = 1, key 9 > 2: a violation.
    const b = BinaryHeap.build('min', [0, 1, 2, 3, 4, 5], [0, 9, 1, 10, 11, 2], 8);
    assert.deepEqual(Array.from(b._key.subarray(0, 6)), [0, 9, 1, 10, 11, 2]);
    assert.match(quadOrderProblem(b), /order broken at slot 5 vs parent 1/);
    // and a genuinely 4-ary heap passes
    const q = new QuadHeap(8, 'min');
    for (const [id, k] of [[0, 4], [1, 2], [2, 7], [3, 1], [4, 9], [5, 3]]) q.push(id, k);
    assert.equal(quadOrderProblem(q), null);
});

test('A5 build oracle: every size 0..30 + boundary sizes, min / max, int + ties keys', () => {
    const rng = mulberry32(0xC3B01D);
    const sizes = [];
    for (let n = 0; n <= 30; n++) sizes.push(n);
    sizes.push(84, 85, 86, 100, 341, 342);
    let built = 0;
    for (const kind of ['min', 'max']) {
        for (const n of sizes) {
            for (let rep = 0; rep < 6; rep++) {
                const ids = [], keys = [];
                for (let i = 0; i < n; i++) {
                    ids.push(i);
                    keys.push(rep < 3 ? Math.floor(rng() * 1e6) : Math.floor(rng() * 4));
                }
                const cap = n + 3;
                const h = QuadHeap.build(kind, ids, keys, cap);
                built++;
                assert.ok(h instanceof QuadHeap);
                assert.equal(h.size, n);
                assert.equal(quadOrderProblem(h), null, kind + ' n=' + n + ' rep=' + rep);
                const ref = keys.slice().sort((a, b) => kind === 'min' ? a - b : b - a);
                assert.deepEqual(drainKeys(h), ref, kind + ' n=' + n);
            }
        }
    }
    assert.equal(built, 444, '2 kinds x 37 sizes x 6 reps');
});

test('A5 build hand case: count 6 needs node 1 sifted (Floyd start (count - 2) >> 2)', () => {
    // keys by slot [0, 9, 3, 4, 5, 2]: slot 1 (key 9) has child slot 5 (key 2) -> must be fixed.
    // Hand-sorted ascending: 0, 2, 3, 4, 5, 9.
    const h = QuadHeap.build('min', [0, 1, 2, 3, 4, 5], [0, 9, 3, 4, 5, 2], 6);
    assert.equal(quadOrderProblem(h), null);
    assert.deepEqual(drainKeys(h), [0, 2, 3, 4, 5, 9]);
});

// --- A6: twin parity --------------------------------------------------------

// Deterministic op script. Keys are unique (7919 is coprime to the prime 100003,
// so (c * 7919) % 100003 is injective for c < 100003), fractional via +0.25.
function makeUniqueScript(len, cap, seed) {
    const rng = mulberry32(seed);
    const rngK = mulberry32(seed ^ 0x5A5A5A5A);
    const ops = [];
    let c = 0;
    for (let i = 0; i < len; i++) {
        const r = rng();
        const id = Math.floor(rngK() * cap);
        const key = ((c++ * 7919) % 100003) + 0.25;
        if (r < 0.45) ops.push(['push', id, key]);
        else if (r < 0.70) ops.push(['pop']);
        else if (r < 0.85) ops.push(['change', id, key]);
        else ops.push(['remove', id]);
    }
    return ops;
}

// Applies a script to a heap; guards depend only on the heap's own membership.
// Returns { ids, keys } of every pop (the key read via topKey just before it).
function runScript(h, ops) {
    const ids = [], keys = [];
    for (const op of ops) {
        if (op[0] === 'push') { if (!h.has(op[1])) h.push(op[1], op[2]); }
        else if (op[0] === 'pop') { keys.push(h.topKey()); ids.push(h.pop()); }
        else if (op[0] === 'change') { if (h.has(op[1])) h.changeKey(op[1], op[2]); }
        else h.remove(op[1]);
    }
    while (h.size > 0) { keys.push(h.topKey()); ids.push(h.pop()); }
    return { ids, keys };
}

for (const kind of ['min', 'max']) {
    test('A6 twin parity ' + kind + ': unique-key script -> pop ids AND keys equal BinaryHeap', () => {
        const ops = makeUniqueScript(6000, 64, 0xC3A60001);
        const q = new QuadHeap(64, kind), b = new BinaryHeap(64, kind);
        const rq = runScript(q, ops), rb = runScript(b, ops);
        assert.ok(rq.keys.length > 500, 'script must pop plenty: ' + rq.keys.length);
        assert.deepEqual(rq.keys, rb.keys);
        assert.deepEqual(rq.ids, rb.ids);
        assert.equal(q._version, b._version, '_version bumps once per mutation in both');
        assert.equal(q.size, 0);
        assert.equal(b.size, 0);
    });
}

test('A6 twin parity: mid-script state (size, has, keyOf, peek, topKey) equal at 50 checkpoints', () => {
    const ops = makeUniqueScript(3000, 64, 0xC3A60002);
    const q = new QuadHeap(64, 'min'), b = new BinaryHeap(64, 'min');
    for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        for (const h of [q, b]) {
            if (op[0] === 'push') { if (!h.has(op[1])) h.push(op[1], op[2]); }
            else if (op[0] === 'pop') h.pop();
            else if (op[0] === 'change') { if (h.has(op[1])) h.changeKey(op[1], op[2]); }
            else h.remove(op[1]);
        }
        if (i % 60 === 0) {
            assert.equal(q.size, b.size);
            assert.equal(q.peek(), b.peek());
            assert.equal(q.topKey(), b.topKey());
            for (let id = 0; id < 64; id++) {
                assert.equal(q.has(id), b.has(id));
                assert.equal(q.keyOf(id), b.keyOf(id));
            }
        }
    }
});

test('A6 twin parity with TIES: pop KEY sequence equal (ids may differ among equal keys)', () => {
    const rng = mulberry32(0xC3A60003);
    // push-only-with-fresh-ids + pop, so membership never depends on WHICH tied id popped
    const q = new QuadHeap(3000, 'min'), b = new BinaryHeap(3000, 'min');
    let next = 0;
    const kq = [], kb = [];
    for (let i = 0; i < 5000; i++) {
        if (rng() < 0.6 && next < 3000) {
            const key = Math.floor(rng() * 5);
            q.push(next, key); b.push(next, key); next++;
        } else {
            kq.push(q.topKey()); q.pop();
            kb.push(b.topKey()); b.pop();
        }
    }
    while (q.size) { kq.push(q.topKey()); q.pop(); }
    while (b.size) { kb.push(b.topKey()); b.pop(); }
    assert.ok(kq.length > 1000);
    assert.deepEqual(kq, kb);
});

test('A6 control: a min heap and a max heap on the SAME script differ (the comparison has teeth)', () => {
    const ops = makeUniqueScript(6000, 64, 0xC3A60001);
    const rMin = runScript(new QuadHeap(64, 'min'), ops);
    const rMaxTwin = runScript(new BinaryHeap(64, 'max'), ops);
    assert.notDeepEqual(rMin.keys, rMaxTwin.keys);
    const rMaxQuad = runScript(new QuadHeap(64, 'max'), ops);
    assert.notDeepEqual(rMin.keys, rMaxQuad.keys);
});

// --- A6: rejects ------------------------------------------------------------

const fixture = (C) => {
    const h = new C(8, 'min');
    h.push(0, 5); h.push(1, 3); h.push(2, 9); h.push(3, 1);
    return h;
};

// 20 throwing calls: one per BinaryHeap throw site (2 ctor, 4 push-side incl. full,
// 3 changeKey, keyOf, has, remove = 12 instance calls; 7 build-own sites) plus
// build forwarding a bad capacity to the ctor. setup === null: static / ctor call.
const THROWS = [
    ['ctor bad capacity',        null,                         (C) => new C(0, 'min')],
    ['ctor bad kind',            null,                         (C) => new C(8, 'MIN')],
    ['push bad id',              fixture,                      (C, h) => h.push(8, 1)],
    ['push bad key',             fixture,                      (C, h) => h.push(5, NaN)],
    ['push duplicate id',        fixture,                      (C, h) => h.push(0, 1)],
    ['push full',                (C) => { const h = fixture(C); h._n = h._cap; return h; },
                                                               (C, h) => h.push(5, 1)],
    ['changeKey bad id',         fixture,                      (C, h) => h.changeKey(-1, 1)],
    ['changeKey bad key',        fixture,                      (C, h) => h.changeKey(0, Infinity)],
    ['changeKey non-member',     fixture,                      (C, h) => h.changeKey(6, 1)],
    ['keyOf bad id',             fixture,                      (C, h) => h.keyOf(1.5)],
    ['has bad id',               fixture,                      (C, h) => h.has('0')],
    ['remove bad id',            fixture,                      (C, h) => h.remove(NaN)],
    ['build non-array-like',     null,                         (C) => C.build('min', null, [1], 8)],
    ['build length mismatch',    null,                         (C) => C.build('min', [0, 1], [1], 8)],
    ['build count > capacity',   null,                         (C) => C.build('min', [0, 1, 2], [1, 2, 3], 2)],
    ['build bad length',         null,                         (C) => C.build('min', { length: -1 }, { length: -1 }, 8)],
    ['build bad id',             null,                         (C) => C.build('min', [0, 9], [1, 2], 8)],
    ['build bad key',            null,                         (C) => C.build('min', [0, 1], [1, NaN], 8)],
    ['build duplicate id',       null,                         (C) => C.build('min', [0, 0], [1, 2], 8)],
    ['build bad capacity',       null,                         (C) => C.build('min', [], [], 0)],
];

// 5 quiet no-ops: never throw, return the documented value, change no column.
const QUIET = [
    ['pop on empty',          (C) => new C(4, 'min'), (C, h) => h.pop(),     undefined],
    ['peek on empty',         (C) => new C(4, 'min'), (C, h) => h.peek(),    undefined],
    ['topKey on empty',       (C) => new C(4, 'min'), (C, h) => h.topKey(),  undefined],
    ['keyOf absent id',       fixture,                (C, h) => h.keyOf(6),  undefined],
    ['remove absent id',      fixture,                (C, h) => h.remove(6), false],
];

test('A6 rejects: table sizes are 20 throwing calls and 5 quiet no-ops', () => {
    assert.equal(THROWS.length, 20);
    assert.equal(QUIET.length, 5);
});

for (const [name, setup, call] of THROWS) {
    test('A6 reject "' + name + '": throws, every column unchanged, error == twin (name swapped)', () => {
        const errs = {};
        for (const [label, C] of [['Binary', BinaryHeap], ['Quad', QuadHeap]]) {
            const h = setup ? setup(C) : null;
            const before = h ? snapshot(h) : null;
            const e = caught(() => call(C, h));
            assert.ok(e instanceof Error, label + ' must throw');
            if (h) assert.deepEqual(snapshot(h), before, label + ' snapshot changed by a rejected call');
            errs[label] = e;
        }
        assert.equal(errs.Quad.constructor, errs.Binary.constructor);
        assert.equal(errs.Quad.message, errs.Binary.message.replaceAll('BinaryHeap', 'QuadHeap'));
        assert.ok(errs.Quad.message.startsWith('[lite-logn] QuadHeap'), errs.Quad.message);
        assert.ok(!errs.Quad.message.includes('BinaryHeap'), 'stale twin name: ' + errs.Quad.message);
    });
}

for (const [name, setup, call, expected] of QUIET) {
    test('A6 quiet no-op "' + name + '": returns ' + String(expected) + ', no throw, columns unchanged', () => {
        for (const C of [BinaryHeap, QuadHeap]) {
            const h = setup(C);
            const before = snapshot(h);
            assert.equal(call(C, h), expected);
            assert.deepEqual(snapshot(h), before);
        }
    });
}

test('A6 control: a valid push changes the snapshot (the snapshot comparison has teeth)', () => {
    for (const C of [BinaryHeap, QuadHeap]) {
        const h = fixture(C);
        const before = snapshot(h);
        h.push(5, 0.5);
        const after = snapshot(h);
        assert.notDeepEqual(after, before);
        assert.equal(after.n, before.n + 1);
        assert.equal(after.version, before.version + 1);
    }
});

// --- A8: runtime surface ----------------------------------------------------

test('A8 own prototype names === BinaryHeap\'s + "arity"; symbols equal', () => {
    const want = [...Object.getOwnPropertyNames(BinaryHeap.prototype), 'arity'].sort();
    assert.deepEqual(Object.getOwnPropertyNames(QuadHeap.prototype).sort(), want);
    assert.deepEqual(Object.getOwnPropertySymbols(QuadHeap.prototype),
        Object.getOwnPropertySymbols(BinaryHeap.prototype));
    assert.equal(typeof QuadHeap.prototype[Symbol.iterator], 'function');
    assert.equal(Object.getPrototypeOf(QuadHeap.prototype[Symbol.iterator]),
        Object.getPrototypeOf(BinaryHeap.prototype[Symbol.iterator]), 'both are generator functions');
});

test('A8 static own names equal the twin\'s (build)', () => {
    assert.deepEqual(Object.getOwnPropertyNames(QuadHeap).sort(),
        Object.getOwnPropertyNames(BinaryHeap).sort());
    assert.equal(typeof QuadHeap.build, 'function');
    assert.equal(QuadHeap.build.length, BinaryHeap.build.length);
});

test('A8 descriptor shape of every shared member matches the twin (enumerable, writable, arity of methods)', () => {
    for (const name of Object.getOwnPropertyNames(BinaryHeap.prototype)) {
        const a = Object.getOwnPropertyDescriptor(BinaryHeap.prototype, name);
        const b = Object.getOwnPropertyDescriptor(QuadHeap.prototype, name);
        assert.ok(b, name);
        assert.equal(typeof b.get, typeof a.get, name + ' get');
        assert.equal(typeof b.set, typeof a.set, name + ' set');
        assert.equal(b.enumerable, a.enumerable, name + ' enumerable');
        assert.equal(b.configurable, a.configurable, name + ' configurable');
        assert.equal(b.writable, a.writable, name + ' writable');
        if (typeof a.value === 'function') assert.equal(b.value.length, a.value.length, name + ' length');
    }
});

test('A8 no extends: prototype parent is Object.prototype, constructor parent is Function.prototype', () => {
    assert.equal(Object.getPrototypeOf(QuadHeap.prototype), Object.prototype);
    assert.equal(Object.getPrototypeOf(QuadHeap), Function.prototype);
    assert.equal(new QuadHeap(4) instanceof BinaryHeap, false);
    assert.equal(QuadHeap.build('min', [0], [1], 2) instanceof BinaryHeap, false);
});

test('A8 arity: 4 on a prototype getter (no setter), not an own property; BinaryHeap has none', () => {
    const h = new QuadHeap(8);
    assert.equal(h.arity, 4);
    assert.equal(QuadHeap.build('max', [0, 1], [1, 2], 4).arity, 4);
    assert.equal(Object.hasOwn(h, 'arity'), false);
    const d = Object.getOwnPropertyDescriptor(QuadHeap.prototype, 'arity');
    assert.equal(typeof d.get, 'function');
    assert.equal(d.set, undefined);
    assert.equal(d.enumerable, false);
    assert.throws(() => { h.arity = 2; }, TypeError);   // strict mode: getter-only assignment
    assert.equal(h.arity, 4);
    assert.deepEqual(Object.keys(h), Object.keys(new BinaryHeap(8)));
    assert.equal('arity' in BinaryHeap.prototype, false);
    assert.equal('arity' in new BinaryHeap(8), false);
});

test('A8 defaults and getters: kind "min" by default, capacity, size', () => {
    const h = new QuadHeap(8);
    assert.equal(h.kind, 'min');
    assert.equal(new QuadHeap(8, undefined).kind, 'min');
    assert.equal(new QuadHeap(8, 'max').kind, 'max');
    assert.equal(h.capacity, 8);
    assert.equal(h.size, 0);
    h.push(1, 2);
    assert.equal(h.size, 1);
});

test('A8 iterator and forEach visit every live id exactly once', () => {
    const h = new QuadHeap(64, 'min');
    const live = new Set();
    for (let i = 0; i < 40; i++) { h.push(i, (i * 37) % 41); live.add(i); }
    h.remove(5); live.delete(5);
    h.pop(); // removes some id; recompute live from has()
    for (let id = 0; id < 64; id++) { if (!h.has(id)) live.delete(id); }
    const viaIter = [...h];
    assert.equal(viaIter.length, h.size);
    assert.equal(new Set(viaIter).size, viaIter.length, 'iterator repeats an id');
    assert.deepEqual([...viaIter].sort((a, b) => a - b), [...live].sort((a, b) => a - b));
    const viaEach = [];
    let sameHeap = true;
    h.forEach((id, key, self) => { viaEach.push(id); if (self !== h) sameHeap = false; assert.equal(key, h.keyOf(id)); });
    assert.equal(sameHeap, true);
    assert.deepEqual(viaEach, viaIter, 'forEach and iterator walk the same heap-array order');
    // empty heap: nothing visited, no throw
    assert.deepEqual([...new QuadHeap(4)], []);
});

test('A8 iterator throws on mutation (push / pop / changeKey / remove / clear), same text as BinaryHeap', () => {
    const mk = (C) => { const h = new C(8); h.push(0, 3); h.push(1, 1); h.push(2, 2); h.push(3, 5); return h; };
    const mutators = [
        (h) => h.pop(), (h) => h.push(4, 9), (h) => h.changeKey(0, 100),
        (h) => h.remove(1), (h) => h.clear(),
    ];
    for (const mut of mutators) {
        const eb = caught(() => { const h = mk(BinaryHeap); for (const _id of h) mut(h); });
        const eq = caught(() => { const h = mk(QuadHeap); for (const _id of h) mut(h); });
        assert.ok(eb && eq, 'both must throw');
        assert.equal(eq.constructor, eb.constructor);
        assert.equal(eq.message, eb.message.replaceAll('BinaryHeap', 'QuadHeap'));
        assert.match(eq.message, /\[lite-logn\]/);
    }
    // a clean walk completes
    const h = mk(QuadHeap);
    let count = 0;
    for (const _id of h) count++;
    assert.equal(count, 4);
});

test('A8 clear / reuse: clear resets size and reverse map, heap is reusable', () => {
    const h = new QuadHeap(8, 'max');
    for (let i = 0; i < 6; i++) h.push(i, i);
    h.clear();
    assert.equal(h.size, 0);
    assert.equal(h.has(3), false);
    assert.equal(h.keyOf(3), undefined);
    assert.equal(quadOrderProblem(h), null);
    h.push(3, 7);
    assert.equal(h.peek(), 3);
});
