/**
 * @zakkster/lite-logn -- the memory gate of BPlusTree (decisions/0024, D-BP2, D-BP8, "Cost"; W-1), node:test.
 *
 * GATES: the bytes formula, written here from the ADR and never imported from LogN.js, equals the sum of
 * byteLength over the typed arrays of `new BPlusTree(c)` for c = 1..2,000 and the pinned sizes; the arrays are
 * exactly the 12 columns of D-BP2, by name, type and length; every c from LIMIT_FROM = 253 to 2,000,000 is at
 * most 40 B per entry of capacity (largest 39.965 at 259). Controls: 252 fails, a start at 200 names 11.
 * The 56 B of scratch are counted, object headers are not.
 *
 * Tier: DETERMINISTIC. The "formula:" tests do not touch the class; the "class:" tests do.
 * REVERT EXPECTATION: without class BPlusTree every "class:" test fails. Another pool formula or column in the
 * class (for instance the leaf formula of build UD) fails them too.
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on a mutant; that run can never pass.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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
const { BPlusTree } = await import(pathToFileURL(libPath).href);

// --- the formula, from the ADR ------------------------------------------------------------------------------
const LIMIT_FROM = 253;
const LIMIT_TO = 2000000;
const LIMIT_BYTES = 40;

// D-BP2: [name, type, slots per row].
const LEAF_COLUMNS = [
    ['_lKey', Float64Array, 16], ['_lVal', Float64Array, 16], ['_lLen', Uint8Array, 1],
    ['_lNext', Int32Array, 1], ['_lPrev', Int32Array, 1],
];
const NODE_COLUMNS = [
    ['_nSep', Float64Array, 16], ['_nChild', Int32Array, 16], ['_nCnt', Uint32Array, 16],
    ['_nKeys', Uint8Array, 1],
];
const SCRATCH_COLUMNS = [['_pNode', Int32Array, 8], ['_pIdx', Uint8Array, 8], ['_sF64', Float64Array, 2]];

const rowBytes = (cols) => cols.reduce((sum, [, type, slots]) => sum + type.BYTES_PER_ELEMENT * slots, 0);
const LEAF_BYTES = rowBytes(LEAF_COLUMNS);
const NODE_BYTES = rowBytes(NODE_COLUMNS);
const SCRATCH_BYTES = rowBytes(SCRATCH_COLUMNS);

// D-BP8. A tree of one leaf has no node; else level by level until a level of 1.
const leavesOf = (c) => (c <= 16 ? 1 : c === 17 ? 2 : (c + 13) >>> 3);
function nodesOf(leaves) {
    let x = leaves;
    let total = 0;
    while (x > 1) {
        x = x < 16 ? 1 : x >>> 3;
        total += x;
    }
    return total;
}
function bytesOf(c) {
    const leaves = leavesOf(c);
    return leaves * LEAF_BYTES + nodesOf(leaves) * NODE_BYTES + SCRATCH_BYTES;
}
// Capacities of [from, LIMIT_TO] above the limit; integer comparison, no rounding.
function overLimit(from) {
    const out = [];
    for (let c = from; c <= LIMIT_TO; c++) if (bytesOf(c) > LIMIT_BYTES * c) out.push(c);
    return out;
}

// A-W1, by hand: 265 per leaf, 257 per node, 56 of scratch. For instance 100,000 = 12,501 leaves and
// 1,562 + 195 + 24 + 3 + 1 = 1,785 nodes.
const PINNED = [
    [16, 321], [17, 843], [253, 10086], [259, 10351],
    [1000, 37558], [100000, 3771566], [1000000, 37714313],
];

// --- formula only -------------------------------------------------------------------------------------------
test('formula: row and scratch sizes are those of D-BP2', () => {
    assert.equal(LEAF_BYTES, 265);
    assert.equal(NODE_BYTES, 257);
    assert.equal(SCRATCH_BYTES, 56);
});

test('formula: the pinned sizes of A-W1', () => {
    for (const [c, bytes] of PINNED) assert.equal(bytesOf(c), bytes, 'capacity ' + c);
});

test('formula: the bytes-per-entry table of "Cost"', () => {
    const table = [
        [17, '49.6'], [50, '43.4'], [100, '40.2'], [200, '39.9'], [253, '39.9'],
        [1000, '37.6'], [100000, '37.7'], [1000000, '37.7'],
    ];
    for (const [c, per] of table) assert.equal((bytesOf(c) / c).toFixed(1), per, 'capacity ' + c);
});

test('formula: every capacity from 253 to 2,000,000 is at most 40 B per entry, largest 39.965 at 259', () => {
    let worst = 0;
    let at = 0;
    let ties = 0;
    let over = 0;
    for (let c = LIMIT_FROM; c <= LIMIT_TO; c++) {
        const bytes = bytesOf(c);
        if (bytes > LIMIT_BYTES * c) over++;
        const per = bytes / c;
        if (per > worst) { worst = per; at = c; ties = 1; } else if (per === worst) ties++;
    }
    assert.equal(over, 0);
    assert.equal(at, 259);
    assert.equal(ties, 1);
    assert.equal(worst.toFixed(3), '39.965');
});

test('formula: control, a start at 252 fails (40.024)', () => {
    assert.deepEqual(overLimit(LIMIT_FROM - 1), [252]);
    assert.equal((bytesOf(252) / 252).toFixed(3), '40.024');
});

test('formula: control, a start at 200 names exactly eleven capacities', () => {
    assert.deepEqual(overLimit(200), [203, 204, 205, 211, 212, 219, 243, 244, 245, 251, 252]);
});

// --- the class ----------------------------------------------------------------------------------------------
const NAMES = [...LEAF_COLUMNS, ...NODE_COLUMNS, ...SCRATCH_COLUMNS].map(([name]) => name).sort();

// Walks every own property. A view is a column; anything else must be a number, so no storage can hide in a
// plain array or object.
function columnsOf(tree, c) {
    const found = new Map();
    for (const key of Reflect.ownKeys(tree)) {
        const value = tree[key];
        if (ArrayBuffer.isView(value)) found.set(key, value);
        else assert.equal(typeof value, 'number', 'capacity ' + c + ': field ' + String(key));
    }
    return found;
}
// Returns the real byte count after checking names, types, lengths and backing buffers.
function checkTree(c) {
    const found = columnsOf(new BPlusTree(c), c);
    assert.deepEqual([...found.keys()].map(String).sort(), NAMES, 'capacity ' + c);
    const leaves = leavesOf(c);
    const groups = [[LEAF_COLUMNS, leaves], [NODE_COLUMNS, nodesOf(leaves)], [SCRATCH_COLUMNS, 1]];
    let sum = 0;
    const buffers = new Set();
    for (const [columns, rows] of groups) {
        for (const [name, type, slots] of columns) {
            const array = found.get(name);
            assert.equal(Object.getPrototypeOf(array), type.prototype, 'capacity ' + c + ': type of ' + name);
            assert.equal(array.length, slots * rows, 'capacity ' + c + ': length of ' + name);
            sum += array.byteLength;
            buffers.add(array.buffer);
        }
    }
    let reserved = 0;
    for (const buffer of buffers) reserved += buffer.byteLength;
    assert.equal(reserved, sum, 'capacity ' + c + ': buffers hold more than the columns show');
    return sum;
}

test('class: the pinned sizes of A-W1 are the real arrays', () => {
    for (const [c, bytes] of PINNED) assert.equal(checkTree(c), bytes, 'capacity ' + c);
});

test('class: the formula is the real arrays for every capacity 1..2,000', () => {
    let checked = 0;
    for (let c = 1; c <= 2000; c++) {
        assert.equal(checkTree(c), bytesOf(c), 'capacity ' + c);
        checked++;
    }
    assert.equal(checked, 2000);
});
