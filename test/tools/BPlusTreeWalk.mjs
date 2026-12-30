/**
 * @zakkster/lite-logn -- BPlusTree structure walker (test oracle, ADR 0024 D-BP2 to D-BP6).
 *
 * walk(t, entries) reads the tree's columns and scalars (never writes, never calls a tree method but the
 * size getter) and throws an Error "walk: <rule>: <detail>" for the first broken rule. Rules: pool,
 * height, child, separator, sentinel, fill, count, link, free, size, order, entries.
 * `entries` is an array of [key, value] in rising key order; leave it out to skip the content check.
 * A revert shows as a throw: any damaged column slot in use breaks one of these rules.
 * Returns { lens, ids, levels, children, leaves, nodes, height }: leaf lengths and leaf rows in key
 * order; levels[0] = children per lowest node in key order, levels[1] the level above, and so on;
 * children = levels[0] (or []); leaves and nodes in use.
 */
function fail(rule, detail) {
    throw new Error('walk: ' + rule + ': ' + detail);
}

export function walk(t, entries) {
    const leafCap = t._leafCap, nodeCap = t._nodeCap, height = t._height;
    const lKey = t._lKey, lVal = t._lVal, lLen = t._lLen, lNext = t._lNext, lPrev = t._lPrev;
    const nSep = t._nSep, nChild = t._nChild, nCnt = t._nCnt, nKeys = t._nKeys;
    if (lLen.length !== leafCap || lNext.length !== leafCap || lPrev.length !== leafCap) fail('pool', 'leaf columns');
    if (lKey.length !== 16 * leafCap || lVal.length !== 16 * leafCap) fail('pool', 'entry columns');
    if (nKeys.length !== nodeCap || nSep.length !== 16 * nodeCap || nChild.length !== 16 * nodeCap ||
        nCnt.length !== 16 * nodeCap) fail('pool', 'node columns');
    if (!(t._leafBump >= 1 && t._leafBump <= leafCap)) fail('pool', 'leaf bump ' + t._leafBump + ' of ' + leafCap);
    if (!(t._nodeBump >= 0 && t._nodeBump <= nodeCap)) fail('pool', 'node bump ' + t._nodeBump + ' of ' + nodeCap);
    if (!Number.isInteger(height) || height < 0 || height > 8) fail('height', String(height));

    const leafSeen = new Uint8Array(t._leafBump), nodeSeen = new Uint8Array(t._nodeBump);
    const ids = [];
    const levels = [];
    for (let h = 0; h < height; h++) levels.push([]);
    let nodes = 0;

    // keys below row r must lie in [lo, hi); returns the number of entries below it
    function visit(r, h, lo, hi) {
        if (h === 0) {
            if (!(r >= 0 && r < leafSeen.length)) fail('child', 'leaf row ' + r);
            if (leafSeen[r]) fail('child', 'leaf ' + r + ' reached twice');
            leafSeen[r] = 1;
            ids.push(r);
            const len = lLen[r];
            if (len > 16) fail('fill', 'leaf ' + r + ' holds ' + len);
            for (let i = r * 16, e = r * 16 + len; i < e; i++) {
                const k = lKey[i];
                if (!(k >= lo && k < hi)) {
                    fail('separator', 'leaf ' + r + ' key ' + k + ' outside [' + lo + ', ' + hi + ')');
                }
            }
            return len;
        }
        if (!(r >= 0 && r < nodeSeen.length)) fail('child', 'node row ' + r);
        if (nodeSeen[r]) fail('child', 'node ' + r + ' reached twice');
        nodeSeen[r] = 1;
        nodes++;
        const n = nKeys[r], base = r * 16;
        if (n < 1 || n > 15) fail('fill', 'node ' + r + ' has ' + n + ' separators');
        if (h < height && n + 1 < 8) fail('fill', 'node ' + r + ' has ' + (n + 1) + ' children');
        let prev = lo;
        for (let i = 0; i < n; i++) {
            const s = nSep[base + i];
            if (!(s > prev && s < hi)) fail('separator', 'node ' + r + ' slot ' + i + ' is ' + s);
            prev = s;
        }
        for (let i = n; i < 16; i++) {
            if (nSep[base + i] !== Infinity) fail('sentinel', 'node ' + r + ' slot ' + i + ' is ' + nSep[base + i]);
        }
        levels[h - 1].push(n + 1);
        let total = 0;
        for (let i = 0; i <= n; i++) {
            const c = visit(nChild[base + i], h - 1, i === 0 ? lo : nSep[base + i - 1], i === n ? hi : nSep[base + i]);
            if (nCnt[base + i] !== c) {
                fail('count', 'node ' + r + ' child ' + i + ' says ' + nCnt[base + i] + ', holds ' + c);
            }
            total += c;
        }
        return total;
    }
    const total = visit(t._root, height, -Infinity, Infinity);

    const leaves = ids.length;
    const lens = new Array(leaves);
    for (let j = 0; j < leaves; j++) {
        const len = lLen[ids[j]];
        lens[j] = len;
        if (leaves >= 2) {
            const min = (j === 0 || j === leaves - 1) ? 1 : 8;
            if (len < min) fail('fill', 'leaf at place ' + j + ' of ' + leaves + ' holds ' + len);
        }
    }
    if (t._firstLeaf !== ids[0]) fail('link', '_firstLeaf is ' + t._firstLeaf + ', leftmost leaf is ' + ids[0]);
    for (let j = 0; j < leaves; j++) {
        const r = ids[j];
        const next = j + 1 < leaves ? ids[j + 1] : -1;
        const back = j > 0 ? ids[j - 1] : -1;
        if (lNext[r] !== next) fail('link', 'next of leaf ' + r + ' is ' + lNext[r] + ', want ' + next);
        if (lPrev[r] !== back) fail('link', 'prev of leaf ' + r + ' is ' + lPrev[r] + ', want ' + back);
    }

    let free = 0;
    for (let r = t._leafFree; r !== -1; r = lNext[r]) {
        if (!(r >= 0 && r < leafSeen.length)) fail('free', 'leaf list holds ' + r);
        if (leafSeen[r]) fail('free', 'leaf ' + r + ' is in use or listed twice');
        leafSeen[r] = 1;
        free++;
    }
    if (leaves + free !== t._leafBump) fail('free', 'leaves ' + leaves + ' + free ' + free + ' != ' + t._leafBump);
    free = 0;
    for (let r = t._nodeFree; r !== -1; r = nChild[r * 16]) {
        if (!(r >= 0 && r < nodeSeen.length)) fail('free', 'node list holds ' + r);
        if (nodeSeen[r]) fail('free', 'node ' + r + ' is in use or listed twice');
        nodeSeen[r] = 1;
        free++;
    }
    if (nodes + free !== t._nodeBump) fail('free', 'nodes ' + nodes + ' + free ' + free + ' != ' + t._nodeBump);

    if (t._size !== total || t.size !== total) {
        fail('size', '_size ' + t._size + ', size ' + t.size + ', held ' + total);
    }
    if (entries !== undefined && entries.length !== total) {
        fail('entries', 'holds ' + total + ', want ' + entries.length);
    }
    let at = 0, last = -Infinity;
    for (let j = 0; j < leaves; j++) {
        for (let i = ids[j] * 16, e = i + lens[j]; i < e; i++, at++) {
            const k = lKey[i];
            if (!(k > last && k < Infinity)) fail('order', 'key ' + k + ' after ' + last);
            last = k;
            if (entries !== undefined && (entries[at][0] !== k || entries[at][1] !== lVal[i])) {
                fail('entries', 'place ' + at + ' holds (' + k + ', ' + lVal[i] + '), want (' + entries[at] + ')');
            }
        }
    }
    return { lens, ids, levels, children: height > 0 ? levels[0] : [], leaves, nodes, height };
}
