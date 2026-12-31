# lite-logn -- the ledger

*Every design refused, every defect caught, every measurement trap, and the laws they produced,
for the O(log n) family (20 members, 1.0.0 -> 1.5.1, plus the a4a0d33 smi-lcg commit). Each entry
names the commit, sha8, ADR or file it rests on; nothing here comes from memory. Nothing here is
re-litigated without a new mechanism that clears every gate the original decision cleared.*

Numbering note: entries are numbered once, in section order (A #1-#16, B #17-#31, C #32-#40,
D #41-#47, E #48-#51, F #52-#59). #60 and #61 (end of D) and #62 (end of E), #63 and #65 (end of
C), #64 (end of B), #66 and #84 (end of A), #67 (end of B), #68 (end of C), #69 (end of C), #70 (end of D),
#71 (end of B), #72 and #73 (end of C), #74, #75, #76, #77, #79 and #80 (end of B), #78 (end of D), #81 (end of B),
#82 (end of C), #83, #85, #86 and #87 (end of B) and #88 (end of C) were added after the first pass. A new
entry takes the next free number (#89 on) and is placed at the end of its section;
existing numbers never move. Sources: `decisions/NNNN-*.md` = the 24 ADRs;
RESEARCH = `RESEARCH.md` (12.2 = "Lessons (new for the suite)", 14 = cache-conscious intake,
17 = the C2 Eytzinger research burst); ROADMAP =
`ROADMAP.md`; CHANGELOG = `CHANGELOG.md` by version; `.handoff/` is gitignored and resolves in the
maintainer's main checkout only. Commit ids are from `git log --oneline` on master: 1.4.0 = c25188b,
1.4.1 = b45ac49 / 7e78d09, 1.5.0 = b790137, 1.5.1 = 321de8b, harness fix = cd75c7f, smi-lcg = a4a0d33.
Finding ids (F1, S7, DM2 ...) are those of ROADMAP sections 8-10.

---

## The laws that fell out (read this first)

1. **Clean at the entry is not clean on the path.** A probe that inlines everything, feeds Smis, or
   is monomorphic reads 0 B/op while a consumer boxes per call. Gate the non-inlined build
   (`--max-inlined-bytecode-size=0`), fractional, >= 2^31 and 2^53 inputs, and count scavenges, never
   heap deltas. *(#17, #18, #19, #32, #33, #34, #38)*
2. **A hot value stays in a typed-array slot or a Smi; it never crosses a non-inlined boundary as a
   double, a uint32 >= 2^31, or `number | undefined`.** Per-branch stores beat a tagged phi; a mask
   to 30 bits beats `>>> 0`. *(#17, #18, #19, #20, #29, #30)*
3. **Fail closed at the door, before the first write, with a float guard.** `| 0` budget guards fail
   OPEN; a bad size is a tagged throw before allocation; a finite input must not fold to a sticky NaN;
   a rejected op leaves byte-identical state, except the scratch slots and reshaping doors that #78
   names. *(#10, #24, #25, #26, #47, #64, #71, #78, #79, #80, #83)*
4. **Do not ship an op the layout cannot answer honestly; name the asymmetry and route it to a
   sibling member.** No min/max on a BIT, no order statistic on a merge-sort tree, no non-commutative
   fold on a 2n tree, no subtree fold on LCT. *(#11, #13, #14, #15)*
5. **Fixed capacity, no recursion, no lazy growth.** Recursion is a capacity bug, a lazy grow breaks
   the 0 B/op window, a stored fold function goes megamorphic. *(#5, #7, #9, #22)*
6. **Substrate is design-parity, not a dependency or a fork.** *(#2, #3)*
7. **A witness band moves only by its rule; a flake is fixed with more work per sample, never a lower
   floor.** Re-center on 3 of 3 solo misses, retry only an R^2-only miss, never retry a slope or foil
   miss. *(#4, #35, #36, #37, #65)*
8. **A gate needs teeth, and a timing needs a clock that can see the effect.** A must-fail control per
   gate; coarse browser clocks, shared hosts and unmeasured lanes are stated as such, never as
   passes. *(#34, #38, #39, #40, #50, #55, #65, #68)*
9. **A doc, comment or example is a claim: gated, derived from the code, or removed -- and true on
   the platform it names.** "Always a Smi" is Node-only; a quick-start must run. *(#27, #29, #30, #31,
   #46, #59)*
10. **An expected value comes from an independent reference, and a review catches what the author's
    own test encodes.** *(#28, #29, #44, #46)*

---

## A. Designs refused / rejected

1. **No broad interface every member implements, and no empty surface either.**
   One interface forces throwing stubs (a heap's `successor`); no shared surface drops honest
   `size` / `clear` / iterate. The spine is the small set that is true on every member; asymmetries
   are named, not hidden.
   *Source: decisions/0002-spine.md.*

2. **No private pool fork, no runtime dependency on a sibling's pool, no per-member allocator.**
   A forked NodePool, a fourth pool "with a different contract", a runtime import of lite-o1's
   SlotPool (never shipped, and zero deps is law) and a separate allocator for Treap / Scapegoat were
   each refused as substrate drift (D-01). SkipList, Treap and Scapegoat match lite-o1's contract and
   invariant by design-parity, with no import.
   2026-12-30: one written exception, for `BPlusTree` only: free lists inside its own columns
   (decisions/0024-bplustree.md, D-BP8).
   *Source: decisions/0001-nodepool.md, 0006-skiplist.md, 0007-treap.md, 0008-scapegoat.md.*

3. **GUIDE.md stays out of the tarball.**
   It is a repo-only decision guide (like lite-o1's); the README is the shipped doc. Keeps the
   tarball to six files.
   *Source: decisions/0003-pack.md.*

4. **No family-wide slope band, and no R^2-only gate.**
   One band (BinaryHeap's) false-fails any member whose honest per-level cost differs (Fenwick's
   single-cell touch is legitimately faster). R^2 alone accepts any straight line regardless of
   steepness, so a 3x per-level regression would pass. Keep both, per member.
   *Source: decisions/0004-witness-band.md.*

5. **No lazy propagation, no stored fold function, no arbitrary fold, no 2n layout for a
   non-commutative fold.**
   Lazy doubles state and puts a push-down in every point op. A per-instance fold function is a
   call site that goes megamorphic. An arbitrary fold cannot be proven commutative and the 2n layout
   is only correct for commutative folds; non-commutative ones route to a pow2 layout with ordered
   accumulators. The ctor-cached int kind keeps one monomorphic hot body. LinkCutTree refused a
   mirror-order aggregate for the same reason (admitted folds: min / max / sum / gcd).
   *Source: decisions/0005-segtree.md, 0021-linkcuttree.md (D-LCT3 / D-LCT4).*

6. **No low LCG bits for levels, no `Math.random`.**
   The low bits of a power-of-two LCG are periodic (the lowest alternates) and fail the chi-square
   gate; the high bits (`clz32`) are well mixed. `Math.random` is non-deterministic: one repo LCG,
   seeded, so every structure is reproducible.
   *Source: decisions/0006-skiplist.md.*

7. **No lazy grow, no on-demand arena, no per-call scratch.**
   A reallocation inside a measured window breaks the 0 B/op gate, so SkipList sizes its level
   columns to the capacity's real need up front, PersistentSegTree has a fixed arena that fails
   closed, Scapegoat uses ONE preallocated `_flat` + `_stack` instead of an array per rebuild,
   WaveletTree select climbs with local scalars.
   *Source: decisions/0006-skiplist.md, 0008-scapegoat.md, 0017-persistentsegtree.md, 0019-wavelettree.md.*

8. **No O(n) split / merge by copying; no red-black / AVL for their own sake.**
   Copying forfeits the O(log n) headline, so Treap shares its arena (consume-the-input documented)
   and Scapegoat ships no split / merge at all, naming the asymmetry. RB / AVL are pointer-heavier
   with a different honesty story; Treap (expected) and Scapegoat (amortized) cover the family.
   *Source: decisions/0007-treap.md, 0008-scapegoat.md, RESEARCH section 4 ("The boundary").*

9. **No recursion in a hot or recovery path; no bottom-up splay.**
   An iterative set / delete with a depth cap was also refused (a cap throws on a valid tall tree;
   the instance-local LCG makes the worst case unreachable). Splay is top-down (two scalar hands, no
   parent column, no native-stack overflow on a chain); Fibonacci cascade is a `while`; CartesianTree
   depth is iterative because a sorted input is an O(n)-deep chain.
   *Source: decisions/0007-treap.md, 0010-splaytree.md, 0013-fibonacciheap.md, 0020-cartesiantree.md.*

10. **No `| 0` on a budget or size guard.**
    `| 0` wraps a > 2^31 product to a small or negative int32 and passes (fail OPEN, a degenerate
    tree). Fenwick2D, PersistentSegTree and MergeSortTree guard with the exact float multiply, which
    fails closed.
    *Source: decisions/0014-fenwick2d.md (D-F2-2), 0017-persistentsegtree.md (D-PST3), 0018-mergesorttree.md (D-MST5).*

11. **Redundant surface stays off a member that is not its job.**
    MinMaxHeap: no `_pos` / changeKey (BinaryHeap owns addressability; ids stay opaque), no two
    paired heaps (needs a cross-heap index), no `kind` getter (both ends exist); interval heap
    deferred (D-M2). SplayTree: no size column / order statistics (Treap and Scapegoat own them), no
    non-splaying `get` (the amortized bound depends on read restructuring). LinkCutTree: no subtree
    aggregate (EulerTourTree's job), no strictly-rooted tree (evert is cheap with commutative folds).
    *Source: decisions/0009-minmaxheap.md, 0010-splaytree.md, 0021-linkcuttree.md (D-LCT1, D-LCT6).*

12. **Textbook shortcuts that cost bytes or correctness.**
    FibonacciHeap: packed mark bitset (no GC gain, mask/shift bytes on every cascade read), a
    `ceil(log2 cap)` degree bucket (undersizes the golden-ratio bound by ~44%: a silent
    out-of-bounds write), a per-node `_owner` retag on meld (O(|b|) kills the O(1) meld; union-find
    `_alias` instead). Fenwick2D: a fused single-pass build double-counts cells reachable by both a
    row-hop and a col-hop, so two separate 1D passes.
    *Source: decisions/0013-fibonacciheap.md (D-FH2..4), 0014-fenwick2d.md (D-F2-3).*

13. **Do not admit an op the layout cannot answer.**
    Fenwick2D min / max / gcd (a BIT has no inverse for min / max; routed to SegmentTree2D);
    MergeSortTree kth-smallest-in-range (routed to WaveletTree), a mutable variant, and fractional
    cascading (bridge pointers wreck the flat zero-GC layout); Fenwick2D keeps its own squared-log
    witness axis (`xOf`) rather than fitting O(log^2 n) against a linear-log axis.
    *Source: decisions/0014-fenwick2d.md (D-F2-4), 0018-mergesorttree.md (D-MST1, D-MST3, D-MST4).*

14. **Flat typed arrays over per-node objects; worst-case over a prettier expected bound.**
    WaveletTree is a wavelet MATRIX (not a per-node tree), a 128-bit block index (~1.25x total, not
    a per-word cumulative at 2x), with coordinate compression to `[0, sigma)`. MergeSortTree is one
    level-packed Float64Array. CartesianTree keeps binary lifting (worst-case O(log n) on sorted,
    reverse and all-equal input, O(n log n) space) over a linear-space four-Russians RMQ whose
    degenerate chain defeats the worst-case bound; a dynamic link-cut swap was deferred.
    *Source: decisions/0018-mergesorttree.md (D-MST2), 0019-wavelettree.md (D-WT2..4), 0020-cartesiantree.md.*

15. **The line stays at the logarithm; siblings own the rest.**
    Out of scope: O(1) structures (lite-o1), O(log log n) vEB / y-fast (a different package),
    comparison sorts (heapsort is a recipe), LSM and disk B-trees (block-oriented). The in-memory
    B+ tree was let inside the boundary on 2026-12-27 and approved as a class on 2026-12-29
    (maintainer; #84). EulerTourTree refused an
    edge handle returned by `link` (pushes the stale-handle risk to the caller) for an
    endpoint-addressed arc table. XorTrie (max-XOR, O(w) = O(log U)) sits in the research reserve
    "on the lite-loglogn boundary", not in the near-term queue.
    *Source: RESEARCH section 4 ("The boundary", Tier 4); ROADMAP section 11; decisions/0022-eulertourtree.md (D-ETT3).*

16. **Measured "don't" list.**
    Pointer trees (Treap, SkipList, Splay) for point lookups at large n (~19x worse than hashing at
    4e6), HAMTs for speed, filters in front of in-memory indexes, 8-ary and wider heaps. Speed
    numbers there are REPORTED from another host (260 MB L3) and enter no README / GUIDE / llms.txt.
    *Source: RESEARCH section 14.8; ROADMAP section 11.*

66. **No arity flag inside BinaryHeap, no 4-ary subclass of it, no 4-ary MinMaxHeap; and a
    prototype projection is not a measurement of the tuned code.**
    C3 research, 2026-12-06: private copies of 5df09a8 / 06f7b835, node v26.8.2, Apple M4 Pro, one
    `quiet-lock run --strict` A/B (host QUIET at the start; 3 processes, K = 7 interleaved rounds, 5
    at 1e7; paired median vs the frozen build; A/A twin SAME 27 of 27, must-fail slow control SLOWER
    27 of 27; min kind, inlined lane only). STATISTICAL tier, local, one run.
    Refused: (a) an `arity` flag in BinaryHeap with the kernel chosen once per op -- the default
    path read SLOWER in 4 of 25 cells (pop@1e3 1.106, hold@1e3 1.032, hold@1e4 1.034, chg@1e5 1.330;
    timed with 4-ary heaps of the same class live), push / pop / changeKey / remove grew 185 / 84 /
    221 / 201 -> 215 / 105 / 321 / 279 B of bytecode, and every BinaryHeap-only bundle grew 296 B gz.
    (b) `extends BinaryHeap` overriding the sifts, changeKey, remove and build -- default path SAME
    in 25 of 25 timed cells, but the inherited push / pop / peek / topKey sites leave monomorphic
    when both classes are live (18 polymorphic IC rows), which the pre-registered rule refuses; the
    non-inlined lane was not timed.
    (c) a 4-ary MinMaxHeap -- no `_pos` map (#11), so no random write is saved per level, and the
    trickle-down would inspect 20 candidates per two levels instead of 6; argued, not measured
    (ruling "Out of C3").
    Kept (rulings "Proceed, re-scoped", "C: standalone class", "QuadHeap class", "Witness row +
    REPORTED speed", and "Preset of BinaryHeap" for the count only: the family stays twenty
    members): a standalone `QuadHeap` beside an untouched BinaryHeap, ruled for 1.6.0 and not
    shipped at 5df09a8. Figures from the prototype build vC / 2e147d55: BinaryHeap bytecode
    identical, default path SAME 25 of 25, +3,228 B gzip whole-file.
    Measurement lesson: RESEARCH 14.3 projected "~1.2-1.35x at >= 1e6, with a small-n regression"
    from unoptimised prototypes on another host. On the tuned indexed heap the 4-ary sift was FASTER
    in 23 of 25 warm cells and SLOWER in none: push 24-35% (bimodal push@1e4 excluded),
    random-direction changeKey 28-44%, churn
    3-28%, pop 6-11%, hold 4-6% up to 1e6 and SAME at 1e7, cold cache SAME. The pre-registered bar
    (>= 10% on pop / hold / churn at n >= 1e6) was missed by the letter (best 9.7%); the maintainer
    re-scoped the claim post hoc onto push / changeKey / churn; only push and changeKey had no
    pre-registered bar. Limits (law 8): one host, one run; process 2 ran n = 1e3..1e5 at load1
    2.38-2.45, above baseline + 1 = 2.34; push@1e4 was bimodal; the hold and cold lanes carried an
    equal 16 B/op `topKey()` box in every column (#20 class); no number here enters README /
    llms.txt / CHANGELOG (README ratios come from the 1.6.0 cycle's own run).
    *Source: .handoff/research/2026-12-06-c3-arity/ (INTAKE.md, PROPOSAL.md, PROGRESS.md,
    out/ab-main-report.md, out/alloc.log, out/gz.md, v8/out/20261206T224141Z/SUMMARY.txt and
    c-ic.vB.both.txt); RESEARCH 14.3; ROADMAP section 11 (C3), D-04; decisions/0023-quadheap.md.*

84. **C1 `BPlusTree` is approved; the case for it is its worst-case class and its measurements, not
    demand.**
    A fixed-capacity in-memory B+ tree: 16 entries per leaf, 16 children per node, a count per
    child, linked leaves, exact pools. It would be the only ordered map here whose get, set and
    delete are ALL worst-case O(log n). No user has asked for it; that was said before the ruling.
    REPORTED (research builds, worn trees, random keys, one host): the first build with counts (BPc)
    took 0.19 to 0.43 of the time of each shipped tree at 1e5 and 1e6, for writes and for half reads.
    The maintainer's own design, finished (build UD), took 0.82 to 0.92 of BPc's time on those two
    loads at 1e3 to 1e6 (0.74 to 0.92 with `get` and Zipf reads included).
    #66 applies: the finished class is measured again.
    Where it loses: `SplayTree` fills with rising keys 7 to 9 times faster from 1e4 on (first build
    without counts, BP) and was ahead of BP on expiry writes with keys at most 1,000 places late
    (officially undecided); `SortedArray` reads faster at 1e6 and needs 16 B per entry against about
    38.
    Ruling (maintainer, 2026-12-29): "Should `BPlusTree` be built as a new class, starting from the
    finished version of your design: yes, not now, or no?" -> "Yes". Release gate: every correctness,
    allocation and witness gate; at most 0.80 of each shipped tree's time on writes and 0.90 on half
    reads, at 1e5 and 1e6; at most 40 B per entry from capacity 200 up; under 1 B of garbage per
    write. A miss goes back to the maintainer. (The 40 B limit was first worded from 100 up and moved
    the same day, "yes, start the limit at 200 entries": 19 capacities from 121 to 186 need up to
    41.9 B.)
    2026-12-30: the limit moved again, to capacity 253, because the edge rules went into the design
    (the first leaf may run thin, and a full first leaf stays full when a smaller key arrives; ADR
    0024, D-BP7). They reserve one more leaf at 6 of every 8 capacities, so 11 capacities from 203 to
    252 need up to 40.59 B. Asked "Do you approve starting the 40-byte limit at 253 entries instead of
    200, so the edge rules can go into the `BPlusTree` design?" -> "yes, start the limit at 253
    entries". From 253 to 2,000,000 the most is 39.97 B, at 259 (by arithmetic).
    The same day, asked "Should the limit of under 1 byte of garbage per write be measured in a
    caller that does only the map's writes?" -> "Yes" (Q-BP-23). By ADR 0024,
    in a crowded caller the limit is the doors' own boxes; the reading is reported.
    Declined with it: a moving first entry for `SortedArray` (ties at best from 16,384 entries on,
    twice the memory). Closed with it: the weight-balanced tree (same gap, only one of the two).
    Lessons: (1) The size of a fast path is measured, not estimated: `set` of the design as sent
    (build U) was expected at 290 to 330 B of bytecode and is 567; UD's is a door of 53 plus a body of
    554. (2) The cure for boxed arguments is a door: a very small function that checks the types, stores
    the numbers in typed slots and calls a body without arguments. A small door usually fits into the
    caller's inlining budget of 920, to which it is charged like any other function. It is not free in
    every caller: V8 spends the budget on the more frequent functions first, and a caller that uses it
    up on them may still box the arguments. Measured with fractional keys on Node 22, 24 and 26, one
    delete plus one set: the writes alone in their loop read under 1 B in 8 of 8 fresh processes each,
    and 48 B without doors; behind five more frequent functions they read 32 B WITH doors. In one
    crowded caller on Node 22 the same build read 0, 24 or 48 B from process to process (up to 16 B
    of that can be the driver's own generator). So a "no garbage" claim names its caller and is read
    in several fresh processes. With inlining switched off the door boxes its arguments too (law 1:
    gate that lane with its door boxes). `rank` without a door read 8 to 16 B in a full caller and 0
    with one; in another crowded caller `rank` and `has` read 16 B with their doors on Node 22 and
    24. (Corrected 2026-12-30: the first wording said V8 inlines a door outside the caller's total
    budget. No trace shows that; the doors are charged.)
    (3) `key - key !== 0` rejects NaN and the infinities but lets
    "5" and null in, which then become a second entry: test `typeof` first. (4) #73 again: a
    PerformanceObserver counts no GC inside a synchronous window; it reports later.
    *Source: .handoff/research/bplustree/ (PROPOSAL-bplustree.md, PROGRESS.md R1 to R5 and U,
    rungU/builds/UD.mjs d3001c84); RESEARCH 24; ROADMAP section 11 (C1); amended 2026-12-30 from
    .handoff/research/bplustree/rungV/NOTES.md and its second reading,
    .handoff/bplus/evidence/u1/REPORT-u1.md; decisions/0024-bplustree.md.*

    2026-12-31, landing (for 1.7.0): the release gate `test/tools/TreeAB.mjs gate`, one run on
    LogN.js 7ab2d305 (node v26.8.2, one Apple M4 Pro, load1 1.71 -> 1.73), read CLEAR, 16 of 16 cells;
    in the same run, filling in rising key order, `SplayTree` was 7.0 times (1e5 keys) and 8.5 times (1e6)
    faster than `BPlusTree` (reported, no bar).

---

## B. Defects found and fixed

17. **A tagged phi is a box per iteration.**
    `let a;` assigned in an if/else chain where ONE branch calls a generic helper (`segGcd`) keeps `a`
    tagged in every kind's path, so the sum kind boxed at every tree level (LCT `_pull`, SegmentTree,
    2D, PST: hundreds of B/op from one line). Now one loop or one store per fold kind; the pure-double
    accumulator is never tainted. `PersistentSegTree._query` went iterative at the same time.
    *Source: RESEARCH 12.2.1; CHANGELOG 1.4.0 (F3, F4, F10); b45ac49 / c25188b.*

18. **A key double crossing a non-inlined helper boundary boxes once per call.**
    BinaryHeap `pop` / `remove` (F15), MinMaxHeap `popMin` / `popMax` / `build` (F15) and Treap /
    Scapegoat `delete` (F16) passed the moving key into a non-inlined helper or a recursive
    `_delete`. Now the helper gets the SLOT and reads the key inside (`_siftDownAt`,
    `_siftDownMinAt` / `_siftDownMaxAt`), or the key rides a `_dkey` Float64Array slot.
    *Source: CHANGELOG 1.4.0 (F15), 1.4.1 (F15, F16).*

19. **A Uint32 >= 2^31 is not a Smi, even from integer inputs.**
    WaveletTree's popcount helper boxed its word argument (fix: `wtPopcount32(word | 0)`). The same
    class returned in 1.5.0: EulerTourTree `_arcHash` returned `(h & mask) >>> 0`, a uint32 that boxes
    a HeapNumber per probe when not inlined; it now returns `h & 0x3FFFFFFF` (the table is <= 2^30
    slots, so `& mask` probes identically). Found at the 1.5.0 review, and again in the demo PRNG (DM2,
    #31). On Chrome (31-bit Smi) the ceiling is 2^30, hence 0x3FFFFFFF.
    *Source: CHANGELOG 1.4.0 (F10 WaveletTree); LogN.js `_arcHash` comment; decisions/0022-eulertourtree.md (REVIEW CORRECTION); ROADMAP DM2; b790137.*

20. **`best = undefined` phis and `number | undefined` returns always box.**
    Treap / Scapegoat `successor` / `predecessor` / `_ceil` boxed the returned key even on integer
    input. Now an integer slot `bs` holds the node index and the method returns
    `bs === 0 ? undefined : K[bs]` (the SplayTree pattern): 0 B/op on integer input, <= 1 return box on
    a fractional / large key. A per-frame consumer needs an integer-slot or `Into` form.
    *Source: RESEARCH 12.2.3; CHANGELOG 1.4.1 (F10).*

21. **A shared pool makes `clear()` destructive to every view.**
    Treap `clear()` on a `split()` / `merge()` view reset the SHARED node pool and corrupted its
    siblings (F1). Now it frees only the nodes reachable from its own root (stackless
    rotate-to-vine); O(own nodes), not O(capacity). Any split / view API scopes destructive operations
    to its own reachable set. Split views still share `_seed` (disclosed).
    *Source: RESEARCH 12.2.6; CHANGELOG 1.4.0 (F1).*

22. **Recursion is a capacity bug.**
    PairingHeap / FibonacciHeap `clear()`, `forEach` and the iterator recursed on child depth and
    threw an untagged stack RangeError from a few thousand nodes, so `clear()` could not even recover
    the heap (F2). All six walkers are now stackless over the existing links; mutation mid-walk is
    UNSUPPORTED (always terminates, never yields a freed id, may throw or skip). 1.4.1 added a
    version stamp to MinMaxHeap / Binomial / Pairing / Fibonacci so the throw is deterministic.
    *Source: RESEARCH 12.2.5; CHANGELOG 1.4.0 (F2), 1.4.1 (S5).*

23. **A private constructor parameter skipped validation and could hang.**
    `new PersistentSegTree(3, 1, 'gcd', [NaN, 3, 6])` hung inside the constructor (segGcd over a NaN
    leaf): the undocumented 4th `_seed` parameter bypassed `build`'s validation (F6). Removed; the
    public ctor is `(length, versionCapacity, kind)`, arity 3, and `build` validates first.
    *Source: CHANGELOG 1.4.1 (F6, Removed).*

24. **Finite in, NaN out.**
    A door check for finiteness is not enough for sum folds: 1e308 + 1e308 overflows to Infinity and
    a later subtraction gives a sticky NaN. Fenwick / Fenwick2D carry a magnitude budget (cold exact
    recompute on would-be overflow, throw with state unchanged); SegmentTree, SegmentTree2D, PST and
    LCT bound `|value| <= MAX_VALUE / (2 * cells)` at the door, written NaN-safe
    (`value > bound || value < -bound`). Non-sum kinds are unbounded.
    *Source: RESEARCH 12.2.7; CHANGELOG 1.4.0 (S1), 1.4.1 (F7).*

25. **An unbounded allocation-sizing input is a V8 fatal, not a RangeError.**
    `arena(8, 'min', 1e8)` and `arena(8, 'min', 2**32)` on Binomial / Pairing / FibonacciHeap hit a
    fatal OOM / "Invalid array length" (F8). `count` must now be an integer in `[1, capacity]`, a
    tagged RangeError BEFORE any allocation (< 10 ms, no abort).
    *Source: CHANGELOG 1.4.1 (F8).*

26. **Null is not zero: unset LinkCutTree vertices read the fold identity.**
    A fresh or cleared vertex read 0, so `min` over 5 / unset / 7 was 0. Now `min` +Infinity, `max`
    -Infinity, `sum` / `gcd` 0, and `at(unset)` returns the identity (F9 / S2). `pathAggregate(u, v)`
    everts `u` and leaves the tree rooted at `u`; documented and tested (restoring would cost an
    access and move the witness slope).
    *Source: CHANGELOG 1.4.1 (F9, S2, S3).*

27. **A README quick-start that cannot run.**
    The LinkCutTree example called `cut(2)` right after `pathAggregate(2, 3)`; the two-argument fold
    everts 2, so 2 was the root and `cut(2)` threw "no parent edge". Now shows `findRoot(3) === 2` and
    restores with `evert(0)`; tests pin the README sequence.
    *Source: CHANGELOG 1.5.1 (Fixed, Testing); 321de8b.*

28. **EulerTourTree `clear()` left stale arc-table keys.**
    A cleared-then-reused instance could probe-match a stale `_arcFrom` / `_arcTo` key. `clear()` now
    zeroes `_arcSlot`, `_arcFrom` and `_arcTo`, reseeds the LCG and refills the arc free-list, and a
    test asserts `clear()` after churn is byte-identical to a fresh instance (columns, arc table,
    pool, PRNG).
    *Source: decisions/0022-eulertourtree.md ("clear() (REVIEW CORRECTION)"); CHANGELOG 1.5.0 (Testing); b790137.*

29. **A footprint comment that did not add up.**
    The pre-build note said ~170 B/vertex for EulerTourTree. The review recomputed it from the column
    list: 3V-1 node slots x 44 B (~132 B/vertex) + `_stk` (~12) + arc free-list pool (~8) + the
    power-of-two >= 4V arc table at 12 B/entry (48-96): 188 B/vertex at a power-of-two V, 236 at
    V = 1025, 203 at V = 1e5. A size claim is derived from the layout, not remembered.
    *Source: decisions/0022-eulertourtree.md ("Footprint (REVIEW CORRECTION)"); ROADMAP section 9 (T-list); CHANGELOG 1.5.0.*

30. **`_lcgNext` was 36 bytes of bytecode, and its comments were false off Node.**
    36 B is over TurboFan's small-inline limit (<= 30) and Maglev's (<= 27), so it was charged to the
    caller's 920-byte budget (it was in fact inlined at every warm site in the Node driver). Reading
    `Math.imul` and the two constants from module consts gives 27 B with the SAME 32-bit sequence (no
    seeded shape moves). Four comments said the signed int32 state "always stays an unboxed Smi": true
    only with 32-bit Smis (Node); on pointer-compressed Chrome / Edge / Electron (31-bit Smi) about half
    of all states are HeapNumbers, a cost only where the call is not inlined. Reworded; that case is
    NOT measured.
    *Source: a4a0d33; .handoff/research/smi/FINDINGS.md (P1-P3, Verdict); CHANGELOG [1.5.2].*

31. **Docs shipped stale.**
    Published 1.1.0 `llms.txt` (a `files[]` member) omitted WaveletTree although version-stamped 1.1.0;
    SplayTree's documented iteration cost was `O(n log n)` when the non-splaying walk is
    `O(n * depth)` (a sorted-insert chain makes it O(n^2)); the README D5 table still showed the
    1.3.0 bundle; one test count read 762 vs 770. The demo audit (1.5.1) found DM1-DM7: an in-browser
    4-point fit showing negative slopes and R^2 0.12-0.74 (now a static band table from
    `demo/witness-data.mjs`, drift-tested against `test/witness.mjs`); a uint32 demo PRNG (BinaryHeap
    3 -> 0 scavenges per 1M steps, SkipList 5 -> 0); `toFixed` in the rAF loop; `fillStyle` per rect;
    a version trinity pinned to `'1.0.0'`; a header claiming 16 members; an `svg{display:block}` that
    overrode `[hidden]`.
    *Source: CHANGELOG 1.1.1, 0.14.0, 1.5.0, 1.5.1 (DM1-DM7); ROADMAP section 10.*

64. **A NaN size estimate passed both memory compares: write `!(x <= bound)`, never `x > bound`.**
    The disclosure script's cap check (`est > cap` -> skip) and footprint check (`bytes > 1.1 x
    est` -> throw) both read false for a NaN `bytesAt(n)`, so a bad estimate was built anyway and
    the footprint check could not fire (fail open). Caught in review. Fixed to the NaN-safe form
    `!(est <= cap)` plus an explicit finite, > 0 check on both the estimate and the measured bytes.
    Same family as law 3 (a `| 0` or `>` guard fails OPEN; a finite input must not fold to a
    sticky NaN).
    *Source: benchmark/Disclosure.mjs (cell builder); test/Disclosure.test.mjs;
    CHANGELOG [1.5.4].*

67. **A first-childless-slot bound `(n + 2) >> 2` wraps int32 at n >= 2^31 - 2.**
    The prototype 4-ary build of the 2026-12-06 C3 research carried the bound in its sift-down (the
    line was found in that research's build; no figure of it is used here). `n + 2` is a double and
    `>> 2` converts it to int32 first: at n = 2^31 - 2 the operand is 2^31 and reads -2^31, so the
    bound is negative, `hole < lim` is false at the root, and a sift-down on a heap that large stops
    at slot 0 without an error (the heap capacity cap is 2^31 - 1, so such sizes are legal). Caught
    in the 1.6.0 plan (rule R-4) before the class was written. Shipped as `((n - 2) >> 2) + 1`, at the
    two sift-down sites of `QuadHeap`; the operand stays below n and never leaves int32.
    Gate (DETERMINISTIC): `test/QuadHeapBoundary.test.mjs` proves it without allocating 2^31 slots: a
    fake receiver whose key / id / pos columns are Proxy-over-Map sparse stores, `_n` set to 2^31 - 4
    .. 2^31 - 1, the real `_siftDown` and `_siftDownAt` run on it, and the moving key must land at
    slot n - 1 after 16 levels (touched indices all integers in [0, n)). Its mutant is the wrong bound:
    a local reference sift using `(n + 2) >> 2` over the same receiver leaves the key at slot 0 for
    n >= 2^31 - 2 and agrees with the right bound at 2^31 - 3 and 2^31 - 4, and a text gate bans
    `(n + 2) >> 2` from the class. Limit (law 8): the wrap itself is shown on the reference sift, not
    on a 2^31-slot heap; the real methods are shown only at the right bound.
    *Source: c2d1631 / e8e0d2ae (LogN.js, class QuadHeap); test/QuadHeapBoundary.test.mjs;
    decisions/0023-quadheap.md (D-QH4).*

71. **A ppid walk over `ps` rows must not pick one of two rows that disagree: a pid listed twice
    with different ppids makes the BUSY count unknown.**
    Found by the p13 qa (FINDING 1, 2026-12-09) in the A/B tool of commit eaf51aa: `busyOf`
    (`test/tools/HeapAB.mjs`, sha8 58500eeb at a2ce026) kept the ppid of the FIRST row of a pid. On
    a text where pid 300 reads ppid 200 (a busy node) in one row and ppid 1 in the other, the walk
    ran 400 -> 300 -> 200 -> 1, skipped node 200 as an ancestor and printed count 0; the same rows
    in the other order printed count 1. The row order decided whether a busy node was counted:
    fail-open. Rulings (maintainer, verbatim): "Fix after 1.6.1 (Recommended)"; F1-Q1 "Differing
    ppid (Recommended)" = ANY pid anywhere in the text with two rows of different ppid gives count
    null (`count=unknown`, detail `pid <p> listed twice with ppid <a> and <b>`); same-ppid
    duplicates are each judged as before. Fixed in the f1 unit, 2026-12-10 (HeapAB.mjs sha8
    69b61091).
    Gates (DETERMINISTIC, `test/HeapABFix.test.mjs`, 34 rows): the DIFFERENT-ppids row (DUP, its
    mirror, a conflict in a third row, the own pid, an off-chain pid, pid 1, two conflicts, and the
    precedence against "not understood" and "no own row"); the SAME-ppid row; an end-to-end row
    whose fake `ps` lists the tool's pid under two ppids and whose five BUSY lines must all read
    `count=unknown`. That row also gates busyProbe's null -> 0 path (p12 review survivor B20),
    which no row reached before. Revert check: the 1.6.1 tool reads 32 / 2 under the new file
    (the DIFFERENT-ppids row and the end-to-end row red). Review r1
    caught 12 mutants; `pidGt1` (the check skipped for pid <= 1) survived it and is caught by the
    pid-1 case added in round 2.
    Lesson: when two sources of one fact disagree, the reading is unknown; a rule that picks the
    first one turns the input order into a verdict.
    Limits (law 8): one host, untimed; the end-to-end row skips with a reason where the row of #70
    skips (a node other than the pinned v26.8.2, no git or pinned commits, win32).
    *Source: .handoff/evidence/f1/ (coder/, review-r1/, fix-r1/, review-r2/);
    test/HeapABFix.test.mjs; .handoff/archive/1.6.1/NEXT-p13-final.md (FINDING 1).*

74. **MinMaxHeap `hole << 1` wraps at live n >= 2^30 + 1 (the #67 class): a lost entry and a
    phantom (NaN, 0).**
    Found by the 2026-12-10 neon evaluation (TRIAGE row D2, re-derived by a burst probe; the drop's
    own mechanism and line were wrong). In 1.6.1 (`LogN.js` sha8 d2b9dc70 at 1a0f270)
    `_siftDownMinAt` formed the child as `(hole << 1) + 1`; the shift reads negative from
    hole = 2^30. At a live n >= 2^30 + 1 (`popMin` from 2^30 + 2, or `build` of 2^30 + 1
    entries; the cap `MMH_MAX_CAPACITY` is 2^31 - 1) the wrapped child passed the `c1 >= n` stop,
    one entry was lost per affected sift-down (a `build` runs one per internal slot, so it can lose
    many) and a live slot held key NaN, id 0, while `size()` reported the expected count:
    fail-open. The max sift's `hole << 1` cannot wrap (a max-level hole has odd depth <= 29), and
    the grandchild sites of both wrap only into reads of undefined, but the `MMH_MAX_CAPACITY`
    comment claimed every derived index stayed a positive int32 (law 9). Ruling (maintainer,
    verbatim): Q-N-D2 "Int32-safe bounds (Recommended)". Fixed in the U-0 unit, 2026-12-10
    (`LogN.js` sha8 24c46b73): both sift-downs loop while `hole < (n >> 1)` (<=> 2h+1 < n),
    scan grandchildren only when `hole <= ((n - 4) >> 2)` (<=> 4h+3 < n; -1 for n < 4), and form
    the child as `hole + hole + 1`. Every index read stays in [0, n); the scan end 4h+6 is a bound
    only (<= n + 2, and <= 2^31 - 2 at the cap). For n <= 2^30 the reads, writes and order are
    byte-identical: a seeded parity probe against the frozen 1.6.1 build gave 0 differences over
    64 seeds x 4000 ops (256,000), and its control (the min stop `>=` changed to `>`) gave
    249,988 (on 488b2106, a comment-only diff to 24c46b73; node v26.8.2).
    Gates (DETERMINISTIC, `test/MinMaxHeapBoundary.test.mjs`, 47 tests): the #67 Proxy-over-Map fake
    receiver at live n = 2^30 + 1 .. 2^31 - 1 for `popMin`, `popMax` and both build-shape sift-downs
    (any touch outside [0, n) throws); a reference sift with the 1.6.1 shift forms that must touch a
    negative index; a text gate that bans `<< 1` from the comment-stripped class code and must fail
    on four synthetic and three real-slice mutations; small-n parity against an exact reference.
    Revert check: the 1.6.1 `LogN.js` reads 27 pass / 20 fail under the new file (18 boundary rows +
    2 text rows). Review r1 rejected one comment sentence (the scan end can reach n + 2, not n); r2
    approved.
    Lesson: an index form that is safe at the depth you checked is not safe at the cap; prove each
    derived index against the cap, not against the sizes a test can allocate.
    Limits (law 8): the fix is shown on a fake receiver, not on a 2^30-slot heap (about 12 GiB);
    speed was not measured (STATISTICAL; each sift-down's bytecode grew 290 -> 312 B, REPORTED).
    *Source: .handoff/evidence/u0/ (b1, review-r1/, fix-r1, review-r2/, final/);
    .handoff/TRIAGE-neon.md row D2; .handoff/PLAN-u0.md; test/MinMaxHeapBoundary.test.mjs.*

75. **A neighbour walk outside the splay is not paid for by the potential: repeated successor =
    Theta(n) per call.**
    Found by the 2026-12-10 neon evaluation (TRIAGE row D1), re-derived by the burst probe
    (`probe-d1.mjs`). Before the fix (`LogN.js` sha8 24c46b73 at 274c4d5; the SplayTree code is the
    1.6.1 code) `SplayTree.successor` splayed the closest node to `key`, then walked to the
    neighbour (the min of the right subtree) WITHOUT splaying it; `predecessor` mirrored it. The
    walk is not part of any splay, so the amortized potential argument does not pay for it, and the
    tree did not change: after `set(1..n)` ascending and `get(1)`, each repeated `successor(1)` read
    n + 4 child slots, Theta(n) per call (n = 1000 / 4000 / 16000 / 64000, 2000 repeated calls,
    predecessor mirror identical). The docs claimed amortized O(log n) for both (law 9). Ruling
    (maintainer, verbatim): Q-N-D1 "Splay the found key (Recommended)". Fixed in the U-1 unit,
    2026-12-10 (`LogN.js` sha8 114255d2): after the walk, `successor` / `predecessor` call `_splay`
    on the returned key, so a returned key ends at the root; when none exists, or the root is
    already the answer, nothing extra runs and the closest node stays at the root. `_version` still
    bumps once on a non-empty tree (an empty tree returns before any splay or bump). Returned values
    are unchanged; the tree shape after the call differs by design.
    Probe after the fix: the first call reads about 2n child slots, then 14 per call (average over
    2000 calls: 15 / 18 / 30 / 78 for n = 1000 / 4000 / 16000 / 64000); the frozen build reads
    n + 4 on every call. Parity: a seeded probe against the frozen build gave 0 differences in
    returned values (Object.is), size and `_version` over 64 seeds x 4000 ops (256,000); its
    control (`predecessor` `<` changed to `<=`) gave 3340. Every measurement of the new build
    here ran on 43bb8e0d, which differs from 114255d2 in comments only (node v26.8.2).
    Gates (DETERMINISTIC, `test/SplayTreeNeighbourSplay.test.mjs`, 26 tests): the returned key is
    the root after each call, a read bound of <= 32 child-slot reads per repeated call at
    n = 2^14 and 2^16, and seeded root-check rows. Revert check: the 1.6.1 `LogN.js` reads
    14 pass / 12 fail (4 repeated-call rows, which fail first on "the returned key is at the
    root", and 8 seeded root-check rows). Torture: rc 0, 0 B/op. The scavenge lanes
    (`test/perf`, both shards): no cell moved by more than one scavenge against the frozen
    build (the non-inlined shard 24-25 of a budget of 30). Engine review r1 rejected one comment
    sentence; r2 approved.
    Lesson: a walk done outside the splay is free only if something pays for it; a query that
    reads more than O(log n) nodes must restructure what it walked, or the amortized bound does
    not cover it.
    Limits (law 8): speed was not measured (STATISTICAL); the bytecode of `successor` and
    `predecessor` grew 155 -> 168 B each (REPORTED, 3 runs of the lite-utils bytecode-budget
    diff). The read counts above are from one probe on node v26.8.2.
    *Source: .handoff/evidence/u1/ (B1, B3 logs); .handoff/TRIAGE-neon.md row D1;
    .handoff/PLAN-u1.md; test/SplayTreeNeighbourSplay.test.mjs.*

76. **A push that walks the whole root list: "push O(1) amortized" was false for reads.**
    Found by the 2026-12-10 neon evaluation (TRIAGE row X2). Before the fix (`LogN.js` sha8
    6afbfbe8 at d4dcc9a, 1.6.2) `BinomialHeap.push` ended in `_unionInto(slot)`, which merges the
    new order-0 root and then walks the WHOLE root list; once the carry dies every remaining step
    is a no-op advance. The docs said "push O(1) amortized" (law 9): true for links (a pure push
    makes about 1 link, in both builds), false for reads. Statistic A1: R = (`_order` + `_sibling`
    index reads) per push over N pure pushes: the frozen build reads 26.2-26.7 / 32.3-32.7 /
    35.3-35.7 at N = 2^10 / 2^14 / 2^16 (R(2^16) - R(2^10) about 9.04, about 1.5 per doubling); the new build reads
    5.74-6.23 with R(2^16) - R(2^10) <= 0.025. Ruling (maintainer, verbatim): Q-N-X2 "Push-only union
    (Recommended)"; Q-U2-K1 "Leave BOUNDARY (Recommended)"; Q-U2-K2 "Pin 1.3.0 BOUNDARY
    (Recommended)".
    Fixed in the U-2 unit, 2026-12-10 (`LogN.js` sha8 37f12442): a new private `_pushUnion(slot)`
    (push-only union: the carry stops at the first order gap); `push` calls it. `_unionInto`,
    `_mergeRoots`, `popMin` and `meld` are unchanged. `push` is O(1) amortized by the root-count
    potential (`popMin` pays). The measurements below ran on 21c0571b, which differs from 37f12442
    in one JSDoc clause only (node v26.8.2).
    Parity: a probe against the frozen build gave 0 differences over 128 runs (64 seeds x 2 kinds),
    1,320,181 operations, comparing every column, the pool and the view scalars after every
    operation; the 2^16-push ties lane was identical (structure and drain). Control mutants (m1
    swapped compare, m2 no `_min` fix-up) differed in 128 of 128 runs.
    Gates: DETERMINISTIC, `test/BinomialHeapPushUnion.test.mjs` (21 tests): A1 bound R <= 8.0 and
    R(2^16) - R(2^10) <= 0.25 with controls; A2 an independent oracle (root orders are the set
    bits of the size, `_min` is a live root, `peekMinKey`, a sorted drain) with must-fail
    controls. Revert check: the frozen `LogN.js` gives 14 pass / 4 fail (the A1 rows) / 3 skip
    (controls that need `_pushUnion`); the new build 21 of 21. Torture: rc 0, 0 B/op, major 0.
    Scavenge lanes (`test/perf/Kinds.mjs`, DETERMINISTIC): in the normal shard `BinomialHeap`
    `push/popMin` and `meld` frac / p31 / n31 / p53 cells (8) went from 12 to 0 (likely because
    push now inlines into the lane: TurboFan inlines `_pushUnion` into `push`; the lane-level
    inlining is not traced), so they left BOUNDARY and are gated at zero; kinds 771 of 771, noinline 644 of 644
    (noinline cells unchanged: 12, and 13 for `meld` n31 / p53); the frozen build is red on
    exactly those 8 cells. The Harness G-EXIT re-derivation now uses a pinned
    `BOUNDARY_AT_1_3_0` (52 of 52). Engine review r1 rejected two literal items (a false JSDoc
    clause; the A2 oracle failed by non-termination on a `_min` mutant); r2 approved.
    Lesson: an amortized claim has to be stated per resource; links were O(1) while index reads
    were not, and only a read-count statistic told them apart. A merge routine shared by two
    callers pays for the more general caller on the cheaper one.
    Limits (law 8): speed was not measured (STATISTICAL). Bytecode (REPORTED): `push` 287 -> 287,
    `_pushUnion` 194 vs `_unionInto` 246 (`_mergeRoots` 173, off the push path); TurboFan inlines
    `_pushUnion` into `push`, Maglev declines it (>= 100), as it declined `_unionInto`. The
    push / popMin churn lane (alternating at n = 2^k) makes 9 / 13 / 17 links per push in both
    builds: the full carry is structural. Read counts are from one probe on node v26.8.2.
    *Source: .handoff/evidence/u2/ (gates.log, parity.log, kinds-r2-*.log, kinds-r3-*.log,
    revert/, bytecode.log, inline.log); .handoff/TRIAGE-neon.md row X2; .handoff/PLAN-u2.md;
    test/BinomialHeapPushUnion.test.mjs.*

77. **`rangeIter` checked the stamp only while a key remained: an emptying change ended it silently.**
    SkipList, Treap and Scapegoat `*_rangeGen` tested "is there a next key in range?" before they
    compared `_version`. A change that removed every remaining key (delete of the rest; `clear()` on
    Treap and Scapegoat -- SkipList's `clear()` resets only the head links, so its stale chain
    reached the check and threw) made the loop test false first, so the generator returned `done`
    and the caller got a short result; a change after the last key also ended with no error.
    SplayTree and SortedArray already checked before the end test (SplayTree's comment named this
    trap). Found by reading, not by a test: RESEARCH 22.10 (2026-12-16), reproduced on the shipped
    1.6.3 classes in macOS JavaScriptCore. Fix: the `yield` moved to the top of each `while` body,
    so every resume checks the stamp before it reads the structure or tests the end (one moved
    line per class, plus a comment on the check; the throw text is unchanged). 14 of the 18 change
    cases on the three classes (keys 0 to 9, `rangeIter(0, 9)`) were silent in 1.6.3.
    Gates: DETERMINISTIC, `test/RangeIterInvalidation.test.mjs` (166 tests): 30 change cells on all
    five maps (spec constants), 3000 parity windows per build against an independent sorted-array
    oracle, the 14 frozen silent cells pinned, and an instance spy on `successor` (Treap,
    Scapegoat: no read of the tree after a change). Revert check: 1.6.3's `LogN.js` gives 150
    pass / 16 fail, exactly the 14 silent cells and the 2 spy tests. Touched set 563 / 563;
    torture rc 0, 0 B/op, major 0. Review r1 rejected one literal item (the absent-commit skip
    could not fire: `git show <sha>:LogN.js` in a shallow clone says "exists on disk, but not
    in"; now `git cat-file -e` first, as BinaryHeapPin does); r2 approved.
    Lesson: every older SkipList / Treap / Scapegoat invalidation test left a later key in range,
    so the loop test never went false before the check. A fail-closed check placed behind an
    exhaustion test is open exactly on the changes that exhaust: test the change that empties the
    rest, and the change after the last item.
    Limits (law 8): a change made before the first `next()` is not detected (the stamp is taken at
    the first `next()`), in all five classes; pinned unchanged, and documented by ruling (2026-12-25).
    SplayTree's `_rangeGen` still advances (`_succNode`, a pure read) before its check; nothing
    gates that.
    *Source: RESEARCH.md 22.10; .handoff/research/bst-intake/{iter.js,iter-out.txt};
    .handoff/PLAN-rif.md; .handoff/evidence/rif/ (run-r1-*.log, run-r2-*.log, revert-head.txt);
    test/RangeIterInvalidation.test.mjs.*

79. **A length is a value too: `MinMaxHeap.build` took -1 and 2.5 as a count.**
    It tested `typeof length`, the two lengths against each other, and `count > capacity`, so a
    negative or fractional length passed and became `_n`: `size` read -1, -0, 2.5 or -Infinity, and
    on a heap built at -1 the first `push` was lost (`size` 0, no minimum). `SortedArray.build` had
    the range test but no integer test, so 2.5 failed in `new Array(2.5)` with an untagged error.
    Fix: a `Number.isInteger` test on the local that the loop uses. In `MinMaxHeap` it stands after
    the older tests, so NaN, 2^32 and Infinity keep their messages, and `_n = count | 0` turns a
    length of -0 into 0. The capacity is still checked first. One refusal changes: a
    fractional length that also has a bad entry now reports the length (RangeError), not the entry
    (a bad key was a TypeError).
    Sweep: 12 bulk doors probed on the 1.6.4 build with 9 lengths. The hole was in four. Open:
    `BinaryHeap.build` and `QuadHeap.build` still accept -1, -0, 2.5 and -Infinity. Their class text
    is pinned (decisions/0023, D-QH1 and Rule Q5), so they wait for their own unit (ruling
    2026-12-26). Closed by #83.
    Gate (DETERMINISTIC): `test/BuildLength.test.mjs`, 34 tests; on the 1.6.4 build 10 of them fail.
    36 of 37 mutants fail the file. The survivor re-reads `ids.length` in the heapify loop only.
    Review r1 rejected one literal item: the "no entry was read" log had no must-fail control, and a
    test helper that logged nothing still passed.
    Lesson: `typeof x === 'number'` plus an upper bound is not an integer check, and an assertion
    that a log is empty needs a control that fills the log.
    Limits (law 8): a `length` getter that returns a Symbol on its second read still gives an
    untagged TypeError in `MinMaxHeap.build`. Fuller checks of hostile getters were not made.
    *Source: maintainer rulings 2026-12-12 and 2026-12-26; .handoff/PLAN-mmhlen.md;
    .handoff/evidence/mmhlen/ (probe/probe.log, coder/, review-r1/, fix1/SUMMARY.log);
    test/BuildLength.test.mjs.*

80. **A second read is a second door: `WaveletTree.rebuildFrom` swapped its buffers between two reads.**
    It scanned the source, put the empty worst-case buffers on the instance (first call only), and then
    `_fill` read every entry again. An entry that read finite and then NaN (a getter, a Proxy) threw the
    right TypeError over an emptied tree: eight quantiles went from [1,2,3,3,5,7,8,9] to all 0. A
    comment said the second scan "cannot throw". An allocation that threw midway also left a damaged tree.
    Fix: a first call builds in locals, and `_fill` assigns own fields only in one commit after the last
    step that can throw. The read-only pre-scan stays, so a plain bad array is refused before any
    allocation or write. Cost: a first call rejected after the pre-scan keeps none of its buffers, so
    the next call allocates again ("the first successful call allocates" in the docs).
    Not byte-exact, by ruling (2026-12-26, "Name it as scratch"): on a later call such a source can leave
    changed elements in `_srcScratch` / `_sortScratch`. No query reads them. The declined alternative
    restored the scratch on the error path, for a state no query can see.
    Sweep: every door that takes an array. The only other entry read twice is `matrix[0]` in
    `Fenwick2D.build` and `SegmentTree2D.build`; both check the row again and fill a fresh object.
    `length` is read twice by every bulk door (see #79).
    Gate (DETERMINISTIC): `test/WaveletRebuildReject.test.mjs`, 24 tests; 12 of them fail on the 1.6.4
    code of this class, and 448 valid histories match it field by field. All 15 mutants of `LogN.js` fail
    the file. The first run let one through: a later call that replaced a buffer by its `slice()`, which
    a count of `new` calls cannot see. The test now also compares buffer identity.
    Lesson: never write state between two reads of one input, and commit after the last step that can
    throw; a count of constructor calls is not a count of allocations.
    Limits (law 8): a source that calls `rebuildFrom` on the same tree from a getter during a LATER call
    still mixes both sources, as before (on a first call the two stay apart). A native stack overflow
    inside a later call can leave a half-written tree, as before. A `subarray` view made on every later
    call passes this file. The failed allocations are planted throws, not a real out-of-memory. The
    parity test and the frozen-build control skip without commit 42e6a1a.
    *Source: maintainer rulings 2026-12-25 (Q-ND3-F4) and 2026-12-26; .handoff/PLAN-wtrb.md;
    .handoff/evidence/nd3-f4/probe.log; .handoff/evidence/wtrb/ (run1, run2, final, review-r1);
    test/WaveletRebuildReject.test.mjs.*

81. **A column that is written and never read.**
    `BinomialHeap._parent`, 0.9.0 to 1.6.5: 4 B per slot and one or more stores on every link, push
    and popMin. No operation read it, because the surface has no `decreaseKey` or `remove` (ADR 0011).
    Found by the 2026-12-10 neon evaluation (TRIAGE D4). Ruling (maintainer), Q-N-D4 (a), 2026-12-26:
    drop the column, and store `_order` and the Fibonacci `_degree` in a byte. Bounds: a binomial tree of
    order k has exactly 2^k nodes, so order <= 30; a Fibonacci node of degree k heads >= F(k+2) nodes,
    so degree <= 44 (both at capacity 2^31-1).
    Bytes at capacity 65536 (every typed array of a fresh heap plus the free-list): Binomial
    2,097,180 -> 1,638,421 (25.0 B/live), Fibonacci 2,949,269 -> 2,752,658 (42.0), Pairing unchanged
    at 2,359,332.
    Gate (DETERMINISTIC): `test/HeapColumns.test.mjs`, 17 tests. The byte count by reflection is red on
    the frozen 1.6.5 build. Every field is compared with that build, dead slots included. A bound test
    covers the two byte columns. Mutants: M1-M13 of the plan are red. M14, the redundant `_degree`
    reset in push, survives and is equivalent. M7 (a byte-wide Fibonacci `_child`) makes a later test
    loop forever; the byte gate fails first.
    Lesson: a snapshot or a byte sum that reads a column hides that no operation needs it.
    Limits (law 8): speed was not measured. Without git history, differences in dead slots are not seen
    (the parity tests skip). The bound at 2^31-1 is a proof, not a run.
    *Source: .handoff/TRIAGE-neon.md row D4; .handoff/PLAN-nd4.md; .handoff/evidence/nd4/ (b1, b2);
    decisions/0011 and 0013 amendments 2026-12-26; test/HeapColumns.test.mjs.*

83. **The hole of #79 in the two pinned heaps.**
    `BinaryHeap.build` and `QuadHeap.build` tested `typeof length`, the two lengths against each other,
    and `count > capacity`, so -1, -0, 2.5 and -Infinity passed and became `_n`: `size` read the bad value.
    Fix, the shape of #79: after the capacity test, `!Number.isInteger(count) || count < 0` throws a tagged
    RangeError before any entry is read, and `_n = count | 0` turns -0 into 0. One refusal changes: a
    fractional length that also has a bad entry now reports the length.
    Why it waited: both class texts are pinned (decisions/0023: D-QH1 to 5df09a8, Rule Q5 to the c2d1631
    build the A/B measured).
    Ruling (maintainer, 2026-12-27). Question: "Do you approve fixing the length check in both heaps for
    1.6.6 without repeating the heap speed test, and recording that exception in the design notes?" Answer:
    "yes". Recorded as the amendment of 2026-12-27 in decisions/0023.
    How the exception is held: the pins cover each whole live region, and the region without `build` and its
    doc comment (`test/tools/CutBuild.mjs`) is equal to 5df09a8 (`BinaryHeap`) and to c2d1631 (both). A
    bytecode census, run once and not gated, differs in `build` only (430 -> 483 bytes in each class);
    push / pop / changeKey / remove stay 185 / 84 / 221 / 201.
    Gates (DETERMINISTIC): `test/BuildLength.test.mjs` 70 tests, `QuadHeap.test.mjs` 56,
    `BinaryHeapPin.test.mjs` 14, `HeapAB.test.mjs` 80 (one is unit nd5p's, #82). BuildLength with its
    override test: 17 of 71 fail on 403197b, 27 of 71 on 717e96c. 22 of 24 mutants of the check are caught,
    and 18 of 18 more by the reviewer. 12 of 12 mutants of the pins are caught. Review r1 found that a
    member hidden on the closing line of `build`, with the live constants moved, passed; the fix round
    closed it, and both classes now catch it.
    Lesson: a text pin guards what was measured, so say which part of the text that is: cut out the part no
    measurement ran.
    Limits (law 8): the A/B was not repeated, so its figures describe c2d1631; the live classes only share
    its text outside `build`. The cut counts braces as text, so an unpaired brace in a comment or string of
    `build` can mislead it (the whole-region pins cover that text). A mutant that re-reads `ids.length` in
    the heapify loop only survives. A `length` getter that returns a Symbol on its second read is still an
    untagged TypeError.
    *Source: maintainer ruling 2026-12-27; decisions/0023; .handoff/PLAN-bhqlen.md;
    .handoff/evidence/bhqlen/ (b2/, b2-fix/, b3-run2.log, census-diff.txt); test/BuildLength.test.mjs.*

85. **The `gcd` fold boxed inside one operation.**
    `segGcd(a, b)` took two doubles and returned one. Where V8 did not inline it, it allocated 16-byte
    number objects at each tree level, in `SegmentTree` (`update` / `setFrom`), `SegmentTree2D`,
    `PersistentSegTree`, `LinkCutTree` and `EulerTourTree`, for values too large for a small integer.
    Results were correct; only the allocation broke the S7k budget.
    Why no gate saw it: the one `gcd` lane, `SegmentTree.query/gcd`, runs a query that calls no helper, on
    values whose range gcd is a small integer (law 1).
    Fix: `segGcdAt` and `segGcdPull` read and write typed arrays and return nothing; the two `gcd` queries of
    `SegmentTree2D` and `PersistentSegTree` run Euclid in their own loop. `segGcd` stays for the cold paths.
    Lesson: a helper's bytes are charged to every caller that inlines `_pull`, for every fold, once a `gcd`
    forest ran in the process. V8 admits a callee while used + int(1.2 x size) <= 920. The old `segGcd`
    (28 bytes) was free as a small function (<= 30). The first helper form (138 bytes for each `_pull`) cost
    inlined `sum` / `min` / `max` calls in `LinkCutTree` and `EulerTourTree`; the second (76 bytes) still
    cost them in `LinkCutTree` (`pathAggregate`, `link`, `_rootSlot`).
    The final form loses none: LinkCutTree `_pull` 210 -> 202 bytes plus a 57-byte helper = 259
    (EulerTourTree `_pull` 281 -> 280). The mixed driver after a `gcd` warm-up showed the first loss but not the
    second. The second showed after the warm-up of the `lct-n2` lane (4000 two-argument `pathAggregate` calls for
    each fold on 256 vertices), then one op per loop; a small warm-up with the measured op itself showed none.
    Rulings (maintainer, verbatim): Q-GCD-1 "Fix the source"; Q-GCD-2 "a" (one more planner pass that also
    shrinks the forest `_pull`); Q-GCD-3 "Remove it (Recommended)" (the `BOUNDARY` entry of
    `LCT.pathAggregate(u,v)`), replaced by Q-GCD-5 "Allow 0 or 1 box (Recommended)" once the shards had run on
    Node 22 and 24. Reviews: r1 REJECTED (the lost inlinees), r2 REJECTED (two comment
    sentences), r3 APPROVED after one more round (Q-GCD-4 "One more round (Recommended)").
    Gates (DETERMINISTIC): `test/GcdFold.test.mjs`, 19 tests; 16 new `gcd` lanes in `test/perf/Kinds.mjs`.
    In the noinline run 14 of them are red on c6cf7cf / 07dac21f with kind `gcf` (42 red cells in all) and
    2 are controls. On 140e2ab9: kinds 832 of 832 cells, noinline 705 of 705.
    Limits (law 8): 259 has no margin to the limit we set (S <= 259), and one Node version (26.8.2) was
    traced. `LCT.pathAggregate(u,v)` reads 0 in its shard on 26.8.2, exactly on V8's inlining budget (920 of
    920) and in shard order only: alone in a process it reads 12 to 13, on the old build too. On 22.23.4,
    24.15.0 and 24.22.1 it reads 12 in its shard. So no fixed entry is green on every line: the lane keeps its
    one-box budget and `MAY_READ_ZERO` in `Kinds.mjs` excuses it from the stale check. The price: a new box
    in that lane shows on 26.8.2 only in the noinline run. The static check of `GcdFold` matches the name
    `segGcd(` only: a new double-returning helper with another name passes it; the noinline lanes catch it.
    Speed was not measured.
    *Source: .handoff/PLAN-gcd-inline.md; .handoff/evidence/gcd-inline/ (lanes/final-r4/,
    lanes/frozen-07dac21f/, logs/d2-bytes.log, logs/node24.log, logs/r4/, review-r2/out/); test/GcdFold.test.mjs.*

86. **`forEach` was called allocation-free, and it is not.**
    14 of the 15 `forEach` comments (all but `SplayTree`), 13 README rows and three README table cells said
    "allocation-free" or "0 B/op, pass a hoisted callback". Each number handed to the callback that is not a 32-bit
    integer is a 16-byte object unless V8 inlines the callback: 16 B per entry in ten classes, 32 B in the ordered
    maps, up to 48 B in `SplayTree`. That is for optimized code; the first walks cost more.
    The same day: "every read allocates zero bytes" in the `SortedArray` text was wrong too. With one caller, `get`,
    `keyAt` and `valueAt` cost 16 B for a fractional result on all three Node lines.
    Measured 2026-12-30, untimed, 8 fresh processes per cell, Node 22.23.4, 24.22.1 and 26.8.2, arm64: with two or
    more callbacks passed through a parameter all 15 classes pay it on all three lines. ONE callback is not enough
    either: at a constant call site 9 of 15 classes pay it on 24.22.1, 0 on the other two. Traced on `BinaryHeap`: the
    caller stays in Maglev, and with `--no-maglev` the same cell reads 0.
    Why no gate saw it: each torture lane uses whole numbers, which read 0 everywhere, and one callback.
    Ruling (maintainer, 2026-12-30), Q-FE-1 (a): the docs promise nothing for one callback. A second ruling of that
    day lets two comment passages per pinned heap change (decisions/0023, FE-DOC).
    Gate (DETERMINISTIC): `test/ForEachAlloc.test.mjs`. It reads the bytes from the comments and measures them with
    `alloc-per-op` (lite-utils), by the median of five windows, so one high window cannot turn it red.
    Lesson: a claim about a callback needs at least two callbacks and fractional numbers before it is measured.
    Limits (law 8): one host, one architecture. What one callback costs is not gated, because it differs by Node line.

87. **A benchmark dispatch that ends in a silent `else` times the wrong class.**
    The ordered scan of `SortedArray` (D8) timed a `SkipList`: the dispatch had no branch of its own and
    the last `else` took it. Results made before the fix show the `SkipList` time in that cell.
    Fixed in the unit that added `BPlusTree` to the bench (repo only; no shipped code): that dispatch and
    the insertion orders (D7) now throw for a member they do not know, and tests check which class each
    times. Lesson: a per-member dispatch ends in a throw, and a test names the class it times.
    *Source: commit 1f92e71; benchmark/Dimensions.mjs; test/Bench.test.mjs.*

---

## C. Measurement and witness lessons

32. **"Clean when inlined" is not clean.**
    SegmentTree 1D read 0 B/op in a monomorphic probe and 244 B/op with inlining off. A cross-module
    consumer (lite-hud's `write()`, a large function) is the non-inlined case, so the gate runs with
    `--max-inlined-bytecode-size=0`.
    *Source: RESEARCH 12.2.2; CHANGELOG 1.4.0 (`test:perf:noinline`).*

33. **The gates were blind to the boxes.**
    All 71 perf scenarios and torture fed `& 0xffff` Smis; there were no fractional, >= 2^31, warmed
    polymorphic or no-inline lanes, and the teeth were a fresh `[]`, not a 16 B box. 1.4.0 added the
    Kinds / noinline lanes (int, fractional, 2^31+, 2^53), the S7k boundary-box budget, and teeth of
    exactly one HeapNumber per op.
    *Source: ROADMAP finding F5 / H5, N1-N6; CHANGELOG 1.4.0 (Testing).*

34. **A heap-delta-after-GC gate misses short-lived allocation.**
    The demo's 0-B/op gate was replaced by one that counts scavenges in a child process with a 1 MB
    semi-space; a one-allocation-per-step control fails it (120.6 B/op implied). The only exception
    is named (SegmentTree2D.query's return box, 0.65-0.85 B/step in the demo).
    *Source: CHANGELOG 1.5.1 (DM3).*

35. **Re-center a witness band only by its rule.**
    A band moves only if a lane leaves it on 3 of 3 solo runs, by the decisions/0004 rule:
    median of warm SOLO runs x [0.6, 1.4], every run's slope recorded. 1.4.0 re-centered four bands
    after box fixes made their ops cheaper (SegmentTree.update 3.83 -> 0.715 ns/level), each move
    EXPLAINED by a fix. One-off R^2 dips are handled by W1 (#37), not by re-centering.
    *Source: decisions/0004-witness-band.md (amendments 2026-09-27, 2026-09-28); ROADMAP 8.5 witness rule.*

36. **A bimodal lane cannot have a single-median band.**
    Fenwick2D.update, over 15 solo runs, sits in a HIGH mode (~3.3, about 3/4 of runs) and a LOW mode
    (~1.99, about 1/4): a V8 compile-mode split on the added S1 compare, both clean O(log^2 n) fits
    with R^2 > 0.99. A band floor inside the low mode would fail ~1 run in 8. Band for that lane only:
    [0.6 x low median, 1.4 x high median] = [1.19, 4.62]; R^2 floor and foil untouched. Revisit if the
    S1 compare is restructured.
    *Source: decisions/0004-witness-band.md (Amendment 2026-09-28).*

37. **A near-floor R^2 flake is fixed with more work per sample, never a lower floor.**
    W1: a lane that misses ONLY the R^2 floor (slope in band, foil off) is re-measured once; a slope
    or foil miss is never retried (decision = the pure `witnessVerdict`, unit-tested without a sweep).
    T10: CartesianTree.rangeMinIndex (OFF once in 7 at R^2 0.9577) got `CT_ITERS` 200k -> 1M,
    `CT_BATCH` 10 -> 20, `CT_FIT_RUNS` 7 -> 9, floor 0.958 and band unchanged. SegmentTree.update
    still flaked in the 1.4.1 release gate (median-of-9 fit 0.949, retry 0.944, slope 0.739 in band):
    its sweep widened from 2^10..2^16 to 2^4..2^16 (single-fit R^2 0.890-0.990 -> 0.974-0.995, slope
    0.62-0.74), for THAT lane only; floor, [0.43, 1.00] band and foil unchanged.
    *Source: decisions/0004-witness-band.md (1.4.1 amendment); CHANGELOG 1.5.0 (Fixed).*

38. **A coarse browser clock gives bogus slopes.**
    The browser timer quantum (~0.1 ms) made the demo's live fit unreadable and its "max" value one
    timer tick. Live ns/op is now whole ns averaged over >= 2 ms of accumulated steps, the fit is a
    gated static table, and the fake "max" is gone.
    *Source: CHANGELOG 1.5.1 (DM1).*

39. **Inlining and bytecode decisions are facts, not timings -- and a missing platform is a stated gap.**
    The smi audit ran on a PRELIMINARY host (load1 13.5-13.9 vs baseline 2.21, other busy node pids),
    so it reports bytecode length (36 B, variant 27 B, a 30-bit variant 43 B and shape-changing) and
    inlining-budget decisions only (verdict SAME, `_lcgNext` inlined at every warm site, but `link@TF`
    used 740 of 920 and dropped `_arcInsert` / `_merge` / `_reroot`). Whether TurboFan still lowers the
    context-slot `imul` is covered by the t2 logs; the speed A/B is PENDING (CHANGELOG says so).
    *Source: .handoff/research/smi/FINDINGS.md (P1-P3); CHANGELOG [1.5.2].*

40. **Published curves stay inside the gated window; beyond it is disclosed, not gated.**
    The witness fits SkipList `set` over the cache-resident 2^9..2^14 window so the fit sees the
    structural level count, not DRAM latency. The matching disclosure is an ungated random-access
    curve (1e5 -> 1e7). Also: `benchmark/Dimensions.mjs` builds heap priorities with the double-multiply
    LCG `t * 1103515245 + 12345 & 0x7fffffff`, which loses low bits past 2^53 (period ~10k, measured on
    lite-lru); the fix is `Math.imul` (ROADMAP 11, C6), not applied because it changes the input stream.
    *Source: RESEARCH 14.6, 14.7.*

    2026-12-06: C6 applied. The 5 heap-churn kernels in `benchmark/Dimensions.mjs` now step with
    `Math.imul(t, 1103515245)`. Measured on node v26.8.2: the old stream, from seed 1, cycles after a
    689-step tail with period 10466 (also 10466 from seeds 12345 and 0x2545F491); the imul stream does
    not repeat within 4e6 steps. `test/BenchLcg.test.mjs` (3 tests) gates the step text at exactly 5
    sites, a no-repeat-in-2^20 property, and a must-fail control on the old step. No D1 / witness number
    came from the old stream (D1 rows come from `test/witness.mjs`); README's D2 / D6 / D7 / D8
    summaries are from a pre-fix `npm run bench` run whose heap kernels used it.
    `npm run bench:report` re-run: PENDING at the time (host not quiet); done in s4, below.
    *Source: test/BenchLcg.test.mjs; CHANGELOG [1.5.3].*

    2026-12-06 (s3): the `npm run bench:report` re-run stays PENDING: all three attempts this burst
    (08:00, 08:09, 08:18 UTC) were refused NOISY by `quiet-lock run --strict` (exit 76), so the heap
    rows are still pre-C6.

    2026-12-06 (s4): the re-run is done. `npm run bench:report` under `quiet-lock run --strict`, rc
    0, 15:19:19 -> 15:32:22 UTC, Apple M4 Pro (arm64), 12 cpus, node v26.8.2, seed 0x9e3779b1, 160
    cells, one run. Host QUIET at start (load1 1.57 vs baseline 1.34; load1 1.13 at the end), no
    other busy node process before or after. Result: README's D2 / D6 / D7 / D8 statements hold,
    heap rows included (D2 drift < 1.0 for all 20 members, max LinkCutTree 0.983; D6 zeroAlloc true
    and max major GC 0 for all 20; D7 string and object keys n/a on all 20; D8 heap churn numeric,
    heap ordered scan n/a). No D2 / D6 / D7 / D8 number changed; D4's gap range is restated from
    this run (1.15x Fenwick2D to 2.95x Treap, SplayTree 10.3x); README's pre-C6 caveat is removed
    and its `npm run bench` cell count reads 160 (was 128). REPORTED tier, one run. Also on
    2026-12-06: the README D5 table was restated from that same run (all-member gzip 23,960 B, was
    23,948) and the Benchmarks intro's `n/a` sentence now says a 0 is a measurement, not a
    placeholder.
    *Source: .handoff/evidence/s4-bench/; README Benchmarks; CHANGELOG [1.5.4].*

    2026-12-06: the disclosure landed (ROADMAP C4). `benchmark/Disclosure.mjs` (`npm run
    bench:disclose`, repo-only, not in `verify`) times 8 random-access op-rows from 2^14 to 1e7 with
    a fresh LCG index per op; REPORTED tier (a measurement, not a law; it gates nothing). The table,
    the rows left out and their reasons, and the provenance are in README "Beyond the gated window
    (disclosed, not gated)"; `test/Disclosure.test.mjs` (6 tests, in `npm test`) pins shape,
    controls, GC budget and retention.
    *Source: benchmark/Disclosure.mjs; test/Disclosure.test.mjs; README;
    CHANGELOG [1.5.4].*

63. **A zero-GC gate with a short JIT warm-up flakes: gate at the published warm-up.**
    The disclosure's GC check (scavenges counted inside the timed batches) was tried at short
    warm-ups on the same kernels: warm 512 scavenged in 5 of 5 runs, warm 4096 in 2 of 12, warm
    65536 in 0 of 17, warm 262144 in 0 of 20. Consistent with not-yet-optimized code boxing the
    index arithmetic until TurboFan has the kernel; no probe isolated it. Either way a gate that
    is clean after 2^18 warm ops fails early and intermittently. The fix is to gate at the
    published warm-up (2^18), where the published numbers are taken, not to loosen the budget or
    retry; the must-fail control (one `Float64Array(16)` per op) still scavenges.
    Superseded in part 2026-12-06 by #65: the published warm-up is necessary, not sufficient.
    *Source: benchmark/Disclosure.mjs (DEFAULT_WARM); test/Disclosure.test.mjs (A3);
    CHANGELOG [1.5.4].*

65. **A zero-GC count gate whose warm-up is counted in ops still depends on when the background
    compile lands.**
    The 1.5.4 release verify went red once on unchanged code (`npm test` 796 / 797; A3,
    SkipList.get@4096 scavenges 1; 2026-12-06 09:13Z). Diagnosed on node v26.8.2, PRELIMINARY host
    throughout (baseline 1.34; load1 2.5-2.9 at the start of the two uncontended baseline lanes;
    the delay lanes and the uncontended main-thread lane started at load1 27-51, residual from the
    burner lanes before them). Red-lane counts at A3's exact options (a logging probe; the real
    test alone also 0 / 20): alone 0 / 20; 12 burners 0 / 30; the other 34 test files as
    contention 0 / 30; 24 burners 3 / 30; 12 burners with `--allow-natives-syntax` 2 / 20;
    `--concurrent-recompilation-delay=20` 9 / 10, `=200` 5 / 5, `=50` 0 / 10 (unexplained).
    Signature, 5 of 5 natural failures (the 3 + 2 above): the second size of a row, timed batch
    index 1, 1-2 minor scavenges, that batch slower than batch 0 of the same cell (1.3x to 10.5x).
    Consistent with the kernel being re-tiered inside the timed window and its replacement
    compiled on a background thread (not isolated to a V8 source line).
    `--no-concurrent-recompilation` read 0 / 110 over those four contention levels, with the
    allocation control at exactly 38 scavenges per cell in all 110.
    Fix (test-only): A3's child runs with `--no-concurrent-recompilation` and the test asserts it
    from the child's `execArgv` (a node that rejects the flag fails the child: fail closed).
    Budget unchanged (0 scavenges, 0 majors on 16 real cells); the control is unchanged and still
    scavenges. Fix lanes (19:26-19:29Z, same node, QUIET at the start only): alone 0 / 20; the
    whole `test/Disclosure.test.mjs` 3 x 6 / 6; 24 burners 0 / 30; revert check with the delay=200
    stressor: old test 10 / 10 red, new test 0 / 10; mutants (flag dropped,
    `--concurrent-recompilation` appended, flag misspelt, `allocControl` dropped, control kernel
    stops allocating) 3 / 3 red each.
    Law: #63's "gate at the published warm-up" is necessary, not sufficient. Checked against law 7:
    this flake was fixed by removing a scheduling input from the sample, floor unchanged -- neither a
    retry nor a looser budget, and not "more work per sample" either.
    Limit (law 8): A3's lane (main-thread compile) is not the lane `npm run bench:disclose`
    publishes from (default concurrent compile). A late-compile scavenge in a published run is
    caught by the bench's own per-cell counter (cell flagged, left out), not by A3.
    Not measured: the full `npm test` glob with the old A3 inside it as a repro lane;
    `--single-threaded`; a `gc()` between warm-up and t0; which deopt reason starts the tier swap;
    node 18-24 (only v26.8.2 ran).
    *Source: .handoff/archive/1.5.4/evidence/s5-a3-diag/ (DIAG.md, pass1/ and pass2/ summary.txt,
    kept JSON); .handoff/archive/1.5.4/evidence/s5-a3-fix/run1/summary.txt;
    .handoff/archive/1.5.4/evidence/s5-a3-fix/review-mutants.out;
    .handoff/archive/1.5.4/evidence/u-rel154/ (the red verify log); test/Disclosure.test.mjs (A3);
    CHANGELOG [1.5.4].*

68. **A timed batch that drops its only instance before gc() times the re-tier, and one SLOWER cell
    in thirty is not yet a finding.**
    C3, 1.6.0 cycle, 2026-12-08. The strict A/B (test/tools/HeapAB.mjs, inlined lane, QUIET) read ONE
    default-path cell SLOWER of 30: pop n = 1e3, bhC/bhP median 1.038135 (18 ratios, 3 processes), and
    REJECT-IF 3 fired by its letter. Research (no source edit): the optimized code of the two builds'
    pop kernels is instruction-identical (369 instructions, 1476 B, same inlining; untimed, from a
    PRELIMINARY host); a fresh pre-registered measurement of that cell in 7 arrangements (the harness
    arrangement itself, builds swapped between kernel slots, load order swapped, a byte-equal twin in
    the firing slot, build C without its QuadHeap block, QuadHeap never constructed, hidden classes
    anchored; 72 paired ratios each, QUIET, one run) read C/P between 0.9935 and 1.0108, none beyond
    +-2%.
    Trap 1: the harness creates each column's heap per round and drops it before `gc()`. Reading: the
    heap's hidden class dies with it, V8 clears the optimized code and feedback that name it
    ("embedded weak objects cleared"), and every timed batch re-tiers its kernel. In the arm that held
    one heap per class for the life of the process the pop kernels of the two builds and the twin
    (bhP, bhC, bhT; the only ones counted) showed 0 such events after round 1.
    At n = 1e3 the transient is about 12% of a pop batch (an unpaired reading across arms:
    18.2-18.4 against 16.1-16.2 ns/op). Per-process medians of byte-equal pairs spanned 0.948-1.047,
    so one process is good to about +-5% in this shape. Hold one instance per class for the life of
    the process, or state that small-n cells include tier-up.
    Trap 2: "the second copy of the build reads slow too" proved nothing: both ratios shared the one
    fast denominator column. A lead mined from one log needs a pair that does not share a column.
    Trap 3: a per-cell rule applied to 30 cells has no family-wise guard; 60 byte-equal twin cells
    (15 + 15 in the two strict lanes, 30 in the controls-only pilot log, counted here as harness
    evidence, no ratio of it quoted) with 0 excursions bound the false rate only at about 6% per
    cell (0 of 60: exact two-sided 95% upper limit 5.96%).
    Limits (law 8): one host (Apple M4 Pro, node v26.8.2), one run; an offset under about 1.5% is not
    excluded; n = 1e3, min kind, inlined only; the probe child is a generated copy.
    Labels are the cycle's ruled ones (ruling Q3 "Baseline + 2, or busy (Recommended)"): QUIET iff
    the lock read quiet AND load1_max < baseline 1.34 + 2 = 3.34 AND no BUSY entry, looser than the
    suite's baseline + 1 = 2.34. load1: inlined 2.09 .. 3.17 (2.60 at the firing cell), non-inlined
    1.57 .. 2.29, RI3-ARR at most 2.72.
    Rulings (maintainer, 2026-12-08, verbatim): Q-R1 "Not attributable, C3 proceeds (Recommended)"
    -- the cell stays reported SLOWER and C3 goes on; Q-R2 "Disclose now, fix later (Recommended)" --
    cells at n <= 1e4 are disclosed as including a re-tier transient, and the anchor fix is a later
    unit; Q-R3 "With the harness fix unit (Recommended)" -- the BUSY probe that counts its own
    launcher is fixed in that same unit, and the PRELIMINARY label of the non-inlined lane stands;
    Q-R4 "ADR 0023 and LEDGER only (Recommended)" -- these numbers live in decisions/0023 and here, and
    never in README, llms.txt, CHANGELOG or GUIDE.
    *Source: .handoff/research/2026-12-08-c3-ri3/ (INTAKE.md, PROPOSAL.md, out/r0-mine.txt,
    out/r1-facts.txt, out/timed-20261208T031822Z.log); .handoff/evidence/c3-g2r/
    ab-inl-20261208T021804Z.log; decisions/0023-quadheap.md.*

    2026-12-09: the harness fix of Q-R2 and Q-R3 landed in commit eaf51aa (rulings Q-H1 "Ship as a
    1.6.1 patch", Q-H2 "One new strict A/B later"). `test/tools/HeapABChild.mjs` (sha8 241b1f0c)
    exports `HOLD_N` (8), `bindBuilds(P, C, T, S, lane)` and `heldOf()`: the child holds one EMPTY
    capacity-8 heap per kernel column for the life of the process (6 in lanes inl and scav, 4 in
    noinl), made before the lane runs. `test/tools/HeapAB.mjs` (sha8 58500eeb) exports `PS_ARGS` (it
    adds the ppid column) and the pure `busyOf(psText, ownPid)`; the BUSY probe skips its own ancestor
    chain, and its detail reads `<pid:pcpu,..|none> self=<chain> skipped=<busy ancestors|none>`; its
    UNPROVEN list gained one line, no family-wise guard (the rule is per cell; no number).
    `test/tools/HeapABStat.mjs` (68addbab) and `test/HeapAB.test.mjs` (f35cc385) are unchanged.
    Nothing was timed in that unit: this paragraph claims nothing about the size of the transient,
    and "the tool now holds one heap per column" is all it says. The next strict A/B (Q-H2, owed;
    the maintainer schedules it, NOT run) is a NEW measurement: it is not comparable cell for cell
    with the 1.6.0 logs above. The spent non-inlined log reads `BUSY at=start count=1
    detail=11941:10.9` (its line 35; the four later probes read count=0); it records neither the
    tool's pid nor any ancestor pid, so it cannot show whether pid 11941 was an ancestor (its prov
    file: "NOT IDENTIFIED ..."). From eaf51aa on, `self=` and `skipped=` answer that. Whoever labels a
    run QUIET or PRELIMINARY must read `skipped=` too: a busy ancestor is printed and not counted
    (ruling Q-R3, 2026-12-08). No tracked file pins a tool sha (the tool prints its shas in its PROV
    lines); the shas 18cd7899 / 68addbab / 63a0e5c5 in decisions/0023 are the record of the spent
    1.6.0 runs and stay. The "later unit" wording of this entry above is a record of 2026-12-08;
    this paragraph answers it.
    *Source: commit eaf51aa; test/HeapABFix.test.mjs; .handoff/PLAN-hfix.md;
    .handoff/evidence/hfix/review-r1/verdict.txt and review-r2/verdict.txt;
    .handoff/evidence/c3-g2r/ab-noinl-20261208T022411Z.log (+ its .prov.txt).*

69. **Six held capacity-8 heaps do not show in an `arrayBuffers` reading, so "held before the
    baseline" cannot be gated through RETAIN.**
    Harness-fix unit, 2026-12-09 (commit eaf51aa). A JSDoc in `test/tools/HeapABChild.mjs` claimed the
    held heaps "are part of the lane's first arrayBuffers reading". The review probed it: with
    `bindBuilds('inl')` and its 6 held heaps, the process `arrayBuffers` read 137777 -> 137777, delta
    0. Controls, 6 heaps each: capacity 8 -> 0, capacity 9 -> 432, 16 -> 768, 4096 -> 393216 (bytes).
    The tool's RETAIN start reading was 334385 with the tools of commit 085ab43 and with the new tools,
    inl and noinl. The claim was false and was removed in the fix round.
    Lesson: a "held before the baseline" claim was not observable through an `arrayBuffers` reading, so
    no row may be written as if it were. The hold is gated by the exported seam, a retention probe and
    a text-order gate instead: rows A1, A2 and A3 of `test/HeapABFix.test.mjs` (the held set per lane
    through `heldOf()`; the held heaps stay alive over 8 `gc()` cycles while their un-held twins are
    collected; `HeapABChild.mjs` main binds the builds before the dispatch).
    Why capacity 8 reads 0 was NOT investigated in this cycle (any mechanism is not verified here).
    Limits (law 8): one host (PRELIMINARY, load1 3.01), one probe run, untimed, node v26.8.2.
    *Source: .handoff/evidence/hfix/review-r1/verdict.txt (ABPROBE, item 9, blocker 1) and
    review-r2/verdict.txt (items 1-2); test/HeapABFix.test.mjs (A1, A2, A3).*

72. **An Eytzinger layout loses to the branchy sorted search once the levels leave cache (on this
    host).**
    C2 research burst logn-eytz, 2026-12-09 / 10 (RESEARCH section 17; no source edit). The
    pre-registered kill rule (kill unless Eytzinger `get` / `SortedArray.get` <= 0.85 at n >= 1e6 in
    all 3 processes) fired: the Eytzinger kernel is SLOWER, 1.217 [1.119, 1.256] at 4e6 and 1.325
    [1.310, 1.337] at 1e7 (260.8 / 372.3 ns against 216.3 / 279.8 ns; fresh random keys, 3
    processes x 15 interleaved rounds x 400,000 ops, paired per-round ratios, median of the 3
    process medians [min, max]). The 1e6 cell is VOID by its A/A twin (0.931 in one process). A
    branchy copy of `_lb` also beats Eytzinger there (228.1 / 303.1 ns), and a branchless binary
    search over the same sorted column loses the same way (1.338 / 1.401 against
    `SortedArray.get`).
    Reading (no hardware counters): the branchy loop speculates past each compare and so issues the
    next level's load early, an implicit prefetch; a branchless descent is one serial load chain
    once its levels leave cache. JS has no prefetch: touching e[16k] each level read 0.798 of plain
    Eytzinger at 1e7 only, cost 45-65% in cache, and never reached `SortedArray.get` (across
    separate runs).
    RESEARCH 14.1's REPORTED Eytzinger column (1.45x / 1.55x over binary search at 1e6 / 4e6, from
    unoptimised prototypes on a 260 MB-L3 Xeon) is NOT reproduced on the tuned code: the #66 class
    (a prototype projection is not a measurement of the tuned code).
    In cache it reverses, and that was not the registered question: Eytzinger reads 0.331-0.348 of
    `SortedArray.get` (2.9-3.0x faster) at n = 4096..65536, but a branchless search over the plain
    sorted column already reads 0.411-0.531, so most of that gain is branchlessness, not layout.
    Reported, not adopted: routed to the ROADMAP section 11 lead of ruling Q-E14.
    Lesson: in JS on this host the competitor past cache is the branchy search (by the reading above,
    its speculation), not a naive binary search; a layout win from prototypes or from in-cache
    sizes does not carry past cache. Reopen only with a new mechanism (e.g. a real prefetch).
    Rulings (maintainer, 2026-12-10, verbatim "Q-ids for you - all rec options acceppted"): Q-E1 (a)
    C2 DECLINED as registered; Q-E2..Q-E13 (a), dormant unless C2 is reopened; Q-E14 (a) a separate
    ROADMAP lead with its own research pass, set / delete keep the branchy `_lb`.
    Limits (law 8): PRELIMINARY. One Apple M4 Pro (darwin arm64), node v26.8.2, one `quiet-lock
    run` (not strict), load1 4.2 - 5.7 against baseline 1.34 over the timed batch. The `--strict`
    re-run of R1 got three BUSY exits (75), then was refused NOISY (76): no strict verdict, PENDING,
    not re-run for a 0. No branch-miss or cache-miss counter. The timed batch's scavenge fields read
    0 by construction (#73). None of these numbers enters README, llms.txt or CHANGELOG.
    *Source: RESEARCH section 17; .handoff/research/2026-12-09-eytzinger/ (INTAKE.md; PROGRESS.md
    R1, R2; out/main/SUMMARY.md r1-fresh and r2-fresh; out/final.log; out/r1-strict.log);
    .handoff/PROPOSAL-eytzinger.md sections 0 and 6.*

73. **A gc PerformanceObserver counter read inside a synchronous loop counts nothing.**
    C2 research burst logn-eytz, 2026-12-09 (found in review round 1). The A/B harness
    (`r-ab.mjs`) counted minor gc entries in a `PerformanceObserver` callback and read the count
    right before and after each synchronous timed batch. gc entries reach the observer
    asynchronously, so the callback could not run inside the batch, and every scavenge field of the
    main batch read 0 by construction: no measurement (its SUMMARY.md now says so). A first repair
    that interleaved the columns (`out/bop/`) failed the other way: late entries were credited to
    the column after the allocating control. Superseded.
    Fix (the lane in `out/bop2/`, 2026-12-09T22:59Z, load1 3.96 - 4.19, PRELIMINARY): each column
    runs ALONE for 2,000,000 ops at n = 65536 and 1e6, `gc()` plus an awaited flush before, an
    awaited flush after, minor gc entries only, and a must-fail ALLOC control (one
    `Float64Array(16)` per op) that read 200-408. The get / rank / keyAt kernels read 0-9; both
    16-key scan kernels allocated (EZscan 242 / 293, SAscan 3 / 304), so the burst's scan timing is
    VOID.
    Lesson: a counter fed by an asynchronous observer is read after an awaited flush, one column at
    a time, and its lane carries a must-fail control; a 0 from a counter whose control never fired
    is no reading (law 8). Limit: the fixed lane still cannot resolve one 16 B box per op, so 0-9
    is "small, not shown to be zero".
    *Source: .handoff/research/2026-12-09-eytzinger/ (r-ab.mjs; PROGRESS.md "Review fix round";
    out/main/SUMMARY.md NOTE; out/bop2/r1.jsonl, out/bop2/r3.jsonl); RESEARCH section 17 (intro).*

82. **A scavenge count cannot see an object V8 allocates in old space.**
    Unit nd4, 2026-12-26. The demo allocation gate's must-fail control, one small object per step, read
    0 / 0 scavenges at N and 8N (diag1.log: 1 of 3 runs of the new tree, 0 of 3 of 1.6.5).
    Mechanism: allocation-site pretenuring. The first scavenge lands within the control's first 1024
    steps, when its ring still holds every object. Survival is 1.0, so V8 tenures the site, and later
    objects go to old space. Traced on four of the five blind 1.6.5 cells: ratio 1.000 => tenure in each.
    Reproduced on the 1.6.5 build with new space pre-filled: blind in 5 of 10 fill settings, one run
    each. That is not a rate. The new tree was blind in 8 of 10. The blind cells read 0 minor and some
    major GCs.
    Fix: `--no-allocation-site-pretenuring` in the child. With it 0 of 20 cells were blind (10 settings,
    both builds).
    Lesson: a must-fail control can go blind by itself, so its red is a finding about the instrument
    first.
    Limits (law 8): the fix covers the demo gate only. By reading, not by a run: `test/perf/Kinds.mjs` /
    `Lanes.mjs` and the G9 lanes of `test/torture.mjs` count minor GCs only and do not set the flag, so
    a per-op object or array literal that stays alive for a while could be missed there. The boxed
    numbers those lanes gate are not affected as far as known, and their controls would not show the
    gap. Open follow-up, not fixed here.
    Amended 2026-12-28 (unit nd5p): the follow-up is closed for the scavenge gates under `test/`, except
    `test:perf` (see Limits). The kinds, noinline and torture lanes, the A3 row of
    `test/Disclosure.test.mjs` and the scav lane of `test/tools/HeapABChild.mjs` run with
    `--no-allocation-site-pretenuring`. The first four check its effective value (the last one wins, both
    spellings); the scav child accepts only its exact flag list.
    Control: lane `Inj.ringLit`, one object and one array literal per op, kept in a ring. The ring size
    decides whether it can go blind (10 runs per cell, B1 = 12, budget 2): 2^17 slots read 0 scavenges in
    10 of 10 without the flag and 134-136 in 10 of 10 with it; 1024 slots read 82-83 either way. So the
    control uses 2^17 slots and must read at least 8 x B1.
    Result: with the flag, kinds (771 cells) and noinline (644) have 0 red and the same limits, and no cell
    leaves the range of three earlier runs by more than 1 scavenge. The gap had hidden nothing in them.
    Gate (DETERMINISTIC): `test/perf/Harness.test.mjs` 60 tests; with the old flag files 7 of them fail.
    Limits: the G9 flag assert of `test/torture.mjs` has no test of its own, because the re-exec before it
    already sets the flags. `benchmark/Disclosure.mjs` and `benchmark/Dimensions.mjs` count minor GCs
    without the flag; they are reports, not gates. `test:perf` was left as it is: it also gates major GCs.
    `test/tools/HeapABChild.mjs` is 2e91e9aa now (was 241b1f0c); only the scav lane's flags and comments
    changed.
    *Source: .handoff/evidence/nd4/demo/ (diag1.log; r1/run.log, r1/run3.log, r1/pad.mjs);
    demo/Demo.test.mjs; .handoff/evidence/nd5p/ (probe/, coder/, lanes-r1/); .handoff/PLAN-nd5p.md.*

88. **A lookup order that repeats makes the small sizes look cheap, and the line bends.**
    The first witness lane of `BPlusTree.get` went through one shuffled order of the keys again and
    again. Its calibration was refused: 0 of 15 fits reached the R^2 floor, because small trees read too
    cheap. The lane now draws each key at random from the whole tree, with an order that does not repeat
    inside a batch of 200,000; 15 of 15 fits then reached the floor (R^2 0.9632 .. 0.9778; node v26.8.2,
    one Apple M4 Pro). The floor was not touched.
    Lesson: check the key stream of a lane before its band; change the lane, never the floor (law 7).
    *Source: commit 1f92e71; test/witness.mjs; .handoff/bplus/w/ev-diag/.*

---

## D. Test-gate lessons

41. **A harness test must not inherit the caller's terminal.**
    `test/perf/Harness.test.mjs` failed 18 of 44 when the parent set `FORCE_COLOR` (IDE runners, some
    terminals): child shards inherited it, the spec reporter wrapped glyphs in ANSI escapes, the
    verdict parser read every test as `undefined`. Children now run with `NO_COLOR=1` and no
    `FORCE_COLOR`, and the parser strips ANSI. Reproduced 26/44 with `FORCE_COLOR=1`, 44/44 after,
    with and without it. Test-only.
    *Source: cd75c7f; CHANGELOG [1.5.2] (Fixed).*

42. **Red first, and a shrink-only DEFERRED list.**
    1.4.0 shipped the new perf lanes with known-open cells in a shrink-only DEFERRED list (F6-F10,
    F15, F16, S5, F13), each closed by 1.4.1 with a red-first test; the map has been EMPTY since
    (`test/perf/Kinds.mjs`, torture `G9_DEFERRED`). A README sentence that still said "deferred to
    1.4.1" was caught as stale (#31).
    *Source: CHANGELOG 1.4.0 ("Deferred to 1.4.1"), 1.4.1 (Testing), 1.5.0 (Fixed).*

43. **A parity gate needs an independent reference, a must-fail control, and a fail-on-old check.**
    `test/LcgParity.test.mjs` (5 tests): Treap and SkipList state, priorities and levels against an
    independent reference LCG (7 seeds x 1e5 steps), EulerTourTree priorities (4096 vertices), a
    must-fail control, and a bytecode-length gate (<= 27) that fails on the 1.5.1 build at 36. The
    gate skips on any node but v26.8.2.
    Superseded 2026-11-17 by #61: LcgParity keeps the 4 parity tests; the bytecode gate moved to
    `test/LiteUtils.test.mjs`.
    *Source: CHANGELOG [1.5.2]; a4a0d33.*

44. **Fuzz against an oracle that shares nothing with the code.**
    EulerTourTree: contract + boundary + fuzz vs a BFS / adjacency oracle (4 kinds x int / frac,
    >= 80k ops), a LinkCutTree cross-oracle (`connected` agrees on an 80k link/cut stream), non-mutating
    read snapshots, a 2^20 path (no RangeError) and 1e6-op arc-table churn (max probe 18).
    *Source: CHANGELOG 1.5.0 (Testing).*

45. **Every rejected op is a byte-identical no-op; test it with a snapshot of every column.**
    The sum-bound sweep AT the bound stays finite, the 1e308 repros throw `[lite-logn]` and leave state
    unchanged, and `arena` and the PST ctor-NaN hang are tested in a SUBPROCESS (a fatal OOM or a hang
    cannot be asserted in-process).
    Amended 2026-12-25 by #78: the named scratch slots and reshaping doors are the only exceptions.
    *Source: CHANGELOG 1.4.1 (F6, F7, F8, Testing); ROADMAP 8.5 test list.*

46. **A gate must not pin a value that moves.**
    The demo version-trinity test pinned `'1.0.0'` (DM5), failing 2 of 29; the demo gate now follows
    the live version and states its scope (16 of 20 members). The `npm run demo` count went 27/29 ->
    28/28. The witness-data table has its own drift test against `test/witness.mjs`.
    *Source: CHANGELOG 1.5.1 (DM1, DM5, Testing); ROADMAP DM5.*

47. **Door checks are written NaN-safe by construction.**
    `value > bound || value < -bound`, `!(x < bound)`, never `x >= bound`; a bad VALUE returns NaN
    and a wrong container TYPE throws on queries; a mutating method throws before the first write.
    *Source: CHANGELOG 1.4.1 (F7); RESEARCH 12.2.7.*

60. **A converting typed-array sink hides the contract it was meant to check.**
    The first `test/LcgParity.test.mjs` stored each observed `_seed` in an `Int32Array`, and ToInt32
    folded the value before the compare. A mutant that dropped `| 0` (the seed becomes a non-Smi
    double) passed all 5 tests; `>>> 0` was caught only by ETT's single end-of-run check. The observers
    now store into a `Float64Array`, and both mutants fail the Treap and SkipList lanes. An observer
    sink keeps the exact value the contract is about.
    *Source: a4a0d33; review r1 -> r2 diff `.handoff/overlay/smi-lcg-r1/head` vs
    `.handoff/overlay/smi-lcg-r2/head` (test/LcgParity.test.mjs).*

61. **A tool gate inherits its host: pin the tool, pin the build, and never let the env pick either.**
    lite-utils 1.0.0 became an exact-pinned devDependency (`"1.0.0"`, `dependencies` stays empty;
    lite-ring-buffer's model), resolved only from `<root>/node_modules/@zakkster/lite-utils` with an
    exact version check and sha256 pins of the four scripts used. `test/LiteUtils.test.mjs` runs the
    one gate, `bytecode-budget --max _lcgNext=27,_arcHash=77,alloc=50,free=37 --node-version v26.8.2`,
    with a measured-minus-1 teeth row per function and a revert row on the 1.5.1 build; the
    inline / deopt / alloc diffs are `npm run v8:*` reports, not in `verify`; ic-diff is not wired
    (no claim here is about IC state). The first review caught four ways the gate failed open: the
    revert row read its build from gitignored `.handoff/` (red in a clean checkout; now staged from
    `git show 9eb484c:LogN.js` with a full sha256, skipped with a reason only when that commit is
    absent); an inherited `LOGN_LIB` chose the build the gate measured; a lost "1 match" assertion
    let the name match drift; and any probe failure (a timeout under load) read as "no bash" and
    skipped every spawning row. Rulings 2026-11-17: revert row "git show + skip if absent"; this
    entry supersedes #43's gate line, #50 and #57.
    *Source: test/LiteUtils.test.mjs, test/tools/lite-utils.mjs; review overlay
    `.handoff/overlay/lu-r1`; LiteRingBuffer LEDGER C15.*

    2026-12-06 (1.5.3 cycle): the pin moved to lite-utils 1.4.1 (exact; the resolver wants exactly
    1.4.1; the installed sha256 of the scripts used equals `git show v1.4.1:<file>` in LiteUtils, tag
    c315b02). `bytecode-budget.sh` is byte-identical to 1.0.0, so the maxima were not re-measured and
    still pass. Lesson (review mutant M6): a version-pin row needs a patch-level near-miss, not just the
    old pin. Staging only 1.0.0 let a major.minor-only compare pass; the wrong-version row now stages
    1.0.0 and 1.4.2. This supersedes "four scripts" and "the one gate" above: there are two gates in
    `npm test`. The new one (maintainer ruling 2026-12-06 "Gate in npm test") is `import-audit`
    (added in lite-utils 1.4.0) on the live `LogN.js`: `VERDICT CLEAN`, module sha256/8 equal to `LogN.js`'s,
    and a must-fail control (`globalThis.__lognImportAuditControl = 1;` appended must end `VERDICT
    DIRTY` with `  G added __lognImportAuditControl x<n>`). It gates `sideEffects: false` (no G / H / E /
    L / M / P record; blind spots: lite-utils LEDGER #182), DETERMINISTIC tier, node 24 / 26 / 27 and
    not pinned to v26.8.2. `test/LiteUtils.test.mjs` is now 19 tests. Report-only (ruling "Report-only
    script"): `npm run v8:code-size-diff -- <before> <after>` (code-size-diff, added in lite-utils 1.3.0;
    default `--fn _lcgNext`), not in `npm test` or `verify`, STATISTICAL / REPORTED.
    *Source: test/LiteUtils.test.mjs; CHANGELOG [1.5.3].*

    2026-12-08 (1.6.0 cycle): this supersedes "two gates" and "19 tests" above. Beyond `bytecode-budget`
    on `drv-hot.mjs` and `import-audit`, `test/LiteUtils.test.mjs` now also gates (DETERMINISTIC; node
    v26.8.2 for the length rows) section (h), the eight BinaryHeap hot bodies on `drv-binheap.mjs`:
    push / pop / changeKey / remove / _siftUp / _siftUpAt / _siftDown / _siftDownAt = 185 / 84 / 221 /
    201 / 117 / 129 / 182 / 194, each "1 match(es)", with a measured-minus-1 teeth row, a collision
    control, a staged-build provenance row, a pop mutant, an env pin and a layout control, pinned to
    commit 5df09a8 (never to `HEAD`); and section (i), the eight QuadHeap bodies on `drv-quadheap.mjs`,
    as the file pins them: 185 / 84 / 221 / 201 / 117 / 129 / 314 / 326, each <= 460 and pop +
    _siftDownAt + push + _siftUp <= 920, with teeth, a budget row, a drv line, a layout control and a
    fail-on-old row on the 5df09a8 build. Test count, counted in the file (not run): 32 = 22 `test(`
    call sites outside loops + 6 script-pin rows + 4 teeth rows from two looped call sites
    (measured - 1 of the `_lcgNext` gate).
    *Source: test/LiteUtils.test.mjs (sections h, i); test/BinaryHeapPin.test.mjs; decisions/0023.*

70. **A fake binary on PATH must record every call's argv with its boundaries, and the row must compare
    that record.**
    Harness-fix unit, 2026-12-09 (commit eaf51aa). The end-to-end row of `test/HeapABFix.test.mjs` runs
    the A/B tool's `check` lane with a fake `ps` first on PATH. The first fake ignored its arguments,
    so a tool that called `ps` with the three-column arguments of commit 085ab43 stayed 18 / 18 green
    (review r1, B9). After the fix round the fake recorded `"$*"` with `>`; two mutants of
    `HeapAB.mjs:422` still read 18 / 18: M3 joined the argv into ONE string, M4 passed the old
    arguments on every call but the last (review r2, M3 and M4). A fake that ignores, joins or
    overwrites its argv gates nothing about the argv.
    Closed in the p13 burst: the row appends one argv element per line for every call and compares
    the whole record with five copies of the exported `PS_ARGS` (rows M3 and M4 of the mutant log: the
    frozen 18-row file reads 18 / 18 on both, the edited file reads 31 / 32 with the E2E row red on its
    argv record; M4: "37 argv lines, want 45").
    Limits (law 8): the row runs only on node v26.8.2 with git and both pinned commits (it skips with a
    reason elsewhere); two mutants, one host, untimed.
    *Source: .handoff/evidence/hfix/review-r1/verdict.txt (item 4, B9) and review-r2/verdict.txt
    (item 3, M3, M4); .handoff/evidence/p13/qa/mutants.txt (M3, M4); test/HeapABFix.test.mjs (the
    E2E row, `argvRecordProblems`).*

78. **A rejected op keeps its contents, not always its bytes: name the slots, and key them by door.**
    #45 asked for a snapshot of every column, but some doors sit after a scratch write, a splay or a
    path-halving step. Maintainer rulings (Q-N-D3): R1 (2026-12-12, extended 2026-12-25) scratch is not
    state; R2 (2026-12-25) a rejected op may reshape if contents, sizes and edges are unchanged. The
    whole list, 24 doors (18 before `BPlusTree`):
    - Scratch, magnitude-budget door: `Fenwick.set` / `setFrom` (`_acc`); `Fenwick2D.update` / `set`
      (`_mag[1]`). `_mag[0]` and the 1D `_mag[1]` stay byte-exact.
    - Scratch, descent path: `SkipList.set` of a new key on a full pool and `delete` of an absent key
      (`_update`); `Scapegoat.set` of a new key on a full pool (`_stack`).
    - `SplayTree.set` of a new key on a full pool and `delete` of an absent key from a non-empty tree
      (on an empty tree it is byte-exact): `_left`, `_right`, `_root`, `_hl`, `_hr`; `delete` also
      bumps `_version` once, `set` does not.
    - `LinkCutTree.link` (cycle), `cut` (tree root), `pathAggregate` (two trees): `_l`, `_r`, `_p`,
      `_rev`, `_agg`, `_stk`. Edges, values and rooting are unchanged: the "no-op" of ADR 0021 D-LCT7
      is about the forest, not the splay shape.
    - `PairingHeap` / `FibonacciHeap` `decreaseKey` (wrong owner, wrong direction) and `remove` (wrong
      owner), on an alias chain of two hops or more: `_alias` path halving; every id keeps its owner.
    - Scratch, `BPlusTree` (R1): `set` with a bad key or value (`_sF64`); `delete`, `has` and `rank` with a
      bad key (`_sF64[0]`); `set` of a new key on a full tree and `delete` of an absent key (`_sF64`,
      `_pNode`, `_pIdx`).
    Every other door is byte-exact. A read miss is not a rejected op; a bad argument to a read is.
    Amended 2026-12-31: the six `BPlusTree` doors, 24 in total (ADR 0024).
    Amended 2026-12-26 by #80 (maintainer ruling): `WaveletTree.rebuildFrom` on a LATER call, only for a
    source that changes between its two reads: elements of `_srcScratch` and `_sortScratch`. The gate
    below has no such source; `test/WaveletRebuildReject.test.mjs` checks that case.
    Measured before the gate was written: a discovery probe (254201 calls, 241841 of them threw, node
    v26.8.2, untimed) found writes on exactly 18 rejecting doors, the ones before `BPlusTree`.
    Gate (DETERMINISTIC, `npm test`): `test/RejectedOpSnapshot.test.mjs` diffs every own field by
    reflection, reads the doors from the source (a method + builder pair with no case is red), keys
    each exemption by door, keeps an oracle for each reshaping door, and turns a stale exemption red.
    Lesson: an exemption belongs to a door, never to a field of a class; an oracle that calls the
    structure can repair the damage it looks for, so it reads the raw columns first.
    Limits (law 8): a second door line of the same builder, or a refusal spelled other than a throw or
    `return false` / `undefined`, can enter with no case; module-level state is not seen; constructors,
    static builders and a walk aborted by a mutation are out of scope; three throws that cannot be
    reached have no test. Seven doors the public API cannot reach (`push` on a full `BinaryHeap`,
    `QuadHeap`, `PairingHeap` or `FibonacciHeap`, and the three arena `meld` "share kind" throws) are
    reached by editing private state first.
    *Source: .handoff/TRIAGE-neon.md (D3, X1, Q-N-D3); .handoff/evidence/nd3/probe/probe-run4.log;
    decisions/0010 (D-SP2, D-SP4); decisions/0021 (D-LCT7); test/RejectedOpSnapshot.test.mjs.*

---

## E. Process lessons

48. **One coder and one reviewer; re-loop for a real defect.**
    The ROADMAP 8.5 process ran as one coder, one reviewer (REJECTED: 4 blockers), one fix round and
    a qa pass; the smi-lcg unit ran a research pass, one coder unit plus one fix round, two code
    reviews and a docs unit. REJECTED goes back to the coder, not forward.
    *Source: ROADMAP 8.5 summary; .handoff/NEXT.md ("Burst size").*

49. **Timed runs go through the quiet lock; a NOISY or BUSY host makes them PENDING.**
    `witness`, `test:perf`, `test:perf:kinds`, `test:perf:noinline` and the speed A/B are run with
    `run --strict`; exit 75 / 76 / 2 means no verdict and the step stays PENDING (never re-run
    until green). The CHANGELOG states "Speed A/B: not run (busy host), PENDING" rather than a ratio.
    *Source: .handoff/NEXT.md ("Next burst"); CHANGELOG [1.5.3].*

50. **Shared tooling is run from its home until it is released.**
    lite-utils scripts (`bytecode-budget.sh`, `inlining-budget-diff.sh`) are run from `../LiteUtils`,
    not vendored, until its 1.0.0 (maintainer ruling Q-S2, 2026-11-05); vendor them after. The
    LcgParity bytecode gate is a raw `node --print-bytecode` spawn for the same reason (see #57).
    Superseded 2026-11-17 by #61: lite-utils 1.0.0 shipped; it is an exact-pinned devDependency.
    *Source: .handoff/NEXT.md (Q-S2, Q-S3, FILLERS); .handoff/research/smi/FINDINGS.md.*

51. **The suite git guard is a fact of the workflow.**
    Claude and subagents leave changes in the working tree; the maintainer commits. The guard denies
    history-changing git inside the suite and scans the whole command text, so commit-message files
    are written with the Write tool then copied into place (`git apply` is likewise blocked: use `cp`).
    *Source: LiteLibrariesSuite/CLAUDE.md ("Git"); .handoff/NEXT.md ("Commit (maintainer)").*

62. **A recipe that composes a sibling inherits the sibling's failure semantics: read its ADR, not its happy path.**
    The U3 draft of GUIDE.md "Recipe: dual index" claimed a rejected op leaves both indexes
    byte-identical. Review found that `CuckooMap.set`, on a failed placement, restores keys / values /
    size / seed but NOT the slot layout (lite-o1 `O1.js:3430-3460`, `decisions/0017-cuckoomap.md:96-99`),
    and that SkipList has no rank. Both were fixed before landing.
    *Source: GUIDE.md "Recipe: dual index"; U3 review r1.*

---

## F. Open / known limits

52. **MergeSortTree witness band watch.**
    Re-center only on 3 of 3 solo misses by the decisions/0004 rule.
    *Source: .handoff/NEXT.md (FILLERS); decisions/0004-witness-band.md.*

53. **Demo GC soak counts its own forced-GC pauses against its 4 ms limit.**
    Flaky under load; the fix is to exclude them. The soak passes its 64 KB budget (~5 KB projected).
    *Source: .handoff/NEXT.md (FILLERS); CHANGELOG 1.5.1 (DM5).*

54. **No pointer-compressed (Chrome 31-bit Smi) lane on the host.**
    `process.config.variables.v8_enable_pointer_compression` = 0 on the host's Node v26.8.2, so the
    half-of-states-box claim is derived, not measured, and the non-inlined-`_lcgNext` cost on Chrome is
    unknown. Cold Ignition / Sparkplug and an exhausted caller budget are the only residual risk named.
    *Source: .handoff/research/smi/FINDINGS.md (Verdict); CHANGELOG [1.5.2] (Fixed).*

55. **The `_lcgNext` speed A/B is PENDING.**
    The 27 B body should keep TurboFan's NumberImul (one `madd` on arm64, seen in the t2 logs) but the
    median B/A against the A/A null has not run on a quiet host; the inlining diff (T3) and the
    `run --strict` witness / perf gates are queued for the next burst.
    *Source: .handoff/NEXT.md ("Next burst"); CHANGELOG [1.5.2].*

56. **EulerTourTree parity lane is partial.**
    LcgParity compares ETT priorities after build but not `ett._seed` step by step through `link`
    (reviewer nit, still a FILLER).
    *Source: .handoff/NEXT.md (FILLERS); CHANGELOG [1.5.2].*

57. **The LcgParity bytecode gate pins node v26.8.2 only (Q-S3 open).**
    It skips on any other node and needs a re-pin when the host node moves; Q-S2 said nothing is
    gated in lite-logn, so the maintainer decides keep or drop (the parity tests stay either way).
    Superseded 2026-11-17 by #61: kept, as a lite-utils `bytecode-budget --max` gate (still v26.8.2).
    *Source: .handoff/NEXT.md (Q-S3).*

58. **ROADMAP 11 (cache-conscious track) is gated on lite-signal 1.6.0.**
    Nothing in that section starts before it ships. Order C6 -> C4 -> C3 -> C2 -> C1; C1 `BPlusTree`
    reverses the RESEARCH section 4 B-tree exclusion for the in-memory case and needs the
    maintainer's ruling plus an ADR first. Every speed number in it is REPORTED from another host.
    *Source: ROADMAP section 11; RESEARCH sections 4, 14.*

    2026-12-06: C6 applied and C5 landed (1.5.3 cycle); lite-signal 1.6.0 shipped.

    2026-12-10: C2 DECLINED as registered (#72; ruling Q-E1 a), so the order above now reads
    C6 -> C4 -> C3 -> C1. The in-cache branchless `SortedArray` read path (ruling Q-E14 a) is a
    separate ROADMAP section 11 lead, not a step of this order.

    2026-12-27: the boundary ruling is given (in-memory B+ tree IN, LSM / disk B-trees OUT).

    2026-12-29: C1's research burst is done and the class is approved (#84). The ADR is still owed
    before any code.

    2026-12-30: the ADR is written (decisions/0024-bplustree.md).

    2026-12-31: the class is built (commit 5f118ac, 2026-12-30), for 1.7.0.

59. **Known stale text and disclosed limits.**
    decisions/0022 (D-ETT3) still says the `_arcHash` mask is applied as `(h & _arcMask) >>> 0`;
    LogN.js now returns `h & 0x3FFFFFFF` (#19), so the ADR needs an amendment. Disclosed, not bugs:
    Fenwick near ~1e308 magnitude can repeat the O(n) cold recompute under churn; Treap split views
    share `_seed` (identical priority streams); mutation mid-walk on Pairing / Fibonacci is
    unsupported.
    *Source: decisions/0022-eulertourtree.md; LogN.js `_arcHash`; CHANGELOG 1.4.0 (S1, F1, F2).*
