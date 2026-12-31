# Windows Schannel transport

The Windows distribution provides `std/tls.kon` and links Schannel when an
application calls it. In a source checkout, import `tls.kon` and link
`v2/tls/schannel_windows.c -lws2_32 -lsecur32 -lcrypt32`.
The transport uses TLS 1.2 on numeric IPv4 endpoints. The client validates
the certificate chain, server usage and DNS name. It uses system roots by
default. `connectTrustedRoot` can use an explicit DER root for private networks.
Chain building uses cached certificates and does not fetch intermediates or
revocation data. The server selects its identity by SHA-256 fingerprint from
`CurrentUser\My`.

Connections and listeners own their native handles. Use `defer` to close them.
Use `Stream.shutdown` for an orderly TLS close. Reads return zero on a peer
`close_notify` or an empty output slice. Writes send up to one TLS record.
Pass a timeout to connect, accept, read, write and shutdown. A read that times
out returns `WSAETIMEDOUT` (10060) and leaves the connection usable, so a caller
can poll with a short timeout. Failed handshakes release their sockets and
credentials.

Run `node v2/tls/test.js <fixture.exe>` after building
[`tls_windows_test.kon`](tls_windows_test.kon), or pass the ASan and accounting
harnesses as the runner. The test generates a temporary localhost certificate,
imports it into `CurrentUser\My` for the listener and removes it with its private
key. The test root is passed directly to the two clients.
