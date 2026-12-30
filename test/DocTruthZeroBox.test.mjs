// DocTruthZeroBox.test.mjs -- DETERMINISTIC doc-truth gate: the zero-box siblings the README and
// llms.txt name are exactly the methods LogN.d.ts declares with a Float64Array parameter. The set is
// derived from the typings, not from the docs. Paths come from this file's URL, never from cwd.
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
    assert.ok(zeroGcNote(md).includes('the `gcd` fold'), 'the note names the gcd exception');
    const above = /<summary>Per-op allocation table[^\n]*<\/summary>([\s\S]*?)\n\| Op class \|/.exec(md);
    assert.ok(above !== null, 'allocation table found');
    assert.ok(above[1].includes('Zero-GC note'), 'the text above the table points at the note');
}

function checkLlms(txt, expected) {
    const found = [...txt.matchAll(/the only zero-box siblings are\s([\s\S]*?)\.(?=\s|$)/g)];
    assert.equal(found.length, 1, 'one llms.txt sibling sentence');
    assert.deepEqual(names(found[0][1]), expected, 'llms.txt names');
    assert.match(txt.slice(found[0].index), /^[^\n]*\n[^\n]*The `gcd` fold/, 'llms.txt names the gcd exception');
}

test('README names exactly the zero-box siblings of LogN.d.ts', () => {
    const expected = zeroBoxMethods(read('LogN.d.ts'));
    assert.ok(expected.length > 0, 'derived set is not empty');
    const md = read('README.md');
    checkReadme(md, expected);

    // Must-fail controls: one name removed, one invented name added.
    const note = zeroGcNote(md);
    for (const broken of [note.replace('`Fenwick.searchFrom`', ''), note + ' `Treap.setFrom`',
        note.replace('the `gcd` fold', 'a fold')]) {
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
    for (const broken of [after.replace('`Fenwick.searchFrom`', ''),
        after.replace('siblings are', 'siblings are `Treap.setFrom`,'), after.replace('The `gcd` fold', 'A fold')]) {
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
