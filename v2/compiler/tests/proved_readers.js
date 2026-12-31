'use strict';
// Spec 26.70, the readers of files in v2/lib that are proved, kept proved. A change that loses the proof of one is red here.
//  1. each reader named below is proved never to stop, whatever bytes it is given;
//  2. the same readers with one planted fault are refused, at the line of the fault and for its reason: a number that
//     wraps, a read past the end. So the green of 1 is an answer, not silence.
// A reader taken from this list has lost its proof: say so in the ledger, do not only take it out.
// usage: node v2/compiler/tests/proved_readers.js KON CLANG Z3   (KON_TEST_JOBS: how many proofs at a time, 3)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [konArg, clangArg, z3Arg] = process.argv.slice(2);
assert.ok(konArg && clangArg && z3Arg, 'usage: node v2/compiler/tests/proved_readers.js KON CLANG Z3');
if (process.platform !== 'win32') {
    console.log('proved-readers: --prove is for windows-x86_64 on Windows: SKIP');
    process.exit(0);
}
const kon = path.resolve(konArg);
const root = path.resolve(__dirname, '../../..');
fs.mkdirSync(path.join(root, 'target'), { recursive: true });
const work = fs.mkdtempSync(path.join(process.env.KON_TEST_DIR || path.join(root, 'target'), 'proved-readers-'));
const env = { ...process.env, KON_CC: path.resolve(clangArg), KON_Z3: path.resolve(z3Arg) };

const range = 'an index or a slice may be out of range';
const wraps = 'arithmetic may wrap';
// file: its readers and faults; a fault is [the reader it is in, what is refused, the text there is, the text put in
// its place, the text of the line that is refused when that is another one].
const files = {
    audio: {
        readers: ['wavChunks', 'pcm16Into', 'pcm8Into', 'pcm24Into', 'pcm32Into', 'float32Into', 'float64Into', 'lawInto', 'wavFind', 'wavDecode'],
        faults: {
            'the head of a chunk is a byte short': ['wavChunks', range, 'if data.length - pos < 8 {', 'if data.length - pos < 7 {', 'func readU32LE('],
            'the size of a chunk is not looked at': ['wavChunks', wraps, '        if count > data.length - pos { return err(AudioError.Truncated) }\n', '', '        pos += count\n'],
            'twice as many samples as there are': ['pcm16Into', range, 'if i >= bytes.length / 2 {', 'if i >= bytes.length {', 'func readU16LE('],
            'one sample too many': ['pcm8Into', range, 'if i >= bytes.length {', 'if i > bytes.length {', '- 128.0) / 128.0\n'],
            'samples of three bytes, the last one short': ['pcm24Into', range, 'bytes.length - at < 3 {', 'bytes.length - at < 2 {', 'bytes[at + 2]'],
            'samples of eight bytes, counted by four': ['float64Into', range, 'if i >= bytes.length / 8 {', 'if i >= bytes.length / 4 {', 'func readU32LE('],
            'the long header is a byte short': ['wavFind', range, 'at.format > end - 40', 'at.format > end - 25', 'func readU16LE('],
            'a file of no bytes': ['wavFind', wraps, '    if end < 44 { return err(AudioError.Truncated) }\n', '', 'at.format > end - 16'],
            'the format is a byte short': ['wavFind', range, 'at.format > end - 16', 'at.format > end - 15', 'func readU16LE('],
            'the samples end one byte too late': ['wavDecode', range, 'data.slice(found.start, found.start + found.size)', 'data.slice(found.start, found.start + found.size + 1)'],
        },
    },
    image: {
        readers: ['pngChunk', 'pngHeader', 'clearFits'],
        faults: {
            'a chunk is a byte short': ['pngChunk', wraps, '|| data.length - pos < 12 {', '|| data.length - pos < 11 {', 'if size > data.length - pos - 12 {'],
            'a letter behind the smallest chunk': ['pngChunk', range, '!isLetter(data[pos + 7])', '!isLetter(data[pos + 12])'],
            'the place is not looked at': ['pngChunk', wraps, 'if pos > data.length || data.length - pos < 12 {', 'if data.length - pos < 12 {'],
            'a header of twelve bytes': ['pngHeader', range, '|| data.length - at < 13 {', '|| data.length - at < 12 {', 'if data[at + 10] != 0 || data[at + 11] != 0'],
            'three greys in five bytes': ['clearFits', range, 'return size == 6 && (depth == 16', 'return size >= 4 && (depth == 16'],
        },
    },
};

function run(args) {
    return new Promise((done, fail) => {
        execFile(kon, args, { cwd: work, env, timeout: 900000, maxBuffer: 64 << 20, windowsHide: true }, (error, stdout, stderr) => {
            if (error && typeof error.code !== 'number') { fail(error); return; }
            done({ status: error ? error.code : 0, text: stdout + stderr });
        });
    });
}
const read = name => fs.readFileSync(path.join(root, 'v2/lib', `${name}.kon`), 'utf8').replace(/\r\n/g, '\n');
// Every file `text` imports from its own folder, and what those import.
function beside(dir, text) {
    for (const [, other] of text.matchAll(/^import "([\w/]+)\.kon"/gm)) {
        const file = path.join(dir, `${other}.kon`);
        if (fs.existsSync(file)) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, read(other));
        beside(dir, read(other));
    }
}
const line = (text, part) => {
    const at = text.indexOf(part);
    assert.ok(at >= 0, `the reader changed: ${part}`);
    return text.slice(0, at).split('\n').length;
};
const lines = (text, part) => {
    const first = line(text, part);
    // The body of a small function that is read in place of its call.
    return part.startsWith('func ') ? [first, first + 1] : [first];
};

const tests = [];
// spec: 26.70/readers-of-files-that-are-proved-and
for (const [name, { readers, faults }] of Object.entries(files)) {
    tests.push([`std/${name}: ${readers}`, async () => {
        const r = await run(['check', path.join(root, 'v2/lib', `${name}.kon`), `--prove=decoder:${readers}`]);
        assert.equal(r.status, 0, r.text);
        assert.ok(r.text.includes(`K2-PROVE: ${readers.length} of ${readers.length} decoders proved never to stop`), r.text);
    }]);
    let n = 0;
    for (const [what, [reader, why, was, is, at]] of Object.entries(faults)) {
        const dir = path.join(work, `${name}-${n++}`);
        tests.push([`std/${name}, planted: ${what}`, async () => {
            const text = read(name);
            const start = text.indexOf(`func ${reader}(`);
            const end = text.indexOf('\n}\n', start);
            assert.ok(start >= 0 && end > start, `no ${reader} in std/${name}`);
            const body = text.slice(start, end);
            assert.equal(body.split(was).length, 2, `${reader} changed: ${was}`);
            const planted = text.slice(0, start) + body.replace(was, () => is) + text.slice(end);
            fs.mkdirSync(dir);
            fs.writeFileSync(path.join(dir, `${name}.kon`), planted);
            beside(dir, planted);
            // Those before it too: a reader is proved only when those it calls are.
            const asked = reader === 'wavDecode' ? readers : reader === 'wavFind' ? ['wavChunks', reader] : [reader];
            const r = await run(['check', path.join(dir, `${name}.kon`), `--prove=decoder:${asked}`]);
            assert.equal(r.status, 4, `must be refused\n${r.text}`);
            const said = [...r.text.matchAll(/K2-PROVE-002: (\w+) may stop: (.*?) at \S*?:(\d+)/g)].filter(m => m[1] === reader);
            const places = lines(planted, at || is);
            assert.ok(said.some(m => m[2] === why && places.includes(Number(m[3]))), `"${reader} may stop: ${why}" expected at line ${places}\n${r.text}`);
            assert.ok(r.text.includes(`K2-PROVE: ${asked.length - 1} of ${asked.length} decoders`), r.text);
        }]);
    }
}

(async () => {
    const only = process.env.KON_TEST_ONLY;
    const left = tests.filter(([name]) => !only || name.includes(only));
    const count = left.length;
    assert.ok(count > 0, 'no test has that name');
    let failed = 0;
    await Promise.all(Array.from({ length: Number(process.env.KON_TEST_JOBS) || 3 }, async () => {
        for (let next = left.shift(); next; next = left.shift()) {
            const from = Date.now();
            try { await next[1](); } catch (error) { failed++; console.log(`FAIL ${next[0]}: ${error.message.slice(0, 1500)}`); }
            if (process.env.KON_TEST_TIMES) console.log(`${next[0]}: ${Math.round((Date.now() - from) / 1000)} s`);
        }
    }));
    if (failed) { console.log(`proved-readers: ${failed} of ${count} failed (${work})`); process.exit(1); }
    fs.rmSync(work, { recursive: true, force: true });
    console.log(`proved-readers: ${count} of ${count} pass`);
})();
