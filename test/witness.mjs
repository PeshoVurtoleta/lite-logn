/**
 * @zakkster/lite-logn -- the O(log n) Witness harness.
 *
 *     node test/witness.mjs
 *
 * The family anchor. lite-o1 proves a FLAT ops/ms line on a log-x axis (the
 * constant); lite-logn proves a STRAIGHT line on that same axis -- one added
 * level per doubling of n. For each member the harness times a fixed batch of
 * the hot op at each n in a geometric sweep, fits
 *
 *     nsPerOp = intercept + slope * log2(n)
 *
 * by least squares, and reports R^2 (does a straight log line fit?), slope
 * (ns/level), and the O(n) FOIL's departure (the default a working programmer
 * reaches for, shown losing as n grows). For amortized / randomized members it
 * also prints the MAX single-op time -- the honesty hook a mean cannot hide.
 *
 * v0.1.0 ships BinaryHeap, the family CALIBRATOR. Its measured operation is POP
 * (delete-extremum -- the full-height sift-down, the heap's tallest honest walk).
 * The R^2 floor + slope band are FROZEN here from the BinaryHeap calibration run
 * (decision D-02) and become the shared FAMILY gate every later member inherits:
 *
 *   BINARYHEAP_R2_FLOOR = 0.958   (calibration measured R^2 ~ 0.988, minus 0.03)
 *   BINARYHEAP_SLOPE_BAND = [5.76, 13.44] ns/level
 *       (central tendency: MEDIAN slope over N=15 pop-fit runs = 9.60 ns/level;
 *        band = median * [0.6, 1.4]. Centered on the MEDIAN -- NOT a high sample
 *        -- so a legitimately faster future O(log n) member near ~6 ns/level
 *        still clears the floor. The R^2 floor independently rejects non-log
 *        shapes, and a too-flat O(1)-looking member sits near slope 0 and is
 *        still caught, so lowering the slope floor loses no teeth.)
 *
 * The gate: BinaryHeap pop must sit ON the line (R^2 >= floor AND slope in band)
 * and the sorted-array-insert O(n) foil must LEAVE it (foil R^2 < floor). The
 * gated pop sweep is pinned to the steady band [1e4 .. 1e6] (the L1 micro-floor
 * and the memory wall above ~1e6 both flake the fit -- lite-o1 ADR-0004 domain
 * discipline); the foil sweep stays where an O(n^2) build is affordable. Never
 * widen a budget to make this pass -- a budget that moves is not a gate. This is
 * an OFFLINE proof tool, never a hot-path dependency.
 */

import { BinaryHeap, QuadHeap, Fenwick, SegmentTree, SkipList, Treap, Scapegoat, MinMaxHeap, SplayTree, BinomialHeap, PairingHeap, FibonacciHeap, Fenwick2D, SegmentTree2D, SortedArray, PersistentSegTree, MergeSortTree, WaveletTree, CartesianTree, LinkCutTree, EulerTourTree } from '../LogN.js';
import { BPlusTree } from '../LogN.js';
import { fileURLToPath } from 'node:url';

// --- least-squares fit: y = intercept + slope * x --------------------------
// x is log2(n); y is nsPerOp. Returns { slope, intercept, r2 }. Pure, alloc-
// light (BinaryHeap calls this once per sweep, off the hot path).
export function fitLogLinear(xs, ys) {
    const n = xs.length;
    if (n < 2 || ys.length !== n) {
        throw new Error('[lite-logn] fitLogLinear needs >= 2 paired points');
    }
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
    const mx = sx / n, my = sy / n;
    let sxx = 0, sxy = 0, syy = 0;
    for (let i = 0; i < n; i++) {
        const dx = xs[i] - mx, dy = ys[i] - my;
        sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
    }
    const slope = sxx === 0 ? 0 : sxy / sxx;
    const intercept = my - slope * mx;
    // R^2 = (explained variance) / (total variance); 1.0 = a perfect line.
    const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
    return { slope, intercept, r2 };
}

// --- W1: the per-lane verdict, as a PURE function (decisions/0004) -----------
// Factored out so it can be unit-tested WITHOUT running real sweeps. Given the
// main `fit` { r2, slope }, the `foil` fit { r2 }, the slope `band` { lo, hi },
// the shared R^2 `floor`, and an OPTIONAL single re-measure `retryFit` { r2 }, it
// decides ON-LINE / OFF-LINE and whether an R^2-only flake earns the one retry.
//
// The retry is earned ONLY when the LONE failure is the R^2 floor -- slope IN band
// AND foil OFF. A slope-band miss or a foil failure is NEVER retried (a retry is a
// noise filter for a quiescent-run R^2 dip, not a second chance to pass a real
// shape / slope / foil violation). Slope and foil are ALWAYS judged on the ORIGINAL
// fit; only the R^2 check consults `retryFit` when a retry was earned and supplied.
export function witnessVerdict(fit, foil, band, floor, retryFit) {
    const slopeIn = fit.slope >= band.lo && fit.slope <= band.hi;
    const foilOff = foil.r2 < floor;
    const r2OkFirst = fit.r2 >= floor;
    // A retry is earned ONLY for a lone R^2 miss (slope in band, foil off).
    const retryEligible = !r2OkFirst && slopeIn && foilOff;
    const hasRetry = retryFit !== undefined && retryFit !== null;
    const retried = retryEligible && hasRetry;
    const r2Ok = r2OkFirst || (retried && retryFit.r2 >= floor);
    const onLine = r2Ok && slopeIn;
    const ok = onLine && foilOff;
    return { ok, onLine, foilOff, slopeIn, r2OkFirst, retryEligible, retried, r2Ok };
}

// --- the geometric n-sweep the family gates over ---------------------------
// Shown but not gated at the tiny pure-L1 sizes; gated over the steady window
// (lite-o1 ADR-0004 discipline). BinaryHeap records the exact policy in D-02.
export const WITNESS_NS = [1e3, 3e3, 1e4, 3e4, 1e5, 3e5, 1e6, 3e6, 1e7];

// --- the reference O(n) foil ------------------------------------------------
// A sorted-array insert (the O(n) default a heap replaces): find the slot by
// scan, then shift. Fit against the SAME log2(n) axis, it must MISS the R^2
// floor and its curve must leave the straight line as n grows. BinaryHeap wires
// this as its push foil; later members swap in their own honest O(n) foil.
export function sortedArrayInsert(arr, len, key) {
    let i = len;
    while (i > 0 && arr[i - 1] > key) { arr[i] = arr[i - 1]; i--; }
    arr[i] = key;
    return len + 1;
}

// --- FROZEN family gate (D-02, calibrated in the BinaryHeap session) ---------
// These thresholds are the SHARED family gate: every later member's witness is
// checked against them (each member may narrow, never widen). Do NOT retune to
// paper over a regression -- a budget that moves is not a gate.
// R^2 floor: calibration measured R^2 ~ 0.988, minus 0.03 (foil R^2 ~ 0.82 < it).
export const BINARYHEAP_R2_FLOOR = 0.958;
// Slope band, centered on the CENTRAL TENDENCY (not a high sample): MEDIAN slope
// over N=15 pop-fit runs = 9.60 ns/level; band = median * [0.6, 1.4]. Anchoring
// on the median (not the ~10 high side) keeps the floor honestly low so a faster
// future O(log n) member near ~6 ns/level is not false-failed; no teeth are lost
// (R^2 floor rejects non-log shapes; a too-flat member near slope 0 is caught).
export const BINARYHEAP_SLOPE_LO = 5.76;           // median 9.60 * 0.6
export const BINARYHEAP_SLOPE_HI = 13.44;          // median 9.60 * 1.4

// --- Fenwick (v0.2.0): shared R^2 floor, OWN per-op slope bands (D-08) --------
// decisions/0004-witness-band.md: the R^2 floor (0.958) is FROZEN family-wide;
// each member declares its OWN slope band per op = median-of-N(15) fit-runs *
// [0.6, 1.4] (the identical procedure that produced BinaryHeap's band). A single
// `i & -i` touch/level is strictly less work than a heap sift, so Fenwick's
// per-level slope is LOWER than pop's -- expected and correct, which is exactly
// why only the R^2 floor is shared. Both Fenwick ops reuse BINARYHEAP_R2_FLOOR.
// Bands calibrated from N=15 fit runs on this machine (medians recorded inline).
export const FENWICK_UPDATE_SLOPE_LO = 1.84;       // median 3.07 * 0.6
export const FENWICK_UPDATE_SLOPE_HI = 4.30;       // median 3.07 * 1.4
// Re-centered 2026-09-28 (1.4.0, decisions/0004 amendment): the HIGH->LOW prefix rewrite (search's
// exact lower_bound) made prefix ~3x cheaper per level (measured via `npm run witness`, default flags);
// median-of-7 solo = 0.875 (0.814 0.831 0.834 0.875 0.876 0.877 0.896), R^2 0.983-0.993.
export const FENWICK_PREFIX_SLOPE_LO = 0.53;       // median 0.875 * 0.6
export const FENWICK_PREFIX_SLOPE_HI = 1.23;       // median 0.875 * 1.4

// --- SegmentTree (v0.3.0): shared R^2 floor, OWN per-op slope bands (D-05) -----
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-
// wide; each op declares its OWN slope band = median-of-N(15) fit-runs * [0.6, 1.4]
// on this machine. A SegmentTree op touches a node PER LEVEL spread across a `2n`
// array, so its cells reach out to index ~2n; above ~2^16 the tree leaves the
// steady cache band and the fit flakes (lite-o1 ADR-0004 domain discipline), so
// the gated sweep is pinned to powers of two in [2^10 .. 2^16] -- EXACT powers so
// each range decomposes into a REGULAR node count (2*(log2 n - 1) for the gated
// query window), which a non-pow2 n does not (its decomposition depends on the bit
// pattern and flakes the line). The STRUCTURE still accepts any length; only the
// witness sweep is pow2. query folds ~2 nodes/level (its slope is HIGHER than
// update's single write/level) -- expected, which is why only the R^2 floor is
// shared. Bands calibrated from N=15 fit runs (medians recorded inline).
// RE-CENTERED 2026-09-27 (v1.4.0, F4): the per-kind store removed the segGcd ternary phi from the
// update climb, so the pure-double sum climb is faster and the per-level slope FELL from 3.83 to a
// median of 0.645 ns/level over 3 warm solo runs (0.645 / 0.627 / 0.692). See decisions/0004 note.
export const SEGTREE_UPDATE_SLOPE_LO = 0.43;       // median-of-7 0.715 * 0.6
export const SEGTREE_UPDATE_SLOPE_HI = 1.00;       // median-of-7 0.715 * 1.4
export const SEGTREE_QUERY_SLOPE_LO = 4.30;        // median 7.17 * 0.6
export const SEGTREE_QUERY_SLOPE_HI = 10.04;       // median 7.17 * 1.4

// --- SkipList (v0.4.0): shared R^2 floor, OWN per-op slope bands + sweeps (D-06) -
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-
// wide; each op declares its OWN slope band = median-of-N(15) fit-runs * [0.6, 1.4]
// on this machine. SkipList is the family's first RANDOMIZED, POINTER-BASED member,
// and its two ops have DIFFERENT honest steady windows -- so, unlike the array
// members, get and set are gated over DIFFERENT sweeps (the witness already gives
// each member its own sweep):
//   - get is a pure search (a ~log2(n) pointer-chasing descent). A search touches
//     ~log2(n) scattered nodes but NO per-op randomness, so its signal is clean;
//     it needs a LARGER n range (2^11..2^17) for enough dynamic range above the
//     timing floor. Measured over 1024 spread targets, cache-warmed by hammering.
//   - set is the INSERT+DELETE churn (two descents + a random-height splice). The
//     per-insert tower height is RANDOM (the LCG), which adds per-op variance, so
//     set is gated over a SMALLER, fully CACHE-RESIDENT window (2^9..2^14) where
//     the structural level count -- not DRAM latency across a working set that
//     outgrows cache -- is what the fit sees. (At 2^16 a double-descent insert is
//     DRAM-bound and the fit flakes; at 2^9 a bare search is too fast to fit -- each
//     op is measured where its logarithm is visible, not where the cache wall is.)
// Both slopes are HIGHER than the array-embedded members' (a random slot INDEX per
// level is less cache-friendly than an arithmetic index) -- expected, which is why
// only the R^2 floor is shared. Because the member is EXPECTED (not worst-case)
// O(log n), the harness ALSO prints the MAX single insert over a realistic random
// build trace -- the unlucky-tower tail a mean hides. Bands = median-of-15 * [0.6,
// 1.4] (medians recorded inline).
export const SKIPLIST_GET_SLOPE_LO = 5.27;         // median 8.78 * 0.6
export const SKIPLIST_GET_SLOPE_HI = 12.30;        // median 8.78 * 1.4
export const SKIPLIST_SET_SLOPE_LO = 8.36;         // median 13.93 * 0.6
export const SKIPLIST_SET_SLOPE_HI = 19.50;        // median 13.93 * 1.4

// --- Treap (v0.5.0): shared R^2 floor, OWN get slope band + sweep (D-06/D-07) ---
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide;
// Treap's gated op is get, a pure BST descent -- one node touched per level, EXPECTED
// O(log n) height (the randomized priority heap balances it). It is gated over the same
// 2^11..2^17 window SkipList.get uses (a pointer-chasing search needs that dynamic range
// above the timing floor; above it the working set leaves the steady cache band and the
// fit flakes -- lite-o1 ADR-0004). A treap descent touches ONE node per level (vs a skip
// list's tower of forward links), so its per-level slope is LOWER than SkipList.get's --
// expected, which is exactly why only the R^2 floor is shared. Because the member is
// EXPECTED (not worst-case) O(log n), the harness ALSO prints the MAX single insert (the
// rotation-chain tail an unlucky priority draw spikes) as a DISCLOSURE, not a gate. Band
// = median-of-15 fit-runs * [0.6, 1.4] on this machine: MEDIAN slope 4.25 ns/level (15
// runs spanned 4.10..4.36, R^2 0.965..0.981), centered on the MEDIAN (never a high
// sample) so a legitimately faster future run is not false-failed.
export const TREAP_GET_SLOPE_LO = 2.55;            // median 4.25 * 0.6
export const TREAP_GET_SLOPE_HI = 5.95;            // median 4.25 * 1.4

// --- Scapegoat (v0.6.0): shared R^2 floor, OWN get slope band + sweep (D-S5/0008) ---
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide;
// Scapegoat's gated op is get, a pure BST descent over a DETERMINISTICALLY weight-balanced
// tree -- one node touched per level, WORST-CASE O(log n) (height <= log_{1/alpha}(n) + 1,
// never merely expected). It is gated over the same 2^11..2^17 window Treap.get / SkipList.get
// use (a pointer-chasing search needs that dynamic range above the timing floor; above it the
// working set leaves the steady cache band and the fit flakes -- lite-o1 ADR-0004). A scapegoat
// is MORE balanced than a random treap (shorter descents), so its per-level slope (~4.02) is a
// touch LOWER than Treap.get's (~4.25) -- expected, which is exactly why only the R^2 floor is
// shared family-wide and each op declares its own band. Unlike SkipList / Treap, get is WORST-
// case (deterministic), so there is NO expected-op MAX-single-op disclosure for get; the rebuild
// spike lives on the AMORTIZED set path and is disclosed by the amortized-trace assertion below
// (cumulative ascending-insert cost/op tracks log n, never the linear curve a rebuild-less BST
// degenerates to). Band = median-of-15 fit-runs * [0.6, 1.4] on this machine: MEDIAN slope 4.02
// ns/level (15 runs spanned 3.82..4.10, R^2 0.965..0.977), centered on the MEDIAN (never a high
// sample) so a legitimately faster future run is not false-failed.
export const SCAPEGOAT_GET_SLOPE_LO = 2.41;        // median 4.02 * 0.6
export const SCAPEGOAT_GET_SLOPE_HI = 5.63;        // median 4.02 * 1.4

// --- MinMaxHeap (v0.7.0): shared R^2 floor, OWN popMin slope band (D-M5 / 0009) ------
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide;
// MinMaxHeap's gated op is popMin (delete-min -- the full-height level-aware trickle-down,
// the min-max heap's tallest honest walk, the exact analogue of BinaryHeap's gated POP). It
// is a DEPQ (double-ended PQ) whose push / popMin / popMax are all WORST-case O(log n), so
// there is deliberately NO expected-op MAX-single-op disclosure line (unlike SkipList /
// Treap). Gated over the same steady [1e4 .. 1e6] band BinaryHeap.pop uses (the L1 micro-
// floor below and the memory wall above ~1e6 both flake the fit -- lite-o1 ADR-0004). A
// min-max trickle-down compares against up to SIX descendants (2 children + 4 grandchildren)
// per level -- more work per level than a plain binary heap's two-child sift -- so its
// per-level slope (~10.30) sits a touch ABOVE BinaryHeap.pop's (~9.60) yet within the same
// family shape; expected, which is why only the R^2 floor is shared and each op declares its
// own band. Band = median-of-15 fit-runs * [0.6, 1.4] on this machine (recorded in
// decisions/0009). The 15 popMin slope samples (ns/level) over sweep [1e4,3e4,1e5,3e5,1e6]:
//   9.38 10.49 10.49 9.96 10.44 10.09 9.93 10.30 10.35 10.16 9.94 9.97 10.59 10.43 10.40
// with R^2 0.9897..0.9991 (every run >= the 0.958 floor); MEDIAN slope = 10.30 ns/level.
// Centered on the MEDIAN (never a high sample) so a legitimately faster future run is not
// false-failed; the R^2 floor independently rejects any non-log shape.
export const MINMAXHEAP_POPMIN_SLOPE_LO = 6.18;    // median 10.30 * 0.6
export const MINMAXHEAP_POPMIN_SLOPE_HI = 14.42;   // median 10.30 * 1.4

// --- SplayTree (v0.8.0): shared R^2 floor, OWN get slope band + sweep (D-SP5 / 0010) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide;
// SplayTree's gated op is get on a UNIFORM-RANDOM working set of size n (a shuffled
// permutation of the resident keys, cycled) -- the access pattern that keeps NO key hot,
// so the SELF-ADJUSTING splay churns the full height each op and the AMORTIZED O(log n)
// line is visible (a skewed / sequential pattern would trigger splay's working-set /
// dynamic-finger speedups and FLATTEN the line -- which is the member's whole point, but
// not what a straight-line log WITNESS measures). get is AMORTIZED, DETERMINISTIC (no
// RNG): a single cold deep access can splay an O(n) chain, so the harness ALSO prints the
// MAX single get as a DISCLOSURE, never a gate. A splay get REWRITES links (rotations) on
// every op -- strictly more work per level than a read-only BST descent -- so its per-
// level slope (~27.3) sits WELL ABOVE Treap.get's (~4.25) yet still on the family shape;
// expected, which is exactly why only the R^2 floor is shared and each op declares its own
// band. Gated over 2^12..2^17 (the 2^11 point is too fast + noisy for the mutating splay
// and drops R^2 near the floor; 2^12 up gives clean dynamic range -- lite-o1 ADR-0004).
// Band = median-of-15 fit-runs * [0.6, 1.4] on this machine. The 15 get slope samples
// (ns/level) over the sweep [2^12..2^17]:
//   27.07 27.18 27.33 27.25 27.32 26.86 27.71 27.33 27.40 26.75 27.35 27.19 27.11 27.46 27.36
// with R^2 0.9750..0.9872 (every run >= the 0.958 floor); MEDIAN slope = 27.316 ns/level.
// Centered on the MEDIAN (never a high sample) so a legitimately faster future run is not
// false-failed; the R^2 floor independently rejects any non-log shape.
export const SPLAYTREE_GET_SLOPE_LO = 16.39;       // median 27.316 * 0.6
export const SPLAYTREE_GET_SLOPE_HI = 38.24;       // median 27.316 * 1.4

// --- BinomialHeap (v0.9.0): shared R^2 floor, OWN popMin slope band (D-BH2 / 0011) ---
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide;
// BinomialHeap's gated op is popMin (delete-extreme -- unlink the extreme root, reverse its
// child list into a new root list, union back, rescan the O(log n) roots). It is the
// mergeable heap's tallest honest walk, the exact analogue of BinaryHeap/MinMaxHeap's gated
// pop. push / popMin / meld are all WORST-case O(log n) (push O(1) amortized), so there is
// deliberately NO expected-op MAX-single-op disclosure line (unlike SkipList / Treap). Gated
// over EXACT powers 2^11..2^17 (the same pointer-chasing window Treap/Scapegoat/SkipList.get
// use): a binomial popMin chases scattered forest slots + reverses a child list + rescans the
// root list, so its cost is DRAM-latency-sensitive; the fully-cache-resident exact-power window
// keeps the fit on the structural level count, while the [1e4..1e6] band BinaryHeap.pop uses
// curves at 1e6 (the memory wall) and flakes the fit. A binomial popMin does far more
// pointer-chasing per level than a plain array-embedded sift, so its per-level slope (~44.8)
// sits WELL ABOVE BinaryHeap.pop's (~9.6) yet on the same family shape; expected, which is why
// only the R^2 floor is shared and each op declares its own band. Band = median-of-15 fit-runs
// * [0.6, 1.4] on this machine. The 15 popMin slope samples (ns/level) over 2^11..2^17:
//   44.41 44.32 44.88 44.38 44.33 44.25 44.99 45.13 44.51 44.72 44.99 44.82 44.99 45.35 45.09
// with R^2 0.9786..0.9840 (every run >= the 0.958 floor); MEDIAN slope = 44.821 ns/level.
// Centered on the MEDIAN (never a high sample) so a legitimately faster future run is not
// false-failed; the R^2 floor independently rejects any non-log shape.
export const BINOMIALHEAP_POPMIN_SLOPE_LO = 26.89; // median 44.821 * 0.6
export const BINOMIALHEAP_POPMIN_SLOPE_HI = 62.75; // median 44.821 * 1.4

// --- PairingHeap (v0.10.0): shared R^2 floor, OWN popMin slope band (D-PH2 / 0012) ---
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide;
// PairingHeap's gated op is popMin (delete-extreme -- unlink the root, TWO-PASS combine the
// root's child list into a new root). It is the pairing heap's tallest honest walk, the exact
// analogue of BinaryHeap/MinMaxHeap/BinomialHeap's gated pop. popMin / decreaseKey are AMORTIZED
// O(log n) (push / peekMin / meld are O(1)); the amortized worst tail (a long two-pass fold) is
// DISCLOSED as the MAX single popMin below, not gated. Gated over EXACT powers 2^11..2^17 (the
// same pointer-chasing window Treap/Scapegoat/SkipList.get + BinomialHeap.popMin use): a pairing
// popMin chases scattered forest slots and re-links a child list, so its cost is DRAM-latency-
// sensitive; the fully-cache-resident exact-power window keeps the fit on the structural level
// count, while the [1e4..1e6] band the array-embedded heaps use curves at 1e6 and flakes the fit.
// A pairing popMin does far more pointer-chasing per level than an array-embedded sift but LESS
// than a binomial one (a single multi-way tree, not a forest of trees), so its per-level slope
// (~21.8) sits between BinaryHeap.pop's (~9.6) and BinomialHeap.popMin's (~44.8); expected, which
// is why only the R^2 floor is shared and each op declares its own band.
//
// RELIABILITY (D-PH2): a pairing-heap full-drain average has genuine run-to-run SHAPE variance
// (the two-pass amortization tilts the whole 7-point set occasionally), so a SINGLE sweep-fit's
// R^2 dips below the 0.958 floor in a minority of runs even while the slope stays solidly in-band
// -- a flaky gate. This lane therefore gates on the MEDIAN of PH_FIT_RUNS (= 5) independent
// sweep-fits (the registry `fitRuns` hook), rejecting the occasional tilted sweep on both ends
// (measurement-quality only -- the frozen floor + band are untouched; a real O(n) shape fails all
// fits). Measured on this machine: individual single sweep-fit R^2 ranges ~0.945..0.985 (the raw
// flakiness), while the MEDIAN-of-5 fit R^2 ranges 0.9907..0.9974 over 15 back-to-back meta-runs
// (0/15 below the floor -- reliably clear). Slope: the median-of-5 slope ranges ~20.7..23.0
// ns/level (median 21.4), solidly inside the band. Band = median x [0.6, 1.4], anchored on the
// original 15-sample slope median 21.799 (samples 20.96 21.70 21.82 21.74 21.80 21.18 21.54 21.81
// 21.79 21.97 21.49 21.88 22.19 22.08 22.24) -- centered on the MEDIAN (never a high sample) so a
// legitimately faster future run is not false-failed; the R^2 floor independently rejects any
// non-log shape.
export const PAIRINGHEAP_POPMIN_SLOPE_LO = 13.08; // median 21.799 * 0.6
export const PAIRINGHEAP_POPMIN_SLOPE_HI = 30.52; // median 21.799 * 1.4

// --- FibonacciHeap (v0.11.0): shared R^2 floor, OWN popMin slope band (D-FH5 / 0013) ---
// FibonacciHeap's gated op is popMin (delete-extreme -- splice the min root's children into the
// root list, then CONSOLIDATE the root list by degree, then rescan for the new extreme). A
// Fibonacci popMin does the most pointer-chasing per level of any heap in the family (a lazy forest
// consolidated on demand, larger constant factors than the pairing two-pass), so its per-level
// slope is the family's steepest -- expected, which is why only the R^2 floor is shared and this op
// declares its OWN band. Band = median x [0.6, 1.4], anchored on the calibration median-of-15
// fit-run slope. Centered on the MEDIAN (never a high sample) so a legitimately faster future run
// is not false-failed; the shared R^2 floor independently rejects any non-log shape. The band
// values below are CALIBRATED on this machine (see decisions/0013 for the honest R^2 spread).
// Calibration (this machine): the median-of-15 fit-run slope = 45.296 ns/level (samples 43.24
// 44.40 44.46 44.32 44.93 45.30 45.27 45.59 45.28 45.56 45.71 45.62 46.08 46.14 45.84). Band =
// median x [0.6, 1.4]. The Fibonacci popMin is the FAMILY's STEEPEST per-level slope (a lazy
// forest consolidated on demand -- the largest constant factors of any heap here), as expected.
export const FIBONACCIHEAP_POPMIN_SLOPE_LO = 27.18; // median 45.296 * 0.6
export const FIBONACCIHEAP_POPMIN_SLOPE_HI = 63.41; // median 45.296 * 1.4

// --- Fenwick2D (v0.12.0): shared R^2 floor, OWN bands on a SQUARED-log axis (0014) --
// The family's FIRST squared-log witness axis. A 2D BIT op climbs / descends TWO nested
// i&-i walks, so its cost is O(log^2 n), NOT O(log n): for a SQUARE grid of side n the honest
// fit is nsPerOp = intercept + slope*(log2 n)^2 -- a STRAIGHT line on a (log2 n)^2 x-axis (the
// `xOf` registry hook; every prior lane keeps the default xOf = log2). The shared R^2 floor
// (0.958, D-02) is UNCHANGED; each op declares its OWN slope band (per-level^2 cost) =
// median-of-15 fit-runs * [0.6, 1.4] on this machine. WORST-CASE member (a BIT has no
// randomization / amortization), so there is deliberately NO max-single-op disclosure line
// (the BinaryHeap / MinMaxHeap / BinomialHeap precedent). The O(n^2) foils (a 2D prefix-array
// rebuild per update / a naive rectangle scan per query) are EXPONENTIAL on the (log2 n)^2 axis
// and MUST miss the floor. Bands calibrated from N=15 fit runs (medians recorded inline).
// Calibration (this machine, median-of-15 fit runs on the (log2 n)^2 axis over sides
// 2^5..2^11): update MEDIAN slope 3.542 ns/level^2 (15 runs spanned 3.512..3.803, R^2 median
// 0.9980, one low run dipped to 0.9392 -- see the median-of-fits note below); rectSum MEDIAN
// slope 4.832 ns/level^2 (15 runs spanned 4.741..4.843, R^2 0.9991..0.9996, rock-steady).
// rectSum's double descent touches ~m^2 cells per query -- MORE work per (log n)^2 unit than
// update's single climb -- so its slope sits ABOVE update's; expected, which is why only the
// R^2 floor is shared. Bands = median * [0.6, 1.4], centered on the MEDIAN (never a high sample)
// so a legitimately faster future run is not false-failed; the R^2 floor rejects non-square shapes.
// BIMODAL lane (decisions/0004 amendment 2026-09-28): 15 solo runs show two stable, clean modes
// (R^2 > 0.99 in both) -- ~3.3 (high) and ~1.99 (low), a V8 compile-mode split on the S1 compare.
// Band = [0.6 x low-mode median, 1.4 x high-mode median]; the R^2 floor and the O(n) foil are untouched.
export const F2D_UPDATE_SLOPE_LO = 1.19;      // low-mode median ~1.99 * 0.6
export const F2D_UPDATE_SLOPE_HI = 4.62;      // median-of-7 3.297 * 1.4
export const F2D_RECTSUM_SLOPE_LO = 2.90;     // median 4.832 * 0.6
export const F2D_RECTSUM_SLOPE_HI = 6.77;     // median 4.832 * 1.4

// --- SegmentTree2D (v0.13.0): shared R^2 floor, OWN bands on the SQUARED-log axis (0015) --
// The family's SECOND squared-log witness member (Fenwick2D was the first). A 2D segment-tree op
// descends / climbs TWO nested iterative segment trees (a tree OF trees), so its cost is
// O(log^2 n): for a SQUARE grid of side n the honest fit is nsPerOp = intercept + slope*(log2 n)^2
// -- a STRAIGHT line on the SAME (log2 n)^2 x-axis (the `xOf` registry hook Fenwick2D introduced;
// every 1D lane keeps the default xOf = log2). The shared R^2 floor (0.958, D-02) is UNCHANGED;
// each op declares its OWN slope band (per-level^2 cost) = median-of-15 fit-runs * [0.6, 1.4] on
// this machine. WORST-CASE member (a segment tree has no randomization / amortization), so there
// is deliberately NO max-single-op disclosure line (the Fenwick2D / BinaryHeap precedent). The
// O(n^2) foils (a per-update full grid rebuild / a naive rectangle scan per query) are EXPONENTIAL
// on the (log2 n)^2 axis and MUST miss the floor. Calibration (this machine, median-of-15 fit runs
// on the (log2 n)^2 axis over sides 2^5..2^11): update MEDIAN slope 5.638 ns/level^2 (15 runs
// spanned 5.608..5.656, R^2 0.9949..0.9954, rock-steady); query MEDIAN slope 5.105 ns/level^2 (15
// runs spanned 5.045..5.152, R^2 0.99993..0.99998, rock-steady). Both lanes' single-fit R^2 clears
// the floor by a wide margin on EVERY run, so NEITHER needs the median-of-fits (fitRuns) hook the
// noisier lanes use. Bands = median * [0.6, 1.4], centered on the MEDIAN (never a high sample) so a
// legitimately faster future run is not false-failed; the R^2 floor rejects non-square shapes.
// RE-CENTERED 2026-09-27 (v1.4.0, F4): the store-per-branch update dropped the segGcd ternary phi,
// so the per-level slope FELL from 5.638 to a median of 2.456 ns/level^2 over 3 warm solo runs
// (2.453 / 2.456 / 2.544). See decisions/0004 note.
export const S2D_UPDATE_SLOPE_LO = 1.53;      // median-of-7 2.548 * 0.6
export const S2D_UPDATE_SLOPE_HI = 3.57;      // median-of-7 2.548 * 1.4
export const S2D_QUERY_SLOPE_LO = 3.06;       // median 5.105 * 0.6
export const S2D_QUERY_SLOPE_HI = 7.15;       // median 5.105 * 1.4

// --- SortedArray (v0.14.0): shared R^2 floor, OWN get slope band + sweep (0016 / D-SA5) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide; SortedArray's
// gated op is get -- a WORST-CASE O(log n) lower-bound BINARY SEARCH over the sorted key column (the
// exact analogue of Scapegoat.get: DETERMINISTIC, no RNG). It fits on the DEFAULT log2(n) axis (a
// single log, NOT the squared-log Fenwick2D/SegmentTree2D use). The O(n) INSERT is a DISCLOSED
// max-single-op bar (the "worst-case O(log n) reads, O(n) writes disclosed" pattern), NEVER gated.
// The O(n) LINEAR-SCAN foil (a naive scan for a key over a plain Float64Array) is EXPONENTIAL on the
// log2(n) axis and MUST miss the floor. Gated over 2^12..2^18 with a 1e6-iteration measurement:
// a contiguous binary search is the family's FASTEST get (~1 ns/level), so its ~6ns fit span needs
// a WIDER + HIGHER n-sweep than the pointer-based BST gets AND far more iterations-per-point to keep
// per-point noise from dominating (the "widen the span + raise iterations" fix, chosen over touching
// any shared threshold). Band = median-of-15 fit-runs * [0.6, 1.4], centered on the MEDIAN (never a
// high sample) so a legitimately faster future run is not false-failed; the R^2 floor independently
// rejects any non-log shape. A contiguous binary search touches FEWER cache lines per level than a
// pointer-chasing BST descent, so its per-level slope is the family's SHALLOWEST get -- expected,
// which is why only the R^2 floor is shared. Calibration (this machine, 1e6-iter min-over-15-batches
// over 2^12..2^18): median-of-15 fit-run slope = 0.984 ns/level (15 samples: 0.918 0.921 0.930 0.930
// 0.953 0.963 0.979 0.984 1.001 1.024 1.030 1.042 1.047 1.085 1.137); single-fit R^2 min 0.9690,
// median 0.9919, 0/15 below the 0.958 floor. Band = median 0.984 * [0.6, 1.4].
export const SA_GET_SLOPE_LO = 0.59;          // median 0.984 * 0.6
export const SA_GET_SLOPE_HI = 1.38;          // median 0.984 * 1.4

// --- PersistentSegTree (v0.15.0): shared R^2 floor, OWN query slope band + sweep (0017 / D-PST6) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide; PersistentSegTree's
// gated op is query -- a WORST-CASE O(log n) read-only range descent over a persistent DAG (the [1, n-2]
// window folds ~2*(log2 n - 1) nodes, deterministic, no RNG on the hot path). It fits the DEFAULT
// log2(n) axis (a single log). The O(n) LINEAR-SCAN foil is EXPONENTIAL on that axis and MUST miss the
// floor. Its per-level slope is the STEEPEST get/query in the family -- expected, and why only the R^2
// floor is shared: unlike the flat SegmentTree (one contiguous `Float64Array(2n)`, cache-friendly
// boundary walk), a persistent query chases SCATTERED node slots (`_left` / `_right` indices into a
// bump arena), so each level is a pointer-chase across a large working set = a full DRAM latency per
// level. Band = median-of-15 fit-runs * [0.6, 1.4], centered on the MEDIAN (never a high sample) so a
// legitimately faster future run is not false-failed; the R^2 floor independently rejects any non-log
// shape. Calibration (this machine, 3e5-iter min-over-10-batches over 2^11..2^17): median-of-15 fit-run
// slope = 39.25 ns/level (15 samples: 35.63 37.82 37.82 38.09 38.26 38.59 39.20 39.25 39.45 39.48 39.57
// 39.75 39.95 40.01 40.29); single-fit R^2 min 0.9533, median 0.9730, 1/15 below the 0.958 floor -- so
// the lane opts into the median-of-fits (PST_FIT_RUNS) hook, exactly like SegmentTree.update /
// PairingHeap / FibonacciHeap. Band = median 39.25 * [0.6, 1.4].
// RE-CENTERED 2026-09-27 (v1.4.0, F4 + iterative _query): the per-kind double accumulator + the
// stackless _query removed the recursive double-return box PER LEVEL, so the per-level slope FELL
// from 39.25 to a median of 15.987 ns/level over 3 warm solo runs (16.174 / 15.450 / 15.987). See
// decisions/0004 note.
export const PST_QUERY_SLOPE_LO = 9.53;       // median-of-7 15.879 * 0.6
export const PST_QUERY_SLOPE_HI = 22.23;      // median-of-7 15.879 * 1.4

// --- MergeSortTree (v0.16.0): shared R^2 floor, OWN countLE band on the SQUARED-log axis (0018) --
// The family's THIRD squared-log witness member (Fenwick2D / SegmentTree2D were the first two). A
// MergeSortTree countLE descends the O(log n) CANONICAL nodes covering the index range and runs a
// binary search of each node's sorted run -- O(log n) nodes x O(log n) per search = O(log^2 n), NOT
// O(log n). So the honest fit is nsPerOp = intercept + slope*(log2 n)^2 -- a STRAIGHT line on the
// SAME (log2 n)^2 x-axis (the `xOf` registry hook Fenwick2D introduced; every 1D single-log lane
// keeps the default xOf = log2). The shared R^2 floor (0.958, D-02) is UNCHANGED; this op declares
// its OWN slope band (per-level^2 cost) = median-of-15 fit-runs * [0.6, 1.4] on this machine. STATIC
// WORST-CASE member (a build-once immutable tree has no randomization / amortization), so there is
// deliberately NO max-single-op disclosure line (the Fenwick2D / SegmentTree2D / SortedArray-read
// precedent). The O(n) LINEAR-SCAN foil (a naive count of values <= x over the index range) is
// EXPONENTIAL on the (log2 n)^2 axis and MUST miss the floor. Calibration (this machine, median-of-15
// fit runs on the (log2 n)^2 axis over lengths 2^12..2^18): the band values below are CALIBRATED
// inline. Band = median * [0.6, 1.4], centered on the MEDIAN (never a high sample) so a legitimately
// faster future run is not false-failed; the R^2 floor rejects non-squared-log shapes. Calibration
// (this machine, median-of-9 fit runs on the (log2 n)^2 axis over lengths 2^13..2^18, 60000-iter
// min-over-10-batches): median fit-run slope 5.218 ns/level^2 (single-fit R^2 min 0.9687, median
// 0.9752, 0/9 below the 0.958 floor -- but the lane opts into the median-of-fits MST_FIT_RUNS hook
// like Fenwick2D / PST for post-torture thermal robustness). Band = median 5.218 * [0.6, 1.4].
export const MST_COUNTLE_SLOPE_LO = 3.13;     // median 5.218 * 0.6
export const MST_COUNTLE_SLOPE_HI = 7.31;     // median 5.218 * 1.4

// --- WaveletTree (v1.1.0): shared R^2 floor, OWN quantile band on the DEFAULT log2 axis (0019) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide; WaveletTree's
// gated op is quantile (the range k-th-smallest ORDER STATISTIC MergeSortTree deferred here). A quantile
// is a SINGLE descent of the ceil(log2 sigma) levels, each step an O(1) succinct _rank1 -> WORST-case
// O(log sigma) = O(log n) when sigma ~ n. So it fits the DEFAULT log2(n) axis (a single log, NOT the
// squared-log MergeSortTree / Fenwick2D use -- there is no per-node binary search; _rank1 is O(1)). The
// O(n log n) LINEAR-KTH foil (copy the index window, sort it, index the k-th) is EXPONENTIAL on the
// log2(n) axis and MUST miss the floor. STATIC WORST-CASE member (a build-once immutable matrix has no
// randomization / amortization), so there is deliberately NO max-single-op disclosure line (the
// MergeSortTree / SortedArray-read precedent). A quantile touches TWO _rank1 reads per level across the
// level-packed bitvectors + rank index, so its per-level slope sits ABOVE the contiguous-binary-search
// SortedArray.get yet on the family shape; expected, which is why only the R^2 floor is shared. Band =
// median-of-fit-runs * [0.6, 1.4], centered on the MEDIAN (never a high sample) so a legitimately faster
// future run is not false-failed; the R^2 floor independently rejects any non-log shape. Calibration
// (this machine, median-of-9 fit runs on the log2 axis over lengths 2^12..2^18, 200000-iter
// min-over-10-batches): 9 fit-run slopes (ns/level) 14.01 14.37 14.76 15.01 15.25 15.51 16.30 16.50
// 16.57, MEDIAN slope = 15.248; single-fit R^2 min 0.9600, median 0.9766, 0/9 below the 0.958 floor.
// Band = median 15.248 * [0.6, 1.4]. The lane opts into the median-of-fits WT_FIT_RUNS hook (like
// MergeSortTree / PST) for post-torture thermal robustness (single-fit min sits near the floor).
export const WT_QUANTILE_SLOPE_LO = 9.15;     // median 15.248 * 0.6
export const WT_QUANTILE_SLOPE_HI = 21.35;    // median 15.248 * 1.4

// --- CartesianTree (v1.2.0): shared R^2 floor, OWN rangeMinIndex band on the DEFAULT log2 axis (0020) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide; CartesianTree's
// gated op is rangeMinIndex (the range-extreme INDEX / offline RMQ query -- WHERE the min/max is in an
// index range, the argmin/argmax the SegmentTree fold does not give). It is a binary-lifting LCA of two
// nodes: depth-equalize by co-lifting over the flat n x L `_up` table, then co-lift in lock-step to the
// LCA -- a SINGLE ancestor climb of O(log n) jumps, each an O(1) `_up` read (no per-node binary search),
// so it fits the DEFAULT log2(n) axis (a single log, NOT the squared-log MergeSortTree / Fenwick2D use).
// The O(n) LINEAR-SCAN foil (scan the index window for the extreme) is EXPONENTIAL on the log2(n) axis
// and MUST miss the floor. STATIC WORST-CASE member (a build-once immutable tree has no randomization /
// amortization), so there is deliberately NO max-single-op disclosure line (the WaveletTree /
// MergeSortTree / SortedArray-read precedent). An LCA climb touches TWO `_up` reads per jump across a
// scattered ancestor table, so its per-level slope sits ABOVE the contiguous-binary-search SortedArray.get
// yet on the family shape; expected, which is why only the R^2 floor is shared. Band = median-of-fit-runs
// * [0.6, 1.4], centered on the MEDIAN (never a high sample) so a legitimately faster future run is not
// false-failed; the R^2 floor independently rejects any non-log shape. The lane opts into the median-of-
// fits CT_FIT_RUNS hook (like WaveletTree / MergeSortTree / PST) for post-torture thermal robustness.
// CALIBRATION CORRECTION (post-QA, D-CT6 re-center): the original calibration (15 fit runs
// immediately after a fresh `node test/witness.mjs`, 2.5849 median) sat too close to the machine's
// QUIET-state slope; measured post-torture / post-perf (the WARM state the `verify` gate actually
// runs in -- torture then witness then test:perf back-to-back) the single-fit slope reliably reads
// ~3.18-3.43, only ~5% under the old 3.62 ceiling, with R^2 clearing the 0.958 floor by ~0.003 --
// a flaky gate on a warmer machine. Re-calibrated 15 fit runs UNDER REPRESENTATIVE (post-torture /
// post-witness / post-perf, warm) CONDITIONS, same procedure (log2 axis, lengths 2^12..2^18,
// 200000-iter min-over-10-batches): 15 fit-run slopes (ns/level) 2.612 2.625 2.643 2.688 2.764 2.787
// 2.807 2.809 2.821 2.822 2.845 2.850 2.873 2.899 2.969, MEDIAN slope = 2.8092; single-fit R^2 min
// 0.9494, median 0.9756, 2/15 below the 0.958 floor -- the lane keeps the median-of-fits CT_FIT_RUNS
// hook (like WaveletTree / MergeSortTree / PST) as the mitigation; the shared 0.958 floor and the
// [0.6, 1.4] multiplier are UNTOUCHED (this is a re-CENTERING on the true warm operating point, not a
// widened gate). An LCA climb is the family's SHALLOWEST-slope worst-case op after SortedArray.get
// (two flat `_up` reads per jump, no per-node search) -- expected, which is why only the R^2 floor is
// shared. Band = median 2.8092 * [0.6, 1.4].
export const CT_RMQ_SLOPE_LO = 1.69;          // median 2.8092 * 0.6
export const CT_RMQ_SLOPE_HI = 3.93;          // median 2.8092 * 1.4

// --- LinkCutTree (v1.3.0): shared R^2 floor, OWN pathAggregate band on the DEFAULT log2 axis (0021) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide; LinkCutTree's gated
// op is pathAggregate(u) -- the fold over the root-to-u path, an AMORTIZED-O(log n) SPLAY (access + read the
// splay root's aggregate). Like SplayTree.get it is a self-adjusting read: over a UNIFORM-RANDOM working set
// the preferred-path splay tree churns its full ~log n height each op, so the line fits the DEFAULT log2(n)
// axis (a single log). The naive O(depth) PARENT-WALK foil (climb parent pointers to the root, folding each
// value) is O(n) on a degenerate chain -- exponential on the log2(n) axis -- and MUST miss the floor. As an
// AMORTIZED member it also discloses (never gates) its MAX single pathAggregate (a cold deep access), the
// SplayTree / PairingHeap precedent. The lane opts into the median-of-fits LCT_FIT_RUNS hook for post-torture
// thermal robustness.
// RE-CENTERED ON THE FIXED WORKLOAD: the earlier warm band [8.68, 20.25] (warm 15-run median 14.4618) was
// measured on a FLAKY workload -- 1024 FIXED targets accessed in FIXED order. After warmup those 1024
// preferred paths stayed preferred + cache-resident, so the timed op was a warm CACHED re-access whose cost
// barely scaled with log2 n; the fit sat OFF the line (R^2 ~ 0.72-0.93, slope swinging run-to-run). The
// workload was replaced with SplayTree.get's discipline (a UNIFORM-RANDOM working set of size n -- a shuffled
// permutation of ALL n vertices, cycled -- so every op re-prefers a fresh root-to-u path and churns the full
// height). That measures the TRUE amortized access (multiple splays climbing the path-parent chain), which is
// intrinsically costlier per level than the old cached re-access, so the honest slope is ~4x higher; the fit
// is now clean + stable. Re-calibrated with 15 independent sweep-fits run immediately after a torture +
// test:perf pass (the warm state `npm run verify` runs in): slopes (ns/level) 55.6095 55.8842 55.9171 56.0200
// 56.0974 56.1142 56.1372 56.2396 56.2397 56.2574 56.4324 56.5828 56.6639 58.5753 59.2972, MEDIAN = 56.2396,
// every run R^2 in [0.9869, 0.9995] (all >> the 0.958 floor). Band = median * [0.6, 1.4], centered on the
// MEDIAN (never a high sample) so a faster warm run is not false-failed; the R^2 floor independently rejects
// any non-log shape. The shared 0.958 floor and the [0.6, 1.4] multiplier are UNTOUCHED. This SUPERSEDES the
// earlier [8.68, 20.25] warm calibration (measured on the flaky fixed-target workload).
export const LCT_PATH_SLOPE_LO = 33.74;       // warm median 56.2396 * 0.6
export const LCT_PATH_SLOPE_HI = 78.74;       // warm median 56.2396 * 1.4

// --- EulerTourTree (v1.5.0): shared R^2 floor, OWN subtreeAggregate band on the DEFAULT log2 axis (0022) --
// Same procedure (D-08 / decisions/0004): the R^2 floor (0.958) is FROZEN family-wide; EulerTourTree's
// gated op is subtreeAggregate(v, p) -- the fold over v's side of edge (v, p), a NON-mutating treap read
// (two parent climbs to rank the arc pair + a top-down range fold). Over a random recursive tree whose treap
// shape is kept random by interleaved cut + relink churn, the climbs + fold track the treap depth ~ log2 n,
// so the line fits the DEFAULT log2(n) axis. The naive O(component) DFS foil (adjacency-list walk over v's
// side) is O(n) on a large component -- exponential on the log2(n) axis -- and MUST miss the floor. An
// EXPECTED member (randomized treap, like SkipList / Treap), so it DISCLOSES (never gates) its MAX single
// link + cut. The lane opts into the median-of-fits ETT_FIT_RUNS hook for post-torture thermal robustness.
// CALIBRATED (release session, 2026-10-04): median of 15 warm post-torture single fits = 91.936
// ns/level (range 88.39..94.78, R^2 0.9749..0.9931) -> band [55.16, 128.71]. Earlier solo probe (coder B, 3 warm runs on 2^9..2^17, 200000-iter min-over-25-batches, the SHIPPED
// big-side mulberry32 workload): slopes 85.799 86.183 89.799 ns/level, MEDIAN 86.1830; single-fit R^2
// 0.9793 / 0.9879 / 0.9906 (all >> the 0.958 floor -- the lane is ON-LINE); the O(component) DFS foil
// fit R^2 0.789 (comfortably OFF the line).
export const ETT_SUBTREE_SLOPE_LO = 55.16;    // median-of-15 91.936 * 0.6 (warm post-torture; R^2 0.9749..0.9931)
export const ETT_SUBTREE_SLOPE_HI = 128.71;   // median-of-15 91.936 * 1.4 (slope range 88.39..94.78)

// --- QuadHeap (4-ary preset of BinaryHeap): shared R^2 floor, OWN pop band on the DEFAULT log2 axis ----
// Same procedure (decisions/0004-witness-band.md): the R^2 floor (0.958) is FROZEN family-wide; the
// band is the MEDIAN slope of N = 15 single fits x [0.6, 1.4]. QuadHeap's gated op is pop, measured by
// measureQuadPop over POP_SWEEP against the sorted-array-insert foil of the BinaryHeap.pop row.
// CALIBRATION MEASUREMENT (test/tools/WitnessCalib.mjs, one run, 2026-12-07T19:56:01Z, node v26.8.2,
// N = 15 single fits interleaved with the BinaryHeap.pop control; load average 2.25 2.42 2.53 at the
// start and 2.99 2.64 2.60 at the end; run log sha256/8 91f0a2ec): median slope 8.8759 ns/level, slope
// range 8.3556..9.3783, R^2 min 0.9701 and median 0.9796 (0 of the 15 fits below the floor) -> band
// [5.33, 12.43]. The interleaved control (the host check of that run) read a median slope of 9.1145
// ns/level, inside its own gate band [5.76, 13.44].
export const QUADHEAP_POP_SLOPE_LO = 5.33;         // median 8.8759 * 0.6
export const QUADHEAP_POP_SLOPE_HI = 12.43;        // median 8.8759 * 1.4

// --- BPlusTree: shared R^2 floor, OWN get band on the DEFAULT log2 axis --------------------------------
// Same procedure (decisions/0004-witness-band.md): the R^2 floor (0.958) is FROZEN family-wide; the band
// is the MEDIAN slope of N = 15 single fits x [0.6, 1.4], measured by test/tools/TreeCalib.mjs over
// BP_GET_SWEEP. The gated op is get, a read-only descent that is WORST-CASE O(log n).
export const BPLUSTREE_GET_SLOPE_LO = 2.09;        // median 3.4782 * 0.6
export const BPLUSTREE_GET_SLOPE_HI = 4.87;        // median 3.4782 * 1.4

// Gated pop sweep: pinned to the steady band (L1 micro-floor below and the
// memory wall above ~1e6 both flake the fit). The foil sweep stays where an
// O(n^2) sorted-array build is affordable.
const POP_SWEEP = [1e4, 3e4, 1e5, 3e5, 1e6];
const FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// Fenwick's gated sweep: n placed at HALF-INTEGER exponents (2^13.5 .. 2^19.5) so
// each sample sits in a DISTINCT floor(log2 n) bucket. Fenwick's full-height walk
// does an INTEGER number of levels (= floor(log2 n)); spacing the samples one
// bucket apart maps that staircase cleanly onto the continuous log2(n) axis (a
// point mid-bucket does not, and flakes the fit). Its O(n) foils (prefix-array
// rebuild / naive re-sum) stay on the small O(n^2) sweep.
const FEN_SWEEP = [13.5, 14.5, 15.5, 16.5, 17.5, 18.5, 19.5].map((k) => Math.round(2 ** k));
const FEN_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// SegmentTree's gated sweep: EXACT powers of two 2^10 .. 2^16. Exact powers make
// the decomposition node count regular (update climbs floor(log2 n) levels; the
// gated query window [1, n-2] folds 2*(log2 n - 1) nodes), so the staircase maps
// cleanly onto the continuous log2(n) axis. The top is pinned at 2^16 because a
// SegmentTree op's cells reach index ~2n, so above that the tree leaves the steady
// cache band and the fit flakes. Its O(n) foils (scan-fold / whole-tree rebuild)
// stay on the small O(n^2) sweep.
const SEG_SWEEP = [10, 11, 12, 13, 14, 15, 16].map((k) => 2 ** k);
// update ONLY (post-1.4.1): the WIDER 2^4 .. 2^16. After the 1.4.0 F4 per-kind store the update
// climb costs ~0.7 ns/level, so 2^10..2^16 spans only ~4 ns of signal against ~1 ns per-point
// steps -- even the median-of-9 fit dipped to R^2 0.944-0.949 in a post-torture verify. The
// extra six cache-resident points double the log2(n) span (measured single-fit R^2 0.974-0.995
// vs 0.890-0.990 on the old window, slope 0.62-0.74 -- inside the UNCHANGED [0.43, 1.00] band).
// The top stays 2^16; exact powers keep the climb an integer level count. query keeps SEG_SWEEP.
const SEG_UPDATE_SWEEP = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((k) => 2 ** k);
const SEG_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// SkipList's gated sweeps: EXACT powers of two, but a DIFFERENT window per op (each
// op measured where its logarithm is visible). get needs the larger 2^11..2^17 for
// dynamic range above the timing floor; set (a heavier double-descent insert with a
// random-height splice) is pinned to the smaller, fully cache-resident 2^9..2^14 so
// the fit sees the structural level count, not DRAM latency. Above these windows the
// working set leaves the steady cache band and the fit flakes (lite-o1 ADR-0004);
// exact powers keep the expected height (~log2 n) an integer so the staircase maps
// cleanly onto the log2(n) axis. The O(n) foils (linear scan / sorted-array insert)
// stay on the small O(n^2) sweep.
const SL_GET_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const SL_SET_SWEEP = [9, 10, 11, 12, 13, 14].map((k) => 2 ** k);
const SL_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// Treap's gated get sweep: the same 2^11..2^17 window (a BST descent has the same
// pointer-chasing dynamic-range need as SkipList.get). Its O(n) foil (a linear scan)
// stays on the small O(n^2) sweep.
const TR_GET_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const TR_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// Scapegoat's gated get sweep: the same 2^11..2^17 window (a weight-balanced BST descent has
// the same pointer-chasing dynamic-range need as Treap.get). Its O(n) foil (a linear scan) stays
// on the small O(n^2) sweep. The amortized-insert trace uses the same exact-power sweep so the
// staircase maps cleanly onto the log2(n) axis.
const SG_GET_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const SG_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
const SG_AMORT_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
// The amortized ns/op ratio ceiling across the sweep: a genuine amortized-O(log n) build stays
// LOG-like (last/first ~ log2(2^17)/log2(2^11) = 17/11 ~ 1.5x, measured ~1.4..1.7x); a rebuild-
// LESS BST would degenerate to an O(n)-amortized chain and blow the ratio to ~2^(17-11) = 64x.
// A fixed, meaningful teeth threshold well between the two -- not a widenable budget.
const SG_AMORT_RATIO_MAX = 4;
// MinMaxHeap's gated popMin sweep: the SAME steady [1e4 .. 1e6] band BinaryHeap.pop uses
// (a full-height heap drain has the same dynamic-range need). Its O(n) foil (a linear
// min-scan-and-splice extract-min over an unordered array) stays on the small O(n^2) sweep.
const MMH_POP_SWEEP = [1e4, 3e4, 1e5, 3e5, 1e6];
const MMH_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// SplayTree's gated get sweep: EXACT powers of two 2^12..2^17 (a mutating splay descent
// needs that dynamic range; the 2^11 point is too fast + noisy and drops R^2 near the
// floor). Exact powers keep the working-set mask (i & (n-1)) a clean uniform cover of all
// n resident keys. Its O(n) foil (a linear scan) stays on the small O(n^2) sweep.
const SP_GET_SWEEP = [12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const SP_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// SortedArray's gated get sweep: EXACT powers of two 2^12..2^18. A contiguous binary search is
// the FASTEST get in the family (~0.8 ns/level, no pointer-chasing), so its fit needs the extra
// dynamic range of a higher window than the pointer-based BST gets -- and the 2^11 point is too
// fast + noisy and drops R^2 near the floor (the SplayTree.get lesson, which starts at 2^12 for
// the same reason). The top is pinned at 2^18: above it the sorted column leaves the steady cache
// band and DRAM latency curves the fit. Exact powers keep the level count floor(log2 n) an integer
// so the staircase maps cleanly onto the log2(n) axis. Its O(n) foil (a linear scan for a key over
// a plain Float64Array) stays on the small O(n^2) sweep.
const SA_GET_SWEEP = [12, 13, 14, 15, 16, 17, 18].map((k) => 2 ** k);
const SA_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// SortedArray.get additionally gates on the MEDIAN of SA_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook) as measurement-quality INSURANCE, same mechanism as SegmentTree.update / PairingHeap
// / FibonacciHeap / Fenwick2D. With the 1e6-iteration measurement the SINGLE fit already clears the
// 0.958 floor cleanly on a quiet machine (calibration: 0/15 single fits below the floor, min 0.9690);
// but the witness runs right after torture (2M+ ops across 15 members) leaves scheduler / thermal
// residue, and this being the family's FASTEST lane it is the most noise-sensitive under that load, so
// the median-of-7 fit is kept to reject the occasional load-tilted sweep. Odd so the median is a real
// sample. Measurement-quality only: the frozen 0.958 floor and the slope band are UNTOUCHED, and a
// genuine O(n) shape fails every fit, so no teeth are lost. Scoped to this lane.
const SA_FIT_RUNS = 7;
// PersistentSegTree's gated query sweep: EXACT powers of two 2^11..2^17 (the pointer-chasing window
// Treap / Scapegoat / SkipList.get and BinomialHeap.popMin use -- a persistent range query descends
// a DAG of scattered node slots and is DRAM-latency-sensitive, so it needs a cache-resident
// exact-power window, not the [1e4..1e6] array-embedded band). Exact powers keep the decomposition
// node count regular (the [1, n-2] window folds ~2*(log2 n - 1) nodes), so the staircase maps cleanly
// onto the continuous log2(n) axis. It fits the DEFAULT log2(n) axis (a single log, NOT the
// squared-log Fenwick2D / SegmentTree2D use). Its O(n) linear-scan foil stays on the small O(n^2)
// sweep. Band = median-of-15 fit-runs * [0.6, 1.4], centered on the MEDIAN (never a high sample) so a
// legitimately faster future run is not false-failed; the frozen 0.958 R^2 floor independently
// rejects any non-log shape.
const PST_QUERY_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const PST_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// MergeSortTree's gated countLE sweep: EXACT powers of two 2^13..2^18. countLE binary-searches each
// canonical node's sorted run, so its cells reach across a table of (H+1)*n Float64 = up to ~19 * 2^18
// * 8 B ~ 40 MB at the top -- pinned at 2^18 so the read stays in the steady band (above it the table
// leaves cache and DRAM latency curves the (log2 n)^2 fit -- lite-o1 ADR-0004). The bottom starts at
// 2^13 (NOT 2^12): the 2^12 point's lower-order constant terms visibly bend the squared-log line and
// drop R^2 toward the floor (calibration measured single-fit R^2 median ~0.956 with 2^12 in vs ~0.975
// without -- the SortedArray/SplayTree "drop the too-fast low point" lesson). Exact powers keep the
// canonical-node count regular so the (log2 n)^2 staircase maps cleanly onto the continuous squared-log
// axis. It fits the (log2 n)^2 axis (the Fenwick2D / SegmentTree2D hook), NOT a single log. Its O(n)
// linear-scan foil stays on the small O(n^2)-affordable sweep.
const MST_SWEEP = [13, 14, 15, 16, 17, 18].map((k) => 2 ** k);
const MST_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// WaveletTree's gated quantile sweep: EXACT powers of two 2^12..2^18. A quantile descends the
// ceil(log2 sigma) levels; with sigma ~ n (a ~n-distinct source) the level count is floor(log2 n), so
// exact powers keep it an integer and the staircase maps cleanly onto the continuous log2(n) axis. The
// bottom starts at 2^12 (NOT 2^11): the 2^11 point is too fast + noisy and drops R^2 near the floor (the
// SortedArray / SplayTree "drop the too-fast low point" lesson). The top is pinned at 2^18: above it the
// level-packed bitvectors + rank index leave the steady cache band and DRAM latency curves the fit
// (lite-o1 ADR-0004). It fits the DEFAULT log2(n) axis (a single log -- each level step is an O(1)
// _rank1, NOT a per-node binary search, so NOT the squared-log MergeSortTree uses). Its O(n log n)
// linear-kth foil stays on the small O(n^2)-affordable sweep.
const WT_SWEEP = [12, 13, 14, 15, 16, 17, 18].map((k) => 2 ** k);
const WT_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// WaveletTree.quantile gates on the MEDIAN of WT_FIT_RUNS independent sweep-fits (the registry `fitRuns`
// hook), same mechanism as MergeSortTree / PST: the witness runs right after torture (2M+ ops across 17
// members), whose scheduler / thermal residue tilts the occasional sweep; the median-of-fits rejects it.
// Odd so the median is a real sample. Measurement-quality only: the frozen 0.958 floor and the slope band
// are UNTOUCHED, and a genuine O(n) shape fails every fit. Scoped to this lane.
const WT_FIT_RUNS = 7;
// CartesianTree's gated rangeMinIndex sweep: EXACT powers of two 2^12..2^18. An RMQ is a binary-lifting
// LCA that climbs floor(log2 depth) ancestor jumps; over a RANDOM source the tree is shallow (expected
// O(log n) height) so the jump count tracks log2 n -- exact powers keep it an integer and the staircase
// maps cleanly onto the continuous log2(n) axis. The bottom starts at 2^12 (NOT 2^11): the 2^11 point is
// too fast + noisy and drops R^2 near the floor (the SortedArray / SplayTree / WaveletTree "drop the
// too-fast low point" lesson). The top is pinned at 2^18: above it the n x L lift table leaves the steady
// cache band and DRAM latency curves the fit (lite-o1 ADR-0004). It fits the DEFAULT log2(n) axis (a single
// log -- each jump is an O(1) `_up` read, NOT a per-node binary search, so NOT the squared-log MergeSortTree
// uses). Its O(n) linear-scan foil stays on the small O(n^2)-affordable sweep.
const CT_SWEEP = [12, 13, 14, 15, 16, 17, 18].map((k) => 2 ** k);
const CT_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// CartesianTree.rangeMinIndex gates on the MEDIAN of CT_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook), same mechanism as WaveletTree / MergeSortTree / PST: the witness runs right after
// torture (2M+ ops across 18 members), whose scheduler / thermal residue tilts the occasional sweep; the
// median-of-fits rejects it. Odd so the median is a real sample. Measurement-quality only: the frozen
// 0.958 floor and the slope band are UNTOUCHED, and a genuine O(n) shape fails every fit. Scoped to this lane.
// T10 (1.4.1): raised 7 -> 9 (matching SegmentTree.update's SEG_FIT_RUNS) alongside the CT_ITERS / CT_BATCH bump.
const CT_FIT_RUNS = 9;
// LinkCutTree's gated pathAggregate sweep: EXACT powers of two 2^12..2^18. Over a balanced (each node linked
// to its halved index) forest the preferred-path splay tree height tracks log2 n, so the access climbs
// ~log2 n levels -- exact powers keep the staircase mapping cleanly onto the continuous log2(n) axis. The
// bottom starts at 2^12 (the SplayTree / SortedArray / WaveletTree "drop the too-fast, noisy low point"
// lesson) and the top is pinned at 2^18 (above it the eight columns leave the steady cache band and DRAM
// latency curves the fit -- lite-o1 ADR-0004). Its O(depth) parent-walk foil stays on the small O(n^2)-
// affordable sweep.
const LCT_SWEEP = [12, 13, 14, 15, 16, 17, 18].map((k) => 2 ** k);
const LCT_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// LinkCutTree.pathAggregate gates on the MEDIAN of LCT_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook), same mechanism as SplayTree / WaveletTree / CartesianTree: the witness runs right after
// torture (2M+ ops across 19 members), whose scheduler / thermal residue tilts the occasional sweep; the
// median-of-fits rejects it. Odd so the median is a real sample. Measurement-quality only: the frozen 0.958
// floor and the slope band are UNTOUCHED, and a genuine O(n) shape fails every fit. Scoped to this lane.
const LCT_FIT_RUNS = 7;
// EulerTourTree's gated subtreeAggregate sweep: EXACT powers of two 2^9..2^17 (8 levels of log2(n)
// span -- the 1.4.1 lesson in decisions/0004 "Post-1.4.1": a fast lane needs dynamic range). The bottom
// starts at 2^9 (dropping the too-fast, noisy sub-L2 points: below ~2^9 the two arc-table probes + the
// short rank climbs are pure FIXED overhead well under the structural log signal, so the low points sit
// flat off the line -- the SplayTree.get / SortedArray.get / LinkCutTree "drop the too-fast low point"
// lesson). subtreeAggregate is a NON-mutating treap read (two parent climbs to rank the arc pair + a
// top-down range fold) whose cost tracks the treap depth ~ log2 n once memory latency dominates the fixed
// overhead. The top is pinned at 2^17 (above it the ~200 B/vertex columns leave the steady band and DRAM
// latency curves the fit -- lite-o1 ADR-0004). Exact powers keep the expected depth an integer so the
// staircase maps cleanly onto the continuous log2(n) axis. Its O(component) DFS foil stays on the small
// O(n^2)-affordable sweep.
const ETT_SWEEP = [9, 10, 11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const ETT_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// EulerTourTree.subtreeAggregate gates on the MEDIAN of ETT_FIT_RUNS independent sweep-fits (the
// registry `fitRuns` hook), same mechanism as SplayTree / WaveletTree / CartesianTree / LinkCutTree:
// the witness runs right after torture (2M+ ops across 20 members), whose scheduler / thermal residue
// tilts the occasional sweep; the median-of-fits rejects it. Odd so the median is a real sample.
// Measurement-quality only: the frozen 0.958 floor and the slope band are UNTOUCHED, and a genuine
// O(n) shape fails every fit. Scoped to this lane.
const ETT_FIT_RUNS = 9;
// MergeSortTree.countLE gates on the MEDIAN of MST_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook), same mechanism as Fenwick2D / SegmentTree.update / PST: the witness runs right after
// torture (2M+ ops across 16 members), whose scheduler / thermal residue tilts the occasional sweep;
// the median-of-fits rejects it. Odd so the median is a real sample. Measurement-quality only: the frozen
// 0.958 floor and the slope band are UNTOUCHED, and a genuine O(n) shape fails every fit. Scoped to this lane.
const MST_FIT_RUNS = 7;
// PersistentSegTree.query gates on the MEDIAN of PST_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook), same mechanism as SegmentTree.update / PairingHeap / FibonacciHeap: the witness
// runs right after torture (2M+ ops across 15 members), whose scheduler / thermal residue tilts the
// occasional sweep; the median-of-fits rejects it. Odd so the median is a real sample. Measurement-
// quality only: the frozen 0.958 floor and the slope band are UNTOUCHED, and a genuine O(n) shape
// fails every fit, so no teeth are lost. Scoped to this lane.
const PST_FIT_RUNS = 7;
// BinomialHeap's gated popMin sweep: EXACT powers of two 2^11..2^17 (the same pointer-chasing
// window Treap/Scapegoat/SkipList.get use -- a binomial popMin chases scattered forest slots
// and its cost is DRAM-latency-sensitive, so it needs a cache-resident exact-power window, not
// the [1e4..1e6] band the array-embedded heaps use). Its O(n) foil (a linear min-scan-and-splice
// extract-min over an unordered array) stays on the small O(n^2) sweep.
const BINH_POP_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const BINH_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// PairingHeap's gated popMin sweep: EXACT powers of two 2^11..2^17 (the same pointer-chasing
// window BinomialHeap.popMin uses -- a pairing popMin chases scattered forest slots and its cost
// is DRAM-latency-sensitive, so it needs a cache-resident exact-power window). Its O(n) foil (a
// linear min-scan-and-splice extract-min over an unordered array) stays on the small O(n^2) sweep.
const PH_POP_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const PH_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// PairingHeap gates on the MEDIAN of PH_FIT_RUNS independent sweep-fits (see the PairingHeap
// registry entry): the two-pass amortization gives the full-drain average genuine run-to-run
// SHAPE variance, so a single fit's R^2 occasionally dips below the floor; the median fit clears
// it reliably. Odd so the median is a real sample. Measurement-quality only (the 0.958 floor and
// the slope band are untouched).
const PH_FIT_RUNS = 5;
// FibonacciHeap's gated popMin sweep: EXACT powers of two 2^11..2^17 (the same pointer-chasing
// window the other forest heaps use -- a Fibonacci popMin chases scattered forest slots through a
// degree-consolidation and its cost is DRAM-latency-sensitive, so it needs a cache-resident
// exact-power window). Its O(n) foil (a linear min-scan-and-splice extract-min over an unordered
// array) stays on the small O(n^2) sweep.
const FH_POP_SWEEP = [11, 12, 13, 14, 15, 16, 17].map((k) => 2 ** k);
const FH_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];
// FibonacciHeap gates on the MEDIAN of FH_FIT_RUNS independent sweep-fits, exactly like PairingHeap:
// the lazy forest + degree consolidation gives the full-drain average even MORE run-to-run SHAPE
// variance than the pairing two-pass, so a single fit's R^2 dips below the floor in a sizeable
// minority of runs; the median fit clears it reliably. Odd so the median is a real sample.
// Measurement-quality only (the frozen 0.958 floor and the slope band are untouched; a genuine
// O(n) shape fails every fit). See decisions/0013-fibonacciheap.md for the honest R^2 spread.
const FH_FIT_RUNS = 7;
// Fenwick2D's gated sweeps: EXACT power-of-two SQUARE SIDES 2^5..2^11 (a grid of side n has
// (n+1)^2 cells; 2^11 = 2048 -> ~4.2M cells ~ 34 MB, the top the steady band affords). Exact
// powers make the walk height an INTEGER floor(log2 n) in EACH dimension, so the (log2 n)^2
// staircase maps cleanly onto the continuous squared-log axis. Its O(n^2) foils (2D prefix-array
// rebuild / naive rectangle scan) stay on a small O(n^2)-affordable side sweep.
const F2D_SWEEP = [5, 6, 7, 8, 9, 10, 11].map((k) => 2 ** k);
const F2D_FOIL_SWEEP = [3, 4, 5, 6, 7].map((k) => 2 ** k); // sides 8..128 (O(n^2) per op)
// SegmentTree2D's gated sweeps: EXACT power-of-two SQUARE SIDES 2^5..2^11 (a grid of side n has
// 4*n^2 cells; 2^11 = 2048 -> ~16.8M cells ~ 134 MB, the top the steady band affords). Exact
// powers make the tree height an INTEGER log2 n in EACH dimension, so the (log2 n)^2 staircase
// maps cleanly onto the continuous squared-log axis. Its O(n^2) foils (per-update grid rebuild /
// naive rectangle scan) stay on a small O(n^2)-affordable side sweep.
const S2D_SWEEP = [5, 6, 7, 8, 9, 10, 11].map((k) => 2 ** k);
const S2D_FOIL_SWEEP = [3, 4, 5, 6, 7].map((k) => 2 ** k); // sides 8..128 (O(n^2) per op)
// Fenwick2D.update gates on the MEDIAN of F2D_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook), exactly like PairingHeap / FibonacciHeap: the 2D update's full-height climb
// has genuine run-to-run SHAPE variance at the fast low-side points, so a single fit's R^2
// occasionally dips below the 0.958 floor (measured min 0.9392 over 15 runs) even though the
// slope stays solidly in-band and the MEDIAN R^2 is ~0.998. The median fit clears the floor
// reliably. Odd so the median is a real sample. Measurement-quality only (the frozen floor and
// slope band are untouched; a genuine non-square shape fails every fit). rectSum is rock-steady
// (R^2 0.9991..0.9996) so it stays single-fit.
const F2D_FIT_RUNS = 5;
// SegmentTree.update gates on the MEDIAN of SEG_FIT_RUNS independent sweep-fits (the registry
// `fitRuns` hook), same mechanism as PairingHeap / FibonacciHeap / Fenwick2D. Its single-fit R^2
// sits right at the 0.958 floor: over independent quiescent runs it flipped OFF-LINE in a sizeable
// minority (measured R^2 down to ~0.85-0.93 in ~3/5 runs) while the slope stayed solidly in its
// band (then [2.29, 5.35]; now [0.43, 1.00]) and the MEDIAN R^2 cleared the floor. This is measurement noise on a fast,
// cache-resident point-update lane -- not a code regression (the SegmentTree class is unchanged) --
// so the median fit clears it reliably. Odd so the median is a real sample. Measurement-quality
// only (the frozen 0.958 floor and the slope band are untouched; a genuine O(n) shape fails every
// fit). SegmentTree.query is rock-steady (R^2 ~0.99 every run) so it stays single-fit.
const SEG_FIT_RUNS = 9;
// BPlusTree's gated get sweep: EXACT powers of two 2^4..2^16, 12 levels of log2(n). A B+ tree is up to 16
// wide, so its HEIGHT is a coarse staircase: one step for every three to four doublings of n. What climbs
// with log2(n) is the number of key comparisons on the way down, and a short window can cut that climb at a
// bad place. The window is therefore chosen by counting, not by timing: test/TreeCalib.test.mjs counts
// levels and comparisons on this sweep, on filled and on worn trees, and turns red if the counts leave the
// line. The O(n) foil (a linear scan) stays on the small O(n^2) sweep.
export const BP_GET_SWEEP = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((k) => 2 ** k);
export const BP_FOIL_SWEEP = [1e3, 2e3, 4e3, 8e3, 1.6e4, 3.2e4];

// --- deterministic measurement helpers (offline; alloc off the timed body) --
function nowNs() { return Number(process.hrtime.bigint()); }

// mulberry32 -- a small deterministic PRNG so the sweep is reproducible.
function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Measure pure POP: build a heap of size n (Floyd, OUTSIDE timing), time a full
// drain, accumulate across rebuilds until ~4e6 pops are timed (a stable mean,
// height ~ log2(n)). The rebuild is excluded from the timed window.
function measurePop(n) {
    const reps = Math.max(4, Math.ceil(4e6 / n));
    const ids = new Uint32Array(n);
    const keys = new Float64Array(n);
    const rnd = mulberry32(0x1234 ^ n);
    for (let i = 0; i < n; i++) { ids[i] = i; keys[i] = rnd(); }
    { const h = BinaryHeap.build('min', ids, keys, n); while (h.size > 0) h.pop(); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const h = BinaryHeap.build('min', ids, keys, n);
        const t0 = nowNs();
        while (h.size > 0) sink += h.pop();
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// The O(n) foil: sorted-array insert (the default that buys O(1) extract-min at
// the price of an O(n) shift per insert). O(n^2) total, so the sweep stays small;
// on the log2(n) axis its per-op cost is EXPONENTIAL, so a straight-line fit must
// MISS the R^2 floor.
function measureFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const arr = new Float64Array(n + 1);
    const src = new Float64Array(n);
    const rnd = mulberry32(0x9E37 ^ n);
    for (let i = 0; i < n; i++) src[i] = rnd();
    { let len = 0; for (let i = 0; i < n; i++) len = sortedArrayInsert(arr, len, src[i]); } // warm
    let elapsed = 0, count = 0;
    for (let r = 0; r < reps; r++) {
        let len = 0;
        const t0 = nowNs();
        for (let i = 0; i < n; i++) len = sortedArrayInsert(arr, len, src[i]);
        elapsed += nowNs() - t0;
        count += n;
    }
    return elapsed / count;
}

// QuadHeap POP kernel: measurePop above, token for token, with QuadHeap in place of
// BinaryHeap -- same seed, reps, key stream, Floyd build outside the timed window and
// timing bracket. An OWN function literal: it shares no call site with measurePop, so
// measurePop's BinaryHeap sites stay monomorphic. The only helpers the two have in
// common are the class-free ones measurePop already calls: nowNs() and mulberry32().
// The kernel of the gated QuadHeap.pop row of MEMBERS; its slope band was
// calibrated by test/tools/WitnessCalib.mjs (decisions/0004-witness-band.md).
function measureQuadPop(n) {
    const reps = Math.max(4, Math.ceil(4e6 / n));
    const ids = new Uint32Array(n);
    const keys = new Float64Array(n);
    const rnd = mulberry32(0x1234 ^ n);
    for (let i = 0; i < n; i++) { ids[i] = i; keys[i] = rnd(); }
    { const h = QuadHeap.build('min', ids, keys, n); while (h.size > 0) h.pop(); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const h = QuadHeap.build('min', ids, keys, n);
        const t0 = nowNs();
        while (h.size > 0) sink += h.pop();
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- Fenwick measurement (both hot ops + their O(n) foils) ------------------
// The tree is built OUTSIDE timing. Each op is measured as its FULL-HEIGHT walk
// -- the honest worst case, exactly as BinaryHeap times the full-height sift of a
// pop. Fenwick's per-level cost is sub-nanosecond, so an averaged full-array pass
// is swamped by the memory wall (cache-level crossings) and will not fit a clean
// line; hammering ONE full-height index instead keeps the touched cells hot and
// leaves the number of LEVELS (= log2(n)) as the only variable. Both ops walk the
// HIGH, spread cells near the top of the tree (~[n/2, n]) so each added level is a
// genuine access -- the log line is the level count, not a cache artifact.
const FEN_ITERS = 1000000;  // raised for the fast high-to-low prefix (noise-limited)
const FEN_FIT_RUNS = 9;     // median-of-fits for Fenwick.prefix (fast, noise-limited near the floor)  // hammered ops per timed batch
const FEN_BATCH = 20;      // min-over-batches: the MIN filters interference (only
                           // ambient noise ADDS time, so the min is the cleanest
                           // per-op signal -- the same asymmetry measureAllocs uses).
                           // A sub-ns per-level op has a shallow, noise-sensitive
                           // log line; a generous batch count keeps the min-over-
                           // batches fit reliably above the frozen R^2 floor. This
                           // raises measurement QUALITY only -- the floor and the
                           // per-op slope bands stay frozen. Same count SegmentTree
                           // uses, so the two fast members measure identically.

// update: climb from index 2^(m-1) (an ODD internal k0), touching the high spread
// cells [~n/2 .. n] -- ~m-1 `_t` touches, one per level, all hot. Return the MIN
// per-op time over FEN_BATCH batches.
function measureUpdate(n) {
    const f = new Fenwick(n);
    const rnd = mulberry32(0x5151 ^ n);
    for (let i = 0; i < n; i++) f.update(i, rnd());          // seed
    const idx = 2 ** (Math.floor(Math.log2(n)) - 1);        // full-height climb start
    for (let w = 0; w < FEN_ITERS; w++) f.update(idx, (w & 1) ? 1 : -1); // warm
    let best = Infinity;
    for (let b = 0; b < FEN_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < FEN_ITERS; i++) f.update(idx, (i & 1) ? 1 : -1);
        const e = (nowNs() - t0) / FEN_ITERS;
        if (e < best) best = e;
    }
    return best;
}

// prefix: descend from index 2^m - 2 (k0 = 2^m - 1, all ones), the full-height
// walk -- m `_t` reads through the high spread cells, one per level, all hot.
// Return the MIN per-op time over FEN_BATCH batches.
function measurePrefix(n) {
    const f = new Fenwick(n);
    const rnd = mulberry32(0x7333 ^ n);
    for (let i = 0; i < n; i++) f.update(i, rnd());          // seed
    const idx = (2 ** Math.floor(Math.log2(n))) - 2;        // full-height descent start
    let sink = 0;
    for (let w = 0; w < FEN_ITERS; w++) sink += f.prefix(idx); // warm
    let best = Infinity;
    for (let b = 0; b < FEN_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < FEN_ITERS; i++) sink += f.prefix(idx);
        const e = (nowNs() - t0) / FEN_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// update FOIL: an update that re-derives the WHOLE running-prefix array = O(n) per
// update (the naive way to keep prefix queries O(1): rebuild on every write). On
// the log2(n) axis its per-op cost is linear in n, so a straight-line fit MISSES
// the R^2 floor. O(n^2) total, so the sweep stays small.
function measureUpdateFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const vals = new Float64Array(n);
    const pre = new Float64Array(n);
    const rnd = mulberry32(0x1a2b ^ n);
    for (let i = 0; i < n; i++) vals[i] = rnd();
    { let acc = 0; for (let i = 0; i < n; i++) { acc += vals[i]; pre[i] = acc; } } // warm
    let elapsed = 0, count = 0, idx = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let i = 0; i < n; i++) {
            vals[idx] += 1.0;
            let acc = 0;
            for (let j = 0; j < n; j++) { acc += vals[j]; pre[j] = acc; } // O(n) rebuild
            idx++; if (idx >= n) idx = 0;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (pre[0] === Infinity) throw new Error('unreachable'); // keep pre live
    return elapsed / count;
}

// prefix FOIL: a naive re-sum of a plain Float64Array [0..i] = O(i) per query
// (the default before you know the Fenwick trick). Average O(n/2), O(n^2) total;
// exponential on the log2(n) axis, so it misses the R^2 floor.
function measurePrefixFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const vals = new Float64Array(n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n; i++) vals[i] = rnd();
    { let s = 0; for (let j = 0; j < n; j++) s += vals[j]; if (s < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0, idx = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let i = 0; i < n; i++) {
            let s = 0;
            for (let j = 0; j <= idx; j++) s += vals[j]; // O(idx) re-sum
            sink += s;
            idx++; if (idx >= n) idx = 0;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- SegmentTree measurement (both hot ops + their O(n) foils) ---------------
// Same discipline as Fenwick: the tree is built OUTSIDE timing, and each op is
// measured as its FULL-HEIGHT walk hammered on ONE fixed target so the touched
// cells stay hot and the number of LEVELS (= log2(n)) is the only variable.
// Same effort and methodology as Fenwick (FEN_ITERS / FEN_BATCH): a generous
// batch count so min-over-batches rejects ambient interference on the shallow,
// sub-4ns update line -- measurement QUALITY only, the frozen R^2 floor and the
// per-op slope bands are untouched. The two fast members measure identically.
const SEG_ITERS = 1000000;
const SEG_BATCH = 20;

// update: hammer an ABSOLUTE set at leaf n-1 -- the leaf write plus a full climb
// to the root, one write per level. Bounded values keep the sum fold finite.
// Return the MIN per-op time over SEG_BATCH batches.
function measureSegUpdate(n) {
    const st = new SegmentTree(n, 'sum');
    const rnd = mulberry32(0x5151 ^ n);
    for (let i = 0; i < n; i++) st.update(i, (rnd() * 65536) | 0);   // seed
    const idx = n - 1;                                              // full-height leaf
    for (let w = 0; w < SEG_ITERS; w++) st.update(idx, w & 0xffff); // warm
    let best = Infinity;
    for (let b = 0; b < SEG_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SEG_ITERS; i++) st.update(idx, i & 0xffff);
        const e = (nowNs() - t0) / SEG_ITERS;
        if (e < best) best = e;
    }
    return best;
}

// query: hammer the widest full-height window [1, n-2] -- the MAX decomposition,
// 2*(log2 n - 1) folds through the boundary spine (one node per boundary per
// level). Return the MIN per-op time over SEG_BATCH batches.
function measureSegQuery(n) {
    const st = new SegmentTree(n, 'sum');
    const rnd = mulberry32(0x7333 ^ n);
    for (let i = 0; i < n; i++) st.update(i, (rnd() * 65536) | 0);   // seed
    const lo = 1, hi = n - 2;
    let sink = 0;
    for (let w = 0; w < SEG_ITERS; w++) sink += st.query(lo, hi);   // warm
    let best = Infinity;
    for (let b = 0; b < SEG_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SEG_ITERS; i++) sink += st.query(lo, hi);
        const e = (nowNs() - t0) / SEG_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// update FOIL: an update that REBUILDS the whole 2n tree bottom-up = O(n) per
// update (the naive way to keep queries O(log n): rebuild on every write). Linear
// on the log2(n) axis, so a straight-line fit MISSES the floor. O(n^2) total.
function measureSegUpdateFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const leaf = new Float64Array(n);
    const t = new Float64Array(2 * n);
    const rnd = mulberry32(0x1a2b ^ n);
    for (let i = 0; i < n; i++) leaf[i] = (rnd() * 65536) | 0;
    { for (let i = 0; i < n; i++) t[n + i] = leaf[i]; for (let p = n - 1; p >= 1; p--) t[p] = t[p << 1] + t[(p << 1) + 1]; } // warm
    let elapsed = 0, count = 0, idx = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            leaf[idx] = it & 0xffff;
            for (let i = 0; i < n; i++) t[n + i] = leaf[i];
            for (let p = n - 1; p >= 1; p--) t[p] = t[p << 1] + t[(p << 1) + 1]; // O(n) rebuild
            idx++; if (idx >= n) idx = 0;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (t[1] < 0) throw new Error('unreachable'); // keep t live
    return elapsed / count;
}

// query FOIL: a naive linear scan-fold over [1, n-2] of a plain Float64Array =
// O(n) per query (the default before you know the segment-tree trick). Exponential
// on the log2(n) axis, so it misses the floor. O(n^2) total.
function measureSegQueryFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n; i++) a[i] = (rnd() * 65536) | 0;
    { let s = 0; for (let k = 1; k <= n - 2; k++) s += a[k]; if (s < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let s = 0;
            for (let k = 1; k <= n - 2; k++) s += a[k]; // O(n) scan-fold
            sink += s;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- SkipList measurement (get + set hot ops, their O(n) foils, MAX single-op) -
// Both ops are hammered like the array-embedded members, but over a spread of
// RANDOM positions (a skip list chases a random slot INDEX per level, so a single
// hot path would understate the pointer-chasing cost). The list is built OUTSIDE
// timing and held at steady size n; the timed window is the op only.
//   - get: a search for a random RESIDENT key (a full ~log2(n) descent), cycled
//     over 1024 random targets so many paths are averaged.
//   - set: the steady-state INSERT+DELETE churn -- insert a fresh key at a random
//     position then delete it, keeping size n. Both halves are the O(log n)
//     mutation descent, so the slope reflects the addressable-mutation pair (the
//     honest destructive-op analogue of BinaryHeap's drain); its foil is the
//     sorted-array insert, whose O(n) shift leaves the line.
const SL_ITERS = 200000;   // hammered ops per timed batch
const SL_BATCH = 25;       // min-over-batches (rejects ambient interference)
const SL_TARGETS = 1024;   // distinct random targets cycled per batch (pow2 mask)

// A module-level capture for the MAX single insert observed across the set sweep --
// the honesty hook the randomized member must not hide behind its mean.
let SKIPLIST_MAX_INSERT_NS = 0;

// get: hammer a search for random resident keys over a dense 0..n-1 list. Return
// the MIN per-op time over SL_BATCH batches.
function measureSkipGet(n) {
    const sl = new SkipList(n, (0x51ED ^ n) >>> 0);
    for (let i = 0; i < n; i++) sl.set(i, i);
    const tg = new Float64Array(SL_TARGETS);
    const rnd = mulberry32(0x33A5 ^ n);
    for (let i = 0; i < SL_TARGETS; i++) tg[i] = (rnd() * n) | 0;
    let sink = 0;
    for (let w = 0; w < SL_ITERS; w++) sink += sl.get(tg[w & (SL_TARGETS - 1)]); // warm
    let best = Infinity;
    for (let b = 0; b < SL_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SL_ITERS; i++) sink += sl.get(tg[i & (SL_TARGETS - 1)]);
        const e = (nowNs() - t0) / SL_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// set: hammer the steady-state INSERT+DELETE churn -- insert a fresh fractional key
// at a random position, then delete it, over a list held at size n. Return the MIN
// per-op time over SL_BATCH batches. Also samples the MAX single insert into the
// module capture -- the unlucky-tower tail an EXPECTED-O(log n) member must disclose.
function measureSkipSet(n) {
    const sl = new SkipList(n + 1, (0x71ED ^ n) >>> 0);
    for (let i = 0; i < n; i++) sl.set(i, i);                    // resident 0..n-1
    const pk = new Float64Array(SL_TARGETS);
    const rnd = mulberry32(0x99C3 ^ n);
    for (let i = 0; i < SL_TARGETS; i++) pk[i] = ((rnd() * n) | 0) + 0.5; // random fractional slot
    for (let w = 0; w < SL_ITERS; w++) { const k = pk[w & (SL_TARGETS - 1)]; sl.set(k, w); sl.delete(k); } // warm
    let best = Infinity;
    for (let b = 0; b < SL_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SL_ITERS; i++) { const k = pk[i & (SL_TARGETS - 1)]; sl.set(k, i); sl.delete(k); }
        const e = (nowNs() - t0) / SL_ITERS;
        if (e < best) best = e;
    }
    // MAX single insert -- sampled over a REALISTIC randomized BUILD trace (not the
    // hot fixed churn path): build a fresh list from n keys in RANDOM order, timing
    // EVERY individual insert, and keep the tallest. This is the genuine unlucky-seed
    // tail (a random tall tower on a fresh, cache-cold list), the honest worst single
    // op an EXPECTED-O(log n) member must disclose. It is a DISCLOSURE, not gated.
    sampleSkipMaxInsert(n);
    return best;
}

// Build a list of n keys in RANDOM insertion order, timing each insert, and fold the
// tallest into the module capture. The random order + fresh list make this the
// realistic unlucky-tower tail, distinct from the hot fixed-path average-line fit.
function sampleSkipMaxInsert(n) {
    const keys = new Float64Array(n);
    for (let i = 0; i < n; i++) keys[i] = i;
    const rnd = mulberry32(0xF00D ^ n);
    for (let i = n - 1; i > 0; i--) {                            // Fisher-Yates shuffle
        const j = (rnd() * (i + 1)) | 0;
        const t = keys[i]; keys[i] = keys[j]; keys[j] = t;
    }
    const sl = new SkipList(n, (0xC0DE ^ n) >>> 0);
    for (let i = 0; i < n; i++) {
        const t0 = nowNs();
        sl.set(keys[i], i);
        const e = nowNs() - t0;
        if (e > SKIPLIST_MAX_INSERT_NS) SKIPLIST_MAX_INSERT_NS = e;
    }
}

// get FOIL: a naive LINEAR SCAN for the max key over a plain Float64Array = O(n) per
// search (the default before you know the skip-list trick). Exponential on the
// log2(n) axis, so a straight-line fit MISSES the R^2 floor. O(n^2) total.
function measureSkipGetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    const target = n - 1;
    { let idx = -1; for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } } if (idx < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let idx = -1;
            for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
            sink += idx;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// set FOIL: sorted-array insert -- the O(n) default that keeps keys ordered by
// shifting on every insert. Search is O(log n) (a sorted array can bisect), but the
// INSERT shift is O(n), so on the log2(n) axis its per-op cost is exponential and a
// straight-line fit MISSES the floor. Reuses the same sortedArrayInsert BinaryHeap
// uses -- the honest ordered-insert foil a SkipList replaces. O(n^2) total.
function measureSkipSetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const arr = new Float64Array(n + 1);
    const src = new Float64Array(n);
    const rnd = mulberry32(0x9E37 ^ n);
    for (let i = 0; i < n; i++) src[i] = rnd();
    { let len = 0; for (let i = 0; i < n; i++) len = sortedArrayInsert(arr, len, src[i]); } // warm
    let elapsed = 0, count = 0;
    for (let r = 0; r < reps; r++) {
        let len = 0;
        const t0 = nowNs();
        for (let i = 0; i < n; i++) len = sortedArrayInsert(arr, len, src[i]);
        elapsed += nowNs() - t0;
        count += n;
    }
    return elapsed / count;
}

// --- Treap measurement (get hot op, its O(n) foil, MAX single insert) --------
// The tree is built OUTSIDE timing and held at steady size n; the timed window is the
// get descent only, hammered over 1024 random resident targets so many BST paths are
// averaged (a single hot path would understate the pointer-chasing cost). Same effort
// as SkipList.get (min-over-batches rejects ambient interference).
const TR_ITERS = 200000;   // hammered ops per timed batch
const TR_BATCH = 25;       // min-over-batches
const TR_TARGETS = 1024;   // distinct random targets cycled per batch (pow2 mask)

// A module-level capture for the MAX single insert observed across the get sweep build --
// the honesty hook the randomized member must not hide behind its mean.
let TREAP_MAX_INSERT_NS = 0;

// get: hammer a search for random resident keys over a dense 0..n-1 treap. Return the
// MIN per-op time over TR_BATCH batches. Also samples the MAX single insert (disclosure).
function measureTreapGet(n) {
    const tr = new Treap(n, (0x51ED ^ n) >>> 0);
    for (let i = 0; i < n; i++) tr.set(i, i);
    const tg = new Float64Array(TR_TARGETS);
    const rnd = mulberry32(0x33A5 ^ n);
    for (let i = 0; i < TR_TARGETS; i++) tg[i] = (rnd() * n) | 0;
    let sink = 0;
    for (let w = 0; w < TR_ITERS; w++) sink += tr.get(tg[w & (TR_TARGETS - 1)]); // warm
    let best = Infinity;
    for (let b = 0; b < TR_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < TR_ITERS; i++) sink += tr.get(tg[i & (TR_TARGETS - 1)]);
        const e = (nowNs() - t0) / TR_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    sampleTreapMaxInsert(n);
    return best;
}

// Build a treap of n keys in RANDOM insertion order, timing each insert, and fold the
// tallest rotation chain into the module capture -- the realistic unlucky-priority tail.
function sampleTreapMaxInsert(n) {
    const keys = new Float64Array(n);
    for (let i = 0; i < n; i++) keys[i] = i;
    const rnd = mulberry32(0xF00D ^ n);
    for (let i = n - 1; i > 0; i--) {                            // Fisher-Yates shuffle
        const j = (rnd() * (i + 1)) | 0;
        const t = keys[i]; keys[i] = keys[j]; keys[j] = t;
    }
    const tr = new Treap(n, (0xC0DE ^ n) >>> 0);
    for (let i = 0; i < n; i++) {
        const t0 = nowNs();
        tr.set(keys[i], i);
        const e = nowNs() - t0;
        if (e > TREAP_MAX_INSERT_NS) TREAP_MAX_INSERT_NS = e;
    }
}

// get FOIL: a naive LINEAR SCAN for the max key over a plain Float64Array = O(n) per
// search (the default before you know the balanced-BST trick). Exponential on the
// log2(n) axis, so a straight-line fit MISSES the R^2 floor. O(n^2) total.
function measureTreapGetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    const target = n - 1;
    { let idx = -1; for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } } if (idx < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let idx = -1;
            for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
            sink += idx;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- Scapegoat measurement (get hot op, its O(n) foil, amortized-insert trace) ---
// The tree is built OUTSIDE timing and held at steady size n; the timed window is the get
// descent only, hammered over 1024 random resident targets so many BST paths are averaged.
// Same effort as Treap.get (min-over-batches rejects ambient interference). Scapegoat has NO
// RNG, so its get line is a pure DETERMINISTIC worst-case O(log n) descent.
const SG_ITERS = 200000;   // hammered ops per timed batch
const SG_BATCH = 25;       // min-over-batches
const SG_TARGETS = 1024;   // distinct random targets cycled per batch (pow2 mask)
const SG_AMORT_BATCH = 8;  // min-over-batches for the amortized ascending-build trace

// get: hammer a search for random resident keys over a dense 0..n-1 tree. Return the MIN
// per-op time over SG_BATCH batches.
function measureScapegoatGet(n) {
    const sg = new Scapegoat(n);
    for (let i = 0; i < n; i++) sg.set(i, i);
    const tg = new Float64Array(SG_TARGETS);
    const rnd = mulberry32(0x33A5 ^ n);
    for (let i = 0; i < SG_TARGETS; i++) tg[i] = (rnd() * n) | 0;
    let sink = 0;
    for (let w = 0; w < SG_ITERS; w++) sink += sg.get(tg[w & (SG_TARGETS - 1)]); // warm
    let best = Infinity;
    for (let b = 0; b < SG_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SG_ITERS; i++) sink += sg.get(tg[i & (SG_TARGETS - 1)]);
        const e = (nowNs() - t0) / SG_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// get FOIL: a naive LINEAR SCAN for the max key over a plain Float64Array = O(n) per search
// (the default before you know the balanced-BST trick). Exponential on the log2(n) axis, so a
// straight-line fit MISSES the R^2 floor. O(n^2) total.
function measureScapegoatGetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    const target = n - 1;
    { let idx = -1; for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } } if (idx < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let idx = -1;
            for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
            sink += idx;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// amortized-insert trace: the cumulative ns/op of an ASCENDING build of n keys -- the REBUILD-
// HEAVY worst case (each rebuild absorbs the imbalance). Reuses ONE tree, clear()ing between
// batches (outside timing), min-over-batches. Returns the amortized per-insert ns. Fitting this
// across the sweep shows it tracks a LOG curve despite the rebuild spikes (the amortization
// theorem made visible); the O(n)-amortized chain a rebuild-less BST degenerates to would NOT.
function measureScapegoatAmortized(n) {
    const sg = new Scapegoat(n);
    for (let k = 0; k < n; k++) sg.set(k, k); sg.clear();     // warm
    let best = Infinity;
    for (let b = 0; b < SG_AMORT_BATCH; b++) {
        sg.clear();
        const t0 = nowNs();
        for (let k = 0; k < n; k++) sg.set(k, k);
        const e = (nowNs() - t0) / n;
        if (e < best) best = e;
    }
    return best;
}

// --- MinMaxHeap measurement (popMin hot op + its O(n) foil) ------------------
// The heap is built OUTSIDE timing (Floyd), then a FULL popMin drain is timed, accumulated
// across rebuilds until ~4e6 pops are timed (a stable mean, height ~ log2(n)). The rebuild
// is excluded from the timed window. Same discipline as BinaryHeap.measurePop -- popMin is
// the min-max heap's tallest honest walk. WORST-case member: NO max-single-op disclosure.
function measureMinMaxHeap(n) {
    const reps = Math.max(4, Math.ceil(4e6 / n));
    const ids = new Uint32Array(n);
    const keys = new Float64Array(n);
    const rnd = mulberry32(0x1234 ^ n);
    for (let i = 0; i < n; i++) { ids[i] = i & 0xffff; keys[i] = rnd(); }
    { const h = MinMaxHeap.build(ids, keys, n); while (h.size > 0) h.popMin(); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const h = MinMaxHeap.build(ids, keys, n);
        const t0 = nowNs();
        while (h.size > 0) sink += h.popMin();
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// The O(n) foil: a linear MIN-SCAN-AND-SPLICE extract-min over an unordered array (the
// naive way to serve a min without a heap: scan for the smallest, remove it by swapping in
// the tail). O(n) per extraction, O(n^2) total drain, so on the log2(n) axis its per-op cost
// is EXPONENTIAL and a straight-line fit MUST MISS the R^2 floor. Sweep stays small.
function measureMinMaxHeapFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const src = new Float64Array(n);
    const rnd = mulberry32(0x9E37 ^ n);
    for (let i = 0; i < n; i++) src[i] = rnd();
    const arr = new Float64Array(n);
    { arr.set(src); let len = n; while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; arr[mi] = arr[len - 1]; len--; } } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        arr.set(src); let len = n;
        const t0 = nowNs();
        while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; sink += arr[mi]; arr[mi] = arr[len - 1]; len--; }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- SplayTree measurement (get hot op, its O(n) foil, MAX single get) -------
// The tree is built OUTSIDE timing and held at steady size n; the timed window is the get
// splay only, hammered over a shuffled permutation of the n resident keys cycled by the
// power-of-two mask -- a UNIFORM-RANDOM working set of size n, so no key stays hot and the
// self-adjusting splay churns the full height each op (the amortized O(log n) signal). Same
// effort as Treap.get (min-over-batches rejects ambient interference).
const SP_ITERS = 200000;   // hammered ops per timed batch
const SP_BATCH = 25;       // min-over-batches

// A module-level capture for the MAX single get observed across the get sweep -- the
// honesty hook the AMORTIZED member must not hide behind its mean (a cold deep splay).
let SPLAYTREE_MAX_GET_NS = 0;

// get: hammer a splay-get over a shuffled permutation of the n resident keys. Return the
// MIN per-op time over SP_BATCH batches. Also samples the MAX single get (disclosure).
function measureSplayGet(n) {
    const sp = new SplayTree(n);
    for (let k = 0; k < n; k++) sp.set(k, k);
    const tg = new Float64Array(n);
    for (let i = 0; i < n; i++) tg[i] = i;
    const rnd = mulberry32(0x33A5 ^ n);
    for (let i = n - 1; i > 0; i--) {                            // Fisher-Yates shuffle
        const j = (rnd() * (i + 1)) | 0;
        const t = tg[i]; tg[i] = tg[j]; tg[j] = t;
    }
    const mask = n - 1;                                          // n is an exact power of two
    let sink = 0;
    for (let w = 0; w < SP_ITERS; w++) sink += sp.get(tg[w & mask]); // warm
    let best = Infinity;
    for (let b = 0; b < SP_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SP_ITERS; i++) sink += sp.get(tg[i & mask]);
        const e = (nowNs() - t0) / SP_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    sampleSplayMaxGet(n);
    return best;
}

// Build a splay tree of n keys, then time EVERY individual get over a shuffled access
// trace on a fresh (cache-cold) tree, keeping the tallest. The random order + fresh tree
// make this the realistic cold-deep-splay tail -- the honest worst single op an AMORTIZED
// member must disclose. It is a DISCLOSURE, not gated.
function sampleSplayMaxGet(n) {
    const sp = new SplayTree(n);
    for (let k = 0; k < n; k++) sp.set(k, k);
    const tg = new Float64Array(n);
    for (let i = 0; i < n; i++) tg[i] = i;
    const rnd = mulberry32(0xF00D ^ n);
    for (let i = n - 1; i > 0; i--) {
        const j = (rnd() * (i + 1)) | 0;
        const t = tg[i]; tg[i] = tg[j]; tg[j] = t;
    }
    let sink = 0;
    for (let i = 0; i < n; i++) {
        const t0 = nowNs();
        sink += sp.get(tg[i]);
        const e = nowNs() - t0;
        if (e > SPLAYTREE_MAX_GET_NS) SPLAYTREE_MAX_GET_NS = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
}

// get FOIL: a naive LINEAR SCAN for the max key over a plain Float64Array = O(n) per search
// (the default before you know the balanced/self-adjusting-BST trick). Exponential on the
// log2(n) axis, so a straight-line fit MISSES the R^2 floor. O(n^2) total.
function measureSplayGetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    const target = n - 1;
    { let idx = -1; for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } } if (idx < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let idx = -1;
            for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
            sink += idx;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- SortedArray measurement (get hot op + its O(n) linear-scan foil) --------
// The map is built OUTSIDE timing and held at steady size n; the timed window is the get
// binary-search only, hammered over 1024 random resident targets so many search paths are
// averaged. Same effort as Scapegoat/Treap/SplayTree.get (min-over-batches rejects ambient
// interference). SortedArray has NO RNG, so its get line is a pure DETERMINISTIC worst-case
// O(log n) lower-bound binary search over the contiguous sorted key column.
const SA_ITERS = 1000000;  // hammered ops per timed batch (high, to shrink the fast lane's per-point noise)
const SA_BATCH = 15;       // min-over-batches
const SA_TARGETS = 1024;   // distinct random targets cycled per batch (pow2 mask)
let SORTEDARRAY_MAX_INSERT_NS = 0; // the DISCLOSED (never gated) O(n) worst-case single insert

// The DISCLOSED max single insert: inserting the NEW smallest key into a large sorted map
// forces the whole tail to shift (the O(n) copyWithin). Timed as the min-over-batches of a
// front-insert-then-remove round (steady size) at a fixed large n. This is the "worst-case
// O(log n) reads, O(n) writes disclosed" honesty bar -- printed, NEVER gated.
function measureSortedArrayMaxInsert() {
    const n = 1 << 16; // 65536 -- a large steady map
    const sa = new SortedArray(n + 1);
    for (let i = 0; i < n; i++) sa.set(i + 1, i); // keys 1..n resident; slot 0 free for a front insert
    let best = Infinity;
    for (let b = 0; b < 200; b++) {
        const t0 = nowNs();
        sa.set(0, 0);       // NEW minimum -> full O(n) tail shift up
        const e = nowNs() - t0;
        if (e < best) best = e;
        sa.delete(0);       // restore steady size (also an O(n) shift down)
    }
    if (best < SORTEDARRAY_MAX_INSERT_NS || SORTEDARRAY_MAX_INSERT_NS === 0) SORTEDARRAY_MAX_INSERT_NS = best;
    return best;
}

// get: hammer a search for random resident keys over a dense 0..n-1 map. Return the MIN
// per-op time over SA_BATCH batches.
function measureSortedArrayGet(n) {
    const sa = new SortedArray(n);
    for (let i = 0; i < n; i++) sa.set(i, i);
    const tg = new Float64Array(SA_TARGETS);
    const rnd = mulberry32(0x5A17 ^ n);
    for (let i = 0; i < SA_TARGETS; i++) tg[i] = (rnd() * n) | 0;
    let sink = 0;
    for (let w = 0; w < SA_ITERS; w++) sink += sa.get(tg[w & (SA_TARGETS - 1)]); // warm
    let best = Infinity;
    for (let b = 0; b < SA_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < SA_ITERS; i++) sink += sa.get(tg[i & (SA_TARGETS - 1)]);
        const e = (nowNs() - t0) / SA_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// get FOIL: a naive LINEAR SCAN for a key over a plain Float64Array = O(n) per search (the
// default before you know the binary-search trick). Exponential on the log2(n) axis, so a
// straight-line fit MISSES the R^2 floor. O(n^2) total.
function measureSortedArrayGetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    const target = n - 1;
    { let idx = -1; for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } } if (idx < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let idx = -1;
            for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
            sink += idx;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- MergeSortTree measurement (countLE hot op + its O(n) linear-scan foil) ---
// The tree is built OUTSIDE timing and held immutable at size n; the timed window is the countLE
// descent only, over a WIDE index window [1, n-2] (a regular ~2*log2(n) canonical-node decomposition)
// with 1024 random value thresholds cycled so many search paths are averaged. Same min-over-batches
// discipline as SortedArray/SegmentTree.query. MergeSortTree has NO RNG on the hot path, so its
// countLE line is a pure DETERMINISTIC worst-case O(log^2 n) descent + per-node binary search.
const MST_ITERS = 60000;   // hammered ops per timed batch
const MST_BATCH = 10;      // min-over-batches
const MST_TARGETS = 1024;  // distinct random value thresholds cycled per batch (pow2 mask)

// countLE: fold the widest gated window [1, n-2] for random thresholds. Return the MIN per-op time.
function measureMstCountLE(n) {
    const rnd = mulberry32(0x1234 ^ n);
    const vals = new Float64Array(n);
    for (let i = 0; i < n; i++) vals[i] = (rnd() * 65536) | 0;
    const t = new MergeSortTree(vals);
    const xs = new Float64Array(MST_TARGETS);
    const rx = mulberry32(0x5A17 ^ n);
    for (let i = 0; i < MST_TARGETS; i++) xs[i] = (rx() * 65536) | 0;
    const lo = 1, hi = n - 2;
    let sink = 0;
    for (let w = 0; w < MST_ITERS; w++) sink += t.countLE(lo, hi, xs[w & (MST_TARGETS - 1)]); // warm
    let best = Infinity;
    for (let b = 0; b < MST_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < MST_ITERS; i++) sink += t.countLE(lo, hi, xs[i & (MST_TARGETS - 1)]);
        const e = (nowNs() - t0) / MST_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// countLE FOIL: a naive LINEAR SCAN counting values <= x over [1, n-2] of a plain Float64Array =
// O(n) per query (the default before you know the merge-sort-tree trick). Exponential on the
// (log2 n)^2 axis, so a straight-line fit MUST MISS the R^2 floor. O(n^2) total.
function measureMstCountLEFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n; i++) a[i] = (rnd() * 65536) | 0;
    const x = 32768;
    { let c = 0; for (let k = 1; k <= n - 2; k++) if (a[k] <= x) c++; if (c < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let c = 0;
            for (let k = 1; k <= n - 2; k++) if (a[k] <= x) c++; // O(n) scan-count
            sink += c;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- WaveletTree measurement (quantile hot op + its O(n log n) linear-kth foil) ---
// The matrix is built OUTSIDE timing and held immutable at size n over a ~n-distinct source (so sigma ~ n
// and the level count is floor(log2 n)); the timed window is the quantile descent only, over the WIDE
// index window [1, n-2] with 1024 random order-statistic ranks k cycled so many descent paths are
// averaged. Same min-over-batches discipline as SortedArray / MergeSortTree. WaveletTree has NO RNG on
// the hot path, so its quantile line is a pure DETERMINISTIC worst-case O(log sigma) succinct-rank
// descent (each level step is an O(1) _rank1, so it fits a SINGLE log, not the squared-log MST uses).
const WT_ITERS = 200000;   // hammered ops per timed batch
const WT_BATCH = 10;       // min-over-batches
const WT_TARGETS = 1024;   // distinct random ranks cycled per batch (pow2 mask)

// quantile: fold the widest gated window [1, n-2] for random order-statistic ranks. Return the MIN per-op.
function measureWaveletQuantile(n) {
    const rnd = mulberry32(0x1234 ^ n);
    const vals = new Float64Array(n);
    for (let i = 0; i < n; i++) vals[i] = (rnd() * n) | 0;   // ~n distinct -> sigma ~ n -> ~log2 n levels
    const t = new WaveletTree(vals);
    const lo = 1, hi = n - 2;
    const span = hi - lo + 1;                                 // window size (>= 1 for n >= 3)
    const ks = new Int32Array(WT_TARGETS);
    const rk = mulberry32(0x5A17 ^ n);
    for (let i = 0; i < WT_TARGETS; i++) ks[i] = (rk() * span) | 0;
    let sink = 0;
    for (let w = 0; w < WT_ITERS; w++) sink += t.quantile(lo, hi, ks[w & (WT_TARGETS - 1)]) | 0; // warm
    let best = Infinity;
    for (let b = 0; b < WT_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < WT_ITERS; i++) sink += t.quantile(lo, hi, ks[i & (WT_TARGETS - 1)]) | 0;
        const e = (nowNs() - t0) / WT_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// quantile FOIL: the naive default before you know the wavelet trick -- copy the index window into a
// scratch buffer, SORT it, and index the k-th. O(m log m) per query (m = window size ~ n), so on the
// log2(n) axis its per-op cost is super-linear and a straight-line fit MUST MISS the R^2 floor. O(n^2 log
// n) total, so the sweep stays small.
function measureWaveletQuantileFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n; i++) a[i] = (rnd() * n) | 0;
    const m = n - 2;                                          // window [1, n-2] size
    const scratch = new Float64Array(m);
    { for (let j = 0; j < m; j++) scratch[j] = a[1 + j]; scratch.sort(); if (scratch[0] < -1) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0, kk = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            for (let j = 0; j < m; j++) scratch[j] = a[1 + j];
            scratch.sort();                                  // O(m log m)
            sink += scratch[kk % m] | 0;
            kk++;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- CartesianTree measurement (rangeMinIndex hot op + its O(n) linear-scan foil) ---
// The tree is built OUTSIDE timing and held immutable at size n over a RANDOM source (so the tree is
// shallow, expected O(log n) height, and the LCA climb tracks log2 n); the timed window is the
// rangeMinIndex binary-lifting LCA only, over the WIDE index window [1, n-2] with 1024 random (lo, hi)
// pairs cycled so many ancestor paths are averaged. Same min-over-batches discipline as SortedArray /
// WaveletTree. CartesianTree has NO RNG on the hot path, so its rangeMinIndex line is a pure DETERMINISTIC
// worst-case O(log n) ancestor climb (each jump is an O(1) `_up` read on the DEFAULT single-log axis).
// T10 (1.4.1): raised the work per sample -- CT_ITERS 200k -> 1M and CT_BATCH 10 -> 20 (the
// SegmentTree.update hardening of 1.4.0) -- to pull the near-floor R^2 flake (0.9577 once in 9
// pre-1.4.1) off the floor by cutting per-point timing noise. The slope band is UNCHANGED (this
// adds measurement work only; it does not move the line). Paired with CT_FIT_RUNS 7 -> 9.
const CT_ITERS = 1000000;  // hammered ops per timed batch
const CT_BATCH = 20;       // min-over-batches
const CT_TARGETS = 1024;   // distinct random (lo, hi) pairs cycled per batch (pow2 mask)

// rangeMinIndex: fold the widest gated window [1, n-2] for random sub-ranges. Return the MIN per-op.
function measureCartesianRmq(n) {
    const rnd = mulberry32(0x1234 ^ n);
    const vals = new Float64Array(n);
    for (let i = 0; i < n; i++) vals[i] = (rnd() * n) | 0;
    const t = new CartesianTree(vals, 'min');
    const wlo = 1, whi = n - 2;
    const span = whi - wlo + 1;                               // window size (>= 1 for n >= 3)
    const los = new Int32Array(CT_TARGETS), his = new Int32Array(CT_TARGETS);
    const rk = mulberry32(0x5A17 ^ n);
    for (let i = 0; i < CT_TARGETS; i++) {
        let a = wlo + ((rk() * span) | 0), b = wlo + ((rk() * span) | 0);
        if (a > b) { const x = a; a = b; b = x; }
        los[i] = a; his[i] = b;
    }
    let sink = 0;
    for (let w = 0; w < CT_ITERS; w++) { const j = w & (CT_TARGETS - 1); sink += t.rangeMinIndex(los[j], his[j]) | 0; } // warm
    let best = Infinity;
    for (let b = 0; b < CT_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < CT_ITERS; i++) { const j = i & (CT_TARGETS - 1); sink += t.rangeMinIndex(los[j], his[j]) | 0; }
        const e = (nowNs() - t0) / CT_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// rangeMinIndex FOIL: the naive default before you know the Cartesian-tree / LCA trick -- scan the index
// window linearly for the extreme's position. O(m) per query (m = window size ~ n), so on the log2(n) axis
// its per-op cost is exponential and a straight-line fit MUST MISS the R^2 floor. O(n^2) total, so the
// sweep stays small.
function measureCartesianRmqFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n; i++) a[i] = (rnd() * n) | 0;
    const lo = 1, hi = n - 2;
    { let best = lo; for (let j = lo + 1; j <= hi; j++) if (a[j] < a[best]) best = j; if (best < -1) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let best = lo;
            for (let j = lo + 1; j <= hi; j++) if (a[j] < a[best]) best = j;   // O(m) linear scan
            sink += best | 0;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- LinkCutTree measurement (pathAggregate hot op, its O(depth) foil, MAX single fold) ---
// The forest is built OUTSIDE timing and held at steady size n as a balanced (each node linked to its halved
// index) tree, so the preferred-path splay tree height tracks log2 n; the timed window is the pathAggregate
// SPLAY only, hammered over a UNIFORM-RANDOM working set of size n -- a shuffled permutation of ALL n
// vertices, cycled by the power-of-two mask (n is an exact power of two) -- exactly SplayTree.get's
// discipline. This keeps NO vertex hot: every op accesses a DIFFERENT vertex, so the self-adjusting access
// re-prefers a fresh root-to-u path and churns the full ~log2 n height each op (the amortized O(log n)
// signal). The earlier 1024-fixed-target-in-fixed-order workload left those paths preferred + cache-resident
// after warmup, so the timed op was a warm cached re-access whose cost barely scaled with log2 n -- the fit
// sat off the line (R^2 ~ 0.72-0.93, slope flaky run-to-run). Same min-over-batches discipline as
// SplayTree.get.
const LCT_ITERS = 200000;   // hammered ops per timed batch
const LCT_BATCH = 25;       // min-over-batches

// A module-level capture for the MAX single pathAggregate observed across the sweep -- the honesty hook the
// AMORTIZED member must not hide behind its mean (a cold deep access).
let LINKCUTTREE_MAX_PATH_NS = 0;

// pathAggregate: hammer a root-to-u path fold over a shuffled permutation of the n resident vertices. Return
// the MIN per-op time over LCT_BATCH batches. Also samples the MAX single fold (disclosure).
function measureLctPathAgg(n) {
    const lct = new LinkCutTree(n, 'sum');
    for (let k = 0; k < n; k++) lct.setValue(k, (k * 2654435761) & (n - 1));
    for (let k = 1; k < n; k++) lct.link(k, k >> 1);
    const tg = new Int32Array(n);
    for (let i = 0; i < n; i++) tg[i] = i;
    const rnd = mulberry32(0x33A5 ^ n);
    for (let i = n - 1; i > 0; i--) {                            // Fisher-Yates shuffle
        const j = (rnd() * (i + 1)) | 0;
        const t = tg[i]; tg[i] = tg[j]; tg[j] = t;
    }
    const mask = n - 1;                                          // n is an exact power of two
    let sink = 0;
    for (let w = 0; w < LCT_ITERS; w++) sink += lct.pathAggregate(tg[w & mask]) | 0; // warm
    let best = Infinity;
    for (let b = 0; b < LCT_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < LCT_ITERS; i++) sink += lct.pathAggregate(tg[i & mask]) | 0;
        const e = (nowNs() - t0) / LCT_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    sampleLctMaxPath(n);
    return best;
}

// Build a fresh (cache-cold) balanced forest of n vertices, then time EVERY individual pathAggregate over a
// shuffled access trace, keeping the tallest. The random order + fresh forest make this the realistic cold-
// deep-access tail -- the honest worst single op an AMORTIZED member must disclose. DISCLOSURE, not gated.
function sampleLctMaxPath(n) {
    const lct = new LinkCutTree(n, 'sum');
    for (let k = 0; k < n; k++) lct.setValue(k, (k * 2654435761) & (n - 1));
    for (let k = 1; k < n; k++) lct.link(k, k >> 1);
    const tg = new Int32Array(n);
    for (let i = 0; i < n; i++) tg[i] = i;
    const rnd = mulberry32(0xF00D ^ n);
    for (let i = n - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; const t = tg[i]; tg[i] = tg[j]; tg[j] = t; }
    let sink = 0;
    for (let i = 0; i < n; i++) {
        const t0 = nowNs();
        sink += lct.pathAggregate(tg[i]) | 0;
        const e = nowNs() - t0;
        if (e > LINKCUTTREE_MAX_PATH_NS) LINKCUTTREE_MAX_PATH_NS = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
}

// pathAggregate FOIL: the naive default before you know the link-cut / preferred-path trick -- climb PARENT
// pointers from u to the root, folding each value. O(depth) per query, O(n) on a chain, so on the log2(n)
// axis its per-op cost is exponential and a straight-line fit MUST MISS the R^2 floor. O(n^2) total, so the
// sweep stays small. Uses a plain parent array over a chain (worst-case depth), the honest naive baseline.
function measureLctPathAggFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const parent = new Int32Array(n);
    const val = new Float64Array(n);
    for (let i = 0; i < n; i++) { parent[i] = i - 1; val[i] = (i * 2654435761) & (n - 1); } // chain: parent[0] = -1
    { let s = 0; for (let x = n - 1; x !== -1; x = parent[x]) s += val[x]; if (s < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let s = 0;
            for (let x = n - 1; x !== -1; x = parent[x]) s += val[x];   // O(depth) parent walk
            sink += s | 0;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- EulerTourTree measurement (subtreeAggregate hot op, its O(component) DFS foil, MAX single link/cut) ---
// The forest is built OUTSIDE timing: a RANDOM RECURSIVE TREE over n vertices (vertex i > 0 picks a
// uniform-random parent in [0, i)), each vertex seeded a bounded Smi value. The treap shape is then kept
// RANDOM by an interleaved cut + relink churn pass (cut each tree edge and relink it, which reroots +
// re-splits the tour so the treap re-randomizes). The timed window is subtreeAggregate only, hammered over
// a FIXED (v, p) edge set captured OUTSIDE timing -- the n-1 tree edges in a power-of-two-padded Int32Array,
// cycled by a mask -- min-over-batches (SplayTree.get's discipline). Every op reads a DIFFERENT edge so no
// tour segment stays hot. Seeded values are & 0xff and a subtree holds <= n vertices, so the fold stays a Smi
// (no HeapNumber boxed per op -- the D6 / S7 discipline).
const ETT_ITERS = 200000;   // hammered ops per timed batch
const ETT_BATCH = 25;       // min-over-batches

// Module-level captures for the MAX single link + cut observed across the sweep -- the honesty hook an
// EXPECTED member must not hide behind its mean (an unlucky-shape split/merge chain).
let EULERTOURTREE_MAX_LINK_NS = 0;
let EULERTOURTREE_MAX_CUT_NS = 0;

// Build a random recursive tree + churn it, returning { ett, vArr, pArr, mask }: vArr/pArr are the fixed
// (v, p) edge set padded to a power of two, mask = that length - 1. Alloc-free scratch is built OUTSIDE timing.
function buildEttRandomTree(n, seedBase) {
    const ett = new EulerTourTree(n, 'sum');
    const rng = mulberry32(seedBase ^ n);
    for (let k = 0; k < n; k++) ett.setValue(k, (rng() * 256) | 0);
    const par = new Int32Array(n);
    par[0] = -1;
    for (let i = 1; i < n; i++) { const p = (rng() * i) | 0; par[i] = p; ett.link(i, p); }
    // churn: cut + relink each edge once so the treap re-randomizes (shape stays random, tree unchanged).
    for (let i = 1; i < n; i++) { ett.cut(i, par[i]); ett.link(i, par[i]); }
    const m = n - 1;                                   // edge count
    let sz = 1; while (sz < m) sz *= 2;                // power-of-two pad for the cycle mask
    const vArr = new Int32Array(sz), pArr = new Int32Array(sz);
    // Fold the PARENT's side of each edge (subtreeAggregate(par[e], e)): over a random recursive tree a
    // child's subtree averages O(log n), so the parent's side is the big O(n) part. That keeps the O(component)
    // DFS foil genuinely super-logarithmic (it MUST miss the floor) while the treap still folds it in O(log n)
    // (the complement = two ranges). Both the lane and the foil fold the SAME (v, p) set -- a fair rival.
    for (let i = 0; i < sz; i++) { const e = 1 + (i % m); vArr[i] = par[e]; pArr[i] = e; }
    return { ett, vArr, pArr, mask: sz - 1 };
}

// subtreeAggregate: hammer v's-side folds over the fixed edge set. Return the MIN per-op time over
// ETT_BATCH batches. Also samples the MAX single link + cut (disclosure).
function measureEttSubtreeAgg(n) {
    const { ett, vArr, pArr, mask } = buildEttRandomTree(n, 0x5A17);
    let sink = 0;
    for (let w = 0; w < ETT_ITERS; w++) sink += ett.subtreeAggregate(vArr[w & mask], pArr[w & mask]) | 0; // warm
    let best = Infinity;
    for (let b = 0; b < ETT_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < ETT_ITERS; i++) sink += ett.subtreeAggregate(vArr[i & mask], pArr[i & mask]) | 0;
        const e = (nowNs() - t0) / ETT_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    sampleEttMaxLinkCut(n);
    return best;
}

// Build a fresh random recursive tree, then time EVERY individual link (during build) and cut (during a
// teardown pass), keeping the tallest of each. The random parent picks make this the realistic worst single
// op an EXPECTED member must disclose. DISCLOSURE, not gated.
function sampleEttMaxLinkCut(n) {
    const ett = new EulerTourTree(n, 'sum');
    const rng = mulberry32(0xF00D ^ n);
    for (let k = 0; k < n; k++) ett.setValue(k, (rng() * 256) | 0);
    const par = new Int32Array(n);
    par[0] = -1;
    for (let i = 1; i < n; i++) {
        const p = (rng() * i) | 0; par[i] = p;
        const t0 = nowNs();
        ett.link(i, p);
        const e = nowNs() - t0;
        if (e > EULERTOURTREE_MAX_LINK_NS) EULERTOURTREE_MAX_LINK_NS = e;
    }
    for (let i = n - 1; i >= 1; i--) {
        const t0 = nowNs();
        ett.cut(i, par[i]);
        const e = nowNs() - t0;
        if (e > EULERTOURTREE_MAX_CUT_NS) EULERTOURTREE_MAX_CUT_NS = e;
    }
}

// subtreeAggregate FOIL: the naive default before you know the Euler-tour trick -- a DFS over an adjacency
// list from v, NOT crossing to p, folding each vertex value. O(component) per query, O(n) on a large side, so
// on the log2(n) axis its per-op cost is exponential and a straight-line fit MUST MISS the R^2 floor. O(n^2)
// total, so the sweep stays small. A random recursive tree + an iterative stack (no recursion), the honest baseline.
function measureEttSubtreeAggFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    // adjacency as a flat CSR over the random recursive tree (each i>0 has an edge to a uniform parent).
    const par = new Int32Array(n);
    const val = new Float64Array(n);
    const rng = mulberry32(0x2468 ^ n);
    const deg = new Int32Array(n);
    par[0] = -1; val[0] = (rng() * 256) | 0;
    for (let i = 1; i < n; i++) { const p = (rng() * i) | 0; par[i] = p; val[i] = (rng() * 256) | 0; deg[i]++; deg[p]++; }
    const head = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) head[i + 1] = head[i] + deg[i];
    const adj = new Int32Array(head[n]);
    const cur = head.slice(0, n);
    for (let i = 1; i < n; i++) { const p = par[i]; adj[cur[i]++] = p; adj[cur[p]++] = i; }
    // the fixed edge set (par[v], v); fold the PARENT's (big, O(n)) side by an iterative DFS from par[v],
    // never crossing to v -- the same side the ETT lane folds, so the rival is fair.
    { let s = 0; for (let v = 1; v < n; v++) s += foilSubtreeSum(par[v], v, head, adj, val) | 0; if (s < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let v = 1; v < n; v++) sink += foilSubtreeSum(par[v], v, head, adj, val) | 0;
        elapsed += nowNs() - t0;
        count += n - 1;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// O(component) recursive-free subtree sum of v's side of edge (v, p) over the CSR adjacency. A fixed
// preallocated stack of (node, parent) pairs packed into one Int32Array keeps it allocation-free per call.
const FOIL_STACK = new Int32Array(1 << 17);   // (node, parent) pairs; sized for the small foil sweep (<= 3.2e4)
function foilSubtreeSum(v, p, head, adj, val) {
    let s = 0, top = 0;
    FOIL_STACK[top++] = v; FOIL_STACK[top++] = p;
    while (top > 0) {
        const par = FOIL_STACK[--top];
        const x = FOIL_STACK[--top];
        s += val[x];
        for (let e = head[x]; e < head[x + 1]; e++) {
            const y = adj[e];
            if (y !== par) { FOIL_STACK[top++] = y; FOIL_STACK[top++] = x; }
        }
    }
    return s;
}

// --- PersistentSegTree measurement (query hot op + its O(n) linear-scan foil) -
// The tree is built OUTSIDE timing: v0 plus PST_VERS path-copying updates so several versions
// coexist, then the timed window is the range query [1, n-2] over a RANDOM existing version
// (version does not change the O(log n) descent cost -- all versions share the tree height -- so
// cycling versions exercises the persistent DAG without tilting the shape). Same effort as
// SegmentTree.query, hammered over 1e6 iters min-over-batches. PersistentSegTree has NO RNG on the
// hot path, so its query line is a pure DETERMINISTIC worst-case O(log n) descent.
const PST_ITERS = 1000000;  // hammered ops per timed batch (high, to shrink per-point noise)
const PST_BATCH = 15;       // min-over-batches
const PST_TARGETS = 1024;   // distinct random versions cycled per batch (pow2 mask)
const PST_VERS = 16;        // versions coexisting in the timed tree

// query: fold the widest gated window [1, n-2] over a random existing version. Return the MIN
// per-op time over PST_BATCH batches.
function measurePstQuery(n) {
    const t = new PersistentSegTree(n, PST_VERS, 'sum');
    const seed = mulberry32(0x9E37 ^ n);
    let cur = 0;
    for (let v = 0; v < PST_VERS; v++) cur = t.update(cur, (seed() * n) | 0, (seed() * 65536) | 0);
    const versions = t.versions;
    const tv = new Int32Array(PST_TARGETS);
    const rnd = mulberry32(0x5A17 ^ n);
    for (let i = 0; i < PST_TARGETS; i++) tv[i] = (rnd() * versions) | 0;
    const lo = 1, hi = n - 2;
    let sink = 0;
    for (let w = 0; w < PST_ITERS; w++) sink += t.query(tv[w & (PST_TARGETS - 1)], lo, hi); // warm
    let best = Infinity;
    for (let b = 0; b < PST_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < PST_ITERS; i++) sink += t.query(tv[i & (PST_TARGETS - 1)], lo, hi);
        const e = (nowNs() - t0) / PST_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// query FOIL: a naive linear scan-fold over [1, n-2] of a plain Float64Array = O(n) per query (the
// default before you know the segment-tree trick). Exponential on the log2(n) axis, so a
// straight-line fit MUST MISS the R^2 floor. O(n^2) total. (Same foil SegmentTree.query uses.)
function measurePstQueryFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n; i++) a[i] = (rnd() * 65536) | 0;
    { let s = 0; for (let k = 1; k <= n - 2; k++) s += a[k]; if (s < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let s = 0;
            for (let k = 1; k <= n - 2; k++) s += a[k]; // O(n) scan-fold
            sink += s;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- BinomialHeap measurement (popMin hot op + its O(n) foil) ----------------
// The heap is built OUTSIDE timing (n pushes), then a FULL popMin drain is timed, accumulated
// across rebuilds until ~4e6 pops are timed (a stable mean, height ~ log2(n)). The rebuild is
// excluded from the timed window. Same discipline as BinaryHeap/MinMaxHeap -- popMin is the
// mergeable heap's tallest honest walk (unlink extreme root, reverse children, union, rescan).
// WORST-case member: NO max-single-op disclosure.
function measureBinomialHeap(n) {
    const reps = Math.max(4, Math.ceil(4e6 / n));
    const ids = new Uint32Array(n);
    const keys = new Float64Array(n);
    const rnd = mulberry32(0x1234 ^ n);
    for (let i = 0; i < n; i++) { ids[i] = i & 0xffff; keys[i] = rnd(); }
    { const h = new BinomialHeap(n, 'min'); for (let i = 0; i < n; i++) h.push(ids[i], keys[i]); while (h.size > 0) h.popMin(); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const h = new BinomialHeap(n, 'min');
        for (let i = 0; i < n; i++) h.push(ids[i], keys[i]);
        const t0 = nowNs();
        while (h.size > 0) sink += h.popMin();
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// The O(n) foil: a linear MIN-SCAN-AND-SPLICE extract-min over an unordered array (the naive
// way to serve a min without a heap: scan for the smallest, remove it by swapping in the tail).
// O(n) per extraction, O(n^2) total drain, so on the log2(n) axis its per-op cost is EXPONENTIAL
// and a straight-line fit MUST MISS the R^2 floor. Sweep stays small. (Same foil MinMaxHeap uses.)
function measureBinomialHeapFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const src = new Float64Array(n);
    const rnd = mulberry32(0x9E37 ^ n);
    for (let i = 0; i < n; i++) src[i] = rnd();
    const arr = new Float64Array(n);
    { arr.set(src); let len = n; while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; arr[mi] = arr[len - 1]; len--; } } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        arr.set(src); let len = n;
        const t0 = nowNs();
        while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; sink += arr[mi]; arr[mi] = arr[len - 1]; len--; }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- PairingHeap measurement (popMin hot op + its O(n) foil + MAX single popMin) ---
// The heap is built OUTSIDE timing (n pushes), then a FULL popMin drain is timed, accumulated
// across rebuilds until ~4e6 pops are timed (a stable mean, height ~ log2(n)). The rebuild is
// excluded from the timed window. Same discipline as BinomialHeap -- popMin is the pairing heap's
// tallest honest walk (unlink root, TWO-PASS combine the child list). AMORTIZED member: the MAX
// single popMin (a long two-pass fold) is DISCLOSED below, not gated.
let PAIRINGHEAP_MAX_POP_NS = 0;

function measurePairingHeap(n) {
    const reps = Math.max(4, Math.ceil(4e6 / n));
    const ids = new Uint32Array(n);
    const keys = new Float64Array(n);
    const rnd = mulberry32(0x1234 ^ n);
    for (let i = 0; i < n; i++) { ids[i] = i; keys[i] = rnd(); }
    { const h = new PairingHeap(n, 'min'); for (let i = 0; i < n; i++) h.push(ids[i], keys[i]); while (h.size > 0) h.popMin(); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const h = new PairingHeap(n, 'min');
        for (let i = 0; i < n; i++) h.push(ids[i], keys[i]);
        const t0 = nowNs();
        while (h.size > 0) sink += h.popMin();
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    samplePairingMaxPop(n);
    return elapsed / count;
}

// Build a pairing heap of n keys, then time EVERY individual popMin over a fresh drain, keeping
// the tallest. A pairing popMin is AMORTIZED O(log n): a single pop after many inserts can fold a
// long child list (an O(n) two-pass tail) even while the mean holds the fitted line. DISCLOSURE, not gated.
function samplePairingMaxPop(n) {
    const rnd = mulberry32(0xF00D ^ n);
    const h = new PairingHeap(n, 'min');
    for (let i = 0; i < n; i++) h.push(i, rnd());
    let sink = 0;
    while (h.size > 0) {
        const t0 = nowNs();
        sink += h.popMin();
        const e = nowNs() - t0;
        if (e > PAIRINGHEAP_MAX_POP_NS) PAIRINGHEAP_MAX_POP_NS = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
}

// The O(n) foil: a linear MIN-SCAN-AND-SPLICE extract-min over an unordered array (the naive way
// to serve a min without a heap). O(n) per extraction, O(n^2) total drain, so on the log2(n) axis
// its per-op cost is EXPONENTIAL and a straight-line fit MUST MISS the R^2 floor. (Same foil the
// other heap members use.) Sweep stays small.
function measurePairingHeapFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const src = new Float64Array(n);
    const rnd = mulberry32(0x9E37 ^ n);
    for (let i = 0; i < n; i++) src[i] = rnd();
    const arr = new Float64Array(n);
    { arr.set(src); let len = n; while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; arr[mi] = arr[len - 1]; len--; } } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        arr.set(src); let len = n;
        const t0 = nowNs();
        while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; sink += arr[mi]; arr[mi] = arr[len - 1]; len--; }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- FibonacciHeap measurement (popMin hot op + its O(n) foil + MAX single popMin / decreaseKey) ---
// The heap is built OUTSIDE timing (n pushes), then a FULL popMin drain is timed, accumulated across
// rebuilds until ~4e6 pops are timed (a stable mean, height ~ log2(n)). The rebuild is excluded from
// the timed window. Same discipline as PairingHeap -- popMin is the Fibonacci heap's tallest honest
// walk (splice children, consolidate the root list). AMORTIZED member: the MAX single popMin (a long
// consolidation) AND the MAX single decreaseKey (a long cascading cut) are DISCLOSED below, not gated.
let FIBONACCIHEAP_MAX_POP_NS = 0;
let FIBONACCIHEAP_MAX_DK_NS = 0;

function measureFibonacciHeap(n) {
    const reps = Math.max(4, Math.ceil(4e6 / n));
    const ids = new Uint32Array(n);
    const keys = new Float64Array(n);
    const rnd = mulberry32(0x1234 ^ n);
    for (let i = 0; i < n; i++) { ids[i] = i; keys[i] = rnd(); }
    { const h = new FibonacciHeap(n, 'min'); for (let i = 0; i < n; i++) h.push(ids[i], keys[i]); while (h.size > 0) h.popMin(); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const h = new FibonacciHeap(n, 'min');
        for (let i = 0; i < n; i++) h.push(ids[i], keys[i]);
        const t0 = nowNs();
        while (h.size > 0) sink += h.popMin();
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    sampleFibonacciMaxOps(n);
    return elapsed / count;
}

// Build a Fibonacci heap of n keys, then time EVERY individual popMin over a fresh drain, keeping the
// tallest. Then, on a fresh heap, drive a decreaseKey wave (cutting subtrees toward the min, forcing
// cascading cuts) and time EVERY individual decreaseKey, keeping the tallest. Both are AMORTIZED
// O(log n) / O(1): a single op can do an O(n) consolidation or an O(n) cascade even while the mean
// holds the fitted line. DISCLOSURE, not gated.
function sampleFibonacciMaxOps(n) {
    const rnd = mulberry32(0xF00D ^ n);
    const h = new FibonacciHeap(n, 'min');
    for (let i = 0; i < n; i++) h.push(i, rnd());
    let sink = 0;
    while (h.size > 0) {
        const t0 = nowNs();
        sink += h.popMin();
        const e = nowNs() - t0;
        if (e > FIBONACCIHEAP_MAX_POP_NS) FIBONACCIHEAP_MAX_POP_NS = e;
    }
    // decreaseKey wave: refill, pop a chunk to build depth via consolidation, then decrease scattered
    // ids toward the min so genuine cuts + cascades fire; time each decreaseKey.
    const h2 = new FibonacciHeap(n, 'min');
    for (let i = 0; i < n; i++) h2.push(i, rnd() * 1e6);
    const half = n >> 1;
    for (let i = 0; i < half; i++) h2.popMin(); // consolidate -> deep marked trees
    let dk = 0;
    for (let i = 0; i < n; i++) {
        if (!h2.has(i)) continue;
        const cur = h2.keyOf(i);
        const t0 = nowNs();
        h2.decreaseKey(i, cur - (1 + rnd() * 1000));
        const e = nowNs() - t0;
        if (e > FIBONACCIHEAP_MAX_DK_NS) FIBONACCIHEAP_MAX_DK_NS = e;
        dk++;
    }
    if (sink < 0 || dk < 0) throw new Error('unreachable'); // keep live
}

// The O(n) foil: a linear MIN-SCAN-AND-SPLICE extract-min over an unordered array (the naive way to
// serve a min without a heap). O(n) per extraction, O(n^2) total drain, so on the log2(n) axis its
// per-op cost is EXPONENTIAL and a straight-line fit MUST MISS the R^2 floor. (Same foil the other
// heap members use.) Sweep stays small.
function measureFibonacciHeapFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const src = new Float64Array(n);
    const rnd = mulberry32(0x9E37 ^ n);
    for (let i = 0; i < n; i++) src[i] = rnd();
    const arr = new Float64Array(n);
    { arr.set(src); let len = n; while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; arr[mi] = arr[len - 1]; len--; } } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        arr.set(src); let len = n;
        const t0 = nowNs();
        while (len > 0) { let mi = 0; for (let j = 1; j < len; j++) if (arr[j] < arr[mi]) mi = j; sink += arr[mi]; arr[mi] = arr[len - 1]; len--; }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- Fenwick2D measurement (both hot ops + their O(n^2) foils) ---------------
// Same discipline as Fenwick / SegmentTree: the tree is built OUTSIDE timing, and each op is
// hammered on ONE fixed FULL-HEIGHT coordinate so the touched cells stay hot and the number of
// (log n)^2 level PAIRS is the only variable. A 2D op is ~log^2 heavier per call than a 1D one,
// so a smaller iter budget keeps the min-over-batches fit reliable -- measurement QUALITY only,
// the frozen R^2 floor and per-op slope bands are untouched.
const F2D_ITERS = 250000;  // hammered ops per timed batch (raised: force the top JIT tier every run)
const F2D_BATCH = 20;      // min-over-batches (rejects ambient interference)
const F2D_WARM_PASSES = 4; // multiple warm passes so the run always measures in the same (top) tier

// update: climb BOTH dims from a full-height (idx, idx) start (idx = 2^(m-1), an ODD internal
// coord), touching the high spread cells -- ~(m-1)^2 `_t` touches, one per level pair, all hot.
// Return the MIN per-op time over F2D_BATCH batches.
function measureF2DUpdate(n) {
    const f = new Fenwick2D(n, n);
    const rnd = mulberry32(0x5151 ^ n);
    for (let i = 0; i < n; i++) f.update(i, (n - 1 - i), rnd() & 0xff); // seed the anti-diagonal
    const idx = 2 ** (Math.floor(Math.log2(n)) - 1);                    // full-height climb start
    // Multi-pass warm-up: enough invocations that V8 reaches its TOP tier BEFORE the first timed
    // batch on every run, so the slope is unimodal (the bimodality was a run landing in a lower tier).
    for (let p = 0; p < F2D_WARM_PASSES; p++) {
        for (let w = 0; w < F2D_ITERS; w++) f.update(idx, idx, (w & 1) ? 1 : -1);
    }
    let best = Infinity;
    for (let b = 0; b < F2D_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < F2D_ITERS; i++) f.update(idx, idx, (i & 1) ? 1 : -1);
        const e = (nowNs() - t0) / F2D_ITERS;
        if (e < best) best = e;
    }
    return best;
}

// rectSum: hammer the full-grid-anchored query rectSum(0, 0, hi, hi) with hi = 2^m - 2 (the all-
// ones full-height descent). With r1 = c1 = 0 the three inclusion-exclusion terms with a `-1`
// index collapse to 0, so this is ONE full-height double descent -- m*m `_t` reads, all hot.
// Return the MIN per-op time over F2D_BATCH batches.
function measureF2DRectSum(n) {
    const f = new Fenwick2D(n, n);
    const rnd = mulberry32(0x7333 ^ n);
    for (let i = 0; i < n; i++) f.update(i, (n - 1 - i), rnd() & 0xff); // seed the anti-diagonal
    const hi = (2 ** Math.floor(Math.log2(n))) - 2;                     // full-height descent
    let sink = 0;
    for (let w = 0; w < F2D_ITERS; w++) sink += f.rectSum(0, 0, hi, hi); // warm
    let best = Infinity;
    for (let b = 0; b < F2D_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < F2D_ITERS; i++) sink += f.rectSum(0, 0, hi, hi);
        const e = (nowNs() - t0) / F2D_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// update FOIL: an update that REBUILDS the whole 2D prefix-sum array = O(n^2) per update (the
// naive way to keep rectangle queries O(1): rebuild on every write). On the (log2 n)^2 axis its
// per-op cost is exponential, so a straight-line fit MISSES the R^2 floor. Sweep stays small.
function measureF2DUpdateFoil(n) {
    const reps = Math.max(3, Math.ceil(2e7 / (n * n)));
    const w = n + 1;
    const a = new Float64Array(n * n);
    const pre = new Float64Array(w * w);
    const rnd = mulberry32(0x1a2b ^ n);
    for (let i = 0; i < n * n; i++) a[i] = rnd() & 0xff;
    const rebuild = () => {
        for (let r = 1; r <= n; r++) {
            const rb = r * w, pb = (r - 1) * w, ab = (r - 1) * n;
            for (let c = 1; c <= n; c++) {
                pre[rb + c] = a[ab + (c - 1)] + pre[pb + c] + pre[rb + c - 1] - pre[pb + c - 1];
            }
        }
    };
    rebuild(); // warm
    // Each op is one O(n^2) full rebuild; measure `reps` single ops (total work ~2e7).
    let elapsed = 0, idx = 0;
    for (let rp = 0; rp < reps; rp++) {
        const t0 = nowNs();
        a[idx] += 1.0; rebuild();
        elapsed += nowNs() - t0;
        idx++; if (idx >= n * n) idx = 0;
    }
    if (pre[0] === Infinity) throw new Error('unreachable'); // keep pre live
    return elapsed / reps;
}

// rectSum FOIL: a naive full-rectangle scan-sum over a plain array = O(n^2) per query (the default
// before the 2D BIT trick). Exponential on the (log2 n)^2 axis, so it misses the floor. Small sweep.
function measureF2DRectSumFoil(n) {
    const reps = Math.max(3, Math.ceil(2e7 / (n * n)));
    const a = new Float64Array(n * n);
    const rnd = mulberry32(0x2c3d ^ n);
    for (let i = 0; i < n * n; i++) a[i] = rnd() & 0xff;
    const scan = () => { let s = 0; for (let k = 0; k < n * n; k++) s += a[k]; return s; };
    { const s = scan(); if (s < 0) throw new Error('unreachable'); } // warm
    // Each op is one O(n^2) full-rectangle scan; measure `reps` single ops (total work ~2e7).
    let elapsed = 0, sink = 0;
    for (let rp = 0; rp < reps; rp++) {
        const t0 = nowNs();
        sink += scan();
        elapsed += nowNs() - t0;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / reps;
}

// --- SegmentTree2D measurement (both hot ops + their O(n^2) foils) -----------
// Same discipline as Fenwick2D: the tree is built OUTSIDE timing, and each op is hammered on ONE
// fixed FULL-HEIGHT coordinate / rectangle so the touched cells stay hot and the number of
// (log n)^2 node PAIRS is the only variable. Measurement QUALITY only -- the frozen R^2 floor and
// per-op slope bands are untouched.
const S2D_ITERS = 100000;  // hammered ops per timed batch
const S2D_BATCH = 20;      // min-over-batches (rejects ambient interference)

// update: set an ABSOLUTE bounded value at a full-height (idx, idx) coord (idx = 2^(m-1)),
// climbing the leaf row's col-tree then the whole row-tree -- ~(log n)^2 `_t` touches, all hot.
// Return the MIN per-op time over S2D_BATCH batches.
function measureS2DUpdate(n) {
    const st = new SegmentTree2D(n, n, 'sum');
    const rnd = mulberry32(0x5959 ^ n);
    for (let i = 0; i < n; i++) st.update(i, (n - 1 - i), rnd() & 0xff); // seed the anti-diagonal
    const idx = 2 ** (Math.floor(Math.log2(n)) - 1);                     // full-height climb start
    for (let w = 0; w < S2D_ITERS; w++) st.update(idx, idx, (w & 1) ? 1 : -1); // warm
    let best = Infinity;
    for (let b = 0; b < S2D_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < S2D_ITERS; i++) st.update(idx, idx, (i & 1) ? 1 : -1);
        const e = (nowNs() - t0) / S2D_ITERS;
        if (e < best) best = e;
    }
    return best;
}

// query: hammer the full-grid-anchored fold query(0, 0, hi, hi) with hi = 2^m - 2 (a full-height
// double descent in both dims) -- ~(log n)^2 `_t` reads, all hot. MIN over S2D_BATCH batches.
function measureS2DQuery(n) {
    const st = new SegmentTree2D(n, n, 'sum');
    const rnd = mulberry32(0x7a7a ^ n);
    for (let i = 0; i < n; i++) st.update(i, (n - 1 - i), rnd() & 0xff); // seed the anti-diagonal
    const hi = (2 ** Math.floor(Math.log2(n))) - 2;                      // full-height descent
    let sink = 0;
    for (let w = 0; w < S2D_ITERS; w++) sink += st.query(0, 0, hi, hi);  // warm
    let best = Infinity;
    for (let b = 0; b < S2D_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < S2D_ITERS; i++) sink += st.query(0, 0, hi, hi);
        const e = (nowNs() - t0) / S2D_ITERS;
        if (e < best) best = e;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return best;
}

// update FOIL: an update that REBUILDS a full 2D prefix-sum array = O(n^2) per update (the naive
// way to keep rectangle queries O(1): rebuild on every write). Exponential on the (log2 n)^2 axis,
// so a straight-line fit MISSES the R^2 floor. Sweep stays small.
function measureS2DUpdateFoil(n) {
    const reps = Math.max(3, Math.ceil(2e7 / (n * n)));
    const w = n + 1;
    const a = new Float64Array(n * n);
    const pre = new Float64Array(w * w);
    const rnd = mulberry32(0x3b4c ^ n);
    for (let i = 0; i < n * n; i++) a[i] = rnd() & 0xff;
    const rebuild = () => {
        for (let r = 1; r <= n; r++) {
            const rb = r * w, pb = (r - 1) * w, ab = (r - 1) * n;
            for (let c = 1; c <= n; c++) {
                pre[rb + c] = a[ab + (c - 1)] + pre[pb + c] + pre[rb + c - 1] - pre[pb + c - 1];
            }
        }
    };
    rebuild(); // warm
    let elapsed = 0, idx = 0;
    for (let rp = 0; rp < reps; rp++) {
        const t0 = nowNs();
        a[idx] += 1.0; rebuild();
        elapsed += nowNs() - t0;
        idx++; if (idx >= n * n) idx = 0;
    }
    if (pre[0] === Infinity) throw new Error('unreachable'); // keep pre live
    return elapsed / reps;
}

// query FOIL: a naive full-rectangle scan-fold over a plain array = O(n^2) per query (the default
// before the 2D segment-tree trick). Exponential on the (log2 n)^2 axis, so it misses the floor.
function measureS2DQueryFoil(n) {
    const reps = Math.max(3, Math.ceil(2e7 / (n * n)));
    const a = new Float64Array(n * n);
    const rnd = mulberry32(0x4d5e ^ n);
    for (let i = 0; i < n * n; i++) a[i] = rnd() & 0xff;
    const scan = () => { let s = 0; for (let k = 0; k < n * n; k++) s += a[k]; return s; };
    { const s = scan(); if (s < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, sink = 0;
    for (let rp = 0; rp < reps; rp++) {
        const t0 = nowNs();
        sink += scan();
        elapsed += nowNs() - t0;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / reps;
}

// --- BPlusTree measurement (get hot op + its O(n) linear-scan foil) ----------
// The tree is built OUTSIDE timing and held at size n = its capacity; the timed window is the get descent
// only. FILL: the keys 0..n-1 in a seeded random order. A rising fill would pack every leaf to 16 entries
// (the append rule of the class) and measure the densest tree instead of a usual one. LOOKUPS: each asks for
// a key drawn at random from ALL n resident keys. The list of draws is longer than a batch, so the order does
// not repeat inside a batch. One shuffled order of the n keys, gone through again and again, would be wrong
// here: a small tree's order would repeat thousands of times per batch, and its lookups would read too cheap.
// A small fixed target set can stay in the CPU cache at large n and hide what a lookup costs there. The draws
// have their own seed, so that they do not come from the numbers that shuffled the fill.
const BP_ITERS = 200000;   // hammered ops per timed batch
const BP_BATCH = 100;      // min-over-batches (rejects ambient interference)
const BP_LOOKS = 262144;   // length of the lookup list: a power of two above BP_ITERS, so no batch wraps around
export const BP_FILL_SEED = 0xB1F1;   // ^ n
const BP_LOOK_SEED = 0x33A5;          // ^ n

// The keys 0..n-1 in a seeded random order (Fisher-Yates).
function shuffledKeys(n, seed) {
    const ks = new Float64Array(n);
    for (let i = 0; i < n; i++) ks[i] = i;
    const rnd = mulberry32(seed);
    for (let i = n - 1; i > 0; i--) {
        const j = (rnd() * (i + 1)) | 0;
        const t = ks[i]; ks[i] = ks[j]; ks[j] = t;
    }
    return ks;
}

// The lookup list: BP_LOOKS keys, each drawn at random from the n resident keys 0..n-1.
function drawnKeys(n, seed) {
    const ks = new Float64Array(BP_LOOKS);
    const rnd = mulberry32(seed);
    for (let i = 0; i < BP_LOOKS; i++) ks[i] = (rnd() * n) | 0;
    return ks;
}

// The lane's tree. Exported for the count test (test/TreeCalib.test.mjs), which must count on the trees
// this lane times, never on look-alikes. The value is the low 6 bits of the key, not the key: the kernel adds
// up what get returns, and 101 passes of 200,000 values, each 63 at most, stay under 2^31. Past 2^31 every
// lookup would also allocate a boxed number for the sum.
export function filledBPlusTree(n, seed) {
    const bt = new BPlusTree(n);
    const ks = shuffledKeys(n, seed);
    for (let i = 0; i < n; i++) bt.set(ks[i], ks[i] & 63);
    return bt;
}

// get: hammer a search over keys drawn at random from the n resident keys. Return the MIN per-op time over
// BP_BATCH batches.
export function measureBPlusTreeGet(n) {
    const bt = filledBPlusTree(n, BP_FILL_SEED ^ n);
    const tg = drawnKeys(n, BP_LOOK_SEED ^ n);
    const mask = BP_LOOKS - 1;                                   // BP_LOOKS is a power of two
    let sink = 0;
    for (let w = 0; w < BP_ITERS; w++) sink += bt.get(tg[w & mask]); // warm
    let best = Infinity;
    for (let b = 0; b < BP_BATCH; b++) {
        const t0 = nowNs();
        for (let i = 0; i < BP_ITERS; i++) sink += bt.get(tg[i & mask]);
        const e = (nowNs() - t0) / BP_ITERS;
        if (e < best) best = e;
    }
    if (!(sink >= 0)) throw new Error('unreachable'); // keep sink live; a missed key would make it NaN
    return best;
}

// get FOIL: a naive LINEAR SCAN for the max key over a plain Float64Array = O(n) per search
// (the default before you know the search-tree trick). Exponential on the log2(n) axis, so a
// straight-line fit MISSES the R^2 floor. O(n^2) total.
export function measureBPlusTreeGetFoil(n) {
    const reps = Math.max(3, Math.ceil(2e8 / (n * n)));
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    const target = n - 1;
    { let idx = -1; for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
        if (idx < 0) throw new Error('unreachable'); } // warm
    let elapsed = 0, count = 0, sink = 0;
    for (let r = 0; r < reps; r++) {
        const t0 = nowNs();
        for (let it = 0; it < n; it++) {
            let idx = -1;
            for (let j = 0; j < n; j++) { if (a[j] === target) { idx = j; break; } }
            sink += idx;
        }
        elapsed += nowNs() - t0;
        count += n;
    }
    if (sink < 0) throw new Error('unreachable'); // keep sink live
    return elapsed / count;
}

// --- the member registry ----------------------------------------------------
// Each member session appends { name, op, sweep, foilSweep, r2Floor, slopeLo,
// slopeHi, run(n), foil(n) } here.
//
// EXPORTED (additive, no behavior change): the repo-only benchmark suite
// (benchmark/Dimensions.mjs, its D1 dimension) DELEGATES to this frozen registry
// -- the same kernels, sweeps and per-op slope bands the witness gate uses -- so
// the benchmark never re-implements the fit or the measurement. This export is
// the ONLY coupling; main() below is unchanged and still runs the identical gate.
export const MEMBERS = [
    {
        name: 'BinaryHeap',
        op: 'pop',
        sweep: POP_SWEEP,
        foilSweep: FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,
        slopeLo: BINARYHEAP_SLOPE_LO,
        slopeHi: BINARYHEAP_SLOPE_HI,
        run: measurePop,
        foil: measureFoil,
        foilName: 'sorted-array insert (O(n) shift)',
    },
    {
        name: 'Fenwick',
        op: 'update',
        sweep: FEN_SWEEP,
        foilSweep: FEN_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-08)
        slopeLo: FENWICK_UPDATE_SLOPE_LO,      // own band
        slopeHi: FENWICK_UPDATE_SLOPE_HI,
        run: measureUpdate,
        foil: measureUpdateFoil,
        foilName: 'prefix-array rebuild (O(n) per update)',
    },
    {
        name: 'Fenwick',
        op: 'prefix',
        sweep: FEN_SWEEP,
        foilSweep: FEN_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-08)
        slopeLo: FENWICK_PREFIX_SLOPE_LO,      // own band
        slopeHi: FENWICK_PREFIX_SLOPE_HI,
        run: measurePrefix,
        foil: measurePrefixFoil,
        foilName: 'naive re-sum (O(n) per query)',
        fitRuns: FEN_FIT_RUNS,   // fast high-to-low prefix is noise-limited near the floor -> median-of-fits
    },
    {
        name: 'SegmentTree',
        op: 'update',
        sweep: SEG_UPDATE_SWEEP,               // wider window: see SEG_UPDATE_SWEEP
        foilSweep: SEG_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-05 inherits D-08)
        slopeLo: SEGTREE_UPDATE_SLOPE_LO,      // own band
        slopeHi: SEGTREE_UPDATE_SLOPE_HI,
        run: measureSegUpdate,
        foil: measureSegUpdateFoil,
        foilName: 'whole-tree rebuild (O(n) per update)',
        // MEDIAN-OF-FITS (measurement-quality, scoped to this lane): a fast cache-resident
        // point-update whose single-fit R^2 sits at the 0.958 floor and flips OFF-LINE in a
        // minority of quiescent runs; the median clears it. Floor + band unchanged. See SEG_FIT_RUNS.
        fitRuns: SEG_FIT_RUNS,
    },
    {
        name: 'SegmentTree',
        op: 'query',
        sweep: SEG_SWEEP,
        foilSweep: SEG_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-05 inherits D-08)
        slopeLo: SEGTREE_QUERY_SLOPE_LO,       // own band
        slopeHi: SEGTREE_QUERY_SLOPE_HI,
        run: measureSegQuery,
        foil: measureSegQueryFoil,
        foilName: 'scan-fold (O(n) per query)',
    },
    {
        name: 'SkipList',
        op: 'get',
        sweep: SL_GET_SWEEP,
        foilSweep: SL_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-06 inherits D-08)
        slopeLo: SKIPLIST_GET_SLOPE_LO,        // own band
        slopeHi: SKIPLIST_GET_SLOPE_HI,
        run: measureSkipGet,
        foil: measureSkipGetFoil,
        foilName: 'linear scan (O(n) per search)',
    },
    {
        name: 'SkipList',
        op: 'set',
        sweep: SL_SET_SWEEP,
        foilSweep: SL_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-06 inherits D-08)
        slopeLo: SKIPLIST_SET_SLOPE_LO,        // own band
        slopeHi: SKIPLIST_SET_SLOPE_HI,
        run: measureSkipSet,
        foil: measureSkipSetFoil,
        foilName: 'sorted-array insert (O(n) shift)',
    },
    {
        name: 'Treap',
        op: 'get',
        sweep: TR_GET_SWEEP,
        foilSweep: TR_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (D-07 inherits D-08)
        slopeLo: TREAP_GET_SLOPE_LO,           // own band
        slopeHi: TREAP_GET_SLOPE_HI,
        run: measureTreapGet,
        foil: measureTreapGetFoil,
        foilName: 'linear scan (O(n) per search)',
    },
    {
        name: 'Scapegoat',
        op: 'get',
        sweep: SG_GET_SWEEP,
        foilSweep: SG_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0008 inherits D-08)
        slopeLo: SCAPEGOAT_GET_SLOPE_LO,       // own band
        slopeHi: SCAPEGOAT_GET_SLOPE_HI,
        run: measureScapegoatGet,
        foil: measureScapegoatGetFoil,
        foilName: 'linear scan (O(n) per search)',
    },
    {
        name: 'MinMaxHeap',
        op: 'popMin',
        sweep: MMH_POP_SWEEP,
        foilSweep: MMH_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0009 inherits D-08)
        slopeLo: MINMAXHEAP_POPMIN_SLOPE_LO,   // own band
        slopeHi: MINMAXHEAP_POPMIN_SLOPE_HI,
        run: measureMinMaxHeap,
        foil: measureMinMaxHeapFoil,
        foilName: 'linear min-scan-and-splice (O(n) per extract-min)',
    },
    {
        name: 'SplayTree',
        op: 'get',
        sweep: SP_GET_SWEEP,
        foilSweep: SP_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0010 inherits D-08)
        slopeLo: SPLAYTREE_GET_SLOPE_LO,       // own band
        slopeHi: SPLAYTREE_GET_SLOPE_HI,
        run: measureSplayGet,
        foil: measureSplayGetFoil,
        foilName: 'linear scan (O(n) per search)',
    },
    {
        name: 'BinomialHeap',
        op: 'popMin',
        sweep: BINH_POP_SWEEP,
        foilSweep: BINH_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,              // shared floor (0011 inherits D-08)
        slopeLo: BINOMIALHEAP_POPMIN_SLOPE_LO,     // own band
        slopeHi: BINOMIALHEAP_POPMIN_SLOPE_HI,
        run: measureBinomialHeap,
        foil: measureBinomialHeapFoil,
        foilName: 'linear min-scan-and-splice (O(n) per extract-min)',
    },
    {
        name: 'PairingHeap',
        op: 'popMin',
        sweep: PH_POP_SWEEP,
        foilSweep: PH_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,              // shared floor (0012 inherits D-08)
        slopeLo: PAIRINGHEAP_POPMIN_SLOPE_LO,      // own band
        slopeHi: PAIRINGHEAP_POPMIN_SLOPE_HI,
        run: measurePairingHeap,
        foil: measurePairingHeapFoil,
        foilName: 'linear min-scan-and-splice (O(n) per extract-min)',
        // MEDIAN-OF-FITS (D-PH2, measurement-quality only): a pairing-heap full-drain average
        // has genuine run-to-run SHAPE variance (the two-pass amortization tilts the whole 7-point
        // set occasionally), so a SINGLE fit's R^2 dips below the 0.958 floor in a minority of runs
        // even though the slope stays solidly in-band. Gating on the MEDIAN of PH_FIT_RUNS
        // independent sweep-fits (the fit whose R^2 is the median -- rejecting the occasional tilted
        // sweep on BOTH ends) makes the R^2 RELIABLY clear the floor. This is the same robust-
        // estimator discipline the fast members use (min-over-batches); it raises measurement
        // QUALITY only and does NOT touch the frozen 0.958 floor or the slope band. A genuine O(n)
        // regression fails EVERY fit, so no teeth are lost. Scoped to this lane (fitRuns).
        fitRuns: PH_FIT_RUNS,
    },
    {
        name: 'FibonacciHeap',
        op: 'popMin',
        sweep: FH_POP_SWEEP,
        foilSweep: FH_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,               // shared floor (0013 inherits D-08)
        slopeLo: FIBONACCIHEAP_POPMIN_SLOPE_LO,     // own band
        slopeHi: FIBONACCIHEAP_POPMIN_SLOPE_HI,
        run: measureFibonacciHeap,
        foil: measureFibonacciHeapFoil,
        foilName: 'linear min-scan-and-splice (O(n) per extract-min)',
        // MEDIAN-OF-FITS (D-FH5, measurement-quality only): a Fibonacci-heap full-drain average has
        // even MORE run-to-run SHAPE variance than the pairing two-pass (the lazy forest is only
        // consolidated on demand, so the per-drain work distribution swings hard), so a SINGLE fit's
        // R^2 dips below the 0.958 floor in a sizeable minority of runs even though the slope stays
        // in-band. Gating on the MEDIAN of FH_FIT_RUNS independent sweep-fits makes the R^2 RELIABLY
        // clear the floor. Same robust-estimator discipline as PairingHeap; raises QUALITY only and
        // does NOT touch the frozen floor or the band. A genuine O(n) shape fails every fit, so no
        // teeth are lost. Scoped to this lane (fitRuns). The honest single-fit-vs-median R^2 spread
        // is recorded in decisions/0013-fibonacciheap.md -- no "every run >= floor" claim is made.
        fitRuns: FH_FIT_RUNS,
    },
    {
        name: 'Fenwick2D',
        op: 'update',
        sweep: F2D_SWEEP,
        foilSweep: F2D_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0014 inherits D-08)
        slopeLo: F2D_UPDATE_SLOPE_LO,          // own band on the (log2 n)^2 axis
        slopeHi: F2D_UPDATE_SLOPE_HI,
        run: measureF2DUpdate,
        foil: measureF2DUpdateFoil,
        foilName: '2D prefix-array rebuild (O(n^2) per update)',
        xOf: (x) => Math.log2(x) ** 2,         // the SQUARED-log axis (the family's first)
        unit: 'ns/level^2',
        // MEDIAN-OF-FITS (0014, measurement-quality only): the 2D full-height climb's fast low-side
        // points give the sweep genuine run-to-run SHAPE variance, so a single fit's R^2 dips below
        // 0.958 in a minority of runs (measured min 0.9392/15) while the slope stays in-band. Gating
        // on the MEDIAN of F2D_FIT_RUNS sweep-fits clears the floor reliably (same discipline as
        // PairingHeap / FibonacciHeap). The frozen floor + slope band are untouched; a genuine
        // non-square shape fails every fit, so no teeth are lost. Scoped to this lane (fitRuns).
        fitRuns: F2D_FIT_RUNS,
    },
    {
        name: 'Fenwick2D',
        op: 'rectSum',
        sweep: F2D_SWEEP,
        foilSweep: F2D_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0014 inherits D-08)
        slopeLo: F2D_RECTSUM_SLOPE_LO,         // own band on the (log2 n)^2 axis
        slopeHi: F2D_RECTSUM_SLOPE_HI,
        run: measureF2DRectSum,
        foil: measureF2DRectSumFoil,
        foilName: 'naive rectangle scan (O(n^2) per query)',
        xOf: (x) => Math.log2(x) ** 2,         // the SQUARED-log axis (the family's first)
        unit: 'ns/level^2',
    },
    {
        name: 'SegmentTree2D',
        op: 'update',
        sweep: S2D_SWEEP,
        foilSweep: S2D_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0015 inherits D-08)
        slopeLo: S2D_UPDATE_SLOPE_LO,          // own band on the (log2 n)^2 axis
        slopeHi: S2D_UPDATE_SLOPE_HI,
        run: measureS2DUpdate,
        foil: measureS2DUpdateFoil,
        foilName: '2D grid rebuild (O(n^2) per update)',
        xOf: (x) => Math.log2(x) ** 2,         // the SQUARED-log axis (Fenwick2D introduced it)
        unit: 'ns/level^2',
        // Single-fit: this lane's R^2 clears the 0.958 floor by a wide margin on every one of 15
        // calibration runs (min 0.9949), so it needs NO median-of-fits hook.
    },
    {
        name: 'SegmentTree2D',
        op: 'query',
        sweep: S2D_SWEEP,
        foilSweep: S2D_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0015 inherits D-08)
        slopeLo: S2D_QUERY_SLOPE_LO,           // own band on the (log2 n)^2 axis
        slopeHi: S2D_QUERY_SLOPE_HI,
        run: measureS2DQuery,
        foil: measureS2DQueryFoil,
        foilName: 'naive rectangle scan (O(n^2) per query)',
        xOf: (x) => Math.log2(x) ** 2,         // the SQUARED-log axis (Fenwick2D introduced it)
        unit: 'ns/level^2',
        // Single-fit: R^2 min 0.99993 over 15 calibration runs -- rock-steady, no fitRuns needed.
    },
    {
        name: 'SortedArray',
        op: 'get',
        sweep: SA_GET_SWEEP,
        foilSweep: SA_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0016 inherits D-08)
        slopeLo: SA_GET_SLOPE_LO,              // own band (DEFAULT log2 axis -- a single log)
        slopeHi: SA_GET_SLOPE_HI,
        run: measureSortedArrayGet,
        foil: measureSortedArrayGetFoil,
        foilName: 'linear scan (O(n) per search)',
        // MEDIAN-OF-FITS (0016, measurement-quality only): the family's fastest read lane sits at
        // the 0.958 floor on a single fit and flips OFF-LINE in a minority of runs; the median-of-
        // SA_FIT_RUNS clears it reliably. Floor + band unchanged; an O(n) shape fails every fit.
        fitRuns: SA_FIT_RUNS,
    },
    {
        name: 'PersistentSegTree',
        op: 'query',
        sweep: PST_QUERY_SWEEP,
        foilSweep: PST_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0017 inherits D-08)
        slopeLo: PST_QUERY_SLOPE_LO,           // own band (DEFAULT log2 axis -- a single log)
        slopeHi: PST_QUERY_SLOPE_HI,
        run: measurePstQuery,
        foil: measurePstQueryFoil,
        foilName: 'linear scan-fold (O(n) per query)',
        // MEDIAN-OF-FITS (0017, measurement-quality only): a persistent range query chases scattered
        // node slots, so a single fit's R^2 dips below the floor in a minority of runs (1/15 in
        // calibration); the median-of-PST_FIT_RUNS clears it reliably. Floor + band unchanged; an
        // O(n) shape fails every fit.
        fitRuns: PST_FIT_RUNS,
    },
    {
        name: 'MergeSortTree',
        op: 'countLE',
        sweep: MST_SWEEP,
        foilSweep: MST_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0018 inherits D-08)
        slopeLo: MST_COUNTLE_SLOPE_LO,         // own band on the (log2 n)^2 axis
        slopeHi: MST_COUNTLE_SLOPE_HI,
        run: measureMstCountLE,
        foil: measureMstCountLEFoil,
        foilName: 'linear scan-count (O(n) per query)',
        xOf: (x) => Math.log2(x) ** 2,         // the SQUARED-log axis (Fenwick2D introduced it)
        unit: 'ns/level^2',
        // MEDIAN-OF-FITS (0018, measurement-quality only): countLE binary-searches scattered node runs
        // across a large table, so a single fit's R^2 can dip below the floor in a minority of runs; the
        // median-of-MST_FIT_RUNS clears it reliably. Floor + band unchanged; an O(n) shape fails every fit.
        fitRuns: MST_FIT_RUNS,
    },
    {
        name: 'WaveletTree',
        op: 'quantile',
        sweep: WT_SWEEP,
        foilSweep: WT_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0019 inherits D-08)
        slopeLo: WT_QUANTILE_SLOPE_LO,         // own band (DEFAULT log2 axis -- a single log)
        slopeHi: WT_QUANTILE_SLOPE_HI,
        run: measureWaveletQuantile,
        foil: measureWaveletQuantileFoil,
        foilName: 'linear-kth (copy window, sort, index k -- O(n log n) per query)',
        // MEDIAN-OF-FITS (0019, measurement-quality only): a quantile descent reads TWO succinct ranks
        // per level across the level-packed bitvectors + rank index, so a single fit's R^2 can dip below
        // the floor in a minority of post-torture runs; the median-of-WT_FIT_RUNS clears it reliably.
        // Floor + band unchanged; an O(n) shape fails every fit.
        fitRuns: WT_FIT_RUNS,
    },
    {
        name: 'CartesianTree',
        op: 'rangeMinIndex',
        sweep: CT_SWEEP,
        foilSweep: CT_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0020 inherits D-08)
        slopeLo: CT_RMQ_SLOPE_LO,              // own band (DEFAULT log2 axis -- a single log)
        slopeHi: CT_RMQ_SLOPE_HI,
        run: measureCartesianRmq,
        foil: measureCartesianRmqFoil,
        foilName: 'linear scan (O(n) per range-extreme query)',
        // MEDIAN-OF-FITS (0020, measurement-quality only): an LCA climb reads TWO `_up` cells per jump
        // across a scattered ancestor table, so a single fit's R^2 can dip below the floor in a minority
        // of post-torture runs; the median-of-CT_FIT_RUNS clears it reliably. Floor + band unchanged; an
        // O(n) shape fails every fit.
        fitRuns: CT_FIT_RUNS,
    },
    {
        name: 'LinkCutTree',
        op: 'pathAggregate',
        sweep: LCT_SWEEP,
        foilSweep: LCT_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0021 inherits D-08)
        slopeLo: LCT_PATH_SLOPE_LO,            // own band -- PROVISIONAL cold, qa re-centers warm (0021)
        slopeHi: LCT_PATH_SLOPE_HI,
        run: measureLctPathAgg,
        foil: measureLctPathAggFoil,
        foilName: 'parent-walk (O(depth) per path fold)',
        // MEDIAN-OF-FITS (0021, measurement-quality only): a self-adjusting access splays the preferred-path
        // tree, so a single fit's R^2 can dip below the floor in a minority of post-torture runs; the median-
        // of-LCT_FIT_RUNS clears it reliably. Floor + band unchanged; an O(n) shape fails every fit.
        fitRuns: LCT_FIT_RUNS,
    },
    {
        name: 'EulerTourTree',
        op: 'subtreeAggregate',
        sweep: ETT_SWEEP,
        foilSweep: ETT_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (0022 inherits D-08)
        slopeLo: ETT_SUBTREE_SLOPE_LO,         // own band (median-of-15 calibrated; 0022)
        slopeHi: ETT_SUBTREE_SLOPE_HI,
        run: measureEttSubtreeAgg,
        foil: measureEttSubtreeAggFoil,
        foilName: 'adjacency DFS (O(component) per subtree fold)',
        // MEDIAN-OF-FITS (0022, measurement-quality only): a non-mutating treap range fold over a randomized
        // shape can dip a single fit's R^2 below the floor in a minority of post-torture runs; the median-of-
        // ETT_FIT_RUNS clears it reliably. Floor + band unchanged; an O(n) shape fails every fit.
        fitRuns: ETT_FIT_RUNS,
    },
    {
        name: 'QuadHeap',
        op: 'pop',
        sweep: POP_SWEEP,
        foilSweep: FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (decisions/0004)
        slopeLo: QUADHEAP_POP_SLOPE_LO,        // own band (N = 15 calibration, see the constants)
        slopeHi: QUADHEAP_POP_SLOPE_HI,
        run: measureQuadPop,
        foil: measureFoil,
        foilName: 'sorted-array insert (O(n) shift)',
    },
    {
        name: 'BPlusTree',
        op: 'get',
        sweep: BP_GET_SWEEP,
        foilSweep: BP_FOIL_SWEEP,
        r2Floor: BINARYHEAP_R2_FLOOR,          // shared floor (decisions/0004)
        slopeLo: BPLUSTREE_GET_SLOPE_LO,       // own band (N = 15 calibration, see the constants)
        slopeHi: BPLUSTREE_GET_SLOPE_HI,
        run: measureBPlusTreeGet,
        foil: measureBPlusTreeGetFoil,
        foilName: 'linear scan (O(n) per search)',
    },
];

// The Treap.get fit, printed under the BPlusTree.get row for the reader. It is the fit the gate already took
// for its Treap.get row: nothing is measured again and nothing is judged. The two lanes differ in sweep and
// in lookup keys, and the sum that the Treap lane keeps is boxed at its larger sizes (value = key), so the two
// slopes must not be compared; the line says so. `fit` is null when no Treap.get row ran before.
export function treapBesideLine(fit) {
    return '  beside it, not gated: Treap.get ' +
        (fit === null ? 'not measured' : 'R^2=' + fit.r2.toFixed(4) + ' slope=' + fit.slope.toFixed(3) + ' ns/level') +
        ' (its own lane: n = ' + TR_GET_SWEEP[0] + '..' + TR_GET_SWEEP[TR_GET_SWEEP.length - 1] + ', ' +
        TR_TARGETS + ' fixed targets; BPlusTree.get draws its keys at random from all n: do not compare the slopes)\n';
}

// Measure one lane's main-sweep fit (honoring its median-of-fits `fitRuns` opt-in).
// Factored out so W1's single retry can re-measure with the IDENTICAL discipline.
function laneFit(m, xOf) {
    const runs = m.fitRuns || 1;
    if (runs > 1) {
        // MEDIAN-OF-FITS (measurement-quality, scoped to lanes that opt in via fitRuns): fit
        // the sweep `runs` times independently, then gate on the fit whose R^2 is the MEDIAN --
        // rejecting the occasional tilted sweep on both ends. Raises RELIABILITY only; the
        // frozen R^2 floor + slope band are unchanged, and a genuine O(n) shape fails all fits.
        const fits = [];
        for (let k = 0; k < runs; k++) {
            const rxs = [], rys = [];
            for (const n of m.sweep) { rxs.push(xOf(n)); rys.push(m.run(n)); }
            fits.push(fitLogLinear(rxs, rys));
        }
        fits.sort((a, b) => a.r2 - b.r2);
        return fits[runs >> 1];
    }
    const xs = [], ys = [];
    for (const n of m.sweep) { xs.push(xOf(n)); ys.push(m.run(n)); }
    return fitLogLinear(xs, ys);
}

async function main() {
    process.stdout.write('lite-logn O(log n) Witness -- v1.6.7\n');
    process.stdout.write('fit: nsPerOp = intercept + slope * log2(n)  (Fenwick2D / SegmentTree2D / MergeSortTree: slope * (log2 n)^2)\n');
    // Offline hygiene: quiesce before timing. This is an OFFLINE proof tool, and in
    // the `verify` chain it runs right after torture (2M+ ops across three members),
    // which leaves scheduler / thermal residue that tilts the shallow, sub-4ns fast
    // lines at their low-n points. A brief settle (and a GC if --expose-gc is on)
    // restores a clean baseline for EVERY member uniformly -- it is not a per-member
    // gate and it does not touch the frozen R^2 floor or any slope band.
    if (typeof globalThis.gc === 'function') globalThis.gc();
    await new Promise((r) => setTimeout(r, 3000));
    let ok = true;
    let treapFit = null;                     // the Treap.get fit, printed beside BPlusTree.get
    for (const m of MEMBERS) {
        // The x-transform: prior lanes fit on log2(n); Fenwick2D fits on its (log2 n)^2 axis
        // (the `xOf` hook). Default = Math.log2, so every prior lane is byte-identical in behavior.
        const xOf = m.xOf || Math.log2;
        const unit = m.unit || 'ns/level';
        let fit = laneFit(m, xOf);
        const fxs = [], fys = [];
        for (const n of m.foilSweep) { fxs.push(xOf(n)); fys.push(m.foil(n)); }
        const ffit = fitLogLinear(fxs, fys);

        const band = { lo: m.slopeLo, hi: m.slopeHi };
        let v = witnessVerdict(fit, ffit, band, m.r2Floor, null);
        // W1 (decisions/0004): a lane that misses ONLY the R^2 floor (slope IN band, foil OFF) is
        // re-measured ONCE. A slope-band miss or a foil failure is NEVER retried. The retry is printed.
        if (v.retryEligible) {
            process.stdout.write(
                'RETRY ' + m.name + '.' + m.op + ' (R^2 ' + fit.r2.toFixed(3) +
                ' < floor ' + m.r2Floor.toFixed(3) + ')\n');
            const retryFit = laneFit(m, xOf);
            v = witnessVerdict(fit, ffit, band, m.r2Floor, retryFit);
            if (v.retried) fit = retryFit;   // report the re-measured fit
        }
        const onLine = v.onLine;
        const foilOff = v.foilOff;
        const memberOk = v.ok;
        ok = ok && memberOk;

        process.stdout.write(
            m.name + '.' + m.op + ' R^2=' + fit.r2.toFixed(4) +
            ' slope=' + fit.slope.toFixed(3) + ' ' + unit +
            '  (floor R^2 >= ' + m.r2Floor.toFixed(3) +
            ', slope in [' + m.slopeLo.toFixed(2) + ', ' + m.slopeHi.toFixed(2) + '])' +
            '  ' + (onLine ? 'ON-LINE' : 'OFF-LINE') + '\n');
        process.stdout.write(
            '  foil ' + m.foilName + ' R^2=' + ffit.r2.toFixed(4) +
            ' slope=' + ffit.slope.toFixed(1) + ' ' + unit +
            '  ' + (foilOff ? 'OFF-LINE (misses floor -- good)' : 'ON-LINE (foil did NOT leave!)') + '\n');
        if (m.run === measureTreapGet) treapFit = fit;
        if (m.run === measureBPlusTreeGet) process.stdout.write(treapBesideLine(treapFit));

        if (!memberOk) {
            if (!onLine) process.stderr.write(
                '  violation ' + m.name + ' off the line: R^2=' + fit.r2.toFixed(4) +
                ' floor=' + m.r2Floor + ' slope=' + fit.slope.toFixed(3) +
                ' band=[' + m.slopeLo + ',' + m.slopeHi + ']\n');
            if (!foilOff) process.stderr.write(
                '  violation foil R^2=' + ffit.r2.toFixed(4) + ' >= floor ' + m.r2Floor +
                ' (the O(n) foil must MISS the log floor)\n');
        }
    }
    // SkipList honesty print: the MAX single insert observed across the set sweep.
    // An EXPECTED-O(log n) member must not masquerade as worst-case -- an unlucky
    // tall tower spikes one op even while the mean holds the fitted line. This is a
    // DISCLOSURE, not a gate.
    if (SKIPLIST_MAX_INSERT_NS > 0) {
        process.stdout.write(
            'SkipList MAX single insert observed = ' + SKIPLIST_MAX_INSERT_NS.toFixed(0) +
            ' ns (expected O(log n) -- disclosed, not gated)\n');
    }
    // Treap honesty print: the MAX single insert (rotation chain) observed across the
    // get sweep build. Same EXPECTED-not-worst-case disclosure as SkipList; not a gate.
    if (TREAP_MAX_INSERT_NS > 0) {
        process.stdout.write(
            'Treap MAX single insert observed = ' + TREAP_MAX_INSERT_NS.toFixed(0) +
            ' ns (expected O(log n) -- disclosed, not gated)\n');
    }
    // SplayTree honesty print: the MAX single get (a cold, deep splay chain) observed across
    // the get sweep. An AMORTIZED-O(log n) member must not masquerade as per-op worst-case --
    // a single access can splay an O(n) chain even while the mean holds the fitted line. This
    // is a DISCLOSURE, not a gate.
    if (SPLAYTREE_MAX_GET_NS > 0) {
        process.stdout.write(
            'SplayTree MAX single get observed = ' + SPLAYTREE_MAX_GET_NS.toFixed(0) +
            ' ns (amortized O(log n) -- disclosed, not gated)\n');
    }
    // LinkCutTree honesty print: the MAX single pathAggregate (a cold deep preferred-path access) observed
    // across the sweep. An AMORTIZED-O(log n) member must not masquerade as per-op worst-case -- a single
    // access after a re-rooting can splay a long path even while the mean holds the fitted line. DISCLOSURE.
    if (LINKCUTTREE_MAX_PATH_NS > 0) {
        process.stdout.write(
            'LinkCutTree MAX single pathAggregate observed = ' + LINKCUTTREE_MAX_PATH_NS.toFixed(0) +
            ' ns (amortized O(log n) -- disclosed, not gated)\n');
    }
    // EulerTourTree honesty prints: the MAX single link + cut (an unlucky-shape split/merge chain) observed
    // across the sweep. An EXPECTED-O(log n) member (randomized treap) must not masquerade as per-op worst-
    // case -- a single link/cut can touch a long treap spine even while the mean holds the fitted line. Both
    // are DISCLOSURES, not gates (the SkipList / Treap randomized precedent).
    if (EULERTOURTREE_MAX_LINK_NS > 0) {
        process.stdout.write(
            'EulerTourTree MAX single link observed = ' + EULERTOURTREE_MAX_LINK_NS.toFixed(0) +
            ' ns (expected O(log n) -- disclosed, not gated)\n');
    }
    if (EULERTOURTREE_MAX_CUT_NS > 0) {
        process.stdout.write(
            'EulerTourTree MAX single cut observed = ' + EULERTOURTREE_MAX_CUT_NS.toFixed(0) +
            ' ns (expected O(log n) -- disclosed, not gated)\n');
    }
    // PairingHeap honesty print: the MAX single popMin (a long two-pass fold) observed across the
    // popMin sweep. An AMORTIZED-O(log n) member must not masquerade as per-op worst-case -- a
    // single pop after many inserts can fold an O(n) child list even while the mean holds the
    // fitted line. This is a DISCLOSURE, not a gate.
    if (PAIRINGHEAP_MAX_POP_NS > 0) {
        process.stdout.write(
            'PairingHeap MAX single popMin observed = ' + PAIRINGHEAP_MAX_POP_NS.toFixed(0) +
            ' ns (amortized O(log n) -- disclosed, not gated)\n');
    }
    // FibonacciHeap honesty prints: the MAX single popMin (a long degree consolidation) AND the MAX
    // single decreaseKey (a long cascading cut). AMORTIZED member: a single op can do O(n) work even
    // while the mean holds the fitted line. Both are DISCLOSURES, not gates.
    if (FIBONACCIHEAP_MAX_POP_NS > 0) {
        process.stdout.write(
            'FibonacciHeap MAX single popMin observed = ' + FIBONACCIHEAP_MAX_POP_NS.toFixed(0) +
            ' ns (amortized O(log n) -- disclosed, not gated)\n');
    }
    if (FIBONACCIHEAP_MAX_DK_NS > 0) {
        process.stdout.write(
            'FibonacciHeap MAX single decreaseKey observed = ' + FIBONACCIHEAP_MAX_DK_NS.toFixed(0) +
            ' ns (amortized O(1); cascading-cut spike -- disclosed, not gated)\n');
    }
    // Scapegoat amortized-trace assertion (D-S5): the cumulative ascending-insert cost/op --
    // the REBUILD-HEAVY worst case -- must track a LOG curve, NOT the linear curve a rebuild-less
    // BST degenerates to. Robust, non-flaky gate: the largest/smallest amortized ns/op ratio over
    // 2^11..2^17 stays LOG-like (< SG_AMORT_RATIO_MAX ~ 4x), where an O(n)-amortized chain would
    // blow it to ~2^(17-11) = 64x. The fitted R^2/slope are printed as a corroborating disclosure.
    {
        const xs = [], ys = [];
        for (const n of SG_AMORT_SWEEP) { xs.push(Math.log2(n)); ys.push(measureScapegoatAmortized(n)); }
        const af = fitLogLinear(xs, ys);
        const ratio = ys[0] > 0 ? ys[ys.length - 1] / ys[0] : Infinity;
        const amortOk = ratio > 0 && ratio < SG_AMORT_RATIO_MAX;
        ok = ok && amortOk;
        process.stdout.write(
            'Scapegoat amortized ascending-insert (rebuild-heavy) ns/op ratio ' + ratio.toFixed(2) +
            'x over 2^11..2^17 (log-like; an O(n) chain would be ~' + (2 ** (17 - 11)) + 'x)' +
            ' fit R^2=' + af.r2.toFixed(4) + ' slope=' + af.slope.toFixed(2) + ' ns/level  ' +
            (amortOk ? 'TRACKS-LOG' : 'LINEAR-BLOWUP') + '\n');
        if (!amortOk) process.stderr.write(
            '  violation Scapegoat amortized insert ratio ' + ratio.toFixed(2) + 'x >= ' +
            SG_AMORT_RATIO_MAX + ' (amortization broke: rebuilds not absorbing the imbalance)\n');
    }
    // SortedArray honesty print: the MAX single insert (an O(n) tail shift) observed. A
    // read-optimized member must not masquerade as O(log n) on writes -- inserting the new
    // smallest key shifts the whole array. This is a DISCLOSURE ("worst-case O(log n) reads,
    // O(n) writes disclosed"), NOT a gate.
    measureSortedArrayMaxInsert();
    if (SORTEDARRAY_MAX_INSERT_NS > 0) {
        process.stdout.write(
            'SortedArray MAX single insert observed = ' + SORTEDARRAY_MAX_INSERT_NS.toFixed(0) +
            ' ns (O(n) tail shift -- disclosed, not gated)\n');
    }
    process.stdout.write('WITNESS ' + (ok ? 'ok' : 'FAIL') + '\n');
    if (!ok) process.exitCode = 1;
}

// Run the witness gate ONLY when this file is the process entry point (`node
// test/witness.mjs` / `npm run witness`). Guarded so that importing the frozen
// MEMBERS registry (benchmark/Dimensions.mjs D1 delegates to it) does NOT run the
// entire ~30s witness sweep as an import side effect -- the re-entrancy footgun the
// lite-o1 QA pass caught on its own orchestrator. The CLI path is unchanged.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main();
}

// EXPORTED (additive, no behavior change) for test/tools/WitnessCalib.mjs, the band
// calibration tool: it must run the SAME kernels and sweeps this gate runs, never a copy.
export { measurePop, measureQuadPop, measureFoil, POP_SWEEP, FOIL_SWEEP };
