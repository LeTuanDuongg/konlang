# Native host API guide

Status: authored v2 integration design and executable source fixtures; not
compiled or qualified with a v2 compiler yet.

## Static boundary

The example in `../conformance/projects/API-01-host/` contains real C and
canonical Kon source. `api.kon` exports `kon_v2_step`, passing and returning a
Copy `Position` record, and `kon_v2_on_event`, accepting a typed integer resource
ID, delta and an explicitly raw context pointer. `host.c` declares the matching C
shapes and links directly against those symbols. No scripting interpreter,
dynamic value tags, registration service or runtime code download is involved.

The application assigns and validates resource IDs. The language does not turn
an integer into a World/GameObject, adopt the resource, or silently retain a
Kon reference. Plain record field reads stay direct projections. Target layout
and C aggregate adapters must be qualified before this boundary can ship;
matching C size/alignment alone does not prove calling-convention agreement.

## Callback registration and lifecycle

The C example registers the address of the exported Kon function as an ordinary
C function pointer, with a context pointing to a live, aligned `int32_t`.
Registration is application code. It retains neither a Kon closure nor an
automatically borrowed Kon owner. The host invokes it twice before that context
leaves scope, then discards the registration.

The Kon callback's `unsafe` block states the raw dereference obligation. The host
must guarantee the context's validity, alignment, initialization and exclusive
write access for the entire call. A real retained registration must be removed
and all in-flight callbacks completed before its context is destroyed or moved.
Host threads must serialize conflicting callbacks. A `view` or `edit` may not be
laundered into a retained callback through a raw cast.

Capture-bearing closures are not C ABI values. A noncapturing `Func` is also not
an automatically interchangeable C pointer: any Kon-to-C thunk conversion needs
its own declared, target-qualified bridge. This example uses C registration of
a Kon export, so no unspecified conversion intrinsic is required.

## Ownership and errors

Pass owning String/List/Box/Shared/Foreign objects through separately qualified
explicit adoption/wrapper APIs, never by reinterpreting their fields as C
values. Callers of raw APIs keep the allocator, initialization, length/capacity,
aliasing and lifetime obligations documented by each API. Status/error values
must be checked; no trap/exception is allowed to unwind through C implicitly.

A safe higher-level wrapper must keep the host resource alive, validate IDs and
buffers, and express returned loans with their real `from` origins. Registration
and removal must be paired by verified ownership/cleanup. The example's raw C
entry point is not such a general safe wrapper.

## Qualification

`manifest.json` specifies the real compile/link/run obligations. Windows GNU,
Linux x86_64 and Android AArch64 need their own calling-convention evidence.
The owning-export negative fixture is
`../conformance/fixtures/API-01-owning-export.kon`; it must fail before native
output. Scalar/bool/aggregate/import/export/callback, installed resources and
debug/release gates remain mandatory beyond this representative project.

Godot and CubeCraft integration are later milestones. This guide defines the
language/host boundary without implementing engine-specific APIs.
