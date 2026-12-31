'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/vsix-package-'));
const version=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../package.json'))).version;
function build(name) {
    const output=path.join(work,name);fs.mkdirSync(output);
    const r=spawnSync(process.execPath,[path.resolve(__dirname,'../package_vsix.js'),output],{encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
    assert.equal(r.stderr,'');
    return path.join(output,`konlang-${version}.vsix`);
}
async function main() {
    const first=build("owner's first");
    // Cross ZIP's two-second timestamp unit so a wall-clock-dependent build cannot pass.
    await new Promise(resolve=>setTimeout(resolve,2100));
    const second=build('second');
    assert(fs.readFileSync(first).equals(fs.readFileSync(second)),'VSIX bytes depend on build time or output path');
    const literal=s=>"'"+s.replace(/'/g,"''")+"'";
    const script=`$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[System.IO.Compression.ZipFile]::OpenRead(${literal(first)})
foreach ($entry in $zip.Entries) {
  if ($entry.LastWriteTime.Year -ne 1980) { throw 'Unstable entry timestamp' }
  $stream=$entry.Open(); $copy=[System.IO.MemoryStream]::new(); $stream.CopyTo($copy); $stream.Dispose(); $copy.Dispose()
  Write-Output $entry.FullName
}
$reader = [System.IO.StreamReader]::new($zip.GetEntry('extension.vsixmanifest').Open())
try { [xml]$manifest = $reader.ReadToEnd() } finally { $reader.Dispose() }
$metadata = $manifest.PackageManifest.Metadata
if ($metadata.GalleryFlags -ne 'Public') { throw 'The VSIX does not declare public Marketplace visibility' }
if ($metadata.License -ne 'extension/LICENSE.txt') { throw 'The VSIX does not declare its bundled license' }
foreach ($type in 'Microsoft.VisualStudio.Code.Manifest','Microsoft.VisualStudio.Services.Content.Details','Microsoft.VisualStudio.Services.Content.License') {
  $assets = @($manifest.PackageManifest.Assets.Asset | Where-Object { $_.Type -eq $type })
  if ($assets.Count -ne 1 -or !$zip.GetEntry($assets[0].Path)) { throw "Missing VSIX asset: $type" }
}
$zip.Dispose()`;
    const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
    const entries=r.stdout.trim().split(/\r?\n/);
    assert.equal(entries.length,14);
    for(const name of ['extension.vsixmanifest','[Content_Types].xml','extension/extension.js','extension/lsp_client.js','extension/lsp_vscode.js','extension/replay_timeline.js','extension/syntaxes/kon.tmLanguage.json'])assert(entries.includes(name));
    console.log(`VSIX: valid payload, quoted output paths and reproducible bytes; SHA-256 ${crypto.createHash('sha256').update(fs.readFileSync(first)).digest('hex')}`);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
