/**
 * @zakkster/lite-logn -- the garbage gate of BPlusTree in named callers, node:test.
 *
 *     npm run test:perf:full                         this Node (in `verify`, not in `npm test`)
 *     node test/tools/NodeLines.mjs <node> ..        the three Node lines the numbers are stated for
 *
 * GATES (decisions/0024-bplustree.md, law 2): `delete` + `set`, `has` and `rank` with fractional numbers
 *   - allocate less than 1 byte per operation in an ORDINARY caller, over 16,777,216 operations;
 *   - allocate less than that too where V8 may inline the door but not its body;
 *   - allocate 16 bytes per call where V8 inlines nothing (`has`, `rank`);
 *   - stay within their documented number of allocations in a CROWDED caller, as do `select`, `get`,
 *     `successor` and `predecessor`; what they read there is printed and gates nothing else.
 * Each cell is 8 fresh processes of FullCaller.mjs and each of the 8 is judged alone. A child that fails,
 * is killed or prints no reading is red.
 *
 * WHAT TURNS IT RED, shown in every run by changed copies of LogN.js (Doorless.mjs) and by loops that allocate:
 * a door that hands its number to the body as an argument, a door that is gone, one more number per operation.
 * A caller that is no longer crowded is red as well.
 *
 * Readings are scavenges. `box` = those of one allocated number (16 B) per operation in the same process, over
 * the operations of a Kinds lane; every limit is stated in it. Tier: DETERMINISTIC. Never raise a limit.
 */

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SHARDS, budgetK, exactVerdict } from './Kinds.mjs';
import { argumentBuild, doorlessBuild } from '../tools/Doorless.mjs';
import { buildMutant } from '../tools/BPlusTreeMutants.mjs';

const PROCESSES = 8;                     // fresh processes per cell
const POOL = Math.min(8, availableParallelism());
const LIMIT_MS = 120000;                 // per child; a slower one is killed and red
const CHILD = fileURLToPath(new URL('./FullCaller.mjs', import.meta.url));
const SHIPPED = fileURLToPath(new URL('../../LogN.js', import.meta.url));

// --- the rules: pure, and a value that is not a finite number never passes ----------------------------------

const finite = (...v) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
// An upper bound of the bytes per operation: one scavenge may be about to happen, hence the + 1. 51,200,000 is
// 3,200,000 operations of 16 bytes, what `box` scavenges stand for.
export function bytesBound(scav, box, ops) { return (scav + 1) * (51200000 / box) / ops; }
function underOneByte(scav, box, ops) {
    return finite(scav, box, ops) && scav >= 0 && box >= 8 && ops >= 16777216 && bytesBound(scav, box, ops) < 1;
}
function atMost(scav, k, box) { return finite(scav, k, box) && scav >= 0 && box >= 8 && scav <= budgetK(k, box); }
function sixteenBytes(scav, boxLong) {   // the same number of operations on both sides
    return finite(scav, boxLong) && boxLong >= 40 && Math.abs(16 * scav / boxLong - 16) <= 0.6;
}
// A scavenge inside the window takes garbage out of heapUsed, so a window with any GC says nothing and is red.
function heapOk(w) {
    return finite(w.heap, w.majors, w.minors, w.arrayBuffers) && w.heap / 1000000 < 1 &&
        w.majors === 0 && w.minors === 0 && w.arrayBuffers === 0;
}

// --- the cells ----------------------------------------------------------------------------------------------

const KINDS_FLAGS = ['--expose-gc', ...SHARDS.bplus.flags];
const NOTHING_INLINED = '--max-inlined-bytecode-size=0';
const DOOR_ONLY = '--max-inlined-bytecode-size=75';       // the largest door this package allows
const HEAP_FLAGS = ['--expose-gc', '--min-semi-space-size=64', '--max-semi-space-size=64'];

const under = { say: 'under 1 B per operation, and one number per operation is not',
    ok: (r) => underOneByte(r.scav, r.box, r.ops) && finite(r.boxLong) && !underOneByte(r.boxLong, r.box, r.ops) };
const sixteen = { say: '16 +- 0.6 B per call', ok: (r) => sixteenBytes(r.scav, r.boxLong) };
const exactly = (k) => ({ say: 'control: ' + k + ' number(s) per operation',
    ok: (r) => exactVerdict(r.scav, k, r.box) });
const upTo = (k) => ({ say: 'at most ' + k + ' number(s) per operation',
    ok: (r) => atMost(r.scav, k, r.box) });
const over = (k) => ({ say: 'control: over the limit of ' + k + ' per operation',
    ok: (r) => finite(r.scav, r.box) && r.box >= 8 && r.scav > budgetK(k, r.box) });
const crowds = { say: 'control: the caller is crowded, at least 0.4 numbers per call',
    ok: (r) => finite(r.scav, r.box) && r.box >= 8 && r.scav >= 0.4 * r.box };
// 1,000 rejected calls, 2,000,000 further writes, then the 1,000,000 measured ones. The writes in between are there
// because a rejected `set` makes V8 compile the body of `set` again. On Node 26 V8 also compiles the loop and
// `delete` once more during the second million writes, with or without a rejected call. Each time costs one lump of
// memory, not garbage per write. A write that keeps allocating after a rejected call is still red.
const heap = { say: 'heapUsed grows < 1 B per write, 0 GCs, arrayBuffers + 0; control >= 12 B',
    ok: (r) => heapOk(r.writes) && finite(r.control.heap) && r.control.heap / r.ops >= 12 };

const cell = (build, lane, length, rule, inline) => ({ build, lane, length, rule, inline });
const CELLS = [
    cell('shipped', 'ordinary/write', 'long', under),
    cell('shipped', 'ordinary/has', 'long', under),
    cell('shipped', 'ordinary/rank', 'long', under),
    cell('doorless', 'ordinary/write', 'short', exactly(3)),
    cell('set-argument', 'ordinary/write', 'short', exactly(2)),

    // An ordinary caller may inline the bodies too, which ones differs by Node line; at this limit it never does.
    cell('shipped', 'ordinary/write', 'long', under, DOOR_ONLY),
    cell('shipped', 'ordinary/has', 'long', under, DOOR_ONLY),
    cell('shipped', 'ordinary/rank', 'long', under, DOOR_ONLY),
    cell('delete-argument', 'ordinary/write', 'short', exactly(1), DOOR_ONLY),
    cell('has-argument', 'ordinary/has', 'short', exactly(1), DOOR_ONLY),
    cell('rank-argument', 'ordinary/rank', 'short', exactly(1), DOOR_ONLY),

    cell('shipped', 'ordinary/has', 'long', sixteen, NOTHING_INLINED),
    cell('shipped', 'ordinary/rank', 'long', sixteen, NOTHING_INLINED),

    cell('shipped', 'crowded/write', 'short', upTo(3)),
    cell('shipped', 'crowded/has', 'short', upTo(1)),
    cell('shipped', 'crowded/rank', 'short', upTo(1)),
    cell('shipped', 'crowded/select', 'short', upTo(1)),
    cell('shipped', 'crowded/get', 'short', upTo(2)),
    cell('shipped', 'crowded/successor', 'short', upTo(2)),
    cell('shipped', 'crowded/predecessor', 'short', upTo(2)),
    cell('shipped', 'crowded/four-boxes', 'short', over(3)),
    cell('doorless', 'crowded/rank', 'short', crowds),

    cell('shipped', 'ordinary/write', 'heap', heap),
];

// --- the builds and the runs --------------------------------------------------------------------------------

const SOURCE = readFileSync(SHIPPED, 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'logn-full-caller-'));
after(() => rmSync(dir, { recursive: true, force: true }));
function staged(name, text) {
    const path = join(dir, name + '.mjs');
    writeFileSync(path, text);
    return path;
}
const BUILDS = {
    'shipped': SHIPPED,
    'doorless': staged('doorless', doorlessBuild(SOURCE)),
    'set-argument': staged('set-argument', argumentBuild(SOURCE, 'set')),
    'delete-argument': staged('delete-argument', argumentBuild(SOURCE, 'delete')),
    'has-argument': staged('has-argument', argumentBuild(SOURCE, 'has')),
    'rank-argument': staged('rank-argument', argumentBuild(SOURCE, 'rank')),
};

const env = { ...process.env };
for (const k of ['NODE_OPTIONS', 'NODE_V8_COVERAGE', 'NODE_COMPILE_CACHE', 'NODE_TEST_CONTEXT', 'LOGN_INJECT']) {
    delete env[k];
}

function run(c) {
    const flags = c.length === 'heap' ? HEAP_FLAGS : c.inline ? KINDS_FLAGS.concat(c.inline) : KINDS_FLAGS;
    return new Promise((resolve) => {
        execFile(process.execPath, [...flags, CHILD, BUILDS[c.build], c.lane, c.length],
            { env, encoding: 'utf8', timeout: LIMIT_MS, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
                if (err) return resolve({ error: 'exit ' + err.code + (err.killed ? ', killed' : '') + ' ' + stderr });
                try {
                    const r = JSON.parse(stdout);
                    const inline = c.inline ? c.inline.split('=')[1] : null;
                    const same = r.node === process.versions.node && r.lane === c.lane && r.length === c.length &&
                        (c.length === 'heap' || r.inlineLimit === inline);
                    resolve(same ? r : { error: 'not the lane that was asked for: ' + stdout });
                } catch (e) {
                    resolve({ error: 'no reading: ' + e.message + ' ' + stdout });
                }
            });
    });
}

const t0 = Date.now();
const jobs = CELLS.flatMap((c) => { c.runs = []; return Array.from({ length: PROCESSES }, () => c); });
let next = 0;
async function worker() { while (next < jobs.length) { const c = jobs[next++]; c.runs.push(await run(c)); } }
await Promise.all(Array.from({ length: POOL }, worker));

const span = (values, digits) => {
    const s = values.slice().sort((a, b) => a - b);
    return s[0].toFixed(digits) + '..' + s[s.length - 1].toFixed(digits);
};
for (const c of CELLS) {
    const good = c.runs.filter((r) => r.error === undefined);
    c.name = c.build + ' ' + c.lane + ' ' + c.length + (c.inline ? ' ' + c.inline.slice(6) : '');
    let text = 'no reading';
    if (good.length && c.length === 'heap') {
        text = 'B/op ' + span(good.map((r) => r.writes.heap / r.ops), 3) + '\tcontrol B/op ' +
            span(good.map((r) => r.control.heap / r.ops), 3);
    } else if (good.length) {
        text = 'scavenges ' + span(good.map((r) => r.scav), 0) + '\tbox ' + span(good.map((r) => r.box), 0) +
            (c.length === 'long' ? '\tB/op <= ' + span(good.map((r) => bytesBound(r.scav, r.box, r.ops)), 2)
                : '\tnumbers/op ' + span(good.map((r) => r.scav / r.box), 2));
    }
    c.text = text;
    process.stdout.write('FULL\t' + process.version + '\t' + c.name + '\t' + good.length + ' of ' + PROCESSES +
        '\t' + text + '\n');
}
process.stdout.write('FULL\t' + process.version + '\t' + jobs.length + ' processes, ' + POOL + ' at a time, ' +
    ((Date.now() - t0) / 1000).toFixed(1) + ' s\n');

// --- assertions ---------------------------------------------------------------------------------------------

test('rules: each limit has a reading just inside and one just outside, and no number is a red', () => {
    const N = 16777216;
    assert.equal(underOneByte(2, 12, N), true);
    assert.equal(underOneByte(3, 12, N), false);
    assert.equal(underOneByte(64, 12, N), false);
    assert.equal(underOneByte(0, 7, N), false, 'a scale under 8 cannot tell');
    assert.equal(underOneByte(0, 12, N - 1), false, 'too few operations');
    assert.equal(atMost(42, 3, 12), true);
    assert.equal(atMost(48, 3, 12), false);
    assert.equal(atMost(24, 1, 12), false);
    assert.equal(sixteenBytes(64, 65), true);
    assert.equal(sixteenBytes(61, 65), false);
    assert.equal(sixteenBytes(0, 65), false);
    assert.equal(sixteenBytes(12, 12), false, 'too few scavenges for +- 0.6 B');
    assert.equal(heapOk({ heap: 999999, majors: 0, minors: 0, arrayBuffers: 0 }), true);
    assert.equal(heapOk({ heap: 1000000, majors: 0, minors: 0, arrayBuffers: 0 }), false);
    assert.equal(heapOk({ heap: 0, majors: 1, minors: 0, arrayBuffers: 0 }), false);
    assert.equal(heapOk({ heap: 0, majors: 0, minors: 1, arrayBuffers: 0 }), false);
    assert.equal(heapOk({ heap: 0, majors: 0, minors: 0, arrayBuffers: 8 }), false);
    for (const bad of [NaN, undefined, null]) {
        assert.equal(underOneByte(bad, 12, N) || underOneByte(0, bad, N) || atMost(bad, 1, 12) || atMost(1, 1, bad) ||
            sixteenBytes(bad, 65) || sixteenBytes(65, bad), false);
        assert.equal(heapOk({ heap: bad, majors: 0, minors: 0, arrayBuffers: 0 }), false);
        assert.equal(heapOk({ heap: 0, majors: 0, minors: bad, arrayBuffers: 0 }), false);
    }
});

for (const c of CELLS) {
    test(c.name + ': ' + c.rule.say, () => {
        assert.equal(c.runs.length, PROCESSES);
        c.runs.forEach((r, i) => {
            assert.equal(r.error, undefined, 'process ' + i + ': ' + r.error);
            assert.ok(c.rule.ok(r), 'process ' + i + ' read ' + JSON.stringify(r) + '; all: ' + c.text +
                '. Fix the code, never the limit.');
        });
    });
}

// The controls above say something about the doors only if the changed copies are the same tree otherwise.
function answers(BPlusTree) {
    const t = new BPlusTree(700), out = [];
    let s = 11;
    const next = (n) => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return (s >>> 8) % n; };
    const say = (f) => { try { const v = f(); out.push(v === t ? 'tree' : v); } catch (e) { out.push(e.message); } };
    for (let i = 0; i < 100000; i++) {
        const op = next(100), key = next(1500) * 0.5 - 100;
        if (op < 35) say(() => t.set(key, i + 0.5));
        else if (op < 60) say(() => t.delete(key));
        else if (op < 70) say(() => t.has(key));
        else if (op < 80) say(() => t.rank(key));
        else if (op < 85) say(() => t.get(key));
        else if (op < 90) say(() => t.select(next(800)));
        else if (op < 94) say(() => t.successor(key));
        else if (op < 98) say(() => t.predecessor(key));
        else {
            const bad = [NaN, Infinity, '5', undefined][next(4)], m = ['set', 'delete', 'has', 'rank'][next(4)];
            say(() => t[m](bad, bad));
        }
        if (i % 25000 === 24999) t.clear();
    }
    return out;
}

test('the changed copies give the same answers on 100,000 seeded operations; a wrong tree does not', async () => {
    const load = async (path) => (await import(pathToFileURL(path).href)).BPlusTree;
    const want = answers(await load(SHIPPED));
    assert.equal(want.length, 100000);
    for (const name of ['doorless', 'set-argument', 'delete-argument', 'has-argument', 'rank-argument']) {
        assert.deepEqual(answers(await load(BUILDS[name])), want, name);
    }
    const wrong = answers(await load(staged('count-up', buildMutant(SOURCE, 'count-up'))));
    assert.notDeepEqual(wrong, want);
});
