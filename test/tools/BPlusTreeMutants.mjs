/**
 * @zakkster/lite-logn -- the planted faults of BPlusTree (ADR 0024), one source change each.
 *
 * MUTANTS: { name, check, edits: [[find, put], ..] }. `check` is the one check of BPlusTreeStructure.mjs or
 * BPlusTreeSurface.mjs that has to report the fault. buildMutant(source, name) takes the text of LogN.js and
 * returns the text with that fault. Every `find` must occur EXACTLY ONCE in the code of the BPlusTree class,
 * else it throws: a changed class makes the list red instead of testing nothing. Comments are blanked before
 * the search, so a JSDoc edit neither breaks nor doubles a match. Two faults are listed for two checks:
 * reads-first-ptr and reads-first-link are first-ptr and first-link, found by READS.
 * test/BPlusTreeMutants.test.mjs runs the whole list; other gates import single mutants by name.
 */
const VERSION_UP = 'this._version = (this._version + 1) | 0;';
const cut = (find) => [find, ''];
// the three tests at the head of rangeIter, in their order
const LO_TYPE = "if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);\n        ";
const HI_TYPE = "if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);\n        ";
const LO_HI = 'if (lo > hi) return this._badRange(lo, hi);\n        ';

const LISTS = {
    ORACLE: [
        // links, free lists, counts, separators and sentinels of every split, share and fuse
        ['link-back-split', cut('if (next !== -1) lPrev[next] = right;')],
        ['link-back-fuse', cut('if (nextR !== -1) lPrev[nextR] = L;')],
        ['leaf-not-freed', cut('this._freeLeaf(R);')],
        ['inner-not-freed', cut('this._freeNode(nR);')],
        ['root-not-freed', cut('this._freeNode(node);')],
        ['count-up', cut('nCnt[(pNode[d] << 4) + pIdx[d]]++;')],
        ['count-up-split', cut('nCnt[(pNode[a] << 4) + pIdx[a]]++;')],
        ['count-down', cut('nCnt[(pNode[d] << 4) + pIdx[d]]--;')],
        ['count-share-leaf', ['for (let a = depth - 2; a >= 0; a--) {', 'for (let a = depth - 3; a >= 0; a--) {']],
        ['count-fuse-inner', ['nCnt[gBase + lIdx + 1] - 1;', 'nCnt[gBase + lIdx + 1];']],
        ['count-share-inner', ['for (let a = d - 2; a >= 0; a--) {', 'for (let a = d - 1; a >= 0; a--) {']],
        ['split-idx7', ['upSep = sep;', 'upSep = nSep[pBase + 7];']],
        ['split-low-sep', ['upSep = nSep[pBase + 6];', 'upSep = nSep[pBase + 7];']],
        ['pad-split', cut('for (let j = 7; j < 16; j++) nSep[pBase + j] = Infinity;')],
        ['pad-new', cut('for (let j = 8; j < 16; j++) nSep[nBase + j] = Infinity;')],
        ['pad-root', cut('for (let j = 1; j < 16; j++) nSep[nrBase + j] = Infinity;')],
        ['pad-drop', cut('nSep[nBase + newK] = Infinity;')],
        ['share-sep', cut('nSep[pBase + leftIdx] = lKey[bR];')],
        ['share-inner-sep', cut('nSep[gBase + lIdx] = newParentSep;')],
        ['delete-min', ['if (depth > 0 && len <= 8 && (', 'if (depth > 0 && len < 8 && (']],
        ['value-shift', [
            'lKey[base + j] = lKey[base + j + 1];\n            lVal[base + j] = lVal[base + j + 1];\n' +
            '        }\n        this._lLen[node] = last;',
            'lKey[base + j] = lKey[base + j + 1];\n        }\n        this._lLen[node] = last;',
        ]],
        // edge rules: the first leaf freed, and the prepend
        ['first-ptr', cut('this._firstLeaf = next;')],
        ['first-link', cut('lPrev[next] = -1;')],
        ['leaf-leak', cut('this._freeLeaf(leaf);')],
        ['count-promote', cut('nCnt[pBase] = nCnt[pBase + 1];')],
        ['child-promote', cut('nChild[pBase] = nChild[pBase + 1];')],
        ['pre-link', cut('lPrev[leaf] = left;')],
        ['pre-first', cut('this._firstLeaf = left;')],
        ['pre-sep', ['sep = lKey[lBase];', 'sep = key;']],
        ['pre-root', cut('this._root = left;')],
        ['pre-child', cut('this._nChild[(this._pNode[depth - 1] << 4) + this._pIdx[depth - 1]] = left;')],
        ['pre-count', ['rightCount = 16;', 'rightCount = 15;']],
        // slots behind the live part. The last key of a leaf leaves its number there, and only a second delete of the
        // same key asks for it. A sum over all 16 counts is right on a row never used (zeros); above the lowest node
        // level the streams split into such rows only, so it shows when they are poisoned
        ['delete-stale-slot', ['if (i === len || lKey[base + i] !== key) return false;',
            'if (i === 16 || lKey[base + i] !== key) return false;']],
        ['split-sum-high', ['for (let j = 0; j < 9; j++) sumR',
            'for (let j = 0; j < (d + 1 < depth ? 16 : 9); j++) sumR']],
        // the two writes that no shape shows
        ['overwrite-dropped', ['lVal[base + i] = value;\n            ' + VERSION_UP, VERSION_UP]],
        ['version-slow-delete', ['lLen[leaf] = newLen;\n        this._size--;\n        ' + VERSION_UP,
            'lLen[leaf] = newLen;\n        this._size--;']],
        ['version-slow-insert', ['}\n\n        this._size++;\n        ' + VERSION_UP, '}\n\n        this._size++;']],
    ],
    SHAPES: [
        ['no-prepend', ['if (lPrev[leaf] === -1 && pos === 0) {', 'if (false) {']],
        ['no-lazy-front', cut(' && (node !== this._firstLeaf || len === 1)')],
        ['lazy-off-by-one', ['|| len === 1)', '|| len === 2)']],
        ['fuse-at-16', ['if (total >= 16) {', 'if (total > 16) {']],
        ['append-even', ['if (next === -1 && pos === 16) {', 'if (false) {']],
        ['leaf-odd-left', ['const targetL = total >>> 1;', 'const targetL = (total + 1) >>> 1;']],
        ['split-low-9-8',
            ['for (let j = 0; j < 9; j++) {\n                    lKey[rBase + j] = lKey[lBase + 7 + j];\n' +
                '                    lVal[rBase + j] = lVal[lBase + 7 + j];',
            'for (let j = 0; j < 8; j++) {\n                    lKey[rBase + j] = lKey[lBase + 8 + j];\n' +
                '                    lVal[rBase + j] = lVal[lBase + 8 + j];'],
            ['for (let j = 7; j > pos; j--) {', 'for (let j = 8; j > pos; j--) {'],
            ['lLen[leaf] = 8;\n                lLen[right] = 9;\n                leftCount = 8;\n' +
                '                rightCount = 9;\n                sep = lKey[rBase];\n            } else {',
            'lLen[leaf] = 9;\n                lLen[right] = 8;\n                leftCount = 9;\n' +
                '                rightCount = 8;\n                sep = lKey[rBase];\n            } else {']],
        ['split-idx7-high', ['upSep = sep;', 'upSep = d + 1 < depth ? nSep[pBase + 7] : sep;']],
        // the fuller neighbour and the tie, wrong above the lowest node level only: the tree stays valid
        ['node-tie-high', ['>= nKeys[nChild[gBase + gIdx + 1]] ?',
            '>= nKeys[nChild[gBase + gIdx + 1]] + (d + 1 < depth ? 1 : 0) ?']],
        ['node-less-full-high', ['else lIdx = nKeys[nChild[gBase + gIdx - 1]] >= nKeys[nChild[gBase + gIdx + 1]] ?',
            'else lIdx = nKeys[nChild[gBase + gIdx - 1]] >= nKeys[nChild[gBase + gIdx + 1]] !== (d + 1 < depth) ?']],
        ['node-tie', ['nKeys[nChild[gBase + gIdx - 1]] >= nKeys[', 'nKeys[nChild[gBase + gIdx - 1]] > nKeys[']],
    ],
    WORST: [ ['node-fuse-at-16', ['if (totC >= 16) {', 'if (totC > 16) {']], ],
    POOLS: [
        ['old-formula', ['(capacity + 13) >>> 3', '((capacity - 1) >>> 3) + 1']],
        ['inner-pool-short', ['x = x < 16 ? 1 : x >>> 3', 'x = x < 24 ? 1 : x >>> 3']],
    ],
    READS: [
        ['has-eq', ['return i < len && lKey[base + i] === key;', 'return i < len;']],
        ['succ-le', ['lKey[base + i] <= key) i++;', 'lKey[base + i] < key) i++;']],
        ['succ-hop', ['return next === -1 ? undefined : lKey[next << 4];', 'return undefined;']],
        ['pred-hop', ['lKey[(prev << 4) + lLen[prev] - 1]', 'lKey[(prev << 4) + 15]']],
        ['iter-hi', ['if (key > hi) return;', 'if (key >= hi) return;']],
        ['rank-child', ['r += nCnt[base + i];\n                i++;', 'i++;\n                r += nCnt[base + i];']],
        ['select-child', ['k -= nCnt[p];\n                p++;', 'p++;\n                k -= nCnt[p];']],
        ['foreach-cached-length', ['for (let i = 0; i < lLen[leaf]; i++) fn(',
            'for (let i = 0, n = lLen[leaf]; i < n; i++) fn(']],
        ['reads-first-ptr', cut('this._firstLeaf = next;')],
        ['reads-first-link', cut('lPrev[next] = -1;')],
        ['has-stale-slot', ['return i < len && lKey[base + i] === key;', 'return i < 16 && lKey[base + i] === key;']],
        ['foreach-cached-values', ['for (let i = 0; i < lLen[leaf]; i++) fn(lKey[base + i], lVal[base + i], this);',
            'const vals = lVal.slice(base, base + 16);\n' +
            '            for (let i = 0; i < lLen[leaf]; i++) fn(lKey[base + i], vals[i], this);']],
        // a separator half way between two keys: right for all keys but neighbours in the last bit and sums past
        // MAX_VALUE, so of the nine checks only READS shows it, on its extreme keys
        ['share-sep-middle', ['nSep[pBase + leftIdx] = lKey[bR];',
            'nSep[pBase + leftIdx] = (lKey[bL + targetL - 1] + lKey[bR]) / 2;']],
        ['split-sep-middle', ['sep = lKey[rBase];\n            }\n        }',
            'sep = (lKey[lBase + 7] + lKey[rBase]) / 2;\n            }\n        }']],
        ['select-three-levels', ['for (let d = this._height; d > 0; d--) {\n            let p = node << 4;',
            'for (let d = Math.min(3, this._height); d > 0; d--) {\n            let p = node << 4;']],
    ],
    ITER: [
        ['iter-stale', ['if (this._version !== ver) {', 'if (false) {']],
        ['version-at-call',
            ['return this._rangeGen(lo, hi);', 'return this._rangeGen(lo, hi, this._version);'],
            ['*_rangeGen(lo, hi) {', '*_rangeGen(lo, hi, ver) {'],
            cut('const ver = this._version;')],
        // the walk ends at hi without the version test: two ways to see the end early
        ['iter-end-above-hi', ['yield key;',
            'yield key;\n                if (i + 1 < len && lKey[base + i + 1] > hi) return;']],
        ['iter-end-at-hi', ['yield key;', 'yield key;\n                if (key === hi) return;']],
        ['stamp-greater', ['if (this._version !== ver) {', 'if (this._version > ver) {']],
        ['version-no-wrap', ['this._lLen[node] = len + 1;\n        this._size++;\n        ' + VERSION_UP,
            'this._lLen[node] = len + 1;\n        this._size++;\n        this._version = this._version + 1;']],
    ],
    INF: [
        ['no-lo-guard', ['if (lo === Infinity || hi === -Infinity) return;', 'if (hi === -Infinity) return;']],
        ['no-lo-guard-high', ['if (lo === Infinity || hi === -Infinity) return;',
            'if ((lo === Infinity && this._height < 2) || hi === -Infinity) return;']],
    ],
    // the constructor sets the same fields, so each match also holds the line behind it
    CLEAR: [
        ['clear-first-leaf', cut('this._firstLeaf = 0;\n')],
        ['clear-bumps',
            ['this._leafBump = 1;\n        this._leafFree = -1;', 'this._leafFree = -1;'],
            ['this._nodeBump = 0;\n        this._nodeFree = -1;', 'this._nodeFree = -1;']],
        ['clear-free-lists', cut('this._leafFree = -1;\n'), cut('this._nodeFree = -1;\n')],
        ['clear-version', [VERSION_UP + '\n        return this;', 'return this;']],
        ['clear-fill', [VERSION_UP + '\n        return this;',
            'this._lLen.fill(0);\n        ' + VERSION_UP + '\n        return this;']],
    ],
    CONTRACT: [
        ['value-first', [
            "if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);\n" +
            '        return this._badValue(value);',
            "if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);\n" +
            '        return this._badKey(key);',
        ]],
        ['has-no-typeof', [
            "if (typeof key !== 'number') return this._badKey(key);\n        this._sF64[0] = key;\n" +
            '        return this._has();',
            'this._sF64[0] = key;\n        return this._has();',
        ]],
        ['foreach-stamped',
            ['let leaf = this._firstLeaf;', 'let leaf = this._firstLeaf;\n        const ver = this._version;'],
            ['i++) fn(lKey[base + i], lVal[base + i], this);', 'i++) {\n' +
                '                fn(lKey[base + i], lVal[base + i], this);\n' +
                "                if (this._version !== ver) throw new Error('[lite-logn] BPlusTree mutated');\n" +
                '            }']],
        ['foreach-null-throws', ['forEach(fn) {', 'forEach(fn) {\n' +
            "        if (typeof fn !== 'function') throw new TypeError('[lite-logn] BPlusTree fn');"]],
        ['zero-normalised', ['const key = this._sF64[0], value = this._sF64[1];',
            'const key = this._sF64[0] + 0, value = this._sF64[1];']],
        ['clear-returns-undefined', [VERSION_UP + '\n        return this;', VERSION_UP]],
        ['overwrite-same-value', ['lVal[base + i] = value;\n            ' + VERSION_UP,
            'if (lVal[base + i] === value) return this;\n            lVal[base + i] = value;\n            ' +
            VERSION_UP]],
        ['hi-before-lo', [LO_TYPE + HI_TYPE, HI_TYPE + LO_TYPE]],
        ['order-before-types', [LO_TYPE + HI_TYPE + LO_HI, LO_HI + LO_TYPE + HI_TYPE]],
        ['bound-null', [LO_TYPE + HI_TYPE,
            "if (typeof lo === 'string' || lo !== lo) return this._badBound(lo);\n        " +
            "if (typeof hi === 'string' || hi !== hi) return this._badBound(hi);\n        "]],
        ['select-int32', ["if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);",
            "if (typeof k !== 'number' || (k | 0) !== k) return this._badRank(k);"]],
    ],
};

export const CHECKS = ['ORACLE', 'SHAPES', 'WORST', 'POOLS', 'CLEAR', 'READS', 'ITER', 'INF', 'CONTRACT'];
export const MUTANTS = Object.entries(LISTS).flatMap(([check, list]) =>
    list.map(([name, ...edits]) => ({ name, check, edits })));

const HEAD = 'export class BPlusTree {\n';
const TOKENS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
/** The same text with every comment blanked, so that offsets stay valid. */
function codeOnly(text) {
    return text.replace(TOKENS, (s) => (s[0] === '/' ? s.replace(/[^\n]/g, ' ') : s));
}
function once(text, find, what) {
    const n = text.split(find).length - 1;
    if (n !== 1) throw new Error(what + ' matches ' + n + ' times, want 1: ' + JSON.stringify(find));
    return text.indexOf(find);
}

/** The text of LogN.js with the named fault planted; throws unless each `find` matches exactly once. */
export function buildMutant(source, name) {
    const m = MUTANTS.find((x) => x.name === name);
    if (m === undefined) throw new Error('unknown BPlusTree mutant ' + String(name));
    const from = once(source, HEAD, 'the class head');
    const to = source.indexOf('\n}\n', from) + 2;
    if (to < from) throw new Error('the class end is missing');
    let body = source.slice(from, to);
    for (const [find, put] of m.edits) {
        const at = once(codeOnly(body), find, 'mutant ' + name);
        body = body.slice(0, at) + put + body.slice(at + find.length);
    }
    return source.slice(0, from) + body + source.slice(to);
}
