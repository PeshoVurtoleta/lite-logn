/**
 * @zakkster/lite-logn -- benchmark LCG gate (ROADMAP C6, Research/SUMMARY #4).
 *
 * benchmark/Dimensions.mjs steps five benchmark key streams with the Numerical
 * Recipes LCG. Before C6 the step was `t = (t * 1103515245 + 12345) & 0x7fffffff`:
 * `t * 1103515245` is a DOUBLE product (above 2^53 for large t, low bits lost), so
 * from seed 1 the stream enters a cycle after a tail of 689 steps with period 10466
 * (period 10466 also from seeds 12345 and 0x2545F491; measured node v26.8.2). C6
 * steps with `Math.imul(t, 1103515245)` (exact low 32 bits), which does not repeat
 * within 4e6 steps from those seeds.
 *
 * Rows:
 *   (a) source gate: the FULL step text `t = (Math.imul(t, 1103515245) + 12345) & 0x7fffffff;`
 *       at exactly 5 sites (so row (c)'s local copy of the step is the one the file runs),
 *       and no double-product multiply (either operand order) anywhere in benchmark/.
 *       FAILS on the pre-C6 file (git show d1b4b8a:benchmark/Dimensions.mjs).
 *   (c) property + must-fail control: the same cycle finder sees no repeat of the
 *       imul step within 2^20 steps, and sees tail 689 / period 10466 on the old step.
 * Parity with the pre-C6 file (exactly the 5 step lines changed) was a review-time check,
 * not a permanent row (maintainer ruling 2026-12-06: a HEAD-relative row checks nothing once
 * C6 is committed and trips on any later edit to the file).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BENCH_DIR = join(ROOT, 'benchmark');
const REL = 'benchmark/Dimensions.mjs';
const NEW_EXPR = 'Math.imul(t, 1103515245)';
const STEP = 't = (Math.imul(t, 1103515245) + 12345) & 0x7fffffff;';
const SITES = 5;

function countLiteral(text, lit) {
    let n = 0;
    for (let i = text.indexOf(lit); i !== -1; i = text.indexOf(lit, i + lit.length)) n++;
    return n;
}

test('(a) source gate: Dimensions.mjs runs the full imul LCG step at exactly 5 sites, no double product anywhere in benchmark/', () => {
    const src = readFileSync(join(ROOT, REL), 'utf8');
    assert.equal(countLiteral(src, NEW_EXPR), SITES, 'Math.imul(t, 1103515245) sites in ' + REL);
    assert.equal(countLiteral(src, STEP), SITES, 'full LCG step sites in ' + REL);
    const files = readdirSync(BENCH_DIR).filter((f) => f.endsWith('.mjs'));
    assert.ok(files.includes('Dimensions.mjs'), 'scan saw benchmark/Dimensions.mjs');
    for (const f of files) {
        const text = readFileSync(join(BENCH_DIR, f), 'utf8');
        assert.equal((text.match(/\*\s*1103515245|1103515245\s*\*/g) || []).length, 0, 'double-product LCG multiply in benchmark/' + f);
    }
});

// Cycle finder: Map value -> first step index, up to `cap` steps. Returns null when no
// value repeats within cap steps, else { tail, period }.
function findCycle(step, seed, cap) {
    const seen = new Map();
    let t = seed;
    for (let i = 0; i < cap; i++) {
        const prev = seen.get(t);
        if (prev !== undefined) return { tail: prev, period: i - prev };
        seen.set(t, i);
        t = step(t);
    }
    return null;
}
const stepImul = (t) => (Math.imul(t, 1103515245) + 12345) & 0x7fffffff;
const stepDouble = (t) => (t * 1103515245 + 12345) & 0x7fffffff;
const CAP = 1 << 20;

test('(c) property: the imul LCG from seed 1 does not repeat within 2^20 steps', () => {
    assert.equal(findCycle(stepImul, 1, CAP), null);
});

test('(c) must-fail control: the same finder on the old double-product LCG from seed 1 sees tail 689, period 10466', () => {
    assert.deepEqual(findCycle(stepDouble, 1, CAP), { tail: 689, period: 10466 });
});
