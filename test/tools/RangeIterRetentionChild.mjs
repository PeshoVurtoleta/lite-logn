// Child process for test/RangeIterInvalidation.test.mjs (A8, retention). Run as:
//   node --expose-gc test/tools/RangeIterRetentionChild.mjs
// For each of the six ordered maps: 3 cycles x 512 range generators. In each cycle 256
// generators are started (one next()) then dropped; the other 256 are started, one
// set(9,1) bumps the version, and the next next() throws. After every cycle the lite-leak
// tracker must drain to size() === 0 (gc() + a bounded number of finalization ticks).
// Control: a cycle whose generators stay referenced must read 512.
// BPlusTree holds E18 (keys 1..18, leaves [1] [2..17] [18]), the others keys 0..9.
// Prints ONE JSON line: { readings: [18 ints], thrown: [18 ints], control: int }.
import { createLeakTracker } from '@zakkster/lite-leak';
import { SkipList, Treap, Scapegoat, SplayTree, SortedArray, BPlusTree } from '../../LogN.js';

if (typeof globalThis.gc !== 'function') {
    process.stderr.write('RangeIterRetentionChild: run with --expose-gc\n');
    process.exit(3);
}

const GEN = 512;
const HALF = 256;
const CYCLES = 3;
const tracker = createLeakTracker({ name: 'rif-retention' });
const noopRelease = () => {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function build(cls) {
    let m;
    if (cls === 'BPlusTree') {
        // E18: 2..18 rising, then 1 -- more than one leaf, so a walk crosses a link
        m = new BPlusTree(64);
        for (let k = 2; k <= 18; k++) m.set(k, k);
        m.set(1, 1);
        return m;
    }
    if (cls === 'SkipList') m = new SkipList(32, 7);
    else if (cls === 'Treap') m = new Treap(32, 11);
    else if (cls === 'Scapegoat') m = new Scapegoat(32);
    else if (cls === 'SplayTree') m = new SplayTree(32);
    else if (cls === 'SortedArray') m = new SortedArray(32);
    else throw new Error('RangeIterRetentionChild: unknown class ' + cls);
    for (let k = 0; k <= 9; k++) m.set(k, k);
    return m;
}

// All generator references die with this frame unless `keep` is given.
function cycle(cls, tagBase, keep) {
    const m = build(cls);
    let thrown = 0;
    for (let i = 0; i < GEN; i++) {
        const it = m.rangeIter(0, 9);
        tracker.track(it, noopRelease, tagBase + i);
        it.next();
        if (i >= HALF) {
            m.set(9, 1);
            try { it.next(); } catch (e) { thrown++; }
        }
        if (keep) keep.push(it);
    }
    return thrown;
}

async function drain() {
    let live = tracker.size();
    for (let g = 0; g < 20 && live > 0; g++) {
        globalThis.gc();
        await sleep(25);
        live = tracker.size();
    }
    return live;
}

const readings = [];
const thrown = [];
const classes = ['SkipList', 'Treap', 'Scapegoat', 'SplayTree', 'SortedArray', 'BPlusTree'];
let tag = 0;
for (const cls of classes) {
    for (let c = 0; c < CYCLES; c++) {
        thrown.push(cycle(cls, tag, null));
        tag += GEN;
        readings.push(await drain());
    }
}

// control: generators stay referenced -> the tracker must still see all 512
const kept = [];
cycle('SkipList', tag, kept);
for (let g = 0; g < 3; g++) { globalThis.gc(); await sleep(25); }
const control = tracker.size();
if (kept.length !== GEN) process.exit(4);

process.stdout.write(JSON.stringify({ readings, thrown, control }) + '\n');
