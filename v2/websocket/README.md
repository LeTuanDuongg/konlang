# WebSocket

`upgrade.kon` validates a version-13 upgrade and computes the accept value.
`frames.kon` reads and writes bounded frames and generates a fresh system
random mask for each client frame. `session.kon` works with the
[HTTP byte-stream connection](../http/README.md). Call `request` on the
client, or route an HTTP request and call `accept` on the server. After a
successful upgrade, detach the protocol connection and pass it to
`fromUpgrade` with the local role. Bytes received with the upgrade response
are carried forward.

Use `readMessage` to reassemble fragments, validate text, respond to ping
and complete the peer's close handshake. `readFrame` and `writeFrame` offer
frame-level access. Extensions and subprotocol negotiation are unsupported.
The Windows upgrade links `v2/crypto/digest_windows.c`,
`v2/crypto/random.c` and `-lbcrypt` in addition to the HTTP transport
links. The SHA-1 calculation is scoped to the fixed-size WebSocket accept
input defined by [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455.html).

Run `node v2/websocket/test.js <fixture.exe>` with
[`session_test.kon`](session_test.kon) to verify the TCP loopback. Add
`--tls` before the fixture path for WSS. The WSS fixture temporarily installs
its localhost identity in `CurrentUser\My` and removes it with its key.
