// DocTruthZeroBox.test.mjs -- DETERMINISTIC doc-truth gate: the zero-box siblings the README and
// llms.txt name are exactly the methods LogN.d.ts declares with a Float64Array parameter. The set is
// derived from the typings, not from the docs. Paths come from this file's URL, never from cwd.
// Neither the README note nor the llms.txt zero-allocation bullet may call `gcd` an exception.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PKG = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(PKG + rel, 'utf8');

// Sorted 'Class.method' names whose parameter part (up to the last ')') has ': Float64Array'.
function zeroBoxMethods(dts) {
    const src = dts.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const out = [];
    const head = /\bclass\s+(\w+)[^{]*\{/g;
    for (let m = head.exec(src); m !== null; m = head.exec(src)) {
        let depth = 1, i = head.lastIndex;
        for (; i < src.length && depth > 0; i++) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') depth--;
        }
        for (const member of src.slice(head.lastIndex, i - 1).split(';')) {
            const sig = /^\s*(?:static\s+)?(\w+)\s*(?:<[^(]*>)?(\([\s\S]*\))/.exec(member);
            if (sig !== null && /:\s*Float64Array\b/.test(sig[2])) out.push(m[1] + '.' + sig[1]);
        }
    }
    return out.sort();
}

const names = (text) => [...new Set(text.match(/\b[A-Z]\w*\.[a-z]\w*\b/g))].sort();

function zeroGcNote(md) {
    const found = md.split('\n').filter((l) => l.startsWith('**Zero-GC note (S7 / S7k).**'));
    assert.equal(found.length, 1, 'one Zero-GC note paragraph');
    return found[0];
}

function checkReadme(md, expected) {
    assert.deepEqual(names(zeroGcNote(md)), [...expected, 'WaveletTree.rebuildFrom'].sort(), 'README note names');
    assert.ok(!md.includes('Every such double-taking op'), 'the old claim is gone');
    assert.ok(!/\bgcd\b/.test(zeroGcNote(md)), 'the note does not call gcd an exception');
    const above = /<summary>Per-op allocation table[^\n]*<\/summary>([\s\S]*?)\n\| Op class \|/.exec(md);
    assert.ok(above !== null, 'allocation table found');
    assert.ok(above[1].includes('Zero-GC note'), 'the text above the table points at the note');
}

function checkLlms(txt, expected) {
    const found = [...txt.matchAll(/the only zero-box siblings are\s([\s\S]*?)\.(?=\s|$)/g)];
    assert.equal(found.length, 1, 'one llms.txt sibling sentence');
    assert.deepEqual(names(found[0][1]), expected, 'llms.txt names');
    // The whole bullet that holds the sibling sentence: from its '- ' to the next one (or a heading).
    const start = txt.lastIndexOf('\n- ', found[0].index);
    const rest = txt.slice(found[0].index);
    const end = rest.search(/\n(?:- |## )/);
    assert.ok(start !== -1 && end !== -1, 'zero-allocation bullet found');
    const bullet = txt.slice(start, found[0].index + end);
    assert.ok(!/\bgcd\b/.test(bullet), 'llms.txt does not call gcd an exception');
}

test('README names exactly the zero-box siblings of LogN.d.ts', () => {
    const expected = zeroBoxMethods(read('LogN.d.ts'));
    assert.ok(expected.length > 0, 'derived set is not empty');
    const md = read('README.md');
    checkReadme(md, expected);

    // Must-fail controls: one name removed, one invented name added.
    const note = zeroGcNote(md);
    // The third control puts the removed exception sentence back.
    const oldSentence = ' One exception to "no more": the `gcd` fold calls a small helper at each step (in ' +
        '`SegmentTree.setFrom` too; only the `query` of `SegmentTree` does not), and where V8 does not inline ' +
        'that helper it may box large values.';
    for (const broken of [note.replace('`Fenwick.searchFrom`', ''), note + ' `Treap.setFrom`',
        note + oldSentence]) {
        assert.notEqual(broken, note);
        assert.throws(() => checkReadme(md.replace(note, () => broken), expected), assert.AssertionError);
    }
});

test('llms.txt names exactly the zero-box siblings of LogN.d.ts', () => {
    const expected = zeroBoxMethods(read('LogN.d.ts'));
    const txt = read('llms.txt');
    checkLlms(txt, expected);

    // Must-fail controls, applied to the sentence only.
    const at = txt.indexOf('the only zero-box siblings are');
    const before = txt.slice(0, at), after = txt.slice(at);
    // The third control puts the removed exception sentence back, right after the sibling sentence.
    const oldSentence = ' The `gcd` fold also calls a helper at each step (in `SegmentTree.setFrom` too;\n' +
        '  only the `query` of `SegmentTree` does not), which may box large values where V8 does not inline it.';
    for (const broken of [after.replace('`Fenwick.searchFrom`', ''),
        after.replace('siblings are', 'siblings are `Treap.setFrom`,'),
        after.replace('`WaveletTree.quantileInto`.', (m) => m + oldSentence)]) {
        assert.notEqual(broken, after);
        assert.throws(() => checkLlms(before + broken, expected), assert.AssertionError);
    }

    // Parser fixture: a multi-line signature, a comment and a Float64Array return type.
    const fixture = [
        'export class A {',
        '    /** wide(src: Float64Array): void; */',
        '    wide(',
        '        src: Float64Array, // a comment; with a semicolon',
        '        i: number,',
        '    ): this;',
        '    view(i: number): Float64Array;',
        '    each(fn: (v: number) => void): this;',
        '}',
        'export class B { into(out: Float64Array, j: number): void; }',
    ].join('\n');
    assert.deepEqual(zeroBoxMethods(fixture), ['A.wide', 'B.into']);
});
