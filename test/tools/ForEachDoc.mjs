/**
 * @zakkster/lite-logn -- the two comment passages of BinaryHeap and QuadHeap that changed on 2026-12-30
 * (decisions/0023, amendment FE-DOC). Repo-only test tooling (test/BinaryHeapPin.test.mjs,
 * test/HeapAB.test.mjs, test/ForEachAlloc.test.mjs): not shipped, reads no file, starts no process.
 *
 *     oldForEachDoc(region) -> region     a class text with both passages in their old wording
 *
 * Each passage must occur exactly once, in the old or in the new wording; anything else throws, so a third
 * wording cannot pass as the pinned text.
 */
export const PASSAGES = [
    {
        old: '     * sorted / pop order. O(n) cold scan, allocation-free (pass a hoisted callback).\n',
        now: '     * sorted / pop order. O(n) cold scan.\n' +
            '     * Each number passed to `fn` that is not a 32-bit integer (a fractional one, say) can cost a\n' +
            '     * 16-byte object, up to 16 B per entry here. It costs nothing only where V8 inlines `fn`, which\n' +
            '     * is not guaranteed even with one callback and usually fails with several.\n',
    },
    {
        old: '(a {value, done} per step); use forEach\n' +
            '     * for the alloc-free scan. S5:',
        now: '(a {value, done} per step); use forEach\n' +
            '     * to avoid the per-step object. S5:',
    },
];

const count = (s, part) => s.split(part).length - 1;

export function oldForEachDoc(region) {
    let out = region;
    for (const { old, now } of PASSAGES) {
        const a = count(out, old), b = count(out, now);
        if (a + b !== 1) {
            throw new RangeError('oldForEachDoc: passage found ' + a + ' time(s) old, ' + b + ' new, want one');
        }
        if (b === 1) out = out.replace(now, () => old);
    }
    return out;
}
