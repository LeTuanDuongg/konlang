// Makes konlang-<version>.vsix with no extra tools: a VSIX is a zip with a manifest. usage: node package_vsix.js <output folder>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const here = __dirname;
const out = path.resolve(process.argv[2] || here);
const info = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
const files = ['package.json', 'extension.js', 'lsp_client.js', 'lsp_vscode.js', 'kon_errors.js', 'trap_links.js', 'replay_timeline.js', 'language-configuration.json', 'README.md', 'LICENSE',
  'snippets/kon.json', 'syntaxes/kon.tmLanguage.json'];
const readme = 'extension/readme.md';
const license = 'extension/LICENSE.txt';
const xml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-vsix-'));
fs.writeFileSync(path.join(work, 'extension.vsixmanifest'), `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xml(info.name)}" Version="${xml(info.version)}" Publisher="${xml(info.publisher)}"/>
    <DisplayName>${xml(info.displayName)}</DisplayName>
    <Description xml:space="preserve">${xml(info.description)}</Description>
    <Tags>${xml((info.keywords || []).join(','))}</Tags>
    <Categories>${xml(info.categories.join(','))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xml(info.engines.vscode)}"/>
      <Property Id="Microsoft.VisualStudio.Services.Content.Pricing" Value="Free"/>
    </Properties>
    <License>${license}</License>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="${readme}" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="${license}" Addressable="true"/>
  </Assets>
</PackageManifest>
`);
fs.writeFileSync(path.join(work, '[Content_Types].xml'), `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Default Extension=".txt" ContentType="text/plain"/>
</Types>
`);
const target = path.join(out, `konlang-${info.version}.vsix`);
fs.rmSync(target, { force: true });
const pairs = [['extension.vsixmanifest', path.join(work, 'extension.vsixmanifest')], ['[Content_Types].xml', path.join(work, '[Content_Types].xml')],
  ...files.map(file => [file === 'README.md' ? readme : file === 'LICENSE' ? license : 'extension/' + file, path.join(here, file)])];
const list = path.join(work, 'files.txt');
fs.writeFileSync(list, pairs.map(([name, from]) => name + '|' + from).join('\n'));
const literal = value => "'" + value.replace(/'/g, "''") + "'";
const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open(${literal(target)}, 'Create')
try {
foreach ($line in [System.IO.File]::ReadAllLines(${literal(list)})) {
  $parts = $line.Split('|')
  $entry = $zip.CreateEntry($parts[0])
  # ZIP metadata must not inherit build time, checkout time or the local timezone.
  $entry.LastWriteTime = [DateTimeOffset]::new(1980, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
  $source = [System.IO.File]::OpenRead($parts[1])
  try {
    $destination = $entry.Open()
    try { $source.CopyTo($destination) } finally { $destination.Dispose() }
  } finally { $source.Dispose() }
}
} finally { $zip.Dispose() }`;
const done = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
fs.rmSync(work, { recursive: true, force: true });
if (done.status !== 0) throw new Error(done.stderr);
console.log(target);
