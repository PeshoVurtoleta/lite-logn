/**
 * @zakkster/lite-logn -- @zakkster/lite-utils 1.4.1 integration (exact devDependency).
 *
 * (a) resolver: version pin + fail-closed; (b) sha256 pins of the six scripts this package uses
 * (+ a one-byte teeth row); (c) bytecode-budget --self-test; (d) THE GATE: bytecode-budget --max on
 * test/v8/drv-hot.mjs; (e) teeth: max = measured - 1 exits 1 (OVER) per function; (f) revert check:
 * the frozen 1.5.1 build (9eb484c, _lcgNext = 36 bytes) must exit 1; (g) import-audit gate + control:
 * import-audit.sh on the live LogN.js must end VERDICT CLEAN, and a copy with one global assignment
 * appended must end VERDICT DIRTY (a `G` record naming it).
 *
 * Tier: DETERMINISTIC (bytecode length does not depend on tier-up timing). The maxima are a property
 * of ONE V8, so rows (d)-(f) are pinned to node v26.8.2 and skip with a reason elsewhere. Maxima were
 * MEASURED once in report mode (bytecode-budget --fn _lcgNext,_arcHash,alloc,free) on v26.8.2 and
 * equal the measured lengths. Only bytecode-budget --max (d) and import-audit (g) are gates; the diff
 * tools and code-size-diff are REPORTED (npm run v8:*), never part of npm test.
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
    'inlining-budget-diff.sh': '085e4f6b589f52f9b574083695207a1931989554cd2f2c98310f1a31b004957a',
    'deopt-diff.sh': 'fc66f071d1ce2ad5ba9a4e49d63b14392366fafdc60de9fecba6f908debf9772',
    'allocation-diff.sh': '1f143332f0e79b0b524685c65c225365465d84d5a9ec6912dcae3e86989bd2d0',
    'import-audit.sh': 'b52adee78c0eefe8937ea0248046e2abe9b1f0164f8c7e5797bde24ff9e28f25',
    'code-size-diff.sh': '8539ac0fdf3de2e884a49bfd2015366106d5ab9d37f575fd9fdcd86e504cd5a8',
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
