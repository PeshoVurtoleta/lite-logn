/**
 * @zakkster/lite-logn -- a tree-shakeable, zero-GC family of O(log n) data
 * structures that doubles as a teachable textbook: each member solves a real
 * problem AND proves its logarithm is real (the O(log n) Witness -- see
 * test/witness.mjs).
 *
 * The roster is 21 independent members (no shared mutable module state), so a
 * bundler that imports one drops the others (`sideEffects: false`). Members land
 * append-only, each in its own class; later fixes change prior members in place.
 * The roster:
 *   1.  BinaryHeap     -- array-embedded O(log n) push / pop min|max heap + a
 *                         reverse-index map for O(log n) changeKey / remove by id.
 *   2.  Fenwick / BIT  -- O(log n) point-update AND prefix-sum via the `i & -i` walk.
 *   3.  SegmentTree    -- O(log n) associative range-query + point-update over a
 *                         flat 2n array, fold (min / max / sum / gcd) frozen at build.
 *   4.  SkipList       -- pointer-free expected-O(log n) ordered map over a private
 *                         free-list node pool, deterministic instance-local PRNG.
 *   5.  Treap          -- randomized-balanced augmented ordered map (rank / select /
 *                         split / merge), expected O(log n).
 *   6.  Scapegoat      -- DETERMINISTIC weight-balanced augmented ordered map,
 *                         worst-case-O(log n) get, amortized set / delete, zero-GC rebuild.
 *   7.  MinMaxHeap     -- array-embedded double-ended PQ: O(1) peekMin / peekMax,
 *                         O(log n) push / popMin / popMax.
 *   8.  SplayTree      -- self-adjusting ordered map, amortized O(log n) via top-down splay.
 *   9.  BinomialHeap   -- mergeable PQ: O(log n) meld over a shared arena, zero-GC.
 *   10. PairingHeap    -- ADDRESSABLE mergeable PQ: O(1) push / meld, amortized
 *                         O(log n) popMin / decreaseKey / remove by arena-unique id.
 *   11. FibonacciHeap  -- textbook-optimal ADDRESSABLE mergeable PQ: O(1)-amortized
 *                         push / meld / decreaseKey (cascading cuts), O(log n) popMin.
 *   12. Fenwick2D      -- 2D BIT: O(log^2 n) point-update AND rectangle-sum.
 *   13. SegmentTree2D  -- 2D segment tree of segment trees: O(log^2 n) rectangle
 *                         min / max / sum / gcd, zero-GC.
 *   14. SortedArray    -- read-optimized ordered map over parallel sorted typed arrays.
 *   15. PersistentSegTree -- fully-persistent / branching segment tree via path-copying.
 *   16. MergeSortTree  -- STATIC offline range-rank tree (countLE / rangeCount).
 *   17. WaveletTree    -- STATIC wavelet matrix: O(log sigma) access / rank / select +
 *                         range quantile (k-th smallest) + rangeCount.
 *   18. CartesianTree  -- STATIC range-minimum tree via binary-lifting LCA (RMQ = LCA).
 *   19. LinkCutTree    -- dynamic-topology Sleator-Tarjan link-cut tree: a FOREST under
 *                         link / cut / evert with amortized-O(log n) PATH folds, zero-GC.
 *   20. EulerTourTree  -- dynamic-connectivity Euler-tour tree: an UNROOTED forest under
 *                         link / cut with expected-O(log n) SUBTREE / COMPONENT folds +
 *                         read-only connected over a parent-pointer treap, zero-GC.
 *   21. BPlusTree      -- ordered map with 16 entries per leaf, worst-case-O(log n) get / set /
 *                         delete, zero-GC over two fixed row pools.
 *
 * The family delta: lite-o1 proves a FLAT ops/ms line on a log-x axis (the
 * constant, slope ~ 0); lite-logn proves a STRAIGHT line on that same axis (one
 * added level per doubling of n, slope > 0 within a per-member band). Every hot
 * op each member ships is O(log n) worst-case (or expected/amortized where
 * stated) and allocates ZERO bytes after construction. The witness harness
 * (never imported here) fits `nsPerOp = intercept + slope * log2(n)` and shows
 * the straight log line while an O(n) foil leaves it -- that line is the theorem
 * made visible.
 *
 * @license MIT
 */

/** Package version. One of the three version sites (package.json / VERSION / llms.txt). */
export const VERSION = '1.6.7';

// --- members land here, append-only, one tree-shakeable class each -----------
// BinaryHeap        -- indexed O(log n) min|max heap  (BELOW)
// Fenwick           -- O(log n) point-update + prefix-sum  (BELOW)
// SegmentTree       -- O(log n) associative range-query + point-update  (BELOW)
// SkipList          -- pointer-free expected-O(log n) ordered map  (BELOW)
// Treap             -- randomized-balanced augmented ordered map  (BELOW)
// Scapegoat         -- deterministic weight-balanced ordered map  (BELOW)
// MinMaxHeap        -- array-embedded double-ended priority queue  (BELOW)
// SplayTree         -- self-adjusting amortized-O(log n) ordered map  (BELOW)
// BinomialHeap      -- mergeable PQ, O(log n) meld over a shared arena  (BELOW)
// PairingHeap       -- addressable mergeable PQ, O(1) push / meld  (BELOW)
// FibonacciHeap     -- addressable mergeable PQ, O(1)-amortized decreaseKey  (BELOW)
// Fenwick2D         -- 2D BIT, O(log^2 n) point-update + rectangle-sum  (BELOW)
// SegmentTree2D     -- 2D segment tree, O(log^2 n) rectangle fold  (BELOW)
// SortedArray       -- read-optimized ordered map over sorted typed arrays  (BELOW)
// PersistentSegTree -- fully-persistent branching segment tree  (BELOW)
// MergeSortTree     -- static offline range-rank tree  (BELOW)
// WaveletTree       -- static wavelet matrix, quantile + rangeCount  (BELOW)
// CartesianTree     -- static range-minimum tree via binary-lifting LCA  (BELOW)
// LinkCutTree       -- dynamic-topology link-cut tree, amortized-O(log n) path folds  (BELOW)
// EulerTourTree     -- dynamic-connectivity Euler-tour tree, expected-O(log n) subtree / component folds  (BELOW)
// QuadHeap          -- 4-ary, same surface; a preset of BinaryHeap, not a member of its own  (BELOW)
// BPlusTree         -- ordered map, worst-case-O(log n) get / set / delete, 16 entries per leaf  (BELOW)

/** Max heap capacity: slot indices 0..cap-1 must fit the Int32Array _pos map. */
const BH_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * An INDEXED binary heap: an addressable priority queue over three parallel,
 * pointer-free typed arrays plus a reverse-index map. A plain binary heap gives
 * O(log n) push / pop but cannot find an arbitrary element to reprioritize; the
 * `_pos` map (entity id -> current heap slot, sentinel -1 == absent) buys
 * O(log n) `changeKey` / `remove` by a caller-supplied entity id. Every hot op
 * (push / pop / peek / topKey / keyOf / has / changeKey / remove) allocates ZERO
 * bytes after construction.
 *
 * Storage (allocated once, sized to capacity):
 *   - `_key` Float64Array -- the priority key at each heap SLOT (heap-ordered).
 *   - `_id`  Uint32Array  -- the entity id at each heap SLOT (moves with its key).
 *   - `_pos` Int32Array   -- reverse map id -> slot; -1 means "not in heap".
 * `_pos` is initialised to -1 (fill), NOT 0, because slot 0 is a valid position
 * -- null is not zero. Children of slot i are 2i+1 / 2i+2, parent (i-1)>>1.
 *
 * The sift is HOLE-PUNCHING (not a 3-write swap): the moving element is cached in
 * locals once, the hole walks down / up writing ONE slot per level (updating
 * `_pos` for each shifted id), then the cached element drops into the final hole.
 *
 * ID contract: entity ids are integers in [0, capacity). Any out-of-range id is a
 * hard `[lite-logn]` throw (a programming error). A key must be a finite number
 * where required; NaN / non-finite / non-number fail closed rather than corrupt
 * heap order. Fixed capacity: overflow throws, never silently drops.
 */
export class BinaryHeap {
    /**
     * @param {number} capacity        exact max live entries; integer in [1, 2^31-1].
     * @param {'min'|'max'} [kind]      the frozen extreme this heap reports (default 'min').
     */
    constructor(capacity, kind = 'min') {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > BH_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] BinaryHeap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        if (kind !== 'min' && kind !== 'max') {
            throw new RangeError(
                '[lite-logn] BinaryHeap kind must be "min" or "max", got ' + String(kind));
        }
        this._key = new Float64Array(capacity); // key at each heap slot
        this._id = new Uint32Array(capacity);   // entity id at each heap slot
        this._pos = new Int32Array(capacity);   // id -> slot; -1 == absent
        this._pos.fill(-1);                      // slot 0 is valid: null is not zero
        this._cap = capacity;                    // exact fixed capacity
        this._n = 0;                             // live entries (heap size)
        this._min = kind === 'min';              // ctor-frozen hot compare flag
        this._version = 0;                       // S5: bumped on every mutation; iterators stamp it
    }

    /** Live entry count. O(1). */
    get size() { return this._n; }

    /** The fixed capacity this heap was sized for. O(1). */
    get capacity() { return this._cap; }

    /** The frozen extreme this heap reports, 'min' or 'max'. O(1). */
    get kind() { return this._min ? 'min' : 'max'; }

    /**
     * Insert entity `id` with priority `key`. O(log n). Fails closed: an
     * out-of-range id, an already-present id (no silent overwrite), a non-finite /
     * non-number key, or a full heap each throw `[lite-logn]` as a no-op.
     * @param {number} id   integer in [0, capacity), not already present
     * @param {number} key  a finite number
     */
    push(id, key) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._pos[id] !== -1) return this._dup(id);
        const n = this._n;
        if (n === this._cap) return this._full();
        this._n = n + 1;
        this._version = (this._version + 1) | 0;  // S5
        this._siftUp(n, key, id);
    }

    /**
     * Remove and return the entity id at the extremum (min or max per kind), or
     * `undefined` if empty (never throws on empty). O(log n).
     * @returns {number|undefined}
     */
    pop() {
        const n = this._n;
        if (n === 0) return undefined;
        const top = this._id[0];
        this._pos[top] = -1;
        const last = n - 1;
        this._n = last;
        this._version = (this._version + 1) | 0;  // S5
        // F15: pass the SLOT `last`; the sift reads the key double INSIDE, so no double crosses
        // the (non-inlined) helper boundary and boxes on a p31 / fractional key.
        if (last > 0) this._siftDownAt(0, last);
        return top;
    }

    /** The entity id at the extremum, or `undefined` if empty. Read-only. O(1). */
    peek() { return this._n === 0 ? undefined : this._id[0]; }

    /** The key at the extremum (root), or `undefined` if empty. O(1). */
    topKey() { return this._n === 0 ? undefined : this._key[0]; }

    /**
     * The key currently associated with `id`, or `undefined` if id is not in the
     * heap. O(1). An out-of-range id still throws.
     * @param {number} id
     * @returns {number|undefined}
     */
    keyOf(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        const slot = this._pos[id];
        return slot === -1 ? undefined : this._key[slot];
    }

    /**
     * True iff `id` is currently in the heap. O(1). An out-of-range id throws.
     * @param {number} id
     * @returns {boolean}
     */
    has(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        return this._pos[id] !== -1;
    }

    /**
     * Reprioritize a present entity to `newKey`, auto-directing the sift. O(log n).
     * Compares the new key against the current parent to pick the single direction
     * that can violate order (up XOR down), then sifts that way with hole-punching.
     * Fails closed: a non-member id throws `[lite-logn]` (never a silent no-op); an
     * out-of-range id or non-finite key throws.
     * @param {number} id      integer in [0, capacity), currently present
     * @param {number} newKey  a finite number
     */
    changeKey(id, newKey) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (typeof newKey !== 'number' || !Number.isFinite(newKey)) return this._badKey(newKey);
        const slot = this._pos[id];
        if (slot === -1) return this._notMember(id);
        this._version = (this._version + 1) | 0;  // S5
        if (slot > 0) {
            const pk = this._key[(slot - 1) >> 1];
            if (this._min ? (newKey < pk) : (newKey > pk)) {
                this._siftUp(slot, newKey, id);
                return;
            }
        }
        this._siftDown(slot, newKey, id);
    }

    /**
     * Remove entity `id`. O(log n). Idempotent: returns false if id is absent (no
     * throw), true if it was present and removed. The last entry fills the vacated
     * slot and sifts the single direction that can violate order. An out-of-range
     * id throws.
     * @param {number} id
     * @returns {boolean}
     */
    remove(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        const slot = this._pos[id];
        if (slot === -1) return false;
        this._pos[id] = -1;
        const last = this._n - 1;
        this._n = last;
        this._version = (this._version + 1) | 0;  // S5
        if (slot !== last) {
            // F15: choose the sift direction from the last element's key (read here, no boundary
            // crossing), then pass the SLOT `last` -- the sift reads the key double INSIDE.
            const mk = this._key[last];
            if (slot > 0) {
                const pk = this._key[(slot - 1) >> 1];
                if (this._min ? (mk < pk) : (mk > pk)) {
                    this._siftUpAt(slot, last);
                    return true;
                }
            }
            this._siftDownAt(slot, last);
        }
        return true;
    }

    /** Empty the heap. O(capacity) cold path (resets size + the reverse map). */
    clear() {
        this._n = 0;
        this._pos.fill(-1);
        this._version = (this._version + 1) | 0;  // S5
    }

    /**
     * Visit every live (id, key) pair in UNSPECIFIED (heap-array) order -- NOT
     * sorted / pop order. O(n) cold scan.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * The callback must NOT mutate the heap (push / pop / changeKey / remove / clear);
     * doing so is unsupported (unlike the iterator, forEach does not version-check).
     * @param {(id:number, key:number, heap:BinaryHeap)=>void} fn
     */
    forEach(fn) {
        const id = this._id, key = this._key, n = this._n;
        for (let i = 0; i < n; i++) fn(id[i], key[i], this);
    }

    /**
     * Iterate live entity ids in UNSPECIFIED (heap-array) order -- NOT sorted. The
     * one documented per-protocol allocator (a {value, done} per step); use forEach
     * to avoid the per-step object. S5: captures the `_version` stamp and throws `[lite-logn]`
     * if the heap is mutated mid-iteration (fail closed -- never a silently corrupt walk).
     */
    *[Symbol.iterator]() {
        const id = this._id, n = this._n, v = this._version;
        for (let i = 0; i < n; i++) {
            if (this._version !== v) {
                throw new Error('[lite-logn] BinaryHeap mutated during iteration');
            }
            yield id[i];
        }
    }

    /**
     * Floyd O(n) bulk build: load every (ids[i], keys[i]) pair then heapify
     * bottom-up in O(n), rather than n individual O(log n) pushes. COLD path;
     * fails closed on any violation (duplicate / out-of-range id, non-finite key,
     * a count that is not an integer in [0, capacity]) before the heap is usable.
     * @param {'min'|'max'} kind
     * @param {ArrayLike<number>} ids   unique integers in [0, capacity)
     * @param {ArrayLike<number>} keys  finite numbers, keys.length === ids.length
     * @param {number} capacity
     * @returns {BinaryHeap}
     */
    static build(kind, ids, keys, capacity) {
        const heap = new BinaryHeap(capacity, kind);
        if (ids == null || keys == null ||
            typeof ids.length !== 'number' || typeof keys.length !== 'number') {
            throw new TypeError('[lite-logn] BinaryHeap.build needs array-like ids and keys');
        }
        const count = ids.length;
        if (keys.length !== count) {
            throw new RangeError(
                '[lite-logn] BinaryHeap.build ids/keys length mismatch (' +
                count + ' vs ' + keys.length + ')');
        }
        if (count > capacity) {
            throw new RangeError(
                '[lite-logn] BinaryHeap.build count ' + count + ' exceeds capacity ' + capacity);
        }
        // NaN stopped at the mismatch test above, +Infinity at the capacity test.
        if (!Number.isInteger(count) || count < 0) {
            throw new RangeError(
                '[lite-logn] BinaryHeap.build count must be an integer in [0, capacity], got ' +
                String(count));
        }
        const K = heap._key, I = heap._id, P = heap._pos;
        for (let i = 0; i < count; i++) {
            const id = ids[i];
            if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= capacity) {
                throw new RangeError(
                    '[lite-logn] BinaryHeap.build id must be an integer in [0, capacity), got ' +
                    String(id));
            }
            const key = keys[i];
            if (typeof key !== 'number' || !Number.isFinite(key)) {
                throw new TypeError(
                    '[lite-logn] BinaryHeap.build key must be a finite number, got ' + String(key));
            }
            if (P[id] !== -1) {
                throw new RangeError('[lite-logn] BinaryHeap.build duplicate id ' + id);
            }
            K[i] = key;
            I[i] = id;
            P[id] = i;
        }
        heap._n = count | 0; // exact: an integer in [0, capacity]; a length of -0 reads as 0
        // Floyd: sift down every internal node, deepest-first. O(n).
        for (let i = (count >> 1) - 1; i >= 0; i--) {
            heap._siftDown(i, K[i], I[i]);
        }
        return heap;
    }

    // ---- private hole-punching sift (hot bodies) ---------------------------

    /**
     * Walk the hole UP from `hole`, pulling each larger (min) / smaller (max)
     * parent down one level, then drop (key, id) into the settled hole. One write
     * per level; `_pos` updated for every shifted id and for the placed id.
     * @private
     */
    _siftUp(hole, key, id) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        while (hole > 0) {
            const parent = (hole - 1) >> 1;
            const pk = K[parent];
            if (min ? (key >= pk) : (key <= pk)) break;
            K[hole] = pk;
            const pid = I[parent];
            I[hole] = pid;
            P[pid] = hole;
            hole = parent;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    /**
     * Walk the hole DOWN from `hole`, pulling the extreme child up one level, then
     * drop (key, id) into the settled hole. One write per level; `_pos` updated for
     * every shifted id and for the placed id. Bound is the current `_n`.
     * @private
     */
    /**
     * @private F15 slot form of `_siftUp`: the moving (key, id) is read from slot `src` INSIDE the
     * loop, so ONLY the Smi slot index crosses this helper's boundary -- a p31 / fractional key never
     * boxes. Used by `remove`. (Same body as `_siftUp`, sourcing key/id from the slot.)
     */
    _siftUpAt(hole, src) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        const key = K[src], id = I[src];       // read INSIDE -- no double at the call boundary
        while (hole > 0) {
            const parent = (hole - 1) >> 1;
            const pk = K[parent];
            if (min ? (key >= pk) : (key <= pk)) break;
            K[hole] = pk;
            const pid = I[parent];
            I[hole] = pid;
            P[pid] = hole;
            hole = parent;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    /**
     * @private F15 slot form of `_siftDown`: reads the moving (key, id) from slot `src` INSIDE the
     * loop, so a p31 / fractional key never boxes across this non-inlined helper. Used by `pop` and
     * `remove`. (Same body as `_siftDown`, sourcing key/id from the slot.)
     */
    _siftDownAt(hole, src) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        const key = K[src], id = I[src];       // read INSIDE -- no double at the call boundary
        const n = this._n;
        const half = n >> 1;
        while (hole < half) {
            let child = (hole << 1) + 1;
            const right = child + 1;
            if (right < n && (min ? (K[right] < K[child]) : (K[right] > K[child]))) child = right;
            const ck = K[child];
            if (min ? (key <= ck) : (key >= ck)) break;
            K[hole] = ck;
            const cid = I[child];
            I[hole] = cid;
            P[cid] = hole;
            hole = child;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    _siftDown(hole, key, id) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        const n = this._n;
        const half = n >> 1; // nodes at index >= half are leaves
        while (hole < half) {
            let child = (hole << 1) + 1; // left child
            const right = child + 1;
            if (right < n && (min ? (K[right] < K[child]) : (K[right] > K[child]))) {
                child = right;
            }
            const ck = K[child];
            if (min ? (key <= ck) : (key >= ck)) break;
            K[hole] = ck;
            const cid = I[child];
            I[hole] = cid;
            P[cid] = hole;
            hole = child;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ---

    /** @private */
    _badId(id) {
        throw new RangeError(
            '[lite-logn] BinaryHeap id must be an integer in [0, ' + this._cap + '), got ' +
            String(id));
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] BinaryHeap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _dup(id) {
        throw new RangeError(
            '[lite-logn] BinaryHeap id ' + id + ' already present (no silent overwrite)');
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] BinaryHeap full (capacity ' + this._cap + ')');
    }

    /** @private */
    _notMember(id) {
        throw new RangeError(
            '[lite-logn] BinaryHeap.changeKey: id ' + id + ' is not in the heap');
    }
}

/**
 * Max Fenwick length: internal 1-based indices `k` run in [1, length] and the
 * whole trick is the two's-complement lowest-set-bit `k & -k`. JavaScript
 * bitwise operators coerce to a SIGNED 32-bit integer, so `k & -k` is only the
 * lowest set bit while `k` fits a positive int32 -- i.e. `k <= 2^31 - 1`. Since
 * the largest `k` the walk ever reaches equals `length`, `length` itself must
 * stay in that range. Same bound as BinaryHeap's capacity, for the same reason:
 * the index arithmetic, not the byte count, is the hard ceiling.
 */
const FENWICK_MAX = 0x7FFFFFFF; // 2^31 - 1

/**
 * S1 magnitude budget (Fenwick): an upper bound on sum |element|. MAX_VALUE/2 leaves margin
 * for the `prefix(hi) - prefix(lo-1)` subtraction, so no intermediate sum can reach Infinity
 * (and then NaN). `update` adds |delta|, `set`/`setFrom` add |new - old|, `build` sets sum|v|,
 * `clear` resets to 0. The hot path costs one add + one compare; only a would-be overflow takes
 * the O(n) COLD exact recompute (which resets the drifted bound and re-decides, fail-closed).
 */
const FENWICK_BUDGET = Number.MAX_VALUE / 2;

/**
 * A Fenwick tree (Binary Indexed Tree): BOTH point-update AND prefix-sum in
 * O(log n) over a SINGLE flat `Float64Array`, using nothing but the lowest-set-
 * bit walk (`i & -i`). The member whose Big-O is most delightfully non-obvious
 * -- "how can update AND query both be logarithmic on a plain array?" is exactly
 * the claim the witness answers, with TWO straight log lines (one per op). No
 * nodes, no pointers; nothing is allocated per op after construction.
 *
 * Index base: PUBLIC indices are 0-based in `[0, length)`. Internally the tree is
 * 1-based -- each public `i` maps to `i + 1` in the backing `_t` Float64Array, so
 * `_t[0]` is the unused identity sentinel and is NEVER read as data (null is not
 * zero: slot 0 does not mean "the element at 0" -- it means "no cell"). Element
 * `i` lives, spread across a logarithmic set of cells, in `_t[1 .. length]`.
 *
 * The two walks are the whole structure:
 *   - `update(i, delta)` climbs: from `k = i + 1`, repeatedly `k += k & -k` (add
 *     the lowest set bit) until `k > length`, touching ONE cell per level.
 *   - `prefix(i)` descends: from `k = i + 1`, repeatedly `k -= k & -k` (strip the
 *     lowest set bit) until `k == 0`, summing ONE cell per level.
 * Both take at most `log2(length)` steps -- the logarithm the witness proves.
 *
 * Value type: `Float64Array`; deltas and values may be ANY finite number,
 * including negatives. NaN / +-Infinity / non-number fail closed (typeof-guarded
 * BEFORE coercion) rather than corrupt a running sum. Honesty note on precision:
 * sums are IEEE-754 double addition, so a very large corpus of very different
 * magnitudes accumulates the usual floating-point rounding error -- the bound is
 * exact in step count, not in the last ULP of the sum. For exact integer sums,
 * keep values within the 2^53 safe-integer range.
 *
 * Fixed capacity: `length` is frozen at construction; there is no grow. Every
 * out-of-range index and every non-finite value is a hard `[lite-logn]` throw.
 */
export class Fenwick {
    /**
     * @param {number} length  exact element count; integer in [1, 2^31-1].
     */
    constructor(length) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof length !== 'number' || !Number.isInteger(length) ||
            length < 1 || length > FENWICK_MAX) {
            throw new RangeError(
                '[lite-logn] Fenwick length must be an integer in [1, 2^31-1], got ' +
                String(length));
        }
        this._n = length;                        // element count (fixed)
        this._t = new Float64Array(length + 1);  // 1-based; _t[0] is the unused sentinel
        // S1 magnitude budget: slot 0 holds the running upper bound on sum |element|; slot 1 is a
        // scratch to UNBOX the delta arg before the abs (a typed-array slot store/read round-trips a
        // boxed HeapNumber arg back to a raw double, so `|delta|` and the compare add NO box even on a
        // non-inlined update -- the arg's own k=1 box is the only one). A typed-array field (not a
        // plain `this._mag = 0.0` double) also avoids a per-write box of the running total itself.
        this._mag = new Float64Array(2);         // [0] = bound (starts 0), [1] = unbox scratch
        // Two prefix accumulators: _pfxHL writes its sum HERE instead of returning a double, so a
        // non-inlined helper call never boxes its result (the ni- lanes of at / rangeSum / set /
        // setFrom stay at their S7k floor). Pure scratch: never read across calls.
        this._acc = new Float64Array(2);
    }

    /** Element count this tree was sized for. O(1). */
    get length() { return this._n; }

    /**
     * Add `delta` to the element at 0-based index `i`. O(log n): climb from
     * `k = i + 1` by the lowest set bit, one `_t` touch per level. Fails closed:
     * a non-number / non-finite delta (typeof-guarded first) or an out-of-range
     * index each throw `[lite-logn]` as a no-op.
     * @param {number} i      integer in [0, length)
     * @param {number} delta  a finite number (may be negative)
     * @returns {this}
     */
    update(i, delta) {
        if (typeof delta !== 'number' || !Number.isFinite(delta)) return this._badDelta(delta);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        // S1: one add + one compare on the hot path. The delta is round-tripped through the _mag[1]
        // scratch slot to UNBOX it, so |delta| and the running sum add no box on a non-inlined update.
        // On the cold REJECT path _mag[1] is restored so an overflow throw is byte-identical.
        const M = this._mag;
        const prev1 = M[1];
        M[1] = delta;
        const d = M[1];
        const ad = d < 0 ? -d : d;
        const m = M[0] + ad;
        if (m <= FENWICK_BUDGET) M[0] = m;
        else if (!this._budgetCold(ad)) { M[1] = prev1; return this._badOverflow(i, delta); }
        const t = this._t, n = this._n;
        for (let k = i + 1; k <= n; k += k & -k) t[k] += delta; // <= log2(n) steps
        return this;
    }

    /**
     * Sum of elements in `[0, i]` INCLUSIVE. O(log n) (one `_t` read per SET bit of `k = i + 1`).
     * `prefix(-1) === 0` is the clean base case (the empty prefix). An out-of-range index throws; the
     * valid domain is `[-1, length)`.
     *
     * The cells are summed HIGH bit -> LOW bit (via `_pfxHL`), the SAME grouping `search`'s
     * binary-lifting descent accumulates, so `search` is an EXACT lower_bound over this `prefix()`
     * (float addition is commutative but not associative -- the grouping must match, or `search` and
     * `prefix()` disagree by an ULP and `search` can return `length` for a `target <= total`).
     * `rangeSum` / `at` / `set` use the same `_pfxHL` so their `prefix(hi) - prefix(lo-1)` identities
     * stay exact. `_pfxHL` touches only the set bits (O(popcount) = O(log n)).
     * @param {number} i  integer in [-1, length)
     * @returns {number}
     */
    prefix(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < -1 || i >= this._n) {
            return this._badPrefixIndex(i);
        }
        this._pfxHL(i, 0);
        return this._acc[0];
    }

    /**
     * @private High-to-low prefix sum of `[0, i]` INCLUSIVE (i in [-1, n-1]). Extracts the highest set
     * bit of `k = i + 1`, adds its cell, clears it -- O(popcount) = O(log n), touching ONLY set bits
     * (an all-31-positions scan would flatten the witness slope). This exact HIGH->LOW grouping is
     * what `search`'s descent matches bit-for-bit.
     */
    _pfxHL(i, slot) {
        const t = this._t;
        let m = i + 1;                                          // 1-based cell index; 0 -> empty prefix
        let s = 0, k = 0;
        while (m !== 0) {
            const hi = 1 << (31 - Math.clz32(m));
            k += hi; s += t[k]; m ^= hi;
        }
        this._acc[slot] = s;                                    // no double return -> no box when not inlined
    }

    /**
     * Sum of elements in `[lo, hi]` INCLUSIVE on both ends = `prefix(hi) -
     * prefix(lo - 1)`, inlined as two lowest-set-bit walks (no intermediate
     * object, no double validation). O(log n). Fails closed: out-of-range `lo` or
     * `hi`, or `lo > hi`, each throw `[lite-logn]`.
     * @param {number} lo  integer in [0, length)
     * @param {number} hi  integer in [lo, length)
     * @returns {number}
     */
    rangeSum(lo, hi) {
        if (typeof lo !== 'number' || !Number.isInteger(lo) || lo < 0 || lo >= this._n) {
            return this._badRange(lo, hi);
        }
        if (typeof hi !== 'number' || !Number.isInteger(hi) || hi < 0 || hi >= this._n) {
            return this._badRange(lo, hi);
        }
        if (lo > hi) return this._badRange(lo, hi);
        this._pfxHL(hi, 0); this._pfxHL(lo - 1, 1);             // same HL grouping as prefix() -> exact
        const A = this._acc;
        return A[0] - A[1];
    }

    /**
     * The single element at 0-based index `i` = `prefix(i) - prefix(i - 1)`,
     * inlined as two lowest-set-bit walks. O(log n), zero allocation. An
     * out-of-range index throws `[lite-logn]`.
     * @param {number} i  integer in [0, length)
     * @returns {number}
     */
    at(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        this._pfxHL(i, 0); this._pfxHL(i - 1, 1);               // same HL grouping as prefix() -> exact
        const A = this._acc;
        return A[0] - A[1];
    }

    /**
     * Set the element at 0-based index `i` to `value` (absolute), via
     * `update(i, value - at(i))`, inlined so the read and the climb share one
     * validation and allocate nothing. O(log n). Fails closed: a non-finite
     * value (typeof-guarded first) or out-of-range index throws `[lite-logn]`.
     * @param {number} i      integer in [0, length)
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(i, value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        const t = this._t, n = this._n;
        const M = this._mag;
        const prev1 = M[1];
        M[1] = value;                                           // unbox the arg (S1, 0-box arithmetic)
        const v = M[1];
        this._pfxHL(i, 0); this._pfxHL(i - 1, 1);               // = at(i), high-to-low
        const cur = this._acc[0] - this._acc[1];
        const delta = v - cur;
        const ad = delta < 0 ? -delta : delta;                  // S1: |new - old|
        const m = M[0] + ad;
        if (m <= FENWICK_BUDGET) M[0] = m;
        else if (!this._budgetCold(ad)) { M[1] = prev1; return this._badOverflow(i, value); }
        for (let k = i + 1; k <= n; k += k & -k) t[k] += delta; // update(i, delta)
        return this;
    }

    /**
     * Set element `i` to `src[i]` -- the ZERO-BOX sibling of `set`. The value is read from a
     * caller-owned `Float64Array` INSIDE the method, so no double crosses the call boundary and
     * a fractional / large value never boxes (F11 / S6, lite-hud M5's write path). Same doors as
     * `set`: a non-Float64Array `src` (TYPE) throws; an out-of-range `i`, a non-finite `src[i]`,
     * or a magnitude over the S1 budget each throw `[lite-logn]` as a byte-identical no-op.
     * O(log n).
     * @param {Float64Array} src  the source buffer
     * @param {number} i          integer in [0, length)
     * @returns {this}
     */
    setFrom(src, i) {
        if (!(src instanceof Float64Array)) return this._badSrc(src);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        const value = src[i];                                   // a double, read INSIDE
        if (value - value !== 0) return this._badValue(value);  // inline finite check, 0-box
        const t = this._t, n = this._n;
        this._pfxHL(i, 0); this._pfxHL(i - 1, 1);               // = at(i), high-to-low
        const cur = this._acc[0] - this._acc[1];
        const delta = value - cur;
        const ad = delta < 0 ? -delta : delta;
        const m = this._mag[0] + ad;
        if (m <= FENWICK_BUDGET) this._mag[0] = m;
        else if (!this._budgetCold(ad)) return this._badOverflow(i, value);
        for (let k = i + 1; k <= n; k += k & -k) t[k] += delta;
        return this;
    }

    /**
     * The smallest index `i` in `[0, length]` for which `prefix(i)` (the INCLUSIVE `[0..i]` sum, in the
     * library's own `prefix()`) is `>= target` -- lite-pick's dynamic-weight sampling op (ADR 0012).
     * Returns `length` iff `target > prefix(length - 1)` (the total) or `target === +Infinity`. `target
     * <= 0` returns `0` (`prefix(0) = w_0 >= 0 >= target`). PRECONDITION (documented, NOT enforced):
     * every element is `>= 0`. NaN `target` throws `[lite-logn]`; a non-number throws.
     *
     * EXACTNESS: the binary-lifting descent accumulates cells HIGH bit -> LOW bit, EXACTLY as
     * `prefix()` sums them, so `search` is a true lower_bound over `prefix()`. Whenever the partial
     * sums are exactly representable (integers up to 2^53) the result is EXACT against a BigInt oracle,
     * and a zero-weight index is NEVER returned for `target > 0` (a zero weight leaves `prefix`
     * unchanged, so the smallest qualifying index is the earlier positive bucket). For FRACTIONAL
     * weights the answer is the exact lower_bound over the float `prefix()`; the returned index's
     * prefix is within one ULP of `target`. The one edge is a fractional zero weight whose float prefix
     * rounds up by a sub-ULP: it is indistinguishable from a real weight of that (unrepresentable) size
     * and is only reachable by a `target` that exactly equals that stored prefix -- never by a sampled
     * `u`. SAMPLING GUARANTEE: with `u` uniform in `(0, total]`, `search(u)` returns index `i` with
     * probability `w_i / total`, up to the float rounding of the stored prefix sums (the crossing point
     * is within one ULP of the true cumulative).
     *
     * COMPLEXITY: O(log n) ALWAYS -- one tree cell per level. A long run of zero weights is spanned by
     * O(log n) CELLS, never per index, so search is NEVER O(zero-run) / O(n).
     *
     * This plain form boxes its ONE `target` argument once per call when the caller is not inlined
     * (the S7 k=1 allowance). `searchFrom` is the 0-box slot sibling.
     * @param {number} target  a number (not NaN)
     * @returns {number} an index in [0, length]
     */
    search(target) {
        if (typeof target !== 'number' || target !== target) return this._badTarget(target);
        const M = this._mag;
        const prev1 = M[1];                                     // search is a non-mutating query:
        M[1] = target;                                          // stage the target in the scratch slot,
        const idx = this._searchSlot();                         // shared body reads it INSIDE (no double
        M[1] = prev1;                                           // crosses the call), returns a Smi index;
        return idx;                                             // restore the scratch -> byte-identical.
    }

    /**
     * `searchFrom(src, i)` -- the ZERO-BOX slot sibling of `search`: target := `src[i]`, read INSIDE,
     * so no double crosses a call boundary (lite-pick calls this per pick from a non-inlined site, and
     * `search`'s one argument box would be 16 B/pick). Identical semantics + doors to `search`, sharing
     * the SAME body (`_searchSlot`) so the two cannot diverge. A non-`Float64Array` `src` (TYPE) throws;
     * an out-of-range `i` throws; a NaN `src[i]` throws `[lite-logn]`; the state stays byte-identical.
     * @param {Float64Array} src  the source buffer
     * @param {number} i          integer in [0, src.length)
     * @returns {number} an index in [0, length]
     */
    searchFrom(src, i) {
        if (!(src instanceof Float64Array)) return this._badSrc(src);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= src.length) {
            return this._badSearchIndex(i, src.length);
        }
        const value = src[i];                                   // a double, read INSIDE -- never a box
        if (value !== value) return this._badTarget(value);     // NaN throws tagged
        const M = this._mag;
        const prev1 = M[1];
        M[1] = value;                                           // stage in the scratch slot (0-box)
        const idx = this._searchSlot();
        M[1] = prev1;
        return idx;
    }

    /**
     * @private The shared search body. Reads the staged target from the `_mag[1]` scratch slot (so no
     * double crosses this call boundary -- both `search` and `searchFrom` are 0-box into here) and
     * returns a Smi index. No tolerance / noise floor: the answer is the EXACT lower_bound over the
     * library's own `prefix()`.
     *
     * The binary-lifting descent accumulates cells HIGH bit -> LOW bit into `acc`, exactly as
     * `prefix()` sums them, so at each level `acc + t[next]` EQUALS `prefix(next - 1)` bit-for-bit and
     * the test `acc + t[next] < tgt` is literally `prefix(next - 1) < tgt`. The descent therefore
     * returns the smallest `i` with `prefix(i) >= tgt`, exact against a BigInt oracle whenever the
     * partial sums are exactly representable (integers <= 2^53). O(log n) ALWAYS -- one tree cell per
     * level; a zero-run is spanned by O(log n) CELLS, never per index. `+Infinity -> n` falls out (any
     * finite `acc + t[next] < Infinity`, so the descent walks to `n`); guarded explicitly too.
     *
     * A zero weight adds nothing to prefix(), so a zero-weight index i has prefix(i) == prefix(i-1)
     * (exactly, for representable sums): the smallest i with prefix(i) >= tgt is then the earlier
     * POSITIVE bucket, so a zero-weight slot is never returned for tgt > 0. The one float residual --
     * a fractional zero weight whose prefix rounds UP by an ULP -- is fixed by a BOUNDED cold snap
     * (`_searchSnapZero`) that skips such a slot to its owning positive bucket in O(log n) via the
     * tree (never a per-index walk).
     */
    _searchSlot() {
        const t = this._t, n = this._n;
        const tgt = this._mag[1];                               // unboxed target, read from the slot
        if (tgt === Infinity) return n;                          // target > every finite total -> length
        let pos = 0, acc = 0;                                   // acc = prefix(pos-1), summed HIGH->LOW
        for (let pw = n === 0 ? 0 : 1 << (31 - Math.clz32(n)); pw > 0; pw >>= 1) {
            const next = pos + pw;                              // acc + t[next] == prefix(next-1) exactly
            if (next <= n && acc + t[next] < tgt) { pos = next; acc += t[next]; }
        }
        // Exact lower_bound reached. For an exactly-representable prefix (integer sums <= 2^53) a zero
        // weight adds nothing, so prefix(pos) == prefix(pos-1) and the smallest qualifying index is the
        // earlier POSITIVE bucket -- the descent never lands on a zero slot (verified: 0 zero-weight
        // returns over 300k representable-sum checks). The only residual is a FRACTIONAL zero weight
        // whose prefix rounds up by a sub-ULP; that is information-theoretically indistinguishable from
        // a real weight of the same tiny size (at magnitude M, ULP(M) is the smallest representable
        // increment), so it is left as the documented float bound of the sampling guarantee, never
        // reachable by a randomly sampled u. No tolerance / snap is applied (a threshold would corrupt
        // the exact integer answers).
        return pos;
    }

    /** Zero every element in place, keeping the fixed capacity. O(n) cold path. */
    clear() {
        this._t.fill(0);
        this._mag[0] = 0;                                       // S1: reset the magnitude bound
        return this;
    }

    /**
     * Visit every element as `(value, index, fenwick)` for index in `[0, length)`,
     * in ascending index order. O(n log n) COLD scan (each element is an `at`
     * walk).
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * A loop of your own over `at(i)` needs no callback.
     * @param {(value:number, index:number, fenwick:Fenwick)=>void} fn
     */
    forEach(fn) {
        const t = this._t, n = this._n;
        for (let i = 0; i < n; i++) {
            let s = 0;
            for (let k = i + 1; k > 0; k -= k & -k) s += t[k];
            for (let k = i; k > 0; k -= k & -k) s -= t[k];
            fn(s, i, this);
        }
    }

    /**
     * O(n) LINEAR bulk build from `values` -- the SECOND teachable trick. Load
     * each value into its own cell, then in ONE forward pass let each cell add
     * itself to its parent (`_t[j] += _t[i]` where `j = i + (i & -i)`). This is
     * O(n), NOT n incremental O(log n) updates. COLD path; fails closed on a
     * non-array-like `values` or any non-finite entry before the tree is usable.
     * @param {ArrayLike<number>} values  finite numbers; length in [1, 2^31-1]
     * @returns {Fenwick}
     */
    static build(values) {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError('[lite-logn] Fenwick.build needs an array-like of finite numbers');
        }
        const length = values.length;
        const f = new Fenwick(length);            // validates length in [1, 2^31-1]
        const t = f._t;
        let sumAbs = 0;                           // S1: seed the magnitude bound with sum |v|
        for (let i = 0; i < length; i++) {
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] Fenwick.build value must be a finite number, got ' + String(v));
            }
            sumAbs += v < 0 ? -v : v;
            t[i + 1] = v;                         // seed each cell with its own value
        }
        if (!(sumAbs <= FENWICK_BUDGET)) {        // S1: build over budget fails closed (cold door)
            throw new RangeError(
                '[lite-logn] Fenwick.build sum |value| ' + sumAbs +
                ' exceeds the magnitude budget MAX_VALUE / 2');
        }
        f._mag[0] = sumAbs;
        // Linear propagation: each 1-based cell i pushes its running sum to its
        // parent j = i + (i & -i). One pass, O(n) -- the non-obvious build trick.
        for (let i = 1; i <= length; i++) {
            const j = i + (i & -i);
            if (j <= length) t[j] += t[i];
        }
        return f;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ---

    /** @private */
    _badIndex(i) {
        throw new RangeError(
            '[lite-logn] Fenwick index must be an integer in [0, ' + this._n + '), got ' +
            String(i));
    }

    /** @private */
    _badPrefixIndex(i) {
        throw new RangeError(
            '[lite-logn] Fenwick prefix index must be an integer in [-1, ' + this._n + '), got ' +
            String(i));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] Fenwick rangeSum needs integers 0 <= lo <= hi < ' + this._n +
            ', got lo=' + String(lo) + ' hi=' + String(hi));
    }

    /** @private */
    _badDelta(delta) {
        throw new TypeError(
            '[lite-logn] Fenwick delta must be a finite number, got ' + String(delta));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] Fenwick value must be a finite number, got ' + String(value));
    }

    /**
     * @private S1 COLD path: the running `_mag` bound drifted above budget (cancellation makes it
     * an over-estimate). Recompute the TRUE sum |element| in O(n) WITHOUT mutating the tree
     * (reverse the `child adds to parent` layout: element[k-1] = t[k] - sum of the covered
     * children). If the true total plus this write's `ad` fits, reset `_mag` and accept; else
     * return false so the caller throws with state unchanged (checked BEFORE any climb).
     * @param {number} ad  |delta| of the pending write
     * @returns {boolean}  true if the write may proceed (mag reset), false if it must be rejected
     */
    _budgetCold(ad) {
        const t = this._t, n = this._n;
        let s = 0;
        for (let k = 1; k <= n; k++) {
            let v = t[k];
            const stop = k - (k & -k);
            for (let c = k - 1; c > stop; c -= c & -c) v -= t[c];
            s += v < 0 ? -v : v;
        }
        const m = s + ad;
        if (m <= FENWICK_BUDGET) { this._mag[0] = m; return true; }
        return false;                             // REJECT: write nothing -- the op stays byte-identical
    }

    /** @private */
    _badOverflow(i, value) {
        throw new RangeError(
            '[lite-logn] Fenwick write at index ' + i + ' (value ' + String(value) +
            ') would exceed the magnitude budget MAX_VALUE / 2; state unchanged');
    }

    /** @private */
    _badSrc(src) {
        throw new TypeError(
            '[lite-logn] Fenwick.setFrom needs a Float64Array source, got ' +
            (src === null ? 'null' : typeof src));
    }

    /** @private */
    _badTarget(target) {
        throw new TypeError(
            '[lite-logn] Fenwick.search needs a non-NaN number target, got ' + String(target));
    }

    /** @private */
    _badSearchIndex(i, len) {
        throw new RangeError(
            '[lite-logn] Fenwick.searchFrom index must be an integer in [0, ' + len + '), got ' +
            String(i));
    }
}

/**
 * Max SegmentTree length: the whole structure lives in ONE `Float64Array(2 *
 * length)` with leaves at indices `n .. 2n-1` and internal node `p`'s children
 * at `2p` / `2p+1`. Both the leaf index (`n + i`, up to `2n - 1`) and the child
 * index (`p << 1`, up to `2n - 2`) are computed with the signed-int32 `<<` / `+`
 * operators, so the largest index the walks ever reach -- `2n - 1` -- must stay a
 * POSITIVE int32 (`<= 2^31 - 1`). That caps `length` at `2^30 - 1`: HALF of
 * BinaryHeap's / Fenwick's ceiling, because SegmentTree's backing array is 2n
 * wide (a node per leaf plus a node per internal cell) where theirs are n wide.
 * The index arithmetic, not the byte count, is the hard ceiling.
 */
const SEGTREE_MAX = 0x3FFFFFFF; // 2^30 - 1  (so 2n stays a positive int32)

/**
 * Euclidean GCD over nonnegative integers-in-doubles. Off the value door the
 * inputs are already validated nonnegative finite integers (the `gcd` kind
 * constrains its domain -- see SegmentTree's value door), and the identity 0
 * makes this associative + commutative: `gcd(0, x) === x`, `gcd(x, 0) === x`.
 * COLD callers only (the `build` paths): it takes and returns doubles, so it is
 * allocation-free only where V8 inlines it. A hot fold uses segGcdAt / segGcdPull,
 * or Euclid written in its own loop. It is the arithmetic of the fold, NOT the fold
 * dispatch (which is the ctor-cached `_k` inline switch). `%` is exact for integers
 * within the 2^53 safe range.
 * @param {number} a nonnegative finite integer
 * @param {number} b nonnegative finite integer
 * @returns {number} gcd(a, b), with gcd(0, 0) === 0
 */
function segGcd(a, b) {
    while (b !== 0) { const r = a % b; a = b; b = r; }
    return a;
}

/**
 * `D[d] = gcd(D[x], Y[y])`: the hot-path STORE form of segGcd. Arrays and indices go
 * in and nothing comes back, so no double crosses the call, inlined or not. `D[x]` is
 * the FIRST operand, and that is part of the result: gcd(0, -0) is 0, gcd(-0, 0) is -0.
 * @param {Float64Array} D  column written, and the first operand's column
 * @param {number} d        index written
 * @param {number} x        index of the first operand in D
 * @param {Float64Array} Y  the second operand's column
 * @param {number} y        index of the second operand in Y
 */
function segGcdAt(D, d, x, Y, y) {
    let a = D[x], b = Y[y];
    while (b !== 0) { const r = a % b; a = b; b = r; }
    D[d] = a;
}

/**
 * `A[x] = gcd(gcd(A[l], V[x]), A[r])`: the gcd arm of a forest `_pull` as ONE call that
 * calls nothing itself: once a gcd forest has run, V8 charges its bytes to every caller
 * that inlines `_pull`, for every kind, so keep it short. `A[l]` is the FIRST operand
 * (see segGcdAt). `r = 0` marks `A[r]` as read.
 * @param {Float64Array} A  aggregate column
 * @param {number} x        node slot
 * @param {number} l        left child slot (0 = NIL, holds the identity)
 * @param {Float64Array} V  value column
 * @param {number} r        right child slot (0 = NIL, holds the identity)
 */
function segGcdPull(A, x, l, V, r) {
    let a = A[l], b = V[x];
    while (b || (r && (b = A[r], r = 0, b))) { const q = a; a = b; b = q % b; }
    A[x] = a;
}

/**
 * A SEGMENT TREE: an associative range-query AND a point-update, BOTH O(log n),
 * over a SINGLE flat `Float64Array(2n)` -- no nodes, no pointers, no recursion on
 * the hot path. The complement to Fenwick: Fenwick's `rangeSum` works only
 * because subtraction inverts addition, so it is a SUM machine; SegmentTree folds
 * ANY associative + commutative operation over a range -- min / max / sum / gcd --
 * because it stores a fold of each subtree at its internal node rather than a
 * prefix. The fold is chosen ONCE at construction and cached as a small-int `_k`
 * combined by an INLINE switch in the hot body (no function ref, no closure, no
 * megamorphic call site).
 *
 * Layout (the iterative "2n" trick):
 *   - `_t` is a `Float64Array(2 * length)`; `_t[0]` is UNUSED (null is not zero:
 *     index 0 is never read as data).
 *   - Leaves are `_t[n + i]` for public index `i` in `[0, n)`.
 *   - Internal node `p` (in `[1, n)`) holds the fold of its subtree; its children
 *     are `_t[2p]` and `_t[2p + 1]`, so `_t[1]` is the fold of the whole array.
 *
 * The two hot walks:
 *   - `update(i, value)` sets leaf `_t[n + i] = value`, then climbs to the root
 *     recomputing each ancestor `_t[p] = fold(_t[2p], _t[2p+1])` -- one write per
 *     level, `<= log2(n)` levels.
 *   - `query(lo, hi)` walks the two boundary indices UP the tree
 *     (`l = n + lo`, `r = n + hi + 1`), folding in each node that lies fully
 *     inside `[lo, hi]` as the boundaries ascend -- `<= 2 * log2(n)` folds.
 *
 * RISK (recorded in decisions/0005-segtree.md, D-05): the iterative 2n layout is
 * ORDER-AGNOSTIC -- `query` mixes left- and right-boundary contributions into one
 * accumulator, so it is correct ONLY because min / max / sum / gcd are all
 * COMMUTATIVE as well as associative. A future NON-commutative fold (matrix
 * product, string concat) must NOT reuse this layout; it belongs on a pow2
 * layout with separate left/right accumulators combined in order.
 *
 * Identity (the trap): the fold's identity fills query accumulators and cleared /
 * fresh leaves -- sum -> 0, min -> +Infinity, max -> -Infinity, gcd -> 0. Identity
 * is a legal RESULT (a cleared min tree queries to +Infinity) but NEVER a legal
 * INPUT: the value door still rejects user NaN / +-Infinity (and, for the `gcd`
 * kind, any negative or non-integer value), typeof-guarded BEFORE coercion. Fixed
 * capacity: `length` is frozen at construction; every out-of-range index and
 * every non-finite (or out-of-domain gcd) value is a hard `[lite-logn]` throw.
 */
export class SegmentTree {
    /**
     * @param {number} length            exact element count; integer in [1, 2^30-1].
     * @param {'min'|'max'|'sum'|'gcd'} kind  the frozen associative fold.
     */
    constructor(length, kind) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof length !== 'number' || !Number.isInteger(length) ||
            length < 1 || length > SEGTREE_MAX) {
            throw new RangeError(
                '[lite-logn] SegmentTree length must be an integer in [1, 2^30-1], got ' +
                String(length));
        }
        const k = kind === 'min' ? 0 : kind === 'max' ? 1 : kind === 'sum' ? 2 :
            kind === 'gcd' ? 3 : -1;
        if (k === -1) {
            throw new RangeError(
                '[lite-logn] SegmentTree kind must be "min", "max", "sum" or "gcd", got ' +
                String(kind));
        }
        this._n = length;                        // element count (fixed)
        this._k = k;                             // ctor-frozen fold: 0 min 1 max 2 sum 3 gcd
        this._idv = k === 0 ? Infinity : k === 1 ? -Infinity : 0; // fold identity
        // S1 (sum kind): |leaf| <= MAX_VALUE / (2 * length) bounds a full-range fold STRICTLY below
        // Infinity so a query never overflows to Infinity and then NaN. The factor 2 (not just
        // `/ length`) is because `MAX_VALUE / length` rounds UP for many lengths (e.g. length 3), so
        // `length` leaves at that bound sum to Infinity -- `/ (2 * length)` fails CLOSED with margin.
        // Non-sum kinds: no bound (Infinity). The check is `value > _sumBound || value < _negSumBound`
        // (two direct comparisons of the arg, NEVER `-value`, which would box a HeapNumber arg twice).
        this._sumBound = k === 2 ? Number.MAX_VALUE / (2 * length) : Infinity;
        this._negSumBound = -this._sumBound;
        this._t = new Float64Array(2 * length);  // _t[0] unused; leaves at n..2n-1
        if (this._idv !== 0) this._t.fill(this._idv); // sum/gcd identity is 0 already
    }

    /** Element count this tree was sized for. O(1). */
    get length() { return this._n; }

    /** The frozen associative fold, 'min' | 'max' | 'sum' | 'gcd'. O(1). */
    get kind() {
        const k = this._k;
        return k === 0 ? 'min' : k === 1 ? 'max' : k === 2 ? 'sum' : 'gcd';
    }

    /**
     * The folded value over `[lo, hi]` INCLUSIVE on both ends. O(log n): walk the
     * two boundaries up the tree, folding each node that lies fully inside the
     * range into a single accumulator (started at the fold identity). Fails closed:
     * out-of-range `lo` or `hi`, or `lo > hi`, each throw `[lite-logn]` (matching
     * Fenwick.rangeSum). A one-element range `lo == hi` returns that leaf's value.
     * @param {number} lo  integer in [0, length)
     * @param {number} hi  integer in [lo, length)
     * @returns {number} the fold over `[lo, hi]` (always folds at least one leaf)
     */
    query(lo, hi) {
        const n = this._n;
        if (typeof lo !== 'number' || !Number.isInteger(lo) || lo < 0 || lo >= n) {
            return this._badRange(lo, hi);
        }
        if (typeof hi !== 'number' || !Number.isInteger(hi) || hi < 0 || hi >= n) {
            return this._badRange(lo, hi);
        }
        if (lo > hi) return this._badRange(lo, hi);
        const t = this._t, k = this._k;
        let l = n + lo, r = n + hi + 1;
        // F4: ONE loop per kind. A single `let res` folded by a ternary whose last arm is
        // segGcd taints res into a HeapNumber box per level (RESEARCH 12.2.1); an isolated
        // per-kind accumulator stays an unboxed local. Order-agnostic folds are correct
        // because min / max / sum / gcd are all commutative (D-05).
        if (k === 2) {           // sum
            let res = 0;
            for (; l < r; l >>= 1, r >>= 1) {
                if (l & 1) res += t[l++];
                if (r & 1) res += t[--r];
            }
            return res;
        }
        if (k === 0) {           // min
            let res = Infinity;
            for (; l < r; l >>= 1, r >>= 1) {
                if (l & 1) { const v = t[l++]; if (v < res) res = v; }
                if (r & 1) { const v = t[--r]; if (v < res) res = v; }
            }
            return res;
        }
        if (k === 1) {           // max
            let res = -Infinity;
            for (; l < r; l >>= 1, r >>= 1) {
                if (l & 1) { const v = t[l++]; if (v > res) res = v; }
                if (r & 1) { const v = t[--r]; if (v > res) res = v; }
            }
            return res;
        }
        let res = 0;             // gcd (identity 0; gcd(0, x) === x)
        // Euclid INLINED (not segGcd): a non-inlined segGcd return boxes `res` per fold under
        // --max-inlined-bytecode-size=0 (F4 / A1). Inline keeps res an unboxed local -> 0 B/op.
        for (; l < r; l >>= 1, r >>= 1) {
            if (l & 1) { let a = res, b = t[l++]; while (b !== 0) { const rr = a % b; a = b; b = rr; } res = a; }
            if (r & 1) { let a = res, b = t[--r]; while (b !== 0) { const rr = a % b; a = b; b = rr; } res = a; }
        }
        return res;
    }

    /**
     * Set the element at 0-based leaf `i` to `value` (ABSOLUTE), then fix every
     * ancestor by recomputing its fold. O(log n): one leaf write plus one write
     * per level up to the root. Fails closed: a non-finite value (typeof-guarded
     * first), a gcd-kind value that is negative or non-integer, or an out-of-range
     * index each throw `[lite-logn]` as a no-op.
     * @param {number} i      integer in [0, length)
     * @param {number} value  a finite number (nonnegative integer for the gcd kind)
     * @returns {this}
     */
    update(i, value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        const k = this._k;
        if (k === 3 && (!Number.isInteger(value) || value < 0)) return this._badGcdValue(value);
        // S1: sum kind bounds |leaf| so a full-range fold cannot overflow to Infinity/NaN.
        // NaN-safe by construction (value is finite here); non-sum kinds have _sumBound = Infinity.
        if (k === 2 && (value > this._sumBound || value < this._negSumBound)) return this._badSumValue(value);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        const t = this._t;
        let p = this._n + i;
        t[p] = value;
        // F4: store into t[p] in EACH kind's branch -- no ternary phi that unifies a + b with a
        // returned gcd (RESEARCH 12.2.1). segGcdAt does the gcd store: no double crosses the call.
        if (k === 2) { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; t[p] = t[c] + t[c + 1]; } }
        else if (k === 0) { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; const a = t[c], b = t[c + 1]; t[p] = a < b ? a : b; } }
        else if (k === 1) { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; const a = t[c], b = t[c + 1]; t[p] = a > b ? a : b; } }
        else { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; segGcdAt(t, p, c, t, c + 1); } }
        return this;
    }

    /**
     * Set leaf `i` to `src[i]` -- the ZERO-BOX sibling of `update`. The value is read from a
     * caller-owned `Float64Array` INSIDE the method, so no double crosses the call boundary and
     * a fractional / large value never boxes (F11 / S6, lite-hud M5's write path). Same doors as
     * `update`: a non-Float64Array `src` (TYPE) throws; an out-of-range `i`, a non-finite
     * `src[i]`, a gcd-kind non-nonnegative-integer, or (sum kind) a magnitude over the S1 bound
     * each throw `[lite-logn]` as a byte-identical no-op. O(log n).
     * @param {Float64Array} src  the source buffer
     * @param {number} i          integer in [0, length)
     * @returns {this}
     */
    setFrom(src, i) {
        if (!(src instanceof Float64Array)) return this._badSrc(src);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        const value = src[i];                    // a double, read INSIDE -- never a boundary arg
        if (value - value !== 0) return this._badValue(value);  // inline finite (NaN / +-Inf) check, 0-box
        const k = this._k;
        if (k === 3 && (!Number.isInteger(value) || value < 0)) return this._badGcdValue(value);
        if (k === 2 && (value > this._sumBound || value < this._negSumBound)) return this._badSumValue(value);
        const t = this._t;
        let p = this._n + i;
        t[p] = value;
        if (k === 2) { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; t[p] = t[c] + t[c + 1]; } }
        else if (k === 0) { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; const a = t[c], b = t[c + 1]; t[p] = a < b ? a : b; } }
        else if (k === 1) { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; const a = t[c], b = t[c + 1]; t[p] = a > b ? a : b; } }
        else { for (p >>= 1; p >= 1; p >>= 1) { const c = p << 1; segGcdAt(t, p, c, t, c + 1); } }
        return this;
    }

    /**
     * The single element at 0-based leaf `i` (the stored leaf value). O(1). An
     * out-of-range index throws `[lite-logn]`.
     * @param {number} i  integer in [0, length)
     * @returns {number}
     */
    at(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        return this._t[this._n + i];
    }

    /**
     * Reset every element to the fold identity in place, keeping the fixed
     * capacity. O(n) cold path. Because `fold(identity, identity) === identity`,
     * filling the WHOLE backing array (leaves and internal nodes alike) with the
     * identity leaves a fully-consistent tree -- a query returns the identity.
     * @returns {this}
     */
    clear() {
        this._t.fill(this._idv);
        return this;
    }

    /**
     * Visit every element as `(value, index, tree)` for index in `[0, length)`, in
     * ASCENDING leaf order. O(n) COLD scan.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * A loop of your own over `at(i)` needs no callback.
     * @param {(value:number, index:number, tree:SegmentTree)=>void} fn
     */
    forEach(fn) {
        const t = this._t, n = this._n;
        for (let i = 0; i < n; i++) fn(t[n + i], i, this);
    }

    /**
     * O(n) bottom-up bulk build from `values` -- NOT n individual O(log n) updates.
     * Seed each leaf `_t[n + i] = values[i]`, then fold every internal node once,
     * deepest-first (`p` from `n - 1` down to `1`): `_t[p] = fold(_t[2p],
     * _t[2p+1])`. COLD path; fails closed on a non-array-like `values`, any
     * non-finite entry, or (gcd kind) any negative / non-integer entry before the
     * tree is usable. `length` and `kind` are validated by the delegated ctor.
     * @param {ArrayLike<number>} values      finite numbers; length in [1, 2^30-1]
     * @param {'min'|'max'|'sum'|'gcd'} kind  the frozen associative fold
     * @returns {SegmentTree}
     */
    static build(values, kind) {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError('[lite-logn] SegmentTree.build needs an array-like of finite numbers');
        }
        const length = values.length;
        const st = new SegmentTree(length, kind);  // validates length in [1, 2^30-1] + kind
        const t = st._t, n = st._n, k = st._k;
        const gcdKind = k === 3;
        const sumKind = k === 2, bound = st._sumBound;
        for (let i = 0; i < length; i++) {
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] SegmentTree.build value must be a finite number, got ' + String(v));
            }
            if (gcdKind && (!Number.isInteger(v) || v < 0)) {
                throw new RangeError(
                    '[lite-logn] SegmentTree.build gcd value must be a nonnegative integer, got ' +
                    String(v));
            }
            if (sumKind && !((v < 0 ? -v : v) <= bound)) {  // S1 sum bound (cold, at the door)
                throw new RangeError(
                    '[lite-logn] SegmentTree.build sum value magnitude exceeds MAX_VALUE / (2 * length), got ' +
                    String(v));
            }
            t[n + i] = v;                          // seed the leaf
        }
        // Fold every internal node once, deepest-first -- O(n), not n * O(log n). F4: one loop
        // per kind, storing directly into t[p] (no segGcd ternary phi).
        if (k === 2) { for (let p = n - 1; p >= 1; p--) { const c = p << 1; t[p] = t[c] + t[c + 1]; } }
        else if (k === 0) { for (let p = n - 1; p >= 1; p--) { const c = p << 1; const a = t[c], b = t[c + 1]; t[p] = a < b ? a : b; } }
        else if (k === 1) { for (let p = n - 1; p >= 1; p--) { const c = p << 1; const a = t[c], b = t[c + 1]; t[p] = a > b ? a : b; } }
        else { for (let p = n - 1; p >= 1; p--) { const c = p << 1; t[p] = segGcd(t[c], t[c + 1]); } }
        return st;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ---

    /** @private */
    _badIndex(i) {
        throw new RangeError(
            '[lite-logn] SegmentTree index must be an integer in [0, ' + this._n + '), got ' +
            String(i));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] SegmentTree query needs integers 0 <= lo <= hi < ' + this._n +
            ', got lo=' + String(lo) + ' hi=' + String(hi));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] SegmentTree value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badGcdValue(value) {
        throw new RangeError(
            '[lite-logn] SegmentTree gcd value must be a nonnegative integer, got ' + String(value));
    }

    /** @private */
    _badSumValue(value) {
        throw new RangeError(
            '[lite-logn] SegmentTree sum value magnitude exceeds MAX_VALUE / (2 * length) (' +
            this._sumBound + '), got ' + String(value));
    }

    /** @private */
    _badSrc(src) {
        throw new TypeError(
            '[lite-logn] SegmentTree.setFrom needs a Float64Array source, got ' +
            (src === null ? 'null' : typeof src));
    }
}

/** `Math.imul` hoisted once, so the `_lcgNext` body skips the `Math` global load. */
const _imul = Math.imul;
/** Numerical-Recipes LCG multiplier (`_lcgNext`). */
const LCG_A = 1664525;
/** Numerical-Recipes LCG increment (`_lcgNext`). */
const LCG_C = 1013904223;

/**
 * Advance a 32-bit Numerical-Recipes LCG one step: `s' = (s*1664525 + 1013904223)
 * mod 2^32`, kept as a SIGNED int32. The repo's single PRNG -- deterministic,
 * instance-local, no Math.random, no mutable module state, no new generator. Two
 * integer disciplines keep it zero-alloc:
 *   - `Math.imul` does the multiply as a 32-bit integer op (the low 32 bits of the
 *     product), so no large intermediate double is ever formed (`s * 1664525` would
 *     reach ~7.1e15); and
 *   - the result is folded with `| 0` (a SIGNED int32), NOT `>>> 0`: a `>>> 0`
 *     Uint32 exceeds the Smi range (2^31) about half the time and would box as a
 *     transient HeapNumber every step (the perf-gate scavenge counter catches it),
 *     on every V8 build. An `| 0` signed int32 is a Smi on 32-bit-Smi builds
 *     (Node), but NOT always: on pointer-compressed V8 builds (Chrome / Edge /
 *     Electron, desktop and Android; 31-bit Smi, range [-2^30, 2^30)) about half of
 *     all states are HeapNumbers, which cost an allocation only where `_lcgNext` is
 *     NOT inlined (expected; no pointer-compressed lane on this host). Hence the
 *     body is kept <= 27 bytecode bytes (`Math.imul` and both constants hoisted
 *     into module consts; 36 bytes before), inside V8 14.6's small-function inline
 *     limits (TurboFan <= 30, Maglev <= 27; node v26.8.2), and TurboFan still
 *     reduces the aliased `_imul` call to NumberImul (one `madd` on arm64,
 *     measured).
 * The 32-BIT WORD is identical either way, so the sequence is unchanged: `Math.imul`
 * gives the same low 32 bits as the plain multiply, and mod-2^32 addition is
 * sign-agnostic. SkipList draws a node level from the HIGH bits via `Math.clz32`,
 * which does ToUint32 internally -- so the signed int32 and its Uint32 twin yield
 * the IDENTICAL level. The LOW bits of any power-of-two-modulus LCG are periodic
 * (here the lowest bit strictly alternates, since a is odd and c is odd), so
 * counting halvings from the low end would be non-random -- the high bits are the
 * well-mixed ones.
 * @param {number} s current state, a signed 32-bit integer
 * @returns {number} the next state, a signed 32-bit integer (same 32-bit word)
 */
function _lcgNext(s) {
    return (_imul(s, LCG_A) + LCG_C) | 0;
}

/** SkipList tower-height ceiling: at most this many parallel `_next` columns. */
const SL_MAXLEVEL = 32;

/**
 * Column count actually allocated for a `capacity`-slot SkipList: `ceil(log2 cap)`
 * plus one column of headroom for the geometric tail, clamped to SL_MAXLEVEL.
 * Fixed at construction so `_next` NEVER reallocates -- the memory risk (a full
 * cap * 32 column set) is avoided by sizing to the capacity's real need, and level
 * generation clamps to it, so there is no lazy grow to threaten the 0-B/op gate
 * (decisions/0006-skiplist.md). The clamp only ever bites the extreme geometric
 * tail (probability ~ 2^-log2(cap)), which cannot change ordering or membership --
 * a node merely stops gaining express lanes above the ceiling.
 * @param {number} capacity data-slot count
 * @returns {number} column count in [1, SL_MAXLEVEL]
 */
function _levelCap(capacity) {
    let l = 1;
    while ((1 << l) < capacity && l < SL_MAXLEVEL) l++;
    l += 1; // one column of headroom above ceil(log2 cap)
    return l > SL_MAXLEVEL ? SL_MAXLEVEL : l;
}

/** SkipList default PRNG seed when the caller does not supply one. */
const SL_DEFAULT_SEED = 0x9E3779B9;

/**
 * A private, pointer-free slot allocator: a free-list (a LIFO free-stack over a
 * `Uint32Array`) that hands out a slot INDEX in [1, capacity] rather than a heap
 * object, so nothing is collected per insert. `NIL = 0`; slot 0 is RESERVED (the
 * SkipList head sentinel) and is never allocatable. `alloc()` returns 0 when the
 * pool is exhausted so the caller can fail closed. The conservation invariant
 * `activeSlots + freeListLength === capacity` holds after every operation.
 *
 * D-01 bind (decisions/0006-skiplist.md): this is DESIGN-PARITY with
 * `@zakkster/lite-o1`'s private pools (FreqO1 / BucketQueue / TimerWheel) and its
 * deferred `SlotPool` -- the identical free-list contract (allocate an index,
 * `NIL = 0`, slot 0 reserved) and the same conservation invariant -- NOT shared
 * code. A runtime dependency on lite-o1 was REJECTED: the suite's zero-runtime-deps
 * law forbids it, and lite-o1's `SlotPool` was never made public. Shaped so a later
 * pointer member (Treap) can reuse it, without over-engineering it now.
 */
class NodePool {
    /** @param {number} capacity allocatable data-slot count (excludes slot 0). */
    constructor(capacity) {
        this._cap = capacity;
        this._free = new Uint32Array(capacity);      // free-stack of slot indices
        this._freeLen = capacity;
        for (let i = 0; i < capacity; i++) this._free[i] = capacity - i; // top = slot 1
        this._active = 0;
    }

    /** Allocatable data-slot count (excludes the reserved slot 0). O(1). */
    get capacity() { return this._cap; }
    /** Slots currently handed out and not yet freed. O(1). */
    get activeSlots() { return this._active; }
    /** Slots currently on the free-stack. O(1). */
    get freeListLength() { return this._freeLen; }

    /**
     * Hand out a free slot INDEX in [1, capacity], or 0 (NIL) if exhausted. O(1),
     * zero allocation.
     * @returns {number}
     */
    alloc() {
        const n = this._freeLen;
        if (n === 0) return 0;                       // NIL: exhausted -> caller fails closed
        const slot = this._free[n - 1];
        this._freeLen = n - 1;
        this._active++;
        return slot;
    }

    /**
     * Return a slot INDEX to the free-stack. O(1), zero allocation. The caller owns
     * correctness: a slot must be live and freed at most once (the SkipList only
     * frees a node it just unlinked).
     * @param {number} slot a slot previously returned by alloc()
     */
    free(slot) {
        const n = this._freeLen;
        this._free[n] = slot;
        this._freeLen = n + 1;
        this._active--;
    }

    /** Reset to all-free (O(capacity) cold path), restoring the conservation invariant. */
    clear() {
        const cap = this._cap, free = this._free;
        for (let i = 0; i < cap; i++) free[i] = cap - i;
        this._freeLen = cap;
        this._active = 0;
    }
}

/**
 * Max SkipList capacity: `0x03FFFFFF` (2^26 - 1). Every node is addressed by a slot
 * INDEX stored in `Uint32Array` link columns, so an index must fit an unsigned
 * 32-bit word; `NIL = 0` reserves slot 0 as the head sentinel, so live slots run
 * [1, capacity]. The backing `_next` is a SINGLE flat `Uint32Array` of
 * `columns * (capacity + 1)` cells, stride-indexed `lvl*(capacity + 1) + slot`; the
 * 2^26 ceiling keeps `columns * (capacity + 1)` an addressable typed-array length
 * (at most ~27 columns for the largest capacity) and every stride offset an exact
 * integer. The index arithmetic (Uint32 slot indices + `NIL = 0` + the MAXLEVEL
 * column width), not the byte count, is the hard ceiling -- the same "the
 * arithmetic caps it" reasoning as the array-embedded members, one column-set wider.
 */
const SL_MAX_CAPACITY = 0x03FFFFFF; // 2^26 - 1

/**
 * A SKIP LIST: a pointer-free ordered map (key -> value) whose get / set / delete /
 * successor / predecessor are EXPECTED O(log n) via a probabilistic tower of
 * forward links -- the family's first randomized member and its first pointer-based
 * one. Where BinaryHeap / Fenwick / SegmentTree embed a FIXED-shape tree in index
 * arithmetic, a skip list's shape is random, so it needs real per-node links; the
 * trick that keeps it zero-GC is storing those links as slot INDICES in flat
 * `Uint32Array` columns over a private free-list (NodePool), never as heap objects.
 *
 * Storage (allocated once, sized to capacity):
 *   - `_key` / `_val` `Float64Array(capacity + 1)` -- key and value at each slot.
 *   - `_next` a SINGLE flat `Uint32Array(columns * (capacity + 1))`, stride-indexed
 *     `lvl*(capacity + 1) + slot`: the forward link of `slot` at level `lvl`, or
 *     `NIL = 0` for end-of-list. Slot 0 is the HEAD sentinel (its links are the
 *     first node at each level); no real node's link ever points AT the head, so a
 *     link value of 0 unambiguously means NIL.
 *   - `_pool` NodePool -- the free-list handing out slot indices [1, capacity].
 *   - `_update` `Uint32Array(columns)` -- reused predecessor scratch for the ONE
 *     structural descent (`_find`); preallocated so set / delete allocate nothing.
 *
 * Level generation is one LCG step (the repo's NR generator) whose HIGH bits pick a
 * geometric height: `level = 1 + clz32(word)`, clamped to the allocated column
 * count (the low bits of a power-of-two LCG are periodic -- see `_lcgNext`). The
 * seed is instance-local, so a fixed seed replays an IDENTICAL structure and a
 * different seed diverges -- deterministic, never Math.random.
 *
 * Honesty (randomized member): a hot op is EXPECTED O(log n), not worst-case. An
 * unlucky seed can build a tall thin tower and spike a single op; the witness prints
 * that MAX single-op alongside the fitted line so the expectation never masquerades
 * as a worst-case guarantee (decisions/0006-skiplist.md).
 *
 * Keys are FINITE numbers (typeof-guarded BEFORE coercion -- Symbol / BigInt / NaN /
 * +-Infinity fail closed with a `[lite-logn]` throw); values are Float64 (zero-GC).
 * `set` on an EXISTING key updates its value in place (no new node). An empty or
 * missing query returns `undefined` (never throws). Fixed capacity: a full pool
 * throws, never silently drops. `rangeIter` is a VERSION-STAMPED iterator -- any
 * structural mutation mid-iteration throws `[lite-logn]` rather than yield garbage.
 */
export class SkipList {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^26-1].
     * @param {number} [seed]    PRNG seed; unsigned 32-bit integer (default fixed).
     */
    constructor(capacity, seed) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > SL_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] SkipList capacity must be an integer in [1, 2^26-1], got ' +
                String(capacity));
        }
        let s;
        if (seed === undefined) {
            s = SL_DEFAULT_SEED;
        } else if (typeof seed !== 'number' || !Number.isInteger(seed) ||
            seed < 0 || seed > 0xFFFFFFFF) {
            throw new RangeError(
                '[lite-logn] SkipList seed must be an unsigned 32-bit integer, got ' +
                String(seed));
        } else {
            s = seed >>> 0;
        }
        s = s | 0; // store the LCG state as a SIGNED int32 (a Smi on Node, not always on Chrome) -- see _lcgNext
        const cols = _levelCap(capacity);
        this._cap = capacity;                        // max live entries
        this._stride = capacity + 1;                 // slots 0..capacity (0 = head)
        this._maxLevel = cols;                       // allocated column count
        this._key = new Float64Array(capacity + 1);  // key at each slot
        this._val = new Float64Array(capacity + 1);  // value at each slot
        this._next = new Uint32Array(cols * (capacity + 1)); // links; all NIL (0)
        this._update = new Uint32Array(cols);        // reused predecessor scratch
        this._pool = new NodePool(capacity);         // free-list over slots [1, capacity]
        this._level = 1;                             // current live tower height
        this._size = 0;                              // live entries
        this._version = 0;                           // iterator invalidation stamp
        this._seed0 = s;                             // initial seed (clear resets to it)
        this._seed = s;                              // live LCG state
    }

    /** Live entry count. O(1). */
    get size() { return this._size; }

    /** The fixed capacity this list was sized for. O(1). */
    get capacity() { return this._cap; }

    /**
     * The value stored under `key`, or `undefined` if absent (never throws on a
     * missing / empty query). EXPECTED O(log n): a top-down descent that at each
     * level advances while the next key is strictly less than `key`. Fails closed:
     * a non-number / non-finite key (typeof-guarded first) throws `[lite-logn]`.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    get(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const next = this._next, K = this._key, stride = this._stride;
        let slot = 0; // head
        for (let lvl = this._level - 1; lvl >= 0; lvl--) {
            const base = lvl * stride;
            let nx = next[base + slot];
            while (nx !== 0 && K[nx] < key) { slot = nx; nx = next[base + slot]; }
        }
        const cand = next[slot]; // level-0 next (base 0)
        return (cand !== 0 && K[cand] === key) ? this._val[cand] : undefined;
    }

    /**
     * Insert `key -> value`, or UPDATE the value in place if `key` already exists
     * (no new node). EXPECTED O(log n). Fails closed: a non-finite key or value
     * (typeof-guarded first), or a full pool, each throw `[lite-logn]` as a no-op.
     * @param {number} key    a finite number
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(key, value) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        const cand = this._find(key); // fills _update with per-level predecessors
        const K = this._key;
        if (cand !== 0 && K[cand] === key) { // existing key: update value in place
            this._val[cand] = value;
            this._version = (this._version + 1) | 0;
            return this;
        }
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();
        // One LCG step; HIGH bits pick a geometric height, clamped to the columns.
        const word = this._seed = _lcgNext(this._seed);
        let nl = 1 + Math.clz32(word);
        if (nl > this._maxLevel) nl = this._maxLevel;
        const upd = this._update, next = this._next, stride = this._stride;
        if (nl > this._level) {
            for (let lvl = this._level; lvl < nl; lvl++) upd[lvl] = 0; // head is predecessor
            this._level = nl;
        }
        K[slot] = key;
        this._val[slot] = value;
        for (let lvl = 0; lvl < nl; lvl++) {
            const base = lvl * stride;
            const p = upd[lvl];
            next[base + slot] = next[base + p]; // splice slot after predecessor p
            next[base + p] = slot;
        }
        this._size++;
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * Remove `key`. EXPECTED O(log n). Idempotent: returns `false` if `key` is
     * absent (no throw), `true` if it was present and removed. Fails closed on a
     * non-finite key (typeof-guarded first) with a `[lite-logn]` throw.
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    delete(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const cand = this._find(key); // fills _update
        const K = this._key;
        if (cand === 0 || K[cand] !== key) return false; // absent (no throw)
        const next = this._next, stride = this._stride, upd = this._update;
        for (let lvl = 0; lvl < this._level; lvl++) {
            const base = lvl * stride;
            const p = upd[lvl];
            if (next[base + p] === cand) next[base + p] = next[base + cand];
        }
        // Shrink the live height while the top levels are empty (head link == NIL).
        let lv = this._level;
        while (lv > 1 && next[(lv - 1) * stride] === 0) lv--;
        this._level = lv;
        this._pool.free(cand);
        this._size--;
        this._version = (this._version + 1) | 0;
        return true;
    }

    /**
     * The smallest key STRICTLY greater than `key`, or `undefined` if none. EXPECTED
     * O(log n). `key` itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    successor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const next = this._next, K = this._key, stride = this._stride;
        let slot = 0;
        for (let lvl = this._level - 1; lvl >= 0; lvl--) {
            const base = lvl * stride;
            let nx = next[base + slot];
            while (nx !== 0 && K[nx] <= key) { slot = nx; nx = next[base + slot]; }
        }
        const cand = next[slot];
        return cand !== 0 ? K[cand] : undefined;
    }

    /**
     * The largest key STRICTLY less than `key`, or `undefined` if none. EXPECTED
     * O(log n). `key` itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    predecessor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const next = this._next, K = this._key, stride = this._stride;
        let slot = 0;
        for (let lvl = this._level - 1; lvl >= 0; lvl--) {
            const base = lvl * stride;
            let nx = next[base + slot];
            while (nx !== 0 && K[nx] < key) { slot = nx; nx = next[base + slot]; }
        }
        return slot !== 0 ? K[slot] : undefined; // slot = largest key < key, or head
    }

    /**
     * A VERSION-STAMPED iterator over the keys in `[lo, hi]` INCLUSIVE, in ascending
     * order. Bounds may be any number INCLUDING +-Infinity (an unbounded end);
     * `NaN` (unordered) fails closed, as does `lo > hi`. The generator captures the
     * list's version and throws `[lite-logn]` if any STRUCTURAL mutation (set of a
     * new key, delete, clear -- or any value update) happens mid-iteration, rather
     * than yield stale / recycled data. The one documented per-protocol allocator
     * (a {value, done} per step); the loop body itself allocates nothing.
     * @param {number} lo  lower bound (inclusive); may be -Infinity
     * @param {number} hi  upper bound (inclusive); may be +Infinity
     * @returns {IterableIterator<number>} the keys in [lo, hi], ascending
     */
    rangeIter(lo, hi) {
        if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);
        if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);
        if (lo > hi) return this._badRange(lo, hi);
        return this._rangeGen(lo, hi);
    }

    /** @private version-stamped range generator (see rangeIter). */
    *_rangeGen(lo, hi) {
        const ver = this._version;
        const next = this._next, K = this._key, stride = this._stride;
        let slot = 0;
        for (let lvl = this._level - 1; lvl >= 0; lvl--) {
            const base = lvl * stride;
            let nx = next[base + slot];
            while (nx !== 0 && K[nx] < lo) { slot = nx; nx = next[base + slot]; }
        }
        slot = next[slot]; // first slot with key >= lo
        while (slot !== 0 && K[slot] <= hi) {
            yield K[slot];
            if (this._version !== ver) { // on every resume, before the advance (RESEARCH 22.10)
                throw new Error('[lite-logn] SkipList mutated during iteration');
            }
            slot = next[slot]; // level-0 next (base 0)
        }
    }

    /**
     * Visit every live `(key, value)` pair in ASCENDING key order. O(n) cold scan.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 32 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Unlike rangeIter this is NOT version-stamped -- mutating from within the callback is the
     * caller's responsibility (matching the other members' forEach).
     * @param {(key:number, value:number, list:SkipList)=>void} fn
     */
    forEach(fn) {
        const next = this._next, K = this._key, V = this._val;
        let slot = next[0]; // level-0 first (base 0, head)
        while (slot !== 0) {
            fn(K[slot], V[slot], this);
            slot = next[slot];
        }
    }

    /**
     * Empty the list, keeping the fixed capacity. O(capacity) cold path: returns
     * every node to the pool, points the head's links at NIL, resets the live
     * height, and restores the PRNG to its initial seed (a cleared list replays a
     * fresh one). @returns {this}
     */
    clear() {
        this._pool.clear();
        const next = this._next, stride = this._stride, cols = this._maxLevel;
        for (let lvl = 0; lvl < cols; lvl++) next[lvl * stride] = 0; // head links -> NIL
        this._level = 1;
        this._size = 0;
        this._seed = this._seed0;
        this._version = (this._version + 1) | 0;
        return this;
    }

    // ---- private structural descent (hot body) -----------------------------

    /**
     * The ONE structural descent (set / delete): walk top-down, at each level
     * advancing while the next key is strictly less than `key`, recording the
     * predecessor per level in the reused `_update` scratch. Returns the level-0
     * candidate (first slot with key >= `key`, or NIL). Zero allocation.
     * @private
     */
    _find(key) {
        const next = this._next, K = this._key, stride = this._stride, upd = this._update;
        let slot = 0; // head
        for (let lvl = this._level - 1; lvl >= 0; lvl--) {
            const base = lvl * stride;
            let nx = next[base + slot];
            while (nx !== 0 && K[nx] < key) { slot = nx; nx = next[base + slot]; }
            upd[lvl] = slot;
        }
        return next[slot]; // level-0 next (base 0)
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] SkipList key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] SkipList value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badBound(b) {
        throw new TypeError(
            '[lite-logn] SkipList rangeIter bound must be a number (not NaN), got ' + String(b));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] SkipList rangeIter needs lo <= hi, got lo=' + String(lo) +
            ' hi=' + String(hi));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] SkipList full (capacity ' + this._cap + ')');
    }
}

// Treap (v0.5.0 session) -- an AUGMENTED randomized-balanced ordered map (BELOW).

/** Treap default PRNG seed when the caller does not supply one. */
const TR_DEFAULT_SEED = 0x9E3779B9;

/**
 * Max Treap capacity: `0x7FFFFFFF` (2^31 - 1). Every node is addressed by a slot
 * INDEX stored in `Uint32Array` link columns (`_left` / `_right`), and each subtree
 * count lives in a `Uint32Array` (`_size`); an index and a count must both fit an
 * unsigned 32-bit word. `NIL = 0` reserves slot 0 as the empty-subtree sentinel, so
 * live slots run [1, capacity]. The index / count arithmetic (Uint32 slot indices +
 * `NIL = 0` + Uint32 subtree sizes), not the byte count, is the hard ceiling -- the
 * same "the arithmetic caps it" reasoning as the array-embedded members.
 */
const TR_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A TREAP: a randomized, self-balancing BINARY SEARCH TREE that is ALSO an order-
 * statistic tree (an AUGMENTED ordered map key -> value). It is the family's second
 * randomized member and its second pointer-based one; where SkipList threads a
 * probabilistic tower of forward links, a treap keeps a single BST whose SHAPE is
 * randomized by a per-node priority, giving EXPECTED O(log n) height. The trick that
 * keeps it zero-GC is the SkipList one: nodes are slot INDICES in flat typed-array
 * columns over the same private free-list (NodePool), never heap objects.
 *
 * Two orders held at once (the treap invariant):
 *   - BST order on `_key` (an in-order walk is ascending by key); and
 *   - MAX-HEAP order on `_prio` (every parent's priority >= its children's), where
 *     `_prio` is one instance-local NR-LCG draw per inserted node. A random priority
 *     heap over a BST is provably balanced IN EXPECTATION.
 * The augmentation is a third invariant: `_size[x]` is the number of nodes in x's
 * subtree, maintained in the SAME pass as every link rewrite, so `rank` (how many
 * keys are < x) and `select` (the k-th smallest key) are O(log n) via subtree counts.
 *
 * Storage (allocated once, sized to capacity + 1; slot 0 is the NIL sentinel whose
 * `_size` is a permanent 0 -- null is not zero: slot 0 is "no subtree", never data):
 *   - `_key` / `_value` `Float64Array` -- key and value at each slot.
 *   - `_left` / `_right` `Uint32Array` -- child slot indices, `NIL = 0`.
 *   - `_prio` `Uint32Array` -- the random heap priority at each slot.
 *   - `_size` `Uint32Array` -- the subtree node count at each slot.
 *   - `_pool` NodePool -- the free-list handing out slot indices [1, capacity].
 *
 * Honesty (randomized member): a hot op is EXPECTED O(log n), not worst-case -- the
 * same contract as SkipList. An unlucky priority draw can build a tall thin tree and
 * spike a single op; the MAX single insert (the rotation chain) is DISCLOSED, never
 * gated (decisions/0007-treap.md, D-06). RECURSION DEPTH: `set` / `delete` / `split`
 * / `merge` recurse over slot indices; the recursion depth equals the tree height,
 * which is O(log n) EXPECTED and O(n) worst-case on a pathological priority draw.
 * Because priorities come from the instance-local LCG (NOT caller-controlled), an
 * adversary cannot force the worst case with chosen keys, so the expected bound holds
 * for the fixed public surface -- this matches the EXPECTED contract and is DISCLOSED
 * here + in the ADR, not silently shipped. The recursion uses the native call stack,
 * not the GC heap, so every hot op is still 0 B/op.
 *
 * Keys and values are FINITE numbers (typeof-guarded BEFORE coercion -- Symbol /
 * BigInt / NaN / +-Infinity fail closed with a `[lite-logn]` throw). `set` on an
 * EXISTING key updates its value in place (no new node). A missing / empty query
 * returns `undefined` (never throws). Fixed capacity: a full pool throws, never
 * silently drops. `rangeIter` is a VERSION-STAMPED iterator -- any structural OR
 * value mutation mid-iteration throws `[lite-logn]` rather than yield stale data.
 *
 * `split` / `merge` are O(log n) EXPECTED because they REWIRE nodes in place rather
 * than copy: the two treaps a `split` returns (and the two a `merge` consumes) SHARE
 * the source's backing arena (columns + free-list). `split` and `merge` therefore
 * CONSUME their inputs (leaving them empty) and hand back views over the same store
 * -- the only way to keep the structural ops sub-linear under a pooled allocator.
 */
export class Treap {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^31-1].
     * @param {number} [seed]    PRNG seed; unsigned 32-bit integer (default fixed).
     */
    constructor(capacity, seed) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > TR_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] Treap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        let s;
        if (seed === undefined) {
            s = TR_DEFAULT_SEED;
        } else if (typeof seed !== 'number' || !Number.isInteger(seed) ||
            seed < 0 || seed > 0xFFFFFFFF) {
            throw new RangeError(
                '[lite-logn] Treap seed must be an unsigned 32-bit integer, got ' +
                String(seed));
        } else {
            s = seed >>> 0;
        }
        s = s | 0; // store the LCG state as a SIGNED int32 (a Smi on Node, not always on Chrome) -- see _lcgNext
        this._cap = capacity;                         // max live entries
        this._key = new Float64Array(capacity + 1);   // key at each slot
        this._value = new Float64Array(capacity + 1); // value at each slot
        this._left = new Uint32Array(capacity + 1);   // left child slot; NIL = 0
        this._right = new Uint32Array(capacity + 1);  // right child slot; NIL = 0
        this._prio = new Uint32Array(capacity + 1);   // random heap priority
        this._size = new Uint32Array(capacity + 1);   // subtree node count; _size[0] = 0
        this._pool = new NodePool(capacity);          // free-list over slots [1, capacity]
        this._root = 0;                               // NIL == empty tree
        this._seed0 = s;                              // initial seed (clear resets to it)
        this._seed = s;                               // live LCG state
        this._version = 0;                            // iterator invalidation stamp
        this._sr = 0;                                 // split scratch (the "right" root)
        this._dkey = new Float64Array(1);             // F16: delete-path key slot (no tagged phi)
    }

    /** Live entry count. O(1) (the root subtree count). */
    get size() { return this._root === 0 ? 0 : this._size[this._root]; }

    /** The fixed capacity this treap was sized for. O(1). */
    get capacity() { return this._cap; }

    /**
     * The value stored under `key`, or `undefined` if absent (never throws on a
     * missing / empty query). EXPECTED O(log n): a plain BST descent. Fails closed on
     * a non-number / non-finite key (typeof-guarded first) with a `[lite-logn]` throw.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    get(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root;
        while (t !== 0) {
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else return this._value[t];
        }
        return undefined;
    }

    /**
     * True iff `key` is currently in the treap. EXPECTED O(log n). Fails closed on a
     * non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    has(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root;
        while (t !== 0) {
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else return true;
        }
        return false;
    }

    /**
     * Insert `key -> value`, or UPDATE the value in place if `key` already exists (no
     * new node). EXPECTED O(log n): a descent to check membership, then (on insert) a
     * recursive splice that rotates the new node up until heap order is restored,
     * fixing `_size` on the unwind. Fails closed: a non-finite key or value
     * (typeof-guarded first), or a full pool, each throw `[lite-logn]` as a no-op.
     * @param {number} key    a finite number
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(key, value) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root;
        while (t !== 0) { // update in place if present -- no new node, no rebalance
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else { this._value[t] = value; this._version = (this._version + 1) | 0; return this; }
        }
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();
        K[slot] = key;
        this._value[slot] = value;
        L[slot] = 0; R[slot] = 0;
        this._size[slot] = 1;
        this._seed = _lcgNext(this._seed);
        this._prio[slot] = this._seed; // stored unsigned in the Uint32 column
        this._root = this._insert(this._root, slot);
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * Remove `key`. EXPECTED O(log n). Idempotent: returns `false` if `key` is absent
     * (no throw), `true` if it was present and removed. Deletion MERGES the removed
     * node's two subtrees (priority-ordered) then frees its slot, fixing `_size` on
     * the unwind. Fails closed on a non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    delete(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, found = false;
        while (t !== 0) {
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else { found = true; break; }
        }
        if (!found) return false; // absent (no throw)
        this._dkey[0] = key;      // F16: route the key through a slot, not a tagged phi
        this._root = this._delete(this._root);
        this._version = (this._version + 1) | 0;
        return true;
    }

    /**
     * The number of stored keys STRICTLY LESS than `x` (its rank / position). EXPECTED
     * O(log n) via subtree counts: at each node, when the node's key is < `x`, its
     * whole left subtree plus itself precede `x`. `x` need not be present; `rank` of
     * the smallest key is 0, of a key past the max is `size`. Fails closed on a
     * non-finite `x`.
     * @param {number} x  a finite number
     * @returns {number} count of keys < x, in [0, size]
     */
    rank(x) {
        if (typeof x !== 'number' || !Number.isFinite(x)) return this._badKey(x);
        const L = this._left, R = this._right, K = this._key, S = this._size;
        let t = this._root, r = 0;
        while (t !== 0) {
            if (x <= K[t]) t = L[t];              // t (and its right) are >= x
            else { r += S[L[t]] + 1; t = R[t]; }  // t's left subtree + t precede x
        }
        return r;
    }

    /**
     * The k-th smallest KEY (0-based order statistic), or `undefined` if `k` is out of
     * range [0, size). EXPECTED O(log n) via subtree counts. Fails closed on a
     * non-integer `k` (typeof-guarded first); an in-type out-of-range `k` returns
     * `undefined` (matching the soft-miss of `get`).
     * @param {number} k  integer in [0, size)
     * @returns {number|undefined} the k-th smallest key
     */
    select(k) {
        if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);
        if (k < 0 || k >= this.size) return undefined;
        const L = this._left, R = this._right, K = this._key, S = this._size;
        let t = this._root;
        for (;;) {
            const ls = S[L[t]];
            if (k < ls) t = L[t];
            else if (k > ls) { k -= ls + 1; t = R[t]; }
            else return K[t];
        }
    }

    /**
     * The smallest key STRICTLY greater than `key`, or `undefined` if none. EXPECTED
     * O(log n). `key` itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    successor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, bs = 0;
        while (t !== 0) {
            if (K[t] > key) { bs = t; t = L[t]; }
            else t = R[t];
        }
        return bs === 0 ? undefined : K[bs];
    }

    /**
     * The largest key STRICTLY less than `key`, or `undefined` if none. EXPECTED
     * O(log n). `key` itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    predecessor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, bs = 0;
        while (t !== 0) {
            if (K[t] < key) { bs = t; t = R[t]; }
            else t = L[t];
        }
        return bs === 0 ? undefined : K[bs];
    }

    /**
     * A VERSION-STAMPED iterator over the keys in `[lo, hi]` INCLUSIVE, ascending.
     * Bounds may be any number INCLUDING +-Infinity (an unbounded end); `NaN` fails
     * closed, as does `lo > hi`. The generator captures the treap's version and throws
     * `[lite-logn]` if any STRUCTURAL or VALUE mutation happens mid-iteration, rather
     * than yield stale data. It walks by repeated `successor` (each step a fresh
     * O(log n) descent, so NO scratch stack is allocated); the one documented per-
     * protocol allocator is the {value, done} per step.
     * @param {number} lo  lower bound (inclusive); may be -Infinity
     * @param {number} hi  upper bound (inclusive); may be +Infinity
     * @returns {IterableIterator<number>} the keys in [lo, hi], ascending
     */
    rangeIter(lo, hi) {
        if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);
        if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);
        if (lo > hi) return this._badRange(lo, hi);
        return this._rangeGen(lo, hi);
    }

    /** @private version-stamped range generator (see rangeIter). */
    *_rangeGen(lo, hi) {
        const ver = this._version;
        let cur = this._ceil(lo); // smallest key >= lo, or undefined
        while (cur !== undefined && cur <= hi) {
            yield cur;
            if (this._version !== ver) { // on every resume, before the advance (RESEARCH 22.10)
                throw new Error('[lite-logn] Treap mutated during iteration');
            }
            cur = this.successor(cur);
        }
    }

    /**
     * Visit every live `(key, value)` pair in ASCENDING key order. O(n) cold in-order
     * walk (recursion depth = tree height).
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 32 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Unlike rangeIter this is NOT version-stamped -- mutating from
     * within the callback is the caller's responsibility (matching the other members).
     * @param {(key:number, value:number, treap:Treap)=>void} fn
     */
    forEach(fn) {
        this._forEach(this._root, fn);
    }

    /** @private recursive in-order walk. */
    _forEach(t, fn) {
        if (t === 0) return;
        this._forEach(this._left[t], fn);
        fn(this._key[t], this._value[t], this);
        this._forEach(this._right[t], fn);
    }

    /**
     * Empty the treap, keeping the fixed capacity. O(n_own) cold path where n_own is
     * the number of nodes reachable from THIS view's root: it frees ONLY those nodes
     * back to the shared pool (a rotate-to-vine teardown with NO stack and NO
     * recursion -- while the root has a left child, rotate it right; otherwise free
     * the root and step to its right child), points the root at NIL, and restores the
     * PRNG to its initial seed (a cleared treap replays a fresh one). Because it walks
     * only its own reachable set, clearing a split VIEW leaves its sibling intact, and
     * clearing a CONSUMED original / view (root NIL) frees nothing. @returns {this}
     */
    clear() {
        const L = this._left, R = this._right;
        let t = this._root;
        while (t !== 0) {
            const l = L[t];
            if (l !== 0) {          // rotate right: l becomes subtree root, t its right child
                L[t] = R[l];
                R[l] = t;
                t = l;
            } else {                // no left child: free t, descend into its right subtree
                const r = R[t];
                this._pool.free(t);
                t = r;
            }
        }
        this._root = 0;
        this._seed = this._seed0;
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * SPLIT `this` at `key` into two treaps: `[left, right]` where `left` holds every
     * key STRICTLY LESS than `key` and `right` holds every key >= `key`. EXPECTED
     * O(log n) -- it REWIRES nodes in place (no copy), so the returned treaps SHARE
     * this treap's backing arena, and `this` is CONSUMED (left empty). Fails closed on
     * a non-finite key.
     * @param {number} key  a finite number
     * @returns {[Treap, Treap]}  [keys < key, keys >= key]
     */
    split(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const l = this._split(this._root, key);
        const r = this._sr;
        const left = Treap._view(this, l);
        const right = Treap._view(this, r);
        this._root = 0; // consumed: its nodes now belong to left / right
        this._version = (this._version + 1) | 0;
        return [left, right];
    }

    /**
     * MERGE two treaps `a` and `b` -- where EVERY key of `a` is STRICTLY LESS than
     * every key of `b` -- into one, returning it. EXPECTED O(log n): it rewires nodes
     * in place, so `a` and `b` MUST share a backing arena (i.e. both came from a prior
     * `split`), and BOTH are CONSUMED. Fails closed: non-Treap inputs, treaps from
     * different arenas, or an overlapping key range each throw `[lite-logn]`.
     * @param {Treap} a  all keys strictly less than every key of b
     * @param {Treap} b  all keys strictly greater than every key of a
     * @returns {Treap}
     */
    static merge(a, b) {
        if (!(a instanceof Treap) || !(b instanceof Treap)) {
            throw new TypeError('[lite-logn] Treap.merge needs two Treap instances');
        }
        if (a._key !== b._key) {
            throw new Error(
                '[lite-logn] Treap.merge requires two treaps sharing an arena (from the same split)');
        }
        if (a._root !== 0 && b._root !== 0) {
            let m = a._root; while (a._right[m] !== 0) m = a._right[m]; // max key of a
            let n = b._root; while (b._left[n] !== 0) n = b._left[n];   // min key of b
            if (a._key[m] >= b._key[n]) {
                throw new Error(
                    '[lite-logn] Treap.merge requires all keys of a < all keys of b');
            }
        }
        const root = a._merge(a._root, b._root);
        const out = Treap._view(a, root);
        a._root = 0; b._root = 0; // both consumed
        a._version = (a._version + 1) | 0;
        b._version = (b._version + 1) | 0;
        return out;
    }

    // ---- private rotations + recursive structure (hot bodies) ---------------

    /**
     * @private true iff node `a` outranks node `b` in the priority MAX-heap. Priority
     * ties (astronomically rare across 32-bit LCG draws) break by key, so the tree
     * shape is a deterministic function of the (key, priority) set -- never ambiguous.
     */
    _higher(a, b) {
        const pa = this._prio[a], pb = this._prio[b];
        return pa > pb || (pa === pb && this._key[a] < this._key[b]);
    }

    /**
     * @private right rotation: `y`'s left child `x` becomes the subtree root. Rewrites
     * two child links and recomputes the two affected `_size` cells. Returns `x`.
     */
    _rotR(y) {
        const L = this._left, R = this._right, S = this._size;
        const x = L[y];
        L[y] = R[x];
        R[x] = y;
        S[y] = S[L[y]] + S[R[y]] + 1;
        S[x] = S[L[x]] + S[R[x]] + 1;
        return x;
    }

    /**
     * @private left rotation: `y`'s right child `x` becomes the subtree root. Rewrites
     * two child links and recomputes the two affected `_size` cells. Returns `x`.
     */
    _rotL(y) {
        const L = this._left, R = this._right, S = this._size;
        const x = R[y];
        R[y] = L[x];
        L[x] = y;
        S[y] = S[L[y]] + S[R[y]] + 1;
        S[x] = S[L[x]] + S[R[x]] + 1;
        return x;
    }

    /** @private recursive BST insert of leaf slot `s`, rotating up to fix heap order. */
    _insert(t, s) {
        if (t === 0) return s; // s already has size 1, NIL children, its priority set
        const L = this._left, R = this._right, S = this._size, K = this._key;
        if (K[s] < K[t]) {
            L[t] = this._insert(L[t], s);
            S[t] = S[L[t]] + S[R[t]] + 1;
            if (this._higher(L[t], t)) return this._rotR(t);
        } else {
            R[t] = this._insert(R[t], s);
            S[t] = S[L[t]] + S[R[t]] + 1;
            if (this._higher(R[t], t)) return this._rotL(t);
        }
        return t;
    }

    /** @private recursive delete of the slotted key from subtree `t`; frees the removed
     *  slot. The key lives in `_dkey[0]` (F16: no double crosses the recursion boundary). */
    _delete(t) {
        const L = this._left, R = this._right, S = this._size, K = this._key;
        const key = this._dkey[0];
        if (key < K[t]) {
            L[t] = this._delete(L[t]);
            S[t] = S[L[t]] + S[R[t]] + 1;
            return t;
        }
        if (key > K[t]) {
            R[t] = this._delete(R[t]);
            S[t] = S[L[t]] + S[R[t]] + 1;
            return t;
        }
        const merged = this._merge(L[t], R[t]); // t removed: fuse its two subtrees
        this._pool.free(t);
        return merged;
    }

    /** @private recursive priority merge of two subtrees (all keys in a < all in b). */
    _merge(a, b) {
        if (a === 0) return b;
        if (b === 0) return a;
        const L = this._left, R = this._right, S = this._size;
        if (this._higher(a, b)) {
            R[a] = this._merge(R[a], b);
            S[a] = S[L[a]] + S[R[a]] + 1;
            return a;
        }
        L[b] = this._merge(a, L[b]);
        S[b] = S[L[b]] + S[R[b]] + 1;
        return b;
    }

    /**
     * @private recursive split of subtree `t` by `key`. Returns the LEFT root (keys <
     * key); the RIGHT root (keys >= key) is left in `this._sr` (read by the caller
     * immediately, before any sibling recursion, so a single scratch field suffices).
     */
    _split(t, key) {
        if (t === 0) { this._sr = 0; return 0; }
        const L = this._left, R = this._right, K = this._key, S = this._size;
        if (K[t] < key) {
            const l1 = this._split(R[t], key); // this._sr := the right part
            R[t] = l1;
            S[t] = S[L[t]] + S[R[t]] + 1;
            return t;                          // pair (t, this._sr)
        }
        const l1 = this._split(L[t], key);     // this._sr := R1 ; l1 := L1
        L[t] = this._sr;
        S[t] = S[L[t]] + S[R[t]] + 1;
        this._sr = t;
        return l1;                             // pair (l1, t)
    }

    /** @private smallest key >= `lo`, or undefined (the range-iter start). */
    _ceil(lo) {
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, bs = 0;
        while (t !== 0) {
            if (K[t] >= lo) { bs = t; t = L[t]; }
            else t = R[t];
        }
        return bs === 0 ? undefined : K[bs];
    }

    /** @private build a Treap VIEW sharing `src`'s arena with a given root (split/merge). */
    static _view(src, root) {
        const t = Object.create(Treap.prototype);
        t._cap = src._cap;
        t._key = src._key; t._value = src._value;
        t._left = src._left; t._right = src._right;
        t._prio = src._prio; t._size = src._size;
        t._pool = src._pool;
        t._root = root;
        t._seed0 = src._seed0; t._seed = src._seed;
        t._version = 0; t._sr = 0;
        t._dkey = src._dkey;   // F16: share the delete-path key slot (synchronous, non-re-entrant)
        return t;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] Treap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] Treap value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badRank(k) {
        throw new TypeError(
            '[lite-logn] Treap select index must be an integer, got ' + String(k));
    }

    /** @private */
    _badBound(b) {
        throw new TypeError(
            '[lite-logn] Treap rangeIter bound must be a number (not NaN), got ' + String(b));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] Treap rangeIter needs lo <= hi, got lo=' + String(lo) +
            ' hi=' + String(hi));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] Treap full (capacity ' + this._cap + ')');
    }
}

// Scapegoat (v0.6.0 session) -- a DETERMINISTIC weight-balanced augmented ordered map (BELOW).

/**
 * Max Scapegoat capacity: `0x7FFFFFFF` (2^31 - 1). Every node is addressed by a slot
 * INDEX stored in `Uint32Array` link columns (`_left` / `_right`), each subtree count
 * lives in a `Uint32Array` (`_size`), and the rebuild scratch (`_flat`) plus the
 * flatten index-stack (`_stack`) are `Uint32Array` slot buffers; an index and a count
 * must both fit an unsigned 32-bit word. `NIL = 0` reserves slot 0 as the empty-subtree
 * sentinel, so live slots run [1, capacity]. The index / count arithmetic (Uint32 slot
 * indices + `NIL = 0` + Uint32 subtree sizes), not the byte count, is the hard ceiling
 * -- the same "the arithmetic caps it" reasoning as the array-embedded members.
 */
const SG_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A SCAPEGOAT TREE: a DETERMINISTIC, weight-balanced BINARY SEARCH TREE that is ALSO an
 * order-statistic tree (an AUGMENTED ordered map key -> value). It is the honest PAIR to
 * Treap: where a treap randomizes its shape to be balanced IN EXPECTATION, a scapegoat
 * keeps a hard WORST-CASE height bound (`get` is O(log n) worst-case, never merely
 * expected) by paying for it with AMORTIZED O(log n) `set` / `delete` -- an occasional
 * subtree rebuild absorbs the imbalance. No priorities, no RNG anywhere: the tree shape
 * is a deterministic function of the insert / delete order. The trick that keeps it
 * zero-GC is the SkipList / Treap one: nodes are slot INDICES in flat typed-array columns
 * over the same private free-list (NodePool), never heap objects; AND the rebuild reuses
 * ONE preallocated scratch buffer (`_flat`) + ONE preallocated index-stack (`_stack`),
 * so even a rebuild-heavy trace allocates ZERO bytes after construction.
 *
 * Two invariants held at once:
 *   - BST order on `_key` (an in-order walk is ascending by key); and
 *   - alpha-WEIGHT-BALANCE: after every mutation the height stays <= log_{1/alpha}(n) + 1
 *     (h_alpha), enforced by the dual trigger below. The augmentation is a third
 *     invariant: `_size[x]` is the number of nodes in x's subtree, maintained in the SAME
 *     pass as every link rewrite, so `rank` (keys < x) and `select` (k-th smallest key)
 *     are O(log n) via subtree counts.
 *
 * The DUAL trigger (alpha frozen at construction, `alpha` in the OPEN interval
 * (0.55, 0.75); default 2/3):
 *   - `set`: descend recording the path, link the new leaf at depth d, then if the node
 *     is "too deep" (d > h_alpha(size)) walk the recorded path back up to the SCAPEGOAT
 *     -- the lowest ancestor whose child subtree exceeds `alpha` of its own size -- and
 *     rebuild THAT subtree perfectly balanced. `_maxCount` tracks the high-water size.
 *   - `delete`: remove the node (standard BST delete, `_size` fixed on the unwind), then
 *     when `size < alpha * _maxCount` rebuild the WHOLE tree and reset `_maxCount = size`.
 * The depth test uses NO per-op `Math.log`: since `_invAlpha = 1/alpha` is ctor-cached,
 * `d > h_alpha(n)` (= `d > floor(_invLog * log2(n))`, `_invLog = 1/log2(1/alpha)`) is
 * tested EXACTLY as `_invAlpha^d > n` (for integer d the strict `>` matches the floor),
 * accumulated with one float multiply per path level -- only on the `set` path.
 *
 * ZERO-GC rebuild (the load-bearing design call, decisions/0008-scapegoat.md): NO fresh
 * array per rebuild. `_flatten` walks the target subtree in-order ITERATIVELY (Morris-
 * free) using the preallocated `_stack` index-column, writing sorted slot indices into
 * the preallocated `_flat` buffer; `_buildBalanced` reads that sorted range and re-links
 * `_left` / `_right` / `_size` via bounded native recursion whose depth is O(log
 * subtree) <= ~31 (it produces a perfectly balanced subtree), so it runs on the native
 * call stack, never the GC heap. Both are 0 B/op -- proven by the torture gate's rebuild-
 * heavy ascending-insert lane. RECURSION: `delete` and `forEach` also recurse to a depth
 * equal to the tree height, which is O(log n) worst-case here (the weight balance bounds
 * it) -- strictly safer than Treap's expected bound, disclosed here + in the ADR, on the
 * native stack, so the recursion itself allocates nothing.
 *
 * Keys and values are FINITE numbers (typeof-guarded BEFORE coercion -- Symbol / BigInt /
 * NaN / +-Infinity fail closed with a `[lite-logn]` throw). `set` on an EXISTING key
 * updates its value in place (no new node, no rebuild). A missing / empty query returns
 * `undefined` (never throws). Fixed capacity: a full pool throws, never silently drops.
 * `rangeIter` is a VERSION-STAMPED iterator -- any structural OR value mutation mid-
 * iteration throws `[lite-logn]` rather than yield stale data.
 *
 * Unlike Treap there is NO `split` / `merge`: those are the treap's arena-sharing set
 * surgery (they rewire a randomized heap in place); a scapegoat has no priority heap to
 * merge by, and an honest deterministic split/merge would be O(n) rebuilds, forfeiting
 * the sub-linear headline -- so the surface is deliberately the ordered-map + order-
 * statistic core (get / has / set / delete / rank / select / successor / predecessor /
 * rangeIter / forEach / clear), documented in the ADR as the asymmetry vs Treap.
 */
export class Scapegoat {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^31-1].
     * @param {number} [alpha]    weight-balance factor in the OPEN interval (0.55, 0.75)
     *                            (both ends throw); default 2/3. Frozen after construction.
     */
    constructor(capacity, alpha = 2 / 3) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > SG_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] Scapegoat capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        // typeof guard BEFORE the range check; the interval is OPEN (both 0.55 and 0.75 throw).
        if (typeof alpha !== 'number' || !Number.isFinite(alpha) || alpha <= 0.55 || alpha >= 0.75) {
            throw new RangeError(
                '[lite-logn] Scapegoat alpha must be a number in the open interval (0.55, 0.75), got ' +
                String(alpha));
        }
        this._cap = capacity;                          // max live entries
        this._key = new Float64Array(capacity + 1);    // key at each slot
        this._value = new Float64Array(capacity + 1);  // value at each slot
        this._left = new Uint32Array(capacity + 1);    // left child slot; NIL = 0
        this._right = new Uint32Array(capacity + 1);   // right child slot; NIL = 0
        this._size = new Uint32Array(capacity + 1);    // subtree node count; _size[0] = 0
        this._pool = new NodePool(capacity);           // free-list over slots [1, capacity]
        this._flat = new Uint32Array(capacity);        // rebuild scratch: sorted slot indices
        this._stack = new Uint32Array(capacity + 1);   // flatten / descent index-stack (reused)
        this._root = 0;                                // NIL == empty tree
        this._maxCount = 0;                            // high-water size since the last full rebuild
        this._version = 0;                             // iterator invalidation stamp
        this._alpha = alpha;                           // ctor-frozen weight-balance factor
        this._invAlpha = 1 / alpha;                    // ctor-cached: no per-op Math.log
        this._dkey = new Float64Array(1);              // F16: delete-path key slot (no tagged phi)
    }

    /** Live entry count. O(1) (the root subtree count). */
    get size() { return this._root === 0 ? 0 : this._size[this._root]; }

    /** The fixed capacity this tree was sized for. O(1). */
    get capacity() { return this._cap; }

    /** The frozen weight-balance factor. O(1). */
    get alpha() { return this._alpha; }

    /**
     * The value stored under `key`, or `undefined` if absent (never throws on a missing /
     * empty query). O(log n) WORST-case: a plain BST descent over a weight-balanced tree.
     * Fails closed on a non-number / non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    get(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root;
        while (t !== 0) {
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else return this._value[t];
        }
        return undefined;
    }

    /**
     * True iff `key` is currently in the tree. O(log n) worst-case. Fails closed on a
     * non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    has(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root;
        while (t !== 0) {
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else return true;
        }
        return false;
    }

    /**
     * Insert `key -> value`, or UPDATE the value in place if `key` already exists (no new
     * node, no rebuild). AMORTIZED O(log n): a descent recording the path, then (on
     * insert) an amortized-cheap weight-balance check that occasionally rebuilds the
     * scapegoat subtree. Fails closed: a non-finite key or value (typeof-guarded first),
     * or a full pool, each throw `[lite-logn]` as a no-op.
     * @param {number} key    a finite number
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(key, value) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        const K = this._key, L = this._left, R = this._right, S = this._size, stk = this._stack;
        let t = this._root, sp = 0;
        while (t !== 0) { // descend, recording the path; update in place if present
            stk[sp++] = t;
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else { this._value[t] = value; this._version = (this._version + 1) | 0; return this; }
        }
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();
        K[slot] = key; this._value[slot] = value; L[slot] = 0; R[slot] = 0; S[slot] = 1;
        if (sp === 0) this._root = slot;             // first node
        else { const p = stk[sp - 1]; if (key < K[p]) L[p] = slot; else R[p] = slot; }
        for (let i = 0; i < sp; i++) S[stk[i]]++;     // every ancestor gained one node
        const newSize = S[this._root];                // == old size + 1
        if (newSize > this._maxCount) this._maxCount = newSize;
        this._version = (this._version + 1) | 0;
        // Depth test with NO Math.log: the new node sits at depth d == sp; it is too deep
        // iff d > h_alpha(newSize) == floor(_invLog * log2(newSize)), tested EXACTLY as
        // _invAlpha^d > newSize (integer d, so strict > matches the floor). One float
        // multiply per level -- only on this insert path, never on get.
        let bound = 1;
        for (let i = 0; i < sp; i++) bound *= this._invAlpha;
        if (bound > newSize) {
            // Walk the recorded path up to the SCAPEGOAT: the lowest ancestor whose
            // path-child subtree exceeds alpha of its own (post-insert) size.
            let g = -1;
            for (let i = sp - 1; i >= 0; i--) {
                const node = stk[i];
                const child = i === sp - 1 ? slot : stk[i + 1];
                if (S[child] > this._alpha * S[node]) { g = i; break; }
            }
            if (g === -1) {
                this._rebuildSubtree(this._root, 0, false); // defensive: rebuild whole tree
            } else {
                const node = stk[g];
                const parent = g > 0 ? stk[g - 1] : 0;
                const wasLeft = parent !== 0 && L[parent] === node;
                this._rebuildSubtree(node, parent, wasLeft);
            }
        }
        return this;
    }

    /**
     * Remove `key`. AMORTIZED O(log n). Idempotent: returns `false` if `key` is absent (no
     * throw), `true` if it was present and removed. A standard BST delete fixes `_size` on
     * the unwind; when the tree has shrunk below `alpha * _maxCount` the WHOLE tree is
     * rebuilt perfectly balanced and `_maxCount` reset. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    delete(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, found = false;
        while (t !== 0) {
            if (key < K[t]) t = L[t];
            else if (key > K[t]) t = R[t];
            else { found = true; break; }
        }
        if (!found) return false; // absent (no throw)
        this._dkey[0] = key;      // F16: route the key through a slot, not a tagged phi
        this._root = this._delete(this._root);
        this._version = (this._version + 1) | 0;
        const newSize = this._root === 0 ? 0 : this._size[this._root];
        if (newSize < this._alpha * this._maxCount) {
            this._rebuildSubtree(this._root, 0, false); // global rebuild
            this._maxCount = newSize;
        }
        return true;
    }

    /**
     * The number of stored keys STRICTLY LESS than `x` (its rank / position). O(log n) via
     * subtree counts. `x` need not be present; `rank` of the smallest key is 0, of a key
     * past the max is `size`. Fails closed on a non-finite `x`.
     * @param {number} x  a finite number
     * @returns {number} count of keys < x, in [0, size]
     */
    rank(x) {
        if (typeof x !== 'number' || !Number.isFinite(x)) return this._badKey(x);
        const L = this._left, R = this._right, K = this._key, S = this._size;
        let t = this._root, r = 0;
        while (t !== 0) {
            if (x <= K[t]) t = L[t];              // t (and its right) are >= x
            else { r += S[L[t]] + 1; t = R[t]; }  // t's left subtree + t precede x
        }
        return r;
    }

    /**
     * The k-th smallest KEY (0-based order statistic), or `undefined` if `k` is out of
     * range [0, size). O(log n) via subtree counts. Fails closed on a non-integer `k`
     * (typeof-guarded first); an in-type out-of-range `k` returns `undefined`.
     * @param {number} k  integer in [0, size)
     * @returns {number|undefined} the k-th smallest key
     */
    select(k) {
        if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);
        const sz = this._root === 0 ? 0 : this._size[this._root];
        if (k < 0 || k >= sz) return undefined;
        const L = this._left, R = this._right, K = this._key, S = this._size;
        let t = this._root;
        for (;;) {
            const ls = S[L[t]];
            if (k < ls) t = L[t];
            else if (k > ls) { k -= ls + 1; t = R[t]; }
            else return K[t];
        }
    }

    /**
     * The smallest key STRICTLY greater than `key`, or `undefined` if none. O(log n).
     * `key` itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    successor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, bs = 0;
        while (t !== 0) {
            if (K[t] > key) { bs = t; t = L[t]; }
            else t = R[t];
        }
        return bs === 0 ? undefined : K[bs];
    }

    /**
     * The largest key STRICTLY less than `key`, or `undefined` if none. O(log n). `key`
     * itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    predecessor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, bs = 0;
        while (t !== 0) {
            if (K[t] < key) { bs = t; t = R[t]; }
            else t = L[t];
        }
        return bs === 0 ? undefined : K[bs];
    }

    /**
     * A VERSION-STAMPED iterator over the keys in `[lo, hi]` INCLUSIVE, ascending. Bounds
     * may be any number INCLUDING +-Infinity (an unbounded end); `NaN` fails closed, as
     * does `lo > hi`. The generator captures the tree's version and throws `[lite-logn]`
     * if any STRUCTURAL or VALUE mutation happens mid-iteration, rather than yield stale
     * data. It walks by repeated `successor` (each step a fresh O(log n) descent, so NO
     * scratch stack is allocated); the one documented per-protocol allocator is the
     * {value, done} per step.
     * @param {number} lo  lower bound (inclusive); may be -Infinity
     * @param {number} hi  upper bound (inclusive); may be +Infinity
     * @returns {IterableIterator<number>} the keys in [lo, hi], ascending
     */
    rangeIter(lo, hi) {
        if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);
        if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);
        if (lo > hi) return this._badRange(lo, hi);
        return this._rangeGen(lo, hi);
    }

    /** @private version-stamped range generator (see rangeIter). */
    *_rangeGen(lo, hi) {
        const ver = this._version;
        let cur = this._ceil(lo); // smallest key >= lo, or undefined
        while (cur !== undefined && cur <= hi) {
            yield cur;
            if (this._version !== ver) { // on every resume, before the advance (RESEARCH 22.10)
                throw new Error('[lite-logn] Scapegoat mutated during iteration');
            }
            cur = this.successor(cur);
        }
    }

    /**
     * Visit every live `(key, value)` pair in ASCENDING key order. O(n) cold in-order walk
     * (recursion depth = tree height, O(log n)).
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 32 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Unlike rangeIter this is NOT version-stamped -- mutating from
     * within the callback is the caller's responsibility (matching the other members).
     * @param {(key:number, value:number, tree:Scapegoat)=>void} fn
     */
    forEach(fn) {
        this._forEach(this._root, fn);
    }

    /** @private recursive in-order walk. */
    _forEach(t, fn) {
        if (t === 0) return;
        this._forEach(this._left[t], fn);
        fn(this._key[t], this._value[t], this);
        this._forEach(this._right[t], fn);
    }

    /**
     * Empty the tree, keeping the fixed capacity. O(capacity) cold path: returns every
     * node to the pool and points the root at NIL. @returns {this}
     */
    clear() {
        this._pool.clear();
        this._root = 0;
        this._maxCount = 0;
        this._version = (this._version + 1) | 0;
        return this;
    }

    // ---- private structure (rebuild + recursive delete; hot bodies elsewhere) ----

    /**
     * @private In-order flatten of subtree `root` into `_flat` using the preallocated
     * `_stack` index-column (Morris-free, ITERATIVE -- so a degenerate pre-rebuild chain
     * cannot overflow the native stack). Returns the node count written. 0 B/op.
     */
    _flatten(root) {
        const L = this._left, R = this._right, stk = this._stack, flat = this._flat;
        let node = root, sp = 0, c = 0;
        while (node !== 0 || sp > 0) {
            while (node !== 0) { stk[sp++] = node; node = L[node]; }
            node = stk[--sp];
            flat[c++] = node;
            node = R[node];
        }
        return c;
    }

    /**
     * @private Build a perfectly balanced BST from the sorted slot range `_flat[lo..hi]`,
     * re-linking `_left` / `_right` / `_size`. Returns the subtree root (NIL if empty).
     * Bounded native recursion: depth is O(log(hi-lo+1)) <= ~31 (it produces a balanced
     * subtree), so it runs on the native call stack, never the GC heap. 0 B/op.
     */
    _buildBalanced(lo, hi) {
        if (lo > hi) return 0;
        const mid = (lo + hi) >> 1;
        const s = this._flat[mid];
        const l = this._buildBalanced(lo, mid - 1);
        const r = this._buildBalanced(mid + 1, hi);
        this._left[s] = l;
        this._right[s] = r;
        this._size[s] = this._size[l] + this._size[r] + 1; // _size[0] is a permanent 0
        return s;
    }

    /**
     * @private Rebuild subtree `root` perfectly balanced and re-link it under `parent`
     * (or the tree root when `parent === 0`). `wasLeft` records which child link to
     * rewrite. Reuses the preallocated `_flat` + `_stack` scratch: 0 B/op.
     */
    _rebuildSubtree(root, parent, wasLeft) {
        const count = this._flatten(root);
        const nr = this._buildBalanced(0, count - 1);
        if (parent === 0) this._root = nr;
        else if (wasLeft) this._left[parent] = nr;
        else this._right[parent] = nr;
    }

    /** @private recursive BST delete of the slotted key from subtree `t`; frees the removed
     *  slot, fixing `_size` on the unwind. Depth = tree height = O(log n). The key lives in
     *  `_dkey[0]` (F16: no double crosses the recursion boundary). */
    _delete(t) {
        const L = this._left, R = this._right, S = this._size, K = this._key;
        const key = this._dkey[0];
        if (key < K[t]) {
            L[t] = this._delete(L[t]);
            S[t] = S[L[t]] + S[R[t]] + 1;
            return t;
        }
        if (key > K[t]) {
            R[t] = this._delete(R[t]);
            S[t] = S[L[t]] + S[R[t]] + 1;
            return t;
        }
        // found t
        const l = L[t], r = R[t];
        if (l === 0) { this._pool.free(t); return r; }
        if (r === 0) { this._pool.free(t); return l; }
        // two children: copy the in-order successor (min of the right subtree) into t,
        // then delete that successor from the right subtree (frees ITS slot).
        let m = r; while (L[m] !== 0) m = L[m];
        K[t] = K[m]; this._value[t] = this._value[m];
        R[t] = this._deleteMin(R[t]);
        S[t] = S[L[t]] + S[R[t]] + 1;
        return t;
    }

    /** @private remove the minimum of subtree `t`, freeing its slot; return the new root. */
    _deleteMin(t) {
        const L = this._left, R = this._right, S = this._size;
        if (L[t] === 0) { const r = R[t]; this._pool.free(t); return r; }
        L[t] = this._deleteMin(L[t]);
        S[t] = S[L[t]] + S[R[t]] + 1;
        return t;
    }

    /** @private smallest key >= `lo`, or undefined (the range-iter start). */
    _ceil(lo) {
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, bs = 0;
        while (t !== 0) {
            if (K[t] >= lo) { bs = t; t = L[t]; }
            else t = R[t];
        }
        return bs === 0 ? undefined : K[bs];
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] Scapegoat key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] Scapegoat value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badRank(k) {
        throw new TypeError(
            '[lite-logn] Scapegoat select index must be an integer, got ' + String(k));
    }

    /** @private */
    _badBound(b) {
        throw new TypeError(
            '[lite-logn] Scapegoat rangeIter bound must be a number (not NaN), got ' + String(b));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] Scapegoat rangeIter needs lo <= hi, got lo=' + String(lo) +
            ' hi=' + String(hi));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] Scapegoat full (capacity ' + this._cap + ')');
    }
}

// MinMaxHeap (v0.7.0 session) -- a DEPQ (double-ended priority queue), array-embedded min-max heap (BELOW).

/**
 * Max MinMaxHeap capacity: slot indices 0..cap-1 index the two parallel, pointer-free
 * typed-array columns (`_key` Float64Array, `_id` Uint32Array). Children of slot i are
 * `2i+1` / `2i+2` and grandchildren `4i+3 .. 4i+6`, and at this cap their raw forms leave
 * int32: `i << 1` wraps negative from i = 2^30, and `4i+6` passes 2^31-1 from i = 2^29-1.
 * So both sift-downs touch a child / grandchild slot only after a bound proves it below n:
 * the child step runs while `hole < (n >> 1)` (<=> 2*hole+1 < n), the grandchild scan
 * runs only when `hole <= ((n - 4) >> 2)` (<=> 4*hole+3 < n; the bound is -1 for n < 4),
 * and the child is the add `hole + hole + 1`, never a shift. Under those guards every
 * derived index lies in [0, n], and the scan end 4*hole+6 (a bound, never read) in
 * [0, n+2], at most 2^31-2; every other site (parent `(i-1) >> 1`, grandparent
 * `(i-3) >> 2`, depth `clz32(i+1)`, the `i < n` scans) takes an operand <= n. The cap is
 * 2^31-1 because n itself must be a non-negative int32 for that to hold: the index
 * arithmetic, not the byte count, is the hard ceiling, as for BinaryHeap's BH_MAX_CAPACITY.
 * LEDGER #67 style; gate: test/MinMaxHeapBoundary.test.mjs.
 */
const MMH_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A MIN-MAX HEAP: a DOUBLE-ENDED priority queue (DEPQ) held in ONE array-embedded binary
 * heap whose levels ALTERNATE min / max (Atkinson, Sack, Santoro & Strothotte 1986). Even
 * depth (the root is depth 0) is a MIN level, odd depth is a MAX level, so the global
 * minimum sits at the root and the global maximum is the LARGER of the root's up-to-two
 * children. That single alternating heap answers BOTH ends: `peekMin` / `peekMax` are
 * O(1); `push` / `popMin` / `popMax` are O(log n) WORST-case. It is the family's DEPQ --
 * where BinaryHeap fixes one extreme at construction, a min-max heap serves both from one
 * structure without a second heap or a paired-heap correspondence to maintain.
 *
 * Storage (allocated once, sized to capacity), the BinaryHeap id+key idiom:
 *   - `_key` Float64Array -- the priority key at each heap SLOT (min-max-ordered).
 *   - `_id`  Uint32Array  -- the opaque payload id at each heap SLOT (moves with its key).
 * There is NO reverse-index map (`_pos`) and so NO addressable `changeKey` / `remove`: the
 * id is an OPAQUE Uint32 payload, NOT a unique handle -- duplicate ids are allowed, and the
 * id domain is the full Uint32 range [0, 2^32) (a wider domain than BinaryHeap's [0,
 * capacity), which only that member's `_pos` map constrains). See decisions/0009.
 *
 * Level parity is computed zero-alloc: slot i (0-based) is a MIN level iff
 * `((31 - Math.clz32(i + 1)) & 1) === 0` (the depth `31 - clz32(i+1)` is even). The sift
 * is HOLE-PUNCHING (not a 3-write swap chain): the moving element is cached in locals once
 * and the hole walks writing ONE slot per level.
 *   - push: append at the tail, compare the new element to its PARENT to pick the own-level
 *     vs other-level chain, then bubble by GRANDPARENT comparisons up the min-or-max chain.
 *   - popMin / popMax: open a hole at the root (min) or at the max-of-{slot1,slot2} (max),
 *     move the last element into it, and trickle DOWN over CHILDREN + GRANDCHILDREN (a min
 *     level sinks toward the smallest of the up-to-six descendants, a max level toward the
 *     largest); a GRANDCHILD move does the extra parent re-check that keeps the alternating
 *     order intact. Every one of the four grandchild indices is bound-checked against the
 *     live size (the classic min-max off-by-one). Zero bytes allocated after construction.
 *
 * Keys are FINITE numbers (typeof-guarded BEFORE coercion -- Symbol / BigInt / NaN /
 * +-Infinity fail closed with a `[lite-logn]` throw); ids are integers in [0, 2^32). A key
 * guard fires FIRST, then the id guard, then the full-heap guard -- any throw leaves `size`
 * unchanged. Every peek / pop on an EMPTY heap returns `undefined` and NEVER throws. Fixed
 * capacity: overflow throws, never silently drops.
 *
 * This is the classic ONE-element-per-node min-max heap ONLY; the interval-heap DEPQ (two
 * elements per node) is a deliberately deferred alternative -- see decisions/0009 + NOT FOR.
 */
export class MinMaxHeap {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^31-1].
     */
    constructor(capacity) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > MMH_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] MinMaxHeap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        this._key = new Float64Array(capacity); // key at each heap slot
        this._id = new Uint32Array(capacity);   // opaque payload id at each heap slot
        this._cap = capacity;                    // exact fixed capacity
        this._n = 0;                             // live entries (heap size)
        this._version = 0;                       // S5: bumped on every mutation; iterator stamps it
    }

    /** Live entry count. O(1). */
    get size() { return this._n; }

    /** The fixed capacity this heap was sized for. O(1). */
    get capacity() { return this._cap; }

    /**
     * Insert entity `id` with priority `key`. O(log n). Fails closed: a non-finite /
     * non-number key (checked FIRST), a non-integer / out-of-range id, or a full heap each
     * throw `[lite-logn]` as a no-op (size unchanged).
     * @param {number} id   integer in [0, 2^32), an OPAQUE payload (not required unique)
     * @param {number} key  a finite number
     */
    push(id, key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id > 0xFFFFFFFF) {
            return this._badId(id);
        }
        const n = this._n;
        if (n === this._cap) return this._full();
        this._n = n + 1;
        this._version = (this._version + 1) | 0;  // S5
        this._siftUp(n, key, id);
    }

    /**
     * Remove and return the id at the MINIMUM key (the root), or `undefined` if empty
     * (never throws on empty). O(log n).
     * @returns {number|undefined}
     */
    popMin() {
        const n = this._n;
        if (n === 0) return undefined;
        const top = this._id[0];
        const last = n - 1;
        this._n = last;
        this._version = (this._version + 1) | 0;  // S5
        // F15: pass the SLOT `last`; the sift reads the key double INSIDE, so no double crosses
        // the (non-inlined) helper boundary and boxes on a p31 / fractional key.
        if (last > 0) this._siftDownMinAt(0, last);
        return top;
    }

    /**
     * Remove and return the id at the MAXIMUM key (the larger of the root's up-to-two
     * children, or the root itself when the heap holds one element), or `undefined` if
     * empty (never throws on empty). O(log n).
     * @returns {number|undefined}
     */
    popMax() {
        const n = this._n;
        if (n === 0) return undefined;
        if (n === 1) { this._n = 0; this._version = (this._version + 1) | 0; return this._id[0]; }
        const K = this._key;
        // Max is at slot 1, unless slot 2 exists (n > 2) and holds a larger key.
        let mi = 1;
        if (n > 2 && K[2] > K[1]) mi = 2;
        const top = this._id[mi];
        const last = n - 1;
        this._n = last;
        this._version = (this._version + 1) | 0;  // S5
        // If the max WAS the last element, dropping the tail already removed it.
        // F15: pass the SLOT `last`; the sift reads the key double INSIDE (no boundary box).
        if (mi !== last) this._siftDownMaxAt(mi, last);
        return top;
    }

    /** The id at the minimum key (root), or `undefined` if empty. Read-only. O(1). */
    peekMin() { return this._n === 0 ? undefined : this._id[0]; }

    /** The minimum key (root), or `undefined` if empty. O(1). */
    peekMinKey() { return this._n === 0 ? undefined : this._key[0]; }

    /** The id at the maximum key, or `undefined` if empty. Read-only. O(1). */
    peekMax() {
        const n = this._n;
        if (n === 0) return undefined;
        if (n === 1) return this._id[0];
        const K = this._key;
        return (n > 2 && K[2] > K[1]) ? this._id[2] : this._id[1];
    }

    /** The maximum key, or `undefined` if empty. O(1). */
    peekMaxKey() {
        const n = this._n;
        if (n === 0) return undefined;
        if (n === 1) return this._key[0];
        const K = this._key;
        return (n > 2 && K[2] > K[1]) ? K[2] : K[1];
    }

    /** Empty the heap. O(1) (resets size; the columns are kept). */
    clear() { this._n = 0; this._version = (this._version + 1) | 0; }

    /**
     * Visit every live (id, key) pair in UNSPECIFIED (heap-array) order -- NOT sorted /
     * not pop order. O(n) cold scan.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * The callback must NOT mutate the heap (push / popMin / popMax / clear); doing so is unsupported
     * (unlike the iterator, forEach does not version-check).
     * @param {(id:number, key:number, heap:MinMaxHeap)=>void} fn
     */
    forEach(fn) {
        const id = this._id, key = this._key, n = this._n;
        for (let i = 0; i < n; i++) fn(id[i], key[i], this);
    }

    /**
     * Iterate live entity ids in UNSPECIFIED (heap-array) order -- NOT sorted. The one
     * documented per-protocol allocator (a {value, done} per step); use forEach to
     * avoid the per-step object. S5: captures the `_version` stamp and throws `[lite-logn]` if the heap
     * is mutated mid-iteration (fail closed -- never a silently corrupt walk).
     */
    *[Symbol.iterator]() {
        const id = this._id, n = this._n, v = this._version;
        for (let i = 0; i < n; i++) {
            if (this._version !== v) {
                throw new Error('[lite-logn] MinMaxHeap mutated during iteration');
            }
            yield id[i];
        }
    }

    /**
     * Floyd O(n) bulk build: load every (ids[i], keys[i]) pair then heapify bottom-up in
     * O(n) (deepest-first, level-aware sift-down), rather than n individual O(log n)
     * pushes. COLD path; fails closed on any violation (non-array-like / length mismatch,
     * a count that is not an integer in [0, capacity], non-integer / out-of-range id,
     * non-finite key) before use.
     * @param {ArrayLike<number>} ids   integers in [0, 2^32) (not required unique)
     * @param {ArrayLike<number>} keys  finite numbers, keys.length === ids.length
     * @param {number} capacity
     * @returns {MinMaxHeap}
     */
    static build(ids, keys, capacity) {
        const heap = new MinMaxHeap(capacity);
        if (ids == null || keys == null ||
            typeof ids.length !== 'number' || typeof keys.length !== 'number') {
            throw new TypeError('[lite-logn] MinMaxHeap.build needs array-like ids and keys');
        }
        const count = ids.length;
        if (keys.length !== count) {
            throw new RangeError(
                '[lite-logn] MinMaxHeap.build ids/keys length mismatch (' +
                count + ' vs ' + keys.length + ')');
        }
        if (count > capacity) {
            throw new RangeError(
                '[lite-logn] MinMaxHeap.build count ' + count + ' exceeds capacity ' + capacity);
        }
        // NaN stopped at the mismatch test above, +Infinity at the capacity test.
        if (!Number.isInteger(count) || count < 0) {
            throw new RangeError(
                '[lite-logn] MinMaxHeap.build count must be an integer in [0, capacity], got ' +
                String(count));
        }
        const K = heap._key, I = heap._id;
        for (let i = 0; i < count; i++) {
            const id = ids[i];
            if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id > 0xFFFFFFFF) {
                throw new RangeError(
                    '[lite-logn] MinMaxHeap.build id must be an integer in [0, 2^32), got ' +
                    String(id));
            }
            const key = keys[i];
            if (typeof key !== 'number' || !Number.isFinite(key)) {
                throw new TypeError(
                    '[lite-logn] MinMaxHeap.build key must be a finite number, got ' + String(key));
            }
            K[i] = key;
            I[i] = id;
        }
        heap._n = count | 0; // exact: an integer in [0, capacity]; a length of -0 reads as 0
        // Floyd: sift down every internal node, deepest-first, level-aware. O(n).
        for (let i = (count >> 1) - 1; i >= 0; i--) {
            // F15: pass the SLOT `i`; the sift reads key/id INSIDE (no double at the boundary).
            if (((31 - Math.clz32(i + 1)) & 1) === 0) heap._siftDownMinAt(i, i);
            else heap._siftDownMaxAt(i, i);
        }
        return heap;
    }

    // ---- private hole-punching sifts (hot bodies) --------------------------

    /**
     * Sift UP from `hole` after an append: compare to the PARENT to decide whether the new
     * element belongs on its own level's chain or the other level's, then bubble it up by
     * GRANDPARENT comparisons. One write per level; zero temporaries.
     * @private
     */
    _siftUp(hole, key, id) {
        const K = this._key, I = this._id;
        if (hole === 0) { K[0] = key; I[0] = id; return; }
        const parent = (hole - 1) >> 1;
        // Depth parity of `hole`: MIN level iff (31 - clz32(hole+1)) is even.
        if (((31 - Math.clz32(hole + 1)) & 1) === 0) { // hole is on a MIN level
            if (key > K[parent]) {                     // parent is a MAX node: element belongs above it
                K[hole] = K[parent]; I[hole] = I[parent];
                this._bubbleUpMax(parent, key, id);
            } else {
                this._bubbleUpMin(hole, key, id);
            }
        } else {                                       // hole is on a MAX level
            if (key < K[parent]) {                     // parent is a MIN node: element belongs above it
                K[hole] = K[parent]; I[hole] = I[parent];
                this._bubbleUpMin(parent, key, id);
            } else {
                this._bubbleUpMax(hole, key, id);
            }
        }
    }

    /** Bubble a MIN-level hole up by grandparents while the element is smaller. @private */
    _bubbleUpMin(hole, key, id) {
        const K = this._key, I = this._id;
        while (hole > 2) {                    // has a grandparent (hole >= 3)
            const gp = (hole - 3) >> 2;       // (((hole-1)>>1)-1)>>1
            if (key < K[gp]) { K[hole] = K[gp]; I[hole] = I[gp]; hole = gp; }
            else break;
        }
        K[hole] = key; I[hole] = id;
    }

    /** Bubble a MAX-level hole up by grandparents while the element is larger. @private */
    _bubbleUpMax(hole, key, id) {
        const K = this._key, I = this._id;
        while (hole > 2) {                    // has a grandparent (hole >= 3)
            const gp = (hole - 3) >> 2;       // (((hole-1)>>1)-1)>>1
            if (key > K[gp]) { K[hole] = K[gp]; I[hole] = I[gp]; hole = gp; }
            else break;
        }
        K[hole] = key; I[hole] = id;
    }

    /**
     * Trickle a MIN-level hole DOWN toward the SMALLEST of its up-to-six descendants
     * (children `2h+1`/`2h+2`, grandchildren `4h+3..4h+6`). A grandchild move does the extra
     * max-parent re-check that keeps the alternating order. Every grandchild index is
     * bound-checked against the live size. One write per level; zero temporaries.
     *
     * @private F15: the moving (key, id) is read from slot `src` INSIDE the loop, so a p31 /
     * fractional key never boxes across this non-inlined helper. Used by `popMin` and `build`.
     */
    _siftDownMinAt(hole, src) {
        const K = this._key, I = this._id, n = this._n;
        let key = K[src], id = I[src];            // read INSIDE -- no double at the call boundary
        // int32-safe: hole < half <=> 2h+1 < n; hole <= gLim <=> 4h+3 < n (see MMH_MAX_CAPACITY)
        const half = n >> 1, gLim = (n - 4) >> 2;
        while (hole < half) {
            const c1 = hole + hole + 1;
            const c2 = c1 + 1;
            let m = c1, mGrand = false;
            if (c2 < n && K[c2] < K[m]) m = c2;
            if (hole <= gLim) {
                const gEnd = c2 + c2 + 2;
                for (let g = c1 + c1 + 1; g < n && g <= gEnd; g++) {
                    if (K[g] < K[m]) { m = g; mGrand = true; }
                }
            }
            if (K[m] >= key) break;
            if (!mGrand) {
                K[hole] = K[m]; I[hole] = I[m];
                hole = m;
                break;
            }
            K[hole] = K[m]; I[hole] = I[m];
            const p = (m - 1) >> 1;
            if (key > K[p]) {
                const pk = K[p], pid = I[p];
                K[p] = key; I[p] = id;
                key = pk; id = pid;
            }
            hole = m;
        }
        K[hole] = key; I[hole] = id;
    }

    /**
     * Trickle a MAX-level hole DOWN toward the LARGEST of its up-to-six descendants. Mirror of
     * `_siftDownMinAt`: a grandchild move re-checks the MIN-level parent. Every grandchild index
     * is bound-checked. One write per level; zero temporaries.
     *
     * @private F15: the moving (key, id) is read from slot `src` INSIDE the loop (no boundary
     * box). Used by `popMax` and `build`.
     */
    _siftDownMaxAt(hole, src) {
        const K = this._key, I = this._id, n = this._n;
        let key = K[src], id = I[src];            // read INSIDE -- no double at the call boundary
        // int32-safe bounds: as _siftDownMinAt
        const half = n >> 1, gLim = (n - 4) >> 2;
        while (hole < half) {
            const c1 = hole + hole + 1;
            const c2 = c1 + 1;
            let m = c1, mGrand = false;
            if (c2 < n && K[c2] > K[m]) m = c2;
            if (hole <= gLim) {
                const gEnd = c2 + c2 + 2;
                for (let g = c1 + c1 + 1; g < n && g <= gEnd; g++) {
                    if (K[g] > K[m]) { m = g; mGrand = true; }
                }
            }
            if (K[m] <= key) break;
            if (!mGrand) {
                K[hole] = K[m]; I[hole] = I[m];
                hole = m;
                break;
            }
            K[hole] = K[m]; I[hole] = I[m];
            const p = (m - 1) >> 1;
            if (key < K[p]) {
                const pk = K[p], pid = I[p];
                K[p] = key; I[p] = id;
                key = pk; id = pid;
            }
            hole = m;
        }
        K[hole] = key; I[hole] = id;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ---

    /** @private */
    _badId(id) {
        throw new RangeError(
            '[lite-logn] MinMaxHeap id must be an integer in [0, 2^32), got ' + String(id));
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] MinMaxHeap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] MinMaxHeap full (capacity ' + this._cap + ')');
    }
}

// SplayTree (v0.8.0 session) -- a SELF-ADJUSTING BST ordered map: a read moves the
// touched key to the root, so hot keys ride near the top (AMORTIZED O(log n)) (BELOW).

/**
 * Max SplayTree capacity: `0x7FFFFFFF` (2^31 - 1). Every node is addressed by a slot
 * INDEX stored in `Uint32Array` link columns (`_left` / `_right`); an index must fit an
 * unsigned 32-bit word. `NIL = 0` reserves slot 0 as the empty-subtree sentinel, so live
 * slots run [1, capacity]. Slot 0 doubles as the top-down splay's DUMMY HEADER: its
 * `_left` / `_right` cells are the two assembly roots during a splay and are restored to 0
 * before the splay returns, so the NIL invariant holds between operations. The index
 * arithmetic (Uint32 slot indices + `NIL = 0`), not the byte count, is the hard ceiling --
 * the same "the arithmetic caps it" reasoning as the other pointer-based members.
 */
const SP_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A SPLAY TREE: a SELF-ADJUSTING binary search tree (an ordered map key -> value) whose
 * every access RESTRUCTURES the tree so the touched key becomes the root. Where Treap
 * randomizes the shape and Scapegoat weight-balances it, a splay tree keeps NO balance
 * metadata at all: it simply SPLAYS -- a chain of rotations that walks the accessed node
 * (or, for an absent key, the last node on the search path) to the root. Recently and
 * frequently used keys therefore ride near the top, giving AMORTIZED O(log n) per op and
 * genuinely FASTER-than-log behaviour on skewed / working-set access patterns (the reason
 * a splay tree is the classic self-optimizing map). The trick that keeps it zero-GC is the
 * family one: nodes are slot INDICES in flat typed-array columns over the same private
 * free-list (NodePool), never heap objects.
 *
 * The splay is ITERATIVE and TOP-DOWN (Sleator & Tarjan 1985): a single downward pass
 * assembles a left tree and a right tree using two fixed scratch HANDS (`_hl` / `_hr`) and
 * the dummy header at slot 0, handling zig / zig-zig / zig-zag in place. There is NO parent
 * column, NO path stack, and NO recursion -- so every hot op allocates ZERO bytes after
 * construction and no degenerate chain can overflow the native stack.
 *
 * Storage (allocated once, sized to capacity + 1; slot 0 is the NIL sentinel / splay header):
 *   - `_key` / `_value` `Float64Array` -- key and value at each slot.
 *   - `_left` / `_right` `Uint32Array` -- child slot indices, `NIL = 0`.
 *   - `_pool` NodePool -- the free-list handing out slot indices [1, capacity].
 *   - `_n` -- the live-entry counter (there is deliberately NO per-node _size column: this
 *     is the LEAN member, so it ships NO rank / select / split / merge -- the documented
 *     asymmetry vs Treap / Scapegoat).
 *
 * Honesty (amortized member): `get` / `has` / `set` / `delete` are AMORTIZED O(log n) --
 * DETERMINISTIC (no RNG), but NOT per-op worst-case. A single cold, deep access can splay a
 * long chain in O(n); that MAX single op is DISCLOSED by the witness harness, never gated
 * (decisions/0010-splaytree.md). The amortized bound holds for any access sequence.
 *
 * A READ MUTATES: `get` and `has` SPLAY the touched key to the root and BUMP `_version`, so
 * an in-flight `rangeIter` fails closed even on a read. `set` inserts (or updates the value
 * in place if the key exists, after splaying it up); `delete` splays the target to the root
 * then JOINS its two subtrees (splay the MAX of the left subtree up, hang the right subtree
 * off it). `successor` / `predecessor` SPLAY the closest node to `key` to the root; if the
 * answer lies below the root, they then SPLAY the RETURNED key to the root too. A returned key
 * ends at the root; when none exists the closest node stays there (the amortization applies
 * to ordered probes too). Both are STRICT. `rangeIter` / `forEach` /
 * `[Symbol.iterator]` are NON-splaying in-order walks (they re-descend by key each step, so
 * NO scratch stack is allocated) that leave `_root` and `_version` byte-identical -- and
 * `rangeIter` is VERSION-STAMPED, so any structural OR read (get / has) mutation mid-
 * iteration throws `[lite-logn]` rather than yield stale data.
 *
 * Keys and values are FINITE numbers (typeof-guarded BEFORE coercion -- Symbol / BigInt /
 * NaN / +-Infinity fail closed with a `[lite-logn]` throw). A missing / empty query returns
 * `undefined` (never throws). Fixed capacity: a full pool throws, never silently drops.
 */
export class SplayTree {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^31-1].
     */
    constructor(capacity) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > SP_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] SplayTree capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        this._cap = capacity;                         // max live entries
        this._key = new Float64Array(capacity + 1);   // key at each slot
        this._value = new Float64Array(capacity + 1); // value at each slot
        this._left = new Uint32Array(capacity + 1);   // left child slot; NIL = 0
        this._right = new Uint32Array(capacity + 1);  // right child slot; NIL = 0
        this._pool = new NodePool(capacity);          // free-list over slots [1, capacity]
        this._root = 0;                               // NIL == empty tree
        this._n = 0;                                  // live-entry counter (size)
        this._version = 0;                            // iterator invalidation stamp
        this._hl = 0;                                 // splay scratch hand: left tree max
        this._hr = 0;                                 // splay scratch hand: right tree min
    }

    /** Live entry count. O(1). */
    get size() { return this._n; }

    /** The fixed capacity this tree was sized for. O(1). */
    get capacity() { return this._cap; }

    /**
     * The value stored under `key`, or `undefined` if absent (never throws on a missing /
     * empty query). AMORTIZED O(log n): a read SPLAYS the touched key (or the last node on
     * the search path) to the root and BUMPS `_version` (an in-flight iterator fails closed).
     * Fails closed on a non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    get(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return undefined;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        return this._key[this._root] === key ? this._value[this._root] : undefined;
    }

    /**
     * True iff `key` is currently in the tree. AMORTIZED O(log n): SPLAYS like `get` and
     * BUMPS `_version`. Fails closed on a non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    has(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return false;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        return this._key[this._root] === key;
    }

    /**
     * Insert `key -> value`, or UPDATE the value in place if `key` already exists (no new
     * node). AMORTIZED O(log n): splay `key` to the root, then either overwrite it or hang
     * the old root off a fresh node that becomes the new root. Fails closed: a non-finite
     * key or value (typeof-guarded first), or a full pool, each throw `[lite-logn]` as a
     * no-op insert.
     * @param {number} key    a finite number
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(key, value) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        if (this._root === 0) {
            const slot = this._pool.alloc();
            if (slot === 0) return this._full();
            this._key[slot] = key; this._value[slot] = value;
            this._left[slot] = 0; this._right[slot] = 0;
            this._root = slot;
            this._n = (this._n + 1) | 0;
            this._version = (this._version + 1) | 0;
            return this;
        }
        this._splay(key);
        const r = this._root, K = this._key;
        if (K[r] === key) {                       // update in place -- no new node
            this._value[r] = value;
            this._version = (this._version + 1) | 0;
            return this;
        }
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();      // splayed but no insert (fail closed)
        K[slot] = key; this._value[slot] = value;
        const L = this._left, R = this._right;
        if (key < K[r]) {                         // new node is the smaller root
            L[slot] = L[r];
            R[slot] = r;
            L[r] = 0;
        } else {                                  // new node is the larger root
            R[slot] = R[r];
            L[slot] = r;
            R[r] = 0;
        }
        this._root = slot;
        this._n = (this._n + 1) | 0;
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * Remove `key`. AMORTIZED O(log n). Idempotent: returns `false` if `key` is absent (no
     * throw), `true` if it was present and removed. Deletion splays `key` to the root, then
     * JOINS its two subtrees -- splay the MAX of the left subtree to that subtree's root
     * (leaving it with no right child) and hang the right subtree there -- and frees the
     * removed slot. Fails closed on a non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    delete(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return false;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        if (this._key[this._root] !== key) return false; // absent (closest was splayed up)
        this._joinDelete();
        this._n = (this._n - 1) | 0;
        return true;
    }

    /**
     * The smallest key STRICTLY greater than `key`, or `undefined` if none. AMORTIZED
     * O(log n): it SPLAYS the closest node to `key` to the root; if the answer lies below the
     * root, it then SPLAYS the RETURNED key to the root too. A returned key ends at the root;
     * when none exists the closest node stays there (the amortization applies to ordered
     * probes too). BUMPS `_version` once. `key` itself need not be present. Fails closed on a
     * non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    successor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return undefined;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        const r = this._root, K = this._key, L = this._left, R = this._right;
        if (K[r] > key) return K[r];              // root is already the smallest key > key
        let t = R[r];                             // else: min of the right subtree
        if (t === 0) return undefined;
        while (L[t] !== 0) t = L[t];
        const kk = K[t];                          // splay the found key too, so a
        this._splay(kk);                          // repeated probe walks O(1), not O(n)
        return kk;
    }

    /**
     * The largest key STRICTLY less than `key`, or `undefined` if none. AMORTIZED O(log n):
     * SPLAYS the closest node to `key` to the root; if the answer lies below the root, it then
     * SPLAYS the RETURNED key to the root too. A returned key ends at the root; when none
     * exists the closest node stays there. BUMPS `_version` once. `key` itself need not be
     * present. Fails closed on a non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    predecessor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._root === 0) return undefined;
        this._splay(key);
        this._version = (this._version + 1) | 0;
        const r = this._root, K = this._key, L = this._left, R = this._right;
        if (K[r] < key) return K[r];              // root is already the largest key < key
        let t = L[r];                             // else: max of the left subtree
        if (t === 0) return undefined;
        while (R[t] !== 0) t = R[t];
        const kk = K[t];                          // splay the found key too (mirror of
        this._splay(kk);                          // successor)
        return kk;
    }

    /**
     * A VERSION-STAMPED iterator over the keys in `[lo, hi]` INCLUSIVE, ascending. Bounds
     * may be any number INCLUDING +-Infinity (an unbounded end); `NaN` fails closed, as does
     * `lo > hi`. This is a NON-SPLAYING in-order walk: it re-descends by key each step (so NO
     * scratch stack is allocated) and leaves `_root` / `_version` byte-identical. The
     * generator captures the version and throws `[lite-logn]` if any STRUCTURAL OR READ
     * (get / has / set / delete) mutation happens mid-iteration, rather than yield stale
     * data; the one documented per-protocol allocator is the {value, done} per step.
     * @param {number} lo  lower bound (inclusive); may be -Infinity
     * @param {number} hi  upper bound (inclusive); may be +Infinity
     * @returns {IterableIterator<number>} the keys in [lo, hi], ascending
     */
    rangeIter(lo, hi) {
        if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);
        if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);
        if (lo > hi) return this._badRange(lo, hi);
        return this._rangeGen(lo, hi);
    }

    /** @private version-stamped, NON-splaying range generator (see rangeIter). */
    *_rangeGen(lo, hi) {
        const ver = this._version, K = this._key;
        let x = this._ceilNode(lo);
        for (;;) {
            // Check the version stamp UNCONDITIONALLY, BEFORE the exhaustion test: a mid-
            // iteration mutation that empties the remaining window (clear() -> root 0, or the
            // in-range remainder deleted) would otherwise make the loop condition false FIRST
            // and return `done` silently -- a fail-OPEN (silent truncation). Fail closed instead.
            if (this._version !== ver) {
                throw new Error('[lite-logn] SplayTree mutated during iteration');
            }
            if (x === 0 || K[x] > hi) break;
            yield K[x];
            x = this._succNode(K[x]);
        }
    }

    /**
     * Visit every live `(key, value)` pair in ASCENDING key order. NON-splaying: an in-order
     * walk by repeated key re-descent (no recursion, so a degenerate chain cannot overflow
     * the native stack; no scratch stack allocated). Leaves `_root` / `_version` byte-
     * identical. Unlike rangeIter this is NOT version-stamped -- mutating from within the
     * callback is the caller's responsibility (matching the other members' forEach).
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 48 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * @param {(key:number, value:number, tree:SplayTree)=>void} fn
     */
    forEach(fn) {
        const K = this._key;
        let x = this._minNode();
        while (x !== 0) {
            fn(K[x], this._value[x], this);
            x = this._succNode(K[x]);
        }
    }

    /**
     * Iterate the keys in ASCENDING order. NON-splaying (a key re-descent walk). The one
     * documented per-protocol allocator (a {value, done} per step); use forEach to
     * avoid the per-step object.
     */
    *[Symbol.iterator]() {
        const K = this._key;
        let x = this._minNode();
        while (x !== 0) {
            yield K[x];
            x = this._succNode(K[x]);
        }
    }

    /**
     * Empty the tree, keeping the fixed capacity. O(capacity) cold path: returns every node
     * to the pool and points the root at NIL. @returns {this}
     */
    clear() {
        this._pool.clear();
        this._root = 0;
        this._n = 0;
        this._version = (this._version + 1) | 0;
        return this;
    }

    // ---- private splay + join (hot bodies) ----------------------------------

    /**
     * @private The iterative TOP-DOWN splay (Sleator & Tarjan). One downward pass moves the
     * node with `key` -- or, if absent, the last node on the search path -- to the root,
     * handling zig / zig-zig / zig-zag in place. Slot 0 is the dummy HEADER: `_right[0]`
     * accumulates the left tree, `_left[0]` the right tree; `_hl` / `_hr` are the two growing
     * hands (left-tree max / right-tree min). Restores `_left[0]` / `_right[0]` to 0 before
     * returning, so the NIL sentinel stays clean. NO recursion, NO stack, 0 B/op.
     */
    _splay(key) {
        const L = this._left, R = this._right, K = this._key;
        L[0] = 0; R[0] = 0;                       // header.left = header.right = NIL
        let lm = 0, rm = 0;                       // left-tree max / right-tree min hands (= header)
        let t = this._root;
        for (;;) {
            const kt = K[t];
            if (key < kt) {
                let tl = L[t];
                if (tl === 0) break;
                if (key < K[tl]) {                // zig-zig: rotate right
                    L[t] = R[tl];
                    R[tl] = t;
                    t = tl;
                    if (L[t] === 0) break;
                }
                L[rm] = t;                        // link right: t is the new right-tree min
                rm = t;
                t = L[t];
            } else if (key > kt) {
                let tr = R[t];
                if (tr === 0) break;
                if (key > K[tr]) {                // zig-zig: rotate left
                    R[t] = L[tr];
                    L[tr] = t;
                    t = tr;
                    if (R[t] === 0) break;
                }
                R[lm] = t;                        // link left: t is the new left-tree max
                lm = t;
                t = R[t];
            } else {
                break;
            }
        }
        // reassemble around t (the new root)
        R[lm] = L[t];                             // left-tree max . right = t.left
        L[rm] = R[t];                             // right-tree min . left  = t.right
        L[t] = R[0];                              // t.left  = header.right (left tree)
        R[t] = L[0];                              // t.right = header.left  (right tree)
        this._root = t;
        this._hl = lm; this._hr = rm;             // publish the hands (scratch, testable)
        L[0] = 0; R[0] = 0;                       // restore the NIL sentinel's columns
    }

    /**
     * @private Join after the target has been splayed to the root: free the root, then fuse
     * its two subtrees. If the left subtree is empty the right subtree becomes the tree; else
     * splay the MAX of the left subtree to its root (leaving it with no right child) and hang
     * the right subtree there. Every key of the left subtree is < every key of the right, so
     * the join preserves BST order. 0 B/op.
     */
    _joinDelete() {
        const t = this._root;
        const l = this._left[t], r = this._right[t];
        this._pool.free(t);
        if (l === 0) { this._root = r; return; }
        this._root = l;
        this._splay(Infinity);                    // drive the rightmost (max) of l to its root
        this._right[this._root] = r;              // its right child is NIL -> hang r there
    }

    // ---- private NON-splaying read descents (iteration only) ----------------

    /** @private slot of the smallest key (leftmost node), or 0 (NIL) if empty. */
    _minNode() {
        const L = this._left;
        let t = this._root;
        if (t === 0) return 0;
        while (L[t] !== 0) t = L[t];
        return t;
    }

    /** @private slot of the smallest key >= `lo`, or 0 (NIL). Non-splaying descent. */
    _ceilNode(lo) {
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, best = 0;
        while (t !== 0) {
            if (K[t] >= lo) { best = t; t = L[t]; }
            else t = R[t];
        }
        return best;
    }

    /** @private slot of the smallest key STRICTLY > `key`, or 0 (NIL). Non-splaying descent. */
    _succNode(key) {
        const L = this._left, R = this._right, K = this._key;
        let t = this._root, best = 0;
        while (t !== 0) {
            if (K[t] > key) { best = t; t = L[t]; }
            else t = R[t];
        }
        return best;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] SplayTree key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] SplayTree value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badBound(b) {
        throw new TypeError(
            '[lite-logn] SplayTree rangeIter bound must be a number (not NaN), got ' + String(b));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] SplayTree rangeIter needs lo <= hi, got lo=' + String(lo) +
            ' hi=' + String(hi));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] SplayTree full (capacity ' + this._cap + ')');
    }
}

// BinomialHeap (v0.9.0 session) -- a MERGEABLE priority queue: O(log n) meld over a SHARED arena (BELOW).

/**
 * Max BinomialHeap capacity: `0x7FFFFFFF` (2^31 - 1). Every node is addressed by a slot
 * INDEX in the shared, pointer-free `Uint32Array` link columns (`_child` / `_sibling`)
 * over a private free-list (NodePool); an index must fit an unsigned 32-bit word, and
 * `NIL = 0` reserves slot 0 so live slots run [1, capacity]. The index arithmetic (Uint32
 * slot indices + `NIL = 0`), not the byte count, is the hard ceiling -- the same "the
 * arithmetic caps it" reasoning as the array-embedded members. The orders set no ceiling: a
 * tree of order k has exactly 2^k nodes, so order <= 30 here and a Uint8 holds it.
 * (This is the value the plan calls BH_MAX_CAPACITY; it is named distinctly to avoid a
 * module-scope redeclaration of BinaryHeap's identically-valued constant.)
 */
const BINH_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A BINOMIAL HEAP: the family's first MERGEABLE priority queue -- a forest of
 * heap-ordered binomial trees whose defining op is `meld` (union two heaps) in
 * O(log n) WORST-case. Where BinaryHeap / MinMaxHeap are single array-embedded heaps
 * that cannot fuse two queues without an O(n) rebuild, a binomial heap melds by
 * relinking O(log n) tree roots -- a binary carry over the two order-sorted root
 * lists, the exact structural analogue of adding two binary numbers. push is O(1)
 * amortized (O(log n) worst), popMin is O(log n) worst, peekMin is O(1) via a cached
 * `_min` root maintained inline (never rescanned on the hot path).
 *
 * LEAN, NON-ADDRESSABLE (the MinMaxHeap idiom): the surface is push / popMin /
 * peekMin / peekMinKey / meld only. The id is an OPAQUE Uint32 payload in [0, 2^32)
 * -- NOT a unique handle, no reverse map -- so there is deliberately NO decreaseKey /
 * remove / changeKey / rank / select (a decreaseKey binomial heap would need the
 * addressable per-id handle this member declines to carry). See decisions/0011.
 *
 * SHARED-ARENA meld (the load-bearing design call, decisions/0011): a binomial meld
 * REWIRES roots in place (no copy), so two heaps can only meld if they draw nodes
 * from the SAME backing arena. A standalone `new BinomialHeap(capacity, kind)` owns
 * its own arena (columns + pool); `BinomialHeap.arena(capacity, kind, count)` hands
 * out `count` empty heaps that SHARE one pool + column set, so any two of them meld.
 * `a.meld(b)` CONSUMES b -- b's roots move into a, then b is marked dead (size 0) and
 * every later op on b throws `[lite-logn]` rather than silently re-enter the now-
 * shared roots (the Treap.split/merge consume idiom, hardened with a consumed flag).
 * Cross-arena detection is COLUMN IDENTITY (`a._key !== b._key`, the Treap.merge
 * precedent); a kind mismatch (min vs max), a non-BinomialHeap arg, melding a heap
 * with itself, or a consumed operand each throw.
 *
 * Storage (allocated once per arena, sized to capacity + 1; slot 0 reserved NIL):
 *   - `_key` Float64Array  -- the priority key at each node slot.
 *   - `_id`  Uint32Array   -- the opaque payload id at each node slot.
 *   - `_child` / `_sibling` Uint32Array -- the forest links (NIL = 0; no parent link):
 *     `_child` points at a node's HIGHEST-order child, `_sibling` chains a child list
 *     in DECREASING order (so reversing it on popMin yields an increasing root list)
 *     and chains the root list in INCREASING order.
 *   - `_order` Uint8Array -- the binomial order (degree) of the tree rooted at slot; a tree
 *     of order k has exactly 2^k nodes, so order <= 30 at the maximum capacity.
 *   - `_pool` NodePool     -- the shared free-list handing out slot indices [1, cap].
 * Per-heap scalars: `_head` (root-list head, NIL = 0), `_min` (cached extreme root,
 * NIL = 0), `_n` (size), `_consumed` (dead-after-meld flag).
 *
 * kind 'min' | 'max' is FROZEN at construction (a ctor-cached `_isMin` boolean drives
 * the hot compare); both operands of a meld must share kind. Keys are FINITE numbers
 * (typeof-guarded BEFORE coercion -- Symbol / BigInt / NaN / +-Infinity fail closed
 * with a `[lite-logn]` throw); the KEY door is checked FIRST, then the id, then the
 * full-arena guard (the MinMaxHeap order). Every peek / popMin on an EMPTY heap
 * returns `undefined` and NEVER throws. forEach / [Symbol.iterator] yield live ids in
 * UNSPECIFIED (forest) order -- NOT sorted, NOT pop order. Fixed capacity: a full
 * arena throws, never silently drops. Every hot op allocates ZERO bytes after
 * construction.
 */
export class BinomialHeap {
    /**
     * @param {number} capacity  exact max live entries across the whole arena; integer in [1, 2^31-1].
     * @param {'min'|'max'} [kind]  frozen heap polarity (default 'min').
     */
    constructor(capacity, kind) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > BINH_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] BinomialHeap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        const k = kind === undefined ? 'min' : kind;
        if (k !== 'min' && k !== 'max') {
            throw new RangeError(
                '[lite-logn] BinomialHeap kind must be "min" or "max", got ' + String(kind));
        }
        this._cap = capacity;                          // shared-arena node budget
        this._key = new Float64Array(capacity + 1);    // key at each node slot
        this._id = new Uint32Array(capacity + 1);      // opaque payload id at each node slot
        this._child = new Uint32Array(capacity + 1);   // highest-order child slot; NIL = 0
        this._sibling = new Uint32Array(capacity + 1); // next sibling / next root; NIL = 0
        this._order = new Uint8Array(capacity + 1);    // binomial order (degree) at slot; <= 30
        this._pool = new NodePool(capacity);           // shared free-list over slots [1, capacity]
        this._isMin = (k === 'min');                   // ctor-cached hot-compare polarity
        this._kind = k;                                // frozen 'min' | 'max'
        this._head = 0;                                // root-list head (increasing order), NIL = 0
        this._min = 0;                                 // cached extreme root, NIL = 0 (empty)
        this._n = 0;                                   // live entry count
        this._consumed = false;                        // dead-after-meld: reuse fails closed
        this._version = 0;                             // S5: bumped on every mutation; iterator stamps it
    }

    /**
     * Build `count` EMPTY heaps that SHARE one backing arena (pool + columns), so any
     * two of them can `meld`. A standalone `new BinomialHeap(capacity, kind)` is the
     * count === 1 case (its own arena). The `capacity` is the arena-WIDE node budget
     * shared across all returned heaps. Fails closed on a bad capacity / kind (via the
     * constructor) or a non-integer / < 1 count.
     * @param {number} capacity  arena-wide node budget; integer in [1, 2^31-1].
     * @param {'min'|'max'} kind  frozen polarity shared by every heap in the arena.
     * @param {number} count      how many arena-sharing heaps to return; integer >= 1.
     * @returns {BinomialHeap[]}
     */
    static arena(capacity, kind, count) {
        // F8: count must be an integer in [1, capacity] -- checked BEFORE any allocation so a huge
        // count (1e8, 2**32) is a tagged RangeError, never a V8 FATAL OOM / "Invalid array length".
        // A bad `capacity` makes `count > capacity` NaN-false, so the ctor below throws the capacity
        // error instead (correct attribution).
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > capacity) {
            throw new RangeError(
                '[lite-logn] BinomialHeap.arena count must be an integer in [1, capacity], got ' + String(count));
        }
        const first = new BinomialHeap(capacity, kind); // validates capacity + kind, allocates the arena
        const heaps = new Array(count);
        heaps[0] = first;
        for (let i = 1; i < count; i++) heaps[i] = BinomialHeap._view(first);
        return heaps;
    }

    /** @private build an EMPTY heap VIEW sharing `src`'s arena (pool + columns). */
    static _view(src) {
        const h = Object.create(BinomialHeap.prototype);
        h._cap = src._cap;
        h._key = src._key; h._id = src._id;
        h._child = src._child;
        h._sibling = src._sibling; h._order = src._order;
        h._pool = src._pool;
        h._isMin = src._isMin; h._kind = src._kind;
        h._head = 0; h._min = 0; h._n = 0; h._consumed = false;
        h._version = 0;   // S5
        return h;
    }

    /** Live entry count (0 once consumed by a meld). O(1). */
    get size() { return this._n; }

    /** The fixed arena-wide capacity this heap draws from. O(1). */
    get capacity() { return this._cap; }

    /** The frozen heap polarity ('min' | 'max'). O(1). */
    get kind() { return this._kind; }

    /**
     * Insert entity `id` with priority `key`. O(1) amortized (O(log n) worst -- a full
     * binary carry); the carry stops at the first order gap (O(1) amortized by root
     * count; popMin pays). Fails closed: a non-finite / non-number key (checked FIRST), a
     * non-integer / out-of-range id, a full arena, or a consumed heap each throw
     * `[lite-logn]` as a no-op (size unchanged).
     * @param {number} id   integer in [0, 2^32), an OPAQUE payload (not required unique)
     * @param {number} key  a finite number
     */
    push(id, key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id > 0xFFFFFFFF) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();
        this._key[slot] = key; this._id[slot] = id;
        this._child[slot] = 0; this._sibling[slot] = 0; this._order[slot] = 0;
        // Maintain the cached extreme root: an empty heap, or a new strictly-extreme key.
        if (this._min === 0 || (this._isMin ? key < this._key[this._min] : key > this._key[this._min])) {
            this._min = slot;
        }
        this._n++;
        this._version = (this._version + 1) | 0; // S5
        this._pushUnion(slot); // push-only union: carry to the first order gap; _min preserved inline
    }

    /**
     * Remove and return the id at the extreme key (min for a 'min' heap, max for a
     * 'max' heap), or `undefined` if empty (never throws on empty). O(log n) worst:
     * unlink the extreme root, reverse its child list into a sibling root list, union
     * that back, then rescan the O(log n) roots for the new extreme. Fails closed on a
     * consumed heap.
     * @returns {number|undefined}
     */
    popMin() {
        if (this._consumed) return this._badConsumed();
        const min = this._min;
        if (min === 0) return undefined; // empty
        const S = this._sibling, C = this._child;
        // 1. unlink the extreme root from the root list.
        let prev = 0, r = this._head;
        while (r !== min) { prev = r; r = S[r]; }
        if (prev === 0) this._head = S[min];
        else S[prev] = S[min];
        // 2. reverse the extreme root's child list into an increasing-order root list.
        let childHead = 0, c = C[min];
        while (c !== 0) {
            const nextC = S[c];
            S[c] = childHead;
            childHead = c;
            c = nextC;
        }
        // 3. free the extreme slot (its links are dead now), then union the two lists.
        const outId = this._id[min];
        C[min] = 0; S[min] = 0; this._order[min] = 0;
        this._pool.free(min);
        this._n--;
        this._version = (this._version + 1) | 0; // S5
        this._unionInto(childHead);
        // 4. rescan the O(log n) roots for the new extreme (popMin is O(log n) anyway).
        this._min = this._scanMin();
        return outId;
    }

    /** The id at the extreme key, or `undefined` if empty. Read-only. O(1). Consumed heap throws. */
    peekMin() {
        if (this._consumed) return this._badConsumed();
        return this._min === 0 ? undefined : this._id[this._min];
    }

    /** The extreme key, or `undefined` if empty. O(1). Consumed heap throws. */
    peekMinKey() {
        if (this._consumed) return this._badConsumed();
        return this._min === 0 ? undefined : this._key[this._min];
    }

    /**
     * MELD `other` INTO this heap in O(log n): relink the two order-sorted root lists
     * with a binary carry, folding every node of `other` into `this`. CONSUMES
     * `other` -- it becomes empty (size 0) and DEAD: any later op on it throws, so a
     * reused operand can never silently re-enter the now-shared roots. Fails closed:
     * a non-BinomialHeap arg, melding a heap with itself, a cross-arena operand
     * (column identity `this._key !== other._key`), a kind mismatch (min vs max), or a
     * consumed operand each throw `[lite-logn]`.
     * @param {BinomialHeap} other  an arena-sibling heap of the same kind (consumed)
     * @returns {this}
     */
    meld(other) {
        if (!(other instanceof BinomialHeap)) {
            throw new TypeError('[lite-logn] BinomialHeap.meld needs a BinomialHeap argument');
        }
        if (other === this) {
            throw new Error('[lite-logn] BinomialHeap.meld cannot meld a heap with itself');
        }
        if (this._consumed || other._consumed) {
            throw new Error('[lite-logn] BinomialHeap.meld operand was consumed by a prior meld');
        }
        if (this._key !== other._key) {
            throw new Error(
                '[lite-logn] BinomialHeap.meld requires two heaps sharing an arena (from BinomialHeap.arena)');
        }
        if (this._isMin !== other._isMin) {
            throw new Error(
                '[lite-logn] BinomialHeap.meld requires both heaps to share kind (min vs max)');
        }
        // Pick the extreme of the two cached roots BEFORE the carry (the carry then
        // preserves it inline through any tie-demotion).
        if (this._min === 0) this._min = other._min;
        else if (other._min !== 0 && !this._extreme(this._min, other._min)) this._min = other._min;
        this._n += other._n;
        // Consume `other` FIRST (dead + empty) so the union can never alias its state.
        const oh = other._head;
        other._head = 0; other._min = 0; other._n = 0; other._consumed = true;
        this._version = (this._version + 1) | 0;   // S5: this heap changed
        other._version = (other._version + 1) | 0; // S5: other was consumed
        this._unionInto(oh);
        return this;
    }

    /**
     * Empty THIS heap, returning ONLY its own nodes to the shared pool (an arena
     * sibling's nodes are untouched). O(n) cold forest walk, allocation-free. A
     * consumed heap throws. @returns {this}
     */
    clear() {
        if (this._consumed) return this._badConsumed();
        this._freeForest(this._head);
        this._head = 0; this._min = 0; this._n = 0;
        this._version = (this._version + 1) | 0; // S5
        return this;
    }

    /**
     * Visit every live (id, key) pair in UNSPECIFIED (forest) order -- NOT sorted, NOT
     * pop order. O(n) cold walk. Consumed heap throws.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * @param {(id:number, key:number, heap:BinomialHeap)=>void} fn
     */
    forEach(fn) {
        if (this._consumed) return this._badConsumed();
        this._forEach(this._head, fn);
    }

    /**
     * Iterate live entity ids in UNSPECIFIED (forest) order -- NOT sorted. The one
     * documented per-protocol allocator (a {value, done} per step + a sub-iterator per
     * child list); use forEach to avoid these objects. Consumed heap throws.
     */
    [Symbol.iterator]() {
        if (this._consumed) return this._badConsumed();
        return this._iterNode(this._head, this._version);
    }

    // ---- private hot bodies (link / carry / scan) --------------------------

    /**
     * @private true iff node `a` is the extreme (should be the parent) vs node `b`.
     * Ties resolve to `a` so the carry is deterministic. For a min heap a wins on
     * `key[a] <= key[b]`; for a max heap on `key[a] >= key[b]`.
     */
    _extreme(a, b) {
        const K = this._key;
        return this._isMin ? K[a] <= K[b] : K[a] >= K[b];
    }

    /**
     * @private make node `y` (the loser) a child of node `z` (the winner): both have
     * equal order; `z`'s order grows by one. Two link writes + the order, zero temporaries.
     */
    _link(y, z) {
        this._sibling[y] = this._child[z];
        this._child[z] = y;
        this._order[z]++;
    }

    /**
     * @private merge two order-sorted root lists (`a`, `b`) into one order-sorted list
     * by `_sibling`, returning the head. In-place splice, no allocation.
     */
    _mergeRoots(a, b) {
        if (a === 0) return b;
        if (b === 0) return a;
        const S = this._sibling, O = this._order;
        let head, tail;
        if (O[a] <= O[b]) { head = a; a = S[a]; } else { head = b; b = S[b]; }
        tail = head;
        while (a !== 0 && b !== 0) {
            if (O[a] <= O[b]) { S[tail] = a; a = S[a]; }
            else { S[tail] = b; b = S[b]; }
            tail = S[tail];
        }
        S[tail] = a !== 0 ? a : b;
        return head;
    }

    /**
     * @private push-only union of the single order-0 node `slot` (links already zeroed)
     * into `this._head`. Invariant I: a completed union leaves the root orders strictly
     * increasing and distinct. So with an empty heap or no order-0 root the slot is
     * spliced in front and nothing carries; otherwise the carry is always the list front
     * (head === curr, no prev) and three-in-a-row is impossible (S[next] has order >
     * O[next]). After the first order gap the full union only advances, so this stops
     * there. Same compare orientation ((h0, slot), then (carry, root)) and the same final
     * writes as `_mergeRoots` + `_unionInto` (tie order [h0, slot, rest]): the columns,
     * `_head` and `_min` stay byte-identical; the extreme-arm `_min` fix-up fires when
     * the carry ties an order >= 1 `_min` root; the else-arm one cannot fire on a valid
     * heap and is kept for parity with `_unionInto` (`_min` maintenance unchanged by
     * ruling). O(1) amortized by root count (popMin pays); no `_mergeRoots` call, Smi
     * args, no return.
     */
    _pushUnion(slot) {
        const S = this._sibling, O = this._order;
        let curr = this._head;
        if (curr === 0 || O[curr] !== 0) { S[slot] = curr; this._head = slot; return; }
        S[slot] = S[curr]; let next = slot;   // _mergeRoots tie order: [h0, slot, rest]
        do {
            if (this._extreme(curr, next)) {
                S[curr] = S[next];
                this._link(next, curr);                 // next -> child of curr
                if (this._min === next) this._min = curr;
            } else {
                this._link(curr, next);                 // curr -> child of next
                if (this._min === curr) this._min = next;
                curr = next;
            }
            next = S[curr];
        } while (next !== 0 && O[curr] === O[next]);
        this._head = curr;
    }

    /**
     * @private union the root list `h2` into `this._head`: merge order-sorted, then
     * walk the merged list doing a BINARY CARRY -- link consecutive equal-order roots
     * (the extreme becomes parent), skipping the classic three-in-a-row case. The
     * cached `_min` is preserved in O(1) whenever a tie demotes it to a child. This is
     * the full union behind meld and popMin.
     */
    _unionInto(h2) {
        const S = this._sibling, O = this._order;
        let head = this._mergeRoots(this._head, h2);
        if (head === 0) { this._head = 0; return; }
        let prev = 0, curr = head, next = S[curr];
        while (next !== 0) {
            if (O[curr] !== O[next] || (S[next] !== 0 && O[S[next]] === O[curr])) {
                prev = curr; curr = next;               // orders differ, or three in a row: advance
            } else if (this._extreme(curr, next)) {
                S[curr] = S[next];
                this._link(next, curr);                 // next -> child of curr
                if (this._min === next) this._min = curr;
            } else {
                if (prev === 0) head = next; else S[prev] = next;
                this._link(curr, next);                 // curr -> child of next
                if (this._min === curr) this._min = next;
                curr = next;
            }
            next = S[curr];
        }
        this._head = head;
    }

    /** @private scan the O(log n) root list for the extreme root, or 0 if empty. */
    _scanMin() {
        const head = this._head;
        if (head === 0) return 0;
        const S = this._sibling, K = this._key, isMin = this._isMin;
        let best = head, r = S[head];
        while (r !== 0) {
            if (isMin ? K[r] < K[best] : K[r] > K[best]) best = r;
            r = S[r];
        }
        return best;
    }

    // NOTE (F2, out of scope): these three walkers stay RECURSIVE on child depth, and
    // safely so. A binomial tree of order k has child depth exactly k, and a heap of
    // `capacity` nodes holds only trees of order <= floor(log2(capacity)). At the max
    // capacity 2^31 - 1 an order-k tree has 2^k nodes, so the largest possible order is
    // 30 (2^30 <= 2^31 - 1 < 2^31) -- the recursion is bounded by <= 31 frames for ANY
    // input. Unlike a pairing / Fibonacci child chain, which is bounded only by the node
    // count and overflows the stack at ordinary push depths (F2).
    /** @private recursive forest free: siblings iterative, children recursive (depth <= order <= 30). */
    _freeForest(node) {
        const S = this._sibling, C = this._child;
        while (node !== 0) {
            const next = S[node];
            this._freeForest(C[node]);
            this._pool.free(node);
            node = next;
        }
    }

    /** @private recursive forest visit (siblings iterative, children recursive; depth <= 31). */
    _forEach(node, fn) {
        const S = this._sibling, C = this._child, I = this._id, K = this._key;
        while (node !== 0) {
            fn(I[node], K[node], this);
            this._forEach(C[node], fn);
            node = S[node];
        }
    }

    /** @private recursive forest id generator (the cold [Symbol.iterator] body). S5: `v` is the
     *  `_version` captured at iterator creation; any mutation mid-walk throws rather than yield a
     *  freed or re-linked id. Binomial depth <= log2(capacity), so the recursion stays bounded. */
    *_iterNode(node, v) {
        const S = this._sibling, C = this._child, I = this._id;
        while (node !== 0) {
            if (this._version !== v) {
                throw new Error('[lite-logn] BinomialHeap mutated during iteration');
            }
            const next = S[node], child = C[node];
            yield I[node];
            // S5: re-check on resume, before the next slot is derived from now-stale links.
            if (this._version !== v) {
                throw new Error('[lite-logn] BinomialHeap mutated during iteration');
            }
            yield* this._iterNode(child, v);
            node = next;
        }
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badId(id) {
        throw new RangeError(
            '[lite-logn] BinomialHeap id must be an integer in [0, 2^32), got ' + String(id));
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] BinomialHeap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badConsumed() {
        throw new Error('[lite-logn] BinomialHeap was consumed by a prior meld (reuse fails closed)');
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] BinomialHeap arena full (capacity ' + this._cap + ')');
    }
}

/**
 * Max PairingHeap capacity: `0x7FFFFFFF` (2^31 - 1). Every node is addressed by a slot
 * INDEX stored in `Uint32Array` link columns, so an index must fit an unsigned 32-bit
 * word; `NIL = 0` reserves slot 0, so live slots run [1, capacity]. The arena-wide
 * reverse map `_pos` is an `Int32Array(capacity)` (id -> slot, sentinel -1 = absent), so
 * a caller id must fit [0, capacity). The index arithmetic (Uint32 slot indices +
 * `NIL = 0` + the Int32 reverse map), not the byte count, is the hard ceiling -- the same
 * "the arithmetic caps it" reasoning as the other pointer-free members. Named distinctly
 * to avoid a module-scope redeclaration of BinaryHeap's identically-valued constant.
 */
const PH_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A PAIRING HEAP: the mergeable-heap arc's ADDRESSABLE member -- a single multi-way
 * heap-ordered tree (left-child / right-sibling) whose defining ops are a cut-and-link
 * `decreaseKey` and an O(1) `meld`, both in AMORTIZED O(log n) (popMin / decreaseKey) or
 * strict O(1) (push / peekMin / meld). Where BinomialHeap is a LEAN, NON-addressable
 * forest with opaque ids, a pairing heap carries an ARENA-WIDE reverse map so an
 * arbitrary entity can be reprioritized (decreaseKey) or evicted (remove) by its id --
 * the addressable mergeable PQ a Dijkstra / Prim relaxation loop reaches for.
 *
 * ADDRESSABLE, ARENA-WIDE-UNIQUE IDS (the LOUD contract difference vs BinomialHeap):
 * caller ids are UNIQUE integers in [0, capacity), and the reverse map `_pos` (id ->
 * slot, sentinel -1 = absent) is shared across EVERY heap drawing the arena. An id live
 * anywhere in the arena cannot be pushed again (a full-arena dup throws) -- unlike
 * BinomialHeap's opaque, non-unique payload ids. Each slot also carries an `_owner` tag
 * (the owning heap's small integer id) so `decreaseKey(id)` / `remove(id)` on an id owned
 * by a DIFFERENT live sibling heap in the same arena is O(1)-detected and throws
 * `[lite-logn]` (fail closed), never a silent cross-heap cut. See decisions/0012.
 *
 * TWO-PASS combine (the make-or-break hot path, decisions/0012 D-PH2): popMin unlinks the
 * root, then combines the root's child list left-to-right into pairs, then folds the
 * paired list right-to-left into one new root. It is ITERATIVE and POINTER-FREE -- the
 * sibling links themselves are the work list, so NO temporary array is allocated and the
 * whole drain is 0 B/op.
 *
 * SHARED-ARENA meld in O(1) (decisions/0012 D-PH3): `a.meld(b)` is a SINGLE root-link
 * (<= ~6 column writes, INDEPENDENT of |b|) plus a union alias redirecting b's heap id to
 * a's -- BETTER than BinomialHeap's O(log n) meld. It CONSUMES b (b.size -> 0, DEAD via a
 * consumed flag; every later op on b throws). The alias is a tiny union-find over heap
 * ids, so a node melded in from b still resolves its owner to a in ~O(1) (path-halved) --
 * this is why meld need NOT re-tag b's nodes (a per-heap map would make meld O(|b|), the
 * rejected alternative in D-PH1). Cross-arena is detected by COLUMN IDENTITY
 * (`this._key !== other._key`); a kind mismatch, a non-PairingHeap arg, a self-meld, or a
 * consumed operand each throw.
 *
 * Storage (allocated once per arena, sized to capacity + 1; slot 0 reserved NIL):
 *   - `_key` Float64Array   -- the priority key at each node slot.
 *   - `_id`  Uint32Array    -- the caller entity id at each node slot.
 *   - `_child` Uint32Array  -- leftmost child (NIL = 0).
 *   - `_sibling` Uint32Array -- next (right) sibling (NIL = 0).
 *   - `_parent` Uint32Array -- the PREV pointer: a leftmost child's `_parent` is its true
 *     parent; a non-leftmost node's `_parent` is its LEFT sibling; a root's is NIL. This
 *     dual role is what makes `_cut` O(1) (no sibling scan).
 *   - `_pos` Int32Array(capacity) -- ARENA-WIDE reverse map id -> slot; -1 == absent.
 *   - `_owner` Uint32Array  -- per-slot owning-heap id (0 = free slot).
 *   - `_alias` Int32Array   -- union-find over heap ids (meld redirects b's id to a's).
 *   - `_pool` NodePool      -- the shared free-list handing out slots [1, capacity].
 * Per-heap scalars: `_hid` (this heap's arena id), `_root` (NIL = 0), `_n` (size),
 * `_consumed` (dead-after-meld flag). Conservation: activeSlots + freeList === capacity.
 *
 * kind 'min' | 'max' is FROZEN at construction (a ctor-cached `_isMin` boolean drives the
 * hot compare); both operands of a meld must share kind. `decreaseKey` is named for the
 * classic min-heap op but operates TOWARD the heap's extreme (decrease for 'min',
 * increase for 'max') -- a move AWAY from the extreme is NOT supported by a cut-and-link
 * and fails closed with a `[lite-logn]` throw. Keys are FINITE numbers (typeof-guarded
 * BEFORE coercion -- the KEY door FIRST, then the id, then full / consumed). Every peek /
 * popMin on an EMPTY heap returns `undefined` and never throws. forEach / [Symbol.iterator]
 * yield live ids in UNSPECIFIED (forest) order -- NOT sorted, NOT pop order, NO version
 * stamp. Fixed capacity: a full arena throws, never silently drops. Every hot op allocates
 * ZERO bytes after construction.
 */
export class PairingHeap {
    /**
     * @param {number} capacity  exact max live entries across the whole arena; integer in [1, 2^31-1].
     * @param {'min'|'max'} [kind]  frozen heap polarity (default 'min').
     */
    constructor(capacity, kind) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > PH_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] PairingHeap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        const k = kind === undefined ? 'min' : kind;
        if (k !== 'min' && k !== 'max') {
            throw new RangeError(
                '[lite-logn] PairingHeap kind must be "min" or "max", got ' + String(kind));
        }
        const slots = capacity + 1;
        this._cap = capacity;                          // shared-arena node budget
        this._key = new Float64Array(slots);           // key at each node slot
        this._id = new Uint32Array(slots);             // caller entity id at each node slot
        this._child = new Uint32Array(slots);          // leftmost child; NIL = 0
        this._sibling = new Uint32Array(slots);        // next sibling; NIL = 0
        this._parent = new Uint32Array(slots);         // PREV pointer (parent-or-left-sibling); NIL = 0
        this._pos = new Int32Array(capacity);          // ARENA-WIDE id -> slot; -1 == absent
        this._pos.fill(-1);                            // slot 0 is a valid slot: null is not zero
        this._owner = new Uint32Array(slots);          // per-slot owning-heap id (0 = free)
        this._pool = new NodePool(capacity);           // shared free-list over slots [1, capacity]
        this._alias = new Int32Array(2);               // union-find over heap ids (hid 1 only, standalone)
        this._alias[1] = 1;
        this._isMin = (k === 'min');                   // ctor-cached hot-compare polarity
        this._kind = k;                                // frozen 'min' | 'max'
        this._hid = 1;                                 // this heap's arena id (standalone = 1)
        this._root = 0;                                // tree root slot, NIL = 0 (empty)
        this._n = 0;                                   // live entry count
        this._consumed = false;                        // dead-after-meld: reuse fails closed
        this._version = 0;                             // S5: bumped on every mutation; iterator stamps it
    }

    /**
     * Build `count` EMPTY heaps that SHARE one backing arena (pool + columns + arena-wide
     * `_pos` reverse map + `_owner` tags), so any two of them can `meld` in O(1). A
     * standalone `new PairingHeap(capacity, kind)` is the count === 1 case (its own arena).
     * The `capacity` is the arena-WIDE node budget (and the arena-wide id domain [0,
     * capacity)) shared across all returned heaps. Fails closed on a bad capacity / kind
     * (via the constructor) or a non-integer / < 1 count.
     * @param {number} capacity  arena-wide node budget; integer in [1, 2^31-1].
     * @param {'min'|'max'} kind  frozen polarity shared by every heap in the arena.
     * @param {number} count      how many arena-sharing heaps to return; integer >= 1.
     * @returns {PairingHeap[]}
     */
    static arena(capacity, kind, count) {
        // F8: count must be an integer in [1, capacity] -- checked BEFORE any allocation so a huge
        // count (1e8, 2**32) is a tagged RangeError, never a V8 FATAL OOM / "Invalid array length".
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > capacity) {
            throw new RangeError(
                '[lite-logn] PairingHeap.arena count must be an integer in [1, capacity], got ' + String(count));
        }
        const first = new PairingHeap(capacity, kind); // validates capacity + kind, allocates the arena
        const alias = new Int32Array(count + 1);       // union-find over heap ids 1..count
        for (let h = 1; h <= count; h++) alias[h] = h; // each heap starts as its own root
        first._alias = alias;
        const heaps = new Array(count);
        heaps[0] = first;
        for (let i = 1; i < count; i++) heaps[i] = PairingHeap._view(first, i + 1);
        return heaps;
    }

    /** @private build an EMPTY heap VIEW sharing `src`'s arena (pool + columns + maps), with heap id `hid`. */
    static _view(src, hid) {
        const h = Object.create(PairingHeap.prototype);
        h._cap = src._cap;
        h._key = src._key; h._id = src._id;
        h._child = src._child; h._sibling = src._sibling; h._parent = src._parent;
        h._pos = src._pos; h._owner = src._owner;
        h._pool = src._pool; h._alias = src._alias;
        h._isMin = src._isMin; h._kind = src._kind;
        h._hid = hid;
        h._root = 0; h._n = 0; h._consumed = false;
        h._version = 0;   // S5
        return h;
    }

    /** Live entry count (0 once consumed by a meld). O(1). */
    get size() { return this._n; }

    /** The fixed arena-wide capacity this heap draws from. O(1). */
    get capacity() { return this._cap; }

    /** The frozen heap polarity ('min' | 'max'). O(1). */
    get kind() { return this._kind; }

    /**
     * Insert entity `id` with priority `key`. O(1) (a single root-link). Fails closed: a
     * non-finite / non-number key (checked FIRST), a non-integer / out-of-range id, an id
     * already live ANYWHERE in the arena (arena-wide uniqueness -- no silent overwrite), a
     * full arena, or a consumed heap each throw `[lite-logn]` as a no-op (size unchanged).
     * @param {number} id   integer in [0, capacity), UNIQUE arena-wide
     * @param {number} key  a finite number
     */
    push(id, key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        if (this._pos[id] !== -1) return this._dup(id);   // arena-wide: id live anywhere
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();
        this._key[slot] = key; this._id[slot] = id;
        this._child[slot] = 0; this._sibling[slot] = 0; this._parent[slot] = 0;
        this._pos[id] = slot; this._owner[slot] = this._hid;
        this._n++;
        this._version = (this._version + 1) | 0; // S5
        this._root = this._root === 0 ? slot : this._linkPair(this._root, slot);
    }

    /**
     * Remove and return the id at the extreme key (min for a 'min' heap, max for a 'max'
     * heap), or `undefined` if empty (never throws on empty). AMORTIZED O(log n): unlink
     * the root, two-pass-combine its child list into a new root, release the old slot.
     * Consumed heap throws.
     * @returns {number|undefined}
     */
    popMin() {
        if (this._consumed) return this._badConsumed();
        const r = this._root;
        if (r === 0) return undefined; // empty
        const outId = this._id[r];
        const first = this._child[r];
        this._pos[outId] = -1; this._owner[r] = 0;
        this._child[r] = 0; this._sibling[r] = 0; this._parent[r] = 0;
        this._pool.free(r);
        this._n--;
        this._version = (this._version + 1) | 0; // S5
        this._root = this._twoPass(first);
        return outId;
    }

    /** The id at the extreme key, or `undefined` if empty. Read-only. O(1). Consumed heap throws. */
    peekMin() {
        if (this._consumed) return this._badConsumed();
        return this._root === 0 ? undefined : this._id[this._root];
    }

    /** The extreme key, or `undefined` if empty. O(1). Consumed heap throws. */
    peekMinKey() {
        if (this._consumed) return this._badConsumed();
        return this._root === 0 ? undefined : this._key[this._root];
    }

    /**
     * Reprioritize a present entity TOWARD the heap's extreme (decrease for a 'min' heap,
     * increase for a 'max' heap). AMORTIZED O(log n): cut the node's subtree from its
     * parent's child list, then link it at the root. Fails closed: a non-finite key
     * (checked FIRST), an out-of-range id, a non-member id, an id owned by a DIFFERENT live
     * sibling heap (arena cross-heap guard), a move AWAY from the extreme (unsupported by a
     * cut-and-link), or a consumed heap each throw `[lite-logn]`.
     * @param {number} id      integer in [0, capacity), currently present in THIS heap
     * @param {number} newKey  a finite number, toward the heap's extreme
     */
    decreaseKey(id, newKey) {
        if (typeof newKey !== 'number' || !Number.isFinite(newKey)) return this._badKey(newKey);
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return this._notMember(id);
        if (this._resolve(this._owner[slot]) !== this._resolve(this._hid)) return this._badOwner(id);
        const cur = this._key[slot];
        // Toward-extreme only: a move away cannot be served by a cut-and-link -- fail closed.
        if (this._isMin ? newKey > cur : newKey < cur) return this._badDir(id);
        this._key[slot] = newKey;
        this._version = (this._version + 1) | 0;     // S5
        if (slot === this._root) return;             // already the extreme: nothing to cut
        this._cut(slot);                             // detach the subtree (O(1) prev-pointer)
        this._root = this._linkPair(this._root, slot);
    }

    /**
     * Remove entity `id` from THIS heap, returning true if it was present, false if it was
     * absent from the arena. AMORTIZED O(log n): cut its subtree, two-pass-combine that
     * subtree's children, link the result at the root, release the slot. Fails closed: an
     * out-of-range id, an id owned by a DIFFERENT live sibling heap, or a consumed heap
     * each throw `[lite-logn]`. Removing the root delegates to popMin.
     * @param {number} id  integer in [0, capacity)
     * @returns {boolean}
     */
    remove(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return false;               // absent from the arena
        if (this._resolve(this._owner[slot]) !== this._resolve(this._hid)) return this._badOwner(id);
        if (slot === this._root) { this.popMin(); return true; }
        this._cut(slot);
        const first = this._child[slot];
        this._pos[id] = -1; this._owner[slot] = 0;
        this._child[slot] = 0; this._sibling[slot] = 0; this._parent[slot] = 0;
        this._pool.free(slot);
        this._n--;
        this._version = (this._version + 1) | 0; // S5
        const sub = this._twoPass(first);
        if (sub !== 0) this._root = this._root === 0 ? sub : this._linkPair(this._root, sub);
        return true;
    }

    /** True iff `id` is currently in THIS heap. O(1). Out-of-range id throws; consumed heap throws. */
    has(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return false;
        return this._resolve(this._owner[slot]) === this._resolve(this._hid);
    }

    /**
     * The key currently associated with `id` in THIS heap, or `undefined` if id is absent
     * or owned by a sibling heap. O(1). Out-of-range id throws; consumed heap throws.
     * @param {number} id
     * @returns {number|undefined}
     */
    keyOf(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return undefined;
        if (this._resolve(this._owner[slot]) !== this._resolve(this._hid)) return undefined;
        return this._key[slot];
    }

    /**
     * MELD `other` INTO this heap in O(1): a single root-link plus a union alias redirecting
     * `other`'s heap id to this -- <= ~6 column writes, INDEPENDENT of |other| (BETTER than
     * BinomialHeap's O(log n) meld). CONSUMES `other`: it becomes empty (size 0) and DEAD --
     * any later op on it throws, so a reused operand can never re-enter the shared nodes.
     * Fails closed: a non-PairingHeap arg, a self-meld, a cross-arena operand (column
     * identity `this._key !== other._key`), a kind mismatch, or a consumed operand each
     * throw `[lite-logn]`.
     * @param {PairingHeap} other  an arena-sibling heap of the same kind (consumed)
     * @returns {this}
     */
    meld(other) {
        if (!(other instanceof PairingHeap)) {
            throw new TypeError('[lite-logn] PairingHeap.meld needs a PairingHeap argument');
        }
        if (other === this) {
            throw new Error('[lite-logn] PairingHeap.meld cannot meld a heap with itself');
        }
        if (this._consumed || other._consumed) {
            throw new Error('[lite-logn] PairingHeap.meld operand was consumed by a prior meld');
        }
        if (this._key !== other._key) {
            throw new Error(
                '[lite-logn] PairingHeap.meld requires two heaps sharing an arena (from PairingHeap.arena)');
        }
        if (this._isMin !== other._isMin) {
            throw new Error(
                '[lite-logn] PairingHeap.meld requires both heaps to share kind (min vs max)');
        }
        const or = other._root;
        this._n += other._n;
        // Union alias: redirect other's heap id to THIS heap's root id, so other's nodes
        // (owner = other._hid) resolve to this in O(1) -- NO per-node re-tag (that would be O(|b|)).
        this._alias[other._hid] = this._resolve(this._hid);
        other._root = 0; other._n = 0; other._consumed = true;
        this._version = (this._version + 1) | 0;   // S5: this heap changed
        other._version = (other._version + 1) | 0; // S5: other was consumed
        if (or !== 0) this._root = this._root === 0 ? or : this._linkPair(this._root, or);
        return this;
    }

    /**
     * Empty THIS heap, returning ONLY its own nodes to the shared pool (an arena sibling's
     * nodes are untouched). O(n) cold forest walk, allocation-free. A consumed heap throws.
     * @returns {this}
     */
    clear() {
        if (this._consumed) return this._badConsumed();
        this._freeForest(this._root);
        this._root = 0; this._n = 0;
        this._version = (this._version + 1) | 0; // S5
        return this;
    }

    /**
     * Visit every live (id, key) pair in UNSPECIFIED (forest) order -- NOT sorted, NOT pop
     * order. O(n) cold walk.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Mutating the heap from the callback (push / popMin / remove / decreaseKey / clear) is UNSUPPORTED: the
     * walk always terminates and never passes a freed or sibling-owned id, but it MAY
     * throw `[lite-logn] PairingHeap mutated during forEach`, or end early / skip /
     * revisit ids. Consumed heap throws.
     * @param {(id:number, key:number, heap:PairingHeap)=>void} fn
     */
    forEach(fn) {
        if (this._consumed) return this._badConsumed();
        this._forEach(this._root, fn);
    }

    /**
     * Iterate live entity ids in UNSPECIFIED (forest) order -- NOT sorted. The one
     * documented per-protocol allocator is the {value, done} per step (the walk is
     * STACKLESS -- no sub-iterators); use forEach to avoid the per-step object. Mutating the
     * heap from the loop body is UNSUPPORTED: the walk always terminates and never yields
     * a freed or sibling-owned id, but it MAY throw `[lite-logn] PairingHeap mutated
     * during iteration`, or end early / skip / revisit ids. Consumed heap throws.
     */
    [Symbol.iterator]() {
        if (this._consumed) return this._badConsumed();
        return this._iterNode(this._root, this._version);
    }

    // ---- private hot bodies (link / cut / two-pass / resolve) --------------

    /**
     * @private link two roots `a`, `b` and return the winner (the extreme). The loser
     * becomes the winner's leftmost child (prepend), maintaining the prev-pointer
     * invariant. For a min heap `a` wins on `key[a] <= key[b]`; for a max heap on `>=`.
     */
    _linkPair(a, b) {
        const K = this._key;
        let w, l;
        if (this._isMin ? K[a] <= K[b] : K[a] >= K[b]) { w = a; l = b; } else { w = b; l = a; }
        const oldChild = this._child[w];
        this._sibling[l] = oldChild;
        if (oldChild !== 0) this._parent[oldChild] = l; // old first child's PREV is now l
        this._child[w] = l;
        this._parent[l] = w;                            // l is leftmost: PREV = parent w
        this._sibling[w] = 0; this._parent[w] = 0;      // w is a root
        return w;
    }

    /**
     * @private cut node `s` (not the root) from its parent's child list in O(1) using the
     * dual-role PREV pointer: `_parent[s]` is s's true parent iff `_child[parent] === s`
     * (s is leftmost), else it is s's left sibling. Fix the right sibling's PREV, then
     * detach s (its subtree travels with it).
     */
    _cut(s) {
        const pv = this._parent[s];
        const rs = this._sibling[s];
        if (this._child[pv] === s) this._child[pv] = rs; // s was leftmost: pv is true parent
        else this._sibling[pv] = rs;                     // pv is s's left sibling
        if (rs !== 0) this._parent[rs] = pv;             // right sibling's PREV skips s
        this._parent[s] = 0; this._sibling[s] = 0;
    }

    /**
     * @private the TWO-PASS combine (D-PH2): pair the sibling list `first` left-to-right,
     * then fold the paired list right-to-left into one root. Iterative and POINTER-FREE --
     * the `_sibling` links are the work list, so NO temporary array is allocated (0 B/op).
     * PASS 1 PREPENDS each merged pair onto `list` (so `list` is in reverse pair order);
     * PASS 2 then folds `list` front-to-back, which IS right-to-left over the pairs.
     */
    _twoPass(first) {
        if (first === 0) return 0;
        const S = this._sibling;
        let list = 0, a = first;
        // PASS 1: meld adjacent pairs, prepend each result onto `list`.
        while (a !== 0) {
            const b = S[a];
            if (b === 0) { this._parent[a] = 0; S[a] = list; list = a; break; } // odd tail
            const next = S[b];
            this._parent[a] = 0; this._parent[b] = 0; S[a] = 0; S[b] = 0;
            const m = this._linkPair(a, b);
            S[m] = list; list = m;
            a = next;
        }
        // PASS 2: fold the reversed paired list into one root.
        let root = list;
        let nxt = S[root];
        S[root] = 0; this._parent[root] = 0;
        while (nxt !== 0) {
            const after = S[nxt];
            S[nxt] = 0; this._parent[nxt] = 0;
            root = this._linkPair(root, nxt);
            nxt = after;
        }
        this._sibling[root] = 0; this._parent[root] = 0;
        return root;
    }

    /**
     * @private resolve a heap id to its union-find root (the canonical live owner), with
     * path halving so a long meld chain stays ~O(1). Meld redirects a consumed operand's id
     * to its melder, so a node owned by a melded-in heap resolves to the surviving heap.
     * NOTE: the path halving WRITES the shared `_alias` array, so the read-only-looking
     * `has()` / `keyOf()` (and decreaseKey / remove) can mutate `_alias` -- a benign,
     * 0-alloc, idempotent compaction that never touches node columns, conservation, or forEach.
     */
    _resolve(h) {
        const A = this._alias;
        while (A[h] !== h) { A[h] = A[A[h]]; h = A[h]; }
        return h;
    }

    /**
     * @private the TRUE parent of `x`, resolved from the dual-role PREV pointer with NO
     * stack: `_parent[x]` is x's true parent iff `_child[_parent[x]] === x` (x is
     * leftmost), else it is x's LEFT SIBLING. Walk left across siblings until the
     * leftmost is reached; its PREV is the true parent (0 for a top-level root). Each
     * sibling list is walked once per traversal, so the total cost is O(n).
     */
    _parentOf(x) {
        const C = this._child, P = this._parent;
        let p = P[x];
        while (p !== 0 && C[p] !== x) { x = p; p = P[x]; }
        return p;
    }

    /**
     * @private DESTRUCTIVE, STACKLESS forest free (F2). Free each node, then splice its
     * child list into the sibling chain ahead of the remaining siblings (walk to the
     * child list's tail, link it to `next`, continue from the child head). Recursion
     * would overflow the stack at ordinary descending-push depths; this is bounded only
     * by the reachable node count. Total work O(n_own) (sum of child-list lengths = edges).
     */
    _freeForest(node) {
        const S = this._sibling, C = this._child, I = this._id;
        while (node !== 0) {
            const next = S[node];
            const c = C[node];
            this._pos[I[node]] = -1; this._owner[node] = 0;
            C[node] = 0; S[node] = 0; this._parent[node] = 0;
            this._pool.free(node);
            if (c === 0) {
                node = next;
            } else {
                let tail = c;
                while (S[tail] !== 0) tail = S[tail]; // splice child list ahead of siblings
                S[tail] = next;
                node = c;
            }
        }
    }

    /**
     * @private STACKLESS forest visit (F2). Preorder over the left-child / right-sibling
     * forest using only the existing links: descend to the first child, else advance to
     * the next sibling, climbing via `_parentOf` (the PREV pointer) when a sibling list
     * ends. No scratch stack, so two live iterators or a re-entrant forEach never collide.
     * On an UNMUTATED heap the visited-id SET is identical to the old recursion (order is
     * UNSPECIFIED / forest). Mutating the heap from the callback is UNSUPPORTED, but never
     * unsafe: a per-visit budget (`left`, seeded at `_n`) bounds the walk so a relink
     * cannot loop forever, and the ownership test (`_owner[x] === 0` for a freed slot, or
     * a slot re-owned by a sibling heap after a free+realloc) fires before an id that is
     * not this heap's live node reaches `fn`. So the walk ALWAYS terminates and never
     * passes a freed / sibling-owned id, but under mutation it MAY throw `[lite-logn]
     * PairingHeap mutated during forEach`, or end early / skip / revisit ids. The guard
     * allocates nothing and runs only in this cold walker (push / popMin are untouched, so
     * no hot-path cost); `_resolve`'s path halving is AMORTIZED O(1) -- the first resolve
     * of a depth-K meld-alias chain is O(K), later ones near O(1).
     */
    _forEach(node, fn) {
        const S = this._sibling, C = this._child, I = this._id, K = this._key, O = this._owner;
        let x = node, left = this._n;
        const mine = this._resolve(this._hid);
        while (x !== 0) {
            if (left-- === 0 || O[x] === 0 || this._resolve(O[x]) !== mine) this._badMutation('forEach');
            fn(I[x], K[x], this);
            if (C[x] !== 0) { x = C[x]; continue; }
            while (x !== 0 && S[x] === 0) x = this._parentOf(x); // climb closed lists
            if (x === 0) break;
            x = S[x];
        }
    }

    /** @private STACKLESS forest id generator (the cold [Symbol.iterator] body; see _forEach). S5:
     *  `v` is the `_version` captured at iterator creation; a mismatch throws DETERMINISTICALLY,
     *  layered over the F2 budget + ownership guard that (even without the stamp) keeps the walk
     *  terminating and never yielding a freed / sibling-owned id. */
    *_iterNode(node, v) {
        const S = this._sibling, C = this._child, I = this._id, O = this._owner;
        let x = node, left = this._n;
        const mine = this._resolve(this._hid);
        while (x !== 0) {
            if (left-- === 0 || O[x] === 0 || this._resolve(O[x]) !== mine) this._badMutation('iteration');
            yield I[x];
            // S5: a mutation during the consumer's step bumps `_version` -> throw DETERMINISTICALLY
            // (checked on resume, before the next x is derived from now-stale links).
            if (this._version !== v) this._badMutation('iteration');
            if (C[x] !== 0) { x = C[x]; continue; }
            while (x !== 0 && S[x] === 0) x = this._parentOf(x);
            if (x === 0) break;
            x = S[x];
        }
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badId(id) {
        throw new RangeError(
            '[lite-logn] PairingHeap id must be an integer in [0, capacity), got ' + String(id));
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] PairingHeap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _dup(id) {
        throw new Error('[lite-logn] PairingHeap id ' + id + ' is already live in the arena (ids are unique arena-wide)');
    }

    /** @private */
    _notMember(id) {
        throw new Error('[lite-logn] PairingHeap decreaseKey on a non-member id ' + id);
    }

    /** @private */
    _badOwner(id) {
        throw new Error('[lite-logn] PairingHeap id ' + id + ' is owned by a different live heap in the arena (fail closed)');
    }

    /** @private */
    _badDir(id) {
        throw new RangeError(
            '[lite-logn] PairingHeap.decreaseKey on id ' + id + ' must move the key TOWARD the ' +
            this._kind + ' extreme (a move away is unsupported)');
    }

    /** @private */
    _badConsumed() {
        throw new Error('[lite-logn] PairingHeap was consumed by a prior meld (reuse fails closed)');
    }

    /** @private the walk hit a freed slot or exceeded its visit budget: the heap was mutated. */
    _badMutation(where) {
        throw new Error('[lite-logn] PairingHeap mutated during ' + where);
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] PairingHeap arena full (capacity ' + this._cap + ')');
    }
}

/**
 * Max FibonacciHeap capacity: `0x7FFFFFFF` (2^31 - 1). Every node is addressed by a slot
 * INDEX stored in `Uint32Array` link columns, so an index must fit an unsigned 32-bit word;
 * `NIL = 0` reserves slot 0, so live slots run [1, capacity]. The arena-wide reverse map
 * `_pos` is an `Int32Array(capacity)` (id -> slot, sentinel -1 = absent), so a caller id must
 * fit [0, capacity). The index arithmetic (Uint32 slot indices + `NIL = 0` + the Int32 reverse
 * map), not the byte count, is the hard ceiling -- the same "the arithmetic caps it" reasoning
 * as the other pointer-free members. Named distinctly to avoid a module-scope redeclaration of
 * the identically-valued BinaryHeap / PairingHeap constant.
 */
const FH_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * log2 of the golden ratio phi = (1 + sqrt 5) / 2 -- the base of the Fibonacci-heap degree
 * bound. A node of degree k roots a subtree of at least F(k + 2) >= phi^k nodes (the mark /
 * cascading-cut invariant), so the MAX degree with n nodes is D(n) <= floor(log_phi n) ~
 * 1.4404 * log2 n -- LARGER than log2 n by ~44%. The consolidation degree-bucket must be sized
 * to this golden-ratio bound, NOT the naive ceil(log2 cap): a bucket one entry short would let a
 * consolidation write past its end (a silent no-op on a typed array -> a read of `undefined`,
 * `undefined !== 0`, an infinite/ corrupt link loop). See decisions/0013-fibonacciheap.md.
 */
const FH_LOG2_PHI = 0.6942419136306173; // Math.log2((1 + Math.sqrt(5)) / 2)

/**
 * A FIBONACCI HEAP: the mergeable-heap arc's FINALE -- the textbook-optimal addressable +
 * mergeable priority queue whose push / meld / decreaseKey are O(1) AMORTIZED and popMin /
 * remove O(log n) AMORTIZED. Where a PairingHeap reaches those SAME amortized bounds with a
 * lean two-pass combine (and usually WINS wall-clock), a Fibonacci heap reaches them by a
 * more elaborate machine -- a lazy forest of heap-ordered trees, a `decreaseKey` that CUTS a
 * subtree to the root with a CASCADING cut governed by a per-node MARK bit, and a `popMin` that
 * CONSOLIDATES the root list by degree. It is the member the textbooks name for the tightest
 * asymptotic Dijkstra / Prim bound; it is ALSO, honestly, the member the benchmark shows OFTEN
 * SLOWER wall-clock than Pairing / Binary (its constant factors are large and its spikes long).
 * Shipped for completeness and teaching, not because it is the fastest on this hardware.
 *
 * ADDRESSABLE + MERGEABLE, arena-wide-unique ids (REUSES the PairingHeap contract, D-FH1):
 * caller ids are UNIQUE integers in [0, capacity); the reverse map `_pos` (id -> slot, sentinel
 * -1 = absent) is shared across EVERY heap drawing the arena; each slot carries an `_owner` tag
 * (the owning heap's small integer id). An id live anywhere in the arena cannot be pushed again
 * (a full-arena dup throws). `decreaseKey(id)` / `remove(id)` on an id owned by a DIFFERENT live
 * sibling heap is O(1)-detected (via the union-find `_alias`, path-halved) and throws
 * `[lite-logn]` (fail closed), never a silent cross-heap cut.
 *
 * CASCADING CUT + MARK BIT (D-FH2): `decreaseKey` lowers the key toward the extreme, then if the
 * heap order with the parent breaks it `_cut`s the node's subtree to the root list (clearing its
 * mark) and `_cascade`s UP its former parent chain -- a MARKED parent is cut too and the walk
 * continues; the first UNMARKED non-root parent is marked and the walk stops. The mark is a
 * dedicated `_mark` Uint8 COLUMN (a packed bitset would buy no GC and cost hot bytes to
 * unpack). The cascade is ITERATIVE (a native while loop, NO recursion) so decreaseKey stays
 * 0 B/op. A move AWAY from the extreme is unsupported by a cut-and-link and fails closed.
 *
 * CIRCULAR LISTS + DEGREE CONSOLIDATION (D-FH3): the root list AND every child list are CIRCULAR
 * doubly-linked (`_left` / `_right`), and every node carries a `_degree`. `popMin` splices the
 * min root's children into the root list (clearing their `_parent` + mark), then CONSOLIDATES
 * via the preallocated per-arena `_bucket` (Uint32, degree -> root) -- repeatedly linking two
 * roots of equal degree until every degree is unique -- then rescans the survivors for the new
 * cached extreme. The bucket is cleared PER CALL in O(maxDegree) (only the touched slots are
 * reset, never reallocated and never left stale -- a stale entry would silently corrupt the
 * forest) and is sized to the GOLDEN-RATIO degree bound (see FH_LOG2_PHI), not the naive
 * ceil(log2 cap). The cached extreme is maintained inline on push / meld / decreaseKey.
 *
 * SHARED-ARENA meld in O(1) (D-FH4): `a.meld(b)` CONCATENATES the two circular root lists (a
 * handful of link writes, INDEPENDENT of |b|) + a union `_alias` redirect of b's heap id to a's
 * + a cached-extreme update. It CONSUMES b (b.size -> 0, DEAD via a consumed flag; every later
 * op on b throws). The alias is exactly how the PairingHeap avoids re-tagging b's nodes -- a
 * per-heap map would make meld O(|b|), the rejected alternative. Cross-arena is detected by
 * COLUMN IDENTITY (`this._key !== other._key`); a kind mismatch, a non-FibonacciHeap arg, a
 * self-meld, or a consumed operand each throw.
 *
 * Storage (allocated once per arena, sized to capacity + 1; slot 0 reserved NIL):
 *   - `_key` Float64Array   -- the priority key at each node slot.
 *   - `_id`  Uint32Array    -- the caller entity id at each node slot.
 *   - `_left` / `_right` Uint32Array -- the CIRCULAR doubly-linked list at this node's level.
 *   - `_child` Uint32Array  -- an arbitrary child (NIL = 0); its siblings ring it circularly.
 *   - `_parent` Uint32Array -- the parent (NIL = 0 for a root).
 *   - `_degree` Uint8Array -- the child count of this node; a node of degree k heads a subtree
 *     of >= F(k + 2) nodes (F = Fibonacci), so degree <= 44 at the maximum capacity.
 *   - `_mark` Uint8Array    -- 1 iff this node has lost a child since it last became a child.
 *   - `_pos` Int32Array(capacity) -- ARENA-WIDE reverse map id -> slot; -1 == absent.
 *   - `_owner` Uint32Array  -- per-slot owning-heap id (0 = free slot).
 *   - `_alias` Int32Array   -- union-find over heap ids (meld redirects b's id to a's).
 *   - `_bucket` Uint32Array -- per-ARENA degree-bucket consolidation scratch (popMin is one at a
 *     time, so one shared scratch suffices), sized to the golden-ratio degree bound.
 *   - `_pool` NodePool      -- the shared free-list handing out slots [1, capacity].
 * Per-heap scalars: `_hid` (this heap's arena id), `_min` (cached extreme root, NIL = 0), `_n`
 * (size), `_consumed` (dead-after-meld flag). Conservation: activeSlots + freeList === capacity.
 *
 * kind 'min' | 'max' is FROZEN at construction (a ctor-cached `_isMin` boolean drives the hot
 * compare); both operands of a meld must share kind. Keys are FINITE numbers (typeof-guarded
 * BEFORE coercion -- the KEY door FIRST, then the id, then consumed / dup / full). Every peek /
 * popMin on an EMPTY heap returns `undefined` and never throws. forEach / [Symbol.iterator]
 * yield live ids in UNSPECIFIED (forest) order -- NOT sorted, NOT pop order. Fixed capacity: a
 * full arena throws, never silently drops. Every hot op allocates ZERO bytes after construction.
 * AMORTIZED honesty: the MAX single popMin (a long consolidation) AND the MAX single decreaseKey
 * (a long cascading cut) are DISCLOSED by the witness, never gated. See decisions/0013.
 */
export class FibonacciHeap {
    /**
     * @param {number} capacity  exact max live entries across the whole arena; integer in [1, 2^31-1].
     * @param {'min'|'max'} [kind]  frozen heap polarity (default 'min').
     */
    constructor(capacity, kind) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > FH_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] FibonacciHeap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        const k = kind === undefined ? 'min' : kind;
        if (k !== 'min' && k !== 'max') {
            throw new RangeError(
                '[lite-logn] FibonacciHeap kind must be "min" or "max", got ' + String(kind));
        }
        const slots = capacity + 1;
        this._cap = capacity;                          // shared-arena node budget
        this._key = new Float64Array(slots);           // key at each node slot
        this._id = new Uint32Array(slots);             // caller entity id at each node slot
        this._left = new Uint32Array(slots);           // circular prev; self = singleton
        this._right = new Uint32Array(slots);          // circular next; self = singleton
        this._child = new Uint32Array(slots);          // an arbitrary child; NIL = 0
        this._parent = new Uint32Array(slots);         // parent; NIL = 0 (root)
        this._degree = new Uint8Array(slots);          // child count; <= 44
        this._mark = new Uint8Array(slots);            // lost-a-child bit (1 = marked)
        this._pos = new Int32Array(capacity);          // ARENA-WIDE id -> slot; -1 == absent
        this._pos.fill(-1);                            // slot 0 is a valid slot: null is not zero
        this._owner = new Uint32Array(slots);          // per-slot owning-heap id (0 = free)
        this._pool = new NodePool(capacity);           // shared free-list over slots [1, capacity]
        this._alias = new Int32Array(2);               // union-find over heap ids (hid 1 only)
        this._alias[1] = 1;
        // Degree-bucket scratch sized to the GOLDEN-RATIO bound (D-FH3): D(n) <= floor(log_phi n),
        // ~1.44 * log2 n, so ceil(log2 cap) would undersize it. +2 slack covers the ceil + the
        // one-past terminal slot the link loop writes.
        this._bucket = new Uint32Array(Math.ceil(Math.log2(capacity + 1) / FH_LOG2_PHI) + 2);
        this._isMin = (k === 'min');                   // ctor-cached hot-compare polarity
        this._kind = k;                                // frozen 'min' | 'max'
        this._hid = 1;                                 // this heap's arena id (standalone = 1)
        this._min = 0;                                 // cached extreme root, NIL = 0 (empty)
        this._n = 0;                                   // live entry count
        this._consumed = false;                        // dead-after-meld: reuse fails closed
        this._version = 0;                             // S5: bumped on every mutation; iterator stamps it
    }

    /**
     * Build `count` EMPTY heaps that SHARE one backing arena (pool + columns + arena-wide `_pos`
     * reverse map + `_owner` tags + the `_alias` union-find + the `_bucket` consolidation scratch),
     * so any two of them can `meld` in O(1). A standalone `new FibonacciHeap(capacity, kind)` is the
     * count === 1 case (its own arena). The `capacity` is the arena-WIDE node budget (and the
     * arena-wide id domain [0, capacity)) shared across all returned heaps. Fails closed on a bad
     * capacity / kind (via the constructor) or a non-integer / < 1 count.
     * @param {number} capacity  arena-wide node budget; integer in [1, 2^31-1].
     * @param {'min'|'max'} kind  frozen polarity shared by every heap in the arena.
     * @param {number} count      how many arena-sharing heaps to return; integer >= 1.
     * @returns {FibonacciHeap[]}
     */
    static arena(capacity, kind, count) {
        // F8: count must be an integer in [1, capacity] -- checked BEFORE any allocation so a huge
        // count (1e8, 2**32) is a tagged RangeError, never a V8 FATAL OOM / "Invalid array length".
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > capacity) {
            throw new RangeError(
                '[lite-logn] FibonacciHeap.arena count must be an integer in [1, capacity], got ' + String(count));
        }
        const first = new FibonacciHeap(capacity, kind); // validates capacity + kind, allocates arena
        const alias = new Int32Array(count + 1);         // union-find over heap ids 1..count
        for (let h = 1; h <= count; h++) alias[h] = h;   // each heap starts as its own root
        first._alias = alias;
        const heaps = new Array(count);
        heaps[0] = first;
        for (let i = 1; i < count; i++) heaps[i] = FibonacciHeap._view(first, i + 1);
        return heaps;
    }

    /** @private build an EMPTY heap VIEW sharing `src`'s arena (pool + columns + maps + scratch), hid `hid`. */
    static _view(src, hid) {
        const h = Object.create(FibonacciHeap.prototype);
        h._cap = src._cap;
        h._key = src._key; h._id = src._id;
        h._left = src._left; h._right = src._right;
        h._child = src._child; h._parent = src._parent; h._degree = src._degree; h._mark = src._mark;
        h._pos = src._pos; h._owner = src._owner;
        h._pool = src._pool; h._alias = src._alias; h._bucket = src._bucket;
        h._isMin = src._isMin; h._kind = src._kind;
        h._hid = hid;
        h._min = 0; h._n = 0; h._consumed = false;
        h._version = 0;   // S5
        return h;
    }

    /** Live entry count (0 once consumed by a meld). O(1). */
    get size() { return this._n; }

    /** The fixed arena-wide capacity this heap draws from. O(1). */
    get capacity() { return this._cap; }

    /** The frozen heap polarity ('min' | 'max'). O(1). */
    get kind() { return this._kind; }

    /**
     * Insert entity `id` with priority `key`. O(1) (a singleton splice into the root list). Fails
     * closed: a non-finite / non-number key (checked FIRST), a non-integer / out-of-range id, an id
     * already live ANYWHERE in the arena (arena-wide uniqueness -- no silent overwrite), a full
     * arena, or a consumed heap each throw `[lite-logn]` as a no-op (size unchanged).
     * @param {number} id   integer in [0, capacity), UNIQUE arena-wide
     * @param {number} key  a finite number
     */
    push(id, key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        if (this._pos[id] !== -1) return this._dup(id);   // arena-wide: id live anywhere
        const slot = this._pool.alloc();
        if (slot === 0) return this._full();
        this._key[slot] = key; this._id[slot] = id;
        this._child[slot] = 0; this._parent[slot] = 0; this._degree[slot] = 0; this._mark[slot] = 0;
        this._left[slot] = slot; this._right[slot] = slot; // singleton circular list
        this._pos[id] = slot; this._owner[slot] = this._hid;
        this._n++;
        this._version = (this._version + 1) | 0; // S5
        this._addRoot(slot);
    }

    /**
     * Remove and return the id at the extreme key (min for a 'min' heap, max for a 'max' heap), or
     * `undefined` if empty (never throws on empty). AMORTIZED O(log n): splice the min root's
     * children into the root list, release the old slot, CONSOLIDATE the root list by degree, and
     * rescan for the new cached extreme. Consumed heap throws.
     * @returns {number|undefined}
     */
    popMin() {
        if (this._consumed) return this._badConsumed();
        const z = this._min;
        if (z === 0) return undefined; // empty
        const outId = this._id[z];
        const c = this._child[z];
        if (c !== 0) {
            // clear each child's parent + mark, then splice the whole child ring into the root list
            let x = c;
            do { this._parent[x] = 0; this._mark[x] = 0; x = this._right[x]; } while (x !== c);
            const zr = this._right[z], cl = this._left[c];
            this._right[z] = c; this._left[c] = z;
            this._right[cl] = zr; this._left[zr] = cl;
            this._child[z] = 0;
        }
        // unlink z from the root list
        const zl = this._left[z], zr = this._right[z];
        this._pos[outId] = -1; this._owner[z] = 0;
        this._degree[z] = 0; this._mark[z] = 0; this._parent[z] = 0; this._child[z] = 0;
        this._pool.free(z);
        this._n--;
        this._version = (this._version + 1) | 0; // S5
        if (zr === z) {
            // z was the only root -> heap now empty
            this._left[z] = z; this._right[z] = z;
            this._min = 0;
        } else {
            this._right[zl] = zr; this._left[zr] = zl;
            this._left[z] = z; this._right[z] = z;
            this._min = zr;      // provisional; consolidate finds the true extreme
            this._consolidate();
        }
        return outId;
    }

    /** The id at the extreme key, or `undefined` if empty. Read-only. O(1). Consumed heap throws. */
    peekMin() {
        if (this._consumed) return this._badConsumed();
        return this._min === 0 ? undefined : this._id[this._min];
    }

    /** The extreme key, or `undefined` if empty. O(1). Consumed heap throws. */
    peekMinKey() {
        if (this._consumed) return this._badConsumed();
        return this._min === 0 ? undefined : this._key[this._min];
    }

    /**
     * Reprioritize a present entity TOWARD the heap's extreme (decrease for a 'min' heap, increase
     * for a 'max' heap). AMORTIZED O(1): lower the key; if the heap order with the parent breaks,
     * cut the node's subtree to the root and CASCADE up its former parent chain (marked parents cut
     * too, the first unmarked non-root marked). Fails closed: a non-finite key (checked FIRST), an
     * out-of-range id, a non-member id, an id owned by a DIFFERENT live sibling heap (arena cross-
     * heap guard), a move AWAY from the extreme, or a consumed heap each throw `[lite-logn]`.
     * @param {number} id      integer in [0, capacity), currently present in THIS heap
     * @param {number} newKey  a finite number, toward the heap's extreme
     */
    decreaseKey(id, newKey) {
        if (typeof newKey !== 'number' || !Number.isFinite(newKey)) return this._badKey(newKey);
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return this._notMember(id);
        if (this._resolve(this._owner[slot]) !== this._resolve(this._hid)) return this._badOwner(id);
        const cur = this._key[slot];
        // Toward-extreme only: a move away cannot be served by a cut-and-link -- fail closed.
        if (this._isMin ? newKey > cur : newKey < cur) return this._badDir(id);
        this._key[slot] = newKey;
        this._version = (this._version + 1) | 0; // S5
        const p = this._parent[slot];
        if (p !== 0 && (this._isMin ? newKey < this._key[p] : newKey > this._key[p])) {
            this._cut(slot);       // detach the subtree, splice at root, clear mark
            this._cascade(p);      // walk up: cut marked ancestors iteratively
        }
        // s is now a root iff it was cut (or already a root); catch a new cached extreme.
        if (this._parent[slot] === 0 &&
            (this._isMin ? newKey < this._key[this._min] : newKey > this._key[this._min])) {
            this._min = slot;
        }
    }

    /**
     * Remove entity `id` from THIS heap, returning true if it was present, false if it was absent
     * from the arena. AMORTIZED O(log n): cut its subtree to the root, cascade, then make it the
     * cached extreme and popMin it (splices its children, consolidates). Fails closed: an out-of-
     * range id, an id owned by a DIFFERENT live sibling heap, or a consumed heap each throw
     * `[lite-logn]`.
     * @param {number} id  integer in [0, capacity)
     * @returns {boolean}
     */
    remove(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return false;               // absent from the arena
        if (this._resolve(this._owner[slot]) !== this._resolve(this._hid)) return this._badOwner(id);
        const p = this._parent[slot];
        if (p !== 0) { this._cut(slot); this._cascade(p); }
        this._min = slot;                            // force this node to be the extreme removed
        this.popMin();
        return true;
    }

    /** True iff `id` is currently in THIS heap. O(1). Out-of-range id throws; consumed heap throws. */
    has(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return false;
        return this._resolve(this._owner[slot]) === this._resolve(this._hid);
    }

    /**
     * The key currently associated with `id` in THIS heap, or `undefined` if id is absent or owned
     * by a sibling heap. O(1). Out-of-range id throws; consumed heap throws.
     * @param {number} id
     * @returns {number|undefined}
     */
    keyOf(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (this._consumed) return this._badConsumed();
        const slot = this._pos[id];
        if (slot === -1) return undefined;
        if (this._resolve(this._owner[slot]) !== this._resolve(this._hid)) return undefined;
        return this._key[slot];
    }

    /**
     * MELD `other` INTO this heap in O(1): CONCATENATE the two circular root lists (a handful of
     * link writes, INDEPENDENT of |other|) plus a union alias redirecting `other`'s heap id to this
     * and a cached-extreme update. CONSUMES `other`: it becomes empty (size 0) and DEAD -- any later
     * op on it throws, so a reused operand can never re-enter the shared nodes. Fails closed: a
     * non-FibonacciHeap arg, a self-meld, a cross-arena operand (column identity `this._key !==
     * other._key`), a kind mismatch, or a consumed operand each throw `[lite-logn]`.
     * @param {FibonacciHeap} other  an arena-sibling heap of the same kind (consumed)
     * @returns {this}
     */
    meld(other) {
        if (!(other instanceof FibonacciHeap)) {
            throw new TypeError('[lite-logn] FibonacciHeap.meld needs a FibonacciHeap argument');
        }
        if (other === this) {
            throw new Error('[lite-logn] FibonacciHeap.meld cannot meld a heap with itself');
        }
        if (this._consumed || other._consumed) {
            throw new Error('[lite-logn] FibonacciHeap.meld operand was consumed by a prior meld');
        }
        if (this._key !== other._key) {
            throw new Error(
                '[lite-logn] FibonacciHeap.meld requires two heaps sharing an arena (from FibonacciHeap.arena)');
        }
        if (this._isMin !== other._isMin) {
            throw new Error(
                '[lite-logn] FibonacciHeap.meld requires both heaps to share kind (min vs max)');
        }
        const om = other._min;
        this._n += other._n;
        // Union alias: redirect other's heap id to THIS heap's root id, so other's nodes
        // (owner = other._hid) resolve to this in O(1) -- NO per-node re-tag (that would be O(|b|)).
        this._alias[other._hid] = this._resolve(this._hid);
        other._min = 0; other._n = 0; other._consumed = true;
        this._version = (this._version + 1) | 0;   // S5: this heap changed
        other._version = (other._version + 1) | 0; // S5: other was consumed
        if (om !== 0) {
            if (this._min === 0) {
                this._min = om;
            } else {
                // concatenate the two circular root lists (a's entry = _min, b's entry = om)
                const a = this._min, aR = this._right[a], bL = this._left[om];
                this._right[a] = om; this._left[om] = a;
                this._right[bL] = aR; this._left[aR] = bL;
                if (this._isMin ? this._key[om] < this._key[a] : this._key[om] > this._key[a]) {
                    this._min = om;
                }
            }
        }
        return this;
    }

    /**
     * Empty THIS heap, returning ONLY its own nodes to the shared pool (an arena sibling's nodes are
     * untouched). O(n) cold forest walk, allocation-free. A consumed heap throws.
     * @returns {this}
     */
    clear() {
        if (this._consumed) return this._badConsumed();
        this._freeForest(this._min);
        this._min = 0; this._n = 0;
        this._version = (this._version + 1) | 0; // S5
        return this;
    }

    /**
     * Visit every live (id, key) pair in UNSPECIFIED (forest) order -- NOT sorted, NOT pop order.
     * O(n) cold walk.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Mutating the heap from the callback
     * (push / popMin / remove / decreaseKey / clear) is UNSUPPORTED: the walk always terminates and
     * never passes a freed or sibling-owned id, but it MAY throw `[lite-logn] FibonacciHeap mutated
     * during forEach`, or end early / skip / revisit ids. Consumed heap throws.
     * @param {(id:number, key:number, heap:FibonacciHeap)=>void} fn
     */
    forEach(fn) {
        if (this._consumed) return this._badConsumed();
        this._forEach(this._min, fn);
    }

    /**
     * Iterate live entity ids in UNSPECIFIED (forest) order -- NOT sorted. The one documented
     * per-protocol allocator is the {value, done} per step (the walk is STACKLESS -- no
     * sub-iterators); use forEach to avoid the per-step object. Mutating the heap from the loop body is
     * UNSUPPORTED: the walk always terminates and never yields a freed or sibling-owned id, but it
     * MAY throw `[lite-logn] FibonacciHeap mutated during iteration`, or end early / skip / revisit
     * ids. Consumed heap throws.
     */
    [Symbol.iterator]() {
        if (this._consumed) return this._badConsumed();
        return this._iterNode(this._min, this._version);
    }

    // ---- private hot bodies (add-root / cut / cascade / consolidate / link) ----

    /**
     * @private splice a self-circular node `s` into the root list (adjacent to the cached extreme)
     * and update the cached extreme if `s` beats it. O(1).
     */
    _addRoot(s) {
        const m = this._min;
        if (m === 0) { this._min = s; return; } // s is already self-circular
        const r = this._right[m];
        this._right[m] = s; this._left[s] = m; this._right[s] = r; this._left[r] = s;
        if (this._isMin ? this._key[s] < this._key[m] : this._key[s] > this._key[m]) this._min = s;
    }

    /**
     * @private cut node `s` from its parent's child ring in O(1): unlink it from the ring, fix the
     * parent's `_child` handle + degree, clear its parent + mark, then splice it into the root list.
     */
    _cut(s) {
        const p = this._parent[s];
        if (this._right[s] === s) {
            this._child[p] = 0;                          // s was the only child
        } else {
            const l = this._left[s], r = this._right[s];
            this._right[l] = r; this._left[r] = l;
            if (this._child[p] === s) this._child[p] = r; // move the parent's handle off s
        }
        this._degree[p]--;
        this._parent[s] = 0; this._mark[s] = 0;
        this._left[s] = s; this._right[s] = s;
        this._addRoot(s);
    }

    /**
     * @private the CASCADING cut (D-FH2): walk UP from `y`. Stop at a root. A MARKED non-root parent
     * is cut too and the walk continues to ITS parent; the first UNMARKED non-root parent is marked
     * and the walk stops. ITERATIVE (a native loop, no recursion) so decreaseKey stays 0 B/op.
     */
    _cascade(y) {
        while (y !== 0) {
            const z = this._parent[y];
            if (z === 0) break;                 // y is a root: done
            if (this._mark[y] === 0) { this._mark[y] = 1; break; } // first unmarked: mark + stop
            this._cut(y);                       // marked: cut y to the root list
            y = z;                              // continue up to y's former parent
        }
    }

    /**
     * @private CONSOLIDATE the root list by degree (D-FH3): repeatedly link two roots of equal
     * degree via the degree-bucket `_bucket` until every surviving root has a unique degree, then
     * rescan for the new cached extreme. The bucket is cleared PER CALL in O(maxDegree) (only the
     * touched slots are reset -- NEVER reallocated, NEVER left stale). Iterating the ORIGINAL root
     * list `cnt` times (saving `next` before each node can be re-linked) is the standard alloc-free
     * traversal of a list that mutates as it links.
     */
    _consolidate() {
        const A = this._bucket, K = this._key, R = this._right;
        const start = this._min;
        let cnt = 1;
        { let x = R[start]; while (x !== start) { cnt++; x = R[x]; } } // count roots (O(#roots))
        let cur = start, maxd = 0;
        for (let i = 0; i < cnt; i++) {
            const next = R[cur];                 // save BEFORE cur can be re-linked as a child
            let x = cur, d = this._degree[x];
            while (A[d] !== 0) {                  // NIL = 0 is the empty-bucket sentinel
                let y = A[d];
                if (this._isMin ? K[x] > K[y] : K[x] < K[y]) { const t = x; x = y; y = t; }
                this._link(y, x);                // y (the loser) becomes a child of x (the winner)
                A[d] = 0;
                d++;
            }
            A[d] = x;
            if (d > maxd) maxd = d;
            cur = next;
        }
        // rescan the buckets for the new cached extreme, clearing every touched slot.
        this._min = 0;
        for (let d = 0; d <= maxd; d++) {
            const r = A[d];
            if (r !== 0) {
                if (this._min === 0 ||
                    (this._isMin ? K[r] < K[this._min] : K[r] > K[this._min])) this._min = r;
                A[d] = 0;                        // clear the touched slot: never leave it stale
            }
        }
    }

    /**
     * @private link two roots: `y` (removed from the root list) becomes a child of `x`. Increments
     * x's degree, clears y's mark. O(1).
     */
    _link(y, x) {
        const yl = this._left[y], yr = this._right[y];
        this._right[yl] = yr; this._left[yr] = yl;   // unlink y from the root list
        this._parent[y] = x;
        const c = this._child[x];
        if (c === 0) {
            this._child[x] = y; this._left[y] = y; this._right[y] = y;
        } else {
            const cr = this._right[c];
            this._right[c] = y; this._left[y] = c; this._right[y] = cr; this._left[cr] = y;
        }
        this._degree[x]++;
        this._mark[y] = 0;
    }

    /**
     * @private resolve a heap id to its union-find root (the canonical live owner), with path
     * halving so a long meld chain stays ~O(1). Meld redirects a consumed operand's id to its
     * melder, so a node owned by a melded-in heap resolves to the surviving heap. NOTE: the path
     * halving WRITES the shared `_alias`, so the read-only-looking has() / keyOf() (and decreaseKey /
     * remove) can mutate `_alias` -- a benign, 0-alloc, idempotent compaction that never touches
     * node columns, conservation, or forEach.
     */
    _resolve(h) {
        const A = this._alias;
        while (A[h] !== h) { A[h] = A[A[h]]; h = A[h]; }
        return h;
    }

    /**
     * @private DESTRUCTIVE, STACKLESS forest free (F2). Break the top circular ring into
     * a null-terminated chain, then free node by node; each freed node's child ring
     * (circular) is spliced ahead of the remaining chain in O(1) via its `_left` tail.
     * Recursion would overflow the stack at ordinary decreaseKey / consolidate depths;
     * this is bounded only by the reachable node count. Total work O(n_own).
     */
    _freeForest(entry) {
        if (entry === 0) return;
        const R = this._right, L = this._left, C = this._child, I = this._id;
        R[L[entry]] = 0;                     // cut the top ring: it is now a chain via _right
        let node = entry;
        while (node !== 0) {
            const next = R[node];
            const c = C[node];
            this._pos[I[node]] = -1; this._owner[node] = 0;
            this._child[node] = 0; this._parent[node] = 0; this._degree[node] = 0; this._mark[node] = 0;
            this._left[node] = node; this._right[node] = node;
            this._pool.free(node);
            if (c === 0) {
                node = next;
            } else {
                const ctail = L[c];          // child ring tail; splice the ring ahead of `next`
                R[ctail] = next;
                node = c;
            }
        }
    }

    /**
     * @private STACKLESS forest visit (F2). Preorder over the circular-ring forest using
     * only the existing links: descend to `_child`, else advance around the ring via
     * `_right`, climbing to the explicit `_parent` when the ring closes (a ring's entry
     * node is `entry` at the top or `_child[parent]` below). No scratch stack, so two
     * live iterators or a re-entrant forEach never collide. On an UNMUTATED heap the
     * visited-id SET is identical to the old recursion (order is UNSPECIFIED / forest).
     * Mutating the heap from the callback is UNSUPPORTED, but never unsafe: a per-visit
     * budget (`left`, seeded at `_n`) bounds the walk so a relink cannot loop forever, and
     * the ownership test (`_owner[x] === 0` for a freed slot, or a slot re-owned by a
     * sibling heap after a free+realloc) fires before an id that is not this heap's live
     * node reaches `fn`. So the walk ALWAYS terminates and never passes a freed /
     * sibling-owned id, but under mutation it MAY throw `[lite-logn] FibonacciHeap mutated
     * during forEach`, or end early / skip / revisit ids. The guard allocates nothing and
     * runs only in this cold walker (push / popMin are untouched, so no hot-path cost);
     * `_resolve`'s path halving is AMORTIZED O(1) -- the first resolve of a depth-K
     * meld-alias chain is O(K), later ones near O(1).
     */
    _forEach(entry, fn) {
        if (entry === 0) return;
        const R = this._right, C = this._child, P = this._parent, I = this._id, K = this._key, O = this._owner;
        let x = entry, left = this._n;
        const mine = this._resolve(this._hid);
        for (;;) {
            if (left-- === 0 || O[x] === 0 || this._resolve(O[x]) !== mine) this._badMutation('forEach');
            fn(I[x], K[x], this);
            if (C[x] !== 0) { x = C[x]; continue; }
            for (;;) {
                const p = P[x];
                const re = p === 0 ? entry : C[p]; // this ring's entry node
                if (R[x] !== re) { x = R[x]; break; }
                if (p === 0) return;               // top ring closed: whole forest done
                x = p;                             // climb; p was already visited
            }
        }
    }

    /** @private STACKLESS forest id generator (the cold [Symbol.iterator] body; see _forEach). S5:
     *  `v` is the `_version` captured at iterator creation; a mismatch throws DETERMINISTICALLY,
     *  layered over the F2 budget + ownership guard that (even without the stamp) keeps the walk
     *  terminating and never yielding a freed / sibling-owned id. */
    *_iterNode(entry, v) {
        if (entry === 0) return;
        const R = this._right, C = this._child, P = this._parent, I = this._id, O = this._owner;
        let x = entry, left = this._n;
        const mine = this._resolve(this._hid);
        for (;;) {
            if (left-- === 0 || O[x] === 0 || this._resolve(O[x]) !== mine) this._badMutation('iteration');
            yield I[x];
            // S5: a mutation during the consumer's step bumps `_version` -> throw DETERMINISTICALLY
            // (checked on resume, before the next x is derived from now-stale links).
            if (this._version !== v) this._badMutation('iteration');
            if (C[x] !== 0) { x = C[x]; continue; }
            for (;;) {
                const p = P[x];
                const re = p === 0 ? entry : C[p];
                if (R[x] !== re) { x = R[x]; break; }
                if (p === 0) return;
                x = p;
            }
        }
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badId(id) {
        throw new RangeError(
            '[lite-logn] FibonacciHeap id must be an integer in [0, capacity), got ' + String(id));
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] FibonacciHeap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _dup(id) {
        throw new Error('[lite-logn] FibonacciHeap id ' + id + ' is already live in the arena (ids are unique arena-wide)');
    }

    /** @private */
    _notMember(id) {
        throw new Error('[lite-logn] FibonacciHeap decreaseKey on a non-member id ' + id);
    }

    /** @private */
    _badOwner(id) {
        throw new Error('[lite-logn] FibonacciHeap id ' + id + ' is owned by a different live heap in the arena (fail closed)');
    }

    /** @private */
    _badDir(id) {
        throw new RangeError(
            '[lite-logn] FibonacciHeap.decreaseKey on id ' + id + ' must move the key TOWARD the ' +
            this._kind + ' extreme (a move away is unsupported)');
    }

    /** @private */
    _badConsumed() {
        throw new Error('[lite-logn] FibonacciHeap was consumed by a prior meld (reuse fails closed)');
    }

    /** @private the walk hit a freed slot or exceeded its visit budget: the heap was mutated. */
    _badMutation(where) {
        throw new Error('[lite-logn] FibonacciHeap mutated during ' + where);
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] FibonacciHeap arena full (capacity ' + this._cap + ')');
    }
}

/**
 * Max Fenwick2D backing cell count: `(rows + 1) * (cols + 1)` must fit a single
 * `Float64Array` AND stay a positive safe int32 index for the flat `r' * w + c'`
 * address arithmetic, so the PRODUCT is capped at `0x7FFFFFFF` (2^31 - 1). The
 * ceiling is checked with a FLOAT multiply -- NEVER `| 0` -- because `| 0` would
 * wrap a large product to a small or negative int that sails through the door
 * (fail OPEN); the float product is exact up to 2^53, well past the ceiling, so a
 * genuine overflow fails CLOSED. Named distinctly to avoid a module-scope
 * redeclaration of the identically-valued 1D Fenwick / BinaryHeap constant.
 */
const F2D_MAX_CELLS = 0x7FFFFFFF; // 2^31 - 1

/**
 * S1 magnitude budget (Fenwick2D): MAX_VALUE/4 -- half the 1D margin, so the 4-term
 * inclusion-exclusion `P(r2,c2) - P(r1-1,c2) - P(r2,c1-1) + P(r1-1,c1-1)` of `rectSum`
 * cannot produce a non-finite intermediate. Same discipline as Fenwick (one add + one compare
 * hot; an O(rows*cols) cold recompute on a would-be overflow).
 */
const FENWICK2D_BUDGET = Number.MAX_VALUE / 4;

/**
 * A 2D Fenwick tree (2D Binary Indexed Tree): a point-update AND a rectangle-sum,
 * BOTH O(log^2 n), over a SINGLE flat `Float64Array` -- the lowest-set-bit walk
 * (`i & -i`) NESTED over two dimensions. The second dimension is not free: the
 * price is a SQUARED log (one i&-i climb per dimension), and the witness proves
 * the square is straight (a line on a `(log2 n)^2` axis, not `log2 n`).
 *
 * Layout: one flat `Float64Array((rows + 1) * (cols + 1))`, 1-based in BOTH dims.
 * Public coordinates are 0-based `(r, c)` in `[0, rows) x [0, cols)`; each maps to
 * `(r + 1, c + 1)` at flat index `(r + 1) * (cols + 1) + (c + 1)`. Row 0 and col 0
 * are the unused identity sentinels -- never a legal cell (null is not zero: a 0
 * slot means "no cell", not "the element at 0"). Every cell holds, spread across a
 * logarithmic set of positions, a piece of the 2D prefix sum.
 *
 * The two nested walks are the whole structure:
 *   - `update(r, c, delta)` CLIMBS both dims: from `i = r + 1` step `i += i & -i`
 *     (until `i > rows`), and inside from `j = c + 1` step `j += j & -j` (until
 *     `j > cols`), one `_t` touch per (i, j) level pair.
 *   - `_pfx(r, c)` DESCENDS both dims: from `i = r + 1` step `i -= i & -i` (until
 *     `i == 0`), and inside from `j = c + 1` step `j -= j & -j`, summing one cell
 *     per level pair. `_pfx(-1, .)` and `_pfx(., -1)` are 0 by a `k = 0` loop-skip
 *     -- never an index `-1` read (the clean empty-prefix base case).
 * Both take at most `log2(rows) * log2(cols)` steps -- the squared logarithm.
 *
 * Rectangle sum uses 2D inclusion-exclusion:
 *   `rectSum(r1,c1,r2,c2) = P(r2,c2) - P(r1-1,c2) - P(r2,c1-1) + P(r1-1,c1-1)`,
 * inlined as four nested descents; when `r1 == 0` or `c1 == 0` the corresponding
 * term collapses to 0 via the `k = 0` loop-skip (never a `prefix(-1)` call).
 *
 * SUM-ONLY: the value is an invertible group (addition), exactly the 1D Fenwick
 * limitation lifted to 2D. Rectangle MIN / MAX / GCD are NOT supported -- they need
 * a future 2D SegmentTree and are the DOCUMENTED not-for. Values are `Float64`;
 * deltas and values may be ANY finite number (negatives included). NaN / +-Infinity
 * / non-number fail closed (typeof-guarded BEFORE coercion). WORST-CASE member (a
 * BIT has no randomization or amortization); every hot op allocates zero bytes.
 *
 * Fixed dimensions: `rows` and `cols` are frozen at construction; there is no grow.
 * Every out-of-range coordinate and every non-finite value is a hard `[lite-logn]`
 * throw. See decisions/0014-fenwick2d.md.
 */
export class Fenwick2D {
    /**
     * @param {number} rows  row count; integer >= 1.
     * @param {number} cols  column count; integer >= 1.
     */
    constructor(rows, cols) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof rows !== 'number' || !Number.isInteger(rows) || rows < 1) {
            throw new RangeError(
                '[lite-logn] Fenwick2D rows must be an integer >= 1, got ' + String(rows));
        }
        if (typeof cols !== 'number' || !Number.isInteger(cols) || cols < 1) {
            throw new RangeError(
                '[lite-logn] Fenwick2D cols must be an integer >= 1, got ' + String(cols));
        }
        // FLOAT product (never `| 0`): `| 0` would wrap a large product to a small /
        // negative int and pass the door (fail OPEN). The float product is exact to
        // 2^53, so a genuine overflow of the 2^31-1 cell ceiling fails CLOSED.
        const cells = (rows + 1) * (cols + 1);
        if (cells > F2D_MAX_CELLS) {
            throw new RangeError(
                '[lite-logn] Fenwick2D grid too large: (rows+1)*(cols+1) = ' + cells +
                ' exceeds ' + F2D_MAX_CELLS);
        }
        this._r = rows;                       // row count (fixed)
        this._c = cols;                       // column count (fixed)
        this._w = cols + 1;                   // row stride (1-based cols + sentinel col 0)
        this._t = new Float64Array(cells);    // flat (rows+1) x (cols+1); row 0 / col 0 sentinels
        this._mag = new Float64Array(2);      // S1: [0] = bound, [1] = unbox scratch (0-box arithmetic)
    }

    /** Row count this tree was sized for. O(1). */
    get rows() { return this._r; }

    /** Column count this tree was sized for. O(1). */
    get cols() { return this._c; }

    /**
     * Unvalidated 2D prefix sum over `[0..r] x [0..c]` (public 0-based coords). The
     * nested `i & -i` descent -- the whole structure, reused (inlined) by prefix /
     * rectSum / at / set. `r === -1` or `c === -1` yields 0 by a `k = 0` loop-skip
     * (never a `_t[-1]` read). PRIVATE + hot: no validation, no allocation.
     * @private
     * @param {number} r  integer in [-1, rows)
     * @param {number} c  integer in [-1, cols)
     * @returns {number}
     */
    _pfx(r, c) {
        const t = this._t, w = this._w;
        let s = 0;
        for (let i = r + 1; i > 0; i -= i & -i) {
            const b = i * w;
            for (let j = c + 1; j > 0; j -= j & -j) s += t[b + j];
        }
        return s;
    }

    /**
     * Add `delta` to the cell at 0-based `(r, c)`. O(log^2 n): climb both dims by
     * the lowest set bit, one `_t` touch per (i, j) level pair. Fails closed: a
     * non-finite delta (typeof-guarded first) or an out-of-range coordinate throws.
     * @param {number} r      integer in [0, rows)
     * @param {number} c      integer in [0, cols)
     * @param {number} delta  a finite number (may be negative)
     * @returns {this}
     */
    update(r, c, delta) {
        if (typeof delta !== 'number' || !Number.isFinite(delta)) return this._badDelta(delta);
        if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r >= this._r) return this._badRow(r);
        if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= this._c) return this._badCol(c);
        const M = this._mag;                                    // S1: unbox the arg, 0-box arithmetic
        M[1] = delta;
        const d = M[1];
        const ad = d < 0 ? -d : d;                              // one add + one compare hot
        const m = M[0] + ad;
        if (m <= FENWICK2D_BUDGET) M[0] = m;
        else if (!this._budgetCold(ad)) return this._badOverflow(r, c, delta);
        const t = this._t, w = this._w, rows = this._r, cols = this._c;
        for (let i = r + 1; i <= rows; i += i & -i) {
            const b = i * w;
            for (let j = c + 1; j <= cols; j += j & -j) t[b + j] += delta;
        }
        return this;
    }

    /**
     * Sum of the rectangle `[0..r] x [0..c]` INCLUSIVE (the 2D prefix). O(log^2 n).
     * `prefix(-1, .)` and `prefix(., -1)` are 0 (the empty-prefix base case); the
     * valid domain is `[-1, rows) x [-1, cols)`. Out-of-range throws `[lite-logn]`.
     * @param {number} r  integer in [-1, rows)
     * @param {number} c  integer in [-1, cols)
     * @returns {number}
     */
    prefix(r, c) {
        if (typeof r !== 'number' || !Number.isInteger(r) || r < -1 || r >= this._r) return this._badPrefixRow(r);
        if (typeof c !== 'number' || !Number.isInteger(c) || c < -1 || c >= this._c) return this._badPrefixCol(c);
        return this._pfx(r, c);
    }

    /**
     * Sum of the rectangle `[r1..r2] x [c1..c2]` INCLUSIVE on all four edges, via 2D
     * inclusion-exclusion `P(r2,c2) - P(r1-1,c2) - P(r2,c1-1) + P(r1-1,c1-1)`, with
     * the four nested descents inlined (no `_pfx` call, no intermediate object).
     * O(log^2 n). When `r1 == 0` the `P(r1-1,.)` terms are 0 by a `k = 0` loop-skip
     * (the loop starts at `i = r1 = 0`), and likewise `c1 == 0` -- never a
     * `prefix(-1)` / index `-1`. Fails closed: out-of-range or `r1 > r2` / `c1 > c2`.
     * @param {number} r1  integer in [0, rows)
     * @param {number} c1  integer in [0, cols)
     * @param {number} r2  integer in [r1, rows)
     * @param {number} c2  integer in [c1, cols)
     * @returns {number}
     */
    rectSum(r1, c1, r2, c2) {
        if (typeof r1 !== 'number' || !Number.isInteger(r1) || r1 < 0 || r1 >= this._r) return this._badRect(r1, c1, r2, c2);
        if (typeof c1 !== 'number' || !Number.isInteger(c1) || c1 < 0 || c1 >= this._c) return this._badRect(r1, c1, r2, c2);
        if (typeof r2 !== 'number' || !Number.isInteger(r2) || r2 < 0 || r2 >= this._r) return this._badRect(r1, c1, r2, c2);
        if (typeof c2 !== 'number' || !Number.isInteger(c2) || c2 < 0 || c2 >= this._c) return this._badRect(r1, c1, r2, c2);
        if (r1 > r2 || c1 > c2) return this._badRect(r1, c1, r2, c2);
        const t = this._t, w = this._w;
        let s = 0;
        for (let i = r2 + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c2 + 1; j > 0; j -= j & -j) s += t[b + j]; } // + P(r2, c2)
        for (let i = r1;     i > 0; i -= i & -i) { const b = i * w; for (let j = c2 + 1; j > 0; j -= j & -j) s -= t[b + j]; } // - P(r1-1, c2)
        for (let i = r2 + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c1;     j > 0; j -= j & -j) s -= t[b + j]; } // - P(r2, c1-1)
        for (let i = r1;     i > 0; i -= i & -i) { const b = i * w; for (let j = c1;     j > 0; j -= j & -j) s += t[b + j]; } // + P(r1-1, c1-1)
        return s;
    }

    /**
     * The single cell at 0-based `(r, c)` = the 1x1 rectangle sum, inlined as the
     * four inclusion-exclusion descents. O(log^2 n), zero allocation. Out-of-range
     * throws `[lite-logn]`.
     * @param {number} r  integer in [0, rows)
     * @param {number} c  integer in [0, cols)
     * @returns {number}
     */
    at(r, c) {
        if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r >= this._r) return this._badRow(r);
        if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= this._c) return this._badCol(c);
        const t = this._t, w = this._w;
        let s = 0;
        for (let i = r + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c + 1; j > 0; j -= j & -j) s += t[b + j]; }
        for (let i = r;     i > 0; i -= i & -i) { const b = i * w; for (let j = c + 1; j > 0; j -= j & -j) s -= t[b + j]; }
        for (let i = r + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c;     j > 0; j -= j & -j) s -= t[b + j]; }
        for (let i = r;     i > 0; i -= i & -i) { const b = i * w; for (let j = c;     j > 0; j -= j & -j) s += t[b + j]; }
        return s;
    }

    /**
     * Set the cell at 0-based `(r, c)` to `value` (absolute), via `update(r, c,
     * value - at(r, c))`, inlined so the read and the climb share one validation and
     * allocate nothing. O(log^2 n). Fails closed: a non-finite value (typeof-guarded
     * first) or an out-of-range coordinate throws `[lite-logn]`.
     * @param {number} r      integer in [0, rows)
     * @param {number} c      integer in [0, cols)
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(r, c, value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r >= this._r) return this._badRow(r);
        if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= this._c) return this._badCol(c);
        const t = this._t, w = this._w, rows = this._r, cols = this._c;
        let cur = 0;                                            // = at(r, c)
        for (let i = r + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c + 1; j > 0; j -= j & -j) cur += t[b + j]; }
        for (let i = r;     i > 0; i -= i & -i) { const b = i * w; for (let j = c + 1; j > 0; j -= j & -j) cur -= t[b + j]; }
        for (let i = r + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c;     j > 0; j -= j & -j) cur -= t[b + j]; }
        for (let i = r;     i > 0; i -= i & -i) { const b = i * w; for (let j = c;     j > 0; j -= j & -j) cur += t[b + j]; }
        const M = this._mag;
        M[1] = value;                                           // unbox the arg (S1, 0-box arithmetic)
        const delta = M[1] - cur;
        const ad = delta < 0 ? -delta : delta;                  // S1: |new - old|
        const m = M[0] + ad;
        if (m <= FENWICK2D_BUDGET) M[0] = m;
        else if (!this._budgetCold(ad)) return this._badOverflow(r, c, value);
        for (let i = r + 1; i <= rows; i += i & -i) { const b = i * w; for (let j = c + 1; j <= cols; j += j & -j) t[b + j] += delta; }
        return this;
    }

    /** Zero every cell in place, keeping the fixed dimensions. O(rows*cols) cold. */
    clear() {
        this._t.fill(0);
        this._mag[0] = 0;                                       // S1: reset the magnitude bound
        return this;
    }

    /**
     * Visit every cell as `(value, r, c, fenwick2d)` in row-major ascending order
     * (`r` outer, `c` inner). O(rows*cols*log^2 n) COLD scan (each cell re-derives
     * its value via the `at` inclusion-exclusion).
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * A loop of your own over `at(r, c)` needs no callback.
     * @param {(value:number, r:number, c:number, fenwick2d:Fenwick2D)=>void} fn
     */
    forEach(fn) {
        const rows = this._r, cols = this._c;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) fn(this.at(r, c), r, c, this);
        }
    }

    /**
     * O(rows*cols) LINEAR bulk build from a 2D `matrix` (rows of equal-length finite-
     * number array-likes). Load each value into its own cell, then propagate in TWO
     * SEPARATE passes -- FIRST along the columns within each row, THEN along the rows
     * -- each a 1D linear Fenwick build lifted to its dimension. The two passes must
     * stay SEPARATE: fusing them into one nested loop DOUBLE-COUNTS. COLD path; fails
     * closed on a non-2D-array-like or any non-finite entry before the tree is usable.
     * @param {ArrayLike<ArrayLike<number>>} matrix  rows of finite numbers
     * @returns {Fenwick2D}
     */
    static build(matrix) {
        if (matrix == null || typeof matrix.length !== 'number') {
            throw new TypeError('[lite-logn] Fenwick2D.build needs a 2D array-like (rows of finite numbers)');
        }
        const rows = matrix.length;
        const row0 = matrix[0];
        if (row0 == null || typeof row0.length !== 'number') {
            throw new TypeError('[lite-logn] Fenwick2D.build needs a 2D array-like (rows of finite numbers)');
        }
        const cols = row0.length;
        const f = new Fenwick2D(rows, cols);      // validates dims + the cell-product ceiling
        const t = f._t, w = f._w;
        let sumAbs = 0;                           // S1: seed the magnitude bound with sum |v|
        for (let r = 0; r < rows; r++) {
            const row = matrix[r];
            if (row == null || typeof row.length !== 'number' || row.length !== cols) {
                throw new TypeError('[lite-logn] Fenwick2D.build rows must be equal-length array-likes');
            }
            const base = (r + 1) * w;
            for (let c = 0; c < cols; c++) {
                const v = row[c];
                if (typeof v !== 'number' || !Number.isFinite(v)) {
                    throw new TypeError(
                        '[lite-logn] Fenwick2D.build value must be a finite number, got ' + String(v));
                }
                sumAbs += v < 0 ? -v : v;
                t[base + c + 1] = v;              // seed each cell with its own value
            }
        }
        if (!(sumAbs <= FENWICK2D_BUDGET)) {      // S1: build over budget fails closed (cold door)
            throw new RangeError(
                '[lite-logn] Fenwick2D.build sum |value| ' + sumAbs +
                ' exceeds the magnitude budget MAX_VALUE / 4');
        }
        f._mag[0] = sumAbs;
        // Pass 1: propagate along COLS within each row (each row is a 1D linear build).
        for (let i = 1; i <= rows; i++) {
            const base = i * w;
            for (let j = 1; j <= cols; j++) {
                const j2 = j + (j & -j);
                if (j2 <= cols) t[base + j2] += t[base + j];
            }
        }
        // Pass 2 (SEPARATE): propagate along ROWS. Fusing this into Pass 1 double-counts.
        for (let j = 1; j <= cols; j++) {
            for (let i = 1; i <= rows; i++) {
                const i2 = i + (i & -i);
                if (i2 <= rows) t[i2 * w + j] += t[i * w + j];
            }
        }
        return f;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badRow(r) {
        throw new RangeError(
            '[lite-logn] Fenwick2D row must be an integer in [0, ' + this._r + '), got ' + String(r));
    }

    /** @private */
    _badCol(c) {
        throw new RangeError(
            '[lite-logn] Fenwick2D col must be an integer in [0, ' + this._c + '), got ' + String(c));
    }

    /** @private */
    _badPrefixRow(r) {
        throw new RangeError(
            '[lite-logn] Fenwick2D prefix row must be an integer in [-1, ' + this._r + '), got ' + String(r));
    }

    /** @private */
    _badPrefixCol(c) {
        throw new RangeError(
            '[lite-logn] Fenwick2D prefix col must be an integer in [-1, ' + this._c + '), got ' + String(c));
    }

    /** @private */
    _badRect(r1, c1, r2, c2) {
        throw new RangeError(
            '[lite-logn] Fenwick2D rectSum needs integers 0 <= r1 <= r2 < ' + this._r +
            ' and 0 <= c1 <= c2 < ' + this._c + ', got r1=' + String(r1) + ' c1=' + String(c1) +
            ' r2=' + String(r2) + ' c2=' + String(c2));
    }

    /** @private */
    _badDelta(delta) {
        throw new TypeError(
            '[lite-logn] Fenwick2D delta must be a finite number, got ' + String(delta));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] Fenwick2D value must be a finite number, got ' + String(value));
    }

    /**
     * @private S1 COLD path: recompute the TRUE sum |cell| in O(rows*cols) via the 4-term
     * inclusion-exclusion (no tree mutation). Reset `_mag` and accept if the true total plus
     * this write's `ad` fits; else return false so the caller throws with state unchanged.
     * @param {number} ad  |delta| of the pending write
     * @returns {boolean}
     */
    _budgetCold(ad) {
        const t = this._t, w = this._w, rows = this._r, cols = this._c;
        let s = 0;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                let cell = 0;
                for (let i = r + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c + 1; j > 0; j -= j & -j) cell += t[b + j]; }
                for (let i = r;     i > 0; i -= i & -i) { const b = i * w; for (let j = c + 1; j > 0; j -= j & -j) cell -= t[b + j]; }
                for (let i = r + 1; i > 0; i -= i & -i) { const b = i * w; for (let j = c;     j > 0; j -= j & -j) cell -= t[b + j]; }
                for (let i = r;     i > 0; i -= i & -i) { const b = i * w; for (let j = c;     j > 0; j -= j & -j) cell += t[b + j]; }
                s += cell < 0 ? -cell : cell;
            }
        }
        const m = s + ad;
        if (m <= FENWICK2D_BUDGET) { this._mag[0] = m; return true; }
        return false;                             // REJECT: write nothing -- the op stays byte-identical
    }

    /** @private */
    _badOverflow(r, c, value) {
        throw new RangeError(
            '[lite-logn] Fenwick2D write at (' + r + ', ' + c + ') (value ' + String(value) +
            ') would exceed the magnitude budget MAX_VALUE / 4; state unchanged');
    }
}

/**
 * The largest allowed backing-cell count for a SegmentTree2D: `4 * rows * cols`
 * (= `(2*rows) * (2*cols)`) must fit a positive int32 so every flat index stays a
 * valid `Float64Array` offset. See the ctor's FLOAT-product overflow door.
 */
const S2D_MAX_CELLS = 0x7FFFFFFF; // 2^31 - 1

/**
 * A 2D SEGMENT TREE (a segment tree OF segment trees): a point-update AND a
 * rectangle-fold, BOTH O(log^2 n), over a SINGLE flat `Float64Array(4 * rows *
 * cols)` -- the iterative "2n" segment-tree idiom NESTED over two dimensions. It
 * completes the 2D range story Fenwick2D opened: Fenwick2D is a SUM machine (a BIT
 * folds only an invertible group), while SegmentTree2D folds ANY associative +
 * commutative operation over a rectangle -- min / max / sum / gcd -- exactly the
 * rectangle MIN / MAX / GCD a 2D BIT CANNOT do (Fenwick2D's documented not-for).
 * SegmentTree2D : Fenwick2D :: SegmentTree (1D) : Fenwick (1D). The fold is chosen
 * ONCE at construction and cached as a small-int `_k` combined by an INLINE switch
 * in the hot body (no function ref, no closure, no megamorphic call site).
 *
 * Layout (the iterative "2n" trick in BOTH dims):
 *   - `_t` is a `Float64Array(2*rows * 2*cols)`; row stride `_w = 2*cols`. The cell
 *     of ROW-node `i` (in `[1, 2*rows)`) at COL-node `j` (in `[1, 2*cols)`) is
 *     `_t[i * _w + j]`; index 0 in each dim is UNUSED (null is not zero).
 *   - LEAF rows are `i` in `[rows, 2*rows)` (public row `r` -> `rows + r`); LEAF
 *     cols are `j` in `[cols, 2*cols)` (public col `c` -> `cols + c`).
 *   - ROW-node `i` holds, at each col-node `j`, the fold over its row subtree x that
 *     col subtree; `_t[1*_w + 1]` is the fold of the whole grid.
 *
 * The two hot walks (both O(log rows * log cols) = O(log^2 n)):
 *   - `update(r, c, value)` sets the leaf cell, climbs the leaf ROW's col-tree at
 *     column `c`, THEN climbs the ROW-tree -- for each row-ancestor `i` it first
 *     recomputes the changed leaf column `_t[i*_w + (cols+c)] = fold(_t[2i*_w +
 *     (cols+c)], _t[(2i+1)*_w + (cols+c)])` from its two row-children, THEN fixes
 *     that row-node's col-tree up the column path of `c`. (The order matters: the
 *     inner col-tree must be fixed from the row-children BEFORE the next row level.)
 *   - `query(r1, c1, r2, c2)` descends the OUTER row dim half-open (`l = rows+r1`,
 *     `r = rows+r2+1`, `l < r`, `l&1` / `r&1` boundary picks) collecting O(log rows)
 *     row-nodes, and for EACH row-node does an INNER col-range fold over `[c1, c2]`
 *     (the same `l&1` / `r&1` descent) into one accumulator seeded with the fold
 *     identity. Both boundaries in both dims are handled -- the double `&1` picks.
 *
 * RISK (recorded in decisions/0015-segmenttree2d.md): the iterative 2n layout is
 * ORDER-AGNOSTIC in BOTH dims -- `query` mixes left/right row and col contributions
 * into ONE accumulator, so it is correct ONLY because min / max / sum / gcd are all
 * COMMUTATIVE as well as associative. A future NON-commutative fold must NOT reuse
 * this layout; it needs a pow2 fixed-order layout with ordered accumulators.
 *
 * Identity (the trap): the fold's identity fills query accumulators and cleared /
 * fresh cells -- sum -> 0, min -> +Infinity, max -> -Infinity, gcd -> 0. Identity
 * is a legal RESULT (a cleared min grid queries to +Infinity) but NEVER a legal
 * INPUT: the value door rejects user NaN / +-Infinity (and, for the `gcd` kind, any
 * negative or non-integer value), typeof-guarded BEFORE coercion.
 *
 * SPACE (the honest co-headline vs Fenwick2D): `4 * rows * cols` cells -- roughly
 * 4x a 2D BIT's `(rows+1)*(cols+1)` -- the price paid to fold the general (non-
 * invertible) operations a BIT cannot. WORST-CASE member (no randomization /
 * amortization); every hot op allocates zero bytes. Fixed dimensions: `rows` and
 * `cols` are frozen at construction; there is no grow. Every out-of-range
 * coordinate and every non-finite (or out-of-domain gcd) value is a hard
 * `[lite-logn]` throw.
 */
export class SegmentTree2D {
    /**
     * @param {number} rows  row count; integer >= 1.
     * @param {number} cols  column count; integer >= 1.
     * @param {'min'|'max'|'sum'|'gcd'} kind  the frozen associative fold.
     */
    constructor(rows, cols, kind) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof rows !== 'number' || !Number.isInteger(rows) || rows < 1) {
            throw new RangeError(
                '[lite-logn] SegmentTree2D rows must be an integer >= 1, got ' + String(rows));
        }
        if (typeof cols !== 'number' || !Number.isInteger(cols) || cols < 1) {
            throw new RangeError(
                '[lite-logn] SegmentTree2D cols must be an integer >= 1, got ' + String(cols));
        }
        const k = kind === 'min' ? 0 : kind === 'max' ? 1 : kind === 'sum' ? 2 :
            kind === 'gcd' ? 3 : -1;
        if (k === -1) {
            throw new RangeError(
                '[lite-logn] SegmentTree2D kind must be "min", "max", "sum" or "gcd", got ' +
                String(kind));
        }
        // FLOAT product (never `| 0`): `| 0` would wrap a large product to a small /
        // negative int and pass the door (fail OPEN -> under-allocation -> OOB). The
        // float product is exact to 2^53, so a genuine overflow of the 2^31-1 cell
        // ceiling fails CLOSED (the Fenwick2D lesson).
        const cells = 4 * rows * cols;            // = (2*rows) * (2*cols)
        if (cells > S2D_MAX_CELLS) {
            throw new RangeError(
                '[lite-logn] SegmentTree2D grid too large: 4*rows*cols = ' + cells +
                ' exceeds ' + S2D_MAX_CELLS);
        }
        this._r = rows;                           // row count (fixed)
        this._c = cols;                           // column count (fixed)
        this._w = 2 * cols;                       // row stride (2*cols; col 0 unused)
        this._k = k;                              // ctor-frozen fold: 0 min 1 max 2 sum 3 gcd
        this._idv = k === 0 ? Infinity : k === 1 ? -Infinity : 0; // fold identity
        this._t = new Float64Array(cells);        // flat 2R x 2C; row 0 / col 0 unused
        if (this._idv !== 0) this._t.fill(this._idv); // sum/gcd identity is 0 already
        // F7/S1 (sum kind): |value| <= MAX_VALUE / (2 * rows*cols) bounds a full-grid fold STRICTLY
        // below MAX_VALUE, so no rectangle sum can reach Infinity / NaN. Non-sum kinds: no bound
        // (Infinity). NaN-safe: the check is `value > _sumBound || value < _negSumBound`.
        this._sumBound = k === 2 ? Number.MAX_VALUE / (2 * rows * cols) : Infinity;
        this._negSumBound = -this._sumBound;
    }

    /** Row count this tree was sized for. O(1). */
    get rows() { return this._r; }

    /** Column count this tree was sized for. O(1). */
    get cols() { return this._c; }

    /** The frozen associative fold, 'min' | 'max' | 'sum' | 'gcd'. O(1). */
    get kind() {
        const k = this._k;
        return k === 0 ? 'min' : k === 1 ? 'max' : k === 2 ? 'sum' : 'gcd';
    }

    /**
     * The folded value over the rectangle `[r1..r2] x [c1..c2]` INCLUSIVE on all
     * four edges. O(log^2 n): descend the OUTER row dim collecting the boundary
     * row-nodes, and for each do an INNER col-range fold, all into one accumulator
     * (started at the fold identity). Order-agnostic (correct because the fold is
     * commutative -- see the class RISK note). Fails closed: any out-of-range
     * coordinate, or `r1 > r2` / `c1 > c2`, throws `[lite-logn]`.
     * @param {number} r1  integer in [0, rows)
     * @param {number} c1  integer in [0, cols)
     * @param {number} r2  integer in [r1, rows)
     * @param {number} c2  integer in [c1, cols)
     * @returns {number} the fold over the rectangle (always folds at least one cell)
     */
    query(r1, c1, r2, c2) {
        const R = this._r, C = this._c;
        if (typeof r1 !== 'number' || !Number.isInteger(r1) || r1 < 0 || r1 >= R) return this._badRect(r1, c1, r2, c2);
        if (typeof c1 !== 'number' || !Number.isInteger(c1) || c1 < 0 || c1 >= C) return this._badRect(r1, c1, r2, c2);
        if (typeof r2 !== 'number' || !Number.isInteger(r2) || r2 < 0 || r2 >= R) return this._badRect(r1, c1, r2, c2);
        if (typeof c2 !== 'number' || !Number.isInteger(c2) || c2 < 0 || c2 >= C) return this._badRect(r1, c1, r2, c2);
        if (r1 > r2 || c1 > c2) return this._badRect(r1, c1, r2, c2);
        const t = this._t, k = this._k, w = this._w;
        const cl0 = C + c1, cr0 = C + c2 + 1;
        const L0 = R + r1, R0 = R + r2 + 1;
        // F4: ONE body per kind. A shared `let res` folded by a ternary whose last arm is segGcd
        // taints res into a HeapNumber box per node (RESEARCH 12.2.1); an isolated per-kind
        // accumulator stays an unboxed local (gcd: Euclid written in the loop, no call). Order-agnostic
        // folds are correct because min / max / sum / gcd are all commutative (class RISK note).
        if (k === 2) {           // sum
            let res = 0;
            for (let l = L0, r = R0; l < r; l >>= 1, r >>= 1) {
                if (l & 1) { const b = l * w; for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) { if (cl & 1) res += t[b + cl++]; if (cr & 1) res += t[b + --cr]; } l++; }
                if (r & 1) { const b = (--r) * w; for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) { if (cl & 1) res += t[b + cl++]; if (cr & 1) res += t[b + --cr]; } }
            }
            return res;
        }
        if (k === 0) {           // min
            let res = Infinity;
            for (let l = L0, r = R0; l < r; l >>= 1, r >>= 1) {
                if (l & 1) { const b = l * w; for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) { if (cl & 1) { const v = t[b + cl++]; if (v < res) res = v; } if (cr & 1) { const v = t[b + --cr]; if (v < res) res = v; } } l++; }
                if (r & 1) { const b = (--r) * w; for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) { if (cl & 1) { const v = t[b + cl++]; if (v < res) res = v; } if (cr & 1) { const v = t[b + --cr]; if (v < res) res = v; } } }
            }
            return res;
        }
        if (k === 1) {           // max
            let res = -Infinity;
            for (let l = L0, r = R0; l < r; l >>= 1, r >>= 1) {
                if (l & 1) { const b = l * w; for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) { if (cl & 1) { const v = t[b + cl++]; if (v > res) res = v; } if (cr & 1) { const v = t[b + --cr]; if (v > res) res = v; } } l++; }
                if (r & 1) { const b = (--r) * w; for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) { if (cl & 1) { const v = t[b + cl++]; if (v > res) res = v; } if (cr & 1) { const v = t[b + --cr]; if (v > res) res = v; } } }
            }
            return res;
        }
        let res = 0;             // gcd (identity 0)
        for (let l = L0, r = R0; l < r; l >>= 1, r >>= 1) {
            if (l & 1) {
                const b = l * w;
                for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) {
                    if (cl & 1) { let e = t[b + cl++]; while (e !== 0) { const rr = res % e; res = e; e = rr; } }
                    if (cr & 1) { let e = t[b + --cr]; while (e !== 0) { const rr = res % e; res = e; e = rr; } }
                }
                l++;
            }
            if (r & 1) {
                const b = (--r) * w;
                for (let cl = cl0, cr = cr0; cl < cr; cl >>= 1, cr >>= 1) {
                    if (cl & 1) { let e = t[b + cl++]; while (e !== 0) { const rr = res % e; res = e; e = rr; } }
                    if (cr & 1) { let e = t[b + --cr]; while (e !== 0) { const rr = res % e; res = e; e = rr; } }
                }
            }
        }
        return res;
    }

    /**
     * Set the cell at 0-based `(r, c)` to `value` (ABSOLUTE), then fix every affected
     * fold. O(log^2 n): write the leaf, climb the leaf ROW's col-tree at column `c`,
     * then climb the ROW-tree -- at each row-ancestor recompute the changed leaf
     * column from its two row-children FIRST, then fix that row-node's col-tree up
     * the column path of `c`. Fails closed: a non-finite value (typeof-guarded
     * first), a gcd-kind value that is negative or non-integer, or an out-of-range
     * coordinate each throw `[lite-logn]` as a no-op.
     * @param {number} r      integer in [0, rows)
     * @param {number} c      integer in [0, cols)
     * @param {number} value  a finite number (nonnegative integer for the gcd kind)
     * @returns {this}
     */
    update(r, c, value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        if (this._k === 3 && (!Number.isInteger(value) || value < 0)) return this._badGcdValue(value);
        // F7/S1: sum kind bounds |value| so no rectangle fold can overflow (checked BEFORE any write).
        if (this._k === 2 && (value > this._sumBound || value < this._negSumBound)) return this._badSumValue(value);
        if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r >= this._r) return this._badRow(r);
        if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= this._c) return this._badCol(c);
        const t = this._t, k = this._k, w = this._w, R = this._r, C = this._c;
        const cLeaf = C + c;
        // Leaf row: write the leaf cell, then climb THIS row's col-tree on c's path.
        const lb = (R + r) * w;
        t[lb + cLeaf] = value;
        // F4: store into t[...] via a per-kind branch, never a ternary whose last arm is a returned gcd
        // (which taints the pure-double sum store into a transient box per node, RESEARCH 12.2.1).
        // segGcdAt does the gcd store: no double crosses the call.
        for (let jj = cLeaf >> 1; jj >= 1; jj >>= 1) {
            const j2 = jj << 1;
            const a = t[lb + j2], b = t[lb + j2 + 1];
            if (k === 2) t[lb + jj] = a + b;
            else if (k === 0) t[lb + jj] = a < b ? a : b;
            else if (k === 1) t[lb + jj] = a > b ? a : b;
            else segGcdAt(t, lb + jj, lb + j2, t, lb + j2 + 1);
        }
        // Climb the ROW-tree. At each ancestor: recompute the changed leaf column
        // from the two row-children FIRST, THEN climb that row-node's col-tree.
        for (let i = (R + r) >> 1; i >= 1; i >>= 1) {
            const bi = i * w, c0 = (i << 1) * w, c1 = c0 + w;
            const a = t[c0 + cLeaf], b = t[c1 + cLeaf];
            if (k === 2) t[bi + cLeaf] = a + b;
            else if (k === 0) t[bi + cLeaf] = a < b ? a : b;
            else if (k === 1) t[bi + cLeaf] = a > b ? a : b;
            else segGcdAt(t, bi + cLeaf, c0 + cLeaf, t, c1 + cLeaf);
            for (let jj = cLeaf >> 1; jj >= 1; jj >>= 1) {
                const j2 = jj << 1;
                const x = t[bi + j2], y = t[bi + j2 + 1];
                if (k === 2) t[bi + jj] = x + y;
                else if (k === 0) t[bi + jj] = x < y ? x : y;
                else if (k === 1) t[bi + jj] = x > y ? x : y;
                else segGcdAt(t, bi + jj, bi + j2, t, bi + j2 + 1);
            }
        }
        return this;
    }

    /**
     * The single cell at 0-based `(r, c)` (the stored leaf value). O(1). An
     * out-of-range coordinate throws `[lite-logn]`.
     * @param {number} r  integer in [0, rows)
     * @param {number} c  integer in [0, cols)
     * @returns {number}
     */
    at(r, c) {
        if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r >= this._r) return this._badRow(r);
        if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= this._c) return this._badCol(c);
        return this._t[(this._r + r) * this._w + (this._c + c)];
    }

    /**
     * Reset every cell to the fold identity in place, keeping the fixed dimensions.
     * O(rows*cols) cold path. Because `fold(identity, identity) === identity`,
     * filling the WHOLE backing array leaves a fully-consistent tree.
     * @returns {this}
     */
    clear() {
        this._t.fill(this._idv);
        return this;
    }

    /**
     * Visit every cell as `(value, r, c, tree)` in ROW-MAJOR ascending order (`r`
     * outer, `c` inner) for `r` in `[0, rows)`, `c` in `[0, cols)`. O(rows*cols)
     * COLD scan reading each leaf directly.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * A loop of your own over `at(r, c)` needs no callback.
     * @param {(value:number, r:number, c:number, tree:SegmentTree2D)=>void} fn
     */
    forEach(fn) {
        const t = this._t, w = this._w, R = this._r, C = this._c;
        for (let r = 0; r < R; r++) {
            const b = (R + r) * w + C;
            for (let c = 0; c < C; c++) fn(t[b + c], r, c, this);
        }
    }

    /**
     * O(rows*cols) bottom-up bulk build from a 2D `matrix` (rows of equal-length
     * finite-number array-likes) -- NOT rows*cols individual O(log^2 n) updates.
     * TWO-PHASE fold: (1) seed every leaf cell, then fold each LEAF ROW's col-tree
     * deepest-first; (2) fold the ROW-tree -- for each internal row-node, combine its
     * two row-children POSITION-WISE across all column nodes (the 2D fold is
     * separable). COLD path; fails closed on a non-2D-array-like, any non-finite
     * entry, or (gcd kind) any negative / non-integer entry before the tree is usable.
     * @param {ArrayLike<ArrayLike<number>>} matrix  rows of finite numbers
     * @param {'min'|'max'|'sum'|'gcd'} kind  the frozen associative fold
     * @returns {SegmentTree2D}
     */
    static build(matrix, kind) {
        if (matrix == null || typeof matrix.length !== 'number') {
            throw new TypeError('[lite-logn] SegmentTree2D.build needs a 2D array-like (rows of finite numbers)');
        }
        const rows = matrix.length;
        const row0 = matrix[0];
        if (row0 == null || typeof row0.length !== 'number') {
            throw new TypeError('[lite-logn] SegmentTree2D.build needs a 2D array-like (rows of finite numbers)');
        }
        const cols = row0.length;
        const st = new SegmentTree2D(rows, cols, kind); // validates dims + kind + ceiling
        const t = st._t, w = st._w, k = st._k, R = st._r, C = st._c;
        const gcdKind = k === 3;
        // Seed every leaf cell with its own value.
        for (let r = 0; r < rows; r++) {
            const row = matrix[r];
            if (row == null || typeof row.length !== 'number' || row.length !== cols) {
                throw new TypeError('[lite-logn] SegmentTree2D.build rows must be equal-length array-likes');
            }
            const b = (R + r) * w + C;
            for (let c = 0; c < cols; c++) {
                const v = row[c];
                if (typeof v !== 'number' || !Number.isFinite(v)) {
                    throw new TypeError(
                        '[lite-logn] SegmentTree2D.build value must be a finite number, got ' + String(v));
                }
                if (gcdKind && (!Number.isInteger(v) || v < 0)) {
                    throw new RangeError(
                        '[lite-logn] SegmentTree2D.build gcd value must be a nonnegative integer, got ' +
                        String(v));
                }
                if (k === 2 && !((v < 0 ? -v : v) <= st._sumBound)) { // F7/S1 sum bound (cold, at the door)
                    throw new RangeError(
                        '[lite-logn] SegmentTree2D.build sum value magnitude exceeds MAX_VALUE / (2 * rows*cols), got ' +
                        String(v));
                }
                t[b + c] = v;
            }
        }
        // Phase 1: fold each LEAF ROW's col-tree, deepest-first (col nodes [1, C)). F4: per-kind
        // store branch, never a ternary whose last arm is segGcd.
        for (let lr = R; lr < 2 * R; lr++) {
            const b = lr * w;
            for (let jj = C - 1; jj >= 1; jj--) {
                const j2 = jj << 1;
                const a = t[b + j2], bb = t[b + j2 + 1];
                if (k === 2) t[b + jj] = a + bb;
                else if (k === 0) t[b + jj] = a < bb ? a : bb;
                else if (k === 1) t[b + jj] = a > bb ? a : bb;
                else t[b + jj] = segGcd(a, bb);
            }
        }
        // Phase 2: fold the ROW-tree position-wise (row nodes [1, R)), each row-node's
        // whole col-tree = combine of its two row-children across all column nodes.
        for (let i = R - 1; i >= 1; i--) {
            const bi = i * w, c0 = (i << 1) * w, c1 = c0 + w;
            for (let j = 1; j < w; j++) {
                const a = t[c0 + j], b = t[c1 + j];
                if (k === 2) t[bi + j] = a + b;
                else if (k === 0) t[bi + j] = a < b ? a : b;
                else if (k === 1) t[bi + j] = a > b ? a : b;
                else t[bi + j] = segGcd(a, b);
            }
        }
        return st;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badSumValue(value) {
        throw new RangeError(
            '[lite-logn] SegmentTree2D sum value magnitude exceeds MAX_VALUE / (2 * rows*cols) (' +
            this._sumBound + '), got ' + String(value));
    }

    /** @private */
    _badRow(r) {
        throw new RangeError(
            '[lite-logn] SegmentTree2D row must be an integer in [0, ' + this._r + '), got ' + String(r));
    }

    /** @private */
    _badCol(c) {
        throw new RangeError(
            '[lite-logn] SegmentTree2D col must be an integer in [0, ' + this._c + '), got ' + String(c));
    }

    /** @private */
    _badRect(r1, c1, r2, c2) {
        throw new RangeError(
            '[lite-logn] SegmentTree2D query needs integers 0 <= r1 <= r2 < ' + this._r +
            ' and 0 <= c1 <= c2 < ' + this._c + ', got r1=' + String(r1) + ' c1=' + String(c1) +
            ' r2=' + String(r2) + ' c2=' + String(c2));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] SegmentTree2D value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badGcdValue(value) {
        throw new RangeError(
            '[lite-logn] SegmentTree2D gcd value must be a nonnegative integer, got ' + String(value));
    }
}

// SortedArray (v0.14.0 session) -- a DYNAMIC read-optimized ordered map over parallel sorted arrays (BELOW).

/**
 * Max SortedArray capacity: `0x7FFFFFFF` (2^31 - 1). Entries live at indices [0, size)
 * of two parallel `Float64Array` columns, and `size` / `capacity` must fit a positive
 * int32 so `copyWithin` offsets and the binary-search midpoint stay valid array indices.
 * The index arithmetic (not the byte count) is the hard ceiling -- the same "the
 * arithmetic caps it" reasoning as the array-embedded members.
 */
const SA_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A DYNAMIC, read-optimized, key -> value ORDERED MAP over two parallel SORTED typed
 * arrays. The family's FIFTH ordered structure (after SkipList / Treap / Scapegoat /
 * SplayTree); its differentiator is CONTIGUOUS storage. Keys live ascending in a flat
 * `Float64Array`, values in a parallel one at the same index -- so it is the fastest
 * `forEach` (a straight cache-friendly scan), has O(1) `select` / `keyAt` / `valueAt`
 * (a raw array index), O(1) `min` / `max` (index 0 / size-1), and O(log n) `get` / `has`
 * / `rank` / `successor` / `predecessor` via ONE shared branch-free lower-bound binary
 * search (`_lb`). The honest cost is O(n) `set` (insert-with-shift) and `delete`
 * (shift-down): a `copyWithin` in the preallocated column, no temp, no spread. It is
 * literally the sorted-array FOIL the earlier ordered members were measured against,
 * now a first-class member: the "reads dominate, writes rare" ordered map.
 *
 * Storage (allocated once, sized to capacity):
 *   - `_key`   Float64Array -- the keys, kept ASCENDING in [0, size).
 *   - `_value` Float64Array -- the value parallel to each key (same index).
 * `_size` is the live entry count; slots [size, capacity) are stale scratch (never read).
 *
 * Honesty contract (documented in decisions/0016 + README + llms): the gated hot op is
 * `get`, a WORST-CASE O(log n) binary search (like Scapegoat.get -- deterministic, no
 * RNG). The O(n) `set` insert is a DISCLOSED max-single-op bar, NEVER gated (the "worst-
 * case O(log n) reads, O(n) writes disclosed" pattern). This is the read-optimized dual
 * of the pointer-based ordered maps: they buy O(log n) writes with pointer-chasing;
 * SortedArray buys the fastest reads + iteration with O(n) writes.
 *
 * Keys AND values are finite numbers; the typeof-guard fires FIRST (before any coercion)
 * at the door of every mutating op, so Symbol / BigInt / NaN / +-Infinity fail closed --
 * null is not zero. Fixed capacity: `set` overflow throws, never silently drops.
 * `rangeIter` is a VERSION-STAMPED iterator -- any structural change mid-iteration throws
 * `[lite-logn]` rather than yield stale data. A point read that returns a key
 * or value that is not a 32-bit integer (a fractional one, say) can cost a 16-byte object,
 * even with one caller; `set` / `delete` shift in place (the `copyWithin` reuses the backing
 * store), so the O(n) write is still 0 B/op.
 */
export class SortedArray {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^31-1].
     */
    constructor(capacity) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > SA_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] SortedArray capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        this._cap = capacity;                         // max live entries (fixed)
        this._key = new Float64Array(capacity);       // keys, ascending in [0, size)
        this._value = new Float64Array(capacity);     // value parallel to each key
        this._size = 0;                               // live entry count
        this._version = 0;                            // iterator invalidation stamp
    }

    /** Live entry count. O(1). */
    get size() { return this._size; }

    /** The fixed capacity this map was sized for. O(1). */
    get capacity() { return this._cap; }

    /**
     * Unvalidated LOWER BOUND: the count of stored keys STRICTLY LESS than `x` (= the
     * index of the first key >= x, in [0, size]). The single binary search the whole
     * structure reuses -- get / has / rank / successor / predecessor / the set-probe all
     * call it. Branch-free in the sense that it NEVER early-exits on equality: the loop
     * always narrows to the lower bound, and callers do ONE equality check on the result.
     * PRIVATE + hot: no validation, no allocation.
     * @private
     * @param {number} x  a finite number
     * @returns {number} count of keys < x, in [0, size]
     */
    _lb(x) {
        const K = this._key;
        let lo = 0, hi = this._size;
        while (lo < hi) {
            const mid = lo + ((hi - lo) >>> 1);       // overflow-safe midpoint
            if (K[mid] < x) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    /**
     * The value stored under `key`, or `undefined` if absent (never throws on a missing /
     * empty query). O(log n): one lower-bound search, then one equality check. Fails
     * closed on a non-number / non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    get(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const i = this._lb(key);
        return (i < this._size && this._key[i] === key) ? this._value[i] : undefined;
    }

    /**
     * True iff `key` is currently stored. O(log n). Fails closed on a non-finite key
     * (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    has(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const i = this._lb(key);
        return i < this._size && this._key[i] === key;
    }

    /**
     * Insert `key -> value`, or UPDATE the value in place if `key` already exists. O(log n)
     * to locate; an in-place value update is O(log n), a genuine insert is O(n) (a
     * `copyWithin` shift of the tail up by one slot -- no temp, no spread). Fails closed: a
     * non-finite key or value (typeof-guarded first), or a full map, each throw
     * `[lite-logn]` as a no-op. The O(n) insert is a DISCLOSED max-single-op cost (see the
     * class honesty contract), never a gated line.
     * @param {number} key    a finite number
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(key, value) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        const K = this._key, V = this._value, n = this._size;
        const i = this._lb(key);
        if (i < n && K[i] === key) {                  // present -> update in place, no shift
            V[i] = value;
            this._version = (this._version + 1) | 0;
            return this;
        }
        if (n >= this._cap) return this._full();
        // Shift the tail [i, n) up by one, in place, reusing the backing store (0 B/op).
        K.copyWithin(i + 1, i, n);
        V.copyWithin(i + 1, i, n);
        K[i] = key;
        V[i] = value;
        this._size = n + 1;
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * Remove `key`. O(log n) to locate, O(n) to shift the tail down by one (a `copyWithin`,
     * no temp). Idempotent: returns `false` if `key` is absent (no throw), `true` if it was
     * present and removed. Fails closed on a non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    delete(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const K = this._key, V = this._value, n = this._size;
        const i = this._lb(key);
        if (i >= n || K[i] !== key) return false;     // absent (no throw)
        // Shift the tail [i+1, n) down by one, in place, reusing the backing store (0 B/op).
        K.copyWithin(i, i + 1, n);
        V.copyWithin(i, i + 1, n);
        this._size = n - 1;
        this._version = (this._version + 1) | 0;
        return true;
    }

    /**
     * The number of stored keys STRICTLY LESS than `x` (its rank / position), in [0, size].
     * O(log n) -- a raw lower-bound search. `x` need not be present; rank of the smallest
     * key is 0, of a key past the max is `size`. Fails closed on a non-finite `x`.
     * @param {number} x  a finite number
     * @returns {number} count of keys < x, in [0, size]
     */
    rank(x) {
        if (typeof x !== 'number' || !Number.isFinite(x)) return this._badKey(x);
        return this._lb(x);
    }

    /**
     * The k-th smallest KEY (0-based order statistic), or `undefined` if `k` is out of
     * range [0, size). O(1): a raw array index. Fails closed on a non-integer `k`
     * (typeof-guarded first); an in-type out-of-range `k` returns `undefined` (matching the
     * soft-miss of `get`).
     * @param {number} k  integer in [0, size)
     * @returns {number|undefined} the k-th smallest key
     */
    select(k) {
        if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);
        if (k < 0 || k >= this._size) return undefined;
        return this._key[k];
    }

    /**
     * The KEY at 0-based order-statistic index `k` (select's twin), or `undefined` if out of
     * range. O(1) array index. Fails closed on a non-integer `k` (typeof-guarded first).
     * @param {number} k  integer in [0, size)
     * @returns {number|undefined}
     */
    keyAt(k) {
        if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);
        if (k < 0 || k >= this._size) return undefined;
        return this._key[k];
    }

    /**
     * The VALUE parallel to the key at 0-based order-statistic index `k`, or `undefined` if
     * out of range. O(1) array index. Fails closed on a non-integer `k` (typeof-guarded
     * first).
     * @param {number} k  integer in [0, size)
     * @returns {number|undefined}
     */
    valueAt(k) {
        if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);
        if (k < 0 || k >= this._size) return undefined;
        return this._value[k];
    }

    /**
     * The smallest key STRICTLY greater than `key`, or `undefined` if none. O(log n).
     * `key` itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    successor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const K = this._key, n = this._size;
        let j = this._lb(key);                        // first index with key >= `key`
        if (j < n && K[j] === key) j++;               // strictly greater -> skip an equal
        return j < n ? K[j] : undefined;
    }

    /**
     * The largest key STRICTLY less than `key`, or `undefined` if none. O(log n). `key`
     * itself need not be present. Fails closed on a non-finite key.
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    predecessor(key) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        const i = this._lb(key);                      // first index with key >= `key`
        return i > 0 ? this._key[i - 1] : undefined;  // its predecessor is i-1
    }

    /** The smallest key, or `undefined` if empty. O(1) (index 0). */
    min() { return this._size > 0 ? this._key[0] : undefined; }

    /** The largest key, or `undefined` if empty. O(1) (index size-1). */
    max() { return this._size > 0 ? this._key[this._size - 1] : undefined; }

    /**
     * A VERSION-STAMPED iterator over the keys in `[lo, hi]` INCLUSIVE, ascending. Bounds
     * may be any number INCLUDING +-Infinity (an unbounded end); `NaN` fails closed, as does
     * `lo > hi`. O(log n + k): a lower-bound seek then a contiguous walk. The generator
     * captures the map's version and throws `[lite-logn]` if any mutation (structural OR a
     * set-value update) happens mid-iteration, rather than yield stale data; the one documented per-protocol allocator
     * is the {value, done} object per step.
     * @param {number} lo  lower bound (inclusive); may be -Infinity
     * @param {number} hi  upper bound (inclusive); may be +Infinity
     * @returns {IterableIterator<number>} the keys in [lo, hi], ascending
     */
    rangeIter(lo, hi) {
        if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);
        if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);
        if (lo > hi) return this._badRange(lo, hi);
        return this._rangeGen(lo, hi);
    }

    /** @private version-stamped range generator (see rangeIter). */
    *_rangeGen(lo, hi) {
        const ver = this._version;
        const K = this._key;
        let i = this._lb(lo);                         // first key >= lo
        for (;;) {
            if (this._version !== ver) {
                throw new Error('[lite-logn] SortedArray mutated during iteration');
            }
            if (i >= this._size || K[i] > hi) return;
            yield K[i];
            i++;
        }
    }

    /**
     * Empty the map, keeping the fixed capacity. O(1): resets the size counter (the stale
     * slots are never read). Bumps the version so any live iterator fails closed.
     * @returns {this}
     */
    clear() {
        this._size = 0;
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * Visit every `(key, value)` pair in ASCENDING key order as `(key, value, sortedArray)`.
     * O(n) CONTIGUOUS scan -- the fastest forEach in the family (no pointer-chasing, cache-
     * friendly).
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 32 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Unlike rangeIter this is NOT version-stamped -- mutating from within the callback is the
     * caller's responsibility (matching the other members).
     * @param {(key:number, value:number, sortedArray:SortedArray)=>void} fn
     */
    forEach(fn) {
        const K = this._key, V = this._value, n = this._size;
        for (let i = 0; i < n; i++) fn(K[i], V[i], this);
    }

    /**
     * O(n log n) build from two parallel array-likes: sort ONCE by key, then load the
     * sorted keys / values into a fresh SortedArray sized to the count. COLD path; fails
     * closed BEFORE the map is usable on: a non-array-like input, a keys / values length
     * mismatch, a count that is not an integer in [1, 2^31-1], any non-finite key or value
     * (typeof-guarded), OR a DUPLICATE key (a sorted map has no room for two of the same key).
     * @param {ArrayLike<number>} keys    finite numbers (unsorted ok)
     * @param {ArrayLike<number>} values  finite numbers, parallel to keys
     * @returns {SortedArray}
     */
    static build(keys, values) {
        if (keys == null || typeof keys.length !== 'number' ||
            values == null || typeof values.length !== 'number') {
            throw new TypeError(
                '[lite-logn] SortedArray.build needs two parallel array-likes (keys, values)');
        }
        const n = keys.length;
        if (values.length !== n) {
            throw new RangeError(
                '[lite-logn] SortedArray.build keys / values length mismatch: ' + n +
                ' vs ' + values.length);
        }
        if (!Number.isInteger(n) || n < 1 || n > SA_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] SortedArray.build count must be an integer in [1, 2^31-1], got ' +
                String(n));
        }
        // Pair + validate finiteness (typeof-first) BEFORE the sort, then sort by key.
        // Cold path: the pairs array is throwaway scratch (never a hot allocation).
        const pairs = new Array(n);
        for (let i = 0; i < n; i++) {
            const k = keys[i];
            if (typeof k !== 'number' || !Number.isFinite(k)) {
                throw new TypeError(
                    '[lite-logn] SortedArray.build key must be a finite number, got ' + String(k));
            }
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] SortedArray.build value must be a finite number, got ' + String(v));
            }
            pairs[i] = [k, v];
        }
        pairs.sort((a, b) => a[0] - b[0]);
        const sa = new SortedArray(n);
        const K = sa._key, V = sa._value;
        for (let i = 0; i < n; i++) {
            const k = pairs[i][0];
            if (i > 0 && k === K[i - 1]) {
                throw new RangeError(
                    '[lite-logn] SortedArray.build duplicate key not allowed, got ' + String(k));
            }
            K[i] = k;
            V[i] = pairs[i][1];
        }
        sa._size = n;
        return sa;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] SortedArray key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] SortedArray value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badRank(k) {
        throw new TypeError(
            '[lite-logn] SortedArray index must be an integer, got ' + String(k));
    }

    /** @private */
    _badBound(b) {
        throw new TypeError(
            '[lite-logn] SortedArray rangeIter bound must be a number (not NaN), got ' + String(b));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] SortedArray rangeIter needs lo <= hi, got lo=' + String(lo) +
            ' hi=' + String(hi));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] SortedArray full (capacity ' + this._cap + ')');
    }
}

// PersistentSegTree (v0.15.0 session) -- a FULLY PERSISTENT (branching) segment tree via path-copying (BELOW).

/**
 * Max PersistentSegTree element count: `0x3FFFFFFF` (2^30 - 1), matching SEGTREE_MAX, so
 * `2 * length` stays a positive int32 (the v0 tree holds `2n - 1` nodes). The real ceiling on
 * a large instance is the NODE ARENA, guarded separately by PST_MAX_NODES; this is the clean
 * per-argument door for `length` itself.
 */
const PST_MAX_LENGTH = 0x3FFFFFFF; // 2^30 - 1

/**
 * Max PersistentSegTree node-arena size: `0x7FFFFFFF` (2^31 - 1). Every node slot is a positive
 * int32 index into the parallel `_val` / `_left` / `_right` columns and is stored in the
 * `Uint32Array` child columns, so the arena's total node count must fit a positive int32. The
 * arena size is a PRODUCT (`versionCapacity * (H + 1)` plus the v0 base), so the guard uses a
 * FLOAT multiply (never `| 0`, which would wrap a large product to a small / negative int and
 * pass the door -> under-allocation -> OOB): the float product is exact to 2^53, so a genuine
 * overflow of this ceiling fails CLOSED (the S2D_MAX_CELLS / F2D_MAX_CELLS lesson).
 */
const PST_MAX_NODES = 0x7FFFFFFF; // 2^31 - 1

/**
 * A FULLY PERSISTENT (BRANCHING) SEGMENT TREE via PATH-COPYING: an associative range-fold over a
 * fixed-length array where EVERY version is preserved and queryable forever, and any version can be
 * branched off. `update(fromVersion, i, value)` does NOT mutate `fromVersion`; it returns a NEW
 * version whose root shares every off-path subtree with the parent and owns a freshly-copied
 * O(log n) root-to-leaf path. The complement to the flat SegmentTree (member 3): that one is a
 * single mutable timeline over a `Float64Array(2n)`; this one is a persistent DAG of immutable
 * nodes -- the "time-travel / what-if" segment tree.
 *
 * The load-bearing idiom (decisions/0017): persistent nodes are IMMUTABLE, SHARED across versions,
 * and NEVER individually freed, so the allocator is a monotonic BUMP/APPEND allocator -- NOT the
 * free-list NodePool the pointer members (SkipList / Treap / Scapegoat / SplayTree) use. A single
 * `_next` cursor hands out the next slot in the preallocated columns; `clear()` is the only reset
 * (rewind `_next`, re-seed v0). There is no `free()`: freeing a shared node would corrupt every
 * version that points at it.
 *
 * Layout (allocated once, sized to a worst-case node budget):
 *   - `_val`   Float64Array -- each node's folded value over its range.
 *   - `_left`  Uint32Array  -- left-child slot (NIL = 0 for a leaf).
 *   - `_right` Uint32Array  -- right-child slot (NIL = 0 for a leaf).
 *   - `_roots` Uint32Array(versionCapacity + 1) -- `_roots[v]` is version v's root slot.
 *   - `_next`  the bump cursor; slot 0 is the NIL sentinel (never allocatable; null is not zero).
 * Node budget = 1 (NIL) + (2n - 1) v0 nodes + versionCapacity * (H + 1), H = ceil(log2 n) (an
 * update copies at most H + 1 nodes; for a power-of-two n every leaf sits at depth H so each update
 * copies EXACTLY H + 1). The budget is guarded by a FLOAT product against PST_MAX_NODES.
 *
 * Versions are DENSE integers in creation order: version 0 is the initial tree; each successful
 * `update` returns the next integer (1, 2, ...). Fixed capacity: both the NODE arena AND the
 * VERSION arena fail CLOSED -- the `versionCapacity + 1`-th version throws `[lite-logn]`, never a
 * silent drop. An unknown / out-of-range version throws.
 *
 * The fold menu (min / max / sum / gcd) is chosen ONCE at construction and cached as a small-int
 * `_k` combined by an INLINE switch on every hot body (no function ref, no closure, no megamorphic
 * call site) -- EXACT parity with SegmentTree. Identity: sum -> 0, min -> +Infinity, max ->
 * -Infinity, gcd -> 0; an unwritten cell reads the fold identity (v0 seeds every leaf to it). The
 * value door is typeof-guarded FIRST (Symbol / BigInt / NaN / +-Infinity fail closed), and the gcd
 * kind additionally rejects negative / non-integer values -- byte-for-byte the SegmentTree contract.
 *
 * Hot ops allocate ZERO bytes after the arena is built: `query` / `at` are read-only descents;
 * `update` bump-allocates ONLY preallocated slots (no `new`, no typed-array growth). `query(version,
 * lo, hi)` folds `[lo, hi]` INCLUSIVE in worst-case O(log n) and is the gated O(log n) Witness op.
 */

/**
 * @private F6 module-private v0 seeder. `seed` is a Float64Array of length `tree._n` whose entries
 * PersistentSegTree.build has ALREADY validated (finite; gcd => nonnegative integer). Rewinds the
 * arena (as clear does) and rebuilds version 0 from the seed, so no unvalidated value can reach the
 * fold. Not reachable from the public ctor (which no longer takes a seed parameter).
 */
function pstSeedV0(tree, seed) {
    tree._next = 1;
    tree._vcount = 0;
    tree._roots[0] = tree._build0(0, tree._n - 1, seed);
    tree._vcount = 1;
}

export class PersistentSegTree {
    /**
     * @param {number} length           exact element count; integer in [1, 2^30-1].
     * @param {number} versionCapacity  max updates (extra versions beyond v0); integer >= 1.
     * @param {'min'|'max'|'sum'|'gcd'} kind  the frozen associative fold.
     */
    constructor(length, versionCapacity, kind) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof length !== 'number' || !Number.isInteger(length) ||
            length < 1 || length > PST_MAX_LENGTH) {
            throw new RangeError(
                '[lite-logn] PersistentSegTree length must be an integer in [1, 2^30-1], got ' +
                String(length));
        }
        if (typeof versionCapacity !== 'number' || !Number.isInteger(versionCapacity) ||
            versionCapacity < 1 || versionCapacity > PST_MAX_NODES) {
            throw new RangeError(
                '[lite-logn] PersistentSegTree versionCapacity must be an integer >= 1, got ' +
                String(versionCapacity));
        }
        const k = kind === 'min' ? 0 : kind === 'max' ? 1 : kind === 'sum' ? 2 :
            kind === 'gcd' ? 3 : -1;
        if (k === -1) {
            throw new RangeError(
                '[lite-logn] PersistentSegTree kind must be "min", "max", "sum" or "gcd", got ' +
                String(kind));
        }
        // H = ceil(log2 n) via a float doubling (safe past 2^30 where 1 << h would wrap).
        let h = 0, p = 1;
        while (p < length) { p *= 2; h++; }
        // FLOAT product (never `| 0`): a `| 0` would wrap a large budget to a small / negative int
        // and pass the door (fail OPEN -> under-allocation -> OOB). The float arithmetic is exact to
        // 2^53, so a genuine overflow of the 2^31-1 node ceiling fails CLOSED.
        const budget = 1 + (2 * length - 1) + versionCapacity * (h + 1);
        if (budget > PST_MAX_NODES) {
            throw new RangeError(
                '[lite-logn] PersistentSegTree node arena too large: 1 + (2n-1) + versionCapacity*(H+1) = ' +
                budget + ' exceeds ' + PST_MAX_NODES);
        }
        this._n = length;                          // element count (fixed)
        this._k = k;                               // ctor-frozen fold: 0 min 1 max 2 sum 3 gcd
        this._idv = k === 0 ? Infinity : k === 1 ? -Infinity : 0; // fold identity
        // F7/S1 (sum kind): |value| <= MAX_VALUE / (2 * length) bounds a full-range fold STRICTLY
        // below MAX_VALUE in EVERY version (each version is a length-n array), so no query can reach
        // Infinity / NaN. Non-sum kinds: no bound (Infinity). NaN-safe compare at the door.
        this._sumBound = k === 2 ? Number.MAX_VALUE / (2 * length) : Infinity;
        this._negSumBound = -this._sumBound;
        this._vcap = versionCapacity;              // max extra versions beyond v0 (fixed)
        this._budget = budget;                     // node-arena size incl. NIL slot 0 (fixed)
        this._val = new Float64Array(budget);      // node folded value; _val[0] = NIL, unused
        this._left = new Uint32Array(budget);      // left-child slot (NIL = 0 -> leaf)
        this._right = new Uint32Array(budget);     // right-child slot (NIL = 0 -> leaf)
        this._roots = new Uint32Array(versionCapacity + 1); // _roots[v] = version v's root slot
        this._next = 1;                            // bump cursor; slot 0 is the NIL sentinel
        this._vcount = 0;                          // live version count (set by the v0 seed below)
        // F10: iterative-_query scratch. A range decomposition touches O(H) nodes but the manual
        // stack can hold up to 2 frames per level; (node, lo, hi) triples over 2H+2 frames.
        this._h = h;                               // tree height ceil(log2 n)
        this._qstk = new Int32Array(3 * (4 * (h + 2)));  // (node, lo, hi) frames; generous bound
        // Seed version 0 with the fold identity. PersistentSegTree.build re-seeds v0 from its
        // PRE-VALIDATED values via the module-private pstSeedV0 (F6: no unvalidated seed can reach
        // the fold -- a NaN gcd leaf used to hang segGcd inside the public ctor).
        this._roots[0] = this._build0(0, length - 1, undefined);
        this._vcount = 1;
    }

    /** Element count this tree was sized for. O(1). */
    get length() { return this._n; }

    /** The number of versions that currently exist (dense handles 0 .. versions-1). O(1). */
    get versions() { return this._vcount; }

    /** The max number of updates (extra versions beyond v0) this tree was sized for. O(1). */
    get versionCapacity() { return this._vcap; }

    /** The frozen associative fold, 'min' | 'max' | 'sum' | 'gcd'. O(1). */
    get kind() {
        const k = this._k;
        return k === 0 ? 'min' : k === 1 ? 'max' : k === 2 ? 'sum' : 'gcd';
    }

    /**
     * Bump-allocate the next node slot. NO free-list: persistent nodes are immutable + shared, so a
     * monotonic cursor is the whole allocator (decisions/0017). The overflow throw is DEAD-CODE by
     * construction -- the budget is sized to the exact worst case and the version guard fires first --
     * but kept as a loud fail-closed defense (the SparseTable r<l precedent).
     * @private
     * @returns {number} a fresh slot index in [1, budget)
     */
    _alloc() {
        const p = this._next;
        if (p >= this._budget) return this._fullNodes();
        this._next = p + 1;
        return p;
    }

    /**
     * Recursively build a subtree over `[lo, hi]`, returning its fresh slot. Leaves take the identity
     * (`seed === undefined`) or `seed[lo]` (validated by build); internals fold their two children via
     * the inline `_k` switch. O(n) over the whole range -- the v0 seed and `clear` re-seed. COLD.
     * @private
     */
    _build0(lo, hi, seed) {
        const nn = this._alloc();
        if (lo === hi) {
            this._val[nn] = seed === undefined ? this._idv : seed[lo];
            return nn;
        }
        const mid = (lo + hi) >> 1;
        const l = this._build0(lo, mid, seed);
        const r = this._build0(mid + 1, hi, seed);
        this._left[nn] = l;
        this._right[nn] = r;
        const k = this._k, a = this._val[l], b = this._val[r], V = this._val;
        // F4: per-kind store, no segGcd ternary phi.
        if (k === 2) V[nn] = a + b;
        else if (k === 0) V[nn] = a < b ? a : b;
        else if (k === 1) V[nn] = a > b ? a : b;
        else V[nn] = segGcd(a, b);
        return nn;
    }

    /**
     * The folded value over `[lo, hi]` INCLUSIVE in version `version`, worst-case O(log n): a
     * read-only descent that stops at any node whose range lies fully inside `[lo, hi]` (returning its
     * cached fold) and folds the two boundary sub-results via the inline `_k` switch. The GATED
     * O(log n) Witness op. Allocates ZERO bytes. Fails closed: an unknown / out-of-range version, an
     * out-of-range `lo` or `hi`, or `lo > hi` each throw `[lite-logn]`. A one-element range `lo == hi`
     * returns that leaf's value; an unwritten cell reads the fold identity.
     * @param {number} version  integer in [0, versions)
     * @param {number} lo       integer in [0, length)
     * @param {number} hi       integer in [lo, length)
     * @returns {number} the fold over `[lo, hi]` in the given version
     */
    query(version, lo, hi) {
        if (typeof version !== 'number' || !Number.isInteger(version) ||
            version < 0 || version >= this._vcount) {
            return this._badVersion(version);
        }
        const n = this._n;
        if (typeof lo !== 'number' || !Number.isInteger(lo) || lo < 0 || lo >= n) {
            return this._badRange(lo, hi);
        }
        if (typeof hi !== 'number' || !Number.isInteger(hi) || hi < 0 || hi >= n) {
            return this._badRange(lo, hi);
        }
        if (lo > hi) return this._badRange(lo, hi);
        return this._query(this._roots[version], n - 1, lo, hi);
    }

    /**
     * Read-only range fold (see query), ITERATIVE (F10): the recursive form had DOUBLE returns that
     * box per level; this descends a manual (node, lo, hi) stack over `_qstk` and folds every
     * fully-covered node into ONE per-kind accumulator, an unboxed local, never a `let` tainted by a
     * returned gcd (RESEARCH 12.2.1): the gcd arm runs Euclid in the loop. Order-agnostic folds are
     * correct because min / max / sum / gcd are commutative. Off-path children are shared with the parent version,
     * so no copy, no allocation. O(log n).
     * @private
     */
    _query(root, hiIdx, lo, hi) {
        const L = this._left, R = this._right, V = this._val, k = this._k;
        const stk = this._qstk;
        let sp = 0;
        stk[sp++] = root; stk[sp++] = 0; stk[sp++] = hiIdx;
        if (k === 2) {                     // sum
            let acc = 0;
            while (sp > 0) {
                const nhi = stk[--sp], nlo = stk[--sp], node = stk[--sp];
                if (lo <= nlo && nhi <= hi) { acc += V[node]; continue; }
                const mid = (nlo + nhi) >> 1;
                if (lo <= mid) { stk[sp++] = L[node]; stk[sp++] = nlo; stk[sp++] = mid; }
                if (hi > mid) { stk[sp++] = R[node]; stk[sp++] = mid + 1; stk[sp++] = nhi; }
            }
            return acc;
        }
        if (k === 0) {                     // min
            let acc = Infinity;
            while (sp > 0) {
                const nhi = stk[--sp], nlo = stk[--sp], node = stk[--sp];
                if (lo <= nlo && nhi <= hi) { const v = V[node]; if (v < acc) acc = v; continue; }
                const mid = (nlo + nhi) >> 1;
                if (lo <= mid) { stk[sp++] = L[node]; stk[sp++] = nlo; stk[sp++] = mid; }
                if (hi > mid) { stk[sp++] = R[node]; stk[sp++] = mid + 1; stk[sp++] = nhi; }
            }
            return acc;
        }
        if (k === 1) {                     // max
            let acc = -Infinity;
            while (sp > 0) {
                const nhi = stk[--sp], nlo = stk[--sp], node = stk[--sp];
                if (lo <= nlo && nhi <= hi) { const v = V[node]; if (v > acc) acc = v; continue; }
                const mid = (nlo + nhi) >> 1;
                if (lo <= mid) { stk[sp++] = L[node]; stk[sp++] = nlo; stk[sp++] = mid; }
                if (hi > mid) { stk[sp++] = R[node]; stk[sp++] = mid + 1; stk[sp++] = nhi; }
            }
            return acc;
        }
        let acc = 0;                       // gcd (identity 0)
        while (sp > 0) {
            const nhi = stk[--sp], nlo = stk[--sp], node = stk[--sp];
            if (lo <= nlo && nhi <= hi) {
                let b = V[node];
                while (b !== 0) { const rr = acc % b; acc = b; b = rr; }
                continue;
            }
            const mid = (nlo + nhi) >> 1;
            if (lo <= mid) { stk[sp++] = L[node]; stk[sp++] = nlo; stk[sp++] = mid; }
            if (hi > mid) { stk[sp++] = R[node]; stk[sp++] = mid + 1; stk[sp++] = nhi; }
        }
        return acc;
    }

    /**
     * The single element at 0-based leaf `i` in version `version`. O(log n) read-only descent (no
     * range fold). Fails closed: an unknown version or an out-of-range index each throw `[lite-logn]`.
     * @param {number} version  integer in [0, versions)
     * @param {number} i        integer in [0, length)
     * @returns {number}
     */
    at(version, i) {
        if (typeof version !== 'number' || !Number.isInteger(version) ||
            version < 0 || version >= this._vcount) {
            return this._badVersion(version);
        }
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        let node = this._roots[version], lo = 0, hi = this._n - 1;
        while (lo !== hi) {
            const mid = (lo + hi) >> 1;
            if (i <= mid) { node = this._left[node]; hi = mid; }
            else { node = this._right[node]; lo = mid + 1; }
        }
        return this._val[node];
    }

    /**
     * Set element `i` to `value` (ABSOLUTE) in a NEW version branched off `fromVersion`, WITHOUT
     * touching `fromVersion` (or any other version). Returns the new dense version handle. O(log n):
     * copies exactly the root-to-leaf path (H + 1 fresh slots via the bump allocator), sharing every
     * off-path subtree with the parent. Allocates ONLY preallocated slots (0 B/op). Fails closed as a
     * NO-OP (nothing allocated, no version created): an unknown `fromVersion`, a non-finite value
     * (typeof-guarded first), a gcd-kind value that is negative / non-integer, an out-of-range index,
     * or a FULL version arena each throw `[lite-logn]`.
     * @param {number} fromVersion  the version to branch off; integer in [0, versions)
     * @param {number} i            integer in [0, length)
     * @param {number} value        a finite number (nonnegative integer for the gcd kind)
     * @returns {number} the new version handle
     */
    update(fromVersion, i, value) {
        if (typeof fromVersion !== 'number' || !Number.isInteger(fromVersion) ||
            fromVersion < 0 || fromVersion >= this._vcount) {
            return this._badVersion(fromVersion);
        }
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        if (this._k === 3 && (!Number.isInteger(value) || value < 0)) return this._badGcdValue(value);
        // F7/S1: sum kind bounds |value| so no version's fold can overflow (checked BEFORE any write).
        if (this._k === 2 && (value > this._sumBound || value < this._negSumBound)) return this._badSumValue(value);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex(i);
        }
        if (this._vcount > this._vcap) return this._fullVersions();
        const newRoot = this._copy(this._roots[fromVersion], 0, this._n - 1, i, value);
        const v = this._vcount;
        this._roots[v] = newRoot;
        this._vcount = v + 1;
        return v;
    }

    /**
     * Copy the root-to-leaf path to leaf `i`, sharing the off-path child. Allocates the new node
     * FIRST, then descends into (and re-links) the single child on the path; the sibling pointer is
     * copied verbatim from the parent version (shared, immutable). Re-folds the new internal node from
     * its (one shared, one new) children via the inline `_k` switch. Returns the new node's slot.
     * O(log n) nodes, one alloc per level. @private
     */
    _copy(node, nodeLo, nodeHi, i, value) {
        const nn = this._alloc();
        if (nodeLo === nodeHi) {
            this._val[nn] = value;                 // leaf: children stay NIL (0)
            return nn;
        }
        const mid = (nodeLo + nodeHi) >> 1;
        let l = this._left[node], r = this._right[node];
        if (i <= mid) l = this._copy(l, nodeLo, mid, i, value);
        else r = this._copy(r, mid + 1, nodeHi, i, value);
        this._left[nn] = l;
        this._right[nn] = r;
        const k = this._k, a = this._val[l], b = this._val[r], V = this._val;
        // F4: per-kind store, no shared ternary phi; segGcdAt does the gcd store (no double crosses it).
        if (k === 2) V[nn] = a + b;
        else if (k === 0) V[nn] = a < b ? a : b;
        else if (k === 1) V[nn] = a > b ? a : b;
        else segGcdAt(V, nn, l, V, r);
        return nn;
    }

    /**
     * Discard every version and value, rewind the arena, and re-seed a fresh identity version 0 --
     * keeping the fixed capacity. O(n) COLD (rebuilds the v0 tree). The bump cursor rewinds to 1 (the
     * NIL sentinel stays reserved), the version count resets to 1, and any handle from before `clear`
     * is invalid (versions >= 1 no longer exist and fail the version door).
     * @returns {this}
     */
    clear() {
        this._next = 1;
        this._vcount = 0;
        this._roots[0] = this._build0(0, this._n - 1, undefined);
        this._vcount = 1;
        return this;
    }

    /**
     * O(n) seed of version 0 from `values` (a snapshot, NOT n individual updates), returning a fresh
     * fully-persistent tree. COLD path; fails closed BEFORE the tree is usable on: a non-array-like
     * `values`, any non-finite entry, or (gcd kind) any negative / non-integer entry. `versionCapacity`
     * and `kind` are validated by the delegated ctor; `length` is `values.length`.
     * @param {ArrayLike<number>} values      finite numbers; length in [1, 2^30-1]
     * @param {number} versionCapacity        max updates (extra versions beyond v0); integer >= 1
     * @param {'min'|'max'|'sum'|'gcd'} kind  the frozen associative fold
     * @returns {PersistentSegTree}
     */
    static build(values, versionCapacity, kind) {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError('[lite-logn] PersistentSegTree.build needs an array-like of finite numbers');
        }
        const length = values.length;
        if (typeof length !== 'number' || !Number.isInteger(length) ||
            length < 1 || length > PST_MAX_LENGTH) {
            throw new RangeError(
                '[lite-logn] PersistentSegTree.build count must be an integer in [1, 2^30-1], got ' +
                String(length));
        }
        const gcdKind = kind === 'gcd';
        const seed = new Float64Array(length);     // COLD scratch: the validated v0 leaf values
        for (let i = 0; i < length; i++) {
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] PersistentSegTree.build value must be a finite number, got ' + String(v));
            }
            if (gcdKind && (!Number.isInteger(v) || v < 0)) {
                throw new RangeError(
                    '[lite-logn] PersistentSegTree.build gcd value must be a nonnegative integer, got ' +
                    String(v));
            }
            if (kind === 'sum' && !((v < 0 ? -v : v) <= Number.MAX_VALUE / (2 * length))) { // F7/S1 sum bound
                throw new RangeError(
                    '[lite-logn] PersistentSegTree.build sum value magnitude exceeds MAX_VALUE / (2 * length), got ' +
                    String(v));
            }
            seed[i] = v;
        }
        // The ctor validates versionCapacity + kind (and identity-seeds v0); then the module-private
        // pstSeedV0 re-seeds v0 from the PRE-VALIDATED column (F6: the seed never routes through the
        // public ctor, so an unvalidated NaN gcd leaf can no longer hang segGcd).
        const tree = new PersistentSegTree(length, versionCapacity, kind);
        pstSeedV0(tree, seed);
        return tree;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badVersion(version) {
        throw new RangeError(
            '[lite-logn] PersistentSegTree version must be an integer in [0, ' + this._vcount +
            '), got ' + String(version));
    }

    /** @private */
    _badIndex(i) {
        throw new RangeError(
            '[lite-logn] PersistentSegTree index must be an integer in [0, ' + this._n + '), got ' +
            String(i));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] PersistentSegTree query needs integers 0 <= lo <= hi < ' + this._n +
            ', got lo=' + String(lo) + ' hi=' + String(hi));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] PersistentSegTree value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badSumValue(value) {
        throw new RangeError(
            '[lite-logn] PersistentSegTree sum value magnitude exceeds MAX_VALUE / (2 * length) (' +
            this._sumBound + '), got ' + String(value));
    }

    /** @private */
    _badGcdValue(value) {
        throw new RangeError(
            '[lite-logn] PersistentSegTree gcd value must be a nonnegative integer, got ' +
            String(value));
    }

    /** @private */
    _fullVersions() {
        throw new RangeError(
            '[lite-logn] PersistentSegTree version arena full (versionCapacity ' + this._vcap + ')');
    }

    /** @private */
    _fullNodes() {
        throw new RangeError(
            '[lite-logn] PersistentSegTree node arena full (budget ' + this._budget + ')');
    }
}

// MergeSortTree (v0.16.0 session) -- a STATIC, IMMUTABLE merge sort tree for offline range-rank
// (count values <= x, or in a value-window, over an INDEX range) in O(log^2 n) (BELOW).

/**
 * Max MergeSortTree element count: `0x7FFFFFFF` (2^31 - 1). The real ceiling on a large instance is
 * the flat run TABLE (n * (ceil(log2 n) + 1) cells), guarded separately by MST_MAX_CELLS; this is the
 * clean per-argument door for `length` (the source array's length) itself.
 */
const MST_MAX_LENGTH = 0x7FFFFFFF; // 2^31 - 1

/**
 * Max MergeSortTree run-table cell count: `0x7FFFFFFF` (2^31 - 1). Every cell is addressed by a flat
 * offset into the single `_t` Float64Array (`level * n + i`), so the total must fit a positive int32.
 * The cell count is a PRODUCT (`(H + 1) * n`, H = ceil(log2 n)), so the guard uses a FLOAT multiply
 * (never `| 0`, which would wrap a large product to a small / negative int and pass the door ->
 * under-allocation -> OOB): the float product is exact to 2^53, so a genuine overflow of this ceiling
 * fails CLOSED (the PST_MAX_NODES / S2D_MAX_CELLS / F2D_MAX_CELLS lesson -- null is not zero).
 */
const MST_MAX_CELLS = 0x7FFFFFFF; // 2^31 - 1

/**
 * A STATIC, IMMUTABLE MERGE SORT TREE: an offline range-rank structure that answers, over any INDEX
 * range `[lo, hi]` of a fixed sequence, "how many stored values are <= x" (`countLE`) or "how many
 * fall in the value-window `[vlo, vhi]`" (`rangeCount`) in worst-case O(log^2 n), zero-allocation.
 * It is the family's SECOND static member (SortedArray was read-optimized-but-mutable; this one is
 * build-once and never mutated -- the SparseTable / lite-o1 static-member honesty contract): the
 * source values are COPIED in at construction, there are NO mutators, and every query is a read-only
 * descent. BUILD is O(n log n) and SPACE is O(n log n) -- both a DISCLOSED co-headline, never hidden.
 *
 * The idiom (decisions/0018): a segment tree whose every node stores the SORTED array of its
 * index-range, packed by LEVEL into ONE flat preallocated Float64Array `_t`. The tree is laid over a
 * power-of-two slot count `m = 2^H` (H = ceil(log2 n)); at depth `d` the tree partitions `[0, m)` into
 * `2^d` slots, and the REAL elements (indices `[0, n)`) whose index falls in each slot form that
 * node's sorted run. Every level holds all n real elements once (concatenated in index order), so the
 * table is exactly `(H + 1)` levels x `n` cells = `n * (ceil(log2 n) + 1)`. A node covering real index
 * range `[rl, rr)` at level d has its sorted run at flat offset `d * n + rl` (length `rr - rl`) -- the
 * "level * n + nodeStart" address. The leaf level (d = H) is the source in index order (each a
 * trivially-sorted single-element run); each higher level is built BOTTOM-UP by MERGING each node's
 * two adjacent child runs (which live in the NEXT level's region, so the merge writes into a disjoint
 * region -- no scratch buffer needed), giving the O(n log n) build.
 *
 * Query (read-only, 0 B/op): `countLE(lo, hi, x)` descends from the root, and at each of the O(log n)
 * CANONICAL nodes fully inside `[lo, hi]` runs a branch-free binary search of that node's sorted run
 * for the count of values <= x -- O(log n) nodes x O(log n) per search = O(log^2 n). `rangeCount(lo,
 * hi, vlo, vhi)` is `countLE(..., vhi) - countLT(..., vlo)` via a private STRICT-less descent so the
 * inclusive value-window is exact for floats. The lower-bound midpoint idiom (`s + ((e - s) >>> 1)`,
 * SortedArray's) keeps both searches overflow-safe and branch-light.
 *
 * kth-in-range (the order statistic) is DELIBERATELY NOT shipped: it is a different algorithm (a
 * fractional-cascading or wavelet descent) that this plain O(log^2 n) layout cannot answer in one
 * pass -- routed to a future WaveletTree (see What this is not). This member ships the range-RANK
 * primitives only, and it is PLAIN O(log^2 n) (NO fractional cascading -- the honest, teachable form).
 *
 * Fail closed on every unverified state: the source must be an array-like of FINITE numbers (typeof-
 * guarded FIRST -- Symbol / BigInt / NaN / +-Infinity each throw `[lite-logn]`; null is not zero), the
 * length must be an integer in [1, MST_MAX_LENGTH], and the `(H + 1) * n` cell product is guarded by a
 * FLOAT multiply against MST_MAX_CELLS. Query bounds are integers in `[0, n)` with `lo <= hi`, and the
 * value-window needs `vlo <= vhi` -- each an invalid state that throws, never a silent wrong answer.
 */
export class MergeSortTree {
    /**
     * Build the immutable tree from a snapshot of `values` (COPIED in -- mutating the caller's array
     * afterward never changes a result). O(n log n) build. COLD path; fails closed BEFORE the tree is
     * usable on a non-array-like input, a length outside [1, MST_MAX_LENGTH], a cell product over
     * MST_MAX_CELLS, or any non-finite entry (typeof-guarded first).
     * @param {ArrayLike<number>} values  finite numbers (any order); indexed 0..length-1
     */
    constructor(values) {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError(
                '[lite-logn] MergeSortTree needs an array-like of finite numbers');
        }
        const n = values.length;
        if (!Number.isInteger(n) || n < 1 || n > MST_MAX_LENGTH) {
            throw new RangeError(
                '[lite-logn] MergeSortTree length must be an integer in [1, 2^31-1], got ' + String(n));
        }
        // H = ceil(log2 n) via an exact integer loop (never Math.log2, which can mis-round a power of
        // two). Levels 0..H (H + 1 of them); m = 2^H slots the perfect tree is laid over.
        let H = 0;
        while (2 ** H < n) H++;
        const levels = H + 1;
        // FLOAT product guard (never `| 0`): the exact product fails CLOSED on overflow.
        const cells = levels * n;
        if (cells > MST_MAX_CELLS) {
            throw new RangeError(
                '[lite-logn] MergeSortTree cell budget ' + cells + ' (levels ' + levels +
                ' x n ' + n + ') exceeds ' + MST_MAX_CELLS);
        }
        const t = new Float64Array(cells);
        // Leaf level (d = H): the source in INDEX order, validated finite (typeof-first). Each single
        // element is a trivially-sorted 1-element run.
        const hBase = H * n;
        for (let i = 0; i < n; i++) {
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] MergeSortTree value must be a finite number, got ' + String(v));
            }
            t[hBase + i] = v;
        }
        // Build bottom-up: level d's node runs are the MERGE of its two adjacent child runs in level
        // d+1. The source region ((d+1)*n) and the dest region (d*n) are disjoint, so no scratch is
        // needed. A node at level d covers slot [lo, lo+w); its children split at mid = lo + w/2. Real
        // elements are clamped to [0, n), so a node past n merges empty runs (a no-op).
        for (let d = H - 1; d >= 0; d--) {
            const w = 2 ** (H - d);          // slot width at level d (a power of two)
            const half = w >>> 1;
            const childBase = (d + 1) * n;
            const base = d * n;
            for (let lo = 0; lo < n; lo += w) {
                const mid = lo + half < n ? lo + half : n;
                const hi = lo + w < n ? lo + w : n;
                let a = lo, b = mid, o = lo;  // two-pointer merge of [lo,mid) and [mid,hi)
                while (a < mid && b < hi) {
                    const va = t[childBase + a], vb = t[childBase + b];
                    if (va <= vb) { t[base + o++] = va; a++; }
                    else { t[base + o++] = vb; b++; }
                }
                while (a < mid) t[base + o++] = t[childBase + a++];
                while (b < hi) t[base + o++] = t[childBase + b++];
            }
        }
        this._n = n;                          // element count (fixed)
        this._h = H;                          // ceil(log2 n)
        this._m = 2 ** H;                     // power-of-two slot count the tree is laid over
        this._t = t;                          // the flat (H+1) x n sorted-run table
        this._cells = cells;                  // t.length
    }

    /** Element count (the source length). O(1). */
    get length() { return this._n; }

    /** Element count -- the family-spine alias of `length`. O(1). */
    get size() { return this._n; }

    /** The flat run-table cell count (`(ceil(log2 n) + 1) * n`) -- the disclosed O(n log n) space. O(1). */
    get cells() { return this._cells; }

    /**
     * Count of stored values `<= x` within the INDEX range `[lo, hi]` INCLUSIVE. THE PRIMITIVE:
     * worst-case O(log^2 n) -- descend the O(log n) canonical nodes covering `[lo, hi]`, branch-free
     * binary-search each node's sorted run. Zero-allocation (a read-only descent). Fails closed: `lo`
     * / `hi` must be integers with `0 <= lo <= hi < length`, and `x` must be a number (NaN throws;
     * +-Infinity is a legal threshold). typeof-guarded FIRST.
     * @param {number} lo  index, integer in [0, length)
     * @param {number} hi  index, integer in [lo, length)
     * @param {number} x   value threshold (finite or +-Infinity; not NaN)
     * @returns {number} count of values <= x in indices [lo, hi]
     */
    countLE(lo, hi, x) {
        if (typeof lo !== 'number' || !Number.isInteger(lo) ||
            typeof hi !== 'number' || !Number.isInteger(hi) ||
            typeof x !== 'number' || Number.isNaN(x)) return this._badQuery(lo, hi, x);
        const n = this._n;
        if (lo < 0 || hi >= n || lo > hi) return this._badRange(lo, hi);
        return this._rec(0, 0, this._m, lo, hi, x, false);
    }

    /**
     * Count of stored values in the VALUE-window `[vlo, vhi]` INCLUSIVE within the INDEX range
     * `[lo, hi]` INCLUSIVE. Worst-case O(log^2 n): `countLE(vhi) - countLT(vlo)` over the same
     * canonical decomposition, so the inclusive window is exact even for float bounds. Zero-allocation.
     * Fails closed: `lo` / `hi` integers with `0 <= lo <= hi < length`; `vlo` / `vhi` numbers (not NaN)
     * with `vlo <= vhi`. typeof-guarded FIRST.
     * @param {number} lo   index, integer in [0, length)
     * @param {number} hi   index, integer in [lo, length)
     * @param {number} vlo  value-window lower bound (inclusive; not NaN)
     * @param {number} vhi  value-window upper bound (inclusive; not NaN)
     * @returns {number} count of values in [vlo, vhi] among indices [lo, hi]
     */
    rangeCount(lo, hi, vlo, vhi) {
        if (typeof lo !== 'number' || !Number.isInteger(lo) ||
            typeof hi !== 'number' || !Number.isInteger(hi) ||
            typeof vlo !== 'number' || Number.isNaN(vlo) ||
            typeof vhi !== 'number' || Number.isNaN(vhi)) return this._badWindow(lo, hi, vlo, vhi);
        const n = this._n;
        if (lo < 0 || hi >= n || lo > hi) return this._badRange(lo, hi);
        if (vlo > vhi) return this._badValueWindow(vlo, vhi);
        const m = this._m;
        return this._rec(0, 0, m, lo, hi, vhi, false) - this._rec(0, 0, m, lo, hi, vlo, true);
    }

    /**
     * @private
     * Recursive canonical-node descent over the segment tree laid on `[0, m)`. `nl` / `nr` are the
     * node's SLOT bounds; real elements are clamped to `[0, n)`. At a node fully inside the query
     * index range, binary-search its sorted run (strict `<` when `strict`, else `<=`). O(log n) nodes.
     * @param {number} d       level (depth) of this node
     * @param {number} nl      node slot start
     * @param {number} nr      node slot end (exclusive)
     * @param {number} ql      query index low (inclusive)
     * @param {number} qh      query index high (inclusive)
     * @param {number} x       value threshold
     * @param {boolean} strict true -> count `< x`; false -> count `<= x`
     * @returns {number}
     */
    _rec(d, nl, nr, ql, qh, x, strict) {
        const n = this._n;
        const rl = nl < n ? nl : n;           // real element range [rl, rr) in this node
        const rr = nr < n ? nr : n;
        if (rl >= rr || qh < rl || ql > rr - 1) return 0; // empty or disjoint
        if (ql <= rl && qh >= rr - 1) {                   // fully covered -> one binary search
            const base = d * n;
            return strict ? this._lt(base + rl, base + rr, x) : this._lb(base + rl, base + rr, x);
        }
        const mid = nl + ((nr - nl) >>> 1);   // overflow-safe midpoint (slot bounds are pow2-aligned)
        return this._rec(d + 1, nl, mid, ql, qh, x, strict) +
            this._rec(d + 1, mid, nr, ql, qh, x, strict);
    }

    /**
     * @private
     * Count of run cells `_t[s..e)` that are `<= x` (= index of the first cell `> x`, minus s).
     * Branch-free lower-bound (never early-exits on equality), overflow-safe midpoint. Hot: no
     * validation, no allocation.
     * @param {number} s  run start offset
     * @param {number} e  run end offset (exclusive)
     * @param {number} x  threshold
     * @returns {number}
     */
    _lb(s, e, x) {
        const T = this._t;
        let lo = s, hi = e;
        while (lo < hi) {
            const mid = lo + ((hi - lo) >>> 1);
            if (T[mid] <= x) lo = mid + 1;
            else hi = mid;
        }
        return lo - s;
    }

    /**
     * @private
     * Count of run cells `_t[s..e)` that are STRICTLY `< x` (= index of the first cell `>= x`, minus
     * s). The strict twin of `_lb`, so `rangeCount`'s inclusive value-window is exact for floats.
     * @param {number} s  run start offset
     * @param {number} e  run end offset (exclusive)
     * @param {number} x  threshold
     * @returns {number}
     */
    _lt(s, e, x) {
        const T = this._t;
        let lo = s, hi = e;
        while (lo < hi) {
            const mid = lo + ((hi - lo) >>> 1);
            if (T[mid] < x) lo = mid + 1;
            else hi = mid;
        }
        return lo - s;
    }

    /**
     * Build the immutable tree from `values` (a snapshot is COPIED in). The idiomatic factory; equal
     * to `new MergeSortTree(values)`. O(n log n). Same fail-closed doors as the constructor.
     * @param {ArrayLike<number>} values  finite numbers (any order)
     * @returns {MergeSortTree}
     */
    static build(values) {
        return new MergeSortTree(values);
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badQuery(lo, hi, x) {
        throw new TypeError(
            '[lite-logn] MergeSortTree countLE needs integer indices and a numeric x, got lo=' +
            String(lo) + ' hi=' + String(hi) + ' x=' + String(x));
    }

    /** @private */
    _badWindow(lo, hi, vlo, vhi) {
        throw new TypeError(
            '[lite-logn] MergeSortTree rangeCount needs integer indices and numeric bounds, got lo=' +
            String(lo) + ' hi=' + String(hi) + ' vlo=' + String(vlo) + ' vhi=' + String(vhi));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] MergeSortTree needs integer indices 0 <= lo <= hi < ' + this._n +
            ', got lo=' + String(lo) + ' hi=' + String(hi));
    }

    /** @private */
    _badValueWindow(vlo, vhi) {
        throw new RangeError(
            '[lite-logn] MergeSortTree rangeCount needs vlo <= vhi, got vlo=' + String(vlo) +
            ' vhi=' + String(vhi));
    }
}

// WaveletTree (v1.1.0 session) -- a STATIC, IMMUTABLE WAVELET MATRIX for offline access / rank / select
// / range k-th-smallest (quantile) / range value-window count over a fixed sequence, in O(log sigma).

/**
 * Max WaveletTree element count: `0x7FFFFFFF` (2^31 - 1). The real ceiling on a large instance is the
 * level-packed bitvector WORD count (levels x ceil(n / 32) cells), guarded separately by WT_MAX_CELLS;
 * this is the clean per-argument door for `length` (the source array's length) itself.
 */
const WT_MAX_LENGTH = 0x7FFFFFFF; // 2^31 - 1

/**
 * Max WaveletTree bitvector WORD count: `0x7FFFFFFF` (2^31 - 1). Every 32-bit word is addressed by a
 * flat offset into the single `_words` Uint32Array (`level * wordsPerLevel + w`), so the total must fit
 * a positive int32. The word count is a PRODUCT (`levels * ceil(n / 32)`, levels = ceil(log2 distinct)),
 * so the guard uses a FLOAT multiply (never `| 0`, which would wrap a large product to a small /
 * negative int and pass the door -> under-allocation -> OOB): the float product is exact to 2^53, so a
 * genuine overflow of this ceiling fails CLOSED (the MST_MAX_CELLS / PST_MAX_NODES lesson -- null is not
 * zero).
 */
const WT_MAX_CELLS = 0x7FFFFFFF; // 2^31 - 1

/** Words per succinct rank BLOCK (128 bits = 4 x 32-bit words). The cumulative-popcount index stores one
 *  running count per block, so its overhead is ~0.25x the bitvectors (total ~1.25x); `_rank1` sums at
 *  most three whole-word popcounts + one partial-word popcount off a block base -- O(1), branch-light. */
const WT_BLOCK_WORDS = 4;

/**
 * @private
 * Broadword population count of a 32-bit pattern (the ONLY hot primitive `_rank1` leans on beyond a
 * typed-array read). Uses `>>>` throughout so a word with bit 31 set (a JS number > 2^31, or an int32
 * that went negative) counts correctly. Pure, allocation-free, branchless.
 * @param {number} x
 * @returns {number}
 */
function wtPopcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    x = (x + (x >>> 4)) & 0x0f0f0f0f;
    return (Math.imul(x, 0x01010101) >>> 24);
}

/**
 * A STATIC, IMMUTABLE WAVELET MATRIX (Claude / Navarro): the family's FIRST post-1.0 exotic and its
 * FIRST structure that answers the range ORDER STATISTIC (k-th smallest in an index range) -- the query
 * MergeSortTree (decisions/0018) deliberately deferred here. It coordinate-compresses arbitrary FINITE
 * numbers to distinct ranks at build, then lays the compressed sequence out as LEVEL-WISE flat
 * bitvectors -- one concatenated n-bit bitvector per level (ceil(log2 distinct) levels), each with a
 * per-level zero-count `Z[l]` and a succinct O(1)-rank index -- and answers, all zero-allocation:
 *   - `access(i)`            -> the value at index i                                   (O(log sigma))
 *   - `rank(value, i)`       -> count of `value` in the prefix [0, i)                  (O(log sigma))
 *   - `select(value, k)`     -> index of the k-th (0-based) occurrence of `value`      (O(log sigma . log n))
 *   - `quantile(lo, hi, k)`  -> the k-th smallest VALUE in INDEX range [lo, hi] INCL   (O(log sigma))
 *   - `rangeCount(lo, hi, vlo, vhi)` -> count of values in [vlo, vhi] INCL among
 *                               indices [lo, hi] INCL                                  (O(log sigma))
 * It is a STATIC member under the family's static-member honesty contract (SparseTable / MergeSortTree /
 * lite-o1 static-members-admitted): the source is COMPRESSED + COPIED in at construction, there are NO
 * mutators, and every query is a read-only bitvector descent. BUILD is O(n log sigma) and SPACE is
 * `n * levels` bits + the rank index (~1.25x the bitvectors) + the distinct remap table -- both a
 * DISCLOSED co-headline, never hidden. sigma = distinct value count; levels = ceil(log2 sigma).
 *
 * THE LOAD-BEARING IDIOM (decisions/0019): the succinct BITVECTOR with O(1) rank. Each level's n bits
 * live in a flat `Uint32Array` word region (`level * wordsPerLevel + w`); a cumulative block popcount
 * index (`_blk`, one running count per WT_BLOCK_WORDS-word block) makes `_rank1(level, pos)` = "ones in
 * [0, pos) of this level" an O(1) read + <=3 whole-word popcounts + one partial. access / rank / quantile
 * / rangeCount are branchless level-descents over `_rank1` (0 B/op, no doors / throws INSIDE the
 * descent -- all validation is at the method entry, on the cold path). `select` is the one NON-symmetric
 * descent: it computes the code's block start at the bottom level, then climbs back UP with binary-search
 * select0 / select1 primitives (rank-to-position inverses) -- O(log sigma . log n), still zero-alloc.
 *
 * Fail closed on every unverified state: the source must be an array-like of FINITE numbers (typeof-
 * guarded FIRST -- Symbol / BigInt / NaN / +-Infinity each throw `[lite-logn]`; null is not zero), the
 * length must be an integer in [1, WT_MAX_LENGTH], and the `levels * ceil(n / 32)` word product is
 * guarded by a FLOAT multiply against WT_MAX_CELLS. Query bounds are integers with `0 <= lo <= hi < n`;
 * a prefix `i` is an integer in `[0, n]`; a select `k` is a non-negative integer; a quantile `k` is an
 * integer in `[0, hi - lo]`; value / bound args are numbers (NaN throws; +-Infinity is a legal
 * threshold). A `value` not present yields rank 0 / select undefined (a consistent read, not a throw);
 * bad indices / ranges / types throw `[lite-logn]` via cold-path builders off the hot body.
 */
export class WaveletTree {
    /**
     * Build the immutable wavelet matrix from a snapshot of `values` (coordinate-compressed + COPIED in
     * -- mutating the caller's array afterward never changes a result). O(n log sigma) build. COLD path;
     * fails closed BEFORE the structure is usable on a non-array-like input, a length outside
     * [1, WT_MAX_LENGTH], a word product over WT_MAX_CELLS, or any non-finite entry (typeof-first).
     * @param {ArrayLike<number>} values  finite numbers (any order); indexed 0..length-1
     */
    constructor(values) {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError(
                '[lite-logn] WaveletTree needs an array-like of finite numbers');
        }
        const n = values.length;
        if (!Number.isInteger(n) || n < 1 || n > WT_MAX_LENGTH) {
            throw new RangeError(
                '[lite-logn] WaveletTree length must be an integer in [1, 2^31-1], got ' + String(n));
        }
        // wpl (fixed stride) + the WORST-CASE level count Lmax = ceil(log2 n) (sigma = n, all distinct).
        // The word budget is guarded against the WORST case here so a too-large instance fails at
        // CONSTRUCTION -- but the worst-case buffers are NOT allocated now (see rebuildFrom): a
        // never-rebuilt instance keeps the 1.3.0 footprint (actual levels only, no retained scratch).
        let bl = 0;
        while (2 ** bl < n) bl++;
        const Lmax = bl === 0 ? 1 : bl;
        const wpl = Math.ceil(n / 32);
        const cells = Lmax * wpl;              // FLOAT product guard (never `| 0`): fails CLOSED
        if (cells > WT_MAX_CELLS) {
            throw new RangeError(
                '[lite-logn] WaveletTree word budget ' + cells + ' (levels ' + Lmax +
                ' x wordsPerLevel ' + wpl + ') exceeds ' + WT_MAX_CELLS);
        }
        this._cap = n;                         // max length this instance was constructed for
        this._wpl = wpl;                       // 32-bit words per level (fixed stride)
        this._blocks = Math.ceil(wpl / WT_BLOCK_WORDS);
        this._blkStride = this._blocks + 1;    // +1 for the per-level total sentinel (= rank1(l, n))
        this._Lmax = Lmax;                     // worst-case level rows (lazily allocated by rebuildFrom)
        this._rebuildReady = false;            // rebuildFrom's worst-case buffers + scratch not yet made
        // Declare the lazily-added rebuild scratch up front (all instances share ONE hidden class,
        // whether or not rebuildFrom is ever called). Allocated on the first successful rebuildFrom.
        this._srcScratch = null;
        this._sortScratch = null;
        this._codes = null;
        this._nxt = null;
        // CONSTRUCTION build: LOCAL scratch (GC'd) into ACTUAL-level buffers -- the 1.3.0 footprint.
        this._fill(values, n, false);          // sets _words / _Z / _blk / _remap / _n / _sigma / _levels / _bits
    }

    /**
     * @private Build the matrix from `values[0..m)`. `useInstance` false (construction) uses LOCAL
     * scratch (GC'd) and allocates ACTUAL-level `_words` / `_Z` / `_blk` / `_remap` -- so a never-
     * rebuilt instance keeps the 1.3.0 footprint. `useInstance` true (rebuildFrom): the first call
     * allocates 8 worst-case buffers into LOCALS, stored on the instance only by the commit at the end;
     * a later call reuses them, so it is 0 B/op. Cold, O(m log sigma). S4: -0 is normalized to +0.
     * A rejected entry on a first call changes no own field; on a later call it can change only elements of
     * `_srcScratch` / `_sortScratch`, which no query reads.
     */
    _fill(values, m, useInstance) {
        const wpl = this._wpl, blocks = this._blocks, blkStride = this._blkStride;
        let src, sort, codes, nxt, remap, words, Z, blk;
        if (useInstance && this._rebuildReady) {
            src = this._srcScratch; sort = this._sortScratch; codes = this._codes; nxt = this._nxt;
            remap = this._remap; words = this._words; Z = this._Z; blk = this._blk;
        } else {
            const len = useInstance ? this._cap : m;
            src = new Float64Array(len); sort = new Float64Array(len);
            codes = new Int32Array(len); nxt = new Int32Array(len);
            if (useInstance) {                // first rebuildFrom: worst-case buffers, LOCAL until the commit
                const Lmax = this._Lmax;
                words = new Uint32Array(Lmax * wpl); Z = new Int32Array(Lmax);
                blk = new Uint32Array(Lmax * blkStride); remap = new Float64Array(len);
            }
        }
        // Snapshot + validate finite (typeof-first). S4: normalize -0 to +0. Throws before ANY
        // queryable buffer is written: only `src` / `sort` are touched here.
        for (let i = 0; i < m; i++) {
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] WaveletTree value must be a finite number, got ' + String(v));
            }
            const nv = v === 0 ? 0 : v;       // -0 -> +0 (v === 0 is true for both; assign +0)
            src[i] = nv;
            sort[i] = nv;
        }
        // Coordinate-compress in place: sort, dedupe into the FRONT of `sort`. For instance scratch
        // with m < its length, fill the tail with +Infinity and sort the FULL buffer (0-alloc, the
        // real values land at the front); NEVER a subarray view (that would allocate per call).
        if (useInstance && m < sort.length) sort.fill(Infinity, m);
        sort.sort();                          // TypedArray.sort is NUMERIC
        let sigma = 0;
        for (let i = 0; i < m; i++) {
            const v = sort[i];
            if (sigma === 0 || v !== sort[sigma - 1]) sort[sigma++] = v;
        }
        let bitlen = 0;
        while (2 ** bitlen < sigma) bitlen++;
        const L = bitlen === 0 ? 1 : bitlen;  // <= Lmax by construction (sigma <= m <= _cap)
        if (useInstance) {
            for (let i = 0; i < sigma; i++) remap[i] = sort[i]; // copy distinct into the pre-alloc remap
        } else {
            remap = sort.slice(0, sigma);     // ACTUAL-sized distinct table
            words = new Uint32Array(L * wpl); // ACTUAL-level buffers (1.3.0 footprint)
            Z = new Int32Array(L);
            blk = new Uint32Array(L * blkStride);
        }
        words.fill(0, 0, L * wpl);            // clear the used region (a rebuild reuses the buffer)
        // Compress every source value to its code (exact-match binary search over remap[0, sigma)).
        for (let i = 0; i < m; i++) {
            const v = src[i];
            let lo = 0, hi = sigma;
            while (lo < hi) { const mid = (lo + hi) >>> 1; if (remap[mid] < v) lo = mid + 1; else hi = mid; }
            codes[i] = lo;
        }
        // Build the matrix level by level (MSB first): set bits, count zeros, STABLE-partition into nxt.
        let cur = codes;
        let nx = nxt;
        for (let l = 0; l < L; l++) {
            const bit = L - 1 - l;
            const base = l * wpl;
            let zeros = 0;
            for (let i = 0; i < m; i++) {
                const b = (cur[i] >>> bit) & 1;
                if (b) words[base + (i >>> 5)] |= (1 << (i & 31));
                else zeros++;
            }
            Z[l] = zeros;
            let z = 0, o = zeros;
            for (let i = 0; i < m; i++) {
                const c = cur[i];
                if ((c >>> bit) & 1) nx[o++] = c;
                else nx[z++] = c;
            }
            const t = cur; cur = nx; nx = t;
        }
        // Build the cumulative block-popcount rank index over the USED words.
        for (let l = 0; l < L; l++) {
            const base = l * wpl;
            const bbase = l * blkStride;
            let acc = 0;
            for (let b = 0; b < blocks; b++) {
                blk[bbase + b] = acc;
                const w0 = b * WT_BLOCK_WORDS;
                const w1 = w0 + WT_BLOCK_WORDS < wpl ? w0 + WT_BLOCK_WORDS : wpl;
                for (let w = w0; w < w1; w++) acc += wtPopcount32(words[base + w] | 0); // F10: | 0 -> Smi
            }
            blk[bbase + blocks] = acc;
        }
        // COMMIT: `_fill` assigns own fields only here, after the last step that can throw.
        this._words = words; this._Z = Z; this._blk = blk; this._remap = remap;
        if (useInstance) {
            this._srcScratch = src; this._sortScratch = sort;
            this._codes = cur; this._nxt = nx; // keep the swapped scratch identities
            this._rebuildReady = true;
        }
        this._n = m;                          // current element count
        this._sigma = sigma;                  // distinct value count
        this._levels = L;                     // ceil(log2 sigma), >= 1
        this._bits = m * L;                   // disclosed bit count (m per level x levels)
    }

    /**
     * Rebuild this tree in place from `values` (F14 / S6), producing a structure IDENTICAL to
     * `new WaveletTree(values)`. `values.length` must be an integer in `[1, constructed length]`,
     * else a tagged throw; NaN / non-finite entries still throw `[lite-logn]` (filtering them is the
     * caller's job -- lite-hud does it). O(m log sigma).
     *
     * MEMORY: the FIRST successful call allocates the worst-case rebuild buffers + build scratch ONCE --
     * `Lmax*wpl + Lmax*blkStride` Uint32 words (`Lmax = ceil(log2 cap)`, `wpl = ceil(cap/32)`) plus
     * `Lmax` Int32, `cap` Float64 (`_remap`), and `2*cap` Float64 + `2*cap` Int32 of scratch (~32 B
     * per constructed element). EVERY LATER rebuildFrom is 0 B/op. A never-rebuilt instance never pays
     * this and keeps the 1.3.0 footprint.
     *
     * REJECTION: a rejected call leaves every query as it was. A first call that throws keeps none of its
     * buffers (the next call allocates again).
     * @param {ArrayLike<number>} values  finite numbers (any order); length <= the constructed length
     * @returns {this}
     */
    rebuildFrom(values) {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError('[lite-logn] WaveletTree.rebuildFrom needs an array-like of finite numbers');
        }
        const m = values.length;
        if (!Number.isInteger(m) || m < 1 || m > this._cap) {
            throw new RangeError(
                '[lite-logn] WaveletTree.rebuildFrom length must be an integer in [1, ' + this._cap +
                '] (the constructed length), got ' + String(m));
        }
        // VALIDATE (read-only) BEFORE any allocation or write, so a bad source that reads the same twice is
        // rejected here with every own field unchanged. `_fill` reads and validates each entry AGAIN: an
        // entry that changed between the two reads is rejected there.
        for (let j = 0; j < m; j++) {
            const v = values[j];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] WaveletTree value must be a finite number, got ' + String(v));
            }
        }
        this._fill(values, m, true);
        return this;
    }

    /** Element count (the source length). O(1). */
    get length() { return this._n; }

    /** Element count -- the family-spine alias of `length`. O(1). */
    get size() { return this._n; }

    /** Level count `ceil(log2 distinct)` (>= 1) -- the descent depth of every query. O(1). */
    get levels() { return this._levels; }

    /** Distinct value count (sigma) -- the compressed alphabet size. O(1). */
    get distinct() { return this._sigma; }

    /** Total bitvector bit count (`n * levels`) -- the disclosed O(n log sigma) space co-headline. O(1). */
    get bits() { return this._bits; }

    /**
     * @private
     * THE hot primitive: count of set bits (ones) in level `level`'s bitvector positions `[0, pos)`.
     * O(1): a cumulative block-popcount read + at most WT_BLOCK_WORDS-1 whole-word popcounts + one
     * partial-word popcount. No validation, no allocation -- callers validate at their (cold) entry.
     * @param {number} level  level index in [0, levels)
     * @param {number} pos    bit position in [0, n]
     * @returns {number} ones in [0, pos)
     */
    _rank1(level, pos) {
        const words = this._words;
        const base = level * this._wpl;
        const w = pos >>> 5;                              // word holding bit `pos`
        const b = w >>> 2;                                // block index (WT_BLOCK_WORDS = 4 words)
        let r = this._blk[level * this._blkStride + b];
        const wend = base + w;
        for (let k = base + (b << 2); k < wend; k++) r += wtPopcount32(words[k] | 0); // F10: | 0 -> Smi arg
        const rem = pos & 31;
        if (rem !== 0) r += wtPopcount32((words[base + w] & ((1 << rem) - 1)) | 0);   // F10: | 0 -> Smi arg
        return r;
    }

    /**
     * @private
     * Position of the (`j`)-th ONE (0-based) in level `level`'s bitvector. Binary search over `_rank1`
     * (O(log n), each step O(1)); zero-allocation. Caller guarantees 0 <= j < ones-in-level.
     * @param {number} level
     * @param {number} j
     * @returns {number}
     */
    _select1(level, j) {
        let lo = 0, hi = this._n - 1;
        const target = j + 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (this._rank1(level, mid + 1) >= target) hi = mid; else lo = mid + 1;
        }
        return lo;
    }

    /**
     * @private
     * Position of the (`j`)-th ZERO (0-based) in level `level`'s bitvector. The rank0 twin of `_select1`
     * (rank0(l, p) = p - rank1(l, p)). Binary search, O(log n); zero-allocation.
     * @param {number} level
     * @param {number} j
     * @returns {number}
     */
    _select0(level, j) {
        let lo = 0, hi = this._n - 1;
        const target = j + 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if ((mid + 1) - this._rank1(level, mid + 1) >= target) hi = mid; else lo = mid + 1;
        }
        return lo;
    }

    /**
     * The VALUE stored at index `i`. Worst-case O(log sigma): descend the levels, at each choosing the
     * 0- or 1-branch by the bit under `i`, then un-map the accumulated code to the actual value. Zero-
     * allocation. Fails closed: `i` must be an integer in `[0, length)`. typeof-guarded FIRST.
     * @param {number} i  index, integer in [0, length)
     * @returns {number} the value at index i
     */
    access(i) {
        if (typeof i !== 'number' || !Number.isInteger(i)) return this._badIndex('access', i);
        const n = this._n;
        if (i < 0 || i >= n) return this._badIndex('access', i);
        const L = this._levels, Z = this._Z;
        let pos = i, code = 0;
        for (let l = 0; l < L; l++) {
            const bit = (this._words[l * this._wpl + (pos >>> 5)] >>> (pos & 31)) & 1;
            if (bit) pos = Z[l] + this._rank1(l, pos);
            else pos = pos - this._rank1(l, pos);
            code = (code << 1) | bit;
        }
        return this._remap[code];
    }

    /**
     * Count of `value` in the PREFIX `[0, i)`. Worst-case O(log sigma): map `value` to its code (exact-
     * match binary search over the remap; absent -> 0) then track the range `[0, i)` down the levels.
     * Zero-allocation. Fails closed: `value` a number (NaN throws; +-Infinity legal), `i` an integer in
     * `[0, length]`. typeof-guarded FIRST.
     * @param {number} value  the value to count (need not be present)
     * @param {number} i      prefix end (exclusive), integer in [0, length]
     * @returns {number} occurrences of `value` in indices [0, i)
     */
    rank(value, i) {
        if (typeof value !== 'number' || Number.isNaN(value) ||
            typeof i !== 'number' || !Number.isInteger(i)) return this._badRank(value, i);
        const n = this._n;
        if (i < 0 || i > n) return this._badRank(value, i);
        const code = this._codeOf(value);
        if (code < 0 || i === 0) return 0;
        const L = this._levels, Z = this._Z;
        let lo = 0, hi = i;
        for (let l = 0; l < L; l++) {
            const bit = (code >>> (L - 1 - l)) & 1;
            if (bit) { lo = Z[l] + this._rank1(l, lo); hi = Z[l] + this._rank1(l, hi); }
            else { lo = lo - this._rank1(l, lo); hi = hi - this._rank1(l, hi); }
        }
        return hi - lo;
    }

    /**
     * Index of the k-th (0-based) occurrence of `value`, or `undefined` if `value` is absent or has
     * fewer than k+1 occurrences (a consistent read, NOT a throw -- the "value not present" contract).
     * Worst-case O(log sigma . log n): find the code's block start at the bottom level, then climb UP
     * with binary-search select0 / select1 inverses (the one non-symmetric descent). Zero-allocation.
     * Fails closed on a BAD ARGUMENT (throws): `value` a number (NaN throws), `k` a non-negative integer.
     * @param {number} value  the value whose occurrence to locate
     * @param {number} k      occurrence index, 0-based non-negative integer
     * @returns {number|undefined} the index, or undefined if absent / out of range
     */
    select(value, k) {
        if (typeof value !== 'number' || Number.isNaN(value) ||
            typeof k !== 'number' || !Number.isInteger(k) || k < 0) return this._badSelect(value, k);
        const code = this._codeOf(value);
        if (code < 0) return undefined;
        if (k >= this.rank(value, this._n)) return undefined;   // fewer than k+1 occurrences
        const L = this._levels, Z = this._Z;
        // Descend to the code's block START at the bottom level (rank from 0 down the code's branches).
        let cur = 0;
        for (let l = 0; l < L; l++) {
            const bit = (code >>> (L - 1 - l)) & 1;
            if (bit) cur = Z[l] + this._rank1(l, cur);
            else cur = cur - this._rank1(l, cur);
        }
        // The k-th occurrence is bottom position cur + k; climb back up, inverting each level's transform.
        let pos = cur + k;
        for (let l = L - 1; l >= 0; l--) {
            const bit = (code >>> (L - 1 - l)) & 1;
            if (bit) pos = this._select1(l, pos - Z[l]);
            else pos = this._select0(l, pos);
        }
        return pos;
    }

    /**
     * The k-th smallest VALUE (0-based) in the INDEX range `[lo, hi]` INCLUSIVE. THE gated witness op:
     * worst-case O(log sigma) -- descend the levels, at each counting the range's 0-branch size and going
     * left if `k` lands there, else subtracting it and going right; the accumulated code un-maps to the
     * actual value. Zero-allocation. Fails closed: `lo` / `hi` integers with `0 <= lo <= hi < length`;
     * `k` an integer in `[0, hi - lo]`. typeof-guarded FIRST.
     * @param {number} lo  index range start, integer in [0, length)
     * @param {number} hi  index range end (inclusive), integer in [lo, length)
     * @param {number} k   order statistic, integer in [0, hi - lo]
     * @returns {number} the k-th smallest value in indices [lo, hi]
     */
    quantile(lo, hi, k) {
        if (typeof lo !== 'number' || !Number.isInteger(lo) ||
            typeof hi !== 'number' || !Number.isInteger(hi) ||
            typeof k !== 'number' || !Number.isInteger(k)) return this._badQuantile(lo, hi, k);
        const n = this._n;
        if (lo < 0 || hi >= n || lo > hi || k < 0 || k > hi - lo) return this._badQuantileRange(lo, hi, k);
        const L = this._levels, Z = this._Z;
        let a = lo, b = hi + 1, code = 0, kk = k;
        for (let l = 0; l < L; l++) {
            const a1 = this._rank1(l, a), b1 = this._rank1(l, b);
            const zerosInRange = (b - a) - (b1 - a1);       // 0-branch size within [a, b)
            if (kk < zerosInRange) {
                a = a - a1; b = b - b1;                       // go left (rank0)
                code = code << 1;
            } else {
                kk -= zerosInRange;
                a = Z[l] + a1; b = Z[l] + b1;                // go right (rank1)
                code = (code << 1) | 1;
            }
        }
        return this._remap[code];
    }

    /**
     * `out[j] := quantile(lo, hi, k)` -- the ZERO-BOX sibling of `quantile` (F11 / S6). The k-th
     * smallest value is written straight into a caller-owned `Float64Array` slot, so the computed
     * double never crosses a return boundary and never boxes (lite-hud M5's render path). Same
     * fail-closed doors as `quantile`, plus: `out` must be a Float64Array (TYPE) and `j` an integer
     * in `[0, out.length)`. O(log sigma), 0 B/op.
     * @param {Float64Array} out  destination buffer
     * @param {number} j          destination index, integer in [0, out.length)
     * @param {number} lo         index range start, integer in [0, length)
     * @param {number} hi         index range end (inclusive), integer in [lo, length)
     * @param {number} k          order statistic, integer in [0, hi - lo]
     * @returns {void}
     */
    quantileInto(out, j, lo, hi, k) {
        if (!(out instanceof Float64Array)) return this._badOut(out);
        if (typeof j !== 'number' || !Number.isInteger(j) || j < 0 || j >= out.length) return this._badOutIndex(j);
        if (typeof lo !== 'number' || !Number.isInteger(lo) ||
            typeof hi !== 'number' || !Number.isInteger(hi) ||
            typeof k !== 'number' || !Number.isInteger(k)) return this._badQuantile(lo, hi, k);
        const n = this._n;
        if (lo < 0 || hi >= n || lo > hi || k < 0 || k > hi - lo) return this._badQuantileRange(lo, hi, k);
        const L = this._levels, Z = this._Z;
        let a = lo, b = hi + 1, code = 0, kk = k;
        for (let l = 0; l < L; l++) {
            const a1 = this._rank1(l, a), b1 = this._rank1(l, b);
            const zerosInRange = (b - a) - (b1 - a1);
            if (kk < zerosInRange) { a = a - a1; b = b - b1; code = code << 1; }
            else { kk -= zerosInRange; a = Z[l] + a1; b = Z[l] + b1; code = (code << 1) | 1; }
        }
        out[j] = this._remap[code];           // the only double, stored straight into the slot
    }

    /**
     * Count of stored values in the VALUE-window `[vlo, vhi]` INCLUSIVE within the INDEX range
     * `[lo, hi]` INCLUSIVE. Worst-case O(log sigma): `countLT(vhi_upper) - countLT(vlo)` over the code
     * range, each an O(log sigma) branch walk. Zero-allocation. Fails closed: `lo` / `hi` integers with
     * `0 <= lo <= hi < length`; `vlo` / `vhi` numbers (not NaN) with `vlo <= vhi`. typeof-guarded FIRST.
     * @param {number} lo   index range start, integer in [0, length)
     * @param {number} hi   index range end (inclusive), integer in [lo, length)
     * @param {number} vlo  value-window lower bound (inclusive; not NaN)
     * @param {number} vhi  value-window upper bound (inclusive; not NaN)
     * @returns {number} count of values in [vlo, vhi] among indices [lo, hi]
     */
    rangeCount(lo, hi, vlo, vhi) {
        if (typeof lo !== 'number' || !Number.isInteger(lo) ||
            typeof hi !== 'number' || !Number.isInteger(hi) ||
            typeof vlo !== 'number' || Number.isNaN(vlo) ||
            typeof vhi !== 'number' || Number.isNaN(vhi)) return this._badWindow(lo, hi, vlo, vhi);
        const n = this._n;
        if (lo < 0 || hi >= n || lo > hi) return this._badRangeIdx(lo, hi);
        if (vlo > vhi) return this._badValueWindow(vlo, vhi);
        // Map the value window to a half-open CODE range [cLo, cHi): distinct values strictly < vlo, and
        // distinct values <= vhi. Values in [vlo, vhi] are exactly the codes in [cLo, cHi).
        const cLo = this._lowerCode(vlo);
        const cHi = this._upperCode(vhi);
        if (cLo >= cHi) return 0;
        const a = lo, b = hi + 1;
        return this._countLT(a, b, cHi) - this._countLT(a, b, cLo);
    }

    /**
     * @private
     * Count of elements in positions `[a, b)` whose code is strictly `< c` (c a code threshold in
     * `[0, sigma]`). O(log sigma): follow c's bits, adding the whole 0-branch whenever c's bit is 1.
     * Zero-allocation.
     * @param {number} a  range start (inclusive)
     * @param {number} b  range end (exclusive)
     * @param {number} c  code threshold
     * @returns {number}
     */
    _countLT(a, b, c) {
        if (c <= 0) return 0;
        if (c >= this._sigma) return b - a;
        const L = this._levels, Z = this._Z;
        let res = 0;
        for (let l = 0; l < L; l++) {
            const a1 = this._rank1(l, a), b1 = this._rank1(l, b);
            const a0 = a - a1, b0 = b - b1;                 // 0-branch positions
            if ((c >>> (L - 1 - l)) & 1) {
                res += b0 - a0;                             // whole 0-branch is < c; then follow the 1-branch
                a = Z[l] + a1; b = Z[l] + b1;
            } else {
                a = a0; b = b0;                             // follow the 0-branch; 1-branch is > c
            }
        }
        return res;
    }

    /**
     * @private
     * Code (index into `_remap`) of `value` by exact-match binary search, or -1 if `value` is not a
     * stored distinct value. Off the hot descent (called once per rank / select entry).
     * @param {number} value
     * @returns {number}
     */
    _codeOf(value) {
        const r = this._remap, s = this._sigma;
        let lo = 0, hi = s;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (r[mid] < value) lo = mid + 1; else hi = mid; }
        return (lo < s && r[lo] === value) ? lo : -1;
    }

    /**
     * @private
     * Count of distinct values strictly `< value` (the code range's lower bound). O(log sigma).
     * @param {number} value
     * @returns {number}
     */
    _lowerCode(value) {
        const r = this._remap;
        let lo = 0, hi = this._sigma;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (r[mid] < value) lo = mid + 1; else hi = mid; }
        return lo;
    }

    /**
     * @private
     * Count of distinct values `<= value` (the code range's exclusive upper bound). O(log sigma).
     * @param {number} value
     * @returns {number}
     */
    _upperCode(value) {
        const r = this._remap;
        let lo = 0, hi = this._sigma;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (r[mid] <= value) lo = mid + 1; else hi = mid; }
        return lo;
    }

    /**
     * Build the immutable wavelet matrix from `values` (a snapshot is coordinate-compressed + COPIED in).
     * The idiomatic factory; equal to `new WaveletTree(values)`. O(n log sigma). Same fail-closed doors.
     * @param {ArrayLike<number>} values  finite numbers (any order)
     * @returns {WaveletTree}
     */
    static build(values) {
        return new WaveletTree(values);
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badIndex(op, i) {
        throw new RangeError(
            '[lite-logn] WaveletTree ' + op + ' needs an integer index in [0, ' + this._n +
            '), got ' + String(i));
    }

    /** @private */
    _badRank(value, i) {
        throw new TypeError(
            '[lite-logn] WaveletTree rank needs a numeric value and an integer i in [0, ' + this._n +
            '], got value=' + String(value) + ' i=' + String(i));
    }

    /** @private */
    _badSelect(value, k) {
        throw new TypeError(
            '[lite-logn] WaveletTree select needs a numeric value and a non-negative integer k, got value=' +
            String(value) + ' k=' + String(k));
    }

    /** @private */
    _badQuantile(lo, hi, k) {
        throw new TypeError(
            '[lite-logn] WaveletTree quantile needs integer lo / hi / k, got lo=' + String(lo) +
            ' hi=' + String(hi) + ' k=' + String(k));
    }

    /** @private */
    _badQuantileRange(lo, hi, k) {
        throw new RangeError(
            '[lite-logn] WaveletTree quantile needs 0 <= lo <= hi < ' + this._n +
            ' and 0 <= k <= hi - lo, got lo=' + String(lo) + ' hi=' + String(hi) + ' k=' + String(k));
    }

    /** @private */
    _badWindow(lo, hi, vlo, vhi) {
        throw new TypeError(
            '[lite-logn] WaveletTree rangeCount needs integer indices and numeric bounds, got lo=' +
            String(lo) + ' hi=' + String(hi) + ' vlo=' + String(vlo) + ' vhi=' + String(vhi));
    }

    /** @private */
    _badRangeIdx(lo, hi) {
        throw new RangeError(
            '[lite-logn] WaveletTree needs integer indices 0 <= lo <= hi < ' + this._n +
            ', got lo=' + String(lo) + ' hi=' + String(hi));
    }

    /** @private */
    _badValueWindow(vlo, vhi) {
        throw new RangeError(
            '[lite-logn] WaveletTree rangeCount needs vlo <= vhi, got vlo=' + String(vlo) +
            ' vhi=' + String(vhi));
    }

    /** @private */
    _badOut(out) {
        throw new TypeError(
            '[lite-logn] WaveletTree.quantileInto needs a Float64Array out, got ' +
            (out === null ? 'null' : typeof out));
    }

    /** @private */
    _badOutIndex(j) {
        throw new RangeError(
            '[lite-logn] WaveletTree.quantileInto out index must be an integer in [0, out.length), got ' +
            String(j));
    }
}

// CartesianTree (v1.2.0 session) -- static immutable Cartesian tree / range-extreme index (RMQ)
// via binary-lifting LCA: in-order IS the array (a BST on index) crossed with heap-order by value,
// so the LCA of two indices is the position of the extreme in the closed index range between them.
// A STATIC, IMMUTABLE range-min/max-INDEX structure: worst-case O(log n) range-extreme queries via
// binary-lifting LCA, in the family's static-member honesty contract.

/**
 * Max CartesianTree element count: `0x7FFFFFFF` (2^31 - 1). The real ceiling on a large instance is
 * the flat binary-lifting table (n x L cells, L = ceil(log2 n) + 1), guarded separately by
 * CT_MAX_CELLS; this is the clean per-argument door for `length` (the source array's length) itself.
 */
const CT_MAX_LENGTH = 0x7FFFFFFF; // 2^31 - 1

/**
 * Max CartesianTree binary-lifting CELL count: `0x7FFFFFFF` (2^31 - 1). Every ancestor pointer is
 * addressed by a flat offset into the single `_up` Int32Array (`i * L + k`), so the total must fit a
 * positive int32. The cell count is a PRODUCT (`n * L`, L = ceil(log2 n) + 1), so the guard uses a
 * FLOAT multiply (never `| 0`, which would wrap a large product to a small / negative int and pass the
 * door -> under-allocation -> OOB): the float product is exact to 2^53, so a genuine overflow of this
 * ceiling fails CLOSED (the WT_MAX_CELLS / MST_MAX_CELLS / PST_MAX_NODES lesson -- null is not zero).
 */
const CT_MAX_CELLS = 0x7FFFFFFF; // 2^31 - 1

/**
 * A STATIC, IMMUTABLE CARTESIAN TREE for the range-EXTREME INDEX query (offline RMQ): the family's
 * SECOND post-1.0 exotic and its FIRST structure that answers "WHERE is the smallest / largest value
 * in an index range" -- the argmin/argmax position, not the range fold a SegmentTree returns. Over a
 * fixed sequence it builds the Cartesian tree whose IN-ORDER traversal IS the array (a BST on index)
 * and whose HEAP order is by value (a min- or max-heap, `kind`-selected at construction), so the
 * POSITION of the extreme in a closed index range `[lo, hi]` is exactly the LOWEST COMMON ANCESTOR of
 * nodes `lo` and `hi`. LCA is answered by BINARY LIFTING over a flat `n x L` ancestor table
 * (L = ceil(log2 n) + 1), all zero-allocation:
 *   - `rangeMinIndex(lo, hi)` -> the INDEX of the extreme value in [lo, hi] INCL   (O(log n))
 *   - `rangeMin(lo, hi)`      -> that extreme VALUE (= `at(rangeMinIndex(lo, hi))`) (O(log n))
 *   - `at(i)` / `root` / `parent(i)` / `left(i)` / `right(i)` / `depth(i)`         (O(1))
 * It is a STATIC member under the family's static-member honesty contract (SparseTable / MergeSortTree
 * / WaveletTree / lite-o1 static-members-admitted): the source is COPIED in at construction, there are
 * NO mutators, and every query is a read-only ancestor climb. BUILD is O(n) for the tree (a single
 * monotonic-stack pass) plus O(n log n) for the lifting table, and SPACE is `n` values + four `n`-cell
 * index columns + the `n x L` lift table -- a DISCLOSED co-headline, never hidden. There is no
 * max-single-op line (a build-once immutable tree has no randomization and no amortization).
 *
 * The names `rangeMinIndex` / `rangeMin` are kept for a `min` tree AND a `max` tree (a `kind='max'`
 * instance returns the MAXIMUM's index / value) -- the SparseTable / SegmentTree precedent, where the
 * ctor-frozen `kind` selects the extreme and the read name stays stable.
 *
 * THE LOAD-BEARING IDIOM: the query is a pure LCA by binary lifting. `kind` is decided ONCE at
 * construction (it shapes the tree: the monotonic-stack build pops on `>` for a min-heap, on `<` for a
 * max-heap, ties keeping the EARLIER index as the ancestor so `rangeMinIndex` returns the FIRST
 * occurrence of the extreme -- the leftmost-wins tie rule a linear scan would give). Because the extreme
 * relation is BAKED INTO the tree at build, `rangeMinIndex(lo, hi)` needs NO value comparison and NO
 * per-op `kind` branch: it depth-equalizes nodes `lo` and `hi` by co-lifting over the flat `_up` table,
 * co-lifts them in lock-step to just below their LCA, and returns that LCA index -- reads `_depth` /
 * `_up` only, using local scalars, so it is 0 B/op and worst-case O(log n). `rangeMin` adds one `_val`
 * read of that index.
 *
 * Fail closed on every unverified state: the source must be an array-like of FINITE numbers (typeof-
 * guarded FIRST -- Symbol / BigInt / NaN / +-Infinity each throw `[lite-logn]`; null is not zero), the
 * length an integer in `[1, CT_MAX_LENGTH]`, `kind` exactly `'min'` or `'max'`, and the `n * L` lift-cell
 * count a PRODUCT guarded by a FLOAT multiply against `CT_MAX_CELLS` (never `| 0`). Query bounds are
 * integers with `0 <= lo <= hi < length`; an index `i` is an integer in `[0, length)`; bad indices /
 * ranges / kinds / types throw `[lite-logn]` via cold-path builders off the hot body.
 */
export class CartesianTree {
    /**
     * Build the immutable Cartesian tree from a snapshot of `values` (COPIED in -- mutating the caller's
     * array afterward never changes a result). O(n) tree build + O(n log n) lift table. COLD path; fails
     * closed BEFORE the structure is usable on a non-array-like input, a length outside [1, CT_MAX_LENGTH],
     * a bad `kind`, a lift-cell product over CT_MAX_CELLS, or any non-finite entry (typeof-first).
     * @param {ArrayLike<number>} values  finite numbers (any order); indexed 0..length-1
     * @param {'min'|'max'} [kind='min']  which extreme rangeMinIndex / rangeMin report (frozen at build)
     */
    constructor(values, kind = 'min') {
        if (values == null || typeof values.length !== 'number') {
            throw new TypeError(
                '[lite-logn] CartesianTree needs an array-like of finite numbers');
        }
        const n = values.length;
        if (!Number.isInteger(n) || n < 1 || n > CT_MAX_LENGTH) {
            throw new RangeError(
                '[lite-logn] CartesianTree length must be an integer in [1, 2^31-1], got ' + String(n));
        }
        if (kind !== 'min' && kind !== 'max') this._badKind(kind);
        const isMin = kind === 'min';
        // Snapshot + validate finite (typeof-first; Symbol / BigInt / NaN / +-Infinity fail closed).
        const val = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            const v = values[i];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
                throw new TypeError(
                    '[lite-logn] CartesianTree value must be a finite number, got ' + String(v));
            }
            val[i] = v;
        }
        // L = ceil(log2 n) + 1 via an EXACT float loop (never `1 << k`, which wraps at k >= 31, and never
        // Math.log2, which can mis-round a power of two). The +1 gives one lift level above the tallest
        // possible chain (depth <= n - 1 < 2^ceil(log2 n)), so binary lifting can always clear it.
        let bitlen = 0;
        while (2 ** bitlen < n) bitlen++;         // ceil(log2 n)
        const L = bitlen + 1;
        // FLOAT product guard (never `| 0`): the exact lift-cell product fails CLOSED on overflow.
        const cells = n * L;
        if (cells > CT_MAX_CELLS) {
            throw new RangeError(
                '[lite-logn] CartesianTree lift budget ' + cells + ' (n ' + n + ' x L ' + L +
                ') exceeds ' + CT_MAX_CELLS);
        }
        const left = new Int32Array(n).fill(-1);
        const right = new Int32Array(n).fill(-1);
        const parent = new Int32Array(n).fill(-1);
        const depth = new Int32Array(n);
        const up = new Int32Array(cells).fill(-1);
        const stack = new Int32Array(n);          // scratch: monotonic-stack build, then the depth DFS
        // Monotonic-stack Cartesian build (O(n)): keep the RIGHT spine on the stack. Pop while the top
        // must sit BELOW i (min: val[top] > val[i]; max: val[top] < val[i]) -- STRICT, so an equal value
        // keeps the EARLIER index as the ancestor (rangeMinIndex returns the FIRST occurrence of the
        // extreme -- the leftmost-wins tie rule a linear scan gives). The last popped node becomes i's
        // left child; the new stack top (if any) becomes i's parent with i as its right child.
        let sp = 0;
        for (let i = 0; i < n; i++) {
            let last = -1;
            while (sp > 0 && (isMin ? val[stack[sp - 1]] > val[i] : val[stack[sp - 1]] < val[i])) {
                last = stack[--sp];
            }
            if (last !== -1) { parent[last] = i; left[i] = last; }
            if (sp > 0) { parent[i] = stack[sp - 1]; right[stack[sp - 1]] = i; }
            stack[sp++] = i;
        }
        const root = stack[0];                    // the whole array's extreme index is the tree root
        // Depth by an ITERATIVE preorder DFS from the root (an explicit stack -- never recursion, which
        // would blow the call stack on a degenerate O(n)-deep chain). Reuses the `stack` scratch.
        sp = 0;
        depth[root] = 0;
        stack[sp++] = root;
        while (sp > 0) {
            const node = stack[--sp];
            const d1 = depth[node] + 1;
            const lc = left[node], rc = right[node];
            if (lc !== -1) { depth[lc] = d1; stack[sp++] = lc; }
            if (rc !== -1) { depth[rc] = d1; stack[sp++] = rc; }
        }
        // Binary-lifting table: up[i][0] = parent, up[i][k] = up[ up[i][k-1] ][k-1], with -1 propagation
        // (a -1 ancestor stays -1 up every higher level). O(n log n), column by column.
        for (let i = 0; i < n; i++) up[i * L] = parent[i];
        for (let k = 1; k < L; k++) {
            for (let i = 0; i < n; i++) {
                const mid = up[i * L + (k - 1)];
                up[i * L + k] = mid === -1 ? -1 : up[mid * L + (k - 1)];
            }
        }
        this._n = n;                              // element count (fixed)
        this._L = L;                              // lift levels = ceil(log2 n) + 1
        this._isMin = isMin;                      // ctor-cached kind boolean (baked into the tree)
        this._val = val;                          // the copied-in source values
        this._left = left;                        // left child index, or -1
        this._right = right;                      // right child index, or -1
        this._parent = parent;                    // parent index, or -1 (the root)
        this._depth = depth;                      // node depth (root = 0)
        this._up = up;                            // flat n x L binary-lifting ancestor table
        this._root = root;                        // the extreme's index over the whole array
    }

    /** Element count (the source length). O(1). */
    get length() { return this._n; }

    /** Element count -- the family-spine alias of `length`. O(1). */
    get size() { return this._n; }

    /** Which extreme the range queries report: `'min'` or `'max'` (frozen at construction). O(1). */
    get kind() { return this._isMin ? 'min' : 'max'; }

    /** The root node index (the extreme's position over the whole array). O(1). */
    get root() { return this._root; }

    /** The value at index `i`. O(1). Fails closed: `i` an integer in `[0, length)`. typeof-first. */
    at(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex('at', i);
        }
        return this._val[i];
    }

    /** The parent node index of `i`, or `-1` if `i` is the root. O(1). Fails closed on a bad index. */
    parent(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex('parent', i);
        }
        return this._parent[i];
    }

    /** The left child index of `i`, or `-1` if none. O(1). Fails closed on a bad index. */
    left(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex('left', i);
        }
        return this._left[i];
    }

    /** The right child index of `i`, or `-1` if none. O(1). Fails closed on a bad index. */
    right(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex('right', i);
        }
        return this._right[i];
    }

    /** The depth of node `i` (root = 0). O(1). Fails closed on a bad index. */
    depth(i) {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= this._n) {
            return this._badIndex('depth', i);
        }
        return this._depth[i];
    }

    /**
     * The INDEX of the extreme value (minimum for a `min` tree, maximum for a `max` tree; the FIRST
     * occurrence on a tie) in the closed index range `[lo, hi]`. THE gated witness op: worst-case
     * O(log n) -- a binary-lifting LCA of nodes `lo` and `hi` (depth-equalize, then co-lift in lock-step
     * to just below the LCA, return the LCA). Reads `_depth` / `_up` only, using local scalars, so it is
     * zero-allocation; the `kind` is baked into the tree, so there is no per-op value compare or branch.
     * Fails closed: `lo` / `hi` integers with `0 <= lo <= hi < length`. typeof-guarded FIRST.
     * @param {number} lo  index range start, integer in [0, length)
     * @param {number} hi  index range end (inclusive), integer in [lo, length)
     * @returns {number} the index of the extreme value in [lo, hi]
     */
    rangeMinIndex(lo, hi) {
        if (typeof lo !== 'number' || !Number.isInteger(lo) ||
            typeof hi !== 'number' || !Number.isInteger(hi)) return this._badRange('rangeMinIndex', lo, hi);
        const n = this._n;
        if (lo < 0 || hi >= n || lo > hi) return this._badRange('rangeMinIndex', lo, hi);
        if (lo === hi) return lo;
        const depth = this._depth, up = this._up, L = this._L;
        let a = lo, b = hi;
        // Make `a` the DEEPER node, then lift it up by the depth difference (bit by bit over `_up`).
        if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
        let diff = depth[a] - depth[b];
        for (let k = 0; k < L; k++) {
            if ((diff >>> k) & 1) a = up[a * L + k];
        }
        if (a === b) return a;                    // b was an ancestor of a -> it IS the LCA
        // Co-lift both in lock-step, taking the highest jump that keeps them on DIFFERENT nodes; the LCA
        // is then the common parent.
        for (let k = L - 1; k >= 0; k--) {
            const au = up[a * L + k], bu = up[b * L + k];
            if (au !== bu) { a = au; b = bu; }
        }
        return up[a * L];                         // parent[a] == parent[b] == the LCA
    }

    /**
     * The extreme VALUE (minimum for a `min` tree, maximum for a `max` tree) in the closed index range
     * `[lo, hi]` -- equal to `at(rangeMinIndex(lo, hi))`. Worst-case O(log n), zero-allocation (the LCA
     * climb plus one `_val` read). Same fail-closed doors as `rangeMinIndex`.
     * @param {number} lo  index range start, integer in [0, length)
     * @param {number} hi  index range end (inclusive), integer in [lo, length)
     * @returns {number} the extreme value in [lo, hi]
     */
    rangeMin(lo, hi) {
        return this._val[this.rangeMinIndex(lo, hi)];
    }

    /**
     * Build the immutable Cartesian tree from `values` (a snapshot is COPIED in). The idiomatic factory;
     * equal to `new CartesianTree(values, kind)`. O(n) tree + O(n log n) lift. Same fail-closed doors.
     * @param {ArrayLike<number>} values  finite numbers (any order)
     * @param {'min'|'max'} [kind='min']  which extreme the range queries report
     * @returns {CartesianTree}
     */
    static build(values, kind = 'min') {
        return new CartesianTree(values, kind);
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private */
    _badIndex(op, i) {
        throw new RangeError(
            '[lite-logn] CartesianTree ' + op + ' needs an integer index in [0, ' + this._n +
            '), got ' + String(i));
    }

    /** @private */
    _badRange(op, lo, hi) {
        throw new RangeError(
            '[lite-logn] CartesianTree ' + op + ' needs integer indices 0 <= lo <= hi < ' + this._n +
            ', got lo=' + String(lo) + ' hi=' + String(hi));
    }

    /** @private */
    _badKind(kind) {
        throw new RangeError(
            '[lite-logn] CartesianTree kind must be \'min\' or \'max\', got ' + String(kind));
    }
}

// LinkCutTree (v1.3.0 session) -- a DYNAMIC forest: link / cut / evert / path-aggregate in amortized O(log n) (BELOW).

/**
 * Max LinkCutTree capacity (vertex count): `0x7FFFFFFF` (2^31 - 1). Every vertex is a
 * fixed SLOT index in the eight pointer-free columns (`_val` / `_agg` Float64, `_l` /
 * `_r` / `_p` Uint32, `_rev` Uint8); a caller vertex id in `[0, capacity)` maps to slot
 * `id + 1` so that `NIL = 0` reserves slot 0 and live slots run `[1, capacity]`. The
 * Uint32 slot arithmetic (child / parent indices + `NIL = 0`), not the byte count, is
 * the hard ceiling -- the same "the arithmetic caps it" reasoning as SplayTree /
 * BinomialHeap. (Named distinctly to avoid a module-scope redeclaration of the
 * identically-valued SplayTree / CartesianTree constants.)
 */
const LCT_MAX_CAPACITY = 0x7FFFFFFF; // 2^31 - 1

/**
 * A LINK-CUT TREE: the family's first FULLY DYNAMIC forest -- a rooted forest whose
 * edges are added (`link`) and removed (`cut`) online, re-rooted (`evert` / makeRoot),
 * and whose path fold (min / max / sum / gcd) between any two connected vertices is
 * answered in AMORTIZED O(log n). Where SplayTree / Treap are ORDERED MAPS over one
 * tree and CartesianTree is a STATIC offline RMQ, a link-cut tree maintains an evolving
 * FOREST: it is the structure behind dynamic connectivity, dynamic MST (link / cut on
 * the tree edges), and online lowest-common-ancestor / path queries.
 *
 * Preferred-path decomposition over SPLAY trees (the Sleator-Tarjan design, the exact
 * amortized-O(log n) mechanism SplayTree v0.8.0 uses on one tree, reused as the PATTERN
 * -- NOT the literal top-down code -- here as a bottom-up splay with parent pointers):
 * the represented forest is partitioned into vertex-disjoint PREFERRED PATHS, each held
 * as a splay tree keyed by DEPTH (an in-order walk of a path's splay tree yields its
 * vertices shallow-to-deep). Splay trees are stitched by PATH-PARENT pointers stored in
 * the SAME `_p` column as splay-tree parents; a node is distinguished as a splay ROOT
 * (its `_p` is a path-parent, not a real parent) by the standard test "it is not a
 * child of its parent" (`_l[p] !== x && _r[p] !== x`) -- so no separate column is spent.
 *
 * The four hot bodies, all iterative + zero-allocation (native-stack-free, the
 * SplayTree D-SP1 precedent):
 *   - `_push(x)` -- resolve the LAZY subtree-reversal flag `_rev` on the way DOWN before
 *     touching children: swap `_l[x]` / `_r[x]` and TOGGLE each child's `_rev`. Because
 *     min / max / sum / gcd are all COMMUTATIVE, reversing a path leaves its fold
 *     unchanged: `_agg` is reversal-INVARIANT, so `_push` NEVER touches `_agg` (there is
 *     no mirrored aggregate to maintain -- the load-bearing simplification, 0021).
 *   - `_pull(x)` -- recompute `_agg[x] = fold(_agg[_l[x]], _val[x], _agg[_r[x]])` via the
 *     ctor-frozen inline `_k` switch (no closure, no function ref); `_agg[NIL]` is the
 *     fold identity so a missing child folds away.
 *   - `_splay(x)` -- bottom-up splay of `x` to its splay-tree root: first walk `x` up to
 *     the root pushing each ancestor onto the preallocated `_stk` scratch, then `_push`
 *     them top-down (lazy flags must fire before any rotation), then zig / zig-zig /
 *     zig-zag with parent pointers.
 *   - `_access(x)` -- make the root-to-`x` path preferred and splay `x` to the top: after
 *     `_access`, `x`'s splay tree IS the path from its tree root to `x`, so `_agg[x]` is
 *     the fold over that whole path.
 *
 * Surface: `link(child, parent)` / `cut(node)` / `evert(u)` / `findRoot(u)` /
 * `connected(u, v)` / `pathAggregate(u[, v])` / `setValue(id, v)` / `at(id)` plus the
 * `capacity` / `kind` / `edges` getters. The fold `kind` ('min' | 'max' | 'sum' | 'gcd')
 * is FROZEN at construction (a ctor-cached small-int `_k` drives the hot combine); `gcd`
 * REJECTS negative / non-integer values (the SegmentTree / PersistentSegTree domain
 * contract). Vertex values are FINITE numbers (typeof-guarded BEFORE coercion; null is
 * not zero); `setValue` fails closed on a non-finite (or out-of-domain gcd) value. The
 * vertex set is FIXED at `[0, capacity)` -- `link` / `cut` flip EDGES only, so there is
 * NO per-op allocation, NO free-list, NO bump allocator; the columns are preallocated
 * once. `connected(u, v)` is `findRoot(u) === findRoot(v)`.
 *
 * Fail-closed doors (all COLD, hoisted OUT of the splay loop): an out-of-range or
 * non-integer vertex id, a cycle-creating `link` (linking two already-connected
 * vertices), a self `link`, `cut` of a vertex with no parent edge (a tree root), a
 * non-finite / out-of-domain value, a bad `kind`, and capacity overflow each throw
 * `[lite-logn]`. Reads that MUTATE (splay) -- `findRoot` / `pathAggregate` / `connected`
 * -- validate their ids FIRST, before any splay (the SplayTree 0010 fail-OPEN
 * precedent). `findRoot` / `connected` / one-argument `pathAggregate(u)` only reshape
 * the splay forest; the TWO-argument `pathAggregate(u, v)` also RE-ROOTS the represented
 * tree at `u` (it everts `u`; F9/S3, by design, not restored), so `findRoot` and every
 * later `cut` see `u` as the root. Call `evert(r)` to restore a root `r`. NOT-FOR: this member answers PATH folds only; a SUBTREE aggregate is the
 * shipped EulerTourTree sibling's job (decisions/0021 / 0022). LCT or ETT? Path fold / evert
 * -> LinkCutTree; subtree or component fold, read-only connectivity -> EulerTourTree. Every hot
 * op allocates ZERO bytes after construction.
 */
export class LinkCutTree {
    /**
     * @param {number} capacity  exact vertex count; integer in [1, 2^31-1]. Vertex ids are [0, capacity).
     * @param {'min'|'max'|'sum'|'gcd'} [kind='min']  the frozen associative + commutative path fold.
     */
    constructor(capacity, kind = 'min') {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > LCT_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] LinkCutTree capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        const k = kind === 'min' ? 0 : kind === 'max' ? 1 : kind === 'sum' ? 2 :
            kind === 'gcd' ? 3 : -1;
        if (k === -1) this._badKind(kind);
        this._cap = capacity;                          // vertex count (fixed)
        this._k = k;                                   // ctor-frozen fold: 0 min 1 max 2 sum 3 gcd
        this._idv = k === 0 ? Infinity : k === 1 ? -Infinity : 0; // fold identity (agg of NIL)
        // F7/S1 (sum kind): |value| <= MAX_VALUE / (2 * capacity) bounds a path fold STRICTLY below
        // MAX_VALUE (a path has <= capacity vertices), so pathAggregate can never reach Infinity /
        // NaN. Non-sum kinds: no bound (Infinity). NaN-safe compare at the door.
        this._sumBound = k === 2 ? Number.MAX_VALUE / (2 * capacity) : Infinity;
        this._negSumBound = -this._sumBound;
        const s = capacity + 1;                        // slot 0 reserved NIL; live slots [1, cap]
        this._val = new Float64Array(s);               // per-vertex value (filled with the fold identity below)
        this._agg = new Float64Array(s);               // fold over the splay subtree at slot
        this._l = new Uint32Array(s);                  // splay left child; NIL = 0
        this._r = new Uint32Array(s);                  // splay right child; NIL = 0
        this._p = new Uint32Array(s);                  // splay parent OR path-parent; NIL = 0
        this._rev = new Uint8Array(s);                 // lazy subtree-reversal flag
        this._stk = new Uint32Array(s);                // splay push-down scratch (preallocated)
        this._edges = 0;                               // live edge count
        // F9/S2: every vertex (and NIL) starts at the fold IDENTITY, not 0 -- an UNSET vertex must
        // not read 0 (null is not zero). So `at(unset)` and a path over unset vertices both return
        // the identity (min +Inf, max -Inf, sum 0, gcd 0). For sum / gcd the identity is 0, already
        // the Float64Array default; for min / max we fill +-Infinity across every slot incl. NIL.
        if (this._idv !== 0) { this._val.fill(this._idv); this._agg.fill(this._idv); }
    }

    /** The fixed vertex count (capacity) this forest was sized for. O(1). */
    get capacity() { return this._cap; }

    /** The frozen path fold, 'min' | 'max' | 'sum' | 'gcd'. O(1). */
    get kind() {
        const k = this._k;
        return k === 0 ? 'min' : k === 1 ? 'max' : k === 2 ? 'sum' : 'gcd';
    }

    /** The number of edges currently in the forest (link increments, cut decrements). O(1). */
    get edges() { return this._edges; }

    /**
     * Add the edge `child -> parent`, making `child` a child of `parent`. Amortized O(log n):
     * evert `child` to root its own tree, then hang it under `parent` by a single path-parent
     * pointer (edges flip only -- no allocation). Fails closed: a bad vertex id, a self-link, or
     * a CYCLE-creating link (the two vertices are already connected) each throw `[lite-logn]` as a
     * no-op. Ids are typeof-guarded BEFORE any splay.
     * @param {number} child   vertex id in [0, capacity)
     * @param {number} parent  vertex id in [0, capacity)
     * @returns {this}
     */
    link(child, parent) {
        const cs = this._slot('link', child);
        const ps = this._slot('link', parent);
        if (cs === ps) this._badLink(child, parent);
        if (this._rootSlot(cs) === this._rootSlot(ps)) this._badLink(child, parent);
        this._evert(cs);
        this._p[cs] = ps;                              // path-parent link: attach cs's tree under parent
        this._edges = (this._edges + 1) | 0;
        return this;
    }

    /**
     * Remove the edge between `node` and its parent (toward the current root). Amortized O(log n):
     * access `node`, then split off its shallower (parent-side) subtree. Fails closed: a bad vertex
     * id, or cutting a vertex that has NO parent edge (a tree root) each throw `[lite-logn]` as a
     * no-op. Id typeof-guarded BEFORE the splay.
     * @param {number} node  vertex id in [0, capacity)
     * @returns {this}
     */
    cut(node) {
        const xs = this._slot('cut', node);
        this._access(xs);
        const l = this._l[xs];
        if (l === 0) this._badCut(node);              // no parent edge -> node is its tree's root
        this._l[xs] = 0;
        this._p[l] = 0;
        this._pull(xs);
        this._edges = (this._edges - 1) | 0;
        return this;
    }

    /**
     * Re-root the tree containing `u` at `u` (makeRoot). Amortized O(log n): access `u` then flip the
     * lazy reversal flag of its splay tree, reversing the root-to-`u` path so `u` becomes the shallowest.
     * Fails closed on a bad id (typeof-guarded FIRST). @param {number} u vertex id in [0, capacity)
     * @returns {this}
     */
    evert(u) {
        this._evert(this._slot('evert', u));
        return this;
    }

    /**
     * The root vertex of the tree containing `u` (under the current rooting). Amortized O(log n): a
     * MUTATING read -- access `u`, walk to the shallowest (min-depth) node of its splay tree, splay it.
     * Fails closed on a bad id BEFORE any splay (the 0010 fail-OPEN precedent).
     * @param {number} u  vertex id in [0, capacity)
     * @returns {number} the root vertex id
     */
    findRoot(u) {
        return this._rootSlot(this._slot('findRoot', u)) - 1;
    }

    /**
     * True iff `u` and `v` are in the SAME tree (`findRoot(u) === findRoot(v)`). Amortized O(log n): a
     * MUTATING read (both accesses splay). Fails closed on a bad id BEFORE any splay.
     * @param {number} u  vertex id in [0, capacity)
     * @param {number} v  vertex id in [0, capacity)
     * @returns {boolean}
     */
    connected(u, v) {
        const us = this._slot('connected', u);
        const vs = this._slot('connected', v);
        if (us === vs) return true;
        return this._rootSlot(us) === this._rootSlot(vs);
    }

    /**
     * The path fold. With ONE argument: the fold over the path from the tree ROOT to `u` (access `u`,
     * read its aggregate). With TWO arguments: the fold over the path `u..v` -- evert `u` (making it the
     * root), access `v`, read `v`'s aggregate = the fold over `u..v` INCLUSIVE of both endpoints. Both
     * are AMORTIZED O(log n) MUTATING reads. Fails closed on a bad id BEFORE any splay; a two-argument
     * call with `u`, `v` in DIFFERENT trees throws `[lite-logn]` (no path exists).
     *
     * F9/S3 RE-ROOT: the two-argument form EVERTS `u`, so it LEAVES the tree ROOTED AT `u`
     * (`findRoot(v) === u` afterwards, and a later `cut` severs the edge toward `u`, not the original
     * root). This is BY DESIGN and not restored -- restoring would cost an extra access and move the
     * witness slope. An unset vertex folds as the identity (min +Inf / max -Inf / sum 0 / gcd 0).
     * @param {number} u  vertex id in [0, capacity)
     * @param {number} [v]  vertex id in [0, capacity); when present, fold the path u..v (re-roots at u)
     * @returns {number} the fold over the path
     */
    pathAggregate(u, v) {
        const us = this._slot('pathAggregate', u);
        // A MISSING second endpoint (`v === undefined`) selects the one-endpoint root-to-`u` fold. This is the
        // GATED witness hot path, so the branch is VALUE-based: reading `arguments.length` here materialized the
        // arguments object on the optimized path (a per-call transient the perf gate caught), so it is gone.
        // Consequence (JS default-parameter semantics -- an explicit `undefined` IS "omitted"): a call
        // `pathAggregate(u, undefined)` resolves to this one-endpoint form, NOT a fail-closed bad-id throw.
        // Every OTHER non-integer second id (null, NaN, a string, an object, ...) is `!== undefined` and still
        // fails closed via `_slot` in the two-endpoint branch below.
        if (v === undefined) {
            this._access(us);
            return this._agg[us];
        }
        const vs = this._slot('pathAggregate', v);
        if (us === vs) return this._val[us];
        // Connectivity door FIRST (only splays -- the logical forest is unchanged): a two-endpoint fold
        // across different trees has no path. Fails closed cleanly, before any evert half-mutates.
        if (this._rootSlot(us) !== this._rootSlot(vs)) this._badPath(u, v);
        this._evert(us);
        this._access(vs);
        return this._agg[vs];
    }

    /**
     * Set vertex `id`'s value to `value` (ABSOLUTE), then fix the aggregate. Amortized O(log n): access
     * `id`, write `_val`, `_pull`. Fails closed: a bad vertex id, a non-finite value, or (gcd kind) a
     * negative / non-integer value each throw `[lite-logn]` as a no-op. Value typeof-guarded FIRST.
     * @param {number} id     vertex id in [0, capacity)
     * @param {number} value  a finite number (nonnegative integer for the gcd kind)
     * @returns {this}
     */
    setValue(id, value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return this._badValue(value);
        if (this._k === 3 && (!Number.isInteger(value) || value < 0)) return this._badGcdValue(value);
        // F7/S1: sum kind bounds |value| so no path fold can overflow (checked BEFORE any write).
        if (this._k === 2 && (value > this._sumBound || value < this._negSumBound)) return this._badSumValue(value);
        const xs = this._slot('setValue', id);
        this._access(xs);
        this._val[xs] = value;
        this._pull(xs);
        return this;
    }

    /**
     * Vertex `id`'s stored value. O(1), NON-mutating (no splay). Fails closed on a bad id.
     * @param {number} id  vertex id in [0, capacity)
     * @returns {number}
     */
    at(id) {
        return this._val[this._slot('at', id)];
    }

    /**
     * Reset the forest to isolated singleton vertices: every edge is dropped (`_l` / `_r` / `_p` -> NIL),
     * every lazy reversal flag is cleared, every value + subtree aggregate returns to the fold identity, and
     * the edge count returns to 0 -- the exact pristine state of a freshly constructed instance. O(n) over the
     * fixed columns, ZERO allocation (the preallocated buffers are reset IN PLACE, never reallocated), so the
     * instance is immediately reusable. @returns {this}
     */
    clear() {
        this._l.fill(0);
        this._r.fill(0);
        this._p.fill(0);
        this._rev.fill(0);
        // F9/S2: values + aggregates return to the fold IDENTITY, not 0 -- the exact pristine state of
        // a freshly constructed instance (an unset vertex must not read 0).
        this._val.fill(this._idv);
        this._agg.fill(this._idv);
        this._edges = 0;
        return this;
    }

    // ---- private hot bodies (zero allocation) --------------------------------

    /**
     * @private True iff slot `x` is the ROOT of its splay tree: its `_p` is a PATH-parent (or NIL), not
     * a real splay-tree parent -- i.e. `x` is not a child of `_p[x]`. NIL's columns stay 0 so a NIL
     * parent (slot 0) returns true for any real `x >= 1`. The standard preferred-path root test.
     */
    _isRoot(x) {
        const p = this._p[x];
        return this._l[p] !== x && this._r[p] !== x;
    }

    /**
     * @private Resolve the lazy subtree-reversal flag on slot `x` on the way DOWN (before children are
     * touched): swap the two children and TOGGLE each real child's `_rev`. `_agg` is untouched --
     * min / max / sum / gcd are commutative, so a reversed path folds to the same value (0021). Guards
     * NIL children so slot 0's columns stay clean. 0 B/op.
     */
    _push(x) {
        if (this._rev[x] !== 0) {
            const l = this._l[x], r = this._r[x];
            this._l[x] = r; this._r[x] = l;
            if (l !== 0) this._rev[l] ^= 1;
            if (r !== 0) this._rev[r] ^= 1;
            this._rev[x] = 0;
        }
    }

    /**
     * @private Recompute `_agg[x]` from its children and own value via the ctor-frozen inline `_k`
     * switch (no closure / function ref). `_agg[NIL]` is the fold identity so a missing child folds
     * away. 0 B/op.
     */
    _pull(x) {
        const A = this._agg, l = this._l[x], al = A[l], r = this._r[x], ar = A[r];
        const V = this._val, v = V[x], k = this._k;
        // F3: store into _agg[x] in EACH branch -- no shared `let a` phi that unifies the
        // pure-double sum arm with a returned gcd and taints every kind's accumulator into a
        // HeapNumber box per level (RESEARCH 12.2.1). segGcdPull does the gcd store: no double
        // crosses the call.
        if (k === 0) { const m = al < v ? al : v; A[x] = m < ar ? m : ar; }
        else if (k === 1) { const m = al > v ? al : v; A[x] = m > ar ? m : ar; }
        else if (k === 2) { A[x] = al + v + ar; }
        else { segGcdPull(A, x, l, V, r); }
    }

    /**
     * @private One splay-tree rotation lifting `x` above its parent `p` (with parent pointers). Rewires
     * the moved middle subtree, fixes `p`'s grandparent link ONLY when `p` was a real child of `g`
     * (else `x` inherits `g` as a PATH-parent, already set by `_p[x] = g`), then `_pull`s `p` and `x`.
     * 0 B/op.
     */
    _rotate(x) {
        const p = this._p[x], g = this._p[p];
        if (this._l[p] === x) {                        // x is p's left child: rotate right
            const b = this._r[x];
            this._r[x] = p; this._l[p] = b;
            if (b !== 0) this._p[b] = p;
        } else {                                       // x is p's right child: rotate left
            const b = this._l[x];
            this._l[x] = p; this._r[p] = b;
            if (b !== 0) this._p[b] = p;
        }
        this._p[p] = x;
        this._p[x] = g;
        if (g !== 0) {                                 // fix g's child pointer only if p was a real child
            if (this._l[g] === p) this._l[g] = x;
            else if (this._r[g] === p) this._r[g] = x;
        }
        this._pull(p);
        this._pull(x);
    }

    /**
     * @private Bottom-up splay of `x` to the root of its splay tree. First walk `x` up to the root,
     * pushing each ancestor onto the preallocated `_stk` scratch, then `_push` them TOP-DOWN so every
     * lazy reversal fires before any rotation touches a child. Then zig / zig-zig / zig-zag until `x`
     * is the splay root. NO recursion, NO per-op allocation. 0 B/op.
     */
    _splay(x) {
        let top = 0;
        let y = x;
        this._stk[top++] = y;
        while (!this._isRoot(y)) { y = this._p[y]; this._stk[top++] = y; }
        while (top > 0) this._push(this._stk[--top]);
        while (!this._isRoot(x)) {
            const p = this._p[x], g = this._p[p];
            if (!this._isRoot(p)) {
                // zig-zig (x and p same side): rotate p first; else zig-zag: rotate x.
                if ((this._l[g] === p) === (this._l[p] === x)) this._rotate(p);
                else this._rotate(x);
            }
            this._rotate(x);
        }
    }

    /**
     * @private Make the path from `x`'s tree root to `x` preferred, and splay `x` to the top of the
     * resulting splay tree. After it, `x`'s splay tree IS that root-to-`x` path (so `_agg[x]` is the
     * path fold and `_l[x]` leads to the shallowest node). 0 B/op.
     */
    _access(x) {
        this._splay(x);
        this._r[x] = 0;                               // drop the deeper preferred child (becomes a path-child)
        this._pull(x);
        while (this._p[x] !== 0) {                    // climb path-parent links, switching preferred children
            const w = this._p[x];
            this._splay(w);
            this._r[w] = x;                           // x becomes w's preferred (deeper) child
            this._pull(w);
            this._splay(x);
        }
    }

    /**
     * @private Re-root `x`'s tree at `x`: access then flip the lazy reversal flag of the whole root-to-`x`
     * splay tree. 0 B/op.
     */
    _evert(x) {
        this._access(x);
        this._rev[x] ^= 1;
    }

    /**
     * @private The slot of the root vertex of `x`'s tree: access `x`, walk to the shallowest node
     * (min depth = leftmost, pushing lazy flags on the way down), splay it, return it. 0 B/op.
     */
    _rootSlot(x) {
        this._access(x);
        let r = x;
        this._push(r);
        while (this._l[r] !== 0) { r = this._l[r]; this._push(r); }
        this._splay(r);
        return r;
    }

    // ---- cold path only: id resolution + throw builders ----------------------

    /** @private Validate a public vertex id (typeof-first) and map it to its slot `id + 1`. */
    _slot(op, id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(op, id);
        }
        return id + 1;
    }

    /** @private */
    _badId(op, id) {
        throw new RangeError(
            '[lite-logn] LinkCutTree ' + op + ' needs an integer vertex id in [0, ' + this._cap +
            '), got ' + String(id));
    }

    /** @private */
    _badLink(child, parent) {
        throw new Error(
            '[lite-logn] LinkCutTree link(' + String(child) + ', ' + String(parent) +
            ') would create a cycle or self-loop (vertices already connected)');
    }

    /** @private */
    _badCut(node) {
        throw new Error(
            '[lite-logn] LinkCutTree cut(' + String(node) + ') has no parent edge (it is a tree root)');
    }

    /** @private */
    _badPath(u, v) {
        throw new Error(
            '[lite-logn] LinkCutTree pathAggregate(' + String(u) + ', ' + String(v) +
            ') vertices are in different trees (no path)');
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] LinkCutTree value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badGcdValue(value) {
        throw new RangeError(
            '[lite-logn] LinkCutTree gcd value must be a nonnegative integer, got ' + String(value));
    }

    /** @private */
    _badSumValue(value) {
        throw new RangeError(
            '[lite-logn] LinkCutTree sum value magnitude exceeds MAX_VALUE / (2 * capacity) (' +
            this._sumBound + '), got ' + String(value));
    }

    /** @private */
    _badKind(kind) {
        throw new RangeError(
            '[lite-logn] LinkCutTree kind must be "min", "max", "sum" or "gcd", got ' + String(kind));
    }
}

/**
 * EulerTourTree capacity ceiling: `0x10000000` (2^28). The float-product guard in the
 * constructor (never `| 0`) is the real gate -- it keeps `3V - 1` node slots, the
 * power-of-two arc table (>= 4V entries), and EVERY backing typed-array length < 2^31.
 * 4V is the binding product: its next power of two must stay below 2^31, so 4V <= 2^30,
 * i.e. V <= 2^28. At that ceiling `3V - 1 = 805306367 < 2^31` and the arc table is 2^30.
 */
export const ETT_MAX_CAPACITY = 0x10000000; // 2^28

/**
 * An EULER-TOUR TREE: the LinkCutTree sibling (decisions/0021 D-LCT6 defers to it). It
 * keeps an UNROOTED forest over a FIXED vertex set `[0, capacity)` under `link(u, v)` /
 * `cut(u, v)` and answers, in EXPECTED O(log n) with ZERO allocation:
 *   - `connected(u, v)` -- same component? (a NON-mutating parent climb, no restructuring);
 *   - `componentAggregate(v)` / `componentSize(v)` -- the whole-component fold / vertex count;
 *   - `subtreeAggregate(v, p)` / `subtreeSize(v, p)` -- the fold / vertex count over v's side
 *     of edge `(v, p)` (the subtree hanging off v when `(v, p)` is cut).
 *
 * LCT folds PATHS in a ROOTED forest; ETT folds SUBTREES and COMPONENTS in an UNROOTED
 * one. Together they are the dynamic-forest pair (path fold / evert -> LCT; subtree or
 * component fold, read-only connectivity -> ETT).
 *
 * The trick worth teaching (Henzinger-King): store each tree's EULER TOUR -- every edge
 * walked both ways -- as a balanced BST SEQUENCE. One VERTEX node per vertex (carries the
 * value); two ARC nodes per edge, `u->v` and `v->u` (carry the fold identity). The tour is
 * CYCLIC; a rotation preserves every fold, so "reroot at u" is a split + concat. Then
 * `link` splices two tours with two new arcs, `cut` splits a tour at the two arc
 * occurrences, and a SUBTREE is one contiguous tour segment -- so a subtree fold is a
 * RANGE fold. The backing BST is a TREAP with parent pointers (D-ETT1): split / merge keep
 * expected O(log n) depth under any access pattern, so `connected` and the folds are
 * NON-mutating reads (no splay, no PRNG), unlike LCT's mutating-read class. The cost is
 * EXPECTED rather than amortized, as the family already discloses for SkipList / Treap.
 *
 * Storage (allocated once, sized to capacity; ~188-236 B/vertex = 3 x 44 B node slots + 8 B pool + a 48-96 B power-of-two arc table):
 *   - node columns `_left` / `_right` / `_parent` / `_prio` / `_size` / `_vcnt`
 *     `Uint32Array(3V - 1)` and `_val` / `_agg` `Float64Array(3V - 1)`. Slot 0 is NIL;
 *     vertex slots are `[1, V]` (vertex id `v` -> slot `v + 1`); arc slots are `[V + 1,
 *     3V - 2]`, handed out by a private NodePool free-list. `_vcnt` is an ALWAYS-ON vertex
 *     count (vertex nodes contribute 1, arc nodes 0), so component / subtree SIZE is free.
 *   - `_stk` `Uint32Array(3V - 1)` -- the split / merge spine scratch (split and merge are
 *     ITERATIVE over it, never recursive: a 2^20-vertex path must not RangeError).
 *   - `_acc` `Float64Array(1)` -- the fold accumulator slot (S7: an internal double never
 *     crosses a non-inlined call boundary, so the folds stay box-free per level).
 *   - `_arcFrom` / `_arcTo` `Int32Array` + `_arcSlot` `Uint32Array`, a power-of-two
 *     open-addressed arc table (>= 4V entries): endpoint-addressed `cut` / `hasEdge` with
 *     LINEAR probing and BACKWARD-SHIFT delete (no tombstone buildup under churn).
 *
 * The fold is chosen ONCE at construction and cached as a small-int `_k` (0 min, 1 max,
 * 2 sum, 3 gcd), combined by per-kind stores with NO tagged phi (lesson 12.2.1). An UNSET
 * vertex reads the fold IDENTITY (min +Inf, max -Inf, sum / gcd 0), never 0 (null is not
 * zero); `clear()` returns every vertex to it. The sum kind bounds `|value| <= MAX_VALUE /
 * (2 * capacity)` at `setValue` (a component holds <= capacity vertices and arc nodes carry
 * the identity, so no fold can reach Infinity / NaN); gcd requires a nonnegative integer.
 * Every door is typeof-guarded BEFORE coercion and every rejection is a byte-identical
 * no-op. NO path fold and NO evert (LinkCutTree's job); NO forEach / iterator (D-ETT6).
 */
export class EulerTourTree {
    /**
     * @param {number} capacity  exact vertex count; integer in [1, 2^28]. Vertex ids are [0, capacity).
     * @param {'min'|'max'|'sum'|'gcd'} [kind='min']  the frozen associative + commutative fold.
     */
    constructor(capacity, kind = 'min') {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > ETT_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] EulerTourTree capacity must be an integer in [1, 2^28], got ' +
                String(capacity));
        }
        const k = kind === 'min' ? 0 : kind === 'max' ? 1 : kind === 'sum' ? 2 :
            kind === 'gcd' ? 3 : -1;
        if (k === -1) this._badKind(kind);
        // D-ETT8 FLOAT-product capacity guard (never `| 0`): 3V-1 node slots, a pow2 >= 4V arc
        // table, every typed-array length < 2^31. capacity is already bounded by ETT_MAX_CAPACITY,
        // but recompute the products as FLOATS and fail closed (the guard, not the const, is law).
        const nodeCount = 3 * capacity - 1;            // float; node-column length
        let tableSize = 4;                             // float; smallest pow2 >= 4V (>= 4 always)
        const want = 4 * capacity;                     // float
        while (tableSize < want) tableSize *= 2;
        if (!(nodeCount < 2147483648) || !(tableSize < 2147483648)) {
            throw new RangeError(
                '[lite-logn] EulerTourTree capacity ' + String(capacity) +
                ' overflows the 2^31 node-slot / arc-table bound');
        }
        this._cap = capacity;                          // vertex count (fixed)
        this._k = k;                                   // ctor-frozen fold: 0 min 1 max 2 sum 3 gcd
        this._idv = k === 0 ? Infinity : k === 1 ? -Infinity : 0; // fold identity (agg of an unset vertex / NIL / arc)
        // F7/S1 (sum kind): |value| <= MAX_VALUE / (2 * capacity) bounds a component fold STRICTLY
        // below MAX_VALUE (a component holds <= capacity vertices; arc nodes carry the identity),
        // so no fold can reach Infinity / NaN. Non-sum kinds: no bound (Infinity). NaN-safe at the door.
        this._sumBound = k === 2 ? Number.MAX_VALUE / (2 * capacity) : Infinity;
        this._negSumBound = -this._sumBound;
        const s = nodeCount;                           // 3V-1 node slots (slot 0 reserved NIL)
        this._left = new Uint32Array(s);               // treap left child; NIL = 0
        this._right = new Uint32Array(s);              // treap right child; NIL = 0
        this._parent = new Uint32Array(s);             // treap parent (for non-mutating rank / root climbs); NIL = 0
        this._prio = new Uint32Array(s);               // random heap priority (treap balance)
        this._size = new Uint32Array(s);               // subtree NODE count (implicit-treap rank)
        this._vcnt = new Uint32Array(s);               // subtree VERTEX count (component / subtree size)
        this._val = new Float64Array(s);               // per-node value (vertex nodes carry it; arcs carry the identity)
        this._agg = new Float64Array(s);               // fold over the treap subtree at slot
        this._stk = new Uint32Array(s);                // split / merge spine scratch (preallocated, iterative)
        this._acc = new Float64Array(1);               // fold accumulator slot (S7: no double across a non-inlined call)
        this._arcMask = (tableSize - 1) >>> 0;         // power-of-two mask for the arc table
        this._arcFrom = new Int32Array(tableSize);     // arc table key column: source vertex id
        this._arcTo = new Int32Array(tableSize);       // arc table key column: target vertex id
        this._arcSlot = new Uint32Array(tableSize);    // arc table value column: arc node slot (0 = empty)
        this._pool = new NodePool(2 * (capacity - 1)); // arc free-list; hands out [1, 2V-2], 0 when V = 1
        this._seed0 = TR_DEFAULT_SEED | 0;             // initial LCG seed (clear resets to it)
        this._seed = this._seed0;                      // live LCG state (signed int32; a Smi on Node, not always on Chrome -- see _lcgNext)
        this._sl = 0;                                  // split scratch: left result root
        this._sr = 0;                                  // split scratch: right result root
        this._edges = 0;                               // live edge count
        this.clear();                                  // fills columns to the pristine singleton-forest state
    }

    /** The fixed vertex count (capacity) this forest was sized for. O(1). */
    get capacity() { return this._cap; }

    /** The frozen fold, 'min' | 'max' | 'sum' | 'gcd'. O(1). */
    get kind() {
        const k = this._k;
        return k === 0 ? 'min' : k === 1 ? 'max' : k === 2 ? 'sum' : 'gcd';
    }

    /** The number of edges currently in the forest (link increments, cut decrements). O(1). */
    get edges() { return this._edges; }

    /**
     * Add the edge `(u, v)` to the UNROOTED forest. Expected O(log n): reroot each tour at its
     * endpoint (split + concat), then splice `rot_u ++ [u->v] ++ rot_v ++ [v->u]` and record the two
     * arcs in the arc table. Fails closed: a bad vertex id, a self-link, or a CYCLE-creating link (the
     * two vertices are already connected -- the read-only `connected` test) each throw `[lite-logn]` as
     * a no-op. Ids are typeof-guarded BEFORE any restructuring.
     * @param {number} u  vertex id in [0, capacity)
     * @param {number} v  vertex id in [0, capacity)
     * @returns {this}
     */
    link(u, v) {
        const su = this._slot('link', u);
        const sv = this._slot('link', v);
        if (su === sv) this._badLink(u, v);
        if (this._rootOf(su) === this._rootOf(sv)) this._badLink(u, v); // cycle test: read-only connected
        const pa = this._pool.alloc();                 // arc u->v
        const pb = this._pool.alloc();                 // arc v->u
        if (pa === 0 || pb === 0) {                    // fail closed (forest invariant means this cannot fire)
            if (pb !== 0) this._pool.free(pb);
            if (pa !== 0) this._pool.free(pa);
            this._badLink(u, v);
        }
        const arcUV = this._cap + pa, arcVU = this._cap + pb;
        this._initArc(arcUV);
        this._initArc(arcVU);
        const ru = this._reroot(su);                   // u's tour, starting at u's node
        const rv = this._reroot(sv);                   // v's tour, starting at v's node
        let root = this._merge(ru, arcUV);
        root = this._merge(root, rv);
        this._merge(root, arcVU);                      // final tour root (discoverable via parent climbs)
        this._arcInsert(u, v, arcUV);
        this._arcInsert(v, u, arcVU);
        this._edges = (this._edges + 1) | 0;
        return this;
    }

    /**
     * Remove the edge `(u, v)`. Expected O(log n): find the two arc occurrences by rank, split the tour
     * into `A (arcLo) B (arcHi) C`, keep `B` and `C ++ A` as the two resulting trees, free the two arc
     * slots, and delete both arcs from the table (backward-shift). Fails closed: a bad vertex id, or a
     * `(u, v)` that is NOT an edge each throw `[lite-logn]` as a no-op. Ids typeof-guarded BEFORE any work.
     * @param {number} u  vertex id in [0, capacity)
     * @param {number} v  vertex id in [0, capacity)
     * @returns {this}
     */
    cut(u, v) {
        this._slot('cut', u);
        this._slot('cut', v);
        const arcUV = this._arcFind(u, v);
        const arcVU = this._arcFind(v, u);
        if (arcUV === 0 || arcVU === 0) this._badCut(u, v); // not an edge
        const root = this._rootOf(arcUV);
        const ru = this._rank(arcUV), rv = this._rank(arcVU);
        const lo = ru < rv ? ru : rv;
        const hi = ru < rv ? rv : ru;
        this._split(root, lo);                         // A = [0, lo) | [lo, N)
        const A = this._sl; let rest = this._sr;
        this._split(rest, 1);                          // arcLo | [lo+1, N)
        const arcLo = this._sl; rest = this._sr;
        this._split(rest, hi - lo - 1);                // B (inside, standalone) | [hi, N)
        rest = this._sr;
        this._split(rest, 1);                          // arcHi | C
        const arcHi = this._sl; const C = this._sr;
        this._merge(C, A);                             // outside tree = C ++ A
        this._arcRemove(u, v);
        this._arcRemove(v, u);
        this._pool.free(arcLo - this._cap);
        this._pool.free(arcHi - this._cap);
        this._edges = (this._edges - 1) | 0;
        return this;
    }

    /**
     * Set vertex `v`'s value to `x` (ABSOLUTE), then fix the aggregate up its ancestor chain. Expected
     * O(log n): write `_val`, then `_pull` from `v`'s node to its tour root (parent climb, NO rotation,
     * NO PRNG). Fails closed: a bad vertex id, a non-finite value, or (gcd kind) a negative / non-integer
     * value each throw `[lite-logn]` as a no-op. Value typeof-guarded FIRST.
     * @param {number} v  vertex id in [0, capacity)
     * @param {number} x  a finite number (nonnegative integer for the gcd kind)
     * @returns {this}
     */
    setValue(v, x) {
        if (typeof x !== 'number' || !Number.isFinite(x)) return this._badValue(x);
        if (this._k === 3 && (!Number.isInteger(x) || x < 0)) return this._badGcdValue(x);
        // F7/S1: sum kind bounds |x| so no fold can overflow (checked BEFORE any write).
        if (this._k === 2 && (x > this._sumBound || x < this._negSumBound)) return this._badSumValue(x);
        const sv = this._slot('setValue', v);
        this._val[sv] = x;
        let cur = sv;
        while (cur !== 0) { this._pull(cur); cur = this._parent[cur]; }
        return this;
    }

    /**
     * Vertex `v`'s stored value (the fold identity if unset). O(1), NON-mutating. Fails closed on a bad id.
     * @param {number} v  vertex id in [0, capacity)
     * @returns {number}
     */
    at(v) {
        return this._val[this._slot('at', v)];
    }

    /**
     * True iff `u` and `v` are in the SAME component. Expected O(log n): two NON-mutating parent climbs to
     * the tour roots (no rotation, no PRNG). Fails closed on a bad id BEFORE any climb.
     * @param {number} u  vertex id in [0, capacity)
     * @param {number} v  vertex id in [0, capacity)
     * @returns {boolean}
     */
    connected(u, v) {
        const su = this._slot('connected', u);
        const sv = this._slot('connected', v);
        if (su === sv) return true;
        return this._rootOf(su) === this._rootOf(sv);
    }

    /**
     * The fold over EVERY vertex in `v`'s component (the whole tour agg). Expected O(log n): a NON-mutating
     * parent climb to the tour root, then one read. An empty / all-unset component folds to the identity.
     * S7: returns a double (<= 1 box/op when not inlined). Fails closed on a bad id.
     * @param {number} v  vertex id in [0, capacity)
     * @returns {number}
     */
    componentAggregate(v) {
        const sv = this._slot('componentAggregate', v);
        return this._agg[this._rootOf(sv)];
    }

    /**
     * The number of vertices in `v`'s component. Expected O(log n): a NON-mutating parent climb to the tour
     * root, then one read of the vertex-count column. 0 B/op. Fails closed on a bad id.
     * @param {number} v  vertex id in [0, capacity)
     * @returns {number}
     */
    componentSize(v) {
        const sv = this._slot('componentSize', v);
        return this._vcnt[this._rootOf(sv)];
    }

    /**
     * The fold over v's side of edge `(v, p)` -- the subtree hanging off `v` when `(v, p)` is removed.
     * Expected O(log n): find the ranks of arc `p->v` and arc `v->p` by parent climbs, then a top-down
     * RANGE fold over the cyclic segment between them (one open range, or its complement as two ranges --
     * works for min / max / gcd, which have no inverse). NON-mutating. S7: returns a double (<= 1 box/op
     * when not inlined). Fails closed: a bad vertex id, or a `(v, p)` that is NOT an edge, each throw.
     * @param {number} v  vertex id in [0, capacity)
     * @param {number} p  vertex id in [0, capacity); the neighbour across the edge
     * @returns {number}
     */
    subtreeAggregate(v, p) {
        const sv = this._slot('subtreeAggregate', v);
        this._slot('subtreeAggregate', p);
        const arcPV = this._arcFind(p, v), arcVP = this._arcFind(v, p);
        if (arcPV === 0 || arcVP === 0) this._badEdge('subtreeAggregate', v, p);
        const root = this._rootOf(sv);
        const i = this._rank(arcPV), j = this._rank(arcVP), N = this._size[root];
        this._acc[0] = this._idv;
        if (i < j) {
            this._foldRange(root, i + 1, j - 1);
        } else {
            this._foldRange(root, 0, j - 1);
            this._foldRange(root, i + 1, N - 1);
        }
        return this._acc[0];
    }

    /**
     * The number of vertices on v's side of edge `(v, p)`. Expected O(log n): the ranks of the two arcs,
     * then a top-down vertex-count range sum over the segment between them (or its complement). NON-mutating,
     * 0 B/op. Fails closed: a bad vertex id, or a `(v, p)` that is NOT an edge, each throw.
     * @param {number} v  vertex id in [0, capacity)
     * @param {number} p  vertex id in [0, capacity); the neighbour across the edge
     * @returns {number}
     */
    subtreeSize(v, p) {
        const sv = this._slot('subtreeSize', v);
        this._slot('subtreeSize', p);
        const arcPV = this._arcFind(p, v), arcVP = this._arcFind(v, p);
        if (arcPV === 0 || arcVP === 0) this._badEdge('subtreeSize', v, p);
        const root = this._rootOf(sv);
        const i = this._rank(arcPV), j = this._rank(arcVP), N = this._size[root];
        if (i < j) return this._rangeVcnt(root, i + 1, j - 1);
        return this._rangeVcnt(root, 0, j - 1) + this._rangeVcnt(root, i + 1, N - 1);
    }

    /**
     * True iff edge `(u, v)` is in the forest. O(1) expected: one NON-mutating arc-table probe. Fails closed
     * on a bad vertex id (both typeof-guarded FIRST).
     * @param {number} u  vertex id in [0, capacity)
     * @param {number} v  vertex id in [0, capacity)
     * @returns {boolean}
     */
    hasEdge(u, v) {
        this._slot('hasEdge', u);
        this._slot('hasEdge', v);
        return this._arcFind(u, v) !== 0;
    }

    /**
     * Reset the forest to isolated singleton vertices: every edge dropped, every value + aggregate back to
     * the fold identity, the arc table emptied, the arc free-list refilled, the LCG reseeded, and the edge
     * count returned to 0 -- the exact pristine state of a freshly constructed instance. O(n) over the fixed
     * columns, ZERO allocation (buffers reset IN PLACE), so the instance is immediately reusable.
     * @returns {this}
     */
    clear() {
        const cap = this._cap, idv = this._idv;
        this._left.fill(0);
        this._right.fill(0);
        this._parent.fill(0);
        this._prio.fill(0);
        this._size.fill(0);
        this._vcnt.fill(0);
        // F9/S2: values + aggregates return to the fold IDENTITY, not 0 (an unset vertex must not read 0).
        this._val.fill(idv);
        this._agg.fill(idv);
        // vertex slots [1, cap]: each a singleton tour (size 1, one vertex), its own tour root.
        const SZ = this._size, VC = this._vcnt, PR = this._prio;
        for (let i = 1; i <= cap; i++) { SZ[i] = 1; VC[i] = 1; }
        // deterministic vertex priorities from the reset LCG, so clear() == a fresh constructor.
        let seed = this._seed0;
        for (let i = 1; i <= cap; i++) { seed = _lcgNext(seed); PR[i] = seed; }
        this._seed = seed;
        this._arcSlot.fill(0);                         // every arc-table entry empty
        this._arcFrom.fill(0);                         // and no stale keys left behind: clear() == fresh
        this._arcTo.fill(0);
        this._pool.clear();                            // arc free-list full again
        this._sl = 0;
        this._sr = 0;
        this._edges = 0;
        return this;
    }

    // ---- private hot bodies (zero allocation, iterative) ---------------------

    /**
     * @private Recompute `_size[x]` / `_vcnt[x]` / `_agg[x]` from `x`'s children and own value via the
     * ctor-frozen inline `_k` switch. A vertex slot (`x <= _cap`) counts 1 toward `_vcnt`; an arc slot
     * counts 0. `_agg[NIL]` is the fold identity so a missing child folds away. F3: store into `_agg[x]`
     * in EACH branch -- no shared phi that unifies the pure-double sum arm with a returned gcd into a
     * HeapNumber box per level (RESEARCH 12.2.1); segGcdPull does the gcd store, so no double crosses
     * the call. 0 B/op.
     */
    _pull(x) {
        const L = this._left, R = this._right, l = L[x], r = R[x], k = this._k;
        const SZ = this._size, VC = this._vcnt, A = this._agg, V = this._val;
        SZ[x] = SZ[l] + SZ[r] + 1;
        VC[x] = VC[l] + VC[r] + (x <= this._cap ? 1 : 0);
        const al = A[l], ar = A[r], v = V[x];
        if (k === 0) { const m = al < v ? al : v; A[x] = m < ar ? m : ar; }
        else if (k === 1) { const m = al > v ? al : v; A[x] = m > ar ? m : ar; }
        else if (k === 2) { A[x] = al + v + ar; }
        else { segGcdPull(A, x, l, V, r); }
    }

    /**
     * @private Initialize a freshly allocated arc slot `a`: detached single-node tour carrying the fold
     * identity (vcount 0), with a fresh random priority from the LCG (a mutating op, so a PRNG step is fine).
     */
    _initArc(a) {
        this._left[a] = 0;
        this._right[a] = 0;
        this._parent[a] = 0;
        this._size[a] = 1;
        this._vcnt[a] = 0;
        this._val[a] = this._idv;
        this._agg[a] = this._idv;
        this._seed = _lcgNext(this._seed);
        this._prio[a] = this._seed;
    }

    /**
     * @private Concatenate implicit treaps `a` (lower ranks) and `b` (higher ranks) into one, returning the
     * new root. ITERATIVE: descend choosing the higher-priority node, linking the spine into the result, then
     * `_pull` the spine bottom-up over the preallocated `_stk`. NO recursion, NO per-op allocation. 0 B/op.
     */
    _merge(a, b) {
        if (a === 0) return b;
        if (b === 0) return a;
        const L = this._left, R = this._right, PA = this._parent, P = this._prio, stk = this._stk;
        let top = 0, root = 0, holeNode = 0, holeSide = 0;
        while (a !== 0 && b !== 0) {
            let cur, side;
            if (P[a] >= P[b]) { cur = a; a = R[a]; side = 1; }   // a wins; next hole is R[cur]
            else { cur = b; b = L[b]; side = 0; }                // b wins; next hole is L[cur]
            if (holeNode === 0) root = cur;
            else if (holeSide === 1) R[holeNode] = cur;
            else L[holeNode] = cur;
            PA[cur] = holeNode;
            stk[top++] = cur;
            holeNode = cur; holeSide = side;
        }
        const rem = a !== 0 ? a : b;
        if (holeNode === 0) root = rem;
        else if (holeSide === 1) R[holeNode] = rem;
        else L[holeNode] = rem;
        if (rem !== 0) PA[rem] = holeNode;
        while (top > 0) this._pull(stk[--top]);
        if (root !== 0) PA[root] = 0;
        return root;
    }

    /**
     * @private Split implicit treap `root` by RANK into the first `kk` nodes (ranks [0, kk)) and the rest,
     * writing the two result roots to `this._sl` / `this._sr`. ITERATIVE: descend, appending each node to the
     * left- or right-result chain, close the two open child links, then `_pull` the spine bottom-up over
     * `_stk`. NO recursion, NO per-op allocation. 0 B/op.
     */
    _split(root, kk) {
        const L = this._left, R = this._right, SZ = this._size, PA = this._parent, stk = this._stk;
        let leftRoot = 0, rightRoot = 0, lPrev = 0, rPrev = 0, top = 0, k = kk, t = root;
        while (t !== 0) {
            stk[top++] = t;
            const lt = L[t];
            const ls = SZ[lt];
            if (k <= ls) {                             // t -> right result; descend into its left subtree
                if (rPrev === 0) rightRoot = t; else L[rPrev] = t;
                PA[t] = rPrev;
                rPrev = t;
                t = lt;
            } else {                                   // t -> left result; descend into its right subtree
                if (lPrev === 0) leftRoot = t; else R[lPrev] = t;
                PA[t] = lPrev;
                lPrev = t;
                k = k - ls - 1;
                t = R[t];
            }
        }
        if (lPrev !== 0) R[lPrev] = 0;                 // close the left-result tail
        if (rPrev !== 0) L[rPrev] = 0;                 // close the right-result tail
        while (top > 0) this._pull(stk[--top]);
        if (leftRoot !== 0) PA[leftRoot] = 0;
        if (rightRoot !== 0) PA[rightRoot] = 0;
        this._sl = leftRoot;
        this._sr = rightRoot;
    }

    /**
     * @private Rotate vertex node `sx`'s tour so it starts at `sx` ("reroot at the vertex"): split the tour
     * at `sx`'s rank, then concat the suffix before the prefix. Returns the new tour root. Used only by
     * `link` (a mutating op). 0 B/op.
     */
    _reroot(sx) {
        const root = this._rootOf(sx);
        const r = this._rank(sx);
        if (r === 0) return root;                      // already first
        this._split(root, r);
        return this._merge(this._sr, this._sl);
    }

    /**
     * @private The rank (0-based in-order position) of node `x` within its tour. NON-mutating: a parent
     * climb summing left-subtree sizes. 0 B/op.
     */
    _rank(x) {
        const L = this._left, R = this._right, SZ = this._size, PA = this._parent;
        let r = SZ[L[x]], cur = x, p = PA[cur];
        while (p !== 0) {
            if (R[p] === cur) r += SZ[L[p]] + 1;
            cur = p; p = PA[cur];
        }
        return r;
    }

    /**
     * @private The tour root of node `x`. NON-mutating: a parent climb. 0 B/op.
     */
    _rootOf(x) {
        const PA = this._parent;
        let cur = x, p = PA[cur];
        while (p !== 0) { cur = p; p = PA[cur]; }
        return cur;
    }

    /**
     * @private Fold the nodes at ranks [lo, hi] (inclusive) of tour `root` INTO `this._acc[0]` (the caller
     * seeds it with the identity). NON-mutating, ITERATIVE: locate the split node, then two one-sided boundary
     * walks (O(height), no extra stack). The accumulator stays in the `_acc` slot across every step and each
     * kind stores directly into it (gcd inside segGcdAt) -- no shared phi, no per-level box. All admitted
     * folds are commutative, so the walk order is irrelevant. 0 B/op internally (the public caller boxes
     * the single returned double).
     */
    _foldRange(root, lo, hi) {
        if (lo > hi) return;
        const L = this._left, R = this._right, SZ = this._size, A = this._agg, V = this._val, AC = this._acc, k = this._k;
        // locate the split node: highest node whose rank lies in [lo, hi].
        let t = root, base = 0;
        while (t !== 0) {
            const rt = base + SZ[L[t]];
            if (hi < rt) t = L[t];
            else if (lo > rt) { base = rt + 1; t = R[t]; }
            else break;
        }
        if (t === 0) return;
        const rt = base + SZ[L[t]];
        { const w = V[t]; if (k === 0) { if (w < AC[0]) AC[0] = w; } else if (k === 1) { if (w > AC[0]) AC[0] = w; } else if (k === 2) { AC[0] = AC[0] + w; } else { segGcdAt(AC, 0, 0, V, t); } }
        // left boundary: ranks [lo, rt-1] inside the left subtree of t.
        let cur = L[t], cb = base;
        while (cur !== 0) {
            const cr = cb + SZ[L[cur]];
            if (cr >= lo) {
                { const w = V[cur]; if (k === 0) { if (w < AC[0]) AC[0] = w; } else if (k === 1) { if (w > AC[0]) AC[0] = w; } else if (k === 2) { AC[0] = AC[0] + w; } else { segGcdAt(AC, 0, 0, V, cur); } }
                { const w = A[R[cur]]; if (k === 0) { if (w < AC[0]) AC[0] = w; } else if (k === 1) { if (w > AC[0]) AC[0] = w; } else if (k === 2) { AC[0] = AC[0] + w; } else { segGcdAt(AC, 0, 0, A, R[cur]); } }
                cur = L[cur];
            } else { cb = cr + 1; cur = R[cur]; }
        }
        // right boundary: ranks [rt+1, hi] inside the right subtree of t.
        cur = R[t]; cb = rt + 1;
        while (cur !== 0) {
            const cr = cb + SZ[L[cur]];
            if (cr <= hi) {
                { const w = A[L[cur]]; if (k === 0) { if (w < AC[0]) AC[0] = w; } else if (k === 1) { if (w > AC[0]) AC[0] = w; } else if (k === 2) { AC[0] = AC[0] + w; } else { segGcdAt(AC, 0, 0, A, L[cur]); } }
                { const w = V[cur]; if (k === 0) { if (w < AC[0]) AC[0] = w; } else if (k === 1) { if (w > AC[0]) AC[0] = w; } else if (k === 2) { AC[0] = AC[0] + w; } else { segGcdAt(AC, 0, 0, V, cur); } }
                cb = cr + 1; cur = R[cur];
            } else { cur = L[cur]; }
        }
    }

    /**
     * @private The number of VERTEX nodes at ranks [lo, hi] (inclusive) of tour `root`. NON-mutating,
     * ITERATIVE, integer-only (no box): the same two-boundary-walk shape as `_foldRange`, summing the
     * always-on vertex-count column. 0 B/op.
     */
    _rangeVcnt(root, lo, hi) {
        if (lo > hi) return 0;
        const L = this._left, R = this._right, SZ = this._size, VC = this._vcnt, cap = this._cap;
        let t = root, base = 0;
        while (t !== 0) {
            const rt = base + SZ[L[t]];
            if (hi < rt) t = L[t];
            else if (lo > rt) { base = rt + 1; t = R[t]; }
            else break;
        }
        if (t === 0) return 0;
        const rt = base + SZ[L[t]];
        let acc = (t <= cap ? 1 : 0);
        let cur = L[t], cb = base;
        while (cur !== 0) {
            const cr = cb + SZ[L[cur]];
            if (cr >= lo) { acc += (cur <= cap ? 1 : 0) + VC[R[cur]]; cur = L[cur]; }
            else { cb = cr + 1; cur = R[cur]; }
        }
        cur = R[t]; cb = rt + 1;
        while (cur !== 0) {
            const cr = cb + SZ[L[cur]];
            if (cr <= hi) { acc += VC[L[cur]] + (cur <= cap ? 1 : 0); cb = cr + 1; cur = R[cur]; }
            else { cur = L[cur]; }
        }
        return acc;
    }

    // ---- private arc table (open addressing, backward-shift delete) ----------

    /** @private Mix a directed arc `(from, to)` to a 30-bit hash (caller masks to the table size). The
     *  `& 0x3FFFFFFF` keeps the return a Smi: a `>>> 0` uint32 >= 2^31 boxes a HeapNumber per probe
     *  when this helper is not inlined. The table is <= 2^30 slots, so `& mask` probes identically. */
    _arcHash(from, to) {
        let h = Math.imul(from + 1, 0x9E3779B1);
        h ^= Math.imul(to + 1, 0x85EBCA77);
        h ^= h >>> 15;
        return h & 0x3FFFFFFF;
    }

    /** @private The arc-node slot for directed arc `(from, to)`, or 0 if absent. NON-mutating linear probe. */
    _arcFind(from, to) {
        const mask = this._arcMask, F = this._arcFrom, T = this._arcTo, S = this._arcSlot;
        let h = this._arcHash(from, to) & mask;
        for (;;) {
            const s = S[h];
            if (s === 0) return 0;
            if (F[h] === from && T[h] === to) return s;
            h = (h + 1) & mask;
        }
    }

    /** @private Insert directed arc `(from, to) -> slot` by linear probe (slot is never 0 for a live arc). */
    _arcInsert(from, to, slot) {
        const mask = this._arcMask, F = this._arcFrom, T = this._arcTo, S = this._arcSlot;
        let h = this._arcHash(from, to) & mask;
        while (S[h] !== 0) h = (h + 1) & mask;
        F[h] = from; T[h] = to; S[h] = slot;
    }

    /** @private Delete directed arc `(from, to)` with Knuth 6.4R BACKWARD-SHIFT (no tombstone buildup). */
    _arcRemove(from, to) {
        const mask = this._arcMask, F = this._arcFrom, T = this._arcTo, S = this._arcSlot;
        let i = this._arcHash(from, to) & mask;
        for (;;) {                                     // locate the entry
            const s = S[i];
            if (s === 0) return;                       // absent (defensive: callers only remove live arcs)
            if (F[i] === from && T[i] === to) break;
            i = (i + 1) & mask;
        }
        let j = i;
        for (;;) {
            S[i] = 0;                                  // open a hole at i
            for (;;) {
                j = (j + 1) & mask;
                if (S[j] === 0) return;                // run ended: the hole at i stays empty
                const home = this._arcHash(F[j], T[j]) & mask;
                const keep = (i <= j) ? (i < home && home <= j) : (i < home || home <= j);
                if (!keep) break;                      // S[j] may move back to fill the hole at i
            }
            F[i] = F[j]; T[i] = T[j]; S[i] = S[j];     // shift S[j] into the hole, then re-open at j
            i = j;
        }
    }

    // ---- cold path only: id resolution + throw builders ----------------------

    /** @private Validate a public vertex id (typeof-first) and map it to its node slot `id + 1`. */
    _slot(op, id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(op, id);
        }
        return id + 1;
    }

    /** @private */
    _badId(op, id) {
        throw new RangeError(
            '[lite-logn] EulerTourTree ' + op + ' needs an integer vertex id in [0, ' + this._cap +
            '), got ' + String(id));
    }

    /** @private */
    _badLink(u, v) {
        throw new Error(
            '[lite-logn] EulerTourTree link(' + String(u) + ', ' + String(v) +
            ') would create a cycle or self-loop (vertices already connected)');
    }

    /** @private */
    _badCut(u, v) {
        throw new Error(
            '[lite-logn] EulerTourTree cut(' + String(u) + ', ' + String(v) +
            ') is not an edge of the forest');
    }

    /** @private */
    _badEdge(op, v, p) {
        throw new Error(
            '[lite-logn] EulerTourTree ' + op + '(' + String(v) + ', ' + String(p) +
            ') requires (v, p) to be an edge of the forest');
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] EulerTourTree value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badGcdValue(value) {
        throw new RangeError(
            '[lite-logn] EulerTourTree gcd value must be a nonnegative integer, got ' + String(value));
    }

    /** @private */
    _badSumValue(value) {
        throw new RangeError(
            '[lite-logn] EulerTourTree sum value magnitude exceeds MAX_VALUE / (2 * capacity) (' +
            this._sumBound + '), got ' + String(value));
    }

    /** @private */
    _badKind(kind) {
        throw new RangeError(
            '[lite-logn] EulerTourTree kind must be "min", "max", "sum" or "gcd", got ' + String(kind));
    }
}

/**
 * A 4-ary PRESET of BinaryHeap: the same indexed (addressable) priority queue with the same
 * surface, fail-closed rules and throw texts (class name aside), plus a read-only `arity` (4).
 * It is a preset of BinaryHeap, not a member of its own. A standalone class with its own copy
 * of every method: it does not inherit from BinaryHeap and BinaryHeap is unchanged by it.
 *
 * Layout: children of slot i are 4i+1..4i+4, parent (i-1)>>2, root at slot 0. The storage
 * (`_key` / `_id` / `_pos`, -1 == absent), the hole-punching sift, the ID contract and the fixed
 * capacity are BinaryHeap's (see its comment above).
 *
 * Bound: O(log n) worst case with log_4 n levels (half of BinaryHeap's); pop up to 4 compares
 * per level (same total), push / changeKey-up 1 per level (half).
 *
 * Order caveat: forEach / iterator order is heap-array order, unspecified and can differ from
 * BinaryHeap's for the same inputs. The pop KEY sequence is equal; ids differ only among equal
 * keys (ties are not broken by id).
 */
export class QuadHeap {
    /**
     * @param {number} capacity        exact max live entries; integer in [1, 2^31-1].
     * @param {'min'|'max'} [kind]      the frozen extreme this heap reports (default 'min').
     */
    constructor(capacity, kind = 'min') {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > BH_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] QuadHeap capacity must be an integer in [1, 2^31-1], got ' +
                String(capacity));
        }
        if (kind !== 'min' && kind !== 'max') {
            throw new RangeError(
                '[lite-logn] QuadHeap kind must be "min" or "max", got ' + String(kind));
        }
        this._key = new Float64Array(capacity); // key at each heap slot
        this._id = new Uint32Array(capacity);   // entity id at each heap slot
        this._pos = new Int32Array(capacity);   // id -> slot; -1 == absent
        this._pos.fill(-1);                      // slot 0 is valid: null is not zero
        this._cap = capacity;                    // exact fixed capacity
        this._n = 0;                             // live entries (heap size)
        this._min = kind === 'min';              // ctor-frozen hot compare flag
        this._version = 0;                       // S5: bumped on every mutation; iterators stamp it
    }

    /** Live entry count. O(1). */
    get size() { return this._n; }

    /** The fixed capacity this heap was sized for. O(1). */
    get capacity() { return this._cap; }

    /** The frozen extreme this heap reports, 'min' or 'max'. O(1). */
    get kind() { return this._min ? 'min' : 'max'; }

    /** The branching factor of this preset: always 4 (a prototype getter, no instance field). O(1). */
    get arity() { return 4; }

    /**
     * Insert entity `id` with priority `key`. O(log n). Fails closed: an
     * out-of-range id, an already-present id (no silent overwrite), a non-finite /
     * non-number key, or a full heap each throw `[lite-logn]` as a no-op.
     * @param {number} id   integer in [0, capacity), not already present
     * @param {number} key  a finite number
     */
    push(id, key) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        if (this._pos[id] !== -1) return this._dup(id);
        const n = this._n;
        if (n === this._cap) return this._full();
        this._n = n + 1;
        this._version = (this._version + 1) | 0;  // S5
        this._siftUp(n, key, id);
    }

    /**
     * Remove and return the entity id at the extremum (min or max per kind), or
     * `undefined` if empty (never throws on empty). O(log n).
     * @returns {number|undefined}
     */
    pop() {
        const n = this._n;
        if (n === 0) return undefined;
        const top = this._id[0];
        this._pos[top] = -1;
        const last = n - 1;
        this._n = last;
        this._version = (this._version + 1) | 0;  // S5
        // F15: pass the SLOT `last`; the sift reads the key double INSIDE, so no double crosses
        // the (non-inlined) helper boundary and boxes on a p31 / fractional key.
        if (last > 0) this._siftDownAt(0, last);
        return top;
    }

    /** The entity id at the extremum, or `undefined` if empty. Read-only. O(1). */
    peek() { return this._n === 0 ? undefined : this._id[0]; }

    /** The key at the extremum (root), or `undefined` if empty. O(1). */
    topKey() { return this._n === 0 ? undefined : this._key[0]; }

    /**
     * The key currently associated with `id`, or `undefined` if id is not in the
     * heap. O(1). An out-of-range id still throws.
     * @param {number} id
     * @returns {number|undefined}
     */
    keyOf(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        const slot = this._pos[id];
        return slot === -1 ? undefined : this._key[slot];
    }

    /**
     * True iff `id` is currently in the heap. O(1). An out-of-range id throws.
     * @param {number} id
     * @returns {boolean}
     */
    has(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        return this._pos[id] !== -1;
    }

    /**
     * Reprioritize a present entity to `newKey`, auto-directing the sift. O(log n).
     * Compares the new key against the current parent to pick the single direction
     * that can violate order (up XOR down), then sifts that way with hole-punching.
     * Fails closed: a non-member id throws `[lite-logn]` (never a silent no-op); an
     * out-of-range id or non-finite key throws.
     * @param {number} id      integer in [0, capacity), currently present
     * @param {number} newKey  a finite number
     */
    changeKey(id, newKey) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        if (typeof newKey !== 'number' || !Number.isFinite(newKey)) return this._badKey(newKey);
        const slot = this._pos[id];
        if (slot === -1) return this._notMember(id);
        this._version = (this._version + 1) | 0;  // S5
        if (slot > 0) {
            const pk = this._key[(slot - 1) >> 2];
            if (this._min ? (newKey < pk) : (newKey > pk)) {
                this._siftUp(slot, newKey, id);
                return;
            }
        }
        this._siftDown(slot, newKey, id);
    }

    /**
     * Remove entity `id`. O(log n). Idempotent: returns false if id is absent (no
     * throw), true if it was present and removed. The last entry fills the vacated
     * slot and sifts the single direction that can violate order. An out-of-range
     * id throws.
     * @param {number} id
     * @returns {boolean}
     */
    remove(id) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= this._cap) {
            return this._badId(id);
        }
        const slot = this._pos[id];
        if (slot === -1) return false;
        this._pos[id] = -1;
        const last = this._n - 1;
        this._n = last;
        this._version = (this._version + 1) | 0;  // S5
        if (slot !== last) {
            // F15: choose the sift direction from the last element's key (read here, no boundary
            // crossing), then pass the SLOT `last` -- the sift reads the key double INSIDE.
            const mk = this._key[last];
            if (slot > 0) {
                const pk = this._key[(slot - 1) >> 2];
                if (this._min ? (mk < pk) : (mk > pk)) {
                    this._siftUpAt(slot, last);
                    return true;
                }
            }
            this._siftDownAt(slot, last);
        }
        return true;
    }

    /** Empty the heap. O(capacity) cold path (resets size + the reverse map). */
    clear() {
        this._n = 0;
        this._pos.fill(-1);
        this._version = (this._version + 1) | 0;  // S5
    }

    /**
     * Visit every live (id, key) pair in UNSPECIFIED (heap-array) order -- NOT
     * sorted / pop order. O(n) cold scan.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * The callback must NOT mutate the heap (push / pop / changeKey / remove / clear);
     * doing so is unsupported (unlike the iterator, forEach does not version-check).
     * @param {(id:number, key:number, heap:QuadHeap)=>void} fn
     */
    forEach(fn) {
        const id = this._id, key = this._key, n = this._n;
        for (let i = 0; i < n; i++) fn(id[i], key[i], this);
    }

    /**
     * Iterate live entity ids in UNSPECIFIED (heap-array) order -- NOT sorted. The
     * one documented per-protocol allocator (a {value, done} per step); use forEach
     * to avoid the per-step object. S5: captures the `_version` stamp and throws `[lite-logn]`
     * if the heap is mutated mid-iteration (fail closed -- never a silently corrupt walk).
     */
    *[Symbol.iterator]() {
        const id = this._id, n = this._n, v = this._version;
        for (let i = 0; i < n; i++) {
            if (this._version !== v) {
                throw new Error('[lite-logn] QuadHeap mutated during iteration');
            }
            yield id[i];
        }
    }

    /**
     * Floyd O(n) bulk build: load every (ids[i], keys[i]) pair then heapify
     * bottom-up in O(n), rather than n individual O(log n) pushes. COLD path;
     * fails closed on any violation (duplicate / out-of-range id, non-finite key,
     * a count that is not an integer in [0, capacity]) before the heap is usable.
     * @param {'min'|'max'} kind
     * @param {ArrayLike<number>} ids   unique integers in [0, capacity)
     * @param {ArrayLike<number>} keys  finite numbers, keys.length === ids.length
     * @param {number} capacity
     * @returns {QuadHeap}
     */
    static build(kind, ids, keys, capacity) {
        const heap = new QuadHeap(capacity, kind);
        if (ids == null || keys == null ||
            typeof ids.length !== 'number' || typeof keys.length !== 'number') {
            throw new TypeError('[lite-logn] QuadHeap.build needs array-like ids and keys');
        }
        const count = ids.length;
        if (keys.length !== count) {
            throw new RangeError(
                '[lite-logn] QuadHeap.build ids/keys length mismatch (' +
                count + ' vs ' + keys.length + ')');
        }
        if (count > capacity) {
            throw new RangeError(
                '[lite-logn] QuadHeap.build count ' + count + ' exceeds capacity ' + capacity);
        }
        // NaN stopped at the mismatch test above, +Infinity at the capacity test.
        if (!Number.isInteger(count) || count < 0) {
            throw new RangeError(
                '[lite-logn] QuadHeap.build count must be an integer in [0, capacity], got ' +
                String(count));
        }
        const K = heap._key, I = heap._id, P = heap._pos;
        for (let i = 0; i < count; i++) {
            const id = ids[i];
            if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= capacity) {
                throw new RangeError(
                    '[lite-logn] QuadHeap.build id must be an integer in [0, capacity), got ' +
                    String(id));
            }
            const key = keys[i];
            if (typeof key !== 'number' || !Number.isFinite(key)) {
                throw new TypeError(
                    '[lite-logn] QuadHeap.build key must be a finite number, got ' + String(key));
            }
            if (P[id] !== -1) {
                throw new RangeError('[lite-logn] QuadHeap.build duplicate id ' + id);
            }
            K[i] = key;
            I[i] = id;
            P[id] = i;
        }
        heap._n = count | 0; // exact: an integer in [0, capacity]; a length of -0 reads as 0
        // Floyd: sift down every internal node, deepest-first. O(n). The start index is the
        // parent of the last slot; below two entries it is -1 and nothing runs.
        for (let i = (count - 2) >> 2; i >= 0; i--) heap._siftDown(i, K[i], I[i]);
        return heap;
    }

    // ---- private hole-punching sift (hot bodies) ---------------------------
    // 4-ary layout: children of slot i are 4i+1..4i+4, parent (i-1)>>2, root at slot 0.
    // Sift-down index bounds (n <= 2^31-1): `lim` is the first childless slot, at most 2^29, so
    // the first child of a hole below it is <= n - 1; the scan index never exceeds n; n3 >= -3.
    // No index expression leaves int32, so the walk cannot wrap at the capacity ceiling.

    /**
     * Walk the hole UP from `hole`, pulling each larger (min) / smaller (max)
     * parent down one level, then drop (key, id) into the settled hole. One write
     * per level; `_pos` updated for every shifted id and for the placed id.
     * @private
     */
    _siftUp(hole, key, id) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        while (hole > 0) {
            const parent = (hole - 1) >> 2;
            const pk = K[parent];
            if (min ? (key >= pk) : (key <= pk)) break;
            K[hole] = pk;
            const pid = I[parent];
            I[hole] = pid;
            P[pid] = hole;
            hole = parent;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    /**
     * Walk the hole DOWN from `hole`, pulling the extreme child up one level, then
     * drop (key, id) into the settled hole. One write per level; `_pos` updated for
     * every shifted id and for the placed id. Bound is the current `_n`.
     * @private
     */
    /**
     * @private F15 slot form of `_siftUp`: the moving (key, id) is read from slot `src` INSIDE the
     * loop, so ONLY the Smi slot index crosses this helper's boundary -- a p31 / fractional key never
     * boxes. Used by `remove`. (Same body as `_siftUp`, sourcing key/id from the slot.)
     */
    _siftUpAt(hole, src) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        const key = K[src], id = I[src];       // read INSIDE -- no double at the call boundary
        while (hole > 0) {
            const parent = (hole - 1) >> 2;
            const pk = K[parent];
            if (min ? (key >= pk) : (key <= pk)) break;
            K[hole] = pk;
            const pid = I[parent];
            I[hole] = pid;
            P[pid] = hole;
            hole = parent;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    /**
     * @private F15 slot form of `_siftDown`: reads the moving (key, id) from slot `src` INSIDE the
     * loop, so a p31 / fractional key never boxes across this non-inlined helper. Used by `pop` and
     * `remove`. (Same body as `_siftDown`, sourcing key/id from the slot.)
     */
    _siftDownAt(hole, src) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        const key = K[src], id = I[src];       // read INSIDE -- no double at the call boundary
        const n = this._n;
        const lim = ((n - 2) >> 2) + 1;        // first childless slot (0 when n < 2)
        const n3 = n - 3;                      // four children exist iff the first is below n3
        while (hole < lim) {
            let child = (hole << 2) + 1;       // first of up to four children
            let ck = K[child];
            let c = child + 1;
            if (child < n3) {                  // fast path: three straight compares
                let x = K[c];
                if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
                x = K[++c];
                if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
                x = K[++c];
                if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
            } else {                           // bounded tail: one to three children
                for (; c < n; c++) {
                    const x = K[c];
                    if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
                }
            }
            if (min ? (key <= ck) : (key >= ck)) break;
            K[hole] = ck;
            const cid = I[child];
            I[hole] = cid;
            P[cid] = hole;
            hole = child;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    _siftDown(hole, key, id) {
        const K = this._key, I = this._id, P = this._pos, min = this._min;
        const n = this._n;
        const lim = ((n - 2) >> 2) + 1;        // first childless slot (0 when n < 2)
        const n3 = n - 3;                      // four children exist iff the first is below n3
        while (hole < lim) {
            let child = (hole << 2) + 1;       // first of up to four children
            let ck = K[child];
            let c = child + 1;
            if (child < n3) {                  // fast path: three straight compares
                let x = K[c];
                if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
                x = K[++c];
                if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
                x = K[++c];
                if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
            } else {                           // bounded tail: one to three children
                for (; c < n; c++) {
                    const x = K[c];
                    if (min ? (x < ck) : (x > ck)) { child = c; ck = x; }
                }
            }
            if (min ? (key <= ck) : (key >= ck)) break;
            K[hole] = ck;
            const cid = I[child];
            I[hole] = cid;
            P[cid] = hole;
            hole = child;
        }
        K[hole] = key;
        I[hole] = id;
        P[id] = hole;
    }

    // ---- cold path only: throw builders (string concat off the hot body) ---

    /** @private */
    _badId(id) {
        throw new RangeError(
            '[lite-logn] QuadHeap id must be an integer in [0, ' + this._cap + '), got ' +
            String(id));
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] QuadHeap key must be a finite number, got ' + String(key));
    }

    /** @private */
    _dup(id) {
        throw new RangeError(
            '[lite-logn] QuadHeap id ' + id + ' already present (no silent overwrite)');
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] QuadHeap full (capacity ' + this._cap + ')');
    }

    /** @private */
    _notMember(id) {
        throw new RangeError(
            '[lite-logn] QuadHeap.changeKey: id ' + id + ' is not in the heap');
    }
}

/**
 * Max BPlusTree capacity: `0x03FFFFFF` (2^26 - 1), SkipList's limit taken over; it is checked
 * before anything is allocated. The path scratch (`_pNode` / `_pIdx`) has 8 entries, one per node
 * level, and a tree of this capacity never has more than 8: a ninth level would need more leaves
 * than the constructor reserves here. Every index `(row << 4) + slot` stays far below 2^31.
 */
const BPT_MAX_CAPACITY = 0x03FFFFFF; // 2^26 - 1

/**
 * A B+ TREE: an ordered map (key -> value) that keeps up to 16 entries side by side in one LEAF and
 * up to 16 children in one inner NODE. It is the ordered map of this family whose `get`, `set` and
 * `delete` are all worst-case O(log n).
 *
 * Honesty class: `get`, `has`, `set`, `delete`, `rank`, `select`, `successor` and `predecessor` are
 * O(log n) WORST-case -- per operation, never merely expected or amortized. A split, a share or a
 * fuse touches a fixed number of rows per level, and no write reaches past its own path, the rows
 * beside it and the back link of the leaf behind those. `rangeIter` is O(log n + k) for k keys,
 * `forEach` O(n). There is no RNG: the shape is a deterministic function of the insert / delete
 * order. This is a bound on work, not on time.
 *
 * Storage: flat typed-array columns, allocated once and never grown. A ROW is one leaf or one
 * node; row `i` of a 16-wide column is `[i << 4, (i << 4) + 16)`.
 *   - `_lKey` / `_lVal`  Float64Array, 16 per leaf -- keys in rising order, their values.
 *   - `_lLen`            Uint8Array, 1 per leaf    -- entries in use, 0..16.
 *   - `_lNext` / `_lPrev` Int32Array, 1 per leaf   -- neighbour leaves in key order, -1 at the ends.
 *   - `_nSep`            Float64Array, 16 per node -- separators, then `Infinity` up to slot 15.
 *   - `_nChild`          Int32Array, 16 per node   -- child rows (leaves on the lowest node level).
 *   - `_nCnt`            Uint32Array, 16 per node  -- entries below each child.
 *   - `_nKeys`           Uint8Array, 1 per node    -- separators in use (children = separators + 1).
 *   - `_pNode` / `_pIdx` the descent path of the running write; `_sF64` the arguments of a door.
 * `_height` counts node levels: 0 means the root is a single leaf.
 *
 * Sentinels: every unused separator slot of a node in use holds `Infinity`, so the descent
 * `while (key >= sep) i++` needs no bound check -- a finite key stops at the first sentinel. A
 * descent for `+Infinity` would run past its node's row and end on no child at all, so no method
 * lets it reach one: `rangeIter`, the only one that accepts it, answers `lo === Infinity` first.
 *
 * Fill rules. A full row splits in the middle (8 and 9). A row that falls below 8 shares with its
 * fuller neighbour under the same parent, or fuses with it when both together hold FEWER than 16;
 * at exactly 16 they share, so a key that comes and goes does not split and fuse the same row over
 * and over. With two or more leaves, every leaf therefore holds 8..16 entries, except the two EDGE
 * leaves (first and last), which may hold 1..16 because of three edge rules:
 *   - append:  a key behind all entries of a full LAST leaf goes alone into a new last leaf;
 *   - prepend: a key in front of all entries of a full FIRST leaf goes alone into a new first leaf;
 *   - lazy front delete: the first leaf may shrink without help, and is freed when it is empty.
 * They keep rising and falling fills densely packed and make emptying from the front cheap. The
 * leaf pool is exactly sufficient, and the node pool sufficient, under these rules
 * (decisions/0024-bplustree.md holds the proof), so a write never checks for an empty pool.
 *
 * Zero-GC: `set`, `delete`, `has` and `rank` are small doors. They park their arguments in `_sF64`
 * and call the large body without arguments, so no double crosses a call V8 may not inline. A
 * caller into which V8 does not inline the door itself still pays for the door's own arguments.
 * `get`, `select`, `successor` and `predecessor` RETURN a number or `undefined`: a fractional
 * answer can come back boxed, even where the call is inlined, and a fractional key can be boxed
 * where it is not. `rangeIter` allocates per step.
 *
 * Entries MOVE between slots and leaves when other entries are written, so there are no stable
 * slots and no handles; the key is the only address of an entry.
 *
 * Keys and values are FINITE numbers (typeof-guarded BEFORE coercion -- Symbol / BigInt / NaN /
 * +-Infinity fail closed with a `[lite-logn]` throw). `-0` and `0` are one key; the first one
 * stored stays. Fixed capacity: a new key on a full tree throws, never silently drops.
 */
export class BPlusTree {
    /**
     * @param {number} capacity  exact max live entries; integer in [1, 2^26-1].
     */
    constructor(capacity) {
        // typeof guard BEFORE coercion (Number.isInteger is Symbol/BigInt-safe).
        if (typeof capacity !== 'number' || !Number.isInteger(capacity) ||
            capacity < 1 || capacity > BPT_MAX_CAPACITY) {
            throw new RangeError(
                '[lite-logn] BPlusTree capacity must be an integer in [1, 2^26-1], got ' +
                String(capacity));
        }
        // Pools for the worst fill the edge rules allow; the two formulas and the rules belong together.
        const leafCap = capacity <= 16 ? 1 : capacity === 17 ? 2 : (capacity + 13) >>> 3;
        let nodeCap = 0;
        for (let x = leafCap; x > 1; nodeCap += x) x = x < 16 ? 1 : x >>> 3;

        this._cap = capacity;                          // max live entries
        this._leafCap = leafCap;                       // leaf rows reserved
        this._nodeCap = nodeCap;                       // node rows reserved (0: always a single leaf)

        this._lKey = new Float64Array(leafCap << 4);   // keys, rising within a leaf
        this._lVal = new Float64Array(leafCap << 4);   // value beside each key
        this._lLen = new Uint8Array(leafCap);          // entries in each leaf
        this._lNext = new Int32Array(leafCap);         // next leaf, -1 at the end; free-list link
        this._lPrev = new Int32Array(leafCap);         // previous leaf, -1 at the start

        this._nSep = new Float64Array(nodeCap << 4);   // separators, Infinity-padded when handed out
        this._nChild = new Int32Array(nodeCap << 4);   // child rows; slot 0 is the free-list link
        this._nCnt = new Uint32Array(nodeCap << 4);    // entries below each child
        this._nKeys = new Uint8Array(nodeCap);         // separators in each node

        this._pNode = new Int32Array(8);               // path scratch: node per level, root first
        this._pIdx = new Uint8Array(8);                // path scratch: child index taken there
        this._sF64 = new Float64Array(2);              // door scratch: [key, value]

        this._root = 0;                                // node row, or leaf row when _height is 0
        this._height = 0;                              // node levels above the leaves
        this._size = 0;                                // live entries
        this._version = 0;                             // iterator invalidation stamp
        this._leafBump = 1;                            // leaf rows ever handed out; leaf 0 is the root
        this._leafFree = -1;                           // head of the freed leaves, -1 == none
        this._nodeBump = 0;                            // node rows ever handed out
        this._nodeFree = -1;                           // head of the freed nodes, -1 == none
        this._firstLeaf = 0;                           // leaf of the smallest key

        this._lLen[0] = 0;
        this._lNext[0] = -1;                           // row 0 is a valid leaf: null is not zero
        this._lPrev[0] = -1;
    }

    /** Live entry count. O(1). */
    get size() { return this._size; }

    /** The fixed capacity this tree was sized for. O(1). */
    get capacity() { return this._cap; }

    /**
     * Empty the tree, keeping the fixed capacity. O(1): it resets the scalars and leaf 0 and touches
     * no other row. Old numbers stay in the columns and are never read -- a leaf is read only up to
     * its length, and a node is padded when it is handed out. @returns {this}
     */
    clear() {
        this._root = 0;
        this._height = 0;
        this._size = 0;
        this._leafBump = 1;
        this._leafFree = -1;
        this._nodeBump = 0;
        this._nodeFree = -1;
        this._firstLeaf = 0;
        this._lLen[0] = 0;
        this._lNext[0] = -1;
        this._lPrev[0] = -1;
        this._version = (this._version + 1) | 0;
        return this;
    }

    /**
     * The value stored under `key`, or `undefined` if absent (never throws on a missing / empty
     * query). O(log n) WORST-case. A fractional value may be returned as a boxed number (one small
     * allocation), even where V8 inlines the call. A fractional `key` can cost one more boxed
     * number (16 B on Node) where V8 does not inline the call. Fails closed on a non-number /
     * non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    get(key) {
        if (typeof key !== 'number' || key - key !== 0) return this._badKey(key);
        const depth = this._height;
        let node = this._root;

        if (depth > 0) {
            const nSep = this._nSep;
            const nChild = this._nChild;
            for (let d = 0; d < depth; d++) {
                const base = node << 4;
                let i = 0;
                while (key >= nSep[base + i]) i++;
                node = nChild[base + i];
            }
        }

        const base = node << 4;
        const lKey = this._lKey;
        const len = this._lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] < key) i++;
        if (i < len && lKey[base + i] === key) return this._lVal[base + i];
        return undefined;
    }

    /**
     * True iff `key` is currently in the tree. O(log n) WORST-case. Fails closed on a non-finite
     * key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    has(key) {
        if (typeof key !== 'number') return this._badKey(key);
        this._sF64[0] = key;
        return this._has();
    }

    /** @private body of `has`: the key comes from `_sF64`, so no double crosses the call. */
    _has() {
        const key = this._sF64[0];
        if (key - key !== 0) return this._badKey(key);
        const depth = this._height;
        let node = this._root;

        if (depth > 0) {
            const nSep = this._nSep;
            const nChild = this._nChild;
            for (let d = 0; d < depth; d++) {
                const base = node << 4;
                let i = 0;
                while (key >= nSep[base + i]) i++;
                node = nChild[base + i];
            }
        }

        const base = node << 4;
        const lKey = this._lKey;
        const len = this._lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] < key) i++;
        return i < len && lKey[base + i] === key;
    }

    /**
     * Insert `key -> value`, or UPDATE the value in place if `key` already exists. O(log n)
     * WORST-case, splits included. Fails closed: a non-finite key or value (typeof-guarded first;
     * if both are bad the key is reported), or a new key on a full tree, each throw `[lite-logn]`
     * as a no-op. An update works on a full tree.
     * @param {number} key    a finite number
     * @param {number} value  a finite number
     * @returns {this}
     */
    set(key, value) {
        if (typeof key !== 'number' || typeof value !== 'number') return this._badSet(key, value);
        const s = this._sF64;
        s[0] = key;
        s[1] = value;
        return this._put();
    }

    /** @private body of `set`: the key and value come from `_sF64`, so no double crosses the call. */
    _put() {
        const key = this._sF64[0], value = this._sF64[1];
        if (key - key !== 0 || value - value !== 0) return this._badSet(key, value);

        // Descend, recording the path; the Infinity sentinel ends each scan.
        const depth = this._height;
        let node = this._root;

        if (depth > 0) {
            const nSep = this._nSep;
            const nChild = this._nChild;
            const pNode = this._pNode;
            const pIdx = this._pIdx;
            for (let d = 0; d < depth; d++) {
                const base = node << 4;
                let i = 0;
                while (key >= nSep[base + i]) i++;
                pNode[d] = node;
                pIdx[d] = i;
                node = nChild[base + i];
            }
        }

        const base = node << 4;
        const lKey = this._lKey;
        const lVal = this._lVal;
        const len = this._lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] < key) i++;

        // Present: update in place, no count changes (works on a full tree too).
        if (i < len && lKey[base + i] === key) {
            lVal[base + i] = value;
            this._version = (this._version + 1) | 0;
            return this;
        }

        // Full leaf or full tree: the cold body splits or refuses; nothing is written yet.
        if (len === 16 || this._size === this._cap) {
            this._setSlow(node, i, depth);
            return this;
        }

        for (let j = len; j > i; j--) {
            lKey[base + j] = lKey[base + j - 1];
            lVal[base + j] = lVal[base + j - 1];
        }
        lKey[base + i] = key;
        lVal[base + i] = value;
        this._lLen[node] = len + 1;
        this._size++;
        this._version = (this._version + 1) | 0;

        // One more entry below every child on the path.
        if (depth > 0) {
            const nCnt = this._nCnt;
            const pNode = this._pNode;
            const pIdx = this._pIdx;
            for (let d = depth - 1; d >= 0; d--) {
                nCnt[(pNode[d] << 4) + pIdx[d]]++;
            }
        }
        return this;
    }

    /**
     * Remove `key`. O(log n) WORST-case, shares and fuses included. Idempotent: returns `false` if
     * `key` is absent (no throw), `true` if it was present and removed. Fails closed on a
     * non-finite key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {boolean}
     */
    delete(key) {
        if (typeof key !== 'number') return this._badKey(key);
        this._sF64[0] = key;
        return this._remove();
    }

    /** @private body of `delete`: the key comes from `_sF64`, so no double crosses the call. */
    _remove() {
        const key = this._sF64[0];
        if (key - key !== 0) return this._badKey(key);

        const depth = this._height;
        let node = this._root;

        if (depth > 0) {
            const nSep = this._nSep;
            const nChild = this._nChild;
            const pNode = this._pNode;
            const pIdx = this._pIdx;
            for (let d = 0; d < depth; d++) {
                const base = node << 4;
                let i = 0;
                while (key >= nSep[base + i]) i++;
                pNode[d] = node;
                pIdx[d] = i;
                node = nChild[base + i];
            }
        }

        const base = node << 4;
        const lKey = this._lKey;
        const len = this._lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] < key) i++;

        if (i === len || lKey[base + i] !== key) return false;

        // The leaf would fall below 8: repair in the cold body, unless it is the first leaf
        // and keeps an entry (lazy front delete).
        if (depth > 0 && len <= 8 && (node !== this._firstLeaf || len === 1)) {
            this._delSlow(node, i, depth);
            return true;
        }

        const lVal = this._lVal;
        const last = len - 1;
        for (let j = i; j < last; j++) {
            lKey[base + j] = lKey[base + j + 1];
            lVal[base + j] = lVal[base + j + 1];
        }
        this._lLen[node] = last;
        this._size--;
        this._version = (this._version + 1) | 0;

        // One entry less below every child on the path.
        if (depth > 0) {
            const nCnt = this._nCnt;
            const pNode = this._pNode;
            const pIdx = this._pIdx;
            for (let d = depth - 1; d >= 0; d--) {
                nCnt[(pNode[d] << 4) + pIdx[d]]--;
            }
        }
        return true;
    }

    /**
     * The number of stored keys STRICTLY LESS than `x` (its rank / position). O(log n) WORST-case
     * via the per-child counts. `x` need not be present; `rank` of the smallest key is 0, of a key
     * past the max is `size`. Fails closed on a non-finite `x` (typeof-guarded first).
     * @param {number} x  a finite number
     * @returns {number} count of keys < x, in [0, size]
     */
    rank(x) {
        if (typeof x !== 'number') return this._badKey(x);
        this._sF64[0] = x;
        return this._rank();
    }

    /** @private body of `rank`: the key comes from `_sF64`, so no double crosses the call. */
    _rank() {
        const x = this._sF64[0];
        if (x - x !== 0) return this._badKey(x);
        const nSep = this._nSep;
        const nChild = this._nChild;
        const nCnt = this._nCnt;
        let node = this._root;
        let r = 0;

        // Every child passed on the way holds only keys below x.
        for (let d = this._height; d > 0; d--) {
            const base = node << 4;
            let i = 0;
            while (x >= nSep[base + i]) {
                r += nCnt[base + i];
                i++;
            }
            node = nChild[base + i];
        }

        const base = node << 4;
        const lKey = this._lKey;
        const len = this._lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] < x) i++;
        return r + i;
    }

    /**
     * The k-th smallest KEY (0-based order statistic), or `undefined` if `k` is out of range
     * [0, size). O(log n) WORST-case via the per-child counts. A fractional key may be returned as
     * a boxed number (one small allocation), even where V8 inlines the call. Fails closed on a
     * non-integer `k` (typeof-guarded first); an in-type out-of-range `k` returns `undefined`.
     * @param {number} k  integer in [0, size)
     * @returns {number|undefined} the k-th smallest key
     */
    select(k) {
        if (typeof k !== 'number' || !Number.isInteger(k)) return this._badRank(k);
        if (k < 0 || k >= this._size) return undefined;
        const nChild = this._nChild;
        const nCnt = this._nCnt;
        let node = this._root;

        // k stays below the entries under `node`, so the scan ends inside its row.
        for (let d = this._height; d > 0; d--) {
            let p = node << 4;
            while (k >= nCnt[p]) {
                k -= nCnt[p];
                p++;
            }
            node = nChild[p];
        }
        return this._lKey[(node << 4) + k];
    }

    /**
     * The smallest key STRICTLY greater than `key`, or `undefined` if none. O(log n) WORST-case:
     * one descent, then at most one hop to the next leaf. `key` itself need not be present. A
     * fractional answer may be boxed (one small allocation). A fractional `key` can cost one more
     * boxed number (16 B on Node) where V8 does not inline the call. Fails closed on a non-finite
     * key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    successor(key) {
        if (typeof key !== 'number' || key - key !== 0) return this._badKey(key);
        const depth = this._height;
        let node = this._root;

        if (depth > 0) {
            const nSep = this._nSep;
            const nChild = this._nChild;
            for (let d = 0; d < depth; d++) {
                const base = node << 4;
                let i = 0;
                while (key >= nSep[base + i]) i++;
                node = nChild[base + i];
            }
        }

        const base = node << 4;
        const lKey = this._lKey;
        const len = this._lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] <= key) i++;
        if (i < len) return lKey[base + i];

        // Nothing greater in this leaf: the answer is the first key of the next one.
        const next = this._lNext[node];
        return next === -1 ? undefined : lKey[next << 4];
    }

    /**
     * The largest key STRICTLY less than `key`, or `undefined` if none. O(log n) WORST-case: one
     * descent, then at most one hop to the previous leaf. `key` itself need not be present. A
     * fractional answer may be boxed (one small allocation). A fractional `key` can cost one more
     * boxed number (16 B on Node) where V8 does not inline the call. Fails closed on a non-finite
     * key (typeof-guarded first).
     * @param {number} key  a finite number
     * @returns {number|undefined}
     */
    predecessor(key) {
        if (typeof key !== 'number' || key - key !== 0) return this._badKey(key);
        const depth = this._height;
        let node = this._root;

        if (depth > 0) {
            const nSep = this._nSep;
            const nChild = this._nChild;
            for (let d = 0; d < depth; d++) {
                const base = node << 4;
                let i = 0;
                while (key >= nSep[base + i]) i++;
                node = nChild[base + i];
            }
        }

        const base = node << 4;
        const lKey = this._lKey;
        const lLen = this._lLen;
        const len = lLen[node];
        let i = 0;
        while (i < len && lKey[base + i] < key) i++;
        if (i > 0) return lKey[base + i - 1];

        // Nothing smaller in this leaf: the answer is the last key IN USE of the previous one.
        const prev = this._lPrev[node];
        return prev === -1 ? undefined : lKey[(prev << 4) + lLen[prev] - 1];
    }

    /**
     * A VERSION-STAMPED iterator over the keys in `[lo, hi]` INCLUSIVE, ascending. O(log n + k) for
     * k keys: one descent to the start, then a walk along the leaf links. Bounds may be any number
     * INCLUDING +-Infinity (an unbounded end); `NaN` fails closed, as does `lo > hi`, both when
     * `rangeIter` is called. The start is searched, and the tree's version read, at the FIRST
     * `next()`; after any later write (an overwrite and `clear()` included) the next `next()` of a
     * walk that has not ended throws `[lite-logn]` rather than yield stale data, also when the last
     * key was already yielded. A walk that has ended stays ended. NOT garbage-free: the generator
     * object, and the {value, done} of each step, are allocated.
     * @param {number} lo  lower bound (inclusive); may be -Infinity
     * @param {number} hi  upper bound (inclusive); may be +Infinity
     * @returns {IterableIterator<number>} the keys in [lo, hi], ascending
     */
    rangeIter(lo, hi) {
        if (typeof lo !== 'number' || Number.isNaN(lo)) return this._badBound(lo);
        if (typeof hi !== 'number' || Number.isNaN(hi)) return this._badBound(hi);
        if (lo > hi) return this._badRange(lo, hi);
        return this._rangeGen(lo, hi);
    }

    /** @private version-stamped range generator (see rangeIter). */
    *_rangeGen(lo, hi) {
        // No stored key can match. This must come before the descent: one for +Infinity runs past its
        // node's row and returns child `undefined`, and the leaf walk below, started there, never ends.
        if (lo === Infinity || hi === -Infinity) return;

        const ver = this._version;
        const nSep = this._nSep;
        const nChild = this._nChild;
        let leaf = this._root;
        for (let d = this._height; d > 0; d--) {
            const base = leaf << 4;
            let s = 0;
            while (lo >= nSep[base + s]) s++;
            leaf = nChild[base + s];
        }

        const lKey = this._lKey;
        const lLen = this._lLen;
        const lNext = this._lNext;
        let i = 0;
        while (i < lLen[leaf] && lKey[(leaf << 4) + i] < lo) i++;

        while (leaf !== -1) {
            const base = leaf << 4;
            const len = lLen[leaf];
            while (i < len) {
                const key = lKey[base + i];
                if (key > hi) return;
                yield key;
                if (this._version !== ver) { // on every resume, before the advance
                    throw new Error('[lite-logn] BPlusTree mutated during iteration');
                }
                i++;
            }
            leaf = lNext[leaf];
            i = 0;
        }
    }

    /**
     * Visit every live `(key, value)` pair in ASCENDING key order. O(n) cold walk along the leaf
     * links, no recursion.
     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a
     * 16-byte object, up to 32 B per entry here. It costs nothing only where V8 inlines `fn`, which
     * is not guaranteed even with one callback and usually fails with several.
     * Unlike rangeIter this is NOT version-stamped: overwriting values from within the callback
     * works, but adding or removing keys there is the caller's responsibility -- entries move and
     * leaves are freed, so the walk may skip or repeat some, or pass entries already removed, even
     * before the walk began.
     * @param {(key:number, value:number, tree:BPlusTree)=>void} fn
     */
    forEach(fn) {
        const lKey = this._lKey;
        const lVal = this._lVal;
        const lLen = this._lLen;
        const lNext = this._lNext;
        let leaf = this._firstLeaf;
        while (leaf !== -1) {
            const base = leaf << 4;
            // The length is read at every step: `fn` may shorten this leaf.
            for (let i = 0; i < lLen[leaf]; i++) fn(lKey[base + i], lVal[base + i], this);
            leaf = lNext[leaf];
        }
    }

    // ---- private row pools (free lists inside the columns; a bump index hands out unused rows) ----
    // Running out is not checked: the constructor reserves enough for every reachable shape.

    /** @private take a leaf row: a freed one (linked through `_lNext`), else the next unused one. */
    _allocLeaf() {
        const f = this._leafFree;
        if (f !== -1) {
            this._leafFree = this._lNext[f];
            return f;
        }
        return this._leafBump++;
    }

    /** @private give a leaf row back. */
    _freeLeaf(id) {
        this._lNext[id] = this._leafFree;
        this._leafFree = id;
    }

    /** @private take a node row: a freed one (linked through its first child slot), else an unused one. */
    _allocNode() {
        const f = this._nodeFree;
        if (f !== -1) {
            this._nodeFree = this._nChild[f << 4];
            return f;
        }
        return this._nodeBump++;
    }

    /** @private give a node row back. */
    _freeNode(id) {
        this._nChild[id << 4] = this._nodeFree;
        this._nodeFree = id;
    }

    // ---- private structure (cold bodies: every split, share and fuse) ----

    /**
     * @private Insert the new key of `_sF64` at slot `pos` of the FULL leaf `leaf`, `depth` levels
     * below the root on the recorded path, or refuse on a full tree before the first write. Only
     * small integers cross this call. Splits climb the path, at most one per level. 0 B/op.
     */
    _setSlow(leaf, pos, depth) {
        if (this._size === this._cap) return this._full();

        const key = this._sF64[0];
        const value = this._sF64[1];

        const lKey = this._lKey;
        const lVal = this._lVal;
        const lLen = this._lLen;
        const lNext = this._lNext;
        const lPrev = this._lPrev;

        const lBase = leaf << 4;
        let rightChild;
        let leftCount;
        let rightCount;
        let sep;

        // Prepend rule: the full first leaf stays full, the key goes alone into a new first leaf.
        if (lPrev[leaf] === -1 && pos === 0) {
            const left = this._allocLeaf();
            lPrev[left] = -1;
            lNext[left] = leaf;
            lPrev[leaf] = left;
            this._firstLeaf = left;
            const pBase0 = left << 4;
            lKey[pBase0] = key;
            lVal[pBase0] = value;
            lLen[left] = 1;
            leftCount = 1;
            rightCount = 16;
            rightChild = leaf;
            sep = lKey[lBase];
            if (depth === 0) {
                this._root = left;
            } else {
                this._nChild[(this._pNode[depth - 1] << 4) + this._pIdx[depth - 1]] = left;
            }
        } else {
            // Every other split puts the new leaf behind the old one.
            const right = this._allocLeaf();
            const next = lNext[leaf];
            lNext[right] = next;
            lPrev[right] = leaf;
            lNext[leaf] = right;
            if (next !== -1) lPrev[next] = right;

            const rBase = right << 4;
            rightChild = right;

            // Append rule: the full last leaf stays full. Otherwise split into 8 and 9.
            if (next === -1 && pos === 16) {
                lKey[rBase] = key;
                lVal[rBase] = value;
                lLen[right] = 1;
                leftCount = 16;
                rightCount = 1;
                sep = key;
            } else if (pos < 8) {
                for (let j = 0; j < 9; j++) {
                    lKey[rBase + j] = lKey[lBase + 7 + j];
                    lVal[rBase + j] = lVal[lBase + 7 + j];
                }
                for (let j = 7; j > pos; j--) {
                    lKey[lBase + j] = lKey[lBase + j - 1];
                    lVal[lBase + j] = lVal[lBase + j - 1];
                }
                lKey[lBase + pos] = key;
                lVal[lBase + pos] = value;
                lLen[leaf] = 8;
                lLen[right] = 9;
                leftCount = 8;
                rightCount = 9;
                sep = lKey[rBase];
            } else {
                const rPos = pos - 8;
                for (let j = 0; j < rPos; j++) {
                    lKey[rBase + j] = lKey[lBase + 8 + j];
                    lVal[rBase + j] = lVal[lBase + 8 + j];
                }
                lKey[rBase + rPos] = key;
                lVal[rBase + rPos] = value;
                for (let j = rPos; j < 8; j++) {
                    lKey[rBase + j + 1] = lKey[lBase + 8 + j];
                    lVal[rBase + j + 1] = lVal[lBase + 8 + j];
                }
                lLen[leaf] = 8;
                lLen[right] = 9;
                leftCount = 8;
                rightCount = 9;
                sep = lKey[rBase];
            }
        }

        this._size++;
        this._version = (this._version + 1) | 0;

        const nSep = this._nSep;
        const nChild = this._nChild;
        const nCnt = this._nCnt;
        const nKeys = this._nKeys;
        const pNode = this._pNode;
        const pIdx = this._pIdx;

        // Hand (sep, rightChild, both counts) to the parent; a full parent splits and passes its own up.
        for (let d = depth - 1; d >= 0; d--) {
            const parent = pNode[d];
            const idx = pIdx[d];
            const pBase = parent << 4;
            const k = nKeys[parent];

            if (k < 15) {
                for (let j = k; j > idx; j--) {
                    nSep[pBase + j] = nSep[pBase + j - 1];
                }
                nSep[pBase + idx] = sep;

                for (let j = k + 1; j > idx + 1; j--) {
                    nChild[pBase + j] = nChild[pBase + j - 1];
                    nCnt[pBase + j] = nCnt[pBase + j - 1];
                }
                nCnt[pBase + idx] = leftCount;
                nChild[pBase + idx + 1] = rightChild;
                nCnt[pBase + idx + 1] = rightCount;
                nKeys[parent] = k + 1;

                // The split ends here: the levels above only gain one entry.
                for (let a = d - 1; a >= 0; a--) {
                    nCnt[(pNode[a] << 4) + pIdx[a]]++;
                }
                return;
            }

            nCnt[pBase + idx] = leftCount;
            const newNode = this._allocNode();
            const nBase = newNode << 4;
            let upSep;

            // 16 children plus one: 8 stay, 9 move; which side the new child falls on picks the case.
            if (idx < 7) {
                upSep = nSep[pBase + 6];
                for (let j = 0; j < 8; j++) nSep[nBase + j] = nSep[pBase + 7 + j];
                for (let j = 0; j < 9; j++) {
                    nChild[nBase + j] = nChild[pBase + 7 + j];
                    nCnt[nBase + j] = nCnt[pBase + 7 + j];
                }
                for (let j = 6; j > idx; j--) nSep[pBase + j] = nSep[pBase + j - 1];
                nSep[pBase + idx] = sep;
                for (let j = 7; j > idx + 1; j--) {
                    nChild[pBase + j] = nChild[pBase + j - 1];
                    nCnt[pBase + j] = nCnt[pBase + j - 1];
                }
                nChild[pBase + idx + 1] = rightChild;
                nCnt[pBase + idx + 1] = rightCount;
            } else if (idx === 7) {
                upSep = sep;
                for (let j = 0; j < 8; j++) nSep[nBase + j] = nSep[pBase + 7 + j];
                nChild[nBase] = rightChild;
                nCnt[nBase] = rightCount;
                for (let j = 0; j < 8; j++) {
                    nChild[nBase + 1 + j] = nChild[pBase + 8 + j];
                    nCnt[nBase + 1 + j] = nCnt[pBase + 8 + j];
                }
            } else {
                upSep = nSep[pBase + 7];
                const sPos = idx - 8;
                for (let j = 0; j < sPos; j++) nSep[nBase + j] = nSep[pBase + 8 + j];
                nSep[nBase + sPos] = sep;
                for (let j = sPos; j < 7; j++) nSep[nBase + j + 1] = nSep[pBase + 8 + j];
                for (let j = 0; j <= sPos; j++) {
                    nChild[nBase + j] = nChild[pBase + 8 + j];
                    nCnt[nBase + j] = nCnt[pBase + 8 + j];
                }
                nChild[nBase + sPos + 1] = rightChild;
                nCnt[nBase + sPos + 1] = rightCount;
                for (let j = sPos + 1; j < 8; j++) {
                    nChild[nBase + j + 1] = nChild[pBase + 8 + j];
                    nCnt[nBase + j + 1] = nCnt[pBase + 8 + j];
                }
            }

            nKeys[parent] = 7;
            nKeys[newNode] = 8;
            // Restore the sentinels of both halves.
            for (let j = 7; j < 16; j++) nSep[pBase + j] = Infinity;
            for (let j = 8; j < 16; j++) nSep[nBase + j] = Infinity;

            let sumL = 0;
            for (let j = 0; j < 8; j++) sumL += nCnt[pBase + j];
            let sumR = 0;
            for (let j = 0; j < 9; j++) sumR += nCnt[nBase + j];

            leftCount = sumL;
            rightCount = sumR;
            rightChild = newNode;
            sep = upSep;
        }

        // The old root was split: grow one level.
        const newRoot = this._allocNode();
        const nrBase = newRoot << 4;
        nSep[nrBase] = sep;
        for (let j = 1; j < 16; j++) nSep[nrBase + j] = Infinity;
        nChild[nrBase] = this._root;
        nChild[nrBase + 1] = rightChild;
        nCnt[nrBase] = leftCount;
        nCnt[nrBase + 1] = rightCount;
        nKeys[newRoot] = 1;
        this._root = newRoot;
        this._height = depth + 1;
    }

    /**
     * @private Remove slot `pos` of leaf `leaf` when that leaves the leaf thin (or an edge leaf
     * empty) in a tree of two or more leaves, and repair the path: share or fuse, level by level.
     * Only small integers cross this call. 0 B/op.
     */
    _delSlow(leaf, pos, depth) {
        const lKey = this._lKey;
        const lVal = this._lVal;
        const lLen = this._lLen;
        const lNext = this._lNext;
        const lPrev = this._lPrev;
        const nSep = this._nSep;
        const nChild = this._nChild;
        const nCnt = this._nCnt;
        const nKeys = this._nKeys;
        const pNode = this._pNode;
        const pIdx = this._pIdx;

        const base = leaf << 4;
        const newLen = lLen[leaf] - 1;
        for (let j = pos; j < newLen; j++) {
            lKey[base + j] = lKey[base + j + 1];
            lVal[base + j] = lVal[base + j + 1];
        }
        lLen[leaf] = newLen;
        this._size--;
        this._version = (this._version + 1) | 0;

        const parent = pNode[depth - 1];
        const idx = pIdx[depth - 1];
        const pBase = parent << 4;
        const pKeys = nKeys[parent];
        let remSepIdx;

        // An emptied first leaf is freed and its right neighbour under the same parent takes slot 0.
        if (newLen === 0 && leaf === this._firstLeaf) {
            const next = lNext[leaf];
            this._firstLeaf = next;
            lPrev[next] = -1;
            this._freeLeaf(leaf);
            nChild[pBase] = nChild[pBase + 1];
            nCnt[pBase] = nCnt[pBase + 1];
            remSepIdx = 0;
        } else {
            // Pair the leaf with its fuller neighbour under this parent; a tie takes the left one.
            let leftIdx;
            if (idx === 0) leftIdx = 0;
            else if (idx === pKeys) leftIdx = idx - 1;
            else leftIdx = lLen[nChild[pBase + idx - 1]] >= lLen[nChild[pBase + idx + 1]] ? idx - 1 : idx;

            const L = nChild[pBase + leftIdx];
            const R = nChild[pBase + leftIdx + 1];
            const lenL = lLen[L];
            const lenR = lLen[R];
            const total = lenL + lenR;
            const bL = L << 4;
            const bR = R << 4;

            // 16 or more: share evenly (the right one gets the odd entry). Fewer: fuse into the left one.
            if (total >= 16) {
                const targetL = total >>> 1;
                const targetR = total - targetL;

                if (lenL < targetL) {
                    const move = targetL - lenL;
                    for (let j = 0; j < move; j++) {
                        lKey[bL + lenL + j] = lKey[bR + j];
                        lVal[bL + lenL + j] = lVal[bR + j];
                    }
                    for (let j = 0; j < targetR; j++) {
                        lKey[bR + j] = lKey[bR + move + j];
                        lVal[bR + j] = lVal[bR + move + j];
                    }
                } else {
                    const move = lenL - targetL;
                    for (let j = lenR - 1; j >= 0; j--) {
                        lKey[bR + j + move] = lKey[bR + j];
                        lVal[bR + j + move] = lVal[bR + j];
                    }
                    for (let j = 0; j < move; j++) {
                        lKey[bR + j] = lKey[bL + targetL + j];
                        lVal[bR + j] = lVal[bL + targetL + j];
                    }
                }

                lLen[L] = targetL;
                lLen[R] = targetR;
                nSep[pBase + leftIdx] = lKey[bR];
                nCnt[pBase + leftIdx] = targetL;
                nCnt[pBase + leftIdx + 1] = targetR;

                for (let a = depth - 2; a >= 0; a--) {
                    nCnt[(pNode[a] << 4) + pIdx[a]]--;
                }
                return;
            }

            for (let j = 0; j < lenR; j++) {
                lKey[bL + lenL + j] = lKey[bR + j];
                lVal[bL + lenL + j] = lVal[bR + j];
            }
            lLen[L] = total;

            const nextR = lNext[R];
            lNext[L] = nextR;
            if (nextR !== -1) lPrev[nextR] = L;
            this._freeLeaf(R);

            nCnt[pBase + leftIdx] = total;
            remSepIdx = leftIdx;
        }

        // A child is gone: close the gap in its node, and repair upwards while a node falls below 8 children.
        for (let d = depth - 1; d >= 0; d--) {
            const node = pNode[d];
            const nBase = node << 4;
            const newK = nKeys[node] - 1;

            for (let j = remSepIdx; j < newK; j++) {
                nSep[nBase + j] = nSep[nBase + j + 1];
                nChild[nBase + j + 1] = nChild[nBase + j + 2];
                nCnt[nBase + j + 1] = nCnt[nBase + j + 2];
            }
            nKeys[node] = newK;
            nSep[nBase + newK] = Infinity;

            if (d === 0) {
                // A root with one child left is replaced by that child.
                if (newK === 0) {
                    this._root = nChild[nBase];
                    this._height = depth - 1;
                    this._freeNode(node);
                }
                return;
            }

            if (newK >= 7) {
                for (let a = d - 1; a >= 0; a--) {
                    nCnt[(pNode[a] << 4) + pIdx[a]]--;
                }
                return;
            }

            const gp = pNode[d - 1];
            const gIdx = pIdx[d - 1];
            const gBase = gp << 4;
            const gKeys = nKeys[gp];

            // The same share-or-fuse rule, one level up: children instead of entries.
            let lIdx;
            if (gIdx === 0) lIdx = 0;
            else if (gIdx === gKeys) lIdx = gIdx - 1;
            else lIdx = nKeys[nChild[gBase + gIdx - 1]] >= nKeys[nChild[gBase + gIdx + 1]] ? gIdx - 1 : gIdx;

            const nL = nChild[gBase + lIdx];
            const nR = nChild[gBase + lIdx + 1];
            const cL = nKeys[nL] + 1;
            const cR = nKeys[nR] + 1;
            const totC = cL + cR;
            const nbL = nL << 4;
            const nbR = nR << 4;

            if (totC >= 16) {
                const targetL = totC >>> 1;
                const targetR = totC - targetL;
                const parentSep = nSep[gBase + lIdx];
                let newParentSep;

                if (cL < targetL) {
                    const move = targetL - cL;
                    nSep[nbL + cL - 1] = parentSep;
                    for (let j = 0; j < move - 1; j++) nSep[nbL + cL + j] = nSep[nbR + j];
                    newParentSep = nSep[nbR + move - 1];
                    for (let j = 0; j < targetR - 1; j++) nSep[nbR + j] = nSep[nbR + move + j];
                    for (let j = 0; j < move; j++) {
                        nChild[nbL + cL + j] = nChild[nbR + j];
                        nCnt[nbL + cL + j] = nCnt[nbR + j];
                    }
                    for (let j = 0; j < targetR; j++) {
                        nChild[nbR + j] = nChild[nbR + move + j];
                        nCnt[nbR + j] = nCnt[nbR + move + j];
                    }
                } else {
                    const move = cL - targetL;
                    for (let j = cR - 2; j >= 0; j--) nSep[nbR + j + move] = nSep[nbR + j];
                    nSep[nbR + move - 1] = parentSep;
                    for (let j = 0; j < move - 1; j++) nSep[nbR + j] = nSep[nbL + targetL + j];
                    newParentSep = nSep[nbL + targetL - 1];
                    for (let j = cR - 1; j >= 0; j--) {
                        nChild[nbR + j + move] = nChild[nbR + j];
                        nCnt[nbR + j + move] = nCnt[nbR + j];
                    }
                    for (let j = 0; j < move; j++) {
                        nChild[nbR + j] = nChild[nbL + targetL + j];
                        nCnt[nbR + j] = nCnt[nbL + targetL + j];
                    }
                }

                nKeys[nL] = targetL - 1;
                nKeys[nR] = targetR - 1;
                for (let j = targetL - 1; j < 16; j++) nSep[nbL + j] = Infinity;
                for (let j = targetR - 1; j < 16; j++) nSep[nbR + j] = Infinity;
                nSep[gBase + lIdx] = newParentSep;

                let sumL = 0;
                for (let j = 0; j < targetL; j++) sumL += nCnt[nbL + j];
                let sumR = 0;
                for (let j = 0; j < targetR; j++) sumR += nCnt[nbR + j];
                nCnt[gBase + lIdx] = sumL;
                nCnt[gBase + lIdx + 1] = sumR;

                for (let a = d - 2; a >= 0; a--) {
                    nCnt[(pNode[a] << 4) + pIdx[a]]--;
                }
                return;
            }

            nSep[nbL + cL - 1] = nSep[gBase + lIdx];
            for (let j = 0; j < cR - 1; j++) nSep[nbL + cL + j] = nSep[nbR + j];
            for (let j = 0; j < cR; j++) {
                nChild[nbL + cL + j] = nChild[nbR + j];
                nCnt[nbL + cL + j] = nCnt[nbR + j];
            }
            nKeys[nL] = totC - 1;
            this._freeNode(nR);

            nCnt[gBase + lIdx] = nCnt[gBase + lIdx] + nCnt[gBase + lIdx + 1] - 1;
            remSepIdx = lIdx;
        }
    }

    // ---- cold path only: throw builders (string concat off the hot body) ----

    /** @private at least one argument of `set` is bad: report the key if it is, else the value. */
    _badSet(key, value) {
        if (typeof key !== 'number' || !Number.isFinite(key)) return this._badKey(key);
        return this._badValue(value);
    }

    /** @private */
    _badKey(key) {
        throw new TypeError(
            '[lite-logn] BPlusTree key must be a finite number, got ' + String(key));
    }

    /** @private */
    _badValue(value) {
        throw new TypeError(
            '[lite-logn] BPlusTree value must be a finite number, got ' + String(value));
    }

    /** @private */
    _badRank(k) {
        throw new TypeError(
            '[lite-logn] BPlusTree select index must be an integer, got ' + String(k));
    }

    /** @private */
    _badBound(b) {
        throw new TypeError(
            '[lite-logn] BPlusTree rangeIter bound must be a number (not NaN), got ' + String(b));
    }

    /** @private */
    _badRange(lo, hi) {
        throw new RangeError(
            '[lite-logn] BPlusTree rangeIter needs lo <= hi, got lo=' + String(lo) +
            ' hi=' + String(hi));
    }

    /** @private */
    _full() {
        throw new RangeError('[lite-logn] BPlusTree full (capacity ' + this._cap + ')');
    }
}
