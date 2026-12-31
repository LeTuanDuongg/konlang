'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const compiler=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/overlays-')),binary=path.join(work,'overlays.exe');
function run(p,args){const r=spawnSync(p,args,{cwd:root,encoding:'utf8',timeout:120000,windowsHide:true});assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);}
run(compiler,['build','v2/compiler/tests/overlays.kon','-o',binary,'--release','--link','v2/compiler/cli_host.c','v2/lib/sys.c','v2/runtime/path_bridge.c','v2/runtime/host_files.c','-lshell32']);
const main=path.join(work,'main.kon'),dep=path.join(work,'dep.kon');
run(binary,[main,dep]);assert(!fs.existsSync(main));assert(!fs.existsSync(dep));
fs.writeFileSync(main,'func main() {}\n');fs.writeFileSync(dep,'invalid disk source');
run(binary,[main,dep]);assert.equal(fs.readFileSync(main,'utf8'),'func main() {}\n');assert.equal(fs.readFileSync(dep,'utf8'),'invalid disk source');
console.log('Overlay loader: unsaved root/imports, disk overrides, import rings, duplicate identities and unchanged disk passed');
