/**
 * @zakkster/lite-logn -- witness band calibration: DETERMINISTIC teeth (no calibration runs here).
 *
 * test/tools/WitnessCalib.mjs calibrates a new gated op's slope band (decisions/0004-witness-band.md:
 * N = 15 fits, MEDIAN slope x [0.6, 1.4], shared R^2 floor). Its measuring path is a timed, once-only
 * run made outside `npm test`; this file proves the PURE half on synthetic fits only:
 *   - bandOf: the median (not the mean), exactly 15 slopes, decimal half-up 2-decimal edges, computed
 *     from the slopes as the FIT lines print them;
 *   - calibVerdict: the control is judged first (code 2), then HOLD (0) / MARGINAL (1) / REJECT (1),
 *     the floor is inclusive, and every malformed input throws;
 *   - the tool refuses extra arguments before it measures, imports the gated kernels from
 *     ../witness.mjs and defines none of its own;
 *   - witness.mjs exports the kernels, and its registry is the 27 rows of the gate: row 25 (from 0) is
 *     QuadHeap.pop, run by the calibrated kernel on the band the calibration printed. The row after it,
 *     BPlusTree.get, has its own tool and its own tests (test/TreeCalib.test.mjs).
 * The tool is spawned ONCE, on its refusal path only (an extra argument): nothing is measured by it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    CALIB_N, CALIB_NODE, CONTROL_NAME, SUBJECT_NAME, QUIESCE_MS,
    bandOf, calibVerdict, controlFirst, refusal,
    round4, cut4, asPrinted, fitLine, controlLine, calibLine,
} from './tools/WitnessCalib.mjs';
import {
    MEMBERS, measurePop, measureQuadPop, measureFoil, POP_SWEEP, FOIL_SWEEP,
    BINARYHEAP_R2_FLOOR, BINARYHEAP_SLOPE_LO, BINARYHEAP_SLOPE_HI,
    FENWICK_UPDATE_SLOPE_LO, FENWICK_UPDATE_SLOPE_HI,
    FENWICK_PREFIX_SLOPE_LO, FENWICK_PREFIX_SLOPE_HI,
} from './witness.mjs';
import * as WITNESS from './witness.mjs';

const TOOL_URL = new URL('./tools/WitnessCalib.mjs', import.meta.url);
const TOOL_SRC = readFileSync(TOOL_URL, 'utf8');
const WITNESS_SRC = readFileSync(new URL('./witness.mjs', import.meta.url), 'utf8');

// --- synthetic fits ---------------------------------------------------------------------------
/** 15 slopes whose median is `median`: 7 below, the median, 7 above (unsorted on purpose). */
function around(median) {
    const out = [];
    for (let i = 1; i <= 7; i++) { out.push(median + i * 0.25); out.push(median - i * 0.125); }
    out.push(median);
    return out;
}
/** 15 fits from parallel slope / r2 lists (a scalar is repeated 15 times). */
function fits(slopes, r2s) {
    const out = [];
    for (let i = 0; i < 15; i++) {
        out.push({
            slope: typeof slopes === 'number' ? slopes : slopes[i],
            r2: typeof r2s === 'number' ? r2s : r2s[i],
        });
    }
    return out;
}
/** 15 r2 values: `low` copies of `lowValue`, the rest `value`. */
function r2Mix(low, lowValue, value) {
    const out = [];
    for (let i = 0; i < 15; i++) out.push(i < low ? lowValue : value);
    return out;
}
const GOOD_CONTROL = () => fits(around(9.6), 0.99);
const GOOD_SUBJECT = () => fits(around(7.5), 0.985);

// --- constants --------------------------------------------------------------------------------
test('the calibration is pinned: N = 15, node v26.8.2, control BinaryHeap.pop, subject QuadHeap.pop', () => {
    assert.equal(CALIB_N, 15);
    assert.equal(CALIB_NODE, 'v26.8.2');
    assert.equal(CONTROL_NAME, 'BinaryHeap.pop');
    assert.equal(SUBJECT_NAME, 'QuadHeap.pop');
    assert.equal(BINARYHEAP_R2_FLOOR, 0.958);
    assert.equal(BINARYHEAP_SLOPE_LO, 5.76);
    assert.equal(BINARYHEAP_SLOPE_HI, 13.44);
});

// --- bandOf -----------------------------------------------------------------------------------
test('bandOf: median 10.00 -> [6.00, 14.00], whatever the input order', () => {
    const s = around(10);
    assert.deepEqual(bandOf(s), [6, 14]);
    assert.deepEqual(bandOf(s.slice().reverse()), [6, 14]);
    assert.deepEqual(bandOf(s.slice().sort((a, b) => a - b)), [6, 14]);
    assert.deepEqual(s, around(10), 'bandOf must not reorder its input');
});

test('bandOf: it is the MEDIAN, not the mean -- one outlier slope of 100 leaves the band unchanged', () => {
    const s = around(10);
    const before = bandOf(s);
    s[0] = 100;                                  // was 10.25, above the median: the median stays 10
    assert.deepEqual(bandOf(s), before);
    assert.deepEqual(bandOf(s), [6, 14]);
    // A skewed run: the median is 10 while the mean is far above it.
    const skew = [8, 8, 8, 8, 8, 8, 8, 10, 30, 30, 30, 30, 30, 30, 30];
    assert.deepEqual(bandOf(skew), [6, 14]);
});

test('bandOf: 2-decimal edges reproduce the frozen bands (decimal half-up, no float drift)', () => {
    assert.deepEqual(bandOf(around(9.6)), [BINARYHEAP_SLOPE_LO, BINARYHEAP_SLOPE_HI]);       // 5.76 / 13.44
    assert.deepEqual(bandOf(around(3.07)), [FENWICK_UPDATE_SLOPE_LO, FENWICK_UPDATE_SLOPE_HI]); // 1.84 / 4.30
    // 0.875 x 0.6 = 0.525 and 0.875 x 1.4 = 1.225 are exact decimal halves: half-up, as frozen.
    assert.deepEqual(bandOf(around(0.875)), [FENWICK_PREFIX_SLOPE_LO, FENWICK_PREFIX_SLOPE_HI]); // 0.53 / 1.23
    assert.deepEqual(bandOf(around(3.07)), [1.84, 4.3]);
    assert.deepEqual(bandOf(around(0.875)), [0.53, 1.23]);
});

test('bandOf: computed from the slopes ROUNDED AS PRINTED (4 decimals), not from the raw doubles', () => {
    // 3.07496 prints as 3.0750: 3.0750 x 0.6 = 1.8450 -> 1.85 and x 1.4 = 4.3050 -> 4.31, while the
    // raw double would give 1.844976 -> 1.84 and 4.304944 -> 4.30.
    assert.equal((3.07496).toFixed(4), '3.0750');
    assert.deepEqual(bandOf(around(3.07496)), [1.85, 4.31]);
    assert.deepEqual(bandOf(around(3.07496)), bandOf(around(3.075)));
    const raw = around(7.123449);
    assert.deepEqual(bandOf(raw), bandOf(raw.map(round4)));
});

test('bandOf: anything but exactly 15 finite slopes with a positive median throws', () => {
    assert.throws(() => bandOf(around(10).slice(0, 14)), /exactly 15/);
    assert.throws(() => bandOf(around(10).concat([10])), /exactly 15/);
    assert.throws(() => bandOf([]), /exactly 15/);
    assert.throws(() => bandOf(), /exactly 15/);
    assert.throws(() => bandOf(null), /exactly 15/);
    assert.throws(() => bandOf(new Float64Array(15).fill(10)), /exactly 15/);
    for (const bad of [NaN, Infinity, -Infinity, '10', null, undefined]) {
        const s = around(10);
        s[3] = bad;
        assert.throws(() => bandOf(s), /not a finite number/, 'member ' + String(bad));
    }
    assert.throws(() => bandOf(around(0)), /median slope/);
    assert.throws(() => bandOf(around(-5)), /median slope/);
    assert.throws(() => bandOf(around(2e6)), /median slope/);
});

// --- calibVerdict -----------------------------------------------------------------------------
test('calibVerdict: all good -> code 0 HOLD, and the band is bandOf(subject slopes)', () => {
    const subject = GOOD_SUBJECT();
    const v = calibVerdict({ control: GOOD_CONTROL(), subject });
    assert.equal(v.code, 0);
    assert.equal(v.verdict, 'HOLD');
    assert.deepEqual(v.band, bandOf(subject.map((f) => f.slope)));
    assert.deepEqual(v.band, [4.5, 10.5]);
    assert.equal(v.control.ok, true);
    assert.equal(v.control.medianSlope, 9.6);
    assert.equal(v.control.belowFloor, 0);
    assert.equal(v.subject.medianSlope, 7.5);
    assert.equal(v.subject.slopeMin, 7.5 - 7 * 0.125);
    assert.equal(v.subject.slopeMax, 7.5 + 7 * 0.25);
    assert.equal(v.subject.r2Min, 0.985);
    assert.equal(v.subject.r2Median, 0.985);
    assert.equal(v.subject.belowFloor, 0);
});

test('calibVerdict: ONE subject fit at R^2 0.957 (the rest >= 0.958) -> code 1 MARGINAL, no band', () => {
    const v = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), r2Mix(1, 0.957, 0.985)) });
    assert.equal(v.code, 1);
    assert.equal(v.verdict, 'MARGINAL');
    assert.equal(v.band, null);
    assert.equal(v.subject.belowFloor, 1);
    assert.equal(v.subject.r2Min, 0.957);
});

test('calibVerdict: MARGINAL holds up to 7 low fits; the 8th drags the median under the floor -> code 1 REJECT', () => {
    const seven = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), r2Mix(7, 0.9, 0.985)) });
    assert.equal(seven.code, 1);
    assert.equal(seven.verdict, 'MARGINAL');
    assert.equal(seven.subject.r2Median, 0.985);
    const eight = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), r2Mix(8, 0.9, 0.985)) });
    assert.equal(eight.code, 1);
    assert.equal(eight.verdict, 'REJECT');
    assert.equal(eight.band, null);
    assert.equal(eight.subject.r2Median, 0.9);
    const all = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), 0.5) });
    assert.equal(all.code, 1);
    assert.equal(all.verdict, 'REJECT');
});

test('calibVerdict: a subject with no positive median slope has no band -> code 1 REJECT', () => {
    const v = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(-1), 0.99) });
    assert.equal(v.code, 1);
    assert.equal(v.verdict, 'REJECT');
    assert.equal(v.band, null);
});

test('calibVerdict: control median slope outside [5.76, 13.44] -> code 2, no verdict on the subject', () => {
    const high = calibVerdict({ control: fits(around(14.0), 0.99), subject: GOOD_SUBJECT() });
    assert.equal(high.code, 2);
    assert.equal(high.verdict, 'NO-VERDICT');
    assert.equal(high.band, null);
    assert.equal(high.control.ok, false);
    const low = calibVerdict({ control: fits(around(5.0), 0.99), subject: GOOD_SUBJECT() });
    assert.equal(low.code, 2);
    assert.equal(low.verdict, 'NO-VERDICT');
    // The frozen band is inclusive at both edges, and one step outside is out.
    assert.equal(calibVerdict({ control: fits(around(13.44), 0.99), subject: GOOD_SUBJECT() }).code, 0);
    assert.equal(calibVerdict({ control: fits(around(5.76), 0.99), subject: GOOD_SUBJECT() }).code, 0);
    assert.equal(calibVerdict({ control: fits(around(13.45), 0.99), subject: GOOD_SUBJECT() }).code, 2);
    assert.equal(calibVerdict({ control: fits(around(5.75), 0.99), subject: GOOD_SUBJECT() }).code, 2);
});

test('calibVerdict: TWO control fits under the floor -> code 2; ONE is tolerated', () => {
    const two = calibVerdict({ control: fits(around(9.6), r2Mix(2, 0.957, 0.99)), subject: GOOD_SUBJECT() });
    assert.equal(two.code, 2);
    assert.equal(two.verdict, 'NO-VERDICT');
    assert.equal(two.control.belowFloor, 2);
    assert.equal(two.control.ok, false);
    const one = calibVerdict({ control: fits(around(9.6), r2Mix(1, 0.957, 0.99)), subject: GOOD_SUBJECT() });
    assert.notEqual(one.code, 2);
    assert.equal(one.code, 0);
    assert.equal(one.control.belowFloor, 1);
    assert.equal(one.control.ok, true);
});

test('calibVerdict: the control is judged FIRST -- an off control hides even a rejected subject', () => {
    const v = calibVerdict({ control: fits(around(14.0), 0.99), subject: fits(around(7.5), 0.5) });
    assert.equal(v.code, 2);
    assert.equal(v.verdict, 'NO-VERDICT');
    const w = calibVerdict({ control: fits(around(9.6), r2Mix(2, 0.5, 0.99)), subject: fits(around(7.5), r2Mix(1, 0.957, 0.985)) });
    assert.equal(w.code, 2);
});

test('calibVerdict: the floor is INCLUSIVE (R^2 == 0.958 clears it) for the subject, its median and the control', () => {
    const exact = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), 0.958) });
    assert.equal(exact.code, 0);
    assert.equal(exact.verdict, 'HOLD');
    assert.equal(exact.subject.belowFloor, 0);
    // One low fit, the MEDIAN sitting exactly on the floor: MARGINAL, not REJECT.
    const r2s = [0.95, 0.958, 0.958, 0.958, 0.958, 0.958, 0.958, 0.958, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99];
    const onFloor = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), r2s) });
    assert.equal(onFloor.subject.r2Median, 0.958);
    assert.equal(onFloor.subject.belowFloor, 1);
    assert.equal(onFloor.verdict, 'MARGINAL');
    // A control with every fit exactly on the floor has none below it.
    const ctl = calibVerdict({ control: fits(around(9.6), 0.958), subject: GOOD_SUBJECT() });
    assert.equal(ctl.control.belowFloor, 0);
    assert.equal(ctl.code, 0);
});

test('calibVerdict: N != 15 (14, 16, empty) throws for the control and for the subject', () => {
    for (const n of [14, 16, 0]) {
        const short = (make) => { const f = make(); f.length = Math.min(n, 15); while (f.length < n) f.push({ slope: 9, r2: 0.99 }); return f; };
        assert.throws(() => calibVerdict({ control: short(GOOD_CONTROL), subject: GOOD_SUBJECT() }), /control needs an array of exactly 15/, 'control n=' + n);
        assert.throws(() => calibVerdict({ control: GOOD_CONTROL(), subject: short(GOOD_SUBJECT) }), /subject needs an array of exactly 15/, 'subject n=' + n);
    }
    assert.throws(() => calibVerdict({ control: GOOD_CONTROL() }), /subject needs/);
    assert.throws(() => calibVerdict({ subject: GOOD_SUBJECT() }), /control needs/);
    assert.throws(() => calibVerdict(), /needs \{ control, subject \}/);
    assert.throws(() => calibVerdict(null), /needs \{ control, subject \}/);
});

test('calibVerdict: a NaN (or any non-finite / missing) slope or r2 throws, in either array', () => {
    for (const side of ['control', 'subject']) {
        for (const key of ['slope', 'r2']) {
            for (const bad of [NaN, Infinity, -Infinity, undefined, null, '0.99']) {
                const input = { control: GOOD_CONTROL(), subject: GOOD_SUBJECT() };
                input[side][11][key] = bad;
                assert.throws(() => calibVerdict(input), /needs a finite slope and a finite r2/,
                    side + '.' + key + ' = ' + String(bad));
            }
        }
        const holed = { control: GOOD_CONTROL(), subject: GOOD_SUBJECT() };
        holed[side][4] = null;
        assert.throws(() => calibVerdict(holed), /needs a finite slope and a finite r2/);
    }
});

// --- the "as printed" rule ---------------------------------------------------------------------
test('as printed: slope rounds to 4 decimals, R^2 is CUT to 4 decimals and never rounded up over the floor', () => {
    assert.equal(round4(7.12346), 7.1235);
    assert.equal(round4(7.12344), 7.1234);
    assert.equal(cut4(0.95796), 0.9579);          // rounding would print 0.9580 and clear the floor
    assert.equal((0.95796).toFixed(4), '0.9580');
    assert.equal(cut4(0.958), 0.958);
    assert.equal(cut4(0.95804), 0.958);
    assert.equal(cut4(0.99999), 0.9999);
    assert.equal(cut4(1), 1);
    assert.equal(cut4(0.9579), 0.9579);           // idempotent on a 4-decimal value
    assert.deepEqual(asPrinted({ slope: 7.12346, r2: 0.95796, intercept: 3 }), { slope: 7.1235, r2: 0.9579 });
    assert.equal(fitLine(7, SUBJECT_NAME, asPrinted({ slope: 7.12346, r2: 0.95796 })), 'FIT 7 QuadHeap.pop slope=7.1235 r2=0.9579');
    assert.equal(fitLine(30, CONTROL_NAME, asPrinted({ slope: 9.6, r2: 0.99 })), 'FIT 30 BinaryHeap.pop slope=9.6000 r2=0.9900');
    // The verdict agrees with the raw double: 0.95796 is under the floor -> MARGINAL, not HOLD.
    const v = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), r2Mix(1, 0.95796, 0.985)) });
    assert.equal(v.verdict, 'MARGINAL');
    assert.equal(v.subject.r2Min, 0.9579);
});

test('as printed: the verdict and the band recomputed from the 30 FIT lines equal the printed ones', () => {
    // Raw fits with more digits than a FIT line carries (median slope 3.07496 prints as 3.0750).
    const rawControl = fits(around(9.600049), around(0).map((d) => 0.975123456 + d * 0.004));
    const rawSubject = fits(around(3.07496), around(0).map((d) => 0.968765432 + d * 0.003));
    const lines = [];
    for (let i = 0; i < 15; i++) {
        lines.push(fitLine(2 * i + 1, CONTROL_NAME, asPrinted(rawControl[i])));
        lines.push(fitLine(2 * i + 2, SUBJECT_NAME, asPrinted(rawSubject[i])));
    }
    assert.equal(lines.length, 30);
    const parse = (name) => lines
        .map((l) => /^FIT (\d+) (\S+) slope=(-?\d+\.\d{4}) r2=(-?\d+\.\d{4})$/.exec(l))
        .filter((m) => { assert.ok(m, 'every FIT line has the fixed shape'); return m[2] === name; })
        .map((m) => ({ slope: Number(m[3]), r2: Number(m[4]) }));
    const reControl = parse(CONTROL_NAME), reSubject = parse(SUBJECT_NAME);
    assert.equal(reControl.length, 15);
    assert.equal(reSubject.length, 15);
    const fromRaw = calibVerdict({ control: rawControl, subject: rawSubject });
    const fromLines = calibVerdict({ control: reControl, subject: reSubject });
    assert.deepEqual(fromLines, fromRaw);
    assert.equal(fromRaw.verdict, 'HOLD');
    assert.deepEqual(fromRaw.band, [1.85, 4.31]);
    assert.deepEqual(bandOf(reSubject.map((f) => f.slope)), fromRaw.band);
    assert.equal(controlLine(fromLines), controlLine(fromRaw));
    assert.equal(calibLine(fromLines), calibLine(fromRaw));
    assert.match(calibLine(fromRaw), /^CALIB QuadHeap\.pop median_slope=3\.0750 slope_min=\d+\.\d{4} slope_max=\d+\.\d{4} r2_min=0\.\d{4} r2_median=0\.\d{4} below_floor=0 band=\[1\.85,4\.31\] -> HOLD$/);
    assert.match(controlLine(fromRaw), /^CONTROL median_slope=9\.6000 median_r2=0\.\d{4} below_floor=0 band=\[5\.76,13\.44\] -> OK$/);
});

test('summary lines: a band is printed on HOLD only; an off control prints HOST and NO-VERDICT', () => {
    const marginal = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), r2Mix(1, 0.957, 0.985)) });
    assert.match(calibLine(marginal), / below_floor=1 band=\[none\] -> MARGINAL$/);
    const reject = calibVerdict({ control: GOOD_CONTROL(), subject: fits(around(7.5), 0.5) });
    assert.match(calibLine(reject), / below_floor=15 band=\[none\] -> REJECT$/);
    const host = calibVerdict({ control: fits(around(14.0), 0.99), subject: GOOD_SUBJECT() });
    assert.match(controlLine(host), /^CONTROL median_slope=14\.0000 .* band=\[5\.76,13\.44\] -> HOST$/);
    assert.match(calibLine(host), / band=\[none\] -> NO-VERDICT$/);
});

// --- the run plan and the refusals --------------------------------------------------------------
test('interleave: 15 rounds in ABBA order (A = control first), 30 fits, 15 per kernel', () => {
    let plan = '';
    for (let i = 0; i < CALIB_N; i++) plan += controlFirst(i) ? 'A' : 'B';
    assert.equal(plan, 'ABBAABBAABBAABB');
    assert.equal(2 * CALIB_N, 30);
});

test('refusal (pure): any argument, or any node but v26.8.2, is refused; arguments are judged first', () => {
    assert.equal(refusal([], 'v26.8.2'), null);
    for (const v of ['v26.8.1', 'v26.8.3', 'v26.9.0', 'v24.0.0', 'v22.11.0', '26.8.2', '', undefined]) {
        assert.match(refusal([], v), /needs node v26\.8\.2/, 'node ' + String(v));
    }
    assert.match(refusal(['7'], 'v26.8.2'), /takes no arguments/);
    assert.match(refusal(['--help'], 'v26.8.2'), /takes no arguments/);
    assert.match(refusal(['7'], 'v22.11.0'), /takes no arguments/);
});

test('the tool refuses an extra argument: exit 2, a message, no FIT line (one spawn; nothing is measured)', () => {
    const r = spawnSync(process.execPath, [fileURLToPath(TOOL_URL), '7'], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 2, 'exit 2 = no verdict (signal ' + String(r.signal) + ')');
    assert.equal(r.stdout, '', 'a refused run prints nothing on stdout');
    assert.ok(!/FIT /.test(r.stdout), 'no FIT line');
    assert.match(r.stderr, /WitnessCalib: takes no arguments .* NO-VERDICT \(nothing measured\)/);
});

test('the tool source: gated kernels imported from ../witness.mjs, no kernel of its own, no env, refusal before measuring', () => {
    const imp = /import\s*\{([^}]*)\}\s*from\s*'\.\.\/witness\.mjs';/.exec(TOOL_SRC);
    assert.ok(imp, 'one named import from ../witness.mjs');
    const names = imp[1].split(',').map((s) => s.trim()).filter(Boolean);
    for (const need of ['measurePop', 'measureQuadPop', 'fitLogLinear', 'POP_SWEEP',
        'BINARYHEAP_R2_FLOOR', 'BINARYHEAP_SLOPE_LO', 'BINARYHEAP_SLOPE_HI']) {
        assert.ok(names.includes(need), 'imports ' + need + ' from ../witness.mjs');
    }
    // Every import is a node: builtin or ../witness.mjs -- never the library, never a second kernel file.
    const froms = [...TOOL_SRC.matchAll(/^import\b[^;]*?from\s*'([^']+)';/gm)].map((m) => m[1]);
    assert.deepEqual(froms, ['node:crypto', 'node:fs', 'node:os', 'node:url', '../witness.mjs']);
    assert.ok(!/\bimport\s*\(/.test(TOOL_SRC), 'no dynamic import');
    // No kernel of its own: no heap is built or popped here and no clock is read.
    for (const banned of [/\.build\(/, /\.pop\(/, /hrtime/, /performance\b/, /Date\.now/, /new\s+(Binary|Quad)Heap/]) {
        assert.ok(!banned.test(TOOL_SRC), 'the tool must not contain ' + String(banned));
    }
    assert.equal(TOOL_SRC.match(/\bmeasurePop\(n\)/g).length, 1, 'the control fit calls the imported measurePop once');
    assert.equal(TOOL_SRC.match(/\bmeasureQuadPop\(n\)/g).length, 1, 'the subject fit calls the imported measureQuadPop once');
    assert.ok(!/function\s+measure/.test(TOOL_SRC), 'no measure* function is defined in the tool');
    assert.ok(!/process\.env/.test(TOOL_SRC), 'no env');
    // main() refuses before it prints or measures anything.
    const body = TOOL_SRC.slice(TOOL_SRC.indexOf('function main()'));
    const at = (needle) => { const i = body.indexOf(needle); assert.ok(i > 0, 'main has ' + needle); return i; };
    assert.ok(at('refusal(process.argv.slice(2), process.version)') < at('out('), 'refusal precedes the first output');
    assert.ok(at('refusal(process.argv.slice(2), process.version)') < at('fitControl()'), 'refusal precedes the first fit');
    assert.ok(at('process.exitCode = 2;') < at('fitSubject()'), 'the refusal exit precedes the first fit');
    // main() is never executed by a test: pin its wiring by text (each line is a decision line).
    const WIRING = [
        '        for (let i = 0; i < CALIB_N; i++) {',
        '            if (controlFirst(i)) {',
        '                k = emit(control, k, CONTROL_NAME, fitControl());',
        '                k = emit(subject, k, SUBJECT_NAME, fitSubject());',
        '            } else {',
        '                k = emit(subject, k, SUBJECT_NAME, fitSubject());',
        '                k = emit(control, k, CONTROL_NAME, fitControl());',
        '            }',
        '        }',
        '        const v = calibVerdict({ control, subject });',
        '        out(controlLine(v));',
        '        out(calibLine(v));',
        "        out('loadavg_end=' + loadLine());",
        '        process.exitCode = v.code;',
        '    } catch (err) {',
    ].join('\n');
    assert.equal(TOOL_SRC.split(WIRING).length - 1, 1, 'main(): ABBA rounds -> calibVerdict({ control, subject }) -> exit code = v.code');
    assert.equal(TOOL_SRC.split('process.exitCode = ').length - 1, 3, 'exactly three exit-code writes');
    assert.equal(TOOL_SRC.split('process.exitCode = 2;').length - 1, 2, 'the refusal and the crash path both exit 2');
    const EMIT = 'function emit(fits, k, name, fit) {\n    const f = asPrinted(fit);\n    fits.push(f);\n    out(fitLine(k, name, f));\n    return k + 1;\n}';
    assert.equal(TOOL_SRC.split(EMIT).length - 1, 1, 'emit(): the recorded fit is the printed fit');
    for (const line of ["out('LogN.js=' + sha8('../../LogN.js'));", "out('witness.mjs=' + sha8('../witness.mjs'));", "out('WitnessCalib.mjs=' + sha8('./WitnessCalib.mjs'));"]) {
        assert.equal(TOOL_SRC.split(line).length - 1, 1, 'provenance line ' + line);
    }
});

test('quiesce: the tool settles ONCE before round 1 exactly as the witness gate does (same GC line, same settle), after the refusal', () => {
    // The gate's own quiesce, read from witness.mjs main(): one GC-if-exposed line, one settle.
    const GC_LINE = "if (typeof globalThis.gc === 'function') globalThis.gc();";
    const gate = WITNESS_SRC.slice(WITNESS_SRC.indexOf('async function main()'));
    const settle = /await new Promise\(\(r\) => setTimeout\(r, (\d+)\)\);/.exec(gate);
    assert.ok(settle, 'witness main() has its settle');
    assert.equal(WITNESS_SRC.split('setTimeout(').length - 1, 1, 'witness.mjs has exactly one settle');
    assert.equal(Number(settle[1]), QUIESCE_MS, 'the tool settles for the gate\'s duration');
    assert.equal(QUIESCE_MS, 3000);
    const gcAt = gate.indexOf(GC_LINE);
    assert.ok(gcAt > 0 && gcAt < settle.index, 'the gate runs its GC-if-exposed line right before the settle');
    assert.equal(gate.slice(gcAt + GC_LINE.length, settle.index).trim(), '', 'nothing between the two gate lines');
    // The tool: the same two statements, in the same order, adjacent, once, inside main().
    const TOOL_SETTLE = 'await new Promise((r) => setTimeout(r, QUIESCE_MS));';
    assert.equal(TOOL_SRC.split(GC_LINE).length - 1, 1, 'one GC-if-exposed line, textually the gate\'s');
    assert.equal(TOOL_SRC.split('setTimeout(').length - 1, 1, 'one settle');
    const body = TOOL_SRC.slice(TOOL_SRC.indexOf('async function main()'));
    const at = (needle) => { const i = body.indexOf(needle); assert.ok(i > 0, 'main has ' + needle); return i; };
    assert.equal(body.slice(at(GC_LINE) + GC_LINE.length, at(TOOL_SETTLE)).trim(), '', 'GC line then settle, adjacent');
    assert.ok(at("out('sweep='") < at("out('quiesce=settle '"), 'the quiesce line follows the provenance');
    assert.ok(at("out('quiesce=settle '") < at(GC_LINE), 'the quiesce is announced before it runs');
    assert.ok(at(TOOL_SETTLE) < at('fitControl()') && at(TOOL_SETTLE) < at('fitSubject()'), 'the settle precedes round 1');
    assert.ok(at('for (let i = 0; i < CALIB_N; i++)') > at(TOOL_SETTLE), 'the settle is outside the round loop: once');
    assert.ok(at('process.exitCode = 2;') < at(TOOL_SETTLE), 'a refusal returns before the settle');
    const code = TOOL_SRC.replace(/^\s*(\/\/|\/?\*).*$/gm, '');      // comment lines dropped
    assert.ok(!/--expose-gc|execArgv/.test(code), 'the tool never asks for --expose-gc (the gate runs without it)');
});

// --- witness.mjs: the kernels are exported and the gate runs them -------------------------------
test('witness.mjs exports the pop kernels and sweeps the gate itself uses', () => {
    assert.equal(typeof measurePop, 'function');
    assert.equal(typeof measureQuadPop, 'function');
    assert.equal(typeof measureFoil, 'function');
    assert.notEqual(measureQuadPop, measurePop);
    assert.equal(MEMBERS[0].name + '.' + MEMBERS[0].op, 'BinaryHeap.pop');
    assert.equal(MEMBERS[0].run, measurePop, 'the exported control kernel IS the gated BinaryHeap.pop kernel');
    assert.equal(MEMBERS[0].foil, measureFoil);
    assert.equal(MEMBERS[0].sweep, POP_SWEEP);
    assert.equal(MEMBERS[0].foilSweep, FOIL_SWEEP);
    assert.deepEqual(POP_SWEEP, [1e4, 3e4, 1e5, 3e5, 1e6]);
    assert.equal(MEMBERS[0].fitRuns, undefined, 'BinaryHeap.pop is a single-fit row: the shape the tool mirrors');
    assert.equal(MEMBERS[0].xOf, undefined, 'BinaryHeap.pop fits on the default log2 axis');
});

test('B5: MEMBERS is the 27 rows of the gate; row 25 is QuadHeap.pop, run by the calibrated kernel on its band', () => {
    assert.equal(MEMBERS.length, 27);
    const row = MEMBERS[25];
    assert.equal(row.name, 'QuadHeap', 'the 25 rows before it keep their order, BPlusTree.get comes after it');
    assert.equal(row.op, 'pop');
    assert.equal(row.run, measureQuadPop, 'the calibrated kernel IS the gated QuadHeap.pop kernel');
    assert.equal(MEMBERS.filter((m) => m.run === measureQuadPop).length, 1, 'exactly one MEMBERS row runs measureQuadPop');
    assert.equal(MEMBERS.filter((m) => m.name === 'QuadHeap').length, 1, 'exactly one QuadHeap row');
    assert.equal(row.r2Floor, 0.958, 'the shared R^2 floor, as a literal');
    assert.equal(row.r2Floor, BINARYHEAP_R2_FLOOR);
    assert.equal(row.sweep, POP_SWEEP, 'the sweep the tool calibrated on');
    assert.equal(row.foilSweep, FOIL_SWEEP);
    assert.equal(row.foil, measureFoil);
    assert.equal(row.foilName, MEMBERS[0].foilName, 'the same foil label as the BinaryHeap.pop row');
    assert.equal(row.fitRuns, undefined, 'a single-fit row: the shape the tool calibrated');
    assert.equal(row.xOf, undefined, 'fits on the default log2 axis');
    assert.equal(row.slopeLo, 5.33, 'the band low the calibration printed');
    assert.equal(row.slopeHi, 12.43, 'the band high the calibration printed');
    assert.equal(WITNESS.QUADHEAP_POP_SLOPE_LO, 5.33, 'the exported band low');
    assert.equal(WITNESS.QUADHEAP_POP_SLOPE_HI, 12.43, 'the exported band high');
});

test('measureQuadPop is measurePop token for token, with QuadHeap in place of BinaryHeap', () => {
    const control = measurePop.toString();
    assert.equal(control.match(/BinaryHeap/g).length, 2, 'measurePop names BinaryHeap at its warm build and its timed build');
    assert.ok(!/QuadHeap/.test(control), 'measurePop is untouched by QuadHeap');
    // The oracle above is measurePop itself: pin its text too, so the two kernels cannot drift together.
    assert.equal(createHash('sha256').update(control).digest('hex').slice(0, 8), '78e1ef41', 'measurePop text is the frozen control kernel');
    const expected = control.replace('function measurePop(', 'function measureQuadPop(').replaceAll('BinaryHeap', 'QuadHeap');
    assert.equal(measureQuadPop.toString(), expected);
});

test('smoke: measureQuadPop(4096) drains real QuadHeaps and returns a finite positive number (magnitude never asserted)', () => {
    // Cost: reps = ceil(4e6 / 4096) = 977 timed drains + 1 warm drain = 978 Floyd builds and
    // 978 * 4096 = 4,005,888 pops; the kernel's fixed minimum (it times ~4e6 pops at any n).
    const v = measureQuadPop(4096);
    assert.equal(typeof v, 'number');
    assert.ok(Number.isFinite(v) && v > 0, 'measureQuadPop(4096) = ' + String(v));
});
