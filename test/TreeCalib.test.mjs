/**
 * @zakkster/lite-logn -- the BPlusTree.get witness row and its calibration tool: DETERMINISTIC teeth.
 *
 * The row is timed by `npm run witness` and its band comes from one run of test/tools/TreeCalib.mjs. No
 * timing is judged here. This file proves what can be proven without a clock:
 *   - the sweep: on the lane's own trees the key comparisons of get follow log2(n), filled and worn, and a
 *     window whose level count alone makes a perfect line is refused;
 *   - the lane: 100 batches of 200,000 lookups after one warm pass, of keys drawn at random from ALL n, in an
 *     order that does not repeat inside a batch and does not follow the fill; their sum stays below 2^31;
 *   - the registry: 27 rows, the 26 older ones unchanged by text, BPlusTree.get last;
 *   - the tool: it refuses any argument before it measures, and its verdict follows from its FIT lines;
 *   - the band in witness.mjs is the one the calibration printed; with no calibration entered this is red.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BPlusTree } from '../LogN.js';
import {
    MEMBERS, fitLogLinear, witnessVerdict, treapBesideLine,
    measureBPlusTreeGet, measureBPlusTreeGetFoil, filledBPlusTree,
    BP_GET_SWEEP, BP_FOIL_SWEEP, BP_FILL_SEED,
    BPLUSTREE_GET_SLOPE_LO, BPLUSTREE_GET_SLOPE_HI, BINARYHEAP_R2_FLOOR,
} from './witness.mjs';
import { CALIB_N, CONTROL_NAME, bandOf, calibLine, calibVerdict, controlLine } from './tools/WitnessCalib.mjs';
import { TREE_SUBJECT, calibrate, treeCalibLine } from './tools/TreeCalib.mjs';

const TOOL_URL = new URL('./tools/TreeCalib.mjs', import.meta.url);
const TOOL_SRC = readFileSync(TOOL_URL, 'utf8');
const WITNESS_SRC = readFileSync(new URL('./witness.mjs', import.meta.url), 'utf8');

// THE CALIBRATION RESULT, as its CALIB line prints it: median_slope and the two numbers of band=[lo,hi].
// NaN = no calibration entered.
const CALIBRATED = { median: 3.4782, lo: 2.09, hi: 4.87 };

// --- the sweep, by counting -------------------------------------------------------------------
const TREES = 6;                       // trees per size and state; tree 0 has the lane's own fill seed
const MEAN_MIN = 0.97;                 // R^2 of the mean comparison count
const TREE_MIN = 0.958;                // R^2 of every single tree's comparison count: the witness floor
const LEVEL_MAX = 0.999;               // at or above this the bare level count is already a perfect line

function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 2n pairs "delete a random live key, insert a fresh random key in [0, n)"; returns the live keys. */
function wear(t, n, seed) {
    const ks = new Float64Array(n), rnd = mulberry32(seed);
    for (let i = 0; i < n; i++) ks[i] = i;
    for (let p = 0; p < 2 * n; p++) {
        const i = (rnd() * n) | 0;
        t.delete(ks[i]);
        let k;
        do k = rnd() * n; while (t.has(k));
        t.set(k, k);
        ks[i] = k;
    }
    return ks;
}

/** Key comparisons of get(k), replayed on the columns: separators in every node, then the leaf's keys. */
function comparisons(t, k) {
    const nSep = t._nSep, nChild = t._nChild, lKey = t._lKey;
    let node = t._root, c = 0;
    for (let d = t._height; d > 0; d--) {
        let i = node << 4;
        while (k >= nSep[i]) { i++; c++; }
        c++;
        node = nChild[i];
    }
    let i = node << 4;
    while (lKey[i] < k) { i++; c++; }
    if (lKey[i] !== k) throw new Error('key ' + k + ' is not where the walk ends');
    return c + 2;                      // the comparison that stopped the scan, and the equality test
}

function meanComparisons(t, ks) {
    let c = 0;
    for (let q = 0; q < ks.length; q++) c += comparisons(t, ks[q]);
    return c / ks.length;
}

/** Per size: { levels: mean over the trees, trees: [mean comparisons of tree 0..5] }. */
function countState(ns, worn) {
    return ns.map((n) => {
        const all = new Float64Array(n).map((_, i) => i);
        const trees = [];
        let levels = 0;
        for (let s = 0; s < TREES; s++) {
            const seed = ((BP_FILL_SEED + s * 0x9E37) ^ n) >>> 0;
            const t = filledBPlusTree(n, seed);
            const ks = worn ? wear(t, n, seed ^ 0x5A5A5A) : all;
            assert.equal(t.size, n);
            levels += (t._height + 1) / TREES;
            trees.push(meanComparisons(t, ks));
        }
        return { levels, trees };
    });
}

const r2Of = (ns, ys) => fitLogLinear(ns.map(Math.log2), ys).r2;

/** The window rule: refused on a perfect level line, on a weak mean, or on one weak tree. */
function windowRule(ns, state) {
    const levels = r2Of(ns, state.map((d) => d.levels));
    const mean = r2Of(ns, state.map((d) => d.trees.reduce((a, c) => a + c, 0) / TREES));
    let tree = Infinity;
    for (let s = 0; s < TREES; s++) tree = Math.min(tree, r2Of(ns, state.map((d) => d.trees[s])));
    const why = levels >= LEVEL_MAX ? 'levels' : !(mean >= MEAN_MIN) ? 'mean' : !(tree >= TREE_MIN) ? 'tree' : 'ok';
    return { why, levels, mean, tree };
}

const show = (w) => 'levels ' + w.levels.toFixed(4) + ', mean ' + w.mean.toFixed(4) +
    ', lowest tree ' + w.tree.toFixed(4) + ' -> ' + w.why;

test('the sweep is 2^4..2^16, and comparisons follow log2(n) on it, on filled and on worn trees', (t) => {
    assert.deepEqual(BP_GET_SWEEP, [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]);
    for (const worn of [false, true]) {
        const w = windowRule(BP_GET_SWEEP, countState(BP_GET_SWEEP, worn));
        t.diagnostic((worn ? 'worn: ' : 'filled: ') + show(w));
        assert.equal(w.why, 'ok', (worn ? 'worn' : 'filled') + ' trees: ' + show(w));
    }
});

test('control: the rule refuses 10^1..10^5 by its level count, and refuses linear-scan counts', (t) => {
    // At powers of ten the tree gains exactly one level per step: any search in it would fit the line.
    const tens = [10, 100, 1000, 10000, 100000];
    const w = windowRule(tens, countState(tens, false));
    t.diagnostic('10^1..10^5: ' + show(w));
    assert.equal(w.why, 'levels', show(w));
    assert.ok(w.mean >= MEAN_MIN && w.tree >= TREE_MIN, 'only the level rule stops it: ' + show(w));
    // A scan that ends at the last key makes n comparisons.
    for (const ns of [BP_GET_SWEEP, BP_FOIL_SWEEP]) {
        const scan = r2Of(ns, ns);
        t.diagnostic('linear scan on n = ' + ns[0] + '..' + ns[ns.length - 1] + ': R^2 ' + scan.toFixed(4));
        assert.ok(scan < TREE_MIN, 'linear-scan counts must miss ' + TREE_MIN + ', got ' + scan);
    }
});

test('the counted walk is the walk of get: the shipped method reads as many separators and keys', () => {
    for (const n of [16, 256, 4096]) {
        const t = filledBPlusTree(n, BP_FILL_SEED ^ n);
        const ks = new Float64Array(n).map((_, i) => i);
        const counted = ks.map((k) => comparisons(t, k));
        let reads = 0;
        const counting = { get(col, i) { reads++; return col[i]; } };
        t._nSep = new Proxy(t._nSep, counting);
        t._lKey = new Proxy(t._lKey, counting);
        for (let q = 0; q < n; q++) {
            reads = 0;
            assert.equal(t.get(ks[q]), ks[q] & 63);
            assert.equal(reads, counted[q], 'n = ' + n + ', key ' + ks[q]);
        }
    }
});

// --- the lane ---------------------------------------------------------------------------------
const PASS = 200000;                   // lookups per pass
const PASSES = 1 + 100;                // the warm pass and the timed batches

/**
 * Runs the kernel at n with set and get recorded: the fill order, the lookups of the warm pass, how many later lookups
 * are not the one at the same place of the warm pass, the count and the sum. The warm pass walks the tree; the later
 * passes ask for the same keys and get the recorded answers, which keeps 20 million calls cheap.
 */
function recordLane(n) {
    const proto = BPlusTree.prototype, set = proto.set, get = proto.get;
    const fill = [], looks = new Float64Array(PASS), got = new Float64Array(PASS);
    let gets = 0, at = 0, other = 0, sum = 0, tree = null;
    proto.set = function (k, v) { fill.push(k); tree = this; return set.call(this, k, v); };
    proto.get = function (k) {
        if (gets++ < PASS) { looks[at] = k; got[at] = get.call(this, k); }
        else if (k !== looks[at] || this !== tree) other++;
        const v = got[at];
        sum += v;
        if (++at === PASS) at = 0;
        return v;
    };
    let ns;
    try { ns = measureBPlusTreeGet(n); } finally { proto.set = set; proto.get = get; }
    return { ns, fill, looks, other, gets, sum, tree };
}

/** Distance between the first block of 32 lookups that occurs twice and its earlier copy; 0 = no block does. */
function repeatDistance(looks) {
    const text = Array.from(looks, (k) => String.fromCharCode(k)).join('');      // one UTF-16 unit per key
    const seen = new Map();
    for (let i = 0; i + 32 <= text.length; i++) {
        const block = text.slice(i, i + 32), before = seen.get(block);
        if (before !== undefined) return i - before;
        seen.set(block, i);
    }
    return 0;
}

/**
 * How many lookups ask for the key of the lookup before or for one of its two neighbours in `order`, as a multiple of
 * what independent random draws give: (3n - 2) of the n * n pairs.
 */
function nearSteps(order, looks) {
    const n = order.length, at = new Float64Array(n);
    order.forEach((k, i) => { at[k] = i; });
    let steps = 0;
    for (let i = 1; i < looks.length; i++) if (Math.abs(at[looks[i]] - at[looks[i - 1]]) <= 1) steps++;
    return steps / ((looks.length - 1) * (3 * n - 2) / (n * n));
}

test('the lane: 101 passes of 200,000 lookups, each a random one of ALL n keys; the order does not repeat', () => {
    for (const n of [16, 4096]) {
        const lane = recordLane(n), looks = lane.looks;
        assert.ok(Number.isFinite(lane.ns) && lane.ns > 0, 'the kernel returns a finite positive number');
        assert.equal(lane.gets, PASS * PASSES, 'one warm pass and 100 batches');
        assert.equal(lane.other, 0, 'every batch asks the same tree for the keys of the warm pass, in that order');
        assert.ok(lane.sum < 2 ** 31, 'past 2^31 the sum in the kernel is boxed per lookup');
        const all = Array.from({ length: n }, (_, i) => i);
        const sorted = (a) => a.slice().sort((x, y) => x - y);
        assert.deepEqual(sorted(lane.fill), all, 'the fill sets every key 0..n-1 once');
        assert.notDeepEqual(lane.fill, all, 'the fill is not in rising order');
        assert.equal(lane.tree.capacity, n);
        assert.deepEqual(sorted([...new Set(looks)]), all, 'the keys asked for are the n resident keys, all of them');
        const part = new Float64Array(16);                       // lookups per sixteenth of the key range
        for (const k of looks) part[Math.floor(k * 16 / n)]++;
        for (const c of part) assert.ok(Math.abs(c / (PASS / 16) - 1) < 0.05, 'an even draw, got ' + part.join(' '));
        // One order of the n keys, gone through again and again, is what must not come back.
        assert.equal(repeatDistance(looks), 0, 'the order repeats inside a batch');
        const cycled = looks.map((_, i) => lane.fill[i % n]);
        assert.equal(repeatDistance(cycled), n, 'control: a cycled order of all n keys is caught');
        assert.equal(repeatDistance(looks.map((_, i) => looks[i % 131072])), 131072, 'control: so is a list too short');
        for (const [name, order] of [['fill', lane.fill], ['rising', all]]) {
            const near = nearSteps(order, looks);
            assert.ok(near < 1.5, 'lookups along the ' + name + ' order: ' + near + ' times those of random draws');
            for (const o of [order, order.slice().reverse()]) {
                const caught = nearSteps(order, looks.map((_, i) => o[i % n]));
                assert.ok(caught > 1.5, 'control: the ' + name + ' order itself, or its reverse, is caught: ' + caught);
            }
        }
        // The count test above works on this tree: same fill, same columns.
        const own = filledBPlusTree(n, BP_FILL_SEED ^ n);
        for (const col of ['_lKey', '_lLen', '_nSep', '_nChild', '_nCnt', '_nKeys']) {
            assert.deepEqual(own[col], lane.tree[col], 'filledBPlusTree builds the timed tree: ' + col);
        }
    }
});

test('the sum of a run stays below 2^31 at every size, even if every lookup returned the largest value', () => {
    for (const n of BP_GET_SWEEP) {
        const t = filledBPlusTree(n, BP_FILL_SEED ^ n);
        let top = 0;
        for (let k = 0; k < n; k++) top = Math.max(top, t.get(k));      // a missing key makes it NaN
        assert.ok(PASS * PASSES * top < 2 ** 31, 'n = ' + n + ': largest value ' + top);
    }
    assert.ok(PASS * PASSES * 255 > 2 ** 31, 'control: values up to 255 could pass it');
});

// The lane test sees the calls, not the clock. What is timed, and how, is held by text: SplayTree.get is an older row,
// frozen by the hash below, and its timed part is the model. The two texts are compared from `let sink = 0;` on. The
// line above it, which sets the mask, is left out and checked on its own: SplayTree.get cycles its n keys (mask n - 1),
// this lane goes through a list longer than a batch.
test('the timed part of the kernel is the one of SplayTree.get, token for token, except for the mask line', () => {
    const at = MEMBERS.findIndex((m) => m.name === 'SplayTree' && m.op === 'get');
    assert.equal(at, 10, 'the row whose text FROZEN_ROWS[10] holds');
    const cut = (f, end) => {
        const s = f.toString();
        return s.slice(s.indexOf('let sink = 0;'), s.indexOf(end));
    };
    const model = cut(MEMBERS[at].run, 'if (sink < 0)').replaceAll('SP_', 'BP_').replaceAll('sp.get(', 'bt.get(');
    assert.equal(model.split('nowNs()').length - 1, 2, 'the model part holds the whole timing bracket');
    assert.equal(cut(measureBPlusTreeGet, 'if (!(sink >= 0))'), model);
    assert.match(measureBPlusTreeGet.toString(), /\n {4}const mask = BP_LOOKS - 1;[^\n]*\n {4}let sink = 0;\n/,
        'the mask is the length of the lookup list - 1');
    assert.match(measureBPlusTreeGet.toString(), /if \(!\(sink >= 0\)\) throw [^\n]*\n {4}return best;\n\}$/,
        'after the sink check the kernel returns that minimum, unchanged');
    assert.match(WITNESS_SRC, /^const BP_ITERS = 200000;[^\n]*\nconst BP_BATCH = 100;[^\n]*\nconst BP_LOOKS = 262144;/m,
        '100 batches of 200,000, from a list of 2^18');
});

// The band in witness.mjs was measured on this code. Another seed gives another tree or other lookups, and every
// other test would pass on it. If this one turns red, measure the band again; do not only copy the new hash.
test('the code the band was measured on: the lane, its tree, its lookups and their seeds', () => {
    const cut = (from, to) => {
        const at = WITNESS_SRC.indexOf(from);
        assert.ok(at >= 0 && WITNESS_SRC.indexOf(to, at) > at, from);
        return WITNESS_SRC.slice(at, WITNESS_SRC.indexOf(to, at));
    };
    const code = cut('function mulberry32(', '\n}\n') + '\n}\n' + cut('const BP_ITERS = ', '\n// get FOIL: ') + '\n';
    const bare = code.replace(/[ \t]*\/\/.*/g, '').split('\n').filter((l) => l !== '').join('\n');
    assert.equal(createHash('sha256').update(bare).digest('hex'),
        '32891244a688a09769d91e9715292b44c48640c4ed410b8b81ac1fc78ab6bee7');
});

// --- the registry -----------------------------------------------------------------------------
/** Everything the gate reads from a row, as text. */
function rowText(m) {
    return [m.name, m.op, m.sweep.join(','), m.slopeLo, m.slopeHi, m.r2Floor, m.foilSweep.join(','), m.foilName,
        String(m.fitRuns), String(m.unit), String(m.xOf), m.run.toString(), m.foil.toString()].join('\n');
}
/** Index of the first row whose text is not the frozen one, or -1. */
function firstChanged(rows) {
    return FROZEN_ROWS.findIndex((h, i) => createHash('sha256').update(rowText(rows[i])).digest('hex') !== h);
}

// sha256 of rowText() for the 26 rows that were there before BPlusTree.get, cut from witness.mjs at 136654e.
const FROZEN_ROWS = [
    'c8bfa8fb125a070fac0debe7996f4bb2d1df516cb887d245351c0627cf26ad3e', // 0 BinaryHeap.pop
    '8a6570c6ddb8f283b3a751c9e68c15b4c29d27dc77a1e1605d8b1ae0beb3778b', // 1 Fenwick.update
    '0c13e4f67fc07012fb88fbf952160e268666aa906c8b960c14fcfb4ec7ea14c1', // 2 Fenwick.prefix
    'd773ab83fbf0aa2e43e21d2319ae8a99297d2a216d761b55c0672cfb83b6f919', // 3 SegmentTree.update
    'f4483dd737770c2fa8a4a3072cfaf6ea1915542710977c9c9c67344ecf9241be', // 4 SegmentTree.query
    '5b7d00ef74063b1ad7252b06130e8f23d8890eebea7ea3f8ce8fcbda90a0bfb3', // 5 SkipList.get
    '3c5ddf9aad06aa0c360a82248007b8bdee463c605b2a126a0f0b8eae3af3c456', // 6 SkipList.set
    '775dc1001c2e966595e95336dd4128247dac64e1adac700b679136e87d7bdc74', // 7 Treap.get
    '4cd8d9a467efd5dd99bf0c02b0ddffda81bbc803d75b0681dc64156aca96f408', // 8 Scapegoat.get
    'be7d28740ac9382936ff6b3cf112cbbd98345749c32e8ccea6dea76a2048c184', // 9 MinMaxHeap.popMin
    'c8ede793e8296bbbbadf76939b8fc6a110325dd13fba52447ea29cbfc1f0cb35', // 10 SplayTree.get
    '78e8fa79267580b4cfb32c333d998572fa8632c3c0d17317eabf9c6c4da685e6', // 11 BinomialHeap.popMin
    '5e20aa3ab912f1c29ac5457929ffb672fd7585e5f0e4291a9bdacbd6388d5566', // 12 PairingHeap.popMin
    '71ab4a5b41cf287f36863c25acc5e9b05a26cdf9284b87d6b303514a55af0fb2', // 13 FibonacciHeap.popMin
    '0bc4eec0ee0d2a97b106044a68e020c451a75f2ead548f3388ed94ab77244c50', // 14 Fenwick2D.update
    '597daced8f2c090f1ee97b861961b46250262a926e95c477b29a0ac922aa66fb', // 15 Fenwick2D.rectSum
    'cc330b041691bd2d4cf0041b7b38199971049c86652ecfbe0fe47146795ffa7c', // 16 SegmentTree2D.update
    '18a73bd5a86c555ca3d0bc2064265d5feeae0d72f36f439f52f1696502074a84', // 17 SegmentTree2D.query
    '62385545be8dd7c0352136d88cc7b2a97095bbd7dd3bd32cdd6c81140ac91191', // 18 SortedArray.get
    '4a88a100c7e79129b70f8370b5fe7ccd71ff50805f8ea3145c6c063c46e13244', // 19 PersistentSegTree.query
    'd25d6e5e6c3747563967a8f5f51cd582e31932527fe338ee354f7b3365bb2f66', // 20 MergeSortTree.countLE
    '05457f1fb350af741a640c4b58326e73fb8b48e096a040810ee2dcff2c1474c6', // 21 WaveletTree.quantile
    '607fa4e0cc686f69f12dad708aa2c2ad3ded86206dfb4a169c3085eb1b931b22', // 22 CartesianTree.rangeMinIndex
    '6dafb86eddeeb9c5331aa0af24bbe99d63357a4e394878cfe72c59de22356b4b', // 23 LinkCutTree.pathAggregate
    '884087a746ad0c7537be65449bc896e698ed6111bd153e3771219df6c4fed33a', // 24 EulerTourTree.subtreeAggregate
    '9343b2b03a69492f060cc24c6992e4329546b78f0f49732f4c3b19c89694e0de', // 25 QuadHeap.pop
];

test('MEMBERS has 27 rows: the 26 older ones are unchanged in place, BPlusTree.get is the last', () => {
    assert.equal(MEMBERS.length, 27);
    assert.equal(FROZEN_ROWS.length, 26);
    assert.equal(firstChanged(MEMBERS), -1, 'index of the first changed row');
    const row = MEMBERS[26];
    assert.equal(row.name + '.' + row.op, 'BPlusTree.get');
    assert.equal(row.name + '.' + row.op, TREE_SUBJECT);
    assert.equal(row.run, measureBPlusTreeGet, 'the calibrated kernel IS the gated one');
    assert.equal(row.sweep, BP_GET_SWEEP, 'on the calibrated sweep');
    assert.equal(row.r2Floor, 0.958, 'the shared R^2 floor, as a literal');
    assert.equal(row.r2Floor, BINARYHEAP_R2_FLOOR);
    assert.equal(row.slopeLo, BPLUSTREE_GET_SLOPE_LO);
    assert.equal(row.slopeHi, BPLUSTREE_GET_SLOPE_HI);
    assert.equal(row.fitRuns, undefined, 'a single-fit row: the shape the tool calibrates');
    assert.equal(row.xOf, undefined, 'fits on the default log2 axis');
    assert.equal(row.foil, measureBPlusTreeGetFoil);
    assert.equal(row.foilSweep, BP_FOIL_SWEEP);
});

test('control: two swapped rows, a moved band edge or a shortened sweep is caught at its index', () => {
    const swapped = MEMBERS.slice();
    [swapped[7], swapped[8]] = [swapped[8], swapped[7]];
    assert.equal(firstChanged(swapped), 7);
    const moved = MEMBERS.slice();
    moved[25] = { ...moved[25], slopeHi: moved[25].slopeHi + 0.01 };
    assert.equal(firstChanged(moved), 25);
    const cut = MEMBERS.slice();
    cut[0] = { ...cut[0], sweep: cut[0].sweep.slice(1) };
    assert.equal(firstChanged(cut), 0);
});

test('the foil is the linear scan of the Scapegoat.get row, token for token, and it runs', () => {
    const model = MEMBERS[8];
    assert.equal(model.name, 'Scapegoat');
    const flat = (f) => f.toString().replace(/\s+/g, ' ');            // line breaks are free
    assert.equal(flat(measureBPlusTreeGetFoil),
        flat(model.foil).replace('measureScapegoatGetFoil', 'measureBPlusTreeGetFoil'));
    assert.deepEqual(BP_FOIL_SWEEP, model.foilSweep);
    const ns = measureBPlusTreeGetFoil(1000);
    assert.ok(Number.isFinite(ns) && ns > 0, 'finite and positive (the size of it is never asserted)');
});

test('the band in witness.mjs is the one the calibration printed, and it refuses other slopes', () => {
    assert.ok(Number.isFinite(CALIBRATED.median),
        'BPlusTree.get is not calibrated: run test/tools/TreeCalib.mjs once and enter its numbers');
    assert.deepEqual(bandOf(new Array(CALIB_N).fill(CALIBRATED.median)), [CALIBRATED.lo, CALIBRATED.hi],
        'the band is the median slope x [0.6, 1.4]');
    assert.equal(BPLUSTREE_GET_SLOPE_LO, CALIBRATED.lo);
    assert.equal(BPLUSTREE_GET_SLOPE_HI, CALIBRATED.hi);
    const band = { lo: BPLUSTREE_GET_SLOPE_LO, hi: BPLUSTREE_GET_SLOPE_HI };
    const ok = (slope) => witnessVerdict({ slope, r2: 0.99 }, { r2: 0.6 }, band, BINARYHEAP_R2_FLOOR, null).ok;
    assert.equal(ok(CALIBRATED.median), true);
    assert.equal(ok(CALIBRATED.median * 1.5), false, 'half as much again per level leaves the band');
    assert.equal(ok(CALIBRATED.median * 0.5), false);
    assert.equal(ok(0), false, 'a flat line leaves the band');
});

test('witness.mjs says "not calibrated" exactly as long as the band is empty', () => {
    const entered = Number.isFinite(BPLUSTREE_GET_SLOPE_LO) && Number.isFinite(BPLUSTREE_GET_SLOPE_HI);
    // Both lines of that comment, so that half of it can not stay either.
    for (const words of ['NOT CALIBRATED YET', 'until the two numbers printed by that tool stand here']) {
        assert.equal(WITNESS_SRC.includes(words), !entered, 'band entered: ' + entered + ', comment: ' + words);
    }
});

test('Treap.get is printed beside the row from the fit the gate already has, and gates nothing', () => {
    assert.equal(treapBesideLine({ r2: 0.97126, slope: 4.2468, intercept: 1 }),
        '  beside it, not gated: Treap.get R^2=0.9713 slope=4.247 ns/level (its own lane: n = 2048..131072, ' +
        '1024 fixed targets; BPlusTree.get draws its keys at random from all n: do not compare the slopes)\n');
    assert.match(treapBesideLine(null), /^ {2}beside it, not gated: Treap\.get not measured \(/);
    // main() is never run by a test: its wiring is pinned by text. The two lines stand after the row's own
    // verdict was added to `ok`, and `treapFit` is used nowhere else.
    const main = WITNESS_SRC.slice(WITNESS_SRC.indexOf('async function main()'));
    const KEEP = '        if (m.run === measureTreapGet) treapFit = fit;\n';
    const PRINT = '        if (m.run === measureBPlusTreeGet) process.stdout.write(treapBesideLine(treapFit));\n';
    assert.equal(main.split(KEEP + PRINT).length - 1, 1, 'kept at its own row, printed at the BPlusTree.get row');
    assert.ok(main.indexOf('ok = ok && memberOk;') < main.indexOf(KEEP));
    assert.equal(main.split('treapFit').length - 1, 3, 'declared, kept, printed: never judged');
    assert.equal(MEMBERS.findIndex((m) => m.name === 'Treap' && m.op === 'get'), 7, 'Treap.get runs before row 26');
});

// --- the calibration tool ---------------------------------------------------------------------
/** 15 made-up fits around a median slope, with more digits than a FIT line prints. */
function madeUp(median, r2) {
    const out = [];
    for (let i = -7; i <= 7; i++) {
        out.push({ slope: median + ((i * 4) % 15) * 0.0123456, r2: r2 + (i % 3) * 0.00123456 });
    }
    return out;
}
function runTool(control, subject) {
    const lines = [], calls = [];
    let a = 0, b = 0;
    const v = calibrate(
        () => { calls.push('C'); return control[a++]; },
        () => { calls.push('S'); return subject[b++]; },
        (line) => lines.push(line));
    return { v, lines, calls: calls.join('') };
}
/** Judges a log again from its FIT lines alone. */
function rejudge(lines) {
    const fits = { [CONTROL_NAME]: [], [TREE_SUBJECT]: [] };
    for (const line of lines) {
        const m = /^FIT (\d+) (\S+) slope=(-?\d+\.\d{4}) r2=(-?\d+\.\d{4})$/.exec(line);
        if (m) fits[m[2]].push({ slope: Number(m[3]), r2: Number(m[4]) });
    }
    return calibVerdict({ control: fits[CONTROL_NAME], subject: fits[TREE_SUBJECT] });
}

test('calibrate: 30 FIT lines in ABBA order, and verdict and band follow from those lines alone', () => {
    const { v, lines, calls } = runTool(madeUp(9.6, 0.99), madeUp(3.07496, 0.98));
    assert.equal(calls, [...'ABBAABBAABBAABB'].map((c) => (c === 'A' ? 'CS' : 'SC')).join(''));
    assert.equal(lines.length, 32);
    lines.slice(0, 30).forEach((line, i) => {
        const name = calls[i] === 'C' ? CONTROL_NAME : TREE_SUBJECT;
        assert.ok(line.startsWith('FIT ' + (i + 1) + ' ' + name + ' slope='), line);
    });
    assert.equal(v.verdict, 'HOLD');
    assert.equal(v.code, 0);
    assert.deepEqual(rejudge(lines), v);
    assert.equal(lines[30], controlLine(v));
    assert.equal(lines[31], treeCalibLine(v));
    assert.match(lines[31], /^CALIB BPlusTree\.get median_slope=3\.0750 .* band=\[1\.85,4\.31\] -> HOLD$/);
    // Control: another median in the lines gives another band, so the band does come from them.
    const other = lines.map((l) => l.replace(/(BPlusTree\.get slope=)(\d)/, (_, a, d) => a + (Number(d) + 1)));
    assert.notDeepEqual(rejudge(other).band, v.band);
});

test('calibrate: MARGINAL, REJECT and an off control keep their codes and print no band', () => {
    const low = madeUp(3, 0.98);
    low[4].r2 = 0.95799;               // prints as 0.9579: under the floor, never rounded up onto it
    const marginal = runTool(madeUp(9.6, 0.99), low);
    assert.equal(marginal.v.code, 1);
    assert.match(marginal.lines[31], / r2_min=0\.9579 .* below_floor=1 band=\[none\] -> MARGINAL$/);
    const reject = runTool(madeUp(9.6, 0.99), madeUp(3, 0.9));
    assert.equal(reject.v.code, 1);
    assert.match(reject.lines[31], / band=\[none\] -> REJECT$/);
    const host = runTool(madeUp(14, 0.99), madeUp(3, 0.98));
    assert.equal(host.v.code, 2);
    assert.match(host.lines[30], / -> HOST$/);
    assert.match(host.lines[31], / band=\[none\] -> NO-VERDICT$/);
    for (const r of [marginal, reject, host]) assert.deepEqual(rejudge(r.lines), r.v);
    // The summary line differs from the one of WitnessCalib.mjs in the subject's name only.
    assert.equal(treeCalibLine(host.v), calibLine(host.v).replace('QuadHeap.pop', TREE_SUBJECT));
});

test('the tool refuses any argument: exit 2, empty stdout, a reason on stderr (nothing is measured)', () => {
    for (const args of [['7'], ['--help'], ['', '']]) {
        const r = spawnSync(process.execPath, [fileURLToPath(TOOL_URL), ...args],
            { encoding: 'utf8', timeout: 30000 });
        assert.equal(r.status, 2, 'exit 2 = no verdict (signal ' + String(r.signal) + ')');
        assert.equal(r.stdout, '');
        assert.match(r.stderr, /^TreeCalib: takes no arguments .* -> NO-VERDICT \(nothing measured\)\n$/);
    }
});

test('the tool source: gated kernels and sweeps, imported verdicts, refusal first, exit code = verdict', () => {
    const froms = [...TOOL_SRC.matchAll(/^import\b[^;]*?from\s*'([^']+)';/gm)].map((m) => m[1]);
    assert.deepEqual(froms, ['node:crypto', 'node:fs', 'node:os', 'node:url', './WitnessCalib.mjs', '../witness.mjs']);
    const code = TOOL_SRC.replace(/^\s*(\/\/|\/?\*).*$/gm, '');      // comment lines dropped
    for (const banned of [/\bimport\s*\(/, /process\.env/, /hrtime/, /performance\b/, /Date\.now/,
        /\.get\(/, /\.set\(/, /new\s+BPlusTree/, /function\s+measure/, /\b0\.958\b/, /execArgv/]) {
        assert.ok(!banned.test(code), 'the tool must not contain ' + String(banned));
    }
    // The two fits: each on its own sweep, with its own call site.
    const once = (text) => assert.equal(code.split(text).length - 1, 1, 'exactly once: ' + text);
    once('for (const n of POP_SWEEP) { xs.push(Math.log2(n)); ys.push(measurePop(n)); }');
    once('for (const n of BP_GET_SWEEP) { xs.push(Math.log2(n)); ys.push(measureBPlusTreeGet(n)); }');
    // main() is never run past its refusal by a test: its order is pinned by text.
    const main = code.slice(code.indexOf('async function main()'));
    const steps = ['refusal(process.argv.slice(2), process.version)', 'process.exitCode = 2;', 'return;',
        "out('LogN.js=' + sha256('../../LogN.js'));", "out('witness.mjs=' + sha256('../witness.mjs'));",
        "out('TreeCalib.mjs=' + sha256('./TreeCalib.mjs'));",
        "out('WitnessCalib.mjs=' + sha256('./WitnessCalib.mjs'));",
        "out('sweep ' + CONTROL_NAME + '=' + POP_SWEEP.join(','));",
        "out('sweep ' + TREE_SUBJECT + '=' + BP_GET_SWEEP.join(','));",
        "if (typeof globalThis.gc === 'function') globalThis.gc();",
        'await new Promise((r) => setTimeout(r, QUIESCE_MS));',
        'const v = calibrate(fitControl, fitSubject, out);', 'process.exitCode = v.code;', 'catch (err)'];
    let at = 0;
    for (const s of steps) {
        const i = main.indexOf(s, at);
        assert.ok(i >= at, 'main() runs this step, in this order: ' + s);
        at = i + s.length;
    }
    assert.equal(code.split('process.exitCode = ').length - 1, 3, 'refusal, verdict, crash');
    assert.equal(code.split('process.exitCode = 2;').length - 1, 2, 'the refusal and the crash both exit 2');
});
