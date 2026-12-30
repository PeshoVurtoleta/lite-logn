/**
 * @zakkster/lite-logn -- SELF-TESTS of the stage-G allocation gate harness.
 *
 *   npm run test:perf:harness      (node --test test/perf/Harness.test.mjs; in `verify`)
 *
 * The Kinds gate (Kinds.mjs / Kinds.test.mjs / Lanes.mjs) is code too. This file proves
 * its boundary behavior with scratch lanes whose box count is KNOWN (they box the way
 * the G3 teeth do; one allocates literals instead; none touches LogN.js), injected
 * through the default-off LOGN_INJECT hook (fixtures/HarnessInject.mjs), plus a fake shard
 * (fixtures/FakeShard.mjs) run through Lanes.mjs's default-off LOGN_LANES_SELFTEST hook.
 *
 *   (a) a lane that boxes once per op, normal shard, no BOUNDARY entry     -> RED
 *   (b) a lane that boxes every other op (and every third op)              -> RED (ZERO = 2)
 *   (c) a BOUNDARY lane reading k+1 boxes -> RED; exactly k boxes -> GREEN (k = 1, 2)
 *   (d) a stale BOUNDARY entry (k >= 1, reads 0) fails the stale check; one that MAY_READ_ZERO names
 *       does not, and its budget still fails at k+1 boxes
 *   (e) a shard missing CALIB / CALIBEND, emitting 0 lanes or the wrong count -> Lanes fails
 *   (f) an ni- shard without --max-inlined-bytecode-size=0 fails its flag assert
 *   (g) a shard without the pinned semi-space, with concurrent recompilation or with
 *       allocation-site pretenuring fails its flag assert
 *   (h) a B1 that drifts more than DRIFT_GUARD (15% at kMax=2) across the shard fails
 *   (m) a lane that allocates an object and an array literal per op and keeps them alive
 *       for a while -> RED (reads about 0 when allocation-site pretenuring is on, LEDGER #82)
 *   (n) an ni- lane that declares `exact` and reads 0 or k+1 boxes -> its exact test fails
 * plus static checks of the S7k budget math and of the G-EXIT record against the registry, and
 * the flag handling of the torture re-exec (`--bootstrap-only`).
 *
 * Every child is spawned up front, in parallel; the tests are assertions over the output.
 * REPO-ONLY dev infra: not in package.json files[].
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {
    budgetK, laneK, budgetFor, BOUNDARY, LANES, SHARDS, SHARDS_KINDS, SHARDS_NOINLINE,
    expectedCells, INJECTED, DRIFT_GUARD, driftGuardFor, registryKMax, staleZeroBoundary,
} from './Kinds.mjs';
import { computeDiff } from './RedDiff.mjs';
// The twin-rule exports are read through the NAMESPACE, so this file still links against a Kinds.mjs
// that predates them: a revert check then fails the twin tests below one by one, by name, instead of
// failing the whole file at import.
import * as KINDS from './Kinds.mjs';
// Flags.mjs is read through its namespace for the same reason (pretenuringOff, stripTorturePins).
import * as FLAGS from './Flags.mjs';
import * as LOGN from '../../LogN.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const INJECT = path.join(HERE, 'fixtures', 'HarnessInject.mjs');
const FAKE = path.join(HERE, 'fixtures', 'FakeShard.mjs');
const KINDS_TEST = 'test/perf/Kinds.test.mjs';
const LANES_JS = 'test/perf/Lanes.mjs';

const MAXS = '--max-semi-space-size=4';
const MINS = '--min-semi-space-size=4';
const NCR = '--no-concurrent-recompilation';
const NOINL = '--max-inlined-bytecode-size=0';
const NASP = '--no-allocation-site-pretenuring';
const PIN = [MAXS, MINS, NCR, NASP];

function run(args, env, timeoutMs) {
    return new Promise((resolve) => {
        const envAll = { ...process.env, ...env };
        delete envAll.NODE_TEST_CONTEXT;               // the child is its own test run
        // Colourless children: an inherited FORCE_COLOR (IDE runners, CI) makes the spec reporter wrap
        // the pass / fail glyphs in ANSI escapes, so the verdict parser below would read every test as
        // undefined. NO_COLOR pins plain output whatever the parent environment is.
        delete envAll.FORCE_COLOR;
        envAll.NO_COLOR = '1';
        for (const k of Object.keys(env)) if (env[k] === undefined) delete envAll[k];
        const child = spawn(process.execPath, args, { cwd: ROOT, env: envAll, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '', timedOut = false;
        // Timeout guard: if the torture re-exec ever loops (an override survives the strip),
        // this kills the whole tree instead of hanging the harness. A pass must finish well
        // under it. SIGKILL the group so nested re-execs die too.
        const timer = timeoutMs ? setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* gone */ } }, timeoutMs) : null;
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.on('close', (code) => { if (timer) clearTimeout(timer); resolve({ code, out, err, timedOut }); });
    });
}

const TORTURE = 'test/torture.mjs';
const ANSI = /\x1b\[[0-9;]*m/g;                   // SGR colour escapes (\x1b = ESC)

// One injected Kinds.test.mjs shard, parsed: LANE rows by id, node:test verdicts by name
// (the spec reporter, as Lanes.mjs runs it, passes the LANE / CALIB lines through raw).
async function shard(id, flags, inject = INJECT) {
    const r = await run(['--expose-gc', ...flags, '--test', '--test-reporter=spec', KINDS_TEST],
        { LOGN_SHARD: id, LOGN_INJECT: inject });
    const lanes = {};
    const tap = {};
    let calib = null, calibEnd = null, injectLine = null;
    for (const raw of r.out.split('\n')) {
        const line = raw.replace(ANSI, '');            // belt and braces: strip any colour that slips through
        if (line.startsWith('LANE\t')) {
            const p = line.split('\t');
            lanes[p[2]] = { kind: p[3], k: p[4], scav: +p[5], budget: +p[6], verdict: p[7] };
        } else if (line.startsWith('CALIB\t')) calib = line;
        else if (line.startsWith('CALIBEND\t')) calibEnd = line;
        else if (line.startsWith('INJECT\t')) injectLine = line;
        // spec reporter: "\u2714 name (1.2ms)" = pass, "\u2716 name (1.2ms)" = fail.
        const m = /^\s*(\u2714|\u2716) (.*) \([\d.]+ms\)\s*$/.exec(line);
        if (m && !(m[2] in tap)) tap[m[2]] = m[1] === '\u2714';
    }
    return { ...r, lanes, tap, calib, calibEnd, inject: injectLine };
}
function tapOf(res, prefix) {
    for (const name of Object.keys(res.tap)) if (name.indexOf(prefix) === 0) return res.tap[name];
    return undefined;
}
function num(line, key) {
    const m = new RegExp(key + '=(\\d+)').exec(line || '');
    return m ? +m[1] : NaN;
}
function lanes(mode, extraEnv) {
    return run([LANES_JS], { LOGN_LANES_SELFTEST: 'fenwick:' + FAKE, LOGN_FAKE_MODE: mode, ...extraEnv });
}

// The injection module of case (n), written to a temporary folder: one ni- shard, every lane k = 1.
//   Inj.exactOne  -- 1 box,   exact -> budget GREEN, exact test PASS (control)
//   Inj.exactZero -- 0 boxes, exact -> budget GREEN, exact test FAIL
//   Inj.exactTwo  -- 2 boxes, exact -> budget RED,   exact test FAIL
//   Inj.plainZero -- 0 boxes, no `exact` -> budget GREEN, no exact test
const EXACT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'logn-exact-'));
const EXACT_INJECT = path.join(EXACT_DIR, 'ExactInject.mjs');
fs.writeFileSync(EXACT_INJECT, `
export default function inject({ LANES, SIG, SHARDS, NOINLINE_FLAGS, CHUNK, INMASK, SINKMASK }) {
    const make = () => ({ box: [{}, {}] });
    const boxes = (n) => (st, IN, base, sink, si) => {
        const b = st.box;
        let a = 0;
        for (let j = 0; j < CHUNK; j++) {
            const t = (base + j) | 0;
            for (let i = 0; i < n; i++) b[i] = IN[(t + i) & INMASK];
            a += t;
        }
        sink[si & SINKMASK] = a;
    };
    const lane = (id, n, exact) => {
        SIG[id] = [1, 'none'];
        LANES.push({ id, io: 'doubleIO', group: 'ni-inj-exact', kinds: ['frac'], make, run: boxes(n), exact });
    };
    lane('Inj.exactOne', 1, true);
    lane('Inj.exactZero', 0, true);
    lane('Inj.exactTwo', 2, true);
    lane('Inj.plainZero', 0, undefined);
    SHARDS['ni-inj-exact'] = { groups: ['ni-inj-exact'], flags: NOINLINE_FLAGS.slice() };
}
`);

// ---- spawn everything in parallel -------------------------------------------
const [
    sMain, sStale, sMayZero, sDrift, sDefer, sTwin, sRing, sNiOk, sNiNoFlag, sNoMin, sNoMax, sNoNcr, sNoNasp,
    sNaspOverride, sNiOverride, sExact,
    lOk, lNoCalib, lNoEnd, lZero, lShort, lLong, lExit1, lLeak,
    tUnderscore, tMarkerGuard, tSemiOnly, tSemiMarker, tAllMarker, tLateOn,
] = await Promise.all([
    shard('inj', PIN),
    shard('inj-stale', PIN),
    shard('inj-mayzero', PIN),
    shard('inj-drift', PIN),
    shard('inj-defer', PIN),
    shard('inj-twin', PIN),
    shard('inj-ring', PIN),
    shard('ni-inj', [...PIN, NOINL]),
    shard('ni-inj', PIN),
    // each of these four drops exactly ONE flag of PIN
    shard('inj-tiny', [MAXS, NCR, NASP]),
    shard('inj-tiny', [MINS, NCR, NASP]),
    shard('inj-tiny', [MAXS, MINS, NASP]),
    shard('inj-tiny', [MAXS, MINS, NCR]),
    shard('inj-tiny', [...PIN, '--allocation_site_pretenuring']),
    shard('ni-inj', [...PIN, NOINL, '--max-inlined-bytecode-size=460']),
    shard('ni-inj-exact', [...PIN, NOINL], EXACT_INJECT),
    lanes('ok'),
    lanes('nocalib'),
    lanes('nocalibend'),
    lanes('zero'),
    lanes('short'),
    lanes('long'),
    lanes('exit1'),
    lanes('ok', { LOGN_INJECT: INJECT }),
    // torture re-exec: an UNDERSCORE-spelled semi-space flag must be stripped, so the
    // child is pinned and the re-exec resolves once (no loop). The `--bootstrap-only` argv
    // token (forwarded through the re-exec) exits right after the bootstrap with the
    // sentinel 3 (never 0). A 30 s timeout guards against a regression loop.
    run(['--expose-gc', '--max_semi_space_size=8', TORTURE, '--bootstrap-only'], {}, 30000),
    // torture recursion guard: a child that is STILL unpinned with the marker set must
    // fail closed (exit 1), never re-exec again.
    run(['--expose-gc', TORTURE], { LOGN_TORTURE_REEXEC: '1' }, 30000),
    // the semi-space pins alone (what `npm run torture` passes): one re-exec adds the third flag.
    run(['--expose-gc', MINS, MAXS, TORTURE, '--bootstrap-only'], {}, 30000),
    // the same flags in a process that already carries the marker: fail closed, no second re-exec.
    run(['--expose-gc', MINS, MAXS, TORTURE, '--bootstrap-only'], { LOGN_TORTURE_REEXEC: '1' }, 30000),
    // all three flags + the marker: exit 3 shows it never tried to re-exec (that path exits 1 here).
    run(['--expose-gc', MINS, MAXS, NASP, TORTURE, '--bootstrap-only'], { LOGN_TORTURE_REEXEC: '1' }, 30000),
    // a later underscore-spelled override turns pretenuring back on: the re-exec must strip it.
    run(['--expose-gc', MINS, MAXS, NASP, '--allocation_site_pretenuring', TORTURE, '--bootstrap-only'], {}, 30000),
]);

fs.rmSync(EXACT_DIR, { recursive: true, force: true });

// The bootstrap probe is gated on the argv TOKEN, not an env var, and it MUST NOT be able
// to fake a green gate. Prove it directly: a real pinned run with the OLD env var set (and
// no --bootstrap-only) must ignore the env, run the full gate (G9 line present), and exit 1
// on 1.3.0 -- never exit 0 in under a second. Run sequentially (not in the parallel batch)
// so its CPU load cannot perturb the timing-sensitive injected shards above.
const tEnvIgnored = await run(['--expose-gc', MINS, MAXS, NASP, TORTURE],
    { LOGN_TORTURE_BOOTSTRAP_ONLY: '1' }, 420000);

// ---- hook hygiene -----------------------------------------------------------
test('hook: this process is NOT injected (LOGN_INJECT default off)', () => {
    assert.equal(INJECTED, '');
    assert.equal(LANES.some((l) => l.id.indexOf('Inj.') === 0), false);
    assert.equal(SHARDS.inj, undefined);
});
test('hook: an injected shard announces itself and calibrates normally', () => {
    assert.ok(sMain.inject && sMain.inject.indexOf(INJECT) !== -1, 'no INJECT line:\n' + sMain.out);
    assert.ok(/flags=ok/.test(sMain.calib || ''), 'calib: ' + sMain.calib);
    const B1 = num(sMain.calib, 'B1');
    assert.ok(B1 >= 8, 'B1=' + B1);
    assert.equal(tapOf(sMain, 'flags:'), true);
    assert.equal(tapOf(sMain, 'teeth calibration'), true);
    assert.equal(tapOf(sMain, 'scale did not drift'), true);
    assert.equal(tapOf(sMain, 'no stale BOUNDARY'), true);
});
test('hook: Lanes.mjs strips LOGN_INJECT from every child env', () => {
    // FakeShard drops CALIB if it sees LOGN_INJECT, so a leak reads as a malformed shard.
    assert.equal(lLeak.code, 0, lLeak.out + lLeak.err);
    assert.doesNotMatch(lLeak.out, /MALFORMED/);
});

// ---- (a) (b) (c): the budget matrix -----------------------------------------
function expectLane(res, id, verdict, k) {
    const l = res.lanes[id];
    assert.ok(l, id + ' emitted no LANE line:\n' + res.out);
    assert.equal(l.verdict, verdict, id + ' read ' + l.scav + ' vs budget ' + l.budget + ' (' + l.k + ')');
    assert.equal(l.k, 'k' + k, id + ' effective k');
    assert.equal(tapOf(res, id + ' ['), verdict === 'PASS', id + ' node:test verdict');
    return l;
}
test('control: a 0-box lane is GREEN at ZERO (k0, budget 2)', () => {
    const l = expectLane(sMain, 'Inj.clean', 'PASS', 0);
    assert.equal(l.budget, 2);
    assert.ok(l.scav <= 1, 'clean lane read ' + l.scav);
});
test('(a) one box / op, normal shard, not in BOUNDARY -> RED at ZERO', () => {
    const l = expectLane(sMain, 'Inj.oneBox', 'FAIL', 0);
    assert.equal(l.budget, 2);
});
test('(b) one box every other op -> RED at ZERO = 2', () => {
    const l = expectLane(sMain, 'Inj.halfBox', 'FAIL', 0);
    assert.equal(l.budget, 2);
});
test('(b+) one box every third op -> RED at ZERO = 2', () => {
    const l = expectLane(sMain, 'Inj.thirdBox', 'FAIL', 0);
    assert.equal(l.budget, 2);
});
test('(c) BOUNDARY k=1: exactly 1 box GREEN, 2 boxes RED (budget floor(1.5*Bcalib))', () => {
    const Bc = Math.min(num(sMain.calib, 'B1'), num(sMain.calibEnd, 'B1late'));  // conservative scale
    const a = expectLane(sMain, 'Inj.k1exact', 'PASS', 1);
    const b = expectLane(sMain, 'Inj.k1over', 'FAIL', 1);
    assert.equal(a.budget, Math.floor(1.5 * Bc));
    assert.equal(b.budget, Math.floor(1.5 * Bc));
});
test('(c) BOUNDARY k=2: exactly 2 boxes GREEN, 3 boxes RED (budget floor(2.5*Bcalib))', () => {
    const Bc = Math.min(num(sMain.calib, 'B1'), num(sMain.calibEnd, 'B1late'));
    const a = expectLane(sMain, 'Inj.k2exact', 'PASS', 2);
    const b = expectLane(sMain, 'Inj.k2over', 'FAIL', 2);
    assert.equal(a.budget, Math.floor(2.5 * Bc));
    assert.equal(b.budget, Math.floor(2.5 * Bc));
});
test('(a-c) the injected RED lanes turn the shard exit nonzero', () => {
    assert.notEqual(sMain.code, 0);
});

// ---- (d) stale BOUNDARY -----------------------------------------------------
test('(d) a k>=1 BOUNDARY lane that reads 0 fails the stale check', () => {
    const l = sStale.lanes['Inj.staleK1'];
    assert.ok(l, sStale.out);
    assert.equal(l.verdict, 'PASS', 'the lane itself is within budget');
    assert.ok(l.scav <= 2, 'stale lane read ' + l.scav);
    assert.equal(tapOf(sStale, 'no stale BOUNDARY'), false, 'stale check did not fire');
    assert.notEqual(sStale.code, 0);
});

test('(d) a MAY_READ_ZERO lane: 0 or 1 box GREEN and never stale, 2 boxes RED', () => {
    const l = expectLane(sMayZero, 'Inj.mayZero0', 'PASS', 1);
    assert.ok(l.scav <= 2, 'the 0-box lane read ' + l.scav);
    const one = expectLane(sMayZero, 'Inj.mayZero1', 'PASS', 1);
    assert.ok(one.scav > 2, 'the 1-box lane read ' + one.scav);
    expectLane(sMayZero, 'Inj.mayZero2', 'FAIL', 1);
    assert.equal(tapOf(sMayZero, 'no stale BOUNDARY'), true, sMayZero.out);
    assert.notEqual(sMayZero.code, 0);
});
test('MAY_READ_ZERO names exactly one lane, and it is in BOUNDARY', () => {
    assert.deepEqual([...KINDS.MAY_READ_ZERO], ['LCT.pathAggregate(u,v)']);
    for (const id of KINDS.MAY_READ_ZERO) assert.ok(BOUNDARY.has(id), id + ' is not in BOUNDARY');
});

// ---- (i)(j)(k) DEFERRED semantics (ROADMAP 8.4) -----------------------------
test('(i) a RED lane that is DEFERRED passes the gate (verdict DEFER)', () => {
    const l = sDefer.lanes['Inj.deferRed'];
    assert.ok(l, sDefer.out);
    assert.ok(l.scav > l.budget, 'deferRed should read RED, got ' + l.scav + '/' + l.budget);
    assert.equal(l.verdict, 'DEFER', 'a RED deferred lane is DEFER');
    assert.equal(tapOf(sDefer, 'Inj.deferRed ['), true, 'a DEFER lane PASSES node:test');
});
test('(j) a DEFERRED lane that is GREEN fails the gate (verdict UNDEFER, remove it)', () => {
    const l = sDefer.lanes['Inj.deferGreen'];
    assert.ok(l, sDefer.out);
    assert.ok(l.scav <= l.budget, 'deferGreen should read GREEN, got ' + l.scav + '/' + l.budget);
    assert.equal(l.verdict, 'UNDEFER', 'a GREEN deferred lane is UNDEFER');
    assert.equal(tapOf(sDefer, 'Inj.deferGreen ['), false, 'an UNDEFER lane FAILS node:test');
    assert.equal(tapOf(sDefer, 'no stale DEFERRED'), false, 'the stale-DEFERRED check fired');
});
test('(k) a RED lane that is NOT deferred fails the gate (verdict FAIL)', () => {
    const l = sDefer.lanes['Inj.undeferRed'];
    assert.ok(l, sDefer.out);
    assert.ok(l.scav > l.budget, 'undeferRed should read RED, got ' + l.scav + '/' + l.budget);
    assert.equal(l.verdict, 'FAIL', 'a RED non-deferred lane is FAIL');
    assert.equal(tapOf(sDefer, 'Inj.undeferRed ['), false, 'a FAIL lane FAILS node:test');
});
test('(i-k) the DEFERRED shard exits nonzero (the GREEN-deferred + RED-undeferred lanes)', () => {
    assert.notEqual(sDefer.code, 0);
});

// ---- (l) the twin rule, per row (Kinds.test.mjs) ------------------------------
test('(l) control: a twinned lane reading its twin\'s count passes its twin test', () => {
    expectLane(sTwin, 'Inj.twinSame', 'PASS', 1);
    assert.equal(tapOf(sTwin, 'twin: Inj.twinSame [frac]'), true, sTwin.out);
});
test('(l) a twinned lane INSIDE its own k-budget but over twin + ZERO fails its twin test', () => {
    const l = expectLane(sTwin, 'Inj.twinOver', 'PASS', 1);       // the k-budget admits it
    const z = expectLane(sTwin, 'Inj.twinZero', 'PASS', 0);
    assert.ok(l.scav > z.scav + 2, 'twinOver read ' + l.scav + ' beside ' + z.scav);
    assert.equal(tapOf(sTwin, 'twin: Inj.twinOver [frac]'), false, 'the twin rule did not fire');
});
test('(l) a twin that is not a registered lane fails closed', () => {
    expectLane(sTwin, 'Inj.twinGhost', 'PASS', 0);
    assert.equal(tapOf(sTwin, 'twin: Inj.twinGhost [frac]'), false);
});
test('(l) a twin lane that emitted no row of the same kind fails closed', () => {
    expectLane(sTwin, 'Inj.twinNoRow', 'PASS', 0);
    assert.equal(tapOf(sTwin, 'twin: Inj.twinNoRow [frac]'), false);
});
test('(l) an untwinned lane gets no twin test; twin failures alone (no RED row) turn the shard exit nonzero', () => {
    assert.equal(Object.keys(sTwin.lanes).length, 7, sTwin.out);
    assert.equal(tapOf(sTwin, 'twin: Inj.twinBase'), undefined);
    assert.equal(tapOf(sTwin, 'twin: Inj.twinZero'), undefined);
    for (const id of Object.keys(sTwin.lanes)) assert.equal(sTwin.lanes[id].verdict, 'PASS', id);
    assert.notEqual(sTwin.code, 0);
});

// ---- (m) literals that stay alive for a while (LEDGER #82) --------------------
test('(m) an object + an array literal per op, kept in a 2^17-slot ring -> RED at ZERO, >= 8 x B1', () => {
    const l = expectLane(sRing, 'Inj.ringLit', 'FAIL', 0);
    assert.equal(l.budget, 2);
    const B1 = num(sRing.calib, 'B1');
    assert.ok(B1 >= 8, 'B1=' + B1);
    // a 1024-slot ring, which cannot show the missing flag, reads under 8 x B1
    assert.ok(l.scav >= 8 * B1, 'ringLit read ' + l.scav + ' scavenges at B1=' + B1);
    assert.notEqual(sRing.code, 0);
});

// ---- (n) the exact rule, per row (Kinds.test.mjs) -----------------------------
test('(n) an exact ni- lane: 1 box passes; 0 boxes stay inside the budget and fail; 2 boxes fail', () => {
    const name = (id) => 'exact: ' + id + ' [frac]';
    const one = expectLane(sExact, 'Inj.exactOne', 'PASS', 1);
    assert.ok(one.scav >= 8, 'the 1-box lane read ' + one.scav);
    assert.equal(tapOf(sExact, name('Inj.exactOne')), true, sExact.out);
    const zero = expectLane(sExact, 'Inj.exactZero', 'PASS', 1);
    assert.ok(zero.scav <= 2, 'the 0-box lane read ' + zero.scav);
    assert.equal(tapOf(sExact, name('Inj.exactZero')), false, 'the exact rule did not fire on 0 boxes');
    expectLane(sExact, 'Inj.exactTwo', 'FAIL', 1);
    assert.equal(tapOf(sExact, name('Inj.exactTwo')), false, 'the exact rule did not fire on 2 boxes');
    expectLane(sExact, 'Inj.plainZero', 'PASS', 1);
    assert.equal(tapOf(sExact, 'exact: Inj.plainZero'), undefined, 'a lane without `exact` got an exact test');
    assert.notEqual(sExact.code, 0);
});

// ---- (e) Lanes.mjs integrity checks (fake shard) ----------------------------
test('(e) control: a well-formed fake shard passes Lanes.mjs', () => {
    assert.equal(lOk.code, 0, lOk.out + lOk.err);
    assert.doesNotMatch(lOk.out, /MALFORMED/);
    assert.match(lOk.err, /SELFTEST HOOK ACTIVE/);
});
test('(e) missing CALIB -> Lanes fails', () => {
    assert.equal(lNoCalib.code, 1);
    assert.match(lNoCalib.out, /fenwick: missing CALIB header/);
});
test('(e) missing CALIBEND -> Lanes fails', () => {
    assert.equal(lNoEnd.code, 1);
    assert.match(lNoEnd.out, /fenwick: missing CALIBEND/);
});
test('(e) 0 LANE lines -> Lanes fails', () => {
    assert.equal(lZero.code, 1);
    assert.match(lZero.out, /fenwick: emitted 0 LANE lines/);
});
test('(e) N-1 LANE lines -> Lanes fails', () => {
    const exp = expectedCells('fenwick');
    assert.equal(lShort.code, 1);
    assert.match(lShort.out, new RegExp('fenwick: emitted ' + (exp - 1) + ' cells, expected ' + exp));
});
test('(e) N+1 LANE lines -> Lanes fails', () => {
    const exp = expectedCells('fenwick');
    assert.equal(lLong.code, 1);
    assert.match(lLong.out, new RegExp('fenwick: emitted ' + (exp + 1) + ' cells, expected ' + exp));
});
test('(e) a well-formed shard whose child exits nonzero -> Lanes fails', () => {
    assert.equal(lExit1.code, 1);
    assert.doesNotMatch(lExit1.out, /MALFORMED/);
});

// ---- (f) (g) flag audits ------------------------------------------------------
test('(f) control: ni- shard WITH --max-inlined-bytecode-size=0 passes its flag assert', () => {
    assert.equal(tapOf(sNiOk, 'flags:'), true, sNiOk.out);
    assert.ok(/noinline=true/.test(sNiOk.calib || ''));
    const l = sNiOk.lanes['Inj.niK1'];
    assert.ok(l && l.k === 'k1' && l.verdict === 'PASS', JSON.stringify(l));
});
test('(f) ni- shard WITHOUT --max-inlined-bytecode-size=0 fails its flag assert', () => {
    assert.equal(tapOf(sNiNoFlag, 'flags:'), false);
    assert.ok(/flags=MISSING/.test(sNiNoFlag.calib || ''));
    assert.notEqual(sNiNoFlag.code, 0);
});
test('(g) shard without --min-semi-space-size=4 fails its flag assert', () => {
    assert.equal(tapOf(sNoMin, 'flags:'), false);
    assert.notEqual(sNoMin.code, 0);
});
test('(g) shard without --max-semi-space-size=4 fails its flag assert', () => {
    assert.equal(tapOf(sNoMax, 'flags:'), false);
    assert.notEqual(sNoMax.code, 0);
});
test('(g) shard without --no-concurrent-recompilation fails its flag assert', () => {
    assert.equal(tapOf(sNoNcr, 'flags:'), false);
    assert.notEqual(sNoNcr.code, 0);
});
test('(g) shard without --no-allocation-site-pretenuring fails its flag assert', () => {
    assert.equal(tapOf(sNoNasp, 'flags:'), false);
    assert.notEqual(sNoNasp.code, 0);
});
test('(g+) shard whose pretenuring-off flag is overridden by a later underscore spelling fails its flag assert', () => {
    assert.equal(tapOf(sNaspOverride, 'flags:'), false);
    assert.notEqual(sNaspOverride.code, 0);
});
test('(g) pretenuringOff reads the EFFECTIVE value in both spellings; absent or `=false` is not off', () => {
    const off = (...argv) => FLAGS.pretenuringOff(FLAGS.parseFlags(argv));
    assert.equal(off(), false, 'absent');
    assert.equal(off(MAXS, MINS, NCR), false, 'absent beside the other flags');
    assert.equal(off('--no-allocation-site-pretenuring'), true, 'dashes');
    assert.equal(off('--no_allocation_site_pretenuring'), true, 'underscores');
    assert.equal(off('--no-allocation-site-pretenuring', '--allocation_site_pretenuring'), false, 'off, then on');
    assert.equal(off('--allocation-site-pretenuring', '--no_allocation_site_pretenuring'), true, 'on, then off');
    assert.equal(off('--allocation-site-pretenuring=false'), false, '=false');
    // the re-exec strip drops the flag in every spelling, and only the flag's own token
    assert.deepEqual(FLAGS.stripTorturePins(['--no-allocation-site-pretenuring', '7', '--allocation_site_pretenuring',
        '--no_allocation_site_pretenuring', NCR, '--max_semi_space_size', '8', MINS]), ['7', NCR]);
});
// Adversarial: V8 takes the LAST occurrence of a flag. A later
// --max-inlined-bytecode-size=460 silently re-enables inlining while the textual
// execArgv regex still finds "=0". The audit must check the EFFECTIVE value.
test('(f+) ni- shard whose =0 is overridden by a later --max-inlined-bytecode-size fails its flag assert', () => {
    assert.equal(tapOf(sNiOverride, 'flags:'), false,
        'flag audit accepted an overridden --max-inlined-bytecode-size (execArgv regex matches the first occurrence)');
});

// ---- (h) drift ----------------------------------------------------------------
// The drift injector is a TIMER (an unref'd background allocator), so under a busy machine it
// can fail to fire inside the late calibration window. The PROPERTY under test is "a shard whose
// scale drifts beyond DRIFT_GUARD fails". Retry the injected shard ALONE (up to 3 more times)
// until the injector actually drifts. Every attempt that drifted must have failed; at least one
// attempt must have drifted.
test('(h) a background allocator drifting B1 > DRIFT_GUARD fails the drift assert', async () => {
    const drifted = (r) => {
        const B1 = num(r.calib, 'B1'), late = num(r.calibEnd, 'B1late');
        return B1 >= 8 && Math.abs(late - B1) > DRIFT_GUARD * B1;
    };
    const attempts = [sDrift];
    while (!drifted(attempts[attempts.length - 1]) && attempts.length < 4) {
        attempts.push(await shard('inj-drift', PIN));
    }
    for (const r of attempts) {
        assert.ok(num(r.calib, 'B1') >= 8, 'B1=' + num(r.calib, 'B1'));
        if (drifted(r)) {
            assert.equal(tapOf(r, 'scale did not drift'), false, 'a drifted shard passed its drift assert');
            assert.notEqual(r.code, 0, 'a drifted shard exited 0');
        }
    }
    const last = attempts[attempts.length - 1];
    assert.ok(drifted(last), 'injection never drifted in ' + attempts.length + ' attempts: ' +
        attempts.map((r) => num(r.calib, 'B1') + '->' + num(r.calibEnd, 'B1late')).join(', '));
});

// ---- static: the S7k budget math ------------------------------------------------
test('S7k: ZERO = 2 at k=0; floor((k+0.5)*B1) for k>=1', () => {
    for (const B1 of [8, 11, 12, 13, 15, 24]) {
        assert.equal(budgetK(0, B1), 2);
        for (let k = 1; k <= 4; k++) assert.equal(budgetK(k, B1), Math.floor((k + 0.5) * B1));
    }
});
test('S7k: at a stable scale, k boxes pass and k+1 boxes fail, every k, every B1 >= 8', () => {
    for (let B1 = 8; B1 <= 64; B1++) {
        assert.ok(B1 > budgetK(0, B1), 'one box passes ZERO at B1=' + B1);
        for (let k = 1; k <= 4; k++) {
            assert.ok(k * B1 <= budgetK(k, B1), 'k=' + k + ' B1=' + B1);
            assert.ok((k + 1) * B1 > budgetK(k, B1), 'k+1 passes: k=' + k + ' B1=' + B1);
        }
    }
});
// The drift guard is DERIVED from the registry's max k (Kinds.mjs), and admits a scale
// in [1-DRIFT_GUARD, 1+DRIFT_GUARD] x B1. Box k+1 must still fail the k budget at the
// WORST admitted (smallest) scale, for every k the registry actually declares. Since
// budgetK(k,B1) ~ (k+0.5)*B1 and a box reads ~B1, the scale-free condition is
// (k+1)*(1-g) > (k+0.5). A future k=3 lane raises kMax, tightens DRIFT_GUARD, and this
// re-derives -- or the guard is too loose and the next test fails.
test('S7k: box k+1 fails at the worst scale the drift guard admits, for the max registered k', () => {
    const kMax = registryKMax();
    const worst = 1 - DRIFT_GUARD;
    for (let k = 1; k <= kMax; k++) {
        assert.ok((k + 1) * worst > (k + 0.5),
            'k=' + k + ': ' + (k + 1) + ' boxes at a ' + worst.toFixed(2) + 'x scale do not exceed the k+0.5 budget ratio');
    }
});
test('S7k: DRIFT_GUARD is derived from kMax and tight enough (g < 0.5/(kMax+1))', () => {
    const kMax = registryKMax();
    assert.equal(DRIFT_GUARD, driftGuardFor(kMax), 'guard not derived from registry kMax');
    assert.ok(DRIFT_GUARD < 0.5 / (kMax + 1), 'guard ' + DRIFT_GUARD + ' too loose for kMax=' + kMax);
    assert.equal(DRIFT_GUARD, 0.15, 'expected 0.15 at the current kMax=2');
});
test('BOUNDARY: no dead entry (k=0 for every kind in both shards)', () => {
    const dead = staleZeroBoundary();
    assert.equal(dead.length, 0, 'BOUNDARY entries that never box (remove them): ' + dead.join(', '));
});
test('budgetFor: a non-BOUNDARY lane in a normal shard is gated at ZERO for every kind', () => {
    for (const l of LANES) {
        if (BOUNDARY.has(l.id)) continue;
        for (const kind of ['int', 'frac', 'p31', 'n31', 'p53', 'p30']) assert.equal(budgetFor(l, kind, false, 12), 2, l.id + ' ' + kind);
    }
});
test('BOUNDARY: every entry names a registered lane', () => {
    const ids = new Set(LANES.map((l) => l.id));
    for (const id of BOUNDARY) assert.ok(ids.has(id), 'BOUNDARY entry ' + id + ' has no lane');
});
test('shard registry: kinds = 904 cells, noinline = 765 cells, every shard > 0', () => {
    // 1.4.0 added 5 new-API lanes (setFrom x2, search, quantileInto, rebuildFrom): +36 kinds cells    // (5 kinds x each group shard + 1 p30 each) and +25 noinline cells, over the 1.3.0 639 / 534 (setFrom x2, search, searchFrom, quantileInto, rebuildFrom).
    // 1.5.0 added the EulerTourTree group (9 lanes): +45 kinds cells (ett shard) + 9 p30 cells = +54 kinds,
    // and +45 noinline cells (ni-ett shard), over 1.4.x's 675 / 564.
    // 1.6.0 added the 7 QuadHeap lanes to the binheap group: +35 kinds cells (binheap shard) + 7 p30 cells = +42 kinds,
    // and +35 noinline cells (ni-binheap shard), over 1.5.x's 729 / 609.
    // The gcd-* groups (16 lanes on the gcd fold) added +61 kinds cells and +61 noinline cells over 1.6.x's 771 / 644;
    // they have no p30 cells.
    // BPlusTree added 12 lanes: +60 kinds cells (bplus shard) + 12 p30 cells = +72 kinds, and +60 noinline cells
    // (ni-bplus shard), so every shard outside the gcd-* groups sums to 843 / 704.
    const isGcd = (s) => s.indexOf('gcd-') === 0 || s.indexOf('ni-gcd-') === 0;
    let a = 0, b = 0, aGcd = 0, bGcd = 0;
    for (const s of SHARDS_KINDS) {
        const n = expectedCells(s);
        assert.ok(n > 0, s);
        a += n;
        if (isGcd(s)) aGcd += n;
    }
    for (const s of SHARDS_NOINLINE) {
        const n = expectedCells(s);
        assert.ok(n > 0, s);
        b += n;
        if (isGcd(s)) bGcd += n;
    }
    assert.equal(a, 904);
    assert.equal(b, 765);
    assert.equal(a - aGcd, 843, 'kinds cells outside the gcd-* shards');
    assert.equal(b - bGcd, 704, 'noinline cells outside the ni-gcd-* shards');
    for (const s of SHARDS_NOINLINE) assert.ok(SHARDS[s].flags.indexOf(NOINL) !== -1, s);
    for (const s of SHARDS_KINDS.concat(SHARDS_NOINLINE)) {
        for (const f of PIN) assert.ok(SHARDS[s].flags.indexOf(f) !== -1, s + ' ' + f);
    }
});
test('bplus shards: 12 lanes of 5 kinds each way, 12 of the p30 cells', () => {
    assert.equal(expectedCells('bplus'), 60);
    assert.equal(expectedCells('ni-bplus'), 60);
    assert.equal(KINDS.lanesForShard('p30').filter((l) => l.group === 'bplus').length, 12);
});
test('gcd-* shards: 9 / 8 / 8 / 20 / 16 cells each way, and only fold-gcd lanes carry the kind gcf', () => {
    const want = { 'gcd-seg': 9, 'gcd-seg2d': 8, 'gcd-pst': 8, 'gcd-lct': 20, 'gcd-ett': 16 };
    const ids = SHARDS_KINDS.filter((s) => s.indexOf('gcd-') === 0);
    assert.deepEqual(ids, Object.keys(want), 'the gcd shards of the kinds run');
    assert.deepEqual(SHARDS_NOINLINE.filter((s) => s.indexOf('ni-gcd-') === 0), ids.map((s) => 'ni-' + s),
        'the gcd shards of the noinline run');
    for (const s of ids) {
        assert.equal(expectedCells(s), want[s], s);
        assert.equal(expectedCells('ni-' + s), want[s], 'ni-' + s);
    }
    let gcf = 0;
    for (const l of LANES) {
        const has = KINDS.kindsFor(l).indexOf('gcf') !== -1;
        assert.equal(has, l.group.indexOf('gcd-') === 0,
            l.id + (has ? ' carries gcf outside the gcd-* groups' : ' is in a gcd-* group without gcf'));
        if (has) { gcf++; assert.equal(l.fold, 'gcd', l.id + ' carries gcf but does not fold gcd'); }
    }
    assert.equal(gcf, 16, 'lanes that carry gcf');
    // the kind does what it is for: every value, and the gcd of all of them, is >= 2^31 (never a Smi)
    const v = KINDS.makeInputs('gcf');
    let g = 0;
    for (let i = 0; i < v.length; i++) {
        assert.ok(Number.isSafeInteger(v[i]) && v[i] >= 2 ** 31, 'gcf[' + i + '] = ' + v[i]);
        let x = v[i];
        while (x !== 0) { const r = g % x; g = x; x = r; }
    }
    assert.ok(g >= 2 ** 31, 'gcd of all gcf inputs = ' + g);
});

// ---- static: the exact rule ---------------------------------------------------------
test('exact: exactVerdict is (k - 0.5) x B <= scav <= (k + 0.5) x B, and fails closed', () => {
    const ev = KINDS.exactVerdict;
    assert.equal(typeof ev, 'function', 'Kinds.mjs does not export exactVerdict');
    assert.equal(ev(12, 1, 12), true);
    assert.equal(ev(0, 1, 12), false, 'no box where one is due');
    assert.equal(ev(24, 1, 12), false, 'two boxes where one is due');
    assert.equal(ev(12, 2, 12), false, 'one box where two are due');
    assert.equal(ev(24, 2, 12), true);
    // both ends of the band, inclusive
    assert.equal(ev(5, 1, 12), false);
    assert.equal(ev(6, 1, 12), true);
    assert.equal(ev(18, 1, 12), true);
    assert.equal(ev(19, 1, 12), false);
    assert.equal(ev(17, 2, 12), false);
    assert.equal(ev(18, 2, 12), true);
    assert.equal(ev(30, 2, 12), true);
    assert.equal(ev(31, 2, 12), false);
    // k < 1 has no lower bound to hold, and a scale of 0 measures nothing
    assert.equal(ev(0, 0, 12), false);
    assert.equal(ev(0, 1, 0), false);
    assert.equal(ev(-12, 1, -12), false);
    for (const bad of [NaN, undefined, null, Infinity, -Infinity, '12', [12], {}, true]) {
        assert.equal(ev(bad, 1, 12), false, 'scav=' + String(bad));
        assert.equal(ev(12, bad, 12), false, 'k=' + String(bad));
        assert.equal(ev(12, 1, bad), false, 'B=' + String(bad));
    }
    // each comparison holds here, so only the finite check can refuse it
    assert.equal(ev(Infinity, 1, Infinity), false);
    assert.equal(ev(), false);
});
test('exact: the lanes that carry it are the 7 BPlusTree lanes whose doubles only go in', () => {
    const want = ['BPlusTree.has', 'BPlusTree.set', 'BPlusTree.delete', 'BPlusTree.rank',
        'BPlusTree.set/dv', 'BPlusTree.SAW', 'BPlusTree.EDGE'];
    assert.deepEqual(LANES.filter((l) => l.exact !== undefined).map((l) => l.id), want);
    for (const l of LANES) {
        if (l.exact === undefined) continue;
        assert.equal(l.exact, true, l.id);
        assert.equal(BOUNDARY.has(l.id), false, l.id + ' is in BOUNDARY: inlined, it must read no box');
        for (const kind of ['frac', 'p31', 'n31', 'p53']) {
            assert.equal(laneK(l, kind, true), l.id === 'BPlusTree.set/dv' ? 2 : 1, l.id + ' [' + kind + ']');
        }
    }
});

// ---- static: what the BPlusTree lanes do ----------------------------------------------
// A box count cannot tell a lane that lost one of its calls from one that did not: a `set` boxes its key as
// a `delete` does. So one cycle (4 chunks, 8,192 ops) of every lane runs here on a counted tree. The calls,
// their hits and the tree size are pinned, and the doubles that cross per op must be the k of the signature.
test('BPlusTree lanes: every lane makes its calls, and its signature counts the doubles that cross', () => {
    const OPS = 8192;
    const METHODS = ['get', 'has', 'set', 'delete', 'successor', 'predecessor', 'rank', 'select'];
    // per lane: the calls of one cycle, how many delete / has calls found the key, the size after half a cycle
    const want = {
        'BPlusTree.get': [{ get: OPS }, 0, 4096], 'BPlusTree.has': [{ has: OPS }, OPS, 4096],
        'BPlusTree.set': [{ set: OPS }, 0, 4096], 'BPlusTree.delete': [{ delete: OPS, set: OPS }, OPS, 4096],
        'BPlusTree.successor': [{ successor: OPS }, 0, 4096], 'BPlusTree.predecessor': [{ predecessor: OPS }, 0, 4096],
        'BPlusTree.rank': [{ rank: OPS }, 0, 4096], 'BPlusTree.select': [{ select: OPS }, 0, 4096],
        'BPlusTree.set/dv': [{ set: OPS }, 0, 4096], 'BPlusTree.get/dv': [{ get: OPS }, 0, 4096],
        'BPlusTree.SAW': [{ set: 4096, delete: 4096 }, 4096, 4096],
        'BPlusTree.EDGE': [{ set: 4096, delete: 4096 }, 4096, 4096],
    };
    const lanes = LANES.filter((l) => l.group === 'bplus');
    assert.deepEqual(lanes.map((l) => l.id).sort(), Object.keys(want).sort(), 'the bplus lanes');
    const IN = KINDS.makeInputs('frac');
    const sink = new Float64Array(1024);
    for (const l of lanes) {
        const [calls, hits, half] = want[l.id];
        const st = l.make('frac');
        const tree = st instanceof LOGN.BPlusTree ? st : st.t;
        assert.ok(tree instanceof LOGN.BPlusTree, l.id + ' does not build a BPlusTree');
        const start = tree.size;
        const log = [];
        for (const m of METHODS) {
            const body = LOGN.BPlusTree.prototype[m];
            tree[m] = (...args) => { const out = body.apply(tree, args); log.push({ m, args, out }); return out; };
        }
        const chunk = (c) => l.run(st, IN, c * KINDS.CHUNK, sink, c);
        chunk(0); chunk(1);
        assert.equal(tree.size, half, l.id + ' size after half a cycle');
        if (start === 0) assert.ok(tree._height >= 2, l.id + ' never grew to two node levels');
        chunk(2); chunk(3);
        assert.equal(tree.size, start, l.id + ' size after a cycle');
        if (start === 0) assert.equal(tree._height, 0, l.id + ' did not go back to a single leaf');

        const seen = {};
        let found = 0;
        for (const e of log) {
            seen[e.m] = (seen[e.m] || 0) + 1;
            if (e.out === true) found++;
            if (e.m === 'get') assert.notEqual(e.out, undefined, l.id + ' missed a key');
        }
        assert.deepEqual(seen, calls, l.id + ' calls');
        assert.equal(found, hits, l.id + ' delete / has hits');

        // Distinct non-integer arguments of one op, plus a non-integer answer.
        const per = log.length / OPS;
        let k = 0;
        for (let i = 0; i < log.length; i += per) {
            const args = new Set();
            let back = 0;
            for (let q = i; q < i + per; q++) {
                for (const x of log[q].args) if (!Number.isInteger(x)) args.add(x);
                if (typeof log[q].out === 'number' && !Number.isInteger(log[q].out)) back++;
            }
            k = Math.max(k, args.size + back);
        }
        assert.equal(laneK(l, 'frac', true), k, l.id + ' signature against the doubles that cross');
    }
});
test('BPlusTree.EDGE sets falling keys and deletes rising ones; SAW deletes in another order than it sets', () => {
    const IN = KINDS.makeInputs('frac');
    const sink = new Float64Array(1024);
    for (const id of ['BPlusTree.EDGE', 'BPlusTree.SAW']) {
        const l = LANES.find((x) => x.id === id);
        assert.ok(l, id + ' is not registered');
        const st = l.make('frac');
        const tree = st instanceof LOGN.BPlusTree ? st : st.t;
        const sets = [], dels = [];
        tree.set = (k, v) => { sets.push(k); return LOGN.BPlusTree.prototype.set.call(tree, k, v); };
        tree.delete = (k) => { dels.push(k); return LOGN.BPlusTree.prototype.delete.call(tree, k); };
        for (let c = 0; c < 4; c++) l.run(st, IN, c * KINDS.CHUNK, sink, c);
        assert.equal(sets.length, 4096, id);
        assert.equal(dels.length, 4096, id);
        const up = sets.slice().sort((a, b) => a - b);
        assert.deepEqual(dels.slice().sort((a, b) => a - b), up, id + ' deletes other keys than it set');
        if (id === 'BPlusTree.EDGE') {
            assert.deepEqual(sets, up.slice().reverse(), 'EDGE sets are not falling');
            assert.deepEqual(dels, up, 'EDGE deletes are not rising');
        } else {
            for (const a of [up, up.slice().reverse()]) {
                assert.notDeepEqual(sets, a, 'SAW sets in key order');
                assert.notDeepEqual(dels, a, 'SAW deletes in key order');
            }
            assert.notDeepEqual(dels, sets, 'SAW deletes in the order it set');
        }
    }
});

// ---- static: the twin rule (v1.6.0) -------------------------------------------------
// A twinned lane is measured beside the lane it names and held to that lane's reading
// (Kinds.test.mjs, per row). That comparison means something only if the two lanes are the SAME
// experiment on two classes, so the mirror is pinned here: group, io, kinds, run-body text, S7k
// signature, k for every (kind, shard mode) and BOUNDARY membership.
const TWIN_KINDS = ['int', 'frac', 'p31', 'n31', 'p53', 'p30'];
test('twin: exactly 7 twinned lanes (the QuadHeap set), each a mirror of a registered BinaryHeap lane', () => {
    assert.equal(typeof KINDS.laneSig, 'function', 'Kinds.mjs does not export laneSig');
    const byId = new Map(LANES.map((l) => [l.id, l]));
    const twinned = LANES.filter((l) => l.twin !== undefined);
    assert.deepEqual(twinned.map((l) => l.id), ['QuadHeap.push/pop', 'QuadHeap.changeKey', 'QuadHeap.topKey',
        'QuadHeap.keyOf', 'QuadHeap.peek', 'QuadHeap.has', 'QuadHeap.remove'], 'the twinned lane set');
    assert.equal(twinned.length, 7);
    // APPENDED: the twinned lanes are the LAST 7 of the registry, so no earlier lane moved.
    assert.deepEqual(LANES.slice(-7).map((l) => l.id), twinned.map((l) => l.id), 'twinned lanes are not the registry tail');
    for (const l of twinned) {
        const t = byId.get(l.twin);
        assert.ok(t, l.id + ' names twin ' + String(l.twin) + ', which is not a registered lane');
        assert.equal(t.twin, undefined, l.twin + ' is itself twinned (no chains)');
        assert.equal(l.twin, 'BinaryHeap.' + l.id.slice(l.id.indexOf('.') + 1), l.id + ' twin id');
        assert.equal(l.group, t.group, l.id + ' group');
        assert.equal(l.group, 'binheap', l.id + ' group');
        assert.equal(l.io, t.io, l.id + ' io');
        assert.equal(l.run.toString(), t.run.toString(), l.id + ' run body is not its twin\'s, token for token');
        assert.notEqual(l.run, t.run, l.id + ' shares its twin\'s closure (each lane is its own literal)');
        assert.notEqual(l.make, t.make, l.id + ' shares its twin\'s builder');
        assert.ok(l.make('int') instanceof LOGN.QuadHeap, l.id + ' builder does not build a QuadHeap');
        assert.ok(t.make('int') instanceof LOGN.BinaryHeap, l.twin + ' builder does not build a BinaryHeap');
        // Same kinds in a group shard and in the p30 shard, so every row has a same-kind twin row.
        assert.deepEqual(KINDS.kindsFor(l), KINDS.kindsFor(t), l.id + ' kinds');
        assert.deepEqual(KINDS.kindsFor(l, 'p30'), KINDS.kindsFor(t, 'p30'), l.id + ' p30 kinds');
        assert.deepEqual(KINDS.laneSig(l), KINDS.laneSig(t), l.id + ' S7k signature');
        for (const kind of TWIN_KINDS) {
            for (const ni of [false, true]) {
                assert.equal(laneK(l, kind, ni), laneK(t, kind, ni), l.id + ' [' + kind + '] laneK noinline=' + ni);
                assert.equal(budgetFor(l, kind, ni, 12), budgetFor(t, kind, ni, 12), l.id + ' [' + kind + '] budget noinline=' + ni);
            }
        }
        if (BOUNDARY.has(l.id)) assert.ok(BOUNDARY.has(l.twin), l.id + ' is in BOUNDARY but its twin ' + l.twin + ' is not');
    }
    assert.deepEqual(twinned.filter((l) => BOUNDARY.has(l.id)).map((l) => l.id), ['QuadHeap.topKey', 'QuadHeap.keyOf'],
        'the QuadHeap BOUNDARY entries (LEDGER #20: the two `number | undefined` returns, nothing else)');
});
test('twin: twinVerdict is scav <= twinScav + ZERO (2), tighter than the k-budget, and fails closed', () => {
    const tv = KINDS.twinVerdict;
    assert.equal(typeof tv, 'function', 'Kinds.mjs does not export twinVerdict');
    assert.equal(KINDS.ZERO_BUDGET, 2);
    // Teeth: the k=1 budget at B1 = 12 is 18, so a reading of 18 PASSES its own budget -- beside a
    // twin reading 12 it must still FAIL the twin rule.
    assert.equal(budgetK(1, 12), 18);
    assert.ok(18 <= budgetK(1, 12), 'the k-budget admits 18');
    assert.equal(tv(18, 12), false, '18 beside a twin at 12');
    assert.equal(tv(14, 12), true, 'twin + 2 is the last pass');
    assert.equal(tv(15, 12), false, 'twin + 3 is the first fail');
    assert.equal(tv(12, 12), true);
    assert.equal(tv(0, 0), true);
    assert.equal(tv(2, 0), true);
    assert.equal(tv(3, 0), false);
    assert.equal(tv(0, 12), true, 'reading UNDER the twin is not a twin failure');
    // Fail closed: a missing / non-numeric / non-finite reading on EITHER side is never a pass.
    for (const bad of [NaN, undefined, null, Infinity, -Infinity, '12', [12], {}, true]) {
        assert.equal(tv(bad, 12), false, 'scav=' + String(bad));
        assert.equal(tv(12, bad), false, 'twinScav=' + String(bad));
        assert.equal(tv(0, bad), false, 'scav=0 twinScav=' + String(bad));
    }
    assert.equal(tv(), false);
    assert.equal(tv(12), false);
});

// ---- static: the PerfGate scenario registry (TEXT gate; the file is read, never imported) ----
// The QuadHeap perf scenarios are registered at the END of the PerfGate `scenarios: [ ... ]` array,
// after every other scenario, in this order; the six BPlusTree ones stand right before them. Read as
// text: importing PerfGate.test.mjs would run it.
test('PerfGate: the scenarios array registers exactly 81 unique names, the BPlusTree and QuadHeap ones last', () => {
    const src = fs.readFileSync(path.join(HERE, 'PerfGate.test.mjs'), 'utf8');
    const open = 'scenarios: [';
    const close = '].map(chunked)';
    const at = src.indexOf(open);
    assert.ok(at !== -1, 'no `scenarios: [` in PerfGate.test.mjs');
    assert.equal(src.indexOf(open, at + 1), -1, 'more than one `scenarios: [` in PerfGate.test.mjs');
    const end = src.indexOf(close, at);
    assert.ok(end !== -1, 'the scenarios array does not end in `].map(chunked)`');
    const body = src.slice(at + open.length, end)
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ');
    const names = body.split(',').map((x) => x.trim()).filter((x) => x.length > 0);
    for (const n of names) assert.match(n, /^[A-Za-z_$][A-Za-z0-9_$]*$/, 'not a bare identifier: ' + JSON.stringify(n));
    assert.equal(new Set(names).size, names.length, 'a scenario is registered twice');
    assert.equal(names.length, 81, 'scenario count (last: ' + names[names.length - 1] + ')');
    assert.deepEqual(names.slice(-3), ['quadPushPopChurn', 'quadChangeKeyChurn', 'quadReadMix']);
    assert.deepEqual(names.slice(-9, -3), ['bpGetChurn', 'bpSetChurn', 'bpDeleteChurn', 'bpSawChurn', 'bpEdgeChurn',
        'bpOrderMix'], 'the BPlusTree scenarios');
});

// ---- static: the G-EXIT record agrees with the registry ---------------------------
// G-EXIT-1.3.0.md is a HISTORICAL record (never edited), so its rows re-derive from BOUNDARY as it
// stood then: the live set plus the lanes a later fix CLOSED to 0 and removed from it. U-2
// (_pushUnion, LEDGER #76) removed BinomialHeap.push/popMin and BinomialHeap.meld (the live Kinds
// gate holds them at ZERO); the record keeps their k1 / 18 rows. Dropping a name here turns the
// G-EXIT kinds check red.
const BOUNDARY_AT_1_3_0 = new Set([...BOUNDARY,
    'BinomialHeap.push/popMin', 'BinomialHeap.meld', // U-2, LEDGER #76
]);
function gexitRows(section) {
    const md = fs.readFileSync(path.join(HERE, 'G-EXIT-1.3.0.md'), 'utf8').split('\n');
    const rows = [];
    let on = false;
    for (const line of md) {
        if (line.indexOf('## ') === 0) { on = line.indexOf('## ' + section + ' run') === 0; continue; }
        if (!on || line.indexOf('| ') !== 0 || line.indexOf('| lane') === 0 || line.indexOf('| ---') === 0) continue;
        const p = line.split('|').map((s) => s.trim());
        rows.push({ id: p[1], kind: p[2], shard: p[3], k: p[4], scav: +p[5], budget: +p[6], verdict: p[7] });
    }
    return rows;
}
for (const [section, total, red] of [['kinds', 639, 114], ['noinline', 534, 133]]) {
    test('G-EXIT ' + section + ': ' + total + ' rows, ' + red + ' red, every k / budget / verdict re-derives from the registry', () => {
        const rows = gexitRows(section);
        assert.equal(rows.length, total);
        assert.equal(rows.filter((r) => r.verdict === 'FAIL').length, red);
        const byId = new Map(LANES.map((l) => [l.id, l]));
        for (const r of rows) {
            const lane = byId.get(r.id);
            assert.ok(lane, 'G-EXIT row for unknown lane ' + r.id);
            const ni = r.shard.indexOf('ni-') === 0;
            const k = (!ni && !BOUNDARY_AT_1_3_0.has(r.id)) ? 0 : laneK(lane, r.kind, ni);
            assert.equal(r.k, 'k' + k, r.id + ' [' + r.kind + '] ' + r.shard + ' k');
            assert.equal(r.budget, budgetK(k, 12), r.id + ' [' + r.kind + '] ' + r.shard + ' budget');
            assert.equal(r.verdict, r.scav <= r.budget ? 'PASS' : 'FAIL', r.id + ' [' + r.kind + '] verdict');
        }
    });
}

// ---- torture re-exec pinning (stage-G QA item 3 blocker) --------------------------
test('torture: an underscore-spelled semi-space flag is stripped; the re-exec resolves once, pinned (sentinel 3)', () => {
    assert.equal(tUnderscore.timedOut, false, 'torture re-exec LOOPED (timeout) on --max_semi_space_size=8:\n' + tUnderscore.err);
    assert.equal(tUnderscore.code, 3, 'expected the bootstrap sentinel 3, got ' + tUnderscore.code + '\n' + tUnderscore.out + tUnderscore.err);
    assert.match(tUnderscore.out, /BOOTSTRAP pinned=true/, 'child not pinned:\n' + tUnderscore.out + tUnderscore.err);
});
test('torture: --bootstrap-only fails CLOSED -- it never exits 0 (no fake green)', () => {
    assert.notEqual(tUnderscore.code, 0, 'the bootstrap probe must not exit 0');
});
test('torture: a still-unpinned child with the recursion marker set fails closed (exit 1, no loop)', () => {
    assert.equal(tMarkerGuard.timedOut, false, 'marker guard LOOPED (timeout):\n' + tMarkerGuard.err);
    assert.equal(tMarkerGuard.code, 1, 'expected exit 1, got ' + tMarkerGuard.code);
    assert.match(tMarkerGuard.err, /\[lite-logn\] torture: FAIL -- new-space still unpinned/);
});
test('torture: the semi-space pins alone re-exec to a pinned child with pretenuring off (sentinel 3)', () => {
    assert.equal(tSemiOnly.timedOut, false, 'torture re-exec LOOPED (timeout):\n' + tSemiOnly.err);
    assert.equal(tSemiOnly.code, 3, 'expected the bootstrap sentinel 3, got ' + tSemiOnly.code + '\n' + tSemiOnly.err);
    assert.match(tSemiOnly.out, /BOOTSTRAP pinned=true pretenuring=off/, tSemiOnly.out);
});
test('torture: pinned but with pretenuring on and the recursion marker set fails closed (exit 1, no loop)', () => {
    assert.equal(tSemiMarker.timedOut, false, 'marker guard LOOPED (timeout):\n' + tSemiMarker.err);
    assert.equal(tSemiMarker.code, 1, 'expected exit 1, got ' + tSemiMarker.code + '\n' + tSemiMarker.out);
    assert.match(tSemiMarker.err, /\[lite-logn\] torture: FAIL -- allocation-site pretenuring still on/);
});
test('torture: all three flags and the marker set -> no re-exec (sentinel 3)', () => {
    assert.equal(tAllMarker.timedOut, false, tAllMarker.err);
    assert.equal(tAllMarker.code, 3, 'expected the sentinel 3, got ' + tAllMarker.code + '\n' + tAllMarker.err);
    assert.match(tAllMarker.out, /BOOTSTRAP pinned=true/, tAllMarker.out);
});
test('torture: a later --allocation_site_pretenuring is stripped; the child has pretenuring off (sentinel 3)', () => {
    assert.equal(tLateOn.timedOut, false, 'torture re-exec LOOPED (timeout):\n' + tLateOn.err);
    assert.equal(tLateOn.code, 3, 'expected the bootstrap sentinel 3, got ' + tLateOn.code + '\n' + tLateOn.err);
    assert.match(tLateOn.out, /BOOTSTRAP pinned=true pretenuring=off/, tLateOn.out);
});
test('torture: LOGN_TORTURE_BOOTSTRAP_ONLY env is IGNORED -- a real run still measures (G9 present)', () => {
    assert.equal(tEnvIgnored.timedOut, false, 'torture did not finish in time:\n' + tEnvIgnored.err);
    assert.doesNotMatch(tEnvIgnored.out, /BOOTSTRAP pinned/, 'the env var must NOT trigger the bootstrap probe (fail-open)');
    assert.match(tEnvIgnored.out, /G9 scavenge gate/, 'the full gate did not run:\n' + tEnvIgnored.out.slice(-400));
    // Post-1.4.0: F3 / F4 closed the LCT / 2D / PST G9 lanes and the only RED (Treap.successor) is
    // DEFERRED, so a real run now exits 0. The env var still must not fake a bootstrap probe (checked
    // above); the teeth that prove the gate CAN fail live in the G9 self-calibration + the (a)-(k)
    // injected cases, not in this member's exit code.
    assert.equal(tEnvIgnored.code, 0, 'a real run now exits 0 (fixes landed, remaining RED deferred); got ' + tEnvIgnored.code);
});

// ---- RedDiff MISSING (stage-G QA item 4) ------------------------------------------
test('RedDiff: a G-EXIT cell absent from the run is MISSING, not RED->GREEN', () => {
    // exp: one red (A), one green (B), one red (C). got: A now green (a real fix), B still
    // green, and C DROPPED entirely (a short run) plus B dropped too -> B green-missing.
    const row = (lane, verdict) => '| ' + lane + ' | frac | seg | doubleIO | 9 | 2 | ' + verdict + ' |';
    const exp = [row('A', 'FAIL'), row('B', 'PASS'), row('C', 'FAIL')];
    const got = [row('A', 'PASS')];                 // B and C not emitted
    const d = computeDiff(exp, got);
    assert.deepEqual(d.nowGreen, ['A|frac|seg'], 'A is the only real RED->GREEN');
    assert.deepEqual(d.redMissing, ['C|frac|seg'], 'C (was RED, dropped) must be RED->MISSING');
    assert.deepEqual(d.greenMissing, ['B|frac|seg'], 'B (was GREEN, dropped) must be GREEN->MISSING');
    assert.equal(d.nowGreen.includes('C|frac|seg'), false, 'a dropped RED lane must NOT count as a fix');
});
