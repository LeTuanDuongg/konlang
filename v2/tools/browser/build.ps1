# Build the optional Windows browser beside the Kon MCP CLI.
param([string]$Output = "target/kon-browser")
$ErrorActionPreference = 'Stop'
$version = '1.0.4443.33'
$root = (Resolve-Path "$PSScriptRoot\../../..").Path
$dest = [IO.Path]::GetFullPath((Join-Path $root $Output))
$sdk = "$root\target\webview2-sdk"
$package = "$root/target/WebView2.zip"
New-Item -ItemType Directory -Path $sdk,$dest -Force | Out-Null
if (!(Test-Path $package)) {
    Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $package
}
if ((Get-FileHash $package).Hash -ne 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B') { throw 'Unexpected WebView2 package hash' }
$files = @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll')
tar -xf $package -C $sdk @files LICENSE.txt
if ($LASTEXITCODE) { throw 'Cannot unpack WebView2' }
foreach ($file in $files) {
    $sig = Get-AuthenticodeSignature "$sdk/$file"
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike 'CN=Microsoft Corporation,*') { throw "Invalid signature for $file" }
    $installed = Join-Path $dest (Split-Path $file -Leaf)
    if (!(Test-Path $installed) -or (Get-FileHash $installed).Hash -ne (Get-FileHash "$sdk/$file").Hash) {
        Copy-Item -LiteralPath "$sdk/$file" -Destination $dest
    }
}
Copy-Item "$sdk/LICENSE.txt" "$dest\WebView2-LICENSE.txt"
& "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
    "/out:$dest\kon-browser.exe" "/r:$dest\Microsoft.Web.WebView2.Core.dll" "/r:$dest\Microsoft.Web.WebView2.WinForms.dll" /r:System.Web.Extensions.dll /r:System.Web.dll `
    "/win32manifest:$PSScriptRoot\app.manifest" "/resource:$PSScriptRoot\home.html,home" "/resource:$PSScriptRoot\player.js,player" "$PSScriptRoot\Browser.cs" "$PSScriptRoot\Agent.cs"
if ($LASTEXITCODE) { throw 'Kon Browser build failed' }
