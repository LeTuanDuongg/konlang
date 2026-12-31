# System cryptography

Link `digest_windows.c`, `aead_windows.c`, or `random.c` according to the
modules imported by the program. On Windows add `-lbcrypt` to the same
`--link` group. The Windows backend uses
[CNG hash](https://learn.microsoft.com/en-us/windows/win32/api/bcrypt/nf-bcrypt-bcryptcreatehash),
[authenticated encryption](https://learn.microsoft.com/en-us/windows/win32/api/bcrypt/ns-bcrypt-bcrypt_authenticated_cipher_mode_info),
and the [system-preferred RNG](https://learn.microsoft.com/en-us/windows/win32/api/bcrypt/nf-bcrypt-bcryptgenrandom).
On Linux, `random.c` uses the blocking `getrandom` interface and handles
short reads and interruptions. Callers must discard random output on error.

The digest and AEAD APIs accept borrowed input and caller-provided output
slices. AES-256-GCM requires a 32-byte key, a unique 12-byte nonce per key,
and uses ciphertext followed by the full 16-byte tag. `open` leaves the
destination unchanged if authentication fails. Use a nonce strategy that
prevents reuse across process restarts and concurrent senders.

The modules live here while the untracked Track K library drafts remain in the
working tree.
