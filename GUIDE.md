# lite-logn -- which structure to pick (GUIDE)

A repo-only decision guide for the O(log n) family: which member, reach-for /
avoid, and how to measure the logarithm yourself. At v1.7.0 twenty-one members have
shipped -- BinaryHeap, Fenwick, SegmentTree, SkipList, Treap, Scapegoat,
MinMaxHeap, SplayTree, BinomialHeap, PairingHeap, FibonacciHeap, Fenwick2D,
SegmentTree2D, SortedArray, PersistentSegTree, MergeSortTree, WaveletTree,
CartesianTree, LinkCutTree, EulerTourTree and BPlusTree -- so this guide carries their per-member sections. It is NOT an API
encyclopedia (that is the README + `LogN.d.ts`); it answers "which member, and is
my logarithm real?"

Scope discipline (mirrors lite-o1's GUIDE): a decision flowchart + a picker
table up top, then reach-for / avoid + measure-it per member. No re-documenting
signatures.

---

## The one question every member answers

> Is the headline op O(log n) on a REAL engine, or only on paper?

lite-logn's answer is the O(log n) Witness: `nsPerOp = intercept + slope*log2(n)`
that fits a straight line as `n` grows is the proof (one added level per
doubling). Every "reach for it" below will be conditional on the witness staying
above its `R^2` floor and inside its slope band for YOUR workload -- run
`npm run witness` and read the shape.

The family delta with lite-o1: lite-o1 proves a FLAT ops/ms line (the constant);
lite-logn proves a STRAIGHT log line (the logarithm). Same discipline, different
gate shape.

---

## Which member? (decision flowchart)

ASCII, routes on the discriminating questions. `(wc)` = worst-case O(log n),
`(am)` = amortized, `(exp)` = expected. At v1.7.0 all twenty-one members have
shipped; each branch's `[vX.Y.Z]` tag records the release it landed in.

```
START -- what do you need?
|
+-- The SMALLEST (or largest) element, repeatedly, with insert? -> BinaryHeap (wc)   [v0.1.0]
|
+-- PREFIX SUMS that stay correct under point updates?          -> Fenwick / BIT (wc) [v0.2.0]
|
+-- Any ASSOCIATIVE fold (min / max / sum / gcd) over a RANGE,
|   with point updates?                                         -> SegmentTree (wc)   [v0.3.0]
|
+-- An ORDERED map / set (get / set / delete / successor /
|   ordered iteration)?                                         -> SkipList (exp)     [v0.4.0]
|   (integer ids in a known range? see "Recipe: integer ids" first)
|
+-- ORDER STATISTICS (rank / select) or set SURGERY (split /
|   merge) on an ordered map?                                   -> Treap (exp)       [v0.5.0]
|
+-- ORDER STATISTICS (rank / select) with a HARD WORST-CASE
|   per-lookup bound (no unlucky-tail spike), and set/delete
|   can be amortized?                                           -> Scapegoat (wc/am) [v0.6.0]
|
+-- BOTH the min AND the max, repeatedly, with insert
|   (a double-ended priority queue)?                           -> MinMaxHeap (wc)   [v0.7.0]
|
+-- An ORDERED map whose ACCESS is SKEWED (temporal locality:
|   a hot working set), and you want hot keys to ride near
|   the root -- amortized, no order statistics needed?         -> SplayTree (am)    [v0.8.0]
|
+-- Repeated min (or max) + insert, AND you must MELD two
|   priority queues into one in O(log n) (not O(n) rebuild)?   -> BinomialHeap (wc) [v0.9.0]
|
+-- Repeated min (or max) + insert, AND you must DECREASE-KEY /
|   remove an arbitrary element by id, AND/OR MELD in O(1)
|   (e.g. a Dijkstra / Prim relaxation loop)?                  -> PairingHeap (am)  [v0.10.0]
|
+-- Same as PairingHeap, but you want the textbook-optimal
|   O(1)-amortized decrease-key bound ON PAPER (a teaching /
|   analysis reference) and accept slower real wall-clock?     -> FibonacciHeap (am) [v0.11.0]
|
+-- RECTANGLE SUMS over a 2D grid that stay correct under
|   point updates (2D prefix sums; SUM only, not min/max)?     -> Fenwick2D (wc)    [v0.12.0]
|
+-- 2D rectangle MIN / MAX / GCD (or SUM) over a grid that
|   stay correct under point updates (a general 2D fold that
|   a sum-only 2D BIT cannot do; ~4x the space)?              -> SegmentTree2D (wc) [v0.13.0]
|
+-- An ORDERED map where READS dominate and writes are rare,
|   and you want O(1) select / min / max / order-statistic
|   index + a contiguous ordered iteration (a sorted array)?  -> SortedArray (wc)   [v0.14.0]
|
+-- An ORDERED map with a KNOWN CAPACITY and mixed or random
|   writes and lookups, get / set / delete all bounded
|   WORST-case (no split / merge of trees needed)?           -> BPlusTree (wc)     [v1.7.0]
|
+-- An associative range fold (min / max / sum / gcd) where
|   EVERY PAST VERSION must stay queryable + branchable
|   (time-travel / undo / audit: update returns a new version,
|   it never mutates the old one)?                           -> PersistentSegTree (wc) [v0.15.0]
|
+-- OFFLINE range-RANK over a FIXED sequence: how many values
|   <= x (or in a value-window [vlo, vhi]) fall in an INDEX
|   range [lo, hi]? (build ONCE, then query forever; immutable)-> MergeSortTree (wc)   [v0.16.0]
|
+-- OFFLINE range ORDER STATISTIC over a FIXED sequence: the
|   k-th SMALLEST value in an INDEX range (quantile / median),
|   plus access / rank / select and O(log n) rangeCount?
|   (build ONCE, then query forever; immutable)               -> WaveletTree (wc)     [v1.1.0]
|
+-- OFFLINE range MINIMUM / MAXIMUM over a FIXED sequence: the
|   INDEX (or value) of the extreme in an INDEX range (RMQ),
|   AND you want a walkable parent/child/depth tree (RMQ = LCA)?
|   (build ONCE, then query forever; immutable)               -> CartesianTree (wc)   [v1.2.0]
|
+-- A DYNAMIC FOREST of rooted trees under LINK / CUT (plus
    evert / reroot) where you fold a PATH (min / max / sum /
    gcd) or ask connectivity as the tree SHAPE changes edge by
    edge? (dynamic connectivity / dynamic MST / LCA under edits) -> LinkCutTree (amortized) [v1.3.0]
|
+-- A DYNAMIC UNROOTED FOREST under LINK / CUT where you fold a
    SUBTREE (v's side of edge (v, p)) or a whole COMPONENT
    (min / max / sum / gcd), or ask read-only connectivity, as
    the tree SHAPE changes? (the LinkCutTree sibling: subtree /
    component folds, not path folds)                           -> EulerTourTree (expected) [v1.5.0]
```

Heap tiebreak: **BinaryHeap** for ONE frozen extreme (min OR max) with an
addressable `changeKey` / `remove` by entity id; **MinMaxHeap** when you need BOTH
extremes from one structure (a DEPQ: O(1) `peekMin` AND `peekMax`, O(log n)
`push` / `popMin` / `popMax`) and do NOT need addressable reprioritize/remove (its
id is an opaque, non-unique payload -- no reverse map); **BinomialHeap** when you
need ONE extreme AND the ability to **MELD two heaps in O(log n)** -- the mergeable
op a single array-embedded heap (BinaryHeap / MinMaxHeap) cannot do without an O(n)
rebuild. BinomialHeap is also non-addressable (opaque id, no `decreaseKey` /
`remove`); its meld requires both heaps to share an arena (`BinomialHeap.arena(...)`)
and CONSUMES the argument. Pick BinaryHeap/MinMaxHeap over BinomialHeap when you never
meld: they are faster per op (a flat array beats a pointer-chased forest).
**QuadHeap** is BinaryHeap's 4-ary preset: same surface, same throws, half the levels.
A push or a changeKey-up does 1 compare per level; a pop does up to 4 per level, the
same total compares as BinaryHeap. `forEach` / iterator order is unspecified and can
differ from BinaryHeap's for the same inputs (the pop key sequence is equal; ids differ
only among equal keys).
**PairingHeap** is the ADDRESSABLE mergeable heap: like BinomialHeap it melds two
arena-sharing heaps (and CONSUMES the argument), but its meld is **O(1)** (better than
BinomialHeap's O(log n)) AND it supports **`decreaseKey` / `remove` / `has` / `keyOf`
by an arena-wide-unique id** -- the reprioritize-by-id BinomialHeap declines to carry.
Pick PairingHeap over BinomialHeap when you need decrease-key or an O(1) meld (the
graph-algorithm case); pick BinomialHeap over PairingHeap when you never reprioritize
and want a smaller per-node footprint (no reverse map / owner / alias). `decreaseKey`
moves TOWARD the extreme only (decrease for 'min', increase for 'max'); a move away
fails closed. A `decreaseKey` / `remove` on a **sibling** heap's id fails closed.
**FibonacciHeap** is the arc's FINALE: the SAME addressable + mergeable surface as
PairingHeap (decrease-key / remove by arena-wide-unique id, an O(1) meld), reaching
the tightest textbook amortized bounds (O(1)-amortized push/meld/decreaseKey via
cascading cuts + a mark bit, O(log n)-amortized popMin/remove via degree
consolidation). But it is **often SLOWER wall-clock than PairingHeap or BinaryHeap**
on real hardware -- large constant factors, long consolidation/cascade spikes (the
benchmark shows it losing plainly). Pick **FibonacciHeap** only when the ASYMPTOTIC
bound is the point (a teaching reference, or an analysis that needs the O(1)-amortized
decrease-key on paper); pick **PairingHeap** for the same surface at the best
real-world speed. It is shipped for completeness, not because it wins.

When several entries in a heap have the same key, which of them comes out first is not promised and may change
between versions. This holds for all five heaps and for `QuadHeap`.

Ordered-map tiebreak: **SkipList** for a plain ordered map (get / set / successor
/ range) with the flattest surface; **Treap** when you ALSO need `rank(x)` (how
many keys are `< x`), `select(k)` (the k-th smallest), or O(log n) `split` /
`merge`; **Scapegoat** when you need the same order statistics but a DETERMINISTIC
**worst-case** per-lookup bound -- no RNG, no unlucky-tail spike (its `get` is
worst-case O(log n), the price being amortized-O(log n) `set` / `delete` with an
occasional rebuild). Treap vs Scapegoat is the expected-vs-worst-case pair: reach
for Treap when you need `split` / `merge` (Scapegoat has none) or the smoothest
per-op latency; reach for Scapegoat when a single slow lookup is unacceptable and
you can absorb the amortized rebuild on writes. All three are ordered maps; Treap
and Scapegoat add the order-statistic column, SkipList is the leaner plain store.
**SplayTree** is the fourth ordered map and the odd one out: it is SELF-ADJUSTING
(a `get` / `has` SPLAYS the touched key to the root), so it is the pick when your
access is SKEWED / has temporal locality -- hot keys ride near the top and cost
less than log n amortized. Its price: a read RESTRUCTURES (so it fails an in-flight
`rangeIter`, and is not read-only-safe under iteration), it is AMORTIZED not
worst-case (a cold deep access can splay an O(n) chain, disclosed by the witness),
and it is LEAN (no `rank` / `select` / `split` / `merge`). Reach for Scapegoat, not
SplayTree, when a single slow lookup is unacceptable; reach for SplayTree when the
workload is hot-key-skewed and you want the self-optimizing shape.
**SortedArray** is the fifth ordered map and the read-optimized one: it stores keys +
values in two parallel SORTED arrays (contiguous, not pointer-chased), so it is the
pick when READS DOMINATE and writes are rare -- it has the fastest `get` of
the first five ordered maps (a packed lower-bound binary search), O(1) `select` / `keyAt` /
`valueAt` / `min` / `max` (a raw array index), and a contiguous ordered `forEach` (a straight
cache scan), plus `rank` / `successor` / `predecessor` in O(log n). Its price is the write:
`set` / `delete` are **O(n)** (an in-place `copyWithin` tail shift), so a write-heavy
workload should reach for SkipList / Treap / Scapegoat (O(log n) writes) instead.
SortedArray vs the BST ordered maps is the reads-vs-writes pair: reach for SortedArray
when the map is built rarely and queried often (and you want O(1) order statistics +
a contiguous iteration); reach for a BST when inserts and deletes are frequent.

**BPlusTree** is the sixth ordered map. Its `get` / `has` / `set` / `delete` / `rank` /
`select` / `successor` / `predecessor` are all worst-case O(log n), and it is the only
ordered map here whose `get`, `set` and `delete` all are. Pick it when you know the
capacity up front and writes and lookups are mixed or come in random order. Pick
**SplayTree** when keys arrive in rising order or a few keys are hot (after a rising fill
read the walk cost in its section); **Treap** when you need `split` / `merge`;
**SkipList**, **Scapegoat** and **SortedArray** where their sections below say. Filling in
rising key order is the load where SplayTree beats BPlusTree; the measured figures,
marked REPORTED, are in the README section [BPlusTree](./README.md#bplustree).

---

## Picker table

| Need | Member | Bound | Version |
| --- | --- | --- | --- |
| Repeated min / max + insert | BinaryHeap | O(log n) push / pop, O(1) peek | 0.1.0 |
| Prefix sums under updates | Fenwick (BIT) | O(log n) update / prefix | 0.2.0 |
| Associative range query + point update | SegmentTree | O(log n) query / update | 0.3.0 |
| Ordered map / successor / range iterate | SkipList | expected O(log n) | 0.4.0 |
| Ordered map + rank / select / split / merge | Treap | expected O(log n) | 0.5.0 |
| Ordered map + rank / select, WORST-case get (no RNG) | Scapegoat | worst-case O(log n) get, amortized O(log n) set/delete | 0.6.0 |
| BOTH min AND max + insert (a double-ended PQ) | MinMaxHeap | O(1) peekMin/peekMax, O(log n) push/popMin/popMax | 0.7.0 |
| Ordered map with SKEWED / hot-key access (self-adjusting) | SplayTree | amortized O(log n) get/set/delete (a read splays) | 0.8.0 |
| Priority queue you must MELD with another in O(log n) | BinomialHeap | O(1)-amortized push, O(log n) popMin/meld, O(1) peekMin | 0.9.0 |
| Priority queue with DECREASE-KEY / remove by id, and/or O(1) MELD (graph algorithms) | PairingHeap | O(1) push/meld, amortized O(log n) popMin/decreaseKey/remove | 0.10.0 |
| Same addressable + mergeable surface, textbook-optimal bounds ON PAPER (teaching / analysis; slower wall-clock) | FibonacciHeap | O(1)-amortized push/meld/decreaseKey, O(log n)-amortized popMin/remove | 0.11.0 |
| 2D grid RECTANGLE SUMS under point updates (2D prefix sums; SUM only) | Fenwick2D | O(log^2 n) update / prefix / rectSum | 0.12.0 |
| 2D grid RECTANGLE MIN / MAX / GCD / SUM under point updates (a general 2D fold; ~4x the space of a 2D BIT) | SegmentTree2D | O(log^2 n) update / query | 0.13.0 |
| Read-optimized ordered map (reads dominate, writes rare); O(1) select / min / max + contiguous iteration | SortedArray | O(log n) get / rank / successor; O(1) select / keyAt / valueAt / min / max; O(n) set / delete | 0.14.0 |
| Associative range fold where EVERY PAST VERSION stays queryable + branchable (time-travel / undo / audit) | PersistentSegTree | O(log n) query / at / update (update -> a new version, sharing off-path subtrees) | 0.15.0 |
| OFFLINE range-RANK over a FIXED sequence: how many values <= x (or in a value-window) fall in an INDEX range; build once, immutable | MergeSortTree | O(log^2 n) countLE / rangeCount; O(n log n) build + space (disclosed) | 0.16.0 |
| OFFLINE range ORDER STATISTIC over a FIXED sequence: k-th smallest value in an INDEX range (quantile / median), plus access / rank / select + O(log n) rangeCount; build once, immutable | WaveletTree | O(log n) access / rank / select / quantile / rangeCount; O(n log sigma) build + space (disclosed) | 1.1.0 |
| OFFLINE range MINIMUM / MAXIMUM over a FIXED sequence: the INDEX (or value) of the extreme in an INDEX range (RMQ), AND you want a walkable parent/child/depth tree (RMQ = LCA); build once, immutable | CartesianTree | O(log n) rangeMinIndex / rangeMin via an LCA climb; O(1) at / parent / left / right / depth / root; O(n) build + O(n log n) lift + space (disclosed) | 1.2.0 |
| DYNAMIC forests: PATH aggregates (min / max / sum / gcd) under link / cut / evert, dynamic connectivity, dynamic MST / LCA under edits -- the tree SHAPE changes | LinkCutTree | amortized O(log n) link / cut / evert / findRoot / connected / pathAggregate / setValue; O(1) at; fixed vertex set, EDGES flip only (0 B/op) | 1.3.0 |
| DYNAMIC forests: SUBTREE / whole-COMPONENT aggregates (min / max / sum / gcd) + read-only connectivity under link / cut over an UNROOTED forest -- the LinkCutTree sibling (subtree, not path) | EulerTourTree | expected O(log n) link / cut / connected / componentAggregate / componentSize / subtreeAggregate / subtreeSize / hasEdge / setValue; O(1) at; fixed vertex set, NON-mutating reads, EDGES flip only (0 B/op) | 1.5.0 |
| Ordered map with WORST-case reads AND writes, rank / select, capacity known up front | BPlusTree | worst-case O(log n) get / has / set / delete / rank / select / successor / predecessor; O(log n + k) rangeIter; O(1) clear | 1.7.0 |

Per-member "reach for it / avoid it / measure it yourself" sections land with
each member release (BinaryHeap's section is pending; Fenwick's, SegmentTree's,
SkipList's, Treap's, Scapegoat's, MinMaxHeap's, SplayTree's, BinomialHeap's, PairingHeap's, FibonacciHeap's, Fenwick2D's, SegmentTree2D's, SortedArray's, PersistentSegTree's, MergeSortTree's, WaveletTree's, CartesianTree's, LinkCutTree's, EulerTourTree's and BPlusTree's are below).

---

## Measured cost (the benchmark suite)

Numbers, not adjectives. The repo-only suite (`npm run bench` -> tables +
`benchmark/results.json`; `npm run bench:report` -> inline-SVG `report.html`)
measures every member across eight dimensions; D1 is the O(log n) Witness itself
(delegated to `test/witness.mjs`). One run, Apple M4 Pro (arm64), Node v26 --
machine-specific, reproducible from seed `0x9e3779b1`.

**Beyond the gated window.** The gated witness kernels cycle a precomputed target set
(1024 random targets, or for SplayTree a permutation of its n <= 2^17 resident keys), so they
deliberately stay cache-resident. `npm run bench:disclose` is the
ungated companion: a fresh random index on every op, 2^14 up to 1e7, for the
SkipList, Treap, Scapegoat, SplayTree, SortedArray, CartesianTree and WaveletTree
rows (REPORTED, one host, not in `verify`). The `BPlusTree.get` witness lane is
different: it draws each key at random from all n. The table, the rows left out and why,
and the provenance are in the README section
[Beyond the gated window](./README.md#beyond-the-gated-window-disclosed-not-gated).

**Per-level cost (D1 slope, ns/level -- the price of one added level per doubling):**

The default log2(n)-axis ops, cheapest per level first:

| Op | slope ns/level | `R^2` | memory (B/live) | pick it when |
| --- | --- | --- | --- | --- |
| `SortedArray.get` | 1.0 | 0.98 | 16 (exact) | a read-mostly ordered map: the shallowest per-level cost, but insert is an O(n) shift |
| `Fenwick.update` / `.prefix` | 2.8 / 0.9 | 0.97 - 0.98 | 8 (exact) | the cheapest per-level cost + the tightest memory; sum-only prefix/range |
| `CartesianTree.rangeMinIndex` | 2.9 | 0.99 | 8 (source) + n log n lift | offline range MIN / MAX (RMQ) over a fixed sequence + a walkable tree (RMQ = LCA); build-once immutable |
| `SegmentTree.update` | 3.1 | 0.99 | 16 (exact) | any associative fold (min/max/sum/gcd), point update |
| `BPlusTree.get` | 3.48 | 0.968 | 37.7 | a known capacity and worst-case reads and writes; do not compare this slope with the other ordered maps' rows (note below) |
| `Scapegoat.get` | 3.8 | 0.99 | 40 | worst-case (not expected) O(log n) reads + rank / select; rebuilds amortize inserts |
| `Treap.get` | 4.0 | 0.99 | 36 | an ordered map WITH rank / select / split / merge -- lower per-level cost + leaner store than SkipList |
| `SegmentTree.query` | 7.0 | 0.998 | 16 (exact) | as above -- a range fold is ~2 nodes/level, so its slope is higher than update's |
| `SkipList.get` | 8.0 | 0.988 | 88 | an ordered map: successor / predecessor / range |
| `BinaryHeap.pop` | 8.4 | 0.996 | 16 | repeated extremum + addressable reprioritize |
| `QuadHeap.pop` | 9.2 | 0.994 | 16 | BinaryHeap's 4-ary preset: the same queue, half the levels |
| `MinMaxHeap.popMin` | 10.3 | 0.99 | 12 | a double-ended priority queue (both extremes), the leanest heap store |
| `SkipList.set` | 12.1 | 0.985 | 88 | as above -- insert is a double descent + a random-height splice |
| `LinkCutTree.pathAggregate` | ~56 | 0.99 | ~33 (8 flat columns / vertex) | dynamic forests: PATH folds under link / cut / evert, dynamic connectivity / MST -- amortized, MAX single-op disclosed |
| `EulerTourTree.subtreeAggregate` | ~92 | 0.98-0.99 | ~188 (node columns + arc table / vertex) | dynamic forests: SUBTREE / COMPONENT folds + read-only connectivity under link / cut -- expected, NON-mutating reads, MAX single link / cut disclosed |
| `WaveletTree.quantile` | 15.2 | 0.97 | n log sigma bits | offline range ORDER STATISTIC (k-th smallest in an index range) + access / rank / select + O(log n) rangeCount; build-once immutable |
| `PairingHeap.popMin` | 21.4 | 0.99 | 36 | an addressable mergeable PQ with O(1) meld + decreaseKey (Dijkstra / Prim) |
| `SplayTree.get` | 27.3 | 0.98 | 28 | skewed / temporally-local access -- hot keys ride near the root (amortized) |
| `PersistentSegTree.query` | 38.9 | 0.97 | 32 | immutable version history -- query any past version in O(log n) |
| `BinomialHeap.popMin` | 44.8 | 0.98 | 25 | a lean mergeable PQ (O(log n) meld), no decrease-key |
| `FibonacciHeap.popMin` | 45.3 | 0.98 | 42 | the textbook-optimal amortized bounds; slower wall-clock than PairingHeap |

The `BPlusTree.get` row is from a later run (2026-12-31, Apple M4 Pro, Node v26.8.2,
load1 2.05 at the start, baseline 1.34). Its slope is not comparable with the rows of the
other ordered maps: its lane uses sizes 2^4 to 2^16 and draws each key at random from all
n; theirs use other sizes and a fixed set of targets, and box their running sum at the
larger sizes. Its memory figure is at capacity 65,536. No `bench` run of BPlusTree exists.

On the **O(log^2 n) squared-log axis** the slope is ns per `(log2 n)^2` unit (not
per level), so these do not sort into the ladder above: `Fenwick2D.update` 3.5 /
`.rectSum` 4.8 (`R^2` ~ 0.99, 8.1 B/live) for 2D rectangle SUM under point updates;
`SegmentTree2D.update` 6.4 / `.query` 5.8 (`R^2` ~ 0.997 / 0.9999, 32 B/live) for 2D
rectangle min / max / gcd; `MergeSortTree.countLE` 6.8 (`R^2` ~ 0.97, 136 B/live) for
offline range-rank (count-<=-x-in-[l,r]) queries.

Read it as a ladder: the index-addressed array members (Fenwick, SegmentTree,
SortedArray) are the cheapest per level AND the tightest in memory; the
comparison-ordered members (Treap, SkipList) cost more per level and, for
SkipList, carry the `ceil(log2 cap)+1` link-column tower (88 B/live) that BUYS the
ordered queries; the pointer-chasing mergeable heaps (PairingHeap, BinomialHeap,
FibonacciHeap) sit at the steep end -- the largest constant factors, the price of
meld / decrease-key.

**The order tax (SkipList vs a native Map).** If you only need `get` / `set` by
exact key and NEVER `successor` / `predecessor` / `rangeIter`, a native `Map` is
O(1) (`~27 ns/op`, flatter than any log line) -- reach for it. The moment you need
even one ordered query, Map cannot answer it at all; SkipList's log factor is the
honest price of order. Every gated op-row is **0 B/op** (D6, and the precise
`node --expose-gc test/torture.mjs` proof). SkipList is EXPECTED O(log n): the
witness discloses a MAX single insert (`~18-130 us`, an unlucky tall tower) a mean
would hide -- if a bounded worst-case per op matters more than the average, prefer
the array-embedded members whose bound is worst-case, not expected.

---

## Fenwick (BIT) -- prefix sums that stay correct under point updates

**Reach for it when** you need a running total / prefix sum over an array whose
elements KEEP CHANGING, and you cannot afford an O(n) re-sum per query or an O(n)
rebuild per update. Fenwick makes BOTH the point-update and the prefix-query
O(log n) over one flat `Float64Array`. Canonical uses: cumulative frequency
tables, a sliding "sum of the first k" under edits, order-statistics-by-count
(how many elements <= x), rolling weighted totals, any "prefix that must stay
live" workload. `rangeSum(lo, hi)` (inclusive both ends) and `at(i)` fall out of
the same walk for free.

**Avoid it when:**

- Your array is STATIC (no updates after load). A plain prefix-sum array gives
  O(1) queries -- Fenwick's O(log n) query buys you nothing if nothing changes.
- You need a NON-invertible fold over ranges (min / max / gcd), not a sum.
  Fenwick's `rangeSum` works because subtraction inverts addition; min has no
  inverse. Reach for **SegmentTree** (v0.3.0) instead.
- Your keys are arbitrary values, not dense integer indices in `[0, length)`.
  Fenwick is indexed by position, not keyed; use an ordered map (**SkipList**,
  v0.4.0) for key-addressed structure.
- You need exact integer sums beyond 2^53. Values are IEEE-754 doubles, so very
  large integer corpora lose the last ULP -- the step count is exact, the last
  bit of the sum is not.

**Measure it yourself:** `npm run witness` fits `update` and `prefix` against
`nsPerOp = intercept + slope*log2(n)`. Both must clear the shared R^2 floor
(0.958) and sit inside their own slope bands (`update [1.84, 4.30]`,
`prefix [0.53, 1.23]` ns/level (re-centered 1.4.0) -- lower than BinaryHeap's pop because a single
`i & -i` touch per level is cheaper than a sift; see
[`decisions/0004-witness-band.md`](./decisions/0004-witness-band.md)). Both O(n)
foils -- a prefix-array rebuild per update, a naive re-sum per query -- must MISS
the floor (they fit at R^2 ~ 0.76). If your workload's fit leaves the line, your
`n` is outside the honest steady band or your access pattern is memory-bound.

---

## SegmentTree -- any associative fold over a range, under point updates

**Reach for it when** you need a range query that is NOT a plain sum -- a range
MIN, range MAX, or range GCD -- over an array whose elements keep changing, and
you cannot afford an O(n) scan per query. SegmentTree folds any associative +
commutative operation (min / max / sum / gcd) over `[lo, hi]` INCLUSIVE in
O(log n), with point `update` also O(log n) and `at` O(1). Canonical uses:
sliding-window minima under edits, "cheapest / hottest in this range right now",
range-GCD queries, or a range-SUM when you also want the SAME structure to serve
a min/max query. The fold is fixed at construction, so pick the kind up front.

**Avoid it when:**

- You only ever need a range SUM (no min / max / gcd). **Fenwick** (v0.2.0) is
  leaner: one `n`-wide array vs SegmentTree's `2n`, and its `i & -i` walk is a
  hair cheaper per level. Reach for SegmentTree when the fold is non-invertible
  (min / max / gcd) or when one structure must serve several range folds.
- Your array is STATIC (no updates after load). For a static range-min / max, a
  sparse table gives O(1) queries -- see `@zakkster/lite-o1`'s `SparseTable`.
  SegmentTree's O(log n) query buys you nothing if nothing changes.
- You need a NON-commutative fold (matrix product, string concat, non-abelian
  monoid). The iterative `2n` layout mixes left- and right-boundary contributions
  into one accumulator, so it is correct ONLY for commutative folds; a
  non-commutative fold needs a pow2 layout with separate ordered accumulators
  (see [`decisions/0005-segtree.md`](./decisions/0005-segtree.md)).
- You need RANGE updates (add x to every element in `[lo, hi]`). v0.3.0 is
  point-update only; lazy propagation is deferred (D-05).

**Measure it yourself:** `npm run witness` fits `update` and `query` against
`nsPerOp = intercept + slope*log2(n)`. Both must clear the shared R^2 floor
(0.958) and sit inside their own slope bands (`update [0.43, 1.00]`,
`query [4.30, 10.04]` ns/level -- query is steeper because it folds ~2 nodes per
level where update writes one; see
[`decisions/0005-segtree.md`](./decisions/0005-segtree.md) and the re-centers in
[`decisions/0004-witness-band.md`](./decisions/0004-witness-band.md)). The gated
sweep is EXACT powers of two in `[2^10, 2^16]` for query and the wider
`[2^4, 2^16]` for update (its ~0.7 ns/level climb needs the extra span to clear
the floor): a segment-tree op touches a node per level
spread across the `2n` array, so above ~2^16 the tree leaves the steady cache
band, and exact powers keep the range decomposition a regular node count. Both
O(n) foils -- a whole-tree rebuild per update, a scan-fold per query -- must MISS
the floor. If your workload's fit leaves the line, your `n` is above the steady
cache band or your access pattern is memory-bound.

---

## SkipList -- an ordered map with successor / predecessor / range iteration

**Reach for it when** you need a KEY-ADDRESSED ordered collection: get / set /
delete by an arbitrary numeric key, PLUS ordered queries the array-embedded members
cannot give -- `successor(k)` (next key up), `predecessor(k)` (next key down), and
`rangeIter(lo, hi)` (every key in a window, in order). Canonical uses: a sorted
index that keeps changing, "the next event at or after time t", nearest-key lookups,
an ordered set / map where you also iterate in order. Keys are arbitrary finite
numbers (not dense indices), which is exactly what Fenwick / SegmentTree cannot do
-- they are indexed by position in `[0, length)`. Deterministic from an
instance-local seed, so a fixed seed replays an identical structure.

**Avoid it when:**

- You only need MIN / MAX with insert (a priority queue), not key-addressed lookup
  or ordered iteration. **BinaryHeap** (v0.1.0) is leaner and worst-case O(log n);
  a skip list is expected O(log n) and carries per-node link columns it does not
  need.
- Your keys are dense integer INDICES in `[0, length)` and you want prefix sums or
  range folds. Use **Fenwick** (v0.2.0) or **SegmentTree** (v0.3.0) -- indexed, flat,
  worst-case O(log n), no pointer columns.
- You need a WORST-CASE bound. A skip list is EXPECTED O(log n): an unlucky seed can
  build a tall thin tower and spike a single op (the witness prints that MAX single
  insert). If a hard worst-case matters, use **BPlusTree** (v1.7.0, worst-case
  O(log n) `get` / `set` / `delete`) instead.
- Your keys are bounded small integers and you want O(1). That is `@zakkster/lite-o1`
  territory (SparseSet / a bucketed structure), not an O(log n) ordered map. For integer ids in a known range
  that you read by order, see "Recipe: integer ids in a known range" below.

**Measure it yourself:** `npm run witness` fits `get` and `set` against
`nsPerOp = intercept + slope*log2(n)`. Both must clear the shared R^2 floor (0.958)
and sit inside their own slope bands (`get [5.27, 12.30]`, `set [8.36, 19.50]`
ns/level -- steeper than the array members because a skip list chases a random slot
INDEX per level, not an arithmetic one; see
[`decisions/0006-skiplist.md`](./decisions/0006-skiplist.md)). The two ops are gated
over DIFFERENT sweeps -- `get` (a clean search) over `[2^11, 2^17]` for dynamic
range; `set` (a heavier insert+delete churn with a random-height splice) over the
cache-resident `[2^9, 2^14]` so the fit sees the structural level count, not DRAM
latency. Both O(n) foils -- a linear scan per search, a sorted-array insert per write
-- must MISS the floor. The witness ALSO prints the MAX single insert (the unlucky-
tower tail): if your workload cares about the tail, not the mean, read that bar.
The SkipList `get` / `set` sweeps are cache-resident on purpose; the disclosure
(`npm run bench:disclose`, see Measured cost) shows what a uniformly random access
costs beyond them.

---

## Treap -- an ordered map with order statistics + set surgery

**Reach for it when** you need everything SkipList offers (key-addressed get / set /
delete, `successor` / `predecessor` / `rangeIter`) PLUS one of the augmented queries a
plain ordered map cannot answer: `rank(x)` (how many stored keys are strictly `< x` --
the position of a key), `select(k)` (the k-th smallest key -- the inverse of rank), or
O(log n) `split(key)` / `Treap.merge(a, b)` (cut an ordered set in two at a key, or
splice two disjoint ranges back together). Canonical uses: a live leaderboard (rank /
select), an order-statistic index, percentile queries over a changing set, "the item
at position k in sorted order", or an ordered set you repeatedly partition and rejoin.
Keys are arbitrary finite numbers. Deterministic from an instance-local seed.

**Avoid it when:**

- You need a plain ordered map and will NEVER call rank / select / split / merge.
  **SkipList** (v0.4.0) is the same expected-O(log n) ordered map without the subtree-
  size column -- though note Treap's per-level cost is actually lower and its store is
  leaner (16 B/live vs 88), so "avoid" here is really "either works; SkipList if you
  want the narrower surface."
- You only need MIN / MAX with insert. **BinaryHeap** (v0.1.0) is leaner and worst-case
  O(log n); a treap carries child + priority + size columns a heap does not need.
- Your keys are dense integer INDICES and you want prefix sums or range folds. Use
  **Fenwick** (v0.2.0) or **SegmentTree** (v0.3.0) -- indexed, flat, worst-case O(log n).
- You need a WORST-CASE bound. A treap is EXPECTED O(log n): an unlucky priority draw
  can build a tall thin tree and spike a single op (the rotation chain -- the witness
  prints that MAX single insert). set / delete / split / merge recurse to the tree
  height (O(n) worst-case), though the instance-local priority PRNG makes that
  unreachable via caller-chosen keys. If a hard worst-case matters on reads and
  writes and you do not need `split` / `merge`, **BPlusTree** (v1.7.0) is the fit.
- You want `split` / `merge` to return INDEPENDENT copies. They rewire in place and
  SHARE the source arena (consuming their inputs) -- that is what keeps them O(log n).

**Measure it yourself:** `npm run witness` fits `get` against
`nsPerOp = intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and
sit inside its own band (`get [2.55, 5.95]` ns/level -- LOWER than SkipList's because a
BST descent touches one node per level, not a tower of links; see
[`decisions/0007-treap.md`](./decisions/0007-treap.md)), over the `[2^11, 2^17]` sweep.
The O(n) linear-scan foil must MISS the floor. The witness ALSO prints the MAX single
insert (the unlucky-priority rotation-chain tail): if your workload cares about the
tail, not the mean, read that bar. `node --expose-gc test/torture.mjs` proves every hot
op (get / set / delete / rank / select / successor / forEach (one callback, whole numbers) / rangeIter) at 0 B/op.

---

## Scapegoat -- a deterministic ordered map with order statistics, worst-case get

**Reach for it when** you need everything Treap's ordered-map + order-statistic surface
offers (get / set / delete, `successor` / `predecessor` / `rangeIter`, `rank(x)`,
`select(k)`) BUT a single slow lookup is unacceptable: Scapegoat is DETERMINISTIC, so
`get` / `rank` / `select` are WORST-CASE O(log n) (a hard height bound
`<= log_{1/alpha}(n) + 1`), never merely expected -- there is no RNG and therefore no
unlucky-tail spike on reads. It is the honest PAIR to Treap: the reads are worst-case,
the price being AMORTIZED O(log n) `set` / `delete` (an occasional subtree rebuild
absorbs the imbalance in bulk). Canonical uses: a read-latency-sensitive
order-statistic index / leaderboard where a tail-spike on a query would breach an SLA,
a percentile query over a changing set with predictable lookup cost, any ordered map
where you want a reproducible shape from the insert order (no seed, no RNG). Keys are
arbitrary finite numbers; `alpha` (default `2/3`) trades rebuild frequency against
height -- closer to `0.55` = tighter height, more rebuilds; closer to `0.75` = looser
height, fewer rebuilds.

**Avoid it when:**

- You need `split` / `merge`. Scapegoat has NEITHER (no priority heap to merge by; an
  honest deterministic split/merge would be O(n) rebuilds) -- reach for **Treap**
  (v0.5.0), which carries the arena-sharing set surgery for the family.
- Your WRITES are latency-sensitive at the tail. Scapegoat's `set` / `delete` are
  AMORTIZED: most are a plain descent, but an occasional one triggers a subtree (or, on
  delete, whole-tree) rebuild -- a real spike, disclosed by the amortized-trace witness.
  If you need smooth per-write latency AND can tolerate an expected (not worst-case)
  read, **Treap** (v0.5.0) is the fit; if you need worst-case writes too, use
  **BPlusTree** (v1.7.0; its capacity is fixed, and it has no `split` / `merge`).
- You need a plain ordered map and never call rank / select. **SkipList** (v0.4.0) is
  the leaner store.
- You only need MIN / MAX with insert (**BinaryHeap**), or your keys are dense integer
  indices for prefix sums / range folds (**Fenwick** / **SegmentTree**).

**Measure it yourself:** `npm run witness` fits `get` against
`nsPerOp = intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and
sit inside its own band (`get [2.41, 5.63]` ns/level -- a touch LOWER than Treap's
because a scapegoat is more balanced than a random treap; see
[`decisions/0008-scapegoat.md`](./decisions/0008-scapegoat.md)), over the `[2^11, 2^17]`
sweep. The O(n) linear-scan foil must MISS the floor. Because `get` is worst-case there
is no expected-op MAX-single-op bar; instead the witness runs the AMORTIZED-TRACE
assertion -- the cumulative ascending-insert (rebuild-heavy) cost/op must track a LOG
curve (last/first ratio `< 4x` over `[2^11, 2^17]`), proving the rebuilds amortize away.
`node --expose-gc test/torture.mjs` proves every hot op -- INCLUDING a rebuild-heavy
ascending-insert lane -- at 0 B/op (the rebuild reuses preallocated scratch, never a
fresh array).

---

## MinMaxHeap -- a double-ended priority queue (both extremes from one heap)

**Reach for it when** you need BOTH the smallest AND the largest element, repeatedly, with
insert -- a double-ended priority queue (DEPQ). MinMaxHeap serves both ends from ONE
array-embedded binary heap whose levels alternate min / max: `peekMin` / `peekMax` /
`peekMinKey` / `peekMaxKey` are O(1), and `push` / `popMin` / `popMax` are all WORST-case
O(log n). Canonical uses: a bounded "keep the k best AND drop the worst" buffer, a
sliding min-and-max window, a median-ish / trimming structure that evicts from both ends,
any priority workload that pops from the top AND the bottom. It is the id+key idiom
BinaryHeap uses (an opaque Uint32 payload + a finite-number key), so it stores a payload
per entry without object nodes.

**Avoid it when:**

- You only ever need ONE extreme (min OR max). **BinaryHeap** (v0.1.0) is the leaner
  single-ended heap -- and it is ALSO the one to reach for when you need addressable
  `changeKey` / `remove` by entity id: MinMaxHeap is deliberately NON-addressable (no
  reverse map), so it has no `changeKey` / `remove`, and its id is an opaque, NON-unique
  payload (duplicates allowed).
- You need to reprioritize or remove an arbitrary element. MinMaxHeap cannot (no `_pos`
  map) -- use **BinaryHeap** for the addressable priority queue.
- Your priorities are small bounded integers -> `@zakkster/lite-o1` `BucketQueue` (O(1)),
  not a comparator heap's O(log n).

**Measure it yourself:** `npm run witness` fits `popMin` (the full-height level-aware
trickle-down) against `nsPerOp = intercept + slope*log2(n)`; it must clear the shared R^2
floor (0.958) and sit inside its own band (`popMin [6.18, 14.42]` ns/level -- a touch
ABOVE BinaryHeap.pop's because a min-max trickle-down compares against up to six
descendants per level; see [`decisions/0009-minmaxheap.md`](./decisions/0009-minmaxheap.md)),
over the `[1e4, 1e6]` sweep. The O(n) linear min-scan-and-splice foil must MISS the floor.
push / popMin / popMax are ALL worst-case O(log n), so there is no expected-op
MAX-single-op bar. `node --expose-gc test/torture.mjs` proves the popMin / popMax / mixed
push+popMin+popMax churn and the peek reads at 0 B/op (hole-punching sifts, only local
scalar temporaries).

---

## SplayTree -- a self-adjusting ordered map (hot keys ride near the root)

**Reach for it when** your ordered-map access is SKEWED -- a hot working set, temporal
locality, a Zipf-ish key distribution. A splay tree moves every touched key to the root
(an iterative top-down splay), so recently / frequently used keys stay shallow and cost
LESS than log n amortized. Canonical uses: an LRU-ish index whose recent keys dominate,
a parser / interpreter symbol table where a few identifiers are hot, any ordered store
where 90% of the lookups hit 10% of the keys. It is DETERMINISTIC (no RNG, no seed) and
the LEANEST ordered map to build: four flat columns over the shared free-list, no balance
metadata at all.

**Avoid it when:**

- A single slow lookup is unacceptable. SplayTree is AMORTIZED, not worst-case: a cold,
  deep access can splay an O(n) chain (the witness DISCLOSES the max single get). For a
  hard per-lookup bound use **Scapegoat** (worst-case O(log n) get, no RNG) or
  **BPlusTree** (worst-case O(log n) reads and writes).
- Your access is UNIFORM / random with no locality. There is no hot set to cache, so you
  pay the splay's restructuring cost (rotations every read) for no benefit -- a plain
  ordered map (**SkipList**) or a read-cheap balanced BST (**Scapegoat**) is leaner.
- You need order statistics (`rank` / `select`) or set surgery (`split` / `merge`).
  SplayTree is LEAN and has NONE -- use **Treap** or **Scapegoat**.
- You iterate while reading. A `get` / `has` SPLAYS (restructures + bumps the version),
  so a read taken inside a `rangeIter` fails closed. Reads are not iteration-safe here;
  finish the walk first (or use a read-only member).
- You do a FULL `forEach` / `[Symbol.iterator]` / `rangeIter` walk and the keys were last
  touched in key order. The walks do not splay and RE-DESCEND by key each step
  (`O(n * depth)`). After filling in rising or falling key order the tree is a chain, and a
  full walk visits about n/2 nodes per key (`O(n^2)` in all). Accesses in key order (`get`
  rising or falling, `successor` rising) build the full chain again, also in a tree that
  was filled at random. One access does not make the chain shallow. Accesses in mixed order
  do: counted for n = 1,024 to 65,536, after n/10 random gets a walk visits about 13 to 22 nodes
  per key. So the ORDER of the accesses matters, not whether there were any. If you walk
  everything after rising writes or reads, use **SkipList** / **Treap** / **Scapegoat**, or
  **BPlusTree** (its walk follows linked leaves).

**Measure it yourself:** `npm run witness` fits `get` over a UNIFORM-RANDOM working set of
size n (so the amortized line shows -- a skewed pattern would flatten it, which is the
member's WHOLE POINT but not what a straight-log witness measures) against `nsPerOp =
intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and sit inside its
own band (`get [16.39, 38.24]` ns/level -- well ABOVE the read-only BST members because a
splay REWRITES links on every read; see [`decisions/0010-splaytree.md`](./decisions/0010-splaytree.md)),
over the `[2^12, 2^17]` sweep. The O(n) linear-scan foil must MISS the floor. Because it is
amortized, the witness also prints the MAX single get (a cold deep splay) as a disclosure,
never gated. `node --expose-gc test/torture.mjs` proves get (splays!) / working-set get /
set / delete+re-set / successor /
forEach (one callback, whole numbers) / rangeIter at 0 B/op (the top-down splay uses the
slot-0 header + two scalar hands; rotations rewrite existing slot links only).

---

## BinomialHeap -- a mergeable priority queue (meld two heaps in O(log n))

**Reach for it when** you need a priority queue that you must **MELD** with another one --
fuse two queues into a single ordered heap in O(log n), the op a plain array-embedded heap
(BinaryHeap / MinMaxHeap) cannot do without an O(n) rebuild. Canonical uses: merging
per-worker or per-partition priority queues into a global one; a Dijkstra / Prim frontier
assembled from sub-frontiers; any "combine these two work queues" step on a hot path. `push`
is O(1) amortized, `popMin` is O(log n), `peekMin` / `peekMinKey` are O(1). `kind` ('min' |
'max') is frozen at construction. To meld, both heaps must share ONE arena
(`BinomialHeap.arena(capacity, kind, count)`); a standalone `new BinomialHeap(...)` owns its
own arena and can only meld with siblings from the same `arena(...)` call.

**Avoid it when:**

- You never meld. A single array-embedded heap is faster per op (a flat `Float64Array` beats
  a pointer-chased forest, and the witness slope shows it: ~45 ns/level vs BinaryHeap's ~9).
  Use **BinaryHeap** (one extreme, addressable) or **MinMaxHeap** (both extremes) instead.
- You need to reprioritize or remove an arbitrary element. BinomialHeap is LEAN +
  non-addressable: the id is an opaque, non-unique payload (no reverse map), so there is no
  `decreaseKey` / `remove` / `changeKey`. For addressable reprioritize/remove use **BinaryHeap**.
- You need order statistics (`rank` / `select`) or an ordered scan (`successor` / range). A
  heap answers only the extreme -- use **Treap** / **Scapegoat** (order statistics) or
  **SkipList** (ordered scan).
- You reuse a melded-away heap. `a.meld(b)` CONSUMES `b`: it becomes empty and DEAD, and every
  later op on `b` throws (fail-closed, so a stale reference can never silently corrupt `a`).

**Measure it yourself:** `npm run witness` fits `popMin` (unlink the extreme root, reverse its
child list, union back, rescan the roots -- the mergeable heap's tallest honest walk) against
`nsPerOp = intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and sit
inside its own band (`popMin [26.89, 62.75]` ns/level -- well ABOVE the array-embedded heaps
because a binomial popMin chases scattered forest slots; see
[`decisions/0011-binomialheap.md`](./decisions/0011-binomialheap.md)), over the cache-resident
`[2^11, 2^17]` sweep. The O(n) linear min-scan-and-splice foil must MISS the floor. WORST-case
member (push / popMin / meld all worst-case), so NO max-single-op line. `node --expose-gc
test/torture.mjs` proves push / popMin / meld / arena-churn /
forEach (one callback, whole numbers) at 0 B/op, and asserts
conservation ACROSS MELD -- nodes move between root lists but never between pools.

---

## PairingHeap -- an ADDRESSABLE mergeable priority queue (decrease-key + O(1) meld)

**Reach for it when** you need a priority queue that supports **`decreaseKey` / `remove` by
id** AND/OR an **O(1) `meld`** -- the classic graph-algorithm heap. Canonical use: a
**Dijkstra / Prim relaxation loop**, where each edge relaxation decreases a frontier node's
key by its node id, and sub-frontiers are melded in O(1). `push` / `peekMin` / `peekMinKey` /
`meld` are O(1); `popMin` / `decreaseKey` / `remove` are amortized O(log n). ids are UNIQUE
ARENA-WIDE (integers in `[0, capacity)`); the reverse map is shared across every heap in the
arena, so `decreaseKey(id)` / `remove(id)` / `has(id)` / `keyOf(id)` are addressable by id.
`decreaseKey` moves TOWARD the extreme (decrease for 'min', increase for 'max'). `kind` is
frozen at construction. To meld, both heaps must share ONE arena
(`PairingHeap.arena(capacity, kind, count)`); a standalone `new PairingHeap(...)` owns its own
arena.

**Avoid it when:**

- You never decrease-key / remove by id AND never meld. A single array-embedded heap is faster
  per op (the witness slope shows it: ~22 ns/level vs BinaryHeap's ~9). Use **BinaryHeap** or
  **MinMaxHeap**.
- You meld but never reprioritize, and want a smaller per-node footprint. **BinomialHeap** has
  no reverse map / owner / alias columns; pick it when the addressable surface is dead weight
  (its meld is O(log n), PairingHeap's is O(1), so the trade is footprint vs meld cost).
- You need an unrestricted `changeKey` (either direction) or a private (non-arena) id space per
  heap. PairingHeap's `decreaseKey` moves TOWARD the extreme only, and its ids are unique
  arena-wide; for an either-direction `changeKey` over a per-instance id space use **BinaryHeap**.
- You need order statistics (`rank` / `select`) or an ordered scan (`successor` / range). A heap
  answers only the extreme -- use **Treap** / **Scapegoat** or **SkipList**.
- You reuse a melded-away heap, or touch a sibling heap's id. `a.meld(b)` CONSUMES `b` (empty,
  dead -- every later op throws); `decreaseKey` / `remove` on an id owned by a live sibling heap
  fails closed (an O(1) owner-tag check), never a silent cross-heap cut.

**Measure it yourself:** `npm run witness` fits `popMin` (unlink the root, TWO-PASS combine its
child list -- the pairing heap's tallest honest walk) against `nsPerOp = intercept +
slope*log2(n)`; it must clear the shared R^2 floor (0.958) and sit inside its own band
(`popMin [13.08, 30.52]` ns/level -- BETWEEN the array-embedded heaps and BinomialHeap, a single
multi-way tree not a forest; 15-sample median 21.799; see
[`decisions/0012-pairingheap.md`](./decisions/0012-pairingheap.md)), over the cache-resident
`[2^11, 2^17]` sweep. The O(n) linear min-scan-and-splice foil must MISS the floor. AMORTIZED
member: a single pop can fold a long child list, so the witness prints the MAX single popMin as a
disclosure, never gated. `node --expose-gc test/torture.mjs` proves push / popMin / decreaseKey /
remove / meld / arena-churn /
forEach (one callback, whole numbers) at 0 B/op (the two-pass combine is pointer-free, no temp
array), and asserts conservation ACROSS MELD and across the addressable decreaseKey / remove paths
-- nodes move between root lists but never between pools.

---

## FibonacciHeap -- the textbook-optimal ADDRESSABLE mergeable priority queue (the arc's finale)

**Reach for it when** the ASYMPTOTIC bound is the point: a teaching reference, or an analysis that
needs the O(1)-amortized `decreaseKey` on paper. FibonacciHeap (Fredman & Tarjan 1984) has the SAME
addressable + mergeable surface as PairingHeap -- `decreaseKey` / `remove` / `has` / `keyOf` by an
arena-wide-unique id, an O(1) `meld` -- and reaches the tightest textbook amortized bounds:
`push` / `meld` / `decreaseKey` O(1) amortized (a cascading cut governed by a per-node mark bit),
`popMin` / `remove` O(log n) amortized (a degree consolidation). ids are UNIQUE ARENA-WIDE; the
reverse map is shared across every heap in the arena; `decreaseKey` moves TOWARD the extreme;
`kind` is frozen at construction. To meld, both heaps must share ONE arena
(`FibonacciHeap.arena(capacity, kind, count)`); a standalone `new FibonacciHeap(...)` owns its own arena.

**The honest headline:** FibonacciHeap is textbook-optimal in ASYMPTOTICS but **often SLOWER
wall-clock than PairingHeap or BinaryHeap** on real hardware -- large constant factors, and long
consolidation / cascade spikes. The benchmark shows it losing plainly; it is shipped for
completeness and teaching, NOT because it wins. In practice, **PairingHeap is the one to reach for**
for the same addressable mergeable surface at the best real-world speed.

**Avoid it when:**

- You want the fastest addressable mergeable heap. Use **PairingHeap** -- same surface, a lean
  two-pass combine instead of a lazy-forest consolidation, and it usually wins wall-clock.
- You never decrease-key / remove by id AND never meld. Use **BinaryHeap** or **MinMaxHeap** (a flat
  array beats a pointer-chased forest by a wide margin).
- You meld but never reprioritize, and want a smaller per-node footprint. Use **BinomialHeap** (no
  reverse map / owner / alias / mark / degree columns).
- You need order statistics (`rank` / `select`) or an ordered scan. A heap answers only the extreme
  -- use **Treap** / **Scapegoat** or **SkipList**.
- You reuse a melded-away heap, or touch a sibling heap's id. `a.meld(b)` CONSUMES `b` (empty, dead
  -- every later op throws); `decreaseKey` / `remove` on a live sibling's id fails closed.

**Measure it yourself:** `npm run witness` fits `popMin` (splice the min root's children into the
root list, then CONSOLIDATE by degree -- the Fibonacci heap's tallest honest walk) against `nsPerOp
= intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and sit inside its own band
(`popMin [27.18, 63.41]` ns/level -- the FAMILY's STEEPEST per-level slope, a lazy forest
consolidated on demand; 15-sample median 45.296; see
[`decisions/0013-fibonacciheap.md`](./decisions/0013-fibonacciheap.md)), over the cache-resident
`[2^11, 2^17]` sweep. Because the full-drain average has genuine run-to-run SHAPE variance, this lane
gates on the MEDIAN of 7 independent sweep-fits (a single fit is flaky ~0.981-0.988 and can dip below
the floor across meta-runs) -- measurement-quality only, the frozen floor + band are untouched.
AMORTIZED member: a single popMin can do an O(n) consolidation and a single decreaseKey an O(n)
cascade, so the witness prints BOTH the MAX single popMin AND the MAX single decreaseKey as
disclosures, never gated. `node --expose-gc test/torture.mjs` proves push / popMin / decreaseKey /
remove / meld / arena-churn /
forEach (one callback, whole numbers) at 0 B/op (the cascade is iterative, no recursion; the degree
bucket is preallocated and cleared per call, never reallocated), and asserts conservation ACROSS MELD
and across the addressable decreaseKey / remove paths -- nodes move between root lists but never
between pools.

---

## Fenwick2D -- 2D rectangle sums that stay correct under point updates

**Reach for it when** you have a mutable 2D grid of counts / weights and need axis-aligned
RECTANGLE totals under point updates: heatmaps, 2D prefix analytics, an integral image that keeps
changing, a scoreboard over a coordinate plane. Fenwick2D lifts the 1D Fenwick's lowest-set-bit walk
to a rectangle: `update(r, c, delta)` and `prefix(r, c)` (the 2D prefix `[0..r] x [0..c]`) are both
O(log^2 n) = O(log rows * log cols), and `rectSum(r1, c1, r2, c2)` answers any axis-aligned rectangle
in O(log^2 n) via 2D inclusion-exclusion. Dims are frozen at construction; the whole grid is ONE flat
`Float64Array((rows+1)*(cols+1))`, zero allocation per op. Bulk-load a dense matrix with the O(rows*cols)
`Fenwick2D.build(matrix)`.

**Avoid it when:**

- You need 2D range **min / max / gcd** (not sum). Fenwick2D is SUM-ONLY -- `rectSum` works only
  because subtraction inverts addition, and min / max / gcd have no inverse. Those need a future 2D
  SegmentTree; do NOT try to fake them on a BIT.
- Your data is 1D. Use the 1D **Fenwick** (a rectangle collapses to a segment; the 2D machinery is
  wasted overhead).
- You key by value, not grid position, or you need `rank` / `select` / `changeKey`. Fenwick2D is
  index-addressed (by `(r, c)`), not keyed -- use an ordered map (**Treap** / **Scapegoat** /
  **SkipList**).
- The grid never changes. If updates never happen, a plain precomputed 2D prefix-sum array answers
  each query in O(1) -- Fenwick2D's O(log^2 n) query buys you nothing when nothing updates.

**Measure it yourself:** `npm run witness` fits BOTH `update` and `rectSum` against the family's FIRST
SQUARED-log axis, `nsPerOp = intercept + slope*(log2 n)^2` (its ops are O(log^2 n), not O(log n)); each
must clear the shared R^2 floor (0.958) and sit inside its own band (`update [2.13, 4.96]`, `rectSum
[2.90, 6.77]` ns per (log2 n)^2 unit; see [`decisions/0014-fenwick2d.md`](./decisions/0014-fenwick2d.md)),
over exact power-of-two square sides `[2^5, 2^11]`, while each O(n^2)-per-op dense-rescan foil leaves
the line. WORST-case member: every op is worst-case O(log^2 n), so there is no MAX-single-op line.
`node --expose-gc test/torture.mjs` proves update / prefix / rectSum / at / set at 0 B/op.

---

## SegmentTree2D -- the general 2D rectangle fold (min / max / sum / gcd) under point updates

**Reach for it when** you need an axis-aligned RECTANGLE query that is NOT a plain sum -- a rectangle
MIN, MAX, or GCD -- over a mutable 2D grid, and you cannot afford an O(rows*cols) scan per query.
SegmentTree2D is the 2D generalization of the 1D SegmentTree: a tree OF trees (an outer row segment
tree whose every node carries an inner column segment tree) that folds any associative + commutative
operation over the inclusive rectangle `[r1, c1]..[r2, c2]` in O(log^2 n) = O(log rows * log cols),
with point `update(r, c, value)` (an ABSOLUTE set, not a delta) also O(log^2 n) and `at(r, c)` O(1).
`kind` ('min' | 'max' | 'sum' | 'gcd') is frozen at construction. Canonical uses: a "cheapest / hottest
cell in this sub-region right now" heatmap under edits, sliding 2D-window minima, rectangle-GCD queries,
or a rectangle-SUM when you also want the SAME grid to serve a min/max query. Bulk-load a dense matrix
with `SegmentTree2D.build(matrix, kind)`.

**Avoid it when:**

- You only ever need a rectangle SUM (no min / max / gcd). **Fenwick2D** (v0.12.0) is far leaner: one
  `(rows+1)*(cols+1)` array (~1x the grid) vs SegmentTree2D's `4*rows*cols` (~4x the grid), and its
  nested `i & -i` walk is a hair cheaper per level. The 4x space is the honest price SegmentTree2D pays
  to fold the NON-invertible min / max / gcd a 2D BIT cannot. Reach for SegmentTree2D only when the fold
  is non-invertible, or when one grid must serve several rectangle folds.
- Your data is 1D. Use the 1D **SegmentTree** (a rectangle collapses to a segment; the tree-of-trees
  machinery is wasted overhead) -- or **Fenwick** for a 1D sum.
- The grid never changes (static). For a static 2D range-min / max a sparse-table variant gives O(1)
  queries; SegmentTree2D's O(log^2 n) query buys you nothing when nothing updates.
- You need a NON-commutative fold (matrix product, non-abelian monoid). Like the 1D SegmentTree, the
  iterative flat 2R x 2C layout mixes left- and right-boundary contributions into one accumulator, so it
  is correct ONLY for commutative + associative folds (see
  [`decisions/0015-segmenttree2d.md`](./decisions/0015-segmenttree2d.md)).
- You need RANGE updates (add x to every cell in a rectangle). v0.13.0 is point-update only; 2D lazy
  propagation is deferred.
- You key by value, not grid position, or you need `rank` / `select`. SegmentTree2D is index-addressed
  by `(r, c)` -- use an ordered map (**Treap** / **Scapegoat** / **SkipList**).

**Measure it yourself:** `npm run witness` fits BOTH `update` and `query` against the family's SECOND
SQUARED-log axis, `nsPerOp = intercept + slope*(log2 n)^2` (its ops are O(log^2 n), not O(log n)); each
must clear the shared R^2 floor (0.958) and sit inside its own band (`update [3.38, 7.89]`, `query
[3.06, 7.15]` ns per (log2 n)^2 unit; medians 5.638 / 5.105, both single-fit R^2 well clear of the floor
so NEITHER lane needs the median-of-fits hook; see
[`decisions/0015-segmenttree2d.md`](./decisions/0015-segmenttree2d.md)), over exact power-of-two square
sides `[2^5, 2^11]`, while each O(n^2)-per-op dense-rescan foil leaves the line. WORST-case member: every
op is worst-case O(log^2 n), so there is no MAX-single-op line. `node --expose-gc test/torture.mjs`
proves update / query / at / clear at 0 B/op.

---

## SortedArray -- the read-optimized ordered map (reads dominate, writes rare)

**Reach for it when** you have an ordered map / set that is BUILT rarely and QUERIED often, and you
want the leanest reads in the family. SortedArray keeps keys ascending in one flat `Float64Array` and
their values in a parallel one, so: `get` / `has` / `rank` / `successor` / `predecessor` are O(log n)
via a single contiguous lower-bound binary search (the family's SHALLOWEST per-level slope -- a packed
search touches fewer cache lines per level than a pointer-chasing BST descent); `select(k)` / `keyAt(k)`
/ `valueAt(k)` are O(1) (a raw array index -- order statistics for free, no augmentation); `min` / `max`
are O(1) (index 0 / size-1); and `forEach` is a contiguous ordered iteration (a straight cache scan,
no pointer-chasing). Keys are UNIQUE; `set` UPDATES the value in place when the key already exists
(O(log n), no shift). Canonical uses: a lookup table loaded once at startup then read in a hot loop, a
sorted index you occasionally patch, an order-statistic query surface (the k-th smallest, or "how many
keys below x") over a mostly-static set. Bulk-load two parallel array-likes with
`SortedArray.build(keys, values)` (O(n log n): sort once, load once).

**Avoid it when:**

- Writes are frequent. `set` (a genuine insert) and `delete` are **O(n)** -- an in-place `copyWithin`
  tail shift (0 B/op, but O(n) work). A write-heavy workload wants O(log n) writes: reach for **SkipList**
  (plain ordered map), **Treap** (also rank / select / split / merge), or **Scapegoat** (worst-case get).
  The O(n) insert is a DISCLOSED max-single-op bar the witness prints, never gated.
- Your access is hot-key-SKEWED and you want the structure to self-optimize. Reach for **SplayTree** (a
  read splays the hot key toward the root); SortedArray's cost is flat across all keys, it does not adapt.
- You need `split` / `merge` set surgery. SortedArray has none -- use **Treap**.
- You key by an object, or need duplicate keys / multiset semantics. SortedArray is a UNIQUE-key numeric
  map (finite-number keys AND values; `build` rejects a duplicate key); Symbol / BigInt / NaN / +-Infinity
  fail closed typeof-first.
- The data is a priority queue (you only ever want the extreme + pop). A heap (**BinaryHeap** /
  **MinMaxHeap**) is O(log n) pop with O(1) peek and no O(n) shift; SortedArray keeps the WHOLE order,
  which a PQ does not need.

**Measure it yourself:** `npm run witness` fits `get` against the default axis, `nsPerOp = intercept +
slope*log2(n)` (its `get` is O(log n), a deterministic worst-case binary search -- the Scapegoat.get
analogue, no RNG); it must clear the shared R^2 floor (0.958) and sit inside its band (`[0.59, 1.38]`
ns/level; median slope 0.984), over exact power-of-two sizes `[2^12, 2^18]`, while the O(n) linear-scan
foil leaves the line (R^2 ~ 0.78). Because a contiguous binary search costs so little per level
(~1 ns/level, a ~6 ns fit span), this lane uses the widest + highest n-sweep and a 1e6-iteration
measurement to keep per-point noise off the fit, plus the MEDIAN of 7 independent sweep-fits as
measurement-quality insurance against the post-torture run's scheduler / thermal residue -- the frozen
0.958 floor and the slope band are UNTOUCHED (see [`decisions/0016-sortedarray.md`](./decisions/0016-sortedarray.md)).
The witness also DISCLOSES the MAX single insert (an O(n) tail shift), never gated. `node --expose-gc
test/torture.mjs` proves get / set / delete / rank / select / successor / predecessor / rangeIter at
0 B/op -- the O(n) write shifts in place, so even a write storm allocates nothing.

---

## PersistentSegTree -- the fully persistent (branching) range fold (time-travel / undo)

**Reach for it when** you need an associative range fold (min / max / sum / gcd) over a
fixed-length array AND every past version must stay queryable and branchable -- not just
the latest. PersistentSegTree makes `update(fromVersion, i, value)` return a NEW version
that shares every off-path subtree with its parent (O(log n) time AND O(log n) new nodes,
0 B/op); `fromVersion` is untouched, so you can branch off ANY version, not only the newest.
Canonical uses: an undo / redo stack over a range-queryable array, a "what-if" fork of a
scenario, an audit log where every historical state must remain exactly queryable, a
functional / immutable range structure, persistence-based offline algorithms (k-th in a
range via version differencing). `query(version, lo, hi)` folds `[lo, hi]` inclusive and
`at(version, i)` reads one leaf, both O(log n) in ANY version. `kind` (min / max / sum /
gcd) and capacity (`length`, `versionCapacity`) are frozen at construction.

**Avoid it when:**

- You only need ONE mutable timeline (no history, no branching). The flat **SegmentTree**
  (v0.3.0) is far leaner -- one `Float64Array(2n)`, in-place O(log n) update, no per-update
  node copies -- and answers the same range folds. Reach for PersistentSegTree ONLY when past
  versions must survive; a mutable timeline that discards history should not pay the
  path-copying node cost.
- You need RANGE updates (add x to every element in `[lo, hi]`). v0.15.0 is point-update only
  (an ABSOLUTE set); persistent lazy propagation is deferred.
- Your fold is a plain SUM over a single timeline and you want the tightest memory. Use
  **Fenwick** (v0.2.0). PersistentSegTree's node arena is sized to `1 + (2n-1) +
  versionCapacity*(H+1)` -- the honest price of keeping every version.
- You key by an arbitrary value, or need `rank` / `select` / `successor`. PersistentSegTree
  is index-addressed over `[0, length)`, not a keyed ordered map -- use **Treap** /
  **Scapegoat** / **SkipList** / **SortedArray**.
- You would exceed the version budget. Capacity is BY VERSION COUNT and fails closed: the
  `versionCapacity + 1`-th update throws (never a silent drop or a reallocation). Size
  `versionCapacity` up front for the number of updates you will make.

**Measure it yourself:** `npm run witness` fits `query` (a read-only descent over a random
existing version) against the DEFAULT axis, `nsPerOp = intercept + slope*log2(n)` (its
`query` is WORST-CASE O(log n), independent of which version is read); it must clear the
shared R^2 floor (0.958) and sit inside its band (`[23.55, 54.95]` ns/level; median slope
39.25), over exact power-of-two sizes `[2^11, 2^17]`, while the O(n) linear-scan foil leaves
the line. Because a persistent path-copying query chases scattered bump-allocated slots
across the node arena, its per-level slope sits with the pointer-chasing members, and this
lane opts into the MEDIAN of 7 independent sweep-fits as measurement-quality insurance
against the post-torture run's scheduler / thermal residue -- the frozen 0.958 floor and the
slope band are UNTOUCHED (see
[`decisions/0017-persistentsegtree.md`](./decisions/0017-persistentsegtree.md)). WORST-CASE
member: every op is worst-case O(log n), so there is no MAX-single-op line. `node --expose-gc
test/torture.mjs` proves query / at / update at 0 B/op -- `update` bump-allocates ONLY
preallocated slots (no `new`, no typed-array growth), so even an update storm (refreshed via
`clear()` so the fixed arena never overflows) allocates nothing.

---

## MergeSortTree -- the offline range-RANK tree (count values <= x in an index range)

**Reach for it when** you have a FIXED sequence and need to answer, many times, "how many of
the values at indices `[lo, hi]` are <= x?" (`countLE`) or "how many fall in the value-window
`[vlo, vhi]`?" (`rangeCount`) -- worst-case O(log^2 n), zero-allocation. This is the OFFLINE
range-rank / count-in-window primitive: you build ONCE from a snapshot (the source is COPIED
in) and query forever; the structure is IMMUTABLE (no mutators). Canonical uses: "how many
measurements in this time-window were below the threshold", competitive-programming offline
range-rank queries, counting inversions-style analytics over a static array, a building block
for range-median / order-statistic pipelines. It is the family's FIRST truly immutable member
and its SECOND static member after **SortedArray** (which is read-optimized but mutable).

**Avoid it when:**

- Your data CHANGES (inserts / deletes / updates). MergeSortTree is build-once immutable -- a
  mutation means rebuilding the whole tree (O(n log n)). For a mutable ordered map with `rank`
  (count of keys < x across the WHOLE set, not an index range) use **Treap** / **Scapegoat** /
  **SortedArray**.
- You need the k-th SMALLEST value in a range (the order statistic), not the COUNT. This member
  ships range-RANK only; kth-in-range is a different algorithm deferred to a future WaveletTree.
- You only ever query the WHOLE array (not an arbitrary index sub-range). A single sorted copy +
  a binary search (**SortedArray**) answers whole-array rank in O(log n) with far less space.
- Memory is tight. The tree is `n * (ceil(log2 n) + 1)` cells (O(n log n) space) -- a DISCLOSED
  co-headline, the honest price of the per-node sorted runs; a plain sorted array is O(n).

**Measure it yourself:** `npm run witness` fits `countLE` (over the widest index window
`[1, n-2]` with cycled random thresholds) against the SQUARED-log axis,
`nsPerOp = intercept + slope*(log2 n)^2` (its `countLE` descends O(log n) canonical nodes and
binary-searches each node's run -- O(log^2 n), NOT a single log); it must clear the shared R^2
floor (0.958) and sit inside its band (`[3.13, 7.31]` ns per (log2 n)^2 unit; median slope
~5.2), over exact power-of-two sizes `[2^13, 2^18]`, while the O(n) linear-scan-count foil is
exponential on that axis and leaves the line. Because a query binary-searches scattered node
runs across a large flat table, this lane opts into the MEDIAN of 7 independent sweep-fits as
measurement-quality insurance -- the frozen 0.958 floor and slope band are UNTOUCHED (see
[`decisions/0018-mergesorttree.md`](./decisions/0018-mergesorttree.md)). STATIC + WORST-CASE
member (build-once immutable, no randomization / amortization): there is no MAX-single-op line.
`node --expose-gc test/torture.mjs` proves countLE / rangeCount at 0 B/op -- each query is a
read-only descent over the flat table (recursion on the native call stack), so even a query
storm allocates nothing.

---

## WaveletTree -- the offline range ORDER STATISTIC (k-th smallest value in an index range)

**Reach for it when** you have a FIXED sequence and need, many times, the **k-th smallest value
in an INDEX range** (`quantile(lo, hi, k)` -- a range median / percentile / order statistic), or
`access(i)` / `rank(value, i)` / `select(value, k)`, or a value-window count `rangeCount(lo, hi,
vlo, vhi)` -- all worst-case O(log n), zero-allocation. This is the offline range ORDER STATISTIC
primitive MergeSortTree deferred: you build ONCE from a snapshot (the source is COORDINATE-
COMPRESSED to distinct ranks and COPIED in) and query forever; the structure is IMMUTABLE (no
mutators). Canonical uses: range median / percentile over a static array, "the k-th cheapest
measurement in this window", top-k / selection queries, and rank/select on a fixed sequence.
It is a wavelet MATRIX: level-wise flat bitvectors plus a succinct O(1)-rank index, so every
query is a SINGLE descent of `ceil(log2 distinct)` levels -- the DEFAULT log2(n) axis, not the
squared-log axis MergeSortTree rides.

**Avoid it when:**

- Your data CHANGES (inserts / deletes / updates). WaveletTree is build-once immutable -- a
  mutation means rebuilding the whole matrix (O(n log sigma)). For a mutable ordered map with
  `rank` / `select` (across the WHOLE set, not an index range) use **Treap** / **Scapegoat** /
  **SortedArray**.
- You only need the COUNT of values <= x in a range, never the k-th value itself. **MergeSortTree**
  ships `countLE` directly; WaveletTree can also count (its `rangeCount` is O(log n), better than
  MergeSortTree's O(log^2 n)), but if the order statistic is never needed MergeSortTree is the
  simpler, purpose-built pick.
- You query the WHOLE array only (not an arbitrary index sub-range) and want the k-th smallest.
  A single sorted copy + an index answers whole-array selection in O(1) after an O(n log n) sort,
  with far less space.
- Memory is tight. The matrix is `n * ceil(log2 distinct)` bits plus the succinct rank index and
  the coordinate-remap table (O(n log sigma) space) -- a DISCLOSED co-headline (via `bits`), the
  honest price of the level-packed bitvectors; a plain sorted array is O(n).

**Measure it yourself:** `npm run witness` fits `quantile` (over the widest index window `[1, n-2]`
with cycled random ranks) against the DEFAULT axis `nsPerOp = intercept + slope*log2(n)`; it must
clear the shared R^2 floor (0.958) and sit inside its band (`[9.15, 21.35]` ns/level; median slope
~15.2), over exact power-of-two sizes `[2^12, 2^18]`, while the O(n log n) linear-kth foil (copy
the window, sort, index k) leaves the line. Because a quantile descent reads TWO succinct ranks per
level across the level-packed bitvectors + rank index, this lane opts into the MEDIAN of 7
independent sweep-fits as measurement-quality insurance -- the frozen 0.958 floor and slope band
are UNTOUCHED (see [`decisions/0019-wavelettree.md`](./decisions/0019-wavelettree.md)). STATIC +
WORST-CASE member (build-once immutable, no randomization / amortization): there is no MAX-single-op
line. `node --expose-gc test/torture.mjs` proves access / rank / select / quantile / rangeCount at
0 B/op -- each query is a read-only descent over the flat bitvectors, so even a query storm
allocates nothing.

---

## CartesianTree -- the offline range MINIMUM / MAXIMUM (RMQ) + a walkable tree (RMQ = LCA)

**Reach for it when** you have a FIXED sequence and need, many times, the **index or value of the
extreme in an INDEX range** (`rangeMinIndex(lo, hi)` / `rangeMin(lo, hi)` -- range-minimum for a
`min` tree, range-maximum for a `max` tree) -- worst-case O(log n), zero-allocation -- AND you want
the underlying tree to be MATERIALIZED and walkable (`parent` / `left` / `right` / `depth` / `root`,
plus `at(i)`). You build ONCE from a snapshot (COPIED in) and query forever; the structure is
IMMUTABLE (no mutators). Canonical uses: range-minimum queries over a static array, the RMQ = LCA
teaching bridge (the range minimum over `[lo, hi]` IS the lowest common ancestor of `lo` and `hi`),
sparse-table-free RMQ where you also need to inspect the tree shape, and any algorithm built on a
heap-ordered Cartesian tree (suffix-array LCP, treap-shaped range structures). `kind` (`'min'` /
`'max'`) is frozen at construction; ties resolve to the FIRST (leftmost) index, matching a linear
scan.

**Avoid it when:**

- You need an O(1) (not O(log n)) RMQ and never walk the tree. **lite-o1's `SparseTable`** answers
  RMQ in O(1) at the SAME O(n log n) space -- pick it when the query constant is what matters and
  you do not need the materialized tree. CartesianTree deliberately pays O(log n) to give you the
  walkable topology and the LCA bridge (see the ADR).
- Your data CHANGES (inserts / deletes / updates). CartesianTree is build-once immutable -- a
  mutation means rebuilding. For a mutable associative range fold (min / max / sum / gcd) with point
  updates use **SegmentTree**; for the randomized dynamic Cartesian tree (an ordered map with
  rank / select / split / merge) use **Treap** (the Treap IS the randomized Cartesian tree, keyed
  by value + a random priority).
- You need a range SUM or a general associative fold, not just the extreme. Use **Fenwick** (sum) or
  **SegmentTree** (any fold). CartesianTree answers the min / max index only.
- Memory is tight. The binary-lifting table is `n * (ceil(log2 n) + 1)` Int32 cells (O(n log n)) --
  a DISCLOSED co-headline, the honest price of the O(log n) LCA climb; a plain O(n) scan is O(1)
  space.

**Measure it yourself:** `npm run witness` fits `rangeMinIndex` (over the widest index window with
cycled random ranges) against the DEFAULT axis `nsPerOp = intercept + slope*log2(n)`; it must clear
the shared R^2 floor (0.958) and sit inside its band (`[1.69, 3.93]` ns/level; median slope ~2.8),
over exact power-of-two sizes `[2^12, 2^18]`, while the O(n) linear extreme-scan foil leaves the
line. Because the LCA climb reads scattered ancestor cells, this lane opts into the MEDIAN of 7
independent sweep-fits as measurement-quality insurance -- the frozen 0.958 floor and slope band are
UNTOUCHED (see [`decisions/0020-cartesiantree.md`](./decisions/0020-cartesiantree.md)). STATIC +
WORST-CASE member (build-once immutable, no randomization / amortization): there is no MAX-single-op
line. `node --expose-gc test/torture.mjs` proves rangeMinIndex / rangeMin / at / parent / left /
right / depth at 0 B/op -- each query is a read-only climb / point read over the flat arrays, so even
a query storm allocates nothing.

---

## LinkCutTree -- the dynamic forest (link / cut / evert) with PATH aggregates

**Reach for it when** your tree TOPOLOGY changes over time and you need, many times, a **path
aggregate or connectivity query as edges come and go**. Over a FIXED vertex set `[0, capacity)` it
maintains a FOREST of rooted trees under `link(child, parent)` and `cut(node)`, folding a path
(`pathAggregate(u)` = ROOT -> `u`; `pathAggregate(u, v)` = the `u..v` path INCLUSIVE) in amortized
O(log n), plus `findRoot(u)` / `connected(u, v)` (dynamic connectivity), `evert(u)` (re-root /
makeRoot), and `setValue(id, value)` -- all amortized O(log n), zero-allocation. Canonical uses:
**dynamic connectivity** in a forest, **dynamic / online MST** (Kruskal with link-cut to test + swap
the heaviest cycle edge), **LCA under edits**, path-sum / path-min / path-max / path-gcd on a tree
whose shape is not fixed, and any algorithm built on the Sleator-Tarjan link-cut tree. The fold
`kind` (`'min'` / `'max'` / `'sum'` / `'gcd'`) is frozen at construction; `link` fails closed on a
cycle-creating edge, so the structure stays a FOREST.

**Avoid it when:**

- Your data is STATIC (build once, never re-link). For offline range MIN / MAX over a fixed sequence
  use **CartesianTree** (O(log n), a walkable tree) or **lite-o1's `SparseTable`** (O(1) RMQ); both
  are cheaper than a link-cut tree when no edge ever moves. LinkCutTree pays for dynamism you are not
  using.
- You need a SUBTREE aggregate (fold every descendant of a node), not a PATH aggregate. LinkCutTree
  is **path-only** -- subtree folds are the shipped **EulerTourTree** sibling's job (v1.5.0,
  an Euler-tour + balanced-BST decomposition). Reach for EulerTourTree for a subtree or component fold, not path folds.
- Your fold is NOT commutative (e.g. non-abelian matrix products where order matters). `evert`
  relies on the fold being COMMUTATIVE so that reversal is aggregate-invariant (a lazy `_rev` bit, no
  mirrored aggregate). The four shipped folds (min / max / sum / gcd) are all commutative by
  construction; a non-commutative fold is out of scope.
- You need worst-case O(1) or worst-case O(log n) per op. LinkCutTree is **AMORTIZED** O(log n) -- a
  single `access` can splay + expose a deep chain, so an individual op can spike (the witness prints
  the MAX single `pathAggregate` as a disclosure). If a single slow op is unacceptable, this is the
  wrong tool.

**Measure it yourself:** `npm run witness` fits `pathAggregate` (a single splay descent over a
uniform-random working set of size n -- a shuffled permutation of all n vertices, cycled, so every op
re-prefers a fresh root-to-node path -- SplayTree.get's discipline) against the DEFAULT axis
`nsPerOp = intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and sit inside its
band, over exact power-of-two sizes `[2^12, 2^18]`, while the O(depth) naive parent-walk foil (which
goes O(n) on a deep chain) leaves the line. The per-level slope band was calibrated on a warm
post-torture median (~56 ns/level, band `[33.74, 78.74]`), the
state `npm run verify` runs in. Because the LCA / access climb splays
scattered slots and its post-torture run carries scheduler / thermal residue, this lane opts into the
MEDIAN of 7 independent sweep-fits as measurement-quality insurance -- the frozen 0.958 floor and
slope band are UNTOUCHED (see [`decisions/0021-linkcuttree.md`](./decisions/0021-linkcuttree.md)).
AMORTIZED member: the witness prints the MAX single `pathAggregate` as a disclosure, never gated.
`node --expose-gc test/torture.mjs` proves link / cut / evert / findRoot / connected / pathAggregate
/ setValue / at at 0 B/op -- the vertex set is fixed and every op flips EDGES only, so even a
link / cut storm allocates nothing.


---

## EulerTourTree -- the dynamic UNROOTED forest (link / cut) with SUBTREE / COMPONENT aggregates

**Reach for it when** your tree TOPOLOGY changes over time and you need, many times, a **subtree or
whole-component aggregate, or a read-only connectivity query, as edges come and go**. It is the
**LinkCutTree sibling**: over a FIXED vertex set `[0, capacity)` it keeps an UNROOTED forest under
`link(u, v)` / `cut(u, v)` and answers `connected(u, v)`, `componentAggregate(v)` /
`componentSize(v)`, and `subtreeAggregate(v, p)` / `subtreeSize(v, p)` -- v's side of edge (v, p) --
plus `hasEdge(u, v)`, all in EXPECTED O(log n), zero-allocation. The reads are NON-mutating (parent
climbs + top-down range folds over a parent-pointer treap holding each tree's Euler tour -- no splay),
so there is no restructuring-on-read hazard. Canonical uses: **dynamic connectivity** in a forest
where you also need subtree sums / minima, incremental subtree analytics under edge insert / delete,
and as the per-level substrate of general-graph dynamic connectivity (Holm-de Lichtenberg-Thorup).

**LCT or ETT?** Path fold or `evert` (re-root) -> **LinkCutTree**. Subtree or component fold, read-only
connectivity -> **EulerTourTree**.

**Avoid it when:**

- You need a PATH aggregate (fold the vertices on the path between two nodes) or `evert` / re-root.
  That is **LinkCutTree**'s job; EulerTourTree has NO path fold and NO evert (the sibling asymmetry).
- Your data is STATIC (build once, never re-link). For offline subtree / range folds over a fixed tree
  a flat segment tree over an Euler-order linearization is lighter; EulerTourTree pays for dynamism.
- Your fold is NOT commutative + associative. The subtree fold folds a tour segment (or its complement
  as two ranges), which needs no inverse but does assume a commutative + associative fold; the four
  shipped folds (min / max / sum / gcd) qualify.
- You need worst-case (not expected) per op. EulerTourTree is a randomized **TREAP**, so an unlucky
  shape spikes a single `link` / `cut` (the witness DISCLOSES the MAX single link + cut). If a single
  slow op is unacceptable, this is the wrong tool -- the same honesty as SkipList / Treap.

**Measure it yourself:** `npm run witness` fits `subtreeAggregate` (the fold over the parent's side of
a random edge, over a random recursive tree whose treap shape is kept random by interleaved cut +
relink churn) against the DEFAULT axis `nsPerOp = intercept + slope*log2(n)`; it must clear the shared
R^2 floor (0.958) and sit inside its band, over exact power-of-two sizes `[2^9, 2^17]`, while the
O(component) adjacency-DFS foil (which goes O(n) on a large side) leaves the line. The per-level slope
band is `[55.16, 128.71]`: the median of 15 warm post-torture fits (91.936 ns/level, R^2 0.975-0.993)
x `[0.6, 1.4]`, under the frozen 0.958 floor. Because
the treap climb + range fold reads scattered slots and its post-torture run carries thermal residue,
this lane opts into the MEDIAN of 9 independent sweep-fits as measurement-quality insurance (see
[`decisions/0022-eulertourtree.md`](./decisions/0022-eulertourtree.md)). EXPECTED member: the witness
prints the MAX single `link` + `cut` as a disclosure, never gated. `node --expose-gc test/torture.mjs`
proves link / cut / setValue / connected / componentSize / subtreeSize / hasEdge at 0 B/op and the
double-returning folds at <= 1 box/op when not inlined (the S7 boundary) -- the vertex set is fixed and
every op flips EDGES + arc indices only, so even a link / cut storm allocates nothing.

---

## BPlusTree -- a B+ tree ordered map with worst-case reads and writes

**Reach for it when** you have an ordered map whose largest size you know up front, writes
and lookups are mixed or come in random order, and each operation needs a hard bound.
`get` / `has` / `set` / `delete` / `rank` / `select` / `successor` / `predecessor` are
worst-case O(log n), splits and merges of its rows included; `rangeIter(lo, hi)` is
O(log n + k) and walks linked leaves; `clear` is O(1). It holds 16 entries per leaf and 16
children per node in typed arrays, and takes all its memory in the constructor: 37.7 B per
entry at capacity 65,536, at most 40 B per entry from capacity 253 up (by formula
to 2,000,000). Smaller trees can need more. Capacity is 1 to 2^26 - 1.

**Avoid it when:**

- You do not know the largest size. The capacity is fixed, and a new key on a full tree
  throws.
- Filling in rising key order is the cost that matters. **SplayTree** wins that load; the
  figures are in the README section [BPlusTree](./README.md#bplustree).
- A few keys are hot. **SplayTree** keeps them near the root.
- You need `split` / `merge` of whole maps. Use **Treap**.
- The map is read far more than written and you want O(1) `select` / `min` / `max`. Use
  **SortedArray**. BPlusTree has no `min` / `max` method: `select(0)` and
  `select(size - 1)` are O(log n).
- You need a walk that allocates nothing. `rangeIter` allocates per step, and `forEach`
  may allocate if V8 does not inline its callback.
- Your keys are dense integer indices (**Fenwick** / **SegmentTree**), or you only need
  the smallest or largest (a heap).

`set`, `delete`, `has` and `rank` read 0 B/op in an ordinary caller. A fractional
answer of `get`, `select`, `successor` or `predecessor` may cost one 16-byte object, and a
call V8 does not inline can also box each fractional argument. A `rangeIter` walk throws if
the tree is written during it; `forEach` does not check, so do not add or remove keys inside
it.

**Measure it yourself:** `npm run witness` fits `get` against
`nsPerOp = intercept + slope*log2(n)`; it must clear the shared R^2 floor (0.958) and sit
inside its own band (`get [2.09, 4.87]` ns/level), over n = 2^4 to 2^16 with each key drawn
at random from all n. The O(n) linear-scan foil must MISS the floor. See
[`decisions/0024-bplustree.md`](./decisions/0024-bplustree.md).

---

## Recipe: dual index -- O(1) point access + an ordered side index

**The problem.** One data set needs BOTH point lookups by key (hot, O(1)) AND
range / successor / predecessor / rank queries (O(log n)). No single structure
gives both cheaply: a hash cannot order, and a sorted array pays O(log n) for
every point read.

**The recipe.** Keep two indexes over the same keys. Point access goes to a hash
from `@zakkster/lite-o1` -- `CuckooMap` is the exact-match map for safe-integer
keys (`get` / `has` / `delete` are worst-case O(1)). If the point side is a
bounded cache, use a member of `@zakkster/lite-lru` instead (see its
`llms.txt`). Range, successor, predecessor and rank go to a lite-logn
`SortedArray` side index.

```js
import { CuckooMap } from '@zakkster/lite-o1';
import { SortedArray } from '@zakkster/lite-logn';

const CAP = 1024;
const point = new CuckooMap(CAP);   // usable capacity >= CAP
const side = new SortedArray(CAP);  // the binding capacity: exactly CAP

// ONE door for writes. Validate everything BEFORE the first write.
function put(k, v) {
  if (!Number.isSafeInteger(k)) throw new TypeError('key must be a safe integer');
  if (!Number.isFinite(v)) throw new TypeError('value must be finite');
  if (!point.has(k) && side.size >= side.capacity) throw new RangeError('full');
  point.set(k, v); // the write that can still fail (placement) goes first
  side.set(k, v);  // cannot fail after the checks above
}
function remove(k) {
  const a = point.delete(k);
  const b = side.delete(k);
  return a && b;
}

for (const k of [50, 10, 40, 20, 30]) put(k, k * 100);
put(20, 2222);                       // update: both indexes, no shift

console.log(point.get(20));          // 2222   (hash, point read)
console.log(side.successor(20));     // 30     (smallest key > 20)
console.log(side.predecessor(20));   // 10     (largest key < 20)
console.log(side.rank(35));          // 3      (keys 10, 20, 30 are < 35)
console.log([...side.rangeIter(15, 45)].join(',')); // 20,30,40

console.log(remove(30));             // true
console.log(point.has(30), side.has(30)); // false false
console.log(side.successor(20));     // 40

try { put(NaN, 1); } catch (e) { console.log(e.message); } // key must be a safe integer
console.log(point.size, side.size);  // 4 4  (rejected op wrote nothing)
```

**Consistency rules (fail closed).**

- Validate key and value before the first write. The hash accepts safe-integer
  keys; `SortedArray` accepts finite keys and values and throws on a non-finite
  one. Use the stricter of the two (a safe integer key, a finite value), so a
  validation or capacity reject leaves both indexes byte-identical.
- Check capacity up front. `SortedArray` throws when full; the hash throws at its
  load ceiling or when it cannot place a key. Size the hash for at least the
  side index's capacity and pre-check the side index's `size` for a new key.
- Order of writes: the hash first, because it is the one that can still throw
  after validation (placement); then the side index, which cannot fail once the
  checks passed. A throw from the hash then leaves the side index
  byte-identical; the hash itself keeps its logical contents (same keys,
  values, size and seed) but not its slot layout, and if even that restore
  fails it throws a loud `[lite-o1]` invariant error (lite-o1 decisions/0017).
- Deletes hit BOTH indexes, every time. A key left in only one index is a
  silent wrong answer on the other query path.

**Reach for it when** the data is read by exact key on the hot path and also
queried by order (nearest key, window, rank), and writes are comparatively rare.

**Avoid it when:**

- Writes are heavy. `SortedArray.set` of a new key and `delete` are O(n) tail
  shifts (0 B/op, but O(n) work); a write-heavy set wants `Treap` (or
  `SkipList` if you never need `rank`) as the side index instead.
- Memory matters: every key is stored twice, once per index.
- You only ever need point access -- skip the side index. You only ever need
  ordered access -- skip the hash.

---

## Recipe: expiry (TTL) -- ordered keys that expire

**The problem.** Rows live for a limited time, AND they are read by order: a
range of keys, the next key up, a rank. No class here takes a TTL option. A
tree alone cannot say who expires next without scanning; a heap alone cannot
order by key.

**The recipe.** Keep two structures over the same rows. A `Treap` maps key -> id
(use `SkipList` if you never need `rank` or `select`). A `BinaryHeap` `'min'`
holds id -> expiry time, so the soonest is on top. Fixed typed arrays hold each
id's key (to reach the tree from an expired id) and value, plus a stack of free
ids. `now` is always a parameter, never `Date.now()` inside, so a test picks the
time. A row is expired when `expiry <= now`: put with expiry 10, it is there at
9 and gone at 10 (lite-lru's `ttl` uses the same boundary).

```js
import { BinaryHeap, Treap } from '@zakkster/lite-logn';

const CAP = 4;
const tree = new Treap(CAP);             // side 1: key -> id, in key order
const heap = new BinaryHeap(CAP, 'min'); // side 2: id -> expiry time, soonest on top
const keyOf = new Float64Array(CAP);     // per id: its key
const valueOf = new Float64Array(CAP);   // per id: its value
const free = new Uint32Array(CAP);       // a stack of unused ids
let freeCount = 0;
for (let id = CAP - 1; id >= 0; id--) free[freeCount++] = id;

function finite(name, x) {
  if (!Number.isFinite(x)) throw new TypeError(name + ' must be a finite number');
}
function checkExpiry(expiry, now) {
  finite('expiry', expiry);
  finite('now', now);
  if (expiry <= now) throw new RangeError('expiry must be after now');
}
function expired(id, now) {
  return heap.keyOf(id) <= now;          // the boundary rule, written once
}
function liveId(key, now) {              // the id of a live row, or undefined
  finite('key', key);
  finite('now', now);
  const id = tree.get(key);
  return id === undefined || expired(id, now) ? undefined : id;
}
function drop(id) {                      // both sides, then the id, exactly once
  tree.delete(keyOf[id]);
  heap.remove(id);
  free[freeCount++] = id;
}

// Remove every expired row; returns how many.
function sweep(now) {
  finite('now', now);
  let n = 0;
  while (heap.size > 0 && expired(heap.peek(), now)) {
    drop(heap.peek());
    n++;
  }
  return n;
}
// ONE door for writes. true = a new row, false = a live row was updated.
function put(key, value, expiry, now) {
  finite('value', value);
  checkExpiry(expiry, now);
  const live = liveId(key, now);         // the last input check; it reads only
  if (live !== undefined) {
    valueOf[live] = value;
    heap.changeKey(live, expiry);
    return false;
  }
  const old = tree.get(key);
  if (old !== undefined) drop(old);      // expired, not swept yet: the key counts as new
  if (freeCount === 0 && sweep(now) === 0) throw new RangeError('full');
  const id = free[--freeCount];
  keyOf[id] = key;
  valueOf[id] = value;
  tree.set(key, id);
  heap.push(id, expiry);
  return true;
}
// Move the expiry time of a live row; false when there is none.
function renew(key, expiry, now) {
  checkExpiry(expiry, now);
  const id = liveId(key, now);
  if (id === undefined) return false;
  heap.changeKey(id, expiry);
  return true;
}
function get(key, now) {
  const id = liveId(key, now);
  return id === undefined ? undefined : valueOf[id];
}
// true when a live row was removed.
function remove(key, now) {
  const wasLive = liveId(key, now) !== undefined;
  const id = tree.get(key);
  if (id !== undefined) drop(id);
  return wasLive;
}
// The live keys in [lo, hi], ascending.
function range(lo, hi, now) {
  finite('now', now);
  const out = [];
  for (const key of tree.rangeIter(lo, hi)) {
    if (!expired(tree.get(key), now)) out.push(key);
  }
  return out;
}

// --- demo ---
put(50, 500, 10, 0);                     // key 50, value 500, expires at time 10
put(20, 200, 30, 0);
put(40, 400, 30, 0);                     // the same time as key 20
put(30, 300, 20, 0);                     // the store is full now

try { put(60, 600, 99, 5); } catch (e) { console.log(e.message); } // full  (nothing has expired at time 5)
console.log(get(50, 9), get(50, 10));    // 500 undefined  (a miss from time 10 on)
console.log(range(15, 55, 10).join(',')); // 20,30,40  (50 is still stored, and skipped)
console.log(tree.size, sweep(10), tree.size); // 4 1 3

console.log(renew(30, 60, 10));          // true  (30 expires at 60 now, not at 20)
console.log(get(30, 25));                // 300
console.log(put(60, 600, 40, 25));       // true  (a new key; the store is full again)
console.log(put(70, 700, 90, 30));       // true  (full: put swept 20 and 40 first)

console.log(sweep(40), tree.successor(30), tree.rank(70)); // 1 70 1  (sweep, then ask the tree)
console.log(remove(70, 50), get(70, 50)); // true undefined
try { put(80, 800, NaN, 50); } catch (e) { console.log(e.message); } // expiry must be a finite number
console.log(tree.size, heap.size, freeCount); // 1 1 3  (the refused put changed nothing)
```

**Rules (fail closed).**

- One door for writes. Check key, value, times and capacity before the first
  write, or a refused call leaves one side changed and the other not.
- A read checks the time too. Without that, a row that expired and is not yet
  swept is still returned.
- Check `now` like any input: `x <= NaN` is false, so a `NaN` clock would make
  every row look alive.
- `now` must not go backwards, or an expired, unswept row comes back.
  `performance.now()` never steps back; `Date.now()` can.
- A put of a new key on a full store sweeps first, and is refused only if
  nothing had expired. So a refused put never sweeps rows away.
- A put on an expired, unswept key counts as a new row (it returns `true`), and
  `renew` does not revive one.
- A read does not renew. Only `put` and `renew` move an expiry time.
- Renewal is `heap.changeKey(id, time)`: one entry per row, so no stale entry
  and no owner check. The alternative is to push again and check the owner when
  an entry comes out. That needs a fresh entry id for every push (`push` throws
  on a present id) and a larger heap, and costs one stale entry per renewal.
- Equal expiry times are fine: heap keys may repeat, ids are unique. The order
  among equal times is unspecified.
- `tree.size`, `tree.has`, `tree.get`, `tree.rank`, `tree.select`,
  `tree.successor`, `tree.predecessor`, `tree.forEach`, `tree.rangeIter` and
  `heap.size` still see expired, unswept rows: call `sweep(now)` first.
- Outside the door the tree is read-only. A direct write leaves the heap behind
  (`split` would empty the tree).
- Collect, then delete. If a sweep removes a row while you walk your own
  `tree.rangeIter`, the next step throws (both sides stay in sync). Collect the
  keys first.
- For a row that never expires, pass `Number.MAX_VALUE` (the heap refuses
  `Infinity`). `sweep(Number.MAX_VALUE)` removes such rows too.

**Cost.** The tree side is expected O(log n). `get` is one tree lookup plus an
O(1) heap read. `renew` and `put` are O(log n), not counting a sweep that a full
`put` runs. `sweep` is O(log n) per row removed, O(1) when nothing has expired.
`range` looks up each key in the window again to check its time.

**Reach for it when** keys are read by order and each row has its own expiry
time that can be renewed.

**Avoid it when:**

- You only need exact lookup -- use a `@zakkster/lite-lru` cache with `ttl`
  (when full it evicts a row, it does not refuse).
- You only need "wake me at time X" -- use `@zakkster/lite-o1` `TimerWheel`
  (integer ticks, a bounded delay), or a heap alone.
- You must list everything that expires between two times. Use a second tree
  ordered by (time, id). Tree keys are single numbers and an equal key
  overwrites, so pack `time * CAP + id` (integer times >= 0, result
  <= 2^53 - 1).

---

## Recipe: integer ids in a known range -- you may not need a tree

**The problem.** Rows are keyed by an integer id from a range you know up front,
AND they are read by order: the next id up, a window of ids, a rank. An ordered
map is the usual answer. When the keys are ids in `0 .. RANGE - 1`, a bitset
over the range already knows their order.

**The recipe.** Keep three stores, all indexed by the id. A `BitSet` from
`@zakkster/lite-o1` holds one bit per id: it answers "is it stored?" and finds
the next or previous stored id. A `Float64Array` holds the value per id. A
`Fenwick` holds 1 per stored id, so `rank(id)` is `prefix(id - 1)` and
`select(k)` is `search(k + 1)`.

```js
import { BitSet } from '@zakkster/lite-o1';
import { Fenwick } from '@zakkster/lite-logn';

const RANGE = 1000;                      // ids are 0 .. RANGE - 1
const present = new BitSet(RANGE);       // one bit per id: is it stored?
const valueOf = new Float64Array(RANGE); // per id: its value
const counts = new Fenwick(RANGE);       // 1 per stored id; only for rank and select
let size = 0;                            // our own counter: BitSet.size is a full count

function checkId(id) {
  if (!Number.isInteger(id) || id < 0 || id >= RANGE) throw new RangeError('id out of range');
}
// ONE door for writes. true = a new id, false = an update.
function put(id, value) {
  checkId(id);
  if (!Number.isFinite(value)) throw new TypeError('value must be finite');
  valueOf[id] = value;
  if (present.test(id)) return false;
  present.set(id);
  counts.update(id, 1);
  size++;
  return true;
}
function remove(id) {
  checkId(id);
  if (!present.test(id)) return false;
  present.unset(id);
  counts.update(id, -1);
  size--;
  return true;
}
function get(id) {                       // ask the bit, not the value: 0 is a real value
  checkId(id);
  return present.test(id) ? valueOf[id] : undefined;
}
const found = (id) => (id === -1 ? undefined : id);
function successor(id) { checkId(id); return found(present.nextSet(id + 1)); }   // smallest id above
function predecessor(id) { checkId(id); return found(present.prevSet(id - 1)); } // largest id below
function range(lo, hi) {                 // the stored ids in [lo, hi], ascending
  checkId(lo);
  checkId(hi);
  if (lo > hi) throw new RangeError('lo must be <= hi');
  const out = [];
  for (let id = present.nextSet(lo); id !== -1 && id <= hi; id = present.nextSet(id + 1)) out.push(id);
  return out;
}
function rank(id) { checkId(id); return counts.prefix(id - 1); }                 // stored ids below
function select(k) {                     // the k-th smallest id, from 0
  if (!Number.isInteger(k) || k < 0) throw new RangeError('k must be an integer >= 0');
  return k < size ? counts.search(k + 1) : undefined;
}

// --- demo ---
for (const id of [500, 0, 999, 40, 41]) put(id, id * 10);

console.log(successor(41), predecessor(40)); // 500 0
console.log(successor(999), predecessor(0)); // undefined undefined
console.log(get(0), get(1));             // 0 undefined
console.log(rank(500), select(3));       // 3 500
console.log(select(5));                  // undefined
console.log(range(1, 500).join(','));    // 40,41,500
console.log(put(40, 7), get(40), size);  // false 7 5
console.log(remove(500), successor(41), rank(999)); // true 999 3
try { put(1000, 1); } catch (e) { console.log(e.message); } // id out of range
console.log(present.prevSet(RANGE));     // -1  (999 is stored: a bad bound reads as "none")

for (let id = present.nextSet(0); id !== -1; id = present.nextSet(id + 1)) {
  if (valueOf[id] < 100) remove(id);     // removing while walking is allowed
}
console.log(range(0, 999).join(','), size); // 41,999 2
console.log(present.popcount(), counts.prefix(RANGE - 1), size); // 2 2 2
```

**Rules (fail closed).**

- Check every id at your own door. `BitSet` queries never throw: a bad bound
  returns -1, which reads as "no such id". `prevSet(RANGE)` is -1 even when
  `RANGE - 1` is stored, and `nextSet(2.5)` is -1 even when 3 is stored.
- Id 0 is falsy. Compare a result with -1 (or `undefined`), never write
  `if (id)`.
- Presence is the bit, not the value. 0 is a real value, and the old value of a
  removed id stays in the array.
- `nextSet(from)` includes `from`, so the successor is `nextSet(id + 1)`. At the
  last id that asks for `RANGE`, and -1 is then the right answer.
- `BitSet.size` is a full count, O(words). Keep your own counter.
- `Fenwick.search` past the total returns the length, not `undefined`: guard it
  with `k < size`.
- A put on a stored id must not add to the counts again. A remove of an absent
  id must not subtract.
- All checks come before the first write, so a refused call changes none of the
  three stores.
- Outside `put` and `remove` the three stores are read-only. A direct write
  leaves the others behind.
- `RANGE` is at most 2^25 (33,554,432), the `BitSet` limit.

**Walking.** You may remove ids while you walk with `nextSet`. A change ahead of
the cursor is seen, a change behind it is not, and nothing throws. The trees'
iterators throw on the next step after a write. This has two sides: the walk is
convenient, and it gives no warning about a change made elsewhere.

**Cost.** `put` and `remove` are O(log RANGE) because of the counts, and so are
`rank` and `select`. `get`, `successor` and `predecessor` are worst-case O(1).
`range` takes one `nextSet` step per id it returns, plus one.

**If you do not need `rank` or `select`,** drop these: the `Fenwick` import, the
`const counts` line, the two `counts.update` lines, the functions `rank` and
`select`, and their uses in the demo lines (keep the `remove(500)` call: the walk
after it expects that id gone). `put` and `remove` are then O(1) instead of
O(log RANGE).

**Memory, by arithmetic.** Cost follows `RANGE`, not the number of stored ids.
Per id of the range: 8.00 B of values + 8.00 B of counts + about 0.13 B of bits
= 16.13 B, or 8.13 B without counts. `SortedArray` takes 16 B per entry of
capacity. So without counts, `SortedArray` is smaller below about `RANGE / 2`
entries. With counts, `SortedArray` is never larger, even with every id stored.
The reason to pick the recipe is then that a new id costs no O(n) shift, not
memory.

**Reach for it when** keys are integer ids in a known range, most of the range
is in use or memory for the whole range is acceptable, and you read by order.

**Avoid it when:**

- The range is unknown, or much larger than the data -- use a tree or
  `SortedArray`.
- Keys are not integers: fractions, negative keys, timestamps, large sparse
  keys -- use a tree or `SortedArray`.
- You only need exact lookup -- use `@zakkster/lite-o1` `SparseSet` or
  `CuckooMap`.
- The set never changes and only rank / select matter -- use
  `@zakkster/lite-o1` `RankSelect`.
- You have 1,024 ids or fewer, no values and no need for `rank` / `select` --
  use `FastBit1024` from `@zakkster/lite-fastbit32`.

---

## Family boundary (where NOT to reach for lite-logn)

- **Bounded-integer priorities** -> `@zakkster/lite-o1` `BucketQueue` (Dial,
  O(1)) or `@zakkster/lite-scheduler` `FastBitScheduler`. A heap's O(log n) is
  the wrong tool when priorities are small bounded integers.
- **Approximate membership** -> `@zakkster/lite-filter` (Bloom / cuckoo /
  binary-fuse). lite-logn owns exact ordered structures.
- **Caching / eviction** -> `@zakkster/lite-lru`. It uses ordering internally but
  is a cache, not an ordered-collection library. For ORDERED keys that expire,
  see "Recipe: expiry (TTL)" above.
- **Ordered integer ids `0 .. N-1`** -> `@zakkster/lite-o1` `BitSet` finds the
  next and previous stored id with no tree; see "Recipe: integer ids in a known
  range" above.

---

MIT (c) Zahary Shinikchiev
