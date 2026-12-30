/**
 * @zakkster/lite-logn -- BinaryHeap text pin (C3 QuadHeap program, ruling R-1: "BinaryHeap's text and
 * bytecode stay byte-identical"; this file is the TEXT half, test/LiteUtils.test.mjs section (h) the
 * bytecode half). One exception, ruled 2026-12-27 (decisions/0023 amendment): the static method `build`
 * left its 1.5.4 text when it got its length check. A second one, ruled 2026-12-30 (same file, FE-DOC):
 * two comment passages, of `forEach` and of the iterator. test/tools/ForEachDoc.mjs holds both wordings
 * and puts the old one back before the rest is compared. Every other byte outside `build` is still the
 * 1.5.4 text, and row (2) proves it.
 *
 * Tier: DETERMINISTIC. Two regions are pinned by sha256 + byte length, each cut by two anchors that
 * must occur EXACTLY once in the file (start anchor included, end anchor excluded):
 *   LogN.js    from `/** Max heap capacity:`  up to `\n/**\n * Max Fenwick length`
 *              (BH_MAX_CAPACITY + the BinaryHeap doc comment + the whole class; 1.5.4 lines 82-503)
 *              and once more WITHOUT `build` and its doc comment (test/tools/CutBuild.mjs) and with
 *              the two passages in their old wording: the "rest"
 *   LogN.d.ts  from `/**\n * An indexed binary heap (addressable priority queue)`
 *              up to `\n/**\n * A Fenwick tree (Binary Indexed Tree)`   (1.5.4 lines 17-66)
 * Text before the start anchor and after the end anchor is free: a roster line above, a new class
 * at the end of the file and new .d.ts blocks do not move the pin.
 *
 * Rows:
 *   (1) always on: sha256 + length of the live region === the constant below; for LogN.js a second row
 *       does the same for the rest.
 *   (2) provenance: `git show <full sha of 5df09a8>:<file>` -- its WHOLE-FILE sha256 equals the pin.
 *       LogN.d.ts: its region is Buffer.equals to the live region. LogN.js: its region has the 1.5.4
 *       length and sha256 (pinRegion*), its rest is Buffer.equals to the live rest, and the two `build`
 *       texts differ. The pin is commit 5df09a8 (v1.5.4), never `HEAD` (that would turn vacuous the day
 *       a change is committed) and never a file under the gitignored .handoff/. Skipped with a reason
 *       ONLY when git is missing, there is no repository, or the commit is absent (a shallow clone);
 *       any other git failure throws.
 *   (3) controls on in-memory copies: one byte flipped inside the region (first, middle, last byte)
 *       fails the pin; bytes added before the start anchor and after the end anchor pass; an anchor
 *       that occurs 0 or 2 times throws. LogN.js, the cut: a byte flipped outside `build` fails the
 *       region and the rest, one inside `build` fails the region only, a method added after `build`
 *       fails the rest, text between its doc comment and its head throws; so does every other text
 *       the cut cannot read.
 *   (4) the skip rule itself: an absent commit and a missing git binary skip, a path that does not
 *       exist in the pinned commit throws.
 * A deliberate change of BinaryHeap moves these constants in the same commit, with the reason. A change
 * of `build` alone moves regionBytes / regionSha256 only; pinRegion* and rest* are 1.5.4 and stay.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cutBuild } from './tools/CutBuild.mjs';
import { oldForEachDoc } from './tools/ForEachDoc.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
// v1.5.4. Full sha: an abbreviation could become ambiguous, a tag or a branch could move.
const PIN_REF = '5df09a8f0b6ed76542551e14a8a66f0099825a0a';

const SPECS = [
    {
        file: 'LogN.js',
        start: '/** Max heap capacity:',
        end: '\n/**\n * Max Fenwick length',
        // the LIVE region: 432 lines (1.5.4, the length check of `build`, the two comment passages)
        regionBytes: 17874,
        regionSha256: '5a7f369ef89e9ebb438e621158127e58942b1cfc362e3ca13c6b40f16262eecc',
        // the region of 5df09a8: 422 lines (1.5.4 :82-503)
        pinRegionBytes: 17224,
        pinRegionSha256: 'f60e555deb4b2a63bacab3005c346585cbd51b8a18eaebf4cae856947cf3e8e5',
        // the region without `build` (cutBuild), old passages put back: the same bytes in 5df09a8 and in the live file
        restBytes: 14815,
        restSha256: '2c9ff4a3f8f8e88a3a5157b678989a8ed53c4ed4af87521a71c2717e4b7d88e9',
        // sha256 of the whole `git show 5df09a8:LogN.js`
        fileSha256: '06f7b835c61080190078c5e9549225e2c2025ac6e97f40d015a549acb0bc1018',
    },
    {
        file: 'LogN.d.ts',
        start: '/**\n * An indexed binary heap (addressable priority queue)',
        end: '\n/**\n * A Fenwick tree (Binary Indexed Tree)',
        // region: 50 lines (1.5.4 :17-66)
        regionBytes: 2276,
        regionSha256: '16f6392ba8c27a993f5a55debade9918221da5fe6ddf049d77265af7a84ee548',
        // sha256 of the whole `git show 5df09a8:LogN.d.ts`
        fileSha256: '472699328978bc1bd92541bd04ac4369b20492c72f8642049706b718415b3352',
    },
];

const sha = (b) => createHash('sha256').update(b).digest('hex');

// Byte offset of the ONE occurrence of `anchor` in `buf`; throws when it occurs 0 or >= 2 times.
function anchorAt(buf, anchor, what) {
    const a = Buffer.from(anchor, 'latin1');
    const at = buf.indexOf(a);
    let count = 0;
    for (let i = at; i !== -1; i = buf.indexOf(a, i + 1)) count++;
    if (count !== 1) throw new Error(what + ' anchor ' + JSON.stringify(anchor) + ' occurs ' + count + ' time(s), want exactly 1');
    return at;
}
// The pinned region of `buf`: [start anchor, end anchor). A view, not a copy.
function region(buf, spec) {
    const s = anchorAt(buf, spec.start, spec.file + ' start');
    const e = anchorAt(buf, spec.end, spec.file + ' end');
    if (!(e > s)) throw new Error(spec.file + ': the end anchor (byte ' + e + ') is not after the start anchor (byte ' + s + ')');
    return buf.subarray(s, e);
}
// THE gate predicate, shared by row (1) and by every control of row (3).
function pinHolds(buf, spec) {
    const r = region(buf, spec);
    return r.length === spec.regionBytes && sha(r) === spec.regionSha256;
}
// The pinned region, its two passages in their old wording, cut in two, as bytes (latin1: one string unit
// per byte). Throws when oldForEachDoc or cutBuild does.
function cutRegion(buf, spec) {
    const c = cutBuild(oldForEachDoc(region(buf, spec).toString('latin1')));
    return { rest: Buffer.from(c.rest, 'latin1'), build: Buffer.from(c.build, 'latin1') };
}
// The second gate predicate (LogN.js only): the region without `build` is the pinned rest.
function restHolds(buf, spec) {
    const { rest } = cutRegion(buf, spec);
    return rest.length === spec.restBytes && sha(rest) === spec.restSha256;
}

// `git show <ref>:<file>` with cwd = package root. { buf } on success; { skip: reason } ONLY for a
// missing git binary, no repository, or an absent commit; every other failure throws.
// The commit is asked for on its own (`git cat-file -e <full sha>`: exit 1 and no output when the
// object is absent), because `git show <40 hex>:<path>` cannot tell an absent commit from a path
// that a present commit lacks: git 2.54 words the first "path 'LogN.js' exists on disk, but not in
// '<sha>'", which no "unknown revision / bad object" pattern matches.
function gitShow(ref, file, gitBin = 'git') {
    const opt = { cwd: ROOT, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 };
    const has = spawnSync(gitBin, ['cat-file', '-e', ref], opt);
    if (has.error && has.error.code === 'ENOENT') return { skip: 'git is missing' };
    if (has.error || has.status === null) throw new Error('git cat-file failed: ' + (has.error ? has.error.message : 'signal ' + has.signal));
    if (has.status !== 0) {
        const err = String(has.stderr).trim();
        if (has.status === 1 && err === '') return { skip: 'commit ' + ref + ' is absent (shallow clone): git cat-file -e exits 1' };
        if (/not a git repository/i.test(err)) return { skip: 'no git history: ' + err.split('\n')[0] };
        throw new Error('git cat-file failed (' + has.status + '): ' + err);
    }
    const r = spawnSync(gitBin, ['show', ref + ':' + file], opt);
    if (r.error || r.status === null) throw new Error('git show failed: ' + (r.error ? r.error.message : 'signal ' + r.signal));
    if (r.status !== 0) throw new Error('git show failed (' + r.status + '): ' + String(r.stderr));
    return { buf: r.stdout };
}

for (const spec of SPECS) {
    const live = () => readFileSync(join(ROOT, spec.file));
    const hasRest = spec.restSha256 !== undefined;      // LogN.js: `build` is cut out and pinned apart

    // ---- (1) the pin, always on -------------------------------------------------------------
    test('pin: the BinaryHeap region of the live ' + spec.file + ' is ' + spec.regionBytes + ' bytes, sha256 ' + spec.regionSha256.slice(0, 8), () => {
        const r = region(live(), spec);
        assert.equal(r.length, spec.regionBytes, spec.file + ' BinaryHeap region byte length');
        assert.equal(sha(r), spec.regionSha256, spec.file + ' BinaryHeap region sha256 (R-1: its text stays byte-identical)');
        assert.equal(pinHolds(live(), spec), true);
    });

    if (hasRest) {
        test('pin: the BinaryHeap region of the live ' + spec.file + ' without `build` is ' + spec.restBytes +
            ' bytes, sha256 ' + spec.restSha256.slice(0, 8), () => {
            const { rest } = cutRegion(live(), spec);
            assert.equal(rest.length, spec.restBytes, spec.file + ' BinaryHeap region byte length without `build`');
            assert.equal(sha(rest), spec.restSha256, 'the BinaryHeap text outside `build` is not the 1.5.4 text (R-1)');
            assert.equal(restHolds(live(), spec), true);
        });
    }

    // ---- (2) provenance: the constant IS the 5df09a8 text --------------------------------------
    const prov = gitShow(PIN_REF, spec.file);
    const provTitle = 'provenance: git show 5df09a8:' + spec.file +
        ' has the pinned whole-file sha256 and the same BinaryHeap region bytes' + (hasRest ? ' outside `build`' : '');
    test(provTitle, { skip: prov.skip || false }, () => {
        assert.equal(sha(prov.buf), spec.fileSha256, 'git show ' + PIN_REF + ':' + spec.file + ' bytes differ from the pin');
        const then = region(prov.buf, spec);
        if (hasRest) {
            assert.equal(then.length, spec.pinRegionBytes);
            assert.equal(sha(then), spec.pinRegionSha256);
            const a = cutRegion(prov.buf, spec), b = cutRegion(live(), spec);
            assert.equal(a.rest.length, spec.restBytes);
            assert.equal(sha(a.rest), spec.restSha256);
            assert.equal(a.rest.equals(b.rest), true, 'outside `build` the live region differs from ' + PIN_REF);
            assert.equal(a.build.equals(b.build), false, '`build` is the 1.5.4 text: its length check is gone');
            return;
        }
        const now = region(live(), spec);
        assert.equal(then.length, spec.regionBytes);
        assert.equal(sha(then), spec.regionSha256);
        assert.equal(Buffer.compare(then, now), 0, 'the live region differs from the region at ' + PIN_REF);
        assert.equal(then.equals(now), true);
    });

    // ---- (3) controls (in-memory copies of the live file) ----------------------------------------
    test('control: one byte flipped inside the ' + spec.file + ' region (first / middle / last byte) fails the pin', () => {
        const buf = live();
        const s = anchorAt(buf, spec.start, 'start');
        const e = anchorAt(buf, spec.end, 'end');
        assert.equal(e - s, spec.regionBytes);
        // past the start anchor's own bytes too: the first byte is inside the anchor, so that flip throws
        for (const at of [s + Buffer.byteLength(spec.start), (s + e) >> 1, e - 1]) {
            const b = Buffer.from(buf);
            b[at] ^= 1;
            assert.equal(pinHolds(b, spec), false, 'a flip at byte ' + at + ' must fail the pin');
            // and flipping it back restores it (the copy is otherwise identical)
            b[at] ^= 1;
            assert.equal(pinHolds(b, spec), true);
        }
        // a flipped FIRST byte destroys the start anchor: that is a throw, never a pass
        const first = Buffer.from(buf);
        first[s] ^= 1;
        assert.throws(() => pinHolds(first, spec), /start anchor .* occurs 0 time\(s\), want exactly 1/);
        // one byte removed / one byte inserted inside: the length moves, the pin fails
        const mid = (s + e) >> 1;
        assert.equal(pinHolds(Buffer.concat([buf.subarray(0, mid), buf.subarray(mid + 1)]), spec), false);
        assert.equal(pinHolds(Buffer.concat([buf.subarray(0, mid), Buffer.from(' '), buf.subarray(mid)]), spec), false);
    });

    if (hasRest) {
        const text = () => live().toString('latin1');
        const bytes = (s) => Buffer.from(s, 'latin1');
        // the offset of the last byte before the 4-space closing line of the BinaryHeap member `head`
        const lastByteOf = (t, head) => {
            const at = t.indexOf(head, anchorAt(bytes(t), spec.start, 'start'));
            assert.ok(at !== -1, head);
            return t.indexOf('\n    }\n', at) - 1;
        };
        const flipAt = (t, at) => {
            const b = bytes(t);
            b[at] ^= 1;
            return b;
        };
        const HEAD = '\n    static build(kind, ids, keys, capacity) {\n';
        const DOC = '    /**\n     * Floyd O(n) bulk build: load every (ids[i], keys[i]) pair then heapify\n';

        test('control: a flip in ' + spec.file + ' outside `build` fails both pins, inside it only the region', () => {
            const t = text();
            assert.equal(pinHolds(bytes(t), spec), true);
            assert.equal(restHolds(bytes(t), spec), true);
            const outside = flipAt(t, lastByteOf(t, '\n    _siftDownAt(hole, src) {\n'));
            assert.equal(pinHolds(outside, spec), false, 'a flip in _siftDownAt must fail the region');
            assert.equal(restHolds(outside, spec), false, 'a flip in _siftDownAt must fail the rest');
            const end = lastByteOf(t, HEAD);
            const inside = flipAt(t, end);
            assert.equal(pinHolds(inside, spec), false, 'a flip in `build` must fail the region');
            assert.equal(restHolds(inside, spec), true, 'a flip in `build` must not touch the rest');
            // a method added right after `build` is not part of it
            const after = end + 1 + '\n    }\n'.length;
            const added = bytes(t.slice(0, after) + '\n    peekTwo() {\n        return 2;\n    }\n' + t.slice(after));
            assert.equal(pinHolds(added, spec), false);
            assert.equal(restHolds(added, spec), false, 'a method after `build` must fail the rest');
        });

        test('control: the ' + spec.file + ' cut throws a RangeError on a text it cannot read', () => {
            const r = region(live(), spec).toString('latin1');
            const { rest, build } = cutBuild(r);
            // the two parts are the region: `build` put back at the cut, whole lines, one method
            const at = r.indexOf(DOC);
            assert.equal(rest.slice(0, at) + build + rest.slice(at), r);
            assert.equal(build.startsWith(DOC) && build.endsWith('        return heap;\n    }\n'), true);
            const h = r.indexOf(HEAD);
            const refused = [
                ['a method between the doc comment and the head',
                    r.slice(0, h) + '\n    static other() {\n    }' + r.slice(h), /does not end directly before/],
                ['a blank line there', r.slice(0, h) + '\n' + r.slice(h), /does not end directly before/],
                ['the start line changed', r.replace(DOC, DOC.replace('Floyd', 'Bulk')),
                    /start of `build` occurs 0 time/],
                ['two starts', r + DOC, /start of `build` occurs 2 time/],
                ['the head changed', r.replace(HEAD, HEAD.replace('keys', 'vals')),
                    /head line of `build` occurs 0 time/],
                ['two heads', r + HEAD, /head line of `build` occurs 2 time/],
                ['no closing line', r.slice(0, h + HEAD.length), /no closing line/],
                ['a method on the closing line',
                    r.slice(0, h) + r.slice(h).replace('\n        return heap;\n    }\n',
                        '\n        return heap;\n    } peekTwo(heap) {\n        return heap;\n    }\n'),
                    /closes before its closing line/],
                ['an open brace in the body',
                    r.slice(0, h) + r.slice(h).replace('\n        return heap;\n', '\n        { return heap;\n'),
                    /do not balance at its closing line/],
                ['no text', undefined, /as a string/],
            ];
            for (const [what, s, why] of refused) {
                assert.throws(() => cutBuild(s), (e) => e instanceof RangeError && why.test(e.message), what);
            }
        });
    }

    test('control: bytes added before and after the ' + spec.file + ' region pass the pin', () => {
        const buf = live();
        const s = anchorAt(buf, spec.start, 'start');
        const e = anchorAt(buf, spec.end, 'end');
        const add = Buffer.from('// a line that is not BinaryHeap\n');
        const tail = Buffer.from('\nexport class NotBinaryHeap { pop() { return 1; } }\n');
        // appended at the end of the file (where a new class or .d.ts block lands)
        assert.equal(pinHolds(Buffer.concat([buf, tail]), spec), true);
        // inserted right before the start anchor (where a roster line lands)
        assert.equal(pinHolds(Buffer.concat([buf.subarray(0, s), add, buf.subarray(s)]), spec), true);
        // inserted right after the end anchor's bytes, and all three at once
        const afterEnd = e + Buffer.byteLength(spec.end);
        assert.equal(pinHolds(Buffer.concat([buf.subarray(0, afterEnd), add, buf.subarray(afterEnd)]), spec), true);
        assert.equal(pinHolds(Buffer.concat([buf.subarray(0, s), add, buf.subarray(s, afterEnd), add, buf.subarray(afterEnd), tail]), spec), true);
        // the byte just before the region is outside it
        const before = Buffer.from(buf);
        before[s - 1] ^= 1;
        assert.equal(pinHolds(before, spec), true);
    });

    test('control: a ' + spec.file + ' anchor that occurs 0 or 2 times throws (never a pass, never a fail)', () => {
        const buf = live();
        for (const [name, anchor] of [['start', spec.start], ['end', spec.end]]) {
            // 2 times: the anchor text once more at the end of the file
            const twice = Buffer.concat([buf, Buffer.from('\n' + anchor + '\n', 'latin1')]);
            assert.throws(() => pinHolds(twice, spec), new RegExp(name + ' anchor .* occurs 2 time\\(s\\), want exactly 1'));
            // 0 times: one byte of the anchor changed
            const at = anchorAt(buf, anchor, name);
            const none = Buffer.from(buf);
            none[at + Buffer.byteLength(anchor) - 1] ^= 1;
            assert.throws(() => pinHolds(none, spec), new RegExp(name + ' anchor .* occurs 0 time\\(s\\), want exactly 1'));
        }
        // the anchors swapped in order (end before start) is refused too
        assert.throws(() => region(buf, { file: spec.file, start: spec.end, end: spec.start }), /is not after the start anchor/);
    });
}

// ---- (4) the skip rule of row (2) ------------------------------------------------------------------
const gitOk = gitShow(PIN_REF, 'LogN.js');
test('skip rule: an absent commit and a missing git binary skip with a reason; a missing path throws', { skip: gitOk.skip || false }, () => {
    const absent = gitShow('0123456789abcdef0123456789abcdef01234567', 'LogN.js');
    assert.equal(absent.buf, undefined);
    assert.equal(absent.skip, 'commit 0123456789abcdef0123456789abcdef01234567 is absent (shallow clone): git cat-file -e exits 1');
    const noGit = gitShow(PIN_REF, 'LogN.js', 'git-binary-that-does-not-exist-lite-logn');
    assert.deepEqual(noGit, { skip: 'git is missing' });
    // the commit is there but the path is not: a real failure, not a skip
    assert.throws(() => gitShow(PIN_REF, 'NoSuchFile.js'), /^Error: git show failed \(\d+\): /);
    // and the happy path returns bytes, no skip
    assert.equal(gitOk.skip, undefined);
    assert.equal(sha(gitOk.buf), SPECS[0].fileSha256);
});
