# HTTP/1.1 framing

Import `http1.kon` for request and response heads, fixed-length serialization,
and incremental body decoding. Parsed header names and values refer to ranges
in the received header bytes. `matches` compares ASCII case-insensitively for
fields such as header names. Method names and request targets remain case-sensitive.

The codec limits a head to 32 KiB and 100 headers. It requires CRLF and a
non-empty Host on requests, rejects conflicting framing, and distinguishes
incomplete data from invalid or unsupported forms. The chunked decoder takes
an explicit body budget and returns the end offset after the trailers.
Transfer codings other than chunked and chunk extensions return
`Unsupported`.

`tcp.kon` adapts a connected or accepted `net.TcpStream`. Link
`v2/lib/net.c` and `v2/lib/sys.c`, plus `-lws2_32` on Windows.
`https.kon` adapts a Schannel stream with the
[Windows TLS link inputs](../tls/README.md) and `v2/lib/sys.c`.
The protocol connection applies one deadline to each read or write operation,
supports short writes, preserves pipelined bytes, and exposes buffered bytes
when handing the stream off after an upgrade. Read responses again after any
informational status except 101. Use `close` on all paths.

Loopback coverage is in [transport_windows_test.kon](transport_windows_test.kon).
Run it with `node v2/tls/test.js --http <fixture.exe>`. See
[RFC 9112](https://www.rfc-editor.org/rfc/rfc9112.html) for the framing rules.
