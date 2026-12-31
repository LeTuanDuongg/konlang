// Compares json.kon with JavaScript's JSON.parse on random documents, and on those documents with random damage.
// usage: node v2/lib/check/json.js <kon> [seed] [rounds]    with KON_CC set if kon needs it.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const kon = path.resolve(process.argv[2]);
let state = BigInt(process.argv[3] || 1) * 2n + 1n;
const rounds = Number(process.argv[4] || 3000);
function random(limit) {
    state = (state * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number((state >> 33n) % BigInt(limit));
}
const pick = list => list[random(list.length)];

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-json-'));
const cli = path.join(work, 'cli.exe');
const built = spawnSync(kon, ['build', path.join(__dirname, 'json_cli.kon'), '-o', cli, '--release', '--link', path.resolve(__dirname, '../sys.c')], { encoding: 'utf8' });
assert.strictEqual(built.status, 0, built.stdout + built.stderr);

const pieces = ['a', 'é', 'ệ', '😀', '"', '\\', '/', '\n', '\r', '\t', '\b', '\f', '\u0000', '\u001f', ' ', ',', '{', '}', '[', ']', ':', ' ', '\u007f'];
function randomText() {
    let out = '';
    for (let left = random(8); left > 0; left--) out += pick(pieces);
    return out;
}
function randomNumber() {
    switch (random(8)) {
        case 0: return 0;
        case 1: return -random(1000);
        case 2: return random(1000000) / 1000;
        case 3: return (random(2000000) - 1000000) * 1e15;
        case 4: return random(1000000) * 1e-300;
        case 5: return Number.MIN_VALUE * (1 + random(100));
        case 6: return Number.MAX_VALUE / (1 + random(100));
        default: return (random(1 << 30) * (1 << 23) + random(1 << 23)) * Math.pow(2, random(200) - 100);
    }
}
function randomValue(depth) {
    const kind = depth > 5 ? random(5) : random(7);
    switch (kind) {
        case 0: return null;
        case 1: return random(2) === 0;
        case 2: return randomNumber();
        case 3: return randomNumber();
        case 4: return randomText();
        case 5: {
            const list = [];
            for (let left = random(5); left > 0; left--) list.push(randomValue(depth + 1));
            return list;
        }
        default: {
            const object = {};
            for (let left = random(5); left > 0; left--) object[randomText()] = randomValue(depth + 1);
            return object;
        }
    }
}
// Valid JSON in many spellings: spacing, \u escapes for anything, and repeated keys.
function spell(value) {
    const gap = () => pick(['', '', ' ', '\n', '\t', '\r\n']);
    if (Array.isArray(value)) return '[' + gap() + value.map(item => gap() + spell(item) + gap()).join(',') + gap() + ']';
    if (value !== null && typeof value === 'object') {
        const members = Object.keys(value).map(key => gap() + spell(key) + gap() + ':' + gap() + spell(value[key]) + gap());
        return '{' + members.join(',') + gap() + '}';
    }
    if (typeof value !== 'string') return JSON.stringify(value);
    if (random(3) !== 0) return JSON.stringify(value);
    let out = '"';
    for (let at = 0; at < value.length; at++) out += '\\u' + value.charCodeAt(at).toString(16).padStart(4, random(2) ? '0' : '0');
    return out + '"';
}
function damage(text) {
    const bytes = [...text];
    const damagePieces = ['"', '\\', ',', ':', '{', '}', '[', ']', '0', '-', '.', 'e', 'x', '\n', 'tru', 'null', '\\u', '\\ud83d', '01'];
    for (let left = 1 + random(3); left > 0; left--) {
        const at = random(bytes.length + 1);
        const action = random(3);
        if (action === 0) bytes.splice(at, 1);
        else if (action === 1) bytes.splice(at, 0, pick(damagePieces));
        else bytes[Math.min(at, Math.max(bytes.length - 1, 0))] = pick(damagePieces);
    }
    return bytes.join('');
}

// JavaScript takes half a surrogate pair and turns too large a number into Infinity; json.kon refuses both, by design.
function outsideOurLimits(parsed, text) {
    if (/\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F])|(?<!\\u[dD][89abAB][0-9a-fA-F]{2})\\u[dD][c-fC-F]/.test(text)) return true;
    return JSON.stringify(parsed).includes('null') && /[0-9][eE]\+?[0-9]{3}|[0-9]{300}/.test(text);
}

const input = path.join(work, 'in.json'), output = path.join(work, 'out.json');
let validChecked = 0, damagedAccepted = 0, damagedRefused = 0, skipped = 0;
function run(text) {
    fs.writeFileSync(input, text);
    const done = spawnSync(cli, [input, output], { encoding: 'utf8' });
    assert.ok(done.status === 0 || done.status === 1, `exit ${done.status} on ${JSON.stringify(text)}`);
    return done.status === 0;
}
for (let round = 0; round < rounds; round++) {
    const text = spell(randomValue(0));
    const wanted = JSON.parse(text);
    assert.ok(run(text), `refused valid JSON: ${JSON.stringify(text)}`);
    const written = fs.readFileSync(output, 'utf8');
    assert.deepStrictEqual(JSON.parse(written), wanted, `changed ${JSON.stringify(text)} into ${JSON.stringify(written)}`);
    validChecked++;

    const broken = damage(text);
    let parsed, accepted = true;
    try { parsed = JSON.parse(broken); } catch { accepted = false; }
    if (accepted && outsideOurLimits(parsed, broken)) { skipped++; continue; }
    const ours = run(broken);
    assert.strictEqual(ours, accepted, `JavaScript ${accepted ? 'accepts' : 'refuses'} ${JSON.stringify(broken)}`);
    if (accepted) {
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(output, 'utf8')), parsed, `changed ${JSON.stringify(broken)}`);
        damagedAccepted++;
    } else {
        damagedRefused++;
    }
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`${validChecked} valid documents kept their value; ${damagedRefused} damaged ones refused and ${damagedAccepted} still valid, as JavaScript; ${skipped} outside our limits`);
