# lite-logn Research Notes

**Status**: Living research document
**Scope**: Design decisions, theoretical anchors, and experimental directions for a tree-shakeable,
zero-GC family of **O(log n) data structures** in JavaScript/TypeScript that doubles as a teachable
textbook -- each member solves a real ordering/priority/range problem AND proves that its logarithm
is real. It is the deliberate O(log n) sibling of [[lite-o1]] (which holds the line at the constant);
together the two span the "how fast is your structure, and can you prove it?" spectrum.

---

## 1. Core Identity

- **The complexity class IS the product.** Every member's headline op is O(log n) worst-case,
  O(log n) expected (randomized), or O(log n) amortized -- and the library's job is to PROVE the
  logarithm, not assert it (see section 2). "O(log n)" without evidence is a claim; the witness makes
  it a shape you can see.
- Fixed, preallocated capacity (node/element count, not bytes). `null` is not zero; an unsized
  structure is never a zero-capacity one. Fail closed on every unverified state.
- Zero garbage collection on the steady-state hot path (0 B/op). This is the family's HARD problem:
  a naive O(log n) structure allocates a `new Node` per insert, and that per-op allocation is a GC
  pause that an engine will not honor -- it silently turns your clean logarithm into jitter. lite-logn
  removes it (see "the honest unifying thread").
- Structure-of-Arrays (SoA) + typed-array substrate for cache locality. Ordering is by a numeric key
  or an injected comparator over a numeric key column -- never by boxing values into objects.
- Tree-shakeable: import ONE structure and extend it. No barrel forces the others into the bundle.
- Single-file ESM per package, zero runtime dependencies, `node:test` only, ASCII-only source.
- **"Measure the logarithm" as the primary product differentiator** (section 2).

The library does not compete on breadth with a general collections package, nor on cleverness with a
data-structures course. It wins on a different axis: a curated family of the O(log n) structures that
actually matter -- ordering, priority, and range queries -- each zero-GC, each shipped with a harness
that DEMONSTRATES the logarithmic cost curve, and each written to teach the trick that buys the log.

### The honest unifying thread

O(log n) structures are heterogeneous: a binary heap, a Fenwick tree, and a skip list do not share
one swappable interface the way lite-lru's eviction policies share `get`/`put` or lite-filter's
members share `add`/`mightContain`. A heap is `push`/`popMin`; a Fenwick tree is `update`/`prefix`;
a skip list is an ordered map (`get`/`set`/`successor`). So the family is unified NOT by a single
interface but by three things:

1. **The complexity guarantee** -- every member's headline op is O(log n), ALWAYS labeled which
   flavor: worst-case, expected (randomized), or amortized (section 5).
2. **The zero-GC substrate** -- two shapes, chosen per member:
   - **Array-embedded** structures (binary heap, Fenwick tree, segment tree) live in a single flat
     typed array with implicit `2i+1 / 2i+2` or lowest-set-bit index arithmetic -- no nodes at all,
     naturally zero-GC.
   - **Pointer-free node-pool** structures (skip list, treap, balanced BST) replace `new Node` and
     object pointers with a **free-list slot allocator over parallel `Uint32Array` link columns**
     (`left`/`right`/`parent`, or per-level `next` for a skip list) plus a numeric key/value column.
     A "pointer" is an integer index; a "null pointer" is a reserved sentinel (`NIL = 0` with slot 0
     unused, so `null` is never confused with a real slot). This is the family's teachable substrate
     and the counterpart to lite-o1's `SlotPool` -- reconcile, do not fork (section 6).
3. **The logarithmic-growth witness** -- one measurement harness (section 2) proves the log for every
   member the same way: a straight line on a log-x axis.

Where an ordered-collection spine DOES fit (`get`/`has`/`delete`/`min`/`successor`/`rank` over an
ordered numeric domain), members share it; structure-specific ops (`push`/`popMin`, `update`/`prefix`,
`rangeQuery`) extend it. The spine is offered where honest, never forced where it is not.

---

## 2. The Analytical Anchor: The O(log n) Witness (logarithmic growth)

### Why it belongs in the project

lite-lru's killer feature is "% of Belady optimal." lite-filter's is "measured vs theoretical FPR."
[[lite-o1]]'s is the **O(1) Witness** -- ops/ms that stays FLAT as `n` grows. lite-logn inherits the
same discipline (measure the real structure against a provable reference, never a marketing number)
but its anchor is the opposite shape:

> **lite-logn's analytical anchor is logarithmic growth made visible: per-op cost that rises by a
> CONSTANT ADDITIVE STEP each time `n` DOUBLES -- one extra level of the tree per doubling.**

That constant step IS the proof of O(log n). Plot per-op time against `log2(n)` and an O(log n)
structure draws a STRAIGHT LINE: doubling the data adds one comparison / one level / one bit of work,
always the same increment. An O(1) structure draws a flat line (slope ~ 0 -- it belongs in lite-o1).
An O(n) structure curves up exponentially on that same log-x axis (linear-in-`n` is `2^(log2 n)`), and
no straight line fits it. So the benchmark does not merely report a number -- it reports a SHAPE, and
the shape is the theorem made visible.

**Why it is a killer feature**:

- "BinaryHeap does 40 M ops/s" is ambiguous -- at what size, and is that the log or a hidden O(n)?
- "BinaryHeap's ns/op fits `a + b*log2(n)` with R^2 = 0.99, slope 6.1 ns/level from n=1e3 to n=1e7,
  while a sorted-array-insert foil's ns/op explodes off the straight line (R^2 = 0.31)" is
  immediately convincing: the logarithm is real, the per-level cost is bounded, and the foil that a
  working programmer would reach for by default loses as `n` grows.
- Almost no JS data-structure library ships the evidence that its O(log n) claim survives contact with
  a real engine (megamorphic call sites, GC pauses, cache misses, deopts, and -- for randomized
  members -- an unlucky seed). This one does.

### The witness, precisely

Three numbers per member, all cheap to report:

- **ns/op at each `n`** across a geometric sweep (e.g. n = 1e3, 1e4, 1e5, 1e6, 1e7).
- **The log-linear fit**: least-squares `nsPerOp = intercept + slope * log2(n)`. O(log n) => high
  `R^2` (a straight line fits) and `slope > 0` within a per-member band (the per-level cost). O(1) =>
  `slope ~ 0`. O(n) => low `R^2` (a line cannot fit the exponential-on-log-x curve) and a slope that
  balloons with the range. The gate is falsifiable: `R^2 >= floor` AND `slope` inside its band. If the
  fit degrades or the slope leaves its band, the logarithm regressed and the build fails.
- **Step constancy**: the first-difference of ns/op per doubling should stay ~constant (== `slope`).
  Rising steps betray a hidden super-log term (a bad rebalance, a probe storm, a degenerate seed) even
  when the average still looks logarithmic.

A useful cross-check: for a true O(log n) member, `opsPerMs(n_min) / opsPerMs(n_max)` should track
`log2(n_max) / log2(n_min)` (e.g. ~2.3x across 1e3 -> 1e7), not ~1.0 (that is O(1)) and not -> infinity
(that is O(n)).

Paired with the suite's existing zero-alloc proof (`0 B/op` via lite-leak + lite-gc-profiler), the
witness closes both halves of an honest O(log n) claim: **the log is a straight line AND there is no
per-op allocation.** A GC pause is the logarithm's silent killer -- a per-insert `new Node` allocates,
and the resulting pause dwarfs the log factor it was supposed to cost. So the two gates run together.
But growth-shape and allocation are only two of the eight axes an honest claim needs; the full
benchmark suite (section 3) surrounds the witness with the other six and is the product's MVP.

### Reference harness (the witness)

```js
/**
 * The O(log n) Witness: logarithmic growth under growing n.
 *
 * Times a fixed batch of the structure's hot op at each n in a geometric sweep,
 * reports ns/op, then fits ns/op = intercept + slope*log2(n). O(log n) => a straight
 * line (high R^2, slope > 0 = one extra level per doubling); O(1) => slope ~ 0;
 * O(n) => the curve leaves the line (low R^2, exploding slope). Warms up to defeat
 * JIT tiering, then measures. An OFFLINE proof tool, never a hot-path dependency.
 *
 * @param {(n:number)=>{op:(i:number)=>void}} build  builds a warmed structure of size
 *                                                   n and returns its hot op closure
 * @param {number[]} sizes    geometric n sweep, ascending (e.g. [1e3,1e4,1e5,1e6,1e7])
 * @param {number}   batch    ops timed per size (fixed, so ns/op is comparable)
 * @returns {{rows:{n,opsPerMs,nsPerOp}[], slope:number, intercept:number, r2:number, steps:number[]}}
 */
export function logWitness(build, sizes, batch) {
    const rows = [];
    for (let s = 0; s < sizes.length; s++) {
        const n = sizes[s] | 0;
        const { op } = build(n);
        for (let i = 0; i < batch; i++) op(i);            // warm-up: tier up to optimized code
        const t0 = performance.now();
        for (let i = 0; i < batch; i++) op(i);
        const dt = performance.now() - t0;
        rows.push({ n, opsPerMs: dt > 0 ? batch / dt : Infinity, nsPerOp: dt > 0 ? (dt * 1e6) / batch : 0 });
    }
    // Least-squares fit of nsPerOp against log2(n).
    const xs = rows.map(r => Math.log2(r.n));
    const ys = rows.map(r => r.nsPerOp);
    const m = xs.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < m; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
    const denom = m * sxx - sx * sx;
    const slope = denom !== 0 ? (m * sxy - sx * sy) / denom : 0;
    const intercept = (sy - slope * sx) / m;
    // R^2 of the linear fit: ~1 => genuinely logarithmic; low => not a line (O(1) flat or O(n) curve).
    let ssTot = 0, ssRes = 0; const ymean = sy / m;
    for (let i = 0; i < m; i++) {
        const pred = intercept + slope * xs[i];
        ssRes += (ys[i] - pred) * (ys[i] - pred);
        ssTot += (ys[i] - ymean) * (ys[i] - ymean);
    }
    const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    // Step constancy: ns added per doubling; a rising trend exposes a hidden super-log term.
    const steps = [];
    for (let i = 1; i < m; i++) steps.push((ys[i] - ys[i - 1]) / ((xs[i] - xs[i - 1]) || 1));
    return { rows, slope, intercept, r2, steps };
}
```

### The foil (making the shape legible)

Every member's bench ships a deliberately-chosen FOIL on the identical sweep, so the reader sees two
curves: the member's straight log line and the foil's departure from it. The foil is not a strawman --
it is the thing a working programmer reaches for by default, shown losing as `n` grows:

- **BinaryHeap vs a sorted array** kept in order by insertion (O(n) shift per push) -- or vs a linear
  scan for the min. The heap's push/pop stays a straight log line; the sorted-array insert curves up.
- **SkipList / Treap (ordered map) vs a sorted array** with binary-search lookup: search is O(log n)
  for both, but INSERT is O(n) for the array -- the honest comparison is the mixed insert+query trace.
- **Fenwick / SegmentTree vs the naive baselines**: prefix-sum by re-summing the range (O(n) query),
  or point-update by rebuilding a prefix array (O(n) update). The member keeps both update AND query on
  the log line; the naive version is log on one and O(n) on the other.
- **The O(1) counter-foil (what you give up)**: a native `Map`/`Set` is O(1) but UNORDERED. Where a
  member's job is ordering/priority/range, the bench shows the `Map` winning on raw lookup and LOSING
  the moment you need `min` / `successor` / `rangeQuery` -- the log factor is the honest price of order,
  and the witness shows that price is small and bounded.

---

## 3. The Benchmark Suite (the ecosystem MVP)

**`benchmark/` is the flagship deliverable, not a supporting tool** -- exactly as in [[lite-o1]]. The
O(log n) Witness of section 2 is the analytical ANCHOR, but the growth shape is NECESSARY and far from
SUFFICIENT: it hides latency tails, memory behaviour, cache effects, GC jitter, and real workloads. A
library that advertises O(log n) has to prove the logarithm on every axis a real consumer feels. The
suite ships both TABLES and GRAPHS and compares every member against the language builtins -- a
`Map`/`Set` for ordered-map members, `Array.prototype.sort` + a manual array for heap/priority members
-- so a user sees exactly where the library wins and where it does not.

The witness (section 2) is dimension 1 (growth shape + fit quality). The other seven turn a suggestive
curve into an honest, complete picture. **These are the same eight dimensions [[lite-o1]] defines** (the
user's authoritative benchmark spec), adapted where O(log n) changes the emphasis:

1. **Latency distribution (the most important addition).** p50/p90/p99/p99.9/max per op, WITH and
   WITHOUT forced GC. Doubly important here: randomized members (skip list, treap) have a real tail from
   unlucky levels, and amortized members (sorted-array rebuild, scapegoat rebuild) have a genuine O(n)
   spike. The tail is the quantified form of the section 5 honesty hook.
2. **Amortized cost over long mixed traces.** Millions of interleaved insert/delete/query ops with
   growth past power-of-two boundaries; cumulative cost / op should track `log n`, not drift upward.
3. **Memory footprint and stability.** Bytes per LIVE element vs the theoretical minimum (a node-pool
   skip list vs an object-pointer one is the headline win); high-water after fill -> delete -> refill;
   what a fixed-capacity member deliberately retains after `clear()`.
4. **Cache and memory-subsystem behaviour.** Array-embedded members (heap, Fenwick) are cache-friendly;
   pointer-chasing trees are where a node pool with contiguous `Uint32` link columns beats scattered
   objects. Sequential vs random access gap.
5. **Bundle size and tree-shaking effectiveness.** Min+gzip for one import vs several; unused members
   truly vanish. Feeds the tree-shaking open question (section 11).
6. **GC pressure and allocation rate.** Allocs/op and total GC pause -- the axis that exposes a
   `new Node` per insert. Extends the `0 B/op` gate from pass/fail into a curve.
7. **Scalability across key types and load factors.** Numeric keys, comparator over object keys,
   duplicate-heavy vs distinct, sorted vs random vs adversarial insertion order (the last is where an
   unbalanced BST degenerates and a skip list / treap must hold the log).
8. **Workload micro-benches.** Priority-queue drain (Dijkstra/event-loop), top-k streaming, range-sum
   sliding window (Fenwick), order-statistic select/rank, ordered iteration.

> **Authoritative steer (user, 2026-09-16):** the eight-dimension benchmark suite is **COMPLETE** and is
> NOT to be reinvented. lite-o1 shipped it as Bench v2 -- the full-rigor blueprint (strong baselines +
> bootstrap CI + Mann-Whitney + overhead-subtraction + a load-factor curve) with a `Template.mjs` and a
> `METHODOLOGY.md` **written expressly for the siblings to copy**. lite-logn ADOPTS that framework
> wholesale: copy the harness, the child-process-per-cell orchestrator, the honesty header, the vacuity
> gate, and the inline-SVG report renderer verbatim, then swap in only the two things that are genuinely
> O(log n)-specific -- the witness's log-linear FIT (R^2 + slope vs `log2(n)`, section 2) in dimension 1,
> and the ordered FOILS (sorted-array-insert, `Map`/`Set` counter-foil). There is no "design the suite"
> session and no reuse-vs-fork question: the suite exists, it is a dev-only shared blueprint, and the
> member-specific work is a port plus the dimension kernels, not a rebuild.

---

## 4. The Candidate Roster (all candidates)

O(log n) here means the HEADLINE op; every member states its exact bound and its flavor -- worst-case,
expected (randomized), or amortized -- plus its worst-case single-op cost (the honesty hook, section 5).
Build order is one concept per release, simplest and most broadly useful first. **The roster below folds
in the user's own candidate list (2026-09-15) as the authoritative input.**

### Tier 1 -- core roster (the members to ship)

| Structure       | Headline op(s)                          | Bound (flavor)              | Why it earns a slot |
|-----------------|-----------------------------------------|-----------------------------|---------------------|
| **BinaryHeap**  | push / popMin (or popMax) / peek        | O(log n) worst-case         | THE textbook O(log n) structure: an array-embedded complete binary tree, sift-up/sift-down, `2i+1`/`2i+2` children. Naturally zero-GC (no nodes). Universally useful -- priority queues, Dijkstra, event loops, top-k, scheduling. The cleanest witness and the headline member. d-ary variant as a preset. |
| SkipList        | get / set / delete / successor / rangeIter | O(log n) EXPECTED (randomized) | Ordered map/set. Easier to implement correctly than a balanced tree, excellent expected performance. The pointer-free node-pool showcase (per-level `Uint32` `next` columns). The randomized-honesty hero (section 8's spirit). |
| Fenwick (BIT)   | update / prefix / rangeSum              | O(log n) worst-case         | The lowest-set-bit prefix-sum trick: point-update AND prefix-query both in O(log n) over a single flat typed array. Naturally zero-GC. Running sums, cumulative frequencies, inversion counts, order-statistics-by-value. The most elegant "teach the trick that buys the log" member (section 8). |
| SegmentTree     | rangeQuery / pointUpdate / (lazy range) | O(log n) worst-case         | General range query (min/max/sum/gcd) + point or lazy-range update over a flat typed array. More general than Fenwick (arbitrary associative fold), a touch heavier. The range-query workhorse. |

### Tier 2 -- strong candidates (next releases)

| Structure       | Headline op(s)                          | Bound (flavor)              | Why it earns a slot |
|-----------------|-----------------------------------------|-----------------------------|---------------------|
| Treap           | insert / delete / search                | O(log n) EXPECTED           | Balanced BST via randomized heap priorities -- far simpler than red-black/AVL while giving good guarantees. The teachable balanced tree; a split/merge core that order-statistics and interval members can reuse. |
| Scapegoat       | insert / delete / search                | O(log n) amortized          | Balanced BST via partial rebuilds on an alpha-weight-imbalance trigger -- no per-node balance metadata. The AMORTIZED-worst-case member and the honest O(n)-single-rebuild teaching case (section 5). An alternative to Treap where determinism (no RNG) is wanted. |
| OrderStatTree   | select(k) / rank(x) + insert / delete   | O(log n)                    | k-th smallest and "how many below x" in O(log n). Either an augmented Treap/Scapegoat (subtree-size column) or a Fenwick-over-value-domain; state the boundary between the two rather than shipping both blindly. |
| IndexedHeap     | push / popMin / decreaseKey(handle)     | O(log n) worst-case         | Binary heap + a handle->position map so `decreaseKey`/`remove` are O(log n) -- what Dijkstra/A\* actually need and a plain heap cannot do. Uses the `keys:'int'` index substrate. Possibly Tier 1.5 given how often it is the real requirement. |
| SortedArray     | insert / search / rangeIter             | search O(log n); insert O(n) worst, amortized-cheaper with deferred/batched rebuild | Sorted dynamic array + binary search with occasional rebuilding. The AMORTIZED member and an honest edge case: worst-case O(n) insert stated up front, witness MAX bar shows the rebuild spike. Best when reads dominate writes. |
| MinMaxHeap      | pushMin/Max / popMin / popMax / peekMin/Max | O(log n) worst-case         | Double-ended priority queue (DEPQ) in ONE array-embedded heap: alternating min/max levels give BOTH extremes in O(log n) over a single flat typed array, no second structure. Old but gold (Atkinson et al. 1986). The zero-GC answer to "I need a bounded window's min AND max as a priority queue" -- the interval-heap variant is a preset. Naturally node-free; a clean second heap-family witness beside BinaryHeap. |
| SplayTree       | get / set / delete / successor          | O(log n) AMORTIZED (self-adjusting) | Self-adjusting BST: every access splays the touched node to the root, so a working-set / recently-used access pattern beats the log (the working-set theorem). No balance metadata at all -- a pointer-free node-pool member. The honest amortized-with-a-real-single-op-spike hero AND the "your access pattern is skewed" specialist (LRU-ish locality, rope/edit buffers). Deterministic (no RNG), unlike Treap. |

### Tier 3 -- adjacent / substrate (evaluate; may fold in or cross-reference)

| Structure       | Headline op(s)                          | Bound              | Note |
|-----------------|-----------------------------------------|--------------------|------|
| NodePool        | alloc / free                            | O(1)               | The pointer-free index node allocator (free-list + optional generational handles) the skip list / treap / BST reuse. This is [[lite-o1]]'s `SlotPool` / lite-arena's Arena -- reconcile, cross-link, do NOT fork (section 6). Substrate, not a headline O(log n) member. |
| DaryHeap        | push / popMin                           | O(log_d n) worst-case | d-ary heap: shallower tree, fewer sift levels, better cache and faster decrease-key. Likely a BinaryHeap preset (`arity` option) rather than a separate member. (superseded: ADR 0023) |
| DaryHeapPreset  | push / popMin                           | O(log_d n) worst-case | (see DaryHeap above) -- a `BinaryHeap({arity:d})` preset, not a separate class. (superseded: ADR 0023) |
| BinomialHeap    | push / popMin / meld                    | O(log n) worst-case | Forest of binomial trees; O(log n) MELD of two heaps (an array heap cannot meld cheaply). The clean, WORST-CASE mergeable heap -- the honest baseline the fancier melding heaps are measured against. Pointer-free node-pool member. |
| PairingHeap     | push / popMin / decreaseKey / meld      | O(log n) amortized (decreaseKey o(log n) conjectured) | The practical self-adjusting mergeable heap: dead-simple to implement, superb in practice, and its decrease-key is famously fast-but-subtle to bound. The honest "great measured constants, delicate amortized analysis -- here is the witness, not a promise" member. |
| FibonacciHeap   | push / popMin / decreaseKey / meld      | popMin O(log n) amortized; decreaseKey / push / meld O(1) amortized | The textbook Dijkstra/Prim optimum: O(1) amortized decrease-key is what makes the classic shortest-path bound. Routed HERE from [[lite-o1]] (it is amortized-log, not constant). Old but gold, heavy, and the honest teaching case for "asymptotically optimal, often beaten in practice by a pairing heap" -- ship with the caveat measured. |
| IntervalTree    | insert / stab / overlapQuery            | O(log n + k)       | Augmented BST for interval overlap queries (the `+k` is output size). Practical (scheduling, genomics, collision broadphase) but augmentation-heavy; a Treap-core specialization if it lands. |
| Fenwick2D       | update(x,y) / prefix(x,y) / rangeSum    | O(log n * log m) worst-case | The Fenwick trick in two dimensions: cumulative sums over a grid (image integral tables, 2D range counts, submatrix sums). A flat-array preset of Fenwick once the 1D member ships; naturally zero-GC. |
| WeightBalanced  | insert / delete / search / select / rank | O(log n) worst-case | Weight-balanced tree (BB[alpha]): balance by SUBTREE SIZE, which the tree already stores -- so order-statistics (select/rank) come free and there is no separate balance byte. Deterministic (no RNG). A strong OrderStatTree substrate and the functional-persistence-friendly balanced BST. (closed 2026-12-29: C1 BPlusTree approved, section 24) |

### Tier 4 -- exotic but a golden niche (research track; each a dedicated future member with an honest "when it pays" note)

These are less-known structures that own a sharp niche no Tier 1-2 member covers. Each is "old but gold"
in its corner of the literature; each earns a slot only with the witness + the honest caveat that its
constant factor or its `+k`/`log^2` term is real. Build any of these only after the core roster and only
when a real use case names it.

| Structure          | Headline op(s)                              | Bound (flavor)                    | The golden niche it owns |
|--------------------|---------------------------------------------|-----------------------------------|--------------------------|
| PersistentSegTree  | version(t).rangeQuery / kthInRange          | O(log n) query, O(log n) new-version | FULLY PERSISTENT (functional) segment tree: every update forks a new version sharing O(log n) nodes with the old, so you can query any past version AND answer "k-th smallest in [l, r]" offline. The classic competitive-programming golden hammer; the node-pool + copy-path teaching beat. Space is O(n log n) over the version history -- stated up front. |
| MergeSortTree      | countInRange(l, r, <= v) / kthInRange        | O(log^2 n) query, O(n log n) build | A segment tree whose every node stores its subrange SORTED: answers "how many values <= v in positions [l, r]" and range-k-th by binary-searching each covering node. STATIC (build-once). The honest O(log^2 n) member -- its extra log is the teaching point vs the persistent tree. |
| WaveletTree        | rank / select / quantile / rangeCount        | O(log sigma) per op               | Rank/select/quantile over a sequence drawn from an integer alphabet sigma: "how many x <= v in [l, r]", "the k-th smallest in [l, r]", "position of the j-th occurrence of v". A succinct-structures cornerstone (bio-informatics, text indexing). O(log sigma) not O(log n) -- so it lives on the boundary with lite-loglogn; it earns a lite-logn slot as the general-sequence range member. Static; bit-packed, naturally cache-friendly. |
| LinkCutTree        | link / cut / pathAggregate / findRoot         | O(log n) amortized                | DYNAMIC forests: maintain a forest of rooted trees under link/cut and answer path queries (sum/min/max on the path to the root) in amortized O(log n). The dynamic-connectivity / dynamic-MST / max-flow workhorse. A splay-tree-of-preferred-paths -- the deepest "exotic but foundational" member. Amortized with a real single-op spike; witness MAX bar earns its keep. |
| EulerTourTree      | link / cut / connected / subtreeAggregate     | O(log n) amortized                | Dynamic connectivity for UNROOTED forests via an Euler tour held in a balanced BST: `connected(u, v)`, subtree aggregates, and link/cut under edge insertions/deletions. The simpler-to-reason dynamic-forest sibling of LinkCutTree (subtree, not path, queries). |
| CartesianTree      | build / rangeMinQuery (via LCA)               | O(n) build, O(1) RMQ with prep     | The tree whose in-order is the array and whose heap-order is by value: its LCA IS the range-minimum. The bridge between lite-logn (a treap is a Cartesian tree on random priorities) and lite-o1's SparseTable/StaticRMQ -- a teaching cross-link more than a standalone member, but a beautiful one. |
| XorTrie            | insert / maxXor(x) / kthXor / erase           | O(w) = O(log U) per op            | Binary trie over the bits of integer keys: "the present key that MAXIMIZES x XOR key" in O(w) bit-steps -- the max-XOR-pair / XOR-basis-adjacent golden hammer (networking, competitive programming). O(log U) not O(log n): a bounded-integer member that sits on the lite-loglogn boundary; ship here only if the XOR query (not successor) is the point. Pointer-free 2-ary node pool. |

### The boundary -- explicitly NOT in lite-logn (out of scope, and why)

Naming the boundary is the honesty discipline (as lite-lru kept LIRS/CLOCK-Pro out of its v1 and
lite-o1 keeps heaps out of ITS scope). These are fine structures, but their headline op is not the
log, so they do not belong here:

- **O(1) / O(1)-amortized structures** -- sparse set, ring deque, union-find, bucket queue, hash map.
  That is [[lite-o1]]. In particular a bounded-integer priority queue is O(1) (Dial's bucket queue in
  lite-o1; and lite-scheduler's `FastBitScheduler` is an O(1) 32-tier bucket queue). lite-logn's heap is
  the GENERAL comparator priority queue whose bound is O(log n); the two are siblings, not rivals -- see
  section 6.
- **O(log log n)** -- van Emde Boas / y-fast trie successor-predecessor over a bounded integer universe.
  Sub-logarithmic; a DIFFERENT package if ever wanted.
- **O(n log n) comparison sorts** -- a sort is an algorithm, not a data structure (heapsort falls out of
  BinaryHeap and is noted as a recipe, not a member).
- **Red-black / AVL trees for their own sake** -- strictly worst-case O(log n) but heavy and error-prone;
  lite-logn deliberately prefers the SIMPLER Treap (expected) and Scapegoat (amortized) that give
  comparable guarantees with far less code, per the user's steer. Ship an RB/AVL only if a member proves
  it needs strict per-op worst-case that Scapegoat's amortization cannot provide.
- **LSM-tree and disk B-trees** -- O(log n) but block/disk-oriented; a different niche (a `lite-store`-adjacent
  package), out here. **An in-memory B+ tree is inside the boundary** (cache-conscious ordered map; maintainer,
  2026-12-27), and `BPlusTree` was approved (2026-12-29; section 24, LEDGER #84) and built (2026-12-30,
  for 1.7.0). ADR: decisions/0024-bplustree.md.

If a sibling "sub-logarithmic but not constant" family (vEB and friends) is ever wanted, it is its own
package. lite-logn holds the line at the logarithm, just as lite-o1 holds it at the constant.

---

## 5. The Growth-Honesty Hook (worst-case vs expected vs amortized)

O(log n) is not one promise -- it is three, and conflating them is the dishonesty this family refuses:

- **Worst-case O(log n)** -- every single op is `<= c*log n` (BinaryHeap, Fenwick, SegmentTree). The
  strongest promise; these are preferred for the core tier.
- **Expected O(log n)** -- randomized, `O(log n)` with high probability, but an unlucky coin sequence or
  an adversarial input can degrade (SkipList, Treap). The honest caveats: ship DETERMINISTIC seeding for
  reproducibility, document that a hostile input can push the tail out, and let the witness report the
  ACTUAL distribution rather than the expectation. This is lite-logn's "measure your own workload"
  counterpart to lite-filter's "measure your own keys."
- **Amortized O(log n) (or amortized worst-case)** -- a single op can be O(n) but the SEQUENCE averages
  down (SortedArray's rebuild, Scapegoat's partial rebuild). The single spike is real and must be
  stated and MEASURED, never hidden.

The discipline, enforced by the harness:

- Every member documents its flavor and its worst-case single-op cost explicitly, in the README and the
  `dump()`-drawn demo.
- The witness harness (section 2) reports the **max single-op time** across the batch, not just the mean
  ns/op -- so a rebuild spike or a degenerate-input blowup shows up as a tall bar even when the average
  still fits the log line. The latency distribution (benchmark dimension 1) is its quantified form.
- Fixed-capacity members that fail closed at capacity (rather than silently growing and paying an
  amortized resize) are PREFERRED, matching the suite's "fail closed on every unverified state" law.
  Growth, where offered, is opt-in and its amortized cost is labeled.

This is the lite-logn equivalent of BlockedBloom reporting its FPR penalty as a labeled floor: the
logarithm is stated with its flavor and its edges, and the bench proves both the promise and its price.

---

## 6. Boundaries with sibling packages (no duplication)

The suite ships one clear niche per package. lite-logn must not re-implement what a sibling already owns:

- **[[lite-o1]]** (the O(1) family) is the closest sibling and the intended pair: lite-o1 holds the
  constant, lite-logn holds the logarithm. Cross-link heavily; keep the witness harnesses recognizably
  kin (flat line vs straight-log line). Any bounded-integer priority queue (O(1)) is lite-o1's, not a
  lite-logn heap.
- **lite-arena** (zero-GC ECS allocator) and lite-o1's **`SlotPool`** already provide a free-list slot
  allocator. lite-logn's `NodePool` is the same primitive; re-export or depend rather than fork. Resolve
  the ownership at planning time (this is the single most important cross-package decision).
- **lite-scheduler** ships `FastBitScheduler`, an O(1) 32-tier Int32 bucket queue for BOUNDED integer
  priorities. lite-logn's `BinaryHeap`/`IndexedHeap` is the GENERAL comparator priority queue at O(log n);
  the README must state the boundary so a user with small integer priorities is sent to the O(1) tool.
- **lite-fastbit32** (branchless 32-bit flag manager): any lite-logn member needing a bitmap uses it as a
  policy-local dependency, never a reimplementation.
- **lite-filter** owns approximate membership and probabilistic sketches; lite-logn owns exact ordered
  structures. No overlap, noted for completeness.
- **lite-lru** uses ordering internally for eviction but is a cache, not an ordered-collection library;
  cross-link only.

---

## 7. Reference Implementation: BinaryHeap (the headline member)

The cleanest demonstration of a real O(log n) constant per level, array-embedded so it is zero-GC with
no node pool at all. Min-heap over a numeric key column; a comparator/`arity` variant is a later preset.

```js
/**
 * BinaryHeap -- a zero-GC O(log n) binary min-heap over a flat typed array.
 *
 * push/pop are O(log n) worst-case: one sift up or down the tree, and the tree has
 * ceil(log2(n)) levels. The heap is COMPLETE, so it lives in an array with implicit
 * children at 2i+1 / 2i+2 -- no nodes, no pointers, nothing allocated per op. peek is
 * O(1). Fixed capacity; fail closed on overflow (never a silent grow + amortized resize
 * that would break the worst-case bound). `null` is not zero: an empty pop returns
 * undefined, never a real key.
 */
export class BinaryHeap {
    constructor(capacity) {
        if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("[lite-logn] capacity must be an integer >= 1");
        this._keys = new Float64Array(capacity); // the heap array; _keys[0] is the root (min)
        this._cap = capacity;
        this._n = 0;
    }

    get size() { return this._n; }
    get capacity() { return this._cap; }

    /** The minimum, or undefined if empty. O(1). */
    peek() { return this._n > 0 ? this._keys[0] : undefined; }

    /** Insert a key. O(log n): sift the new leaf up to its level. Fail closed when full. */
    push(key) {
        if (typeof key !== "number" || Number.isNaN(key)) throw new TypeError("[lite-logn] key must be a non-NaN number: " + String(key));
        if (this._n === this._cap) throw new Error("[lite-logn] BinaryHeap full (" + this._cap + ")");
        const a = this._keys;
        let i = this._n++;
        a[i] = key;
        while (i > 0) {                          // sift up: at most log2(n) swaps
            const parent = (i - 1) >> 1;
            if (a[parent] <= a[i]) break;
            const t = a[parent]; a[parent] = a[i]; a[i] = t;
            i = parent;
        }
        return this;
    }

    /** Remove and return the minimum, or undefined if empty. O(log n): sift the last leaf down. */
    pop() {
        const n = this._n;
        if (n === 0) return undefined;           // empty is undefined, never a stale slot
        const a = this._keys;
        const min = a[0];
        const last = a[--this._n];
        if (this._n > 0) {
            a[0] = last;
            let i = 0;
            for (;;) {                           // sift down: at most log2(n) swaps
                const l = 2 * i + 1, r = l + 1;
                let m = i;
                if (l < this._n && a[l] < a[m]) m = l;
                if (r < this._n && a[r] < a[m]) m = r;
                if (m === i) break;
                const t = a[m]; a[m] = a[i]; a[i] = t;
                i = m;
            }
        }
        return min;
    }

    /** Empty the heap in O(1): reset the count, touch no store. */
    clear() { this._n = 0; }
}
```

The teaching beat: push and pop each touch exactly one root-to-leaf PATH, and the tree height is
`ceil(log2(n))`, so the cost is one level of work per doubling of `n` -- the witness's straight line,
made of `<=` comparisons and swaps with zero allocation. The foil (a sorted array kept in order by an
O(n) shift per insert) curves off that line as `n` grows.

---

## 8. Experimental Direction: Fenwick tree (the trick worth teaching)

The member whose Big-O is most delightfully non-obvious and most in need of the witness: BOTH a
point-update AND a prefix-sum query in O(log n) over a single flat array, using nothing but the
lowest-set-bit trick. "How can update and query BOTH be logarithmic on a plain array?" is exactly the
claim a reader should demand proof of, and the harness delivers two straight log lines.

```js
/**
 * Fenwick (Binary Indexed Tree) -- zero-GC O(log n) prefix sums over a flat typed array.
 *
 * update(i, delta) and prefix(i) are both O(log n): each walks the indices whose binary
 * representation differs by one lowest-set-bit step (i & -i), and there are at most
 * log2(n) such steps. No nodes, no pointers, nothing allocated per op. 1-based indices
 * internally (index 0 is the identity sentinel -- null is not zero here either).
 *
 * The HONEST note (section 5): worst-case O(log n) per op, no amortization games. The
 * witness reports the max single-op time so the flat log line is proven, not assumed.
 */
export class Fenwick {
    constructor(size) {
        if (!Number.isInteger(size) || size < 1) throw new RangeError("[lite-logn] size must be an integer >= 1");
        this._n = size;
        this._t = new Float64Array(size + 1);    // 1-based; _t[0] unused (the NIL/identity sentinel)
    }

    get size() { return this._n; }

    /** Add delta at position i (0-based). O(log n): climb by lowest-set-bit. */
    update(i, delta) {
        if (i < 0 || i >= this._n) throw new RangeError("[lite-logn] index out of range: " + String(i));
        if (typeof delta !== "number" || Number.isNaN(delta)) throw new TypeError("[lite-logn] delta must be a non-NaN number: " + String(delta));
        const t = this._t;
        for (let k = i + 1; k <= this._n; k += k & -k) t[k] += delta; // <= log2(n) steps
    }

    /** Sum of positions [0, i] (0-based, inclusive). O(log n): descend by lowest-set-bit. */
    prefix(i) {
        if (i < 0 || i >= this._n) throw new RangeError("[lite-logn] index out of range: " + String(i));
        const t = this._t;
        let s = 0;
        for (let k = i + 1; k > 0; k -= k & -k) s += t[k];             // <= log2(n) steps
        return s;
    }

    /** Sum of positions [lo, hi] (0-based, inclusive). Two prefix queries. O(log n). */
    rangeSum(lo, hi) {
        return lo > 0 ? this.prefix(hi) - this.prefix(lo - 1) : this.prefix(hi);
    }

    /** Zero all counts in place, no realloc. O(n) once (setup), not a hot-path op. */
    clear() { this._t.fill(0); }
}
```

Why it is the "experimental direction" slot (the UnionFind / LiteMGLRU counterpart in [[lite-o1]]): the
`i & -i` lowest-set-bit walk is the trick that BUYS the logarithm, it is invisible until you see it, and
the witness turns "trust me, both are O(log n)" into two measured straight lines. The `SkipList`
(section 4) is the randomized-honesty hero and the pointer-free node-pool showcase; its zero-GC
reference implementation (per-level `Uint32Array` `next` columns over a `NodePool`) is a natural
follow-up note once the substrate is finalized.

---

## 9. The Demo (in the style of lite-lru / lite-o1)

A repo-only dev artifact, never shipped in the tarball, modeled beat-for-beat on lite-lru's and
lite-o1's demos:

- **One shared op-stream fed to all members side by side.** The "trace" is a stream of structure ops
  (pushes/pops/updates/queries/inserts) from a seeded workload at a chosen `n`. Each panel is drawn
  STRICTLY from that member's live `dump()`/`inspect()` snapshot after each step -- no shadow state.
- **The headline stat is the O(log n) witness.** Each panel shows a live **ns/op reading and the
  log-linear fit**; as you crank `n` up by orders of magnitude, the member's point stays ON the straight
  line while a second lane runs the member's FOIL (the O(n) default) and visibly leaves it. The
  straight-log-line-vs-departing-foil pair is the demo's whole point, exactly as "flat vs collapsing" is
  lite-o1's and "hit-rate vs Belady OPT" is lite-lru's.
- **Each panel draws the STRUCTURE, from its snapshot.** BinaryHeap: the tree levels filling and the
  sift path highlighting on each push/pop. Fenwick/SegmentTree: the array cells and the `i & -i` (or
  range-fold) touch-path lighting up per op. SkipList: the express lanes and the search descending
  through levels. Treap/Scapegoat: the tree rebalancing / rebuilding live.
- **Architecture mirrors the five-file demo.** `Visualize.mjs` (headless engine, imports only the
  package main, Node-main prints a per-member ns/op + fit table), `renderers.mjs` (pure, one renderer per
  member, each declares its snapshot `fields` + a `model(snap)` the test deep-equals against `dump()`),
  `serve.mjs` (zero-dep http, computes the seeded op-stream + the foil timings, serves statics),
  `visuals.html` (dark terminal-green, one canvas panel per member, controls: structure / workload /
  seed / **n** / play / step / speed), `Demo.test.mjs` (model==dump, renderer teeth, determinism,
  zero-alloc engine step, leak-free build/run/reset, fail-closed serve + fetch matrix).
- **The honesty caveat rendered:** for randomized and amortized members the panel also shows the **max
  single-op** bar (section 5), so the demo never lets an expected/amortized member masquerade as
  worst-case O(log n). A "seed" control lets the viewer watch a randomized member's tail move.

The demo and any build/insertion animations are their own later sessions, as with lite-filter and
lite-o1; the first demo shows steady-state ops + the logarithmic-growth witness.

---

## 10. Recommended Path

1. Finalize the zero-GC substrate: confirm `NodePool` against lite-arena / lite-o1's `SlotPool` (section
   6) so the pointer-free members do not fork an allocator, and settle the array-embedded vs node-pool
   split per member.
2. Ship **BinaryHeap** as the headline member (array-embedded, the cleanest O(log n) witness) + the
   `logWitness` harness (section 2) as a core feature from day one, alongside the standing zero-alloc
   perf gate (@zakkster/lite-perf-gate, as adopted in lite-o1).
3. Add **Fenwick** (the trick worth teaching, worst-case, naturally zero-GC), then **SegmentTree** (the
   range workhorse), then **SkipList** (the randomized hero + the node-pool showcase).
4. Ship the demo (section 9) once 3-4 members exist, so the witness comparison has range.
5. **ADOPT the completed benchmark suite (section 3):** the eight-dimension framework is DONE in lite-o1
   (Bench v2 -- `Template.mjs` + `METHODOLOGY.md` written for the siblings to copy). Port it verbatim,
   then add only the log-linear witness fit (dimension 1) and the ordered foils. This is a copy-and-wire
   session, not a design-from-scratch one; do it once 3-4 members exist so the sweep has range.
6. Move into Tier 2: Treap / Scapegoat (the balanced BST pair), OrderStatTree, IndexedHeap (decrease-key
   for Dijkstra/A\*), SortedArray (the amortized member), MinMaxHeap (the DEPQ), SplayTree (the
   self-adjusting/working-set member) -- one concept per release.
7. Keep Tier 3 as presets/substrate (DaryHeap as a `BinaryHeap({arity})` preset (superseded: ADR 0023), Fenwick2D as a Fenwick
   preset, NodePool as shared substrate) and the mergeable-heap family (BinomialHeap -> PairingHeap ->
   FibonacciHeap, the worst-case -> practical -> textbook-optimal progression) plus IntervalTree /
   WeightBalanced (closed 2026-12-29, section 24) on the research track until each earns a standalone slot.
8. **Tier 4 (exotic but a golden niche)** -- PersistentSegTree, MergeSortTree, WaveletTree, LinkCutTree,
   EulerTourTree, CartesianTree, XorTrie -- each a dedicated future member built ONLY when a real use case
   names it, each shipped with the witness AND its honest caveat (the `+k`, the `log^2`, the O(w), or the
   amortized single-op spike). These are the "old but gold / exotic" reserve, not the near-term queue.
9. Every member proven by `node --expose-gc test/torture.mjs` (0 B/op) AND the witness gate (the
   log-linear fit stays within its `R^2` floor and slope band across the `n` sweep) AND the perf gate.
   No gate output is a FAIL.

Cadence (per the user, mirroring lite-o1): ONE member per session, DISCUSSION-DRIVEN -- the planner
produces the spec, it comes back to the user to study and refine BEFORE any code, then
coder -> reviewer -> qa + the torture, witness, and perf gates. A+ bar per member.

---

## 11. Open Questions

- **The package name -- DECIDED (user, 2026-09-15): `lite-logn`.** Folder `LiteLogN`, single
  PascalCase main file `LogN.js`. Rejected: `lite-log-n` (the user's call -- npm's search/normalization
  handles the extra hyphen-separated token poorly, hurting discoverability and inviting confusion with
  `log` packages) and `lite-log` (reads as a LOGGING library). `lite-logn` is the lean, unambiguous form
  that still spells "log n". Error tags are `[lite-logn]`.
- **The witness's fit thresholds.** What `R^2` floor and slope band make a fair, non-flaky gate for
  "genuinely logarithmic" across machines and CI noise -- strict enough to catch a hidden O(n) or a
  degenerate randomized run, loose enough not to fail on a busy runner? (lite-o1's flatness-floor
  question, transposed to a linear fit.)
- **`NodePool` ownership.** Re-export lite-o1's `SlotPool`, depend on lite-arena, or ship a deliberately
  separate general primitive? The single most consequential cross-package call (section 6).
- **The ordered-collection spine's honest reach.** How much of `get`/`has`/`delete`/`min`/`successor`/
  `rank` can be a shared interface before it lies about members that do not fit it (a heap has no
  `successor`; a Fenwick tree has no `get` in the map sense)? (lite-o1's spine-reach question.)
- **Treap vs Scapegoat as the first balanced BST.** Randomized-expected (simpler, needs a seeded RNG and
  a distribution story) vs amortized-deterministic (no RNG, but an O(n) rebuild spike). Ship one first,
  or both as the "randomized vs deterministic" honest pair?
- **Benchmark framework -- RESOLVED (user, 2026-09-16): ADOPT, do not fork or reinvent.** lite-o1's
  Bench v2 is complete and shipped a `Template.mjs` + `METHODOLOGY.md` expressly for the siblings to copy.
  lite-logn ports that harness verbatim (a dev-only shared blueprint, zero RUNTIME deps preserved) and
  changes only the witness FIT (log-linear vs `log2(n)`) and the ordered FOILS. The only open sub-question
  is calibrating the witness's own R^2 floor + slope band (the item above), not the harness.
- **What does further user research add or reorder?** (This roster folds in the user's candidate list;
  treat any additional notes as authoritative input at planning time.)


---

## 12. Final-sweep audit of 1.3.0 (2026-09-25) -- the record behind ROADMAP section 8

Two parallel read-only audits of 1a38599. The allocation method: count minor GCs (scavenges) at
N=200k and 8N under `--max-semi-space-size=4` (Node 26.8.2), one lane per process, inputs from a
Float64Array. Input kinds were int / frac / p30 / p31 / n31 / p53. Each lane ran fresh and after a
warm-up of every class at every kind. Calibration: one 16 B box per op reads 24 fresh / 12 warmed.

### 12.1 Why the gates passed

Every perf and torture input is `& 0xffff`, a Smi, so no double ever crossed a call. The teeth
were a fresh `[]`, far above the one-box signal. The driver tiering was also unstable: one long
`hot(n)` call ran in Maglev code that boxes double arguments, and runs flipped between 0 and 24.
The fix is many ~2k-op calls after a long warm-up.

### 12.2 Lessons (new for the suite)

1. **A tagged phi is a box per iteration.** `let a;` assigned in an if/else chain where ONE branch
   calls a generic helper (`segGcd`) keeps `a` tagged in every kind's code path. The sum kind then
   boxes at every tree level (LCT `_pull`, SegmentTree, 2D, PST): hundreds of B/op from one line.
   Store per branch, or give each kind its own loop.
2. **"Clean when inlined" is not clean.** SegmentTree 1D reads 0 in a monomorphic probe and 244
   B/op with inlining off. A cross-module consumer (lite-hud's `write()`, a large function) is the
   non-inlined case, so gate it with `--max-inlined-bytecode-size=0` (N3).
3. **`number | undefined` returns always box**, even inlined. An API that a consumer calls per frame
   needs an integer-slot or `Into` form.
4. **A Uint32 word >= 2^31 is not a Smi**, even with integer INPUTS: WaveletTree's popcount helper
   boxes its argument. `| 0` fixes it.
5. **Recursion is a capacity bug.** A recursive walker over a pooled structure is bounded by the
   stack, not by `capacity`. Pairing/Fibonacci heaps reach stack depth with ordinary descending
   pushes, and the recovery path (`clear()`) is itself recursive.
6. **Views that share an arena share `clear()`.** Any split / view API must scope destructive
   operations to its own reachable set.
7. **Finite in, NaN out.** Door checks for finiteness are not enough for sum folds: 1e308 + 1e308
   overflows to Infinity, and a later subtraction gives NaN that sticks. Bound the magnitude, or
   accept and disclose it.

### 12.3 For the lite-hud M5 consumer

- Fenwick: 0 B/op on the ring pattern (set + wrapped two-query window). No accumulating drift
  (1.1e-12 over 1e7 overwrites). Transient cancellation after a huge value is healed within one lap.
- SegmentTree min/max: one box per call for the HUD-passed value (entry) unless inlined, so it
  needs `setFrom(buf, i)` (F11). Sum is F4.
- WaveletTree: exact (0 mismatches / 216k). It throws tagged on NaN, so filter NaN slots before
  building. `quantile` is 16 B/call and a build is ~12 KB; a 0 B/op render needs `quantileInto` +
  `rebuildFrom` (F11, F14).
- CartesianTree: clean.

### 12.4 Independent reproduction (same day, fresh probes)

F1-F11 and F13 reproduce (ROADMAP 8.1 has the per-finding numbers). Two results differ from the audit,
and one finding was missed:

- **The polarity is driver-dependent.** LCT `pathAggregate(u, v)` on fractional sums read 1749 fresh
  and 25 after a gcd warm-up. The audit read 24 fresh and 897 warmed. Either way, the tagged phi boxes
  in SOME feedback state, so a gate has to run both states.
- **F12 does not reproduce.** The perf gate passed 71/71 in 4 runs: plain, 6 burners (twice), and 12
  burners on 12 cores.
- **A closure-captured accumulator is its own box.** A first probe wrote `acc += q()` into a `let` that
  a closure captured. That boxed on every op and hid the real signal (st2 query int read 24 instead
  of 1). A probe's sink must be a function local, written once per chunk to a typed array. The N1
  driver has to follow the same rule, or the gate measures itself.
- **The fixes work.** On a scratch copy, the store-per-branch `_pull` took 363 -> 12 and 1749 -> 13
  (the residue is the argument or return box). `| 0` at all three `wtPopcount32` call sites took
  373 -> 1.
- **New doc drift:** README's Constants table still says `VERSION` is `'1.1.1'`.

---

## 13. EulerTourTree -- design notes for v1.5.0 (ROADMAP section 9)

**The niche.** LinkCutTree folds PATHS in a ROOTED forest and defers subtree folds (0021 D-LCT6).
An Euler-tour tree folds SUBTREES and whole COMPONENTS in an UNROOTED forest under link / cut. It also
answers `connected` without restructuring anything. It is also the substrate of general-graph dynamic
connectivity (Holm-de Lichtenberg-Thorup keeps one ETT forest per level), which is a possible later
member and out of scope here.

**The tour (Henzinger-King).** Each vertex gets one node, which holds its value. Each edge gets two arc
nodes, u->v and v->u, which hold the fold identity. A tree's tour is the CYCLIC sequence of its arcs.
Each vertex node is placed right after one of its entering arcs (an isolated vertex is a one-node
tour). Rotations do not change the cyclic order, so any linearization is a valid representation, and
"reroot at u" is just a rotation that starts at u's node.

- **link(u, v):** `rot_u(T_u) ++ [u->v] ++ rot_v(T_v) ++ [v->u]`, where `rot_x` starts at x's node.
  Both ends of `rot_x` are "at x", so the spliced sequence is a valid cyclic tour. u's node ends up
  cyclically right after the arc v->u, so the invariant holds.
- **cut(u, v):** write the tour as `A (u->v) B (v->u) C`. The two trees are `B` and `C ++ A`. Free the
  two arc slots.
- **Subtree fold of v's side of edge (v, p):** this is the cyclic segment strictly between p->v and
  v->p. Proof sketch: every vertex x on v's side has all of its incident arcs inside that segment, and
  x's node sits after one of them. v's own node sits after p->v, or after the arc from v's old parent,
  and both of those are inside the segment. When p->v comes before v->p in the linearization, the
  segment is one open range. Otherwise it is the complement, which is two ranges. Every admitted fold
  is associative and commutative, so no inverse is needed and min / max / gcd work.

**Treap over splay (the D-ETT1 lean).** A splay would give amortized bounds, but the amortized
argument only covers accesses that splay. An unsplayed parent climb from a vertex to its root is
unbounded, so every read would have to splay, and every read would mutate. That is the LCT F9 / S3
class of problem again. A treap with parent pointers keeps expected O(log n) depth no matter the
access pattern. Then `connected` is two parent climbs, a rank is a climb that sums left-subtree sizes,
and a range fold is a top-down read, all non-mutating. The priorities come from the family's seeded
LCG, the same one Treap uses. Split and merge must be ITERATIVE (lesson 12.2.5). One approach is the
top-down two-hand method that SplayTree already uses, with slot 0 as the header and the touched spine
recorded in `_stk` and pulled bottom-up. The other is a bottom-up split from the node along its parent
chain. The planner picks one.

**Footprint.** 3V-1 slots x (l, r, p, prio, size, vcount as Uint32 + val, agg as Float64 = 40 B) plus a
>= 4V-entry arc table at 12 B/entry, about 170 B per vertex. That is the co-headline for D3. LCT is about
41 B per vertex, and ETT pays the difference for subtree folds and read-only connectivity.

**Lessons applied from birth:** no tagged phi in `_pull` (12.2.1); `<= 1 box/op` for double returns
from non-inlined calls, disclosed (12.2.2-3); iterative everywhere, with clear() tested on a 2^20
path (12.2.5); no views, so no shared-clear hazard (12.2.6); the sum bound from S1 (12.2.7).

---

## 14. Cache-conscious track -- research intake (2026-10-18)

Sources: `../Research/CACHE_RESEARCH.md` (2026-10-07, lite-logn 1.5.1) and
`../Research/BITWISE_RESEARCH.md` sections 1 and 8. The plan these feed is
ROADMAP section 11.

**The question asked:** can combining lite-logn structures reduce the
cache-miss factor, at a price?

**Tier of every number below: REPORTED.** They were measured on another host
(4 vCPU Xeon @ 2.3 GHz, L2 2 MB/core, **L3 260 MB shared**, Node 22.22.0,
shared VM, best of 5, uniform random keys, no hardware counters). Run-to-run
variation was 30-50% at >= 1e6, so ratios under ~1.3x there are not
conclusive. The prototypes (Eytzinger, S-tree, d-ary heaps) are short,
unoptimised scripts: compare prototype with prototype for layout effects,
and use the shipped-class rows as anchors. Nothing here was re-measured this
cycle.

### 14.0 Short answer

- **Point lookups: no.** Replacing an O(1) hash with any O(log n) structure
  adds misses. The best ordered layout is 2-3x slower than hashing at every
  size, and Treap is ~19x slower than CuckooMap at 4e6.
- **Yes, at a price, in three situations:**
  1. workloads with **key locality** (range scans, successor walks);
  2. making lite-logn's own structures cheaper **per level**;
  3. succinct encodings once the plain data leaves the cache. This one is
     untested; that host's L3 held everything.

The rule behind all of it: **a lookup's misses ~= the number of levels whose
data is not already hot.** Ordered layouts can cut levels (B-trees, d-ary
heaps) and keep the top levels hot (Eytzinger, B-trees). They cannot reach a
hash's one level.

### 14.1 E1 point `has()` on random present keys (ns/op)

| n | CuckooMap (lite-o1) | `Map` | SortedArray | Treap | binary search (proto) | Eytzinger (proto) | S-tree B=8 (proto) |
|---|---|---|---|---|---|---|---|
| 1e3 | 26.5 | 27.7 | 64.3 | 55.6 | 66.6 | 61.4 | 76.7 |
| 1e4 | 42.6 | 28.6 | 93.1 | 127.9 | 101.6 | 90.3 | 107.4 |
| 1e5 | 51.1 | 78.2 | 121.8 | 240.8 | 125.6 | 109.6 | 134.2 |
| 1e6 | 77.4 | 107.2 | 259.4 | 1075.7 | 262.5 | 181.5 | 193.9 |
| 4e6 | 116.3 | 242.1 | 376.6 | 2191.7 | 348.6 | 225.6 | 361.0 (noise?) |

2026-12-10: the Eytzinger (proto) column is NOT reproduced on the tuned code: at 4e6 / 1e7
an Eytzinger `get` is 1.217x / 1.325x SLOWER than `SortedArray.get` (PRELIMINARY; section 17).

- **Pointer trees collapse at scale.** Treap is 40x slower at 4e6 than at
  1e3. Node key / left / right live in separate columns at scattered slots,
  so the reads cannot overlap.
- **Eytzinger beats binary search** by 1.45x at 1e6 and 1.55x at 4e6, and
  never loses.
- The scalar S-tree helps at 1e6 (1.35x) and is noisy at 4e6. Without SIMD
  its in-node scan is branchy.
- `SortedArray` tracks the binary-search prototype closely, so lite-logn's
  guards cost almost nothing. The gap is all layout.

**On the B-tree boundary (section 4).** The exclusion reads "block / disk
oriented". That holds for LSM trees but misreads in-memory B-trees, which
are the standard cache-conscious ordered map: Rust's
`std::collections::BTreeMap`, Abseil `btree_map`, Google cpp-btree. A
fixed-capacity, zero-GC typed-array `BPlusTree` would offer:

- internal nodes: a `Float64Array` key block plus an `Int32Array` child
  block, with B = 8-16;
- linked leaves for range scans;
- a private free-list node pool, following the SkipList / Treap precedent.

Expected properties:

- ~log_B n lines per lookup (the S-tree / Eytzinger class);
- `SortedArray`-class range scans;
- O(B + log n) inserts against `SortedArray`'s O(n) shift. That is the
  decisive difference for dynamic ordered data.

The price:

- the most complex member yet (split / merge / borrow, fail-closed at every
  step);
- 50-70% node fill;
- a scalar in-node search, so B stays <= ~16;
- worst-case O(log n) cascading splits (corrected 2026-12-29: this said
  "amortized"); the longest single operation is still disclosed.

The witness claim would be the same `a + b*log2 n` class as the other
ordered members, with a **shallower slope per level** than Treap /
Scapegoat. Reversing the exclusion is a maintainer decision (ROADMAP 11,
C1). *(Given 2026-12-27; the class was approved 2026-12-29, section 24, and built 2026-12-30.)*

### 14.2 E2 16-key range scan from a random start (ns per key returned)

The hash does 16 point gets. `SortedArray` does one `rank()` plus 15
contiguous `valueAt()` reads.

| n | CuckooMap 16x get | `Map` 16x get | SortedArray rank + valueAt | ordered vs best hash |
|---|---|---|---|---|
| 1e3 | 21.8 | 28.5 | 12.4 | 1.8x |
| 1e4 | 41.8 | 28.6 | 13.9 | 2.1x |
| 1e5 | 54.4 | 56.8 | 18.0 | 3.0x |
| 1e6 | 138.8 | 135.7 | 35.0 | 3.9x |
| 4e6 | 213.5 | 246.0 | 57.1 | 3.7x |

This is the real answer to the question. Hashing scatters neighbouring keys,
so every key in a range is a fresh miss. An ordered layout pays one O(log n)
search, then streams lines the prefetcher sees coming. Workloads with this
shape:

- time-ordered event logs;
- Morton / Hilbert-keyed tiles;
- pagination and leaderboards (rank / select);
- interval scheduling;
- id spaces where related entities get adjacent ids.

### 14.3 E3 priority-queue hold model, pop-min + re-push (ns/op)

| n | lite-logn BinaryHeap | proto 2-ary | proto 4-ary | proto 8-ary |
|---|---|---|---|---|
| 1e3 | 99.6 | 113.2 | 143.5 | 142.5 |
| 1e4 | 141.5 | 199.2 | 175.1 | 177.2 |
| 1e5 | 197.6 | 278.3 | 241.5 | 238.4 |
| 1e6 | 343.3 | 461.8 | 333.7 | 379.5 |
| 4e6 | 500.9 | 668.0 | 502.9 | 620.1 |

- The tuned `BinaryHeap` is 1.15-1.4x faster than the plain 2-ary
  prototype, so implementation quality is already high.
- Prototype vs prototype: 4-ary beats 2-ary by 1.14x (1e4), 1.15x (1e5),
  1.38x (1e6) and 1.33x (4e6), and loses at 1e3.
- 8-ary is past the sweet spot.
- **Projected, not shown on lite-logn's code:** an `arity: 4` option gains
  ~1.2-1.35x at >= 1e6, with a small-n regression. It would be an option,
  not a new default.
  *Note, 2026-12-08:* NOT REPRODUCED as projected on the tuned code, 2026-12-06 (LEDGER #66); shipped in
  1.6.0 as the class `QuadHeap`, not an option (ADR 0023).

### 14.4 E4 a filter in front of an index (absent-key rejection)

Mostly a loss. A lite-filter probe (hash plus 1-2 lines) costs about what
the in-memory index probe it skips costs. The best case is 1.1-1.4x at 90%
absent keys, and positives always pay double. Filters pay off in front of
disk, network, a `postMessage`, a long string hash, or DRAM on a small-L3
machine (to be re-tested there). This does not change lite-logn's scope. It
rules out a "filter + ordered index" combination as a speed member.

### 14.5 The pasted-list verdicts that touch lite-logn

- **HAMT / CHAMP / RRB.** 4-8 dependent node reads per lookup, so not a miss
  reducer. `PersistentSegTree` already shows the zero-GC route (path copying
  into a bump arena), and its slope sits with the pointer-chasing members.
  Persistence is worth its misses only for snapshots / undo.
- **"Epoch" SparseTable.** Meaningless: it is a static, build-once RMQ, and
  rebuilding is its only mutation.
- **Succinct structures** (`WaveletTree` here; lite-o1 `RankSelect` /
  `EliasFano`). Plausible once the plain representation leaves the cache.
  Test on a laptop with <= 36 MB L3 at n ~ 1e7-1e8. It could not be shown on
  the 260 MB-L3 host.

### 14.6 Witness disclosure

The witness already gates SkipList `set` over the cache-resident
2^9..2^14 window "so the fit sees the structural level count, not DRAM
latency" (`test/witness.mjs`, the SkipList sweep comments). That is honest gating. The
matching disclosure is a **published, ungated random-access curve beyond the
gated window** (1e5 -> 1e7), so users see what a level costs once data
leaves the cache. That is also where 14.1-14.3's layouts would show their
value. Same idea as the lite-o1 cache-tier line
(`../Research/RESEARCH_EPOCH_O1.md` section 3.5).

### 14.7 Test-harness finding (`BITWISE_RESEARCH.md` section 1)

- **The library is safe.** `LogN.js:1371-1380` steps the Numerical Recipes
  LCG `s * 1664525 + 1013904223` with `Math.imul`, which is an exact 32-bit
  multiply, and folds the result with `| 0`. The doc comment there says why
  (no large intermediate double, no boxing). `BITWISE_RESEARCH.md` called it
  safe because the product stays under 2^53. The shipped code goes further
  and never forms the double at all.
- **`benchmark/Dimensions.mjs` uses the broken form** for heap priorities at
  lines 84, 262, 276, 290 and 304:
  `t = (t * 1103515245 + 12345) & 0x7fffffff`.
  - The double multiply loses low bits once the product passes 2^53, so the
    priority stream repeats with period ~10 k (10,466 from seed 1, measured
    for lite-lru).
  - The effect on a heap benchmark is minor, since priorities still vary.
    But it is the same bug class that, in lite-lru's tests, left ten
    "heavy churn" tests never evicting.
  - Fix: `Math.imul(t, 1103515245)` (ROADMAP 11, C6). It is not applied yet
    because it changes the benchmark's input stream, so the next
    `bench:report` should be re-run after it.

### 14.8 Explicitly don't (measured)

- Pointer trees (Treap, SkipList, Splay) for point lookups at large n
  (~19x worse than hashing at 4e6).
- HAMTs for speed.
- Filters in front of in-memory indexes.
- 8-ary and wider heaps.

---

## 15. 32-way min pyramid ("first index with capacity >= x") -- candidate, on hold (2026-10-20)

Source: `../Research/BITWISE_RESEARCH.md` section 10.2 J (a maintainer Q&A in the lite-o1
session of 2026-10-20). Not measured; not on the ROADMAP until a consumer is named.

- **Shape:** a B-way (B = 32) segment tree that stores the max (or min) of each block. "First
  index whose value is >= x" descends one level at a time, comparing up to 32 children per
  level. It is bounded at O(log_32 U), but not one `clz32` per level the way lite-o1 BitSet is:
  x is a query parameter, so it cannot be baked into a summary bit.
- **Point update:** recompute one block aggregate per level, up to 32 reads each. Bounded.
- **Where it pays:** INDEX-ordered first fit -- shelf atlas packing, "the first worker or slot
  with spare capacity", left-most bin packing.
- **Where it does not:** variable-size BYTE allocation. TLSF (`../Research/SUMMARY.md` #20,
  on hold) answers "a free block of at least `size`" in O(1) with two bitmap reads.
- **Overlap:** a binary segment tree with a descend-to-first query does the same job in O(log2 n).
  The only argument for B = 32 is fewer levels, a cache-tier claim that the C4 curve (`ROADMAP.md`
  section 11) would have to show at the consumer's real size.
- **Verdict: hold.** It is the weakest of BITWISE 10.2's candidates. Revisit only with a named
  consumer and a C4 cache-tier curve.

---

*This document consolidates the design identity, the logarithmic-growth-witness anchor, the full
candidate roster with its explicit boundary, reference implementations, and the demo direction for the
lite-logn project. It is an internal research reference, modeled on lite-o1/RESEARCH.md, and is a PLAN,
not a go: no building until the user greenlights it.*

---

## 16. Hacker's Delight intake: the 0-indexed Fenwick form (2026-11-12) -- a note, no change

Source: Hacker's Delight (Warren, 2nd ed. 2012) via cp-algorithms "Bit manipulation" and the Go port
https://github.com/nikolaydubina/go-hackers-delight (MIT, one file per book section, active 2026-11; checked 2026-11-12). Teaching write-up:
`../../Learning/Bitwise.md` PART 15. Every formula named below was checked against a naive per-bit
oracle (2,000,000 random int32 + edge words, Node 26.8.2, 0 mismatches). Nothing here is timed, nothing
shipped changes, and none of it is a PROPOSAL.

- **The 0-indexed Fenwick tree uses the two cp-algorithms tricks.** lite-logn's Fenwick is 1-indexed and
  walks with `i & -i`. The 0-indexed form (cp-algorithms "Fenwick tree") uses:
  - update: `for (; i < n; i = i | (i + 1)) t[i] += d` (set the lowest 0 bit);
  - prefix: `for (; i >= 0; i = (i & (i + 1)) - 1) s += t[i]` (clear the trailing 1s, then step back).

  Checked against a naive prefix sum at n = 1, 2, 7, 64 and 1000 (20,000 random ops each): 0 mismatches,
  at most ceil(log2(n + 1)) prefix steps.
- **Same O(log n), and neither form is faster on paper.** 0-indexed removes the `+ 1` translation at the API
  edge; 1-indexed keeps `t[0]` free. No change is proposed. If an API ever exposes the raw tree, document
  which convention it uses.
- **Doc finding already recorded** (LiteBisect inventory, ROADMAP lead): LogN.js:7528 calls
  `MergeSortTree._lb` "Branch-free". The loop is branchy and is an upper bound.
- **The Go port's own benchmarks agree with Bitwise.md 12.10.** On its arm64 run, the plain or built-in
  version beat the book's trick for leading zeros and for division by small constants. A book trick is a
  candidate for a measurement, not a speedup.

---

## 17. C2 EytzingerArray research burst (2026-12-10) -- the premise did not reproduce

Question (pre-registered in `.handoff/research/2026-12-09-eytzinger/INTAKE.md`): does a static
Eytzinger (BFS-order) key column, searched with `k = 2k + (e[k] < x)`, buy a speed case over the
shipped `SortedArray.get` at n >= 1e6, and what does the layout cost the surface? Ruling input:
`.handoff/PROPOSAL-eytzinger.md` (Q-E1..Q-E14). No source changed.

**Tier: PRELIMINARY.** One Apple M4 Pro (darwin arm64, 12 cpus, 128 B cache line), node v26.8.2,
every run through `quiet-lock.mjs run`; the host was PRELIMINARY on every timed A/B call (load1
4.2 - 5.7 vs baseline 1.34: a parallel session in this checkout and other packages' work). 3
processes x 15 interleaved rounds x 400,000 ops, paired per-round ratios, an A/A twin, a must-fail
SLOW control, an oracle before timing. A separate B/op lane (each column alone, 2e6 ops, minor GCs
after an awaited flush, a must-fail allocating control at 200-408) read 0-9 for the get / rank /
keyAt kernels (small, not shown to be zero: the lane cannot resolve one 16 B box per op). The
`--strict` re-run of the deciding rung got three BUSY exits, then was refused NOISY (exit 76):
PENDING. Nothing here enters README, llms.txt or CHANGELOG.

### 17.1 What held

- **Correctness and the closed form.** An O(n) iterative build from sorted input, the branchless
  lower / upper bound with `k >>= ffs(~k)` recovery, and O(1) closed-form `rank` / `select` on the
  BFS layout (depth by `clz32`, a last-level missing-leaf correction, and its inverse) passed
  25.6 M checks per seed (2 seeds; exhaustive n = 1..2048, n up to 2^20 against a naive scan and
  SortedArray, arithmetic to n = 2^30 - 2, the descent's recovery simulated at the cap); 7 of 8
  mutants killed, 1 equivalent on unique keys.
  So the ROADMAP's "loses O(1) keyAt / select" overstates it: they stay O(1) (arithmetic + one
  read; 4.5 vs 5.3 ns at n = 4096, 12.3 vs 11.7 ns at 1e7). What the layout loses is contiguity
  (neighbours in key order are scattered); the burst's 16-key scan timing is VOID as a measure of
  it, because both scan kernels allocated in the B/op lane.
- **Size ceiling.** The recovery `k >>> (32 - clz32(~k & (k + 1)))` reads `k + 1 <= 2n + 2`, and at
  n = 2^30 - 1 an all-right descent ends at k = 2^31 - 1, where the shift is 32 and `>>> 32` is
  `>>> 0`: a wrong nonzero answer (found in review, then shown by simulation). So n <= 2^30 - 2
  (LEDGER law 2, the #67 class).
- **-0 / NaN / duplicates.** SortedArray's semantics carry over; a NaN query descends silently to
  rank 0 in both layouts, so the query door must reject it (law 3).

### 17.2 What did not

| n (fresh random keys) | SortedArray.get ns | Eytzinger get ns | ratio | valid |
| --- | --- | --- | --- | --- |
| 4096 | 62.5 | 21.6 | 0.347 | ok |
| 65536 | 108.1 | 35.4 | 0.331 | ok |
| 1e6 | 137.2 | 108.4 | 0.797 | VOID (A/A 0.931 in one process) |
| 4e6 | 216.3 | 260.8 | 1.217 | ok |
| 1e7 | 279.8 | 372.3 | 1.325 | ok |

(median of 3 process medians; full table with [min, max] in the burst's `out/main/SUMMARY.md`.)

- **At the target sizes the Eytzinger layout LOSES.** The pre-registered kill rule (ratio <= 0.85
  at n >= 1e6) fired; a branchy copy of `_lb` beats it there too (228.1 / 303.1 ns
  at 4e6 / 1e7). Reading (no hardware counters): the branchy `_lb` speculates past each compare and
  so issues the
  next level's load early (an implicit prefetch); a branchless descent is one serial load chain
  once its levels leave cache. A branchless binary search over the same sorted column loses the
  same way (1.34x / 1.40x at 4e6 / 1e7). JS has no prefetch; touching e[16k] each level gains 20%
  at 1e7 only, costs 45-65% in cache, and never reaches SortedArray. Padding to a perfect tree
  changes nothing.
- **Section 14.1 is not reproduced.** Its REPORTED Eytzinger 1.45x / 1.55x win at 1e6 / 4e6 came
  from unoptimised prototypes on a 260 MB-L3 Xeon (LEDGER #66: a prototype projection is not a
  measurement of the tuned code).
- **In cache it reverses, and that was not the question.** Eytzinger is 2.9-3.0x faster than
  `SortedArray.get` at 4096..65536 on fresh keys, but a branchless search over the plain sorted
  column already gets 0.41-0.53x: most of the gain is branchlessness, not layout. Reported, not
  adopted (PROPOSAL Q-E14, ruled a 2026-12-10).
- **The witness shape likely trains the branch predictor.** On the 1024-cycled-target pattern the
  gated witness uses, `SortedArray.get` is 10.9 ns at n = 4096 against 62.5 ns on fresh keys (ratio
  of medians across separate processes), while the branchless kernels barely move (Eytzinger 16.8
  vs 21.6 ns). Reading, no branch-miss counter: with a 32 KB key column (inferred to stay in L1 in
  both patterns) the gap points at the predictor learning the cycle. On that shape SortedArray
  beats Eytzinger 1.5-2.2x.

### 17.3 Build

An O(n) build from sorted input (a one-compare-per-pair strictly-ascending door, then two
in-order walks) took 2.5 / 9.3 / 55.7 ms at n = 1e5 / 1e6 / 1e7 against SortedArray.build's
6.0 / 45.7 / 440.6 ms, which sorts unsorted input (not like for like; one run of 5 repeats, host
QUIET at that call).

Verdict proposed: decline C2 as registered (PROPOSAL Q-E1 a); the in-cache branchless finding is
a separate, not-yet-registered question. Ruled 2026-12-10 (PROPOSAL section 0): Q-E1 a, C2
DECLINED (LEDGER #72); Q-E14 a, a ROADMAP section 11 lead.

## 18. Outside-repo intake: amh-code + codelibrary (2026-12-13) -- five leads, two with a probe

Sources: https://github.com/sslotin/amh-code (NO licence file: ideas and citation only, never copy its code) and
https://github.com/indy256/codelibrary (Unlicense, public domain). Read 2026-12-13 over the GitHub API by the parent
orchestrator. Full note + evidence (local, outside this repo): `../Research/outside-repos-2026-12-13/`. NOT reviewed, NOT
ruled; every item is a lead. Nothing shipped changes.

Probe provenance: 2026-12-13, Apple arm64, Node v26.8.2, 3 runs under the quiet lock, load1 2.6-2.9 (host PRELIMINARY),
no other busy node, K = 11 rotated rounds, A/A copy per cell (medians 0.979-1.016), results checked equal across arms.
Standalone kernels, not this package's classes.

### 18.1 Fenwick: one empty cell per 1,024 (probed: a small gain, only at large n)
Cells touched by one op sit at multiples of large powers of two, so at large n they share few cache sets. amh-code's
`fenwick-holes` stores cell k at k + (k >> 10): same API, same steps. Time against the plain layout, random indexes over a
Float64Array (round medians, range of 3 runs; below 1 = faster):

| n | prefix | update |
|---|---|---|
| 2^12 | 0.96-0.98 | 1.01-1.11 |
| 2^16 | 0.95-0.97 | 1.06-1.07 |
| 2^20 | 0.97 | 1.02-1.04 |
| 2^22 | 0.90-0.91 | 0.86-0.90 |

Reading: about 10% faster at 2^22 (a 32 MB column), but updates get 1-11% SLOWER up to 2^20. Not worth an engine change on
these numbers: every index into `_t` in update / prefix / search / build would carry the extra shift. Reopens with a
consumer at n >= 2^22, or a host where the effect is larger (hosted x86 not measured).

### 18.2 A read-heavy prefix-sum tree, 16 children per node (probed: prefix only, best case)
Each cell holds the sum of its earlier siblings, so prefix(i) is one read per level (5 at n = 2^20) and has no
data-dependent branch. Prefix time against Fenwick, range of 3 runs:

| n | Fenwick ns | 16-wide ns | ratio |
|---|---|---|---|
| 2^12 | 14.1-14.2 | 0.94-4.73 | 0.07-0.34 |
| 2^16 | 20.2-20.3 | 1.22-4.69 | 0.06-0.23 |
| 2^20 | 26.3-26.5 | 2.80-2.89 | 0.11 |
| 2^22 | 41.1-41.3 | 5.21-5.33 | 0.13 |

Caveats: the probe's tree is written out per level with constant offsets and no method call, so this is an upper bound
for a real member. The two small sizes are unstable between runs. UPDATE WAS NOT MEASURED: it writes up to 16 cells per
level, and amh-code relies on AVX2 for it. Only for many reads per write; needs a consumer, then a burst with update and
mixed arms.

### 18.3 C1 BPlusTree: what a B-tree gains without SIMD (amh-code's own logs, not ours)
ns per find, C++, machine not named in the logs. Scalar columns are `btree-scalar.cc`, B = 32:

| n | std::set | absl B-tree | scalar linear | scalar branchless | AVX2 |
|---|---|---|---|---|---|
| 10,000 | 106.3 | 90.0 | 63.6 | 52.6 | 12.3 |
| 948,996 | 846.1 | 208.1 | 198.5 | 187.4 | 63.9 |
| 8,548,017 | 1653.7 | 457.1 | 346.7 | 333.2 | 118.6 |

The scalar versions, the closest to JS, win 1.7-2.0x over std::set at 10,000 and 4.8-5.0x at 8.5 million. Insert favours the
linear node (106.5 against 137.8 ns at 10,000), so plan both in-node searches as arms. Never quote the AVX2 column for JS.
That tree has no delete and no capacity check and lets duplicates in: the hard half of C1 is not there.

### 18.4 Range add + range sum from two Fenwicks (unmeasured)
codelibrary `FenwickTreeExtended`. LEDGER law 5 declines lazy propagation because of the push-down in every op; this form has
no push-down, so the law's stated reason does not reach it. Sum only. Cost: twice the cells, and stored values scaled by the
index, which tightens Fenwick's exact-sum budget. Needs a consumer.

### 18.5 CartesianTree: O(1) range-minimum in O(n) space (correctness checked, speed unmeasured)
ADR 0020 keeps binary lifting (O(log n) query, O(n log n) space) and rejected the four-Russians form because a sorted input
degenerates to a chain. Schieber-Vishkin LCA (codelibrary `lca_rmq_schieber_vishkin`) is a different mechanism: no Euler tour,
no blocks, a fixed number of word operations per query at any depth. An iterative Python build matched brute force on 70,405
queries (sorted, reversed, all-equal, few-values and random input, n up to 20,000; leftmost minimum on ties): 0 mismatches.
Five integer columns replace n x (ceil(log2 n) + 1). codelibrary's own build recurses; a port must not. If adopted, the
D-CT5 comparison with lite-o1 SparseTable (O(1) query, O(n log n) space) changes and must be rewritten.

### 18.6 codelibrary as a test oracle -- with a warning
Useful as a second reference for Fenwick, SegmentTree, WaveletTree, LinkCutTree and Treap, but check each file by brute force
first: `cpp/structures/sparse-segment-tree.cpp` loses a point added exactly at a node's midpoint (add(500, 1) on [0, 1000], then
sum(500, 500) = 0; Python port of its control flow, 247 of 2,000 random one-point cases wrong).
Neither repo has a min + count tree, so R-LCTREE (lite-pick's note) has no layout to borrow here.

## 19. Knuth reading list intake (2026-12-14) -- a second source for 18.5, and a way to count heap work

Source: a list of 48 Knuth titles, checked against this package by the maintainer's Learning session. Read: The Art of
Computer Programming, Volume 4A, pages 164-167 and answers 149-153 (the maintainer's PDF), and parts of GraphBase's
`miles_span.w`. Ideas only, restated. Nothing was run or timed, not reviewed, not ruled.

### 19.1 CartesianTree: the book covers the O(1) query of 18.5
Algorithm V (pages 165-167) is the Schieber-Vishkin method that 18.5 found in codelibrary. What the book adds:
- **A build without recursion** (answer 149): two walks over parent / child / sibling links, O(n) steps. 18.5 says a
  port must not recurse, so start from this one.
- **The range-minimum link** (exercise 150 and its answer): the answer to a range query is the nearest common ancestor
  in the Cartesian tree. It breaks ties by comparing pairs (value, index), which gives the leftmost minimum, as 18.5
  checked.
- **A correctness argument** (answer 152), useful for the ADR.
- The query reads four integer tables and needs "position of the highest 1", which is `31 - Math.clz32(x)` here.

Still open, as in 18.5: speed, the rewrite of the D-CT5 comparison, and whether a consumer needs it.

### 19.2 Heaps: count memory accesses, not only time
The Stanford GraphBase (public domain, https://cs.stanford.edu/~knuth/sgb.html) has `miles_span`. It solves one
spanning-tree problem with a binary heap and again with a Fibonacci heap, and counts "mems" (memory references). A
count has no timing noise, so it can be a DETERMINISTIC claim.
- Candidate: the same experiment on BinaryHeap, PairingHeap and FibonacciHeap, counting typed-array accesses in a
  test-only wrapper (lite-loglogn's `test/Count.test.js` does this with a Proxy). It would support or correct the
  README line that FibonacciHeap is often slower in practice.
- If an arm has no decreaseKey, it must push duplicates and skip stale entries. Say so next to any number.

### 19.3 Navigation pile -- a name to remember, not a proposal
Page 167: a priority queue by Katajainen and Vitale (2003) that leaves the items in place and keeps small pointers
above them, fewer than two bits per item on average. No consumer asks for it.

## 20. Knuth TAOCP Vol. 3 intake (2026-12-14) -- two leads: Floyd's pop, and the EulerTourTree arc hash

Source: Knuth, The Art of Computer Programming, Volume 3 (Sorting and Searching), 2nd edition, from a scan read through
OCR by the lite-loglogn main session. Read: the parts of 5.2.3, 6.2.1, 6.2.3 and 6.4 that bear on our members, with
some of their answers. Ideas only, restated. Not ruled.

The counts below come from a PYTHON MODEL of the loops at ab448e0 (1.6.3), one run each, untimed. The shipped classes
were not run: the quiet lock was held. Scripts and output: `.handoff/research/knuth-v3/` (local, not in git).

### 20.1 LEAD: pop without comparing the moved key on the way down (5.2.3, exercise 18, credited to Floyd)
`_siftDownAt` compares the moved key at every level. That key was a leaf, so it nearly always sinks again. Floyd's form
moves the hole straight to a leaf, then climbs back: the book reports no climb at all in about 84% of cases.

| Model, n = 100 / 1,000 / 20,000     | BinaryHeap compares | QuadHeap compares |
|-------------------------------------|---------------------|-------------------|
| random keys, drain                  | 0.64 / 0.58 / 0.55  | 0.85 / 0.82 / 0.79 |
| pop then push, exponential step     | 0.61 / 0.59 / 0.57  | 0.83 / 0.81 / 0.80 |
| pop then push, small step           | 0.78 / 0.77 / 0.72  | 0.90 / 0.88 / 0.86 |
| 8 distinct keys, drain              | 0.67 / 0.64 / 0.62  | 0.93 / 0.91 / 0.92 |
| all keys equal, drain               | 2.90 / 4.49 / 6.68  | 2.40 / 3.66 / 5.23 |

(Compares per pop, Floyd / shipped; below 1 is fewer. Here the climb stops at an equal key.)

- **An exact parity gate is possible.** If the climb goes on through equal keys (`key <= parent`), the heap array after
  every pop is identical to the shipped one: 0 differences in about 43,000 pops for each of 5 key ranges and both
  arities. A climb that stops at equal keys gives another array, so equal keys could pop in another order.
  `remove(id)` uses the same helper: there the climb must stop at the start slot, not at the root.
- **Costs.** More slot writes: up to 1.09x on random keys and 1.50x on the small-step load, and each write touches
  three arrays. Equal keys are the bad case: the shipped loop stops at once, Floyd's goes to the bottom. With the
  exact-parity climb, all-equal keys took 6.1x the compares and 13x the writes (BinaryHeap, n < 400); with 8 distinct
  keys compares were 0.72x and writes 1.32x.
- **It may not be faster here.** The compare it removes almost always goes the same way, so the CPU should predict it
  well (reasoning, not measured). Only a timed A/B decides, and equal keys must be one of its cells.
- Exercise 28's answer applies the same idea to ternary heaps.

### 20.2 LEAD: `EulerTourTree._arcHash` clusters on long paths
Equations (22) and (23), page 528: linear probing at load 0.5 should average 1.5 probes for a successful search and 2.5
for an unsuccessful one. `_arcFind` is linear probing at load 0.5 or less. Model, capacity V a power of two (load 0.5),
vertices numbered along the path, mean probes to insert each arc (= the mean successful search):

| Vertices V | path, shipped | path, fmix32 as the last step | random tree, shipped |
|------------|---------------|-------------------------------|----------------------|
| 2^10       | 1.47          | 1.51                          | 1.57                 |
| 2^14       | 1.52          | 1.52                          | 1.50                 |
| 2^16       | 1.63          | 1.51                          | 1.50                 |
| 2^18       | 1.74          | 1.49                          | 1.50                 |
| 2^20       | 1.91          | 1.50                          | 1.50                 |
| 2^22       | 2.20          | 1.51                          | not run              |
| 2^24       | 2.65          | 1.57                          | not run              |

- Comb-shaped trees read the same as paths. A star reads 1.59 at 2^20. Random and binary trees stay near 1.5.
- Results stay correct and the cost is small at common sizes, but it grew at every size tried, so "O(1) expected" is
  not shown for this input. (The fmix32 column also reads 1.57 at 2^24; not looked into.) The cause is not worked
  out. The capacity limit is 2^28.
- ROADMAP's deep-shape test uses a 2^20-vertex path, the very shape that shows it.
- Next step: count probes on the shipped class. Then try a stronger last step. `_arcHash` has a bytecode gate
  (`_arcHash=77`) and must keep returning a Smi.

### 20.3 Checked against the book, no change
- **`_arcRemove` is Algorithm R of section 6.4** (pages 533-534), mirrored because we probe upward. The "Knuth 6.4R"
  comment is right. Exercise 22: the table ends up as if the deleted key had never been inserted.
- **Equal keys in a heap** (page 151): no first-in or last-in order is guaranteed without a serial number in the key.
- **Treap against splay tree** (page 478): in some convex hull experiments of Knuth's own (1992) treaps did
  consistently better; the page does not name the measure. Citable as his result, not as a measurement of ours.

## 21. Knuth TAOCP Vol. 3 intake, part 2 (2026-12-14) -- B-tree notes for C1, and two notes on existing rulings

Source: the same scan of Volume 3, 2nd edition (1998), read through OCR by the lite-logn main session: section 6.2.4
(not covered by section 20), 6.2.1 and the answers to 5.2.3 and 6.2.1. Ideas only, restated. Not ruled. Nothing here
was run or timed; lines marked DERIVED are our own arithmetic, not the book's.

### 21.1 C1 BPlusTree: design inputs from section 6.2.4
Two conventions meet here, and the ADR must pin one. Knuth's order m counts CHILDREN: at most m, so at most m - 1 keys.
ROADMAP section 11 counts KEYS (B = 8-16, "one or two cache lines of keys"). Below, m is Knuth's and B is ROADMAP's: at
most B entries in a leaf, at most B keys and B + 1 children in a branch node, so m = B + 1. At 16 the two readings give
16 keys (128 B) with a minimum of 8, or 15 keys (120 B) with a minimum of 7: the minimum sets the pool bound.

- **In-node search** (page 483): sequential when a node is small, binary when it is large. With B <= 16 (ROADMAP
  section 11) the linear arm of 18.3 is the one to expect, but both arms stay in the plan.
- **Keys in the leaves, leaves linked in order** (page 486) is the variant C1 plans.
- **Splits are rare**: fewer than 1 / (ceil(m/2) - 1) per insertion on average while building by insertion (page 486):
  1/8 at B = 16. That is an insert-only bound for a B-tree, not a promise for mixed insert and delete.
- **The class is WORST-CASE O(log n), not amortized** (DERIVED). A cascading split or merge visits each level once and
  moves O(B) slots there, so one operation costs O(B log_B n) with B fixed. ROADMAP section 11 files it under
  "amortized class"; that understates it (Scapegoat's O(n) rebuild is the amortized case). Nodes touched by the worst
  single operation can be counted, so that bound can be a DETERMINISTIC gate; its time is REPORTED.
- **Mixed insert and delete can thrash** (DERIVED). With 17 children at most and 9 at least, a full branch node splits
  9 + 9, and one child fewer merges it back to 17: a load that sits on that edge can cascade through every level again
  and again. Still O(log n) each, but splits are no longer rare. Letting branch nodes fall to 8 children before a merge
  (maximum >= 2 x minimum) removes it. Test load: insert and delete around a full path.
- **Order statistics need a count per child.** `SortedArray` has O(log n) `rank` and O(1) `select` / `keyAt`. A B+tree
  without counts can only walk the leaf chain, O(n / B). With counts both are O(log n), but every insert of a new key
  and every delete then writes one count per level, not only the ones that split. Ledger law 4: pay for the column, or
  leave both ops off and route them to `SortedArray` (Treap and Scapegoat have them too). An ADR choice.
- **Average fill on random insertions is about ln 2 = 69.3%** (Yao, page 489).
- **Do not size the fixed pool by that average.** DERIVED: the half-full minimum is the bound that holds for any
  input, so a capacity promise needs about N / ceil(B/2) leaves plus the branch levels above them. For N = 1,000,000
  that is 125,000 leaves at a minimum of 8, and 142,857 at a minimum of 7.
- **Ascending keys are the bad case for plain splits**: each split leaves a half-full node that is never filled again.
  The answer to exercise 3 (order 101) gives the key that first adds the same new level: the 265,301st with plain
  splits, the 1,030,301st when a full node first passes keys to a sibling.
- **Passing keys to a sibling before splitting** (pages 487-489) raised fill from 67% to 87% in one experiment (order
  121, 5,000 random keys). Splitting two full siblings into three nodes keeps every node about two-thirds full, at the
  price of slower insertion.
- **For the ADR's fill policy**, three arms: plain split; pass to a sibling, then split; a special case for appends at
  the right edge (ours, not from these pages). Ascending insertion must be one of the test loads.

### 21.2 Interval heap: evidence for the MinMaxHeap D7 lead, no change to D-M2
ADR 0009 D-M2 and LEDGER law 11 DEFER the interval heap as a separate member. Nothing here reopens that. The answer to
exercise 5.2.3-31 (page 645) gives the same structure: two elements per node, the lows forming a min-heap and the highs
a max-heap. It credits J. Edighoffer (1981), then van Leeuwen and Wood (1993), who named it.

- DERIVED: a pop costs about 3 compares per level (the two children, the moved key, the pair inside the node), so about
  3 log2 n, against 3.5 log2 n for the shipped sift (TRIAGE D7). Floyd's idea (20.1) would take the moved-key compare
  out of both.
- So it offers little over the bottom-up arm already listed in D7. It is worth at most a compare-count row in that
  burst.

### 21.3 Binary search: what bears on Q-E14 and C2
- **`SortedArray._lb` already has Bottenbruch's form** (1962, page 422): no equality test inside the loop, one at the
  end. His keeps the last key <= K, ours the first key >= K. No change to make.
- **Shar's search** (1971, page 416) needs no bounds test and no table: the first compare is at the largest power of two
  <= N, then the index is re-based once and the steps halve. LiteBisect has measured its own variant (`bl5_shar`, its
  ROADMAP; PRELIMINARY, one M4 Pro, harness not reviewed): 0.862-0.902x of its kernel at n = 4..4,096, but 1.277-1.479x
  (slower) at n >= 64K when n is not a power of two. For Q-E14 it is an arm for small n only.
- **Exercise 24 is the layout C2 declined** (children of i at 2i and 2i + 1). Its answer rates it faster than his
  table-driven uniform search on MIX, a model machine with no cache. Our loss was at 4e6 and 1e7 keys, so this is NOT
  new evidence, and C2 stays declined.
- **Interpolation search** (pages 419-420) takes about lg lg N steps on random keys, but the book doubts it pays below
  about 65,536 keys, or on keys that are not spread evenly. Q-E14's branchless read loses at large n, so this is the one
  other idea for that range. Its worst case is not logarithmic, so a member that promises O(log n) would need a cap on
  the steps. A note, not a lead.

## 22. Balanced-tree reading intake (2026-12-16) -- NOT RULED: six candidates for the ordered maps, one defect

Sources read: nearly all of Rudi Theunissen, "Exploring binary search trees" (https://rtheunissen.github.io/bst/;
Go-like code, so its timings do not transfer); all of Ben Pfaff, "Performance Analysis of BSTs in System Software"
(2004), and of R. E. Tarjan, "Amortized Computational Complexity" (1985). Read in part: Pat Morin, "Open Data
Structures" (pseudocode edition; below ODS): 7.2-7.3, 8.1-8.2, 9.3-9.4, 14.2.4-14.3. Ideas only, restated.

**Not ruled and not reviewed. Nothing was timed, and only 22.10 ran the shipped classes.** MODEL marks a PYTHON
MODEL of the 1.6.3 loops, one run each, untimed. Scripts and output: `.handoff/research/bst-intake/` (local, not in
git). Line numbers are `LogN.js` at 1.6.3.

| # | Candidate | Same tree as 1.6.3? | State |
|---|---|---|---|
| 1 | Step `_size` by one instead of recomputing it | yes, every cell | FIRST: smallest change, no API, no shape change |
| 2 | Treap `set` / `delete` without recursion | yes, every link and size | needs a ruling: ADR 0007 refused a related form |
| 3 | Scapegoat: rebuild the scapegoat nearest the ROOT | no | needs a ruling: larger single rebuilds |
| 4 | Scapegoat `delete`: replace from the LARGER side | no | open |
| 5 | `rangeIter` with a path stack (22.8) | yes, read only | needs a ruling: one small stack per iterator |
| 6 | Bulk build from sorted keys (22.9) | new API | needs a research burst |

### 22.1 Candidate 1 (first): `S[t] + 1` / `S[t] - 1` on the unwind
`S[t] = S[L[t]] + S[R[t]] + 1` reads the size of the sibling subtree at every level. Every caller checks membership
first, so the recursion always adds or removes exactly one node, and the new size is the old one plus or minus 1.
- **Sites:** Treap `_insert` (2327, 2331) and `_delete` (2344, 2349); Scapegoat `_delete` (2895, 2900, 2912) and
  `_deleteMin` (2921). Scapegoat `set` already does `S[stk[i]]++`.
- **Not these:** `_rotR` / `_rotL`, `_merge`, `_split`, `_buildBalanced`. There the size changes by more than one.
- MODEL: 24,000 Treap steps with forced priority ties: every key, priority, size and depth equal to the recompute form.
  The Scapegoat delete model steps its sizes the same way, and its final trees pass a full size check.
- **Gate:** column-by-column parity with the frozen 1.6.3 build, plus a mutant that skips one step.
- **Open:** whether it is measurably faster. It saves one sibling read per level; the rest of the path is unchanged.

### 22.2 Candidate 2: Treap `set` / `delete` top-down, no recursion and no parent stack
Walk down while the node's priority is higher than the new one, adding 1 to each size. At the first lower node, split
that subtree by the key and hang the two parts under the new node. Delete walks down, then merges the two children in
place. MODEL: the same 24,000 steps, the same tree after each one.
- **Why ADR 0007 may be reopened:** it refused a parent stack and a depth cap, because both add work that almost never
  pays. This form has neither, and it removes the disclosed O(n) worst-case recursion depth.
- **Cost:** the split part needs a second walk to repair its sizes. ODS exercise 7.5 puts the expected number of
  rotations per update at O(1), so that part is short on average.
- The same steps would cover the public `split` and `merge` (not modelled). EulerTourTree already has iterative ones,
  but over a preallocated stack.

### 22.3 Candidate 3: Scapegoat, the scapegoat nearest the root
`set` (2655) takes the LOWEST unbalanced ancestor. Theunissen reports that Overmars suggested the highest, and that
Galperin and Rivest found it performed better. MODEL, alpha = 2/3, n = 20,000 inserts, shipped rule -> highest:

| Keys | Rebuilds | Nodes rebuilt per insert | Largest rebuild | Average nodes per search |
|---|---|---|---|---|
| ascending | 10,946 -> 2,558 | 17.82 -> 17.91 | 13,328 -> 19,761 | 17.93 -> 13.37 |
| random | 249 -> 6 | 0.09 -> 0.11 | 52 -> 1,533 | 17.34 -> 14.98 |
| 64 sorted runs | 476 -> 79 | 0.23 -> 0.27 | 144 -> 680 | 17.82 -> 15.01 |

So searches visit 14-25% fewer nodes for 1-27% more rebuild work, which is small except on ascending keys. But the
largest single rebuild grows, most of all on random keys. The spike is already disclosed as O(n); this makes it more
visible. The height bound held for both rules in 40 small mixed runs (500 steps each), which is evidence, not a proof.

### 22.4 Candidate 4: Scapegoat `delete`, take the replacement from the larger side
`_delete` (2909) always takes the successor. Theunissen measured the larger-side rule at the lowest average path length
of the strategies tried (1,000 nodes, 1e9 random updates, a tree with no balancing). MODEL, 1,000 nodes, 200,000 random
delete + insert pairs, average nodes per search:

| | successor (shipped) | larger side |
|---|---|---|
| lowest scapegoat (shipped) | 10.43 | 9.78 |
| nearest the root (22.3) | 9.91 | 9.48 |

It needs a `_deleteMax` twin. Candidates 3 and 4 change the tree, so their parity check is on answers, not on columns.

### 22.5 Note: the WeightBalanced lead (section 4, Tier 3; ROADMAP "Queued -- Tier 3")
Not a new idea here: the row exists as BB[alpha]. What the reading adds:
- **A simpler rule to start from.** Logarithmic balance: the floor(log2) of the two weights (size + 1) may differ by at
  most 1. No alpha and no multiply. `floor(log2 x) >= floor(log2 y)` is `x >= (~x & y)`; checked for all pairs below
  1,200 (Python). The thesis ends up preferring this family.
- **The gap it would fill:** no ordered map here has a WORST-CASE O(log n) update. Treap and SkipList are expected,
  Scapegoat and SplayTree amortized, SortedArray O(n).
- **LEDGER 8** refused red-black / AVL for their own sake. This balances on the `_size` column that rank / select
  already need, so it adds no column. ADR 0008's reason for no split / merge (O(n) rebuilds) is about Scapegoat; a tree
  that balances by rotations would have to be judged on its own.
- **Trap:** a weight reaches 2^31 at the family's maximum capacity, where `>>` and `&` turn negative. Cap the capacity
  or use `>>>` / `Math.clz32`.
- **Its rival is C1 BPlusTree**, also worst-case. Decide C1 first. A new class needs a research burst.
- **Closed 2026-12-29:** C1 `BPlusTree` was approved (section 24), and it fills the gap this lead was for.

### 22.6 Note: published sources for 21.1's split / merge thrashing
21.1 DERIVED that a branch node with 17 children at most and 9 at least can cascade again and again, and that maximum >=
2 x minimum removes it. Both sources agree:
- Tarjan (page 310), citing Maier and Salveter, and Huddleston and Mehlhorn: with minimum a <= b / 2, m mixed inserts
  and deletes in an n-node tree cost O(n + m) rebalancing in total. The search is not included (page 312).
- ODS Lemma 14.1: with B - 1 to 2B - 1 keys per node, m updates from an empty tree cause at most 3m / 2 splits, merges
  and borrows. That can be counted, so it can be a DETERMINISTIC gate for C1.
- ODS exercise 14.6: a wider range, B to 3B children with earlier merging, brings the total down to O(m / B). One more
  arm for the fill policy, paid for with emptier nodes.

### 22.7 Read and not proposed
- **Red-black / AVL:** nothing here argues against section 4. Amani, Lai and Tarjan (arXiv 1506.03528) show that AVL can
  cost Theta(log n) rotations per update, amortized, under mixed inserts and deletes.
- **Dropping Scapegoat's delete rebuild:** `get` would lose its worst-case bound in n.
- **Storing the left subtree's size instead of the whole size:** the thesis gains from it when a node's fields share a
  cache line. Ours are separate columns, so the gain does not carry over as stated. Unmeasured.
- **The thesis's integer depth test** `n < 1 << ((h + 1) >> 1)`: it matches h > 2 * floor(log2 n), not h > 2 * log2 n
  (they differ at h = 3, n = 3), and only for alpha = 1 / sqrt(2). Ours is exact for any alpha.
- **Writing the key into slot 0** so that `get` needs no NIL test: a read would then write, on columns that Treap
  `split` views share.

### 22.8 Candidate 5: `rangeIter` with a path stack (Treap, Scapegoat)
Added the same day, after reading https://github.com/jserv/rbtree (C, MIT): `rbtree.c` in full, its tests and benchmarks
only skimmed. Its iterator keeps the path from the root. Ours calls `successor` for each key, a new descent from the
root every time: O(k log n), as the README says. With a path stack it is O(log n + k).

MODEL, 100,000 keys, 200 random ranges, average nodes read per range, shipped -> stack:

| Keys in range | Perfectly balanced tree | Treap |
|---|---|---|
| 10 | 184 -> 27 | 261 -> 34 |
| 100 | 1,686 -> 117 | 2,405 -> 124 |
| 1,000 | 16,706 -> 1,017 | 24,096 -> 1,024 |

- **No API change.** The version stamp already forbids changes during the walk, so a saved path cannot go stale, once
  the check is in the right place (22.10).
- **Needs a ruling:** the JSDoc avoids a scratch stack on purpose. Each iterator would own one, because two can be live
  at once. A generator object is already allocated per call.
- **Not SplayTree:** its depth can be O(n), and so would the stack.
- Saves far more than candidate 1, but only for range scans.

### 22.9 Candidate 6: bulk build from sorted keys (Treap, Scapegoat, SkipList, SplayTree)
`SortedArray`, `BinaryHeap`, `QuadHeap` and `MinMaxHeap` have a static `build`; these four do not. New public API, so a
research burst comes first.
- **Scapegoat** already has the core step, `_buildBalanced`, which needs the slots in key order.
- **Treap:** one linear pass over sorted keys with a stack. MODEL: the same tree as one-by-one inserts in all 200 tests
  (1 to 200 keys, the same priority for each key).
- **Trap, from the same library:** its batch build promises a perfectly balanced tree in O(n) after sorting. The code
  builds only the largest full tree that fits and inserts the rest one by one: 489 of 1,000 nodes, 1,023 of 2,046.

### 22.10 DEFECT (1.6.3): `rangeIter` can stop silently after a change (SkipList, Treap, Scapegoat)
The README says a mutation during iteration throws. These three test "is there a next key in range?" BEFORE they
compare the version (`while` at 1766, 2168, 2797). If the change removes every remaining key, the loop ends first and
the caller gets a short result with no error. SplayTree and SortedArray check the version first; SplayTree's comment
names this very trap.

Reproduced on the shipped classes at 1.6.3, in macOS JavaScriptCore (the quiet lock was held, so not on Node). Keys 0
to 9, `rangeIter(0, 9)`, change made after key 2:

| Change | SkipList | Treap | Scapegoat | SplayTree, SortedArray |
|---|---|---|---|---|
| `clear()` | throws | SILENT, 3 keys | SILENT, 3 keys | throw |
| delete keys 3 to 9 | SILENT, 3 keys | SILENT, 3 keys | SILENT, 3 keys | throw |
| insert inside the range | throws | throws | throws | throw |

- **Fix:** the SplayTree loop: check the version unconditionally on resume, then test for the end.
- **Why the tests miss it:** their changes always leave a later key in range. Add the first two rows as cases.
- **Behaviour change:** a change made after the LAST key was yielded would also throw, as it already does in SplayTree
  and SortedArray. Say so in the CHANGELOG.

### 22.11 Outside research on red-black / WAVL trees (neon, 2026-12-16): what to keep
Source: `research/2026-12-16/neon/RBTree/` (local, ignored by git): two prototypes, 11 variants, a verifier and a
benchmark. Both documents and the handle code were read. CHECKED marks what was re-run here, on the prototypes, in macOS
JavaScriptCore (`.handoff/research/bst-intake/rbcheck.js`). Its benchmarks were not re-run: its timings are its own,
PRELIMINARY, from a noisy host.

| Its advice | Verdict |
|---|---|
| LEDGER 8 stands: no plain red-black / AVL tree | KEEP |
| Ship C1 as a counted B+tree first | KEEP the priority, not "ship" |
| Leave red-black / WAVL in `research/` | KEEP |
| Promote one only if a consumer needs stable handles | KEEP the condition |
| Then red-black for inlining, or WAVL for height | DROP the choice |

**C1.** It is the next ordered map to research, after the boundary decision and with an ADR (ROADMAP section 11, LEDGER
58). Counts per child stay an ADR choice (21.1). The earlier triage allows at most one of C1 and WeightBalanced.
- CHECKED: the 2026-12-10 B+tree draft matched a reference map over 60,000 random operations.
- Its lookup timings stop at 1,000,000 keys, so the claim that C1 solves the 4e6 cache cliff is untested.

**DEFECT in both prototypes: a stale handle can delete the wrong entry.** CHECKED: insert key 10, delete it, insert key
99. The free list gives 99 the same slot, so `deleteByHandle(old handle)` returns `true` and removes 99. A handle from
before `clear()` reads the new entry in the same way. The guard only asks whether the slot is live, not whose it is,
and its verifier has no such case. TRIAGE-neon P1-5 marked `HandleQuadHeap` DECLINE for the same fail-open class.

**Why the choice is dropped**
- "Half the worst-case height" is the sorted-insert case. CHECKED at 50,000 ascending keys: maximum 16 against 29, but
  average depth 14.69 against 15.10, about 3%. With mixed inserts and deletes both are bounded by about 2 log2 n.
- The inlining argument rests on one V8 version's 460-byte limit, and explains a 1-5% difference on a noisy host.

**When to reopen.** A real consumer needs BOTH ordered neighbours and delete by handle, for example an order book or
sweep-line geometry. Timers do not qualify: `BinaryHeap.remove(id)` covers them. Any such design must reject stale
handles; red-black or WAVL is chosen then, by measurement.

The 22.10 fix comes before all of this: it is a defect in released code.

## 23. Wavelet matrix reading intake (2026-12-26) -- NOT RULED: two candidates for `WaveletTree` `rank` / `select`

Sources: Claude, Navarro, Ordonez, "Efficient Compressed Wavelet Trees over Large Alphabets" (arXiv 1405.1220, 2014;
read: sections 2.2, 2.4, 4, 6 and 7), and Navarro, "Wavelet Trees for All" (CPM 2012, the author's copy; read: the
introduction, the numeric-sequence part of section 6 and part of section 7). Ideas only, restated.

**Not ruled and not reviewed. Nothing was timed, and the shipped class was not run.** MODEL marks a PYTHON MODEL of the
loops at dd2cbb6, one run, 400 random queries per row, 0 wrong answers. It counts `_rank1` calls; a count is not a time
(LEDGER 36). Script and output: `.handoff/research/wavelet-intake/` (local, not in git). Line numbers are `LogN.js` at
dd2cbb6.

**The design holds.** `WaveletTree` is the paper's strict variant: one bit row and one zero count per level (ADR 0019,
D-WT2). In the paper's C++ tests the wavelet matrix beat the other pointerless layout in the same space, and it is
their pick for range counting on point grids. Those timings do not transfer to V8.

MODEL, `_rank1` calls per query:

| n | distinct | levels | `rank` now | with C | `select` now | 23.1 | 23.1 + 23.2 |
|---|---|---|---|---|---|---|---|
| 1,000 | 37 | 6 | 12 | 6 | 77.9 | 71.9 | 59.9 |
| 4,096 | 2,576 | 12 | 24 | 12 | 180 | 168 | 144 |
| 16,384 | 300 | 9 | 18 | 9 | 153 | 144 | 126 |

### 23.1 Candidate 1 (first): `select` walks down twice
`select` (8087) calls `rank(value, n)` to check `k`, then walks down again from position 0. `rank` (8060) has already
computed that same position: it is its final `lo`. One private walk that keeps both ends saves one `_rank1` call per
level. No extra memory, no API change, the same answers.

### 23.2 Candidate 2: a table C with the first bottom position of each value (the paper's "extended variant")
Equal values are contiguous on the bottom row, so C[code] is where their run starts. `rank` then follows only its upper
end and returns `hi - C[code]`: half the `_rank1` calls. `select` starts its climb at C[code] + k.
- **Cost:** 4 B per distinct value for C. `select` must also check `k`, so it needs the run length too: 8 B in total.
- **Trap:** the bottom row is in bit-reversed code order, so C[code + 1] - C[code] is NOT the count.
- **Rebuild:** `rebuildFrom` needs C at its worst-case size in the one-time buffers, and the memory note changes.
- **No help** for `quantile`, `rangeCount` or `access`: they do not track a run start.

### 23.3 Notes, not candidates
- `select` is the layout's weak spot in the paper as well: each level is searched over a full row of n bits. Our climb
  calls `_rank1` at every step of that search. Searching `_blk` first, then one block, would replace most of those
  calls with single reads. Our own idea, not modelled.
- "The smallest value above x in an index range" is one walk in the survey. One `rangeCount` and one `quantile` already
  answer it. A method would be new public surface: a research burst first, and only for a real consumer.
- The entropy-compressed variants are out: they reorder the values, which breaks `quantile` and `rangeCount`.

**Before any change:** a ruling, parity with a frozen build, and an interleaved A/B on `rank` and `select`.

## 24. C1 `BPlusTree`: the research burst (2026-12-29) -- APPROVED, ADR 0024

Status (2026-12-31): built (2026-12-30), for 1.7.0. The text below is the burst as it was.

Question: does a fixed-capacity, zero-GC, typed-array B+ tree earn a place beside `Treap`, `Scapegoat`, `SkipList` and
`SortedArray`? Ruled yes. Evidence: `.handoff/research/bplustree/` (local, not in git): PROGRESS.md, and the build the
class starts from, rungU/builds/UD.mjs (d3001c84, "UD": the maintainer's own design, finished). All times are REPORTED:
one Apple M4 Pro, node v26.8.2, research code, random keys unless said otherwise. None of them may enter README,
llms.txt or CHANGELOG.

- **Why it wins.** 6 levels at 1e6 entries against about 26 questions in a worn treap; a write moves 5 to 6 entries on
  average, mostly inside one leaf; a range is read from neighbouring memory.
- **Against the shipped trees.** The first research build with counts (BPc) took 0.19 to 0.43 of the time of `Treap`,
  `Scapegoat`, `SkipList` and `SplayTree` at 1e5 and 1e6, for writes and for half reads, half writes. UD took 0.74 to
  0.92 of BPc's time over get, writes, half reads and Zipf reads at 1e3 to 1e6 (writes and half reads: 0.82 to 0.92).
- **Against `SortedArray`.** Writes: 0.075 of its time at 1e4, 0.008 at 1e5, 0.001 at 1e6. Reads: equal up to 1e5,
  slower at 1e6. (First build without counts, BP.)
- **Skewed reads** (Zipf, exponent 1): `SplayTree` takes 1.42 to 2.12 times BPc's time.
- **Rising keys:** `SplayTree` fills 7 to 9 times faster than BP from 1e4 on. **Expiry writes** (keys at most 1,000
  places late): `SplayTree` was ahead of BP in both runs; officially undecided.
- **Outside rival** `sorted-btree` 2.2.0 (npm, MIT): 1.57 to 3.49 times UD's time over get, writes, half reads and Zipf
  reads at 1e3 to 1e6; about 236 B of garbage per write; 51 B per entry at 1e6. It is more general: any key type, no
  fixed capacity.
- **Delete rule.** Fuse two nodes only if together they hold fewer than 16; fusing to exactly 16 thrashes.
- **Append rule.** A full last leaf stays full when the new key goes behind it.
- **Pools.** Exact from the half-full minimum: leaves `((capacity - 1) >> 3) + 1` (1 up to capacity 16), then an
  eighth per level. 3.2 million attack operations used them to the last node and never asked for more.
- **Memory.** 37.6 B per entry at capacity 100, 37.3 at 1,000, 37.7 at 1e6. Above 40: small maps (43 at 50, 65 at 17)
  and 19 capacities between 121 and 186 (at most 41.9).
- **Update 2026-12-30: the edge rules** (build UE, 330856aa; ruled into the design, ADR 0024). The
  first leaf may run thin on front deletes, and a full first leaf stays full when a smaller key arrives.
  They need their own leaf pool: 1 up to capacity 16, 2 at 17, else `(capacity + 13) >>> 3`; with UD's
  formula the pool runs out. UD's formula is not exact at 17, 25, 33, ...: it holds one leaf too many there. The
  node formula is an upper bound, not exact.
  Memory by formula: 40.2 B per entry at capacity 100, 37.6 at 1,000, 37.7 at 1e6; above 40 at 83 capacities
  from 100 to 252 (at most 44.1, at 115), never from 253 to 2,000,000. The release gate's 40 B limit starts
  at 253 (LEDGER #84). REPORTED, one strict run, time against UD at 1e6: expiry 0.91 to 0.93, emptying from
  the front 0.77 to 0.81, falling fill 0.79 to 0.84, random writes the same.
- **Worst single operation, counted 2026-12-30:** in a tree of L levels at most 2L + 2 rows (leaves or nodes)
  are written per insert and 2L per delete (1 in a tree of one leaf).
- **Garbage.** UD: about 0 B per write with fractional keys while V8 inlines its small doors (BPc, `Treap` and
  `Scapegoat`: 32 B; BP: 1 B, not to be relied on). `get` and `select` return `number | undefined`: 16 B (LEDGER #20).
  Range reads, tried as test methods on UD's sister build UH: a callback allocates 32 B per entry once a program uses
  several callbacks; filling the caller's arrays allocates nothing.
- **Not shown.** One machine, one engine. UD has no `successor`, `predecessor`, `rangeIter`, `has` or `forEach` yet; its
  rising fills were timed once, against research builds and the shipped `SplayTree` only; its first runs had no second
  reviewer, the edge rules, the pools and the garbage did (2026-12-30).
- **Surface as ruled:** the methods of `Scapegoat`, order fixed at 16, counts always.

## 25. Contest-library reading intake (2026-12-31) -- NOT RULED: five candidates, order approved

Source: https://github.com/the-tourist/algo at 27958d4 (C++ contest library of Gennady Korotkevich). Read: `data/`
(Fenwick, splay, treap, link-cut, queue, sparse tables), `segtree/` (layout, simple, lazy), `graph/hld_forest.cpp`.
It has NO LICENCE FILE: ideas only, restated; copy no code. It ships no tests, so nothing here rests on its word.

Read next to it for the same questions: ei1333/library (Unlicense), ecnerwala/cp-book (CC0), NyaanNyaan/library (CC0),
maspypy/library (no licence), hitonanode/cplib-cpp (MIT), attractivechaos/klib (MIT). Only the files named below.

**Not ruled and not reviewed.** PROBE marks JavaScript test subclasses on the frozen build 136654e / 7ab2d305, Node
26.8.2, 2026-12-31 (`probe/`). Answers and bytes are counts. TIMES ARE PRELIMINARY: one run, load 3.5 to 4.7 against a
baseline of 1.34, so they say which idea is worth a real A/B and nothing more. MODEL marks a Python model,
one run, fixed seed. It counts rotations; a count is not a time. Script and output:
`.handoff/research/2026-12-31-tourist/`
(local, not in git; `from-loglogn/` is the other session's copy). Method names are those of `LogN.js` 7ab2d305.

**Order of work, approved by the maintainer 2026-12-31 ("Your order approved"), all after 1.7.0:** first 25.1
(`connected`), then 25.2 for `min` / `max` (research burst first), then 25.1b together with `lca` (the same).
The full order, with the measurements and `rangeInto` / `getOr` between 25.1 and 25.2, is ROADMAP section 12.
Only the order is approved. Still open: the re-root ruling S3 and its semver question, and each new public name.
25.3 and 25.4 have no place in the order.

### 25.1 `LinkCutTree.connected` without the two root walks (first candidate)
Ours: `_rootSlot(u) === _rootSlot(v)`, each an access, a walk to the shallowest vertex and a splay of it. His: access
`u`, access `v`; `u` had no parent after the first access, so it has one now if and only if the trees are the same.
MODEL, 6,000 random queries per row, `connected` only, cuts and links between queries for n <= 2,000; 0 wrong answers
in both forms over 36,000 queries:

| Forest | n | Rotations per query, ours | Walk steps, ours | Rotations per query, two accesses |
|---|---|---|---|---|
| random | 200 | 14.7 | 3.4 | 11.2 |
| random | 2,000 | 21.2 | 3.8 | 17.1 |
| random | 20,000 | 21.9 | 2.7 | 20.9 |
| chain | 200 | 14.6 | 3.3 | 10.2 |
| chain | 2,000 | 16.1 | 3.4 | 11.1 |
| chain | 20,000 | 19.0 | 3.2 | 14.1 |

- No public change, still amortized O(log n), still a mutating read. The splay shape afterwards differs.
- PROBE: 0 wrong, about 0 B per call. Time per call against ours, random and chain trees, n = 1,024 and 65,536: 0.84 to
  0.92 for `connected` alone, 0.85 to 0.95 with one cut and link per 10 calls.
- Before a ruling: a strict interleaved A/B, and the drift of `link`, which uses the same root check.

### 25.1b `pathAggregate(u, v)` without re-rooting, and an `lca` (needs a maintainer ruling)
Lead of the lite-loglogn session (2026-12-31); its model was run again here. Access `u`, access `v`; if `u` still has no
parent, there is no path. Splay `u` and call its parent `w`. If there is none, `u` is itself the common ancestor and the
fold is `val[u]` with `agg[r[u]]`. Otherwise `w` is the common ancestor: splay it and fold `agg[u]`, `val[w]` and
`agg[r[w]]`. This needs a commutative fold; `min`, `max`, `sum` and `gcd` all are.
- Today: two root walks, an evert and an access, and the tree stays rooted at `u`.
- MODEL (sum only): 216,158 checks against brute force, 0 wrong, the root never moved. Per call on random, chain and
  binary trees of 1,024 and 16,384 vertices: 25% to 41% fewer nodes visited, 14% to 37% fewer rotations. `connected`
  in the same model: 12% to 31% fewer nodes visited.
- S3 is SETTLED: the re-root is documented, not restored, because restoring costs an access (CHANGELOG 1.4.1). The new
  mechanism: nothing is everted, so nothing has to be restored. Reopening it is the maintainer's decision.
- It is a BEHAVIOUR CHANGE. Code that relies on `findRoot(v) === u` or on `cut` after a path fold would break, so it is
  a semver question. A fractional `sum` is also added in another order, so its last digits can differ.
- None of the others avoids the re-root: ei1333, maspy and Nyaan evert for every two-ended path fold (maspy's comment
  says so). So this form has no outside precedent, and its tests must carry it alone.
- `lca(u, v)` alone is cheaper still: the last vertex at which the second access attaches IS the common ancestor
  (ei1333, maspy and Nyaan all use it). Two accesses, no extra splay.
  MODEL: 38,635 checks, 0 wrong (`lca_and_words.py`).
- A public `lca`: GUIDE names "LCA under edits" as a use of the class, but there is no such
  method: either the method (new public surface, a research burst first) or the GUIDE line has to change.
- PROBE: `connected`, `lca`, the fold and the unmoved root checked together, 59,773 checks for each of the four folds,
  0 wrong; the same answer as the shipped `pathAggregate` in 200,000 calls (min and max, fractional values, n = 5,000).
  The first run reported 9,340 wrong for min and max: a bug of the test (`reduce(Math.min)` gives NaN);
  corrected in `probe2.mjs`.
- PROBE, max kind, time per call against ours: 0.67 to 0.84 alone, 0.72 to 0.89 with edits. The shipped call allocated
  16 B in that loop and the new one 0 B; that depends on what V8 inlines, so it is no property of the method.

### 25.2 Threshold search in `SegmentTree` (needs a consumer)
First index j >= i where the running fold of [i, j] crosses a limit: running sum >= x, a value >= x (max) or <= x
(min), such as "first slot with enough space". `Fenwick.search` does it for sums from index 0 only; `SegmentTree` has
no search. Idea from the lite-o1 session (2026-12-31) and from `MaxRight` in the contest library.
- It works on the SHIPPED layout (leaf i at n + i) with no extra memory: take the O(log n) nodes that cover [i, n) in
  left-to-right order, stop at the first one that crosses, then walk down inside it. The nodes a range query uses always
  cover one contiguous block, for every n. The contest library numbers its leaves differently; that is not needed.
- MODEL, three separate models. lite-o1: sums only, 60,000 random cases, 0 wrong, at most about 1.9 x log2(n) reads.
  lite-loglogn: max on a range [lo, hi], 228,000 checks, 0 wrong, at most 1.52 x (log2(n) + 1) reads.
  Here (`threshold_search.py`): sum, max, min and gcd, every n from 1 to 70 and every start, 12,425 cases per fold,
  0 wrong; at most 1.92 x log2(n) reads for n up to 100,003.
- THE TRAP: a sum search is correct only while no value is negative. With negative values allowed 2,572 of 12,425
  answers were wrong, because the running sum can cross inside a node and fall back. `SegmentTree` accepts negative
  values, so the sum form needs a rule: refuse, or document. min and max have no such limit.
- Fractional sums: a node total is added in another order than a left-to-right loop, so the answer can differ by a
  rounding step right at the limit. Integers are exact within 2^53.
- PROBE, max kind on a range [lo, hi]: 234,000 checks, 0 wrong, 0.01 B per call. 27 to 96 ns per call for n = 1,024 to
  1,000,000. Bisection over the public `query`, the only O(log^2 n) way today: 150 to 1,783 ns. A plain loop over the
  values wins only when the answer is a few cells away and the tree is not huge (13 against 27 ns at n = 1,024).
- It does the job of section 15 (32-way min pyramid, on hold) in O(log2 n) without a new structure.
- New public surface: a research burst first.

### 25.3 Paths in a tree that never changes shape: heavy-light decomposition (needs a consumer)
Common ancestor, k-th ancestor and splitting a path into O(log n) contiguous ranges, from a few integer columns of
length n. A path fold is then one `SegmentTree` query per range, O(log^2 n), and a subtree is one range. `LinkCutTree`
covers trees that change; nothing here covers fixed ones (scene graph, folder tree). A new class: not modelled, needs
a consumer and a research burst. His build recurses; ours must not (LEDGER, fixed capacity, no recursion).

### 25.4 Order statistics on live ids: a Fenwick tree over 32-bit words (recipe or class, needs a consumer)
Idea: maspy's `FenwickTree_01` (64-bit words there). One bit per id; the Fenwick tree counts the live bits per WORD, not
per id. `rank` = prefix of the full words + one popcount; `select` = descent to the word, then the k-th bit inside it.
- The GUIDE recipe C8 (lite-o1 `BitSet` + `Fenwick` over the ids) answers the same questions with one 8-byte cell per
  id. For 2^20 ids that Fenwick takes 8,192 KB; here words and counts take 128 KB each. Five levels fewer per walk.
- MODEL: 84,898 rank / select answers against a sorted list, n from 1 to 70,000, 0 wrong (`lca_and_words.py`).
- `BitSet` does not expose its words, so the recipe cannot be changed this way with today's public API: either a small
  class here, or a word reader in lite-o1. lite-o1 `RankSelect` is static. Not timed.

### 25.5 Looked at, nothing to take
Fenwick with descent, 2D Fenwick, treap, splay tree: here already. Sparse table and the sliding-window fold: lite-o1.
Disjoint sparse table: O(1) for folds that are not idempotent, but `min`, `max` and `gcd` are, and a fixed sum needs
only prefix sums. Range updates in his segment trees use lazy propagation: declined by LEDGER law 5.
