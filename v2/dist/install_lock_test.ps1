# PowerShell 7. Simulate a scanner opening a file during first-run extraction.
param([Parameter(Mandatory)][string]$Package)
$ErrorActionPreference = 'Stop'
$launcher = (Resolve-Path -LiteralPath $Package).Path
$parent = (Resolve-Path "$PSScriptRoot/../../target").Path
$top = Join-Path $parent ("install-lock-" + [guid]::NewGuid().ToString('N'))
$homePath = Join-Path $top ('long-' * 14)
$tools = Join-Path $homePath 'Kon/toolchain'
New-Item -ItemType Directory -Path $tools -Force | Out-Null
Set-Content -LiteralPath (Join-Path $top 'probe.kon') -Value 'func main(): i32 { return 42 }' -Encoding utf8NoBOM

$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $launcher
$start.WorkingDirectory = $top
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardError = $true
$start.Arguments = 'run probe.kon'
$start.Environment['LOCALAPPDATA'] = $homePath.Replace('\','/')
$start.Environment['PATH'] = "$env:SystemRoot\System32"
$start.Environment.Remove('KON_CC') | Out-Null
$start.Environment['TEMP'] = $top
$start.Environment['TMP'] = $top
$proc = [Diagnostics.Process]::Start($start)
$limit = [datetime]::UtcNow.AddSeconds(90)
$held = $false
while (!$proc.HasExited -and [datetime]::UtcNow -lt $limit) {
    $candidate = [IO.Directory]::GetDirectories($tools, "*.new$($proc.Id)")
    if ($candidate.Count) {
        $compiler = Join-Path $candidate[0] 'bin/kon.exe'
        if ([IO.File]::Exists($compiler)) {
            # Allow read/write but withhold FILE_SHARE_DELETE during publication.
            try { $lock = [IO.File]::Open($compiler, 'Open', 'Read', 'ReadWrite') }
            catch [IO.IOException] { continue }
            try {
                # build.js sorts archive entries by path. This is the last
                # entry of the pinned LLVM-MinGW toolchain.
                $end = Join-Path $candidate[0] 'x86_64-w64-mingw32/lib/txtmode.o'
                while (![IO.File]::Exists($end) -and !$proc.HasExited -and [datetime]::UtcNow -lt $limit) {
                    [Threading.Thread]::Sleep(1)
                }
                $held = [IO.File]::Exists($end)
                [Threading.Thread]::Sleep(80)
            } finally { $lock.Dispose() }
            break
        }
    }
    [Threading.Thread]::Sleep(4)
}
if (!$proc.WaitForExit(60000)) { throw "launcher timeout in $top" }
if (!$held -or $proc.ExitCode -ne 42) {
    throw "held through final entry=$held exit=$($proc.ExitCode) in $top $($proc.StandardError.ReadToEnd())"
}
$resolved = (Resolve-Path -LiteralPath $top).Path
if ($resolved -ne $top -or (Split-Path $resolved) -ne $parent) { throw 'Unexpected scratch path' }
Remove-Item -LiteralPath $resolved -Recurse -Force
Write-Output 'First-run publication passed with a temporary reader'
