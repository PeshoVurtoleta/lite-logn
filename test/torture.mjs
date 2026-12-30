/**
 * @zakkster/lite-logn -- torture gate.
 *
 *     node --expose-gc test/torture.mjs
 *
 * Two jobs, kept separate (torture-harness skill):
 *   - @zakkster/lite-leak       -- retention: does a member instance outlive its
 *                                  owner? tracker.size() -> 0 is the proof.
 *   - @zakkster/lite-gc-profiler -- budget: does V8 collect where it must not,
 *                                   and does the hot path allocate? 0 B/op,
 *                                   maxMajor 0, maxPauseMs <= 2 is the gate.
 *
 * v0.1.0 ships BinaryHeap; v0.2.0 adds Fenwick; v0.3.0 adds SegmentTree; v0.4.0
 * adds SkipList. Phase 1 (retention) tracks a fresh heap, Fenwick, SegmentTree AND
 * SkipList per churn cycle -- the cleanup closes over NOTHING (the held-value
 * contract), so all four finalize and tracker.size() returns to 0. Phase 2 steps a
 * single out-of-loop heap (push / pop / changeKey / remove), Fenwick (update /
 * prefix / at / rangeSum / set / forEach), SegmentTree (update / query / at /
 * forEach) and SkipList (get / set / delete / successor / rangeIter) and gates
 * 0 B/op via measureAllocs -- a deliberately-allocating CONTROL lane must report
 * > 0 bytes, proving the instrument has teeth. It then profiles a steady churn
 * window mixing all four members for gc major = 0, asserts the backing arrayBuffers
 * do not grow across fill/clear cycles for any member, and asserts the SkipList's
 * private free-list conservation invariant (activeSlots + freeListLength ===
 * capacity) after every soak cycle.
 * BPlusTree has its own arrayBuffers soak and two more parts, after all timed windows:
 * phase 2d proves that its three loads reach the splits, shares, fuses and edge rules
 * they are there for, and phase 2e proves that 20,000 refused calls leave a full tree
 * as it was.
 * Never widen a budget to make this pass -- a budget that moves is not a gate.
 *
 * ENTRY CONTRACT: --expose-gc is mandatory (the GC gate is meaningless without
 * it); the devDeps are imported AFTER the guard so a fresh clone that skipped
 * `npm install` fails with a remedy, not a stack trace.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseFlags, semiSpacePinned, pretenuringOff, torturePinsOk, stripTorturePins } from './perf/Flags.mjs';

// TORTURE PINNING (stage-G QA item 3). The scavenge scale the G9 gate calibrates against
// is only stable with a PINNED new-space (--min-semi-space-size=4 == --max), and its count can
// miss an object V8 allocates directly in old space, so allocation-site pretenuring must be off
// (--no-allocation-site-pretenuring, LEDGER #82). The CLAUDE.md canonical command is
// `node --expose-gc test/torture.mjs`, with none of these flags, and `npm run torture` passes
// the two semi-space pins only. So when this process starts without all three, it re-execs
// ITSELF as a child with them added (plus the original flags and args) and exits with the
// child's code -- both commands keep working. When all three are already in effect, it runs
// normally. The last-value flag parser (test/perf/Flags.mjs) is shared with the Kinds gate.
const TORTURE_REEXEC = 'LOGN_TORTURE_REEXEC';   // recursion guard marker

// Returns true if this process should run the gate; re-execs (and never returns) or fails
// closed otherwise. Async so parent signals are forwarded to the child (no orphan on
// SIGTERM); spawnSync would block the event loop and orphan the child on a parent kill.
async function pinnedBootstrap() {
    const flags = parseFlags(process.execArgv);
    if (torturePinsOk(flags)) return true;
    // The re-exec strips every spelling of the three flags before adding them, so the child
    // always has them. If a child STILL lacks one with the marker set, an override we did
    // not anticipate survived -- fail closed rather than fork forever (blocker: 116 nested
    // procs when an underscore spelling like --max_semi_space_size=8 slipped through).
    if (process.env[TORTURE_REEXEC] === '1') {
        process.stderr.write('[lite-logn] torture: FAIL -- ' + (semiSpacePinned(flags)
            ? 'allocation-site pretenuring still on after re-exec; an --allocation-site-pretenuring'
            : 'new-space still unpinned after re-exec; a --min/--max-semi-space-size') +
            ' override survived. Run `npm run torture`.\n');
        process.exit(1);
    }
    const self = fileURLToPath(import.meta.url);
    const passthru = stripTorturePins(process.execArgv).filter((a) => a !== '--expose-gc');
    const args = ['--expose-gc', '--min-semi-space-size=4', '--max-semi-space-size=4',
        '--no-allocation-site-pretenuring', ...passthru, self, ...process.argv.slice(2)];
    const child = spawn(process.execPath, args,
        { stdio: 'inherit', env: { ...process.env, [TORTURE_REEXEC]: '1' } });
    const forward = (sig) => { try { child.kill(sig); } catch { /* child already gone */ } };
    process.on('SIGINT', forward);
    process.on('SIGTERM', forward);
    const { code, signal } = await new Promise((resolve) =>
        child.on('close', (c, s) => resolve({ code: c, signal: s })));
    process.off('SIGINT', forward);
    process.off('SIGTERM', forward);
    if (signal) { process.kill(process.pid, signal); return false; }  // re-raise, don't run
    process.exit(code === null ? 1 : code);
}

// Module-scope release: closes over NOTHING (no reference to any tracked heap),
// so it never defeats finalization -- the held-value contract (torture-harness).
function noopRelease() {}

// BPlusTree: the shapes its loads must reach, read from the tree's columns by the structure walker
// (test/tools/BPlusTreeWalk.mjs). Each returns '' or the first number that is off, so a class without
// one of the edge rules is reported by the numbers and not by a slower lane.
const BP_N = 4096;                      // distinct keys of a SAW or EDGE cycle

// EDGE: set falling, delete rising. The prepend rule keeps every leaf full; the lazy front delete
// empties the first leaf and touches no other, so the leaf count follows the entries exactly.
function bpEdgeNumbers(Tree, walk) {
    const t = new Tree(BP_N);
    for (let key = BP_N - 1; key >= 0; key--) t.set(key, key);
    let w = walk(t);
    if (w.leaves !== 256 || w.lens.some((n) => n !== 16)) return 'EDGE fill: ' + w.leaves + ' leaves, want 256 of 16';
    for (let k = 1; k <= BP_N; k++) {
        t.delete(k - 1);
        w = walk(t);
        const want = Math.max(1, Math.ceil((BP_N - k) / 16));
        if (w.leaves !== want) return 'EDGE drain: ' + w.leaves + ' leaves after ' + k + ' deletes, want ' + want;
    }
    return t._height === 0 ? '' : 'EDGE drain: height ' + t._height + ' on the empty tree';
}

// EXP: set t + 0.5, delete t - 1024 + 0.5. 1024 entries in full leaves, but for the first and the last.
function bpExpNumbers(Tree, walk) {
    const t = new Tree(1025);
    for (let i = 0; i < 6000; i++) {
        t.set(i + 0.5, i);
        t.delete(i - 1023.5);
        if (i < 1023) continue;
        const leaves = walk(t).leaves, want = (i + 1) % 16 === 0 ? 64 : 65;
        if (leaves !== want) return 'EXP: ' + leaves + ' leaves after the delete at t = ' + i + ', want ' + want;
    }
    return '';
}

// SAW: hashed set, other hashed delete. A share leaves the leaf count as it is and changes two lengths.
function bpSawNumbers(Tree, walk, seen) {
    const t = new Tree(BP_N);
    let made = 0, freed = 0, shares = 0, top = 0, lens = walk(t).lens;
    for (let k = 0; k < 2 * BP_N; k++) {
        const fill = k < BP_N;
        if (fill) t.set((k * 2654435761) & (BP_N - 1), k);
        else t.delete((k * 40503) & (BP_N - 1));
        const now = walk(t).lens;
        if (now.length > lens.length) made += now.length - lens.length;
        else if (now.length < lens.length) freed += lens.length - now.length;
        else if (!fill) {
            let changed = 0;
            for (let j = 0; j < now.length; j++) if (now[j] !== lens[j]) changed++;
            if (changed >= 2) shares++;
        }
        lens = now;
        if (t._height > top) top = t._height;
    }
    seen.push('SAW made=' + made + ' freed=' + freed + ' shares=' + shares + ' height=' + top + '->' + t._height);
    if (made < 255 || freed !== made) return 'SAW: ' + made + ' leaves made, ' + freed + ' freed, want >= 255 of each';
    if (shares < 1) return 'SAW: no share';
    if (top < 2 || t._height !== 0) return 'SAW: height ' + top + ' at most, ' + t._height + ' at the end';
    return t.size === 0 ? '' : 'SAW: ' + t.size + ' entries left';
}

async function main() {
    if (typeof globalThis.gc !== 'function') {
        process.stderr.write(
            'torture: FAIL -- run with --expose-gc: node --expose-gc test/torture.mjs\n');
        process.exit(1);
    }
    for (const pkg of ['@zakkster/lite-gc-profiler', '@zakkster/lite-leak']) {
        try {
            await import(pkg);
        } catch {
            process.stderr.write(
                'torture: FAIL -- missing devDependency ' + pkg + ' -- run: npm install\n');
            process.exit(2);
        }
    }

    const { GcProfiler, checkNoGc, measureAllocs } =
        await import('@zakkster/lite-gc-profiler');
    const { createLeakTracker } = await import('@zakkster/lite-leak');
    // >>> WIRE: the members under test.
    const { VERSION, BinaryHeap, Fenwick, SegmentTree, SkipList, Treap, Scapegoat, MinMaxHeap, SplayTree, BinomialHeap, PairingHeap, FibonacciHeap, Fenwick2D, SegmentTree2D, SortedArray, PersistentSegTree, MergeSortTree, WaveletTree, CartesianTree, LinkCutTree, EulerTourTree, QuadHeap, BPlusTree } = await import('../LogN.js');

    // Minor-GC (scavenge) counter for the G9 gate: transient boxes are young and
    // scavenged, so a scavenge delta is the instrument that sees them (measureAllocs
    // measures RETAINED bytes and cannot). Passive; deltas are read only in countG9.
    const { PerformanceObserver, constants } = await import('node:perf_hooks');
    let _g9minor = 0;
    const _g9obs = new PerformanceObserver((list) => {
        const es = list.getEntries();
        for (let i = 0; i < es.length; i++) { const d = es[i].detail; if (d && d.kind === constants.NODE_PERFORMANCE_GC_MINOR) _g9minor++; }
    });
    _g9obs.observe({ entryTypes: ['gc'] });
    function g9MinorNow() { return _g9minor; }

    // SegmentTree 1D F4 (in 1.3.0 one shared branch mixed the sum with a returned gcd) is NOT
    // gated here: torture's multi-phase single process
    // tiers SegmentTree.update/query into a state that optimizes the sum-fold frac path
    // to a non-boxing Float64 store, and the reading is extremely tier-sensitive (probed
    // 0 / 61 / 253 depending on prior fold-usage history) -- not a reliable gate. F4 on a
    // 1D SegmentTree is caught AUTHORITATIVELY by the Kinds gate (the seg + noinline
    // shards, a fresh process per member: 146 / 69 on 1.3.0, RED, deterministic 3x). torture's
    // G9 still proves F4 via SegmentTree2D.query and PST.update (the same shared branch in
    // 1.3.0, reliably RED here then), plus F3 (LCT) and F10 (Treap).

    const CYCLES = 4096;    // retention churn
    const HOT = 2000000;    // steady-state ops
    const CAP = 4096;       // hot-path heap capacity
    const MASK = CAP - 1;   // id & MASK is always in [0, CAP)

    const leaks = [];
    const warns = [];
    const tracker = createLeakTracker({
        name: 'lite-logn',
        onWarning: (w) => warns.push(w.kind + ':' + w.reason),
    });
    // No onLeak, no kernels: a BinaryHeap owns only its three typed arrays (no
    // timer, listener, observer, or DOM node), so being collected is the DESIRED
    // outcome, not a resource orphan. The retention proof is finalization itself
    // -- tracker.size() returning to 0 means every tracked heap was reclaimed.

    // ---- phase 1: retention torture ---------------------------------------
    // A fresh BinaryHeap per cycle, exercised then dropped. The cleanup closes
    // over NOTHING (a no-op: a heap owns only its typed arrays, no external
    // resource), and the tag is a primitive -- neither captures the tracked heap,
    // so finalization is not defeated. tracker.size() -> 0 is the retention proof.
    function fillTracker() {
        for (let i = 0; i < CYCLES; i++) {
            const heap = new BinaryHeap(64, (i & 1) ? 'max' : 'min');
            for (let k = 0; k < 32; k++) heap.push(k, (k * 2654435761) & 0xffff);
            heap.changeKey(0, 7);
            heap.pop();
            heap.remove(5);
            tracker.track(heap, noopRelease, i, { audit: true });
            // A fresh Fenwick per cycle, exercised then dropped. Same held-value
            // contract: a Fenwick owns only its one Float64Array, no external
            // resource, so the no-op cleanup never defeats finalization.
            const fen = new Fenwick(64);
            for (let k = 0; k < 64; k++) fen.update(k, (k * 2654435761) & 0xffff);
            fen.set(0, 7);
            fen.prefix(63);
            fen.rangeSum(1, 40);
            tracker.track(fen, noopRelease, CYCLES + i, { audit: true });
            // A fresh SegmentTree per cycle, exercised then dropped. Same held-
            // value contract: a SegmentTree owns only its one Float64Array, no
            // external resource, so the no-op cleanup never defeats finalization.
            const seg = new SegmentTree(64, (i & 1) ? 'min' : 'sum');
            for (let k = 0; k < 64; k++) seg.update(k, (k * 2654435761) & 0xffff);
            seg.query(0, 63);
            seg.query(10, 40);
            seg.at(7);
            tracker.track(seg, noopRelease, 2 * CYCLES + i, { audit: true });
            // A fresh SkipList per cycle, exercised then dropped. Same held-value
            // contract: a SkipList owns only its typed arrays + a private NodePool
            // (no external resource), so the no-op cleanup never defeats finalization.
            const sl = new SkipList(64, (i & 0xffff) >>> 0);
            for (let k = 0; k < 32; k++) sl.set((k * 2654435761) & 63, k);
            sl.get(7);
            sl.successor(3);
            sl.delete(5);
            tracker.track(sl, noopRelease, 3 * CYCLES + i, { audit: true });
            // A fresh Treap per cycle, exercised then dropped. Same held-value
            // contract: a Treap owns only its six typed arrays + a private NodePool
            // (no external resource), so the no-op cleanup never defeats finalization.
            const tr = new Treap(64, (i & 0xffff) >>> 0);
            for (let k = 0; k < 32; k++) tr.set((k * 2654435761) & 63, k);
            tr.get(7);
            tr.rank(20);
            tr.select(3);
            tr.successor(3);
            tr.delete(5);
            tracker.track(tr, noopRelease, 4 * CYCLES + i, { audit: true });
            // A fresh Scapegoat per cycle, exercised (incl. rebuild-forcing ascending
            // inserts) then dropped. Same held-value contract: a Scapegoat owns only its
            // typed-array columns + a private NodePool + two rebuild scratch buffers (no
            // external resource), so the no-op cleanup never defeats finalization.
            const sc = new Scapegoat(64);
            for (let k = 0; k < 40; k++) sc.set(k, k); // ascending -> forces rebuilds
            sc.get(7);
            sc.rank(20);
            sc.select(3);
            sc.successor(3);
            sc.delete(5);
            tracker.track(sc, noopRelease, 5 * CYCLES + i, { audit: true });
            // A fresh MinMaxHeap per cycle, exercised (both ends) then dropped. Same held-
            // value contract: a MinMaxHeap owns only its two typed arrays (no external
            // resource), so the no-op cleanup never defeats finalization.
            const mmh = new MinMaxHeap(64);
            for (let k = 0; k < 40; k++) mmh.push(k & 63, (k * 2654435761) & 0xffff);
            mmh.popMin();
            mmh.popMax();
            mmh.peekMin();
            mmh.peekMax();
            tracker.track(mmh, noopRelease, 6 * CYCLES + i, { audit: true });
            // A fresh SplayTree per cycle, exercised (reads SPLAY -> restructure) then
            // dropped. Same held-value contract: a SplayTree owns only its four typed-array
            // columns + a private NodePool (no external resource), so the no-op cleanup never
            // defeats finalization.
            const sp = new SplayTree(64);
            for (let k = 0; k < 32; k++) sp.set((k * 2654435761) & 63, k);
            sp.get(7);        // a read that splays
            sp.has(3);
            sp.successor(3);
            sp.delete(5);
            tracker.track(sp, noopRelease, 7 * CYCLES + i, { audit: true });
            // A fresh BinomialHeap ARENA per cycle (two arena-sharing heaps melded then drained),
            // then dropped. Same held-value contract: a BinomialHeap owns only its five typed-array
            // columns + a private NodePool (no external resource), so the no-op cleanup never
            // defeats finalization -- and melding one sibling into the other keeps both alive to be
            // reclaimed together (the arena is one graph of typed arrays).
            const [bha, bhb] = BinomialHeap.arena(64, (i & 1) ? 'max' : 'min', 2);
            for (let k = 0; k < 20; k++) bha.push(k & 63, (k * 2654435761) & 0xffff);
            for (let k = 0; k < 20; k++) bhb.push((k + 20) & 63, (k * 40503) & 0xffff);
            bha.meld(bhb);    // consumes bhb; its nodes move into bha's root list
            bha.popMin();
            bha.peekMin();
            tracker.track(bha, noopRelease, 8 * CYCLES + i, { audit: true });
            // A fresh PairingHeap ARENA per cycle (two arena-sharing heaps melded, decreaseKey'd,
            // removed, then drained), dropped. Same held-value contract: a PairingHeap owns only its
            // typed-array columns + arena-wide maps + a private NodePool (no external resource), so
            // the no-op cleanup never defeats finalization -- and the O(1) meld keeps both alive to
            // be reclaimed together (the arena is one graph of typed arrays).
            const [pha, phb] = PairingHeap.arena(64, (i & 1) ? 'max' : 'min', 2);
            for (let k = 0; k < 20; k++) pha.push(k, (k * 2654435761) & 0xffff);
            for (let k = 20; k < 40; k++) phb.push(k, (k * 40503) & 0xffff);
            pha.meld(phb);    // consumes phb; O(1) root-link
            pha.decreaseKey(30, (i & 1) ? 0x1ffff : -5); // reprioritize a melded-in id toward the extreme
            pha.remove(10);
            pha.popMin();
            pha.peekMin();
            tracker.track(pha, noopRelease, 9 * CYCLES + i, { audit: true });
            // A fresh FibonacciHeap ARENA per cycle (two arena-sharing heaps melded, decreaseKey'd,
            // removed, then drained), dropped. Same held-value contract: a FibonacciHeap owns only
            // its typed-array columns + arena-wide maps + degree-bucket scratch + a private NodePool
            // (no external resource), so the no-op cleanup never defeats finalization -- and the
            // O(1) meld keeps both alive to be reclaimed together (the arena is one graph of arrays).
            const [fha, fhb] = FibonacciHeap.arena(64, (i & 1) ? 'max' : 'min', 2);
            for (let k = 0; k < 20; k++) fha.push(k, (k * 2654435761) & 0xffff);
            for (let k = 20; k < 40; k++) fhb.push(k, (k * 40503) & 0xffff);
            fha.meld(fhb);    // consumes fhb; O(1) circular-list concat
            fha.decreaseKey(30, (i & 1) ? 0x1ffff : -5); // reprioritize a melded-in id toward the extreme
            fha.remove(10);
            fha.popMin();
            fha.peekMin();
            tracker.track(fha, noopRelease, 10 * CYCLES + i, { audit: true });
            // A fresh Fenwick2D per cycle, exercised then dropped. Same held-value
            // contract: a Fenwick2D owns only its one Float64Array, no external
            // resource, so the no-op cleanup never defeats finalization.
            const f2 = new Fenwick2D(16, 16);
            for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) f2.update(r, c, (r * 16 + c) & 0xff);
            f2.set(0, 0, 7);
            f2.prefix(15, 15);
            f2.rectSum(1, 1, 10, 10);
            f2.at(7, 7);
            tracker.track(f2, noopRelease, 11 * CYCLES + i, { audit: true });
            // A fresh SegmentTree2D per cycle, exercised then dropped. Same held-value
            // contract: a SegmentTree2D owns only its one Float64Array, no external
            // resource, so the no-op cleanup never defeats finalization.
            const st2 = new SegmentTree2D(16, 16, (i & 1) ? 'min' : 'sum');
            for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) st2.update(r, c, (r * 16 + c) & 0xff);
            st2.query(1, 1, 10, 10);
            st2.at(7, 7);
            tracker.track(st2, noopRelease, 12 * CYCLES + i, { audit: true });
            // A fresh SortedArray per cycle, exercised (scattered inserts -> shift-heavy, a
            // delete, reads) then dropped. Same held-value contract: a SortedArray owns only its
            // two Float64Arrays (no external resource), so the no-op cleanup never defeats
            // finalization.
            const sa = new SortedArray(64);
            for (let k = 0; k < 40; k++) sa.set((k * 2654435761) & 63, k); // scattered -> tail shifts
            sa.get(7);
            sa.rank(20);
            sa.select(3);
            sa.successor(3);
            sa.delete(5);
            tracker.track(sa, noopRelease, 13 * CYCLES + i, { audit: true });
            // A fresh PersistentSegTree per cycle, exercised (a chain of path-copying updates that
            // branch off older versions, plus range/point reads) then dropped. Same held-value
            // contract: a PersistentSegTree owns only its three node columns + a _roots typed array
            // (no external resource), so the no-op cleanup never defeats finalization.
            const pst = new PersistentSegTree(64, 40, (i & 1) ? 'min' : 'sum');
            let pv = 0;
            for (let k = 0; k < 40; k++) pv = pst.update((k & 3) ? pv : 0, (k * 2654435761) & 63, (k * 40503) & 0xffff);
            pst.query(pv, 0, 63);
            pst.query(0, 10, 40);   // an OLD version stays queryable
            pst.at(pv, 7);
            tracker.track(pst, noopRelease, 14 * CYCLES + i, { audit: true });
            // A fresh MergeSortTree per cycle, built from a scratch array of values then exercised
            // (range-rank reads over index + value windows) then dropped. Same held-value contract: a
            // MergeSortTree owns only its flat _t Float64Array run table (no external resource), and it
            // is IMMUTABLE (no mutators), so the no-op cleanup never defeats finalization.
            const mstVals = new Float64Array(64);
            for (let k = 0; k < 64; k++) mstVals[k] = (k * 2654435761) & 0xffff;
            const mst = MergeSortTree.build(mstVals);
            mst.countLE(0, 63, i & 0xffff);
            mst.countLE(10, 40, (i * 40503) & 0xffff);
            mst.rangeCount(0, 63, 100, 5000);
            tracker.track(mst, noopRelease, 15 * CYCLES + i, { audit: true });
            // A fresh WaveletTree per cycle, built from a scratch array of coordinate-compressed values
            // then exercised across the full surface (access / rank / select / quantile / rangeCount)
            // then dropped. Same held-value contract: a WaveletTree owns only its flat _words / _blk /
            // _Z / _remap typed arrays (no external resource), and it is IMMUTABLE (no mutators), so the
            // no-op cleanup never defeats finalization.
            const wtVals = new Float64Array(64);
            for (let k = 0; k < 64; k++) wtVals[k] = (k * 2654435761) & 0x3f;
            const wt = WaveletTree.build(wtVals);
            wt.access(i & 63);
            wt.rank(i & 0x3f, 64);
            wt.select(i & 0x3f, 0);
            wt.quantile(0, 63, i & 63);
            wt.rangeCount(0, 63, 0, i & 0x3f);
            tracker.track(wt, noopRelease, 16 * CYCLES + i, { audit: true });
            // A fresh CartesianTree per cycle, built from a scratch array of values then exercised across
            // its read surface (rangeMinIndex / rangeMin / at / parent / depth) then dropped. Same held-
            // value contract: a CartesianTree owns only its flat _val / _left / _right / _parent / _depth /
            // _up typed arrays (no external resource), and it is IMMUTABLE (no mutators), so the no-op
            // cleanup never defeats finalization.
            const ctVals = new Float64Array(64);
            for (let k = 0; k < 64; k++) ctVals[k] = (k * 2654435761) & 0xffff;
            const ct = CartesianTree.build(ctVals, (i & 1) ? 'min' : 'max');
            ct.rangeMinIndex(0, 63);
            ct.rangeMin(10, 40);
            ct.at(i & 63);
            ct.parent(i & 63);
            ct.depth(i & 63);
            tracker.track(ct, noopRelease, 17 * CYCLES + i, { audit: true });
            // A fresh LinkCutTree per cycle: build a small forest (link a chain + a star), churn it
            // (evert / cut / re-link / path folds) then drop it. Same held-value contract: a LinkCutTree
            // owns only its eight pointer-free typed-array columns + a scratch stack (no external
            // resource, no free-list of objects), so the no-op cleanup never defeats finalization.
            const lct = new LinkCutTree(64, (i & 1) ? 'max' : 'sum');
            for (let k = 0; k < 64; k++) lct.setValue(k, (k * 2654435761) & 0xffff);
            for (let k = 1; k < 32; k++) lct.link(k, k - 1);         // a chain 0..31
            for (let k = 32; k < 64; k++) lct.link(k, 0);           // a star of leaves on 0
            lct.evert(20);
            lct.pathAggregate(5, 25);
            lct.pathAggregate(40);
            lct.findRoot(50);
            lct.connected(10, 60);
            lct.cut(15);
            lct.link(15, 3);
            tracker.track(lct, noopRelease, 18 * CYCLES + i, { audit: true });
            // A fresh EulerTourTree per cycle: build a small UNROOTED forest (a chain + a star), churn it
            // (cut / re-link / subtree + component folds / connected) then drop it. Same held-value
            // contract: an EulerTourTree owns only its pointer-free node + arc-table typed-array columns +
            // a scratch stack + a private arc free-list of INDICES (no external resource, no object pool),
            // so the no-op cleanup never defeats finalization.
            const ett = new EulerTourTree(64, (i & 1) ? 'max' : 'sum');
            for (let k = 0; k < 64; k++) ett.setValue(k, (k * 2654435761) & 0xffff);
            for (let k = 1; k < 32; k++) ett.link(k, k - 1);        // a chain 0..31
            for (let k = 32; k < 64; k++) ett.link(k, 0);           // a star of leaves on 0
            ett.subtreeAggregate(5, 4);
            ett.componentAggregate(40);
            ett.componentSize(10);
            ett.connected(10, 60);
            ett.cut(15, 14);
            ett.link(15, 3);
            tracker.track(ett, noopRelease, 19 * CYCLES + i, { audit: true });
            // A fresh QuadHeap per cycle (the 4-ary preset of BinaryHeap), exercised then
            // dropped with the SAME op mix as the BinaryHeap cycle above. Same held-value
            // contract: a QuadHeap owns only its three typed arrays, no external resource,
            // so the no-op cleanup never defeats finalization.
            const quad = new QuadHeap(64, (i & 1) ? 'max' : 'min');
            for (let k = 0; k < 32; k++) quad.push(k, (k * 2654435761) & 0xffff);
            quad.changeKey(0, 7);
            quad.pop();
            quad.remove(5);
            tracker.track(quad, noopRelease, 20 * CYCLES + i, { audit: true });
            // A fresh BPlusTree per cycle: 40 falling sets (every new first leaf is a prepend), then a
            // rising drain from the front (leaves freed, the root comes down). Same held-value contract:
            // a BPlusTree owns only its typed-array columns and free lists of row INDICES, so the no-op
            // cleanup never defeats finalization.
            const bpt = new BPlusTree(64);
            for (let k = 40; k > 0; k--) bpt.set(k, (k * 2654435761) & 0xffff);
            for (let k = 1; k <= 36; k++) bpt.delete(k);
            tracker.track(bpt, noopRelease, 21 * CYCLES + i, { audit: true });
        }
        return tracker.size();
    }
    fillTracker();

    // Drain: FinalizationRegistry callbacks run on their own task. Loop gc + a
    // macrotask turn until the tracker empties (bounded, so a genuine retention
    // still fails). At v0.1.0 it is already empty.
    let live = tracker.size();
    for (let g = 0; g < 20 && live > 0; g++) {
        globalThis.gc();
        await new Promise((r) => setTimeout(r, 25));
        live = tracker.size();
    }
    const findings = tracker.audit();

    // ---- phase 2a: per-call allocation on the hot path (0 B/op) ------------
    // A single out-of-loop heap prefilled to capacity. Each measured lane is a
    // real hot op (or a size-preserving pair) that MUST allocate zero bytes.
    const inst = new BinaryHeap(CAP, 'min');
    for (let i = 0; i < CAP; i++) inst.push(i, (i * 2654435761) & 0xffff);

    let tk = (VERSION.length | 0);
    // push/pop churn: pop the extremum, push that id back -> steady full heap.
    const stepPushPop = () => {
        const id = inst.pop();
        inst.push(id, (tk * 2654435761) & 0xffff);
        tk = (tk + 1) | 0;
    };
    // changeKey: reprioritize a resident id (heap stays full) -> auto-direction sift.
    const stepChangeKey = () => {
        inst.changeKey(tk & MASK, (tk * 40503) & 0xffff);
        tk = (tk + 1) | 0;
    };
    // remove + push back: addressable delete then re-insert -> steady full heap.
    const stepRemove = () => {
        const id = tk & MASK;
        if (inst.remove(id)) inst.push(id, (tk * 2246822519) & 0xffff);
        tk = (tk + 1) | 0;
    };
    // read mix: peek / topKey / keyOf / has folded into an int accumulator.
    let racc = 0;
    const stepRead = () => {
        const id = tk & MASK;
        racc = (racc + inst.peek() + inst.topKey() + inst.keyOf(id) + (inst.has(id) ? 1 : 0)) | 0;
        tk = (tk + 1) | 0;
    };

    // Fenwick: one out-of-loop tree prefilled to capacity. Each lane is a real
    // hot op (or a size-preserving pair) that MUST allocate zero bytes.
    const fen = new Fenwick(CAP);
    for (let i = 0; i < CAP; i++) fen.update(i, (i * 2654435761) & 0xffff);

    let fk = 0;
    // update: climb by i & -i, one _t touch per level. Balanced +/- so the tree
    // never drifts to +-Infinity over 100k*8 iterations.
    const stepUpdate = () => {
        const i = fk & MASK;
        fen.update(i, (fk & 1) ? 1 : -1);
        fk = (fk + 1) | 0;
    };
    // prefix: descend by i & -i, folded into an accumulator.
    let facc = 0;
    const stepPrefix = () => {
        facc = (facc + fen.prefix(fk & MASK)) | 0;
        fk = (fk + 1) | 0;
    };
    // at: prefix(i) - prefix(i-1), two walks, folded into the accumulator.
    const stepAt = () => {
        facc = (facc + fen.at(fk & MASK)) | 0;
        fk = (fk + 1) | 0;
    };
    // rangeSum: two prefix walks over a fixed-width window, folded in.
    const stepRangeSum = () => {
        const lo = fk & (MASK >> 1);
        facc = (facc + fen.rangeSum(lo, lo + 100)) | 0;
        fk = (fk + 1) | 0;
    };
    // set: read-then-climb to an ABSOLUTE bounded value (0..0xffff), one shared
    // validation, two walks (the internal at-read then the update climb). Zero
    // allocation; the value is bounded so no drift risk over the batch.
    const stepSet = () => {
        fen.set(fk & MASK, fk & 0xffff);
        fk = (fk + 1) | 0;
    };
    // forEach: the O(n log n) ascending cold scan, driven through a HOISTED
    // callback that closes over nothing but the shared accumulator below -- no
    // per-call closure allocation. Every element re-derives its value via the
    // same two-walk `at` trick forEach uses internally.
    let feAcc = 0;
    function forEachCb(value, index) { feAcc = (feAcc + value + index) | 0; }
    const stepForEach = () => { fen.forEach(forEachCb); };

    // SegmentTree: one out-of-loop tree prefilled to capacity (sum fold). Each
    // lane is a real hot op that MUST allocate zero bytes.
    const seg = new SegmentTree(CAP, 'sum');
    for (let i = 0; i < CAP; i++) seg.update(i, (i * 2654435761) & 0xffff);

    let sk = 0;
    // update: set an ABSOLUTE bounded leaf value, then fix ancestors -- one write
    // per level. Bounded value so the tree never drifts to +-Infinity.
    const stepSegUpdate = () => {
        seg.update(sk & MASK, sk & 0xffff);
        sk = (sk + 1) | 0;
    };
    // query: fold a fixed-width window (two boundary walks), folded into an accumulator.
    let sacc = 0;
    const stepSegQuery = () => {
        const lo = sk & (MASK >> 1);
        sacc = (sacc + (seg.query(lo, lo + 100) | 0)) | 0;
        sk = (sk + 1) | 0;
    };
    // at: read a single leaf, folded into the accumulator.
    const stepSegAt = () => {
        sacc = (sacc + (seg.at(sk & MASK) | 0)) | 0;
        sk = (sk + 1) | 0;
    };
    // forEach: the O(n) ascending cold scan through a HOISTED callback that closes
    // over nothing but the shared accumulator -- no per-call closure allocation.
    let sfeAcc = 0;
    function segForEachCb(value, index) { sfeAcc = (sfeAcc + value + index) | 0; }
    const stepSegForEach = () => { seg.forEach(segForEachCb); };

    // SkipList: one out-of-loop list prefilled to half capacity (a warmed, stable
    // tower). Each lane is a real hot op that MUST allocate zero RETAINED bytes --
    // links are slot INDICES from a private free-list, never heap objects, and the
    // rangeIter generator's per-step {value, done} objects are TRANSIENT (consumed
    // and dropped), so retained growth is 0.
    const HALF = CAP >> 1;              // keys 0..HALF-1 resident; MASK>>1 stays in range
    const HMASK = HALF - 1;
    const sl = new SkipList(CAP, 0x9E3779B9);
    for (let i = 0; i < HALF; i++) sl.set(i, (i * 2654435761) & 0xffff);

    let lk = 0, lacc = 0;
    // get: a hit on a resident cycling key, folded into an accumulator.
    const stepSlGet = () => {
        lacc = (lacc + (sl.get(lk & HMASK) | 0)) | 0;
        lk = (lk + 1) | 0;
    };
    // set: an in-place value update of a resident key (no new node) -- the pure
    // set hot path, zero allocation.
    const stepSlSet = () => {
        sl.set(lk & HMASK, lk & 0xffff);
        lk = (lk + 1) | 0;
    };
    // delete + re-set: addressable delete then re-insert of the SAME key -> steady
    // size, exercising the private free-list alloc/free (a slot INDEX, no heap object).
    const stepSlDelete = () => {
        const key = lk & HMASK;
        if (sl.delete(key)) sl.set(key, (lk * 2246822519) & 0xffff);
        lk = (lk + 1) | 0;
    };
    // successor: a strictly-greater lookup on a cycling key, folded in.
    const stepSlSuccessor = () => {
        const v = sl.successor(lk & HMASK);
        lacc = (lacc + (v === undefined ? 0 : v | 0)) | 0;
        lk = (lk + 1) | 0;
    };
    // rangeIter: fully consume a small fixed-width window; the generator is
    // transient (dropped each call), so retained growth is 0.
    const stepSlRangeIter = () => {
        const lo = lk & (HMASK >> 1);
        for (const key of sl.rangeIter(lo, lo + 8)) lacc = (lacc + (key | 0)) | 0;
        lk = (lk + 1) | 0;
    };

    // Treap: one out-of-loop tree prefilled to half capacity (a warmed, stable tree).
    // Each lane is a real hot op that MUST allocate zero RETAINED bytes -- links are
    // slot INDICES from a private free-list, never heap objects, the recursive
    // set/delete/merge run on the native call stack, and the rangeIter generator's
    // per-step {value, done} objects are TRANSIENT, so retained growth is 0.
    const tr = new Treap(CAP, 0x9E3779B9);
    for (let i = 0; i < HALF; i++) tr.set(i, (i * 2654435761) & 0xffff);

    let trk = 0, tracc = 0;
    // get: a hit on a resident cycling key, folded into an accumulator.
    const stepTrGet = () => {
        tracc = (tracc + (tr.get(trk & HMASK) | 0)) | 0;
        trk = (trk + 1) | 0;
    };
    // set: an in-place value update of a resident key (no new node) -- zero allocation.
    const stepTrSet = () => {
        tr.set(trk & HMASK, trk & 0xffff);
        trk = (trk + 1) | 0;
    };
    // delete + re-set: addressable delete then re-insert of the SAME key -> steady
    // size, exercising the free-list free/alloc + recursive merge/insert (call stack).
    const stepTrDelete = () => {
        const key = trk & HMASK;
        if (tr.delete(key)) tr.set(key, (trk * 2246822519) & 0xffff);
        trk = (trk + 1) | 0;
    };
    // rank / select: order-statistic descents over subtree counts, folded in.
    const stepTrRankSelect = () => {
        tracc = (tracc + (tr.rank(trk & HMASK) | 0)) | 0;
        const v = tr.select(trk & (HMASK >> 1));
        tracc = (tracc + (v === undefined ? 0 : v | 0)) | 0;
        trk = (trk + 1) | 0;
    };
    // successor: a strictly-greater lookup on a cycling key, folded in.
    const stepTrSuccessor = () => {
        const v = tr.successor(trk & HMASK);
        tracc = (tracc + (v === undefined ? 0 : v | 0)) | 0;
        trk = (trk + 1) | 0;
    };
    // forEach: the O(n) ascending in-order recursive walk through a HOISTED callback
    // that closes over nothing but the shared accumulator -- no per-call closure alloc.
    let trfeAcc = 0;
    function trForEachCb(key, value) { trfeAcc = (trfeAcc + (key | 0) + (value | 0)) | 0; }
    const stepTrForEach = () => { tr.forEach(trForEachCb); };
    // rangeIter: fully consume a small fixed-width window; the generator is transient
    // (dropped each call), so retained growth is 0.
    const stepTrRangeIter = () => {
        const lo = trk & (HMASK >> 1);
        for (const key of tr.rangeIter(lo, lo + 8)) tracc = (tracc + (key | 0)) | 0;
        trk = (trk + 1) | 0;
    };

    // Scapegoat: one out-of-loop tree prefilled to half capacity (a warmed, stable tree).
    // Each lane is a real hot op that MUST allocate zero RETAINED bytes -- links are slot
    // INDICES from a private free-list, never heap objects; the rebuild reuses the ONE
    // preallocated _flat + _stack scratch (never a fresh array); the recursive delete /
    // buildBalanced / forEach run on the native call stack; and the rangeIter generator's
    // per-step {value, done} objects are TRANSIENT, so retained growth is 0.
    const sc = new Scapegoat(CAP);
    for (let i = 0; i < HALF; i++) sc.set(i, (i * 2654435761) & 0xffff);

    let sck = 0, scacc = 0;
    // get: a hit on a resident cycling key, folded into an accumulator.
    const stepScGet = () => {
        scacc = (scacc + (sc.get(sck & HMASK) | 0)) | 0;
        sck = (sck + 1) | 0;
    };
    // set: an in-place value update of a resident cycling key (no new node, no rebuild) --
    // the pure set hot path, zero allocation.
    const stepScSet = () => {
        sc.set(sck & HMASK, sck & 0xffff);
        sck = (sck + 1) | 0;
    };
    // delete + re-set: addressable delete then re-insert of the SAME key -> steady size,
    // exercising the free-list free/alloc + the recursive delete/insert (call stack).
    const stepScDelete = () => {
        const key = sck & HMASK;
        if (sc.delete(key)) sc.set(key, (sck * 2246822519) & 0xffff);
        sck = (sck + 1) | 0;
    };
    // rank / select: order-statistic descents over subtree counts, folded in.
    const stepScRankSelect = () => {
        scacc = (scacc + (sc.rank(sck & HMASK) | 0)) | 0;
        const v = sc.select(sck & (HMASK >> 1));
        scacc = (scacc + (v === undefined ? 0 : v | 0)) | 0;
        sck = (sck + 1) | 0;
    };
    // successor: a strictly-greater lookup on a cycling key, folded in.
    const stepScSuccessor = () => {
        const v = sc.successor(sck & HMASK);
        scacc = (scacc + (v === undefined ? 0 : v | 0)) | 0;
        sck = (sck + 1) | 0;
    };
    // REBUILD-HEAVY trace: a dedicated small tree fed EVER-INCREASING (ascending) keys,
    // wrap-cleared when full. Ascending insertion is the pathological case that forces the
    // scapegoat subtree REBUILD (_flatten + _buildBalanced) to fire repeatedly -- the load-
    // bearing 0-B/op proof: the rebuild reuses the preallocated _flat + _stack scratch and
    // the native stack, so even a rebuild-storm allocates zero retained bytes.
    const scReb = new Scapegoat(512);
    let screbk = 0;
    const stepScRebuild = () => {
        if (scReb.size >= 511) scReb.clear();
        scReb.set(screbk, screbk & 0xffff); // ascending key -> triggers repeated rebuilds
        screbk = (screbk + 1) | 0;
    };
    // forEach: the O(n) ascending in-order recursive walk through a HOISTED callback that
    // closes over nothing but the shared accumulator -- no per-call closure alloc.
    let scfeAcc = 0;
    function scForEachCb(key, value) { scfeAcc = (scfeAcc + (key | 0) + (value | 0)) | 0; }
    const stepScForEach = () => { sc.forEach(scForEachCb); };
    // rangeIter: fully consume a small fixed-width window; the generator is transient
    // (dropped each call), so retained growth is 0.
    const stepScRangeIter = () => {
        const lo = sck & (HMASK >> 1);
        for (const key of sc.rangeIter(lo, lo + 8)) scacc = (scacc + (key | 0)) | 0;
        sck = (sck + 1) | 0;
    };

    // MinMaxHeap: one out-of-loop DEPQ prefilled to capacity. Each lane is a real hot op
    // (a size-preserving pop+push pair) that MUST allocate zero bytes -- the two typed
    // arrays are fixed at construction; the hole-punching sifts use only local scalars.
    const mmh = new MinMaxHeap(CAP);
    for (let i = 0; i < CAP; i++) mmh.push(i & 0xffff, (i * 2654435761) & 0xffff);

    let mk = (VERSION.length | 0), macc = 0;
    // push/popMin churn: pop the minimum, push a fresh id/key back -> steady full heap.
    const stepMmhPopMin = () => {
        const id = mmh.popMin();
        mmh.push(id, (mk * 2654435761) & 0xffff);
        mk = (mk + 1) | 0;
    };
    // push/popMax churn: pop the maximum, push a fresh id/key back -> steady full heap.
    const stepMmhPopMax = () => {
        const id = mmh.popMax();
        mmh.push(id, (mk * 40503) & 0xffff);
        mk = (mk + 1) | 0;
    };
    // mixed churn: pop BOTH ends then push both back -> steady full heap, both sifts hot.
    const stepMmhMixed = () => {
        const lo = mmh.popMin();
        const hi = mmh.popMax();
        mmh.push(lo, (mk * 2246822519) & 0xffff);
        mmh.push(hi, (mk * 2654435761) & 0xffff);
        mk = (mk + 1) | 0;
    };
    // read mix: peekMin / peekMax / peekMinKey / peekMaxKey folded into an accumulator.
    const stepMmhRead = () => {
        macc = (macc + mmh.peekMin() + mmh.peekMax() + (mmh.peekMinKey() | 0) + (mmh.peekMaxKey() | 0)) | 0;
        mk = (mk + 1) | 0;
    };

    // SplayTree: one out-of-loop tree prefilled to half capacity (a warmed, stable tree).
    // Each lane is a real hot op that MUST allocate zero RETAINED bytes -- links are slot
    // INDICES from a private free-list, never heap objects; the iterative top-down splay uses
    // only the fixed scratch hands (_hl/_hr) + the slot-0 header (no recursion, no stack); and
    // the rangeIter generator's per-step {value, done} objects are TRANSIENT, so retained
    // growth is 0. NOTE: get/has/successor here SPLAY (restructure) every call -- the load-
    // bearing proof that a self-adjusting READ still allocates zero bytes.
    const sp = new SplayTree(CAP);
    for (let i = 0; i < HALF; i++) sp.set(i, (i * 2654435761) & 0xffff);

    let spk = 0, spacc = 0;
    // get: a hit on a resident cycling key (SPLAYS it to the root), folded into an accumulator.
    const stepSpGet = () => {
        spacc = (spacc + (sp.get(spk & HMASK) | 0)) | 0;
        spk = (spk + 1) | 0;
    };
    // WORKING-SET lane: hammer a SMALL hot set of keys (a mask 15 window) so the splay keeps
    // them near the root -- the self-adjusting fast path. Still 0 B/op (rotations only rewrite
    // slot links). This is the access pattern a splay tree is BUILT for; it must stay alloc-free.
    const stepSpWorkingSet = () => {
        spacc = (spacc + (sp.get(spk & 15) | 0)) | 0;
        spk = (spk + 1) | 0;
    };
    // set: an in-place value update of a resident cycling key (splay + overwrite, no new node).
    const stepSpSet = () => {
        sp.set(spk & HMASK, spk & 0xffff);
        spk = (spk + 1) | 0;
    };
    // delete + re-set: addressable delete then re-insert of the SAME key -> steady size,
    // exercising the free-list free/alloc + the splay-join (no heap object).
    const stepSpDelete = () => {
        const key = spk & HMASK;
        if (sp.delete(key)) sp.set(key, (spk * 2246822519) & 0xffff);
        spk = (spk + 1) | 0;
    };
    // successor: a strictly-greater lookup on a cycling key (SPLAYS the closest node), folded in.
    const stepSpSuccessor = () => {
        const v = sp.successor(spk & HMASK);
        spacc = (spacc + (v === undefined ? 0 : v | 0)) | 0;
        spk = (spk + 1) | 0;
    };
    // forEach: the O(n log n) ascending NON-splaying in-order walk through a HOISTED callback
    // that closes over nothing but the shared accumulator -- no per-call closure alloc.
    let spfeAcc = 0;
    function spForEachCb(key, value) { spfeAcc = (spfeAcc + (key | 0) + (value | 0)) | 0; }
    const stepSpForEach = () => { sp.forEach(spForEachCb); };
    // rangeIter: fully consume a small fixed-width window (NON-splaying); the generator is
    // transient (dropped each call), so retained growth is 0.
    const stepSpRangeIter = () => {
        const lo = spk & (HMASK >> 1);
        for (const key of sp.rangeIter(lo, lo + 8)) spacc = (spacc + (key | 0)) | 0;
        spk = (spk + 1) | 0;
    };

    // BinomialHeap: one out-of-loop standalone heap prefilled to capacity (its own arena).
    // Each lane is a real hot op that MUST allocate zero bytes -- the five columns + the private
    // NodePool are fixed at construction; the binary-carry unions (_pushUnion for push, _unionInto for
    // meld), the child-list reversal + root rescan in popMin, and the forest walk all use only
    // local scalars + slot indices, never a heap object.
    const binh = new BinomialHeap(CAP, 'min');
    for (let i = 0; i < CAP; i++) binh.push(i & 0xffff, (i * 2654435761) & 0xffff);

    let bhk = (VERSION.length | 0), bhacc = 0;
    // push/popMin churn: pop the extreme, push a fresh id/key back -> steady full heap. Exercises
    // the union binary-carry (push) AND the child-reverse + remeld + root rescan (popMin).
    const stepBinhPopMin = () => {
        const id = binh.popMin();
        binh.push(id, (bhk * 2654435761) & 0xffff);
        bhk = (bhk + 1) | 0;
    };
    // read mix: peekMin / peekMinKey folded into an accumulator (O(1) cached-root reads).
    const stepBinhRead = () => {
        bhacc = (bhacc + binh.peekMin() + (binh.peekMinKey() | 0)) | 0;
        bhk = (bhk + 1) | 0;
    };

    // BinomialHeap MELD + arena-churn: a fixed two-heap arena, driven steady-state. meld CONSUMES
    // its donor (a dead-after-meld heap fails closed on reuse), so to drive the meld hot body
    // REPEATEDLY without allocating a fresh donor each call, the donor is REFRESHED in place
    // (white-box scalar resets -- this torture gate is already white-box over _pool internals) and
    // then reloaded. The measured body is the public meld() carry (_unionInto) + the drain, which
    // MUST allocate zero bytes -- the carry is `_unionInto` (push's `_pushUnion` uses the same `_extreme` / `_link` steps), and no ctor runs in the
    // lane, so a non-zero reading here would be a real regression, not the refresh.
    const [accB, donorB] = BinomialHeap.arena(CAP, 'min', 2);
    let mbk = 0;
    const stepBinhMeld = () => {
        // refresh the (consumed) donor in place -- alloc-free, so measureAllocs reads the carry.
        donorB._consumed = false; donorB._head = 0; donorB._min = 0; donorB._n = 0;
        for (let k = 0; k < 8; k++) donorB.push((mbk + k) & 0xffff, ((mbk + k) * 40503) & 0xffff);
        accB.meld(donorB);              // consumes donorB; its 8 nodes move into accB (0-alloc carry)
        for (let k = 0; k < 8; k++) bhacc = (bhacc + accB.popMin()) | 0; // drain back -> steady empty accB
        mbk = (mbk + 8) | 0;
    };

    // forEach: the O(n) forest walk through a HOISTED callback that closes over nothing but the
    // shared accumulator -- no per-call closure alloc.
    let bhfeAcc = 0;
    function bhForEachCb(id, key) { bhfeAcc = (bhfeAcc + (id | 0) + (key | 0)) | 0; }
    const stepBinhForEach = () => { binh.forEach(bhForEachCb); };

    // PairingHeap: one out-of-loop standalone heap prefilled to capacity (its own arena). Each lane
    // is a real hot op that MUST allocate zero bytes -- the five columns + arena-wide _pos/_owner
    // maps + union-find alias + private NodePool are fixed at construction; the two-pass combine
    // (popMin), the O(1) cut (decreaseKey/remove), and the O(1) meld all rewrite slot links only,
    // never a heap object. ids are UNIQUE arena-wide, so the churn lanes cycle within [0, CAP).
    const ph = new PairingHeap(CAP, 'min');
    for (let i = 0; i < CAP; i++) ph.push(i, (i * 2654435761) & 0xffff);

    let phk = (VERSION.length | 0), phacc = 0;
    // push/popMin churn: pop the extreme id, push it back with a fresh key -> steady full heap.
    // Exercises the two-pass combine (popMin) AND the O(1) root-link (push).
    const stepPhPopMin = () => {
        const id = ph.popMin();
        ph.push(id, (phk * 2654435761) & 0xffff);
        phk = (phk + 1) | 0;
    };
    // decreaseKey churn: reprioritize a resident cycling id toward the min with an ever-smaller key
    // (a descending counter keeps every move a genuine decrease -- the O(1) cut + link at root).
    let phdk = 0;
    const stepPhDecreaseKey = () => {
        ph.decreaseKey(phdk & MASK, -(phdk + 1));
        phdk = (phdk + 1) | 0;
    };
    // remove + re-push churn: addressable delete then re-insert of the SAME id -> steady full heap,
    // exercising the cut + two-pass-combine of the removed node's children + free-list free/alloc.
    const stepPhRemove = () => {
        const id = phk & MASK;
        if (ph.remove(id)) ph.push(id, (phk * 2246822519) & 0xffff);
        phk = (phk + 1) | 0;
    };
    // read mix: peekMin / peekMinKey / has / keyOf folded into an accumulator (O(1) reads).
    const stepPhRead = () => {
        const id = phk & MASK;
        phacc = (phacc + ph.peekMin() + (ph.peekMinKey() | 0) + (ph.has(id) ? 1 : 0) + (ph.keyOf(id) | 0)) | 0;
        phk = (phk + 1) | 0;
    };

    // PairingHeap MELD + arena-churn: a fixed two-heap arena, driven steady-state. meld CONSUMES its
    // donor (dead-after-meld fails closed), so to drive the O(1) meld hot body REPEATEDLY the donor
    // is REFRESHED in place (white-box scalar + alias resets -- alloc-free) then reloaded. The
    // measured body is the public O(1) meld (a single root-link + alias write) + the drain, which
    // MUST allocate zero bytes; no ctor runs in the lane, so a non-zero reading is a real regression.
    const [accP, donorP] = PairingHeap.arena(CAP, 'min', 2);
    let mpk = 0;
    const stepPhMeld = () => {
        donorP._consumed = false; donorP._root = 0; donorP._n = 0; donorP._alias[donorP._hid] = donorP._hid;
        for (let k = 0; k < 8; k++) donorP.push((mpk + k) & MASK, ((mpk + k) * 40503) & 0xffff);
        accP.meld(donorP);              // consumes donorP; O(1) root-link + alias write
        for (let k = 0; k < 8; k++) phacc = (phacc + accP.popMin()) | 0; // drain back -> steady empty accP
        mpk = (mpk + 8) | 0;
    };

    // forEach: the O(n) forest walk through a HOISTED callback -- no per-call closure alloc.
    let phfeAcc = 0;
    function phForEachCb(id, key) { phfeAcc = (phfeAcc + (id | 0) + (key | 0)) | 0; }
    const stepPhForEach = () => { ph.forEach(phForEachCb); };

    // FibonacciHeap: one out-of-loop standalone heap prefilled to capacity (its own arena). Each lane
    // is a real hot op that MUST allocate zero bytes -- the eight columns + arena-wide _pos/_owner
    // maps + union-find alias + degree-bucket scratch + private NodePool are fixed at construction;
    // the consolidation (popMin), the cascading cut (decreaseKey/remove), and the O(1) meld all
    // rewrite slot links only, never a heap object. ids are UNIQUE arena-wide, so the churn lanes
    // cycle within [0, CAP).
    const fh = new FibonacciHeap(CAP, 'min');
    for (let i = 0; i < CAP; i++) fh.push(i, (i * 2654435761) & 0xffff);

    let fhk = (VERSION.length | 0), fhacc = 0;
    // push/popMin churn: pop the extreme id, push it back with a fresh key -> steady full heap.
    // Exercises the degree consolidation (popMin) AND the O(1) root splice (push).
    const stepFhPopMin = () => {
        const id = fh.popMin();
        fh.push(id, (fhk * 2654435761) & 0xffff);
        fhk = (fhk + 1) | 0;
    };
    // decreaseKey churn: reprioritize a resident cycling id toward the min with an ever-smaller key
    // (a descending counter keeps every move a genuine decrease -- the cut + cascading cut).
    let fhdk = 0;
    const stepFhDecreaseKey = () => {
        fh.decreaseKey(fhdk & MASK, -(fhdk + 1));
        fhdk = (fhdk + 1) | 0;
    };
    // remove + re-push churn: addressable delete then re-insert of the SAME id -> steady full heap,
    // exercising the cut + cascade + splice-children consolidation + free-list free/alloc.
    const stepFhRemove = () => {
        const id = fhk & MASK;
        if (fh.remove(id)) fh.push(id, (fhk * 2246822519) & 0xffff);
        fhk = (fhk + 1) | 0;
    };
    // read mix: peekMin / peekMinKey / has / keyOf folded into an accumulator (O(1) reads).
    const stepFhRead = () => {
        const id = fhk & MASK;
        fhacc = (fhacc + fh.peekMin() + (fh.peekMinKey() | 0) + (fh.has(id) ? 1 : 0) + (fh.keyOf(id) | 0)) | 0;
        fhk = (fhk + 1) | 0;
    };

    // FibonacciHeap MELD + arena-churn: a fixed two-heap arena, driven steady-state. meld CONSUMES its
    // donor (dead-after-meld fails closed), so to drive the O(1) meld hot body REPEATEDLY the donor is
    // REFRESHED in place (white-box scalar + alias resets -- alloc-free) then reloaded. The measured
    // body is the public O(1) meld (a circular-list concat + alias write) + the drain, which MUST
    // allocate zero bytes; no ctor runs in the lane, so a non-zero reading is a real regression.
    const [accF, donorF] = FibonacciHeap.arena(CAP, 'min', 2);
    let mfk = 0;
    const stepFhMeld = () => {
        donorF._consumed = false; donorF._min = 0; donorF._n = 0; donorF._alias[donorF._hid] = donorF._hid;
        for (let k = 0; k < 8; k++) donorF.push((mfk + k) & MASK, ((mfk + k) * 40503) & 0xffff);
        accF.meld(donorF);              // consumes donorF; O(1) circular-list concat + alias write
        for (let k = 0; k < 8; k++) fhacc = (fhacc + accF.popMin()) | 0; // drain back -> steady empty accF
        mfk = (mfk + 8) | 0;
    };

    // forEach: the O(n) forest walk through a HOISTED callback -- no per-call closure alloc.
    let fhfeAcc = 0;
    function fhForEachCb(id, key) { fhfeAcc = (fhfeAcc + (id | 0) + (key | 0)) | 0; }
    const stepFhForEach = () => { fh.forEach(fhForEachCb); };

    // Fenwick2D: one out-of-loop SIDE x SIDE grid prefilled to full (SIDE^2 = CAP cells). Each lane
    // is a real hot op (or a size-preserving read) that MUST allocate zero bytes -- the one flat
    // Float64Array is fixed at construction and the nested i&-i climbs/descents use only local
    // scalars, never a heap object.
    const F2SIDE = 64;                  // 64 x 64 = 4096 cells (= CAP scale)
    const F2MASK = F2SIDE - 1;          // r & F2MASK / c & F2MASK stay in [0, SIDE)
    const f2 = new Fenwick2D(F2SIDE, F2SIDE);
    for (let r = 0; r < F2SIDE; r++) for (let c = 0; c < F2SIDE; c++) f2.update(r, c, (r * F2SIDE + c) & 0xffff);

    let f2k = 0, f2acc = 0;
    // update: climb BOTH dims by i & -i (balanced +/- so the grid never drifts to +-Infinity).
    const stepF2Update = () => {
        f2.update(f2k & F2MASK, (f2k >> 6) & F2MASK, (f2k & 1) ? 1 : -1);
        f2k = (f2k + 1) | 0;
    };
    // rectSum: the four inclusion-exclusion descents over a fixed-width window, folded in.
    const stepF2RectSum = () => {
        const r = f2k & (F2MASK >> 1), c = (f2k >> 3) & (F2MASK >> 1);
        f2acc = (f2acc + (f2.rectSum(r, c, r + 20, c + 20) | 0)) | 0;
        f2k = (f2k + 1) | 0;
    };
    // prefix: the 2D prefix descent over a cycling coordinate, folded in.
    const stepF2Prefix = () => {
        f2acc = (f2acc + (f2.prefix(f2k & F2MASK, (f2k >> 6) & F2MASK) | 0)) | 0;
        f2k = (f2k + 1) | 0;
    };
    // at: single-cell inclusion-exclusion (four descents), folded in.
    const stepF2At = () => {
        f2acc = (f2acc + (f2.at(f2k & F2MASK, (f2k >> 6) & F2MASK) | 0)) | 0;
        f2k = (f2k + 1) | 0;
    };
    // set: read-then-climb to an ABSOLUTE bounded value, one shared validation, five descents/climbs.
    const stepF2Set = () => {
        f2.set(f2k & F2MASK, (f2k >> 6) & F2MASK, f2k & 0xffff);
        f2k = (f2k + 1) | 0;
    };
    // forEach: the O(rows*cols*log^2) ascending cold scan through a HOISTED callback that closes over
    // nothing but the shared accumulator -- no per-call closure alloc.
    let f2feAcc = 0;
    function f2ForEachCb(value, r, c) { f2feAcc = (f2feAcc + (value | 0) + r + c) | 0; }
    const stepF2ForEach = () => { f2.forEach(f2ForEachCb); };

    // SegmentTree2D: one out-of-loop SIDE x SIDE grid prefilled (sum fold). Each lane is a real hot
    // op (or a size-preserving read) that MUST allocate zero bytes -- the one flat Float64Array is
    // fixed at construction and the nested iterative descents/climbs use only local scalars.
    const st2 = new SegmentTree2D(F2SIDE, F2SIDE, 'sum');
    for (let r = 0; r < F2SIDE; r++) for (let c = 0; c < F2SIDE; c++) st2.update(r, c, (r * F2SIDE + c) & 0xffff);

    let st2k = 0, st2acc = 0;
    // update: write a leaf, climb the leaf row's col-tree then the whole row-tree. Bounded value.
    const stepSt2Update = () => {
        st2.update(st2k & F2MASK, (st2k >> 6) & F2MASK, st2k & 0xffff);
        st2k = (st2k + 1) | 0;
    };
    // query: outer row descent x inner col descent over a fixed-width rectangle, folded in.
    const stepSt2Query = () => {
        const r = st2k & (F2MASK >> 1), c = (st2k >> 3) & (F2MASK >> 1);
        st2acc = (st2acc + (st2.query(r, c, r + 20, c + 20) | 0)) | 0;
        st2k = (st2k + 1) | 0;
    };
    // at: single-leaf O(1) read, folded in.
    const stepSt2At = () => {
        st2acc = (st2acc + (st2.at(st2k & F2MASK, (st2k >> 6) & F2MASK) | 0)) | 0;
        st2k = (st2k + 1) | 0;
    };
    // forEach: the O(rows*cols) ascending cold scan through a HOISTED callback -- no per-call alloc.
    let st2feAcc = 0;
    function st2ForEachCb(value, r, c) { st2feAcc = (st2feAcc + (value | 0) + r + c) | 0; }
    const stepSt2ForEach = () => { st2.forEach(st2ForEachCb); };

    // SortedArray: one out-of-loop map prefilled to half capacity (a warmed, stable sorted column).
    // Each lane is a real hot op that MUST allocate zero RETAINED bytes -- the two Float64Arrays are
    // fixed at construction, the binary search + index reads use only local scalars, the set / delete
    // shift in place via copyWithin (NO temp, NO spread -> 0 B/op even on the O(n) write), and the
    // rangeIter generator's per-step {value, done} objects are TRANSIENT (dropped each call).
    const sa = new SortedArray(CAP);
    for (let i = 0; i < HALF; i++) sa.set(i, (i * 2654435761) & 0xffff);

    let sak = 0, saacc = 0;
    // get: a hit on a resident cycling key (O(log n) binary search), folded into an accumulator.
    const stepSaGet = () => {
        saacc = (saacc + (sa.get(sak & HMASK) | 0)) | 0;
        sak = (sak + 1) | 0;
    };
    // rank / select: an O(log n) lower-bound search + an O(1) index read, folded in.
    const stepSaRankSelect = () => {
        saacc = (saacc + (sa.rank(sak & HMASK) | 0)) | 0;
        const v = sa.select(sak & (HMASK >> 1));
        saacc = (saacc + (v === undefined ? 0 : v | 0)) | 0;
        sak = (sak + 1) | 0;
    };
    // set (in-place value update of a resident key): no shift, the pure O(log n) update path.
    const stepSaSet = () => {
        sa.set(sak & HMASK, sak & 0xffff);
        sak = (sak + 1) | 0;
    };
    // SHIFT-HEAVY insert/delete: delete a resident key (O(n) shift DOWN via copyWithin) then re-insert
    // the SAME key (O(n) shift UP) -> steady size, both copyWithin shifts exercised. This is the lane
    // that PROVES the O(n) in-place shift is 0 B/op (no temp array, no spread).
    const stepSaDeleteInsert = () => {
        const key = sak & HMASK;
        if (sa.delete(key)) sa.set(key, (sak * 2246822519) & 0xffff);
        sak = (sak + 1) | 0;
    };
    // successor: a strictly-greater lookup on a cycling key, folded in.
    const stepSaSuccessor = () => {
        const v = sa.successor(sak & HMASK);
        saacc = (saacc + (v === undefined ? 0 : v | 0)) | 0;
        sak = (sak + 1) | 0;
    };
    // forEach: the O(n) CONTIGUOUS ascending scan through a HOISTED callback -- no per-call alloc.
    let safeAcc = 0;
    function saForEachCb(key, value) { safeAcc = (safeAcc + (key | 0) + (value | 0)) | 0; }
    const stepSaForEach = () => { sa.forEach(saForEachCb); };
    // rangeIter: fully consume a small fixed-width window; the generator is transient (dropped each
    // call), so retained growth is 0.
    const stepSaRangeIter = () => {
        const lo = sak & (HMASK >> 1);
        for (const key of sa.rangeIter(lo, lo + 8)) saacc = (saacc + (key | 0)) | 0;
        sak = (sak + 1) | 0;
    };

    // PersistentSegTree: two out-of-loop trees. `pstQ` is prefilled to a stable set of versions once
    // (each update path-copies preallocated slots), then the read lanes query/point-read RANDOM
    // existing versions -- pure read-only descents, 0 B/op. `pstU` drives the update (path-copy)
    // churn: each update bump-allocates <= H+1 PREALLOCATED slots, so retained growth is 0; when the
    // version arena nears full the tree is `clear()`ed (rewinds the bump cursor + re-seeds v0 in the
    // SAME backing store, 0 B/op) so the lane runs forever without reallocating.
    const PST_VC = 512;                 // stable version count for the read tree
    const pstQ = new PersistentSegTree(CAP, PST_VC, 'sum');
    let pstqv = 0;
    for (let v = 0; v < PST_VC; v++) pstqv = pstQ.update(pstqv, (v * 2654435761) & MASK, (v * 40503) & 0xffff);
    const PSTQ_VERSIONS = pstQ.versions; // = PST_VC + 1 (v0 .. vPST_VC)

    let psk = 0, psacc = 0;
    // query: fold a fixed-width window over a RANDOM existing version (version does not change the
    // O(log n) descent cost), folded into an accumulator. The gated Witness op.
    const stepPstQuery = () => {
        const ver = psk % PSTQ_VERSIONS;
        const lo = psk & (MASK >> 1);
        psacc = (psacc + (pstQ.query(ver, lo, lo + 100) | 0)) | 0;
        psk = (psk + 1) | 0;
    };
    // at: a single-leaf O(log n) read on a random version, folded in.
    const stepPstAt = () => {
        const ver = psk % PSTQ_VERSIONS;
        psacc = (psacc + (pstQ.at(ver, psk & MASK) | 0)) | 0;
        psk = (psk + 1) | 0;
    };
    // update (path-copy): branch off the current head (or v0 every 4th) with a bump-allocated
    // O(log n) path. The version arena is fixed, so `clear()` recycles it in place (0 B/op) before
    // it fills -- proving the persistent update allocates only PREALLOCATED slots.
    const pstU = new PersistentSegTree(CAP, PST_VC, 'sum');
    let pstuv = 0, pstuk = 0;
    const stepPstUpdate = () => {
        if (pstU.versions > PST_VC - 1) { pstU.clear(); pstuv = 0; }
        pstuv = pstU.update((pstuk & 3) ? pstuv : 0, pstuk & MASK, pstuk & 0xffff);
        pstuk = (pstuk + 1) | 0;
    };

    // MergeSortTree: one out-of-loop IMMUTABLE tree built once over CAP random values. Every read lane
    // is a real hot op that MUST allocate zero bytes -- the flat _t run table is fixed at construction,
    // countLE / rangeCount are read-only recursive descents that binary-search sorted runs using only
    // local scalars (0 B/op even though the descent is O(log^2 n)). There is NO mutation / clear lane
    // (the member is build-once immutable), which is exactly its static-member contract.
    const mstSrc = new Float64Array(CAP);
    for (let i = 0; i < CAP; i++) mstSrc[i] = (i * 2654435761) & 0xffff;
    const mst = MergeSortTree.build(mstSrc);
    let mstk = 0, mstacc = 0;
    // countLE: a wide-window range-rank over a cycling threshold (the gated Witness op), folded in.
    const stepMstCountLE = () => {
        mstacc = (mstacc + (mst.countLE(1, CAP - 2, mstk & 0xffff) | 0)) | 0;
        mstk = (mstk + 1) | 0;
    };
    // rangeCount: a value-window range-rank over a cycling sub-index-range, folded in.
    const stepMstRangeCount = () => {
        const lo = mstk & (MASK >> 1);
        mstacc = (mstacc + (mst.rangeCount(lo, lo + 100, (mstk & 0xff) << 4, ((mstk & 0xff) << 4) + 8000) | 0)) | 0;
        mstk = (mstk + 1) | 0;
    };

    // WaveletTree: one out-of-loop IMMUTABLE matrix built once over CAP coordinate-compressed values.
    // Every read lane is a real hot op that MUST allocate zero bytes -- the flat _words / _blk / _Z /
    // _remap arrays are fixed at construction, and access / rank / select / quantile / rangeCount are
    // read-only succinct-rank descents using only local scalars (0 B/op even where select does an UPWARD
    // binary-search climb). There is NO mutation / clear lane (the member is build-once immutable).
    const wtSrc = new Float64Array(CAP);
    for (let i = 0; i < CAP; i++) wtSrc[i] = (i * 2654435761) & MASK;   // ~CAP distinct codes
    const wt = WaveletTree.build(wtSrc);
    let wtk = 0, wtacc = 0;
    const stepWtAccess = () => {
        wtacc = (wtacc + (wt.access(wtk & MASK) | 0)) | 0;
        wtk = (wtk + 1) | 0;
    };
    const stepWtRank = () => {
        wtacc = (wtacc + (wt.rank(wtk & MASK, (wtk & MASK) + 1) | 0)) | 0;
        wtk = (wtk + 1) | 0;
    };
    // select: the UPWARD inverse descent (select0 / select1 binary searches over _rank1), folded in.
    const stepWtSelect = () => {
        const r = wt.select(wtk & MASK, 0);
        wtacc = (wtacc + (r === undefined ? 0 : r | 0)) | 0;
        wtk = (wtk + 1) | 0;
    };
    // quantile: the gated Witness op -- k-th smallest over a wide window for a cycling k, folded in.
    const stepWtQuantile = () => {
        wtacc = (wtacc + (wt.quantile(1, CAP - 2, wtk & (MASK >> 1)) | 0)) | 0;
        wtk = (wtk + 1) | 0;
    };
    const stepWtRangeCount = () => {
        const lo = wtk & (MASK >> 1);
        wtacc = (wtacc + (wt.rangeCount(lo, lo + 100, 0, wtk & MASK) | 0)) | 0;
        wtk = (wtk + 1) | 0;
    };

    // CartesianTree: one out-of-loop IMMUTABLE tree built once over CAP seeded values. Every read lane is
    // a real hot op that MUST allocate zero bytes -- the flat _val / _left / _right / _parent / _depth /
    // _up arrays are fixed at construction, and rangeMinIndex / rangeMin / at / parent / left / right /
    // depth are read-only descents / point reads using only local scalars (0 B/op even where
    // rangeMinIndex does the binary-lifting LCA climb). There is NO mutation / clear lane (build-once
    // immutable).
    const ctSrc = new Float64Array(CAP);
    for (let i = 0; i < CAP; i++) ctSrc[i] = (i * 2654435761) & MASK;
    const ct = CartesianTree.build(ctSrc, 'min');
    let ctk = 0, ctacc = 0;
    // rangeMinIndex: the gated Witness op -- a wide-window extreme-index LCA climb over a cycling range.
    const stepCtRangeMinIndex = () => {
        const lo = ctk & (MASK >> 1);
        ctacc = (ctacc + (ct.rangeMinIndex(lo, lo + (CAP >> 1)) | 0)) | 0;
        ctk = (ctk + 1) | 0;
    };
    // rangeMin: the same climb, returning the extreme VALUE (one extra _val read), folded in.
    const stepCtRangeMin = () => {
        const lo = ctk & (MASK >> 1);
        ctacc = (ctacc + (ct.rangeMin(lo, lo + (CAP >> 1)) | 0)) | 0;
        ctk = (ctk + 1) | 0;
    };
    // at: an O(1) point read over the flat _val array, folded in.
    const stepCtAt = () => {
        ctacc = (ctacc + (ct.at(ctk & MASK) | 0)) | 0;
        ctk = (ctk + 1) | 0;
    };
    // parent / left / right / depth: O(1) point reads over the flat structural arrays, folded in.
    const stepCtTopology = () => {
        const i = ctk & MASK;
        ctacc = (ctacc + (ct.parent(i) | 0) + (ct.left(i) | 0) + (ct.right(i) | 0) + (ct.depth(i) | 0)) | 0;
        ctk = (ctk + 1) | 0;
    };

    // LinkCutTree: one out-of-loop forest -- a warmed CAP-node balanced-ish tree (each node linked to its
    // halved index). Every lane is a real hot op that MUST allocate zero bytes: link / cut / evert flip
    // EDGES only (no free-list, no bump allocator), and _splay uses the preallocated _stk scratch (no
    // recursion, no per-op stack). pathAggregate / findRoot / connected are MUTATING reads (they splay),
    // the load-bearing proof that a self-adjusting amortized read allocates zero RETAINED bytes.
    const lct = new LinkCutTree(CAP, 'sum');
    for (let i = 0; i < CAP; i++) lct.setValue(i, (i * 2654435761) & MASK);
    for (let i = 1; i < CAP; i++) lct.link(i, i >> 1);      // a balanced binary-ish tree over [0, CAP)
    let lctk = 0, lctacc = 0;
    // pathAggregate(u): the gated Witness op -- fold over the root-to-u path (SPLAYS u), folded in.
    const stepLctPathAgg = () => {
        lctacc = (lctacc + (lct.pathAggregate(lctk & MASK) | 0)) | 0;
        lctk = (lctk + 1) | 0;
    };
    // pathAggregate(u, v): the two-endpoint fold (everts u, accesses v), folded in.
    const stepLctPathAgg2 = () => {
        lctacc = (lctacc + (lct.pathAggregate(lctk & MASK, (lctk * 40503) & MASK) | 0)) | 0;
        lctk = (lctk + 1) | 0;
    };
    // findRoot: a mutating read that everts nothing but splays the min-depth node, folded in.
    const stepLctFindRoot = () => {
        lctacc = (lctacc + (lct.findRoot(lctk & MASK) | 0)) | 0;
        lctk = (lctk + 1) | 0;
    };
    // connected: two accesses (both splay), folded in.
    const stepLctConnected = () => {
        lctacc = (lctacc + (lct.connected(lctk & MASK, (lctk * 2246822519) & MASK) ? 1 : 0)) | 0;
        lctk = (lctk + 1) | 0;
    };
    // cut + re-link churn: detach a node from its parent then re-link it -- the dynamic-forest hot loop.
    // Node 0 is the root (no parent edge), so cut a non-root leaf-ish node and re-link it to the same
    // parent, keeping the forest shape steady. Flip EDGES only -> 0 B/op.
    const stepLctCutLink = () => {
        const x = 1 + (lctk & (MASK >> 1));                 // a non-root node in [1, CAP/2)
        const p = x >> 1;
        lct.evert(p);                                       // root at p so x's parent edge is p
        lct.cut(x);
        lct.link(x, p);
        lctk = (lctk + 1) | 0;
    };
    // setValue: a mutating value write (access + pull), folded in.
    const stepLctSetValue = () => {
        lct.setValue(lctk & MASK, (lctk * 2654435761) & MASK);
        lctacc = (lctacc + (lct.at(lctk & MASK) | 0)) | 0;
        lctk = (lctk + 1) | 0;
    };

    // EulerTourTree: one out-of-loop UNROOTED forest -- a warmed CAP-vertex balanced-ish tree (each vertex
    // linked to its halved index, so the subtree of vertex x hangs off edge (x, x>>1)). Every lane is a real
    // hot op that MUST allocate zero RETAINED bytes: link / cut flip EDGES only (the arc free-list hands out
    // INDICES, not objects) and split / merge use the preallocated _stk scratch (iterative, no recursion).
    // connected / componentSize / subtreeSize are NON-mutating parent climbs + range reads; subtreeAggregate /
    // componentAggregate return a double (an S7 k=1 box when not inlined -- a TRANSIENT young HeapNumber that
    // measureAllocs, which reads RETAINED bytes, correctly sees as 0). Vertex values are & MASK Smis so the
    // folds stay Smi here; the frac / p31 boxing is gated by the G9 scavenge lanes below.
    const ett = new EulerTourTree(CAP, 'sum');
    for (let i = 0; i < CAP; i++) ett.setValue(i, (i * 2654435761) & MASK);
    for (let i = 1; i < CAP; i++) ett.link(i, i >> 1);     // a balanced binary-ish tree over [0, CAP)
    let ettk = 0, ettacc = 0;
    // subtreeAggregate(v, p): the gated Witness op -- fold v's side of edge (v, v>>1), folded in.
    const stepEttSubtreeAgg = () => {
        const v = 1 + (ettk & (MASK >> 1)); const p = v >> 1;
        ettacc = (ettacc + (ett.subtreeAggregate(v, p) | 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // componentAggregate(v): whole-component fold (parent climb to the tour root), folded in.
    const stepEttComponentAgg = () => {
        ettacc = (ettacc + (ett.componentAggregate(ettk & MASK) | 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // componentSize(v): whole-component vertex count (k=0, returns a Smi count), folded in.
    const stepEttComponentSize = () => {
        ettacc = (ettacc + (ett.componentSize(ettk & MASK) | 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // subtreeSize(v, p): v's-side vertex count (k=0), folded in.
    const stepEttSubtreeSize = () => {
        const v = 1 + (ettk & (MASK >> 1)); const p = v >> 1;
        ettacc = (ettacc + (ett.subtreeSize(v, p) | 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // connected(u, v): two NON-mutating parent climbs (k=0, returns a bool), folded in.
    const stepEttConnected = () => {
        ettacc = (ettacc + (ett.connected(ettk & MASK, (ettk * 2246822519) & MASK) ? 1 : 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // hasEdge(u, v): one NON-mutating arc-table probe (k=0, returns a bool), folded in.
    const stepEttHasEdge = () => {
        const v = 1 + (ettk & (MASK >> 1));
        ettacc = (ettacc + (ett.hasEdge(v, v >> 1) ? 1 : 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // at(v): O(1) value read (k=0 for a Smi value), folded in.
    const stepEttAt = () => {
        ettacc = (ettacc + (ett.at(ettk & MASK) | 0)) | 0;
        ettk = (ettk + 1) | 0;
    };
    // setValue: a mutating value write (write + _pull up the ancestor chain), folded in. int value -> k=0.
    const stepEttSetValue = () => {
        ett.setValue(ettk & MASK, (ettk * 2654435761) & MASK);
        ettk = (ettk + 1) | 0;
    };
    // cut + re-link churn: detach vertex x from its parent x>>1 then re-link the same edge -- the dynamic-
    // forest hot loop. Flips EDGES only (arc free-list of indices) -> 0 retained B/op.
    const stepEttCutLink = () => {
        const x = 1 + (ettk & (MASK >> 1)); const p = x >> 1;
        ett.cut(x, p);
        ett.link(x, p);
        ettk = (ettk + 1) | 0;
    };

    // QuadHeap (the 4-ary preset of BinaryHeap): the SAME four lanes as the BinaryHeap block
    // at the top of phase 2a, each as its OWN closure literal over its OWN instance, counter
    // and accumulator, so the BinaryHeap call sites above stay monomorphic. One out-of-loop
    // heap prefilled to capacity; each lane is a real hot op (or a size-preserving pair) that
    // MUST allocate zero bytes.
    const qinst = new QuadHeap(CAP, 'min');
    for (let i = 0; i < CAP; i++) qinst.push(i, (i * 2654435761) & 0xffff);

    let qtk = (VERSION.length | 0);
    // push/pop churn: pop the extremum, push that id back -> steady full heap.
    const stepQhPushPop = () => {
        const id = qinst.pop();
        qinst.push(id, (qtk * 2654435761) & 0xffff);
        qtk = (qtk + 1) | 0;
    };
    // changeKey: reprioritize a resident id (heap stays full) -> auto-direction sift.
    const stepQhChangeKey = () => {
        qinst.changeKey(qtk & MASK, (qtk * 40503) & 0xffff);
        qtk = (qtk + 1) | 0;
    };
    // remove + push back: addressable delete then re-insert -> steady full heap.
    const stepQhRemove = () => {
        const id = qtk & MASK;
        if (qinst.remove(id)) qinst.push(id, (qtk * 2246822519) & 0xffff);
        qtk = (qtk + 1) | 0;
    };
    // read mix: peek / topKey / keyOf / has folded into an int accumulator.
    let qracc = 0;
    const stepQhRead = () => {
        const id = qtk & MASK;
        qracc = (qracc + qinst.peek() + qinst.topKey() + qinst.keyOf(id) + (qinst.has(id) ? 1 : 0)) | 0;
        qtk = (qtk + 1) | 0;
    };

    // BPlusTree: one full tree of dense integer keys for the reads and the size-preserving writes, and
    // one tree per load. A load step is ONE op, a set or a delete, on its own counter:
    //   SAW   set in hashed order, delete in another hashed order: split, share, fuse, root up and down.
    //   EDGE  set falling, delete rising: prepend, lazy front delete, the first leaf freed.
    //   EXP   set t + 0.5, delete t - 1024 + 0.5, for t = 0, 1, 2 ..: append beside a thin first leaf.
    // SAW and EDGE end each cycle of 2 x 4096 ops empty; EXP holds 1024 entries for ever.
    const bpInst = new BPlusTree(CAP);
    for (let i = 0; i < CAP; i++) bpInst.set(i, (i * 2654435761) & 0xffff);
    const bpFaults = [];                          // everything BPlusTree-specific that went wrong
    let bpk = (VERSION.length | 0), bpacc = 0, bpHits = 0;
    const stepBpGet = () => { bpacc = (bpacc + (bpInst.get(bpk & MASK) | 0)) | 0; bpk = (bpk + 1) | 0; };
    const stepBpSet = () => { bpInst.set(bpk & MASK, (bpk * 2654435761) & 0xffff); bpk = (bpk + 1) | 0; };
    const stepBpDelete = () => {
        const key = (bpk * 40503) & MASK;
        if (bpInst.delete(key)) bpInst.set(key, bpk & 0xffff);
        bpk = (bpk + 1) | 0;
    };
    const stepBpHas = () => { bpacc = (bpacc + (bpInst.has(bpk & MASK) ? 1 : 0)) | 0; bpk = (bpk + 1) | 0; };
    const stepBpRankSelect = () => {
        const j = bpk & MASK;
        bpacc = (bpacc + bpInst.rank(j) + (bpInst.select(j) | 0)) | 0;
        bpk = (bpk + 1) | 0;
    };
    const stepBpNeighbours = () => {
        const j = bpk & MASK;
        const up = bpInst.successor(j), down = bpInst.predecessor(j);
        bpacc = (bpacc + (up === undefined ? 0 : up | 0) + (down === undefined ? 0 : down | 0)) | 0;
        bpk = (bpk + 1) | 0;
    };
    // quiet misses: each answers undefined or false and never throws; an answer is counted and fails the gate.
    const stepBpMiss = () => {
        const far = CAP + (bpk & MASK);
        if (bpInst.get(far) !== undefined || bpInst.has(far) || bpInst.delete(far) ||
            bpInst.select(far) !== undefined || bpInst.select(-1) !== undefined ||
            bpInst.successor(far) !== undefined || bpInst.predecessor(-1 - far) !== undefined) bpHits++;
        bpk = (bpk + 1) | 0;
    };
    const bpSaw = new BPlusTree(CAP), bpEdge = new BPlusTree(CAP), bpExp = new BPlusTree(1025);
    let bpSawK = 0, bpEdgeK = 0, bpExpK = 0;
    const stepBpSaw = () => {
        const j = bpSawK & MASK;
        if ((bpSawK & CAP) === 0) bpSaw.set((j * 2654435761) & MASK, j);
        else bpacc = (bpacc + (bpSaw.delete((j * 40503) & MASK) ? 1 : 0)) | 0;
        bpSawK = (bpSawK + 1) | 0;
    };
    const stepBpEdge = () => {
        const j = bpEdgeK & MASK;
        if ((bpEdgeK & CAP) === 0) bpEdge.set(MASK - j, j);
        else bpacc = (bpacc + (bpEdge.delete(j) ? 1 : 0)) | 0;
        bpEdgeK = (bpEdgeK + 1) | 0;
    };
    const stepBpExp = () => {
        const t = bpExpK >> 1;
        if ((bpExpK & 1) === 0) bpExp.set(t + 0.5, t);
        else bpacc = (bpacc + (bpExp.delete(t - 1023.5) ? 1 : 0)) | 0;
        bpExpK = (bpExpK + 1) | 0;
    };
    // The size a load tree must have after k ops: a lane whose writes do nothing cannot read 0 B/op unseen.
    const bpCheckHeld = (what, tree, k, exp) => {
        const at = k & (2 * CAP - 1);
        const want = exp ? 1024 + (k & 1) : at <= CAP ? at : 2 * CAP - at;
        if (tree.size !== want) bpFaults.push(what + ' tree holds ' + tree.size + ' after ' + k + ' ops, want ' + want);
    };

    // ---- G9: frac + p31 value-fill lanes, MINOR-GC gated (stage G, v1.4.0) --
    // The 1.3.0 audit's boxing defects fire only when a NON-Smi double crosses a
    // fold: F3 (LinkCutTree _pull), F4 (SegmentTree / SegmentTree2D / PersistentSeg-
    // Tree: a shared branch that mixed the sum with a returned gcd), F10 (Treap
    // successor, WaveletTree quantile). Every prior torture
    // input is a `& 0xffff` Smi, so those defects were invisible here. The box is
    // TRANSIENT (a young HeapNumber, scavenged), so measureAllocs (RETAINED bytes)
    // reads ~0 for it -- the WRONG instrument. These lanes are gated by a MINOR-GC
    // (scavenge) count over a fixed window instead (see the g9Gate loop below), with
    // the S7k per-lane k budget: a clean int lane reads ~0, a one-box control reads far
    // above the k=0 ZERO budget, WaveletTree.quantile's single S7 return box PASSES its
    // k=1 budget, and the multi-box F3 / F4 / F10 frac / p31 lanes read hundreds -> RED
    // on 1.3.0 (the expected stage-G red). Ordered-map lanes are KEYED by the kind input
    // (F10 blindness fix); the SegmentTree lanes are INT-warmed first (else the
    // monomorphic-frac path optimizes to 0 in torture and is blind to F4).
    const g9Frac = new Float64Array(4096);
    const g9P31 = new Float64Array(4096);
    const g9Int = new Float64Array(4096);
    for (let gi = 0; gi < 4096; gi++) { const s = (gi * 2654435761 >>> 0) & 0xffff; g9Int[gi] = s; g9Frac[gi] = s + 0.37; g9P31[gi] = 2 ** 31 + s; }
    const G9MASK = 4095;
    let g9k = 0, g9acc = 0;

    // A one-box control (teeth): exactly one HeapNumber per op. MUST exceed the
    // scavenge budget, proving the minor-GC instrument can see a single box.
    const g9Box = [{}];
    const stepG9OneBox = () => { g9Box[0] = g9Frac[g9k & G9MASK]; g9acc = (g9acc + (g9Box[0] | 0)) | 0; g9k = (g9k + 1) | 0; };
    // A clean int control: no double crosses a fold. MUST stay at ~0.
    const stepG9Clean = () => { g9acc = (g9acc + (g9Int[g9k & G9MASK] | 0)) | 0; g9k = (g9k + 1) | 0; };

    // LinkCutTree (F3): setValue + at over a frac / p31 path.
    function g9MakeLct(vals) {
        const t = new LinkCutTree(4096, 'sum');
        for (let i = 0; i < 4096; i++) t.setValue(i, vals[i]);
        for (let i = 1; i < 4096; i++) t.link(i, i - 1);
        return t;
    }
    const g9LctFrac = g9MakeLct(g9Frac), g9LctP31 = g9MakeLct(g9P31);
    // setValue only (k=1: one double ARG). Do NOT also read at() -- that would cross a
    // second double (a k=2 lane) while the report declares k=1 (nit b).
    const stepG9LctFracSetValue = () => { g9LctFrac.setValue(g9k & G9MASK, g9Frac[g9k & G9MASK]); g9acc = (g9acc + (g9k & G9MASK)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9LctP31SetValue = () => { g9LctP31.setValue(g9k & G9MASK, g9P31[g9k & G9MASK]); g9acc = (g9acc + (g9k & G9MASK)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9LctFracPathAgg = () => { g9acc = (g9acc + (g9LctFrac.pathAggregate(g9k & G9MASK, (g9k * 3 + 7) & G9MASK) | 0)) | 0; g9k = (g9k + 1) | 0; };

    // EulerTourTree (v1.5.0): the folds + setValue over a frac / p31 chain. ETT uses slot-form internals
    // from day one (the `_acc` accumulator slot + per-kind `_pull` stores, no tagged phi), so these lanes
    // carry ONLY the S7 boundary box: setValue[frac/p31] is one double ARG (k=1), subtreeAggregate /
    // componentAggregate return one double (k=1). Each stays WITHIN its k=1 budget (no internal multi-box
    // defect like F3), so all ETT lanes are hard GREEN -- the proof ETT was born box-clean.
    function g9MakeEtt(vals) {
        const t = new EulerTourTree(4096, 'sum');
        for (let i = 0; i < 4096; i++) t.setValue(i, vals[i]);
        for (let i = 1; i < 4096; i++) t.link(i, i - 1);       // a chain so subtreeAggregate(v, v-1) is valid
        return t;
    }
    const g9EttFrac = g9MakeEtt(g9Frac), g9EttP31 = g9MakeEtt(g9P31);
    // setValue only (k=1: one double ARG). Do NOT also read a fold -- that would cross a second double.
    const stepG9EttFracSetValue = () => { g9EttFrac.setValue(g9k & G9MASK, g9Frac[g9k & G9MASK]); g9acc = (g9acc + (g9k & G9MASK)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9EttP31SetValue = () => { g9EttP31.setValue(g9k & G9MASK, g9P31[g9k & G9MASK]); g9acc = (g9acc + (g9k & G9MASK)) | 0; g9k = (g9k + 1) | 0; };
    // subtreeAggregate / componentAggregate: the returned double is the single S7 box (k=1).
    const stepG9EttFracSubtreeAgg = () => { const v = 1 + (g9k & (G9MASK >> 1)); g9acc = (g9acc + (g9EttFrac.subtreeAggregate(v, v - 1) | 0)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9EttFracComponentAgg = () => { g9acc = (g9acc + (g9EttFrac.componentAggregate(g9k & G9MASK) | 0)) | 0; g9k = (g9k + 1) | 0; };


    // SegmentTree2D (F4): rectangle query over a frac / p31 grid.
    function g9MakeSt2(vals) { const s = new SegmentTree2D(64, 64, 'sum'); for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) s.update(r, c, vals[(r * 64 + c) & G9MASK]); return s; }
    const g9St2Frac = g9MakeSt2(g9Frac), g9St2P31 = g9MakeSt2(g9P31);
    const stepG9St2FracQuery = () => { const r = g9k & 63, c = (g9k >> 6) & 63; g9acc = (g9acc + (g9St2Frac.query(r, c, r + 8 < 64 ? r + 8 : 63, c + 8 < 64 ? c + 8 : 63) | 0)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9St2P31Query = () => { const r = g9k & 63, c = (g9k >> 6) & 63; g9acc = (g9acc + (g9St2P31.query(r, c, r + 8 < 64 ? r + 8 : 63, c + 8 < 64 ? c + 8 : 63) | 0)) | 0; g9k = (g9k + 1) | 0; };

    // PersistentSegTree (F4): path-copy update over a frac / p31 seed.
    function g9MakePst(vals) { const seed = new Float64Array(4096); for (let i = 0; i < 4096; i++) seed[i] = vals[i]; return PersistentSegTree.build(seed, 4096, 'sum'); }
    const g9PstFrac = g9MakePst(g9Frac), g9PstP31 = g9MakePst(g9P31);
    const stepG9PstFracUpdate = () => { if (g9PstFrac.versions >= g9PstFrac.versionCapacity) g9PstFrac.clear(); g9acc = (g9acc + (g9PstFrac.update(g9PstFrac.versions - 1, g9k & G9MASK, g9Frac[g9k & G9MASK]) | 0)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9PstP31Update = () => { if (g9PstP31.versions >= g9PstP31.versionCapacity) g9PstP31.clear(); g9acc = (g9acc + (g9PstP31.update(g9PstP31.versions - 1, g9k & G9MASK, g9P31[g9k & G9MASK]) | 0)) | 0; g9k = (g9k + 1) | 0; };

    // Treap (F10): successor over KIND-VALUED KEYS (fill set(v, i), query successor(v)).
    // Dense integer keys always return a Smi and hide the box -- key with the kind.
    function g9MakeTreap(vals) { const t = new Treap(8192); for (let i = 0; i < 4096; i++) t.set(vals[i], i); return t; }
    const g9TrFrac = g9MakeTreap(g9Frac), g9TrP31 = g9MakeTreap(g9P31);
    const stepG9TreapFracSucc = () => { const v = g9TrFrac.successor(g9Frac[g9k & G9MASK]); g9acc = (g9acc + (v === undefined ? 0 : v | 0)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9TreapP31Succ = () => { const v = g9TrP31.successor(g9P31[g9k & G9MASK]); g9acc = (g9acc + (v === undefined ? 0 : v | 0)) | 0; g9k = (g9k + 1) | 0; };

    // WaveletTree (F10): quantile over a frac / p31 sequence.
    function g9MakeWt(vals) { const src = new Float64Array(4096); for (let i = 0; i < 4096; i++) src[i] = vals[i]; return WaveletTree.build(src); }
    const g9WtFrac = g9MakeWt(g9Frac), g9WtP31 = g9MakeWt(g9P31);
    const stepG9WtFracQuantile = () => { const lo = g9k & 2047; g9acc = (g9acc + (g9WtFrac.quantile(lo, lo + 50, 3) | 0)) | 0; g9k = (g9k + 1) | 0; };
    const stepG9WtP31Quantile = () => { const lo = g9k & 2047; g9acc = (g9acc + (g9WtP31.quantile(lo, lo + 50, 3) | 0)) | 0; g9k = (g9k + 1) | 0; };

    // QuadHeap: push/pop over frac / p31 keys and changeKey over frac keys. The key is read from
    // a Float64Array slot and handed straight to push / changeKey; pop returns an id (a Smi) and
    // only ids are folded into g9acc, so the lane body itself sinks no double. One full heap per
    // lane (4096 resident ids): push/pop re-inserts the popped id, so every id stays resident and
    // changeKey never meets a non-member. The changeKey key index is offset by the pass number
    // (g9k >> 12, times an odd step), so an id gets a DIFFERENT key on every pass -- a fixed
    // id -> key map would make every pass after the first a no-sift no-op. Budget k=0 (the
    // ROADMAP ZERO, 2): in this normal-tier process push / changeKey and the _siftUp / _siftDown
    // they hand the key to inline into the lane, so no key double crosses a non-inlined call and
    // the lanes read 0 scavenges -- one box per op would read oneBox and fail.
    function g9MakeQuad(vals) { const h = new QuadHeap(4096, 'min'); for (let i = 0; i < 4096; i++) h.push(i, vals[i]); return h; }
    const g9QhFrac = g9MakeQuad(g9Frac), g9QhP31 = g9MakeQuad(g9P31), g9QhCk = g9MakeQuad(g9Frac);
    const stepG9QhFracPushPop = () => { const id = g9QhFrac.pop(); g9QhFrac.push(id, g9Frac[g9k & G9MASK]); g9acc = (g9acc + id) | 0; g9k = (g9k + 1) | 0; };
    const stepG9QhP31PushPop = () => { const id = g9QhP31.pop(); g9QhP31.push(id, g9P31[g9k & G9MASK]); g9acc = (g9acc + id) | 0; g9k = (g9k + 1) | 0; };
    const stepG9QhFracChangeKey = () => { const id = g9k & G9MASK; g9QhCk.changeKey(id, g9Frac[(g9k + (g9k >> 12) * 1031) & G9MASK]); g9acc = (g9acc + id) | 0; g9k = (g9k + 1) | 0; };

    // BPlusTree: key AND value are fractional (or past 2^31), read from Float64Array slots and handed
    // straight to set / delete; only a boolean comes back, so the lane body itself sinks no double.
    // set[..] overwrites in place on a full tree, with a new value on every pass (the QuadHeap offset);
    // SAW / EDGE / EXP are the loads of phase 2a on trees of their own. Budget k=0: the doors store the
    // numbers in a typed-array slot, so a box or an object made by a write is one object per op and red.
    // What these lanes cannot see: an argument passed on to a body that V8 inlines here costs nothing.
    // The lanes that keep the bodies out of line are in test/perf.
    function g9MakeBp(vals) {
        const t = new BPlusTree(4096);
        for (let i = 0; i < 4096; i++) t.set(vals[i], vals[i]);
        return t;
    }
    const g9BpSetFrac = g9MakeBp(g9Frac), g9BpSetP31 = g9MakeBp(g9P31);
    const g9BpSaw = new BPlusTree(4096), g9BpEdge = new BPlusTree(4096), g9BpExp = new BPlusTree(1025);
    const g9Rising = g9Frac.slice().sort();
    let g9BpSawK = 0, g9BpEdgeK = 0, g9BpExpK = 0;
    const stepG9BpFracSet = () => {
        g9BpSetFrac.set(g9Frac[g9k & G9MASK], g9Frac[(g9k + (g9k >> 12) * 1031) & G9MASK]);
        g9k = (g9k + 1) | 0;
    };
    const stepG9BpP31Set = () => {
        g9BpSetP31.set(g9P31[g9k & G9MASK], g9P31[(g9k + (g9k >> 12) * 1031) & G9MASK]);
        g9k = (g9k + 1) | 0;
    };
    const stepG9BpSaw = () => {
        const j = g9BpSawK & G9MASK;
        if ((g9BpSawK & 4096) === 0) g9BpSaw.set(g9Frac[j], g9Frac[j]);
        else g9acc = (g9acc + (g9BpSaw.delete(g9Frac[(j * 40503) & G9MASK]) ? 1 : 0)) | 0;
        g9BpSawK = (g9BpSawK + 1) | 0;
    };
    const stepG9BpEdge = () => {
        const j = g9BpEdgeK & G9MASK;
        if ((g9BpEdgeK & 4096) === 0) g9BpEdge.set(g9Rising[4095 - j], g9Frac[j]);
        else g9acc = (g9acc + (g9BpEdge.delete(g9Rising[j]) ? 1 : 0)) | 0;
        g9BpEdgeK = (g9BpEdgeK + 1) | 0;
    };
    const stepG9BpExp = () => {
        const t = g9BpExpK >> 1;
        if ((g9BpExpK & 1) === 0) g9BpExp.set(t + 0.5, g9Frac[t & G9MASK]);
        else g9acc = (g9acc + (g9BpExp.delete(t - 1023.5) ? 1 : 0)) | 0;
        g9BpExpK = (g9BpExpK + 1) | 0;
    };

    // CONTROL (teeth): a lane that MUST allocate RETAINED bytes -- measureAllocs
    // reports per-call RETAINED heap growth (min over batches), so the control
    // pushes into a live array that grows every call. The instrument has to report
    // > 0 bytes for it, or the 0 B/op verdict on the real lanes is worthless (a
    // blind measureAllocs that always read 0 would pass a regressed member). This
    // is the T9-style control: the allocation MUST be caught.
    const controlSink = [];
    const stepControlAlloc = () => {
        controlSink.push({ v: fk & 0xffff }); // a fresh RETAINED object every call
        fk = (fk + 1) | 0;
    };

    let allocBytes = 0;
    for (const step of [stepPushPop, stepChangeKey, stepRemove, stepRead,
        stepQhPushPop, stepQhChangeKey, stepQhRemove, stepQhRead,
        stepUpdate, stepPrefix, stepAt, stepRangeSum, stepSet,
        stepSegUpdate, stepSegQuery, stepSegAt,
        stepSlGet, stepSlSet, stepSlDelete, stepSlSuccessor,
        stepTrGet, stepTrSet, stepTrDelete, stepTrRankSelect, stepTrSuccessor,
        stepScGet, stepScSet, stepScDelete, stepScRankSelect, stepScSuccessor, stepScRebuild,
        stepMmhPopMin, stepMmhPopMax, stepMmhMixed, stepMmhRead,
        stepSpGet, stepSpWorkingSet, stepSpSet, stepSpDelete, stepSpSuccessor,
        stepBinhPopMin, stepBinhRead, stepBinhMeld,
        stepPhPopMin, stepPhDecreaseKey, stepPhRemove, stepPhRead, stepPhMeld,
        stepFhPopMin, stepFhDecreaseKey, stepFhRemove, stepFhRead, stepFhMeld,
        stepF2Update, stepF2RectSum, stepF2Prefix, stepF2At, stepF2Set,
        stepSt2Update, stepSt2Query, stepSt2At,
        stepSaGet, stepSaRankSelect, stepSaSet, stepSaSuccessor,
        stepPstQuery, stepPstAt, stepPstUpdate,
        stepMstCountLE, stepMstRangeCount,
        stepWtAccess, stepWtRank, stepWtSelect, stepWtQuantile, stepWtRangeCount,
        stepCtRangeMinIndex, stepCtRangeMin, stepCtAt, stepCtTopology,
        stepLctPathAgg, stepLctPathAgg2, stepLctFindRoot, stepLctConnected, stepLctCutLink, stepLctSetValue,
        stepEttSubtreeAgg, stepEttComponentAgg, stepEttComponentSize, stepEttSubtreeSize, stepEttConnected, stepEttHasEdge, stepEttAt, stepEttSetValue, stepEttCutLink,
        stepBpGet, stepBpSet, stepBpDelete, stepBpHas, stepBpRankSelect, stepBpNeighbours,
        stepBpSaw, stepBpEdge, stepBpExp, stepBpMiss]) {
        const r = measureAllocs(step, { iterations: 100000, batches: 8 });
        const bpc = r.bytesPerCall === null ? 0 : r.bytesPerCall;
        const b = Math.max(0, Math.round(bpc));
        if (b > allocBytes) allocBytes = b;
    }
    // forEach is O(n) per call (n = CAP = 4096) -- a far heavier body than the
    // O(log n) lanes above, so the two forEach lanes get their own (smaller)
    // iteration budget. rangeIter walks a window and drives the generator protocol,
    // so it shares that smaller budget. The gate is identical: 0 B/op or the whole
    // verdict fails.
    for (const step of [stepForEach, stepSegForEach, stepSlRangeIter, stepTrForEach, stepTrRangeIter,
        stepScForEach, stepScRangeIter, stepSpForEach, stepSpRangeIter, stepBinhForEach, stepPhForEach, stepFhForEach,
        stepF2ForEach, stepSt2ForEach,
        stepSaDeleteInsert, stepSaForEach, stepSaRangeIter]) {
        const r = measureAllocs(step, { iterations: 3000, batches: 8 });
        const bpc = r.bytesPerCall === null ? 0 : r.bytesPerCall;
        const b = Math.max(0, Math.round(bpc));
        if (b > allocBytes) allocBytes = b;
    }
    // G9: minor-GC (scavenge) gate over the frac / p31 lanes. countG9 runs a fixed
    // window and returns the scavenge delta (transient boxes are young -> scavenged,
    // so a scavenge count is the RIGHT instrument, unlike measureAllocs). The clean
    // int control must stay <= G9_BUDGET and the one-box control must EXCEED it (the
    // gate has teeth); a frac / p31 lane that exceeds it is RED. The window is large
    // enough that the pinned new-space (the bootstrap re-execs to pin it) separates 0
    // from a box cleanly.
    const G9_ITERS = 4000000;          // large enough that the pinned new-space
    async function countG9(step) {
        for (let i = 0; i < 100000; i++) step();            // warm-up (in-process)
        await new Promise((r) => setTimeout(r, 50));
        const lo = g9MinorNow();
        for (let i = 0; i < G9_ITERS; i++) step();
        await new Promise((r) => setTimeout(r, 50));
        return g9MinorNow() - lo;
    }
    // The one-box control calibrates the scale; re-measured after the lanes for drift.
    const g9CleanScav = await countG9(stepG9Clean);
    const g9OneBox = await countG9(stepG9OneBox);
    // S7k budget: k=0 is the ROADMAP ZERO (2) so any box on a clean path fails; k>=1 is
    // floor((k + 0.5) * oneBox), so box k+1 always fails (the corrected amendment). torture
    // is a NORMAL-tier process (no --max-inlined-bytecode-size=0), so per-shard k uses the
    // normal count. WaveletTree.quantile returns one double (k=1) -> its single box PASSES;
    // the multi-box F3 / F4 / F10 lanes read >> k and FAIL.
    const G9_ZERO = 2;                            // the k=0 budget (ROADMAP ZERO)
    const g9Budget = (k) => (k === 0 ? G9_ZERO : Math.floor((k + 0.5) * g9OneBox));
    // DEFERRED (ROADMAP 8.4), the SAME policy + F-ids as test/perf/Kinds.mjs DEFERRED, keyed the
    // same way. torture is a normal-tier process, so only the F10 Treap.successor lanes are still
    // RED here (F3 / F4 closed LCT / 2D / PST). A deferred-RED lane PASSES and is printed as DEFER;
    // a deferred lane that turns GREEN FAILS ("remove from DEFERRED"), so the list only shrinks.
    // 1.4.1 emptied this list: F10 (Treap.successor integer slot + `K[bs]` return) is closed, so
    // the former Treap.successor deferrals are now hard GREEN lanes under the normal-tier budget.
    const G9_DEFERRED = new Map([]);
    const g9Report = [];
    let g9Red = 0;
    let g9Undefer = 0;                            // deferred lanes that went GREEN (must be removed)
    for (const [name, step, k] of [
        ['LCT.setValue[frac]', stepG9LctFracSetValue, 1], ['LCT.setValue[p31]', stepG9LctP31SetValue, 1],
        ['LCT.pathAggregate[frac]', stepG9LctFracPathAgg, 1],
        ['SegmentTree2D.query[frac]', stepG9St2FracQuery, 1], ['SegmentTree2D.query[p31]', stepG9St2P31Query, 1],
        ['PST.update[frac]', stepG9PstFracUpdate, 1], ['PST.update[p31]', stepG9PstP31Update, 1],
        ['Treap.successor[frac]', stepG9TreapFracSucc, 1], ['Treap.successor[p31]', stepG9TreapP31Succ, 1],
        ['WaveletTree.quantile[frac]', stepG9WtFracQuantile, 1], ['WaveletTree.quantile[p31]', stepG9WtP31Quantile, 1],
        ['QuadHeap.push/pop[frac]', stepG9QhFracPushPop, 0], ['QuadHeap.push/pop[p31]', stepG9QhP31PushPop, 0],
        ['QuadHeap.changeKey[frac]', stepG9QhFracChangeKey, 0],
        ['ETT.setValue[frac]', stepG9EttFracSetValue, 1], ['ETT.setValue[p31]', stepG9EttP31SetValue, 1],
        ['ETT.subtreeAggregate[frac]', stepG9EttFracSubtreeAgg, 1], ['ETT.componentAggregate[frac]', stepG9EttFracComponentAgg, 1],
        ['BPlusTree.set[frac]', stepG9BpFracSet, 0], ['BPlusTree.set[p31]', stepG9BpP31Set, 0],
        ['BPlusTree.SAW[frac]', stepG9BpSaw, 0], ['BPlusTree.EDGE[frac]', stepG9BpEdge, 0],
        ['BPlusTree.EXP[frac]', stepG9BpExp, 0]]) {
        const scav = await countG9(step);
        const budget = g9Budget(k);
        const red = scav > budget;
        const fid = G9_DEFERRED.get(name);
        if (fid) {
            if (red) g9Report.push(name + '(k' + k + ')=' + scav + '/' + budget + '(DEFER ' + fid + ')');
            else { g9Undefer++; g9Report.push(name + '(k' + k + ')=' + scav + '/' + budget + '(UNDEFER ' + fid + ' -- GREEN, remove)'); }
        } else {
            if (red) g9Red++;
            g9Report.push(name + '(k' + k + ')=' + scav + '/' + budget + (red ? '(RED)' : ''));
        }
    }
    // Blocker 5: re-measure the one-box control AFTER the lanes; fail on > 25% scale drift.
    const g9OneBoxLate = await countG9(stepG9OneBox);
    const g9Drift = Math.abs(g9OneBoxLate - g9OneBox);
    const g9DriftOk = g9Drift <= 0.25 * g9OneBox;
    // Flag assert (stage-G QA item 3): G9 is only trustworthy on a pinned new-space with
    // allocation-site pretenuring off. The re-exec above guarantees both, but assert the
    // EFFECTIVE (last-value) flags here so a future caller that bypasses the bootstrap fails
    // closed instead of silently drifting.
    const g9FlagsOk = torturePinsOk(parseFlags(process.execArgv));
    // The gate has teeth iff the one-box control exceeds the k=0 budget AND the clean
    // int control does not. If either fails, the G9 instrument is untrustworthy.
    const g9TeethOk = g9OneBox > G9_ZERO && g9CleanScav <= G9_ZERO && g9DriftOk;
    if (g9acc === 0x7fffffff) throw new Error('unreachable'); // keep g9acc live
    if (racc === 0x7fffffff) throw new Error('unreachable'); // keep racc live
    if (facc === 0x7fffffff) throw new Error('unreachable'); // keep facc live
    if (feAcc === 0x7fffffff) throw new Error('unreachable'); // keep feAcc live
    if (sacc === 0x7fffffff) throw new Error('unreachable'); // keep sacc live
    if (sfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep sfeAcc live
    if (lacc === 0x7fffffff) throw new Error('unreachable'); // keep lacc live
    if (tracc === 0x7fffffff) throw new Error('unreachable'); // keep tracc live
    if (trfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep trfeAcc live
    if (scacc === 0x7fffffff) throw new Error('unreachable'); // keep scacc live
    if (scfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep scfeAcc live
    if (macc === 0x7fffffff) throw new Error('unreachable'); // keep macc live
    if (spacc === 0x7fffffff) throw new Error('unreachable'); // keep spacc live
    if (spfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep spfeAcc live
    if (bhacc === 0x7fffffff) throw new Error('unreachable'); // keep bhacc live
    if (bhfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep bhfeAcc live
    if (phacc === 0x7fffffff) throw new Error('unreachable'); // keep phacc live
    if (phfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep phfeAcc live
    if (fhacc === 0x7fffffff) throw new Error('unreachable'); // keep fhacc live
    if (fhfeAcc === 0x7fffffff) throw new Error('unreachable'); // keep fhfeAcc live
    if (f2acc === 0x7fffffff) throw new Error('unreachable'); // keep f2acc live
    if (f2feAcc === 0x7fffffff) throw new Error('unreachable'); // keep f2feAcc live
    if (st2acc === 0x7fffffff) throw new Error('unreachable'); // keep st2acc live
    if (st2feAcc === 0x7fffffff) throw new Error('unreachable'); // keep st2feAcc live
    if (saacc === 0x7fffffff) throw new Error('unreachable'); // keep saacc live
    if (safeAcc === 0x7fffffff) throw new Error('unreachable'); // keep safeAcc live
    if (psacc === 0x7fffffff) throw new Error('unreachable'); // keep psacc live
    if (mstacc === 0x7fffffff) throw new Error('unreachable'); // keep mstacc live
    if (wtacc === 0x7fffffff) throw new Error('unreachable'); // keep wtacc live
    if (ctacc === 0x7fffffff) throw new Error('unreachable'); // keep ctacc live
    if (lctacc === 0x7fffffff) throw new Error('unreachable'); // keep lctacc live
    if (ettacc === 0x7fffffff) throw new Error('unreachable'); // keep ettacc live
    if (qracc === 0x7fffffff) throw new Error('unreachable'); // keep qracc live
    if (bpHits > 0) bpFaults.push(bpHits + ' misses gave an answer');
    bpCheckHeld('SAW', bpSaw, bpSawK, false);
    bpCheckHeld('EDGE', bpEdge, bpEdgeK, false);
    bpCheckHeld('EXP', bpExp, bpExpK, true);
    bpCheckHeld('SAW[frac]', g9BpSaw, g9BpSawK, false);
    bpCheckHeld('EDGE[frac]', g9BpEdge, g9BpEdgeK, false);
    bpCheckHeld('EXP[frac]', g9BpExp, g9BpExpK, true);
    const allocOk = allocBytes === 0;

    // The control MUST be detected as allocating (teeth). If it reads 0, the
    // instrument is blind and the whole gate is void.
    const cr = measureAllocs(stepControlAlloc, { iterations: 50000, batches: 8 });
    const controlBytes = cr.bytesPerCall === null ? 0 : Math.max(0, Math.round(cr.bytesPerCall));
    if (controlSink.length === -1) throw new Error('unreachable'); // keep controlSink live
    const controlOk = controlBytes > 0;

    // ---- phase 2b: GC budget over a steady-state window --------------------
    // A representative churn mix on the out-of-loop heap: push/pop every op, a
    // changeKey every 8th, a remove+push every 64th. Steady full heap, zero alloc.
    const gc = new GcProfiler().start();
    let sink = racc | 0;
    for (let i = 0; i < HOT; i++) {
        const id = inst.pop();
        inst.push(id, (i * 2654435761) & 0xffff);
        if ((i & 7) === 0) inst.changeKey(i & MASK, (i * 40503) & 0xffff);
        if ((i & 63) === 0) { const rid = i & MASK; if (inst.remove(rid)) inst.push(rid, i & 0xffff); }
        // Fenwick churn every op: an update (balanced +/-) and a prefix read, plus
        // an at/rangeSum every 8th. Steady tree, zero alloc.
        fen.update(i & MASK, (i & 1) ? 1 : -1);
        sink = (sink + id + (fen.prefix(i & MASK) | 0)) | 0;
        if ((i & 7) === 0) sink = (sink + (fen.at(i & MASK) | 0)) | 0;
        if ((i & 63) === 0) { const lo = i & (MASK >> 1); sink = (sink + (fen.rangeSum(lo, lo + 100) | 0)) | 0; }
        // SegmentTree churn every op: an absolute bounded update and a windowed
        // query, plus an at every 8th. Steady tree, zero alloc.
        seg.update(i & MASK, i & 0xffff);
        { const lo = i & (MASK >> 1); sink = (sink + (seg.query(lo, lo + 100) | 0)) | 0; }
        if ((i & 7) === 0) sink = (sink + (seg.at(i & MASK) | 0)) | 0;
        // SkipList churn every op: an in-place value set and a get, plus a
        // delete+re-set every 64th (pool alloc/free) and a successor every 8th.
        // Steady tower, zero alloc.
        sl.set(i & HMASK, i & 0xffff);
        sink = (sink + (sl.get(i & HMASK) | 0)) | 0;
        if ((i & 7) === 0) { const v = sl.successor(i & HMASK); sink = (sink + (v === undefined ? 0 : v | 0)) | 0; }
        if ((i & 63) === 0) { const key = i & HMASK; if (sl.delete(key)) sl.set(key, i & 0xffff); }
        // Treap churn every op: an in-place value set, a get and a rank, plus a
        // delete+re-set every 64th (pool free/alloc + recursive merge) and a
        // select+successor every 8th. Steady tree, zero alloc.
        tr.set(i & HMASK, i & 0xffff);
        sink = (sink + (tr.get(i & HMASK) | 0) + (tr.rank(i & HMASK) | 0)) | 0;
        if ((i & 7) === 0) {
            const sv = tr.select(i & (HMASK >> 1));
            const su = tr.successor(i & HMASK);
            sink = (sink + (sv === undefined ? 0 : sv | 0) + (su === undefined ? 0 : su | 0)) | 0;
        }
        if ((i & 63) === 0) { const key = i & HMASK; if (tr.delete(key)) tr.set(key, i & 0xffff); }
        // Scapegoat churn every op: an in-place value set, a get and a rank, plus a
        // delete+re-set every 64th (free/alloc + recursive delete) and a select+successor
        // every 8th. A rebuild-heavy ascending-insert step every op keeps the _rebuild path
        // hot inside the GC window. Steady trees, zero alloc.
        sc.set(i & HMASK, i & 0xffff);
        sink = (sink + (sc.get(i & HMASK) | 0) + (sc.rank(i & HMASK) | 0)) | 0;
        if ((i & 7) === 0) {
            const sv = sc.select(i & (HMASK >> 1));
            const su = sc.successor(i & HMASK);
            sink = (sink + (sv === undefined ? 0 : sv | 0) + (su === undefined ? 0 : su | 0)) | 0;
        }
        if ((i & 63) === 0) { const key = i & HMASK; if (sc.delete(key)) sc.set(key, i & 0xffff); }
        if (scReb.size >= 511) scReb.clear();
        scReb.set(i, i & 0xffff); // ascending -> forces repeated subtree rebuilds
        // MinMaxHeap churn every op: pop the min and push a fresh id/key back (steady full
        // heap), plus a popMax+push every 8th (the other trickle-down) and a peek-both every
        // 64th. Steady DEPQ, zero alloc.
        { const id = mmh.popMin(); mmh.push(id, (i * 2654435761) & 0xffff); sink = (sink + id) | 0; }
        if ((i & 7) === 0) { const id = mmh.popMax(); mmh.push(id, (i * 40503) & 0xffff); sink = (sink + id) | 0; }
        if ((i & 63) === 0) sink = (sink + mmh.peekMin() + mmh.peekMax()) | 0;
        // SplayTree churn every op: an in-place value set and a get (which SPLAYS -- keeps the
        // restructuring hot inside the GC window), plus a working-set get every op (small hot
        // set), a successor every 8th and a delete+re-set every 64th (pool free/alloc + splay-
        // join). Steady tree, zero alloc even though every read restructures.
        sp.set(i & HMASK, i & 0xffff);
        sink = (sink + (sp.get(i & HMASK) | 0) + (sp.get(i & 15) | 0)) | 0;
        if ((i & 7) === 0) { const v = sp.successor(i & HMASK); sink = (sink + (v === undefined ? 0 : v | 0)) | 0; }
        if ((i & 63) === 0) { const key = i & HMASK; if (sp.delete(key)) sp.set(key, i & 0xffff); }
        // BinomialHeap churn every op: popMin then push a fresh id/key back (steady full heap),
        // exercising the union binary-carry + the child-reverse/remeld/rescan. A meld+arena-churn
        // round fires SPARSELY (every 8192nd) on a fresh tiny arena: meld two arena-siblings then
        // drain the result, proving meld runs inside the GC window with NO major collection. The
        // cadence is sparse so the tiny transient arenas stay in new space (scavenged, never
        // promoted) -- no major GC. Steady heap otherwise, zero alloc.
        { const id = binh.popMin(); binh.push(id, (i * 2654435761) & 0xffff); sink = (sink + id) | 0; }
        if ((i & 63) === 0) sink = (sink + binh.peekMin()) | 0;
        if ((i & 8191) === 0) {
            const [ca, cb] = BinomialHeap.arena(128, 'min', 2);
            for (let k = 0; k < 64; k++) ca.push(k, (k * 2654435761) & 0xffff);
            for (let k = 0; k < 64; k++) cb.push(k + 64, (k * 40503) & 0xffff);
            ca.meld(cb); // consumes cb; O(log n) root relink
            while (ca.size > 0) sink = (sink + ca.popMin()) | 0;
        }
        // PairingHeap churn every op: popMin then push a fresh id/key back (steady full heap),
        // exercising the two-pass combine (popMin) + the O(1) root-link (push). A decreaseKey every
        // 8th (O(1) cut + link) and a remove+re-push every 64th (cut + two-pass-combine of children).
        // A meld+arena-churn round fires SPARSELY (every 8192nd) on a fresh tiny arena: meld two
        // arena-siblings then drain -- proving the O(1) meld runs inside the GC window with NO major
        // collection (the transient arenas stay in new space). Steady heap otherwise, zero alloc.
        { const id = ph.popMin(); ph.push(id, (i * 2654435761) & 0xffff); sink = (sink + id) | 0; }
        if ((i & 7) === 0) ph.decreaseKey(i & MASK, -((i >>> 3) + 1));
        if ((i & 63) === 0) { const rid = i & MASK; if (ph.remove(rid)) ph.push(rid, i & 0xffff); }
        if ((i & 8191) === 0) {
            const [pa, pb] = PairingHeap.arena(128, 'min', 2);
            for (let k = 0; k < 64; k++) pa.push(k, (k * 2654435761) & 0xffff);
            for (let k = 0; k < 64; k++) pb.push(k + 64, (k * 40503) & 0xffff);
            pa.meld(pb); // consumes pb; O(1) root relink
            while (pa.size > 0) sink = (sink + pa.popMin()) | 0;
        }
        // FibonacciHeap churn every op: popMin then push a fresh id/key back (steady full heap),
        // exercising the degree consolidation (popMin) + the O(1) root splice (push). A decreaseKey
        // every 8th (cut + cascading cut) and a remove+re-push every 64th (cut + splice-children
        // consolidation). A meld+arena-churn round fires SPARSELY (every 8192nd) on a fresh tiny
        // arena: meld two arena-siblings then drain -- proving the O(1) meld runs inside the GC window
        // with NO major collection (the transient arenas stay in new space). Steady, zero alloc.
        { const id = fh.popMin(); fh.push(id, (i * 2654435761) & 0xffff); sink = (sink + id) | 0; }
        if ((i & 7) === 0) fh.decreaseKey(i & MASK, -((i >>> 3) + 1));
        if ((i & 63) === 0) { const rid = i & MASK; if (fh.remove(rid)) fh.push(rid, i & 0xffff); }
        if ((i & 8191) === 0) {
            const [fa, fb] = FibonacciHeap.arena(128, 'min', 2);
            for (let k = 0; k < 64; k++) fa.push(k, (k * 2654435761) & 0xffff);
            for (let k = 0; k < 64; k++) fb.push(k + 64, (k * 40503) & 0xffff);
            fa.meld(fb); // consumes fb; O(1) circular-list concat
            while (fa.size > 0) sink = (sink + fa.popMin()) | 0;
        }
        // Fenwick2D churn every op: a balanced +/- 2D update and a 2D prefix read, plus a rectSum
        // every 8th and an absolute set every 64th. Nested i&-i climbs/descents; steady grid, zero alloc.
        f2.update(i & F2MASK, (i >> 6) & F2MASK, (i & 1) ? 1 : -1);
        sink = (sink + (f2.prefix(i & F2MASK, (i >> 6) & F2MASK) | 0)) | 0;
        if ((i & 7) === 0) { const r = i & (F2MASK >> 1), c = (i >> 3) & (F2MASK >> 1); sink = (sink + (f2.rectSum(r, c, r + 20, c + 20) | 0)) | 0; }
        if ((i & 63) === 0) f2.set(i & F2MASK, (i >> 6) & F2MASK, i & 0xffff);
        // SegmentTree2D churn every op: an absolute bounded update and a windowed rectangle query.
        // Nested iterative descents/climbs; steady grid, zero alloc.
        st2.update(i & F2MASK, (i >> 6) & F2MASK, i & 0xffff);
        { const r = i & (F2MASK >> 1), c = (i >> 3) & (F2MASK >> 1); sink = (sink + (st2.query(r, c, r + 20, c + 20) | 0)) | 0; }
        // SortedArray churn every op: an in-place value set and a get (O(log n) binary search), plus a
        // rank+select every 8th and a delete+re-insert every 64th -- the SHIFT-HEAVY O(n) copyWithin
        // path (both a shift-down and a shift-up), kept hot inside the GC window to prove the O(n) write
        // is 0 B/op. Steady size, zero alloc.
        sa.set(i & HMASK, i & 0xffff);
        sink = (sink + (sa.get(i & HMASK) | 0)) | 0;
        if ((i & 7) === 0) {
            sink = (sink + (sa.rank(i & HMASK) | 0)) | 0;
            const sv = sa.select(i & (HMASK >> 1));
            sink = (sink + (sv === undefined ? 0 : sv | 0)) | 0;
        }
        if ((i & 63) === 0) { const key = i & HMASK; if (sa.delete(key)) sa.set(key, i & 0xffff); }
        // PersistentSegTree churn every op: a path-copying update (branch off the head, or v0 every
        // 4th) and a random-version windowed query, plus a random-version point read every 8th. The
        // fixed version arena is recycled in place via clear() before it fills (rewinds the bump
        // cursor + re-seeds v0 in the SAME backing store, 0 B/op) -- so the persistent update runs
        // inside the GC window allocating only PREALLOCATED slots, no major collection.
        if (pstU.versions > PST_VC - 1) { pstU.clear(); pstuv = 0; }
        pstuv = pstU.update((i & 3) ? pstuv : 0, i & MASK, i & 0xffff);
        { const ver = i % PSTQ_VERSIONS; const lo = i & (MASK >> 1); sink = (sink + (pstQ.query(ver, lo, lo + 100) | 0)) | 0; }
        if ((i & 7) === 0) { const ver = i % PSTQ_VERSIONS; sink = (sink + (pstQ.at(ver, i & MASK) | 0)) | 0; }
        // MergeSortTree churn every op: a wide-window countLE range-rank (the gated O(log^2 n) read),
        // plus a value-window rangeCount every 8th. The tree is IMMUTABLE (no writes), so this is a pure
        // read-only descent that must allocate zero bytes and trigger no major collection.
        sink = (sink + (mst.countLE(1, CAP - 2, i & 0xffff) | 0)) | 0;
        if ((i & 7) === 0) { const lo = i & (MASK >> 1); sink = (sink + (mst.rangeCount(lo, lo + 100, 0, i & 0xffff) | 0)) | 0; }
        // WaveletTree churn every op: a wide-window quantile (the gated O(log sigma) read), plus an
        // access every 4th, a rank every 8th, a select every 16th, and a value-window rangeCount every
        // 32nd. The matrix is IMMUTABLE (no writes), so this is a pure read-only descent that must
        // allocate zero bytes and trigger no major collection (select's upward climb included).
        sink = (sink + (wt.quantile(1, CAP - 2, i & (MASK >> 1)) | 0)) | 0;
        if ((i & 3) === 0) sink = (sink + (wt.access(i & MASK) | 0)) | 0;
        if ((i & 7) === 0) sink = (sink + (wt.rank(i & MASK, (i & MASK) + 1) | 0)) | 0;
        if ((i & 15) === 0) { const r = wt.select(i & MASK, 0); sink = (sink + (r === undefined ? 0 : r | 0)) | 0; }
        if ((i & 31) === 0) { const lo = i & (MASK >> 1); sink = (sink + (wt.rangeCount(lo, lo + 100, 0, i & MASK) | 0)) | 0; }
        // CartesianTree churn every op: a wide-window rangeMinIndex (the gated O(log n) LCA climb), plus a
        // rangeMin every 4th, an at every 8th, and a parent/depth topology read every 16th. The tree is
        // IMMUTABLE (no writes), so this is a pure read-only climb that allocates zero bytes and triggers
        // no major collection.
        { const lo = i & (MASK >> 1); sink = (sink + (ct.rangeMinIndex(lo, lo + (CAP >> 1)) | 0)) | 0; }
        if ((i & 3) === 0) { const lo = i & (MASK >> 1); sink = (sink + (ct.rangeMin(lo, lo + (CAP >> 1)) | 0)) | 0; }
        if ((i & 7) === 0) sink = (sink + (ct.at(i & MASK) | 0)) | 0;
        if ((i & 15) === 0) { const j = i & MASK; sink = (sink + (ct.parent(j) | 0) + (ct.depth(j) | 0)) | 0; }
        // LinkCutTree churn every op: a wide-window pathAggregate (the gated amortized-O(log n) SPLAY read),
        // plus a two-endpoint fold every 4th, a findRoot every 8th, a connected every 16th, a setValue every
        // 32nd, and -- the load-bearing DYNAMIC-FOREST lane -- a cut + re-link every 64th (evert to expose
        // the parent edge, cut it, re-link). link/cut/evert flip EDGES only, so the whole forest churn runs
        // inside the GC window allocating zero bytes and triggering no major collection.
        sink = (sink + (lct.pathAggregate(i & MASK) | 0)) | 0;
        if ((i & 3) === 0) sink = (sink + (lct.pathAggregate(i & MASK, (i * 40503) & MASK) | 0)) | 0;
        if ((i & 7) === 0) sink = (sink + (lct.findRoot(i & MASK) | 0)) | 0;
        if ((i & 15) === 0) sink = (sink + (lct.connected(i & MASK, (i * 2246822519) & MASK) ? 1 : 0)) | 0;
        if ((i & 31) === 0) lct.setValue(i & MASK, i & 0xffff);
        if ((i & 63) === 0) { const x = 1 + (i & (MASK >> 1)); const p = x >> 1; lct.evert(p); lct.cut(x); lct.link(x, p); }
        // EulerTourTree churn every op: a wide subtreeAggregate (the gated expected-O(log n) range fold over
        // a NON-mutating treap read), plus a componentAggregate every 4th, a componentSize every 8th, a
        // connected every 16th, a setValue every 32nd, and -- the load-bearing DYNAMIC-FOREST lane -- a cut +
        // re-link every 64th. link / cut flip EDGES only (arc free-list of indices), so the whole forest churn
        // runs inside the GC window allocating zero RETAINED bytes and triggering no major collection.
        { const v = 1 + (i & (MASK >> 1)); const p = v >> 1; sink = (sink + (ett.subtreeAggregate(v, p) | 0)) | 0; }
        if ((i & 3) === 0) sink = (sink + (ett.componentAggregate(i & MASK) | 0)) | 0;
        if ((i & 7) === 0) sink = (sink + (ett.componentSize(i & MASK) | 0)) | 0;
        if ((i & 15) === 0) sink = (sink + (ett.connected(i & MASK, (i * 2246822519) & MASK) ? 1 : 0)) | 0;
        if ((i & 31) === 0) ett.setValue(i & MASK, i & 0xffff);
        if ((i & 63) === 0) { const x = 1 + (i & (MASK >> 1)); const p = x >> 1; ett.cut(x, p); ett.link(x, p); }
        // QuadHeap churn: the SAME mix as the BinaryHeap lines at the top of this loop, on the
        // out-of-loop 4-ary heap -- push/pop every op, a changeKey every 8th, a remove+push
        // every 64th. Steady full heap, zero alloc.
        { const qid = qinst.pop(); qinst.push(qid, (i * 2654435761) & 0xffff); sink = (sink + qid) | 0; }
        if ((i & 7) === 0) qinst.changeKey(i & MASK, (i * 40503) & 0xffff);
        if ((i & 63) === 0) { const rid = i & MASK; if (qinst.remove(rid)) qinst.push(rid, i & 0xffff); }
        // BPlusTree churn: one SAW op every op -- splits, shares, fuses and a growing and shrinking root
        // inside the GC window, on rows of the fixed columns, zero alloc.
        stepBpSaw();
        if ((i & 8191) === 0) {
            gc.sampleHeap(performance.now(), process.memoryUsage().heapUsed);
        }
    }
    await new Promise((r) => setTimeout(r, 50));
    const s2 = gc.summary();
    const report = checkNoGc(s2, { maxMajor: 0, maxPauseMs: 2 });
    gc.stop();
    bpCheckHeld('SAW (phase 2b)', bpSaw, bpSawK, false);
    if (bpacc === 0x7fffffff) throw new Error('unreachable'); // keep bpacc live

    // ---- phase 2c: arrayBuffers must not grow ------------------------------
    // Fill / clear ONE reused heap in a loop: the three typed arrays are fixed at
    // construction, so no fill/clear cycle allocates a new backing store and
    // arrayBuffers must not grow.
    const abHeap = new BinaryHeap(1024, 'min');
    const abFen = new Fenwick(1024);
    const abSeg = new SegmentTree(1024, 'sum');
    const abSl = new SkipList(1024, 0x1234);
    const abTr = new Treap(1024, 0x1234);
    const abSc = new Scapegoat(1024);
    const abMmh = new MinMaxHeap(1024);
    const abSp = new SplayTree(1024);
    const abBinh = new BinomialHeap(1024, 'min');
    const abPh = new PairingHeap(1024, 'min');
    const abFh = new FibonacciHeap(1024, 'min');
    const abF2 = new Fenwick2D(32, 32); // 1024 cells; one flat Float64Array, reused across the soak
    const abSt2 = new SegmentTree2D(32, 32, 'sum'); // 4096 cells; one flat Float64Array, reused
    const abSa = new SortedArray(1024); // two Float64Arrays, reused across the soak (copyWithin in place)
    const abPst = new PersistentSegTree(1024, 256, 'sum'); // node columns + _roots, reused (bump + clear in place)
    // MergeSortTree is IMMUTABLE (build-once, no mutators): one flat _t run table, fixed at
    // construction. Built ONCE here and only READ in the soak below, so its backing store trivially
    // cannot grow -- the static-member analogue of the fill/clear reuse the mutable members prove.
    const abMstSrc = new Float64Array(1024);
    for (let i = 0; i < 1024; i++) abMstSrc[i] = (i * 2654435761) & 0xffff;
    const abMst = MergeSortTree.build(abMstSrc);
    // WaveletTree is IMMUTABLE too: flat _words / _blk / _Z / _remap arrays fixed at construction. Built
    // ONCE here and only READ in the soak below, so its backing stores trivially cannot grow.
    const abWtSrc = new Float64Array(1024);
    for (let i = 0; i < 1024; i++) abWtSrc[i] = (i * 2654435761) & 0x3ff;
    const abWt = WaveletTree.build(abWtSrc);
    // CartesianTree is IMMUTABLE too: flat _val / _left / _right / _parent / _depth / _up arrays fixed at
    // construction. Built ONCE here and only READ in the soak below, so its backing stores cannot grow.
    const abCtSrc = new Float64Array(1024);
    for (let i = 0; i < 1024; i++) abCtSrc[i] = (i * 2654435761) & 0x3ff;
    const abCt = CartesianTree.build(abCtSrc, 'min');
    // LinkCutTree is MUTABLE via link / cut but its eight typed-array columns + scratch stack are FIXED at
    // construction: link / cut / evert flip EDGES only (no free-list, no bump allocator), so a full
    // cut-then-re-link churn round reuses the SAME backing stores and arrayBuffers must not grow. Built ONCE
    // here as a chain over [0, 1024); the soak churns its edges and asserts the edge count is conserved.
    const abLct = new LinkCutTree(1024, 'sum');
    for (let i = 0; i < 1024; i++) abLct.setValue(i, (i * 2654435761) & 0xffff);
    for (let i = 1; i < 1024; i++) abLct.link(i, i - 1);   // a chain 0-1-...-1023 (1023 edges)
    // EulerTourTree is MUTABLE via link / cut but its node columns + arc table + scratch stack + arc free-list
    // are FIXED at construction: link / cut flip EDGES only (the arc free-list hands out INDICES), so a full
    // cut-then-re-link churn round reuses the SAME backing stores and arrayBuffers must not grow. Built ONCE
    // here as a chain over [0, 1024); the soak churns its edges and asserts edge + arc-pool conservation.
    const abEtt = new EulerTourTree(1024, 'sum');
    for (let i = 0; i < 1024; i++) abEtt.setValue(i, (i * 2654435761) & 0xffff);
    for (let i = 1; i < 1024; i++) abEtt.link(i, i - 1);   // a chain 0-1-...-1023 (1023 edges, 2046 arcs)
    // QuadHeap: ONE reused 4-ary heap, the same fill / clear soak as abHeap -- its three typed
    // arrays are fixed at construction, so no fill/clear cycle allocates a new backing store.
    const abQuad = new QuadHeap(1024, 'min');
    // A reused two-heap arena for the conservation-ACROSS-MELD soak (one backing store, so
    // arrayBuffers stay flat). The donor is refreshed in place each round (white-box) so the
    // consumed-fails-closed contract does not force a fresh allocation per soak cycle.
    const [abMeldAcc, abMeldDonor] = BinomialHeap.arena(1024, 'min', 2);
    // The same conservation-ACROSS-MELD soak for PairingHeap's O(1) meld (one backing store).
    const [abPhMeldAcc, abPhMeldDonor] = PairingHeap.arena(1024, 'min', 2);
    // The same conservation-ACROSS-MELD soak for FibonacciHeap's O(1) meld (one backing store).
    const [abFhMeldAcc, abFhMeldDonor] = FibonacciHeap.arena(1024, 'min', 2);
    globalThis.gc();
    await new Promise((r) => setTimeout(r, 50));
    globalThis.gc();
    const abBefore = process.memoryUsage().arrayBuffers;
    // Conservation invariant: the SkipList's private free-list must balance
    // (activeSlots + freeListLength === capacity) after EVERY fill/clear soak cycle.
    let conservationOk = true;
    for (let r = 0; r < 2000; r++) {
        for (let i = 0; i < 1024; i++) abHeap.push(i, (i * 2654435761) & 0xffff);
        abHeap.clear();
        for (let i = 0; i < 1024; i++) abFen.update(i, (i * 2654435761) & 0xffff);
        abFen.clear();
        for (let i = 0; i < 1024; i++) abSeg.update(i, (i * 2654435761) & 0xffff);
        abSeg.clear();
        for (let i = 0; i < 1024; i++) abSl.set((i * 2654435761) & 1023, i);
        if (abSl._pool.activeSlots + abSl._pool.freeListLength !== abSl._pool.capacity) conservationOk = false;
        // Exercise the free() path directly: a fill-then-bulk-clear cycle alone
        // NEVER calls NodePool.free() (clear() resets the pool in one shot instead),
        // so a broken free() (e.g. a dropped activeSlots decrement) would sail
        // through this check untested. Half the slots go through a real
        // delete() -> free() -> set() -> alloc() round trip every soak cycle.
        for (let i = 0; i < 512; i++) abSl.delete((i * 2654435761) & 1023);
        if (abSl._pool.activeSlots + abSl._pool.freeListLength !== abSl._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abSl.set((i * 2654435761) & 1023, i);
        if (abSl._pool.activeSlots + abSl._pool.freeListLength !== abSl._pool.capacity) conservationOk = false;
        abSl.clear();
        if (abSl._pool.activeSlots + abSl._pool.freeListLength !== abSl._pool.capacity) conservationOk = false;
        // Treap: same free-list conservation contract as SkipList. A fill, then a real
        // delete() -> _merge -> _pool.free() round trip on half the slots, then a
        // refill, then clear -- the invariant must hold after each phase.
        for (let i = 0; i < 1024; i++) abTr.set((i * 2654435761) & 1023, i);
        if (abTr._pool.activeSlots + abTr._pool.freeListLength !== abTr._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abTr.delete((i * 2654435761) & 1023);
        if (abTr._pool.activeSlots + abTr._pool.freeListLength !== abTr._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abTr.set((i * 2654435761) & 1023, i);
        if (abTr._pool.activeSlots + abTr._pool.freeListLength !== abTr._pool.capacity) conservationOk = false;
        abTr.clear();
        if (abTr._pool.activeSlots + abTr._pool.freeListLength !== abTr._pool.capacity) conservationOk = false;
        // Scapegoat: same free-list conservation contract. An ASCENDING fill (forces subtree
        // rebuilds), then a real delete() round trip on half the slots (recursive delete +
        // possible global rebuild), then a refill, then clear -- the invariant must hold after
        // each phase (a rebuild that leaked/double-freed a slot would break it here).
        for (let i = 0; i < 1024; i++) abSc.set(i, i); // ascending -> rebuild-heavy
        if (abSc._pool.activeSlots + abSc._pool.freeListLength !== abSc._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abSc.delete((i * 2654435761) & 1023);
        if (abSc._pool.activeSlots + abSc._pool.freeListLength !== abSc._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abSc.set((i * 2654435761) & 1023, i);
        if (abSc._pool.activeSlots + abSc._pool.freeListLength !== abSc._pool.capacity) conservationOk = false;
        abSc.clear();
        if (abSc._pool.activeSlots + abSc._pool.freeListLength !== abSc._pool.capacity) conservationOk = false;
        // MinMaxHeap: fixed two typed arrays, no free-list. A full fill then bulk clear
        // reuses the SAME backing store, so arrayBuffers must not grow across soak cycles.
        for (let i = 0; i < 1024; i++) abMmh.push(i & 0xffff, (i * 2654435761) & 0xffff);
        abMmh.clear();
        // Fenwick2D: one flat Float64Array, fixed at construction. A full grid fill (nested i&-i
        // climbs) then bulk clear reuses the SAME backing store, so arrayBuffers must not grow.
        for (let rr = 0; rr < 32; rr++) for (let cc = 0; cc < 32; cc++) abF2.update(rr, cc, (rr * 32 + cc) & 0xffff);
        abF2.clear();
        // SegmentTree2D: one flat Float64Array, fixed at construction. A full grid fill (nested
        // iterative col-tree + row-tree climbs) then bulk clear reuses the SAME backing store, so
        // arrayBuffers must not grow across soak cycles.
        for (let rr = 0; rr < 32; rr++) for (let cc = 0; cc < 32; cc++) abSt2.update(rr, cc, (rr * 32 + cc) & 0xffff);
        abSt2.clear();
        // SortedArray: two fixed Float64Arrays, no free-list. A SCATTERED fill (each insert is an O(n)
        // copyWithin shift), then a scattered delete round on half (O(n) shift down), then a refill,
        // then bulk clear -- all IN PLACE, so arrayBuffers must not grow across soak cycles (a botched
        // shift that reallocated the backing store would grow it here).
        for (let i = 0; i < 1024; i++) abSa.set((i * 2654435761) & 1023, i); // scattered -> shift-heavy
        for (let i = 0; i < 512; i++) abSa.delete((i * 2654435761) & 1023);
        for (let i = 0; i < 512; i++) abSa.set((i * 2654435761) & 1023, i);
        abSa.clear();
        // PersistentSegTree: three fixed node columns + a fixed _roots array, no free-list. A full
        // version arena of path-copying updates (each bump-allocates preallocated slots), then a
        // clear() that rewinds the bump cursor + re-seeds v0 IN PLACE -- so arrayBuffers must not grow
        // across soak cycles (a botched grow-on-demand would reallocate a column and grow it here).
        let abpv = 0;
        for (let v = 0; v < 256; v++) abpv = abPst.update((v & 3) ? abpv : 0, (v * 2654435761) & 1023, v & 0xffff);
        if (abPst.versions !== 257) conservationOk = false;   // v0 .. v256, dense
        if (abPst.query(abpv, 0, 1023) < 0) conservationOk = false; // reachable head stays queryable
        abPst.clear();
        if (abPst.versions !== 1 || abPst._next !== 1 + (2 * 1024 - 1)) conservationOk = false; // rewound
        // MergeSortTree: IMMUTABLE, so it has no fill/clear cycle -- a batch of read-only range-rank
        // queries over the pre-built tree instead. Reads never grow the flat _t table (a botched
        // grow-on-read would reallocate it here). The result must stay in [0, length] every call.
        for (let i = 0; i < 1024; i++) {
            const c = abMst.countLE(0, 1023, i & 0xffff);
            if (c < 0 || c > 1024) conservationOk = false;
        }
        // WaveletTree: IMMUTABLE, so it has no fill/clear cycle -- a batch of read-only queries over the
        // pre-built matrix instead. Reads never grow the flat bitvector table (a botched grow-on-read
        // would reallocate it here). Each result must stay within its structural bounds every call:
        // quantile / access return a stored value; rangeCount stays in [0, 1024]; select is a valid index
        // or undefined; and select is the exact inverse of rank (a round-trip conservation check).
        for (let i = 0; i < 1024; i++) {
            const q = abWt.quantile(0, 1023, i & 1023);
            if (q < 0 || q > 1023) conservationOk = false;
            const rc = abWt.rangeCount(0, 1023, 0, i & 1023);
            if (rc < 0 || rc > 1024) conservationOk = false;
            const idx = abWt.select(i & 1023, 0);
            if (idx !== undefined && abWt.rank(i & 1023, idx) !== 0) conservationOk = false; // select/rank inverse
        }
        // CartesianTree: IMMUTABLE, so it has no fill/clear cycle -- a batch of read-only queries over the
        // pre-built tree instead. Reads never grow the flat structural arrays (a botched grow-on-read would
        // reallocate here). rangeMinIndex must return an index inside the queried window, and rangeMin must
        // equal at(rangeMinIndex) -- a round-trip conservation check.
        for (let i = 0; i < 1024; i++) {
            const lo = i & 511, hi = lo + 512;
            const mi = abCt.rangeMinIndex(lo, hi);
            if (mi < lo || mi > hi) conservationOk = false;
            if (abCt.rangeMin(lo, hi) !== abCt.at(mi)) conservationOk = false;
        }
        // SplayTree: same free-list conservation contract as SkipList/Treap. A fill (each
        // insert splays), then a real delete() -> splay-join -> _pool.free() round trip on
        // half the slots, then a refill (splaying), then clear -- the invariant must hold
        // after each phase (a splay/join that leaked or double-freed a slot would break it).
        for (let i = 0; i < 1024; i++) abSp.set((i * 2654435761) & 1023, i);
        if (abSp._pool.activeSlots + abSp._pool.freeListLength !== abSp._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abSp.delete((i * 2654435761) & 1023);
        if (abSp._pool.activeSlots + abSp._pool.freeListLength !== abSp._pool.capacity) conservationOk = false;
        for (let i = 0; i < 512; i++) abSp.set((i * 2654435761) & 1023, i);
        if (abSp._pool.activeSlots + abSp._pool.freeListLength !== abSp._pool.capacity) conservationOk = false;
        abSp.clear();
        if (abSp._pool.activeSlots + abSp._pool.freeListLength !== abSp._pool.capacity) conservationOk = false;
        // BinomialHeap (standalone): same free-list conservation contract. A full fill (each push
        // is a binary carry that links/frees no slots), then a real popMin() -> child-reverse +
        // remeld + slot free round trip on half, then a refill, then clear() -> forest walk that
        // frees every own node -- the invariant must hold after each phase.
        for (let i = 0; i < 1024; i++) abBinh.push(i & 0xffff, (i * 2654435761) & 0xffff);
        if (abBinh._pool.activeSlots + abBinh._pool.freeListLength !== abBinh._pool.capacity || abBinh._pool.activeSlots !== 1024) conservationOk = false;
        for (let i = 0; i < 512; i++) abBinh.popMin();
        if (abBinh._pool.activeSlots + abBinh._pool.freeListLength !== abBinh._pool.capacity || abBinh._pool.activeSlots !== 512) conservationOk = false;
        for (let i = 0; i < 512; i++) abBinh.push(i & 0xffff, (i * 40503) & 0xffff);
        if (abBinh._pool.activeSlots + abBinh._pool.freeListLength !== abBinh._pool.capacity) conservationOk = false;
        abBinh.clear();
        if (abBinh._pool.activeSlots + abBinh._pool.freeListLength !== abBinh._pool.capacity || abBinh._pool.activeSlots !== 0) conservationOk = false;
        // CONSERVATION ACROSS MELD (the top-risk block): fill two arena-siblings, meld, and assert
        // nodes MOVE between root lists but NEVER between pools -- activeSlots is unchanged by the
        // meld, size is the exact sum, and a full drain returns every slot. The donor is refreshed
        // in place (white-box, alloc-free) since meld consumes it (a reused donor fails closed).
        abMeldDonor._consumed = false; abMeldDonor._head = 0; abMeldDonor._min = 0; abMeldDonor._n = 0;
        for (let i = 0; i < 256; i++) abMeldAcc.push(i & 0xffff, (i * 2654435761) & 0xffff);
        for (let i = 0; i < 256; i++) abMeldDonor.push((i + 256) & 0xffff, (i * 40503) & 0xffff);
        const beforeMeldActive = abMeldAcc._pool.activeSlots; // 512 nodes across the two heaps
        if (beforeMeldActive !== 512) conservationOk = false;
        abMeldAcc.meld(abMeldDonor); // consumes donor; roots relink, pools untouched
        if (abMeldAcc._pool.activeSlots !== beforeMeldActive) conservationOk = false;       // no pool churn
        if (abMeldAcc._pool.activeSlots + abMeldAcc._pool.freeListLength !== abMeldAcc._pool.capacity) conservationOk = false;
        if (abMeldAcc.size !== 512 || abMeldDonor.size !== 0) conservationOk = false;        // size conserved; donor emptied
        let melded = 0; while (abMeldAcc.size > 0) { abMeldAcc.popMin(); melded++; }
        if (melded !== 512) conservationOk = false;                                          // every node drained in order
        if (abMeldAcc._pool.activeSlots !== 0) conservationOk = false;                        // every slot returned
        if (abMeldAcc._pool.activeSlots + abMeldAcc._pool.freeListLength !== abMeldAcc._pool.capacity) conservationOk = false;
        // PairingHeap (standalone): same free-list conservation contract, PLUS the addressable
        // decreaseKey/remove paths. A full fill (each push is an O(1) root-link, frees no slots),
        // then a decreaseKey round on half (cut + link, frees nothing), then a real remove() round
        // on half (cut + two-pass-combine children + slot free), then a refill, then clear() -> a
        // forest walk that frees every own node -- the invariant must hold after each phase.
        for (let i = 0; i < 1024; i++) abPh.push(i, (i * 2654435761) & 0xffff);
        if (abPh._pool.activeSlots + abPh._pool.freeListLength !== abPh._pool.capacity || abPh._pool.activeSlots !== 1024) conservationOk = false;
        for (let i = 0; i < 512; i++) abPh.decreaseKey(i, -(i + 1)); // cut + link, no pool churn
        if (abPh._pool.activeSlots !== 1024) conservationOk = false;
        for (let i = 0; i < 512; i++) abPh.remove(i);
        if (abPh._pool.activeSlots + abPh._pool.freeListLength !== abPh._pool.capacity || abPh._pool.activeSlots !== 512) conservationOk = false;
        for (let i = 0; i < 512; i++) abPh.push(i, (i * 40503) & 0xffff);
        if (abPh._pool.activeSlots + abPh._pool.freeListLength !== abPh._pool.capacity) conservationOk = false;
        abPh.clear();
        if (abPh._pool.activeSlots + abPh._pool.freeListLength !== abPh._pool.capacity || abPh._pool.activeSlots !== 0) conservationOk = false;
        // CONSERVATION ACROSS MELD for PairingHeap's O(1) meld: fill two arena-siblings, meld, and
        // assert nodes MOVE root lists but NEVER pools -- activeSlots unchanged, size the exact sum,
        // the melded-in ids reprioritizable via the surviving heap (the addressable contract), and a
        // full drain returns every slot. The donor is refreshed in place (alloc-free) each round.
        abPhMeldDonor._consumed = false; abPhMeldDonor._root = 0; abPhMeldDonor._n = 0; abPhMeldDonor._alias[abPhMeldDonor._hid] = abPhMeldDonor._hid;
        for (let i = 0; i < 256; i++) abPhMeldAcc.push(i, (i * 2654435761) & 0xffff);
        for (let i = 256; i < 512; i++) abPhMeldDonor.push(i, (i * 40503) & 0xffff);
        const beforePhMeldActive = abPhMeldAcc._pool.activeSlots; // 512 nodes across the two heaps
        if (beforePhMeldActive !== 512) conservationOk = false;
        abPhMeldAcc.meld(abPhMeldDonor); // consumes donor; single root-link + alias, pools untouched
        if (abPhMeldAcc._pool.activeSlots !== beforePhMeldActive) conservationOk = false;     // no pool churn
        if (abPhMeldAcc._pool.activeSlots + abPhMeldAcc._pool.freeListLength !== abPhMeldAcc._pool.capacity) conservationOk = false;
        if (abPhMeldAcc.size !== 512 || abPhMeldDonor.size !== 0) conservationOk = false;      // size conserved; donor emptied
        abPhMeldAcc.decreaseKey(400, -1); // a melded-in id is now the acc's -> reprioritizable
        if (abPhMeldAcc.peekMin() !== 400) conservationOk = false;                             // reached the root
        let phMelded = 0; while (abPhMeldAcc.size > 0) { abPhMeldAcc.popMin(); phMelded++; }
        if (phMelded !== 512) conservationOk = false;                                          // every node drained
        if (abPhMeldAcc._pool.activeSlots !== 0) conservationOk = false;                       // every slot returned
        if (abPhMeldAcc._pool.activeSlots + abPhMeldAcc._pool.freeListLength !== abPhMeldAcc._pool.capacity) conservationOk = false;
        // FibonacciHeap (standalone): same free-list conservation contract, PLUS the addressable
        // decreaseKey/remove paths. A full fill (each push is an O(1) root splice, frees no slots),
        // then a decreaseKey round on half (cut + cascade, frees nothing), then a real remove() round
        // on half (cut + cascade + splice-children consolidation + slot free), then a refill, then
        // clear() -> a forest walk that frees every own node -- the invariant must hold after each phase.
        for (let i = 0; i < 1024; i++) abFh.push(i, (i * 2654435761) & 0xffff);
        if (abFh._pool.activeSlots + abFh._pool.freeListLength !== abFh._pool.capacity || abFh._pool.activeSlots !== 1024) conservationOk = false;
        for (let i = 0; i < 512; i++) abFh.decreaseKey(i, -(i + 1)); // cut + cascade, no pool churn
        if (abFh._pool.activeSlots !== 1024) conservationOk = false;
        for (let i = 0; i < 512; i++) abFh.remove(i);
        if (abFh._pool.activeSlots + abFh._pool.freeListLength !== abFh._pool.capacity || abFh._pool.activeSlots !== 512) conservationOk = false;
        for (let i = 0; i < 512; i++) abFh.push(i, (i * 40503) & 0xffff);
        if (abFh._pool.activeSlots + abFh._pool.freeListLength !== abFh._pool.capacity) conservationOk = false;
        abFh.clear();
        if (abFh._pool.activeSlots + abFh._pool.freeListLength !== abFh._pool.capacity || abFh._pool.activeSlots !== 0) conservationOk = false;
        // CONSERVATION ACROSS MELD for FibonacciHeap's O(1) meld: fill two arena-siblings, meld, and
        // assert nodes MOVE root lists but NEVER pools -- activeSlots unchanged, size the exact sum,
        // the melded-in ids reprioritizable via the surviving heap (the addressable contract), and a
        // full drain returns every slot. The donor is refreshed in place (alloc-free) each round.
        abFhMeldDonor._consumed = false; abFhMeldDonor._min = 0; abFhMeldDonor._n = 0; abFhMeldDonor._alias[abFhMeldDonor._hid] = abFhMeldDonor._hid;
        for (let i = 0; i < 256; i++) abFhMeldAcc.push(i, (i * 2654435761) & 0xffff);
        for (let i = 256; i < 512; i++) abFhMeldDonor.push(i, (i * 40503) & 0xffff);
        const beforeFhMeldActive = abFhMeldAcc._pool.activeSlots; // 512 nodes across the two heaps
        if (beforeFhMeldActive !== 512) conservationOk = false;
        abFhMeldAcc.meld(abFhMeldDonor); // consumes donor; circular-list concat + alias, pools untouched
        if (abFhMeldAcc._pool.activeSlots !== beforeFhMeldActive) conservationOk = false;     // no pool churn
        if (abFhMeldAcc._pool.activeSlots + abFhMeldAcc._pool.freeListLength !== abFhMeldAcc._pool.capacity) conservationOk = false;
        if (abFhMeldAcc.size !== 512 || abFhMeldDonor.size !== 0) conservationOk = false;      // size conserved; donor emptied
        abFhMeldAcc.decreaseKey(400, -1); // a melded-in id is now the acc's -> reprioritizable
        if (abFhMeldAcc.peekMin() !== 400) conservationOk = false;                             // reached the extreme
        let fhMelded = 0; while (abFhMeldAcc.size > 0) { abFhMeldAcc.popMin(); fhMelded++; }
        if (fhMelded !== 512) conservationOk = false;                                          // every node drained
        if (abFhMeldAcc._pool.activeSlots !== 0) conservationOk = false;                       // every slot returned
        if (abFhMeldAcc._pool.activeSlots + abFhMeldAcc._pool.freeListLength !== abFhMeldAcc._pool.capacity) conservationOk = false;
        // LinkCutTree: EDGE conservation across a dynamic-forest churn. A batch of cut-then-re-link rounds
        // (evert the parent to expose the child's parent edge, cut it, re-link the same edge) flips edges IN
        // PLACE -- so the edge count returns to the chain's 1023 and the backing stores never grow. A botched
        // link/cut that leaked or double-counted an edge (or reallocated a column) would break it here.
        for (let i = 1; i < 512; i++) {
            const x = i, p = i - 1;
            abLct.evert(p);                                   // root at p so x's parent edge is p
            abLct.cut(x);
            if (abLct.edges !== 1022) conservationOk = false; // exactly one edge removed
            abLct.link(x, p);
            if (abLct.edges !== 1023) conservationOk = false; // and restored
        }
        if (abLct.edges !== 1023) conservationOk = false;     // chain fully conserved after the churn round
        if (abLct.connected(0, 1023) !== true) conservationOk = false; // still one connected tree
        for (let i = 0; i < 256; i++) {                       // read-only path folds never grow a column
            const a = abLct.pathAggregate(i & 1023, (i * 3 + 1) & 1023);
            if (!Number.isFinite(a)) conservationOk = false;
        }
        // EulerTourTree: EDGE + ARC-POOL conservation across a dynamic-forest churn. A batch of cut-then-re-
        // link rounds (cut the chain edge (x, x-1), re-link the same edge) flips edges IN PLACE -- so the edge
        // count returns to the chain's 1023, the arc free-list balances (activeSlots + freeListLength ===
        // capacity after every phase), and the backing stores never grow. A botched link/cut that leaked an
        // arc slot or an edge (or reallocated a column) would break it here.
        for (let i = 1; i < 512; i++) {
            const x = i, p = i - 1;
            abEtt.cut(x, p);
            if (abEtt.edges !== 1022) conservationOk = false; // exactly one edge removed
            if (abEtt._pool.activeSlots + abEtt._pool.freeListLength !== abEtt._pool.capacity) conservationOk = false;
            abEtt.link(x, p);
            if (abEtt.edges !== 1023) conservationOk = false; // and restored
            if (abEtt._pool.activeSlots + abEtt._pool.freeListLength !== abEtt._pool.capacity) conservationOk = false;
        }
        if (abEtt.edges !== 1023) conservationOk = false;     // chain fully conserved after the churn round
        if (abEtt.connected(0, 1023) !== true) conservationOk = false; // still one connected tree
        for (let i = 1; i < 256; i++) {                       // read-only subtree folds never grow a column
            const a = abEtt.subtreeAggregate(i, i - 1);
            if (!Number.isFinite(a)) conservationOk = false;
        }
        // QuadHeap: fill to capacity then clear, on the one reused heap (same soak as abHeap).
        for (let i = 0; i < 1024; i++) abQuad.push(i, (i * 2654435761) & 0xffff);
        abQuad.clear();
    }
    globalThis.gc();
    const abAfter = process.memoryUsage().arrayBuffers;
    const abDelta = abAfter - abBefore;
    const abOk = abDelta <= 0;

    // ---- phase 2c for BPlusTree: a soak of its own --------------------------
    // ONE reused tree under all three loads. After each part the structure walker reads every row in use and
    // both free lists, so a lost or doubled row fails in the round that made it. The walker's marks are small
    // typed arrays and V8 may free the memory of a collected one a moment after the collection, so the readings
    // here are settled ones. In the soak above such a reading would hide growth of another class, hence two soaks.
    // Two rules, both on arrayBuffers: no growth over the 2,000 rounds, and none between two walks. Only the second
    // sees a column of more than 64 B that is replaced by a new one of the same size, because the old one is
    // collected.
    const { walk: bpWalk } = await import('./tools/BPlusTreeWalk.mjs');
    const bpSeen = [];
    const abBpt = new BPlusTree(1024);
    let abBptAt = 0;                              // arrayBuffers when the last walk ended
    const abBptWalk = (part, held) => {
        if (bpFaults.length >= 5) return;
        const grew = process.memoryUsage().arrayBuffers - abBptAt;
        if (!(grew <= 0)) bpFaults.push('soak ' + part + ': arrayBuffers grew by ' + grew + ' since the last walk');
        try {
            bpWalk(abBpt);
            if (abBpt.size !== held) throw new Error('holds ' + abBpt.size + ', want ' + held);
        } catch (e) { bpFaults.push('soak ' + part + ': ' + e.message); }
        abBptAt = process.memoryUsage().arrayBuffers;
    };
    globalThis.gc();
    await new Promise((r) => setTimeout(r, 50));
    globalThis.gc();
    const abBptBefore = process.memoryUsage().arrayBuffers;
    abBptAt = abBptBefore;
    for (let r = 0; r < 2000; r++) {
        // BPlusTree: SAW, EDGE and EXP on the one reused tree, each walked half-way and at its end. SAW and
        // EDGE drain the tree by deletes; EXP leaves 512 entries for clear().
        for (let i = 0; i < 1024; i++) abBpt.set((i * 2654435761) & 1023, i);
        for (let i = 0; i < 512; i++) abBpt.delete((i * 40503) & 1023);
        abBptWalk('SAW half drained', 512);
        for (let i = 512; i < 1024; i++) abBpt.delete((i * 40503) & 1023);
        abBptWalk('SAW drained', 0);
        for (let i = 1023; i >= 0; i--) abBpt.set(i, i);
        for (let i = 0; i < 500; i++) abBpt.delete(i);
        abBptWalk('EDGE half drained', 524);
        for (let i = 500; i < 1024; i++) abBpt.delete(i);
        abBptWalk('EDGE drained', 0);
        for (let i = 0; i < 1500; i++) { abBpt.set(i + 0.5, i); abBpt.delete(i - 511.5); }
        abBptWalk('EXP', 512);
        abBpt.clear();
        abBptWalk('clear', 0);
    }
    globalThis.gc();
    await new Promise((r) => setTimeout(r, 50));
    globalThis.gc();
    const abBptDelta = process.memoryUsage().arrayBuffers - abBptBefore;
    if (!(abBptDelta <= 0)) bpFaults.push('soak: arrayBuffers grew by ' + abBptDelta + ' over 2,000 rounds');
    bpSeen.push('soak growth=' + abBptDelta);

    // ---- phase 2d: the BPlusTree loads reach the rules they are there for ----
    // Control: the class without the prepend rule must break the EDGE fill, the class without the lazy
    // front delete the EDGE drain, else the numbers above prove nothing.
    const { readFileSync } = await import('node:fs');
    const { buildMutant } = await import('./tools/BPlusTreeMutants.mjs');
    const bpSource = readFileSync(new URL('../LogN.js', import.meta.url), 'utf8');
    for (const run of [bpEdgeNumbers, bpExpNumbers, bpSawNumbers]) {
        try {
            const off = run(BPlusTree, bpWalk, bpSeen);
            if (off !== '') bpFaults.push(off);
        } catch (e) { bpFaults.push(run.name + ': ' + e.message); }
    }
    for (const [name, part] of [['no-prepend', 'EDGE fill: '], ['no-lazy-front', 'EDGE drain: ']]) {
        let off;
        try {
            const text = Buffer.from(buildMutant(bpSource, name)).toString('base64');
            off = bpEdgeNumbers((await import('data:text/javascript;base64,' + text)).BPlusTree, bpWalk);
        } catch (e) { off = 'control did not run: ' + e.message; }
        bpSeen.push(name + ' -> ' + (off || 'NOT SEEN'));
        if (!off.startsWith(part)) bpFaults.push('control ' + name + ': ' + (off || 'the EDGE numbers did not move'));
    }

    // ---- phase 2e: BPlusTree reject storm ----------------------------------
    // Every refused call throws and leaves a full tree as it was: all nine columns and every scalar, the
    // size among them, compared after each round of nine calls. Outside every GC window, because an Error
    // is an object. Control: one accepted overwrite must show in the value column.
    const { snapshot, sameAs } = await import('./tools/BPlusTreeStructure.mjs');
    const bpFull = new BPlusTree(300);
    for (let i = 0; i < 300; i++) bpFull.set(i, i + 0.5);
    const bpBefore = snapshot(bpFull);
    const bpBad = [
        ['set(NaN, 1)', () => bpFull.set(NaN, 1)], ['set(1, NaN)', () => bpFull.set(1, NaN)],
        ["set('5', 1)", () => bpFull.set('5', 1)], ['set(new key)', () => bpFull.set(1000, 1)],
        ['delete(Infinity)', () => bpFull.delete(Infinity)], ['has(undefined)', () => bpFull.has(undefined)],
        ['rank(null)', () => bpFull.rank(null)], ['select(1.5)', () => bpFull.select(1.5)],
        ['rangeIter(2, 1)', () => bpFull.rangeIter(2, 1)]];
    let bpRefused = 0;
    for (let n = 0; n < 20000; n++) {
        const [name, call] = bpBad[n % 9];
        let said = 'no throw';
        try { call(); } catch (e) { said = String(e && e.message); }
        if (said.startsWith('[lite-logn] ')) bpRefused++;
        else { bpFaults.push('reject storm, ' + name + ': ' + said); break; }
        if (n % 9 !== 8 && n !== 19999) continue;
        try { sameAs(bpFull, bpBefore, 'reject storm, call ' + n); } catch (e) { bpFaults.push(e.message); break; }
    }
    let bpMoved = '';
    bpFull.set(7, 1);
    try { sameAs(bpFull, bpBefore, 'overwrite'); } catch (e) { bpMoved = e.message; }
    if (!bpMoved.startsWith('overwrite: _lVal[')) {
        bpFaults.push('reject storm control: the overwrite did not show in _lVal (' + (bpMoved || 'no change') + ')');
    }
    bpSeen.push('refused=' + bpRefused + '/20000');

    // ---- verdict + GATE line ----------------------------------------------
    // G9 gate: the minor-GC instrument must have teeth (one-box control trips, clean
    // int control does not), and NO frac / p31 boxing lane may exceed the budget. On
    // 1.3.0 the F3 / F4 / F10 lanes DO exceed it, so g9Ok is false and torture is RED
    // -- the expected stage-G red (the boxing is not yet fixed; that is stage A / M).
    const g9Ok = g9FlagsOk && g9TeethOk && g9Red === 0 && g9Undefer === 0;
    const ok = report.ok && live === 0 && leaks.length === 0 &&
        findings.length === 0 && allocOk && controlOk && abOk && conservationOk && g9Ok &&
        bpFaults.length === 0;

    console.log(
        'GATE leak=size ' + live + '/0 findings=' + findings.length +
        ' warnings=' + warns.length +
        ' | gc major=' + s2.gc.major + ' minor=' + s2.gc.minor +
        ' maxMs=' + s2.gc.maxMs.toFixed(2) +
        ' | alloc=' + allocBytes + ' B/op' +
        ' | ' + (ok ? 'ok' : 'FAIL') +
        ' (BinaryHeap + QuadHeap + Fenwick + SegmentTree + SkipList + Treap + Scapegoat + MinMaxHeap + SplayTree + BinomialHeap + PairingHeap + FibonacciHeap + Fenwick2D + SegmentTree2D + SortedArray + PersistentSegTree + MergeSortTree + WaveletTree + CartesianTree + LinkCutTree + EulerTourTree + BPlusTree; control=' + controlBytes + ' B/op sink=' + sink +
        ' abGrowth=' + abDelta + ' conservation=' + (conservationOk ? 'ok' : 'FAIL') + ')');

    // G9: frac / p31 value-fill lanes, MINOR-GC gated, S7k per-lane k budgets.
    console.log('G9 scavenge gate (S7k; flags=' + (g9FlagsOk ? 'ok' : 'MISSING') + ' zero=' + G9_ZERO + ' clean=' + g9CleanScav + ' oneBox=' + g9OneBox +
        '->' + g9OneBoxLate + ' drift=' + (g9DriftOk ? 'ok' : 'DRIFT') + ' teeth=' + (g9TeethOk ? 'ok' : 'BLIND') +
        ' red=' + g9Red + '/' + g9Report.length + '): ' + g9Report.join(' '));

    console.log('BPlusTree loads and reject storm (' + (bpFaults.length === 0 ? 'ok' : 'FAIL') + '): ' +
        bpSeen.join(', '));

    if (!ok) {
        for (const f of bpFaults) console.error('  BPlusTree ' + f);
        for (const v of report.violations) {
            console.error('  violation ' + v.metric + ' limit=' + v.limit + ' actual=' + v.actual);
        }
        for (const f of findings) console.error('  finding ' + f.kind + ':' + f.reason);
        for (const l of leaks) console.error('  leak ' + l);
        if (!allocOk) console.error('  alloc ' + allocBytes + ' B/op on a hot lane (expected 0)');
        if (!controlOk) console.error('  control lane read ' + controlBytes + ' B/op (expected > 0 -- instrument is blind)');
        if (!abOk) console.error('  arrayBuffers growth ' + abDelta + ' (expected <= 0)');
        if (!conservationOk) console.error('  SkipList conservation invariant broke (activeSlots + freeListLength !== capacity)');
        if (!g9FlagsOk) {
            console.error('  G9 flags MISSING (--min/--max-semi-space-size=4 and --no-allocation-site-pretenuring) ' +
                '-- run via `node --expose-gc test/torture.mjs` (adds them itself) or `npm run torture`');
        }
        if (!g9TeethOk) console.error('  G9 minor-GC instrument BLIND/DRIFT (clean=' + g9CleanScav + ' oneBox=' + g9OneBox + '->' + g9OneBoxLate + ' zero=' + G9_ZERO + ')');
        if (g9Red > 0) console.error('  G9 boxing lanes RED (' + g9Red + '/' + g9Report.length + ', S7k budget exceeded): ' + g9Report.filter((r) => r.indexOf('(RED)') !== -1).join(' '));
        process.exitCode = 1;
    }
}

if (await pinnedBootstrap()) {
    // `--bootstrap-only` (a SCRIPT arg after the file path, forwarded through the re-exec):
    // a repo-only probe for the harness self-test to prove the re-exec RESOLVES to a pinned
    // child with pretenuring off quickly, without running the multi-minute gate. It FAILS CLOSED -- it exits with
    // the sentinel 3 (NEVER 0), so a probe run can never read as a green gate, and it is
    // gated on the explicit argv TOKEN (not an env var), so no inherited/CI env can turn a
    // real `node ... test/torture.mjs` into a fake pass.
    if (process.argv.slice(2).includes('--bootstrap-only')) {
        const flags = parseFlags(process.execArgv);
        process.stdout.write('BOOTSTRAP pinned=' + semiSpacePinned(flags) +
            ' pretenuring=' + (pretenuringOff(flags) ? 'off' : 'on') + '\n');
        process.exit(3);
    }
    main();
}
