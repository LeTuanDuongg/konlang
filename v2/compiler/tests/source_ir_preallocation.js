'use strict';

// These seven native fixtures compile the ownership implementation itself.
// V1 has neither List.filled nor reserve, nor slices in an `extern` signature (the
// kon_hw_sha256_blocks intrinsic of the digest generator). Keep the original reject in the
// report. Require exact V1/V2 agreement on an independently expanded copy.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const files = new Set(['backend-certification','effect-budget','ir-byte-budget','own-check','own-digest','own-lower','source-ir']
    .map(name => 'v2/compiler/tests/fixtures/native-'+name+'.kon'));
const group = 'ownership-list-preallocation';
const checker = 'v2/ownership/own_check_v2.kon';
const attrs = 'v2/compiler/llvm_attrs_v2.kon';
const nativeEmitter = 'v2/compiler/llvm_native_v2.kon';
const digestGen = 'v2/ownership/own_digest_gen_v2.kon';
const hwExtern = 'extern "C" func kon_hw_sha256_blocks(data:ViewSlice<u8>, state:EditSlice<u8>):i32';
function isPreallocation(file, output) {
    if (!files.has(file)) return false;
    const [tag, code, from, to, notes, length, ...bytes] = output.trimEnd().split('\n');
    if (tag !== 'error' || notes !== '0' || +length !== bytes.length) return false;
    // The lower-only fixture now reaches the caller cache before the bits helper.
    const cache = file === 'v2/compiler/tests/fixtures/native-own-lower.kon' && code === '8';
    // The digest generator's hardware SHA-256 intrinsic takes slices, which V1 cannot declare (code 22).
    const hw = code === '22';
    if (!cache && !hw && code !== '3') return false;
    const owner = hw ? digestGen : cache ? 'v2/ownership/own_v2.kon' : checker;
    const source = fs.readFileSync(path.join(root,owner));
    const start = hw ? source.indexOf(hwExtern) + 'extern "C" func kon_hw_sha256_blocks(data:'.length
        : source.indexOf(cache ? 'cached_stack.reserve(src_cached.length)' : 'List<bool>.filled(n, value)');
    const member = hw ? 'ViewSlice<u8>' : cache ? 'cached_stack.reserve' : 'List<bool>.filled';
    if (hw && source.indexOf(hwExtern) < 0) return false;
    if (start < 0 || +from !== start || +to !== start+member.length) return false;
    const reported = Buffer.from(bytes.map(Number)).toString();
    return path.toNamespacedPath(reported) === path.toNamespacedPath(fs.realpathSync.native(path.join(root,owner)));
}
function expanded(rel, text) {
    // Only omit the audited capacity hints in the V1 mirror. Keep the
    // calculations and the exact count checks so source drift fails closed.
    for (const [file,hint,count] of [
        ['v2/ownership/own_digest_v2.kon','tail.reserve(128)',1],
        ['v2/ownership/own_digest_gen_v2.kon','bytes.reserve(cap)',2],
        ['v2/ownership/own_digest_gen_v2.kon','bytes.reserve(4160)',1],
        ['v2/ownership/own_v2.kon','cached_stack.reserve(src_cached.length)',1],
        [checker,'out.reserve((s.list).length)',1],
        [attrs,'summaries.reserve(m.declarations.length)',1],
        [attrs,'callees.reserve(m.declarations.length)',1],
    ]) {
        if (rel !== file) continue;
        assert.equal(text.split(hint).length,count+1,hint);
        text=text.replaceAll(hint,'');
    }
    if (rel === digestGen) {
        // The V1 mirror runs the portable SHA-256 only: no intrinsic, the hardware path reports itself unavailable.
        for (const [hint,count] of [[hwExtern+'\n',1],['can=kon_hw_sha256_blocks(bytes.slice(0,0),hw.editSlice(0,32))',1],
            ['let done=kon_hw_sha256_blocks(s.bytes.slice(0,s.bytes.length),s.hw.editSlice(0,32))',1]]) {
            assert.equal(text.split(hint).length,count+1,hint);
        }
        text=text.replace(hwExtern+'\n','').replace('can=kon_hw_sha256_blocks(bytes.slice(0,0),hw.editSlice(0,32))','can=0')
            .replace('let done=kon_hw_sha256_blocks(s.bytes.slice(0,s.bytes.length),s.hw.editSlice(0,32))','let done=0');
    }
    if (rel !== checker && rel !== attrs && rel !== nativeEmitter) return text;
    if (rel === checker) {
        const inline='site:List<u64>.filled(n,0)';
        assert.equal(text.split(inline).length,2,inline);
        text=text.replace(inline,'site:take site').replace('var  state:Moves=Moves{',
            'var site:List<u64> =List<u64>.filled(n,0)\n    var  state:Moves=Moves{');
    }
    const patterns = rel === attrs ? [
        ['var unsafe_types: List<bool> = List<bool>.filled(m.types.length, false)', 'unsafe_types', 'bool', 'm.types.length', 'false'],
        ['var decl_fn: List<u64> = List<u64>.filled(m.declarations.length, 0)', 'decl_fn', 'u64', 'm.declarations.length', '0'],
        ['var is_addr: List<bool> = List<bool>.filled(f.events.length, false)', 'is_addr', 'bool', 'f.events.length', 'false'],
        ['var memo: List<u8> = List<u8>.filled(m.types.length * 64, 0)', 'memo', 'u8', 'm.types.length * 64', '0'],
    ] : rel === nativeEmitter ? [
        ...['block_counts','block_starts','block_next'].map(name =>
            ['var '+name+':List<u64> =List<u64>.filled(n_blocks+1,0)',name,'u64','n_blocks+1','0']),
        ['var block_events:List<u64> =List<u64>.filled(ev_total,0)','block_events','u64','ev_total','0'],
    ] : [
        ['return List<bool>.filled(n, value)', 'outputBits', 'bool', 'n', 'value'],
        ['var starts:List<u64> =List<u64>.filled(groups+1,0)', 'starts', 'u64', 'groups+1', '0'],
        ['var next:List<u64> =List<u64>.filled(groups+1,0)', 'next', 'u64', 'groups+1', '0'],
        ['var list:List<u64> =List<u64>.filled(total,0)', 'list', 'u64', 'total', '0'],
        ['var sites:List<u64> =List<u64>.filled(n*b.blocks,0)', 'sites', 'u64', 'n*b.blocks', '0'],
        ['var site:List<u64> =List<u64>.filled(n,0)', 'site', 'u64', 'n', '0'],
    ];
    if (rel === attrs) {
        // The type-facts memo is cleared again with the same fill.
        const again = '    memo = List<u8>.filled(m.types.length * 64, 0)';
        assert.equal(text.split(again).length, 2, again);
        text = text.replace(again, '    memo = list[]\n    var refill_memo:u64=0\n    while refill_memo<m.types.length * 64 { memo.add(0)\n        refill_memo=refill_memo+1\n    }');
    }
    for (const [expression, name, type, count, value] of patterns) {
        assert.equal(text.split(expression).length, 2, expression);
        const step = 'fill_'+name;
        text = text.replace(expression, 'var '+name+':List<'+type+'> =list[]\n    var '+step+':u64=0\n    while '+step+'<'+count+
            ' { '+name+'.add('+value+')\n        '+step+'='+step+'+1\n    }'+(expression.startsWith('return ') ? '\n    return take '+name : ''));
    }
    return text;
}
function verify(bridge, native, cases) {
    const scratch = fs.mkdtempSync(path.join(root,'target/ir-preallocation-'));
    const copied = new Set();
    function mirror(rel) {
        if (copied.has(rel)) return;
        assert(rel.startsWith('v2/') && !rel.includes('..') && rel.endsWith('.kon'), rel);
        copied.add(rel);
        const text = expanded(rel, fs.readFileSync(path.join(root,rel),'utf8'));
        const dest = path.join(scratch,rel);
        fs.mkdirSync(path.dirname(dest), {recursive:true});
        fs.writeFileSync(dest,text);
        for (const [, name] of text.matchAll(/^import\s+"([^"]+\.kon)"/gm)) {
            if (!name.startsWith('std/')) mirror(path.posix.join(path.posix.dirname(rel),name));
        }
    }
    try {
        for (const entry of cases) {
            assert(isPreallocation(entry.file,entry.reference.stdout));
            mirror(entry.file);
            const file = path.join(scratch,entry.file);
            const outputs = [bridge,native].map(exe => {
                const res = spawnSync(path.resolve(exe),[file],{cwd:root, env:{...process.env,KON_OWN_FILE:file},encoding:'utf8',timeout:60000});
                assert.ifError(res.error);
                assert.equal(res.status,0,res.stderr);
                const result = res.stdout.replace(/\r\n/g,'\n').trimEnd();
                assert.match(result,/^ok(\n\d+){4}$/,entry.file+': '+result.slice(0,80));
                return result;
            });
            assert.equal(outputs[0],outputs[1],entry.file);
        }
        assert(copied.has(checker));
        console.log(cases.length+' expanded ownership fixtures match both source snapshots');
    } finally { fs.rmSync(scratch, {recursive:true,force:true}); }
}
module.exports = { isPreallocation, verify, group };
