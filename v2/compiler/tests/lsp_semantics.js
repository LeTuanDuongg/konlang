'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const compiler = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(path.resolve(__dirname,'../../../target'),'lsp-semantics-'));
const file = path.join(work,'main.kon');
const disk = 'func main() {}\n';
fs.writeFileSync(file,disk);
const uri = require('node:url').pathToFileURL(file).href;
function frame(value) {
    const body = Buffer.from(JSON.stringify(value));
    return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
}
const request = (id, method) => ({jsonrpc:'2.0', id, method, params:{}});
function diagnostics(text) {
    const run = spawnSync(compiler, ['lsp'], {input:Buffer.concat([
        frame(request(1, 'initialize')),
        frame({jsonrpc:'2.0',method:'textDocument/didOpen',params:{textDocument:{uri,version:1,text}}}),
        frame(request(2, 'shutdown')), frame({jsonrpc:'2.0',method:'exit'}),
    ]), timeout:20000, windowsHide:true});
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stdout.toString()+run.stderr.toString());
    assert.equal(run.stderr.length, 0);
    let bytes = run.stdout;
    let notified=false;
    while(bytes.length) {
        const end = bytes.indexOf('\r\n\r\n');
        assert(end >= 0);
        const size = Number(/^Content-Length: (\d+)$/.exec(bytes.subarray(0,end).toString())[1]);
        const value = JSON.parse(bytes.subarray(end+4,end+4+size).toString());
        if(value.method === 'textDocument/publishDiagnostics') { notified=true; if(value.params.diagnostics.length) return value.params.diagnostics; }
        bytes = bytes.subarray(end+4+size);
    }
    assert(notified,'no diagnostics notification');
    return [];
}
const typed = diagnostics('// 🐈\r\nfunc main():i32 {\r\n    let x:bool = 42\r\n    return 0\r\n}\r\n');
assert.equal(typed.length,1);
assert.equal(typed[0].code,'K2-TYPE-002');
assert.deepEqual(typed[0].range.start,{line:2,character:17});
assert(typed[0].range.end.character > typed[0].range.start.character);
const moved = diagnostics('func consume(value:String) {}\nfunc main() {\n    let value=String("owned")\n    consume(take value)\n    consume(take value)\n}\n');
const move = moved.find(value => value.code === 'K2-OWN-001');
assert(move, JSON.stringify(moved));
assert.equal(move.range.start.line,4);
const conflict = diagnostics(fs.readFileSync(path.join(__dirname,'../../ownership/tests/fixtures/edit-scalar-write-loan-live.kon'),'utf8'));
const borrow = conflict.find(value => value.code === 'K2-BORROW-001');
assert(borrow, JSON.stringify(conflict));
assert(borrow.relatedInformation.length > 0);
assert.equal(borrow.relatedInformation[0].location.uri,uri);
assert.equal(borrow.relatedInformation[0].location.range.start.line,3);
assert.deepEqual(diagnostics('func main():i32 {\n    var x:i64=1\n    x+=2\n    return (x-3) as i32\n}\n'),[]);
const scenario = JSON.parse(fs.readFileSync(path.join(__dirname,'../../conformance/scenarios/TOOL-01-utf16.json'),'utf8'));
const textSource = fs.readFileSync(path.join(__dirname,'../../conformance/fixtures/TOOL-01-utf16.kon'),'utf8');
const textError = diagnostics(textSource).find(value=>value.code==='K2-TEXT-001');
assert(textError, 'canonical conformance fixture must reach real text checking');
assert.deepEqual(textError.range,scenario.initial_diagnostics[0].range);
const [bare, ...noOthers] = diagnostics('enum Way { Up\nDown }\nfunc main() {\n    match Way.Down {\n        Up => {}\n        Down => {}\n    }\n}\n');
assert.equal(noOthers.length,0);
assert.equal(bare.code,'K2-MATCH-002');
assert.match(bare.message,/write `Way\.Up` to match the variant/);
assert.deepEqual(bare.range,{start:{line:4,character:8},end:{line:4,character:10}});
assert.equal(bare.relatedInformation[0].location.range.start.line,5);
const imported = diagnostics('import "not-on-disk.kon" as missing\nfunc main() {}\n');
assert.equal(imported[0].code,'K2-FRONTEND-001');
assert.match(imported[0].message,/cannot find this file to import/i);
assert.deepEqual(imported[0].range.start,{line:0,character:7});
// Every mistake of the text at once, each at its own place: a type, a name, one given away twice, and a line unfinished.
const several = diagnostics('func eat(given: String) {}\nfunc a(): i64 {\n    let n: i64 = "x"\n    return n + 1\n}\nfunc b(): i64 { return missing }\nfunc c() {\n    let word = String("a")\n    eat(take word)\n    eat(take word)\n}\nfunc d(): i64 {\n    let k = (1 +\n    return 2\n}\nfunc main() {}\n');
assert.deepEqual(several.map(one => `${one.code} ${one.range.start.line}`).sort(), ['K2-OWN-001 9','K2-SYN-003 13','K2-TYPE-002 2','K2-TYPE-002 5'].sort(), JSON.stringify(several));
assert.equal(fs.readFileSync(file,'utf8'),disk,'unsaved checking must never alter on-disk source');
console.log('LSP semantics: actual type/move/borrow diagnostics, related loans and UTF-16 CRLF locations passed');
