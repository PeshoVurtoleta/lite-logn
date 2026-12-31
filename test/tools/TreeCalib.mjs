/**
 * @zakkster/lite-logn -- slope-band CALIBRATION of the BPlusTree.get witness row (offline, run once).
 *
 *     node test/tools/TreeCalib.mjs
 *
 * The procedure of decisions/0004-witness-band.md, as WitnessCalib.mjs runs it for QuadHeap.pop: N = 15
 * fits of BPlusTree.get (the SUBJECT) interleaved round by round, in ABBA order, with 15 fits of
 * BinaryHeap.pop (the CONTROL, whose band is frozen). The band is the MEDIAN subject slope x [0.6, 1.4].
 * Every decision is made by the pure functions imported from WitnessCalib.mjs; this file adds the
 * subject's lane, its summary line and its provenance lines. Both kernels and both sweeps are the GATED
 * ones, imported from ../witness.mjs: no kernel is defined here and the library is never imported.
 *
 * Fixed by construction: no env, no argv, N = 15, one node (CALIB_NODE). Any argument and any other node
 * is refused BEFORE the first measurement: exit 2, nothing on stdout.
 *
 * Exit code = the verdict:
 *   0 HOLD        control OK and all 15 subject fits clear the R^2 floor -> the band is printed
 *   1 MARGINAL    control OK, a subject fit misses the floor, the subject MEDIAN R^2 clears it
 *   1 REJECT      control OK, the subject median R^2 misses the floor (or its median slope is <= 0)
 *   2 NO-VERDICT  refused, crashed, or the CONTROL is off: the host is inconclusive
 * The verdict and the band follow from the 30 FIT lines alone (the "as printed" rule of WitnessCalib.mjs),
 * so a saved log can be judged again without measuring. This is a TIMED run: it goes through the suite
 * quiet lock.
 */

import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
    CALIB_N, CONTROL_NAME, QUIESCE_MS,
    asPrinted, calibVerdict, controlFirst, controlLine, fitLine, refusal,
} from './WitnessCalib.mjs';
import { fitLogLinear, measurePop, measureBPlusTreeGet, POP_SWEEP, BP_GET_SWEEP } from '../witness.mjs';

export const TREE_SUBJECT = 'BPlusTree.get';

/** The CALIB summary line of a calibVerdict() result; the band is printed on HOLD only. */
export function treeCalibLine(v) {
    const s = v.subject;
    return 'CALIB ' + TREE_SUBJECT + ' median_slope=' + s.medianSlope.toFixed(4) +
        ' slope_min=' + s.slopeMin.toFixed(4) + ' slope_max=' + s.slopeMax.toFixed(4) +
        ' r2_min=' + s.r2Min.toFixed(4) + ' r2_median=' + s.r2Median.toFixed(4) +
        ' below_floor=' + s.belowFloor +
        ' band=[' + (v.band === null ? 'none' : v.band[0].toFixed(2) + ',' + v.band[1].toFixed(2)) + '] -> ' +
        v.verdict;
}

/**
 * The 15 rounds and the verdict. `fitA` (control) and `fitB` (subject) each take one fit `{ slope, r2 }`
 * per call; `print` gets the 30 FIT lines, the CONTROL line and the CALIB line. A fit is recorded exactly
 * as its FIT line shows it, and the verdict is computed from the recorded fits. Reads no clock itself,
 * so a test can drive it with made-up fits.
 * @returns the calibVerdict() result
 */
export function calibrate(fitA, fitB, print) {
    const control = [], subject = [];
    let k = 1;
    const take = (fits, name, fit) => {
        const f = asPrinted(fit);
        fits.push(f);
        print(fitLine(k++, name, f));
    };
    for (let i = 0; i < CALIB_N; i++) {
        if (controlFirst(i)) {
            take(control, CONTROL_NAME, fitA());
            take(subject, TREE_SUBJECT, fitB());
        } else {
            take(subject, TREE_SUBJECT, fitB());
            take(control, CONTROL_NAME, fitA());
        }
    }
    const v = calibVerdict({ control, subject });
    print(controlLine(v));
    print(treeCalibLine(v));
    return v;
}

// --- the measuring path (never reached on import; see the main guard) --------------------------
// One fit = one sweep on the log2(n) axis: laneFit() of ../witness.mjs for a row with no `fitRuns` and no
// `xOf`. The gate's single R^2 retry is left out on purpose: a calibration takes every fit as measured.
// Two OWN literals: each kernel keeps its own call site.
function fitControl() {
    const xs = [], ys = [];
    for (const n of POP_SWEEP) { xs.push(Math.log2(n)); ys.push(measurePop(n)); }
    return fitLogLinear(xs, ys);
}

function fitSubject() {
    const xs = [], ys = [];
    for (const n of BP_GET_SWEEP) { xs.push(Math.log2(n)); ys.push(measureBPlusTreeGet(n)); }
    return fitLogLinear(xs, ys);
}

function out(line) { process.stdout.write(line + '\n'); }
function sha256(rel) {
    return createHash('sha256').update(readFileSync(new URL(rel, import.meta.url))).digest('hex');
}
function loadLine() { return loadavg().map((v) => v.toFixed(2)).join(' '); }

async function main() {
    const why = refusal(process.argv.slice(2), process.version);
    if (why !== null) {
        process.stderr.write('TreeCalib: ' + why + ' -> NO-VERDICT (nothing measured)\n');
        process.exitCode = 2;
        return;
    }
    try {
        out('date_utc=' + new Date().toISOString().slice(0, 19) + 'Z');
        out('node=' + process.version);
        out('loadavg=' + loadLine());
        out('LogN.js=' + sha256('../../LogN.js'));
        out('witness.mjs=' + sha256('../witness.mjs'));
        out('TreeCalib.mjs=' + sha256('./TreeCalib.mjs'));
        out('WitnessCalib.mjs=' + sha256('./WitnessCalib.mjs'));
        out('N=' + CALIB_N);
        out('sweep ' + CONTROL_NAME + '=' + POP_SWEEP.join(','));
        out('sweep ' + TREE_SUBJECT + '=' + BP_GET_SWEEP.join(','));
        // Quiesce ONCE before round 1, as the witness gate does before its first row. The tool is run
        // WITHOUT --expose-gc, as `npm run witness` is; the line says whether a GC was available.
        out('quiesce=settle ' + QUIESCE_MS + ' ms gc=' + (typeof globalThis.gc === 'function' ? 'yes' : 'no'));
        if (typeof globalThis.gc === 'function') globalThis.gc();
        await new Promise((r) => setTimeout(r, QUIESCE_MS));
        const v = calibrate(fitControl, fitSubject, out);
        out('loadavg_end=' + loadLine());
        process.exitCode = v.code;
    } catch (err) {
        // A crash is never a verdict: an uncaught throw would exit 1, the MARGINAL / REJECT code.
        process.stderr.write('TreeCalib: ' + String(err && err.message) + ' -> NO-VERDICT\n');
        process.exitCode = 2;
    }
}

// Run ONLY as the process entry point. Real paths on both sides: a symlinked call must still run, never
// fall through to a silent exit 0.
function isMain() {
    const entry = process.argv[1];
    if (typeof entry !== 'string') return false;
    try { return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isMain()) {
    main();
}
