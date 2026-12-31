# V2 compiler and recovery bridge

## Current V2/V3 compiler

`cli_v2.kon` is the canonical CLI built by `self_host.js`. Its
source uses `func`. The stage compiler rejects the V1 `fn`
keyword in V2/V3 input.

From the repository root, run:

```text
node v2/compiler/self_host.js <trusted V2 seed> <clang>
```

Keep the seed next to its `kon-runtime.a`. The script builds and compares
Stage1, Stage2 and Stage3. For the current qualified seed and verification
steps, see the roadmap handoff.

## Historical V1 recovery bootstrap on Windows

From the repository root, this command builds `v2/compiler/cli.kon`, its native
dependencies and migration resources before running V2 self-hosting. It
updates `target/kon.exe` together with the runtime archive and companion
tools. Use the preserved seed for recovery because newer V1 bridges do not
accept all bootstrap code.

```powershell
node v2/compiler/build.js 'C:/kon/target/self-host/kon-cli-test-qualified-stage1-asan.exe' 'C:/kon/.tools/llvm-mingw/llvm-mingw-20261020-ucrt-x86_64/bin/clang.exe'
```

The exact CLI source compilation inside that build is:

```powershell
$env:KON_SELFHOST_ROOT = (Get-Location).Path
& 'C:/kon/target/self-host/kon-cli-test-qualified-stage1-asan.exe' build v2/compiler/cli.kon --emit llvm -o target/v2-current/kon.ll
```

That second command emits LLVM only; `build.js` also compiles and links it with
`float-bits.o`, `runtime.o`, `platform.o`, `fs.o`, `directory.o`, `os.o`, `stream.o`
and `-lshell32`. The CLI still uses the V1 bootstrap; this is not a V2 self-build.

The recovery sources keep frozen V1 spelling so a preserved V1 compiler
can build the recovery seed. The remainder of this page describes that
historical bridge and its validation.

## Implemented source

- `tokens.kon`: canonical keywords, longest-match punctuation, layout continuation
  classification and original-byte token spans.
- `lexer.kon`: strict UTF-8 validation, ASCII names, integer/float spelling checks,
  nested comments, quoted/interpolated string structure, physical LF/CRLF and
  significant statement newlines. Braces save and reset surrounding group depth.
- Source bytes and emitted tokens (including NEWLINE/EOF) use the frozen limits.
  An error clears the token stream; callers must not parse an error-bearing output.
- `syntax.kon` and `parser.kon`: source spans and arena IDs, precedence parsing,
  named-place capabilities, calls, records, arrays/lists, patterns, closures,
  match, line-separated statements, defer/const and module/type/function declarations.
  Potential generic boundaries are matched once; grouped value arguments retain
  syntax tokens until declared type/const slots are resolved. `>>` can close two
  groups while retaining the original byte offsets. Parser context recovers a
  physical newline after a generic closer without changing operator continuation
  or the lexer's token stream.
- `normalize.kon`: iterative normalized AST JSON emission for schema node kinds,
  including literal spellings, interpolation fragments and implicit unit returns.
- `constant_bytes.kon`: exact little-endian integer-bit codecs and IR constant/name
  encoding validation using the lexer's strict UTF-8 decoder. Static-text constants
  permit embedded NUL. Value-generic types and parameter constants use primitive
  type shape, including signedness, rather than assuming unique primitive TypeIds.
- `generic_bindings.kon`: validates supplied mixed type/value argument arity,
  primitive const argument types, specialization targets and function bindings.
  It does not infer arguments, satisfy interface bounds or monomorphize bodies.
- `source_hash.kon`: SHA256 over original source bytes.
- `const_scalars.kon`: canonical bool/fixed-width integer values, wrapping
  arithmetic, masked shifts, signed comparisons, checked division/remainder and
  v1 integer/bool cast semantics. It performs no host signed overflow.
- `const_eval.kon`: module constant resolution, cycle/type/purity checks and lazy
  evaluation with deterministic depth/step counters. The frontend supplies resolved
  scalar cast targets through `run_with_types`; aliases are normalized by the
  ordinary type resolver. `run` handles primitive spellings directly.
- `source_ir.kon`: `produce(source, uri, profile)` and `from_file(path, profile)`
  return `Result<ir::Module, Diagnostic>` using shared interface 2. The latter
  reads an actual `.kon` file. Both parse canonical v2, resolve declarations and
  primitive types, and retain original byte spans and source hashes.

## First typed source producer

The supported subset is ordinary functions and direct calls, primitive/view/edit
types, String parameters, integer/bool/unit literals, integer and boolean
operators, lexical bindings, exact compound assignment, return, if/while,
break/continue, defer and unsafe blocks. Module bool/integer constants evaluate
before function elaboration; references become typed literal nodes without a
runtime initializer or addressable binding. Local bindings may shadow them.
A non-unit function currently needs an
explicit return on every recognized exit path. General generics, aggregate
construction, match, closures, strings/floats and casts remain unsupported by this
producer even where parsing is implemented. Unsupported forms return diagnostics.

Module aliases now normalize before signature/body type equality. Forward names
and explicitly supplied type-only generic arguments resolve in isolated binding
scopes. Supported targets include primitives, String, view/edit, raw pointers and
the unary List/Box/Shared/Foreign types. An alias adds no Type or Declaration;
source names survive as symbols and diagnostic spans. Copy/drop/capability facts
come from the expanded type. This is signature/type elaboration, not a completed
runtime implementation of those containers.

Every alias definition is checked even when unused. Duplicate names, unused or
duplicate parameters, wrong arity and direct/indirect/container cycles reject.
Cycle diagnostics include the active cycle suffix as related name spans. The
128-frame alias limit applies before publishing IR. Only successful definition
validation is cached, including its maximum alias depth, so cached definitions
cannot bypass that limit. `tests/source_aliases.kon` covers both declaration orders.
Const-generic aliases, arrays, nominal/import/privacy checks and normalized ABI
execution remain incomplete. Large concrete type expansion and full IR-byte/work
budget enforcement still need qualification; the definition-validation cache alone
does not establish resource safety for arbitrary concrete instantiations.

The const checker visits both sides of logical expressions to reject forbidden
forms, bad types and dependency cycles even in a dead branch. Evaluation itself
short-circuits, so arithmetic traps in an unevaluated operand do not fire. Every
declared constant is checked and evaluated, including unused declarations.
Successful named results are cached; cached dependency depth still participates
in the 128-frame expression limit. `Budget.steps` is cumulative: each checked
expression visit and each executed primitive operator/cast costs one step, up to
1048576. `run_with_types` validates supplied fact IDs, canonical scalar shapes and
duplicate targets; the source resolver is responsible for the semantic facts.
The evaluator currently rejects calls, including sizeOf/alignOf, rather than using
host layout. Target-layout intrinsics, const-parameter environments, const-generic
binding/specialization and fixed-array count integration remain incomplete.

`Profile` supplies the target triple, pointer width, endianness, full layout
fingerprint and frozen specification fingerprint. The caller must obtain these
from its actual target configuration; the producer does not discover an ABI.
It validates the IR envelope, constant encoding, supplied generic bindings and
evaluation structure before publishing. These checks do not certify ownership.

`tests/source_ir.kon` reads `tests/fixtures/frontend-basic.kon` from disk and
validates the resulting module. It also verifies explicit View/Edit/Take intent,
bare owned arguments, insufficient call capability retained for the checker,
return inside defer, edit compound assignment, spans and rejection cases.
That test is written in V1 Kon; nothing builds it since V1 was retired.

For Claude's handoff, use `source_ir::from_file`, handle its diagnostic result,
then pass a borrow of the successful module to `own::check`. This requires the
ownership checkout to implement interface 2 first. See `../ir/CODEX-RESPONSE.md`.
No standalone source-check CLI or end-to-end ownership certification is claimed.

`lex(Slice<u8>) -> Output` borrows input only during scanning. Its owned output
contains byte ranges into that input, not references or decoded string storage.
The caller must preserve the original source for later spelling/diagnostic lookup.
The parser expands interpolated strings into text fragments and expressions with
original byte spans. Auxiliary token streams share the file token budget, excluding
their extra EOF sentinels. Fragments retain source spellings; runtime decoding,
Show resolution, call purity and interpolation result typing remain semantic work.
Lexing or parsing a token does not certify those facts.

The parser exposes complete-fragment `parse_expression`, `parse_block`,
`parse_program`, `parse_type_range(source, begin, end)` and
`parse_expression_range(source, begin, end)` entry points, with
trailing-input checks. Type fragments retain absolute source spans, validate
bounds and do not reinterpret generic argument kinds before declaration resolution.
A failed parse retains
diagnostic/token evidence and publishes no node/edge tree. Arena-only Signature,
Group, list-wrapper and path nodes are not normalized schema nodes. The normalized
writer removes those wrappers. Internal return type flag 1 denotes implicit unit.

Error variants are internal classifications. Installing stable codes/messages,
UTF-16 rendering and recovery remains frontend work; no end-user CLI is claimed.

## Build evidence

`build-evidence.json` and `parser-build-evidence.json` are historical receipts for
earlier sources and their unexecuted LLVM/object products. Their pinned hashes
must not be interpreted as evidence for current sources.

`checkpoint-evidence.json` pins the current implementation, self-checks, bridge,
native compiler and products. Four Windows x86_64 GNU native self-check executables
compiled, linked and returned zero: lexer, parser, normalized AST/interpolation and
the partial IR envelope validator. The native compiler reports a target override.
No emitted executable in this checkpoint was ASan-instrumented.

These self-checks are distinct from the complete canonical-v2 conformance inventory.
The normalization check includes four exact JSON strings, an invalid interpolation
span, and source token counts at and above 262144. Existing full lexical/AST goldens
remain in `../conformance`; they have not all been executed.

`constant-bytes-evidence.json` separately pins 44 focused Windows native checks:
32 module validation cases and 12 codec cases. Const expression evaluation,
target arithmetic/layout and generic inference remain incomplete. This encoding
layer leaves the agreed shared IR model unchanged and supplies no safety proof.
After the approved interface 2 migration, `../ir/interface-2-evidence.json`
pins the updated fixture/model and confirms those same 44 cases still pass.

`source-ir-evidence.json` records three additional native executables: 12 source
cases (6 accepted for ownership analysis, 6 rejected by the frontend), 23 generic
binding cases and 3 SHA256 known vectors. All returned zero on Windows x86_64 GNU.
They were not ASan-instrumented and do not certify a V2 gate.

`source-alias-evidence.json` pins 36 source alias cases, 22 type-fragment/layout
cases and the directly affected source-producer, parser and normalization checks.
All five native executables returned zero on Windows x86_64 GNU. Historical
receipts remain pinned to their earlier sources; these checks certify no gate.

`const-eval-evidence.json` records 55 scalar check groups, 32 evaluator cases,
12 expression-fragment cases and 16 source integration cases. The directly
affected parser, 12 source-producer and 36 alias cases also pass. These are native
Windows checks; no sanitizer, full conformance or platform gate is certified.

Parser conformance, typed CFG, formatter, v2 CLI, source runtime integration and canonical-v2
self-hosting remain incomplete. Gate A review is tracked in
`../spec/gate-a-review.json`; no gate is marked VERIFIED.

`source-array-evidence.json` records 20 fixed-array source cases, 41 evaluator
cases and the affected 36 alias, 16 source-constant and 12 source-producer cases.
Array counts use module constants and normalize to shared unsigned-u64 constants;
scalar nested-array sizes reject layouts above i64::MAX. Array values/native
lowering and target-dependent aggregate layout checks remain incomplete. These
are V1-built bridge checks, not canonical-V2 native compilation or self-hosting.

`source-cast-evidence.json` pins 29 scalar-cast source cases and the directly
related 16 constant and 12 basic source cases. Integer/bool casts preserve their
operand type and explicit normalized destination using the existing Cast node;
they cannot erase loan/owner types. Float and pointer conversions remain pending.
These checks inspect produced IR and do not execute the canonical V2 input.

`SELF-HOSTING.md` inventories every compiler/shared-IR bridge module, its exact
V2 migration blockers and removal triggers. No implementation module has a
verified canonical-V2 native build. The missing checked-native CFG contract is
now approved and specified in `../ir/EXECUTABLE-CFG.md`; Claude's actual
producer integration and checked native execution are still pending.

`executable-cfg-evidence.json` pins 58 execution-facts structural cases and the
isolated `llvm_scalars.kon` helper's generator and 259 real native LLVM cases at
both `-O0` and `-O2`. Wrapping operations omit `nsw`/`nuw`, shifts mask counts, and
division/remainder supply mandatory zero and signed-overflow guard predicates.
The caller must branch on those predicates before emitting guarded operations.
Short-circuit logic is rejected by this instruction helper. It constructs no CFG,
issues no certificate and supplies no unchecked source-to-native entry point.
All new modules remain V1 bootstrap code under the documented B0 blocker.

`llvm_control.kon` renders typed scalar slots, branches and returns;
`llvm_calls.kon` renders internal scalar/unit signatures, parameter values and
direct calls. `llvm-fragment-evidence.json` records 31 negative local/control
checks, six exact control snippets, 40 call/parameter API groups and native
control/call fixtures at both `-O0` and `-O2`. A combined fixture connects actual
parameters, direct calls, scalar stores/loads and returns. These helpers neither
construct a CFG nor establish ownership, initialization or dominance. See
`LLVM.md` for the required certified caller and unsupported ABI/cleanup boundary.

