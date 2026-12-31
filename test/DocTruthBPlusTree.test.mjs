// DocTruthBPlusTree.test.mjs -- DETERMINISTIC doc-truth gate for the BPlusTree docs (decisions/0024-bplustree.md).
// Every expected value below is a literal from the documentation rules (assertions A-D1, A-D2,
// A-D4 to A-D8), not a readback of the current docs. Each row carries a must-fail control. A row
// marked "regression pin" already holds on the code before the docs change. Paths come from this
// file's URL, never from cwd. README headings (A-D3) are pinned in DocTruthQuadHeap.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as LogN from '../LogN.js';
import { OP_ROWS, OP_CLASS, OLOGN_WORST, cells } from '../benchmark/Matrix.mjs';

const PKG = fileURLToPath(new URL('../', import.meta.url));
const THIS_FILE = fileURLToPath(import.meta.url);
const read = (rel) => readFileSync(PKG + rel, 'utf8');
const countLines = (text, re) => text.split('\n').filter((l) => re.test(l)).length;
const countAll = (text, re) => (text.match(new RegExp(re.source, re.flags.replace('g', '') + 'g')) || []).length;
// one line of prose: newlines and comment leaders collapsed, so a phrase split by a wrap still hits.
const flat = (text) => text.replace(/\n[ \t]*(?:\*(?!\*)|\/\/)?[ \t]*/g, ' ').replace(/[ \t]+/g, ' ');

// The 21 members (QuadHeap is a preset of BinaryHeap, not a member of its own).
const MEMBERS = ['BinaryHeap', 'Fenwick', 'SegmentTree', 'SkipList', 'Treap', 'Scapegoat', 'MinMaxHeap',
    'SplayTree', 'BinomialHeap', 'PairingHeap', 'FibonacciHeap', 'Fenwick2D', 'SegmentTree2D', 'SortedArray',
    'PersistentSegTree', 'MergeSortTree', 'WaveletTree', 'CartesianTree', 'LinkCutTree', 'EulerTourTree',
    'BPlusTree'];

// ---- section helpers -------------------------------------------------------------------------
// Lines of the section that starts at the first heading matching `re`, up to the next heading of
// the same or a higher level. Fences are respected.
function section(md, re) {
    const out = [];
    let level = 0, fence = false;
    for (const l of md.split('\n')) {
        if (/^```/.test(l)) fence = !fence;
        const h = fence ? null : /^(#{1,6}) /.exec(l);
        if (level === 0) { if (h !== null && re.test(l)) { level = h[1].length; out.push(l); } continue; }
        if (h !== null && h[1].length <= level) break;
        out.push(l);
    }
    return out;
}
const must = (lines, what) => { assert.ok(lines.length > 0, 'missing section: ' + what); return lines; };

// ======================================================================================
// counts the docs must state, checked against the code (regression pins).
test('code counts: 21 members plus the preset, 27 witness rows, 168 bench cells', () => {
    const classes = Object.keys(LogN).filter((k) => typeof LogN[k] === 'function' && k !== 'QuadHeap');
    assert.deepEqual(classes.sort(), [...MEMBERS].sort());
    assert.equal(OP_ROWS.length, 27);
    assert.equal(cells().length, 168);
    // control: a list with one name dropped is not equal.
    assert.notDeepEqual(classes, MEMBERS.slice(1).sort());
});

// ======================================================================================
// A-D1
const sameSet = (got, what) => assert.deepEqual([...got].sort(), [...MEMBERS].sort(), what);
const rosterNames = (md) => section(md, /^## The roster$/).map((l) => /^\| \*\*(\w+)\*\*/.exec(l))
    .filter(Boolean).map((m) => m[1]).filter((n) => n !== 'QuadHeap');
const apiNames = (md) => section(md, /^## API reference$/).map((l) => /^### (\w+)$/.exec(l))
    .filter(Boolean).map((m) => m[1]).filter((n) => n !== 'Constants' && n !== 'QuadHeap');
const pickerNames = (guide) => section(guide, /^## Picker table$/).filter((l) => l.startsWith('| '))
    .map((l) => /^([A-Z]\w+)/.exec((l.split(' | ')[1] || '').replace(/[*`]/g, '')))
    .filter(Boolean).map((m) => m[1]).filter((n) => n !== 'Member' && n !== 'QuadHeap');
const headerRoster = (src) => [...src.slice(0, src.indexOf('*/')).matchAll(/^ \*   (\d+)\.\s+(\w+)/gm)]
    .map((m) => [Number(m[1]), m[2]]);
// list items of the description: "Name (" or "Name/BIT (" after ": " or "), " or ", and ".
const descNames = (d) => [...d.matchAll(/(?:: |\), (?:and )*)([A-Z]\w+)(?:\/BIT)? \(/g)].map((m) => m[1])
    .filter((n) => n !== 'QuadHeap');

test('A-D1 README roster table lists the 21 members', () => {
    sameSet(rosterNames(read('README.md')), 'README roster');
});
test('A-D1 README API headings are the 21 members', () => {
    sameSet(apiNames(read('README.md')), 'README API headings');
});
test('A-D1 LogN.js header numbers the 21 members 1 to 21 (regression pin)', () => {
    const r = headerRoster(read('LogN.js'));
    assert.deepEqual(r.map((x) => x[0]), MEMBERS.map((_, i) => i + 1));
    sameSet(r.map((x) => x[1]), 'LogN.js header');
});
test('A-D1 GUIDE picker table has the 21 members', () => {
    sameSet(pickerNames(read('GUIDE.md')), 'GUIDE picker');
});
test('A-D1 package.json description names the 21 members', () => {
    sameSet(descNames(JSON.parse(read('package.json')).description), 'description');
});
test('A-D1 control: a dropped name and an invented name both fail', () => {
    const fx = (names) => 'family: ' + names.map((n) => n + ' (x)').join(', ');
    sameSet(descNames(fx(MEMBERS)), 'fixture');
    assert.throws(() => sameSet(descNames(fx(MEMBERS.slice(0, 20))), 'dropped'), /dropped/);
    assert.throws(() => sameSet(descNames(fx([...MEMBERS, 'RadixTree'])), 'invented'), /invented/);
    const table = '## The roster\n' + MEMBERS.map((n) => '| **' + n + '** | x |').join('\n');
    sameSet(rosterNames(table), 'table fixture');
    assert.throws(() => sameSet(rosterNames(table + '\n| **RadixTree** | x |'), 'invented row'), /invented row/);
});

// ======================================================================================
// A-D2
const STALE = [/\b(twenty|20) (shipped |independent )?members\b/i, /\ball twenty\b(?!-)/i, /\bof the 20\b/,
    /\btwenty-first member\b/i, /\btwenty-six\b/i, /\b160 cells\b/];
const staleHits = (text) => STALE.filter((re) => re.test(flat(text))).map(String);
const currentFiles = () => ['README.md', 'GUIDE.md', 'llms.txt', 'LogN.js', 'package.json',
    ...readdirSync(PKG + 'demo').map((f) => 'demo/' + f)];

test('A-D2 no current file states an old count', () => {
    const bad = [];
    for (const rel of currentFiles()) for (const h of staleHits(read(rel))) bad.push(rel + ' ' + h);
    assert.deepEqual(bad, []);
});
test('A-D2 README and GUIDE state the new counts', () => {
    const md = read('README.md');
    assert.equal(countLines(md, /twenty-one members/i), 4, 'twenty-one members lines README.md');
    assert.equal(countAll(md, /twenty-seven/i), 3, 'twenty-seven in README.md');
    assert.equal(countAll(md, /\b168 cells\b/), 1, '168 cells in README.md');
    assert.equal(countLines(read('GUIDE.md'), /twenty-one members/i), 2, 'twenty-one members lines GUIDE.md');
});
test('A-D2 control: old phrasings hit, new ones do not', () => {
    for (const s of ['all twenty members', 'v1.5.0 ships twenty members', '16 of the 20 shipped\n// members',
        'not a twenty-first member', 'gates twenty-six ops', '160 cells', '20 independent members']) {
        assert.ok(staleHits(s).length >= 1, 'should hit: ' + s);
    }
    for (const s of ['all twenty-one members', 'twenty-seven ops', '168 cells', '16 of the 21 members']) {
        assert.deepEqual(staleHits(s), [], 'should not hit: ' + s);
    }
});

// ======================================================================================
// A-D4
function fencedJsBlocks(md) {
    const out = [];
    let cur = null;
    for (const l of md.split('\n')) {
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
// Runs a block against the live library; returns the checked lines as [expression, expected].
function runBlock(lines) {
    assert.match(lines[0], /^import\s.*\bBPlusTree\b.*from\s+'@zakkster\/lite-logn';?\s*$/, 'first line imports BPlusTree from the package');
    const checks = [];
    const body = [];
    for (const l of lines) {
        if (/^import\s/.test(l)) continue;
        const m = /^(.+?);\s+\/\/ -> (.*)$/.exec(l);
        if (m === null) { assert.ok(!l.includes('// ->'), 'a // -> line outside the checked form: ' + l); body.push(l); continue; }
        assert.ok(!/^\s*(const|let)\s/.test(m[1]), 'no // -> on a const / let line: ' + l);
        checks.push([m[1].trim(), parseExpected(m[2]).v]);
        body.push('__chk(' + (checks.length - 1) + ', (' + m[1] + '));');
    }
    let ran = 0;
    const chk = (i, actual) => { ran++; assert.deepStrictEqual(actual, checks[i][1], 'checked line ' + i); };
    new Function('BPlusTree', '__chk', body.join('\n'))(LogN.BPlusTree, chk);
    assert.equal(ran, checks.length, 'every checked line executed');
    return checks;
}
// The six required answers after set(50,500), set(20,200), set(80,800). rank is the count of
// keys below the argument and select is 0-based: of {20,50,80}, rank(50) = 1, select(0) = 20.
const REQUIRED = [
    [/^\w+\.get\(20\)$/, 200], [/^\w+\.rank\(50\)$/, 1], [/^\w+\.select\(0\)$/, 20],
    [/^\w+\.successor\(20\)$/, 50], [/^\w+\.predecessor\(50\)$/, 20],
    [/^\[\.\.\.\w+\.rangeIter\(20, ?80\)\]$/, [20, 50, 80]],
];
function checkExample(block) {
    const src = block.join('\n');
    for (const [k, v] of [[50, 500], [20, 200], [80, 800]]) {
        assert.match(src, new RegExp('\\bset\\(' + k + ', ?' + v + '\\)'), 'set(' + k + ',' + v + ')');
    }
    const checks = runBlock(block);
    assert.ok(checks.length >= 6, 'at least 6 checked lines, got ' + checks.length);
    for (const [re, v] of REQUIRED) {
        const hit = checks.find((c) => re.test(c[0]));
        assert.ok(hit, 'no checked line matches ' + re);
        assert.deepStrictEqual(hit[1], v, hit[0]);
    }
}
const FIXTURE = ["import { BPlusTree } from '@zakkster/lite-logn';", 'const t = new BPlusTree(16);',
    't.set(50, 500);', 't.set(20, 200);', 't.set(80, 800);', 't.get(20); // -> 200', 't.rank(50); // -> 1',
    't.select(0); // -> 20', 't.successor(20); // -> 50', 't.predecessor(50); // -> 20',
    '[...t.rangeIter(20, 80)]; // -> [20, 50, 80]'];

test('A-D4 README BPlusTree example runs as written', () => {
    const blocks = fencedJsBlocks(read('README.md')).filter((b) => b.join('\n').includes('new BPlusTree('));
    assert.equal(blocks.length, 1, 'exactly one fenced js block contains new BPlusTree(');
    checkExample(blocks[0]);
});
test('A-D4 control: the fixture passes on the class, one flipped value throws (regression pin)', () => {
    checkExample(FIXTURE);
    const flipped = FIXTURE.slice();
    flipped[5] = 't.get(20); // -> 201';
    assert.throws(() => checkExample(flipped), /checked line|Expected values/);
});

// ======================================================================================
// A-D5. Bytes per leaf row 16*8 + 16*8 + 1 + 4 + 4 = 265, per node row 16*8 + 16*4 + 16*4 + 1 = 257,
// path and door scratch 8*4 + 8 + 2*8 = 56. At capacity 65,536: 8193 leaves, 1171 nodes.
const bytes = (cap) => Object.values(new LogN.BPlusTree(cap)).filter((v) => ArrayBuffer.isView(v))
    .reduce((a, v) => a + v.byteLength, 0);

test('A-D5 typed-array bytes of the class (regression pin)', () => {
    assert.equal(bytes(65536), 8193 * 265 + 1171 * 257 + 56);
    assert.equal(bytes(65536), 2472148);
    assert.equal(bytes(259), 10351);
    assert.equal(bytes(253), 10086);
    assert.equal(bytes(252), 10086);
    assert.ok(10086 / 253 <= 40 && 10086 / 252 > 40, 'the 40 B limit cannot start below 253');
    // control: the older leaf formula (one leaf fewer) is refused.
    assert.notEqual(bytes(65536), 2471883);
});
test('A-D5 README D3 row reads 2,472,148 / 37.7 / 16 / 2.36', () => {
    const rows = section(read('README.md'), /^### D3 /).filter((l) => /^\| `?BPlusTree`? \|/.test(l));
    assert.equal(rows.length, 1, 'one BPlusTree row in D3');
    assert.deepEqual(rows[0].split('|').slice(2, 6).map((c) => c.trim()), ['2,472,148', '37.7', '16', '2.36']);
});

// ======================================================================================
// A-D6
const OUT = [/0\.19 to 0\.43/, /0\.74 to 0\.92/, /0\.82 to 0\.92/, /1\.57 to 3\.49/, /7 to 9 times/, /6,249/,
    /11,110/, /2,949 B/, /sorted-btree/, /\bBPc\b|\bU[DE]\b/, /d3001c84/, /330856aa/, /@@/, /TBD/];

test('A-D6 no research figure, build name or placeholder in the shipped docs (regression pin)', () => {
    const bad = [];
    for (const rel of ['README.md', 'llms.txt', 'GUIDE.md', 'CHANGELOG.md', 'package.json']) {
        const t = read(rel);
        for (const re of OUT) { const m = re.exec(t); if (m !== null) bad.push(rel + ': ' + m[0]); }
    }
    assert.deepEqual(bad, []);
});
test('A-D6 control: the figure patterns hit ADR 0024 or RESEARCH.md', () => {
    const src = read('decisions/0024-bplustree.md') + read('RESEARCH.md');
    // "@@" and "TBD" are placeholders, not figures: their control is a fixture.
    for (const re of OUT.slice(0, -2)) assert.ok(re.test(src), 'no source line for ' + re);
    assert.ok(OUT[OUT.length - 2].test('- @@C2') && OUT[OUT.length - 1].test('load TBD'));
});

// ======================================================================================
// A-D7
const OPS = ['get', 'has', 'set', 'delete', 'rank', 'select', 'successor', 'predecessor'];
function apiRow(lines, op) {
    const rows = lines.filter((l) => l.startsWith('| ') && (l.split('|')[1] || '').includes('`' + op + '`'));
    assert.equal(rows.length, 1, 'one BPlusTree API row for ' + op);
    return rows[0];
}
test('A-D7 README BPlusTree API rows state the bounds', () => {
    const s = must(section(read('README.md'), /^### BPlusTree$/), 'README ### BPlusTree');
    for (const op of OPS) assert.match(apiRow(s, op), /worst-case O\(log n\)/i, op);
    for (const [op, bound] of [['clear', 'O(1)'], ['forEach', 'O(n)'], ['rangeIter', 'O(log n + k)']]) {
        assert.ok(apiRow(s, op).includes(bound), op + ' row says ' + bound);
    }
});
const allThree = (table) => ['SkipList', 'Treap', 'Scapegoat', 'SplayTree', 'SortedArray', 'BPlusTree']
    .filter((c) => ['get', 'set', 'delete'].every((o) => table[c + '.' + o] === OLOGN_WORST));
test('A-D7 only BPlusTree has get, set and delete all worst-case (regression pin)', () => {
    assert.equal(OLOGN_WORST, 'O(log n) worst-case');
    assert.deepEqual(allThree(OP_CLASS), ['BPlusTree']);
    // control
    assert.deepEqual(allThree({ ...OP_CLASS, 'BPlusTree.set': 'O(log n) amortized' }), []);
});
const SHIPS = /than any lite-logn member ships/;
test('A-D7 GUIDE no longer says "than any lite-logn member ships"', () => {
    assert.ok(SHIPS.test(flat('a tree\nthan any lite-logn member\nships.')), 'control');
    assert.ok(!SHIPS.test(flat(read('GUIDE.md'))));
});

// ======================================================================================
// A-D8
const BANNED = /pause|spike|tail latency|jitter|garbage[- ]free|free of garbage|fastest/i;
const SPEED = /\bfaster\b|\bslower\b/i;
const qualified = (p) => /REPORTED/.test(p) && /\b20\d\d-\d\d-\d\d\b/.test(p) && /Node v/.test(p) && /load1/.test(p);
const paragraphs = (lines) => lines.join('\n').split(/\n[ \t]*\n/);
// The text about BPlusTree in one file: its own section (if any) plus every paragraph that names
// it. words(): banned words found in that text. speed(): speed words outside a qualified paragraph.
function about(md) {
    const sec = section(md, /^#{2,3} BPlusTree\b/);
    const secText = sec.join('\n');
    const rest = secText === '' ? md : md.split(secText).join('\n');
    return {
        lines: [...sec, ...rest.split('\n').filter((l) => l.includes('BPlusTree'))],
        paras: [...paragraphs(sec), ...paragraphs(rest.split('\n')).filter((p) => p.includes('BPlusTree'))
            .map((p) => p.split('\n').filter((l) => !/^\s*[|-] /.test(l) || l.includes('BPlusTree')).join('\n'))],
    };
}
const words = (lines) => lines.filter((l) => BANNED.test(l));
const unqualified = (paras, readme) => paras.filter((p) => SPEED.test(p) && !(readme && qualified(p)));
const unreleased = (ch) => ch.split(/^## \[Unreleased\]$/m)[1].split(/^## \[/m)[0];
const release170 = (ch) => ch.split(/^## \[1\.7\.0\] - .*$/m)[1].split(/^## \[/m)[0];

test('A-D8 no banned word or unqualified speed word about BPlusTree', () => {
    const bad = [];
    const docs = [['README.md', read('README.md')], ['GUIDE.md', read('GUIDE.md')], ['llms.txt', read('llms.txt')],
        ['CHANGELOG.md [Unreleased]', unreleased(read('CHANGELOG.md'))],
        ['CHANGELOG.md [1.7.0]', release170(read('CHANGELOG.md'))]];
    assert.ok(docs[4][1].includes('BPlusTree'), 'the [1.7.0] section names BPlusTree');
    for (const [n, t] of docs) {
        const a = about(t);
        for (const l of words(a.lines)) bad.push(n + ' banned: ' + l.slice(0, 120));
        for (const p of unqualified(a.paras, n === 'README.md')) bad.push(n + ' speed: ' + p.slice(0, 120));
    }
    must(section(docs[0][1], /^### BPlusTree$/), 'README ### BPlusTree');
    assert.deepEqual(bad, []);
});
test('A-D8 control: one fixture per word', () => {
    for (const w of ['pause', 'spike', 'tail latency', 'jitter', 'garbage-free', 'garbage free', 'free of garbage', 'fastest']) {
        assert.equal(words(about('BPlusTree has no ' + w + '.').lines).length, 1, w);
    }
    for (const w of ['faster', 'slower']) {
        const p = 'BPlusTree is ' + w + '.';
        assert.equal(unqualified(about(p).paras, true).length, 1, w);
        const q = p + ' REPORTED, 2026-12-31, Node v26, load1 1.0.';
        assert.equal(unqualified(about(q).paras, true).length, 0, w + ' qualified');
        assert.equal(unqualified(about(q).paras, false).length, 1, w + ' outside README');
    }
});
const forEachRows = (md) => md.split('\n').filter((l) => /^\| `BPlusTree`/.test(l) && /forEach/.test(l.split('|')[1]));
test('A-D8 the BPlusTree forEach allocation row claims no 0 B/op (regression pin)', () => {
    const rows = forEachRows(read('README.md'));
    assert.equal(rows.length, 1);
    assert.ok(!rows[0].includes('0 B/op'));
    // control
    assert.ok(forEachRows('| `BPlusTree` get / forEach | 0 B/op |')[0].includes('0 B/op'));
});

// LEDGER #78 against the EXEMPT table of the gate: 24 doors, 6 of them BPlusTree (set 2, delete 2,
// has 1, rank 1). The entry's bullet(s) that name BPlusTree must name exactly those methods.
function exemptKeys() {
    const src = read('test/RejectedOpSnapshot.test.mjs');
    const body = /^const EXEMPT = \{\n([\s\S]*?)^\};/m.exec(src)[1];
    return [...body.matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1]);
}
const ledger78 = () => /^78\. [\s\S]*?(?=^\d+\. |^---|^## )/m.exec(read('LEDGER.md'))[0];
function doorsOf(entry) {
    const bullets = entry.split(/^(?= {4}- )/m).filter((b) => b.startsWith('    - '))
        .map((b) => b.split(/^ {4}(?![ -])/m)[0]).filter((b) => b.includes('BPlusTree'));
    const found = new Set();
    for (const b of bullets) {
        for (const m of b.matchAll(/`(?:BPlusTree\.)?(get|set|delete|has|rank|select|successor|predecessor|rangeIter|forEach|clear)`/g)) found.add(m[1]);
    }
    return [...found].sort();
}
const DOORS = ['delete', 'has', 'rank', 'set'];
test('A-D8 the EXEMPT table has 24 doors, 6 of BPlusTree (regression pin)', () => {
    const keys = exemptKeys();
    assert.equal(keys.length, 24);
    const bp = keys.filter((k) => k.startsWith('BPlusTree.'));
    assert.equal(bp.length, 6);
    assert.deepEqual([...new Set(bp.map((k) => k.slice(10, k.indexOf('#'))))].sort(), DOORS);
});
test('A-D8 LEDGER #78 names the BPlusTree doors and the new total', () => {
    const e = ledger78();
    assert.match(e, /whole\s+list,\s+24\s+doors/);
    assert.deepEqual(doorsOf(e), DOORS);
});
test('A-D8 control: one door dropped', () => {
    const fx = '    - `BPlusTree.set` and `delete`, `has`, `rank`: scratch.\n';
    assert.deepEqual(doorsOf(fx), DOORS);
    assert.notDeepEqual(doorsOf(fx.replace(', `rank`', '')), DOORS);
});

// ======================================================================================
// the rising-fill loss stands beside the wins (7.0 and 8.5 times, the release-gate run).
const lossStated = (paras) => paras.some((p) => /REPORTED/.test(p) && /SplayTree is 7\.0 times \(100,000 keys\) and 8\.5 times \(1,000,000 keys\) faster than BPlusTree/.test(flat(p)));
test('README ### BPlusTree names the rising-fill result, SplayTree 7.0 and 8.5, marked REPORTED', () => {
    assert.ok(lossStated(['REPORTED: SplayTree is 7.0 times (100,000 keys) and 8.5 times (1,000,000 keys) faster than BPlusTree']), 'control');
    assert.ok(!lossStated(['REPORTED: BPlusTree wins', 'SplayTree is 7.0 times (100,000 keys) and 8.5 times (1,000,000 keys) faster than BPlusTree']), 'control');
    assert.ok(!lossStated(['REPORTED: SplayTree is 7.0 times (100,000 keys) and 8.5 times (1,000,000 keys) slower than BPlusTree']), 'control');
    const s = must(section(read('README.md'), /^### BPlusTree$/), 'README ### BPlusTree');
    assert.ok(lossStated(paragraphs(s)));
});

// ======================================================================================
// one splay of a chain does not make it shallow: no doc may advise splaying one key before a walk.
const ONE_SPLAY = /\bsplay(?:ing)? (?:just )?(?:any|a|one|a single|one single) key\b/i;
test('no doc advises splaying one key before a full walk', () => {
    // control: the three phrasings of the docs before this change, with their line wraps.
    for (const s of ['(a splay tree only self-balances through access -- splay any key, or insert in mixed order, to keep it shallow before a full walk)',
        'A splay tree self-balances only through access -- splay a key (or insert in mixed\n  order) before a big walk',
        '  with no intervening access (splay a key, or insert in mixed order, to keep it shallow before a\n  full walk).']) {
        assert.ok(ONE_SPLAY.test(flat(s)), 'should hit: ' + s);
    }
    const bad = ['README.md', 'GUIDE.md', 'llms.txt'].filter((n) => ONE_SPLAY.test(flat(read(n))));
    assert.deepEqual(bad, []);
});

// ======================================================================================
// README D1: the BPlusTree.get row carries the band test/witness.mjs gates.
function witnessBand() {
    const src = read('test/witness.mjs');
    return ['LO', 'HI'].map((e) => Number(new RegExp('^export const BPLUSTREE_GET_SLOPE_' + e + ' = ([0-9.]+);', 'm').exec(src)[1]));
}
test('witness band of BPlusTree.get is [2.09, 4.87] (regression pin)', () => {
    assert.deepEqual(witnessBand(), [2.09, 4.87]);
});
test('README D1 has the BPlusTree.get row with that band', () => {
    const rows = section(read('README.md'), /^### D1 /).filter((l) => l.startsWith('| `BPlusTree.get` |'));
    assert.equal(rows.length, 1, 'one BPlusTree.get row in D1');
    const [lo, hi] = witnessBand();
    assert.ok(rows[0].includes('[' + lo.toFixed(2) + ', ' + hi.toFixed(2) + ']'), rows[0]);
});

test('this file is ASCII', () => {
    assert.equal(readFileSync(THIS_FILE).filter((b) => b > 0x7f).length, 0);
});
