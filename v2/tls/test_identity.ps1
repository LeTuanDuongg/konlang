param([Parameter(Mandatory)][string]$Directory, [switch]$Cleanup)
$ErrorActionPreference = 'Stop'
$thumbprint = [IO.File]::ReadAllText((Join-Path $Directory 'server.thumbprint'))
if ($thumbprint -cnotmatch '^[A-F0-9]{40}$') { throw 'Invalid test identity thumbprint' }
$path = "Cert:\CurrentUser\My\$thumbprint"
$marker = Join-Path $Directory 'identity-install'
if ($Cleanup) {
    if ((Test-Path -LiteralPath $marker) -and (Test-Path -LiteralPath $path)) {
        Remove-Item -LiteralPath $path -DeleteKey
        if (Test-Path -LiteralPath $path) { throw 'Test identity still present' }
    }
} else {
    if (Test-Path -LiteralPath $path) { throw 'Test identity already present' }
    [IO.File]::WriteAllText($marker, $thumbprint)
    $password = ConvertTo-SecureString -String 'loopback' -AsPlainText -Force
    $params = @{FilePath=(Join-Path $Directory 'server.pfx');Password=$password;CertStoreLocation='Cert:\CurrentUser\My'}
    $installed = Import-PfxCertificate @params
    if ($installed.Thumbprint -ne $thumbprint -or !$installed.HasPrivateKey) {
        throw 'Test identity did not install with the expected fingerprint and private key'
    }
}
