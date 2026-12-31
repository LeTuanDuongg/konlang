'use strict';
// spec: 11/required-codes-classes-numbers-are-illustrative-stable, 11/k2-syn-001-semicolon-or-multiple-statements
// spec: 11/k2-syn-002-missing-newline-block-separator, 11/k2-flow-001-a-statement-after-one
// spec: 11/k2-syn-003-legacy-fn-let-mut, 11/k2-type-001-empty-collection-cannot-infer
// spec: 11/k2-type-002-incompatible-assignment-or-argument, 11/k2-alias-001-cyclic-alias-expansion-including
// spec: 11/k2-overload-001-more-than-one-overload, 11/k2-overload-002-no-overload-of-the
// spec: 11/k2-context-001-a-context-parameter-that, 11/k2-alias-002-duplicate-type-name-or
// spec: 11/k2-own-001-move-from-already-moved, 11/k2-own-002-named-non-copy-affine
// spec: 11/k2-call-001-edit-argument-missing-edit, 11/k2-defer-001-deferred-action-outlives-owner
// spec: 11/k2-const-001-invalid-impure-unbounded-or, 11/k2-borrow-001-overlapping-shared-exclusive-loans
// spec: 11/k2-borrow-002-attempted-edit-of-immutable, 11/k2-borrow-003-illegal-returned-origin-escape
// spec: 11/k2-text-001-ambiguous-legacy-string-length, 11/k2-gen-001-ambiguous-generic-substitution-ask
// spec: 11/k2-iface-001-missing-overlapping-interface-conformance, 11/k2-match-001-non-exhaustive-match-name
// spec: 11/k2-match-002-arm-after-an-unguarded, 11/k2-match-003-bare-enum-variant-name
// spec: 11/k2-ffi-001-unsupported-c-abi-shape, 11/k2-unsafe-001-raw-foreign-operation-outside
// spec: 11.1/kon-explain-k2-borrow-001-prints-a, 11.1/required-cli-contract
// spec: 11.1/kon-explain-code-prints-a-concise-title, 11.1/kon-explain-format-json-code-emits-machine
// spec: 11.1/all-stable-compiler-codes-in-11-must
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const compiler = path.resolve(process.argv[2]);
// explain_command.js KON [Z3]: the example of a proved @schedule needs z3, which may not lie beside the compiler.
if (process.argv[3]) process.env.KON_Z3 = path.resolve(process.argv[3]);
function explain(args) {
    const result = spawnSync(compiler, ['explain', ...args], {
        encoding: 'utf8', timeout: 10000,
        env: { ...process.env, KON_CC: 'missing-compiler', PATH: '' }
    });
    assert.ifError(result.error);
    return result;
}
const listing = explain(['--list', '--format', 'json']);
assert.equal(listing.status, 0, listing.stdout + listing.stderr);
assert.equal(listing.stderr, '');
const entries = JSON.parse(listing.stdout);
assert.ok(entries.length >= 82, `${entries.length} entries`);
const codes = entries.map(e => e.code);
assert.deepEqual(codes, [...codes].sort());
const fields = ['code', 'title', 'summary', 'why', 'invalid_examples', 'valid_examples', 'fixes', 'category', 'since'];
for (const entry of entries) for (const field of fields) assert.ok(Object.hasOwn(entry, field), `${entry.code}: ${field}`);
const single = explain(['--format', 'json', 'K2-BORROW-001']);
assert.equal(single.status, 0, single.stdout + single.stderr);
assert.deepEqual(JSON.parse(single.stdout), entries.find(e => e.code === 'K2-BORROW-001'));
const text = explain(['K2-BORROW-001']);
assert.equal(text.status, 0, text.stdout + text.stderr);
assert.match(text.stdout, /K2-BORROW-001/);
assert.match(text.stdout, /VALID/);
assert.match(text.stdout, /INVALID/);
const plainList = explain(['--list']);
assert.equal(plainList.status, 0, plainList.stderr);
assert.deepEqual(plainList.stdout.trim().split(/\r?\n/), codes);
for (const args of [[], ['unknown'], ['--format', 'xml', 'K2-BORROW-001'], ['--list', 'K2-BORROW-001'], ['K2-BORROW-001', 'K2-BORROW-002']]) {
    const rejected = explain(args);
    assert.equal(rejected.status, 2, JSON.stringify(args));
    assert.equal(rejected.stdout, '');
    assert.match(rejected.stderr, /Available codes:/);
}
console.log(`kon explain: ${entries.length} bundled codes, JSON schema and sorted lists; invalid commands use stderr; no external tool required`);
// Spec 11.1: no code ships without an entry. Every code spelled in a source of the compiler or the checker has one.
const root=path.resolve(__dirname,'../../..'),spelled=new Set();
for(const folder of ['v2/compiler','v2/ownership','v2/ownership/tools'])for(const name of fs.readdirSync(path.join(root,folder))){
    // The two files left from the V1 compiler are not part of Kon.
    if(!name.endsWith('.kon')||folder==='v2/compiler'&&['cli.kon','source_ir.kon'].includes(name))continue;
    for(const [code] of fs.readFileSync(path.join(root,folder,name),'utf8').matchAll(/K2-[A-Z0-9]+-\d{3}/g))spelled.add(code);
}
assert(spelled.size>70,`only ${spelled.size} codes found in the sources`);
assert.deepEqual([...spelled].filter(code=>!codes.includes(code)).sort(),[],'codes without an entry in v2/diagnostics/catalog.json');
const catalog=require('../../diagnostics/catalog.json');
const inventory=require('../../conformance/inventory.json').cases;
const observed=new Map(),toolScenarios=new Set(),folders=[];
process.on('exit',()=>folders.forEach(folder=>fs.rmSync(folder,{recursive:true,force:true})));
let examples=0;
for(const entry of catalog.entries)for(const kind of ['valid_examples','invalid_examples'])for(const example of entry[kind]){
    const file=path.resolve(__dirname,'../../diagnostics',example.file);
    const bundled=entries.find(e=>e.code===entry.code)[kind].find(e=>e.name===path.basename(file));
    assert.equal(bundled.source,fs.readFileSync(file,'utf8'),'installed example must match the frozen fixture');
    if(!file.endsWith('.kon')){toolScenarios.add(path.basename(file));continue;}
    if(!observed.has(file)){
        // An example with a kon.toml of its own is checked in a folder of its own.
        let checked=file;
        if(example.project){
            const folder=fs.mkdtempSync(path.join(os.tmpdir(),'kon-explain-'));
            folders.push(folder);
            checked=path.join(folder,path.basename(file));
            fs.copyFileSync(file,checked);
            fs.copyFileSync(path.resolve(__dirname,'../../diagnostics',example.project),path.join(folder,'kon.toml'));
        }
        const run=spawnSync(compiler,['check',checked,...entry.check||[]],{encoding:'utf8',windowsHide:true,timeout:30000});
        assert.ifError(run.error);observed.set(file,run);
    }
    const run=observed.get(file),output=run.stdout+run.stderr;
    if(kind==='valid_examples')assert.equal(run.status,0,`${entry.code}: ${output}`);
    else {
        // 12: a rule of the project or of a script, not of the language.
        assert([2,3,4,12].includes(run.status),`${entry.code}: ${output}`);
        const fixture=inventory.find(c=>path.basename(c.file||'')===path.basename(file));
        // The frozen fixture explicitly permits OWN-004 before DEFER-003 for the return case.
        const alternatives=fixture?.codes?.includes(entry.code)?[...fixture.codes]:[];
        const causal=entry.classification_note||'';
        for(const code of ['K2-OWN-001','K2-BORROW-001','K2-TYPE-002'])if(causal.includes(code))alternatives.push(code);
        const codes=output.match(/K2-[A-Z0-9]+-\d{3}/g)||[];
        assert(codes.some(code=>code===entry.code||alternatives.includes(code)),`${entry.code}: ${output}`);
        // The place is a line of kon.toml, or there is none: the one problem of a whole program.
        if(entry.code==='K2-APP-002')assert.match(output,/kon\.toml: line \d+:/);
        else if(entry.code!=='K2-CORE-001')assert(new RegExp(path.basename(file).replace(/\./g,'\\.')+':\\d+:\\d+').test(output),output);
    }
    for(const code of output.match(/K2-[A-Z0-9]+-\d{3}/g)||[])assert(codes.includes(code),`uncatalogued emitted diagnostic ${code}`);
    examples++;
}
console.log(`kon explain examples: ${examples}/${examples} source examples (${observed.size} unique) checked by the real CLI; ${toolScenarios.size} formatter scenarios require their separate gates`);
