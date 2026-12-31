/**
 * @zakkster/lite-logn -- BPlusTree structure suite (ADR 0024; assertions A-E1 to A-E8, A-E10, A-T1 to A-T4,
 * A-T7), node:test.
 *
 * GATES: every operation leaves a valid B+ tree whose contents equal the test's own sorted array (ORACLE), also
 * with every unused slot overwritten between the operations and with each delete repeated; the exact leaf shapes of
 * the split / share / fuse / edge rules (SHAPES), at most 2L+2 rows per insert and 2L per delete (WORST), pools
 * that never run out (POOLS), an O(1) clear and no leaked rows or trees (CLEAR), and the capacity and key / value
 * doors. Each control plants one fault and asserts the message.
 *
 * Tier: DETERMINISTIC (seeded, no clock). Expected values come from the ADR and the assertion texts.
 * A revert fails here: without the class every test fails; a broken rule throws from its named check.
 * The rank / select part of ORACLE and CLEAR is on by default and FAILS while those methods are missing.
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on a mutant; that run can never pass.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BAD, live, poison, POISONED } from './tools/BPlusTreePoison.mjs';
import { hunt } from './tools/BPlusTreeHunt.mjs';
import { walk } from './tools/BPlusTreeWalk.mjs';
import {
    clear, COLUMNS, drainCycles, oracle, peakLeaves, pools, shapes, snapshot, worst,
} from './tools/BPlusTreeStructure.mjs';

const override = process.env.LOGN_REJECT_LIB;
let libPath = fileURLToPath(new URL('../LogN.js', import.meta.url));
if (override !== undefined) {
    if (!isAbsolute(override) || !/\.(mjs|js)$/.test(override) || !existsSync(override)) {
        throw new Error('LOGN_REJECT_LIB must be an absolute path of an existing .mjs / .js copy: ' + override);
    }
    libPath = override;
    test('override build, not a gate verdict', () => assert.fail('LOGN_REJECT_LIB is set: ' + override));
}
const LIB = pathToFileURL(libPath).href;
const mod = await import(LIB);
const { BPlusTree } = mod;
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function child(code, flags = []) {
    const r = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', code, LIB], {
        cwd: ROOT, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 1 << 20,
    });
    const diag = 'status ' + r.status + ' signal ' + r.signal + '\n' + r.stderr + r.stdout;
    assert.equal(r.status, 0, diag);
    const lines = r.stdout.trim().split('\n');
    return JSON.parse(lines[lines.length - 1]);
}

// --- ORACLE ------------------------------------------------------------------------------------------
test('A-T1 A-E8 ORACLE: walk, contents, rank / select and _version after every operation', () => {
    const c = oracle(mod);
    for (const name of ['append', 'prepend', 'innerSplit', 'share', 'fuse', 'firstFreed', 'nodeSplit',
        'nodeShare', 'nodeFuse', 'rootUp', 'rootDown']) {
        assert.ok(c[name] >= 10, 'floor ' + name + ': ' + c[name]);
    }
    for (let len = 1; len <= 16; len++) {
        assert.ok(c.firstLens[len] > 0, 'first leaf never seen at length ' + len);
        assert.ok(c.lastLens[len] > 0, 'last leaf never seen at length ' + len);
    }
    for (let L = 1; L <= 4; L++) assert.ok(c.levels[L] > 0, 'L = ' + L + ' never seen');
    assert.ok(c.overwrites >= 0.2 * c.sets, 'overwrites ' + c.overwrites + ' of ' + c.sets);
    assert.ok(3 * c.newBeyond >= c.inserts, 'new keys beyond an end ' + c.newBeyond + ' of ' + c.inserts);
    assert.ok(3 * c.frontDeletes >= c.deletes, 'front deletes ' + c.frontDeletes + ' of ' + c.deletes);
    for (const name of ['absent', 'full', 'rejected', 'clears']) assert.ok(c[name] >= 10, name + ': ' + c[name]);
    // the poisoned streams counted the same events (checked by oracle itself), so these floors hold for them too
    assert.ok(c.poison.times >= 30000, 'poisoned ' + c.poison.times + ' times');
    assert.equal(c.poison.clears, c.clears + 39, 'after every clear, and once on each of 39 new trees');
    for (const name of POISONED) assert.ok(c.poison.wrote[name] > 10000, name + ' slots ' + c.poison.wrote[name]);
    assert.equal(c.twice, 398); // 1 + 16 + 17 + 64 + 300 keys
});

// Above the lowest node level ORACLE repairs only 5 nodes and never moves children to the right. Three seeds of the
// hunt with 2,500 keys do both: 9 (full and empty in turn) and 45 (no delete until full) are poisoned, 56 is not and
// takes nine of ten deletes from the front.
test('HUNT: three fixed seeds, walked after every operation, repair nodes two levels up', () => {
    const sum = { highSplit: 0, highShare: 0, highFuse: 0 };
    for (const seed of [9, 45, 56]) {
        const c = hunt(mod, seed, 20000, { walkEvery: 1 });
        assert.deepEqual([c.size, c.height], [2500, 3], 'seed ' + seed);
        assert.ok(c.walks >= 20000, 'walks ' + c.walks);
        for (const name of Object.keys(sum)) sum[name] += c[name];
    }
    assert.ok(sum.highShare >= 20 && sum.highSplit >= 5 && sum.highFuse >= 5, JSON.stringify(sum));
});

// damaged() is below: two levels, leaves on the free list. A node is freed too, and both pools keep unused rows.
test('A-T1 poison writes every slot outside the live tree and none inside it', () => {
    const { t, e } = damaged();
    for (let k = 288; k <= 420; k++) t.delete(k);
    const rest = e.filter(([k]) => k < 288 || k > 420);
    const w = walk(t, rest);
    assert.ok(t._leafFree !== -1 && t._nodeFree !== -1, 'free rows');
    assert.ok(t._leafBump < t._leafCap && t._nodeBump < t._nodeCap, 'rows behind the bump marks');
    const before = snapshot(t), used = live(t, w), wrote = poison(t);
    assert.deepEqual(walk(t, rest), w);
    COLUMNS.forEach((name, c) => {
        let kept = 0;
        t[name].forEach((x, i) => {
            if (Object.is(x, BAD[name])) return;
            assert.ok(Object.is(x, before.cols[c][i]), name + '[' + i + '] is neither poison nor the old number');
            kept++;
        });
        assert.equal(kept, used[name], name + ' slots left alone');
        assert.equal(wrote[name], t[name].length - kept, name + ' slots written');
        assert.ok(wrote[name] > 0, name);
    });
    for (const name of ['_pNode', '_pIdx', '_sF64']) {
        assert.ok(t[name].every((x) => Object.is(x, BAD[name])) && wrote[name] === t[name].length, name);
    }
    assert.equal(POISONED.length, COLUMNS.length + 3);
    // control: one slot in use overwritten too is seen by the walk
    t._lKey[t._firstLeaf * 16] = BAD._lKey;
    assert.throws(() => walk(t, rest), /^Error: walk: separator:/);
});

// 0..432 rising then 144..176 deleted: two levels, three lower nodes, leaves on the free list
function damaged() {
    const t = new BPlusTree(1000), e = [];
    for (let k = 0; k <= 432; k++) { t.set(k, -k); e.push([k, -k]); }
    for (let k = 144; k <= 176; k++) t.delete(k);
    e.splice(144, 33);
    return { t, e };
}
const DAMAGE = [
    ['next of the first leaf', 'link', (t, w) => { t._lNext[w.ids[0]] = w.ids[2]; }],
    ['prev of the second leaf', 'link', (t, w) => { t._lPrev[w.ids[1]] = -1; }],
    ['prev of the first leaf', 'link', (t, w) => { t._lPrev[w.ids[0]] = w.ids[1]; }],
    ['next of the last leaf', 'link', (t, w) => { t._lNext[w.ids[w.ids.length - 1]] = w.ids[0]; }],
    ['one count', 'count', (t) => { t._nCnt[t._root * 16] += 1; }],
    ['separators in use', 'sentinel', (t) => { t._nKeys[t._root] -= 1; }],
    ['one separator', 'separator', (t) => { t._nSep[t._root * 16] = t._nSep[t._root * 16 + 1] - 0.5; }],
    ['one sentinel', 'sentinel', (t) => { t._nSep[t._root * 16 + 15] = 5000; }],
    ['one leaf length', 'count', (t, w) => { t._lLen[w.ids[3]] -= 1; }],
    ['one key', 'order', (t, w) => { t._lKey[w.ids[3] * 16 + 1] = t._lKey[w.ids[3] * 16]; }],
    ['one value', 'entries', (t, w) => { t._lVal[w.ids[3] * 16 + 1] += 0.5; }],
    ['the leaf free list', 'free', (t) => { t._leafFree = -1; }],
];
test('A-T1 control: each of 12 single-slot damages is reported by walk', () => {
    assert.equal(DAMAGE.length, 12);
    for (const [name, rule, hurt] of DAMAGE) {
        const { t, e } = damaged();
        const w = walk(t, e);
        assert.ok(t._leafFree !== -1 && w.height === 2, 'fixture');
        hurt(t, w);
        assert.throws(() => walk(t, e), new RegExp('^Error: walk: ' + rule + ':'), name);
    }
});

// --- SHAPES ------------------------------------------------------------------------------------------
test('A-E3 A-E4 A-E5 A-E7 A-T2 SHAPES: leaf lengths in key order', () => {
    assert.equal(shapes(mod).shapes, 58);
});

// --- doors -------------------------------------------------------------------------------------------
const BAD_CAPACITY = [0, -1, 1.5, NaN, '8', null, 2 ** 26];
function capacityDoor(T) {
    for (const bad of BAD_CAPACITY) {
        const before = process.memoryUsage().arrayBuffers;
        assert.throws(() => new T(bad), {
            name: 'RangeError',
            message: '[lite-logn] BPlusTree capacity must be an integer in [1, 2^26-1], got ' + String(bad),
        });
        assert.ok(process.memoryUsage().arrayBuffers <= before, 'arrayBuffers grew for ' + String(bad));
    }
}
test('A-E2 a bad capacity throws the exact RangeError before any allocation', () => {
    capacityDoor(BPlusTree);
    class OtherText {
        constructor(c) { throw new RangeError('[lite-logn] BPlusTree capacity out of range: ' + String(c)); }
    }
    assert.throws(() => capacityDoor(OtherText), { name: 'AssertionError' });
});

const PREFIX = '[lite-logn] BPlusTree ';
function writeDoors(T) {
    const t = new T(8);
    const rows = [
        ['x', NaN, 'key', 'x'], [NaN, 'x', 'key', 'NaN'], [1, null, 'value', 'null'], [1n, 1, 'key', '1'],
    ];
    for (const [k, v, what, got] of rows) {
        const v0 = t._version;
        assert.throws(() => t.set(k, v), {
            name: 'TypeError', message: PREFIX + what + ' must be a finite number, got ' + got,
        });
        assert.equal(t._version, v0, 'a rejected set moved _version');
    }
    let v0 = t._version;
    const bumps = (n, what) => { assert.equal(t._version - v0, n, what); v0 = t._version; };
    t.set(1, 2); bumps(1, 'insert');
    t.set(1, 3); bumps(1, 'overwrite');
    assert.equal(t.get(1), 3); bumps(0, 'get');
    assert.equal(t.delete(9), false); bumps(0, 'missed delete');
    assert.equal(t.delete(1), true); bumps(1, 'hit delete');
    t.clear(); bumps(1, 'clear');
}
test('A-E8 key and value doors, and _version moves only on a change', () => {
    writeDoors(BPlusTree);
    class ValueFirst extends BPlusTree {
        set(k, v) {
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(PREFIX + 'value must be a finite number, got ' + String(v));
            }
            return super.set(k, v);
        }
    }
    // row 1, set('x', NaN), must report the key
    assert.throws(() => writeDoors(ValueFirst), (e) => e.name === 'AssertionError' &&
        e.actual.message === PREFIX + 'value must be a finite number, got NaN');
});

// --- WORST -------------------------------------------------------------------------------------------
test('A-E6 A-T3 WORST: rows written per operation against the real height', () => {
    const r = worst(mod);
    assert.equal(r.exact, 15);
    assert.equal(r.ops, 15000);
});

test('A-T3 control: each of the four limits lowered by 1 fails', () => {
    for (const kind of ['insert', 'prepend', 'delete', 'front']) {
        assert.throws(() => worst(mod, { lower: kind }), new RegExp('WORST: ' + kind + ' bound:'), kind);
    }
});

test('A-T3 control: one stray write to a far unused slot passes walk and fails WORST', () => {
    class Stray extends BPlusTree {
        set(k, v) {
            super.set(k, v);
            this._lKey[this._lKey.length - 1] += 1;
            return this;
        }
    }
    const t = new Stray(300), e = [];
    for (let k = 0; k < 256; k++) { t.set(k, k); e.push([k, k]); }
    walk(t, e);
    assert.throws(() => worst({ BPlusTree: Stray }), /WORST: insert bound: 7 rows, limit 6/);
});

// --- POOLS -------------------------------------------------------------------------------------------
test('A-E1 A-T4 POOLS: reserved rows, P(C) and the two-ended attack', () => {
    const r = pools(mod);
    assert.equal(r.capacities, 402);
    assert.ok(r.inner > 10000, 'inserts inside inner leaves: ' + r.inner);
});

test('A-T4 control: the leaf formula of build UD runs out under P(C)', () => {
    const old = (c) => ((c - 1) >>> 3) + 1;
    assert.equal(old(19), 3);
    for (const c of [19, 27, 31, 35, 203, 253, 259]) {
        assert.throws(() => peakLeaves(mod, c, old), /POOLS: leaf pool runs out/, 'C = ' + c);
    }
    assert.ok(peakLeaves(mod, 18, old) <= old(18));
});

test('A-T4 2^26 - 1: 8,388,609 leaves and 1,198,373 nodes, nothing that large allocated', () => {
    const r = child(`
        const lib = await import(process.argv[1]);
        class Rec { constructor(n) { this.length = n; } fill() { return this; } }
        for (const n of ['Float64Array', 'Int32Array', 'Uint32Array', 'Uint8Array', 'Int16Array', 'Uint16Array',
            'Int8Array']) globalThis[n] = Rec;
        const t = new lib.BPlusTree(2 ** 26 - 1);
        const standIn = t._lKey instanceof Rec;
        console.log(JSON.stringify({ leaves: t._lLen.length, nodes: t._nKeys.length, standIn }));
    `);
    assert.deepEqual(r, { leaves: 8388609, nodes: 1198373, standIn: true });
});

// --- CLEAR -------------------------------------------------------------------------------------------
test('A-E7 A-E10 A-T7 CLEAR: O(1) clear, reuse, 1,000 fill / drain cycles', () => {
    const r = clear(mod);
    assert.equal(r.cycles, 1000);
    assert.ok(r.altered <= 3);
    assert.ok(r.ops >= 2900, 'operations on cleared trees: ' + r.ops);
});

test('A-E7 control: a clear that keeps _firstLeaf fails', () => {
    class KeepsFirst extends BPlusTree {
        clear() {
            const first = this._firstLeaf;
            super.clear();
            this._firstLeaf = first;
            return this;
        }
    }
    assert.throws(() => clear({ BPlusTree: KeepsFirst }), /CLEAR: walk: link: _firstLeaf/);
});

test('A-E10 control: a fuse that loses the freed leaf fails the drain cycles', () => {
    class Leaks extends BPlusTree {
        delete(k) {
            const r = super.delete(k);
            this._leafFree = -1;
            return r;
        }
    }
    assert.equal(drainCycles(mod, 2), 2);
    assert.throws(() => drainCycles({ BPlusTree: Leaks }, 2), /walk: free: leaves/);
});

test('A-E10 retention: 300 dropped trees finalize (tracker.size() === 0), a kept one does not', () => {
    const r = child(`
        import { createLeakTracker } from '@zakkster/lite-leak';
        const { BPlusTree } = await import(process.argv[1]);
        const tracker = createLeakTracker({ name: 'bplus-retention' });
        const noop = () => {};
        const kept = [];
        function build(tag, keep) {
            const t = new BPlusTree(1000);
            for (let k = 0; k < 1000; k++) t.set(k, k);
            tracker.track(t, noop, tag);
            if (keep) kept.push(t);
        }
        async function drain() {
            for (let g = 0; g < 20 && tracker.size() > 0; g++) {
                globalThis.gc();
                await new Promise((done) => setTimeout(done, 25));
            }
            return tracker.size();
        }
        for (let i = 0; i < 300; i++) build(i, false);
        const dropped = await drain();
        build(300, true);
        const control = await drain();
        console.log(JSON.stringify({ dropped, control, held: kept.length }));
    `, ['--expose-gc']);
    assert.deepEqual(r, { dropped: 0, control: 1, held: 1 });
});
