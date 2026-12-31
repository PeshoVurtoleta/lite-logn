/**
 * @zakkster/lite-logn -- a longer search for faults in BPlusTree: every seed draws its own mix. NOT part of npm test.
 *
 *   node test/tools/BPlusTreeHunt.mjs <first seed> <seeds> <operations per seed> [walk=N] [fault=NAME]
 *
 * The streams of ORACLE have one mix for all seeds. Here a seed draws a capacity (many next to a step of the pool
 * sizes), a kind of key (reals; a grid, where keys come back; neighbours in the last bit around 0), weights for
 * nine kinds of write, and a style:
 *   mixed     fill to a drawn size, stay near it, drain, again;       nodel   no delete until the tree is full;
 *   front90   nine deletes of ten take the smallest key;              saw     full, down to one entry, full again;
 *   window    after the fill, only about 20 keys around one separator are written.
 * Each write goes to the tree and to a sorted array; then size, get, has, rank, select, successor and predecessor
 * at the written key are compared. The whole tree is walked every `every` operations and after each clear; every
 * second seed is poisoned at the same moments (BPlusTreePoison.mjs), its scratch after every operation.
 *
 * Deterministic: (seed, operations) gives the same run; it stops by operations, never by the clock. One line per
 * seed, with the largest size and height it reached, so that a seed that stays small shows. A fault ends its seed
 * with a line FAULT and the command that repeats it with a walk after every operation (walk=1 moves neither the
 * operations nor the poison). fault=NAME plants a fault of BPlusTreeMutants.mjs: a hunt that finds nothing there
 * proves nothing. Exit 0: no fault; 1: a fault; 2: usage.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildMutant, MUTANTS } from './BPlusTreeMutants.mjs';
import { poison, poisonScratch } from './BPlusTreePoison.mjs';
import { doClear, doDelete, doSet, lower, mulberry32 } from './BPlusTreeStructure.mjs';
import { nth, placeOf } from './BPlusTreeSurface.mjs';
import { walk } from './BPlusTreeWalk.mjs';

const CAPACITIES = [
    [1, 2, 15, 16, 17, 18, 19, 26, 27, 31, 35],
    [64, 115, 122, 123, 203, 253, 259, 300, 512],
    [1000, 1024, 1027, 2500, 5000, 20000],
];
// high..: the part of nodeSplit, nodeShare and nodeFuse above the lowest node level
const EVENTS = ['append', 'prepend', 'leafSplit', 'leafShare', 'leafFuse', 'firstFreed', 'nodeSplit', 'nodeShare',
    'nodeFuse', 'highSplit', 'highShare', 'highFuse', 'rootUp', 'rootDown'];

function must(cond, what) {
    if (!cond) throw new Error(what);
}
function check(got, want, what) {
    if (!Object.is(got, want)) throw new Error(what + ' is ' + got + ', want ' + want);
}

/** The class with its slow bodies counted from outside; it changes no result. */
function counted(Base, c) {
    let leaves = 0, nodes = 0;                                     // rows freed so far
    return class extends Base {
        _freeLeaf(id) { leaves++; super._freeLeaf(id); }
        _freeNode(id) { nodes++; super._freeNode(id); }
        _allocNode() { c.nodeSplit++; return super._allocNode(); }
        _setSlow(leaf, pos, depth) {
            const first = this._firstLeaf, last = this._lNext[leaf] === -1, s0 = c.nodeSplit;
            super._setSlow(leaf, pos, depth);                      // a full tree throws here: no event
            if (this._firstLeaf !== first) c.prepend++;
            else if (last && pos === 16) c.append++;
            else c.leafSplit++;
            if (this._height > depth) { c.rootUp++; c.nodeSplit--; }
            if (c.nodeSplit > s0 + 1) c.highSplit += c.nodeSplit - s0 - 1;
        }
        _delSlow(leaf, pos, depth) {
            const first = this._firstLeaf, l0 = leaves, n0 = nodes, keys = [];
            for (let d = 0; d < depth; d++) keys.push(this._nKeys[this._pNode[d]]);
            super._delSlow(leaf, pos, depth);
            if (leaves === l0) { c.leafShare++; return; }
            if (this._firstLeaf !== first) c.firstFreed++;
            else c.leafFuse++;
            let fused = nodes - n0;
            if (this._height < depth) { c.rootDown++; fused--; }
            c.nodeFuse += fused;
            if (fused > 1) c.highFuse += fused - 1;
            // each node that lost a child and kept fewer than 8 was repaired; the last repair may be a share
            for (let d = depth - 1; d > 0 && keys[d] <= 7; d--) {
                if (fused-- > 0) continue;
                c.nodeShare++;
                if (d < depth - 1) c.highShare++;
                break;
            }
        }
    };
}

// kinds of key: a key of the home range or between two keys, one behind a key, one in front of it
function keyKind(name, cap, rk) {
    const pick = (n) => Math.floor(rk() * n);
    if (name === 'grid') {
        return {
            home: [0, 3 * cap], between: (a, b) => a + pick(b - a + 1),
            behind: (k) => k + 1 + pick(3), front: (k) => k - 1 - pick(3),
        };
    }
    if (name === 'bits') {
        const at = (x, n) => nth(placeOf(x) + BigInt(n));
        return {
            home: [nth(BigInt(-2 * cap)), nth(BigInt(cap))],
            between: (a, b) => at(a, pick(Number(placeOf(b) - placeOf(a)) + 1)),
            behind: (k) => at(k, 1 + pick(3)), front: (k) => at(k, -1 - pick(3)),
        };
    }
    return {
        home: [0, 1000], between: (a, b) => a + rk() * (b - a),
        behind: (k) => k + rk() * 3 + 0.001, front: (k) => k - rk() * 3 - 0.001,
    };
}

/** What a seed is: drawn from the seed and the number of operations alone. */
export function plan(seed, ops) {
    const r = mulberry32(seed ^ 0x2f6e2b1);
    const of = (a) => a[Math.floor(r() * a.length)];
    const size = r();
    const caps = CAPACITIES[size < 0.25 ? 0 : size < 0.65 ? 1 : 2].filter((x) => x * 8 <= ops);
    const cap = caps.length ? of(caps) : 16;
    const some = (n) => {
        const w = Array.from({ length: n }, () => of([0, 0, 1, 2, 4, 8]));
        w[Math.floor(r() * n)] += 2;                               // never all 0
        return w;
    };
    const p = {
        seed, ops, cap, style: of(['mixed', 'mixed', 'nodel', 'front90', 'saw', 'window']),
        keys: of(['real', 'real', 'grid', 'bits']),
        set: some(5),                                              // random, append, prepend, overwrite, back again
        del: some(4),                                              // random, front, back, absent
        clear: of([0, 0, 1 / (6 * cap + 200), 1 / (30 * cap + 200)]),
        fill: of([0.8, 0.9, 1]), top: r() < 0.6 ? 1 : 0.4 + 0.5 * r(), low: r() < 0.5 ? 0 : 0.3 * r(),
        poison: (seed & 1) === 1, every: Math.max(1, Math.ceil(cap / 32)),
    };
    if (p.set[0] + p.set[1] + p.set[2] === 0) p.set[0] = 1;        // something that inserts
    if (p.del[0] + p.del[1] + p.del[2] === 0) p.del[0] = 1;        // something that deletes
    if (p.style === 'front90') p.del = [0.05, 0.9, 0.05, 0];
    if (p.style === 'nodel' || p.style === 'saw') { p.fill = 1; p.top = 1; }
    return p;
}

/** Run one seed; returns its counters. A fault throws with the number of the operation in front. */
export function hunt(mod, seed, ops, { walkEvery } = {}) {
    const p = plan(seed, ops), c = Object.fromEntries(EVENTS.map((n) => [n, 0]));
    Object.assign(c, { full: 0, clears: 0, absent: 0, again: 0, walks: 0, poisons: 0, size: 0, height: 0 });
    const every = walkEvery || p.every, cap = p.cap;
    const ro = mulberry32(seed), rk = mulberry32(seed ^ 0x5a5a5a5a), kind = keyKind(p.keys, cap, rk);
    const t = new (counted(mod.BPlusTree, c))(cap), e = [];
    const gone = [];                                               // the last keys deleted, to ask for them again
    let value = 0, phase = 'fill', left = 8 * cap, spot = null, i = 0;
    const draw = (w) => {
        let x = ro() * w.reduce((a, b) => a + b, 0), k = 0;
        while (k < w.length - 1 && x >= w[k]) x -= w[k++];
        return k;
    };
    const held = () => e[Math.floor(rk() * e.length)][0];
    const fresh = () => {
        const lo = e.length ? Math.min(kind.home[0], e[0][0]) : kind.home[0];
        return kind.between(lo, e.length ? Math.max(kind.home[1], e[e.length - 1][0]) : kind.home[1]);
    };
    const comeBack = () => (gone.length ? gone[Math.floor(rk() * gone.length)] : fresh());
    const setKey = () => {
        const k = e.length ? draw(p.set) : 0;
        if (k === 1) return kind.behind(e[e.length - 1][0]);
        if (k === 2) return kind.front(e[0][0]);
        if (k === 3) return held();
        if (k === 4) { c.again++; return comeBack(); }
        return fresh();
    };
    const deleteKey = () => {
        const k = e.length ? draw(p.del) : 3;
        if (k === 1) return e[0][0];
        if (k === 2) return e[e.length - 1][0];
        if (k === 3) return comeBack();
        return held();
    };
    // about 20 keys around a separator of the root, between them and just beside them
    const windowKey = (sets) => {
        const at = lower(e, spot), a = Math.max(0, at - 10), b = Math.min(e.length - 1, at + 10);
        if (sets && ro() < 0.8) return ro() < 0.3 ? comeBack() : kind.between(e[a][0], e[b][0]);
        return e[a + Math.floor(rk() * (b - a + 1))][0];
    };
    const look = () => {
        const w = walk(t, e);
        c.walks++;
        if (w.height > c.height) c.height = w.height;
    };
    const turn = () => {                                           // fill, near, drain, fill, ..
        phase = phase === 'fill' ? 'near' : phase === 'near' ? 'drain' : 'fill';
        left = p.style === 'saw' && phase === 'near' ? 2 : (phase === 'near' ? 4 : 8) * cap + 20;
        spot = phase === 'near' && p.style === 'window' && t._height > 0
            ? t._nSep[t._root * 16 + Math.floor(rk() * t._nKeys[t._root])] : null;
        look();
    };
    const target = Math.max(1, Math.round(cap * p.top));
    const bottom = p.style === 'saw' ? 1 : Math.floor(cap * p.low);
    try {
        if (p.poison) poison(t);
        for (i = 1; i <= ops; i++) {
            const there = phase === 'fill' ? e.length >= target : phase === 'drain' && e.length <= bottom;
            if (left-- <= 0 || there) turn();
            if (ro() < p.clear) {
                doClear(t, e);
                c.clears++;
                look();
                if (p.poison) { poison(t); c.poisons++; walk(t, e); }
                if (phase !== 'fill') { phase = 'drain'; turn(); }
                continue;
            }
            const up = phase === 'fill' ? p.fill : phase === 'drain' ? 0.1 : e.length < target ? 0.62 : 0.4;
            const sets = ro() < up, near = spot !== null && e.length > 30;
            const key = near ? windowKey(sets) : sets ? setKey() : deleteKey();
            if (sets) {
                if (doSet(t, e, key, ++value) === 'full') c.full++;
            } else if (doDelete(t, e, key)) {
                if (gone.length < 24) gone.push(key);
                else gone[Math.floor(rk() * 24)] = key;
                check(t.delete(key), false, 'the second delete(' + key + ')');
            } else c.absent++;
            const n = e.length;
            if (n > c.size) c.size = n;
            if (p.poison) poisonScratch(t);
            const at = lower(e, key), hit = at < n && e[at][0] === key, up1 = hit ? at + 1 : at;
            check(t.size, n, 'size');
            check(t.get(key), hit ? e[at][1] : undefined, 'get(' + key + ')');
            check(t.has(key), hit, 'has(' + key + ')');
            check(t.rank(key), at, 'rank(' + key + ')');
            check(t.select(at), at < n ? e[at][0] : undefined, 'select(' + at + ')');
            check(t.successor(key), up1 < n ? e[up1][0] : undefined, 'successor(' + key + ')');
            check(t.predecessor(key), at > 0 ? e[at - 1][0] : undefined, 'predecessor(' + key + ')');
            if (i % every === 0) look();
            if (p.poison && i % p.every === 0) { poison(t); c.poisons++; }
        }
        look();
        let at = 0;
        for (const k of t.rangeIter(-Infinity, Infinity)) must(at < e.length && Object.is(k, e[at++][0]), 'rangeIter');
        check(at, e.length, 'keys of rangeIter');
    } catch (err) {
        throw new Error('operation ' + i + ' (' + phase + ', size ' + e.length + '): ' + err.message, { cause: err });
    }
    return c;
}

const nice = (w) => w.map((x) => (Number.isInteger(x) ? x : x.toFixed(2))).join(':');
function describe(p) {
    return 'seed ' + p.seed + ' cap ' + p.cap + ' ' + p.style + ' ' + p.keys + ' set ' + nice(p.set) + ' del ' +
        nice(p.del) + ' clear ' + (p.clear ? '1/' + Math.round(1 / p.clear) : 0) + (p.poison ? ' poisoned' : '') +
        ' walk/' + p.every;
}

async function main(argv) {
    const [first, count, ops] = argv.slice(0, 3).map((a) => (/^\d{1,9}$/.test(a) ? Number(a) : NaN)), opt = {};
    for (const a of argv.slice(3)) {
        const m = /^(?:(walk)=(\d{1,9})|(fault)=(\S+))$/.exec(a);
        if (!m) return 2;
        opt[m[1] || m[3]] = m[2] || m[4];
    }
    const whole = (x, min) => Number.isInteger(x) && x >= min;
    if (!whole(first, 0) || !whole(count, 1) || !whole(ops, 1000)) return 2;
    if (opt.walk !== undefined && !whole(Number(opt.walk), 1)) return 2;
    if (opt.fault !== undefined && !MUTANTS.some((m) => m.name === opt.fault)) return 2;
    let lib = fileURLToPath(new URL('../../LogN.js', import.meta.url)), dir = null;
    if (opt.fault) {
        dir = mkdtempSync(join(tmpdir(), 'logn-bplus-hunt-'));
        const text = buildMutant(readFileSync(lib, 'utf8'), opt.fault);
        lib = join(dir, 'mutant.mjs');
        writeFileSync(lib, text);
    }
    let faults = 0;
    try {
        const mod = await import(pathToFileURL(lib).href);
        const sum = {}, tall = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        let over100 = 0;
        for (let seed = first; seed < first + count; seed++) {
            const p = plan(seed, ops);
            try {
                const c = hunt(mod, seed, ops, { walkEvery: opt.walk && Number(opt.walk) });
                for (const n of Object.keys(c)) if (n !== 'size' && n !== 'height') sum[n] = (sum[n] || 0) + c[n];
                tall[c.height]++;
                if (c.size > 100) over100++;
                console.log(describe(p) + ' | ops ' + ops + ' size ' + c.size + ' height ' + c.height + ' | ' +
                    EVENTS.map((n) => n + ' ' + c[n]).join(' ') + ' | full ' + c.full + ' clears ' + c.clears +
                    ' absent ' + c.absent + ' walks ' + c.walks + ' poisons ' + c.poisons);
            } catch (e) {
                faults++;
                console.log('FAULT ' + describe(p) + ': ' + e.message + '\n  again with every walk: node ' +
                    'test/tools/BPlusTreeHunt.mjs ' + seed + ' 1 ' + ops + ' walk=1' +
                    (opt.fault ? ' fault=' + opt.fault : ''));
            }
        }
        console.log('TOTAL seeds ' + count + ' faults ' + faults + ' operations planned ' + count * ops +
            ' | size over 100: ' + over100 + ', by height 0..: ' + tall.slice(0, 6).join(' ') + ' | ' +
            Object.entries(sum).map(([n, x]) => n + ' ' + x).join(' '));
    } finally {
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
    return faults ? 1 : 0;
}

function isMain() {
    try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch {
        return false;
    }
}
if (isMain()) {
    const code = await main(process.argv.slice(2));
    if (code === 2) {
        console.error('usage: node test/tools/BPlusTreeHunt.mjs <first seed> <seeds> <operations, 1000 or more> ' +
            '[walk=N] [fault=NAME]');
    }
    process.exitCode = code;
}
