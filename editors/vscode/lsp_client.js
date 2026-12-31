'use strict';
const {spawn}=require('node:child_process');
const {TextDecoder}=require('node:util');

// Local stdio only; no language service dependency or network connection.
class Client {
  constructor(compiler, notify, failed, words=[]) {
    this.pending=new Map();this.next=1;this.buffer=Buffer.alloc(0);this.length=null;this.closed=false;
    this.notify=notify;this.failed=failed;
    this.process=spawn(compiler,['lsp',...words],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    this.process.stdout.on('data',data=>this.receive(data));
    this.process.stderr.on('data',()=>{});
    this.process.on('error',error=>this.stop(error));
    this.process.on('exit',(code,signal)=>this.stop(new Error(`Kon language server exited (${signal||code})`)));
    this.process.stdin.on('error',error=>this.stop(error));
  }
  send(message) {
    if(this.closed)throw new Error('Kon language server is closed');
    const body=Buffer.from(JSON.stringify(message));
    if(body.length>16*1024*1024)throw new Error('Kon language server request is too large');
    this.process.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),body]));
  }
  notification(method,params={}) { this.send({jsonrpc:'2.0',method,params}); }
  request(method,params={}) {
    if(this.closed)return Promise.reject(new Error('Kon language server is closed'));
    if(this.pending.size>=128)return Promise.reject(new Error('Too many pending Kon language server requests'));
    const id=this.next++;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error(`Kon language server timed out: ${method}`));},30000);
      this.pending.set(id,{resolve,reject,timer});
      try {this.send({jsonrpc:'2.0',id,method,params});}
      catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}
    });
  }
  receive(data) {
    try {
      this.buffer=Buffer.concat([this.buffer,data]);
      while(true) {
        if(this.length===null) {
          const end=this.buffer.indexOf('\r\n\r\n');
          if(end<0){if(this.buffer.length>8192)throw new Error('Oversized LSP header');return;}
          const header=this.buffer.subarray(0,end).toString('ascii');
          const lengths=[...header.matchAll(/^Content-Length: ([0-9]+)$/gmi)];
          if(end>8192||lengths.length!==1)throw new Error('Invalid LSP header');
          this.length=Number(lengths[0][1]);
          if(!Number.isSafeInteger(this.length)||this.length>16*1024*1024)throw new Error('Oversized LSP response');
          this.buffer=this.buffer.subarray(end+4);
        }
        if(this.buffer.length<this.length)return;
        const body=this.buffer.subarray(0,this.length);this.buffer=this.buffer.subarray(this.length);this.length=null;
        const message=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));
        if(message.jsonrpc!=='2.0')throw new Error('Invalid LSP response');
        if(Object.hasOwn(message,'id')) {
          const pending=this.pending.get(message.id);
          if(!pending)continue;
          this.pending.delete(message.id);clearTimeout(pending.timer);
          if(message.error){const error=new Error(message.error.message);error.code=message.error.code;pending.reject(error);}
          else pending.resolve(message.result);
        } else if(typeof message.method==='string')this.notify(message.method,message.params);
      }
    } catch(error) {this.stop(error);}
  }
  stop(error) {
    if(this.closed)return;
    this.closed=true;
    for(const pending of this.pending.values()){clearTimeout(pending.timer);pending.reject(error);}
    this.pending.clear();this.process.kill();
    if(this.failed)this.failed(error);
  }
  dispose() { this.failed=null;this.stop(new Error('Kon language server disposed')); }
}
module.exports={Client};
