// GuideRecipes.test.mjs -- DETERMINISTIC gate for the two recipes in GUIDE.md ("Recipe: dual index" and
// "Recipe: expiry (TTL)"). Gated: (1) each js block runs AS PRINTED and prints exactly what its comments say;
// (2) the expiry recipe, evaluated in process, matches a plain Map model written from the recipe's RULES, plus
// named rows, refused inputs and text mutants; (3) the dual-index recipe stays in step with a Map. No timing,
// no allocation claim. Paths come from this file's URL, never from cwd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CuckooMap } from '@zakkster/lite-o1';
import { BinaryHeap, Treap, SortedArray } from '../LogN.js';

const PKG = fileURLToPath(new URL('../', import.meta.url));

// ---- extraction ------------------------------------------------------------------------------------
// The two recipe sections of GUIDE.md, each with its single js block (exact bytes, newline-terminated).
function recipeBlocks(md) {
    const found = [];
    let section = null, fence = false, block = null;
    for (const l of md.split('\n')) {
        if (l.startsWith('```')) {
            if (!fence) { fence = true; if (section && /^```js\s*$/.test(l)) block = []; }
            else {
                fence = false;
                if (block) { section.blocks.push(block.join('\n') + '\n'); block = null; }
            }
            continue;
        }
        if (!fence && l.startsWith('## ')) {
            section = l.startsWith('## Recipe:') ? { title: l, blocks: [] } : null;
            if (section) found.push(section);
        } else if (block) block.push(l);
    }
    assert.equal(found.length, 2, 'GUIDE.md has exactly two "## Recipe:" headings');
    return ['## Recipe: dual index', '## Recipe: expiry (TTL)'].map((prefix) => {
        const hit = found.filter((s) => s.title.startsWith(prefix));
        assert.equal(hit.length, 1, 'one section titled ' + prefix);
        assert.equal(hit[0].blocks.length, 1, 'exactly one js block under ' + prefix);
        return hit[0].blocks[0];
    });
}
const [DUAL, EXPIRY] = recipeBlocks(readFileSync(PKG + 'GUIDE.md', 'utf8'));

function replaceOnce(text, find, put) {
    assert.equal(text.split(find).length - 1, 1, 'exactly one match of ' + JSON.stringify(find));
    return text.replace(find, () => put);
}

// ---- as printed ------------------------------------------------------------------------------------
function runBlock(block) {
    const env = { ...process.env };
    for (const k of ['FORCE_COLOR', 'NO_COLOR', 'NODE_OPTIONS', 'NODE_TEST_CONTEXT']) delete env[k];
    const r = spawnSync(process.execPath, ['--input-type=module', '-'],
        { input: block, cwd: PKG, env, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, 'exit status; stderr: ' + r.stderr);
    assert.equal(r.stderr, '', 'stderr is empty');
    return r.stdout;
}
// Each console.log line of the block, with its index and the text of its output comment.
function expectations(block) {
    const out = [];
    block.split('\n').forEach((line, at) => {
        const call = line.indexOf('console.log(');
        if (call < 0) return;
        const c = line.lastIndexOf('// ');
        assert.ok(c > call, 'console.log line has no output comment: ' + line);
        out.push({ at, c: c + 3, want: line.slice(c + 3).replace(/ {2,}\(.*\)\s*$/, '').trimEnd() });
    });
    return out;
}
function compare(block, stdout) {
    const want = expectations(block);
    const got = stdout.split('\n');
    assert.equal(got.pop(), '', 'output ends with a newline');
    assert.equal(got.length, want.length, 'one output line per console.log line');
    want.forEach((w, i) => assert.equal(got[i], w.want, 'output line ' + i));
    return want.length;
}

for (const [name, block, count] of [['dual index', DUAL, 10], ['expiry', EXPIRY, 12]]) {
    test(name + ': the printed block prints what its comments say (control: every comment)', () => {
        const stdout = runBlock(block);
        assert.equal(compare(block, stdout), count);
        expectations(block).forEach((w, i) => {
            const lines = block.split('\n');
            lines[w.at] = lines[w.at].slice(0, w.c) + '__flipped__';
            assert.throws(() => compare(lines.join('\n'), stdout), new RegExp('output line ' + i + '\\b'));
        });
    });
}

// ---- in-process evaluation of the expiry recipe ----------------------------------------------------
// A heap whose peek gives up after a per-operation bound, so that a mutant cannot loop for ever.
class CappedHeap extends BinaryHeap {
    peek() {
        if (++this.peeks > 3 * this.capacity + 8) throw new Error('[step cap] peek');
        return super.peek();
    }
}
const DOORS = ['put', 'renew', 'get', 'remove', 'range', 'sweep'];
const NAMES = ['finite', 'checkExpiry', 'expired', 'liveId', 'drop', ...DOORS, 'tree', 'heap', 'keyOf',
    'valueOf', 'free'];

// Compiles the definitions of a block (no imports, nothing from the marker on); returns a factory.
function compile(block) {
    const lines = block.split('\n');
    assert.equal(lines.filter((l) => l === '// --- demo ---').length, 1, 'one demo marker line');
    const defs = lines.slice(0, lines.indexOf('// --- demo ---')).filter((l) => !/^import\s/.test(l));
    const body = '"use strict";\n' + defs.join('\n') + '\nreturn { ' + NAMES.join(', ') +
        ', get freeCount() { return freeCount; } };';
    const fn = new Function('BinaryHeap', 'Treap', body);
    return () => {
        const s = fn(CappedHeap, Treap);
        s.heap.peeks = 0;
        for (const name of DOORS) {
            const raw = s[name];
            s[name] = (...args) => { s.heap.peeks = 0; return raw(...args); };
        }
        return s;
    };
}
const SIZES = [4, 32];
const atCap = (block, cap) => (cap === 4 ? block : replaceOnce(block, 'const CAP = 4;', 'const CAP = ' + cap + ';'));

// ---- model run -------------------------------------------------------------------------------------
function lcg(seed) {
    let state = seed >>> 0;
    return (n) => {
        state = (Math.imul(state, 0x19660D) + 0x3C6EF35F) >>> 0;
        return Math.floor((state / 4294967296) * n);    // the high bits
    };
}
const norm = (k) => k + 0;                              // -0 and 0 are the same key
const fail = (name, message) => ({ err: { name, message } });

// The RULES: a row is expired when expiry <= now; an expired row stays until something removes it.
function modelSweep(rows, now) {
    let n = 0;
    for (const [k, r] of rows) if (r.expiry <= now) { rows.delete(k); n++; }
    return n;
}
function modelApply(rows, cap, op) {
    const { fn, key, value, expiry, now, lo, hi } = op;
    if (fn === 'sweep') return { ret: modelSweep(rows, now) };
    if (fn === 'range') {
        const keys = [...rows].filter(([k, r]) => k >= lo && k <= hi && r.expiry > now).map(([k]) => k);
        return { ret: keys.sort((a, b) => a - b) };
    }
    if ((fn === 'put' || fn === 'renew') && expiry <= now) return fail('RangeError', 'expiry must be after now');
    const row = rows.get(key);
    const live = row !== undefined && row.expiry > now;
    if (fn === 'get') return { ret: live ? row.value : undefined };
    if (fn === 'remove') { rows.delete(key); return { ret: live }; }
    if (fn === 'renew') { if (live) row.expiry = expiry; return { ret: live }; }
    if (live) { row.value = value; row.expiry = expiry; return { ret: false }; }
    rows.delete(key);                                    // an expired row of this key counts as new
    if (rows.size === cap && modelSweep(rows, now) === 0) return fail('RangeError', 'full');
    rows.set(key, { value, expiry });
    return { ret: true };
}
function realApply(s, op) {
    const { fn, key, value, expiry, now, lo, hi } = op;
    const args = fn === 'put' ? [key, value, expiry, now] : fn === 'renew' ? [key, expiry, now]
        : fn === 'range' ? [lo, hi, now] : fn === 'sweep' ? [now] : [key, now];
    try {
        const ret = s[fn](...args);
        return { ret: fn === 'range' ? ret.map(norm) : ret };
    } catch (e) {
        if (/\[step cap\]/.test(e.message)) throw e;
        return fail(e.name, e.message);
    }
}
function checkState(s, rows, cap, at) {
    assert.equal(s.freeCount, cap - rows.size, at + ': free count');
    assert.equal(s.tree.size, rows.size, at + ': tree size');
    assert.equal(s.heap.size, rows.size, at + ': heap size');
    const ids = [];
    s.tree.forEach((key, id) => ids.push(id));
    assert.equal(new Set([...s.free.slice(0, s.freeCount), ...ids]).size, cap, at + ': free + live ids');
    for (const id of [...s.free.slice(0, s.freeCount), ...ids]) assert.ok(id >= 0 && id < cap, at + ': id range');
    for (const [k, r] of rows) {
        const id = s.tree.get(k);
        assert.ok(id !== undefined, at + ': tree holds key ' + k);
        assert.equal(norm(s.keyOf[id]), k, at + ': keyOf');
        assert.equal(s.valueOf[id], r.value, at + ': value');
        assert.equal(s.heap.keyOf(id), r.expiry, at + ': expiry');
    }
}
const COUNTERS = ['fullRefused', 'fullSweptRoom', 'putExpired', 'putExpiredFull', 'renewEarlier', 'renewLater',
    'renewExpired', 'idReuse', 'atBoundary'];

function modelRun(block, cap, steps) {
    const s = compile(atCap(block, cap))();
    const rows = new Map(), used = new Set(), seen = Object.fromEntries(COUNTERS.map((c) => [c, 0]));
    const ops = lcg(0x5EED0001 + cap), keyRng = lcg(0xC0FFEE + cap);
    const keys = [-0];
    for (let i = 0; i < 3 * cap; i++) keys.push((i - cap) / 3);     // negative, 0, not exact in float32
    let now = 0;
    for (let step = 0; step < steps; step++) {
        if (ops(100) < 15) now += 1 + ops(2);
        const pick = ops(100), rawKey = keys[keyRng(keys.length)];
        const fn = pick < 45 ? 'put' : pick < 60 ? 'renew' : pick < 72 ? 'get' : pick < 82 ? 'remove'
            : pick < 92 ? 'range' : 'sweep';
        const expiry = now + 1 + (ops(3) === 0 ? ops(3) : ops(2 * cap + 4));
        const lo = keys[keyRng(keys.length)], hi = keys[keyRng(keys.length)];
        const op = { fn, key: rawKey, value: ops(1000) / 7, expiry, now, lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
        const key = norm(rawKey);
        const row = rows.get(key), live = row !== undefined && row.expiry > now;
        const keyed = fn === 'put' || fn === 'renew' || fn === 'get' || fn === 'remove';
        if (keyed && row && row.expiry === now) seen.atBoundary++;
        if (fn === 'sweep' && [...rows.values()].some((r) => r.expiry === now)) seen.atBoundary++;
        if (fn === 'put' && row && !live) { seen.putExpired++; if (rows.size === cap) seen.putExpiredFull++; }
        if (fn === 'renew' && live && expiry < row.expiry) seen.renewEarlier++;
        if (fn === 'renew' && live && expiry > row.expiry) seen.renewLater++;
        if (fn === 'renew' && row && !live) seen.renewExpired++;
        const wasFull = rows.size === cap && row === undefined;
        const want = modelApply(rows, cap, { ...op, key });
        const got = realApply(s, op);
        const at = 'cap ' + cap + ' step ' + step + ' ' + fn;
        assert.deepStrictEqual(got, want, at + ': result');
        checkState(s, rows, cap, at);
        if (fn === 'put' && want.err && want.err.message === 'full') seen.fullRefused++;
        if (fn === 'put' && wasFull && want.ret === true) seen.fullSweptRoom++;
        if (fn === 'put' && want.ret === true) {
            const id = s.tree.get(key);
            if (used.has(id)) seen.idReuse++;
            used.add(id);
        }
    }
    return seen;
}
function checkModel(block) {
    return SIZES.map((cap) => modelRun(block, cap, cap === 4 ? 6000 : 20000));
}

test('expiry: seeded model run at CAP 4 and 32, state equal after every step', (t) => {
    checkModel(EXPIRY).forEach((seen, i) => {
        t.diagnostic('CAP ' + SIZES[i] + ' ' + JSON.stringify(seen));
        for (const c of COUNTERS) assert.ok(seen[c] > 0, 'CAP ' + SIZES[i] + ': ' + c + ' reached');
    });
});

// ---- named rows ------------------------------------------------------------------------------------
// The two sides agree and every id is either free or live.
function inSync(s) {
    const ids = [];
    s.tree.forEach((key, id) => ids.push(id));
    assert.equal(s.heap.size, ids.length, 'heap and tree size');
    assert.equal(s.freeCount, 4 - ids.length, 'free count');
    assert.equal(new Set([...s.free.slice(0, s.freeCount), ...ids]).size, 4, 'free + live ids');
}

function rowBoundary(block) {
    const make = compile(block);
    const one = () => { const s = make(); assert.equal(s.put(1, 10, 20, 0), true); return s; };
    assert.equal(one().get(1, 19), 10);
    assert.equal(one().renew(1, 30, 19), true);
    assert.equal(one().remove(1, 19), true);
    assert.equal(one().put(1, 11, 30, 19), false);
    assert.equal(one().sweep(19), 0);
    const s = one();
    assert.equal(s.get(1, 20), undefined);
    assert.equal(s.renew(1, 30, 20), false);
    assert.equal(s.heap.keyOf(s.tree.get(1)), 20, 'a refused renew does not revive the row');
    assert.equal(s.remove(1, 20), false);
    inSync(s);
    assert.equal(one().put(1, 11, 30, 20), true);
    assert.equal(one().sweep(20), 1);
}
test('expiry rows: the boundary now === expiry', () => rowBoundary(EXPIRY));

function rowOrder(block) {
    const make = compile(block);
    const s = make();
    for (const k of [1, 2, 3]) s.put(k, k, 10, 0);
    s.put(4, 4, 20, 0);
    assert.equal(s.sweep(10), 3);
    assert.equal(s.tree.size, 1);
    inSync(s);
    const later = make();
    later.put(1, 1, 20, 0);
    assert.equal(later.renew(1, 40, 0), true);
    assert.equal(later.sweep(20), 0);
    assert.equal(later.sweep(40), 1);
    const earlier = make();
    earlier.put(1, 1, 40, 0);
    assert.equal(earlier.put(1, 2, 15, 0), false);
    assert.equal(earlier.sweep(15), 1);
    assert.equal(make().sweep(5), 0, 'sweep on an empty store');
}
test('expiry rows: equal times, renew earlier and later, empty sweep', () => rowOrder(EXPIRY));

function rowReuse(block) {
    const s = compile(block)();
    s.put(1, 1, 10, 0);
    for (const k of [2, 3, 4]) s.put(k, k, 100, 0);       // full, so only one id can come free
    const id = s.tree.get(1);
    assert.equal(s.remove(1, 0), true);
    assert.equal(s.put(5, 50, 100, 0), true);
    assert.equal(s.tree.get(5), id, 'the id is reused');
    assert.equal(s.sweep(10), 0, 'the old time passes and the new row stays');
    assert.equal(s.get(5, 10), 50);
    inSync(s);
    assert.throws(() => s.put(6, 6, 100, 10), { name: 'RangeError', message: 'full' });
    assert.equal(s.put(5, 51, 90, 10), false, 'a live row is updated while full');
    assert.equal(s.renew(2, 120, 10), true);
    inSync(s);
}
test('expiry rows: a reused id ignores the old time; a full store', () => rowReuse(EXPIRY));

test('expiry rows: a sweep inside the user\'s own rangeIter throws on the next step, sides in sync', () => {
    const s = compile(EXPIRY)();
    s.put(1, 1, 10, 0);
    s.put(2, 2, 100, 0);
    s.put(3, 3, 100, 0);
    const it = s.tree.rangeIter(0, 10);
    assert.equal(it.next().value, 1);
    assert.equal(s.sweep(10), 1);
    assert.throws(() => it.next(), /mutated during iteration/);
    inSync(s);
});

test('expiry rows: 1000 fill and sweep cycles leave both sides empty', () => {
    const s = compile(EXPIRY)();
    for (let c = 0; c < 1000; c++) {
        const now = c * 10;
        for (let i = 0; i < 4; i++) assert.equal(s.put(c * 4 + i, i, now + 1 + (i % 3), now), true);
        assert.equal(s.sweep(now + 9), 4);
    }
    assert.equal(s.tree.size, 0);
    assert.equal(s.heap.size, 0);
    assert.equal(s.freeCount, 4);
    inSync(s);
});

test('expiry rows: Number.MAX_VALUE never expires in practice, Infinity is refused', () => {
    const s = compile(EXPIRY)();
    s.put(1, 5, Number.MAX_VALUE, 0);
    assert.equal(s.get(1, 1e300), 5);
    assert.equal(s.sweep(1e300), 0);
    assert.throws(() => s.put(2, 1, Infinity, 0), { name: 'TypeError', message: 'expiry must be a finite number' });
    assert.equal(s.sweep(Number.MAX_VALUE), 1);
    inSync(s);
});

// ---- refused inputs --------------------------------------------------------------------------------
function dump(o) {
    if (ArrayBuffer.isView(o)) return Array.from(o);
    if (o === null || typeof o !== 'object') return o;
    return Object.fromEntries(Object.keys(o).filter((k) => k !== 'peeks').map((k) => [k, dump(o[k])]));
}
const snapshot = (s) => ({ tree: dump(s.tree), heap: dump(s.heap), free: dump(s.free), freeCount: s.freeCount,
    keyOf: dump(s.keyOf), valueOf: dump(s.valueOf) });
function refused(s, fn, args, name, message) {
    const before = snapshot(s), what = fn + '(' + args.map(String).join(', ') + ')';
    let err;
    try { s[fn](...args); } catch (e) { err = e; }
    assert.ok(err, what + ' is refused');
    assert.deepStrictEqual(snapshot(s), before, what + ' changes nothing');
    assert.equal(err.name, name, what);
    assert.equal(err.message, message, what);
}
const BAD = [NaN, Infinity, -Infinity, '5', undefined, null, 5n, Symbol()];
const BAD_BOUND = BAD.filter((x) => x !== Infinity && x !== -Infinity);

function rowRefused(block) {
    const make = compile(block);
    const s = make();
    s.put(1, 100, 100, 0);                                  // live at time 10
    s.put(2, 200, 5, 0);                                    // expired at time 10, not swept
    const finite = (n) => n + ' must be a finite number';
    const targets = [1, 2, 3];                              // live, expired, new
    const shapes = {
        put: [['key', 'value', 'expiry', 'now'], (k) => [k, 7, 50, 10]],
        renew: [['key', 'expiry', 'now'], (k) => [k, 50, 10]],
        get: [['key', 'now'], (k) => [k, 10]],
        remove: [['key', 'now'], (k) => [k, 10]],
        sweep: [['now'], () => [10]],
    };
    for (const [fn, [params, good]] of Object.entries(shapes)) {
        params.forEach((p, i) => {
            for (const bad of BAD) {
                for (const k of p === 'key' || fn === 'sweep' ? [1] : targets) {
                    const args = good(k);
                    args[i] = bad;
                    refused(s, fn, args, 'TypeError', finite(p));
                }
            }
        });
    }
    for (const k of targets) {
        for (const expiry of [10, 9]) {
            refused(s, 'put', [k, 7, expiry, 10], 'RangeError', 'expiry must be after now');
            refused(s, 'renew', [k, expiry, 10], 'RangeError', 'expiry must be after now');
        }
    }
    for (const bad of BAD) refused(s, 'range', [0, 9, bad], 'TypeError', finite('now'));
    for (const bad of BAD_BOUND) {
        const msg = '[lite-logn] Treap rangeIter bound must be a number (not NaN), got ' + String(bad);
        refused(s, 'range', [bad, 9, 10], 'TypeError', msg);
        refused(s, 'range', [0, bad, 10], 'TypeError', msg);
    }
    refused(s, 'range', [9, 0, 10], 'RangeError', '[lite-logn] Treap rangeIter needs lo <= hi, got lo=9 hi=0');
    assert.deepStrictEqual(s.range(-Infinity, Infinity, 10), [1], 'infinite bounds are accepted');
    const full = make();
    for (const k of [1, 2, 3, 4]) full.put(k, k, 100, 0);
    refused(full, 'put', [5, 5, 100, 10], 'RangeError', 'full');
}
test('expiry rows: every refused input leaves every raw column unchanged', () => rowRefused(EXPIRY));

// ---- mutants of the expiry recipe ------------------------------------------------------------------
const MUTANTS = [
    ['renew without changeKey', '  heap.changeKey(id, expiry);\n', ''],
    ['put-update without changeKey', '    heap.changeKey(live, expiry);\n', ''],
    ['drop without heap.remove', '  heap.remove(id);\n', ''],
    ['drop without tree.delete', '  tree.delete(keyOf[id]);\n', ''],
    ['id freed twice', '  free[freeCount++] = id;\n}', '  free[freeCount++] = id;\n  free[freeCount++] = id;\n}'],
    ['<= to < in expired', 'return heap.keyOf(id) <= now;', 'return heap.keyOf(id) < now;'],
    ['renew via tree.get', '  const id = liveId(key, now);\n  if (id === undefined) return false;\n',
        '  liveId(key, now);\n  const id = tree.get(key);\n  if (id === undefined) return false;\n'],
    ['remove computes wasLive after the drop',
        '  const wasLive = liveId(key, now) !== undefined;\n  const id = tree.get(key);\n' +
        '  if (id !== undefined) drop(id);\n  return wasLive;',
        '  liveId(key, now);\n  const id = tree.get(key);\n  if (id !== undefined) drop(id);\n' +
        '  return liveId(key, now) !== undefined;'],
    ['drop(old) omitted', 'if (old !== undefined) drop(old);', ''],
    ['checkExpiry <= to <', 'if (expiry <= now)', 'if (expiry < now)'],
    ['finite(now) removed from sweep', 'function sweep(now) {\n  finite(\'now\', now);\n', 'function sweep(now) {\n'],
    ['sweep while to if', 'while (heap.size > 0 && expired(', 'if (heap.size > 0 && expired('],
    ['sweep before validation in put', 'function put(key, value, expiry, now) {\n',
        'function put(key, value, expiry, now) {\n  sweep(now);\n'],
];
const CHECKS = [['model run', checkModel], ['row boundary', rowBoundary], ['row order', rowOrder],
    ['row reuse/full', rowReuse], ['row refused', rowRefused]];

// The first check that fails by assertion or step cap, with how; null when every check passes.
function killer(block) {
    compile(block);                                  // a SyntaxError escapes here: never a kill
    for (const [name, check] of CHECKS) {
        try { check(block); } catch (e) {
            if (e instanceof assert.AssertionError) return name + ' (AssertionError: ' + e.message.split('\n')[0] + ')';
            if (/\[step cap\]/.test(e.message)) return name + ' ([step cap])';
        }
    }
    return null;
}

test('expiry mutants: each is killed; the unmutated text passes the same checks', (t) => {
    for (const [name, check] of CHECKS) assert.doesNotThrow(() => check(EXPIRY), name);
    const survivors = [];
    for (const [name, find, put] of MUTANTS) {
        const how = killer(replaceOnce(EXPIRY, find, put));
        t.diagnostic(name + ' -> ' + how);
        if (how === null) survivors.push(name);
    }
    assert.deepStrictEqual(survivors, []);
});

// ---- dual index ------------------------------------------------------------------------------------
function compileDual(block) {
    const lines = block.split('\n');
    const end = lines.findIndex((l) => l.startsWith('for (const k of [50'));
    assert.ok(end > 0, 'the demo starts with the seeding loop');
    const defs = lines.slice(0, end).filter((l) => !/^import\s/.test(l));
    const fn = new Function('CuckooMap', 'SortedArray',
        '"use strict";\n' + defs.join('\n') + '\nreturn { put, remove, point, side };');
    return (Hash = CuckooMap) => fn(Hash, SortedArray);
}
// A hash whose placement always fails: the one write that can still throw after the checks.
class FullHash extends CuckooMap {
    set() { throw new Error('no place'); }
}
const DUAL_CAP = 8;
const DUAL_KEYS = Array.from({ length: 20 }, (_, i) => (i - 5) * 3);

function contents(s) {
    const side = [];
    for (let i = 0; i < s.side.size; i++) side.push([s.side.keyAt(i), s.side.get(s.side.keyAt(i))]);
    const point = DUAL_KEYS.filter((k) => s.point.has(k)).map((k) => [k, s.point.get(k)]);
    return { side, point, pointSize: s.point.size };
}
const expected = (model) => {
    const rows = [...model].sort((a, b) => a[0] - b[0]);
    return { side: rows, point: rows, pointSize: rows.length };
};
function outcome(fn) {
    try { return { ret: fn() }; } catch (e) { return fail(e.name, e.message); }
}
function checkDual(block) {
    const s = compileDual(replaceOnce(block, 'const CAP = 1024;', 'const CAP = ' + DUAL_CAP + ';'))();
    const model = new Map(), ops = lcg(0xD0A1), keyRng = lcg(0xBEEF);
    const seen = { putNew: 0, update: 0, removed: 0, absent: 0, full: 0 };
    for (let step = 0; step < 4000; step++) {
        const k = DUAL_KEYS[keyRng(DUAL_KEYS.length)], v = ops(1000), at = 'step ' + step + ' key ' + k;
        if (ops(3) > 0) {
            const full = !model.has(k) && model.size === DUAL_CAP;
            seen[full ? 'full' : model.has(k) ? 'update' : 'putNew']++;
            if (!full) model.set(k, v);
            assert.deepStrictEqual(outcome(() => s.put(k, v)),
                full ? fail('RangeError', 'full') : { ret: undefined }, at + ': put');
        } else {
            seen[model.has(k) ? 'removed' : 'absent']++;
            assert.deepStrictEqual(outcome(() => s.remove(k)), { ret: model.delete(k) }, at + ': remove');
        }
        assert.deepStrictEqual(contents(s), expected(model), at + ': both indexes');
    }
    // refused calls, on a store with room and then on a full one
    for (const filled of [2, DUAL_CAP]) {
        for (const k of DUAL_KEYS) { s.remove(k); model.delete(k); }
        for (const k of DUAL_KEYS.slice(0, filled)) { s.put(k, k); model.set(k, k); }
        const cases = [];
        for (const k of [NaN, 1.5, '1', 2 ** 53]) cases.push([k, 1, 'TypeError', 'key must be a safe integer']);
        for (const v of [NaN, Infinity, '1']) {
            for (const k of [DUAL_KEYS[0], DUAL_KEYS[19]]) cases.push([k, v, 'TypeError', 'value must be finite']);
        }
        if (filled === DUAL_CAP) cases.push([DUAL_KEYS[19], 1, 'RangeError', 'full']);
        for (const [k, v, name, message] of cases) {
            const what = 'put(' + String(k) + ', ' + String(v) + ')';
            assert.deepStrictEqual(outcome(() => s.put(k, v)), fail(name, message), what);
            assert.deepStrictEqual(contents(s), expected(model), what + ' changes neither index');
        }
    }
    // the hash is written first, so its failure leaves the side index alone
    const f = compileDual(block)(FullHash);
    assert.deepStrictEqual(outcome(() => f.put(1, 1)), fail('Error', 'no place'), 'the failure reaches the caller');
    assert.deepStrictEqual(contents(f), expected(new Map()), 'a failed placement writes neither index');
    return seen;
}

test('dual index: seeded run against a Map; a refused or failed put changes neither index', (t) => {
    const seen = checkDual(DUAL);
    t.diagnostic(JSON.stringify(seen));
    for (const [name, n] of Object.entries(seen)) assert.ok(n > 0, name + ' reached');
});

test('dual index mutants: each is killed by the same check', () => {
    const mutants = [
        ['side.delete missing', 'const b = side.delete(k);', 'const b = a;'],
        ['no capacity pre-check',
            'if (!point.has(k) && side.size >= side.capacity) throw new RangeError(\'full\');', ''],
        ['side index written before the hash',
            '  point.set(k, v); // the write that can still fail (placement) goes first\n  side.set(k, v);',
            '  side.set(k, v);\n  point.set(k, v);'],
        ['no finite-value check', 'if (!Number.isFinite(v)) throw new TypeError(\'value must be finite\');', ''],
    ];
    for (const [name, find, put] of mutants) {
        const mutated = replaceOnce(DUAL, find, put);
        compileDual(mutated);                        // a SyntaxError escapes here: never a kill
        assert.throws(() => checkDual(mutated), assert.AssertionError, name);
    }
});
