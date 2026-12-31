param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
$rootKey = [System.Security.Cryptography.RSA]::Create(2048)
$serverKey = [System.Security.Cryptography.RSA]::Create(2048)
$algorithm = [System.Security.Cryptography.HashAlgorithmName]::SHA256
$padding = [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
$start = [DateTimeOffset]::UtcNow.AddMinutes(-5)
$end = $start.AddHours(1)
$issuer = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
    'CN=KonLang Loopback Test Root', $rootKey, $algorithm, $padding)
$issuer.CertificateExtensions.Add(
    [System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $false, 0, $true))
$issuer.CertificateExtensions.Add(
    [System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('KeyCertSign', $true))
$root = $issuer.CreateSelfSigned($start, $end)
$request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
    'CN=localhost', $serverKey, $algorithm, $padding)
$names = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$names.AddDnsName('localhost')
$request.CertificateExtensions.Add($names.Build())
$serverAuth = [System.Security.Cryptography.OidCollection]::new()
[void]$serverAuth.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
$request.CertificateExtensions.Add(
    [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($serverAuth, $true))
$server = $request.Create($root, $start, $end, [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(16))
$serverIdentity = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($server, $serverKey)
[IO.File]::WriteAllBytes((Join-Path $Directory 'server.pfx'), $serverIdentity.Export('Pfx', 'loopback'))
[IO.File]::WriteAllBytes((Join-Path $Directory 'server.sha256'), $server.GetCertHash($algorithm))
[IO.File]::WriteAllText((Join-Path $Directory 'server.thumbprint'), $server.Thumbprint)
[IO.File]::WriteAllBytes((Join-Path $Directory 'root.der'), $root.RawData)
[IO.File]::WriteAllText((Join-Path $Directory 'server.pem'), $server.ExportCertificatePem())
[IO.File]::WriteAllText((Join-Path $Directory 'server-key.pem'), $serverKey.ExportPkcs8PrivateKeyPem())
$server.Dispose()
$serverIdentity.Dispose()
$root.Dispose()
$serverKey.Dispose()
$rootKey.Dispose()
