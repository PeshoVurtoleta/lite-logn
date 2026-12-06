// v8-diff.mjs -- REPORTED V8 diff tools (@zakkster/lite-utils 1.4.1; inline, deopt, alloc, size = code-size-diff.sh) over two LogN.js builds.
//
//   node test/tools/v8-diff.mjs <inline|deopt|alloc|size> <before LogN.js> <after LogN.js> [-- extra tool args]
//   npm run v8:inline-diff -- <before> <after>     (also v8:deopt-diff, v8:alloc-diff, v8:code-size-diff)
//
// Writes two tiny driver shims (each sets LOGN_LIB to one build and imports test/v8/drv-hot.mjs)
// under .handoff/v8/<tool>-<timestamp>/, runs the resolved lite-utils script with --out there, prints
// its stdout, and exits with the tool's own code (0 SAME, 1 DIFF, 2 NO-VERDICT). Exit 2 also when
// no `VERDICT ` line appears (or on any refused argument). Statistical tier: REPORTED, never a gate.
// Default --fn: _lcgNext for inline / deopt / size (alloc-diff takes no --fn). For size, the wider
// list _lcgNext,_arcHash,alloc,free was not smoke-tested; pass it with `-- --fn ...` and read the verdict.
// TIMED RUNS go through the quiet lock:
//   node ~/.claude/hooks/quiet-lock.mjs run "lite-logn <what>" -- npm run v8:inline-diff -- A B
// ic-diff is deliberately not wired: no claim of this package is about IC state.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { liteUtilsScript } from './lite-utils.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DRV = join(ROOT, 'test', 'v8', 'drv-hot.mjs');
const TOOLS = { inline: 'inlining-budget-diff.sh', deopt: 'deopt-diff.sh', alloc: 'allocation-diff.sh', size: 'code-size-diff.sh' };

function die(why) { process.stderr.write('v8-diff: ' + why + '\n'); process.exit(2); }

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const pos = sep < 0 ? argv : argv.slice(0, sep);
const extra = sep < 0 ? [] : argv.slice(sep + 1);
if (pos.length !== 3 || !Object.prototype.hasOwnProperty.call(TOOLS, pos[0])) {
    die('usage: v8-diff.mjs <' + Object.keys(TOOLS).join('|') + '> <before LogN.js> <after LogN.js> [-- extra args]');
}
const [tool, before, after] = [pos[0], resolve(pos[1]), resolve(pos[2])];
for (const f of [before, after]) if (!existsSync(f)) die('no such file: ' + f);
const s = liteUtilsScript(ROOT, TOOLS[tool]);
if (!s.ok) die(s.why);

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
const dir = join(ROOT, '.handoff', 'v8', tool + '-' + stamp);
mkdirSync(dir, { recursive: true });
function shim(name, lib) {
    const p = join(dir, name);
    writeFileSync(p, 'process.env.LOGN_LIB = ' + JSON.stringify(lib) + ';\n' +
        (tool === 'alloc' ? "process.env.LOGN_MARK = '1';\n" : '') +
        'await import(' + JSON.stringify(pathToFileURL(DRV).href) + ');\n');
    return p;
}
const b = shim('before.mjs', before);
const a = shim('after.mjs', after);

const args = [s.path];
if (tool !== 'alloc' && !extra.includes('--fn')) args.push('--fn', '_lcgNext');
args.push('--out', join(dir, 'out'), ...extra, b, a);
const r = spawnSync('bash', args, { encoding: 'utf8', timeout: 1800000, killSignal: 'SIGKILL', cwd: ROOT });
process.stdout.write(String(r.stdout));
process.stderr.write(String(r.stderr));
if (r.error || r.status === null) die('tool did not finish: ' + (r.error ? r.error.message : 'signal ' + r.signal));
const vm = String(r.stdout).match(/^VERDICT (\S+)/m);
if (vm === null) die('no VERDICT line in the tool output');
// the verdict word and the exit status must agree, else NO-VERDICT (exit 2)
const WANT = { SAME: 0, WITHIN: 0, ZERO: 0, DIFF: 1, OVER: 1, NONZERO: 1, 'NO-VERDICT': 2 };
if (!Object.prototype.hasOwnProperty.call(WANT, vm[1]) || WANT[vm[1]] !== r.status) {
    die('VERDICT ' + vm[1] + ' disagrees with exit status ' + r.status);
}
process.exitCode = r.status;
