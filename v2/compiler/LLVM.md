# Internal LLVM instruction helpers

The working helpers render instructions for the native pipeline. They neither
manufacture a checked module nor replace the ownership checker's canonical CFG.
The shared entry is `backend::emit(module, checked, library)`. It requires the
fresh `own::check(module)` result and rejects a mismatched module or facts through
`own::certified_for`. LLVM's implementation checks the same binding at its own
entry, including library emission. Its output is the LLVM target-file contents;
the CLI writes this artifact before running the separate toolchain stages.

| Module | Implemented fragment |
|---|---|
| `llvm_scalars.kon` | Bool/integer types/constants, wrapping arithmetic, comparisons, casts, masked shifts and division/remainder guard predicates |
| `llvm_control.kon` | Typed scalar locals, allocation/load/store, canonical block labels, jumps, bool branches, scalar/unit returns and unreachable |
| `llvm_calls.kon` | Internal concrete scalar/unit function signatures, parameter materialization and direct calls |

The helpers still use the necessary V1 bootstrap. Their precise migration
blockers and triggers are recorded in `SELF-HOSTING.md`. Supporting LLVM
instructions does not make the V2 implementation that generates them self-hosted.

## Required caller obligations

Every driver must take an actual fresh `own::check(module)` result accepted
by `own::certified_for(result,module)`; validate the versioned execution facts and
consume their same canonical block/local/value IDs and exact event order.
Neither successful helper rendering nor successful structural validation can
substitute for that result. No boolean or user-created token authorizes emission.

- `%lN` is canonical scalar-local storage, `%vN` is an execution value register,
  and `bN` is a canonical block label. Allocas appear once in the entry block,
  never on every loop iteration. The checked producer supplies initialization,
  dominance, value identity and block/edge correctness.
- Direct-call symbols are generated `@f<DeclarationId>`, never interpolated user
  text. Parameters are one-based `%pN` signature positions, not canonical locals.
  `llvm_calls::parameter` materializes a Copy scalar into an explicitly assigned
  `%vN`; the driver must preserve the certified parameter/local mapping.
- Register IDs must be fresh within a function. The helpers reject direct
  operand/result conflicts where visible; they cannot know every prior register
  definition. The enclosing emitter owns that function-wide check.
- Internal bool registers/slots use `i1`. This does not define source aggregate
  layouts or an exported/native C ABI. No affine owner, borrowed capability,
  projected storage, generic or foreign ABI form is silently converted.
- A unit call has result ID 0 and LLVM `void`; there is no unit value register or
  addressable unit local. Scalar calls require matching widths and signedness.
- Division/remainder checks must execute and branch to the required failure path
  before their arithmetic instructions. Preserve any applicable checked cleanup;
  unsupported cleanup or failure protocols reject compilation. Short-circuit
  logic needs canonical control-flow facts and is rejected by the scalar helper.
- Preserve canonical terminators and successor ordering. Missing execution facts,
  cleanup support, return origins or body binding cause an explicit rejection.
  Do not reconstruct a second graph from AST or source spans.

## Focused evidence

`executable-cfg-evidence.json` records the initial 58 structural and 259 scalar
native cases. Later local/control/direct-call evidence is recorded separately
so historical hashes/results retain their meaning. These native LLVM fixtures
test actual instruction execution; their handcrafted instruction sequences are
not a mock ownership producer and are never used as self-hosting or source-native
acceptance evidence.

## Toolchain stages

The CLI checks ownership once, then passes that exact result through the common
backend boundary. Diagnostics use this result instead of checking a rejected
program a second time. Optimization produces `optimized.ll`; object compilation
produces `link.o`; linking produces a private executable published only on success.
The adapter currently uses Clang for these three independent operations.

- `K2-CODEGEN`, exit 5: native lowering is unsupported.
- `K2-OPTIMIZE`, exit 8: optimization failed.
- `K2-CODEGEN`, exit 9: object compilation failed.
- `K2-LINK`, exit 7: linking failed.
- `K2-OUTPUT`, exit 6: writing or publishing the output failed.

`tests/backend_certification.kon` checks successful emission followed by rejection
of a stale certificate at both public boundaries. `tests/cli_cases.js` checks
real linking failures and preservation of the previous output. This separation
does not claim faster builds or a smaller distribution.

## Debug backend proposal (approved, not implemented)

1. Implement native x86_64 object emission behind the same certified interface;
   begin with integer/bool/unit operations, locals, branches, range loops and
   direct scalar C calls. Reject unimplemented forms explicitly.
2. Consume the existing execution events, places, canonical blocks and cleanup
   order. Generate no second CFG and accept no unchecked AST path.
3. Emit COFF on Windows and ELF on Linux. Link with bundled `lld-link`/`ld.lld`,
   the toolchain's target CRT/start files, system libraries and Kon runtime;
   invoking Clang is unnecessary. Mach-O support needs its own target evidence.
4. Preserve every bounds, division/overflow and UTF-8 guard and its observable
   execution order, including early breaks and writes before a failing index.
   Keep allocator/drop calls and reject any unrepresentable safety obligation.
5. Qualify against native fixtures, ownership refusal cases and ABI/runtime
   safety cases before selection. The project approved this direction on
   2026-10-31; implementation follows the existing migration/build work order.

## Build-time baseline before module caching

`KON_BUILD_TIMINGS=1 kon build ...` reports monotonic wall time for graph loading
and parsing, frontend passes, ownership, IR emission, optimization, object
compilation and linking. With the variable absent, normal diagnostics are unchanged.
The graph stage includes per-file parsing and hashing; frontend time includes the
current combined-buffer reparse. Emission includes certificate verification.

Run `v2/compiler/tests/build_times.kon`, built, as `build-times COMPILER CLANG`. It performs three
release builds of each input and checks each executable's real exit code.
The JSON program links a precompiled `sys.o`, so its link phase excludes C-source
compilation. All measurements below used the same Windows machine and real Clang,
without the temporary-path workaround wrapper or any module cache.

Median milliseconds, 2026-10-31 (each column is independently reduced):

| Program | Read/parse | Frontend | Ownership | Emit IR | Optimize | Clang compile | Link | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `native-short-circuit.kon` | 0 | 0 | 0 | 0 | 46 | 63 | 94 | 224.4 |
| `v2/lib/json_test.kon` | 0 | 16 | 156 | 188 | 281 | 250 | 94 | 1003.9 |
| `native-const-eval.kon` | 16 | 32 | 437 | 390 | 360 | 359 | 94 | 1703.0 |

Zero means below the Windows clock's observed resolution, not zero work.
`native-const-eval` was the largest runnable source graph among current native
fixtures and library/graphics programs: 8 files, 123438 bytes. This does not
include the bridge compiler, which cannot yet compile through V2 itself.

Clang dominates the small program; it accounts for roughly 62% of the JSON build
and 48% of the largest graph. Read/parse plus frontend is below 3% on these inputs.
A frontend-only cache therefore cannot provide a large improvement here.
Module caching is not implemented: ownership, certified IR and native artifacts
must participate with sound imported-interface/effect invalidation. Compiler
migration retains priority over that larger change. No before/after cache gain
is claimed from this baseline.
