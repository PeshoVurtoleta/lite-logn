/**
 * @zakkster/lite-logn -- the garbage gate of BPlusTree on every Node line its numbers are stated for.
 *
 *     node test/tools/NodeLines.mjs <node 22 binary> <node 24 binary> <node 26 binary>      (any order)
 *
 * Maintainer script: `npm run test:perf:full` measures only the Node it runs on. This one runs the same test file,
 * test/perf/FullCaller.test.mjs, once per binary, one after the other, and repeats the readings at the end.
 *
 * exit 0  every line in LINES ran and is green
 * exit 1  a line is red
 * exit 2  the run says nothing: a binary is missing or does not start, one is not a version in LINES, or a
 *         version in LINES has no binary or two. Checked before anything is measured. Never a skip.
 *
 * Repo-only: not in package.json files[], and in no npm script.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LINES = ['v22.23.4', 'v24.22.1', 'v26.8.2'];
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function stop(why) {
    process.stderr.write('NodeLines: ' + why + '\n  usage: node test/tools/NodeLines.mjs <node binary> x ' +
        LINES.length + ', one each of ' + LINES.join(', ') + '\n');
    process.exit(2);
}

const env = { ...process.env };
for (const k of ['NODE_OPTIONS', 'NODE_V8_COVERAGE', 'NODE_COMPILE_CACHE']) delete env[k];

const byVersion = new Map();
for (const bin of process.argv.slice(2)) {
    if (!existsSync(bin)) stop('no such binary: ' + bin);
    const r = spawnSync(bin, ['--version'], { env, encoding: 'utf8', timeout: 20000 });
    if (r.error || r.status !== 0) stop('does not start: ' + bin);
    const version = r.stdout.trim();
    if (!LINES.includes(version)) stop(bin + ' is ' + JSON.stringify(version) + ', not one of the lines');
    if (byVersion.has(version)) stop('two binaries of ' + version + ': ' + byVersion.get(version) + ' and ' + bin);
    byVersion.set(version, bin);
}
for (const version of LINES) if (!byVersion.has(version)) stop('no binary for ' + version);

const readings = [];
const red = [];
for (const version of LINES) {
    process.stdout.write('=== ' + version + ' ===\n');
    const r = spawnSync(byVersion.get(version), ['--test', '--test-reporter=spec', 'test/perf/FullCaller.test.mjs'],
        { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 1 << 26 });
    process.stdout.write(r.stdout + r.stderr);
    const own = r.stdout.split('\n').filter((l) => l.startsWith('FULL\t' + version + '\t'));
    readings.push(...own);
    // a green exit without a single reading is not a green line
    if (r.status !== 0 || own.length === 0) red.push(version);
}
process.stdout.write('\n' + readings.join('\n') + '\n');
process.stdout.write('NodeLines: ' + (red.length ? 'FAIL on ' + red.join(', ') : 'ok on ' + LINES.join(', ')) + '\n');
process.exitCode = red.length ? 1 : 0;
