// Disclosure.test.mjs -- oracle for benchmark/Disclosure.mjs (U4 / C4, plan ASSERTIONS A2-A4).
// Expected values come from the plan contract, never from running the module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFlags } from './perf/Flags.mjs';

const MOD_PATH = fileURLToPath(new URL('../benchmark/Disclosure.mjs', import.meta.url));
const MOD_URL = pathToFileURL(MOD_PATH).href;
const { median, ROWS, runDisclosure } = await import(MOD_URL);
const { MEMBERS } = await import('./witness.mjs');
const { BPlusTree } = await import('../LogN.js');

const ROW_ORDER = [
    'SortedArray.get', 'SkipList.get', 'SkipList.set', 'Treap.get',
    'Scapegoat.get', 'SplayTree.get', 'CartesianTree.rangeMinIndex', 'WaveletTree.quantile',
    'BPlusTree.get',
];
const SIZES = [1024, 4096];
const A2_OPTS = { sizes: SIZES, batches: 3, iters: 512, warm: 512 };

function pos(x) { return typeof x === 'number' && Number.isFinite(x) && x > 0; }
function nnInt(x) { return Number.isInteger(x) && x >= 0; }

test('A2 shape: 9 rows in ROWS order, 2 cells each, sane fields', async () => {
    assert.deepEqual(ROWS.map((r) => r.id), ROW_ORDER);
    assert.ok(Object.isFrozen(ROWS));
    const res = await runDisclosure(A2_OPTS);
    assert.equal(res.rows.length, 9);
    assert.ok(pos(res.floor));
    assert.deepEqual(res.grid, SIZES);
    assert.deepEqual(res.rows.map((r) => r.row), ROW_ORDER);
    for (const r of res.rows) {
        const spec = ROWS.find((x) => x.id === r.row);
        const m = MEMBERS.find((x) => x.name === spec.name && x.op === spec.op);
        assert.ok(m, 'ROWS entry matches a MEMBERS entry: ' + r.row);
        assert.equal(r.name, spec.name);
        assert.equal(r.op, spec.op);
        assert.equal(r.gatedTop, Math.max(...m.sweep), r.row + ' gatedTop');
        assert.equal(r.cells.length, 2);
        for (let i = 0; i < 2; i++) {
            const c = r.cells[i];
            const t = r.row + '@' + SIZES[i];
            assert.equal(c.n, SIZES[i], t);
            for (const k of ['median', 'min', 'max', 'perLevel', 'xAnchor', 'bytes']) {
                assert.ok(pos(c[k]), t + ' ' + k + '=' + c[k]);
            }
            assert.deepEqual(Object.keys(c).sort(), ['bytes', 'inWindow', 'majors', 'max', 'median', 'min', 'n', 'perLevel', 'scavenges', 'xAnchor'], t + ' cell keys');
            assert.ok(c.min <= c.median && c.median <= c.max, t + ' min<=median<=max');
            assert.ok(nnInt(c.scavenges) && nnInt(c.majors), t + ' gc counts');
            assert.equal(typeof c.inWindow, 'boolean');
            assert.equal(c.inWindow, c.n <= r.gatedTop, t + ' inWindow');
        }
        assert.equal(r.cells[0].xAnchor, 1, r.row + ' anchor');
    }
});

test('A2 controls: capBytes skips, even batches rejects, median contract', async () => {
    const res = await runDisclosure({ ...A2_OPTS, capBytes: 1 });
    let cells = 0;
    for (const r of res.rows) {
        for (const c of r.cells) {
            cells++;
            assert.equal(c.skipped, 'cap');
            assert.ok(pos(c.estBytes), r.row + ' estBytes');
            assert.equal(typeof c.median, 'undefined');
        }
    }
    assert.equal(cells, 18);
    await assert.rejects(runDisclosure({ ...A2_OPTS, batches: 4 }), RangeError);
    assert.throws(() => median([]), RangeError);
    assert.throws(() => median([1, 2]), RangeError);
    const inp = [3, 1, 2];
    assert.equal(median(inp), 2);
    assert.deepEqual(inp, [3, 1, 2]);
});

test('BPlusTree.get bytes: bytesAt is the columns of the real class, 618,286 B at 2^14; the run measures that, on get', async () => {
    const spec = ROWS[8];
    assert.equal(spec.id, 'BPlusTree.get');
    // V8 keeps a typed array of up to 64 bytes on its own heap, outside arrayBuffers: the scratch arrays always.
    const outside = (bt, skip) => Object.keys(bt).filter((k) => ArrayBuffer.isView(bt[k]) && k !== skip)
        .reduce((s, k) => s + (bt[k].byteLength > 64 ? bt[k].byteLength : 0), 0);
    assert.equal(spec.bytesAt(16384), 618286);
    for (const n of [3, 16, 17, 18, 130, 131, 253, 1000, 1024, 4096, 16384, 65536, 100000]) {
        const bt = new BPlusTree(n);
        assert.equal(spec.bytesAt(n), outside(bt), 'n=' + n);
        // Control: without the count per child the sum is another one, wherever that column is outside the heap.
        if (bt._nCnt.byteLength > 64) assert.notEqual(spec.bytesAt(n), outside(bt, '_nCnt'), 'n=' + n);
    }
    let built = 0, found = 0;
    const res = await runDisclosure({
        sizes: [16384], batches: 1, iters: 512, warm: 0,
        onBuilt: (inst, rowId, n) => {
            if (rowId !== spec.id) return;
            built++;
            assert.ok(inst instanceof BPlusTree && inst.size === n);
            inst.get = (key) => {
                const v = BPlusTree.prototype.get.call(inst, key);
                if (v !== undefined) found++;
                return v;
            };
        },
    });
    assert.equal(built, 1);
    assert.equal(found, 512, 'every timed op is one get that finds its key');
    const bytes = res.rows[8].cells[0].bytes;
    assert.ok(bytes >= 0.9 * 618286 && bytes <= 1.1 * 618286, 'measured ' + bytes);
});

test('A2 source: imports, no TARGETS, kernels carry the LCG step', () => {
    const src = readFileSync(MOD_PATH, 'utf8');
    const specs = [...src.matchAll(/(?:^|\n)\s*import\s[^'"]*?['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const dyn = [...src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
    for (const s of specs.concat(dyn)) {
        assert.ok(s === '../LogN.js' || s.startsWith('node:'), 'import specifier ' + s);
    }
    assert.ok(specs.includes('../LogN.js'));
    assert.ok(!/\bTARGETS\b/.test(src), 'no TARGETS');
    const re = /function\s+(kernel\w*)\s*\(/g;
    const starts = [];
    let m;
    while ((m = re.exec(src)) !== null) starts.push({ name: m[1], at: m.index });
    assert.ok(starts.length >= 10, 'kernels: ' + starts.length);
    const lcg = /Math\.imul\(\s*s\s*,\s*1664525\s*\)\s*\+\s*1013904223/;
    for (let i = 0; i < starts.length; i++) {
        const body = src.slice(starts[i].at, i + 1 < starts.length ? starts[i + 1].at : src.length);
        // A kernel body ends before the next top-level function; check up to the next "\nfunction"/"\nasync function".
        const cut = body.slice(1).search(/\n(?:async\s+)?function\s|\nexport\s/);
        const own = cut < 0 ? body : body.slice(0, cut + 1);
        assert.match(own, lcg, starts[i].name + ' has the LCG step');
        const code = own.replace(/\/\/[^\n]*/g, '');
        for (const x of code.matchAll(/(\w+)\s*\[([^\]]*)\]/g)) assert.ok((x[1] === 'LCG' || x[1] === 'SINK') && x[2].trim() === '0', starts[i].name + ' indexes only LCG[0] / SINK[0]: ' + x[0]);
    }
});

function runChild(flags, script) {
    const r = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', script], {
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        timeout: 120000,
    });
    assert.equal(r.status, 0, 'child failed: ' + r.stderr);
    const lines = r.stdout.trim().split('\n');
    return JSON.parse(lines[lines.length - 1]);
}

// A3's child compiles on the main thread, and the test asserts that from the child's own execArgv
// (a node that rejects the flag fails the child: fail closed). Why: V8 swaps the kernel's tier inside
// the timed window and compiles the replacement on a background thread; a late compile lets
// lower-tier code allocate past the 1 MiB semi-space, so the scavenge count depended on thread
// scheduling. Compiling on the main thread removes that. LEDGER #65
// Allocation-site pretenuring is off too, asserted the same way: with it on, V8 may allocate an
// object directly in old space, where a scavenge count cannot see it. LEDGER #82
const A3_FLAGS = ['--expose-gc', '--max-semi-space-size=1', '--no-concurrent-recompilation',
    '--no-allocation-site-pretenuring'];

test('A3 GC budget: real rows 0 scavenges / 0 majors; alloc control scavenges', () => {
    const script = `
        const { runDisclosure } = await import(${JSON.stringify(MOD_URL)});
        const res = await runDisclosure({ sizes: [1024, 4096], batches: 3, iters: 65536, warm: 262144, allocControl: true });
        console.log(JSON.stringify({ execArgv: res.meta.execArgv, rows: res.rows.map((r) => ({ row: r.row, cells: r.cells.map((c) => ({ n: c.n, skipped: c.skipped, scavenges: c.scavenges, majors: c.majors })) })) }));
    `;
    const { execArgv, rows } = runChild(A3_FLAGS, script);
    const childFlags = parseFlags(execArgv);
    assert.equal(childFlags.get('concurrent-recompilation'), false, 'A3 child flag concurrent-recompilation=' + childFlags.get('concurrent-recompilation') + ' (need false)');
    assert.equal(childFlags.get('max-semi-space-size'), '1', 'A3 child flag max-semi-space-size=' + childFlags.get('max-semi-space-size') + ' (need 1)');
    assert.equal(childFlags.get('allocation-site-pretenuring'), false,
        'A3 child flag allocation-site-pretenuring=' + childFlags.get('allocation-site-pretenuring') + ' (need false)');
    assert.equal(rows.length, 10);
    for (let i = 0; i < 9; i++) {
        assert.equal(rows[i].row, ROW_ORDER[i]);
        assert.equal(rows[i].cells.length, 2);
        for (const c of rows[i].cells) {
            assert.equal(c.skipped, undefined);
            assert.equal(c.scavenges, 0, rows[i].row + '@' + c.n + ' scavenges');
            assert.equal(c.majors, 0, rows[i].row + '@' + c.n + ' majors');
        }
    }
    const ctl = rows[9];
    assert.equal(ctl.row, '__allocControl');
    for (const c of ctl.cells) assert.ok(c.scavenges >= 1, 'control @' + c.n + ' scavenges=' + c.scavenges);
});

function retentionScript(keep) {
    return `
        const { runDisclosure } = await import(${JSON.stringify(MOD_URL)});
        const { createLeakTracker } = await import('@zakkster/lite-leak');
        const tracker = createLeakTracker({ name: 'disclosure-test', onWarning: () => {} });
        const noop = () => {};
        const kept = [];
        const results = [];
        let tracked = 0;
        for (let cycle = 0; cycle < 3; cycle++) {
            results.push(await runDisclosure({
                sizes: [1024, 4096], batches: 3, iters: 512, warm: 512,
                onBuilt: (inst, rowId, n) => {
                    tracker.track(inst, noop, rowId + '@' + n + '#' + cycle, { audit: true });
                    tracked++;
                    ${keep ? 'kept.push(inst);' : ''}
                },
            }));
        }
        let live = tracker.size();
        for (let g = 0; g < 40 && live > 0; g++) {
            globalThis.gc();
            await new Promise((r) => setTimeout(r, 25));
            live = tracker.size();
        }
        console.log(JSON.stringify({ tracked, live, kept: kept.length, results: results.length }));
    `;
}

test('A4 retention: all 54 built instances are collected after the run', () => {
    const o = runChild(['--expose-gc'], retentionScript(false));
    assert.equal(o.tracked, 54);
    assert.equal(o.live, 0);
});

test('A4 control: instances kept alive stay tracked (size 54)', () => {
    const o = runChild(['--expose-gc'], retentionScript(true));
    assert.equal(o.tracked, 54);
    assert.equal(o.kept, 54);
    assert.equal(o.live, 54);
});
