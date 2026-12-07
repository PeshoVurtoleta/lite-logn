/**
 * @zakkster/lite-logn -- witness slope-band CALIBRATION tool (offline, run once per new gated op).
 *
 *     node test/tools/WitnessCalib.mjs
 *
 * decisions/0004-witness-band.md: the R^2 floor is FROZEN family-wide; a member's slope band per op
 * is N = 15 fits, the MEDIAN slope x [0.6, 1.4]. This tool runs that procedure for QuadHeap.pop
 * (the SUBJECT) with BinaryHeap.pop (the CONTROL, whose band is already frozen) interleaved round
 * by round, so a host that cannot reproduce the control is reported as NO verdict instead of a band.
 *
 * Fixed by construction: no env, no argv, N = 15, the gated sweep (POP_SWEEP) and node v26.8.2.
 * Before round 1 it quiesces once the way the gate does (the same GC-if-exposed and settle).
 * Any extra argument or any other node is refused BEFORE the first measurement (exit 2).
 * The kernels are the GATED ones, imported from ../witness.mjs (measurePop / measureQuadPop); this
 * file defines no kernel and never imports the library.
 *
 * Exit code = the verdict:
 *   0 HOLD        control OK and all 15 subject fits clear the R^2 floor -> the band is printed
 *   1 MARGINAL    control OK, a subject fit misses the floor, the subject MEDIAN R^2 clears it
 *   1 REJECT      control OK, the subject median R^2 misses the floor (or its median slope is <= 0)
 *   2 NO-VERDICT  refused, crashed, or the CONTROL is off (median slope outside its frozen band,
 *                 or >= 2 of its 15 fits under the floor): the host is inconclusive
 * A band is printed only on HOLD. This is a TIMED run: it goes through the suite quiet lock.
 *
 * "As printed" rule (so a reviewer can recompute every verdict line from the 30 FIT lines alone):
 * each fit is recorded exactly as its FIT line prints it -- the slope ROUNDED to 4 decimals, the
 * R^2 CUT (never rounded up) to 4 decimals -- and the medians, the counts, the band and the verdict
 * are computed from those recorded values, never from the raw doubles. The R^2 is cut so that
 * "printed R^2 >= floor" is exactly "raw R^2 >= floor" (the floor has <= 4 decimals). The band edges
 * are rounded to 2 decimals half-up in exact integer arithmetic, not by a float multiply.
 */

import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
    fitLogLinear, measurePop, measureQuadPop, POP_SWEEP,
    BINARYHEAP_R2_FLOOR, BINARYHEAP_SLOPE_LO, BINARYHEAP_SLOPE_HI,
} from '../witness.mjs';

export const CALIB_N = 15;                 // fits per kernel (decisions/0004); odd, so the median is a real sample
export const CALIB_NODE = 'v26.8.2';       // the only node this tool measures on
export const CONTROL_NAME = 'BinaryHeap.pop';
export const SUBJECT_NAME = 'QuadHeap.pop';
const CALIB_MID = CALIB_N >> 1;            // index of the median in a sorted run of CALIB_N
const CONTROL_MAX_BELOW = 1;               // control fits allowed under the R^2 floor; one more = host inconclusive
const BAND_LO_TENTHS = 6;                  // band = median x [0.6, 1.4], kept as integer tenths
const BAND_HI_TENTHS = 14;
const BAND_MEDIAN_MAX = 1e6;               // above this the integer band arithmetic is not trusted: no band
export const QUIESCE_MS = 3000;            // the witness gate's settle before its first row (witness.mjs main())

function fail(why) { throw new RangeError('[lite-logn] WitnessCalib: ' + why); }
function ascending(a, b) { return a - b; }

/** A slope as its FIT line prints it: rounded to 4 decimals. */
export function round4(x) { return Number(x.toFixed(4)); }

/** An R^2 as its FIT line prints it: CUT to 4 decimals (toward -Infinity), never rounded up. */
export function cut4(x) {
    const r = Number(x.toFixed(4));
    return r > x ? Number((r - 0.0001).toFixed(4)) : r;
}

// One band edge, exact: m = the median in units of 1e-4, tenths = 6 or 14 -> the product is an
// integer in units of 1e-5; round it half-up to units of 1e-2.
function bandEdge(m, tenths) {
    const p = m * tenths;
    const r = p % 1000;
    return ((p - r) / 1000 + (r >= 500 ? 1 : 0)) / 100;
}

/**
 * The slope band of exactly 15 fit slopes: [round2(median x 0.6), round2(median x 1.4)], the median
 * taken over the slopes ROUNDED AS PRINTED (4 decimals). Throws on any other count, on a member
 * that is not a finite number, and on a median that is not in (0, 1e6) (no band exists for it).
 * @param {number[]} slopes
 * @returns {[number, number]}
 */
export function bandOf(slopes) {
    if (!Array.isArray(slopes) || slopes.length !== CALIB_N) {
        fail('bandOf needs an array of exactly ' + CALIB_N + ' slopes, got ' +
            (Array.isArray(slopes) ? slopes.length + ' entries' : String(slopes)));
    }
    const s = new Array(CALIB_N);
    for (let i = 0; i < CALIB_N; i++) {
        if (!Number.isFinite(slopes[i])) fail('bandOf slope #' + i + ' is not a finite number: ' + String(slopes[i]));
        s[i] = round4(slopes[i]);
    }
    s.sort(ascending);
    const median = s[CALIB_MID];
    if (!(median > 0 && median < BAND_MEDIAN_MAX)) fail('bandOf median slope must be in (0, 1e6), got ' + median);
    const m = Math.round(median * 10000);
    return [bandEdge(m, BAND_LO_TENTHS), bandEdge(m, BAND_HI_TENTHS)];
}

function checkFits(fits, label) {
    if (!Array.isArray(fits) || fits.length !== CALIB_N) {
        fail(label + ' needs an array of exactly ' + CALIB_N + ' fits, got ' +
            (Array.isArray(fits) ? fits.length + ' entries' : String(fits)));
    }
    for (let i = 0; i < CALIB_N; i++) {
        const f = fits[i];
        if (f === null || typeof f !== 'object' || !Number.isFinite(f.slope) || !Number.isFinite(f.r2)) {
            fail(label + ' fit #' + i + ' needs a finite slope and a finite r2');
        }
    }
}

function sortedSlopes(fits) {
    const out = new Array(CALIB_N);
    for (let i = 0; i < CALIB_N; i++) out[i] = round4(fits[i].slope);
    return out.sort(ascending);
}

function sortedR2s(fits) {
    const out = new Array(CALIB_N);
    for (let i = 0; i < CALIB_N; i++) out[i] = cut4(fits[i].r2);
    return out.sort(ascending);
}

// How many of the R^2 values miss the shared floor (the gate's own test is `r2 >= floor`).
function belowFloor(r2s) {
    let n = 0;
    for (let i = 0; i < CALIB_N; i++) if (!(r2s[i] >= BINARYHEAP_R2_FLOOR)) n++;
    return n;
}

/**
 * The calibration verdict, PURE (no measuring). `control` and `subject` are arrays of exactly 15
 * `{ slope, r2 }`; anything else throws (fail closed, also for a non-finite member).
 * The CONTROL is judged first: off control -> code 2, no verdict on the subject at all.
 * @param {{ control: {slope:number,r2:number}[], subject: {slope:number,r2:number}[] }} input
 * @returns {{ code: 0|1|2, verdict: 'HOLD'|'MARGINAL'|'REJECT'|'NO-VERDICT', band: [number, number]|null,
 *   control: { ok: boolean, medianSlope: number, medianR2: number, belowFloor: number },
 *   subject: { medianSlope: number, slopeMin: number, slopeMax: number, r2Min: number, r2Median: number, belowFloor: number } }}
 */
export function calibVerdict(input) {
    if (input === null || typeof input !== 'object') fail('calibVerdict needs { control, subject }');
    const control = input.control, subject = input.subject;
    checkFits(control, 'control');
    checkFits(subject, 'subject');
    const cs = sortedSlopes(control), cr = sortedR2s(control);
    const ss = sortedSlopes(subject), sr = sortedR2s(subject);
    const cBelow = belowFloor(cr), sBelow = belowFloor(sr);
    const controlOk = cs[CALIB_MID] >= BINARYHEAP_SLOPE_LO && cs[CALIB_MID] <= BINARYHEAP_SLOPE_HI &&
        cBelow <= CONTROL_MAX_BELOW;
    let code = 1, verdict = 'REJECT', band = null;
    if (!controlOk) {
        code = 2; verdict = 'NO-VERDICT';
    } else if (sBelow === 0 && ss[CALIB_MID] > 0) {
        band = bandOf(ss);
        code = 0; verdict = 'HOLD';
    } else if (sBelow > 0 && sr[CALIB_MID] >= BINARYHEAP_R2_FLOOR) {
        verdict = 'MARGINAL';
    }
    return {
        code, verdict, band,
        control: { ok: controlOk, medianSlope: cs[CALIB_MID], medianR2: cr[CALIB_MID], belowFloor: cBelow },
        subject: {
            medianSlope: ss[CALIB_MID], slopeMin: ss[0], slopeMax: ss[CALIB_N - 1],
            r2Min: sr[0], r2Median: sr[CALIB_MID], belowFloor: sBelow,
        },
    };
}

/** Round i (0-based) of the ABBA interleave: true = control then subject (A), false = subject then control (B). */
export function controlFirst(i) { return (((i + 1) >> 1) & 1) === 0; }

/** Why this process must not measure (a message), or null when it may. Arguments are judged first. */
export function refusal(argv, version) {
    if (argv.length !== 0) {
        return 'takes no arguments (got ' + argv.length + '): N = ' + CALIB_N + ', the sweep and the build are fixed';
    }
    if (version !== CALIB_NODE) return 'needs node ' + CALIB_NODE + ', this is ' + String(version);
    return null;
}

/** The recorded form of a raw fit: exactly what its FIT line prints. */
export function asPrinted(fit) { return { slope: round4(fit.slope), r2: cut4(fit.r2) }; }

/** `FIT <i> <name> slope=<4 decimals> r2=<4 decimals>` for a RECORDED fit (see asPrinted). */
export function fitLine(i, name, f) {
    return 'FIT ' + i + ' ' + name + ' slope=' + f.slope.toFixed(4) + ' r2=' + f.r2.toFixed(4);
}

/** The CONTROL summary line of a calibVerdict() result. */
export function controlLine(v) {
    const c = v.control;
    return 'CONTROL median_slope=' + c.medianSlope.toFixed(4) + ' median_r2=' + c.medianR2.toFixed(4) +
        ' below_floor=' + c.belowFloor +
        ' band=[' + BINARYHEAP_SLOPE_LO.toFixed(2) + ',' + BINARYHEAP_SLOPE_HI.toFixed(2) + '] -> ' +
        (c.ok ? 'OK' : 'HOST');
}

/** The CALIB summary line of a calibVerdict() result; the band is printed on HOLD only. */
export function calibLine(v) {
    const s = v.subject;
    return 'CALIB ' + SUBJECT_NAME + ' median_slope=' + s.medianSlope.toFixed(4) +
        ' slope_min=' + s.slopeMin.toFixed(4) + ' slope_max=' + s.slopeMax.toFixed(4) +
        ' r2_min=' + s.r2Min.toFixed(4) + ' r2_median=' + s.r2Median.toFixed(4) +
        ' below_floor=' + s.belowFloor +
        ' band=[' + (v.band === null ? 'none' : v.band[0].toFixed(2) + ',' + v.band[1].toFixed(2)) + '] -> ' +
        v.verdict;
}

// --- the measuring path (never reached on import; see the main guard) --------------------------
// One fit = one sweep over POP_SWEEP, computed the way the witness gate computes a row's fit from
// `row.run` for a row with no `fitRuns` and no `xOf` (the BinaryHeap.pop row's shape). Mirrored
// from test/witness.mjs: laneFit()'s single-fit branch
// (`const xs = [], ys = []; for (const n of m.sweep) { xs.push(xOf(n)); ys.push(m.run(n)); }
// return fitLogLinear(xs, ys);`) with the main loop's default `const xOf = m.xOf || Math.log2;` as
// called by `let fit = laneFit(m, xOf);`. NOT mirrored, on purpose (a calibration takes every fit as
// measured): the W1 retry (`if (v.retryEligible)`) and the foil. Two OWN literals: each kernel keeps its own call site.
function fitControl() {
    const xs = [], ys = [];
    for (const n of POP_SWEEP) { xs.push(Math.log2(n)); ys.push(measurePop(n)); }
    return fitLogLinear(xs, ys);
}

function fitSubject() {
    const xs = [], ys = [];
    for (const n of POP_SWEEP) { xs.push(Math.log2(n)); ys.push(measureQuadPop(n)); }
    return fitLogLinear(xs, ys);
}

function out(line) { process.stdout.write(line + '\n'); }
function sha8(rel) {
    return createHash('sha256').update(readFileSync(new URL(rel, import.meta.url))).digest('hex').slice(0, 8);
}
function loadLine() { return loadavg().map((v) => v.toFixed(2)).join(' '); }

// Record one measured fit as printed, print its FIT line, return the next 1-based line index.
function emit(fits, k, name, fit) {
    const f = asPrinted(fit);
    fits.push(f);
    out(fitLine(k, name, f));
    return k + 1;
}

async function main() {
    const why = refusal(process.argv.slice(2), process.version);
    if (why !== null) {
        process.stderr.write('WitnessCalib: ' + why + ' -> NO-VERDICT (nothing measured)\n');
        process.exitCode = 2;
        return;
    }
    try {
        out('date_utc=' + new Date().toISOString().slice(0, 19) + 'Z');
        out('node=' + process.version);
        out('loadavg=' + loadLine());
        out('LogN.js=' + sha8('../../LogN.js'));
        out('witness.mjs=' + sha8('../witness.mjs'));
        out('WitnessCalib.mjs=' + sha8('./WitnessCalib.mjs'));
        out('N=' + CALIB_N);
        out('sweep=' + POP_SWEEP.join(','));
        // Quiesce ONCE before round 1, exactly as the gate does before its first row: mirrored from
        // test/witness.mjs main() (its "Offline hygiene: quiesce before timing" step: the GC when
        // `gc` is exposed, then the settle), an own literal. The tool is run WITHOUT --expose-gc,
        // as `npm run witness` is, so the GC branch is normally not taken; the line below says which.
        out('quiesce=settle ' + QUIESCE_MS + ' ms gc=' + (typeof globalThis.gc === 'function' ? 'yes' : 'no'));
        if (typeof globalThis.gc === 'function') globalThis.gc();
        await new Promise((r) => setTimeout(r, QUIESCE_MS));
        const control = [], subject = [];
        let k = 1;
        for (let i = 0; i < CALIB_N; i++) {
            if (controlFirst(i)) {
                k = emit(control, k, CONTROL_NAME, fitControl());
                k = emit(subject, k, SUBJECT_NAME, fitSubject());
            } else {
                k = emit(subject, k, SUBJECT_NAME, fitSubject());
                k = emit(control, k, CONTROL_NAME, fitControl());
            }
        }
        const v = calibVerdict({ control, subject });
        out(controlLine(v));
        out(calibLine(v));
        out('loadavg_end=' + loadLine());
        process.exitCode = v.code;
    } catch (err) {
        // A crash is never a verdict: an uncaught throw would exit 1, the MARGINAL / REJECT code.
        process.stderr.write('WitnessCalib: ' + String(err && err.message) + ' -> NO-VERDICT\n');
        process.exitCode = 2;
    }
}

// Run ONLY as the process entry point (the witness.mjs main-guard discipline), so the test can
// import the pure functions above without measuring anything. Real paths on both sides: a
// symlinked invocation must still run, never fall through to a silent exit 0.
function isMain() {
    const entry = process.argv[1];
    if (typeof entry !== 'string') return false;
    try { return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isMain()) {
    main();
}
