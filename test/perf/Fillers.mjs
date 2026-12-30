/**
 * @zakkster/lite-logn -- five integer mixers that use up a caller's inlining budget. Repo-only test tooling.
 *
 * V8 inlines the calls of one function up to a total budget and serves the most frequent calls first. A loop
 * that calls each of these five 16 times per operation spends nearly all of it on them, so a tree call beside
 * them is inlined only if it is very small. test/perf/FullCaller.mjs calls such a loop the CROWDED caller.
 *
 * Each has 150 to 189 bytes of bytecode on Node 26.8.2, no loop, no call and no number outside the int32
 * range, so it allocates nothing. Whether they still crowd the caller is not assumed:
 * test/perf/FullCaller.test.mjs turns red if a `rank` without its door is inlined beside them.
 */

export function mixShift(x) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    x ^= x << 7; x ^= x >>> 9; x ^= x << 11;
    x ^= x << 3; x ^= x >>> 21; x ^= x << 14;
    x ^= x << 6; x ^= x >>> 15; x ^= x << 1;
    x ^= x << 12; x ^= x >>> 19; x ^= x << 8;
    return x;
}

export function mixAdd(x) {
    x = (x + 0x3C6EF35) | 0; x ^= x << 10;
    x = (x + (x >>> 6)) | 0; x ^= x << 3;
    x = (x + (x >>> 11)) | 0; x ^= x << 15;
    x = (x + (x >>> 5)) | 0; x ^= x << 9;
    x = (x - (x >>> 14)) | 0; x ^= x << 6;
    x = (x - (x >>> 8)) | 0; x ^= x << 12;
    x = (x + (x >>> 3)) | 0;
    return x;
}

export function mixPair(x) {
    let y = x >>> 16;
    x = (x + y) | 0; y ^= x << 7;
    x = (x - y) | 0; y ^= x >>> 12;
    x = (x + y) | 0; y ^= x << 9;
    x = (x - y) | 0; y ^= x >>> 5;
    x = (x + y) | 0; y ^= x << 4;
    x = (x - y) | 0; y ^= x >>> 19;
    x = (x + y) | 0; y ^= x << 14;
    return x ^ y;
}

export function mixSwap(x) {
    x = ((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1);
    x = ((x >>> 2) & 0x33333333) | ((x & 0x33333333) << 2);
    x = ((x >>> 4) & 0x0F0F0F0F) | ((x & 0x0F0F0F0F) << 4);
    x = ((x >>> 8) & 0x00FF00FF) | ((x & 0x00FF00FF) << 8);
    x = (x >>> 16) | (x << 16);
    x = (x + 0x1B873593) | 0;
    x = ((x >>> 3) & 0x11111111) ^ x;
    return x;
}

export function mixTurn(x) {
    x = (x << 5) | (x >>> 27); x = (x + 0x2545F49) | 0;
    x = (x << 9) | (x >>> 23); x = (x ^ 0x6C078965) | 0;
    x = (x << 13) | (x >>> 19); x = (x - 0x5D588B6) | 0;
    x = (x << 17) | (x >>> 15); x = (x ^ 0x41C64E6D) | 0;
    x = (x << 3) | (x >>> 29); x = (x + 0x13C6EF3) | 0;
    x = (x << 21) | (x >>> 11); x = (x ^ 0x2F0B4C47) | 0;
    return x;
}
