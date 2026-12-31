# V2 native runtime components

## Allocation primitives

`memory.c` supplies private heap/Arena/Pool primitives and shared-state storage,
reference counting and locks with the ABI in `memory.h`
and policy in `MEMORY.md`. It has built as a Windows object:

```sh
clang -std=c11 -Wall -Wextra -Werror -c v2/runtime/memory.c -o target/v2-memory.o
```

`memory-build-evidence.json` records source/object hashes. The assertion fixture
`../conformance/native/memory.c` and `memory_adapters.c` have not run. Source
allocator wrappers, AllocList and runtime build integration remain pending.

## Unicode measurement

`text.c` implements allocation-free UTF-8 scalar and Unicode 17.0.0 extended-grapheme counting over a byte span. It uses the generated tables in `../unicode/generated/unicode_tables.h`, not host ICU or v1's Unicode 18.0.0 utf8proc tables. The state machine follows UAX #29 revision 47, rules GB3–GB13 and GB999; empty/start/end behavior is handled by the count loop.

The C ABI is declared in `text.h`. Results are written only after all input has been read or an encoding error has been located. Invalid UTF-8 publishes zero counts and the leading byte offset of the invalid sequence. No heap buffer, normalization, NUL scan, host locale or hidden owner transfer is used. Embedded NUL is measured as a scalar in this length-delimited native API.

Build the module from the repository root with a C11 compiler:

```sh
clang -std=c11 -Wall -Wextra -Werror -c v2/runtime/text.c -o target/v2-text.o
```

This module has been built as a Windows object. It has not been executed or qualified on other targets. `../conformance/native/text_measure.c` is an unexecuted assert fixture; the canonical `.kon` fixture is `../conformance/fixtures/COL-03-unicode-sequences.kon`.

## Original-byte editor positions

`kon_v2_text_location` maps a UTF-8 byte offset to a zero-based line and UTF-16
character; `kon_v2_text_byte_offset` performs the inverse. Both reuse the strict
decoder, scan the complete input without allocating and publish results only
after validation succeeds. Their output remains unchanged on failure.

They reject offsets inside UTF-8 scalars, UTF-16 surrogate pairs and CRLF, as
well as positions beyond a line or EOF. They never clamp or normalize input.
LF, CRLF and lone CR delimit editor lines; this geometry does not grant the
parser extra accepted source line endings. For a malformed-file diagnostic,
the caller must keep its original error-byte span and can map the validated
prefix ending at that byte; it must not treat a conversion error as (0, 0).

The private ABI is in `text.h`; `../conformance/native/text_positions.c`
contains unexecuted round-trip/boundary/error assertions. The current Windows
object includes these helpers. LSP/document-buffer integration, actual native
execution, sanitizers and other targets remain pending.

## Required integration

- The future v2 frontend/stdlib must lower text `.characterCount()` and `.graphemeCount()` to checked native helpers and handle a failed status; silently treating invalid input as empty is forbidden.
- `.byteLength` remains an O(1) metadata projection; it must not call the scanning measurement function.
- The installed v2 runtime build must include the module and generated header. The existing v1 build was deliberately not changed.
- Native qualification must compare all upstream expected boundaries, not only the final cluster count. Measuring every scalar prefix can expose each boundary through successive count deltas without introducing a heap-allocating boundary API.
- Complete upstream, malformed-input, ASan and target qualification remain pending while test execution is stopped.

This is a runtime implementation component, not completion of COL-03 or a Gate A/D/F/G acceptance claim.

## Program allocator

Compiled programs allocate through `alloc.c`, linked from `kon-runtime.a`. Each
allocating thread keeps at most two warm 1 MiB chunks, one for blocks up to 16 bytes
and one for the other pooled sizes up to 1024 bytes. A retired chunk returns to the
OS as soon as its last block is freed. Thread exit retires the warm chunks and
cross-thread frees continue to work for surviving blocks. Requests above 1024 bytes
and below 1 MiB go to the C library. A block of 1 MiB or more reserves at least
256 MiB of address space, or 16 times its size, and commits only the pages it
uses. Growth commits the next pages in place, without copying, until the
reservation runs out. A freed big block keeps its committed pages for the next
big request that needs at least half of them. Up to 64 blocks and 256 MiB stay
retained this way. AddressSanitizer uses the C library for all allocations.

`kon/alloc.kon`, which Windows programs link, treats blocks from 128 KiB up like
this. A block that grows by a quarter or more moves into a freed one that has the
pages, if there is one: a page the system has to give costs about 4,000 cycles at
its first write, five times what copying one costs. Such a block may have up to
eight times the room it needs now, while no more than 32 MiB is out this way.
Only blocks of 1 MiB or more reserve address space to grow in. When 64 blocks are
kept, the smallest goes first.

Build `alloc_test.c` with `alloc.c` for ABI, reuse and cross-thread checks. In a
separate production-path build, define `KON_V2_ALLOC_STATS` on both files to
measure committed chunk bytes and rounded live small-block storage at synchronized
checkpoints. The test proves release under concurrent local and remote frees,
after the owning thread exits, and on the final late free. Those counters are
compiled out of normal builds.

For production allocator fault injection, compile `alloc_fault_test.c` by itself with
Clang. It injects failures in thread metadata allocation, chunk reservation and
commit, growth from a pooled block, and growth of a large block. Successful retries
and unchanged payload bytes are checked. Compiler-wide allocation failures use
a separate harness.

On Windows, run `node v2/compiler/tests/windows_alloc_faults.js COMPILER CLANG` from
the repository root to check allocation guards in compiled Kon programs. The
self-host runner invokes the same test. It uses the passthrough allocator to
observe live blocks and inject faults at every observed allocation in the fixture.

## Scoped concurrency backend

`scoped_thread.c` starts joinable native workers and synchronizes completion
at join. Native builds link the scoped thread routine used by `scopedJoin`.
`scoped_channel.c` implements a bounded FIFO with blocking send and receive,
cooperative close and FIFO disposal. Sending and receiving use the storage
reserved at channel creation. The scope must close its channels and join
every user before disposing of them.

Build `scoped_thread_test.c` or `scoped_channel_test.c` together with
`alloc.c`. The test files include the backend implementation to inject
allocation failure or observe condition waits. Use `-DKON_V2_ALLOC_STATS` to
verify the channel's production allocator returns to zero live bytes. Add
`-pthread` to the host build on Linux. The KonLang front end and the backend
contract are specified in the
L5 scoped concurrency contract.

`task_scope.c` registers workers and channels with a scope. The scope closes
channels before joining outstanding tasks, discards unclaimed contexts in
reverse launch order, then disposes of channels. An explicit join transfers
its context to the caller once. Build `task_scope_test.c` with
`scoped_thread.c`, `scoped_channel.c` and `alloc.c` to exercise this order,
scope identity, allocation failures and accounting.
