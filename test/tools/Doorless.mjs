/**
 * @zakkster/lite-logn -- control builds of BPlusTree for the allocation gates. Repo-only test tooling: not
 * shipped, reads no file, starts no process. Takes the text of LogN.js, returns a changed text.
 *
 * `set`, `delete`, `has` and `rank` are small doors: they park their numbers in `_sF64` and end in the one line
 * `return this._x();`, a call without arguments (decisions/0024-bplustree.md).
 *   doorlessBuild(source)        all four doors gone: that line is replaced by the body of `_x`, as a block.
 *                                Same answers, but the method is too large to inline, so its caller boxes.
 *   argumentBuild(source, door)  that one door stays, but hands its numbers to the body as arguments.
 *                                Same answers; where V8 does not inline the body too, the door boxes.
 * Every text that is replaced has to occur EXACTLY ONCE in the class, else it throws: a changed class makes the
 * gate red instead of leaving its controls without teeth.
 */

const HEAD = 'export class BPlusTree {\n';
const METHOD_CLOSE = '\n    }\n';
const DOORS = [['set', '_put'], ['delete', '_remove'], ['has', '_has'], ['rank', '_rank']];

const ARGUMENT_EDITS = {
    delete: [
        ['        this._sF64[0] = key;\n        return this._remove();\n', '        return this._remove(key);\n'],
        ['    _remove() {\n        const key = this._sF64[0];\n', '    _remove(key) {\n'],
    ],
    has: [
        ['        this._sF64[0] = key;\n        return this._has();\n', '        return this._has(key);\n'],
        ['    _has() {\n        const key = this._sF64[0];\n', '    _has(key) {\n'],
    ],
    rank: [
        ['        this._sF64[0] = x;\n        return this._rank();\n', '        return this._rank(x);\n'],
        ['    _rank() {\n        const x = this._sF64[0];\n', '    _rank(x) {\n'],
    ],
    set: [
        ['        const s = this._sF64;\n        s[0] = key;\n        s[1] = value;\n        return this._put();\n',
            '        return this._put(key, value);\n'],
        // the split body still reads the two slots
        ['    _put() {\n        const key = this._sF64[0], value = this._sF64[1];\n',
            '    _put(key, value) {\n        this._sF64[0] = key;\n        this._sF64[1] = value;\n'],
    ],
};

function onlyAt(text, find, what) {
    const n = text.split(find).length - 1;
    if (n !== 1) throw new Error('[Doorless] ' + what + ' occurs ' + n + ' times, need exactly 1');
    return text.indexOf(find);
}

// Runs `edit` on the text of the class alone; everything outside it stays byte for byte.
function inClass(source, edit) {
    const from = onlyAt(source, HEAD, 'the head of BPlusTree');
    const end = source.indexOf('\n}\n', from);
    if (end < 0) throw new Error('[Doorless] the end of BPlusTree is missing');
    return source.slice(0, from) + edit(source.slice(from, end)) + source.slice(end);
}

export function doorlessBuild(source) {
    return inClass(source, (cls) => {
        for (const [door, name] of DOORS) {
            const head = '\n    ' + name + '() {\n';
            const start = onlyAt(cls, head, 'the head of ' + name) + head.length;
            const body = cls.slice(start, cls.indexOf(METHOD_CLOSE, start) + 1);
            const call = '        return this.' + name + '();\n';
            const at = onlyAt(cls, call, 'the call in ' + door);
            cls = cls.slice(0, at) + '        {\n' + body + '        }\n' + cls.slice(at + call.length);
        }
        return cls;
    });
}

export function argumentBuild(source, door) {
    const edits = Object.hasOwn(ARGUMENT_EDITS, door) ? ARGUMENT_EDITS[door] : null;
    if (edits === null) throw new Error('[Doorless] no argument build for ' + String(door));
    return inClass(source, (cls) => {
        for (const [find, put] of edits) {
            const at = onlyAt(cls, find, 'the ' + door + ' line ' + JSON.stringify(find));
            cls = cls.slice(0, at) + put + cls.slice(at + find.length);
        }
        return cls;
    });
}
