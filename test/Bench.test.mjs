/**
 * @zakkster/lite-logn -- benchmark suite GATE (node:test).
 *
 * Repo-only. The real gate for the eight-dimension Bench v2 suite ADOPTED from
 * lite-o1 (a COPY-AND-WIRE session). It proves:
 *
 *   1. ANTI-VACUITY. Every dimension (D1..D8), for every member, returns positive,
 *      non-degenerate numbers where a measurement applies; every INAPPLICABLE cell
 *      is the STRING "n/a", NEVER a numeric 0. vacuityCheck throws on an empty array
 *      or an impossible 0 -> this test fails -> non-zero exit. (Allocation-per-op +
 *      GC-pause are ALLOWED 0 -- for a zero-GC library 0 is correct, so they are
 *      excluded from _check.)
 *
 *   2. FIXED-SEED DETERMINISM. Two runs of the workload trace at the gate seed
 *      0x9e3779b1 produce BYTE-IDENTICAL trace hashes -- a pure function of the seed
 *      (the repo's Numerical Recipes LCG).
 *
 *   3. STRUCTURE. D1 emits exactly the gated witness op-rows (Matrix.OP_ROWS); the FOILS
 *      registry carries those + the SkipList counter-foil; the matrix is SUBJECTS x DIMENSIONS.
 *
 * Runs in-process at SMALL sizes; D1 skips the O(n^2) foil here (opts.foil=false) and
 * defers the "foil leaves the line" proof to `npm run bench` + the witness gate. The
 * orchestrator Bench.mjs runs the full sizes in clean child processes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    D1, D2, D3, D4, D5, D6, D7, D8, traceHash, vacuityCheck,
    memberBytes, theoreticalMinPerLive, makeSubject, makeOpKernel, churnNs, FOILS, foilRowKeys,
    buildOrderNs, orderedNs, ORDER_SENSITIVE,
} from '../benchmark/Dimensions.mjs';
import {
    SUBJECTS, OP_ROWS, DIMENSIONS, NA, RATIONALE, counterFoilFor, cells, PRESET_OF, rowOwner, baselineFor,
    supportsWorkload,
} from '../benchmark/Matrix.mjs';
import {
    stats, bootstrapCI, mannWhitney, subtractOverhead, calibrateOverheadNs, median,
    BOOTSTRAP_RESAMPLES, CI_LEVEL, MW_Z_THRESHOLD,
} from '../benchmark/Harness.mjs';
import { createBenchKit, validateManifest } from '../benchmark/Template.mjs';
import { driftFraction, driftExceeds, DRIFT_LIMIT, sentinelMetric } from '../benchmark/Bench.mjs';

// Bench v3 re-adopt (reconcile from lite-o1's upgraded shared kit).
import { clearWitness } from '../benchmark/Dimensions.mjs';
import {
    OP_CLASS, OLOGN_WORST, OLOGN_EXPECTED, OLOGN_AMORTIZED, OLOGN2_WORST, CLEAR_WITNESS, CLEAR_WITNESS_EXCLUDED,
    CLAIM_CLASS, classifyClaim,
} from '../benchmark/Matrix.mjs';
import {
    SPIKE_TAGS, assertTag, tagByte, attributeMax, bandOf, CACHE_BANDS, paretoFrontier, sparseTax,
} from '../benchmark/Template.mjs';
import { renderHtml } from '../benchmark/Report.mjs';
import {
    MEMBERS as WITNESS_MEMBERS, BINARYHEAP_R2_FLOOR, BINARYHEAP_SLOPE_LO, BINARYHEAP_SLOPE_HI,
} from './witness.mjs';
import * as WITNESS from './witness.mjs';
import * as LOGN from '../LogN.js';
import { BinaryHeap, QuadHeap, Fenwick, SegmentTree, SkipList, Treap, Scapegoat, MinMaxHeap, SplayTree, BinomialHeap, PairingHeap, FibonacciHeap, Fenwick2D, SegmentTree2D, SortedArray, PersistentSegTree, LinkCutTree, EulerTourTree,
    BPlusTree } from '../LogN.js';
import { readFileSync } from 'node:fs';

const SEED = 0x9e3779b1 >>> 0;

// Small per-dimension opts so the gate runs fast in-process; the orchestrator runs
// the full sizes in clean child processes. D1: 2-point fit, foil skipped (see above).
const OPTS = {
    D1: { seed: SEED, points: 2, foil: false },
    D2: { seed: SEED, n: 1024, total: 1 << 14 },
    D3: { seed: SEED, n: 2048 },
    D4: { seed: SEED, sizes: [1e3, 1e4], reps: 30, gapN: 4096 },
    D5: { seed: SEED },
    D6: { seed: SEED, sizes: [1e3, 1e4], ops: 3e4 },
    D7: { seed: SEED, n: 2048, loadFactors: [0.3, 0.5, 0.7, 0.9], orderN: 1024 },
    D8: { seed: SEED, n: 2048 },
};

const SYNC = { D1, D2, D3, D4, D7, D8 };
const ASYNC = { D5, D6 };

/** Op-row count per member (the gated D1 witness rows). */
const OPS_PER_MEMBER = { BinaryHeap: 2, Fenwick: 2, SegmentTree: 2, SkipList: 2, Treap: 1, Scapegoat: 1, MinMaxHeap: 1, SplayTree: 1, BinomialHeap: 1, PairingHeap: 1, FibonacciHeap: 1, Fenwick2D: 2, SegmentTree2D: 2, SortedArray: 1, PersistentSegTree: 1, MergeSortTree: 1, WaveletTree: 1, CartesianTree: 1, LinkCutTree: 1, EulerTourTree: 1,
    BPlusTree: 1 };

for (const member of SUBJECTS) {
    test('anti-vacuity: ' + member + ' D1/D2/D3/D4/D7/D8 return positive numbers', () => {
        for (const [dim, fn] of Object.entries(SYNC)) {
            const r = fn(member, OPTS[dim]);
            assert.equal(r.dim, dim);
            assert.equal(r.member, member);
            assert.ok(vacuityCheck(r), dim + '/' + member + ' vacuity');
        }
    });

    test('anti-vacuity: ' + member + ' D5/D6 (async) return positive numbers', async () => {
        for (const [dim, fn] of Object.entries(ASYNC)) {
            const r = await fn(member, OPTS[dim]);
            assert.equal(r.dim, dim);
            assert.ok(vacuityCheck(r), dim + '/' + member + ' vacuity');
        }
    });

    test('D1: ' + member + ' emits its gated witness op-rows (numeric r2/slope, on-line boolean)', () => {
        const r = D1(member, OPTS.D1);
        assert.equal(r.ops.length, OPS_PER_MEMBER[member], member + ' op-row count');
        for (const o of r.ops) {
            assert.equal(typeof o.r2, 'number', member + '.' + o.op + ' r2 numeric');
            assert.ok(o.r2 > 0 && o.r2 <= 1.0000001, member + '.' + o.op + ' r2 in (0,1]');
            assert.equal(typeof o.slope, 'number', member + '.' + o.op + ' slope numeric');
            assert.equal(typeof o.onLine, 'boolean', member + '.' + o.op + ' onLine boolean');
        }
    });

    test('D1: ' + member + ' counter-foil + max single insert are the string n/a unless SkipList (never 0)', () => {
        const r = D1(member, OPTS.D1);
        if (member === 'SkipList') {
            assert.equal(typeof r.counterFoil, 'object', 'SkipList counter-foil must be an object');
            assert.equal(typeof r.counterFoil.getNsPerOp, 'number');
            assert.deepEqual(r.counterFoil.cannotAnswer, ['successor', 'predecessor', 'rangeIter']);
            assert.equal(typeof r.maxSingleOp, 'number', 'SkipList max single insert must be numeric');
            assert.ok(r.maxSingleOp > 0, 'max single insert must be positive');
        } else {
            assert.equal(r.counterFoil, NA, member + ' counter-foil must be the NA string');
            assert.notEqual(r.counterFoil, 0, member + ' counter-foil must never be the number 0');
            assert.equal(r.maxSingleOp, NA, member + ' max single insert must be the NA string');
        }
    });

    test('D5 tree-shaking: ' + member + ' single import drops the other members', async () => {
        const r = await D5(member, OPTS.D5);
        assert.ok(r.ratio < 0.5,
            member + ' single/all ratio ' + r.ratio.toFixed(3) + ' must be < 0.50 ' +
            '(single ' + r.single.gzip + 'B vs all ' + r.all.gzip + 'B)');
    });

    test('D7: ' + member + ' string/object keys are the NA string; insertion order NA unless order-sensitive', () => {
        const r = D7(member, OPTS.D7);
        assert.equal(typeof r.keyTypes.int, 'number', member + ' int key must be numeric');
        assert.equal(r.keyTypes.string, NA, member + ' string key must be the NA string');
        assert.equal(r.keyTypes.object, NA, member + ' object key must be the NA string');
        assert.notEqual(r.keyTypes.string, 0, member + ' string key must never be 0');
        if (member === 'BinaryHeap' || member === 'SkipList' || member === 'Treap' || member === 'Scapegoat' || member === 'MinMaxHeap' || member === 'SplayTree' || member === 'BinomialHeap' || member === 'PairingHeap' || member === 'FibonacciHeap' ||
            member === 'BPlusTree') {
            assert.equal(typeof r.insertionOrder, 'object', member + ' insertion order must be measured');
            assert.ok(r.insertionOrder.adversarial > 0, member + ' adversarial order must be positive');
        } else {
            assert.equal(r.insertionOrder, NA, member + ' (index-addressed) insertion order must be NA');
            assert.notEqual(r.insertionOrder, 0, member + ' insertion order must never be 0');
        }
    });

    test('D8: ' + member + ' ordered workload is the NA string unless an ordered map (never 0)', () => {
        const r = D8(member, OPTS.D8);
        assert.ok(r.churn.nsPerOp > 0, member + ' churn must be positive');
        if (member === 'SkipList' || member === 'Treap' || member === 'Scapegoat' || member === 'SplayTree' || member === 'SortedArray' ||
            member === 'BPlusTree') {
            assert.equal(typeof r.ordered, 'object', member + ' ordered workload must be measured');
            assert.ok(r.ordered.successorNsPerOp > 0 && r.ordered.rangeScanNsPerKey > 0);
        } else {
            assert.equal(r.ordered, NA, member + ' ordered workload must be the NA string');
            assert.notEqual(r.ordered, 0, member + ' ordered workload must never be 0');
        }
    });

    test('D6: ' + member + ' carries a per-op-row alloc curve (zeroAlloc + throughput points)', async () => {
        const r = await D6(member, OPTS.D6);
        assert.equal(r.perOp.length, OPS_PER_MEMBER[member], member + ' D6 op-row count');
        assert.deepEqual(r.perOp.map((o) => o.row), OP_ROWS.filter((k) => rowOwner(k) === member), member + ' D6 row keys');
        for (const o of r.perOp) {
            assert.ok(o.points.length > 0, member + '.' + o.op + ' must carry sweep points');
            for (const p of o.points) {
                assert.ok(p.opsPerMs > 0 && Number.isFinite(p.opsPerMs), member + '.' + o.op + ' throughput positive');
                assert.ok(p.bytesPerOp >= 0, member + '.' + o.op + ' bytes/op non-negative');
            }
        }
    });

    test('fixed-seed determinism: ' + member + ' trace hash is byte-identical across runs', () => {
        const a = traceHash(member, SEED, 20000);
        const b = traceHash(member, SEED, 20000);
        assert.equal(a, b, member + ' trace hash must be deterministic at seed 0x9e3779b1');
        assert.equal(typeof a, 'number');
        assert.ok(a >>> 0 === a, 'trace hash is a uint32');
        const c = traceHash(member, (SEED ^ 0x1) >>> 0, 20000);
        assert.notEqual(a, c, member + ' trace hash must depend on the seed');
    });
}

test('structure: D1 emits exactly the 27 gated witness op-rows across the 21 members', () => {
    let total = 0;
    const rowKeys = [];
    for (const m of SUBJECTS) {
        const r = D1(m, OPTS.D1);
        total += r.ops.length;
        for (const o of r.ops) rowKeys.push(o.row);
    }
    assert.equal(total, 27, 'D1 must emit exactly 27 gated op-rows');
    assert.deepEqual(rowKeys, OP_ROWS, 'the emitted op-rows must equal Matrix.OP_ROWS');
});

test('structure: every emitted D1 row key is unique and the union equals OP_ROWS exactly', () => {
    const seen = new Set();
    for (const m of SUBJECTS) {
        for (const o of D1(m, OPTS.D1).ops) {
            assert.equal(typeof o.row, 'string', m + ' op ' + o.op + ' must carry a row key');
            assert.equal(o.row.slice(o.row.indexOf('.') + 1), o.op, 'row key ends in its op');
            assert.ok(!seen.has(o.row), 'row key ' + o.row + ' emitted twice');
            seen.add(o.row);
        }
    }
    assert.equal(seen.size, OP_ROWS.length);
    assert.deepEqual([...seen].sort(), [...OP_ROWS].sort(), 'union of emitted rows equals OP_ROWS');
});

test('structure: rowOwner / PRESET_OF -- presets belong to a member, never a subject; fail closed', () => {
    for (const k of OP_ROWS) assert.ok(SUBJECTS.includes(rowOwner(k)), k + ' owner must be a subject');
    assert.equal(rowOwner('BinaryHeap.pop'), 'BinaryHeap');
    assert.equal(rowOwner('QuadHeap.pop'), 'BinaryHeap', 'QuadHeap is a preset of BinaryHeap');
    assert.ok(Object.isFrozen(PRESET_OF));
    for (const [k, v] of Object.entries(PRESET_OF)) {
        assert.ok(SUBJECTS.includes(v), 'PRESET_OF value ' + v + ' must be a subject');
        assert.ok(!SUBJECTS.includes(k), 'preset ' + k + ' must not be a subject');
    }
    assert.equal(PRESET_OF.QuadHeap, 'BinaryHeap');
    assert.equal(SUBJECTS.length, 21);
    assert.equal(SUBJECTS[20], 'BPlusTree', 'the newest member is last');
    assert.equal(OP_ROWS[26], 'BPlusTree.get', 'its row is last');
    for (const bad of ['Nope.pop', 'constructor.pop', '__proto__.pop', 'toString.pop', 'BinaryHeap', 'BinaryHeap.', '.pop', '', '.',
        undefined, null, 7, {}, ['BinaryHeap.pop']]) {
        assert.throws(() => rowOwner(bad), /\[bench\]/, 'rowOwner must throw for ' + String(bad));
    }
});

test('D1 for a preset name used as a SUBJECT throws, like any non-member', () => {
    assert.throws(() => D1('QuadHeap', OPTS.D1), /unhandled member/);
    assert.throws(() => D1('Nope', OPTS.D1), /unhandled member/);
});

test('D6 dispatch: D6(BinaryHeap) runs its QuadHeap.pop row on a real QuadHeap (the prototype pop() is called)', async () => {
    // Teeth for the preset dispatch: D6 builds each row's kernel from the ROW's own name (QuadHeap),
    // not from the subject it was asked for (BinaryHeap). A D6 that dispatched the preset row by the
    // subject would run BinaryHeap's kernel under the QuadHeap.pop label and leave this counter at 0.
    const original = QuadHeap.prototype.pop;
    assert.equal(typeof original, 'function', 'QuadHeap must have a real pop() to spy on');
    let calls = 0;
    let r;
    QuadHeap.prototype.pop = function () { calls++; return original.apply(this, arguments); };
    try {
        r = await D6('BinaryHeap', OPTS.D6);
    } finally {
        QuadHeap.prototype.pop = original;
    }
    assert.equal(QuadHeap.prototype.pop, original, 'QuadHeap pop() must be restored');
    assert.ok(calls > 0, 'D6(BinaryHeap) must call the REAL QuadHeap.prototype.pop; a subject-keyed dispatch reads 0 here (got ' + calls + ')');
    assert.ok(r.perOp.some((o) => o.row === 'QuadHeap.pop'), 'D6(BinaryHeap).perOp must carry the QuadHeap.pop row');
});

test('report: row labels printed from o.row are the row keys, for every OP_ROWS key (D1 and D6)', () => {
    // Minimal cells for the dimensions this test does not inspect (renderHtml reads every dimension).
    const other = {
        D2: { points: [{ ops: 1000, nsPerOp: 1 }, { ops: 2000, nsPerOp: 1 }], drift: 1 },
        D3: { bytesPerLive: 8, theoreticalMinPerLive: 8, peakBackingBytes: 1024, overheadRatio: 1, loadFactorCurve: [{ overheadRatio: 1, loadFactor: 0.25, bytesPerLive: 8 }], heapAfterClearKB: 0 },
        D4: { strideSweep: [{ workingSet: 1000, nsPerElem: 1 }], denseNsPerOp: 1, randomNsPerOp: 1, gap: 1 },
        D5: { single: { min: 100, gzip: 50 }, all: { min: 1000, gzip: 500 }, ratio: 0.1, underForty: true },
        D7: { keyTypes: { int: 1, string: 'n/a', object: 'n/a' }, loadFactors: [{ nsPerOp: 1 }], nearFullNs: 1, insertionOrder: 'n/a' },
        D8: { churn: { nsPerOp: 1 }, ordered: 'n/a' },
    };
    const mk = (withRow, rowFor = (k) => k) => {
        const results = {};
        for (const m of SUBJECTS) {
            for (const d of ['D2', 'D3', 'D4', 'D5', 'D7', 'D8']) results[m + '/' + d] = other[d];
            const mine = OP_ROWS.filter((k) => rowOwner(k) === m);
            const tag = (k) => { const o = { op: k.slice(k.indexOf('.') + 1) }; if (withRow) o.row = rowFor(k); return o; };
            results[m + '/D1'] = {
                ops: mine.map((k) => Object.assign(tag(k), { r2: 0.99, slope: 5, slopeLo: 1, slopeHi: 10, onLine: true, foilR2: 0.4, foilOff: true, foilName: 'foil' })),
                counterFoil: 'n/a',
            };
            results[m + '/D6'] = { perOp: mine.map((k) => Object.assign(tag(k), { zeroAlloc: true, points: [{ opsPerMs: 1 }] })) };
        }
        return renderHtml({
            meta: { seed: 1, node: 'v', arch: 'a', platform: 'p', date: 'd' },
            subjects: SUBJECTS, dimensions: DIMENSIONS, results,
            clearWitness: { members: [], results: {} }, clearWitnessExcluded: {}, opClass: {},
        });
    };
    const withRow = mk(true);
    for (const k of OP_ROWS) assert.ok(withRow.includes('<td>' + k + '</td>'), 'label ' + k + ' must be printed');
    assert.throws(() => mk(false), /no row key/, 'a payload without row keys must fail closed, never print a guessed label');
    // Teeth: a row key that differs from member + op (a preset row) must print as o.row, not member.op.
    const quad = mk(true, (k) => (k === 'BinaryHeap.pop' ? 'QuadHeap.pop' : k));
    // Occurrences: one D1 + one D6 table cell per row printed as QuadHeap.pop (the renamed BinaryHeap.pop row, plus any
    // real QuadHeap.pop row the payload already carries).
    const quadRows = OP_ROWS.filter((k) => k === 'BinaryHeap.pop' || k === 'QuadHeap.pop').length;
    assert.equal(quad.split('<td>QuadHeap.pop</td>').length - 1, 2 * quadRows, 'QuadHeap.pop printed in the D1 and D6 tables');
    assert.ok(!quad.includes('<td>BinaryHeap.pop</td>'), 'the member.op label must not be printed when row differs');
});

test('structure: the FOILS registry is the 27 gated rows + the SkipList counter-foil (28 keys); cells() is 21 x 8 = 168', () => {
    assert.deepEqual(foilRowKeys(), OP_ROWS, 'FOILS gated rows must equal OP_ROWS');
    for (const k of OP_ROWS) assert.ok(FOILS[k] && typeof FOILS[k].run === 'function', k + ' must carry a kernel');
    assert.ok(FOILS['SkipList.counter'] && FOILS['SkipList.counter'].kind === 'counter-foil',
        'the SkipList counter-foil must be registered');
    assert.equal(Object.keys(FOILS).length, OP_ROWS.length + 1, 'FOILS = 27 gated rows + 1 counter-foil');
    assert.equal(Object.keys(FOILS).length, 28, 'FOILS = 27 gated rows + 1 counter-foil = 28 keys');
    assert.equal(cells().length, SUBJECTS.length * DIMENSIONS.length, 'matrix must be 21 x 8 = 168 cells');
    assert.equal(cells().length, 168);
    for (const m of SUBJECTS) for (const d of DIMENSIONS) {
        assert.equal(typeof baselineFor(m, d), 'string', m + '/' + d + ' names its baseline, or n/a');
    }
});

test('D1 foil path (exercised once, cheaply): the O(n) foil LEAVES the log line', () => {
    // The full O(n^2) foil is skipped in the vacuity loop; run it once for one
    // member (BinaryHeap, two op-rows, small sweep; the first row is read) to prove the foil path + off-line verdict.
    const r = D1('BinaryHeap', { seed: SEED, points: 2, foil: true });
    const o = r.ops[0];
    assert.equal(typeof o.foilR2, 'number', 'foil r2 must be numeric when the foil is computed');
    assert.equal(typeof o.foilOff, 'boolean', 'foilOff must be a boolean when the foil is computed');
    assert.ok(o.foilR2 >= 0 && o.foilR2 <= 1.0000001, 'foil r2 in [0,1]');
});

// QA (coverage gap closed): the test above only checked foilR2/foilOff are the RIGHT
// TYPES -- it never checked the foil actually DEPARTS the log line. A foil silently
// pointed at the real O(log n) op (or any accidentally-logarithmic substitute) would
// still pass it. This is the genuine, non-vacuous departure check, across every one
// of the gated op-rows, not just BinaryHeap.pop. points MUST be >= 5: a fit through
// only 2 or 3 points is nearly-always R^2 ~ 1 regardless of the underlying shape (a
// line is trivially perfectly determined by too few points), which would make this
// assertion vacuously pass on ANY foil, defeating the whole point of the check.
test('D1 foil departure (all 27 gated op-rows): every foil genuinely MISSES the R^2 floor', () => {
    let checked = 0;
    for (const member of SUBJECTS) {
        const r = D1(member, { seed: SEED, points: 5, foil: true });
        for (const o of r.ops) {
            assert.ok(o.foilOff === true,
                member + '.' + o.op + ' foil must be OFF-LINE (foilR2=' + o.foilR2 + ' floor=' + o.r2Floor + ')');
            assert.ok(o.foilR2 < o.r2Floor,
                member + '.' + o.op + ' foil r2 ' + o.foilR2 + ' must miss the R^2 floor ' + o.r2Floor);
            checked++;
        }
    }
    assert.equal(checked, 27, 'must have checked all 27 gated op-rows for foil departure');
});

test('vacuityCheck has teeth: an impossible 0 in _check throws', () => {
    assert.throws(() => vacuityCheck({ dim: 'DX', member: 'X', _check: [1, 0, 2] }), /impossible value/);
    assert.throws(() => vacuityCheck({ dim: 'DX', member: 'X', _check: [] }), /no _check values/);
    assert.throws(() => vacuityCheck({ dim: 'DX', member: 'X', _check: [1], points: [] }), /empty array/);
    assert.throws(() => vacuityCheck({ dim: 'DX', member: 'X', _check: [1], ops: [] }), /empty array/);
    assert.throws(() => vacuityCheck({ dim: 'DX', member: 'X', _check: [-3] }), /impossible value/);
    assert.throws(() => vacuityCheck({ dim: 'DX', member: 'X', _check: [Infinity] }), /impossible value/);
});

test('fall-through THROWS: every per-member dispatch site rejects an unknown member', () => {
    assert.throws(() => memberBytes('Bogus', {}), /unhandled member: Bogus/);
    assert.throws(() => theoreticalMinPerLive('Bogus'), /unhandled member: Bogus/);
    assert.throws(() => makeSubject('Bogus', 16), /unhandled member: Bogus/);
    assert.throws(() => churnNs('Bogus', 16, SEED), /unhandled member: Bogus/);
    assert.throws(() => traceHash('Bogus', SEED, 8), /unhandled member: Bogus/);
    assert.throws(() => makeOpKernel('BinaryHeap', 'bogus', 16), /unhandled op-row/);
    assert.throws(() => D1('Bogus', OPTS.D1), /unhandled member: Bogus/);
    assert.throws(() => D2('Bogus', OPTS.D2), /unhandled member: Bogus/);
    assert.throws(() => D3('Bogus', OPTS.D3), /unhandled member: Bogus/);
    // Every real SUBJECT resolves in each dispatch site.
    for (const m of SUBJECTS) {
        assert.ok(theoreticalMinPerLive(m) > 0, m + ' theoMin positive');
        assert.equal(typeof makeSubject(m, 16).op, 'function', m + ' makeSubject');
        assert.equal(typeof traceHash(m, SEED, 8), 'number', m + ' traceHash');
    }
    for (const k of OP_ROWS) {
        const [mem, op] = k.split('.');
        assert.equal(typeof makeOpKernel(mem, op, 16).op, 'function', k + ' makeOpKernel');
    }
});

test('RATIONALE: all 21 members carry a FAIR-ALREADY verdict; only SkipList names a counter-foil', () => {
    for (const m of SUBJECTS) {
        const r = RATIONALE[m];
        assert.ok(r, m + ' must have a rationale');
        assert.equal(r.verdict, 'FAIR-ALREADY', m + ' verdict');
        assert.equal(typeof r.why, 'string');
        assert.ok(r.why.length > 0, m + ' rationale must be non-empty');
        if (m === 'SkipList') {
            assert.notEqual(r.counter, NA, 'SkipList must name its counter-foil');
            assert.notEqual(counterFoilFor(m), NA, 'counterFoilFor(SkipList) must name a foil');
        } else {
            assert.equal(r.counter, NA, m + ' must have counter = NA');
            assert.equal(counterFoilFor(m), NA, m + ' counterFoilFor must be the NA string');
        }
    }
});

test('drift sentinel: pure helpers compute the fraction + fire the warn predicate', () => {
    assert.ok(Math.abs(driftFraction(100, 130) - 0.30) < 1e-12, 'drift ' + driftFraction(100, 130));
    assert.equal(driftExceeds(100, 130), true);
    assert.ok(Math.abs(driftFraction(100, 105) - 0.05) < 1e-12);
    assert.equal(driftExceeds(100, 105), false);
    assert.equal(driftFraction(0, 130), 0);
    assert.equal(driftFraction(-5, 130), 0);
    assert.equal(driftFraction(100, Infinity), 0);
    assert.equal(DRIFT_LIMIT, 0.10);
    assert.equal(sentinelMetric({ points: [{ nsPerOp: 42 }] }), 42);
    assert.equal(sentinelMetric({}), 0, 'a shapeless result yields 0, not a throw');
});

// ===========================================================================
// Shared Harness statistics (the SAME rigorous core lite-o1 uses).
// ===========================================================================

test('bootstrapCI: deterministic given (samples, seed); band brackets the median; n<8 -> n/a', () => {
    const samples = Array.from({ length: 50 }, (_, i) => i + 1);
    const a = bootstrapCI(samples, SEED);
    const b = bootstrapCI(samples, SEED);
    assert.deepEqual(a, b, 'same seed must give identical lo/hi/rciw');
    assert.ok(a.lo <= a.hi, 'lo <= hi');
    const med = median(samples);
    assert.ok(a.lo <= med && med <= a.hi, 'band must bracket the median');
    assert.ok(Number.isFinite(a.rciw) && a.rciw >= 0, 'rciw ' + a.rciw);
    const c = bootstrapCI(samples, (SEED ^ 0x1234) >>> 0);
    assert.ok(c.lo !== a.lo || c.hi !== a.hi, 'a different seed should move the band');
    assert.equal(bootstrapCI([1, 2, 3], SEED), 'n/a');
    assert.equal(bootstrapCI([], SEED), 'n/a');
    assert.equal(BOOTSTRAP_RESAMPLES, 1000);
    assert.equal(CI_LEVEL, 0.95);
});

test('mannWhitney: identical -> not significant; separated -> significant; n<8 -> n/a', () => {
    const x = Array.from({ length: 20 }, (_, i) => (i * 7 + 3) % 13);
    const same = mannWhitney(x, x.slice());
    assert.equal(same.significant, false, 'identical samples must never be significant');
    assert.ok(Math.abs(same.z) < 1e-9, 'z on identical samples ~ 0');
    const a = Array.from({ length: 15 }, (_, i) => i + 1);
    const b = Array.from({ length: 15 }, (_, i) => i + 1001);
    const sep = mannWhitney(a, b);
    assert.equal(sep.significant, true, 'a fully-separated pair must be significant');
    assert.ok(Math.abs(sep.z) >= MW_Z_THRESHOLD, 'z clears the threshold');
    assert.equal(mannWhitney([1, 2, 3], b), 'n/a');
});

test('stats + subtractOverhead: fail closed, never negative, never spuriously stable', () => {
    assert.deepEqual(stats([]), { median: 0, mean: 0, cv: 0, stable: false });
    const flat = stats([10, 10, 10, 10]);
    assert.equal(flat.cv, 0);
    assert.equal(flat.stable, true);
    assert.equal(subtractOverhead(20, 5), 15);
    assert.equal(subtractOverhead(5, 10), 0, 'below-overhead reading clamps to 0');
    const ov = calibrateOverheadNs(2000);
    assert.ok(ov >= 0 && Number.isFinite(ov));
    assert.equal(calibrateOverheadNs(0), 0);
});

// ===========================================================================
// The package-agnostic Template (blueprint smoke test).
// ===========================================================================

test('Template: validateManifest fails closed; createBenchKit runs one dimension on a fake member+foil', () => {
    assert.throws(() => validateManifest({}), /members/);
    assert.throws(() => validateManifest({ members: ['A'] }), /subject/);
    assert.throws(() => validateManifest({ members: ['A'], subject() {} }), /primaryFoil/);

    const manifest = {
        name: 'fake-pkg',
        members: ['Fake'],
        subject: () => { let x = 0; return { obj: {}, op: () => { x = (x + 1) & 1023; if (x === 0) x = 1; } }; },
        primaryFoil: () => { let x = 0; return { op: () => { for (let j = 0; j < 5; j++) x += j; if (x > 1e9) x = 0; } }; },
        strongFoil: () => { let x = 0; return { op: () => { x = (x + 3) & 2047; } }; },
        witness: {
            flavor: 'O(log n)',
            build: () => ({ op: () => {} }),
            foil: () => ({ op: () => {} }),
            sizes: [1e3, 1e4], batch: 1e4, reps: 3,
        },
        dimensions: ['D1'],
    };
    const kit = createBenchKit(manifest);
    assert.deepEqual(kit.members, ['Fake']);
    assert.equal(kit.na, 'n/a');

    const r = kit.runLatency('Fake', { n: 256, batch: 500, samples: 40 });
    assert.equal(r.dim, 'D1');
    assert.equal(typeof r.subject.p50, 'number');
    assert.ok(vacuityCheck(r), 'template D1 result must be non-vacuous');

    const w = kit.runWitness();
    assert.equal(w.flavor, 'O(log n)');
    assert.ok(Number.isFinite(w.subject.flatness), 'witness subject flatness must be finite');

    assert.throws(() => kit.runLatency('Nope', {}), /unhandled member/);
    assert.throws(() => kit.rationale('Nope'), /unhandled member/);
});

// ===========================================================================
// Bench v3 re-adopt -- reconcile of lite-o1's upgraded shared kit to the O(log n)
// honesty contract. Each assertion must BITE (qa mutation-verifies).
// ===========================================================================

const REPORT_SRC = readFileSync(new URL('../benchmark/Report.mjs', import.meta.url), 'utf8');
const BENCH_SRC = readFileSync(new URL('../benchmark/Bench.mjs', import.meta.url), 'utf8');
const METHODOLOGY_SRC = readFileSync(new URL('../benchmark/METHODOLOGY.md', import.meta.url), 'utf8');
const PROVE_RE = /prove|proof|proven/i;

test('#1 witness gate UNCHANGED: R^2 floor 0.958, BinaryHeap band [5.76,13.44], QuadHeap.pop band [5.33,12.43], MEMBERS.length 27', () => {
    // The frozen O(log n) witness gate (test/witness.mjs, D-02) is the family anchor; the
    // re-adopt must never loosen or re-center it. A mutation to any of these constants BITES.
    assert.equal(BINARYHEAP_R2_FLOOR, 0.958, 'the frozen R^2 floor');
    assert.equal(BINARYHEAP_SLOPE_LO, 5.76, 'the frozen BinaryHeap slope band low');
    assert.equal(BINARYHEAP_SLOPE_HI, 13.44, 'the frozen BinaryHeap slope band high');
    assert.equal(WITNESS.QUADHEAP_POP_SLOPE_LO, 5.33, 'the calibrated QuadHeap.pop slope band low');
    assert.equal(WITNESS.QUADHEAP_POP_SLOPE_HI, 12.43, 'the calibrated QuadHeap.pop slope band high');
    // BPlusTree.get's own band is held by test/TreeCalib.test.mjs.
    assert.equal(WITNESS_MEMBERS.length, 27, 'the 27 gated witness op-rows (26 prior + BPlusTree.get)');
});

test('#1 witness IDENTITY: lite-logn is O(log n), never relabelled O(1)/throughput-invariant', () => {
    // lite-logn's OWN witness label surfaces (its report + orchestrator) must describe the
    // O(log n) straight-line witness -- NEVER the SIBLING lite-o1 family's O(1)-flatness /
    // throughput-invariance witness. Importing that wording into lite-logn is a dishonesty
    // (a different family's witness), so a mutation that relabels the witness here BITES on
    // the positive anchor OR the forbidden-phrase check. Scoped to the label surfaces (NOT
    // the package-agnostic Template flavor enum, which legitimately lists 'O(1)' for siblings,
    // and NOT METHODOLOGY which honestly CONTRASTS with lite-o1's O(1) witness).
    for (const [name, src] of [['Report.mjs', REPORT_SRC], ['Bench.mjs', BENCH_SRC]]) {
        assert.ok(/O\(log n\) Witness/i.test(src), name + ' must label the witness O(log n) (positive anchor)');
        assert.ok(!/O\(1\) Witness/i.test(src), name + ' must not relabel lite-logn\'s witness as an O(1) Witness');
        assert.ok(!/throughput[- ]invarian/i.test(src), name + ' must not import throughput-invariance wording');
    }
    // The Template smoke manifest declares the O(log n) flavor (not O(1)); a flip BITES.
    assert.ok(/flavor:\s*'O\(log n\)'/.test(readFileSync(new URL('./Bench.test.mjs', import.meta.url), 'utf8')),
        'the Template smoke manifest must declare the O(log n) witness flavor');
});

test('#2 OP_CLASS: covers the 27 witness rows; SkipList/Treap EXPECTED; Scapegoat get WORST + set/delete AMORTIZED; BPlusTree get/set/delete WORST; SplayTree get/set/delete AMORTIZED; MinMaxHeap WORST; BinomialHeap push AMORTIZED + popMin/meld WORST; PairingHeap + FibonacciHeap popMin/decreaseKey/remove AMORTIZED; MergeSortTree countLE O(log^2 n); WaveletTree quantile + CartesianTree rangeMinIndex O(log n); no op painted O(1)', () => {
    // Every gated witness op-row carries an honest O(log n) class -- OR, for the 2D Fenwick2D
    // member, the honest O(log^2 n) class (a range query over TWO dimensions costs a squared log,
    // never a single log; OLOGN2_WORST keeps that price from being understated).
    for (const key of OP_ROWS) {
        assert.ok(key in OP_CLASS, key + ' (a gated witness row) must have an OP_CLASS entry');
        assert.ok(/O\(log(\^2)? n\)/.test(OP_CLASS[key]), key + ' must be labelled O(log n) / O(log^2 n), got ' + OP_CLASS[key]);
    }
    // No op anywhere may be painted O(1) -- O(1) is the SIBLING lite-o1's contract, not lite-logn's.
    for (const [key, cls] of Object.entries(OP_CLASS)) {
        assert.ok(!/O\(1\)/.test(cls), key + ' must NOT be painted O(1) (that is a different family): ' + cls);
        assert.ok(cls === OLOGN_WORST || cls === OLOGN_EXPECTED || cls === OLOGN_AMORTIZED || cls === OLOGN2_WORST, key + ' unknown class ' + cls);
    }
    // SkipList's randomized towers + Treap's randomized priority heap -> EXPECTED, never
    // worst-case. Mislabelling any as worst-case BITES.
    for (const op of ['SkipList.get', 'SkipList.set', 'SkipList.delete', 'Treap.get', 'Treap.set', 'Treap.delete', 'EulerTourTree.subtreeAggregate']) {
        assert.equal(OP_CLASS[op], OLOGN_EXPECTED, op + ' must be the EXPECTED class string');
        assert.ok(!/worst-case/.test(OP_CLASS[op]), op + ' must not be labelled worst-case (randomized)');
    }
    // The deterministic structures ARE worst-case O(log n) (full-height walk). Covers every
    // Table-A worst-case op INCLUDING BinaryHeap.push (not a gated D1 row, but still an
    // OP_CLASS entry) so a mutation flipping push to 'expected' BITES here. Scapegoat.get is
    // ALSO worst-case (a hard deterministic height bound, unlike the randomized members).
    // SortedArray.get is WORST-case O(log n) too: a DETERMINISTIC contiguous lower-bound binary
    // search (no RNG, no amortization -- the Scapegoat.get analogue). Mislabelling it BITES.
    // BPlusTree's set and delete are worst-case like its get: a fixed number of rows per level, no rebuild to spread.
    for (const op of ['BinaryHeap.push', 'BinaryHeap.pop', 'QuadHeap.pop', 'Fenwick.update', 'Fenwick.prefix', 'SegmentTree.update', 'SegmentTree.query', 'Scapegoat.get', 'MinMaxHeap.push', 'MinMaxHeap.popMin', 'MinMaxHeap.popMax', 'BinomialHeap.popMin', 'BinomialHeap.meld', 'SortedArray.get', 'PersistentSegTree.query', 'PersistentSegTree.update', 'WaveletTree.quantile', 'CartesianTree.rangeMinIndex',
        'BPlusTree.get', 'BPlusTree.set', 'BPlusTree.delete']) {
        assert.equal(OP_CLASS[op], OLOGN_WORST, op + ' must be the WORST-case O(log n) class string');
    }
    // Scapegoat's DETERMINISTIC set/delete pay for the worst-case get with an occasional rebuild
    // -> AMORTIZED, a THIRD honesty class distinct from both worst-case and (randomized) expected.
    // Mislabelling either as worst-case (hiding the rebuild spike) or expected (implying RNG) BITES.
    // SplayTree is DETERMINISTIC (no RNG) but SELF-ADJUSTING -- get/set/delete all SPLAY, so
    // the cost is AMORTIZED O(log n) (a cold deep splay is a DISCLOSED tail), the same third
    // honesty class as Scapegoat's rebuild-absorbed set/delete -- and get, uniquely, is an
    // amortized (not worst-case) READ. Mislabelling any as worst-case or expected BITES.
    // BinomialHeap.push is O(1) AMORTIZED (a binary carry; a full carry is the O(log n) worst tail) --
    // DETERMINISTIC (no RNG), the same amortized honesty class. Mislabelling it worst-case or expected BITES.
    // PairingHeap.popMin / decreaseKey / remove are AMORTIZED O(log n) (a two-pass fold or cut-and-
    // link can be O(n), amortizing to O(log n)) -- DETERMINISTIC, no RNG. push and meld are strict
    // O(1), deliberately NOT in OP_CLASS (an O(1) op cannot carry an O(log n) label; the no-O(1)-token
    // rule below would reject one). Mislabelling any of the three as worst-case or expected BITES.
    // FibonacciHeap.popMin / decreaseKey / remove are AMORTIZED (a consolidation or a cascading cut
    // can be O(n), amortizing to O(log n) / O(1)) -- DETERMINISTIC, no RNG. push and meld are strict
    // O(1), deliberately NOT in OP_CLASS. Same amortized honesty class as PairingHeap's three.
    // LinkCutTree.pathAggregate is AMORTIZED O(log n) -- a self-adjusting preferred-path SPLAY (a cold deep
    // access is a DISCLOSED tail), DETERMINISTIC (no RNG), the same third honesty class as SplayTree.get.
    // Mislabelling it worst-case (hiding the cold-access spike) or expected (implying RNG) BITES.
    for (const op of ['Scapegoat.set', 'Scapegoat.delete', 'SplayTree.get', 'SplayTree.set', 'SplayTree.delete', 'BinomialHeap.push', 'PairingHeap.popMin', 'PairingHeap.decreaseKey', 'PairingHeap.remove', 'FibonacciHeap.popMin', 'FibonacciHeap.decreaseKey', 'FibonacciHeap.remove', 'LinkCutTree.pathAggregate']) {
        assert.equal(OP_CLASS[op], OLOGN_AMORTIZED, op + ' must be the AMORTIZED class string');
        assert.ok(!/worst-case/.test(OP_CLASS[op]), op + ' must not be labelled worst-case (amortized)');
        assert.ok(!/expected/.test(OP_CLASS[op]), op + ' must not be labelled expected (it is DETERMINISTIC, no RNG)');
    }
    // PairingHeap / FibonacciHeap push + meld are strict O(1) -- they must NOT appear in the O(log n)
    // honesty table at all (adding one would need an O(1) token, which the no-O(1) check forbids).
    assert.ok(!('PairingHeap.push' in OP_CLASS), 'PairingHeap.push is O(1); it must NOT be in the O(log n) OP_CLASS table');
    assert.ok(!('PairingHeap.meld' in OP_CLASS), 'PairingHeap.meld is O(1); it must NOT be in the O(log n) OP_CLASS table');
    assert.ok(!('FibonacciHeap.push' in OP_CLASS), 'FibonacciHeap.push is O(1); it must NOT be in the O(log n) OP_CLASS table');
    assert.ok(!('FibonacciHeap.meld' in OP_CLASS), 'FibonacciHeap.meld is O(1); it must NOT be in the O(log n) OP_CLASS table');
    // Fenwick2D.update / rectSum are WORST-case but O(log^2 n) (a range over TWO dimensions is a
    // squared log, never a single log) -- the distinct OLOGN2_WORST honesty class. Mislabelling
    // either as the single-log OLOGN_WORST (understating the second dimension's price) BITES.
    // MergeSortTree.countLE is ALSO O(log^2 n) WORST-case (O(log n) canonical nodes x O(log n) per-node
    // binary search) -- a STATIC immutable tree, no randomization / amortization. Same squared-log class.
    for (const op of ['Fenwick2D.update', 'Fenwick2D.rectSum', 'SegmentTree2D.update', 'SegmentTree2D.query', 'MergeSortTree.countLE']) {
        assert.equal(OP_CLASS[op], OLOGN2_WORST, op + ' must be the O(log^2 n) WORST-case class string');
        assert.ok(/O\(log\^2 n\)/.test(OP_CLASS[op]), op + ' must carry the squared-log token');
        assert.notEqual(OP_CLASS[op], OLOGN_WORST, op + ' must NOT be understated as single-log O(log n)');
    }
    // Full-teeth partition: every OP_CLASS key is accounted for by EXACTLY one of the four
    // lists below (worst union expected union amortized union log2 == all keys, disjoint) -- a
    // new/renamed op not wired into any list here would otherwise pass unnoticed.
    const worstOps = ['BinaryHeap.push', 'BinaryHeap.pop', 'QuadHeap.pop', 'Fenwick.update', 'Fenwick.prefix', 'SegmentTree.update', 'SegmentTree.query', 'Scapegoat.get', 'MinMaxHeap.push', 'MinMaxHeap.popMin', 'MinMaxHeap.popMax', 'BinomialHeap.popMin', 'BinomialHeap.meld', 'SortedArray.get', 'PersistentSegTree.query', 'PersistentSegTree.update', 'WaveletTree.quantile', 'CartesianTree.rangeMinIndex',
        'BPlusTree.get', 'BPlusTree.set', 'BPlusTree.delete'];
    const expectedOps = ['SkipList.get', 'SkipList.set', 'SkipList.delete', 'Treap.get', 'Treap.set', 'Treap.delete', 'EulerTourTree.subtreeAggregate'];
    const amortizedOps = ['Scapegoat.set', 'Scapegoat.delete', 'SplayTree.get', 'SplayTree.set', 'SplayTree.delete', 'BinomialHeap.push', 'PairingHeap.popMin', 'PairingHeap.decreaseKey', 'PairingHeap.remove', 'FibonacciHeap.popMin', 'FibonacciHeap.decreaseKey', 'FibonacciHeap.remove', 'LinkCutTree.pathAggregate'];
    const log2Ops = ['Fenwick2D.update', 'Fenwick2D.rectSum', 'SegmentTree2D.update', 'SegmentTree2D.query', 'MergeSortTree.countLE'];
    assert.deepEqual([...worstOps, ...expectedOps, ...amortizedOps, ...log2Ops].sort(), Object.keys(OP_CLASS).sort(),
        'every OP_CLASS key must be asserted as WORST, EXPECTED, AMORTIZED or O(log^2 n) WORST above (no silent gap)');
});

test('#3 CLEAR_WITNESS is the eighteen MUTABLE SUBJECTS (static MergeSortTree + WaveletTree + CartesianTree EXCLUDED); NodePool EXCLUDED; each has a real clear()', () => {
    // MergeSortTree, WaveletTree and CartesianTree are SUBJECTS (21 total) but STATIC/IMMUTABLE -- no
    // clear(), so they are NOT clear-witnesses. The witness set is SUBJECTS minus those three static members.
    assert.deepEqual(CLEAR_WITNESS, SUBJECTS.filter((m) => m !== 'MergeSortTree' && m !== 'WaveletTree' && m !== 'CartesianTree'),
        'the clear() witness set must be the mutable SUBJECTS (SUBJECTS minus MergeSortTree + WaveletTree + CartesianTree)');
    assert.equal(CLEAR_WITNESS.length, 18, 'exactly eighteen mutable members');
    assert.ok(!CLEAR_WITNESS.includes('MergeSortTree'), 'the static/immutable MergeSortTree is NOT a clear() witness');
    assert.ok(!CLEAR_WITNESS.includes('WaveletTree'), 'the static/immutable WaveletTree is NOT a clear() witness');
    assert.ok(!CLEAR_WITNESS.includes('CartesianTree'), 'the static/immutable CartesianTree is NOT a clear() witness');
    assert.ok(typeof CLEAR_WITNESS_EXCLUDED.MergeSortTree === 'string' && CLEAR_WITNESS_EXCLUDED.MergeSortTree.length > 0,
        'MergeSortTree must be named in the EXCLUDED table with a reason (static/immutable, no clear())');
    assert.ok(typeof CLEAR_WITNESS_EXCLUDED.WaveletTree === 'string' && CLEAR_WITNESS_EXCLUDED.WaveletTree.length > 0,
        'WaveletTree must be named in the EXCLUDED table with a reason (static/immutable, no clear())');
    assert.ok(typeof CLEAR_WITNESS_EXCLUDED.CartesianTree === 'string' && CLEAR_WITNESS_EXCLUDED.CartesianTree.length > 0,
        'CartesianTree must be named in the EXCLUDED table with a reason (static/immutable, no clear())');
    // Adding NodePool (the private free-list) to the set would break the equality above.
    assert.ok(!CLEAR_WITNESS.includes('NodePool'), 'the private NodePool is NOT a clear() witness');
    assert.ok(typeof CLEAR_WITNESS_EXCLUDED.NodePool === 'string' && CLEAR_WITNESS_EXCLUDED.NodePool.length > 0,
        'NodePool must be named in the EXCLUDED table with a reason (never silently dropped)');
    for (const m of CLEAR_WITNESS) {
        const { obj } = makeSubject(m, 256);
        assert.equal(typeof obj.clear, 'function', m + ' must expose a real clear()');
    }
});

test('#3 clearWitness probe: the eighteen members reach size/content 0 + zero-alloc + reusable', () => {
    const cw = clearWitness({ n: 512, cycles: 200 });
    assert.deepEqual(cw.members, CLEAR_WITNESS);
    for (const m of CLEAR_WITNESS) {
        const r = cw.results[m];
        assert.equal(r.sizeAfterClear, 0, m + ' content must be 0 after clear');
        assert.ok(r.pristine, m + ' must be pristine after clear');
        assert.ok(r.reusable, m + ' must be reusable after clear (refill brings content back up)');
        assert.ok(r.refilledTo > 0, m + ' refill must be non-vacuous (content > 0)');
        assert.equal(r.bytesDelta, 0, m + ' backing store must not grow across cycles (zero-alloc)');
        assert.ok(r.zeroAlloc, m + ' clear-witness must report zero-alloc');
    }
});

test('#3 clearWitness is NON-VACUOUS: it calls each member\'s REAL prototype clear() exactly cycles+2 times', () => {
    const CLASSES = { BinaryHeap, Fenwick, SegmentTree, SkipList, Treap, Scapegoat, MinMaxHeap, SplayTree, BinomialHeap, PairingHeap, FibonacciHeap, Fenwick2D, SegmentTree2D, SortedArray, PersistentSegTree, LinkCutTree, EulerTourTree,
        BPlusTree };
    assert.deepEqual(Object.keys(CLASSES).sort(), [...CLEAR_WITNESS].sort(),
        'the spy table must cover exactly the CLEAR_WITNESS members');
    const counts = {}; const originals = {};
    for (const m of CLEAR_WITNESS) {
        counts[m] = 0;
        originals[m] = CLASSES[m].prototype.clear;
        assert.equal(typeof originals[m], 'function', m + ' must have a real clear() to spy on');
        CLASSES[m].prototype.clear = function (...args) { counts[m]++; return originals[m].apply(this, args); };
    }
    try {
        const cycles = 37; // odd, non-default: a coincidental match is astronomically unlikely
        const cw = clearWitness({ n: 64, cycles });
        assert.equal(cw.members.length, 18);
        assert.equal(counts.BPlusTree, 39, 'one initial + 37 loop + 1 final');
        for (const m of CLEAR_WITNESS) {
            // EulerTourTree's constructor calls this.clear() once to fill its columns to the pristine
            // singleton-forest state (the prior members inline that reset), so its REAL-clear() count is
            // cycles+3 (1 ctor + 1 initial + cycles loop + 1 final); every other member is cycles+2.
            const expected = m === 'EulerTourTree' ? cycles + 3 : cycles + 2;
            assert.equal(counts[m], expected,
                m + ' clearWitness must invoke the REAL prototype clear() exactly ' + expected + ' times ' +
                '(' + (m === 'EulerTourTree' ? '1 ctor + ' : '') + '1 initial + ' + cycles + ' loop + 1 final); a stubbed probe reads 0 here');
        }
    } finally {
        for (const m of CLEAR_WITNESS) CLASSES[m].prototype.clear = originals[m];
    }
    for (const m of CLEAR_WITNESS) assert.equal(CLASSES[m].prototype.clear, originals[m], m + ' clear() must be restored');
});

test('#3 retention: 1000 clear->refill cycles leave content 0 + free-list restored + no memberBytes growth', () => {
    for (const m of CLEAR_WITNESS) {
        const { obj } = makeSubject(m, 1024);
        const base = memberBytes(m, obj);
        assert.ok(base > 0, m + ' backing bytes must be positive');
        for (let c = 0; c < 1000; c++) {
            obj.clear();
            if (m === 'BinaryHeap') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.push(k, k); }
            else if (m === 'SkipList') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.set(k, k); }
            else if (m === 'Treap') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.set(k, k); }
            else if (m === 'Scapegoat') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.set(k, k); }
            else if (m === 'MinMaxHeap') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.push(k, k); }
            else if (m === 'SplayTree') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.set(k, k); }
            else if (m === 'BinomialHeap') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.push(k, k); }
            else if (m === 'PairingHeap') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.push(k, k); }
            else if (m === 'FibonacciHeap') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.push(k, k); }
            else if (m === 'Fenwick') { assert.equal(obj.prefix(obj.length - 1), 0, m + ' accumulator 0 after clear'); for (let i = 0; i < obj.length; i++) obj.update(i, 1); }
            else if (m === 'Fenwick2D') { assert.equal(obj.rectSum(0, 0, obj.rows - 1, obj.cols - 1), 0, m + ' accumulator 0 after clear'); const R = obj.rows, C = obj.cols; for (let r = 0; r < R; r++) for (let cc = 0; cc < C; cc++) obj.update(r, cc, 1); }
            else if (m === 'SegmentTree2D') { assert.equal(obj.query(0, 0, obj.rows - 1, obj.cols - 1), 0, m + ' fold 0 after clear'); const R = obj.rows, C = obj.cols; for (let r = 0; r < R; r++) for (let cc = 0; cc < C; cc++) obj.update(r, cc, 1); }
            else if (m === 'SortedArray') { assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')'); for (let k = 0; k < 512; k++) obj.set(k, k); }
            else if (m === 'PersistentSegTree') { assert.equal(obj.query(0, 0, obj.length - 1), 0, m + ' fold 0 after clear'); let cur = 0; for (let k = 0; k < obj.versionCapacity; k++) cur = obj.update(cur, k % obj.length, 1); }
            else if (m === 'LinkCutTree') { assert.equal(obj.edges, 0, m + ' edges 0 after clear (cycle ' + c + ')'); for (let k = 1; k < 512; k++) obj.link(k, (k - 1) >> 1); }
            else if (m === 'EulerTourTree') { assert.equal(obj.edges, 0, m + ' edges 0 after clear (cycle ' + c + ')'); for (let k = 1; k < 512; k++) obj.link(k, (k - 1) >> 1); }
            else if (m === 'BPlusTree') {
                assert.equal(obj.size, 0, m + ' size 0 after clear (cycle ' + c + ')');
                for (let k = 0; k < 512; k++) obj.set(k, k);
            }
            else { assert.equal(obj.query(0, obj.length - 1), 0, m + ' accumulator 0 after clear'); for (let i = 0; i < obj.length; i++) obj.update(i, 1); }
        }
        obj.clear();
        assert.equal(memberBytes(m, obj), base, m + ' memberBytes delta must be exactly 0 across 1000 cycles');
    }
    // SkipList free-list restored: after clear(), a full refill to capacity succeeds (a leaked
    // free-list would overflow / drop). makeSubject builds SkipList(n+1); refill n keys -> size n.
    const { obj: sl } = makeSubject('SkipList', 1024);
    sl.clear();
    for (let k = 0; k < 1024; k++) sl.set(k, k);
    assert.equal(sl.size, 1024, 'SkipList free-list must be fully restored after clear (refill to n)');
});

test('#3 BPlusTree footprint: memberBytes is all 12 columns, 39,124 B at capacity 1024', () => {
    // Pools at capacity 1024 (decisions/0024, D-BP8): 129 leaf rows of 265 B, 19 node rows of 257 B, 56 B of scratch.
    const bt = new BPlusTree(1024);
    assert.equal(129 * 265 + 19 * 257 + 56, 39124);
    assert.equal(memberBytes('BPlusTree', bt), 39124);
    const columns = Object.keys(bt).filter((k) => ArrayBuffer.isView(bt[k]));
    assert.equal(columns.length, 12, 'the columns of the class: ' + columns.join(' '));
    const sumOf = (names) => names.reduce((s, k) => s + bt[k].byteLength, 0);
    assert.equal(sumOf(columns), 39124, 'the typed arrays the instance holds, added up here');
    // Control: a table that forgets any one column, the count per child for instance, reads fewer bytes.
    for (const left of columns) assert.notEqual(sumOf(columns.filter((k) => k !== left)), 39124, 'without ' + left);
    assert.equal(sumOf(columns.filter((k) => k !== '_nCnt')), 39124 - 19 * 64);
    // The subject of the retention test above has one free slot more and the same pools.
    assert.equal(memberBytes('BPlusTree', makeSubject('BPlusTree', 1024).obj), 39124);
    // D3 reports the bytes of a tree of capacity n, not of a larger one, over a payload of 16 B per entry.
    const d3 = D3('BPlusTree', { n: 1024 });
    assert.deepEqual([d3.peakBackingBytes, d3.liveElements, d3.theoreticalMinPerLive], [39124, 1024, 16]);
});

/**
 * Runs fn while `names` are counted on every class of LogN.js: { 'Class.method': calls }. dry: they do nothing.
 * `first`, if given, gets the arguments of the first call.
 */
function callsByClass(names, dry, fn, first) {
    const calls = {}, undo = [];
    for (const cls of Object.values(LOGN)) {
        for (const k of names) {
            if (typeof cls !== 'function' || !Object.hasOwn(cls.prototype, k)) continue;
            const real = cls.prototype[k], id = cls.name + '.' + k;
            undo.push(() => { cls.prototype[k] = real; });
            cls.prototype[k] = function (...args) {
                calls[id] = (calls[id] ?? 0) + 1;
                if (first !== undefined && first.length === 0) first.push(...args);
                return dry ? undefined : real.apply(this, args);
            };
        }
    }
    try { fn(); } finally { for (const u of undo) u(); }
    return calls;
}

test('D7 insertion order and D8 ordered scan run on the class of the member they report, or throw', () => {
    // A member without a branch of its own must throw: timed on another class it would show that class's speed
    // under its own name, and every number would still be positive.
    for (const m of SUBJECTS) {
        if (supportsWorkload(m, 'ordered')) {
            const calls = callsByClass(['set', 'successor', 'rangeIter'], false, () => orderedNs(m, 128, SEED));
            assert.deepEqual(Object.keys(calls).sort(), [m + '.rangeIter', m + '.set', m + '.successor']);
            assert.equal(calls[m + '.set'], 128, m + ': filled with n keys');
            assert.equal(calls[m + '.rangeIter'], 20000, m + ': one scan per repetition');
            assert.ok(calls[m + '.successor'] >= 4000 * 60, m + ': one successor per timed op');
        } else assert.throws(() => orderedNs(m, 128, SEED), { message: '[bench] unhandled member: ' + m });
        if (ORDER_SENSITIVE.includes(m)) {
            // 4e6 inserts at any n; the methods do nothing here, only their class and the first insert are read. The
            // falling order starts with the key n - 1: with key and value the wrong way round every order would rise.
            const heap = m.endsWith('Heap'), first = [];
            const calls = callsByClass(['set', 'push'], true, () => buildOrderNs(m, 1000, 'adversarial'), first);
            assert.deepEqual(calls, { [m + (heap ? '.push' : '.set')]: 4e6 });
            assert.deepEqual(first, heap ? [0, 999] : [999, 0], m + ': push(id, key) or set(key, value)');
        } else assert.throws(() => buildOrderNs(m, 16, 'sorted'), { message: '[bench] unhandled member: ' + m });
    }
    assert.throws(() => orderedNs('Bogus', 16, SEED), /unhandled member: Bogus/);
    assert.throws(() => buildOrderNs('Bogus', 16, 'sorted'), /unhandled member: Bogus/);
});

test('the D6 get kernels look up keys that are there', () => {
    const rows = OP_ROWS.filter((k) => k.endsWith('.get'));
    assert.ok(rows.includes('BPlusTree.get') && rows.length === 6, rows.join(' '));
    for (const row of rows) {
        const { obj, op } = makeOpKernel(rowOwner(row), 'get', 100);
        const real = obj.get;
        let found = 0;
        obj.get = function (key) { const v = real.call(this, key); if (v === key) found++; return v; };
        for (let i = 0; i < 1000; i++) op(i);
        assert.equal(found, 1000, row + ': every lookup returns the value stored under its key');
    }
});

test('BPlusTree is measured on a real BPlusTree in D2, D3, D4, D6, D7 and D8', async () => {
    // A dimension that builds another class for it would show that class's figures under its name, and no
    // anti-vacuity test would notice. So the calls are counted on the prototype.
    const names = ['get', 'set', 'delete', 'successor', 'rangeIter', 'forEach', 'clear'];
    const originals = {}, counts = {};
    for (const k of names) {
        originals[k] = BPlusTree.prototype[k];
        assert.equal(typeof originals[k], 'function', 'BPlusTree must have a real ' + k + '()');
        BPlusTree.prototype[k] = function (...args) { counts[k]++; return originals[k].apply(this, args); };
    }
    const count = async (run) => { for (const k of names) counts[k] = 0; await run(); return { ...counts }; };
    try {
        const d2 = await count(() => D2('BPlusTree', { n: 64, total: 2048 }));
        assert.ok(d2.set >= 2048 && d2.delete >= 2048, 'D2: ' + JSON.stringify(d2));
        const d3 = await count(() => D3('BPlusTree', { n: 64 }));
        assert.ok(d3.set > 0 && d3.clear > 0, 'D3: ' + JSON.stringify(d3));
        const d4 = await count(() => D4('BPlusTree', { sizes: [64], reps: 2, gapN: 64 }));
        assert.ok(d4.forEach > 0 && d4.get >= 2 * 5000 * 60, 'D4, both kinds of lookup: ' + JSON.stringify(d4));
        const d6 = await count(() => D6('BPlusTree', { sizes: [64], ops: 1000 }));
        assert.ok(d6.get >= 6 * 1000, 'D6: ' + JSON.stringify(d6));
        // The three insertion orders of D7 write 4e6 keys each; its other lanes stay below one million writes.
        const d7 = await count(() => D7('BPlusTree', { n: 64, loadFactors: [0.5], orderN: 4000 }));
        assert.ok(d7.set >= 3 * 4e6, 'D7, three insertion orders: ' + JSON.stringify(d7));
        const d8 = await count(() => D8('BPlusTree', { n: 128 }));
        assert.ok(d8.successor >= 4000 * 60, 'D8, successor walk: ' + JSON.stringify(d8));
        assert.equal(d8.rangeIter, 20000, 'D8, range scan');
    } finally {
        for (const k of names) BPlusTree.prototype[k] = originals[k];
    }
    for (const k of names) assert.equal(BPlusTree.prototype[k], originals[k], k + '() must be restored');
});

test('D1 band: an empty one reads "none" and off, in the results and in the report; numbers pass through', () => {
    // The witness row stands in with a made-up lane (3 ns per level, no clock) and a band set here, so the test says
    // the same before and after the calibrated numbers are entered in the witness.
    const row = FOILS['BPlusTree.get'];
    const kept = { run: row.run, slopeLo: row.slopeLo, slopeHi: row.slopeHi };
    const read = (lo, hi) => {
        row.slopeLo = lo; row.slopeHi = hi;
        return JSON.parse(JSON.stringify(D1('BPlusTree', { foil: false }))).ops[0];
    };
    const page = (o) => renderHtml({
        meta: { seed: 1, node: 'v', arch: 'a', platform: 'p', date: 'd' }, subjects: ['BPlusTree'], dimensions: ['D1'],
        results: {
            'BPlusTree/D1': { ops: [{ ...o, foilR2: 0.4, foilOff: true }], counterFoil: NA },
            'BPlusTree/D2': { points: [{ ops: 1000, nsPerOp: 1 }], drift: 1 },
            'BPlusTree/D3': {
                bytesPerLive: 8, theoreticalMinPerLive: 8, peakBackingBytes: 8, overheadRatio: 1, heapAfterClearKB: 0,
            },
            'BPlusTree/D4': {
                strideSweep: [{ workingSet: 1000, nsPerElem: 1 }], denseNsPerOp: 1, randomNsPerOp: 1, gap: 1,
            },
            'BPlusTree/D5': { single: { min: 1, gzip: 1 }, all: { min: 9, gzip: 9 }, ratio: 0.1, underForty: true },
            'BPlusTree/D6': { perOp: [] },
            'BPlusTree/D7': {
                keyTypes: { int: 1, string: NA, object: NA }, loadFactors: [], nearFullNs: 1, insertionOrder: NA,
            },
            'BPlusTree/D8': { churn: { nsPerOp: 1 }, ordered: NA },
        },
    });
    let empty, inside, outside;
    try {
        row.run = (n) => 3 * Math.log2(n) + 1;
        empty = read(Infinity, -Infinity);
        inside = read(2, 4);
        outside = read(4, 5);
    } finally {
        Object.assign(row, kept);
    }
    assert.ok(Math.abs(empty.slope - 3) < 1e-9 && empty.r2 > 0.999, 'the made-up lane is a clean line');
    assert.deepEqual([empty.slopeLo, empty.slopeHi, empty.onLine], ['none', 'none', false]);
    assert.deepEqual([inside.slopeLo, inside.slopeHi, inside.onLine], [2, 4, true]);
    assert.deepEqual([outside.slopeLo, outside.slopeHi, outside.onLine], [4, 5, false]);
    const note = 'No slope band is calibrated yet for BPlusTree.get';
    const off = page(empty);
    assert.ok(off.includes('<td>[none, none]</td><td>off</td>'), 'the report row says so');
    assert.ok(off.includes(note), 'and the report says why');
    const on = page(inside);
    assert.ok(on.includes('<td>[2.00, 4.00]</td><td>ON-LINE</td>') && !on.includes(note));
});

test('#4 CLAIM_CLASS classifier: alloc keeps "proven" (torture/0 B-op), timing softens, cited=Pugh keeps', () => {
    assert.deepEqual(Object.keys(CLAIM_CLASS).sort(), ['alloc', 'cited', 'timing']);
    assert.equal(classifyClaim('the torture gate proves every timed op-row at 0 B/op'), CLAIM_CLASS.alloc);
    assert.equal(classifyClaim('byte-identical clear() leaves the backing store untouched'), CLAIM_CLASS.alloc);
    assert.equal(classifyClaim('Pugh 1990 proved the skip list is EXPECTED O(log n)'), CLAIM_CLASS.cited);
    // A timing/complexity claim is class timing -> MUST NOT read "proven".
    assert.equal(classifyClaim('the witness proves the straight O(log n) line'), CLAIM_CLASS.timing);
    assert.equal(classifyClaim('the slope band is the proof of one level per doubling'), CLAIM_CLASS.timing);
});

test('#4 doc gate: 0 timing-class "prove*" in METHODOLOGY/Report; the alloc claim keeps "proven"', () => {
    for (const [name, text] of [['benchmark/METHODOLOGY.md', METHODOLOGY_SRC], ['benchmark/Report.mjs', REPORT_SRC]]) {
        for (const line of text.split('\n')) {
            if (!PROVE_RE.test(line)) continue;
            assert.notEqual(classifyClaim(line), CLAIM_CLASS.timing,
                name + ' has a timing-class "prove*" claim (must read witness/empirical): ' + line.trim().slice(0, 90));
        }
    }
    // POSITIVE anchor: the deterministic 0-B/op alloc claim STILL keeps "proven" in METHODOLOGY.
    // Softening it (prove -> witness) drops this count to 0 -> FAIL.
    const allocProven = METHODOLOGY_SRC.split('\n').filter((l) => PROVE_RE.test(l) && /0 ?B\/op/i.test(l) && classifyClaim(l) === CLAIM_CLASS.alloc);
    assert.ok(allocProven.length >= 1, 'the torture/perf "proves ... 0 B/op" alloc claim must survive in METHODOLOGY');
});

test('#5 report: D6 + D8 render ADJACENT to the O(log n) witness plot; clear + per-op witnesses sit with them', () => {
    const rowsFor = (m) => OP_ROWS.filter((k) => rowOwner(k) === m);
    const fakeCell = (m, dim) => {
        if (dim === 'D1') {
            const ops = rowsFor(m).map((row) => ({ row, op: row.slice(row.indexOf('.') + 1), r2: 0.99, slope: 5, slopeLo: 1, slopeHi: 10, onLine: true, foilR2: 0.4, foilOff: true, foilName: 'O(n) foil' }));
            const cell = { ops };
            if (m === 'SkipList') { cell.counterFoil = { name: 'Map', getNsPerOp: 1, cannotAnswer: ['successor', 'predecessor', 'rangeIter'] }; cell.maxSingleOp = 9; }
            else cell.counterFoil = 'n/a';
            return cell;
        }
        if (dim === 'D2') return { points: [{ ops: 1000, nsPerOp: 1 }, { ops: 2000, nsPerOp: 1 }], drift: 1 };
        if (dim === 'D3') return { bytesPerLive: 8, theoreticalMinPerLive: 8, peakBackingBytes: 1024, overheadRatio: 1, loadFactorCurve: [{ overheadRatio: 1, loadFactor: 0.25, bytesPerLive: 8 }], heapAfterClearKB: 0 };
        if (dim === 'D4') return { strideSweep: [{ workingSet: 1000, nsPerElem: 1 }], denseNsPerOp: 1, randomNsPerOp: 1, gap: 1 };
        if (dim === 'D5') return { single: { min: 100, gzip: 50 }, all: { min: 1000, gzip: 500 }, ratio: 0.1, underForty: true };
        if (dim === 'D6') return { perOp: rowsFor(m).map((row) => ({ row, op: row.slice(row.indexOf('.') + 1), zeroAlloc: true, points: [{ opsPerMs: 1 }] })) };
        if (dim === 'D7') return { keyTypes: { int: 1, string: 'n/a', object: 'n/a' }, loadFactors: [{ nsPerOp: 1 }], nearFullNs: 1, insertionOrder: 'n/a' };
        return { churn: { nsPerOp: 1 }, ordered: 'n/a' }; // D8
    };
    const results = {};
    for (const m of SUBJECTS) for (const d of DIMENSIONS) results[m + '/' + d] = fakeCell(m, d);
    const payload = {
        meta: { seed: 1, node: 'v', arch: 'a', platform: 'p', date: 'd' },
        subjects: SUBJECTS, dimensions: DIMENSIONS, results,
        clearWitness: clearWitness({ n: 256, cycles: 20 }),
        clearWitnessExcluded: CLEAR_WITNESS_EXCLUDED,
        opClass: OP_CLASS,
    };
    const html = renderHtml(payload);
    const iD1 = html.indexOf('D1 -- O(log n) Witness fit');
    const iD2 = html.indexOf('D2 -- Amortized cost');
    const iClear = html.indexOf('clear() invariance witness');
    const iOp = html.indexOf('Per-op honesty class');
    const iD6 = html.indexOf('D6 -- GC pressure');
    const iD8 = html.indexOf('D8 -- Workload micro-benchmarks');
    const iD3 = html.indexOf('D3 -- Memory footprint');
    for (const [n, i] of [['D1', iD1], ['D2', iD2], ['clear', iClear], ['opClass', iOp], ['D6', iD6], ['D8', iD8], ['D3', iD3]]) {
        assert.ok(i > 0, n + ' section must render (removing it FAILS)');
    }
    // Adjacency: the witness plot (D1/D2), then the clear + per-op witnesses, then D6 + D8,
    // ALL before D3 -- so the corroboration sits next to the witness, not buried after memory.
    assert.ok(iD1 < iD2 && iD2 < iClear && iClear < iOp && iOp < iD6 && iD6 < iD8,
        'order must be D1 -> D2 -> clear -> per-op -> D6 -> D8');
    assert.ok(iD8 < iD3, 'D6 + D8 must render BEFORE D3 (adjacent to the witness plot)');
    // Honesty: the SkipList counter-foil O(log n)/O(1) contrast + n/a cells render as strings.
    assert.ok(html.includes('n/a'), 'inapplicable cells must render the n/a string');
    // The per-op honesty table labels every gated row O(log n) (never O(1)).
    assert.ok(html.includes('O(log n) worst-case') && html.includes('O(log n) expected'),
        'the per-op honesty table must render the O(log n) classes');
    assert.ok(html.includes('clear() invariance witness (' + CLEAR_WITNESS.length + ' members)'));
});

test('report: the D7 and D8 sentences name exactly the members they apply to', () => {
    const text = (re) => { const m = re.exec(REPORT_SRC); assert.ok(m, 'sentence not found: ' + re); return m[1]; };
    const named = (s) => SUBJECTS.filter((m) => new RegExp('\\b' + m + '\\b').test(s) ||
        (m.endsWith('Heap') && s.includes('the heaps')));
    const d7 = text(/Insertion order \([^)]*\) applies to ([^;]*); every other member reads n\/a\./);
    assert.deepEqual(named(d7), SUBJECTS.filter((m) => ORDER_SENSITIVE.includes(m)));
    // D8 names the group; a list in its place must be the whole list.
    const d8 = text(/ordered scan \(successor \+ rangeIter -- ([^)]*)\)/);
    const ordered = SUBJECTS.filter((m) => supportsWorkload(m, 'ordered'));
    assert.deepEqual(named(d8), d8 === 'the ordered maps only' ? [] : ordered);
});

test('#5 report: clear() witness cycle count in the prose is n/a (never 0) when the witness is degenerate', () => {
    // Reviewer NIT 2: a display-only `: 0` fallback in a file that otherwise holds the
    // n/a-never-0 convention is a fail-open pattern for an unverified state (empty members
    // means the cycle count is UNKNOWN, not zero). Exercise the degenerate branch directly.
    const html = renderHtml({
        meta: { seed: 1, node: 'v', arch: 'a', platform: 'p', date: 'd' },
        subjects: [], dimensions: [], results: {},
        clearWitness: { members: [], results: {} },
        clearWitnessExcluded: {},
        opClass: {},
    });
    const i = html.indexOf('clear() invariance witness (0 members)');
    assert.ok(i > 0, 'the clear() witness section must still render on an empty members array');
    const snippet = html.slice(i, i + 400);
    assert.ok(/n\/a fill\/clear cycles/.test(snippet),
        'a degenerate (empty-members) clear witness must report the cycle count as n/a, not 0: ' + snippet);
    assert.ok(!/[^0-9]0 fill\/clear cycles/.test(snippet),
        'the cycle count must never silently read 0 for an unverified/degenerate witness');
});

test('#6 shipping discipline: package.json.version is 1.7.0; benchmark/ stays repo-only', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(pkg.version, '1.7.0', 'the 1.7.0 release: version is 1.7.0');
    assert.ok(!pkg.files.includes('benchmark'), 'benchmark/ must not appear in package.json files[]');
});

// ===========================================================================
// Bench v3 SHARED Template mechanisms (copied verbatim) -- smoke + fail-closed.
// ===========================================================================

test('v3 SPIKE_TAGS + attributeMax + bandOf + paretoFrontier + sparseTax: pure, fail-closed', () => {
    assert.deepEqual(SPIKE_TAGS, ['steady', 'grow', 'wrap', 'cascade', 'compress', 'reseed']);
    assert.ok(Object.isFrozen(SPIKE_TAGS));
    assert.equal(SPIKE_TAGS[0], 'steady', 'lane byte 0 is steady');
    for (const t of SPIKE_TAGS) assert.equal(assertTag(t), t);
    assert.throws(() => assertTag('bogus'), /\[template\] unknown spike tag/);
    assert.equal(tagByte('cascade'), 3);
    const lane = new Uint8Array([0, 0, tagByte('cascade'), 0]);
    assert.deepEqual(attributeMax(lane, 2, 100, 10), { maxIndex: 2, tag: 'cascade', spikeRatio: 10 });
    assert.equal(attributeMax(lane, 0, 5, 5).tag, 'steady');
    assert.throws(() => attributeMax(lane, 9, 1, 1), /maxIndex out of range/);
    assert.throws(() => attributeMax(new Uint8Array([99]), 0, 1, 1), /outside the frozen enum/);
    // Cache bands: exact nominal thresholds, fail closed on garbage.
    assert.equal(bandOf(32 * 1024), 'L1');
    assert.equal(bandOf(32 * 1024 + 1), 'L2');
    assert.equal(bandOf(33 * 1024 * 1024), 'DRAM');
    assert.equal(CACHE_BANDS.L1, 32 * 1024);
    assert.throws(() => bandOf(-1), /non-negative finite/);
    // Pareto dominance filter over a known fixture.
    const front = paretoFrontier([
        { member: 'A', opsPerMs: 100, bytesPerLive: 10 },
        { member: 'B', opsPerMs: 50, bytesPerLive: 20 },
        { member: 'C', opsPerMs: 40, bytesPerLive: 5 },
        { member: 'D', opsPerMs: 120, bytesPerLive: 30 },
    ]).map((p) => p.member).sort();
    assert.deepEqual(front, ['A', 'C', 'D']);
    assert.equal(sparseTax([{ loadFactor: 0.25, bytesPerLive: 40 }, { loadFactor: 1.0, bytesPerLive: 10 }]), 4);
    assert.equal(sparseTax([{ loadFactor: 0.5, bytesPerLive: 5 }]), 'n/a');
});
