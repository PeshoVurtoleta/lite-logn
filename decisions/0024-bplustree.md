# 0024 -- BPlusTree: a fixed-capacity, zero-GC B+ tree whose writes are all worst-case O(log n) (D-BP1..D-BP12)

- Status: ACCEPTED on landing by the maintainer; written before any code (LEDGER #58). The class was approved on
  2026-12-29 (LEDGER #84); the last open points were ruled on 2026-12-30: the edge rules of D-BP7 (Q-BP-22) and the
  caller in which the garbage limit is measured (Q-BP-23, under Gates).
  BUILT 2026-12-30 (commit 5f118ac; see the amendment at the end). For 1.7.0.
- Severity: S1 (a new member, the family's sixth ordered map, and the only one whose get, set AND delete are all
  worst-case O(log n). Picks 16 entries per leaf and 16 children per node, a count per child, sentinel separators, two
  free lists inside the tree's own columns, exact leaf pools, a fuse rule stricter than the textbook's, and small doors
  in front of the writes)
- Date: 2026-12-30
- Session: BPlusTree design (after v1.6.6)

## Context

The family has five ordered maps. None of them has a worst-case O(log n) bound on every operation: `Treap` and
`SkipList` are expected, `Scapegoat` has a worst-case `get` but amortized writes, `SplayTree` is amortized throughout,
and `SortedArray` has O(n) writes. A B+ tree fills that place. RESEARCH section 24 holds the question and the answer,
LEDGER #84 the approval, the release gate and the case against (no user has asked for it).

The boundary of RESEARCH section 4 was opened for exactly this structure (LEDGER #15, 2026-12-27): an IN-MEMORY,
cache-conscious B+ tree is in; LSM trees and disk B-trees stay out.

The class starts from the maintainer's own design, finished in the research burst (build UD, sha8 d3001c84), with the
edge rules of D-BP7 added (build UE, sha8 330856aa). Both builds are research code: they lack `has`, `successor`,
`predecessor`, `rangeIter` and `forEach`, and their error texts are not the family's. No figure measured on it is a
measurement of the class (LEDGER #66).

Words used below. A LEAF holds entries (key and value). A NODE (inner node) holds children. A SEPARATOR is a key in a
node that tells two neighbouring children apart. L is the number of levels, leaves included. An EDGE LEAF is the first
or the last leaf in key order.

## Decisions

SETTLED = settled by this ADR when it lands; a maintainer ruling is named where there is one.

**D-BP1 the surface is `Scapegoat`'s without `alpha`. SETTLED (ruling Q-BP-17).** `new BPlusTree(capacity)`; getters
`size`, `capacity`; `get`, `has`, `set`, `delete`, `rank`, `select`, `successor`, `predecessor`, `rangeIter`,
`forEach`, `clear`. A user can change the class name and nothing else, except `alpha` and capacities above 2^26 - 1.
No `min` / `max`, no `build`, no `rangeInto`, no `split` / `merge` (LEDGER #11; `Treap` owns split and merge). The
order is fixed at 16; there is no option for it. The class gets its own copy of every method and extends nothing.

**D-BP2 layout: 16 entries per leaf, 16 children per node, flat columns. SETTLED.** Row `i` of a 16-wide column is
`[i << 4, (i << 4) + 16)`.

| column | type | slots | holds |
|---|---|---|---|
| `_lKey`, `_lVal` | Float64Array | 16 per leaf | keys in rising order, their values |
| `_lLen` | Uint8Array | 1 per leaf | entries in the leaf, 0 to 16 |
| `_lNext`, `_lPrev` | Int32Array | 1 per leaf | neighbour leaves in key order, -1 at the ends |
| `_nSep` | Float64Array | 16 per node | separators, then `Infinity` up to slot 15 |
| `_nChild` | Int32Array | 16 per node | child rows (nodes, or leaves on the lowest node level) |
| `_nCnt` | Uint32Array | 16 per node | entries below each child |
| `_nKeys` | Uint8Array | 1 per node | separators in use, 1 to 15 (children = separators + 1) |

One leaf takes 265 B, one node 257 B; the scratch columns `_pNode` (Int32Array(8)), `_pIdx` (Uint8Array(8)) and `_sF64`
(Float64Array(2)) take 56 B in all. Why 16: 8 children read about 1.2 times slower in a preliminary run and needed
about 42 B per entry; more than 16 was not tried (the research range was 8 to 16, RESEARCH section 14). An empty tree
is one leaf of length 0 and no node. Plain fields: `_root`, `_height` (node levels, 0 for a single leaf), `_size`,
`_cap`, `_version`, `_firstLeaf`, and per pool its size, bump index and free-list head: `_leafCap`, `_leafBump`,
`_leafFree`, `_nodeCap`, `_nodeBump`, `_nodeFree` (-1 = the list is empty). The builds also keep a last-leaf field that
nothing reads; the class drops it, and the last leaf is the one whose `_lNext` is -1.

**D-BP3 sentinel separators. SETTLED.** Every unused separator slot of a node in use holds `Infinity`. The descent is
`while (key >= nSep[base + i]) i++`: it needs no bound check of its own, because a finite key stops at the first
sentinel, and slot 15 is never a real separator. The slots are padded when a node is handed out or loses separators,
not at construction, so construction and `clear()` stay free of an O(capacity) fill. The price is one trap: a search for
`+Infinity` never stops. `rangeIter` is the only door that accepts it, so it MUST return an empty walk for
`lo === Infinity` before any descent; `hi === -Infinity` returns an empty walk at the same place. Gate: a test of both
with a time-out, because the failure is a hang and not a wrong answer.

**D-BP4 counts always. SETTLED (ruling Q-BP-16).** `_nCnt` pays for `rank` and `select` in O(log n). A set of a new key
or a successful delete changes one count per node level. An overwrite changes none.

**D-BP5 fill rules: when a leaf or a node splits, shares or fuses. SETTLED.**
- Insert into a full leaf: split into 8 and 9 entries. Insert into a full node: split into 8 and 9 children.
- APPEND RULE: a full LAST leaf that gets a key behind all its entries stays full; the key goes alone into a new last
  leaf. Without it, rising keys leave half-empty leaves behind. The mirror for the first leaf is in D-BP7. Nodes at
  both edges split evenly; there is no such rule for nodes.
- Delete that leaves a leaf below 8 entries (or a node below 8 children): take the fuller of the two neighbours under
  the same parent. On a tie take the left one. If the two rows together hold 16 or more, share evenly (of an odd total
  the right row gets the extra entry); if they hold FEWER THAN 16, fuse them. The last leaf is repaired like any other;
  only the append rule makes it thin.
- The textbook fuses at exactly 16 as well. That was refused: a full fused row splits again on the next insert, so a
  key that comes and goes restructures 2 to 4 rows every time (thrashing, found on paper in the research burst).
- A root with one child left is replaced by that child.

**D-BP6 minimum fill, stated as an invariant. SETTLED.** After every operation, with two or more leaves: every leaf
holds 8 to 16 entries, except the FIRST and the LAST leaf, which may hold 1 to 16. Every node has 8 to 16 children,
except the root, which has 2 to 16. A leaf may be thin only while it is an edge leaf. This is what makes the pools of
D-BP8 sufficient; a thin row anywhere else would break them.

**D-BP7 the edge rules for the first leaf. SETTLED (ruling Q-BP-22).** The mirror of the append rule:
- *Lazy front delete:* the first leaf may shrink below 8 without taking entries from its neighbour. When its last entry
  goes, the leaf is freed and the next one becomes first.
- *Prepend rule:* a full first leaf that gets a key in front of all its entries stays full; the key goes alone into a
  new first leaf.

What they save, COUNTED on the research builds at 100,000 entries: slow deletes fall from 0.272 to 0.089 per delete on
an expiry load and from 0.313 to 0.063 when a tree filled with rising keys is emptied from the front; a falling fill
makes 6,249 new leaves instead of 11,110. Random keys: no change. The timed run is in "Reported measurements".

What they cost: one more leaf reserved at 6 of every 8 capacities. From 200 up, 11 capacities then need more than 40 B
per entry (203 to 205, 211, 212, 219, 243 to 245, 251, 252; the most is 40.59 at 203). So the 40 B limit of the release
gate moved. Asked "Do you approve starting the 40-byte limit at 253 entries instead of 200, so the edge rules can go
into the `BPlusTree` design?" the maintainer answered on 2026-12-30: "yes, start the limit at 253 entries". This
replaces the start at 200 (Q-BP-21).

FALLBACK, not a second design: if the edge rules or their pool formula are found wrong, the class goes back to UD (last
leaf thin only, leaves `capacity <= 16 ? 1 : ((capacity - 1) >>> 3) + 1`), and that goes to the maintainer first.

**D-BP8 pools: reserved at construction, never grown; exact for the leaves, a proven upper bound for the nodes. SETTLED
(law 5); the leaf formula follows D-BP7.**
- Leaves: `capacity <= 16 ? 1 : capacity === 17 ? 2 : (capacity + 13) >>> 3`.
- Nodes: level by level from the leaves, `x < 16 ? 1 : x >>> 3` until 1 is reached, added up. It can reserve more than
  is ever used (first at capacities 115 to 122: 3 nodes, 1 used).
- The formula belongs to the edge rules. The older one of build UD, `((capacity - 1) >>> 3) + 1`, runs out of leaves
  under them (from capacity 19 on).

The proof is in "Why the pools cannot run out". Two free lists run inside the tree's own columns (`_lNext` for leaves,
the first `_nChild` slot of a row for nodes) beside a bump index per pool. This is a deliberate EXCEPTION to LEDGER #2,
which has SkipList, Treap and Scapegoat share the file's private `NodePool`: `NodePool` has its own link column and an
O(capacity) `clear()`; here the lists cost no memory and `clear()` is O(1). #2 refuses a fourth pool with a different
contract and a per-member allocator; this is one. It also gives up `NodePool`'s answer 0 when empty: running out is not
checked at run time, the proof and the pool gates stand in for it. Nothing is imported or exported, and no other member
uses these lists.

**D-BP9 capacity 1 to 2^26 - 1, checked before any allocation. SETTLED.** The limit is `SkipList`'s, taken over; the
index arithmetic would allow more (the largest index is about 2^27). At the limit a tree has at most 8 node levels: 9
would need 2 x 8^8 = 33,554,432 leaves, and at most 8,388,609 are reserved. So the two path columns of length 8 are
exactly enough. At the limit the columns take about 2.5 GB.

**D-BP10 doors: small functions in front of the large bodies. SETTLED.** `set` checks the types of both arguments,
writes both numbers into `_sF64` and calls `_put()` without arguments (if either type is wrong, a cold builder reports
the key when the key is bad in any way, else the value); `delete`, `has` and `rank` do the same with `_remove()`,
`_has()` and `_rank()`. The reason is law 2: a fractional number passed into a function that V8 does not inline is
boxed, 16 B each. What a door does and does not do:
- In an ordinary caller a door removes the garbage. The write loop alone, one delete and one set with fractional keys,
  read under 1 B on Node 22, 24 and 26 in 8 of 8 fresh processes each, once warm; the maintainer's first build, without
  doors, read 48 B in all of them (research builds, untimed).
- It is NOT free in every caller. V8 charges a door to the caller's inlining budget of 920 like any other function, and
  spends that budget on the more frequent functions first. A caller made to use it up on five of them read 32 B per
  write on all three Node lines. The worst a door can cost is its own arguments: 1 box for `delete`, `has` and `rank`,
  2 for `set`, the same as with inlining switched off.
- So the doors are kept as small as they can be: at most 75 B of bytecode each, a limit of this package. (V8 has a rule
  of its own for functions up to 75 B that take or return numbers, but in every trace read it was not what let a door
  in.)
- `get`, `select`, `successor` and `predecessor` return `number | undefined`. A fractional answer costs one 16 B box
  (LEDGER #20); the research builds paid it even in small callers. No door can remove that; it is disclosed. `get`
  takes its argument without a door, as in the builds that were timed; `successor` and `predecessor` follow it (never
  timed). A fractional argument may cost a second box where the call is not inlined. Whether it does is measured in the
  build, and disclosed.
- `typeof` comes first. `key - key !== 0` alone rejects NaN and the infinities but lets `"5"` and `null` in, and they
  would become a second entry beside 5 or 0.

**D-BP11 contract: `Scapegoat`'s, probe by probe. SETTLED.** Where a research build and `Scapegoat` differ, `Scapegoat`
wins.
- Texts start with `[lite-logn] BPlusTree`, carry the offending value and use the sibling's error types: TypeError for
  a bad key, value, rank or bound; RangeError for the capacity, `lo > hi` and a full tree. If both arguments of `set`
  are bad, the key is reported.
- `set` of a new key on a full tree throws before the first write to contents; an overwrite on a full tree works.
- A rejected or refused operation changes no contents and no structure. It may change scratch: `_sF64`, `_pNode`,
  `_pIdx` (LEDGER #78, ruling R1). The landing adds these doors to the list of #78.
- `rangeIter(lo, hi)` checks its bounds when it is called, and reads the version at the FIRST `next()`. A write between
  the two is allowed. After any later write (overwrite and `clear()` included) the next `next()` throws `[lite-logn]
  BPlusTree mutated during iteration`, also after the last key. The start is searched at the first `next()`. The error
  is a plain `Error`. A walk that has ended stays ended.
- `forEach(fn)` is not version-stamped. Overwriting values inside the callback works. Adding or removing keys inside it
  is the caller's responsibility. `forEach(null)` on an empty tree returns without an error.
- `get`, `has` and `delete` of a missing key give `undefined`, `false` and `false`. `select` outside `[0, size)` gives
  `undefined`. `-0` and `0` are one key; the first one stored stays.
- Entries MOVE between leaves. There are no stable slots or handles, and none are offered.

**D-BP12 `clear()` is O(1). SETTLED.** It resets the root, the first leaf, the height, the size, both bump indices and
both free lists, sets leaf 0 to length 0 with both links -1 and raises the version. Old numbers stay in the columns and
are never read: a leaf is read only up to its length, a node is padded when it is handed out. So a cleared tree is NOT
byte-identical to a new one; it behaves like one, and that is what is tested.

## Why the pools cannot run out

C is the capacity, k the number of leaves in use, n <= C the entries. For C <= 16 one leaf is enough. Let k >= 2.

1. *When the peak occurs.* Only a split takes rows from a pool, and a split gives none back; a delete takes none. A
   full tree is refused before anything is taken. So the most rows are in use right after a split, with n <= C entries
   stored.
2. *What a split leaves behind.* An inner split leaves 8 and 9. The append rule leaves 16 and 1 at the end of the list;
   the prepend rule leaves 1 and 16 at its start. All other leaves obey D-BP6.
3. *Leaves.* Both edge leaves may hold 1. k = 2 needs n = 17. k = 3 needs n >= 18: one leaf was full, the other two
   hold at least 1. For k >= 4 the cheapest case is an inner split, n >= 1 + 1 + 8(k - 4) + 17 = 8(k - 2) + 3, so k <=
   (n + 13) / 8. That is the formula; 17 is the one capacity where it would give 3 while 2 is right.
4. *The bound is reached.* 16 keys, one above, one below: 1, 16, 1; one in the middle: 1, 8, 9, 1 = 19 entries; fill
   the 9 to 16 and add one: 8 entries more, one leaf more, and so on. So the formula is exact for every capacity.
5. *Nodes.* A split leaves 8 and 9 children, a fuse or a share at least 8, and removing the first leaf goes through the
   same repair. So a level with x >= 2 rows below it is either the root alone or has at most x / 8 nodes: at most g(x)
   = 1 for x < 16, floor(x / 8) from 16 up. g never falls when x grows, so level by level the tree needs no more than
   the constructor reserves, a new root included.

Checked beside the proof (DETERMINISTIC, on the research builds): on a model of the leaf rules, an exhaustive search
for capacities 1 to 40; on the builds, one constructed insert order that reaches the leaf bound at each of 3,006
capacities, and attack runs of 3.2 and 1.0 million operations that used both pools to the last row at some capacities
and never asked for more.

## Worst case of one operation

Counted: rows written, a row being one leaf or one node with everything that belongs to it. L is the number of levels
before the operation.

- **Insert: at most 2L + 2 rows.** The leaf, the new leaf and the back link of the leaf behind it (3); two rows per
  split node level (2(L - 1)); a new root (1). The prepend rule touches no third leaf: at most 2L + 1.
- **Delete: at most 2L rows, from two levels up** (1 in a tree of one leaf). Two leaves and the back link of the leaf
  behind them (3); two rows per fused node level below the root (2(L - 2)); the root (1). The lazy front delete: at
  most 2L - 1.

This corrects the 2L + 1 that the research notes gave for a delete; that figure came from an older build and was one
too high there as well. Counted on UD and UE by recording every column write and counting the rows whose content
changed, 1.68 million operations per build, up to 120,000 entries (the two bounds of the edge rules were counted apart,
on falling fills and front deletes): the bound was reached and never passed for deletes at L = 2 to 6 and for inserts
at L = 2 to 5, with operations that changed every level. A tree of 1,000,000 random keys has 6 levels: at most 14 rows
per insert, 12 per delete. The tallest tree the class allows has 9 levels: 20 and 18.

The bound is per operation, not per average, and uses the tree's real height, so it can be a DETERMINISTIC gate. Time
per operation is a different claim: no pause was measured, and "no pause spikes" may not be written anywhere.

## Cost

- **Memory**, by formula, bytes per entry of capacity:

| capacity | 17 | 50 | 100 | 200 | 253 | 1,000 | 100,000 | 1,000,000 |
|---|---|---|---|---|---|---|---|---|
| bytes | 49.6 | 43.4 | 40.2 | 39.9 | 39.9 | 37.6 | 37.7 | 37.7 |

  The 56 B of scratch are counted, object headers are not. `Treap` needs 36 and `Scapegoat` 40 B per entry. From 253 up
  the tree stays at or under 39.97 B (39.965 at 259, checked to 2,000,000). Below that it can need more: up to 44.1 B
  between 100 and 199 (at 115), and more still for very small maps.
- **Code:** the research build UD, which lacks five methods, is 2,949 B minified and gzipped. The class will be larger;
  its size is measured after it is built.
- **Upkeep:** split, share and fuse on two kinds of rows, each with counts. This is the hardest code in the family.

## Reported measurements (REPORTED tier; research builds, not this class)

One Apple M4 Pro, node v26.8.2, one strict run under the quiet lock per table (host QUIET), 3 processes. UD and UE: 7
rounds, the first dropped; BPc against the shipped trees and the build without counts: 9 rounds. Research code. None of
these numbers may enter README, llms.txt or CHANGELOG.

- The first research build with counts (BPc) took 0.19 to 0.43 of the time of `Treap`, `Scapegoat`, `SkipList` and
  `SplayTree` at 1e5 and 1e6 entries, for writes and for half reads, half writes. UD took 0.74 to 0.92 of BPc's time
  over get, writes, half reads and Zipf reads at 1e3 to 1e6 (RESEARCH 24). Why UD is faster than BPc is not known.
- The edge rules (UE) against UD, run of 2026-12-30 00:06 UTC, load1 2.27 to 1.78; time / UD's time, lowest to highest
  process:

| load | 100,000 entries | 1,000,000 entries |
|---|---|---|
| random writes | 0.987 to 1.016, same | 1.000 to 1.004, same |
| expiry, one insert and one delete in turn | 0.934 to 0.943 | 0.905 to 0.932 |
| expiry, in batches | 0.933 to 0.981, same | 0.914 to 0.922 |
| emptying from the front | 0.793 to 0.826 | 0.770 to 0.805 |
| falling fill | 0.831 to 0.852 | 0.786 to 0.842 |
| rising fill | same | same |

- Where a B+ tree loses: `SplayTree` fills with rising keys about 7 to 9 times faster than the first research build
  without counts, and in the run above it took 0.12 to 0.22 of UD's time on that load. `SortedArray` reads faster at 1e6
  and needs 16 B per entry.

## Rejected alternatives

| alternative | why not | recorded in |
|---|---|---|
| no new class, improve `Treap` | a tuned treap still took longer than BPc; stays a lead of its own | ROADMAP 11 |
| weight-balanced binary tree | same gap in the family; only one of the two | LEDGER #84 |
| red-black or AVL tree | pointer-heavy, not for its own sake | LEDGER #8 |
| moving first entry for `SortedArray` | ties at best from 16,384 entries on, twice the memory | LEDGER #84 |
| values in nodes (a B-tree, not B+) | costs the linked-leaf walk | this ADR |
| thin rows anywhere (free-at-empty) | breaks the pool bounds of D-BP8 | this ADR, law 5 |
| fuse at exactly 16 | thrashes (D-BP5) | RESEARCH 24 |
| growing pools | an allocation inside a write | LEDGER #7, law 5 |
| the shared `NodePool` | own link column, O(capacity) `clear()` (D-BP8) | exception to LEDGER #2 |
| no counts | no `rank` / `select`; `Scapegoat` users could not change over | ruling Q-BP-16 |
| 8 children per node | slower and larger in a preliminary run | RESEARCH 24, this ADR |
| branch-free search inside a row | slower than the plain scan in the preliminary run | this ADR |
| numbers as arguments of the large bodies | boxed at every call that is not inlined | LEDGER #18, #84 |
| an order option, `min` / `max`, `build`, `rangeInto` | not in the ruled surface | LEDGER #11, ruling Q-BP-17 |

## Gates

- DETERMINISTIC, in `npm test` / `npm run torture`: a differential oracle against a plain sorted list, with a walk over
  the whole structure after every operation; attacks on both pools; the worst-write count against the real height; the
  contract probes against `Scapegoat`; the `Infinity` guard with a time-out; rejected operations; iterator
  invalidation; the allocation lanes on Node 22, 24 and 26: under 1 B per write in an ordinary caller, at most the
  door's own boxes when nothing is inlined and in a crowded caller (one that has spent its inlining budget), where the
  reading itself is only reported. The driver of these lanes calls no function that returns a double. `npm run verify`
  runs them on the Node line it is started with; the other two lines are a release step. Every gate has planted faults
  it must find. The oracle also runs with every slot that must not be read overwritten by poison
  (`test/tools/BPlusTreePoison.mjs`). `test/tools/BPlusTreeHunt.mjs` is a longer seeded search, run by hand and
  not part of `npm test`.
- STATISTICAL: a witness row `BPlusTree.get`, the class `a + b * log2(n)`, the shared R^2 floor 0.958 and its own slope
  band (decisions/0004: 15 fits, median x [0.6, 1.4]). The foil is an O(n) linear scan, as for `Treap` and `Scapegoat`.
  ROADMAP section 11 names `Treap` as the foil; a foil must MISS the floor and `Treap` does not, so `Treap` is printed
  beside the row as a comparison and gates nothing. The tree gains a level only about every 8- to 16-fold growth, so
  the points may form steps. If the row cannot hold the floor in calibration, that is a finding for the maintainer; the
  floor does not move (law 7).
- RELEASE GATE (rulings Q-BP-18, Q-BP-22 and Q-BP-23; a miss goes back to the maintainer): all gates above; at most
  0.80 of each shipped tree's time on writes and at most 0.90 on half reads, half writes, at 100,000 and 1,000,000
  entries, in one strict run; at most 40 B per entry from capacity 253 up; under 1 B of garbage per write, in an
  ordinary caller. Rising keys are timed in the same run and reported; they have no bar.

RULING Q-BP-23 (2026-12-30): "Should the limit of under 1 byte of garbage per write be measured in a caller that does
only the map's writes?" -> "Yes". This ADR defines that ordinary caller as: the writes alone in their loop, fractional
keys, 8 fresh processes on each of Node 22, 24 and 26. No build tried here meets it in every crowded caller: behind
five more frequent functions UD and UE read 32 B on all three Node lines. There the limit is the doors' own boxes
(first gate above), and the reading is reported.

## Consequences

- A new member, the twenty-first. The roster, the member count and the witness row count change in the docs that state
  them. The other classes stay byte-identical.
- Honesty class: worst-case O(log n) for `get`, `has`, `set`, `delete`, `rank`, `select`, `successor` and
  `predecessor`; O(1) `clear`; O(log n + k) for a `rangeIter` that yields k keys; O(n) `forEach`.
- `rangeIter` allocates per step (the generator protocol). `forEach` hands two numbers to a callback; once a program
  uses several callbacks V8 no longer inlines them, and the research build then allocated 32 B per entry. So `forEach`
  may not be described as free of garbage.
- Capacity is fixed, and the maximum memory is taken at construction.

## Not shown

- One machine and one engine. No browser, no x86 host. Browsers with 31-bit small integers were not looked at.
- No figure for the finished class: speed, code size, garbage and witness slope are measured after it is built.
- Rising keys on this layout were timed once, against research builds and the shipped `SplayTree` only.
- More than 16 children per node; a cached last leaf for rising keys; uneven splits of edge nodes; a bulk load.
- No demand: no user has asked for the class (LEDGER #84).

## Amendment 2026-12-30 (four statements the build corrected)

Found while the class was built and measured. No rule, limit or gate changes.

- D-BP3: "a search for `+Infinity` never stops" holds only for the walk of `rangeIter`. A descent for `+Infinity` runs
  past its node's row and ends on an undefined child. The leaf walk started from there never ends. The rule stays:
  `rangeIter` returns an empty walk for `lo === Infinity` before any descent, and the test keeps its time-out.
- D-BP10, `get`, `successor` and `predecessor`: a fractional argument costs a second 16 B box where the call is not
  inlined. Measured for all three on Node 22, 24 and 26, 8 fresh processes each: 32 B per call with a fractional
  answer, 16 B without one. In the ordinary caller the argument costs nothing.
- D-BP10, `get`, `select`, `successor` and `predecessor`: the text above says that a fractional answer always costs its
  16 B box. In small callers on Node 22, 24 and 26 it did for `get`, `select` and `successor`; `predecessor` read 16 B
  in one small caller and 0 B in another. So the docs say that it MAY cost the box, even in a small caller.
- D-BP10, the note on V8's own rule for functions up to 75 B: "it was not what let a door in" has one exception. On
  Node 26 `rank` was still inlined with the inlining budget set to 1, and read 0 B; `has` read 16 B there. With
  `--max-inlined-bytecode-size=0` both read 16 B, so a gate that needs a door NOT inlined must use that flag.
