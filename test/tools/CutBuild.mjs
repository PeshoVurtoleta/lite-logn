/**
 * @zakkster/lite-logn -- cut the static method `build` out of a heap class text. Repo-only test tooling
 * (test/BinaryHeapPin.test.mjs, test/HeapAB.test.mjs): not shipped, reads no file, starts no process.
 *
 *     cutBuild(region) -> { rest, build }        strings; region = rest with `build` put back at the cut
 *
 * Why: `build` runs once per heap and the heap A/B never calls it, so a change of `build` alone moves the
 * whole-region pins without a new A/B (ruled 2026-12-27, decisions/0023 amendment). That is only true
 * while every byte OUTSIDE `build` is the measured one, and `rest` is what the two tests hash to prove it.
 *
 * `build` = the doc comment, the head and the body, each on whole lines:
 *   start  the doc comment's first two lines (DOC_START), exactly once in the region
 *   head   the line `    static build(kind, ids, keys, capacity) {` (HEAD), exactly once; the first
 *          comment close after the start must stand directly before it, so nothing can hide between them
 *   end    the first line after the head that is exactly a 4-space `}`, included; that `}` must close the
 *          head's `{`, so a member that starts on a line of the body or on the closing line is refused
 * Everything else, the blank lines around the method too, is `rest`: a member added after `build` or a
 * changed byte anywhere else moves it or throws. Any violation throws a RangeError; it never returns a
 * partial cut. Braces are counted as text, those in a string or a comment of `build` too: unpaired ones
 * there can mislead the count. The whole-region pins of the two tests cover that text.
 * Offsets count string units: a caller that pins BYTES passes a latin1 string and encodes back.
 */

const DOC_START =
    '    /**\n' +
    '     * Floyd O(n) bulk build: load every (ids[i], keys[i]) pair then heapify\n';
const HEAD = '\n    static build(kind, ids, keys, capacity) {\n';
const COMMENT_CLOSE = '*/';
const METHOD_CLOSE = '\n    }\n';

function fail(why) { throw new RangeError('[lite-logn] cutBuild: ' + why); }

// The offset of the ONE occurrence of `text` in `region`.
function onlyAt(region, text, what) {
    const n = region.split(text).length - 1;
    if (n !== 1) fail('the ' + what + ' occurs ' + n + ' time(s), need exactly 1');
    return region.indexOf(text);
}

/** `region` without the static method `build` (`rest`), and that method with its doc comment (`build`). */
export function cutBuild(region) {
    if (typeof region !== 'string') fail('needs the region text as a string');
    const start = onlyAt(region, DOC_START, 'doc comment start of `build`');
    const head = onlyAt(region, HEAD, 'head line of `build`');
    const close = region.indexOf(COMMENT_CLOSE, start);
    if (close < 0 || close + COMMENT_CLOSE.length !== head) {
        fail('the doc comment of `build` does not end directly before its head line');
    }
    // from the head's own newline on: an empty body still finds its closing line
    const last = region.indexOf(METHOD_CLOSE, head + HEAD.length - 1);
    if (last < 0) fail('no closing line after the head line of `build`');
    // the first `}` that closes the head's `{` must be that closing line's
    let depth = 1;
    for (let i = head + HEAD.length; i < last + METHOD_CLOSE.length - 2; i++) {
        const c = region[i];
        if (c === '{') depth++;
        else if (c === '}' && --depth === 0) fail('`build` closes before its closing line');
    }
    if (depth !== 1) fail('the braces of `build` do not balance at its closing line');
    const end = last + METHOD_CLOSE.length;
    return { rest: region.slice(0, start) + region.slice(end), build: region.slice(start, end) };
}
