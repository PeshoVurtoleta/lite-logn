/**
 * @zakkster/lite-logn -- poison for the unused slots of a BPlusTree (ADR 0024 D-BP2, D-BP12).
 *
 * clear() is O(1) and a freed row keeps its numbers, so old entries stay in the columns. The class says they are
 * never read. poison(t) overwrites every slot that must not be read and returns how many it wrote per column:
 *   - used leaves: keys and values from _lLen to 15;
 *   - used nodes: children and counts behind the last child. NOT the separators behind the last one: those must be
 *     Infinity, the descent reads them;
 *   - rows on a free list: everything but the link (_lNext of a leaf, _nChild slot 0 of a node);
 *   - rows from the bump mark on: everything, links included;
 *   - the scratch _pNode, _pIdx, _sF64.
 * Values: NaN for keys, values and _sF64, 255 for the byte columns, 4294967295 for counts, BAD_ROW for rows and
 * links (row and row << 4 lie behind every column, so a read there gives undefined). Separators get -Infinity:
 * `while (key >= sep) i++` stops at NaN as it does at Infinity, so NaN would hide a missing pad; -Infinity never
 * stops it.
 *
 * live(t, w) is the count of slots in use, taken from the result of walk() and not from poison(): what poison
 * wrote and what is in use must add up to the whole column. A slot that poison forgets, or one more that it takes,
 * breaks that sum; a slot in use that it overwrites breaks the next walk. Never called by the class.
 */
export const BAD_ROW = 0x07654321;
export const BAD = {
    _lKey: NaN, _lVal: NaN, _lLen: 255, _lNext: BAD_ROW, _lPrev: BAD_ROW,
    _nSep: -Infinity, _nChild: BAD_ROW, _nCnt: 4294967295, _nKeys: 255,
    _pNode: BAD_ROW, _pIdx: 255, _sF64: NaN,
};
export const POISONED = Object.keys(BAD);
const SCRATCH = ['_pNode', '_pIdx', '_sF64'];

/** Only the scratch: no operation may read what the one before left there. */
export function poisonScratch(t) {
    for (const name of SCRATCH) t[name].fill(BAD[name]);
}

/** Overwrite every slot not in use; returns { column: slots written }. Call it on a tree that passes walk(). */
export function poison(t) {
    const leaves = new Uint8Array(t._leafCap), nodes = new Uint8Array(t._nodeCap);     // 1 used, 2 on a free list
    const mark = (seen, row, as) => {
        if (!(row >= 0 && row < seen.length) || seen[row] !== 0) throw new Error('poison: row ' + row + ' is damaged');
        seen[row] = as;
    };
    const visit = (row, h) => {
        if (h === 0) return mark(leaves, row, 1);
        mark(nodes, row, 1);
        for (let i = 0; i <= t._nKeys[row]; i++) visit(t._nChild[row * 16 + i], h - 1);
    };
    visit(t._root, t._height);
    for (let r = t._leafFree; r !== -1; r = t._lNext[r]) mark(leaves, r, 2);
    for (let r = t._nodeFree; r !== -1; r = t._nChild[r * 16]) mark(nodes, r, 2);

    const wrote = {};
    for (const name of POISONED) wrote[name] = 0;
    const hurt = (name, a, b) => {
        t[name].fill(BAD[name], a, b);
        wrote[name] += b - a;
    };
    for (let r = 0; r < leaves.length; r++) {
        const base = r * 16, from = leaves[r] === 1 ? t._lLen[r] : 0;
        hurt('_lKey', base + from, base + 16);
        hurt('_lVal', base + from, base + 16);
        if (leaves[r] !== 1) { hurt('_lLen', r, r + 1); hurt('_lPrev', r, r + 1); }
        if (leaves[r] === 0) hurt('_lNext', r, r + 1);
    }
    for (let r = 0; r < nodes.length; r++) {
        const base = r * 16, from = nodes[r] === 1 ? t._nKeys[r] + 1 : 0;
        hurt('_nCnt', base + from, base + 16);
        hurt('_nChild', base + (nodes[r] === 2 ? 1 : from), base + 16);
        if (nodes[r] !== 1) { hurt('_nSep', base, base + 16); hurt('_nKeys', r, r + 1); }
    }
    poisonScratch(t);
    for (const name of SCRATCH) wrote[name] = t[name].length;
    return wrote;
}

/** { column: slots in use } by the walk's own numbers; a free row uses its link. */
export function live(t, w) {
    let below = 0;                                                  // children of all nodes, each with its count
    for (const level of w.levels) for (const n of level) below += n;
    return {
        _lKey: t.size, _lVal: t.size, _lLen: w.leaves, _lNext: t._leafBump, _lPrev: w.leaves,
        _nSep: 16 * w.nodes, _nChild: below + t._nodeBump - w.nodes, _nCnt: below, _nKeys: w.nodes,
        _pNode: 0, _pIdx: 0, _sF64: 0,
    };
}
