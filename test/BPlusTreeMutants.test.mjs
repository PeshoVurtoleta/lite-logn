/**
 * @zakkster/lite-logn -- BPlusTree mutant suite (ADR 0024), node:test.
 *
 * GATES that every BPlusTree check can fail: each of the 90 planted faults of tools/BPlusTreeMutants.mjs is
 * written to a temp copy of LogN.js and judged by its NAMED check in a child process (20 s limit). Found = the
 * check reports a FAULT (exit 1). Exit 2 (usage, import, harness), a crash and a time-out of the child are never
 * "found". The unchanged copy has to pass all nine checks, by the same path. LogN.js has no imports; one that does not
 * resolve from the temp folder would be exit 2 there, so red.
 *
 * Tier: DETERMINISTIC. REVERT: a check that goes blind, or a changed line of the class that a fault replaces,
 * turns the row of that name red.
 *
 * LOGN_REJECT_LIB=<absolute .mjs|.js copy> plants the faults in another copy; that run can never pass.
 */

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMutant, CHECKS, MUTANTS } from './tools/BPlusTreeMutants.mjs';

const override = process.env.LOGN_REJECT_LIB;
let libPath = fileURLToPath(new URL('../LogN.js', import.meta.url));
if (override !== undefined) {
    if (!isAbsolute(override) || !/\.(mjs|js)$/.test(override) || !existsSync(override)) {
        throw new Error('LOGN_REJECT_LIB must be an absolute path of an existing .mjs / .js copy: ' + override);
    }
    libPath = override;
    test('override build, not a gate verdict', () => assert.fail('LOGN_REJECT_LIB is set: ' + override));
}
const SOURCE = readFileSync(libPath, 'utf8');
const CHILD = fileURLToPath(new URL('./tools/BPlusTreeCheckChild.mjs', import.meta.url));
const LIMIT_MS = 20000;
const concurrency = Math.min(4, availableParallelism());

const dir = mkdtempSync(join(tmpdir(), 'logn-bplus-mutants-'));
after(() => rmSync(dir, { recursive: true, force: true }));

function run(lib, check) {
    return new Promise((resolve) => {
        execFile(process.execPath, [CHILD, lib, check],
            { encoding: 'utf8', timeout: LIMIT_MS, killSignal: 'SIGKILL' }, (err, stdout, stderr) => resolve({
                code: err ? err.code : 0,
                text: (err && err.killed ? 'killed at the ' + LIMIT_MS + ' ms limit ' : '') + stdout + stderr,
            }));
    });
}
const found = (r, check) => r.code === 1 && r.text.startsWith('FAULT ' + check + ': ');

test('the list: 90 names, 88 texts, each fault matches exactly once and changes the class', () => {
    const per = {};
    for (const m of MUTANTS) per[m.check] = (per[m.check] || 0) + 1;
    assert.deepEqual(per,
        { ORACLE: 37, SHAPES: 11, WORST: 1, POOLS: 2, READS: 15, ITER: 6, INF: 2, CLEAR: 5, CONTRACT: 11 });
    assert.equal(new Set(MUTANTS.map((m) => m.name)).size, 90);
    // reads-first-ptr and reads-first-link repeat two ORACLE faults for READS
    assert.equal(new Set(MUTANTS.map((m) => buildMutant(SOURCE, m.name))).size, 88);
    for (const m of MUTANTS) assert.notEqual(buildMutant(SOURCE, m.name), SOURCE, m.name);
});

test('control: a missing or doubled match and an unknown name throw; a comment never matches', () => {
    const [find] = MUTANTS.find((m) => m.name === 'leaf-odd-left').edits[0];
    const build = (put) => buildMutant(SOURCE.replace(find, () => put), 'leaf-odd-left');
    assert.throws(() => build(''), /mutant leaf-odd-left matches 0 times/);
    assert.throws(() => build('// ' + find), /mutant leaf-odd-left matches 0 times/);
    assert.throws(() => build(find + '\n' + find), /mutant leaf-odd-left matches 2 times/);
    assert.doesNotThrow(() => build(find + ' // ' + find));
    assert.throws(() => buildMutant(SOURCE, 'no-such-fault'), /unknown BPlusTree mutant/);
    assert.throws(() => buildMutant('', 'leaf-odd-left'), /the class head matches 0 times/);
});

test('control: a library that does not load is exit 2 and not "found"', async () => {
    const lib = join(dir, 'broken.mjs');
    writeFileSync(lib, SOURCE + "\nimport './no-such-file.mjs';\n");
    const r = await run(lib, 'SHAPES');
    assert.equal(r.code, 2, r.text);
    assert.equal(found(r, 'SHAPES'), false);
});

test('the unchanged copy passes all nine checks', { concurrency }, async (t) => {
    const lib = join(dir, 'unchanged.mjs');
    writeFileSync(lib, SOURCE);
    assert.equal(CHECKS.length, 9);
    await Promise.all(CHECKS.map((check) => t.test(check, async () => {
        const r = await run(lib, check);
        assert.equal(r.code, 0, r.text);
        assert.ok(r.text.startsWith(check + ' {'), r.text);
        if (check === 'SHAPES') assert.match(r.text, /"repairs":2/);
    })));
});

test('each planted fault is found by its named check', { concurrency }, async (t) => {
    await Promise.all(MUTANTS.map(({ name, check }) => t.test(check + ' finds ' + name, async () => {
        const lib = join(dir, name + '.mjs');
        writeFileSync(lib, buildMutant(SOURCE, name));
        const r = await run(lib, check);
        assert.ok(found(r, check), 'exit ' + r.code + ': ' + r.text);
    })));
});
