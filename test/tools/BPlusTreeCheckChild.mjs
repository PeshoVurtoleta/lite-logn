// Runs ONE BPlusTree check on one library build, so that a mutant that hangs or crashes stays in its process.
//   node test/tools/BPlusTreeCheckChild.mjs <absolute .mjs|.js lib> <ORACLE|SHAPES|WORST|POOLS|CLEAR|
//                                                                  READS|ITER|INF|CONTRACT>
// exit 0: passed, one line of counters on stdout.   exit 1: one line 'FAULT <check>: <message>' on stdout.
// exit 2: usage or import problem, or a harness error (stderr). A FAULT is only: the check's own error
// (name 'CheckFault', an assert.AssertionError, or a message that starts with the check name), or an error
// thrown from inside the library. ORACLE..CLEAR are named function exports of ./BPlusTreeStructure.mjs.

import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const STRUCTURE = ['ORACLE', 'SHAPES', 'WORST', 'POOLS', 'CLEAR'];
const SURFACE = ['READS', 'ITER', 'INF', 'CONTRACT'];

function done(code, stream, line) {
    stream.write(line + '\n', () => process.exit(code));
}
const usage = (why) => done(2, process.stderr, 'BPlusTreeCheckChild: ' + why);
const oneLine = (s) => String(s).replace(/\s*[\r\n]+\s*/g, ' ').slice(0, 2000);

async function main(argv) {
    const [lib, name] = argv;
    if (argv.length !== 2) return usage('usage: <lib> <check>');
    if (!STRUCTURE.includes(name) && !SURFACE.includes(name)) return usage('unknown check ' + name);
    if (!isAbsolute(lib) || !/\.(mjs|js)$/.test(lib) || !existsSync(lib)) {
        return usage('lib must be an absolute path of an existing .mjs / .js file: ' + lib);
    }
    const href = pathToFileURL(realpathSync(lib)).href; // the form that stack frames carry
    let mod, check;
    try {
        mod = await import(href);
        if (typeof mod.BPlusTree !== 'function') return usage('no BPlusTree export in ' + lib);
        if (name === 'CONTRACT' && typeof mod.Scapegoat !== 'function') return usage('no Scapegoat export');
        const file = SURFACE.includes(name) ? './BPlusTreeSurface.mjs' : './BPlusTreeStructure.mjs';
        check = (await import(new URL(file, import.meta.url).href))[name];
        if (typeof check !== 'function') return usage(file + ' has no function export ' + name);
    } catch (e) {
        return usage('import failed: ' + oneLine(e && e.stack ? e.stack : e));
    }
    try {
        const counters = await check(mod);
        return done(0, process.stdout, name + ' ' + JSON.stringify(counters === undefined ? {} : counters));
    } catch (e) {
        const msg = String(e && e.message);
        const fault = e && (e.name === 'CheckFault' || e.code === 'ERR_ASSERTION' || msg.startsWith(name) ||
            String(e.stack).includes(href));
        if (!fault) return usage('harness error in ' + name + ': ' + oneLine(e && e.stack ? e.stack : e));
        return done(1, process.stdout,
            'FAULT ' + name + ': ' + oneLine(msg.startsWith(name + ': ') ? msg.slice(name.length + 2) : msg));
    }
}

await main(process.argv.slice(2));
