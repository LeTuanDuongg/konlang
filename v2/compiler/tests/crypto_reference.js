'use strict';

// Independent Windows/Node reference. The generated Kon program only emits
// observations. Expected cryptographic output never enters its source.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname,'../../..');
const [compiler,clang] = process.argv.slice(2).map(x=>path.resolve(x));
assert(clang,'usage: node crypto_reference.js KON CLANG');
const work = fs.mkdtempSync(path.join(root,'target/crypto-reference-'));
console.log(work);
const env = {...process.env,KON_CC:clang};
const run = (exe,args)=>execFileSync(exe,args,{cwd:root,env,encoding:'utf8',timeout:180000,
    maxBuffer:16<<20,windowsHide:true}).replaceAll('\r','').trim();
const expected = [];
const row = (label,value)=>expected.push([label,String(value)]);
const seq = (len,seed)=>Buffer.from(Array.from({length:len},(_,i)=>(seed*137+i*97+i*i*7+Math.floor(i/7))%256));
const le = b=>b.reduceRight((a,v)=>256n*a+BigInt(v),0n);
// RFC 8439 section 2.5 in direct integer arithmetic, independent of the
// five-limb implementation. For public test data only.
function poly(key,msg) {
    const r=le(key.subarray(0,16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
    let h=0n;
    for(let i=0;i<msg.length;i+=16) {
        const bytes=msg.subarray(i,i+16);
        h=(h+le(bytes)+(1n<<BigInt(8*bytes.length)))*r%((1n<<130n)-5n);
    }
    const tag=h+le(key.subarray(16));
    return Buffer.from(Array.from({length:16},(_,i)=>Number(tag>>BigInt(8*i)&255n)));
}
const cases=260;
for(let n=0;n<cases;n++) {
    const msg=seq(n<256?n:[511,512,513,4097][n-256],n);
    const k=seq(32,n+1),nonce=seq(12,n+2),aad=seq(n%37,n+3),salt=seq(n%133,n+4);
    const len=n===259?8160:n%99+1;
    const stream=crypto.createCipheriv('chacha20',k,Buffer.concat([Buffer.from([1,0,0,0]),nonce]));
    const seal=crypto.createCipheriv('chacha20-poly1305',k,nonce,{authTagLength:16});
    seal.setAAD(aad,{plaintextLength:msg.length});
    const ct=Buffer.concat([seal.update(msg),seal.final(),seal.getAuthTag()]);
    for(const [name,out] of [
        ['sha256',crypto.createHash('sha256').update(msg).digest()],
        ['hmac',crypto.createHmac('sha256',salt).update(msg).digest()],
        ['hkdf',Buffer.from(crypto.hkdfSync('sha256',msg,salt,aad,len))],
        ['poly1305',poly(k,msg)],
        ['chacha20',Buffer.concat([stream.update(msg),stream.final()])],
        ['aead',ct],
    ]) row(name+' case '+n,out.toString('hex')||'-');
}
const tests=[];
const key=seq(32,8);
const b64=b=>Buffer.from(b).toString('base64url');
const hs='{"alg":"HS256"}';
const jwt=(header,body,k=key)=>{
    const wire=header+'.'+body;
    return wire+'.'+crypto.createHmac('sha256',k).update(wire).digest('base64url');
};
function check(name,token,claims) {
    tests.push('    verify("'+token+'", view key)');
    row(name,claims===undefined?'-':Buffer.from(claims).toString('hex'));
}
for(const claims of ['{}','{"é":"🎲","a":[1,true,null]}','{"x":1,"X":2}','{"a":{"x":1},"b":{"x":2}}',
    '{"a":-0.125e+2}', '{"k":"\\uD83C\\uDFB2"}','{"v":'+ '['.repeat(31)+'0'+']'.repeat(31)+'}']) {
    check('valid '+claims,jwt(b64(hs),b64(claims)),claims);
    tests.push('    sign("'+b64(claims)+'", view key)');
    row('signed '+claims,jwt(b64('{"alg":"HS256","typ":"JWT"}'),b64(claims)));
}
for(const h of ['{}','{"alg":"none"}','{"alg":"HS512"}','{"alg":"hs256"}','{"alg":null}',
    '{"alg":"HS256","alg":"HS256"}','{"alg":"HS256","\\u0061lg":"HS256"}',
    '{"alg":"HS256","typ":false}','{"alg":"HS256","crit":[]}','{"alg":"HS256","cty":"JWT"}',
    '{"alg":"HS256","b64":false}','{"alg":"HS256","x":{"a":1,"a":2}}',
    '{"alg":"HS256","enc":"A256GCM"}','{"alg":"HS256","zip":"DEF"}',
    '{"alg":"HS256","jku":"https://example.invalid/jwks.json"}','{"alg":"HS256","jwk":{"kty":"oct"}}',
    '{"alg":"HS256","x5u":"https://example.invalid/cert.pem"}','{"alg":"HS256","x5c":["AA=="]}',
    '{"alg":"HS256","x5t":"AAAA"}','{"alg":"HS256","x5t#S256":"AAAA"}']) {
    check('header '+h,jwt(b64(h),b64('{}')));
}
for(const p of ['[]','null','true','{"a":1,"a":2}','{"a":[{"b":0,"\\u0062":1}]}',
    '{"a":01}','{"a":1.}','{"a":"\\ud800"}','{"k":1}{}','{"k":0,}','{"a":NaN}',
    '{"v":'+ '['.repeat(32)+'0'+']'.repeat(32)+'}',Buffer.from([123,34,120,34,58,34,255,34,125])]) {
    check('invalid JSON '+String(p),jwt(b64(hs),b64(p)));
}
const good=jwt(b64(hs),b64('{}'));
check('string key ID',jwt(b64('{"alg":"HS256","kid":"demo"}'),b64('{}')),'{}');
for (const value of ['42','false','null','{}','[]']) {
    check('invalid key ID '+value,jwt(b64('{"alg":"HS256","kid":'+value+'}'),b64('{}')));
}
check('kid in payload',jwt(b64(hs),b64('{"kid":42}')),'{"kid":42}');
// MAC verification deliberately leaves application claim policy to callers.
check('expired but authentic',jwt(b64(hs),b64('{"exp":1}')),'{"exp":1}');
check('wrong key',jwt(b64(hs),b64('{}'),seq(32,9)));
check('padded payload',jwt(b64(hs),b64('{}')+'='));
check('noncanonical payload',jwt(b64(hs),'e31'));
check('extra separator',good+'.');
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
for(let i=good.lastIndexOf('.')+1;i<good.length;i++) {
    check('signature position '+i,good.slice(0,i)+alphabet[alphabet.indexOf(good[i])^1]+good.slice(i+1));
}
const source=`// link: v2/lib/sys.c
import "../../v2/lib/crypto.kon" as c
import "../../v2/lib/codec.kon" as cd
import "../../v2/lib/jwt.kon" as j
func seq(len: u64, seed: u64): List<u8> {
    var out: List<u8> = list[]
    for i in 0..len { out.add(((seed*137+i*97+i*i*7+i/7)%256) as u8) }
    return take out
}
func show(data: view List<u8>) {
    if data.length == 0 { print("-") } else {
        let s = c.hexEncode(data)
        print(s.sliceBytes(0,s.byteLength))
    }
}
func verify(token: str, key: view List<u8>) {
    match j.jwtVerifyHs256(token,key) {
        err(_) => { print("-") }
        ok(s) => {
            var bytes: List<u8> = list[]
            for i in 0..s.byteLength { bytes.add(s.byte(i)) }
            show(view bytes)
        }
    }
}
func sign(payload: str, key: view List<u8>) {
    let bytes = cd.base64Decode(payload).unwrap()
    let s = String.fromBytes(take bytes).unwrap()
    let result = j.jwtSignHs256(s.sliceBytes(0,s.byteLength),key).unwrap()
    print(result.sliceBytes(0,result.byteLength))
}
func vector(n: u64): i32 {
    var size = n
    if n >= 256 { size = n+255 }
    if n == 259 { size = 4097 }
    let msg = seq(size,n)
    let k = seq(32,n+1)
    let nonce = seq(12,n+2)
    let aad = seq(n%37,n+3)
    let salt = seq(n%133,n+4)
    var len = n%99+1
    if n == 259 { len = 8160 }
    let sha = c.sha256(view msg)
    let mac = c.hmacSha256(view salt,view msg)
    let derived = c.hkdfSha256(view salt,view msg,view aad,len).unwrap()
    let poly = c.poly1305Mac(view k,view msg).unwrap()
    let stream = c.chacha20Xor(view k,1 as u32,view nonce,view msg).unwrap()
    var ct = c.chacha20Poly1305Encrypt(view k,view nonce,view aad,view msg).unwrap()
    show(view sha)
    show(view mac)
    show(view derived)
    show(view poly)
    show(view stream)
    show(view ct)
    let recovered = c.chacha20Poly1305Decrypt(view k,view nonce,view aad,view ct).unwrap()
    if recovered.length != msg.length { return 1 }
    for i in 0..msg.length { if msg[i] != recovered[i] { return 2 } }
    let at = size+n%16
    ct[at] = ct[at] ^ (1 as u8)
    if c.chacha20Poly1305Decrypt(view k,view nonce,view aad,view ct).isOk() { return 3 }
    return 0
}
func main(): i32 {
    for n in 0..(${cases} as u64) {
        let code = vector(n)
        if code != 0 { return code }
    }
    let key = seq(32,8)
${tests.join('\n')}
    return 0
}
`;
const evidence={node:process.version,openssl:process.versions.openssl,cases,jwt:tests.length,passed:[]};
function compare(name,text,modes) {
    const file=path.join(work,name+'.kon');
    fs.writeFileSync(file,text);
    run(compiler,['check',file]);
    for(const [mode,...flags] of modes) {
        const exe=path.join(work,name+mode+(process.platform==='win32'?'.exe':''));
        run(compiler,['build',file,...flags,'-o',exe]);
        const actual=run(exe,[]).split('\n');
        assert.equal(actual.length,expected.length);
        const errors=expected.flatMap(([label,value],i)=>value===actual[i]?[]:[label]);
        assert.deepEqual(errors,[]);
        evidence.passed.push(name+' '+mode);
        console.log(name,mode,actual.length,'reference outputs matched');
    }
}
compare('native',source,[['O0'],['O2','--release'],['max','--max-perf'],['konpiler','--kon-opt','--no-check-overflow'],['checked','--kon-opt','--check-overflow']]);
// Force the fallback in an isolated copy. This does not test the CPU dispatcher.
const lib=fs.readFileSync(path.join(root,'v2/lib/hash.kon'),'utf8');
const scalar=lib.replace(/    unsafe \{\s+hwOk = kon_hw_sha256_all\([^\n]+\s+\}/,'');
assert.notEqual(scalar,lib);
fs.writeFileSync(path.join(work,'hash.kon'),scalar);
const copied=fs.readFileSync(path.join(root,'v2/lib/crypto.kon'),'utf8');
// Its other imports stay where they are.
fs.writeFileSync(path.join(work,'scalar_crypto.kon'),copied.replace(/^import "(?!hash\.kon)/gm,"import \"../../v2/lib/"));
compare('fallback',source.replace('../../v2/lib/crypto.kon','scalar_crypto.kon'),[['O2','--release'],['konpiler','--kon-opt','--no-check-overflow'],['checked','--kon-opt','--check-overflow']]);
fs.writeFileSync(path.join(work,'report.json'),JSON.stringify(evidence,null,2)+'\n');
