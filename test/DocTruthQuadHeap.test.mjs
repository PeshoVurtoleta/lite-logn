// DocTruthQuadHeap.test.mjs -- DETERMINISTIC doc-truth gate for the QuadHeap docs (decisions/0023-quadheap.md).
// Four rows: T1 the README QuadHeap example runs as written; T2 word counts; T3 structure and
// placement; T4 figures that must stay out (LEDGER #66 / #68). Every expected value below is a
// literal from the documentation rules, not a readback of the current files. Each row carries a
// must-fail control. Paths come from this file's URL, never from cwd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as LogN from '../LogN.js';

const PKG = fileURLToPath(new URL('../', import.meta.url));
const THIS_FILE = fileURLToPath(import.meta.url);
const read = (rel) => readFileSync(PKG + rel, 'utf8');

const countOcc = (text, needle) => (needle === '' ? 0 : text.split(needle).length - 1);
const countLines = (text, re) => text.split('\n').filter((l) => re.test(l)).length;
const nonAscii = (buf) => { let n = 0; for (let i = 0; i < buf.length; i++) if (buf[i] > 0x7f) n++; return n; };

// ---- T1 helpers: the README example contract -------------------------------------------------
function fencedJsBlocks(md) {
    const out = [];
    const lines = md.split('\n');
    let cur = null;
    for (const l of lines) {
        if (cur === null) { if (/^```js\s*$/.test(l)) cur = []; }
        else if (/^```\s*$/.test(l)) { out.push(cur); cur = null; }
        else cur.push(l);
    }
    return out;
}
function parseExpected(raw) {
    const s = raw.trim();
    if (s === 'undefined') return { v: undefined };
    try { return { v: JSON.parse(s) }; } catch (e) { /* maybe a trailing remark */ }
    const m = /^(.*?)\s+\(.*\)$/.exec(s);
    if (m === null) throw new Error('unparseable // -> value: ' + s);
    if (m[1] === 'undefined') return { v: undefined };
    return { v: JSON.parse(m[1]) };
}
// Runs a block (array of lines) against the live library; returns the number of checked lines.
function runBlock(lines) {
    const importLines = lines.filter((l) => /^import\s/.test(l));
    assert.ok(importLines.length >= 1, 'block has an import line');
    assert.match(lines[0], /^import\s.*\bQuadHeap\b.*from\s+'@zakkster\/lite-logn';?\s*$/, 'first line imports QuadHeap from the package');
    const expected = [];
    const body = [];
    for (const l of lines) {
        if (/^import\s/.test(l)) continue;
        const m = /^(.+?);\s+\/\/ -> (.*)$/.exec(l);
        if (m === null) { assert.ok(!l.includes('// ->'), 'a // -> line outside the checked form: ' + l); body.push(l); continue; }
        assert.ok(!/^\s*(const|let)\s/.test(m[1]), 'no // -> on a const / let line: ' + l);
        expected.push(parseExpected(m[2]).v);
        body.push('__chk(' + (expected.length - 1) + ', (' + m[1] + '));');
    }
    let idx = 0;
    const chk = (i, actual) => { idx++; assert.deepStrictEqual(actual, expected[i], 'checked line ' + i); };
    const fn = new Function('BinaryHeap', 'QuadHeap', '__chk', body.join('\n'));
    fn(LogN.BinaryHeap, LogN.QuadHeap, chk);
    assert.equal(idx, expected.length, 'every checked line executed');
    return expected.length;
}

// ---- T3 helper: placement of QuadHeap lines in README ----------------------------------------
// Returns the list of README lines (1-based "n: text") that contain QuadHeap outside an allowed region.
function placementViolations(md) {
    const lines = md.split('\n');
    let h2 = '', h3 = '', fence = false, inNumbers = false, dsn = 0;
    const bad = [];
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (/^```/.test(l)) fence = !fence;
        if (!fence && /^## /.test(l)) { h2 = l; h3 = ''; inNumbers = false; }
        else if (!fence && /^### /.test(l)) { h3 = l; inNumbers = false; }
        if (!l.includes('QuadHeap')) {
            if (l.trim() === '') inNumbers = false;
            continue;
        }
        if (h2 === '## Benchmarks' && h3 === '' && l.startsWith('Numbers below')) inNumbers = true;
        let ok = false;
        if (h3 === '### BinaryHeap') ok = true;                                          // (i)
        else if (l.startsWith('| **BinaryHeap** |')) ok = true;                           // (ii)
        else if (h2 === '## The O(log n) Witness') ok = true;                             // (iii)
        else if (h2 === '## Benchmarks' && h3 === '' && inNumbers) ok = true;             // (iv) intro
        else if (h2 === '## Benchmarks' && (h3.startsWith('### D1') || h3.startsWith('### Beyond the gated window') || h3.startsWith('### D6'))) ok = true;
        else if (h2 === '## Zero-GC design notes' && l.startsWith('| `BinaryHeap`')) { ok = true; dsn++; } // (v)
        if (!ok) bad.push((i + 1) + ': ' + l);
    }
    bad.dsn = dsn;
    return bad;
}

// ======================================================================================
test('T1 README QuadHeap example runs as written', () => {
    const md = read('README.md');
    const blocks = fencedJsBlocks(md).filter((b) => b.join('\n').includes('new QuadHeap('));
    assert.equal(blocks.length, 1, 'exactly one fenced js block contains new QuadHeap(');
    const block = blocks[0];
    assert.ok(!/arity/.test(block.join('\n')), 'the block does not contain the word arity');
    const checked = runBlock(block);
    assert.ok(checked >= 4, 'at least 4 checked lines, got ' + checked);
    // control: ONE // -> value flipped must make the same checker throw.
    const at = block.findIndex((l) => /;\s+\/\/ -> /.test(l));
    assert.ok(at >= 0);
    const flipped = block.slice();
    flipped[at] = flipped[at].replace(/(;\s+\/\/ -> ).*$/, '$1"__flipped__"');
    assert.throws(() => runBlock(flipped), /checked line|Expected values/);
});

// ======================================================================================
test('T2 word counts', () => {
    // control: the counters count (fixture with known matches; "parity" holds the substring "arity").
    const fx = 'parity\narity here\nno arity, arity\nvariety\nDaryHeap DaryHeap';
    assert.equal(countOcc(fx, 'arity'), 4);           // parity, arity, arity, arity
    assert.equal(countLines(fx, /\barity\b/), 2);     // lines 2 and 3 only: \b keeps "parity" out
    assert.equal(countOcc(fx, 'DaryHeap'), 2);
    assert.equal(countLines('a\nb', /\barity\b/), 0);

    const f = {};
    for (const n of ['README.md', 'llms.txt', 'CHANGELOG.md', 'GUIDE.md', 'LogN.d.ts']) f[n] = read(n);
    for (const n of Object.keys(f)) assert.equal(countOcc(f[n], 'DaryHeap'), 0, 'DaryHeap in ' + n);
    assert.equal(countLines(f['README.md'], /\barity\b/), 2, 'arity lines README.md');
    assert.equal(countLines(f['llms.txt'], /\barity\b/), 1, 'arity lines llms.txt');
    assert.equal(countLines(f['GUIDE.md'], /\barity\b/), 0, 'arity lines GUIDE.md');
    assert.equal(countLines(f['CHANGELOG.md'], /\barity\b/), 4, 'arity lines CHANGELOG.md');
    for (const n of ['README.md', 'llms.txt', 'GUIDE.md']) {
        for (const w of ['twenty-five', '25 gated', '24 gated']) assert.equal(countOcc(f[n], w), 0, w + ' in ' + n);
    }
    assert.equal(countOcc(f['README.md'], 'twenty-seven'), 3, 'twenty-seven in README.md');
    assert.equal(countOcc(f['README.md'], 'As of v1.7.0 the witness gates twenty-seven'), 1);
});

// ======================================================================================
test('T3 structure and placement', () => {
    const md = read('README.md');
    const llms = read('llms.txt');
    const guide = read('GUIDE.md');
    const chlog = read('CHANGELOG.md');
    assert.equal(countLines(md, /twenty members/), 0, 'twenty members lines README.md');
    assert.equal(countLines(guide, /twenty members/), 0, 'twenty members lines GUIDE.md');
    assert.equal(countLines(md, /twenty-one members/), 4, 'twenty-one members lines README.md');
    assert.equal(countLines(guide, /twenty-one members/), 2, 'twenty-one members lines GUIDE.md');

    const heads = md.split('\n').reduce((a, l) => { if (/^```/.test(l)) a.fence = !a.fence; else if (!a.fence && /^#{1,3} /.test(l)) a.list.push(l); return a; }, { fence: false, list: [] }).list;
    assert.equal(heads.filter((l) => /^## /.test(l)).length, 13, '## headings');
    assert.equal(heads.filter((l) => /^### /.test(l)).length, 29, '### headings');
    assert.deepEqual(heads, HEADINGS_EXPECTED, 'README heading list is the pinned one');
    // control: the list without BPlusTree fails.
    assert.throws(() => assert.deepEqual(heads, HEADINGS_EXPECTED.filter((l) => l !== '### BPlusTree')));
    assert.equal(countOcc(md, '### QuadHeap'), 0);

    assert.equal(countOcc(md, 'log_4 n'), 1, 'log_4 n in README.md');
    assert.equal(countOcc(llms, 'log_4 n'), 1, 'log_4 n in llms.txt');
    for (const [n, t] of [['README.md', md], ['llms.txt', llms], ['GUIDE.md', guide], ['CHANGELOG.md', chlog]]) {
        assert.equal(countOcc(t, 'log_d'), 0, 'log_d in ' + n);
        assert.equal(countOcc(t, 'O(log_4'), 0, 'O(log_4 in ' + n);
    }

    for (const rel of ['README.md', 'llms.txt', 'GUIDE.md', 'CHANGELOG.md', 'ROADMAP.md', 'RESEARCH.md', 'LEDGER.md', 'decisions/0023-quadheap.md']) {
        assert.equal(nonAscii(readFileSync(PKG + rel)), 0, 'non-ASCII bytes in ' + rel);
    }
    assert.equal(nonAscii(readFileSync(THIS_FILE)), 0, 'non-ASCII bytes in this test file');

    // placement
    const bad = placementViolations(md);
    assert.deepEqual(Array.from(bad), [], 'QuadHeap outside the allowed README regions');
    assert.equal(bad.dsn, 2, 'QuadHeap lines under Zero-GC design notes');
    // control: one extra TOC line must be caught.
    const lines = md.split('\n');
    const toc = lines.indexOf('## Table of contents');
    assert.ok(toc >= 0, 'TOC heading present');
    lines.splice(toc + 1, 0, '- [QuadHeap](#quadheap)');
    assert.ok(placementViolations(lines.join('\n')).length >= 1, 'placement checker must flag a TOC entry');
});

// ======================================================================================
test('T4 figures that must stay out', () => {
    const RE66 = /24-35%|28-44%|3-28%|9\.7%|3,228/;
    const RE_RI3 = /RI3-ARR|1\.038135|1\.003231|1\.010818|0\.996167|0\.993500|1\.001411|0\.994873|1\.006486/;
    // controls: the regexes bite a fixture, and the files where those numbers live.
    assert.ok(RE66.test('a 3,228 b') && RE_RI3.test('x 1.038135 y'));
    assert.ok(RE66.test(read('LEDGER.md')), 'LEDGER.md holds the #66 figures');
    assert.ok(RE_RI3.test(read('decisions/0023-quadheap.md')), 'ADR 0023 holds the RI3-ARR figures');
    for (const n of ['README.md', 'llms.txt', 'CHANGELOG.md', 'GUIDE.md']) {
        const t = read(n);
        assert.ok(!RE66.test(t), 'LEDGER #66 figure in ' + n + ': ' + (RE66.exec(t) || [''])[0]);
        assert.ok(!RE_RI3.test(t), 'RI3-ARR figure in ' + n + ': ' + (RE_RI3.exec(t) || [''])[0]);
    }
});

// README headings (## / ### / #, outside fences): those of HEAD 9343416 plus "### BPlusTree".
const HEADINGS_EXPECTED = [
    "# @zakkster/lite-logn",
    "## The O(log n) toolkit the ecosystem was missing",
    "## Table of contents",
    "## Why this exists",
    "## What you get",
    "## The roster",
    "## The O(log n) Witness",
    "## Benchmarks",
    "### D1 -- the O(log n) Witness fit (per gated op-row)",
    "### Beyond the gated window (disclosed, not gated)",
    "### D3 -- memory (bytes / live vs a theoretical floor)",
    "### D5 -- bundle size + tree-shaking (esbuild min + gzip)",
    "### D6 -- GC pressure (the 0 B/op gate as a curve, per op-row)",
    "### The other dimensions",
    "### Disclosures (floating-point + worst-case honesty)",
    "## API reference",
    "### Constants",
    "### BinaryHeap",
    "### Fenwick",
    "### SegmentTree",
    "### SkipList",
    "### Treap",
    "### Scapegoat",
    "### MinMaxHeap",
    "### SplayTree",
    "### BinomialHeap",
    "### PairingHeap",
    "### FibonacciHeap",
    "### Fenwick2D",
    "### SegmentTree2D",
    "### SortedArray",
    "### PersistentSegTree",
    "### MergeSortTree",
    "### WaveletTree",
    "### CartesianTree",
    "### LinkCutTree",
    "### EulerTourTree",
    "### BPlusTree",
    "## Zero-GC design notes",
    "## Testing",
    "## What this is not",
    "## Ecosystem",
    "## License"
];
