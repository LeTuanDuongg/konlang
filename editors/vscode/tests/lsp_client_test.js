'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {Client}=require('../lsp_client');
async function main(){
  const compiler=path.resolve(process.argv[2]);
  const work=fs.mkdtempSync(path.resolve(__dirname,'../../../target/editor-lsp-'));
  const file=path.join(work,'😀.kon'),uri=pathToFileURL(file).href,disk='func main() {}\n';fs.writeFileSync(file,disk);
  const notifications=[],errors=[];
  const client=new Client(compiler,(method,params)=>notifications.push({method,params}),error=>errors.push(error));
  try {
    const initialized=await client.request('initialize',{});assert(initialized.capabilities.hoverProvider);
    client.notification('initialized');
    client.notification('textDocument/didOpen',{textDocument:{uri,languageId:'kon',version:1,text:'// 😀\nfunc main():i32 {\n    let value:i32=3\n    return value\n}\n'}});
    const hover=await client.request('textDocument/hover',{textDocument:{uri,version:1},position:{line:3,character:12}});
    assert.equal(hover.contents.value,'i32');
    assert(notifications.some(n=>n.method==='textDocument/publishDiagnostics'&&n.params.uri===uri&&!n.params.diagnostics.length));
    await assert.rejects(client.request('textDocument/hover',{textDocument:{uri,version:0},position:{line:3,character:12}}),error=>error.code===-32801);
    client.notification('textDocument/didClose',{textDocument:{uri}});
    assert.equal(await client.request('shutdown'),null);client.notification('exit');
    assert.equal(fs.readFileSync(file,'utf8'),disk);
    assert.equal(errors.length,0);
  } finally {client.dispose();}
  // The word of konlang.checkOverflow, and what the server says of a constant with it.
  const {overflowWords}=require('../lsp_vscode');
  const told=setting=>overflowWords({workspace:{getConfiguration:()=>({get:()=>setting})}});
  assert.deepEqual([undefined,'default','on','off'].map(told),[[],[],['--check-overflow'],['--no-check-overflow']]);
  for(const setting of ['on','off']){
    const seen=[],one=new Client(compiler,(method,params)=>seen.push(params),error=>errors.push(error),told(setting));
    try {
      await one.request('initialize',{});one.notification('initialized');
      one.notification('textDocument/didOpen',{textDocument:{uri,languageId:'kon',version:1,text:'const LAST: u8 = 250 + 10\nfunc main() { print(LAST) }\n'}});
      await one.request('textDocument/hover',{textDocument:{uri,version:1},position:{line:1,character:21}}).catch(()=>{});
      assert.deepEqual(seen.at(-1).diagnostics.map(d=>d.code),setting==='on'?['K2-CONST-001']:[],setting);
      assert.equal(await one.request('shutdown'),null);one.notification('exit');
    } finally {one.dispose();}
  }
  // What `kon sense` found in a running game is shown at its line, and is gone when the next run no longer has it.
  const heard=path.join(work,'target','kon-sense','findings.json'),game=path.join(work,'game.kon'),gameUri=pathToFileURL(game).href;
  fs.mkdirSync(path.dirname(heard),{recursive:true});
  const source='func gong() {}\nfunc main() {\n    gong()  // 😀\n}\n';fs.writeFileSync(game,source);
  const line=source.split('\n')[2];
  const finding=(kind,code,more={})=>({kind,code,path:'game.kon',line:3,column:5,text:line,words:`${code} said`,...more});
  const shown=[],one=new Client(compiler,(method,params)=>{if(params.uri===gameUri)shown.push(params);},error=>errors.push(error));
  try {
    await one.request('initialize',{});one.notification('initialized');
    one.notification('textDocument/didOpen',{textDocument:{uri:gameUri,languageId:'kon',version:1,text:source}});
    const told=async list=>{
      fs.writeFileSync(heard,JSON.stringify({root:work.replaceAll('\\','/'),findings:list}));
      one.notification('workspace/didChangeWatchedFiles',{changes:[{uri:pathToFileURL(heard).href,type:2}]});
      await one.request('textDocument/hover',{textDocument:{uri:gameUri,version:1},position:{line:2,character:5}}).catch(()=>{});
      return shown.at(-1).diagnostics.map(d=>[d.code,d.severity,d.source,d.message,d.range.start.line,d.range.start.character,d.range.end.character]);
    };
    assert.deepEqual(await told([finding('fault','K2-SOUND-001'),finding('changed','K2-CHANGED-001'),finding('fact','K2-SOUND-002')]),
      [['K2-SOUND-001',1],['K2-CHANGED-001',2],['K2-SOUND-002',3]].map(([code,severity])=>[code,severity,'kon sense',`${code} said`,2,4,line.length]));
    // A line that is another one now, one that is not there, and a finding without a place.
    assert.deepEqual(await told([finding('fault','K2-SOUND-001',{text:'    bell()'}),finding('fault','K2-SOUND-001',{line:99}),finding('fault','K2-SOUND-001',{path:''})]),[]);
    assert.equal((await told([finding('fault','K2-SOUND-001')])).length,1);
    assert.deepEqual(await told([]),[]);
    assert.equal(await one.request('shutdown'),null);one.notification('exit');
  } finally {one.dispose();}
  assert.equal(errors.length,0);
  // Exercise byte-split UTF-8 framing and fail closed on malformed/oversized replies.
  for(const header of ['Content-Length: 16777217\r\n\r\n','Content-Length: 1\r\nContent-Length: 1\r\n\r\n']){
    const fake=Object.create(Client.prototype);Object.assign(fake,{pending:new Map(),buffer:Buffer.alloc(0),length:null,closed:false,process:{kill(){}},failed:error=>{fake.error=error;}});
    fake.receive(Buffer.from(header));assert(fake.closed&&fake.error);
  }
  const fake=Object.create(Client.prototype),seen=[];Object.assign(fake,{pending:new Map(),buffer:Buffer.alloc(0),length:null,closed:false,notify:(method,params)=>seen.push(params),process:{kill(){}},failed:error=>{throw error;}});
  const body=Buffer.from(JSON.stringify({jsonrpc:'2.0',method:'fixture',params:'😀'}));
  const frame=Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),body]);
  for(const byte of frame)fake.receive(Buffer.from([byte]));assert.deepEqual(seen,['😀']);
  console.log('Editor LSP client: real offline compiler handshake, unsaved hover/diagnostics, stale rejection and unchanged disk; split UTF-8 and bad frame limits passed');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
