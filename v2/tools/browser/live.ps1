# Build the viewer separately so a live desktop browser can stay open.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$dest = "$root\target\kon-native"
New-Item -ItemType Directory -Path $dest -Force | Out-Null
& "$root\target\v2-selfhost\kon.exe" build v2/tools/browser/fetch.kon --kon-opt --link -lwinhttp -o "$dest\kon-fetch.exe"
if ($LASTEXITCODE) { throw 'Kon transport build failed' }
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/win32manifest:$PSScriptRoot\app.manifest" "/out:$dest\kon-browser.exe" /r:System.Web.Extensions.dll "$PSScriptRoot\Live.cs"
if ($LASTEXITCODE) { throw 'Kon Live build failed' }
