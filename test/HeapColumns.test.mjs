/**
 * @zakkster/lite-logn -- heap column layout of BinomialHeap / FibonacciHeap (Q-N-D4), node:test.
 *
 * GATES: G1 exact own typed-array columns, their types and bytes (BinomialHeap without `_parent` and with a
 * Uint8 `_order`; FibonacciHeap with a Uint8 `_degree`), arena views, benchmark memberBytes; G2 seeded
 * histories against a JS-array model (a) and in lockstep against the frozen build (b): same returns, error
 * class and text, every field by value, dead slots included; G3 the order / degree bounds that make Uint8
 * safe, and the forest shape after every op; G4 no slot and no byte retained over 1000 fill cycles (the G4
 * test is a regression pin). G2, G3 structure and the G3 bound tests are regression pins too.
 *
 * Tier: DETERMINISTIC. Expected values are constants of the spec, computed here by hand formulas, or come
 * from a JS array. Seeded; no timing assertion.
 *
 * Frozen build: `git show 92516c71b2720ae566181cbf798faeb8be53c1b9:LogN.js`, sha256-pinned, imported from a
 * mkdtemp folder. Only the G2(b) tests use it; they skip ONLY for missing git / no repository / an absent
 * commit.
 *
 * REVERT EXPECTATION: with LOGN_REJECT_LIB=<absolute path of that build> and the new benchmark/Dimensions.mjs,
 * EXACTLY 7 of 18 tests fail: the override test itself; "G1 columns and bytes" and "G1 arena views share every
 * column" for BinomialHeap and FibonacciHeap; "G1 benchmark memberBytes equals reflection" for BinomialHeap and
 * FibonacciHeap. The new build: 17 of 17 pass; without git history 15 pass and the 2 G2b tests skip.
 *
 * A Fibonacci `_child` narrowed to a byte also makes a later test loop forever inside LogN.js (G1 fails first).
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> runs the gate on a mutant; that run can never pass.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { memberBytes } from '../benchmark/Dimensions.mjs';

const override = process.env.LOGN_REJECT_LIB;
let libPath = fileURLToPath(new URL('../LogN.js', import.meta.url));
if (override !== undefined) {
    if (!isAbsolute(override) || !/\.(mjs|js)$/.test(override) || !existsSync(override)) {
        throw new Error('LOGN_REJECT_LIB must be an absolute path of an existing .mjs / .js copy: ' + override);
    }
    libPath = override;
    test('override build, not a gate verdict', () => assert.fail('LOGN_REJECT_LIB is set: ' + override));
}
const LIVE = await import(pathToFileURL(libPath).href);
const { BinomialHeap, PairingHeap, FibonacciHeap } = LIVE;

// --- frozen build: git show + sha256 pin + mkdtemp + dynamic import (as BuildLength) ----------------------
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const FROZEN_REF = '92516c71b2720ae566181cbf798faeb8be53c1b9';
const FROZEN_SHA256 = 'd2a19cc81dfe64e8def82c1e84332eb4fb9a1a6b595361f53d0ea690a84b46dc';
const sha = (b) => createHash('sha256').update(b).digest('hex');

// { buf } on success; { skip: reason } ONLY for a missing git binary, no repository, or an absent commit;
// every other failure throws. The commit is asked for on its own (`git cat-file -e`: exit 1 and no output
// when the object is absent), because `git show <ref>:<path>` words that case like a missing path.
function gitShow() {
    const opt = { cwd: ROOT, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 };
    const has = spawnSync('git', ['cat-file', '-e', FROZEN_REF], opt);
    if (has.error && has.error.code === 'ENOENT') return { skip: 'git is missing' };
    if (has.error || has.status === null) {
        throw new Error('git cat-file failed: ' + (has.error ? has.error.message : 'signal ' + has.signal));
    }
    if (has.status !== 0) {
        const err = String(has.stderr).trim();
        if (has.status === 1 && err === '') return { skip: 'commit ' + FROZEN_REF + ' is absent (shallow clone)' };
        if (/not a git repository/i.test(err)) return { skip: 'no git history: ' + err.split('\n')[0] };
        throw new Error('git cat-file failed (' + has.status + '): ' + err);
    }
    const r = spawnSync('git', ['show', FROZEN_REF + ':LogN.js'], opt);
    if (r.error || r.status === null) {
        throw new Error('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    }
    if (r.status !== 0) throw new Error('git show failed (' + r.status + '): ' + String(r.stderr));
    return { buf: r.stdout };
}
async function loadFrozen() {
    const g = gitShow();
    if (g.skip) return { skip: g.skip };
    assert.equal(sha(g.buf), FROZEN_SHA256, 'git show ' + FROZEN_REF + ':LogN.js bytes differ from the pin');
    const tmp = mkdtempSync(join(tmpdir(), 'logn-heapcolumns-'));
    try {
        const f = join(tmp, 'LogN.mjs');
        writeFileSync(f, g.buf);
        return { mod: await import(pathToFileURL(f).href) };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}
const FROZEN = await loadFrozen();
const FSKIP = FROZEN.skip || false;

// --- reflection -------------------------------------------------------------------------------------------
// Own typed arrays of the heap and of its `_pool`, as [name, array].
function typedArrays(h) {
    const out = [];
    for (const k of Object.keys(h)) if (ArrayBuffer.isView(h[k])) out.push([k, h[k]]);
    for (const k of Object.keys(h._pool)) {
        if (ArrayBuffer.isView(h._pool[k])) out.push(['_pool.' + k, h._pool[k]]);
    }
    return out;
}
function bytesOf(h) {
    const seen = new Set();
    for (const [, a] of typedArrays(h)) seen.add(a.buffer);
    let n = 0;
    for (const b of seen) n += b.byteLength;
    return n;
}
const columnMap = (h) => Object.fromEntries(typedArrays(h).map(([k, a]) => [k, a.constructor.name]));

const COLUMNS = {
    BinomialHeap: {
        _key: 'Float64Array', _id: 'Uint32Array', _child: 'Uint32Array', _sibling: 'Uint32Array',
        _order: 'Uint8Array', '_pool._free': 'Uint32Array',
    },
    FibonacciHeap: {
        _key: 'Float64Array', _id: 'Uint32Array', _left: 'Uint32Array', _right: 'Uint32Array',
        _child: 'Uint32Array', _parent: 'Uint32Array', _degree: 'Uint8Array', _mark: 'Uint8Array',
        _pos: 'Int32Array', _owner: 'Uint32Array', _alias: 'Int32Array', _bucket: 'Uint32Array',
        '_pool._free': 'Uint32Array',
    },
};

// --- seeded generator: 32-bit exact LCG, high bits used ---------------------------------------------------
function lcg(seed) {
    let s = seed >>> 0;
    return (n) => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return Math.floor((s / 4294967296) * n);
    };
}

// --- bounds -----------------------------------------------------------------------------------------------
// F(1) = F(2) = 1.
function fib(k) {
    let a = 1, b = 1;
    for (let i = 2; i < k; i++) { const c = a + b; a = b; b = c; }
    return b;
}
// Largest order k with 2^k <= cap; largest degree k with F(k + 2) <= cap.
function maxOrder(cap) { let k = 0; while (2 ** (k + 1) <= cap) k++; return k; }
function maxDegree(cap) { let k = 0; while (fib(k + 3) <= cap) k++; return k; }

// --- forest shape (G3): iterative, every walk bounded by capacity + 1 -------------------------------------
function fail(msg) { throw new Error(msg); }
// `heaps` = all heaps of one arena. '' when well formed, else what is wrong (names the column).
function shapeBinomial(heaps) {
    const cap = heaps[0]._cap, S = heaps[0]._sibling, C = heaps[0]._child, O = heaps[0]._order;
    const seen = new Uint8Array(cap + 1), limit = maxOrder(cap), size = new Uint32Array(cap + 1);
    const nodes = [];
    for (let hi = 0; hi < heaps.length; hi++) {
        const h = heaps[hi];
        nodes.length = 0;
        const list = (entry, parent) => {
            for (let x = entry, steps = 0; x !== 0; x = S[x]) {
                if (++steps > cap) fail('_sibling: over-long list');
                if (seen[x]) fail('_child/_sibling: slot ' + x + ' reached twice');
                seen[x] = 1;
                nodes.push(x, parent);
            }
        };
        list(h._head, 0);
        for (let i = 0; i < nodes.length; i += 2) list(C[nodes[i]], nodes[i]);
        if (nodes.length / 2 !== h._n) fail('_n: heap ' + hi + ' has ' + nodes.length / 2 + ' nodes, _n=' + h._n);
        for (let i = 0; i < nodes.length; i += 2) size[nodes[i]] = 1;
        for (let i = nodes.length - 2; i >= 0; i -= 2) {
            const x = nodes[i], p = nodes[i + 1];
            if (O[x] > limit || size[x] !== 2 ** O[x]) {
                fail('_order: slot ' + x + ' order ' + O[x] + ' subtree ' + size[x] + ' (limit ' + limit + ')');
            }
            if (p !== 0) size[p] += size[x];
        }
    }
    return '';
}
function shapeFib(heaps) {
    const h0 = heaps[0], cap = h0._cap, limit = maxDegree(cap);
    const L = h0._left, R = h0._right, C = h0._child, P = h0._parent, D = h0._degree;
    const seen = new Uint8Array(cap + 1), size = new Uint32Array(cap + 1), kids = new Uint32Array(cap + 1);
    const nodes = [];
    for (let hi = 0; hi < heaps.length; hi++) {
        const h = heaps[hi];
        nodes.length = 0;
        const ring = (entry, parent) => {
            if (entry === 0) return;
            let x = entry, steps = 0;
            do {
                if (++steps > cap) fail('_right: over-long ring');
                if (x === 0) fail('_right: ring reaches NIL');
                if (seen[x]) fail('_child/_right: slot ' + x + ' reached twice');
                if (L[R[x]] !== x) fail('_left: not the inverse of _right at slot ' + x);
                if (P[x] !== parent) fail('_parent: slot ' + x + ' says ' + P[x] + ', ring of ' + parent);
                seen[x] = 1;
                kids[parent]++;
                nodes.push(x);
                x = R[x];
            } while (x !== entry);
        };
        kids[0] = 0;
        ring(h._min, 0);
        for (let i = 0; i < nodes.length; i++) ring(C[nodes[i]], nodes[i]);
        if (nodes.length !== h._n) fail('_n: heap ' + hi + ' has ' + nodes.length + ' nodes, _n=' + h._n);
        for (const x of nodes) size[x] = 1;
        for (let i = nodes.length - 1; i >= 0; i--) {
            const x = nodes[i];
            if (D[x] !== kids[x] || D[x] > limit || size[x] < fib(D[x] + 2)) {
                fail('_degree: slot ' + x + ' degree ' + D[x] + ' children ' + kids[x] + ' subtree ' + size[x]);
            }
            if (P[x] !== 0) size[P[x]] += size[x];
        }
    }
    const pool = h0._pool;
    for (let i = 0; i < pool._freeLen; i++) {
        if (D[pool._free[i]] !== 0) fail('_degree: dead slot ' + pool._free[i] + ' keeps ' + D[pool._free[i]]);
    }
    if (D[0] !== 0) fail('_degree: slot 0 keeps ' + D[0]);
    return '';
}

// --- field parity (G2b) -----------------------------------------------------------------------------------
// '' when equal by value. `dropped` is a key the live heap may lack (BinomialHeap `_parent`).
function diffObject(a, b, prefix, dropped) {
    for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) return prefix + k + ': extra field';
    for (const k of Object.keys(b)) {
        if (!Object.hasOwn(a, k)) {
            if (k === dropped) continue;
            return prefix + k + ': missing field';
        }
        const x = a[k], y = b[k];
        if (ArrayBuffer.isView(y)) {
            if (!ArrayBuffer.isView(x) || x.length !== y.length) return prefix + k + ': length differs';
            for (let i = 0; i < y.length; i++) {
                if (x[i] !== y[i] || (x[i] === 0 && 1 / x[i] !== 1 / y[i])) {
                    return prefix + k + '[' + i + ']: ' + x[i] + ' vs ' + y[i];
                }
            }
        } else if (k === '_pool') {
            const d = diffObject(x, y, '_pool.', undefined);
            if (d !== '') return d;
        } else if (!Object.is(x, y)) {
            return prefix + k + ': ' + String(x) + ' vs ' + String(y);
        }
    }
    return '';
}
const diffHeap = (a, b) => diffObject(a, b, '', a.constructor.name === 'BinomialHeap' ? '_parent' : undefined);

// --- history driver ---------------------------------------------------------------------------------------
const MODES = ['ties', 'negfrac', 'distinct'];
const newStats = () => ({ melds: 0, clears: 0, deepCuts: 0, maxLive: 0, ops: 0 });

/**
 * One seeded history of `epochs` arenas. Applies every call to the live heaps and, when `ref` is a module,
 * to the frozen ones too; checks outcomes, the model, the shape (frozen lane off) and the columns.
 */
function history(member, cap, kind, mode, seed, epochs, ref, cmpEvery, stats) {
    const isFib = member === 'FibonacciHeap';
    const isMin = kind === 'min';
    const beats = (a, b) => (isMin ? a < b : a > b);
    const libs = ref ? [LIVE, ref] : [LIVE];
    const count = Math.min(3, cap);
    const R = lcg(seed), K = lcg(seed ^ 0x5bd1e995); // independent op and key streams
    let seq = 0, op = 0, what = 'start';
    const newKey = () => {
        if (mode === 'ties') return K(4);
        if (mode === 'negfrac') return -(K(1000000) + 0.25) / 7;
        return Math.imul(++seq, 0x9E3779B1) >>> 0; // odd multiplier: a bijection, so keys never repeat
    };
    const at = () => member + ' cap=' + cap + ' ' + kind + ' ' + mode + ' seed=' + seed + ' op=' + op +
        ' (' + what + '): ';

    for (let epoch = 0; epoch < epochs; epoch++) {
        const sets = libs.map((lib) => ({
            h: lib[member].arena(cap, kind, count),
            foreign: new lib[member](cap, kind),
        }));
        const h = sets[0].h;
        const model = h.map(() => []);
        const alive = h.map(() => true);
        const cleared = h.map(() => false);
        const total = () => model.reduce((n, m) => n + m.length, 0);
        const pick = () => {
            const live = [];
            for (let i = 0; i < count; i++) if (alive[i]) live.push(i);
            return live[R(live.length)];
        };
        const liveIds = new Set(); // Fib only: ids are unique arena-wide

        // Apply `fn(set)` to every build; compare; `want` is the expected error class name or null.
        const call = (name, fn, want) => {
            what = name;
            const out = sets.map((s) => {
                try {
                    const v = fn(s);
                    return { v: typeof v === 'object' && v !== null ? s.h.indexOf(v) : v };
                } catch (e) { return { e: e.constructor.name, m: e.message }; }
            });
            const a = out[0];
            if (a.e !== undefined ? a.e !== want || !a.m.includes('[lite-logn]') : want !== null) {
                assert.fail(at() + 'expected ' + want + ', got ' + (a.e ? a.e + ': ' + a.m : 'value ' + a.v));
            }
            if (out.length === 2) {
                const b = out[1];
                if (!Object.is(a.v, b.v) || a.e !== b.e || a.m !== b.m) {
                    assert.fail(at() + 'outcome ' + JSON.stringify(a) + ' vs frozen ' + JSON.stringify(b));
                }
            }
            return a.v;
        };
        const columns = () => {
            if (!ref) return;
            const f = sets[1].h;
            for (let i = 0; i < count; i++) {
                const d = diffHeap(h[i], f[i]);
                if (d !== '') assert.fail(at() + 'parity heap ' + i + ' ' + d);
            }
        };
        const after = () => {
            op++;
            stats.ops++;
            const n = total();
            if (n > stats.maxLive) stats.maxLive = n;
            if (!ref) {
                try { (isFib ? shapeFib : shapeBinomial)(h); } catch (e) { assert.fail(at() + e.message); }
            }
            for (let i = 0; i < count; i++) {
                const m = model[i];
                if (h[i].size !== m.length) assert.fail(at() + 'size heap ' + i + ': ' + h[i].size + ' vs ' + m.length);
                if (!alive[i]) continue;
                let best;
                for (const it of m) if (best === undefined || beats(it.key, best)) best = it.key;
                const top = h[i].peekMin(), key = h[i].peekMinKey();
                if (!Object.is(key, best) || (m.length === 0 ? top !== undefined
                    : !m.some((it) => it.id === top && it.key === best))) {
                    assert.fail(at() + 'peekMin heap ' + i + ': ' + top + '/' + key + ' vs extreme ' + best);
                }
            }
            if (op % cmpEvery === 0) columns();
        };
        const membership = () => {
            for (let i = 0; i < count; i++) {
                if (!alive[i]) continue;
                const got = [];
                call('forEach', (s) => {
                    const seen = [];
                    s.h[i].forEach((id, key) => seen.push(id + ':' + key));
                    if (s === sets[0]) got.push(...seen);
                    return seen.join(' ');
                }, null);
                assert.deepEqual(got.sort(), model[i].map((it) => it.id + ':' + it.key).sort(), at() + 'contents');
            }
        };

        const push = (i) => {
            const key = newKey();
            let id, want = null;
            if (isFib) {
                id = R(cap);
                for (let t = 0; t < cap && liveIds.has(id) && R(20) !== 0; t++) id = (id + 1) % cap;
                if (liveIds.has(id)) want = 'Error';
            } else {
                id = R(2) === 0 ? R(8) : R(64) === 0 ? 0xFFFFFFFF : R(4294967296);
                if (total() === cap) want = 'RangeError';
            }
            call('push', (s) => s.h[i].push(id, key), want);
            if (want === null) {
                model[i].push({ id, key });
                liveIds.add(id);
                if (cleared[i]) { stats.clears++; cleared[i] = false; }
            }
            after();
        };
        const pop = (i) => {
            const m = model[i];
            const id = call('popMin', (s) => s.h[i].popMin(), null);
            if (m.length === 0) {
                assert.equal(id, undefined, at() + 'popMin on empty');
            } else {
                let best = m[0].key;
                for (const it of m) if (beats(it.key, best)) best = it.key;
                const j = m.findIndex((it) => it.id === id && it.key === best);
                assert.ok(j >= 0, at() + 'popMin returned id ' + id + ' which is not at the extreme ' + best);
                m.splice(j, 1);
                liveIds.delete(id);
            }
            after();
        };
        const clear = (i) => {
            if (model[i].length > 0) cleared[i] = true;
            call('clear', (s) => s.h[i].clear(), null);
            for (const it of model[i]) liveIds.delete(it.id);
            model[i].length = 0;
            after();
        };
        const meld = () => {
            const i = pick();
            let j = pick();
            if (i === j) { call('meld self', (s) => s.h[i].meld(s.h[i]), 'Error'); after(); return; }
            if (model[i].length > 0 && model[j].length > 0) stats.melds++;
            call('meld', (s) => s.h[i].meld(s.h[j]), null);
            model[i].push(...model[j]);
            model[j].length = 0;
            alive[j] = false;
            cleared[j] = false;
            after();
        };
        const decrease = (i, big) => {
            const m = model[i];
            if (m.length === 0) return;
            const it = m[R(m.length)];
            const step = mode === 'ties' ? K(3) : mode === 'negfrac' ? K(1000) / 8 : K(1000);
            const delta = big ? step + 5000000000 : step;
            const key = it.key + (isMin ? -delta : delta);
            const live = h[i], C = live._cap;
            let cuts = 0;
            const s = live._pos[it.id];
            let p = live._parent[s];
            if (p !== 0 && beats(key, live._key[p])) {
                cuts = 1;
                for (let g = 0; g <= C && live._parent[p] !== 0 && live._mark[p] === 1; g++) {
                    cuts++;
                    p = live._parent[p];
                }
            }
            call('decreaseKey', (set) => set.h[i].decreaseKey(it.id, key), null);
            it.key = key;
            if (cuts >= 2) stats.deepCuts++;
            after();
        };
        const remove = (i) => {
            const id = R(cap);
            const j = model[i].findIndex((it) => it.id === id);
            const want = j < 0 && liveIds.has(id) ? 'Error' : null;
            const got = call('remove', (s) => s.h[i].remove(id), want);
            if (want === null) assert.equal(got, j >= 0, at() + 'remove ' + id);
            if (j >= 0) { model[i].splice(j, 1); liveIds.delete(id); }
            after();
        };
        const query = (i) => {
            const id = R(cap);
            const it = model[i].find((x) => x.id === id);
            assert.equal(call('has', (s) => s.h[i].has(id), null), it !== undefined, at() + 'has ' + id);
            assert.equal(call('keyOf', (s) => s.h[i].keyOf(id), null), it && it.key, at() + 'keyOf ' + id);
            after();
        };
        const reject = (i) => {
            const dead = alive.indexOf(false);
            const badKey = [NaN, Infinity, -Infinity, '1', undefined][R(5)];
            const badId = [-1, 1.5, isFib ? cap : 4294967296, NaN, '0'][R(5)];
            const r = R(isFib ? 9 : 6);
            if (r === 0) call('bad key', (s) => s.h[i].push(0, badKey), 'TypeError');
            else if (r === 1) call('bad id', (s) => s.h[i].push(badId, 1), 'RangeError');
            else if (r === 2) call('meld non-heap', (s) => s.h[i].meld({}), 'TypeError');
            else if (r === 3) call('meld self', (s) => s.h[i].meld(s.h[i]), 'Error');
            else if (r === 4) call('meld cross-arena', (s) => s.h[i].meld(s.foreign), 'Error');
            else if (r === 5 && dead >= 0) {
                const f = R(4);
                if (f === 0) call('consumed push', (s) => s.h[dead].push(0, 1), 'Error');
                else if (f === 1) call('consumed pop', (s) => s.h[dead].popMin(), 'Error');
                else if (f === 2) call('consumed clear', (s) => s.h[dead].clear(), 'Error');
                else call('consumed meld', (s) => s.h[i].meld(s.h[dead]), 'Error');
            } else if (r === 6) {
                const id = R(cap);
                if (!liveIds.has(id)) call('decreaseKey non-member', (s) => s.h[i].decreaseKey(id, 0), 'Error');
            } else if (r === 7 && model[i].length > 0) {
                const it = model[i][R(model[i].length)];
                const away = it.key + (isMin ? 1 : -1);
                call('decreaseKey away', (s) => s.h[i].decreaseKey(it.id, away), 'RangeError');
            } else if (r === 8 && total() > model[i].length) {
                const j = model.findIndex((m, x) => x !== i && m.length > 0);
                const id = model[j][R(model[j].length)].id;
                call('decreaseKey foreign owner', (s) => s.h[i].decreaseKey(id, 0), 'Error');
            }
            after();
        };
        const mixed = (steps) => {
            for (let t = 0; t < steps; t++) {
                const i = pick(), r = R(100);
                if (r < 40) push(i);
                else if (r < 65) pop(i);
                else if (r < 68) clear(i);
                else if (r < 78) reject(i);
                else if (!isFib) { if (r < 90) push(i); else pop(i); }
                else if (r < 90) decrease(i, R(2) === 0);
                else if (r < 95) remove(i);
                else query(i);
                if (op % 64 === 0) membership();
            }
        };

        // fill the arena to capacity, then one push past it
        for (let t = 0; total() < cap && t < 4 * cap + 20; t++) {
            if (R(20) === 0) reject(pick()); else push(pick());
        }
        assert.equal(total(), cap, at() + 'the fill phase did not reach capacity');
        push(pick());
        for (let i = 0; i < count; i++) for (let t = 1 + R(3); t > 0; t--) pop(i);
        if (isFib) {
            for (let t = Math.min(cap, 100); t > 0; t--) decrease(pick(), true);
            for (let i = 0; i < count; i++) pop(i);
            for (let t = Math.min(cap, 100); t > 0; t--) decrease(pick(), R(4) !== 0);
        }
        const steps = Math.min(4 * cap + 10, 120);
        mixed(steps);
        for (let k = 1; k < count; k++) {
            for (let i = 0; i < count; i++) if (alive[i]) for (let t = R(4) + 1; t > 0; t--) push(i);
            let i = pick(), j = pick();
            while (j === i) j = pick();
            if (model[i].length > 0 && model[j].length > 0) stats.melds++;
            call('meld', (s) => s.h[i].meld(s.h[j]), null);
            model[i].push(...model[j]);
            model[j].length = 0;
            alive[j] = false;
            cleared[j] = false;
            after();
            pop(i);
            if (isFib) for (let t = Math.min(cap, 20); t > 0; t--) decrease(i, true);
            mixed(steps >> 1);
        }
        if (count > 1) meld();
        membership();
        const last = pick();
        for (let t = Math.min(model[last].length, 60); t > 0; t--) pop(last);
        clear(last);
        for (let t = Math.min(cap, 12); t > 0; t--) push(last);
        for (let t = Math.min(cap, 12) + 1; t > 0; t--) pop(last);
        what = 'end of epoch';
        columns();
    }
}

const PLAN = [[1, 6], [2, 10], [7, 20], [64, 6], [1024, 1]]; // [capacity, arenas per kind and key mode]

function run(member, ref) {
    const stats = newStats();
    let big = 0;
    let n = 0;
    for (const [cap, epochs] of PLAN) {
        for (const kind of ['min', 'max']) {
            for (const mode of MODES) {
                const seed = 0x1234 + 977 * ++n;
                const before = stats.maxLive;
                stats.maxLive = 0;
                const every = ref && cap === 1024 ? 64 : 1;
                try {
                    history(member, cap, kind, mode, seed, epochs, ref, every, stats);
                } catch (e) {
                    // replay with a column compare after every op, to name the FIRST bad op
                    if (every > 1) history(member, cap, kind, mode, seed, epochs, ref, 1, newStats());
                    throw e;
                }
                if (cap === 1024) big = Math.max(big, stats.maxLive);
                stats.maxLive = Math.max(before, stats.maxLive);
            }
        }
    }
    assert.equal(big, 1024, 'cap 1024 was never filled: slots above 255 unused');
    assert.ok(stats.melds >= 50, 'coverage floor: melds of two non-empty heaps ' + stats.melds + ' < 50');
    assert.ok(stats.clears >= 20, 'coverage floor: non-empty clear then push ' + stats.clears + ' < 20');
    if (member === 'FibonacciHeap') {
        assert.ok(stats.deepCuts >= 20, 'coverage floor: decreaseKey cutting >= 2: ' + stats.deepCuts + ' < 20');
    }
    return stats;
}

// --- G1: layout -------------------------------------------------------------------------------------------
// Bytes by hand. Binomial, per c + 1 slots: key 8 + id 4 + child 4 + sibling 4 + order 1 = 21, pool free 4c:
// 25c + 21. Fibonacci, per c + 1: key 8, id/left/right/child/parent/owner 4 each, degree 1, mark 1 = 34;
// pos 4c, pool 4c, alias 2 x 4, bucket 4 x length: 42c + 42 + 4 x length.
const CAPS = [1, 64, 1024, 65536];
const BYTES = {
    BinomialHeap: [46, 1621, 25621, 1638421],
    FibonacciHeap: [100, 2774, 43118, 2752658],
};

for (const member of ['BinomialHeap', 'FibonacciHeap']) {
    test('G1 columns and bytes: ' + member, () => {
        const got = [];
        for (const cap of CAPS) {
            const h = new LIVE[member](cap);
            assert.deepEqual(columnMap(h), COLUMNS[member], member + ' columns at ' + cap);
            got.push(bytesOf(h));
        }
        assert.deepEqual(got, BYTES[member]);
    });

    test('G1 arena views share every column: ' + member, () => {
        const solo = new LIVE[member](64);
        const heaps = LIVE[member].arena(64, 'min', 3);
        for (let i = 0; i < 3; i++) {
            const h = heaps[i];
            assert.deepEqual(Object.keys(h).sort(), Object.keys(solo).sort(), member + ' view ' + i + ' own keys');
            assert.deepEqual(columnMap(h), COLUMNS[member], member + ' view ' + i + ' columns');
            for (const k of Object.keys(h)) {
                if (ArrayBuffer.isView(h[k]) || k === '_pool') {
                    assert.ok(h[k] === heaps[0][k], member + ' view ' + i + ' ' + k + ' is not shared');
                }
            }
        }
        // alias is Int32Array(count + 1) = 16 bytes, not 8, for three heaps
        if (member === 'FibonacciHeap') assert.equal(bytesOf(heaps[0]), 2782);
        else assert.equal(bytesOf(heaps[0]), 1621);
    });
}

// Pairing, per c + 1: key 8, id/parent/child/sibling/owner 4 each = 28; pos 4c, pool 4c, alias 8: 36c + 36.
for (const [member, Ctor, bytes] of [
    ['BinomialHeap', BinomialHeap, 1638421],
    ['PairingHeap', PairingHeap, 2359332],
    ['FibonacciHeap', FibonacciHeap, 2752658],
]) {
    test('G1 benchmark memberBytes equals reflection: ' + member, () => {
        const h = new Ctor(65536, 'min');
        assert.equal(bytesOf(h), bytes, member + ' reflected bytes');
        assert.equal(memberBytes(member, h), bytes, member + ' memberBytes');
    });
}

// --- G2 / G3 histories ------------------------------------------------------------------------------------
for (const member of ['BinomialHeap', 'FibonacciHeap']) {
    test('G2a/G3 model and forest shape on seeded histories: ' + member, (t) => {
        const s = run(member, null);
        t.diagnostic(member + ' ops=' + s.ops + ' melds=' + s.melds + ' clears=' + s.clears +
            ' deepCuts=' + s.deepCuts);
    });

    test('G2b parity with the frozen build, every field: ' + member, { skip: FSKIP }, () => {
        run(member, FROZEN.mod);
    });
}

test('G2 control: one flipped _order / _degree cell is reported by name', () => {
    for (const [member, column] of [['BinomialHeap', '_order'], ['FibonacciHeap', '_degree']]) {
        const a = new LIVE[member](8), b = new LIVE[member](8);
        for (const h of [a, b]) for (let i = 0; i < 5; i++) h.push(i, i);
        assert.equal(diffHeap(a, b), '');
        a[column][3] ^= 1;
        assert.ok(diffHeap(a, b).startsWith(column + '[3]'), member + ': ' + diffHeap(a, b));
        assert.throws(() => (member === 'BinomialHeap' ? shapeBinomial : shapeFib)([a]), new RegExp(column));
    }
});

// --- G3: bounds -------------------------------------------------------------------------------------------
test('G3 capacity 2^31 is a tagged RangeError in both constructors', () => {
    for (const Ctor of [BinomialHeap, FibonacciHeap]) {
        assert.throws(() => new Ctor(2147483648), (e) => e.constructor === RangeError &&
            e.message.includes('[lite-logn]'), Ctor.name);
    }
});

test('G3 the largest order (30) and degree (44) fit a Uint8; BigInt control gives 256', () => {
    const order = (cap) => { let k = 0n; while ((1n << (k + 1n)) <= cap) k++; return k; };
    // largest k with F(k + 2) <= cap, where a = F(k + 2), b = F(k + 3)
    const degree = (cap) => { let k = 0n, a = 1n, b = 2n; while (b <= cap) { [a, b] = [b, a + b]; k++; } return k; };
    const fitsU8 = (k) => k <= 255n;
    const CAP = (1n << 31n) - 1n;
    assert.equal(order(CAP), 30n);
    assert.equal(degree(CAP), 44n);
    assert.equal(maxOrder(1024), 10);
    assert.equal(maxDegree(1024), 14);
    assert.ok(fitsU8(order(CAP)) && fitsU8(degree(CAP)));
    let f = 1n, g = 1n; // F(1), F(2)
    for (let i = 2; i < 258; i++) [f, g] = [g, f + g];
    assert.equal(order(1n << 256n), 256n);
    assert.equal(degree(g), 256n);
    assert.ok(!fitsU8(order(1n << 256n)) && !fitsU8(degree(g)), 'control: 256 must be rejected');
});

test('G3 a full BinomialHeap of 1024 is one root of order 10', () => {
    const h = new BinomialHeap(1024);
    for (let i = 0; i < 1024; i++) h.push(i, i);
    assert.equal(h._sibling[h._head], 0, 'more than one root');
    assert.equal(h._order[h._head], 10);
    shapeBinomial([h]);
});

// --- G4: nothing retained ---------------------------------------------------------------------------------
for (const member of ['BinomialHeap', 'FibonacciHeap']) {
    test('G4 regression pin: 1000 fill cycles leave no slot and no byte: ' + member, () => {
        const cap = 300, h = new LIVE[member](cap), bytes = bytesOf(h);
        const R = lcg(member === 'BinomialHeap' ? 41 : 43);
        for (let c = 0; c < 1000; c++) {
            const n = c % 100 < 2 ? cap : 1 + R(64);
            for (let i = 0; i < n; i++) h.push(i, R(1000));
            if (h._pool.activeSlots !== n) assert.fail('cycle ' + c + ': activeSlots ' + h._pool.activeSlots);
            if (c % 2 === 0) for (let i = 0; i < n; i++) h.popMin(); else h.clear();
            if (h.size !== 0 || h._pool.activeSlots !== 0 || h._pool.freeListLength !== cap || bytesOf(h) !== bytes) {
                assert.fail('cycle ' + c + ': size ' + h.size + ' active ' + h._pool.activeSlots +
                    ' free ' + h._pool.freeListLength + ' bytes ' + bytesOf(h));
            }
        }
    });
}
