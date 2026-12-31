'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const compiler=path.resolve(process.argv[2]);
const work=fs.mkdtempSync(path.resolve(__dirname,'../../../target/lsp-queries-'));
const file=path.join(work,'main.kon'),disk='func main() {}\n';fs.writeFileSync(file,disk);
const uri=require('node:url').pathToFileURL(file).href;
const source='// 😀\r\nfunc add(value:i64):i64 { return value+1 }\r\nfunc main():i32 {\r\n    let value:i64=4\r\n    if true {\r\n        let value:bool=true\r\n        if value { print(1) }\r\n    }\r\n    let answer=add(value)\r\n    return (answer-5) as i32\r\n}\r\nstruct Counter {\r\n    value:i64\r\n    func add(view self):i64 { return self.value }\r\n}\r\nfunc method():i64 {\r\n    let add=Counter{value:2}\r\n    return add.add()\r\n}\r\nfunc length(value:view String):u64 { return value.byteLength }\r\nstruct Sized<const N:u64> {\r\n    values:[i32;N]\r\n}\r\nfunc typed(values:List<i32>, fixed:[i32;3], payload:Sized<4>) {}\r\n';
const messages=[];
const send=(id,method,params)=>messages.push({jsonrpc:'2.0',...(id===undefined?{}:{id}),method,params});
send(1,'initialize',{});send(undefined,'textDocument/didOpen',{textDocument:{uri,version:1,text:source}});
function query(id,method,line,character,version=1){send(id,'textDocument/'+method,{textDocument:{uri,version},position:{line,character}});}
query(2,'hover',8,20);query(3,'hover',6,12);query(4,'hover',8,16);
query(5,'definition',8,16);query(6,'definition',8,20);query(7,'definition',6,12);
query(8,'hover',0,4);query(9,'hover',8,20,0);
query(10,'definition',9,19);
query(12,'definition',13,43);query(13,'definition',17,16);query(14,'hover',19,8);
function at(text){const offset=source.indexOf(text);assert(offset>=0);const lines=source.slice(0,offset+1).split(/\r\n|\r|\n/);return [lines.length-1,lines.at(-1).length];}
query(15,'hover',...at('values:List'));query(16,'hover',...at('fixed:[i32'));query(17,'hover',...at('payload:Sized'));
send(11,'shutdown',{});send(undefined,'exit',{});
const input=Buffer.concat(messages.map(m=>{const b=Buffer.from(JSON.stringify(m));return Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`),b]);}));
const run=spawnSync(compiler,['lsp'],{input,timeout:20000,windowsHide:true});assert.ifError(run.error);assert.equal(run.status,0,run.stdout.toString()+run.stderr.toString());
let bytes=run.stdout;const responses=[];
while(bytes.length){const end=bytes.indexOf('\r\n\r\n');assert(end>=0);const n=Number(/^Content-Length: (\d+)$/.exec(bytes.subarray(0,end).toString())[1]);responses.push(JSON.parse(bytes.subarray(end+4,end+4+n)));bytes=bytes.subarray(end+4+n);}
const response=id=>responses.find(m=>m.id===id);
fs.writeFileSync(path.join(work,'responses.json'),JSON.stringify(responses,null,2));
assert(!response(2).error,JSON.stringify(response(2)));
assert.equal(response(1).result.capabilities.hoverProvider,true);
assert.equal(response(1).result.capabilities.definitionProvider,true);
assert.equal(response(2).result.contents.value,'i64');
assert.equal(response(3).result.contents.value,'bool');
assert.equal(response(4).result.contents.value,'Func<i64, i64>');
for(const[id,line,column]of [[5,1,5],[6,3,8],[7,5,12]]){
    assert.equal(response(id).result.length,1,JSON.stringify(response(id)));
    assert.equal(response(id).result[0].uri,uri);
    assert.deepEqual(response(id).result[0].range.start,{line,character:column});
}
assert.equal(response(8).error.code,-32602,'surrogate midpoint is not a valid cursor');
assert.equal(response(9).error.code,-32801,'stale queries must not use old source');
assert.deepEqual(response(10).result,[],'a literal has no definition');
assert.deepEqual(response(12).result[0].range.start,{line:12,character:4});
assert.deepEqual(response(13).result[0].range.start,{line:13,character:9});
assert.match(response(14).result.contents.value,/view String/);
assert.equal(response(15).result.contents.value,'List<i32>');
assert.equal(response(16).result.contents.value,'[i32; 3]');
assert.equal(response(17).result.contents.value,'Sized<4>');
assert.equal(fs.readFileSync(file,'utf8'),disk);
console.log('LSP queries: typed hover and resolved definitions distinguish shadowed bindings; stale/surrogate cursors reject; disk unchanged');
