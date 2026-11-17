// v8-bytecode.mjs -- REPORTED bytecode lengths of the hot functions via the resolved lite-utils script.
//   npm run v8:bytecode        (node test/tools/v8-bytecode.mjs [extra bytecode-budget args])
// Report mode only (exit 0 REPORTED / 2 NO-VERDICT); the gate lives in test/LiteUtils.test.mjs.
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liteUtilsScript } from './lite-utils.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const s = liteUtilsScript(ROOT, 'bytecode-budget.sh');
if (!s.ok) { process.stderr.write('v8-bytecode: ' + s.why + '\n'); process.exit(2); }
const r = spawnSync('bash', [s.path, '--node', process.execPath, '--fn', '_lcgNext,_arcHash,alloc,free',
    ...process.argv.slice(2), join(ROOT, 'test', 'v8', 'drv-hot.mjs')],
    { stdio: 'inherit', timeout: 600000, killSignal: 'SIGKILL', cwd: ROOT });
process.exitCode = r.status === null ? 2 : r.status;
