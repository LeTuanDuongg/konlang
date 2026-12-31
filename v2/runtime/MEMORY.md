# Private allocation shim, version 2

`memory.h` is an internal C ABI for the v2 standard library. It does not expose
RawBlock construction to safe Kon source. It does not call or change v1 code.
These are fallible primitive operations; infallible source constructors must
trap on failure. They must not silently turn into Result-returning APIs.

## Heap and Arena policy

- Alignment is a nonzero power of two representable on the selected target.
  Invalid powers return INVALID_ALIGNMENT; unrepresentable or overflowing
  metadata/padding/payload layouts return LAYOUT_OVERFLOW before allocation.
- Zero-byte requests return distinct live non-null tokens backed by one byte
  plus private metadata/padding. The published size remains zero. Such requests
  can fail and must be released. No byte may be read/written through a zero-size
  token. Tokens retain the requested alignment.
- Heap allocation uses libc malloc/free with checked alignment. Its live-token
  registry is protected by a C11 atomic flag; no malloc/free or caller callback
  executes while the registry lock is held. Release checks the exact live
  pointer/size/alignment tuple before touching allocation metadata.
- Heap resize validates the existing token before reading it, allocates the new
  checked layout, copies min(old size, new size) raw bytes and consumes the old
  block only after allocation succeeds. Failures preserve the old token/bytes;
  success replaces its token and invalidates old payload pointers. Alignment
  may change. A zero-size resize still owns non-null backing and requires free.
  The caller needs exclusive token access, just as for deallocation; this is
  raw storage relocation, not permission to copy or drop source-language owners.
- Arena.create reserves its entire region once. Capacity measures region bytes,
  including per-block metadata and alignment padding; region ownership metadata
  lives outside that capacity. Capacity zero is valid and cannot allocate a
  block. Per-block Arena allocation/deallocation performs no heap allocation.
- Arena operations require exclusive access. Deallocation consumes a token but
  does not reclaim bump space. Reset reclaims it only when no token remains;
  reset/destroy with live allocations fail without changing ownership or state.
- Failed allocation/create leaves output storage untouched. Failed release,
  reset or destroy leaves existing owners/tokens intact. Successful release
  zeroes the input token; successful destroy nulls the arena handle.
- C pointers/output storage must be valid. C callers must respect affine token
  ownership and Arena exclusivity. Copying raw tokens, racing lifetime or
  corrupting private metadata violates this unsafe ABI. Registry checks do not
  turn arbitrary forged C objects into safe source values.

## Pool policy

Pool reserves a fixed number of slots in one checked allocation. The private
constructor takes block size, maximum power-of-two alignment and slot count.
Zero slots is valid. Each slot reserves at least one payload byte, including for
zero-size blocks, and includes private metadata/padding. Deallocation returns
the slot to a free list without allocating; the next request may reuse it.
Supported requests have size <= configured block size and alignment <= the
configured alignment. Larger layouts return UNSUPPORTED_LAYOUT rather than
falling back to the heap; exhaustion returns OUT_OF_MEMORY. Bad alignments and
layout overflow remain distinct errors. Pool destruction rejects live blocks.
Pool itself requires exclusive access, like Arena.

## Shared allocator state policy

The C shim provides aligned storage, explicit reference counting and serialization.
It does **not** erase A into a function-pointer table. A monomorphized
`SharedAllocator<A>` source wrapper must initialize exactly one A in that
storage, then call that statically known allocator directly. Cloning shares the
same A and changes only the checked reference count; it does not clone A.
Neither the inner A nor a reset capability is exposed to safe callers.

Successful begin-allocation/deallocation holds the state lock until its matching
end operation. The source wrapper must balance these operations on both success
and failure, record success only after the real allocator operation succeeds,
and never reenter the same state while holding that lock. Counters do not count
failed operations. An outstanding owning handle must protect each call's lifetime.
Last-reference release fails while blocks are live. Otherwise it keeps the lock
held and supplies the payload to the concrete A destructor. Only after dropping
A exactly once may the wrapper finish release and free shared storage. Non-last
release consumes only that reference. These split operations are private unsafe
ABI protocols; safe source users must never assemble them themselves. Trap
paths have no additional unwind/recovery promise. Concurrent and reentrant
source-level wrappers still require compiler/effect and native qualification.

## Integration boundaries

The source wrappers must move RawBlock tokens, drop initialized elements and
buffers before their owned allocator, and prevent access through moved handles.
Generic AllocList, source Pool/SharedAllocator wrappers, generic fallible
reserve and the source AllocationError enum are still pending. No source API or
complete allocator family is claimed. Arena is not implicitly shared or
propagated through calls. The project approved allocator amendment 1 in
`../spec/proposals/allocator-failure.md`: the fallible constructor returns A in
`AllocationFailure<A>` on failure. The caller's original binding stays moved;
the native output-preservation convention is not a source conditional-move rule.

Assertion fixtures are authored in `conformance/native/memory.c`,
`conformance/native/memory_resize.c` and `conformance/native/memory_adapters.c`.
None has run. No native execution,
ASan, concurrent stress, cross-target run or source integration is certified.
