/**
 * @zakkster/lite-logn -- BPlusTree reads, iterator, Infinity guard, contract and retention, node:test.
 *
 * GATES (ADR decisions/0024; A-R1..A-R7, A-R9, A-T5, A-T6, A-T8, A-E2, A-E8): the four checks of
 * test/tools/BPlusTreeSurface.mjs on the package's class (READS also on extreme keys), their coverage floors, the
 * retention of range generators (child process, lite-leak), and "must fail" controls: a subclass with one planted
 * fault has to be reported by the same check for the stated reason. Tier: DETERMINISTIC.
 *
 * REVERT: without a BPlusTree export all but the two `child:` tests fail; a read, walk or text fault makes the
 * matching check throw 'CheckFault' with the query. Controls that need a change inside the class (predecessor
 * reading slot 15, a leaf hop, stale _lPrev / _firstLeaf, rank / select off by one child, a cached leaf
 * length or cached values in forEach, has reading a stale slot, select on three levels only, a walk that ends
 * at hi untested, the order of the bound tests, no Infinity guard) are source mutants of
 * test/BPlusTreeMutants.test.mjs.
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on a mutant; that run can never pass.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONTRACT, INF, ITER, READS } from './tools/BPlusTreeSurface.mjs';

const override = process.env.LOGN_REJECT_LIB;
let libPath = fileURLToPath(new URL('../LogN.js', import.meta.url));
if (override !== undefined) {
    if (!isAbsolute(override) || !/\.(mjs|js)$/.test(override) || !existsSync(override)) {
        throw new Error('LOGN_REJECT_LIB must be an absolute path of an existing .mjs / .js copy: ' + override);
    }
    libPath = override;
    test('override build, not a gate verdict', () => assert.fail('LOGN_REJECT_LIB is set: ' + override));
}
const LIB = await import(pathToFileURL(libPath).href);
const { BPlusTree, Scapegoat } = LIB;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHILD = fileURLToPath(new URL('./tools/BPlusTreeCheckChild.mjs', import.meta.url));

const child = (lib, check) => spawnSync(process.execPath, [CHILD, lib, check],
    { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL' });

// in a child process: a library whose reads never end is a red at the time limit, not a stuck run
test('READS: fixtures, 3087 windows, forEach, a height 4 tree and the differential (A-R1, R2, R3, R6, A-T5)', () => {
    const r = child(libPath, 'READS');
    assert.equal(r.error, undefined, String(r.error));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const c = JSON.parse(r.stdout.slice('READS '.length));
    assert.equal(c.pairs, 3087);
    assert.equal(c.tall.height, 4);
    assert.equal(c.tall.questions, 2367); // 182 positions x (1 select + 2 points x 6 reads) + select(size)
    // +-MAX_VALUE, subnormals, keys one bit apart, both zeros: 4 heights x 2 zeros x (new, cleared) + 16 x 2 fills
    assert.deepEqual(c.extreme.heights, [0, 0, 1, 1, 2, 2, 3, 3]);
    assert.equal(c.extreme.trees, 48);
    assert.ok(c.extreme.questions >= 100000, 'questions on extreme keys ' + c.extreme.questions);
    assert.ok(c.questions >= 30000, 'questions ' + c.questions);
    for (const [name, n] of Object.entries(c.per)) assert.ok(n >= 1000, name + ' asked ' + n);
    assert.ok(c.heightAt5000 >= 3, 'height ' + c.heightAt5000);
    assert.notEqual(c.leaf, null, 'leaf columns of D-BP2 not found');
    assert.ok(c.leaf.firstThin >= 1000, 'thin first leaf ' + c.leaf.firstThin);
    assert.ok(c.leaf.lastThin >= 1000, 'thin last leaf ' + c.leaf.lastThin);
    assert.deepEqual(c.leaf.prevLens, Array.from({ length: 16 }, (_, i) => i + 1));
});

test('ITER: writes during a walk (A-R5, A-T6)', () => {
    const c = ITER({ BPlusTree });
    assert.equal(c.cells, 9);
    assert.equal(c.wraps, 10);
    assert.equal(c.positions, 144); // 48 keys x 3 upper bounds
    assert.equal(c.kinds, 10);
    assert.ok(c.quiet >= 200, 'refused sets during walks ' + c.quiet);
});

test('ITER: the ten kinds of write are the ten kinds (leaf lengths)', () => {
    const c = ITER({ BPlusTree });
    for (const [name, s] of Object.entries(c.shapes)) {
        assert.notEqual(s, null, name + ': leaf columns of D-BP2 not found');
        assert.deepEqual(s.before, s.wantBefore, name + ' before');
        assert.deepEqual(s.after, s.wantAfter, name + ' after');
    }
});

test('INF: infinite bounds at heights 1, 2 and 3, in a child process with a time-out (A-R4)', () => {
    const r = child(libPath, 'INF');
    assert.equal(r.error, undefined, String(r.error));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.trim(), 'INF {"cases":7}');
});

test('CONTRACT: probe by probe against Scapegoat (A-T8, A-E2, A-E8, A-R7)', () => {
    const c = CONTRACT({ BPlusTree, Scapegoat });
    assert.ok(c.probes >= 45, 'probes ' + c.probes);
    assert.equal(c.differences, 0);
    assert.equal(c.refusals, 51); // 8 keys x 4 reads, 4 ranks, 6 x 2 bounds, ('x', NaN), ('5', 1), (5, 1)
});

// --- the child's exit codes --------------------------------------------------------------------------------
test('child: usage and import problems are exit 2, never a fault', () => {
    for (const [lib, check] of [[libPath, 'NOPE'], ['LogN.js', 'READS'], [CHILD + '.none.mjs', 'READS']]) {
        const r = child(lib, check);
        assert.equal(r.status, 2, lib + ' ' + check + ': ' + r.stdout);
        assert.equal(r.stdout, '');
    }
    const dir = mkdtempSync(join(tmpdir(), 'logn-bp-child-'));
    try {
        const none = join(dir, 'none.mjs');
        writeFileSync(none, 'export const x = 1;\n');
        assert.equal(child(none, 'READS').status, 2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('child: a library whose get throws is a FAULT, exit 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'logn-bp-fault-'));
    try {
        const f = join(dir, 'bad.mjs');
        writeFileSync(f, 'export class BPlusTree {\n  set() { return this; }\n  delete() { return true; }\n' +
            "  successor() { throw new Error('planted'); }\n}\n");
        const r = child(f, 'READS');
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stdout, /^FAULT READS: planted/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- must fail: one planted fault each, on a subclass --------------------------------------------------------
const reds = (check, Planted, reason) => assert.throws(
    () => check({ BPlusTree: Planted, Scapegoat }),
    (e) => e.name === 'CheckFault' && reason.test(e.message),
    'the planted fault is reported with ' + reason);

test('control READS: has without the equality test (A-R1)', () => {
    class P extends BPlusTree {
        has(k) { return super.has(k) || this.size > 0; }
    }
    reds(READS, P, /^READS: .*has\(/);
});

test('control READS: rangeIter stops before hi (A-R1, `>= hi`)', () => {
    class P extends BPlusTree {
        rangeIter(lo, hi) {
            const it = super.rangeIter(lo, hi);
            return (function* () { for (const k of it) if (k < hi) yield k; }());
        }
    }
    reds(READS, P, /^READS: .*rangeIter/);
});

test('control READS: successor with < for <= (A-R3)', () => {
    class P extends BPlusTree {
        successor(k) { return super.has(k) ? k : super.successor(k); }
    }
    reds(READS, P, /^READS: .*successor\(/);
});

test('control READS: forEach stamped with the version (A-R6)', () => {
    class P extends BPlusTree {
        forEach(fn) {
            const v = this._version;
            super.forEach((k, x, t) => {
                fn(k, x, t);
                if (this._version !== v) throw new Error('planted: forEach is stamped');
            });
        }
    }
    assert.throws(() => READS({ BPlusTree: P }), /planted: forEach is stamped/);
});

test('control ITER: version read at the call (A-R5)', () => {
    class P extends BPlusTree {
        rangeIter(lo, hi) {
            const v = this._version, it = super.rangeIter(lo, hi), self = this;
            return (function* () {
                if (self._version !== v) throw new Error('[lite-logn] BPlusTree mutated during iteration');
                yield* it;
            }());
        }
    }
    // the walk throws where it must not: the error is the planted one, not a CheckFault
    assert.throws(() => ITER({ BPlusTree: P }), /BPlusTree mutated during iteration/);
});

test('control ITER: no version test after yield (A-R5)', () => {
    class P extends BPlusTree {
        rangeIter(lo, hi) {
            const inner = super.rangeIter.bind(this);
            return (function* () { yield* [...inner(lo, hi)]; }());
        }
    }
    reds(ITER, P, /^ITER: set after key 1: next\(\) did not throw/);
});

test('control INF: a walk that never ends is reported at the time limit (A-R4)', () => {
    class P extends BPlusTree {
        rangeIter(lo, hi) {
            if (lo === Infinity && hi === Infinity) for (;;);
            return super.rangeIter(lo, hi);
        }
    }
    assert.throws(() => INF({ BPlusTree: P }, { limitMs: 500 }),
        (e) => e.name === 'CheckFault' && /^INF: no end within 500 ms/.test(e.message));
});

test('control CONTRACT: has without typeof, has(\'5\') gives true (A-R7)', () => {
    class P extends BPlusTree {
        has(k) { return typeof k === 'string' ? super.has(Number(k)) : super.has(k); }
    }
    reds(CONTRACT, P, /has\(5\)/);
});

test('control CONTRACT: the value is checked before the key (A-E8, A-T8)', () => {
    class P extends BPlusTree {
        set(k, v) {
            if (typeof v !== 'number' || !Number.isFinite(v)) return super.set(0, v);
            return super.set(k, v);
        }
    }
    reds(CONTRACT, P, /^CONTRACT: set\(NaN, NaN\) text/);
});

test('control CONTRACT: -0 is normalised to 0 (A-T8)', () => {
    class P extends BPlusTree {
        set(k, v) { return super.set(typeof k === 'number' ? k + 0 : k, v); }
    }
    reds(CONTRACT, P, /set\(-0, 7\)/);
});

test('control CONTRACT: clear returns undefined (A-T8)', () => {
    class P extends BPlusTree {
        clear() { super.clear(); }
    }
    reds(CONTRACT, P, /clear returns the tree/);
});

test('control CONTRACT: forEach(null) throws on an empty tree (A-R6)', () => {
    class P extends BPlusTree {
        forEach(fn) {
            if (typeof fn !== 'function') throw new TypeError('fn');
            super.forEach(fn);
        }
    }
    reds(CONTRACT, P, /forEach\(null\) empty/);
});

test('control CONTRACT: another capacity text (A-E2)', () => {
    class P extends BPlusTree {
        constructor(c) {
            try { super(c); } catch (e) { throw new RangeError('BPlusTree: bad capacity ' + String(c)); }
        }
    }
    reds(CONTRACT, P, /^CONTRACT: new BPlusTree\(0\) text/);
});

// --- retention (A-R9, A-T6) ---------------------------------------------------------------------------------
// 18 cycles of 512 generators (A-R9 asks for 3), 256 of each invalidated; control: 512 kept read 512.
const RETENTION = `
import { createLeakTracker } from '@zakkster/lite-leak';
const { BPlusTree } = await import(process.argv[1]);
const tracker = createLeakTracker({ name: 'bplus-retention' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const release = () => {};
function cycle(tag, keep) {
    const t = new BPlusTree(64);
    for (let k = 2; k <= 18; k++) t.set(k, 2 * k);
    t.set(1, 2);
    let thrown = 0;
    for (let i = 0; i < 512; i++) {
        const it = t.rangeIter(-Infinity, Infinity);
        tracker.track(it, release, tag + i);
        it.next();
        if (i >= 256) {
            t.set(9, 1);
            try { it.next(); } catch (e) { if (/mutated during iteration/.test(e.message)) thrown++; }
        }
        if (keep) keep.push(it);
    }
    return thrown;
}
async function drain() {
    for (let g = 0; g < 20 && tracker.size() > 0; g++) { globalThis.gc(); await sleep(25); }
    return tracker.size();
}
const readings = [], thrown = [];
for (let c = 0; c < 18; c++) { thrown.push(cycle(c * 512, null)); readings.push(await drain()); }
const kept = [];
cycle(18 * 512, kept);
for (let g = 0; g < 3; g++) { globalThis.gc(); await sleep(25); }
process.stdout.write(JSON.stringify({ readings, thrown, control: tracker.size(), kept: kept.length }));
`;

test('retention: range generators are collected; the kept control reads 512 (A-R9, A-T6)', () => {
    const r = spawnSync(process.execPath,
        ['--expose-gc', '--input-type=module', '-e', RETENTION, pathToFileURL(libPath).href],
        { cwd: ROOT, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    assert.deepEqual(got.thrown, new Array(18).fill(256));
    assert.deepEqual(got.readings, new Array(18).fill(0));
    assert.equal(got.kept, 512);
    assert.equal(got.control, 512);
});
