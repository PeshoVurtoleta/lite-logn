/**
 * @zakkster/lite-logn -- benchmark report renderer (zero-dep, hand-rolled SVG).
 *
 *     node benchmark/Report.mjs      # reads benchmark/results.json -> report.html
 *
 * Repo-only. Renders the collected results (benchmark/results.json, written by
 * Bench.mjs) to a SELF-CONTAINED, ZERO-DEPENDENCY HTML file with HAND-ROLLED
 * inline SVG charts -- no charting library, no web fonts, no external assets.
 * Theme-neutral, ASCII-only (`->`, `<=`, `x`), safe to open from disk.
 *
 * exports: renderSvg (one chart spec -> an <svg> string), renderHtml (the full
 * payload -> a complete HTML document).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RESULTS_PATH = fileURLToPath(new URL('./results.json', import.meta.url));
const REPORT_PATH = fileURLToPath(new URL('./report.html', import.meta.url));

const PALETTE = ['#2563eb', '#dc2626', '#059669', '#d97706', '#7c3aed', '#0891b2'];

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
// The printed row label: the op object's `row` key. Strict: a result without a `row` string (for
// example a results.json written before the field existed) is an error, never a guessed label.
function rowOf(member, o) {
    if (typeof o.row !== 'string') throw new Error('[bench] op result has no row key: ' + member + '.' + String(o.op));
    return o.row;
}
function num(x) {
    if (typeof x !== 'number' || !isFinite(x)) return String(x);
    if (x === 0) return '0';
    if (x >= 1000) return x.toFixed(0);
    if (x >= 1) return x.toFixed(2);
    return x.toFixed(4);
}

// ---------------------------------------------------------------------------
// Hand-rolled SVG primitives.
// ---------------------------------------------------------------------------
function barChartSvg(spec) {
    const W = 640, H = 300, PADL = 56, PADB = 54, PADT = 28, PADR = 16;
    const plotW = W - PADL - PADR, plotH = H - PADT - PADB;
    const labels = spec.labels;
    const series = spec.series; // [{name, values, color}]
    const groups = labels.length;
    const perGroup = series.length;
    let max = 0;
    for (const s of series) for (const v of s.values) if (v > max) max = v;
    if (max <= 0) max = 1;
    const gGap = plotW / groups;
    const bW = (gGap * 0.72) / perGroup;

    let bars = '';
    for (let g = 0; g < groups; g++) {
        const gx = PADL + g * gGap + gGap * 0.14;
        for (let s = 0; s < perGroup; s++) {
            const v = series[s].values[g] || 0;
            const h = (v / max) * plotH;
            const x = gx + s * bW;
            const y = PADT + plotH - h;
            bars += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' +
                (bW * 0.9).toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + series[s].color + '"/>';
        }
        bars += '<text x="' + (PADL + g * gGap + gGap / 2).toFixed(1) + '" y="' + (H - PADB + 16) +
            '" font-size="11" text-anchor="middle" fill="#334155">' + esc(labels[g]) + '</text>';
    }
    // y axis ticks
    let ticks = '';
    for (let t = 0; t <= 4; t++) {
        const v = (max * t) / 4;
        const y = PADT + plotH - (t / 4) * plotH;
        ticks += '<line x1="' + PADL + '" y1="' + y.toFixed(1) + '" x2="' + (W - PADR) + '" y2="' +
            y.toFixed(1) + '" stroke="#e2e8f0"/>';
        ticks += '<text x="' + (PADL - 6) + '" y="' + (y + 4).toFixed(1) +
            '" font-size="10" text-anchor="end" fill="#64748b">' + num(v) + '</text>';
    }
    let legend = '';
    for (let s = 0; s < perGroup; s++) {
        legend += '<rect x="' + (PADL + s * 150) + '" y="6" width="12" height="12" fill="' + series[s].color + '"/>' +
            '<text x="' + (PADL + s * 150 + 16) + '" y="16" font-size="11" fill="#334155">' + esc(series[s].name) + '</text>';
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' +
        esc(spec.title) + '">' +
        '<text x="' + (W / 2) + '" y="' + (H - 6) + '" font-size="11" text-anchor="middle" fill="#475569">' +
        esc(spec.xlabel || '') + '</text>' +
        '<text x="14" y="' + (PADT + plotH / 2) + '" font-size="11" text-anchor="middle" fill="#475569" transform="rotate(-90 14 ' +
        (PADT + plotH / 2) + ')">' + esc(spec.ylabel || '') + '</text>' +
        ticks + bars + legend + '</svg>';
}

function lineChartSvg(spec) {
    const W = 640, H = 300, PADL = 56, PADB = 54, PADT = 28, PADR = 16;
    const plotW = W - PADL - PADR, plotH = H - PADT - PADB;
    const series = spec.series; // [{name, points:[{x,y}], color}]
    let xmin = Infinity, xmax = -Infinity, ymax = 0;
    for (const s of series) for (const p of s.points) {
        const lx = Math.log10(Math.max(1, p.x));
        if (lx < xmin) xmin = lx; if (lx > xmax) xmax = lx;
        if (p.y > ymax) ymax = p.y;
    }
    if (ymax <= 0) ymax = 1;
    if (xmax <= xmin) xmax = xmin + 1;
    const sx = (x) => PADL + ((Math.log10(Math.max(1, x)) - xmin) / (xmax - xmin)) * plotW;
    const sy = (y) => PADT + plotH - (y / ymax) * plotH;

    let ticks = '';
    for (let t = 0; t <= 4; t++) {
        const v = (ymax * t) / 4;
        const y = PADT + plotH - (t / 4) * plotH;
        ticks += '<line x1="' + PADL + '" y1="' + y.toFixed(1) + '" x2="' + (W - PADR) + '" y2="' +
            y.toFixed(1) + '" stroke="#e2e8f0"/>';
        ticks += '<text x="' + (PADL - 6) + '" y="' + (y + 4).toFixed(1) +
            '" font-size="10" text-anchor="end" fill="#64748b">' + num(v) + '</text>';
    }
    for (let t = 0; t <= 4; t++) {
        const lx = xmin + ((xmax - xmin) * t) / 4;
        const x = PADL + (t / 4) * plotW;
        ticks += '<text x="' + x.toFixed(1) + '" y="' + (H - PADB + 16) +
            '" font-size="10" text-anchor="middle" fill="#64748b">1e' + lx.toFixed(1) + '</text>';
    }
    let paths = '';
    for (const s of series) {
        let d = '';
        for (let i = 0; i < s.points.length; i++) {
            const p = s.points[i];
            d += (i === 0 ? 'M' : 'L') + sx(p.x).toFixed(1) + ' ' + sy(p.y).toFixed(1) + ' ';
        }
        paths += '<path d="' + d.trim() + '" fill="none" stroke="' + s.color + '" stroke-width="2"/>';
        for (const p of s.points) {
            paths += '<circle cx="' + sx(p.x).toFixed(1) + '" cy="' + sy(p.y).toFixed(1) +
                '" r="2.5" fill="' + s.color + '"/>';
        }
    }
    let legend = '';
    for (let s = 0; s < series.length; s++) {
        legend += '<rect x="' + (PADL + s * 150) + '" y="6" width="12" height="12" fill="' + series[s].color + '"/>' +
            '<text x="' + (PADL + s * 150 + 16) + '" y="16" font-size="11" fill="#334155">' + esc(series[s].name) + '</text>';
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' +
        esc(spec.title) + '">' +
        '<text x="' + (W / 2) + '" y="' + (H - 6) + '" font-size="11" text-anchor="middle" fill="#475569">' +
        esc(spec.xlabel || '') + '</text>' +
        '<text x="14" y="' + (PADT + plotH / 2) + '" font-size="11" text-anchor="middle" fill="#475569" transform="rotate(-90 14 ' +
        (PADT + plotH / 2) + ')">' + esc(spec.ylabel || '') + '</text>' +
        ticks + paths + legend + '</svg>';
}

/**
 * Render one chart spec to an <svg> string.
 * @param {{type:'bar'|'line'}} spec
 * @returns {string}
 */
export function renderSvg(spec) {
    if (spec.type === 'bar') return barChartSvg(spec);
    if (spec.type === 'line') return lineChartSvg(spec);
    throw new Error('[report] unknown chart type ' + String(spec.type));
}

// ---------------------------------------------------------------------------
// Section builders.
// ---------------------------------------------------------------------------
function tableRows(headers, rows) {
    let h = '<tr>';
    for (const c of headers) h += '<th>' + esc(c) + '</th>';
    h += '</tr>';
    let b = '';
    for (const r of rows) {
        b += '<tr>';
        for (const c of r) b += '<td>' + esc(c) + '</td>';
        b += '</tr>';
    }
    return '<table>' + h + b + '</table>';
}

function section(title, note, chart, table) {
    return '<section><h2>' + esc(title) + '</h2>' +
        (note ? '<p class="note">' + esc(note) + '</p>' : '') +
        (chart ? '<div class="chart">' + chart + '</div>' : '') +
        (table || '') + '</section>';
}

/**
 * Render the full payload (benchmark/results.json shape) to an HTML document.
 * @param {object} payload
 * @returns {string}
 */
export function renderHtml(payload) {
    const R = payload.results;
    const subjects = payload.subjects;
    const get = (m, d) => R[m + '/' + d];
    const color = (i) => PALETTE[i % PALETTE.length];
    const sections = [];

    // D1 -- the O(log n) Witness fit (per gated op-row).
    {
        const rowKeys = [];
        for (const m of subjects) for (const o of get(m, 'D1').ops) rowKeys.push(rowOf(m, o));
        const slopes = [];
        for (const m of subjects) for (const o of get(m, 'D1').ops) slopes.push(o.slope);
        const chart = renderSvg({
            type: 'bar', title: 'D1 slope per op-row', xlabel: 'op-row', ylabel: 'ns/level (slope)',
            labels: rowKeys,
            series: [{ name: 'slope (ns/level)', color: color(0), values: slopes }],
        });
        const rows = [];
        for (const m of subjects) {
            for (const o of get(m, 'D1').ops) {
                rows.push([rowOf(m, o), o.r2.toFixed(4), num(o.slope),
                    '[' + num(o.slopeLo) + ', ' + num(o.slopeHi) + ']', o.onLine ? 'ON-LINE' : 'off',
                    o.foilR2.toFixed(4), o.foilOff ? 'off-line' : 'ON!', o.foilName]);
            }
        }
        // SkipList counter-foil + disclosed max single insert.
        const sl = get('SkipList', 'D1');
        let note = 'The O(log n) Witness (delegated to test/witness.mjs): each op-row fits ' +
            'nsPerOp = intercept + slope*log2(n). ON-LINE = r2 >= 0.958 AND slope in the frozen ' +
            'per-op band; the O(n) foil must LEAVE the line (its r2 < 0.958).';
        if (sl && typeof sl.counterFoil === 'object') {
            note += ' SkipList counter-foil = a native Map: get ' + num(sl.counterFoil.getNsPerOp) +
                ' ns/op (O(1), FLATTER than any log line) but ORDER-BLIND (no ' +
                sl.counterFoil.cannotAnswer.join(' / ') + '). Disclosed MAX single insert = ' +
                num(sl.maxSingleOp) + ' ns (SkipList is EXPECTED O(log n), not gated).';
        }
        // A band edge that is not a number: no calibration is entered for that row (see D1 in Dimensions.mjs).
        const noBand = [];
        for (const m of subjects) {
            for (const o of get(m, 'D1').ops) if (typeof o.slopeLo !== 'number') noBand.push(rowOf(m, o));
        }
        if (noBand.length > 0) {
            note += ' No slope band is calibrated yet for ' + noBand.join(', ') + ': such a row reads off ' +
                'whatever its fit, until its band is entered in the witness.';
        }
        sections.push(section('D1 -- O(log n) Witness fit', note, chart,
            tableRows(['op-row', 'r2', 'slope', 'slope band', 'on line?', 'foil r2', 'foil off?', 'foil'], rows)));
    }

    // D2 -- amortized cost.
    {
        const chart = renderSvg({
            type: 'line', title: 'D2 amortized', xlabel: 'ops (log10)', ylabel: 'cumulative ns/op',
            series: subjects.map((m, i) => ({
                name: m, color: color(i),
                points: get(m, 'D2').points.map((p) => ({ x: p.ops, y: p.nsPerOp })),
            })),
        });
        const rows = subjects.map((m) => [m, num(get(m, 'D2').drift)]);
        sections.push(section('D2 -- Amortized cost over a long mixed trace',
            'Cumulative ns/op at power-of-two checkpoints; a flat line (drift ~ 1.0) WITNESSES the amortized bound holding (empirical, never deduced).',
            chart, tableRows(['member', 'drift (last/first)'], rows)));
    }

    // D3 -- memory.
    {
        const chart = renderSvg({
            type: 'bar', title: 'D3 memory', xlabel: 'member', ylabel: 'bytes / live element',
            labels: subjects,
            series: [
                { name: 'bytes/live', color: color(0), values: subjects.map((m) => get(m, 'D3').bytesPerLive) },
                { name: 'theo min', color: color(2), values: subjects.map((m) => get(m, 'D3').theoreticalMinPerLive) },
            ],
        });
        const rows = subjects.map((m) => {
            const r = get(m, 'D3');
            const curve = Array.isArray(r.loadFactorCurve)
                ? r.loadFactorCurve.map((p) => num(p.overheadRatio)).join(' / ') : 'n/a';
            return [m, String(r.peakBackingBytes), num(r.bytesPerLive), String(r.theoreticalMinPerLive),
                num(r.overheadRatio), curve, num(r.heapAfterClearKB) + ' KB'];
        });
        sections.push(section('D3 -- Memory footprint + stability',
            'Fixed-capacity members reuse one backing store; peak bytes are constant by design. clear() retains the buffer (stated, not implicit). ' +
            'The overhead-x curve is bytes-per-live / theoretical-min at load factors 0.25 / 0.5 / 0.75 / 1.0 -- ' +
            'it RISES as load falls for BinaryHeap + SkipList (fixed backing over fewer live) and is FLAT for the ' +
            'INDEX-ADDRESSED Fenwick + SegmentTree (every cell always live).',
            chart, tableRows(['member', 'peak bytes', 'B/live', 'theo min', 'overhead x',
                'overhead x @ 0.25/0.5/0.75/1.0', 'heap after clear'], rows)));
    }

    // D4 -- cache proxy.
    {
        const chart = renderSvg({
            type: 'line', title: 'D4 cache proxy', xlabel: 'working set (log10 elements)', ylabel: 'ns/element (dense iter)',
            series: subjects.map((m, i) => ({
                name: m, color: color(i),
                points: get(m, 'D4').strideSweep.map((p) => ({ x: p.workingSet, y: p.nsPerElem })),
            })),
        });
        const rows = subjects.map((m) => {
            const r = get(m, 'D4');
            return [m, num(r.denseNsPerOp), num(r.randomNsPerOp), num(r.gap)];
        });
        sections.push(section('D4 -- Cache behaviour (PROXY)',
            'PROXY ONLY: no native perf counters. Dense-iteration (forEach) ns/element rising with the working set is the cache-pressure proxy; dense (sequential) vs random single-element lookup gap.',
            chart, tableRows(['member', 'dense ns/op', 'random ns/op', 'gap (random/dense)'], rows)));
    }

    // D5 -- bundle.
    {
        const chart = renderSvg({
            type: 'bar', title: 'D5 bundle', xlabel: 'member', ylabel: 'gzip bytes',
            labels: subjects,
            series: [
                { name: 'single import', color: color(0), values: subjects.map((m) => get(m, 'D5').single.gzip) },
                { name: 'all import', color: color(1), values: subjects.map((m) => get(m, 'D5').all.gzip) },
            ],
        });
        const rows = subjects.map((m) => {
            const r = get(m, 'D5');
            return [m, String(r.single.min), String(r.single.gzip), String(r.all.min), String(r.all.gzip),
                r.ratio.toFixed(3), r.underForty ? 'yes' : 'NO'];
        });
        sections.push(section('D5 -- Bundle size + tree-shaking',
            'esbuild minify + gzip. A single-member import must be < 40% of the all-member import (the tree-shaking result).',
            chart, tableRows(['member', 'single min', 'single gz', 'all min', 'all gz', 'ratio', '< 40%?'], rows)));
    }

    // D6 -- GC pressure (per op-row).
    {
        const rows = [];
        for (const m of subjects) {
            const r = get(m, 'D6');
            for (const o of r.perOp) {
                const tputs = o.points.map((p) => num(p.opsPerMs)).join(' / ');
                rows.push([rowOf(m, o), String(o.zeroAlloc), tputs]);
            }
        }
        sections.push(section('D6 -- GC pressure + allocation-rate curve (per op-row)',
            'The 0 B/op gate as a measured curve over n=1e3..1e6, for each gated op-row. zeroAlloc=true is the pass; throughput (ops/ms) is shown across the sweep.',
            null, tableRows(['op-row', 'zeroAlloc', 'ops/ms @ 1e3/1e4/1e5/1e6'], rows)));
    }

    // D7 -- scalability.
    {
        const rows = subjects.map((m) => {
            const r = get(m, 'D7');
            const lf = r.loadFactors.map((l) => num(l.nsPerOp)).join(' / ');
            const io = typeof r.insertionOrder === 'object'
                ? (num(r.insertionOrder.sorted) + ' / ' + num(r.insertionOrder.random) + ' / ' + num(r.insertionOrder.adversarial))
                : String(r.insertionOrder);
            return [m, String(r.keyTypes.int), String(r.keyTypes.string), String(r.keyTypes.object),
                lf, num(r.nearFullNs), io];
        });
        sections.push(section('D7 -- Scalability across key types + load factors + insertion order',
            'lite-logn members are numeric substrates: string + object keys read n/a (never 0). Load factors 0.3/0.5/0.7/0.9. Insertion order (sorted / random / adversarial-reverse) applies to the heaps, SkipList and the search trees (Treap, Scapegoat, SplayTree, BPlusTree); every other member reads n/a.',
            null, tableRows(['member', 'int ns/op', 'string', 'object', 'load 0.3/0.5/0.7/0.9', '99% full', 'insert sorted/random/adv (ns/op)'], rows)));
    }

    // D8 -- workloads.
    {
        const rows = subjects.map((m) => {
            const r = get(m, 'D8');
            const ordered = typeof r.ordered === 'object'
                ? (num(r.ordered.successorNsPerOp) + ' succ / ' + num(r.ordered.rangeScanNsPerKey) + ' scan') : String(r.ordered);
            return [m, num(r.churn.nsPerOp), ordered];
        });
        sections.push(section('D8 -- Workload micro-benchmarks',
            'Churn (insert/delete or update the same keys -- all members) + ordered scan (successor + rangeIter -- the ordered maps only). Inapplicable workloads read n/a.',
            null, tableRows(['member', 'churn ns/op', 'ordered (successor / range-scan)'], rows)));
    }

    // clear() invariance witness (Bench v3) -- a first-class, member-scoped witness.
    {
        const cw = payload.clearWitness;
        const excl = payload.clearWitnessExcluded || {};
        if (cw && cw.results && Array.isArray(cw.members)) {
            // Display-only cycle count for the section prose (not a verdict/assertion). If the
            // witness payload is degenerate (no members), the cycle count is UNKNOWN, not zero --
            // 'n/a' matches this file's own never-0-for-unverified convention (see D7/D8 n/a cells).
            const firstCycles = cw.results[cw.members[0]] ? cw.results[cw.members[0]].cycles : 'n/a';
            const rows = cw.members.map((m) => {
                const r = cw.results[m];
                return [m, String(r.sizeAfterClear), r.pristine ? 'yes' : 'NO',
                    r.reusable ? 'yes' : 'NO', String(r.cycles), String(r.bytesDelta) + ' B',
                    r.zeroAlloc ? 'yes' : 'NO'];
            });
            const exclRows = Object.keys(excl).map((m) => [m, String(excl[m])]);
            sections.push(section('clear() invariance witness (' + cw.members.length + ' members)',
                'clear() returns each structure to its pristine EMPTY invariant (heap/list size 0; the ' +
                'index-addressed Fenwick/SegmentTree accumulators zeroed), retains the fixed backing ' +
                'store (bytes delta 0 across ' + firstCycles + ' fill/clear cycles -- zero-alloc), and ' +
                'leaves it reusable (a refill after clear brings the content back up). Every member ' +
                'listed carries a real clear(); the EXCLUDED table names what is out of scope and why (the private ' +
                'NodePool free-list, and the read/traverse surface -- named with a reason, never dropped).',
                null,
                tableRows(['member', 'size after clear', 'pristine', 'reusable', 'cycles', 'bytes delta', 'zero-alloc'], rows) +
                '<h2>Excluded from the clear() witness (with reasons)</h2>' +
                tableRows(['excluded', 'reason'], exclRows)));
        }
    }

    // Per-op honesty class (Bench v3): each gated op-row -> its honest O(log n) class.
    {
        const oc = payload.opClass;
        if (oc) {
            const rows = Object.keys(oc).map((k) => [k, String(oc[k])]);
            sections.push(section('Per-op honesty class (O(log n) per gated op-row)',
                'Each (member.op) carries its OWN honesty class -- painting any hot op O(1) is the ' +
                'overclaim this table prevents (O(1) is the SIBLING lite-o1 family\'s contract, not ' +
                'lite-logn\'s). The deterministic structures (BinaryHeap/Fenwick/SegmentTree) climb a ' +
                'full-height walk -> O(log n) WORST-case; the randomized SkipList (towers) and Treap ' +
                '(priority heap) make their bound O(log n) EXPECTED (never worst-case) with a DISCLOSED ' +
                'max-single-insert tail; the DETERMINISTIC Scapegoat is O(log n) WORST-case on get and ' +
                'O(log n) AMORTIZED on set/delete (an occasional rebuild absorbs the imbalance); the ' +
                'DETERMINISTIC BPlusTree is O(log n) WORST-case on get, set and delete (a split, a share or ' +
                'a fuse touches a fixed number of rows per level). peek/topKey ' +
                'are O(1) getters, deliberately NOT witness ops, so they are not in this table.',
                null, tableRows(['op-row', 'honesty class'], rows)));
        }
    }

    // Emit order (Bench v3): the corroborating GC-pressure (D6) + workload (D8) dimensions
    // render ADJACENT to the D1/D2 O(log n) witness plot, together with the clear() + per-op
    // witnesses -- so the reader sees the witness AND its corroboration in one view. Picked by
    // title so the order is robust to the section-build order above; fail-open for any future
    // section (an unlisted section is appended, never dropped).
    const orderTitles = [
        'D1 -- O(log n) Witness fit',
        'D2 -- Amortized cost',
        'clear() invariance witness',
        'Per-op honesty class',
        'D6 -- GC pressure',
        'D8 -- Workload micro-benchmarks',
        'D3 -- Memory footprint',
        'D4 -- Cache behaviour',
        'D5 -- Bundle size',
        'D7 -- Scalability',
    ];
    const ordered = orderTitles
        .map((t) => sections.find((s) => s.startsWith('<section><h2>' + t)))
        .filter(Boolean);
    for (const s of sections) if (!ordered.includes(s)) ordered.push(s);

    const meta = payload.meta;
    const head = '<header><h1>@zakkster/lite-logn -- benchmark report</h1>' +
        '<p class="meta">seed 0x' + (meta.seed >>> 0).toString(16) + ' | node ' + esc(meta.node) +
        ' | ' + esc(meta.arch) + '/' + esc(meta.platform) + ' | ' + esc(meta.date) + '</p>' +
        '<p class="note">Repo-only measurement infra. D1 is the O(log n) WITNESS (delegated to test/witness.mjs); ' +
        'every member is measured against the honest O(n) default a working programmer reaches for. ' +
        'D4 is a PORTABLE PROXY (dense-iter vs random-lookup + stride sweep) -- no native perf counters.</p></header>';

    return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>lite-logn benchmark report</title><style>' + STYLE + '</style></head><body>' +
        head + ordered.join('') + '</body></html>';
}

const STYLE =
    ':root{--bg:#f8fafc;--card:#ffffff;--ink:#0f172a;--muted:#64748b;--line:#e2e8f0}' +
    '*{box-sizing:border-box}' +
    'body{margin:0;padding:1.5rem;background:var(--bg);color:var(--ink);' +
    'font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}' +
    'header{max-width:56rem;margin:0 auto 1.5rem}' +
    'h1{font-size:1.5rem;margin:0 0 .3rem}h2{font-size:1.15rem;margin:0 0 .5rem}' +
    '.meta{color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.85rem;margin:.2rem 0}' +
    '.note{color:var(--muted);font-size:.85rem;margin:.2rem 0 .8rem}' +
    'section{max-width:56rem;margin:0 auto 1.5rem;background:var(--card);border:1px solid var(--line);' +
    'border-radius:.6rem;padding:1rem 1.2rem}' +
    '.chart{margin:.5rem 0 1rem}' +
    'table{width:100%;border-collapse:collapse;font-size:.85rem;' +
    'font-variant-numeric:tabular-nums}' +
    'th,td{text-align:right;padding:.35rem .5rem;border-bottom:1px solid var(--line)}' +
    'th:first-child,td:first-child{text-align:left}' +
    'th{color:var(--muted);font-weight:600}';

// ---------------------------------------------------------------------------
// CLI: read results.json, write report.html (fail closed if results missing).
// ---------------------------------------------------------------------------
function main() {
    let payload;
    try {
        payload = JSON.parse(readFileSync(RESULTS_PATH, 'utf8'));
    } catch (e) {
        process.stderr.write('[report] cannot read benchmark/results.json -- run `npm run bench` first (' +
            e.message + ')\n');
        process.exit(1);
    }
    const html = renderHtml(payload);
    writeFileSync(REPORT_PATH, html);
    process.stdout.write('report written to benchmark/report.html (' +
        Buffer.byteLength(html) + ' bytes)\n');
}

if (import.meta.url === 'file://' + process.argv[1] || process.argv[1] === fileURLToPath(import.meta.url)) {
    main();
}
