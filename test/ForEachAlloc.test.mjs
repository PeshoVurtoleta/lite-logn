// ForEachAlloc.test.mjs -- DETERMINISTIC gate: what `forEach` may allocate, in all 16 classes that have it.
//
// Every `forEach` comment in LogN.js names a number, "up to N B per entry". This file reads N from the comment
// and measures it, untimed, with `alloc-per-op` of @zakkster/lite-utils, one fresh process per cell
// (test/tools/ForEachAllocBench.mjs is its bench file):
//   inlining off, one callback, fractional numbers     exactly N: every number handed on is one 16-byte object
//   inlining on, six callbacks, fractional numbers     at most N
//   inlining on, six callbacks, whole numbers          0
// Controls: objects whose own forEach makes 0, 1 or 2 heap numbers per entry must read 0, 16 and 32.
// A reading is the MEDIAN of five windows, not the tool's peak: a compile that V8 finishes inside a window can make
// that one window read high in a lane that allocates nothing, while a real cost per entry is in every window.
// `--no-concurrent-recompilation` keeps background compiles out as well. A missing window, or any exit but 0 (the
// tool's NO VERDICT is 2), fails the test: no reading is never a pass, and nothing is run again.
// What one callback costs with inlining on is NOT gated: it differs between Node lines, and no doc promises it.
// The wording rows refuse the old claim in LogN.js, LogN.d.ts, README, GUIDE and llms.txt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PASSAGES, oldForEachDoc } from './tools/ForEachDoc.mjs';
import { liteUtilsScript } from './tools/lite-utils.mjs';

const PKG = fileURLToPath(new URL('../', import.meta.url));
const BENCH = fileURLToPath(new URL('./tools/ForEachAllocBench.mjs', import.meta.url));
const ENTRIES = 16;                         // entries per walk, one walk per op (the same constant as in the bench)
const read = (rel) => readFileSync(PKG + rel, 'utf8');
const SRC = read('LogN.js');

// { class: comment text } for every public forEach. The comment is the block that ends right above the method.
function forEachDocs(src) {
    const out = {};
    const heads = [...src.matchAll(/^export class (\w+)/gm)];
    for (let i = 0; i < heads.length; i++) {
        const body = src.slice(heads[i].index, i + 1 < heads.length ? heads[i + 1].index : src.length);
        const at = body.indexOf('\n    forEach(fn) {\n');
        if (at === -1) continue;
        const doc = body.slice(body.lastIndexOf('/**', at), at);
        assert.ok(doc.endsWith('*/'), heads[i][1] + '.forEach has a comment');
        out[heads[i][1]] = doc.replace(/\s*\n\s*\* ?/g, ' ');
    }
    return out;
}
const RULE = new RegExp(
    'Each number passed to `fn` that is not a 32-bit integer \\(a fractional one, say\\) can cost ' +
    'a 16-byte object, up to (\\d+) B per entry here\\. It costs nothing only where V8 inlines `fn`, which is not ' +
    'guaranteed even with one callback and usually fails with several\\.');
function documented(doc) {
    const m = RULE.exec(doc);
    assert.ok(m !== null, 'the comment names the bytes per entry: ' + doc.slice(0, 90));
    return +m[1];
}

// Phrases that promise no allocation.
const FREE = new RegExp('\\b(alloc(ation)?[- ]free|(zero|no)[- ](alloc\\w*|garbage)|is zero-gc|(gc|garbage)[- ]free' +
    "|(never|not|n't) allocates?|without allocat\\w+|allocates (nothing|zero|0|no (memory|objects?)))\\b" +
    '|\\b0 (B|bytes)(/op)?(?!\\w)', 'i');
// Sentences of a text; a table row is one line, prose may wrap.
const sentences = (text) => text.replace(/\n\s*\* ?(?=\S)/g, ' ').replace(/([^\n|])\n[ \t]*(?=[^\s|#*-])/g, '$1 ')
    .split(/\n|(?<=[.;])\s/);
// Sentences that name forEach and call it free of allocation, or call every read free of allocation. Let through: the
// torture lanes of the GUIDE, a "no `forEach` / iterator" list, and the recursion of Scapegoat, all true as written.
const badClaims = (text) => sentences(text).filter((s) => FREE.test(s) &&
    (/\bforEach\b/.test(s) || /\bevery (point )?read\b/i.test(s)) &&
    !/forEach \(one callback, whole numbers\)/.test(s) && !/\bno `?forEach`? \/ (iterator|`\[Symbol)/i.test(s) &&
    !/the recursion itself allocates nothing\.$/.test(s));

const FLAGS = ['--expose-gc', '--min-semi-space-size=32', '--max-semi-space-size=32',
    '--no-allocation-site-pretenuring', '--no-concurrent-recompilation'];
const OFF = '--max-inlined-bytecode-size=0';
const WINDOWS = 5;
const SIZES = ['--n', '100000', '--sub', '1000', '--windows', String(WINDOWS), '--warm', '50000'];

// Bytes per entry from the tool's JSON: the median window. Throws unless there is one lane with five finite windows.
function reading(json) {
    const rows = Array.isArray(json.benches) && json.benches.length === 1 ? json.benches[0].rows : null;
    const w = Array.isArray(rows) && rows.length === 1 ? rows[0].windows : null;
    if (!Array.isArray(w) || w.length !== WINDOWS || !w.every(Number.isFinite)) {
        throw new Error('no reading: ' + JSON.stringify(json));
    }
    return [...w].sort((x, y) => x - y)[WINDOWS >> 1] / ENTRIES;
}
// NODE_OPTIONS and friends must not reach the child: a flag there would change what is measured.
function cell(cls, kind, callbacks, extra = []) {
    return new Promise((resolve, reject) => {
        const tool = liteUtilsScript(PKG.replace(/\/$/, ''), 'alloc-per-op.mjs');
        if (!tool.ok) return reject(new Error(tool.why));
        const p = spawn(process.execPath, [...FLAGS, ...extra, tool.path, '--json', ...SIZES, BENCH], {
            env: { PATH: process.env.PATH, LOGN_FOREACH: [cls, kind, callbacks].join(',') },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '', err = '';
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { err += d; });
        p.on('error', reject);
        p.on('close', (code) => {
            try {
                if (code !== 0) throw new Error('exit ' + code + ' ' + err.slice(0, 400));
                resolve(reading(JSON.parse(out.trim().split('\n').at(-1))));
            } catch (e) { reject(new Error([cls, kind, callbacks, ...extra].join(' ') + ': ' + e.message)); }
        });
    });
}
// 4 processes at a time
async function cells(jobs) {
    const got = new Array(jobs.length);
    let next = 0;
    await Promise.all([0, 1, 2, 3].map(async () => {
        while (next < jobs.length) { const i = next++; got[i] = await cell(...jobs[i]); }
    }));
    return got;
}
// The classes whose reading fails `ok(reading, documented bytes)`, each with its reading.
const misses = (got, ok) => NAMES.map((c, i) => (ok(got[i], documented(DOCS[c])) ? '' : c + ' ' + got[i]))
    .filter((s) => s !== '');
// Byte counts are exact; 0.1 B per entry is room for a fixed cost per window. One object per walk is 1 B or more.
const near = (got, want) => Math.abs(got - want) <= 0.1;

const DOCS = forEachDocs(SRC);
const NAMES = Object.keys(DOCS);

const nodeMajor = Number(process.versions.node.split('.')[0]);
const RUN = { skip: nodeMajor < 22 ? 'node ' + process.version + ' < 22 (lite-utils engines node >= 22)' : false };

test('the instrument reads 0, 16 and 32 B for 0, 1 and 2 deliberate heap numbers per entry', RUN, async () => {
    const got = await cells([['CTL0', 'frac', 1], ['CTL1', 'frac', 1], ['CTL2', 'frac', 1],
        ['CTL2', 'frac', 1, [OFF]]]);
    const want = [0, 16, 32, 32];
    for (let i = 0; i < 4; i++) {
        assert.ok(near(got[i], want[i]), 'control ' + i + ' read ' + got[i] + ', want ' + want[i]);
    }
    await assert.rejects(cell('NoSuchClass', 'frac', 1), /exit 2/);
});

test('one high window does not move a reading, a cost in every window does, a missing window throws', () => {
    const json = (...windows) => ({ benches: [{ rows: [{ windows }] }] });
    const high = 300 * 1024 / 100000;       // 300 KB in one window of 100000 ops
    for (let at = 0; at < WINDOWS; at++) {
        const w = [0, 0, 0, 0, 0];
        w[at] = high;
        assert.equal(reading(json(...w)), 0, 'high window ' + at);
        w[at] = null;
        assert.throws(() => reading(json(...w)), /no reading/, 'missing window ' + at);
    }
    assert.equal(reading(json(256, 256, 256, 256, 256 + high)), 16);
    assert.ok(!near(reading(json(high, high, high, high, high)), 0), 'the planted size is one the gate can see');
    const two = json(0, 0, 0, 0, 0);
    two.benches[0].rows.push(two.benches[0].rows[0]);
    for (const bad of [{}, { benches: [] }, { benches: [{}] }, json(0, 0, 0, 0), two]) {
        assert.throws(() => reading(bad), /no reading/);
    }
});

test('all 16 forEach comments name the bytes per entry', () => {
    assert.equal(NAMES.length, 16);
    assert.equal(SRC.split('\n    forEach(fn) {\n').length - 1, 16, 'every forEach belongs to an exported class');
    for (const c of NAMES) {
        assert.ok([16, 32, 48].includes(documented(DOCS[c])), c);
        assert.ok(!FREE.test(DOCS[c]), c + ': claims no allocation');
    }
    // must-fail controls: an old or a new promise beside the rule, the rule in other words
    for (const s of ['allocation-free in the loop body (pass a hoisted callback)', 'It never allocates.']) {
        assert.ok(FREE.test(DOCS.Treap + ' ' + s), s);
    }
    const other = DOCS.Treap.replace('even with one callback', 'with several');
    assert.throws(() => documented(other), assert.AssertionError);
});

test('inlining off, fractional numbers: every class allocates exactly the documented bytes', RUN, async () => {
    const got = await cells(NAMES.map((c) => [c, 'frac', 1, [OFF]]));
    assert.deepEqual(misses(got, near), []);
});

test('inlining on, six callbacks, fractional numbers: no class allocates more than its comment says', RUN, async () => {
    const got = await cells(NAMES.map((c) => [c, 'frac', 6]));
    assert.deepEqual(misses(got, (b, max) => b <= max + 0.1), []);
});

test('inlining on, six callbacks, whole numbers: no class allocates', RUN, async () => {
    const got = await cells(NAMES.map((c) => [c, 'int', 6]));
    assert.deepEqual(misses(got, (b) => near(b, 0)), []);
});

test('README and llms.txt name the same bytes per entry as the comments', () => {
    const rows = read('README.md').split('\n');
    const inTable = NAMES.filter((c) => c !== 'BinaryHeap' && c !== 'QuadHeap');   // those two have no forEach row
    for (const c of inTable) {
        const row = rows.filter((l) => new RegExp('^\\| `' + c + '` forEach').test(l));
        assert.equal(row.length, 1, c + ': one row');
        const m = /up to (\d+) B per entry \(the `forEach` note above\)/.exec(row[0]);
        assert.ok(m !== null && +m[1] === documented(DOCS[c]), c + ': ' + row[0]);
    }
    const note = /\*\*What `forEach` can allocate\.\*\*[\s\S]*?\n\n/.exec(read('README.md'));
    assert.ok(note !== null, 'the README note');
    const flat = note[0].replace(/\s+/g, ' ');
    assert.ok(flat.includes('not guaranteed even with one callback'), flat);
    assert.ok(flat.includes('once V8 has optimized the code; the first walks cost more.'), flat);
    const llms = /- `forEach\(fn\)`: each number[\s\S]*?\n- /.exec(read('llms.txt'));
    assert.ok(llms !== null, 'the llms.txt entry');
    const text = llms[0].replace(/\s+/g, ' ');
    const list = (bytes) => NAMES.filter((c) => documented(DOCS[c]) === bytes).join(' / ');
    assert.ok(text.includes('up to 16 B per entry, 32 B in ' + list(32) + ', 48 B in ' + list(48) +
        '. These figures hold once V8 has optimized the code; the first walks cost more.'), text);
});

test('no doc calls forEach allocation-free', () => {
    const files = ['LogN.js', 'LogN.d.ts', 'README.md', 'GUIDE.md', 'llms.txt'];
    for (const f of files) assert.deepEqual(badClaims(read(f)), [], f);

    // Must-fail controls: the old wording of each file, put into the live text.
    const wrap = (s) => '\n/**\n * ' + s + '\n */\n';
    for (const s of ['use forEach for the alloc-free scan.', 'use forEach for the\n * alloc-free scan.',
        'forEach: O(n) cold scan, allocation-free (pass a hoisted callback).']) {
        assert.equal(badClaims(SRC + wrap(s)).length, 1, s);
    }
    for (const s of ['| `Fenwick` forEach | 0 B/op in the loop body (pass a hoisted callback) |',
        'proves push / arena-churn /\nforEach at 0 B/op (the cascade is iterative).']) {
        assert.equal(badClaims(read('GUIDE.md') + '\n\n' + s + '\n').length, 1, s);
    }
    for (const s of ['`forEach` never allocates.', '`forEach` does not allocate.', '`forEach` is allocation free.',
        '`forEach` makes no garbage.', '`forEach` is GC-free.', '`forEach` costs 0 bytes.',
        'There is no `forEach` cost: 0 B/op.', 'Every read allocates zero bytes; the O(n) write shifts in place.',
        'Every read op allocates zero bytes after construction.', 'Zero allocation on\n * every read op.']) {
        assert.equal(badClaims(read('LogN.d.ts') + wrap(s)).length, 1, s);
    }
    // and the two passages of the pinned heaps, back in their old wording
    const heap = SRC.slice(SRC.indexOf('export class BinaryHeap {'), SRC.indexOf('export class Fenwick {'));
    const old = oldForEachDoc(heap);
    for (const { old: o, now } of PASSAGES) assert.ok(old.includes(o) && !old.includes(now) && heap.includes(now));
    assert.throws(() => documented(forEachDocs(old).BinaryHeap), assert.AssertionError);
    assert.throws(() => oldForEachDoc(heap.replace('is not guaranteed', 'is guaranteed')), RangeError);
});
