/**
 * @zakkster/lite-logn -- @zakkster/lite-utils 1.4.1 integration (exact devDependency).
 *
 * (a) resolver: version pin + fail-closed; (b) sha256 pins of the seven scripts this package uses
 * (+ a one-byte teeth row); (c) bytecode-budget --self-test; (d) THE GATE: bytecode-budget --max on
 * test/v8/drv-hot.mjs; (e) teeth: max = measured - 1 exits 1 (OVER) per function; (f) revert check:
 * the frozen 1.5.1 build (9eb484c, _lcgNext = 36 bytes) must exit 1; (g) import-audit gate + control:
 * import-audit.sh on the live LogN.js must end VERDICT CLEAN, and a copy with one global assignment
 * appended must end VERDICT DIRTY (a `G` record naming it); (h) RI-3: the eight BinaryHeap hot bodies
 * on test/v8/drv-binheap.mjs, each "1 match(es)" at its measured length, with teeth and controls (see
 * section (h) below); (i) the eight QuadHeap hot bodies on test/v8/drv-quadheap.mjs, same shape, plus the
 * 460 / 920 inline budget (see section (i) below); (j) the four BPlusTree doors set / delete / has / rank at
 * their exact lengths, each <= 75 (see section (j) below).
 *
 * Tier: DETERMINISTIC (bytecode length does not depend on tier-up timing). The maxima are a property
 * of ONE V8, so rows (d)-(f), (h), (i) and (j) (all but the rows that read no length -- the heap-work layout
 * controls, the (i) budget control and the drv-quadheap line -- which run on every node) are pinned to
 * node v26.8.2 and skip with a reason elsewhere. Maxima were
 * MEASURED once in report mode (bytecode-budget --fn _lcgNext,_arcHash,alloc,free) on v26.8.2 and
 * equal the measured lengths. Only bytecode-budget --max (d), (h), (i) and import-audit (g) are gates;
 * the diff tools and code-size-diff are REPORTED (npm run v8:*), never part of npm test.
 *
 * Row (g) tier: DETERMINISTIC (import-audit's verdict is, per its llms.txt). The claim gated is
 * `sideEffects: false` (package.json / llms.txt / README): importing LogN.js yields no G / H / E / L /
 * M / P record, i.e. no change in import-audit's watched set (globals, watched prototypes and statics,
 * env keys, process listeners, node:fs / node:url / node:async_hooks exports, V8 protectors, open
 * handles; what it cannot see: lite-utils LEDGER #182). It runs on
 * node majors 24, 26, 27 (the tool refuses others) and is NOT pinned to v26.8.2: the verdict is not a
 * V8 byte count.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LITE_UTILS_VERSION, liteUtilsScript } from './tools/lite-utils.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const DRIVER = join(ROOT, 'test', 'v8', 'drv-hot.mjs');
// the frozen 1.5.1 build is read from git history (not from the gitignored .handoff/) and its bytes pinned
const FROZEN_REF = '9eb484c30ae126ecd1e7ea0be17d40e248959ccf';
const FROZEN_SHA256 = '0fe83886a761201dd7eba1ee83feafd8ba8a8430e8983bfb835f5481f104a2ef';
const PINNED_NODE = 'v26.8.2';
// measured on v26.8.2 (report mode, driver drv-hot.mjs): _lcgNext 27, _arcHash 77, alloc 50, free 37
const MEASURED = { _lcgNext: 27, _arcHash: 77, alloc: 50, free: 37 };
const FNS = Object.keys(MEASURED);
const TIMEOUT = 180000;

const PINS = {
    'bytecode-budget.sh': 'deeee04c9bfc46c7a0ec366c4e4ec4e64bbfd2a4baabf34191f58c10c4588288',
    'inlining-budget-diff.sh': '085e4f6b589f52f9b574083695207a1931989554cd2f2c98310f1a31b004957a',
    'deopt-diff.sh': 'fc66f071d1ce2ad5ba9a4e49d63b14392366fafdc60de9fecba6f908debf9772',
    'allocation-diff.sh': '1f143332f0e79b0b524685c65c225365465d84d5a9ec6912dcae3e86989bd2d0',
    'import-audit.sh': 'b52adee78c0eefe8937ea0248046e2abe9b1f0164f8c7e5797bde24ff9e28f25',
    'code-size-diff.sh': '8539ac0fdf3de2e884a49bfd2015366106d5ab9d37f575fd9fdcd86e504cd5a8',
    'alloc-per-op.mjs': '4c16982b7082436da4d7c1218fe4944504ead891b4181e1dca568061333ebd09',
};
const sha = (b) => createHash('sha256').update(b).digest('hex');

function bashOk() {
    const r = spawnSync('bash', ['--version'], { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' });
    // only a missing bash is a skip; a timeout / EAGAIN / bad exit must not become one
    return !(r.error && r.error.code === 'ENOENT');
}
const nodeMajor = Number(process.versions.node.split('.')[0]);
function spawnSkip() {
    if (process.platform === 'win32') return 'win32: the lite-utils tools are bash scripts';
    if (!bashOk()) return 'bash is missing';
    if (nodeMajor < 22) return 'node ' + process.version + ' < 22 (lite-utils engines node >= 22)';
    return false;
}
function gateSkip() {
    const s = spawnSkip();
    if (s) return s;
    if (process.version !== PINNED_NODE) return 'maxima pinned for node ' + PINNED_NODE + ' only, this is ' + process.version;
    return false;
}

function auditSkip() {
    const s = spawnSkip();
    if (s) return s;
    if (![24, 26, 27].includes(nodeMajor)) return 'import-audit measures node majors 24, 26, 27 only (this is ' + process.version + ')';
    return false;
}

function script(name) {
    const s = liteUtilsScript(ROOT, name);
    assert.ok(s.ok, s.why);
    return s.path;
}
function bb(args, env) {
    return spawnSync('bash', [script('bytecode-budget.sh'), ...args], {
        encoding: 'utf8', timeout: TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT,
        env: { ...process.env, LOGN_LIB: join(ROOT, 'LogN.js'), ...(env || {}) },
    });
}
function maxArg(delta) { return FNS.map((f) => f + '=' + (MEASURED[f] + delta)).join(','); }
function gate(maxes, driver, env) {
    return bb(['--node', process.execPath, '--max', maxes, '--node-version', PINNED_NODE, driver], env);
}
const out = (r) => String(r.stdout) + String(r.stderr);

// ---- (a) resolver ----------------------------------------------------------------------------
test('resolver: pinned version is exactly 1.4.1 and the installed package matches', () => {
    assert.equal(LITE_UTILS_VERSION, '1.4.1');
    const pj = JSON.parse(readFileSync(join(ROOT, 'node_modules', '@zakkster', 'lite-utils', 'package.json'), 'utf8'));
    assert.equal(pj.version, '1.4.1');
    const mine = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.equal(mine.devDependencies['@zakkster/lite-utils'], '1.4.1', 'exact devDependency');
    assert.equal(mine.dependencies, undefined, 'dependencies must stay absent');
    for (const f of Object.keys(PINS)) assert.equal(liteUtilsScript(ROOT, f).ok, true, f);
});

test('resolver: fails closed (temp root without node_modules, bad root, unknown tool, path escape)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-lu-'));
    try {
        const r = liteUtilsScript(tmp, 'bytecode-budget.sh');
        assert.equal(r.ok, false);
        assert.match(r.why, /^lite-utils missing: /);
        assert.equal(liteUtilsScript('relative/root', 'bytecode-budget.sh').ok, false);
        assert.equal(liteUtilsScript(ROOT, 'no-such-tool.sh').ok, false);
        assert.equal(liteUtilsScript(ROOT, '../package.json').ok, false);
        // wrong version in a staged package dir: the previous pin (1.0.0, a stale install) and a patch
        // neighbour (1.4.2, so a major.minor-only compare cannot pass) must each be refused
        const d = join(tmp, 'node_modules', '@zakkster', 'lite-utils');
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, 'bytecode-budget.sh'), '#!/bin/bash\n');
        for (const v of ['1.0.0', '1.4.2']) {
            writeFileSync(join(d, 'package.json'), JSON.stringify({ name: '@zakkster/lite-utils', version: v }));
            const w = liteUtilsScript(tmp, 'bytecode-budget.sh');
            assert.equal(w.ok, false, v);
            assert.equal(w.why, 'lite-utils version ' + v + ' at ' + d + ', want exactly 1.4.1');
        }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// ---- (b) sha256 pins -------------------------------------------------------------------------
// Provenance: @zakkster/lite-utils 1.4.1 as installed by `npm i -D --save-exact @zakkster/lite-utils@1.4.1`
// (2026-12-06); each pin also equals `git show v1.4.1:<file> | shasum -a 256` in ../LiteUtils (tag v1.4.1 =
// c315b02), an independent source. bytecode-budget.sh is byte-identical to 1.0.0 (same pin), so the gate
// maxima below were not re-measured. Bump with the devDependency, never to pass.
for (const [name, want] of Object.entries(PINS)) {
    test('sha256 pin: ' + name + ' (lite-utils 1.4.1)', () => {
        assert.equal(sha(readFileSync(script(name))), want);
    });
}
test('sha256 pin has teeth: a one-byte mutation changes the hash', () => {
    const buf = readFileSync(script('bytecode-budget.sh'));
    const b = Buffer.from(buf);
    b[b.length >> 1] ^= 1;
    assert.notEqual(sha(b), PINS['bytecode-budget.sh']);
    assert.equal(sha(buf), PINS['bytecode-budget.sh']);
});

// ---- (c)-(f) spawning rows -------------------------------------------------------------------
test('bytecode-budget --self-test exits 0', { skip: spawnSkip() }, () => {
    const r = bb(['--self-test']);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /^self-test: \d+ check\(s\) ok$/m);
});

test('GATE: bytecode-budget --max _lcgNext=27,_arcHash=77,alloc=50,free=37 on drv-hot.mjs exits 0 (WITHIN)', { skip: gateSkip() }, () => {
    const r = gate(maxArg(0), DRIVER);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /^VERDICT WITHIN$/m);
    // every function was actually measured (exactly one match), so a vanished function cannot pass
    for (const f of FNS) assert.match(out(r), new RegExp('^  ' + f + ': 1 match\\(es\\): \\d+$', 'm'));
    for (const f of FNS) assert.match(out(r), new RegExp('^  ' + f + ': WITHIN ', 'm'));
});

for (const fn of FNS) {
    test('teeth: --max ' + fn + '=' + (MEASURED[fn] - 1) + ' (measured - 1) exits 1 (OVER)', { skip: gateSkip() }, () => {
        const m = FNS.map((f) => f + '=' + (f === fn ? MEASURED[f] - 1 : MEASURED[f])).join(',');
        const r = gate(m, DRIVER);
        assert.equal(r.status, 1, out(r));
        assert.match(out(r), /^VERDICT OVER$/m);
        assert.match(out(r), new RegExp('^  ' + fn + ': OVER ', 'm'));
    });
}

function frozenSkip() {
    const g = gateSkip();
    if (g) return g;
    const r = gitShow();
    return r.skip || false;
}
// `git show 9eb484c:LogN.js` with cwd = package root. skip only for a missing git or an absent commit.
let gitCache = null;
function gitShow() {
    if (gitCache) return gitCache;
    const r = spawnSync('git', ['show', FROZEN_REF + ':LogN.js'], { cwd: ROOT, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 });
    if (r.error && r.error.code === 'ENOENT') return (gitCache = { skip: 'git is missing' });
    if (r.error || r.status === null) throw new Error('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    if (r.status !== 0) {
        const err = String(r.stderr);
        if (/unknown revision|bad object|invalid object name|not a valid object|bad revision|not a git repository/i.test(err)) {
            return (gitCache = { skip: 'commit ' + FROZEN_REF + ' is absent (shallow clone or no git history): ' + err.trim().split('\n')[0] });
        }
        throw new Error('git show failed (' + r.status + '): ' + err);
    }
    return (gitCache = { buf: r.stdout });
}

test('revert check: the same gate on the frozen 1.5.1 build (git show 9eb484c:LogN.js, _lcgNext = 36) exits 1', { skip: frozenSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-frozen-'));
    try {
        const buf = gitShow().buf;
        assert.equal(sha(buf), FROZEN_SHA256, 'git show ' + FROZEN_REF + ':LogN.js bytes differ from the pin');
        const f = join(tmp, 'LogN.js');
        writeFileSync(f, buf);
        const r = gate(maxArg(0), DRIVER, { LOGN_LIB: f });
        assert.equal(r.status, 1, out(r));
        assert.match(out(r), /^VERDICT OVER$/m);
        assert.match(out(r), /_lcgNext: 1 match\(es\): 36/);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// fail-open pin: an inherited LOGN_LIB must not select the code under test (bb() forces the live LogN.js)
test('env pin: an exported LOGN_LIB=<frozen build> does not change the GATE result', { skip: frozenSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-envpin-'));
    const prev = process.env.LOGN_LIB;
    try {
        const f = join(tmp, 'LogN.js');
        writeFileSync(f, gitShow().buf);
        process.env.LOGN_LIB = f;
        const r = gate(maxArg(0), DRIVER);
        assert.equal(r.status, 0, out(r));
    } finally {
        if (prev === undefined) delete process.env.LOGN_LIB; else process.env.LOGN_LIB = prev;
        rmSync(tmp, { recursive: true, force: true });
    }
});

// ---- (g) import-audit gate + must-fail control ------------------------------------------------
// The module is an explicit absolute argument and the node is process.execPath: neither an env var
// nor PATH picks the build or the node binary (bash itself is still found through PATH; LEDGER #61). A timeout / spawn error is a FAIL, never a skip.
function audit(mod) {
    return spawnSync('bash', [script('import-audit.sh'), '--node', process.execPath, '--timeout', '60', mod], {
        encoding: 'utf8', timeout: 300000, killSignal: 'SIGKILL', cwd: ROOT,
    });
}
const sha8 = (b) => sha(b).slice(0, 8);

test('GATE: import-audit on the live LogN.js ends VERDICT CLEAN (sideEffects: false)', { skip: auditSkip() }, () => {
    const mod = join(ROOT, 'LogN.js');
    const r = audit(mod);
    assert.equal(r.error, undefined, String(r.error));
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /^VERDICT CLEAN$/m);
    // proves WHICH file was audited: the module line carries the absolute path and sha256/8 of its bytes
    const m = out(r).match(/^module  (\S+)  sha256\/8 ([0-9a-f]{8})$/m);
    assert.ok(m, 'no module line in: ' + out(r));
    assert.equal(m[1], mod);
    assert.equal(m[2], sha8(readFileSync(mod)));
});

test('control: import-audit on a copy of LogN.js with an appended global exits 1 VERDICT DIRTY (G record)', { skip: auditSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-audit-'));
    try {
        const f = join(tmp, 'LogN.js');
        writeFileSync(f, Buffer.concat([readFileSync(join(ROOT, 'LogN.js')), Buffer.from('\nglobalThis.__lognImportAuditControl = 1;\n')]));
        const r = audit(f);
        assert.equal(r.error, undefined, String(r.error));
        assert.equal(r.status, 1, out(r));
        assert.match(out(r), /^VERDICT DIRTY$/m);
        assert.match(out(r), /^  G added __lognImportAuditControl x\d+$/m);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// ---- (h) RI-3: BinaryHeap bytecode pin (C3 QuadHeap program, bytecode half of ruling R-1) -------
// The eight BinaryHeap hot bodies keep their bytecode LENGTH while a 4-ary preset is added next to
// them. Their names are not unique in LogN.js (MinMaxHeap.push / _siftUp, the meldable heaps' push
// / remove, any preset), and bytecode-budget counts every compiled function of a name: the gate is
// unambiguous because V8 compiles lazily and test/v8/drv-binheap.mjs constructs BinaryHeap only, so
// every row asserts "1 match(es): N" with N spelled out. Maxima = the lengths MEASURED on v26.8.2
// with drv-binheap.mjs in report mode (2026-12-07, LogN.js 5df09a8 / 06f7b835). Tier: DETERMINISTIC,
// node v26.8.2 only (gateSkip). Teeth and controls: every maximum - 1 -> 8 OVER; drv-heap-collide.mjs
// (+ MinMaxHeap) -> 2 matches for push and _siftUp; one statement added to BinaryHeap.pop in a
// staged copy -> OVER; an exported LOGN_LIB does not pick the build; heap-work's layout check exits 2.
// The staged old build is `git show <full sha of 5df09a8>:LogN.js`, sha256-pinned (never .handoff/).
const BH_DRIVER = join(ROOT, 'test', 'v8', 'drv-binheap.mjs');
const BH_COLLIDE = join(ROOT, 'test', 'v8', 'drv-heap-collide.mjs');
const BH_WORK = join(ROOT, 'test', 'v8', 'heap-work.mjs');
const BH_REF = '5df09a8f0b6ed76542551e14a8a66f0099825a0a';   // v1.5.4
const BH_REF_SHA256 = '06f7b835c61080190078c5e9549225e2c2025ac6e97f40d015a549acb0bc1018';
const BH_MEASURED = { push: 185, pop: 84, changeKey: 221, remove: 201, _siftUp: 117, _siftUpAt: 129, _siftDown: 182, _siftDownAt: 194 };
const BH_FNS = Object.keys(BH_MEASURED);
// the int32 `acc` drv-binheap.mjs prints for BinaryHeap (5 fixed rounds; engine-independent)
const BH_ACC = -200825041;
function bhMax(delta) { return BH_FNS.map((f) => f + '=' + (BH_MEASURED[f] + delta)).join(','); }
// the "  fn: 1 match(es): N" lines of a tool run, in BH_FNS order (a missing or 2-match line is '')
function bhLines(r) {
    return BH_FNS.map((f) => {
        const m = out(r).match(new RegExp('^  ' + f + ': 1 match\\(es\\): \\d+$', 'm'));
        return m ? m[0] : '';
    });
}
const BH_LINES = BH_FNS.map((f) => '  ' + f + ': 1 match(es): ' + BH_MEASURED[f]);
// `node drv-binheap.mjs <lib>`: the build is an explicit argument, the env carries no LOGN_LIB
function bhAcc(lib) {
    const env = { ...process.env };
    delete env.LOGN_LIB;
    delete env.NODE_OPTIONS;
    const r = spawnSync(process.execPath, [BH_DRIVER, lib], { encoding: 'utf8', timeout: TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT, env });
    assert.equal(r.error, undefined, String(r.error));
    assert.equal(r.status, 0, out(r));
    const m = String(r.stdout).match(/^drv-binheap rounds=5 arity=2 acc=(-?\d+)\n$/);
    assert.ok(m, 'no drv-binheap line in: ' + out(r));
    return Number(m[1]);
}
// a copy of the live LogN.js with ONE statement added at the top of BinaryHeap.pop (count-checked)
function bhPopMutant(dir) {
    const src = readFileSync(join(ROOT, 'LogN.js'), 'utf8');
    const cls = 'export class BinaryHeap {';
    const at = src.indexOf(cls);
    assert.ok(at !== -1 && src.indexOf(cls, at + 1) === -1, 'one BinaryHeap class');
    const end = src.indexOf('\nexport class ', at + 1);
    assert.ok(end > at, 'BinaryHeap is followed by another class');
    const find = '    pop() {\n        const n = this._n;\n';
    const body = src.slice(at, end);
    assert.equal(body.split(find).length - 1, 1, 'exactly one BinaryHeap.pop head');
    const mutated = src.slice(0, at) + body.replace(find, find + '        this._version = this._version | 0;\n') + src.slice(end);
    assert.equal(mutated.length, src.length + '        this._version = this._version | 0;\n'.length);
    const f = join(dir, 'LogN.js');
    writeFileSync(f, mutated);
    return f;
}
let bhGitCache = null;
function bhGitShow() {
    if (bhGitCache) return bhGitCache;
    // the commit is asked for on its own: `git show <40 hex>:LogN.js` words an ABSENT commit as "path
    // 'LogN.js' exists on disk, but not in '<sha>'" (git 2.54), which is not a skip pattern
    const opt = { cwd: ROOT, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 };
    const has = spawnSync('git', ['cat-file', '-e', BH_REF], opt);
    if (has.error && has.error.code === 'ENOENT') return (bhGitCache = { skip: 'git is missing' });
    if (has.error || has.status === null) throw new Error('git cat-file failed: ' + (has.error ? has.error.message : 'signal ' + has.signal));
    if (has.status !== 0) {
        const err = String(has.stderr).trim();
        if (has.status === 1 && err === '') return (bhGitCache = { skip: 'commit ' + BH_REF + ' is absent (shallow clone): git cat-file -e exits 1' });
        if (/not a git repository/i.test(err)) return (bhGitCache = { skip: 'no git history: ' + err.split('\n')[0] });
        throw new Error('git cat-file failed (' + has.status + '): ' + err);
    }
    const r = spawnSync('git', ['show', BH_REF + ':LogN.js'], opt);
    if (r.error || r.status === null) throw new Error('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    if (r.status !== 0) throw new Error('git show failed (' + r.status + '): ' + String(r.stderr));
    return (bhGitCache = { buf: r.stdout });
}
function bhFrozenSkip() {
    const g = gateSkip();
    if (g) return g;
    return bhGitShow().skip || false;
}

test('GATE (RI-3): bytecode-budget --max ' + bhMax(0) + ' on drv-binheap.mjs exits 0, every name 1 match(es) at its measured length', { skip: gateSkip() }, () => {
    const r = gate(bhMax(0), BH_DRIVER);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /^VERDICT WITHIN$/m);
    // exactly one match per name AND the exact length: a second same-named body, a vanished function
    // or a SHORTER body cannot pass (--max alone is one-sided)
    assert.deepEqual(bhLines(r), BH_LINES, out(r));
    for (const f of BH_FNS) assert.match(out(r), new RegExp('^  ' + f + ': WITHIN ', 'm'));
    assert.equal(bhAcc(join(ROOT, 'LogN.js')), BH_ACC);
});

test('teeth (RI-3): every maximum - 1 (' + bhMax(-1) + ') exits 1 with 8 OVER', { skip: gateSkip() }, () => {
    const r = gate(bhMax(-1), BH_DRIVER);
    assert.equal(r.status, 1, out(r));
    assert.match(out(r), /^VERDICT OVER$/m);
    for (const f of BH_FNS) {
        assert.match(out(r), new RegExp('^  ' + f + ': OVER -- length\\(s\\) ' + BH_MEASURED[f] + ' > max ' + (BH_MEASURED[f] - 1) + '$', 'm'));
    }
    assert.equal((out(r).match(/^  \S+: OVER /mg) || []).length, 8);
    assert.equal((out(r).match(/^  \S+: WITHIN /mg) || []).length, 0);
});

test('control (RI-3): drv-heap-collide.mjs (BinaryHeap + MinMaxHeap) reads push and _siftUp as 2 match(es), the other six as 1', { skip: gateSkip() }, () => {
    const r = bb(['--node', process.execPath, '--fn', BH_FNS.join(','), '--node-version', PINNED_NODE, BH_COLLIDE]);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /^VERDICT REPORTED$/m);
    assert.match(out(r), /^  push: 2 match\(es\): \d+,\d+$/m);
    assert.match(out(r), /^  _siftUp: 2 match\(es\): \d+,\d+$/m);
    const lines = bhLines(r);
    for (let i = 0; i < BH_FNS.length; i++) {
        const f = BH_FNS[i];
        assert.equal(lines[i], f === 'push' || f === '_siftUp' ? '' : BH_LINES[i], f + ' in: ' + out(r));
    }
    // and the gate itself, on that driver, is not WITHIN-with-one-match: the "1 match(es)" assert has teeth
    assert.notDeepEqual(lines, BH_LINES);
});

test('provenance (RI-3): the staged 5df09a8 build (git show, sha256-pinned) prints the same 8 lines and the same acc', { skip: bhFrozenSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-bh-frozen-'));
    try {
        const buf = bhGitShow().buf;
        assert.equal(sha(buf), BH_REF_SHA256, 'git show ' + BH_REF + ':LogN.js bytes differ from the pin');
        const f = join(tmp, 'LogN.js');
        writeFileSync(f, buf);
        const then = gate(bhMax(0), BH_DRIVER, { LOGN_LIB: f });
        assert.equal(then.status, 0, out(then));
        assert.match(out(then), /^VERDICT WITHIN$/m);
        assert.deepEqual(bhLines(then), BH_LINES, out(then));
        const now = gate(bhMax(0), BH_DRIVER);
        assert.deepEqual(bhLines(now), bhLines(then));
        const accThen = bhAcc(f);
        assert.equal(accThen, BH_ACC);
        assert.equal(bhAcc(join(ROOT, 'LogN.js')), accThen);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('mutant (RI-3): one statement added to BinaryHeap.pop in a staged copy exits 1 (pop OVER, the other seven unmoved)', { skip: gateSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-bh-mutant-'));
    try {
        const r = gate(bhMax(0), BH_DRIVER, { LOGN_LIB: bhPopMutant(tmp) });
        assert.equal(r.status, 1, out(r));
        assert.match(out(r), /^VERDICT OVER$/m);
        const m = out(r).match(/^  pop: 1 match\(es\): (\d+)$/m);
        assert.ok(m, out(r));
        assert.ok(Number(m[1]) > BH_MEASURED.pop, 'pop grew: ' + m[1]);
        assert.match(out(r), new RegExp('^  pop: OVER -- length\\(s\\) ' + m[1] + ' > max ' + BH_MEASURED.pop + '$', 'm'));
        const lines = bhLines(r);
        for (let i = 0; i < BH_FNS.length; i++) {
            if (BH_FNS[i] !== 'pop') assert.equal(lines[i], BH_LINES[i]);
        }
        assert.equal((out(r).match(/^  \S+: OVER /mg) || []).length, 1);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// fail-open pin: the mutant above, exported as LOGN_LIB, must not be the build the gate measures
test('env pin (RI-3): an exported LOGN_LIB=<pop mutant> does not change the drv-binheap GATE result', { skip: gateSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-bh-envpin-'));
    const prev = process.env.LOGN_LIB;
    try {
        process.env.LOGN_LIB = bhPopMutant(tmp);
        const r = gate(bhMax(0), BH_DRIVER);
        assert.equal(r.status, 0, out(r));
        assert.match(out(r), /^VERDICT WITHIN$/m);
        assert.deepEqual(bhLines(r), BH_LINES, out(r));
        assert.equal(bhAcc(join(ROOT, 'LogN.js')), BH_ACC);
    } finally {
        if (prev === undefined) delete process.env.LOGN_LIB; else process.env.LOGN_LIB = prev;
        rmSync(tmp, { recursive: true, force: true });
    }
});

// heap-work.mjs fails closed: BinaryHeap declared 4-ary is exit 2 with the layout line, never a number
test('control (RI-3): heap-work.mjs exits 2 when the class is not laid out as the declared arity', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-bh-layout-'));
    try {
        const f = join(tmp, 'drv-wrong-arity.mjs');
        writeFileSync(f, 'import { heapWork } from ' + JSON.stringify(pathToFileURL(BH_WORK).href) + ';\n' +
            'import { BinaryHeap } from ' + JSON.stringify(pathToFileURL(join(ROOT, 'LogN.js')).href) + ';\n' +
            'const arity = Number(process.argv[2]);\n' +
            'console.log(\'acc=\' + heapWork(\'drv-wrong-arity\', BinaryHeap, arity));\n');
        const run = (arity) => spawnSync(process.execPath, [f, String(arity)], { encoding: 'utf8', timeout: TIMEOUT, killSignal: 'SIGKILL', cwd: tmp });
        const bad = run(4);
        assert.equal(bad.status, 2, out(bad));
        assert.equal(bad.stdout, '');
        assert.match(bad.stderr, /^drv-wrong-arity: BinaryHeap must be laid out 4-ary: layoutOf live min \/ max = 2 \/ 2, build min \/ max = 2 \/ 2 /);
        const odd = run(3);
        assert.equal(odd.status, 2, out(odd));
        assert.match(odd.stderr, /^drv-wrong-arity: arity must be 2 or 4 \(got 3\)\n$/);
        const good = run(2);
        assert.equal(good.status, 0, out(good));
        assert.equal(good.stdout, 'acc=' + BH_ACC + '\n');
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// ---- (i) QuadHeap bytecode budget --------------------------------------------------------------
// QuadHeap is the 4-ary preset of BinaryHeap: its own class with its own eight hot bodies under the
// same eight names. test/v8/drv-quadheap.mjs constructs QuadHeap only, so, as in (h), every row
// asserts "1 match(es): N" with N spelled out. Maxima = the lengths MEASURED on v26.8.2 with
// drv-quadheap.mjs in report mode (2026-12-07, LogN.js sha256/8 e8e0d2ae).
// Budget held on top of the pin: each body <= 460 bytes (the tool's `single<=460` TurboFan line),
// and the four bodies of a pop + push pair (pop -> _siftDownAt, push -> _siftUp) <= 920 together.
// Tier: DETERMINISTIC. The rows that read a length are node v26.8.2 only (gateSkip); the budget
// control, the drv-quadheap line and the layout control spawn node only (or nothing) and run on
// every node. `acc` is arity-blind (QuadHeap prints BinaryHeap's BH_ACC), so the drv-quadheap line
// alone cannot tell the class the driver built: the lengths do (_siftDown 314 here, 182 in (h)),
// and heap-work's layout check does (exit 2). Fail-on-old: the staged 5df09a8 build of (h) has no
// QuadHeap export, so the driver exits 2 and the gate reads NO-VERDICT, never WITHIN.
const QH_DRIVER = join(ROOT, 'test', 'v8', 'drv-quadheap.mjs');
const QH_MEASURED = { push: 185, pop: 84, changeKey: 221, remove: 201, _siftUp: 117, _siftUpAt: 129, _siftDown: 314, _siftDownAt: 326 };
const QH_FNS = Object.keys(QH_MEASURED);
const QH_SINGLE_MAX = 460;
const QH_PAIR_MAX = 920;
const QH_PAIR = ['pop', '_siftDownAt', 'push', '_siftUp'];
function qhMax(delta) { return QH_FNS.map((f) => f + '=' + (QH_MEASURED[f] + delta)).join(','); }
const QH_LINES = QH_FNS.map((f) => '  ' + f + ': 1 match(es): ' + QH_MEASURED[f]);
// bhLines() of (h), reused: it reads the lines in BH_FNS order, which must be QH_FNS order
function qhLines(r) {
    assert.deepEqual(QH_FNS, BH_FNS, 'QuadHeap and BinaryHeap gate the same eight names in the same order');
    return bhLines(r);
}
function qhPairSum(m) {
    let sum = 0;
    for (const f of QH_PAIR) sum += m[f];
    return sum;
}
// '' when every length is an integer in [1, 460] and the pop + push pair sums to <= 920, else why
function qhBudgetWhy(m) {
    for (const f of QH_FNS) {
        const n = m[f];
        if (!(Number.isInteger(n) && n >= 1 && n <= QH_SINGLE_MAX)) return f + ' = ' + String(n) + ' is not an integer in [1, ' + QH_SINGLE_MAX + ']';
    }
    const sum = qhPairSum(m);
    if (!(sum <= QH_PAIR_MAX)) return QH_PAIR.join(' + ') + ' = ' + sum + ' > ' + QH_PAIR_MAX;
    return '';
}
// `node drv-quadheap.mjs <lib>`: the build is an explicit argument, the env carries no LOGN_LIB.
// Returns the spawn result (bhAcc() of (h) is bound to drv-binheap.mjs and asserts exit 0).
function qhRun(lib) {
    const env = { ...process.env };
    delete env.LOGN_LIB;
    delete env.NODE_OPTIONS;
    const r = spawnSync(process.execPath, [QH_DRIVER, lib], { encoding: 'utf8', timeout: TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT, env });
    assert.equal(r.error, undefined, String(r.error));
    return r;
}

test('GATE (QuadHeap): bytecode-budget --max ' + qhMax(0) + ' on drv-quadheap.mjs exits 0, every name 1 match(es) at its measured length, each <= 460 and pop + _siftDownAt + push + _siftUp <= 920', { skip: gateSkip() }, () => {
    const r = gate(qhMax(0), QH_DRIVER);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /^VERDICT WITHIN$/m);
    // exactly one match per name AND the exact length (--max alone is one-sided)
    const lines = qhLines(r);
    assert.deepEqual(lines, QH_LINES, out(r));
    for (const f of QH_FNS) assert.match(out(r), new RegExp('^  ' + f + ': WITHIN ', 'm'));
    // the budget, on the lengths the tool printed and on the constants
    const got = {};
    for (const line of lines) {
        const m = line.match(/^  (\S+): 1 match\(es\): (\d+)$/);
        got[m[1]] = Number(m[2]);
    }
    assert.deepEqual(got, QH_MEASURED);
    assert.equal(qhBudgetWhy(got), '');
    assert.equal(qhBudgetWhy(QH_MEASURED), '');
    for (const f of QH_FNS) assert.ok(QH_MEASURED[f] <= 460, f + ' = ' + QH_MEASURED[f]);
    assert.ok(QH_MEASURED.pop + QH_MEASURED._siftDownAt + QH_MEASURED.push + QH_MEASURED._siftUp <= 920);
});

test('budget (QuadHeap): the eight pinned lengths are each <= 460 and pop + _siftDownAt + push + _siftUp = 712 <= 920; 461, a missing name and a sum of 921 are refused', () => {
    assert.equal(qhBudgetWhy(QH_MEASURED), '');
    assert.equal(qhPairSum(QH_MEASURED), 712);
    // must-fail controls: one body one byte over, a vanished name, and four legal bodies summing to 921
    assert.equal(qhBudgetWhy({ ...QH_MEASURED, _siftDownAt: 461 }), '_siftDownAt = 461 is not an integer in [1, 460]');
    assert.equal(qhBudgetWhy({ ...QH_MEASURED, _siftDown: undefined }), '_siftDown = undefined is not an integer in [1, 460]');
    assert.equal(qhBudgetWhy({ ...QH_MEASURED, pop: 460, _siftDownAt: 460, push: 1, _siftUp: 1 }), 'pop + _siftDownAt + push + _siftUp = 922 > 920');
    assert.equal(qhBudgetWhy({ ...QH_MEASURED, pop: 459, _siftDownAt: 460, push: 1, _siftUp: 1 }), 'pop + _siftDownAt + push + _siftUp = 921 > 920');
    assert.equal(qhBudgetWhy({ ...QH_MEASURED, pop: 458, _siftDownAt: 460, push: 1, _siftUp: 1 }), '');
});

test('teeth (QuadHeap): every maximum - 1 (' + qhMax(-1) + ') exits 1 with 8 OVER', { skip: gateSkip() }, () => {
    const r = gate(qhMax(-1), QH_DRIVER);
    assert.equal(r.status, 1, out(r));
    assert.match(out(r), /^VERDICT OVER$/m);
    for (const f of QH_FNS) {
        assert.match(out(r), new RegExp('^  ' + f + ': OVER -- length\\(s\\) ' + QH_MEASURED[f] + ' > max ' + (QH_MEASURED[f] - 1) + '$', 'm'));
    }
    assert.equal((out(r).match(/^  \S+: OVER /mg) || []).length, 8);
    assert.equal((out(r).match(/^  \S+: WITHIN /mg) || []).length, 0);
});

test('drv-quadheap.mjs on the live LogN.js prints "drv-quadheap rounds=5 arity=4 acc=' + BH_ACC + '" (the BinaryHeap acc: acc is arity-blind)', () => {
    const r = qhRun(join(ROOT, 'LogN.js'));
    assert.equal(r.status, 0, out(r));
    const m = String(r.stdout).match(/^drv-quadheap rounds=5 arity=4 acc=(-?\d+)\n$/);
    assert.ok(m, 'no drv-quadheap line in: ' + out(r));
    assert.equal(Number(m[1]), BH_ACC);
});

// what tells the arity apart: QuadHeap declared 2-ary is exit 2 with the layout line, never a number
test('control (QuadHeap): heap-work.mjs exits 2 when QuadHeap is declared 2-ary and runs it as 4-ary', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-qh-layout-'));
    try {
        const f = join(tmp, 'drv-qh-arity.mjs');
        writeFileSync(f, 'import { heapWork } from ' + JSON.stringify(pathToFileURL(BH_WORK).href) + ';\n' +
            'import { QuadHeap } from ' + JSON.stringify(pathToFileURL(join(ROOT, 'LogN.js')).href) + ';\n' +
            'const arity = Number(process.argv[2]);\n' +
            'console.log(\'acc=\' + heapWork(\'drv-qh-arity\', QuadHeap, arity));\n');
        const run = (arity) => spawnSync(process.execPath, [f, String(arity)], { encoding: 'utf8', timeout: TIMEOUT, killSignal: 'SIGKILL', cwd: tmp });
        const bad = run(2);
        assert.equal(bad.status, 2, out(bad));
        assert.equal(bad.stdout, '');
        assert.match(bad.stderr, /^drv-qh-arity: QuadHeap must be laid out 2-ary: layoutOf live min \/ max = 4 \/ 4, build min \/ max = 4 \/ 4 /);
        const good = run(4);
        assert.equal(good.status, 0, out(good));
        assert.equal(good.stdout, 'acc=' + BH_ACC + '\n');
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('fail-on-old (QuadHeap): on the staged 5df09a8 build (git show, sha256-pinned) drv-quadheap.mjs exits 2 "does not export QuadHeap" and the gate reads NO-VERDICT', { skip: bhFrozenSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-qh-frozen-'));
    try {
        const buf = bhGitShow().buf;
        assert.equal(sha(buf), BH_REF_SHA256, 'git show ' + BH_REF + ':LogN.js bytes differ from the pin');
        const f = join(tmp, 'LogN.js');
        writeFileSync(f, buf);
        const r = qhRun(f);
        assert.equal(r.status, 2, out(r));
        assert.equal(r.stdout, '');
        assert.ok(r.stderr.includes('drv-quadheap: ' + pathToFileURL(f).href + ' does not export QuadHeap\n'), out(r));
        // through the tool the same build is exit 2 NO-VERDICT: a missing class can never read WITHIN
        const g = gate(qhMax(0), QH_DRIVER, { LOGN_LIB: f });
        assert.equal(g.status, 2, out(g));
        assert.match(out(g), /^VERDICT NO-VERDICT$/m);
        assert.equal((out(g).match(/^  \S+: WITHIN /mg) || []).length, 0);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// ---- (j) BPlusTree doors ------------------------------------------------------------------------
// set / delete / has / rank are doors: each stores its arguments in a typed slot and returns the call of a
// private body (_put / _remove / _has / _rank), so a caller's inlining budget is charged the door alone.
// Gate: each door has its exact length on v26.8.2 and is <= 75. Red when a door grows or shrinks by a byte,
// is renamed away, or stops calling its body. bytecode-budget gives no verdict for names Node's own code
// also compiles (set), so these rows read the --print-bytecode records and keep the class's own one by
// `_sF64`, a property each door holds with and without its body inlined. test/v8/drv-bplus.mjs calls set
// and delete but neither has nor rank, so a temp wrapper imports it unchanged and then calls those two.
const BP_DRIVER = join(ROOT, 'test', 'v8', 'drv-bplus.mjs');
const BP_MEASURED = { set: 56, delete: 40, has: 40, rank: 40 };
const BP_BODY = { set: '_put', delete: '_remove', has: '_has', rank: '_rank' };
const BP_DOORS = Object.keys(BP_MEASURED);
const BP_MAX = 75;
// one line per door that is over its maximum, in the words of bytecode-budget
function bpOver(lengths, max) {
    return BP_DOORS.filter((f) => !(lengths[f] <= max[f])).map((f) => f + ': OVER -- ' + lengths[f] + ' > ' + max[f]);
}
function bpWrapper(dir) {
    const f = join(dir, 'drv-bplus-reads.mjs');
    writeFileSync(f, 'import ' + JSON.stringify(pathToFileURL(BP_DRIVER).href) + ';\n' +
        'import { pathToFileURL } from \'node:url\';\n' +
        'const { BPlusTree } = await import(pathToFileURL(process.argv[2]).href);\n' +
        'const t = new BPlusTree(64);\n' +
        'for (let i = 0; i < 64; i++) t.set(i + 0.5, i);\n' +
        'let n = 0;\n' +
        'for (let i = 0; i < 64; i++) n += (t.has(i + 0.5) ? 1 : 0) + t.rank(i + 0.5);\n' +
        'console.log(\'reads=\' + n);\n');
    return f;
}
// { lengths, out }: the one BPlusTree record of each door on `lib`, and the two lines the drivers print
function bpRead(lib, dir) {
    const env = { ...process.env };
    for (const k of ['LOGN_LIB', 'NODE_OPTIONS', 'NODE_V8_COVERAGE', 'NODE_COMPILE_CACHE']) delete env[k];
    const wrapper = bpWrapper(dir);
    const lengths = {};
    const records = {};
    let printed = null;
    for (const fn of BP_DOORS) {
        const r = spawnSync(process.execPath,
            ['--no-flush-bytecode', '--print-bytecode', '--print-bytecode-filter=' + fn, wrapper, lib],
            { encoding: 'utf8', timeout: TIMEOUT, killSignal: 'SIGKILL', cwd: ROOT, env, maxBuffer: 64 << 20 });
        assert.equal(r.error, undefined, String(r.error));
        assert.equal(r.status, 0, r.stderr);
        const lines = String(r.stdout).match(/^(drv-bplus rounds=5 acc=-?\d+|reads=\d+)$/mg);
        assert.equal(lines && lines.length, 2, 'the drivers did not finish on ' + lib);
        printed = lines.join('\n');
        const head = '[generated bytecode for function: ' + fn + ' ';
        const own = String(r.stdout).split(/(?=\[generated bytecode for function: )/)
            .filter((x) => x.startsWith(head) && /#_sF64\b/.test(x));
        assert.equal(own.length, 1, fn + ': BPlusTree records');
        records[fn] = own[0];
        lengths[fn] = Number(own[0].match(/Bytecode length: (\d+)/)[1]);
    }
    return { lengths, records, out: printed };
}
// a staged copy of LogN.js in which each door's `return this._x();` is the body of _x as a block
function bpDoorless(dir) {
    const src = readFileSync(join(ROOT, 'LogN.js'), 'utf8');
    const cls = 'export class BPlusTree {';
    const count = (text, find) => text.split(find).length - 1;
    if (count(src, cls) !== 1) throw new Error('doorless: want one BPlusTree class');
    const at = src.indexOf(cls);
    const next = src.indexOf('\nexport class ', at + 1);
    const end = next === -1 ? src.length : next;
    let body = src.slice(at, end);
    for (const fn of BP_DOORS) {
        const call = 'return this.' + BP_BODY[fn] + '();';
        const head = '\n    ' + BP_BODY[fn] + '() {\n';
        if (count(body, call) !== 1 || count(body, head) !== 1) throw new Error('doorless: ' + fn);
        const from = body.indexOf(head) + head.length;
        const to = body.indexOf('\n    }\n', from);
        if (to === -1) throw new Error('doorless: no end of ' + BP_BODY[fn]);
        const block = '{\n' + body.slice(from, to) + '\n        }';
        body = body.replace(call, () => block);
    }
    const f = join(dir, 'LogN.js');
    writeFileSync(f, src.slice(0, at) + body + src.slice(end));
    return f;
}

test('GATE (BPlusTree doors): set 56, delete 40, has 40, rank 40 bytes, one own record each, all <= 75',
    { skip: gateSkip() }, () => {
        const tmp = mkdtempSync(join(tmpdir(), 'logn-bp-'));
        try {
            const r = bpRead(join(ROOT, 'LogN.js'), tmp);
            assert.deepEqual(r.lengths, BP_MEASURED);
            for (const f of BP_DOORS) assert.match(r.records[f], new RegExp('#' + BP_BODY[f] + '\\b'), f);
            assert.deepEqual(bpOver(r.lengths, BP_MEASURED), []);
            assert.deepEqual(bpOver(r.lengths, { set: BP_MAX, delete: BP_MAX, has: BP_MAX, rank: BP_MAX }), []);
        } finally { rmSync(tmp, { recursive: true, force: true }); }
    });

test('teeth (BPlusTree doors): a maximum of length - 1 reads OVER for every door', { skip: gateSkip() }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'logn-bp-teeth-'));
    try {
        const { lengths } = bpRead(join(ROOT, 'LogN.js'), tmp);
        assert.deepEqual(bpOver(lengths, { set: 55, delete: 39, has: 39, rank: 39 }),
            ['set: OVER -- 56 > 55', 'delete: OVER -- 40 > 39', 'has: OVER -- 40 > 39', 'rank: OVER -- 40 > 39']);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('control (BPlusTree doors): with each body inlined into its door, all four are over 75',
    { skip: gateSkip() }, () => {
        const tmp = mkdtempSync(join(tmpdir(), 'logn-bp-doorless-'));
        try {
            const max = { set: BP_MAX, delete: BP_MAX, has: BP_MAX, rank: BP_MAX };
            const now = bpRead(join(ROOT, 'LogN.js'), tmp);
            const doorless = bpRead(bpDoorless(tmp), tmp);
            for (const f of BP_DOORS) assert.doesNotMatch(doorless.records[f], new RegExp('#' + BP_BODY[f] + '\\b'), f);
            assert.equal(bpOver(doorless.lengths, max).length, 4, JSON.stringify(doorless.lengths));
            // the staged copy is a working tree: the drivers print the same two lines on it
            assert.equal(doorless.out, now.out);
            console.log('doorless lengths ' + JSON.stringify(doorless.lengths));
        } finally { rmSync(tmp, { recursive: true, force: true }); }
    });
