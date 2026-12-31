'use strict';

// node v2/compiler/tests/track_l_taint.js KON CLANG
// Verifies Track L (T1+T2): --strict-taint, @sanitize, and K2-TAINT-001 enforcement across
// direct flows, aliasing, string mutation, struct-wrapped taint, and multi-hop wrappers.
// spec: 26.48/sanitize-function-its-result-counts-as-checked
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const clang = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-track-l-'));
const env = { ...process.env, KON_CC: clang };

function runKon(args) {
    return spawnSync(kon, args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
}

try {
    const cShim = path.join(work, 'taint_shim.c');
    fs.writeFileSync(
        cShim,
        '#include <stdint.h>\nint64_t kon_taint_source_id(void) { return 42; }\nvoid kon_taint_sink_exec(int64_t v) { (void)v; }\n'
    );

    // 1. Positive: clean constant and @sanitize-cleaned flow pass --strict-taint at O0 and O2!
    const posSrc = path.join(work, 'sanitized_ok.kon');
    fs.writeFileSync(
        posSrc,
        `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)

@sanitize
func sanitizeId(raw: i64): i64 {
    if raw < 0 { return 0 }
    return raw % 100
}

func main(): i32 {
    var raw: i64 = 0
    unsafe { raw = kon_taint_source_id() }
    let clean = sanitizeId(raw)
    unsafe {
        kon_taint_sink_exec(7)
        kon_taint_sink_exec(clean)
    }
    return 0
}
`
    );
    for (const flags of [[], ['--release']]) {
        const exe = path.join(work, `san_${flags.length}.exe`);
        const r = runKon(['build', posSrc, '--strict-taint', '-o', exe, '--link', cShim, ...flags]);
        assert.equal(r.status, 0, `expected sanitized build to pass:\n${r.stdout}${r.stderr}`);
        const runExe = spawnSync(exe, [], { encoding: 'utf8', windowsHide: true });
        assert.equal(runExe.status, 0);
    }

    // 2. Adversarial negatives: ALL must fail closed with K2-TAINT-001 under --strict-taint!
    const negatives = [
        [
            'direct-source-to-sink',
            `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)
func main(): i32 {
    unsafe {
        let raw = kon_taint_source_id()
        kon_taint_sink_exec(raw)
    }
    return 0
}
`,
        ],
        [
            'local-aliasing-reassign',
            `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)
func main(): i32 {
    var a: i64 = 0
    unsafe { a = kon_taint_source_id() }
    let b = a + 10
    var c: i64 = 0
    c = b
    unsafe { kon_taint_sink_exec(c) }
    return 0
}
`,
        ],
        [
            'struct-wrapped-taint',
            `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)
struct Packet derive(Copy) { payload: i64 }
func main(): i32 {
    var raw: i64 = 0
    unsafe { raw = kon_taint_source_id() }
    let pkt = Packet { payload: raw }
    unsafe { kon_taint_sink_exec(pkt.payload) }
    return 0
}
`,
        ],
        [
            'multi-hop-wrapper',
            `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)
func hop2(v: i64) {
    unsafe { kon_taint_sink_exec(v) }
}
func hop1(v: i64) {
    hop2(v)
}
func fetch(): i64 {
    var r: i64 = 0
    unsafe { r = kon_taint_source_id() }
    return r
}
func main(): i32 {
    let x = fetch()
    hop1(x)
    return 0
}
`,
        ],
        [
            'string-append-mutation',
            `extern "C" func kon_taint_source_id(): i64
extern "C" func kon_taint_sink_exec(v: i64)
func main(): i32 {
    var raw: i64 = 0
    unsafe { raw = kon_taint_source_id() }
    var buf: List<i64> = list[]
    buf.add(raw)
    let leaked = buf[0]
    unsafe { kon_taint_sink_exec(leaked) }
    return 0
}
`,
        ],
    ];

    for (const [name, src] of negatives) {
        const p = path.join(work, `neg_${name}.kon`);
        fs.writeFileSync(p, src);
        // Without --strict-taint, plain check passes (opt-in contract).
        const rPlain = runKon(['check', p]);
        assert.equal(rPlain.status, 0, `expected plain check (without --strict-taint) to pass for ${name}:\n${rPlain.stdout}${rPlain.stderr}`);
        // With --strict-taint, MUST fail closed with K2-TAINT-001!
        const rStrict = runKon(['check', p, '--strict-taint']);
        assert.notEqual(rStrict.status, 0, `expected --strict-taint to reject ${name}`);
        assert.match(rStrict.stdout + rStrict.stderr, /K2-TAINT-001/, `missing K2-TAINT-001 for ${name}:\n${rStrict.stdout}${rStrict.stderr}`);
        // Also verify --json parity on Track L!
        const rJson = runKon(['check', p, '--strict-taint', '--json']);
        assert.notEqual(rJson.status, 0);
        const parsed = JSON.parse(rJson.stdout);
        assert.equal(parsed.diagnostics[0].code, 'K2-TAINT-001');
    }

    console.log(`Track L taint tracking: PASS (@sanitize O0/O2 + ${negatives.length} adversarial K2-TAINT-001 rejections + --json parity)`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
