# 0023 -- QuadHeap: a standalone 4-ary preset of BinaryHeap (D-QH1..D-QH8)

- Status: ACCEPTED (1.6.0 cycle; unreleased at the time of writing)
- Severity: S2 (a second exported heap class beside an untouched BinaryHeap. Picks a standalone class over an
  `arity` flag and over `extends BinaryHeap`, children 4i+1..4i+4 with BinaryHeap's slot-form sifts, an
  overflow-safe first-childless-slot bound, its own witness band, and a REPORTED speed measurement that
  gates nothing. Declines a 4-ary MinMaxHeap and 8-ary and wider heaps)
- Date: 2026-12-08
- Session: QuadHeap (v1.6.0 cycle)

## Context

BinaryHeap is the family's indexed (addressable) priority queue: three typed arrays (`_key`, `_id`, `_pos`),
a hole-punching sift, fixed capacity. The C3 question was whether a 4-ary layout of the SAME structure is
worth shipping. LEDGER #66 records the research (a prototype measured on the tuned code, 2026-12-06) and
the refusals (an arity flag inside BinaryHeap, a 4-ary subclass, a 4-ary MinMaxHeap); this ADR records what
was built, how it is gated, and what the 1.6.0 cycle's own A/B read. No figure of #66 is restated here.

A 4-ary heap has half the levels of a binary one: pop compares up to 4 children per level, push and
changeKey-up compare one parent per level. The cost of the idea is code, not data: a second class.

## Decisions

**D-QH1 a STANDALONE class; BinaryHeap's bytes are untouched. SETTLED.** (amended 2026-12-27, see the end)
`export class QuadHeap` sits at the end of `LogN.js`, after the last class. It does not `extends` anything and
carries its own copy of every method. BinaryHeap's class text and its eight hot bytecode lengths (push 185,
pop 84, changeKey 221, remove 201, _siftUp 117, _siftUpAt 129, _siftDown 182, _siftDownAt 194, node v26.8.2)
are pinned to commit 5df09a8 (v1.5.4), never to `HEAD` (DETERMINISTIC: `test/BinaryHeapPin.test.mjs`,
`test/LiteUtils.test.mjs` section (h)). The reason is LEDGER #66: sharing code by inheritance leaves the
inherited push / pop / peek / topKey call sites polymorphic once both classes are live, and an arity flag
grows BinaryHeap's own hot bodies.

**D-QH2 the surface is BinaryHeap's plus `arity`. SETTLED.** `new QuadHeap(capacity, kind = 'min')`; getters
`size`, `capacity`, `kind`, and `arity` (a prototype getter returning 4; `readonly arity: 4` in
`LogN.d.ts`); `push`, `pop`, `peek`, `topKey`, `keyOf`, `has`, `changeKey`, `remove`, `clear`, `forEach`,
`[Symbol.iterator]`, `static build(kind, ids, keys, capacity)`. The fail-closed rules and the throw texts are
BinaryHeap's with the class name `QuadHeap` (DETERMINISTIC: `test/QuadHeap.test.mjs` A6 -- 19 throwing calls
and 5 quiet no-ops leave every column byte-identical; error constructor and message equal the twin's with the
name swapped)
(amended 2026-12-27, see the end). There is NO options bag, NO arity validation and NO snapshot / restore
beyond what BinaryHeap has: an unknown constructor argument shape is BinaryHeap's door, not a new one.

**D-QH3 layout: children 4i+1..4i+4, parent (i-1)>>2, root at slot 0, slot-form sifts. SETTLED.** The hole-
punching sift and the slot forms `_siftUpAt(hole, src)` / `_siftDownAt(hole, src)` are BinaryHeap's (LEDGER
#18: the key double is read INSIDE the sift from the slot, so no double crosses a non-inlined helper and boxes
on a fractional or >= 2^31 key). `pop` passes the SLOT `last`, not the key. `build` runs Floyd's heapify from
`(count - 2) >> 2` down.

**D-QH4 the first childless slot is `((n - 2) >> 2) + 1`. SETTLED.** In a sift-down, a hole is a parent only
while `hole < lim`, where `lim` is the first slot with no children (0 when n < 2). The prototype used
`(n + 2) >> 2`. That is the same number for every n below 2^31 - 2, but `n + 2` is computed as a double and
`>> 2` converts it to int32 first: for n >= 2^31 - 2 the operand reaches 2^31 and wraps NEGATIVE, `hole <
lim` is false at the root, and the sift stops there silently. `((n - 2) >> 2) + 1` has an operand below n and
never leaves int32 (the heap's capacity is capped at 2^31 - 1). Shipped form appears twice in the class (one
per sift-down). Gate (DETERMINISTIC, LEDGER #67): `test/QuadHeapBoundary.test.mjs` A3 runs the real
`_siftDown` and `_siftDownAt` on a fake receiver whose columns are Proxy-over-Map sparse stores, with the
size `_n` at 2^31 - 4 .. 2^31 - 1, so no 2^31-slot array is allocated; the moving key must land at slot n - 1
in 16 levels. The control runs the wrong bound over the same receiver and shows the key stays at slot 0 for
n >= 2^31 - 2. A4 sweeps n = 0..6, all 874 permutations x min / max x push / build, plus three local
reference mutants that must fail, and a text gate that bans `(n + 2) >> 2`, `child + 3`, `>> 1` and
` extends ` in the class.

**D-QH5 gates, and the witness row with its OWN band. SETTLED.** Every claim of the class is in one tier:
- DETERMINISTIC, in `npm test`: the oracle fuzz against a Map + linear-scan reference (2 kinds x 6 key
  classes, >= 1e5 ops each) and the twin parity against BinaryHeap (same pop KEY sequence; ids equal only
  without ties) in `test/QuadHeap.test.mjs` (A5, A6, A8); the boundary suite above; the torture lanes (the
  three QuadHeap G9 lanes -- push/pop frac, push/pop p31, changeKey frac -- gated at k = 0, the ROADMAP ZERO
  budget; a red lane is a finding, never a higher k); the perf lane `QuadHeap push/pop churn` and the Kinds /
  non-inlined lanes in `test/perf/`; the eight QuadHeap bytecode lengths on `test/v8/drv-quadheap.mjs` (push
  185, pop 84, changeKey 221, remove 201, _siftUp 117, _siftUpAt 129, _siftDown 314, _siftDownAt 326; each
  <= 460 and pop + _siftDownAt + push + _siftUp <= 920), with teeth (every maximum - 1 exits 1) and a
  fail-on-old row on the 5df09a8 build; and the class-region pins of rule Q5 (see Consequences).
- STATISTICAL, in the witness: `QuadHeap.pop` is the 26th gated row. It shares the R^2 floor 0.958 and has
  its OWN slope band by decisions/0004 (D-08): N = 15 fits, band = median slope x [0.6, 1.4]. BinaryHeap's
  band is not reused, because the 4-ary per-level cost differs. See "Witness" below.
- REPORTED, in no script: the 1.6.0 A/B below.

**D-QH6 the preset count, and where the class is documented. SETTLED.** The family stays "twenty members":
QuadHeap is the 4-ary preset of BinaryHeap, a second exported class, not a twenty-first member. The witness
gates "twenty-six op-rows: the twenty members' rows plus the preset row `QuadHeap.pop`". It is documented
INSIDE the BinaryHeap sections of the README, llms.txt and GUIDE: no `### QuadHeap` heading, no TOC entry.
The complexity statement has ONE form: "O(log n) worst case with log_4 n levels (half of BinaryHeap's); pop
up to 4 compares per level (same total), push / changeKey-up 1 per level (half)"; complexity cells stay
`O(log n)`. Each doc that shows the class says once: forEach / iterator order is heap-array order,
unspecified and can differ from BinaryHeap's for the same inputs; the pop KEY sequence is equal; ids differ
only among equal keys. A doc that quotes a speed number takes it only from this cycle's run logs.

**D-QH7 DECLINED: an `arity` flag, `extends BinaryHeap`, a 4-ary MinMaxHeap, 8-ary and wider. SETTLED.**
LEDGER #66 records the refusals and their research (and #16 the measured "don't" for 8-ary and wider heaps);
nothing here re-litigates them and no figure of #66 is repeated. A 4-ary MinMaxHeap has no `_pos` map to save
writes in (#11), so it stays out of scope (ruling "Out of C3").

**D-QH8 out of scope, and unproven.** Not done in 1.6.0: MinMaxHeap arity, LiteBisect adoption. The list of
what no measurement of this cycle covers is in "The unproven list".

## Rule ids

Committed test comments cite the ids below; `.handoff/` is gitignored, so they are defined here.

Rulings of the C3 program (R-n):
- R-1 `export class QuadHeap` in LogN.js: a STANDALONE class (no `extends`, own copy of every method),
  appended after the last class. BinaryHeap's text and bytecode stay byte-identical.
  (amended 2026-12-27, see the end).
- R-2 The surface is BinaryHeap's: `new QuadHeap(capacity, kind = 'min')`; getters size / capacity / kind;
  `readonly arity: 4`; push, pop, peek, topKey, keyOf, has, changeKey, remove, clear, forEach,
  `[Symbol.iterator]`, `static build(kind, ids, keys, capacity)`. Same fail-closed rules and throw texts with
  the class name `QuadHeap`. No options bag, no arity validation, no snapshot / restore.
- R-3 Layout: children 4i+1..4i+4, parent (i-1)>>2, root at slot 0, hole-punching sift, slot forms
  (`_siftUpAt` / `_siftDownAt`, LEDGER #18).
- R-4 The first childless slot MUST be `((n - 2) >> 2) + 1` (the prototype's `(n + 2) >> 2` wraps negative
  at n >= 2^31 - 2 and stops sifting silently), with a boundary test.
- R-5 Gates: oracle fuzz against a reference sharing nothing; a parity test QuadHeap vs BinaryHeap (same pop
  KEY sequence; ids equal only without ties); every reject a byte-identical no-op; torture + perf + Kinds /
  non-inlined lanes (int, fractional, >= 2^31, 2^53) with one-HeapNumber teeth; ONE new gated witness row
  `QuadHeap.pop` (shared R^2 floor 0.958, OWN band by decisions/0004: N = 15 fits, median x [0.6, 1.4];
  25 -> 26 rows).
- R-6 Docs: a PRESET of BinaryHeap; the family stays "twenty members"; QuadHeap is documented INSIDE the
  BinaryHeap sections. Speed ratios are REPORTED only, from a run log of the 1.6.0 cycle, gating nothing.
- R-7 MinMaxHeap arity, LiteBisect adoption, 1.7.0 and later: OUT.

Reject-if rules of the program (RI-n), each a stop condition for the cycle:
- RI-2 A repeat A/B (quiet window or CI) does not read FASTER on push AND chg at every n, or reads any 4-ary
  cell SLOWER.
- RI-3 Any BinaryHeap bytecode length moves from push / pop / changeKey / remove / _siftUp / _siftUpAt /
  _siftDown / _siftDownAt = 185 / 84 / 221 / 201 / 117 / 129 / 182 / 194 (node v26.8.2), or any default-path
  cell reads SLOWER (inlined or non-inlined lane).
- RI-4 Any scavenge in a strict 4-ary allocation cell, or a 4-ary cell above its BinaryHeap twin.
- RI-5 The 4-ary pop witness row cannot hold the shared R^2 floor 0.958 over 1e4..1e6 in calibration.

## Witness (STATISTICAL tier)

Calibration: `.handoff/evidence/c3-g2/calib-20261207T195601Z.log` (sha8 91f0a2ec), node v26.8.2, 2026-12-07,
LogN.js e8e0d2ae, N = 15 fits per row, sweep 1e4, 3e4, 1e5, 3e5, 1e6, interleaved with the BinaryHeap.pop
control. QuadHeap.pop: median slope 8.8759 ns/level, slope range 8.3556 .. 9.3783, R^2 minimum 0.9701 and
median 0.9796, 0 of 15 below the 0.958 floor; band = 8.8759 x [0.6, 1.4] = [5.33, 12.43] (verdict HOLD).
Control BinaryHeap.pop: median slope 9.1145, 0 of 15 below the floor, band [5.76, 13.44] (OK).
Host as it was: the quiet lock read QUIET at the start only (load1 2.25 at the start, 2.99 at the end; the
baseline is 1.34). The band therefore comes from a run whose load rose during it; it moves only by LEDGER
law 7.

The 26-row strict witness run: `.handoff/evidence/c3-g2/be/witness26-20261207T202718Z.log` (sha8 ef3189ff),
lock QUIET at the start (load1 1.55 at the start, 1.35 at the end). `QuadHeap.pop` R^2 0.9942, slope 9.162
ns/level, ON-LINE inside [5.33, 12.43]; its foil, the sorted-array insert (O(n) shift), R^2 0.8497,
OFF-LINE (misses the floor, as it must).

## The 1.6.0 A/B (REPORTED tier)

Tool: `test/tools/HeapAB.mjs` (+ `HeapABChild.mjs`, `HeapABStat.mjs`; `test/HeapAB.test.mjs` pins them). In no
npm script. Columns: bhP BinaryHeap of the pre-change build P = 5df09a8 / 06f7b835, bhC BinaryHeap of the
current build C = c2d1631 / e8e0d2ae, bhT a byte-equal second copy of C, bhS the slow mutant of C, qhC
QuadHeap of C, qhS its slow mutant. Method: 3 processes per lane, interleaved columns in every round; a
ratio is a column's ns/op over its baseline's ns/op in the SAME process and round; paired rounds are
pooled per cell (18 in the inlined lane; 24, and 12 at 1e7, in the non-inlined lane). Roles: RI2 = qhC/bhC
(the 4-ary class against BinaryHeap, same build), RI3 = bhC/bhP (BinaryHeap after against before this
change), TWIN = bhT/bhC (an A/A pair), SLOW = the slow mutants (must read SLOWER). The rule (HeapABStat.mjs):
eps = max(0.03, 3 x |median(TWIN) - 1|); FASTER iff median < 1 - eps AND q3 < 1 AND every per-process median
< 1; SLOWER iff median > 1 + eps AND q1 > 1 AND every per-process median > 1; SAME otherwise; a subject cell
is VOID unless its TWIN reads SAME and every SLOW pair reads SLOWER. Min kind only.

Provenance, both lanes (one run each; `run --strict` call #1; sidecars `.prov.txt`, `.cells.txt` beside the
logs in `.handoff/evidence/c3-g2r/`): Apple M4 Pro, 12 cores, arm64, darwin 27.2.0, node v26.8.2 (v8
14.6.202.34-node.28), HEAD 9343416, tree clean, tool files HeapAB.mjs 18cd7899, HeapABStat.mjs 68addbab,
HeapABChild.mjs 63a0e5c5, BASELINE 1.34 (a file of 2026-11-29, read, not re-measured), builds P 06f7b835,
C = T e8e0d2ae, S 895a9bb6.
- inlined: `ab-inl-20261208T021804Z.log` (sha8 56517421, 497 lines), 2026-12-08 02:18:04Z .. 02:20:58Z,
  lock QUIET (load1 2.28), exit 0, `DONE mode=inl raw=270/270 subject=30 void=0 code=0`, loadavg start
  { 2.28 1.95 3.30 } end { 3.30 2.41 3.22 }, LOAD lines 2.09..3.17, 5 BUSY probes all count 0. Label: 90 of
  90 cells QUIET (limit 3.34, maximum load1_max 3.17). Tally: RI2 14 FASTER + 1 SAME; RI3 14 SAME + 1
  SLOWER; TWIN 15 SAME; SLOW 45 SLOWER.
- non-inlined: `ab-noinl-20261208T022411Z.log` (sha8 aa79fd9a, 523 lines), 02:24:11Z .. 02:26:22Z, after a
  166 s wait for a quiet window, lock QUIET (load1 2.32), exit 0, `DONE mode=noinl raw=324/324 subject=15
  void=0 code=0`, loadavg start { 2.32 2.43 3.06 } end { 1.67 2.11 2.84 }, LOAD lines 1.57..2.29. The first
  BUSY probe read `BUSY at=start count=1 detail=11941:10.9`; the four later probes read 0. The pid was NOT
  identified (gone when checked); consistent with, not proven: the quiet-lock wrapper of this run itself
  (the tool's probe excludes only its own pid; the lock's own check read QUIET). Label: 45 of 45 cells
  PRELIMINARY (the entry bounds process 0 and every cell pools all three processes; load alone would pass).
  Tally: RI3 15 SAME; TWIN 15 SAME; SLOW 15 SLOWER. The lane times no QuadHeap column (RI2 is not read there).

Label rule (maintainer ruling Q3 "Baseline + 2, or busy (Recommended)"): a cell is QUIET iff
QUIET_LOCK_HOST=quiet AND its load1_max < baseline 1.34 + 2 = 3.34 AND no BUSY entry on its
processes; this is the cycle's ruled label, looser than the suite's usual baseline + 1 = 2.34. load1
over the LOAD lines: inlined 2.09 .. 3.17, non-inlined 1.57 .. 2.29.

Run count 1 per lane. Every number below is a median of paired ratios as the CELL line prints it (6
decimals); a ratio under 1 means the first column took less time.

RI2, QuadHeap vs BinaryHeap, inlined lane, all QUIET (14 FASTER + 1 SAME):

| op | n | median | q1-q3 | eps | verdict |
|----|----|--------|-------|-----|---------|
| push | 1e3 | 0.746198 | 0.715740-0.777604 | 0.061317 | FASTER |
| push | 1e4 | 0.604830 | 0.584651-0.840295 | 0.381111 | FASTER |
| push | 1e5 | 0.669191 | 0.660342-0.688872 | 0.030000 | FASTER |
| push | 1e6 | 0.675818 | 0.659643-0.689308 | 0.030000 | FASTER |
| push | 1e7 | 0.653139 | 0.647022-0.662490 | 0.030000 | FASTER |
| pop | 1e3 | 0.936264 | 0.916233-0.962519 | 0.030000 | FASTER |
| pop | 1e4 | 0.922416 | 0.906088-0.957513 | 0.082668 | SAME |
| pop | 1e5 | 0.962319 | 0.956639-0.967568 | 0.030000 | FASTER |
| pop | 1e6 | 0.916310 | 0.890805-0.927110 | 0.030000 | FASTER |
| pop | 1e7 | 0.930459 | 0.889624-0.957282 | 0.030000 | FASTER |
| chg | 1e3 | 0.687805 | 0.670591-0.697754 | 0.030000 | FASTER |
| chg | 1e4 | 0.656851 | 0.649616-0.671964 | 0.030000 | FASTER |
| chg | 1e5 | 0.588140 | 0.580899-0.593152 | 0.030000 | FASTER |
| chg | 1e6 | 0.658787 | 0.609344-0.679856 | 0.030000 | FASTER |
| chg | 1e7 | 0.637443 | 0.620015-0.656100 | 0.030000 | FASTER |

Beside push n = 1e4: its eps is 0.381111 because its A/A twin read median 0.872963 (q1 0.692665, q3
1.132884); a twin this wide still reads SAME by the rule, through its q3 clause. The raw lines show
BinaryHeap push at 1e4 switching between about 7 and 11 ns/op (bimodal; LEDGER #66 noted the same). Beside
pop n = 1e4: the cell reads SAME (median 0.922416, eps 0.082668) because its twin read 0.972444; no ratio of
that cell is claimed anywhere.

RI3, BinaryHeap after against before this change (bhC/bhP), inlined lane, QUIET (14 SAME + 1 SLOWER):

| op | n | median | q1-q3 | eps | verdict |
|----|----|--------|-------|-----|---------|
| push | 1e3 | 0.984459 | 0.956563-1.019252 | 0.061317 | SAME |
| push | 1e4 | 0.985916 | 0.781078-1.356885 | 0.381111 | SAME |
| push | 1e5 | 1.004789 | 0.991000-1.019776 | 0.030000 | SAME |
| push | 1e6 | 1.002510 | 0.987288-1.023878 | 0.030000 | SAME |
| push | 1e7 | 1.000938 | 0.990006-1.010181 | 0.030000 | SAME |
| pop | 1e3 | 1.038135 | 1.016205-1.060655 | 0.030000 | SLOWER |
| pop | 1e4 | 1.009025 | 0.954261-1.050562 | 0.082668 | SAME |
| pop | 1e5 | 0.998640 | 0.993318-1.006713 | 0.030000 | SAME |
| pop | 1e6 | 0.993433 | 0.976111-1.016936 | 0.030000 | SAME |
| pop | 1e7 | 1.018752 | 0.990697-1.039599 | 0.030000 | SAME |
| chg | 1e3 | 1.003435 | 0.990477-1.011862 | 0.030000 | SAME |
| chg | 1e4 | 0.998178 | 0.978086-1.018203 | 0.030000 | SAME |
| chg | 1e5 | 0.999917 | 0.991557-1.012765 | 0.030000 | SAME |
| chg | 1e6 | 0.993698 | 0.953667-1.039702 | 0.030000 | SAME |
| chg | 1e7 | 1.019503 | 0.994998-1.038044 | 0.030000 | SAME |

RI3, non-inlined lane, PRELIMINARY (BUSY entry above), 15 cells, all SAME:

| op | n | median | q1-q3 | eps | verdict |
|----|----|--------|-------|-----|---------|
| push | 1e3 | 1.006961 | 0.964641-1.033774 | 0.088578 | SAME |
| push | 1e4 | 1.008356 | 0.963995-1.043484 | 0.072693 | SAME |
| push | 1e5 | 1.003534 | 0.987363-1.012763 | 0.030000 | SAME |
| push | 1e6 | 1.008122 | 0.993406-1.022383 | 0.030000 | SAME |
| push | 1e7 | 0.996379 | 0.981472-1.002398 | 0.030000 | SAME |
| pop | 1e3 | 1.004903 | 0.997232-1.019431 | 0.030000 | SAME |
| pop | 1e4 | 0.992785 | 0.960735-1.020257 | 0.030000 | SAME |
| pop | 1e5 | 1.001573 | 0.994313-1.007615 | 0.030000 | SAME |
| pop | 1e6 | 0.997073 | 0.988595-1.010702 | 0.030000 | SAME |
| pop | 1e7 | 0.995601 | 0.985367-1.002884 | 0.030000 | SAME |
| chg | 1e3 | 0.998481 | 0.988561-1.005227 | 0.030000 | SAME |
| chg | 1e4 | 1.006488 | 0.996441-1.011122 | 0.030000 | SAME |
| chg | 1e5 | 0.999911 | 0.994076-1.010509 | 0.030000 | SAME |
| chg | 1e6 | 1.004528 | 0.995367-1.013629 | 0.030000 | SAME |
| chg | 1e7 | 0.997547 | 0.994963-1.000433 | 0.030000 | SAME |

## The SLOWER cell and RI3-ARR (REPORTED tier)

Beside the one SLOWER cell (inlined, pop, n = 1000, bhC/bhP: median 1.038135, q1 1.016205, q3 1.060655, count
18, process medians 1.047221 / 1.046116 / 1.019612, load1_max 2.60): fired by the letter on one cell of 30;
ruled not attributable to the packaging (ruling Q-R1). Its A/A twin read 1.000208 (SAME); its slow controls
read 1.399962, 1.715025 and 1.436403 (all SLOWER), so the cell was not VOID. RI-3 therefore FIRED by its
letter, and the ruling says what that means (below). The cell stays SLOWER in this record.

Research run RI3-ARR (one run, a NEW measurement, REPORTED, gates nothing):
`.handoff/research/2026-12-08-c3-ri3/out/timed-20261208T031822Z.log` (sha8 fb0edbeb, 2144 lines). 2026-12-08
03:18:22Z, `run --strict` call #1 after a 316 s wait, lock QUIET (load1 2.24, baseline 1.34 read), exit 0,
`XDONE raw=1512/1512`, 342 s, loadavg start { 2.24 4.97 6.01 } end { 1.52 2.69 4.57 }, load1 maximum over
rounds 2.72 (limit 3.34), 8 busy probes all 0, label QUIET. Apple M4 Pro, arm64, darwin 27.2.0, node
v26.8.2; 7 arrangements x 6 processes x 12 rounds, n = 1000, 2^20 ops per batch, pop reported here; builds P
5df09a8 / 06f7b835, C c2d1631 / e8e0d2ae, S 895a9bb6, D 350eee49 (C without its QuadHeap block), P2 a
byte-equal copy of P, T a byte-equal copy of C; the probe child is a generated copy (d97a352f, the anchor
patch included; its kernel region is asserted byte-equal to HeapABChild.mjs 63a0e5c5). 72 paired ratios per
pair; the slow control held in every arm (pop 1.404 .. 1.513). Pre-registered outcome line:
`outcome=EXCURSION other_nonzero_pop_pairs=none void=none`.

| arrangement | pair | median | q1-q3 | band |
|-------------|------|--------|-------|------|
| R  harness arrangement | C/P | 1.003231 | 0.969425-1.034544 | ZERO |
| R | T/P ; T/C | 1.002386 ; 1.007037 | 0.977711-1.033830 ; 0.982802-1.046770 | ZERO |
| W  builds swapped between slots 0 / 1 | C/P | 1.010818 | 0.979827-1.037193 | ZERO |
| W | P2/P | 1.008724 | 0.976531-1.039816 | ZERO |
| L  load order swapped | C/P | 0.996167 | 0.958524-1.019355 | ZERO |
| PP byte-equal P in the firing slot | P2/P | 0.995768 | 0.968912-1.040209 | ZERO |
| PP | C/P | 0.993500 | 0.966666-1.020785 | ZERO |
| D  C without its QuadHeap block, slot 1 | D/P | 0.999320 | 0.979006-1.029674 | ZERO |
| D | C/P ; C/D | 1.001411 ; 0.999545 | 0.976129-1.030256 ; 0.971109-1.020493 | ZERO |
| 1C QuadHeap never constructed | C/P | 0.994873 | 0.960680-1.034086 | ZERO |
| A  R plus anchored heaps (one live heap per class) | C/P | 1.006486 | 0.981701-1.033367 | ZERO |

Reading: C/P over the seven arrangements lies between 0.9935 and 1.0108, none beyond 2%, none SLOWER by the
rule. Untimed facts (node v26.8.2, V8 14.6.202.34-node.28, a PRELIMINARY host, no speed read): the final
optimized code of the pop kernels of builds P, C and T is instruction-identical -- 369 instructions, 1476 B,
the same two inlined bodies (pop, _siftDownAt), 27 deopt points, only one or two embedded constants differ;
the slow mutant differs in 411 lines, so the comparison can see a difference. Process medians of byte-equal
pairs range 0.948 .. 1.047 (12 rounds each): a single process is good to about +-5% here, the size of the
firing cell's three process medians. A post-hoc resample (not pre-registered) cut harness-shaped sub-cells
(3 processes x 6 rounds) out of the log: 7 of 840 read SLOWER or FASTER by the rule (4 SLOWER, 3
FASTER); four of the 7 are on byte-equal pairs (three of the 4 SLOWER, one FASTER); |median - 1|
reaches 0.0547 over all 840 and 0.0540 on a byte-equal pair; overlapping sub-cells, an existence
proof that the rule can fire on identical code at this cell, not a rate.

Limits (law 8): an offset of 2% or more at this cell is contradicted by the table; an offset under about
1.5% is NOT excluded (resolution about +-1%). One host, one run. n = 1000, min kind, inlined only. The
probe child is a generated copy, so a placement effect of the real harness child is not excluded and a
non-reproduction is weaker than a reproduction would have been. The instruction-identical optimized code
(369 instructions, 1476 B) is an UNTIMED fact from a PRELIMINARY host.

## The re-tier transient (REPORTED tier)

The cells at n <= 1e4 include a re-tier transient (about 12% of a pop batch at n = 1e3 in RI3-ARR, an
unpaired reading; not measured at 1e4 and above). RI3-ARR arm R medians over the three slots were 18.216 .. 18.353
ns/op against 16.122 .. 16.199 in arm A (the anchored arm), unpaired across arms. Why: the harness creates
each column's only heap per round and drops it before `gc()`; its hidden class dies with it, V8 clears the
optimized code and feedback that name it (`embedded weak objects cleared`, 388 such lines in 8 traced
rounds), and every timed batch recompiles its kernel (Maglev OSR, then TurboFan) INSIDE the timed window.
Both columns of a ratio pay it, so the direction of a ratio is not in doubt at n = 1e3 and 1e4 (RI2 cells),
its size is. Every doc sentence at those n carries the caveat "includes a re-tier transient of the harness;
its size is not measured for this pair".

Owed after 1.6.0 and NOT done (rulings Q-R2 and Q-R3): ONE later unit that fixes the harness (the anchor:
one live heap per class per process) and the BUSY probe (it counts its own launcher: it must exclude the
parent chain, as the RI3-ARR probe already does), and re-pins the three tool shas.

Done on 2026-12-09 in commit eaf51aa: see "Amendment 2026-12-09" at the end of this file.

## Verdicts and rulings (maintainer, 2026-12-08, verbatim)

- R1 "Not fired: 10 of 10 FASTER" -- RI-2 on the push and chg cells (5 + 5) of the inlined lane.
- R2 "Not fired: 0 SLOWER" -- RI-2: no RI2 cell reads SLOWER.
- R4 "Fired, stop and investigate" -- RI-3: one default-path cell (inlined pop n = 1000) reads SLOWER; the
  program stopped and the research above was run.
- R5 "Not fired, accept PRELIMINARY" -- the non-inlined lane stands with its PRELIMINARY label.
- Q-R1 "Not attributable, C3 proceeds (Recommended)" -- RI-3 is recorded as fired by the letter on one cell
  of 30 and ruled not attributable to the packaging; the cell stays SLOWER; this ADR and LEDGER #68 record it.
- Q-R2 "Disclose now, fix later (Recommended)" -- the re-tier transient is disclosed here and in LEDGER #68;
  the small-n speed sentences carry its caveat; the fix is a later unit.
- Q-R3 "With the harness fix unit (Recommended)" -- the BUSY-probe fix rides with Q-R2's anchor fix; R5 stands.
- Q-R4 "ADR 0023 and LEDGER only (Recommended)" -- RI3-ARR numbers appear in this ADR and LEDGER.md with
  provenance and limits, and never in README, llms.txt, CHANGELOG or GUIDE.
- Q-P1 "New entry #67" -- the int32 wrap of D-QH4 is its own LEDGER entry.

## Harness notes (no numbers)

- The `check` lane's scavenge row (R12) is a scavenge COUNT over 2^18 ops of each inlined kernel, with a
  teeth kernel that must scavenge; it is not a bytes-per-op claim.
- In the controls-only `pilot` mode the inlined bhP column runs unclocked, and that cannot be observed in its
  log: a design gap, not a finding. The pilot is harness evidence only and is never quoted.

## The unproven list

Not covered by any measurement of this cycle: max kind; x64 / small-cache hosts; a hosted-CI repeat; a second
run; n above 1e7; cache-aligned layout; QuadHeap non-inlined timing; changeKey up-only / down-only; remove,
hold, churn, cold; a one-class process; why the larger QuadHeap changeKey mutant boxes. Specific to
RI3-ARR: an offset under about 1.5% at inlined pop n = 1e3; the per-round optimize events left in its
anchored arm (20-33 per round on other functions, not traced further).

## Consequences

- (amended 2026-12-27, see the end) BinaryHeap gains no code, no flag and no new bytes; its text pin
  (5df09a8) and its eight bytecode lengths stay the guard. A deliberate change of BinaryHeap moves those
  constants in the same commit, with the reason.
- (amended 2026-12-27, see the end) Rule Q5 (`test/HeapAB.test.mjs`, rows R8): the live BinaryHeap and
  QuadHeap class regions must hash to the
  region constants `BH_REGION_SHA256` / `QH_REGION_SHA256` in `test/tools/HeapAB.mjs`, which are the hashes
  of build C = c2d1631 / e8e0d2ae that the A/B measured. A later change to EITHER class text turns that row
  red, and the way out is not an edit of the constants alone: re-run the A/B (the two lanes, through the
  quiet lock) and re-pin, which also re-pins the tool shas, before any README speed sentence stays true; the
  sentences name the build they were measured on.
- A change to the QuadHeap hot bodies moves the eight lengths of `drv-quadheap.mjs` (LiteUtils section (i));
  the witness band moves only by LEDGER law 7 and ADR 0004; the three torture lanes stay at k = 0.
- Every statement of speed in a doc is REPORTED: one host, one run, gates nothing, with the unproven list.
- The family has a second exported heap class and the same twenty members; the cost is more code in the
  module, not a new member's worth of surface.

## Amendment 2026-12-09 (after 1.6.0, commit eaf51aa)

The harness unit owed above landed in eaf51aa. Rulings (maintainer, verbatim): Q-H1 "Ship as a 1.6.1
patch"; Q-H2 "One new strict A/B later". Nothing was timed in that unit.

- `test/tools/HeapABChild.mjs` (sha8 241b1f0c) exports `HOLD_N` (8), `bindBuilds(P, C, T, S, lane)` and
  `heldOf()`. The child holds one EMPTY capacity-8 heap per kernel column for the life of the process
  (6 in lanes inl and scav, 4 in noinl), made before the lane runs. A round's own heap is still dropped
  before `gc()`; a held heap of the same class is not.
- `test/tools/HeapAB.mjs` (sha8 58500eeb) exports `PS_ARGS` (it adds the ppid column) and the pure
  `busyOf(psText, ownPid)`. The BUSY probe skips its own ancestor chain; its detail reads
  `<pid:pcpu,..|none> self=<chain> skipped=<busy ancestors|none>`. A busy ancestor is printed in
  `skipped=` and not counted (ruling Q-R3). Its UNPROVEN list gained one line: no family-wise guard
  (the verdict rule is applied to each cell on its own; no number).
- `test/tools/HeapABStat.mjs` (68addbab) and `test/HeapAB.test.mjs` (f35cc385) are unchanged.
- "Re-pins the three tool shas" above: no tracked file pins a tool sha (the tool prints its shas in its
  PROV lines), so nothing was re-pinned; the new shas are the two named above and the unchanged third.
  18cd7899 / 68addbab / 63a0e5c5 in "The 1.6.0 A/B" and in the RI3-ARR paragraph are the record of the
  spent 1.6.0 runs and stay.
- The next strict A/B (Q-H2) is a NEW measurement, REPORTED tier, with its own pre-registration. It is
  not comparable cell for cell with the logs above, and this amendment states no figure and does not
  say that the re-tier transient is gone or smaller.
- The spent non-inlined log reads `BUSY at=start count=1 detail=11941:10.9` (its line 35; the four later
  probes read count=0). It records neither the tool's pid nor any ancestor pid, so it cannot show
  whether pid 11941 was an ancestor. From eaf51aa on, `self=` and `skipped=` answer that.
- Gates: `test/HeapABFix.test.mjs` (32 tests at this writing; 18 at eaf51aa).

## Amendment 2026-12-27 (BHQ-LEN -- a length door in both `build` methods, no A/B)

Ruling (maintainer, verbatim). Question: "Do you approve fixing the length check in both heaps for 1.6.6
without repeating the heap speed test, and recording that exception in the design notes?" Answer: "yes".

What changed. `BinaryHeap.build` and `QuadHeap.build` took a negative or fractional `length` as the heap's
size. Each now tests, after the capacity test, that the count is an integer and not negative, and throws a
RangeError with its own class name before it reads an entry; `_n = count | 0` turns -0 into 0. The doc
comment of each `build` names the rule. This is the one exception to "BinaryHeap's bytes are untouched"
(D-QH1, R-1) and to the Consequences line "BinaryHeap gains no code, no flag and no new bytes".

No A/B was run. That is acceptable here because the check runs once per `build` call, the A/B kernels never
call `build`, and all class text outside `build` and its doc comment equals 5df09a8 for BinaryHeap
(`test/BinaryHeapPin.test.mjs`) and c2d1631 for both heaps (`test/HeapAB.test.mjs`, rows R8). The A/B
figures above describe build c2d1631. For the live classes only this is claimed: the same text outside
`build`. No speed claim is made for the new code.

Scope. The exception covers this change only. Rule Q5 stands: any later red of the R8 rows, a row that pins
only the live constants included, is Q5 again (re-run the A/B or get a new maintainer ruling).

Where the constants live now. `test/tools/HeapAB.mjs` is byte-identical and keeps the c2d1631 region hashes
(`BH_REGION_SHA256` / `QH_REGION_SHA256`). The hashes of the live regions and of the regions without `build`
are in `test/HeapAB.test.mjs` (`BH_LIVE_SHA256`, `QH_LIVE_SHA256`, `BH_REST_SHA256`, `QH_REST_SHA256`).
`test/BinaryHeapPin.test.mjs` pins the live BinaryHeap region, the 5df09a8 region and the rest.
`test/tools/CutBuild.mjs` cuts `build` out of a class text. It counts braces as text, so an unpaired brace in
a comment or string of `build` can mislead it; the whole-region pins cover that text.

The D-QH2 gate, `test/QuadHeap.test.mjs` A6, is 20 throwing calls now (the new one is a bad build length)
and 5 quiet no-ops.

## Amendment 2026-12-30 (FE-DOC -- two comments per heap, no code)

Ruling (maintainer). Question: "The wrong forEach comment also sits in BinaryHeap and QuadHeap, in LogN.js. Their
class text is frozen by test pins (decisions/0023, SETTLED), comments included, and the 1.6.6 exception covered only
`build`. May I correct four comment passages there (two per heap), with no code change, by updating the pins and
recording a dated exception in decisions/0023?" Answer (the option chosen): "Yes, comments only (Recommended)".

What changed. The comment of `forEach` called the scan allocation-free, and the comment of `[Symbol.iterator]`
called `forEach` the alloc-free scan. Both now say what is true. No code byte of either class changed, so no A/B
was run.

How the exception is held. `test/tools/ForEachDoc.mjs` holds the old and the new text of the two passages. It puts
the old text back, and the result without `build` is still 5df09a8 for BinaryHeap and c2d1631 for both heaps. The
hashes of the live regions moved; the hashes of the regions without `build` did not. Scope: these four passages
only. Rule Q5 stands.
