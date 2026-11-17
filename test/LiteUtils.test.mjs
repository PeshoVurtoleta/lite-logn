/**
 * @zakkster/lite-logn -- @zakkster/lite-utils 1.0.0 integration (exact devDependency).
 *
 * (a) resolver: version pin + fail-closed; (b) sha256 pins of the four scripts this package uses
 * (+ a one-byte teeth row); (c) bytecode-budget --self-test; (d) THE GATE: bytecode-budget --max on
 * test/v8/drv-hot.mjs; (e) teeth: max = measured - 1 exits 1 (OVER) per function; (f) revert check:
 * the frozen 1.5.1 build (9eb484c, _lcgNext = 36 bytes) must exit 1.
 *
 * Tier: DETERMINISTIC (bytecode length does not depend on tier-up timing). The maxima are a property
 * of ONE V8, so rows (d)-(f) are pinned to node v26.8.2 and skip with a reason elsewhere. Maxima were
 * MEASURED once in report mode (bytecode-budget --fn _lcgNext,_arcHash,alloc,free) on v26.8.2 and
 * equal the measured lengths. Only bytecode-budget --max is a gate; the diff tools are
 * REPORTED (npm run v8:*), never part of npm test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
    'inlining-budget-diff.sh': '7a5cf99b317495fa32594b5fc598a346fdbdbeac64e31554c20dfc10a89eb4a1',
    'deopt-diff.sh': '95e12a28e55c3c353a3d8f9be5bb07c89a2ac4260e6e97311de7a2f39155400f',
    'allocation-diff.sh': 'cfcaa43a450150374898694bb6df6aa243c2cc6ee7947e4276d9fb811b888423',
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
test('resolver: pinned version is exactly 1.0.0 and the installed package matches', () => {
    assert.equal(LITE_UTILS_VERSION, '1.0.0');
    const pj = JSON.parse(readFileSync(join(ROOT, 'node_modules', '@zakkster', 'lite-utils', 'package.json'), 'utf8'));
    assert.equal(pj.version, '1.0.0');
    const mine = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.equal(mine.devDependencies['@zakkster/lite-utils'], '1.0.0', 'exact devDependency');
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
        // wrong version in a staged package dir
        const d = join(tmp, 'node_modules', '@zakkster', 'lite-utils');
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, 'package.json'), JSON.stringify({ name: '@zakkster/lite-utils', version: '1.0.1' }));
        writeFileSync(join(d, 'bytecode-budget.sh'), '#!/bin/bash\n');
        const w = liteUtilsScript(tmp, 'bytecode-budget.sh');
        assert.equal(w.ok, false);
        assert.match(w.why, /want exactly 1\.0\.0/);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// ---- (b) sha256 pins -------------------------------------------------------------------------
// Provenance: @zakkster/lite-utils 1.0.0 as installed by `npm i -D --save-exact`. The deopt-diff pin
// equals LiteRingBuffer's independently recorded pin. Bump with the devDependency, never to pass.
for (const [name, want] of Object.entries(PINS)) {
    test('sha256 pin: ' + name + ' (lite-utils 1.0.0)', () => {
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
