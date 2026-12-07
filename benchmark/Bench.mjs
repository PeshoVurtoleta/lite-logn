/**
 * @zakkster/lite-logn -- benchmark orchestrator.
 *
 *     npm run bench          # run every (member x dimension) cell, write results.json
 *     npm run bench:report   # the above, then render benchmark/report.html
 *
 * Repo-only. The orchestrator spawns ONE child process per (member x dimension)
 * cell (node:child_process) so each measurement gets a clean GC/JIT state -- a
 * warm JIT or a fragmented heap from a prior cell would bias the next. Each child
 * runs in single-cell mode, computes exactly one dimension, and prints its JSON
 * result on stdout; the parent collects them, prints an honesty header + summary
 * tables, and writes benchmark/results.json for Report.mjs to render.
 *
 * Children are spawned WITH --expose-gc so the D6 allocation-rate curve is real;
 * the parent needs no special flags.
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { runDimension, vacuityCheck, clearWitness } from './Dimensions.mjs';
import {
    SUBJECTS, DIMENSIONS, DIMENSION_TITLES, baselineFor, counterFoilFor, cells,
    OP_CLASS, CLEAR_WITNESS_EXCLUDED,
} from './Matrix.mjs';
import { DEFAULT_SEED } from './Harness.mjs';

const THIS_FILE = fileURLToPath(import.meta.url);
const RESULTS_PATH = fileURLToPath(new URL('./results.json', import.meta.url));

function parseArg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

/** Threshold above which the drift sentinel discloses thermal / turbo noise. */
export const DRIFT_LIMIT = 0.10;

/**
 * Fractional drift between two readings of the same cheap cell: |second-first|/first.
 * Pure + exported so the sentinel logic is unit-testable without spawning children.
 * FAIL CLOSED: a non-positive first reading returns 0 (no basis to claim drift).
 * @param {number} first
 * @param {number} second
 * @returns {number}
 */
export function driftFraction(first, second) {
    if (!(first > 0) || !isFinite(second)) return 0;
    return Math.abs(second - first) / first;
}

/** True iff the drift fraction exceeds the disclosure threshold. Pure + exported. */
export function driftExceeds(first, second, limit = DRIFT_LIMIT) {
    return driftFraction(first, second) > limit;
}

/** The cheap comparable scalar the sentinel compares across two runs (D2 first checkpoint). */
export function sentinelMetric(result) {
    if (result && Array.isArray(result.points) && result.points.length > 0) return result.points[0].nsPerOp;
    return 0;
}

// ---------------------------------------------------------------------------
// Single-cell mode: run exactly one dimension and emit its JSON on stdout.
// ---------------------------------------------------------------------------
async function runCell() {
    const member = parseArg('--member', null);
    const dim = parseArg('--dim', null);
    const seed = (parseInt(parseArg('--seed', String(DEFAULT_SEED)), 10) >>> 0);
    if (!SUBJECTS.includes(member) || !DIMENSIONS.includes(dim)) {
        process.stderr.write('[bench] bad cell: member=' + member + ' dim=' + dim + '\n');
        process.exit(2);
    }
    // Quiesce before the two THERMAL-SENSITIVE dimensions -- the D1 witness fit (its
    // shallow sub-4ns lines tilt under scheduler/thermal residue) and the D6 heap-delta
    // alloc curve (its ~1 B/op noise floor rises under a loaded CPU). This mirrors the
    // shipped witness's own pre-measurement settle EXACTLY; it does NOT touch any frozen
    // r2 floor / slope band, and the median-based dimensions (D2..D5, D7, D8) do not need it.
    if (dim === 'D1' || dim === 'D6') {
        if (typeof globalThis.gc === 'function') globalThis.gc();
        await new Promise((r) => setTimeout(r, 3000));
    }
    const result = await runDimension(member, dim, { seed });
    result.baseline = baselineFor(member, dim);
    vacuityCheck(result); // fail closed: an empty array or an impossible 0 -> throw -> non-zero exit
    process.stdout.write(JSON.stringify(result));
}

// ---------------------------------------------------------------------------
// Orchestrator mode: spawn a child per cell, collect, summarize, persist.
// ---------------------------------------------------------------------------

/**
 * Parse a child's stdout as the JSON cell result. Isolated from spawnCell so a
 * child that writes partial/garbage/empty JSON is a testable, named failure mode
 * rather than an inline try/catch only exercised by a real spawn. Exported for the
 * QA gate (test/Bench.test.mjs).
 * @param {string} member
 * @param {string} dim
 * @param {string} stdout
 * @returns {object}
 */
export function parseCellResult(member, dim, stdout) {
    try {
        return JSON.parse((stdout || '').trim());
    } catch (e) {
        throw new Error('[bench] cell ' + member + '/' + dim + ' bad JSON: ' + e.message);
    }
}

function spawnCell(member, dim, seed) {
    const r = spawnSync(process.execPath, [
        '--expose-gc', THIS_FILE, '--cell',
        '--member', member, '--dim', dim, '--seed', String(seed),
    ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) {
        const err = (r.stderr || '').trim() || ('exit ' + r.status);
        throw new Error('[bench] cell ' + member + '/' + dim + ' FAILED: ' + err);
    }
    return parseCellResult(member, dim, r.stdout);
}

// The printed row label is the op object's own `row` key; a missing one is an error, never a guess.
function rowOf(o) {
    if (typeof o.row !== 'string') throw new Error('[bench] op result has no row key: ' + JSON.stringify(o.op));
    return o.row;
}

function fmt(x) {
    if (typeof x !== 'number' || !isFinite(x)) return String(x);
    if (x === 0) return '0';
    if (x >= 1000) return x.toFixed(0);
    if (x >= 1) return x.toFixed(2);
    return x.toFixed(4);
}

function printHeader(seed) {
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const cpus = os.cpus();
    const cpuModel = (cpus && cpus.length ? cpus[0].model : 'unknown');
    const cpuCount = (cpus ? cpus.length : 0);
    console.log('===========================================================================');
    console.log('@zakkster/lite-logn -- benchmark suite (' + DIMENSIONS.length + ' dimensions, ' +
        SUBJECTS.length + ' members vs O(n) foils)');
    console.log('===========================================================================');
    console.log('  seed:    0x' + (seed >>> 0).toString(16) + ' (' + (seed >>> 0) + ')');
    console.log('  node:    ' + process.version);
    console.log('  cpu:     ' + cpuModel + ' x' + cpuCount);
    console.log('  arch:    ' + process.arch + ' / ' + process.platform);
    console.log('  date:    ' + now + ' UTC');
    console.log('  gc:      child processes spawned with --expose-gc');
    console.log('  NOTE:    D1 is the O(log n) WITNESS (r2/slope/foil-r2), delegated to test/witness.mjs.');
    console.log('  NOTE:    D4 is a PORTABLE PROXY (no native perf counters); see the report.');
    console.log('');
}

function summarize(results) {
    // D1 -- the O(log n) Witness fit, per gated op-row.
    console.log('-- D1 O(log n) Witness (nsPerOp = intercept + slope*log2 n) -----------------');
    console.log('  member.op          r2       slope    band              on?   foil r2  off?');
    for (const m of SUBJECTS) {
        const r = results[m + '/D1'];
        for (const o of r.ops) {
            const band = '[' + fmt(o.slopeLo) + ',' + fmt(o.slopeHi) + ']';
            console.log('  ' + rowOf(o).padEnd(18) + ' ' +
                o.r2.toFixed(4).padStart(7) + '  ' + fmt(o.slope).padStart(6) + '  ' +
                band.padStart(15) + '  ' + (o.onLine ? 'ON ' : 'OFF') + '   ' +
                o.foilR2.toFixed(4).padStart(6) + '  ' + (o.foilOff ? 'off' : 'ON!'));
        }
        if (typeof r.counterFoil === 'object') {
            console.log('    counter-foil ' + r.counterFoil.name + ' get=' + fmt(r.counterFoil.getNsPerOp) +
                ' ns/op (O(1), order-blind); max single insert=' + fmt(r.maxSingleOp) + ' ns (disclosed)');
        }
    }
    console.log('');

    // D2 amortized drift.
    console.log('-- D2 amortized drift (last/first cumulative ns/op; ~1.0 == flat) ----------');
    for (const m of SUBJECTS) {
        const r = results[m + '/D2'];
        console.log('  ' + m.padEnd(12) + ' drift=' + fmt(r.drift));
    }
    console.log('');

    // D3 memory.
    console.log('-- D3 memory (bytes/live vs theoretical min) -------------------------------');
    console.log('  member       peakBytes   B/live   theoMin   overhead x');
    for (const m of SUBJECTS) {
        const r = results[m + '/D3'];
        console.log('  ' + m.padEnd(11) + ' ' +
            String(r.peakBackingBytes).padStart(9) + '   ' + fmt(r.bytesPerLive).padStart(6) + '   ' +
            String(r.theoreticalMinPerLive).padStart(7) + '   ' + fmt(r.overheadRatio).padStart(8));
    }
    console.log('');

    // D5 bundle.
    console.log('-- D5 bundle size (esbuild min + gzip, bytes) ------------------------------');
    console.log('  member       single.gz   all.gz    ratio   < 40%?');
    for (const m of SUBJECTS) {
        const r = results[m + '/D5'];
        console.log('  ' + m.padEnd(11) + ' ' +
            String(r.single.gzip).padStart(9) + '   ' + String(r.all.gzip).padStart(6) + '   ' +
            (r.ratio).toFixed(3).padStart(5) + '   ' + (r.underForty ? 'yes' : 'NO'));
    }
    console.log('');

    // D6 alloc + GC curve.
    console.log('-- D6 GC pressure (per op-row, max over the n=1e3..1e6 curve) --------------');
    console.log('  member       zeroAlloc  maxMajorGC  maxPause(ms/1e6op)');
    for (const m of SUBJECTS) {
        const r = results[m + '/D6'];
        console.log('  ' + m.padEnd(11) + ' ' +
            String(r.zeroAlloc).padStart(9) + '  ' + String(r.maxMajor).padStart(10) + '  ' +
            fmt(r.maxPauseMsPerMillion).padStart(10));
    }
    console.log('');
}

async function orchestrate() {
    const seed = (parseInt(parseArg('--seed', String(DEFAULT_SEED)), 10) >>> 0);
    printHeader(seed);

    const all = cells();
    const results = {};
    let failures = 0;
    for (const c of all) {
        process.stderr.write('  running ' + c.member + '/' + c.dim + ' (' +
            DIMENSION_TITLES[c.dim] + ') ...\n');
        try {
            results[c.member + '/' + c.dim] = spawnCell(c.member, c.dim, seed);
        } catch (e) {
            failures++;
            process.stderr.write('  ' + e.message + '\n');
        }
    }

    if (failures > 0) {
        process.stderr.write('[bench] ' + failures + ' cell(s) failed\n');
        process.exit(1);
    }

    summarize(results);

    // Drift sentinel: re-run ONE canonical cheap cell (BinaryHeap/D2) after the whole
    // matrix and compare its first-checkpoint ns/op to the first run's. A large gap
    // means the box heated up (thermal throttle / turbo down-clock) DURING the run, so
    // earlier cells were measured on a faster machine than later ones. This is
    // DISCLOSURE, not a hard failure: a noisy run is still a run, so exit stays 0.
    let sentinelKey = results['BinaryHeap/D2'] ? 'BinaryHeap/D2' : null;
    if (!sentinelKey) for (const m of SUBJECTS) if (results[m + '/D2']) { sentinelKey = m + '/D2'; break; }
    let sentinel = null;
    if (sentinelKey) {
        const first = sentinelMetric(results[sentinelKey]);
        const [sMember, sDim] = sentinelKey.split('/');
        const second = sentinelMetric(spawnCell(sMember, sDim, seed));
        const drift = driftFraction(first, second);
        sentinel = { cell: sentinelKey, first, second, drift, limit: DRIFT_LIMIT };
        if (driftExceeds(first, second)) {
            console.log('[bench] WARNING: thermal/turbo drift ' + (drift * 100).toFixed(0) +
                '% on the sentinel cell (' + sentinelKey + ' ' + fmt(first) + ' -> ' +
                fmt(second) + ' ns/op) -- results may be noisy');
        }
    }

    const cpus = os.cpus();
    const payload = {
        meta: {
            seed, node: process.version, arch: process.arch, platform: process.platform,
            cpuModel: (cpus && cpus.length ? cpus[0].model : 'unknown'),
            cpuCount: (cpus ? cpus.length : 0),
            date: new Date().toISOString(),
            sentinel,
        },
        subjects: SUBJECTS, dimensions: DIMENSIONS, titles: DIMENSION_TITLES,
        counterFoils: SUBJECTS.reduce((o, m) => { o[m] = counterFoilFor(m); return o; }, {}),
        results,
        // Bench v3 witnesses (deterministic, no timing in the verdict): rendered ADJACENT
        // to the D1/D2 O(log n) witness plot by Report.mjs.
        clearWitness: clearWitness({ n: 4096, cycles: 1000 }),
        clearWitnessExcluded: CLEAR_WITNESS_EXCLUDED,
        opClass: OP_CLASS,
    };
    writeFileSync(RESULTS_PATH, JSON.stringify(payload, null, 2));
    console.log('results written to benchmark/results.json (' + all.length + ' cells)');
}

// Guard: only run the CLI (single-cell or orchestrator) when this file is the
// process entry point. Without this guard, importing Bench.mjs for testing
// (e.g. `import { parseCellResult } from '../benchmark/Bench.mjs'`) would itself
// spawn the entire benchmark suite as a side effect of module evaluation -- an
// adversarial re-entrancy the QA pass caught.
const isMain = process.argv[1] === THIS_FILE;
if (isMain) {
    if (process.argv.includes('--cell')) {
        runCell();
    } else {
        orchestrate();
    }
}
