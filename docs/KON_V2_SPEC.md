# KonLang v2.0 — Unified Language Specification

**Status:** OWNER APPROVED / DESIGN FROZEN revision 1.4 (Approved: 2026-10-29). Authoritative language design specification for KonLang v2.0 compiler implementation. This status certifies that language design, grammar, ownership rules, and conformance criteria are frozen for implementation. It does NOT claim that the v2.0 compiler has been implemented or runtime-verified.  
**Scope:** The single canonical source language for KonLang v2.0, its standard source style, diagnostics, migration, and release criteria.  
**Design goal:** *Readable first. Native by default. Explicit when safety requires it.*  
**Baseline:** KonLang 1.0.0 Stable's approved memory/ABI/IR contracts and frozen Stage 0. The separate Full Self-Hosting v1 acceptance must finish before implementing v2, and the accepted v1 compiler must then be preserved unchanged. These baselines stay preserved; this document does not assert that v2.0 has shipped.  
**Design authority:** Revision 1.4 is the official frozen language specification approved by the project owner on 2026-10-29, succeeding Revision 1.3. Statements marked VALID describe normative language rules; compiler implementation and runtime verification will follow after v1.0 self-hosting. Revision 1.3 is preserved in docs/KON_V2_SPEC_REV1_3.md.

The [V3 amendments](#26-v3-language-amendments) record the accepted Track B and L1–L5 extensions to this baseline. They take precedence where the frozen v2 text differs. The numbered revision snapshots preserve their original design history. See the Track B ledger for implementation and platform evidence.

---

## 0. Executive decisions (normative)

**Revision 1.2 historical change log:** adds canonical `type` aliases (including generic aliases), text APIs `byteLength`/`characterCount()`/`graphemeCount()` without ambiguous string `.length`, offline `kon explain`, and **proved last-use loan shortening** with a conservative fail-closed fallback. These changes supersede the old §4 lexical-only policy. Conditional pattern binding (`if some(x) = ...`) is **not** part of the canonical v2 grammar. Revision 1.1 is preserved as `KON_V2_SPEC_REV1_1.md` for audit; `KON_V2_SPEC_ORIGINAL.md` preserves the original draft. Neither is an alternate accepted dialect. 

**Revision 1.3 historical change log (previous contract; superseded by revision 1.4 where conflicts occur):** adopts static read-only call-site autoborrow without automatic owner moves; preserves explicit `edit` and explicit `take` for named affine arguments; adds sound `defer` scope actions; defines checked branch refinement, constrained compile-time value parameters and const evaluation, deterministic generic argument inference, explicit allocator APIs with safe owner/resource lifetimes, data-oriented extension/embedding design and first-class developer tooling. The full semantic contracts appear in §§3.4, 4.6, 6.3–6.4, 8.4, 9.1, 10.3, 12.1 and 23–24, and in updated conformance/acceptance gates. This revision is **design only**: no v2 runtime or compiler feature is claimed implemented. Revision 1.2 is preserved as `KON_V2_SPEC_REV1_2.md` for audit and is not a second dialect. Ideas considered but *not* chosen as mandatory v2 features (GPU kernels, general reflection/metaprogramming, async/coroutines, dynamic typing/GC, Python grammar) are explicitly recorded as future-only research in §16.

**Revision 1.4 official change log (Approved 2026-10-29):** (a) make non-Copy named-place transfers explicit with `take` across bindings, assignments, calls, struct/enum init, closure capture, and pattern destructuring; (b) Safe Implicit Move on Return (§2.3, §25.1) for unborrowed, eligible owned local variables meeting all 7 safety conditions; (c) automatic interprocedural effect inference for `when` guards (§8.2, §25.3) without requiring user-facing `effect(pure)` annotations; (d) canonical `: ReturnType` enforced throughout, legacy `-> ReturnType` rejected with `K2-SYN-003`; (e) field-sensitive, multi-origin borrow provenance using `from (a, b)` (§4.3, §25.2); (f) NLL and ordered `defer` cleanup over typed CFG. Full contracts appear in updated §§2.3, 3.4, 4.3–4.6, 6.3–6.4, 7–8, 19, and §25.

**Revision 1.4 allocator amendment 1 (Approved 2026-10-30):** The project approved returning the original allocator together with its error in `AllocationFailure<A>`. This amendment changes only the fallible owning constructor error signature in §§10.3 and 20. It does not change affine argument transfer, restore the caller's moved binding, or certify implementation. The pre-amendment revision is preserved in Git at `438f5d5:docs/KON_V2_SPEC.md`.

**Revision 1.4 generic-boundary amendment 1 (Approved 2026-10-30):** The project approved explicit parentheses for comparison/shift const arguments whose angle tokens conflict with generic delimiters. Outside parentheses/brackets/braces inside a generic argument, `>` closes one generic group and `>>` closes two; angle comparisons/shifts used as value expressions must be grouped, for example `F<(N > 0)>` and `F<(N >> 1)>`. Generic grouping is decided from syntax before declared type/const slots are resolved. This changes no const arithmetic or ownership rule and certifies no implementation. The preceding allocator-amended spec is preserved at `f2bba8d:docs/KON_V2_SPEC.md`.

**Change control:** All additions below are normative language-design decisions, not implementation claims. Gate A must freeze their test matrices and Unicode table artifacts before compiler changes; any evidence of a safety inconsistency requires an explicit revised specification and approval, not silent compiler relaxation.

1. **One canonical v2 source grammar.** `func`, `let`, `var`, newline-separated statements, `view`, `edit`, `try`, `List<T>`, `list[...]`, methods **inside their owning `struct`/`enum`**, `for`, and `match` form the language. A return type is spelled `: Type` after `)`; no return annotation means `unit`. Legacy `fn`, `let mut`, external `impl`, `-> ReturnType`, `Vec<T>`, `borrow()/borrow_mut()`, a `?` after a value (`?.` and `?:` are section 26.80), and semicolon-terminated statements are **not accepted by the v2 parser**. Compatibility is source migration, not a second dialect.
2. **Block braces stay.** `{}` visibly separate functions, conditions, loops, struct literals, `match` arms, interfaces and type definitions. Methods are declared with their data type; there is no separate `impl` block. Whitespace and indentation do not change block structure.
3. **No silent owner copies or allocations.** The surface syntax preserves affine ownership and explicit `String`/`List` allocation. A formal `view T` parameter may **automatically and only** borrow a statically known addressable argument for reading (§3.4). A free-function `edit T` argument requires `edit place`; a **named affine owner** consumed in any context requires `take place` (§2.3). There are no overload-driven implicit moves, clones or heap conversions.
4. **Native AOT stays.** Source → typed Kon IR → validated LLVM IR → Clang/toolchain → native code. There is no mandatory interpreter, tracing garbage collector, JIT, or Rust compiler in normal self-hosted builds. External LLVM, libc, platform shim, and linker remain permitted.
5. **Static types.** Inference is local and deterministic, without runtime type changes, implicit numeric conversions, or generalized whole-program inference.
6. **Simple, discoverable APIs.** Use `.add`, collection `.length`, UTF-8 text `.byteLength`/`.characterCount()`/`.graphemeCount()`, indexing, `.remove`, `.append`, and strongly typed methods with unambiguous meaning. Do not add novel punctuation merely to appear different.
7. **Safe by default.** Bounds checking, checked move/borrow, deterministic resource cleanup including ordered `defer` actions, explicit `unsafe`, **CFG-proved last-use borrow ending**, and sound branch refinement; unresolved proof obligations fail closed.
8. **One formatter.** `kon fmt` ships with the compiler. `kon migrate`, which turned V1 source into V2, was removed with V1 (§13).
9. **New capabilities are part of v2.** User-defined generics, transparent aliases, interfaces, inline methods, `for`, closures, match expressions, `defer`, typed call-site autoborrow/explicit `edit` and `take`, safe flow narrowing, constrained const-value generics, explicit allocator APIs, explanatory diagnostics, language-service tooling and proved last-use loan ending are required; parsing alone is not completion.
10. **Consistency outranks character count.** No multiple stylistic spellings for an identical declaration, no operator-heavy DSL, no automatic memory lifetime magic that differs between debug and release.

The words **MUST**, **MUST NOT**, and **SHOULD** are binding for implementations. Any change to a rule requires an explicit specification revision, not a silent Codex design decision.

## 1. Vocabulary and basic source form

### 1.1 Files, encoding, names, comments

- Source extension: `.kon`; UTF-8 input; invalid UTF-8 is rejected with a source diagnostic. The mark `EF BB BF` before a file is skipped, and `kon fmt` takes it away.
- Identifiers: an ASCII letter or underscore followed by ASCII letters, digits, or underscores. Unicode is allowed in text, not identifiers, in v2.0. Identifiers are case-sensitive.
- Keywords: `func`, `let`, `var`, `return`, `if`, `else`, `while`, `for`, `in`, `match`, `break`, `continue`, `defer`, `const`, `struct`, `enum`, `interface`, `implements`, `where`, `type`, `Self`, `self`, `pub`, `export`, `extern`, `import`, `as`, `view`, `edit`, `take`, `try`, `unsafe`, `true`, `false`, `none`, `some`, `ok`, `err`, `move`, `capture`, `from`, `when`, `async`, `await` (§26.46).
- Names are written one way: types, interfaces and enum variants in `PascalCase`; functions, methods, fields and variables of `std` and of the language, such as `sizeOf`, `parallelFor` and `embedBytes`, in `camelCase`; attributes in `snake_case`; error codes as `K2-AREA-001`, where the area is a word of the language, never a milestone. A program may name its own things otherwise.
- Line comments: `// ...`; nested block comments: `/* ... */`. Comments are ignored for syntax except that their embedded line breaks keep normal line-termination rules.
- Literal forms: decimal/hex/binary integers with `_` separators, decimal floats with exponent, `true`/`false`, `"..."` UTF-8 strings, arrays `[...]`, lists `list[...]`, `none`, `some(...)`, `ok(...)`, `err(...)`, and `()` for unit.
- No implicit `null`; nullable application state uses `Option<T>`. Raw null pointers require explicit unsafe pointer construction.

### 1.2 Statements and newlines

The v2 grammar has **no semicolon statement separator**. A significant newline terminates a simple statement. A closing `}` also terminates the final simple statement immediately preceding it in the same block, so `if ok { return 0 }` is valid. A `}` closes its syntactic block; it does not require a trailing newline to terminate an `if`, `while`, `for`, `match`, `func`, `struct`, `enum`, `interface`, construct. The semicolon token remains valid **only inside a fixed-array type** (`[T; N]`) and a repeated fixed-array literal (`[value; N]`), never between statements.

**Formal layout rule:** the lexer yields `NEWLINE` after physical line endings **outside** `(...)` and `[...]` when the current logical statement is complete. A line ending after a trailing binary operator, assignment operator, comma, `=`, `=>`, `.`, `as`, `:`, or `try` is a continuation and does not emit `NEWLINE`. Newlines in string literals follow string rules. Braces `{}` **do not suppress** newlines: they enclose blocks or comma-separated literal fields.

- A line beginning with a binary operator or `.` is **not** automatically joined to the previous line. Put the operator at the end of the preceding line or enclose the expression in parentheses. This prevents context-dependent parsing.
- `return` alone at end-of-line returns unit; `return value` returns the expression. `return` followed by a physical newline **does not** capture the next line's value unless the expression is parenthesized as a continuation.
- An `else` after an `if` block must be associated with the immediately preceding `if`, including when placed on the next line by the formatter. An unrelated simple statement between them is illegal.
- Multiple simple statements on one line are not allowed, even separated by spaces or `;`.
- Line endings CRLF and LF are semantically equivalent; `kon fmt` emits LF except in files using a declared project-specific line-ending configuration.

**VALID:**

```kon
func sum(a: i32, b: i32): i32 {
    let result = a + b
    return result
}

func main(): i32 {
    let total = sum(
        20,
        22
    )
    return total
}
```

**INVALID:**

```kon
let x = 1; let y = 2       // K2-SYN-001: semicolon/second statement
let x = 1 let y = 2       // K2-SYN-002: missing newline
```

### 1.3 Braces and punctuation

- `struct` fields and `enum` variants are **one newline-separated declaration each**, no commas at the end (on one line, commas stand between them, §26.161); any methods follow all fields/variants in the same body. A blank line between fields/variants and the first method is canonical.
- `func` parameter lists, call arguments, generic type arguments, arrays, and list elements are comma separated; a single optional trailing comma is allowed in multiline delimited lists and removed/retained consistently by the formatter.
- `Struct { field: value, ... }` uses commas between initializer fields; field order is the declaration order for layout (a `--kon-opt` image may place fields otherwise where nothing can tell, §26.110), but source initializer evaluation follows **source order** (of two values that change nothing, either may stop the program first). Every field without a starting value (§26.156) must be supplied exactly once.
- `match` arms are separated by the end of their `{}` blocks; no commas. Each `match` arm body is a block; one value or one statement may stand without braces (§26.162). `else` is reserved for `if`, not `match`.
- Function calls use `(...)`; generic instantiations use `<...>`; `Type.Variant` selects an enum constructor (v2 canonical; `Type::Variant` is legacy only).
- `alias.member` selects imported names; `type Name = ...` declares a transparent type alias at module scope; `module::member` is legacy only. `.` is used uniformly for module, property, method and enum namespace lookups; the resolver distinguishes them statically.

### 1.4 Expression parsing

The language retains v1 precedence for arithmetic, relational, bitwise and logic: unary → cast `as` → multiplicative → additive → shifts → bitwise `&`/`^`/`|` → comparisons and `in` → equality → `&&` → `||`. Comparisons in one direction go on (`0 <= x < 10`, §26.115). `try` binds as a prefix operator to the following unary/postfix operand, except where parentheses explicitly group a larger operand. Assignment is a statement, not an expression. `try expression` is a prefix expression with a defined operand extending to a postfix/unary expression; parenthesize larger operands (`try (make() + other())`). Calls, field access, indexing and generics bind tightly. `take place` is a prefix ownership marker with an addressable-place operand; grouping such as `(take bag).consume()` is required before postfix method calls. Operators are left-associative except unary forms; comparisons cannot be chained (`a < b < c` is invalid). Evaluation order is strictly left-to-right (including argument lists and initializer fields). `&&` and `||` short circuit.

`a += b` and corresponding `-=`, `*=`, `/=`, `%=` and bitwise assignment are equivalent to checked single-place read/operate/write (the place/index is evaluated **once**); owner moves and borrows are checked before the store. A whole number that does not fit its type stops the program (below); division by zero stops it too; casts retain the v1-defined semantics (saturating float→integer, explicit mixed-type casts), not platform-dependent UB.

`kon build --check-overflow`, in every kind of build and since 2026-12-30 without being asked, stops the program where a result does not fit its type: `trap: integer overflow at FILE:LINE` (`--release` and WebAssembly builds stop without the words, as with every trap). With `--no-check-overflow` such results wrap around, as they always did before. Every command that builds a program (`kon run`, `kon test`, `kon bench`, `kon watch`, `kon play`, `kon freeze`, `kon ai-prove`, `kon check --ticks`, …) takes either word for what it builds, and `kon check`, `kon lsp` and `kon mcp` for what they say of constants; both words together are refused. It looks at `+`, `-`, `*`, their assignments and the unary `-` of whole numbers, and leaves out each check it proves unneeded. A constant whose value does not fit, wherever constants are calculated (§6.3, §26.23, §26.33), is the error `K2-CONST-001`, for `kon check --check-overflow` too; a call of a `const func` with known values inside a function stops as the program runs. These always wrap: a function that says it means to, with `@wraps` before it (a `const func` too), the functions that `@schedule`, `@multi`, `@parallel_pure` and `@diff` make of it, the closures in it, the `hash` that `derive(Hash)` writes, lanes, atomics, casts, a const expression over parameters that are not known yet (§26.23) and shaders. A `@multi` loop, or a nest with `vector`, whose whole numbers are not shown to fit needs `@wraps` in such a build, since its lanes would go on where the loop stops. What it costs is measured.

## 2. Core types and inference

### 2.1 Types

Primitives: `bool`, signed `i8/i16/i32/i64`, unsigned `u8/u16/u32/u64`, `f32`, `f64`, `unit`, immutable static text `str`, pointer `*T`. `()` spells the unit value; the canonical type spelling is `unit`.

Composite types: **transparent aliases** `type Name = ExistingType` (see §2.4); fixed `[T; N]`; owned `String`; owned `List<T>`; `Box<T>`; `Option<T>`; `Result<T,E>`; nominal `struct` and `enum` (potentially generic); `view T`; `edit T`; `ViewSlice<T>`; `EditSlice<T>`; callable types `Func<Args..., Return>` for noncapturing functions/closures, and inferred capture-bearing closure types (not a general `Func` erasure). All these names are case-sensitive.

`str` is a static NUL-terminated UTF-8 literal/pointer like v1, **not** an allocated `String`. `String("text")` constructs an owned UTF-8 buffer; use it when dynamic storage is required. `List<T>` is v2's canonical replacement for the v1 `Vec<T>` owner; `list[...]` allocates an owned dynamic list. `[]` constructs a fixed array, not a dynamic list. No silent array→list conversion is permitted. A text literal becomes a `String` where a `String` is expected (§26.14); a `str` value never does. Compile-time value parameters (`const N: u64`) and `const` declarations are restricted as in §6.3; they do not introduce dynamic types.

**A `str` lives as long as the program.** It carries no borrow, so it may be kept, returned and sent anywhere. A `view str` may show bytes of a `String` and is a borrow. Reading a `view str` where a `str` is wanted (an argument, a `let`, a field, an element, a result, the type of a generic) is allowed only when what it shows is text of the program: it was lent from a `str`, or from a value whose texts are all `str`. Otherwise it is K2-BORROW-003: write the type as `view str`, or make a text with `String(...)`. The other way always works: a `str` is taken where a `view str` is written or known (a `let`, an argument, a field, an element, a result, a type parameter that is a `view str`), and borrows nothing. `?:`, `if` and `match` with a `str` on one side and a `view str` on another give a `view str`. A `view str` that the caller lent counts as unknown. `==` and `!=` only look and take either. A foreign function that is given a `view str` for a `str` is under the promise of the `unsafe` around the call. A name in a pattern for a part of type `view str` has that type.

The v1 runtime's lifetime/ownership principles remain, including deterministic drop, field-sensitive affine moves, nested owners, tagged union cleanup and checked bounds. New generic representations must not weaken those invariants.

### 2.2 Local inference

- `let name = expression` binds once; `var name = expression` may be reassigned and supports mutation of its owned place subject to borrow rules.
- Optional annotations `let name: Type = expression`, `var name: Type = expression` provide an expected type to the initializer. Function parameters, public exports, field declarations and normal function return types require explicit types; return type may be omitted **only** for `unit` functions.
- Unsuffixed integers default to `i64`; floats default to `f64` if no expected type exists. Context may infer any representable primitive type; out-of-range is an error. No implicit numeric widening or integer→float conversion.
- Empty `[]` and `list[]` require an expected element type (annotation, typed field, or typed argument). Mixed element types require explicit common type or cast; no implicit promotion.
- A generic `struct` or `enum` may be written without its arguments, `Pair { a: 1, b: true }`; they come from the expected type, else from the values given (§26.72). Nothing takes its type from a later line.
- Generic arguments are inferred deterministically from expected types, resolved parameter shapes and arguments using §6.4; a bare argument may acquire a read-only `view` only after the unique callee signature is known. If more than one substitution survives, require explicit `<...>` or an annotation. No cross-function/global inference, speculative overload choice, ownership-dependent fallback or runtime type changes.
- There is no `any` dynamic type, implicit boxing or implicit runtime casting. `as` is the explicit scalar conversion operator, restricted by the numeric/pointer safety rules.

**VALID:**

```kon
let age = 20                   // i64
var speed: f32 = 4.5
var history: List<i32> = list[]
let samples: [u8; 3] = [1, 2, 3]
var block: [u32; 64] = [0; 64]
```

**INVALID:**

```kon
let values = list[]            // K2-TYPE-001: element type unknown
var age = 20
age = "twenty"                 // K2-TYPE-002: static type mismatch
```

### 2.3 Mutability, copy and ownership

`let` forbids reassignment through that binding; `var` permits checked updates. Types proven `Copy` are duplicated by value without invalidating their source. All other owned values are affine. An owned **non-Copy, addressable named place** (including a field) may be consumed only with **`take place`** across calls, let/var initializers, reassignments, struct/enum/list initialization, closure capture, and owned pattern destructuring.

**approved 2026-11-06 (Track B Core) — how a type is proven `Copy`:** primitives and other compiler-owned Copy types are Copy; a **non-generic** `struct`/`enum` is Copy only if it declares `implements Copy` and every field/payload is Copy (opt-in, unchanged). An **instantiated generic nominal** `N<A1..An>` (n ≥ 1) is Copy exactly when every field and variant payload type, after substituting `A1..An`, is Copy and the instance has no drop obligation (no owning field, no destructor); the check recurses through nested instantiations up to the fixed nesting limit and fails closed beyond it. Otherwise the instance is affine. Copy status belongs to each concrete instantiation: `W<i32>` may be Copy while `W<String>` and `W<P>` (with `P` not declared Copy) stay affine. Inside a generic body, an instance over a type parameter (e.g. `W<T>`) is treated as affine even when `T: Copy`. For a Copy instance, `let b = a`, owned argument passing and `take a` are Copy reads that leave `a` initialized; mutating the copy never affects the source. Conformance tests: `v2/compiler/tests/copy_semantics.js`, `v2/compiler/tests/track_b_core.js`. 

**Safe Implicit Move on Return Exception (§2.3, §25.1):** As a single, narrowly defined exception, returning an owned named local binding or value parameter (`return x`) does NOT require `take x` provided all 7 conditions of the Return-Move Contract are satisfied:
1. `x` is an unprojected named local variable or owned parameter.
2. The function's declared return type is an owning value type matching `x`.
3. `x` is initialized and has not been previously moved on any reaching path.
4. No outstanding `view` or `edit` borrow conflicts with `x` at the return point.
5. No pending `defer` block in an active scope references `x` (avoiding liveness conflicts).
6. The transfer is purely affine without hidden clones or heap allocations.
7. All control flow paths independently satisfy ownership and lifetime safety.

Explicit `return take x` remains permitted as a valid uniform spelling. In contrast, returning field projections (`return take p.field`) still requires explicit `take`. An owned newly-created rvalue (constructor, function result, literal aggregate) flows directly into an owning slot without `take`. A `view`/`edit` capability never becomes ownership through `take`, and a `take` of a borrowed holder never extends its origin's lifetime.

`take` applied to an initialized `Copy` place is permitted as a uniform generic spelling; its effect is a Copy read with no source invalidation (a redundant-take lint MAY be emitted). For a non-Copy place, it transfers ownership and makes that place/field uninitialized, subject to v1's checked partial-move and drop-state rules. `take` is illegal on a temporary and on a `view`/`edit` capability. `clone()` is an explicit operation only where implemented, and may allocate. No implicit deep clone or allocation is introduced.

**Canonical examples (proposed):**

```kon
let a = String("A")
let b = take a                  // affine transfer; `a` becomes moved
var c = String("C")
c = take b                      // old `c` drops exactly once

func createName(): String {
    let name = String("KonLang")
    return name                 // VALID: safe implicit move on return
}

func identity<T>(item: T): T {
    return take item           // for Copy T: Copy read; for non-Copy T: move
}

struct Holder { name: String }
func wrap(name: String): Holder {
    return Holder { name: take name }
}
```

**Must reject:** `let b = a`, `Holder { name: a }`, `some(a)`, or `capture(a)` when `a` is a named non-Copy owner (without `take`). In contrast, `return a` is permitted for an unborrowed local owner under the safe return-move rule; returning a borrowed place or a variable referenced in a pending `defer` is rejected with diagnostic `K2-OWN-004` or `K2-DEFER-003`. A value produced as a new rvalue, e.g. `let b = String("B")`, does not require `take`. This rule is intentional semantic tightening relative to Revision 1.3 and requires migration diagnostics (§13).

Automatic cleanup follows deterministic reverse initialization order, with v1's approved field/element active-state rules. `break`, `continue`, `return`, `try` failure and early exits must clean exactly once. A dynamic owner must not be used after a move; error messages must name the consumed place.

### 2.4 Canonical type aliases (normative, revision 1.2)

A **type alias gives an existing type a readable name; it does not create a distinct nominal type**. This is the **only** canonical alias syntax. A declaration may appear at module scope, optionally marked `pub`; aliases cannot be declared inside functions, methods, `struct` bodies or `interface` bodies. Alias names share the type namespace with user structs, enums, interfaces, built-ins and imported types; duplicates and shadowing within that namespace are errors.

**VALID:**

```kon
type Players = List<Player>
type LoadResult = Result<Players, FileError>
pub type PairList<T> = List<Pair<T, T>>

func loadPlayers(): LoadResult {
    return ok(list[Player { name: String("Alex"), health: 80 }])
}
```

- `type Alias<T, U> = TypeExpression` permits generic parameters following the normal identifier and generic rules; every generic argument must be supplied or inferred by ordinary type inference, and unused generic parameters are rejected as a readability error. Aliases do **not** carry `where` clauses; the RHS must be well formed for every syntactically admitted type substitution. Constraints belong to the nominal types/functions they reference. Generic aliases can reference already well-formed `const` value parameters under §6.3, but cannot provide specialization, methods, interface implementations or additional trait/conformance rules.
- Semantic checking expands aliases before type equality, assignment, overload selection, ownership classification, destructor selection, borrow analysis, size/alignment and native ABI lowering. `Players` is exactly `List<Player>`: an owning `Players` moves exactly as `List<Player>` moves, with no implicit copy, cloning or new ABI symbol.
- A visible alias of a struct can name a struct literal or an update. For example, given `type Goal = walker.Wish`, `Goal { run: true, ..previous }` builds a `walker.Wish`. An imported public alias works the same way, as in `game.Wish { run: true, ..previous }`. Field visibility, field types and the rules for `..take` come from the expanded struct. Supply a generic alias's own arguments explicitly, as in `Entry<i32> { key: 7 }`. An alias that already fixes the arguments, such as `type Row = Entry<i32>`, needs none.
- Aliases do not affect nominal identity, type-layout, method lookup, generated ownership/drop behavior, C exports, symbol mangling for concrete instantiated nominal types or output performance. A public function using an alias in its source signature has the same ABI as the expanded canonical type, but diagnostics and docs SHOULD retain the alias spelling where informative.
- **Alias expansion must terminate.** Direct or indirect alias-only recursion is rejected even when an RHS mentions `Box`/`Option`/`List`: `type Loop = Box<Loop>` is invalid because `Loop` itself is not a nominal recursive type. Existing permitted nominal recursion through owning indirection is unchanged. Expansion limits are bounded, diagnostic and deterministic; successful aliases must not depend on import traversal order.
- Visibility: `pub type` permits imported code to name the alias; the expanded target must be accessible from the importing module according to the same effective public-API privacy rules. A private nominal type cannot be made public via an alias. Imports use `alias.TypeAlias` as for other types.
- A `type` declaration has no runtime initializer, does not allocate, cannot be used as a value/constructor and cannot be exported as a C symbol. Reflection or a new nominal identity must be modeled with a real `struct`/`enum`, not `type`.

**INVALID:**

```kon
type Loop = Box<Loop>       // K2-ALIAS-001: recursive alias cycle
type Count = i32
type Count = u32            // K2-ALIAS-002: duplicate type name
```

**Implementation test obligation:** normalize aliases in the source checker, then check that equivalent expanded types produce identical typed IR/ABI/copy-move-drop decisions; keep the original source alias names for human-readable diagnostics.

## 3. Functions, methods, scopes and modules

### 3.1 Function declarations

```kon
func square(value: i32): i32 {
    return value * value
}

func greet(name: view String) {
    print(name)
}

pub func createPlayer(name: String): Player {
    return Player { name: take name, health: 100 }
}
```

- `func name(params): Type { ... }`; the `: Type` annotation after the closing `)` is the return type. Omission means `unit`, not inferred return type. `func main() { ... }` is a valid unit-returning entry point and exits with status 0 upon normal completion; `func main(): i32` is allowed when an explicit exit code is needed. There is exactly one allowed entry point signature shape: zero parameters and `unit` or `i32` return.
- Every reachable path in a non-unit function returns a value; no implicit return of the final expression from a block.
- Parameters are immutable bindings by default. An owning parameter may be marked `var` when the function needs to update the locally owned value: `func count(var n: i32) { n += 1 }`; this does not mutate the caller's original value. `edit` instead explicitly borrows the caller's place.
- Default and named arguments are described in §26.47, and several functions of one name in §26.10. There are no variadic functions.
- Recursion is supported; backend resource and stack limits apply as in v1.

### 3.2 Methods live inside types — no `impl`

A `struct` or `enum` declaration contains **data members first, then methods**. A method always belongs to its declaring nominal type. There is no separate inherent-implementation block and no code-added methods to an already imported type in v2. This makes it obvious where an object's behavior is defined. Complex methods may delegate to private module-level free functions, which keeps the type body readable without introducing a second method-declaration style.

```kon
struct Player {
    name: String
    health: i32

    func heal(edit self, amount: i32) {
        self.health += amount
    }

    func isAlive(view self): bool {
        return self.health > 0
    }

    func consume(take self): String {
        return take self.name
    }
}

func main() {
    var player = Player {
        name: String("Alex"),
        health: 80
    }
    player.heal(20)
    print(player.isAlive())
}
```

The first parameter of a method is a mandatory **receiver**: `view self` (shared read loan), `edit self` (exclusive mutable loan), or `take self` (consumes owned receiver). It has no `: Self` spelling: the receiver's type is the containing `struct` or `enum`, possibly parameterized by its generic arguments. A function in a type without a receiver is called through the type, as in `Player.make(3)`; it may be declared there or at module scope. `Self` remains available as a type name in return/parameter annotations when needed, but never has to be repeated for the receiver.

`player.heal(20)` translates to a checked exclusive receiver borrow; `player.isAlive()` similarly borrows as `view`. To invoke a **consuming** `take self` method on a **named affine owner**, write `(take player).consume()`; a call on an owned temporary may use `makePlayer().consume()`. The compiler diagnoses further use of moved bindings and shows the move site. Calls never silently clone or heap-allocate. Interface method calls obey the same receiver rules. All borrows must meet the existing v1 loan/exclusivity contract, including returned origins, errors and temporary lifetimes.

Methods are private to their declaring module unless marked `pub func`; type declarations use `pub struct`/`pub enum` for visibility. A public method on a private type does not make the type publicly addressable. Field visibility follows the existing module access rules, not method visibility. Clarified on 2026-12-12: a field of a struct that the importing module can name is readable and writable from that module whether or not the field is marked `pub`; this is not an error. A `pub` field marks it as part of the public API. Derives require it on public structs, and compile-time introspection (`fieldsOf`, I11) lists only `pub` fields to other modules. Enforcing field privacy across modules would be a breaking change, so it is opt-in: an `opaque struct` (§26.32) hides all its fields outside the file that declares it. Only syntactically declared methods or statically provided standard-library/core methods participate in `.method` lookup.

approved clarification: a private implementation may satisfy a public interface and be invoked through a checked interface bound in the current function or enclosing generic type. The invocation must match that interface's required method and signature. Concrete specialization does not make the implementation an externally callable inherent method; a constraint checked for another function or an earlier call grants no such access.

`foo.bar()` resolves an inherent declared method first, then exactly one applicable interface method; equal-priority ambiguity is a compile error. It is never resolved by trying an alternate ownership operation or implicit conversion. `Interface.method(view foo, ...)` is the canonical explicit disambiguation for interface methods. Method calls never overload by return type.

For **free functions**, a formal `view T` permits checked `show(player)` autoborrow; a formal `edit T` requires `heal(edit player, 20)`; passing a **named affine owner** to an owned `T` formal requires `consume(take player)`. Owned rvalue temporaries may be passed by value directly. Receiver sugar follows declared capabilities only (§3.4). `take` is an ownership-move prefix expression, not an alternative method declaration; `move` retains its separate consuming-iteration meaning.

### 3.3 Modules and visibility

```kon
import "game/player.kon" as player
import "std/io.kon" as io

pub func start() {
    io.print("Starting")
    let result = player.create()
}
```

`import "relative/path.kon" as alias` is source-relative and statically resolved. Paths are canonicalized; modules may import each other in a ring (§26.9); imports expose only `pub` declarations. `export extern "C"` is not valid; use `extern "C" func ...` for imports and `export func ...` for native exports. `pub export func` permits both visibility and native symbol export. `alias.member`, `alias.Type`, `Type.Variant` are canonical; old `::` syntax is rejected. Multiple source definitions with equal exported symbols are errors.

`import "@/units/hero.kon" as hero` begins at the project (2026-12-27): the nearest folder above the importing source that has a `kon.toml`. Such an import stays right when its file moves to another folder, and it names the same source as the relative path does. In a dependency, `@/` is the dependency's own folder. Without a `kon.toml` above, the import is refused like one whose file is missing.

### 3.4 Signature-guided argument elaboration (normative revision 1.3)

**Goal:** only read-only borrowing may be inferred at a call site. The compiler first resolves a *unique* callee/instantiation and its parameter capabilities; only then can it insert a shared loan. It never chooses a different function, generic instantiation, ownership action or allocation to make source typecheck.

```kon
func inspect(player: view Player) {
    print(player.health)
}

func change(player: edit Player) {
    player.health += 1
}

func consume(player: Player) {
    print(player.name)
}

func main() {
    var player = Player { name: String("Alex"), health: 80 }
    inspect(player)              // automatic shared loan; does not consume player
    change(edit player)          // explicit exclusive loan
    consume(take player)         // explicit owned argument; player becomes moved
}
```

1. **Read-only auto loan:** for a formal `view T`, an argument with exact type `T` and an addressable, initialized place (named binding, checked field or indexed place) is implicitly shared-borrowed for that call, including across method and module-qualified free calls. An already valid `view T` is reborrowed as needed. A static `str` literal may provide a static `view str`. No automatic borrowing of non-addressable owning temporaries in v2; bind the temporary first, or pass an already explicitly created reference. Calls may still use `view place` where a first-class loan value is required, but the canonical spelling for a plain read-only call is `inspect(place)`. Writing `inspect(view player)` means the same; `kon lint --fix` removes the word.
2. **Explicit edit:** a formal `edit T` accepts only an explicitly written `edit place` expression or an existing compatible `edit T` capability, after static exclusivity checks. Method `edit self` may be auto-reserved only by its statically declared receiver on `.method(...)`; this does not extend to free-function arguments or arbitrary aliases.
3. **Explicit ownership everywhere:** a formal owned `T` receives a Copy value normally; a named/projected non-Copy owner MUST be written `take place` before any ownership transfer. Constructors and returned owning rvalues are already fresh and may flow directly into owned slots. Bare non-Copy places passed to an owning call are rejected with `K2-OWN-002`, never silently copied, moved, loaned, cloned or allocated. The **same rule** applies to owned binding, assignment, `return`, owned aggregate fields/elements, closure captures and destructuring (§2.3). A generic `take place` of a Copy type is legal but reads by copy. Existing `.remove()`/`.pop()` return fresh owning rvalues. Consuming methods follow the receiver rule above. For a formal generic `T`, the source syntax fixes whether an owner is transferred: inference must not invent a move or silently change `T` to `view T`.
6. **Generic capability resolution (revision 1.4):** `func use<T>(x: T)` called as `use(nonCopyPlace)` MUST be rejected, even if type inference would otherwise accept `T = Owner`. Write `use(take nonCopyPlace)` to transfer or `use(view nonCopyPlace)` to instantiate `T = view Owner` where the checked signature and lifetime/effect rules allow holding such a capability. With `func read<T>(x: view T)`, `read(nonCopyPlace)` is the only permitted implicit shared read borrow. Neither generic selection nor method dispatch may implicitly reborrow a value into an owning generic slot.
4. **Ordering and overlap:** arguments and receiver places evaluate left-to-right once. Checked receiver reservation, child reborrows, `try` error edges and last-use liveness remain mandatory. Call-site auto loans end at the last proved use under §4.5 and cannot escape without the callee's `from`/effect summary. Alias conflicts fail closed. Defaults, generic inference and operator resolution MUST NOT create ambiguous implicit borrowing.
5. **Debug/release invariant:** elaboration produces the same typed argument capabilities and native behavior in every build mode. Native/FFI calls retain explicit ABI contracts and do not acquire untyped auto loans. Calls must not introduce hidden `String` construction, generic boxing, deep cloning or allocator selection.

**INVALID:** `inspect(take player)` (cannot consume for a read-only parameter); `consume(player)` for affine `Player`; `change(player)` for an `edit` parameter; `change(edit immutablePlayer)`; or a call whose inferred shared loan overlaps an active exclusive loan. The compiler must report the requested capability and specific source place.

## 4. Memory safety, `view` and `edit`

### 4.1 Meaning

```kon
func show(player: view Player) {
    print(player.name)
}

func heal(player: edit Player, amount: i32) {
    player.health += amount
}

func main() {
    var player = Player { name: String("Alex"), health: 80 }
    show(player)
    heal(edit player, 20)
}
```

- `view place` creates a **read-only shared loan** of an initialized place; type `view T`.
- `edit place` creates an **exclusive loan** of a mutable, initialized place; type `edit T`.
- Loan creation is from a named place or its valid field/element projection, not from an ephemeral value whose storage expires at the end of the expression.
- A bare `T` place passed to a resolved `view T` formal is safely shared-borrowed (§3.4). A named affine owner passed to a value-taking formal requires `take`; a Copy value is copied, and a newly produced owning rvalue may be consumed directly. The compiler must never choose copy/move/loan based on optimization or incidental usage.
- A `view` loan may coexist with other `view` loans over the same place. No conflicting `edit` may overlap those loans. An `edit` loan excludes overlapping reads, writes, moves, drops and new overlapping loans, except safe nested reborrowing with suspended parent capabilities.
- Disjoint struct fields and statically proven disjoint fixed indices may be borrowed separately. Dynamic indices/ranges are conservatively overlapping unless a sound proof is available. **Provably unused local loans may end after their last semantic use** under §4.5. For all other cases, including unresolved holders, escapes and cyclic flows, the checker retains the conservative lexical/owner-lifetime restriction; it never guesses that a loan is dead.
- `view T` and `edit T` are checked reference capabilities, not ordinary first-class raw pointers. They cannot be cast to integers, copied as arbitrary bits or passed by value to C ABI signatures. Unsafe raw pointers remain distinct.
- The v1 approved composition, recursive schema and lifetime contracts are the safety baseline. New syntax must lower to the same semantic model or a formally justified extension; never loosen the borrow checker just to accept a pretty example.

### 4.2 Access through loans

`player.health` works for owning `Player`, `view Player` (read-only), or `edit Player` (read/write) with static access checking. There is no required explicit `*` dereference for safe field access. Borrowing a field yields a projected capability, with origin tracked through the parent. Assignment to an owned field is permitted only through a mutable place or compatible `edit` loan; new right-hand side is evaluated before dropping the old value.

In a method call, the compiler proves and activates receiver capability before executing the body, respecting left-to-right argument evaluation and preserving the v1 reservation/alias constraints. If another argument overlaps the receiver, the call is rejected; it must not silently retime effects to make it work.

**INVALID:**

```kon
var n = 10
let reading = view n
let writing = edit n             // K2-BORROW-001: `reading` is used below
print(reading)                    // a still-live shared loan conflicts with `writing`
```

**INVALID:**

```kon
let buffer = String("abc")
append(edit buffer, "d")         // K2-BORROW-002: immutable root
```

### 4.3 Returned borrows and multi-origin field-sensitive provenance (revision 1.4 proposal)

Any function returning a `view`, `edit`, or aggregate containing potentially escaping borrowed fields MUST declare its return origin(s). A single source uses `from source`; multiple independent sources use `from (sourceA, sourceB, ...)`. There are **no source-level Rust-style lifetime variables**, and this notation does not reduce origin checking to simple lexical scopes.

```kon
func first<T>(items: view List<T>): view T from items {
    return view items[0]
}

func firstEditable<T>(items: edit List<T>): edit T from items {
    return edit items[0]
}

struct Pair<A, B> {
    first: view A
    second: view B
}

func pair(a: view Config, b: view Config): Pair<Config, Config> from (a, b) {
    return Pair { first: a, second: b }
}
```

1. **Origin contract:** `from a` constrains all escaping borrowed output paths to storage reachable through `a`; `from (a,b)` permits such paths to originate from the union of named input sources. The compiler MUST infer and verify a more precise checked provenance summary **per field/projection** when it can do so; the annotation is an upper bound, not permission to fabricate untracked sources. An output return from a local owner or a consumed owned parameter is illegal. `from static` is allowed only for immutable references into actually static storage. `from self` is valid for borrowing receivers, not `take self`.
2. **Field-sensitive paths:** for a known aggregate `Pair`, `first` retains the loan from `a` and `second` from `b`. A view of `pair.first` is governed by its own path and dependent aliases; a future reference to `pair.second` need not keep `a` borrowed. A field's loan is released early **only after a CFG proof** that no future read, reborrow, move, callback, destructor, or escape can access that field or a dependent alias (§4.5). Mere absence of a textual mention does not end its lifetime.
3. **Type/region constraints:** borrowed fields are not independent owners. An already valid shared `view T` capability can be reborrowed into a `view T` field as a checked reference; writing `view a` when `a` already has type `view T` must not invent a nested `view view T` type. A value with borrowed fields cannot be stored or returned across any origin's lifetime. Moving the aggregate transports its attached origin/effect metadata and NEVER extends those origins. No generic erasure, interface conversion, closure capture, or raw-pointer conversion may erase the origin constraints. A return signature's `from` list must name only parameters with verified safe loan roots; duplicates and non-parameter names are errors.
4. **Control flow:** merges take the union of *possible* origin sets per escaping projection; branches and loops are checked with path-sensitive information where provable, and otherwise conservatively union. Dynamic indices, recursive graphs, opaque generic projections and unknown callbacks may force conservative aggregate-wide loans. Inability to prove sound path separation rejects a conflicting operation; it never authorizes early mutation.
5. **Exclusive origin:** a returned `edit` loan must be derived from a compatible exclusive input capability; no two overlapping exclusive outputs may coexist unless the compiler proves disjointness. A `view` can be derived from `edit` via a checked shared reborrow and parent suspension. All outputs are constrained by the shortest relevant live owner lifetime, but a proven-dead independent field loan may end before another retained field loan.
6. **ABI/effects:** externally visible generic functions and modules have checked return-provenance/effect summaries; compiled callers never reconstruct origins from a type name alone. This summary representation must remain stable under O0/O2 and cross-module compilation. The underlying native representation MAY erase metadata at runtime **only after** static proof preserves the same lifetime, alias and destruction guarantees.
7. **Borrows carried inside other values** (added 2026-12-16 after the attack rehearsal):
   - A write through a local edit binding (`let e = edit r`, `for edit x in xs`, an `edit` result of a call), or below a field that holds an `edit` reference, is a write into the value that binding or field edits. That owner holds the written loan from then on. At a return, an `edit` parameter may hold no loan at all below such a field (`K2-BORROW-003`): it lands in storage the caller cannot see.
   - A by-value parameter of a Copy type that holds a borrow (a slice, `Option<view T>`, a tuple, an array, a Copy struct with a `view` field) carries its caller's loan exactly like an owned one. Returning it needs `from`, and the named origin is checked.
   - A by-value parameter whose type may hold a borrow but need not (a type parameter, a closure) carries its caller's loans too. Returning it needs no `from`, but every call's result derives from that argument. At a direct call, each `edit` argument may afterwards hold that argument's loans, because the callee may store it there. A closure's own `edit` parameters keep to their own storage, since closures are called indirectly.
8. **No value holds a borrow of its own storage** (added 2026-12-20 after the second attack, findings H and I). A loan of a place inside a value may not be held by a place of the same value: `r.v = view r.names[0]`, `self.v = view self.names[0]` in an `edit self` method, the same through an `edit` parameter, a local edit binding, `for edit`, a closure, a call result that derives from the field, a local that is stored afterwards, or one array element borrowing another. It is `K2-BORROW-004` where the loan reaches the value. Growing, replacing or moving the value would free what the borrow points at, while every access through the value counts as a use of that loan. The rule is checked where a loan is added to a holder, so every route that carries the loan is covered, including inside a callee or a closure, where the caller could not see it. Two forms stay legal: a reference rebinding itself (`cur = view cur.next`), where the reference holds the loan and not what it refers to, and copying a borrow between two fields of an `edit` parameter (`d.v = d.w`), which carries the caller's loan, not a loan of the parameter's storage. Tests: `v2/compiler/tests/attack_second.js`.
9. **A copy is a place of its own** (added 2026-12-24, finding 34). Where a loop, a pattern or a `let` gives a name to a Copy value out of something that is looked at, the name holds a copy, whatever the value came from (§5.4): in `for x in all { ... }` over a `view List<u64>`, `view x` lends the copy and not the element (a function that gives back a `view` of that type is the exception: §26.209). Such a loan ends with the scope of the name, which in a loop is one round. Returning it is `K2-BORROW-003`, and a use of it after the scope is `K2-BORROW-004`; the message says to lend the element itself (`view all[i]`). Only a place behind a reference (a `view` or `edit` value, an element of a slice, what a raw pointer points at) can be lent on past the local that holds the reference; a reference in another field, or in a payload beside it, changes nothing. A name of a non-Copy element is a `view` already and may be lent on, so a generic body that lends its loop's name is refused for the Copy types it is called with, not for others. `kon lint` tells its author before anyone calls it (`not-for-copies`): it looks at the file's generic bodies as if each type were a copied one. Tests: `copy-*` and `accept-copy` in `v2/ownership/tests/attack6/`.
10. **A borrow follows its value into another type** (added 2026-12-24, finding 35). Where a value is made out of one of another type (the result of a call, the element of a loop over an array, the error that `try` hands on), the whole of the new value holds the borrows of the old one: which field held them there says nothing about the new type. So any use of the new value, of any part of it, is a use of the borrow. In a loop the elements of a `ViewSlice` and `view s[i]` borrow what the slice was made from, not the slice: they may outlive its name and its next value, never the list. `edit s[i]` needs an `EditSlice`; on a `ViewSlice` it is `K2-BORROW-002`. A method `view self` that returns a reference or a slice out of a field (`return self.items`) lends what is behind that field, so the struct itself may go. Tests: `lend-*`, `slice-*` and `accept-slice*` in `v2/ownership/tests/attack6/`.
11. **A value given to itself keeps its borrows** (added 2026-12-24, findings 60 and 61). An assignment ends the borrows of what it writes over and brings those of the new value, and the new value is worked out first: after `e = e`, `w.t = w.t` or `h = take h` the variable borrows what it did. Elements of an array that no constant names count as one: after `g[i + 1] = g[i]` any element of `g` may hold what any of them held. Tests: `self-*` and `accept-self*` in `v2/ownership/tests/attack6/`.
12. **A call may move borrows about in what it can change** (added 2026-12-25, finding 62). A function may give a borrow in one part of its `edit` argument to another part of it (`self.a = self.b`), and its signature does not say so. So after the call every part of what the argument refers to may hold what any part of it held before, and the result may hold it too. The same goes for what every `edit` reference inside the argument refers to, each for itself: a borrow never goes from one such value into another, for that the function itself is refused (rule 7). It holds for a function that writes a value which can hold a borrow to anything but a plain variable of its own, for one that calls such a function, and for every one whose body is not known at the call: a function value, a closure, a method of an interface or of `dyn`, foreign code. After a function that moves nothing the parts stay apart, and a type with one place for a borrow is not touched by this. Tests: `moved-*` and `accept-moved*` in `v2/ownership/tests/attack6/`.
13. **An `edit` that a call gives back changes, whatever it stands in** (added 2026-12-25, finding 39). Where the result of a call borrows from an `edit` argument, each part of the result borrows it either for change or to look at, and the type of that part says which: for change if it is or contains an `edit T`, an `EditSlice<T>` or a closure that captured one. So `Option<edit T>`, `Result<edit T, E>`, `EditSlice<T>` and a struct, an enum or a tuple with an `edit` in it hold their place as a plain `edit T` does: until their last use nobody else reads it, looks at it or changes it. A part that only looks (`Option<view T>`, `ViewSlice<T>`) lets others look too, though the argument was an `edit`. Tests: `within-*` and `accept-within` in `v2/ownership/tests/attack6/`.

**Invalid:** return a loan of a local `String`; return a `Pair` borrowing from a destroyed local; edit `a` while `pair.first` or any dependent alias may still be used; return an aggregate from `(a,b)` with an unlisted third origin. **Potentially valid:** use only `pair.second` after static analysis proves `pair.first` and every dependent capability can never again be accessed, while `a` stays alive; this is an optimization of loan precision, not a change to drop order.

**Implementation note:** This proposal changes the single-origin-only model of Revision 1.3. It must be reviewed and accepted explicitly before being treated as canonical. Full conformance coverage for nested aggregates, branches, loops, projections and destructors is mandatory (§25).

### 4.4 Box, raw pointers and unsafe

`Box<T>` preserves v1 semantics for construction, move, deterministic cleanup and raw transfer, and owns exactly one heap allocation. `Box(value)` makes one, with the type of `value`, and `unbox(b)` moves the value out. What is in it is read and changed where it stands (§26.203). There is no `Shared<T>` or `Foreign<T>` (decision of 2026-12-22): shared and cyclic data uses `Pool<T>` with `Ref<T>` (§26.12) or a `region` (§26.39), and a handle from C belongs in an `opaque struct` (§26.32).

`unsafe { ... }` allows **only explicitly enumerated** raw operations (pointer dereference, pointer/integer conversions, adoption, FFI calls). It does not disable safe-language ownership checking globally. A raw pointer carries no tracked loan; the programmer remains responsible for allocation origin, alignment, lifetime, aliasing and correct deallocation. Safe APIs must not launder raw pointers into valid references without checking/proving their contract.

**Pointer dereference.** Inside `unsafe`, with `p: *T`, `*p` reads one `T` at the address `p` and `*p = value` writes one. `T` must be an integer, a float, `bool` or a raw pointer; the address need not be aligned. Outside `unsafe` either form is `K2-UNSAFE-001`; any other `T` is `K2-TYPE-002`. Reads and writes keep their order among calls, and code that contains them is never treated as free of memory effects.

```kon
var values: List<f32> = list[1.5 as f32, 2.5 as f32]
unsafe {
    let second = (values.data() as u64 + 4) as *f32
    *second = *second * (2.0 as f32)
}
```

**Lending what stands at an address** (2026-12-31). Inside `unsafe`, `edit *p` and `view *p` lend the `T` at `p: *T` to a call, a `let` or a result: `change(edit *unit, 3)`. `T` is any type but `str` and a `dyn` interface, whose borrows are more than an address. The compiler knows no owner of such a loan, so nothing ends it and two of them may meet: that the address is right and lives long enough is the programmer's word. A function that gives it on says whose it is, `func unit(edit self): edit Unit from self`. `take *p` is refused; `Box.fromRaw(p)` takes a box back.

**The place of a value.** Inside `unsafe`, `edit n as *T` and `view n as *T` are the address at which `n: T` stands (§26.96 point 5).

### 4.5 Last-use loan ending (normative, revision 1.2)

**Objective:** a local `view`/`edit` loan no longer blocks a later nonoverlapping operation merely because a lexical block has not closed, **when the compiler can prove that no future execution path will use the loan or a dependent capability**. This is not garbage collection, a runtime reference count, an extension of referent lifetime, or a license for unsafe aliasing.

**VALID: loan becomes dead after its final use:**

```kon
func main() {
    var player = Player { name: String("Alex"), health: 80 }
    let reading = view player
    print(reading.health)
    player.heal(20)          // valid: no future use of `reading` or its descendants
}
```

**INVALID: overlapping uses remain:**

```kon
func main() {
    var player = Player { name: String("Alex"), health: 80 }
    let reading = view player
    print(reading.health)
    player.heal(20)          // K2-BORROW-001: `reading` must still be usable below
    print(reading.health)
}
```

**Required semantics and analysis rules:**

1. The compiler constructs a resolved typed control-flow graph (CFG) after desugaring calls/methods/`try` and before native lowering. A backwards liveness/loan dataflow computes, to a fixed point, the *semantic last use* of each loan **and every dependent lease**, including reborrows, projected fields, aggregates, returned handles, branches, loops, match arms, closures and error/cleanup edges. The analysis must be sound under all control-flow paths and both O0/O2 compilation; it does not require a reference to remain usable solely because its name is in scope.
2. A loan may end at a program point **only if** no later reachable operation can read/write/return/capture/drop-with-use the loan or a holder/alias/projection whose behavior depends on it, and no later code can reactivate it through a suspended parent. A last use ends the loan **after** that operation, not before it. Parent reborrows resume only after all conflicting child loans are proven ended. Merely having the final visible identifier use is insufficient when there are dependent capabilities.
3. Owning aggregates and closures holding a borrowed value must be tracked through moves and destruction. A holder's destructor, deferred cleanup, error propagation, explicit `drop`, alias transfer or foreign callback that can observe the referent counts as a use; no shortening before the last such obligation. For a borrowed holder that has no user-defined destructor and whose intrinsic cleanup provably cannot observe its referent, the analysis may treat it as dead once neither its payload nor its lease can be accessed again. If a destructor/callback effect is unknown, **do not shorten**. Safe raw pointer conversions may not be used to launder a reference or circumvent lifetime requirements.
4. An actual escape (returned reference or holder, surviving closure capture, function argument that stores a lease, cross-call origin not summarized, recursive borrowed graph with unknown provenance) keeps the conservative lifetime constraint. Borrowed returns still **must** satisfy §4.3 `from source`; last-use shortening never makes returning a loan of a local owner legal, never lets references outlive owners, and never permits overlapping `edit` or `edit`+`view` on the same live place.
5. For each call, use the callee's checked borrow/effect summary: whether arguments can be stored/returned, whether dependent output loans persist, whether a callback is invoked and which places are read or mutated. For code where effects/provenance cannot be established, conservatively retain the loan. Native/FFI calls through `unsafe` remain governed by explicit programmer obligations and cannot be considered a general safe escape.
6. Branches join loans with the **union** of possibly-live dependent capabilities. Loops require convergence to a sound fixed point; if the analysis exceeds a documented resource limit or cannot prove absence of future use, reject the conflicting operation with a clear reason. `break`, `continue`, `return` and `try` error edges participate fully in borrow and cleanup analysis. A loop's repeated executions must not make a ref available prematurely.
7. This feature may only **remove false-positive borrow conflicts** for memory-safe programs; it MUST NOT change value move rules, point of deterministic destructor invocation, observable side effects, integer/FFI behavior, runtime allocation strategy or borrow overlap legality. A `let` variable can remain in lexical scope while a provably dead borrowed capability is no longer usable through any future path. Scope-based *owner cleanup* remains unchanged.
8. Both old lexical examples and new last-use cases must pass differential memory-safety tests. The checker must reject programs with conflicts on a feasible or conservatively possible path. If an ownership trace cannot be proven sound, the accepted source language is conservatively narrower and the diagnostic MUST state the proof limitation; runtime checks, compiler crashes or unsound acceptance are not alternatives.

**Revision 1.4 proof obligation — aggregate precision:** loan dataflow tracks per-projection origin sets and dependent destructor/callback uses; it may collapse to a larger region when static proof cannot distinguish aliases. Move/drop-state changes to a field invalidate later access to that field, but do not erase loans owned by independent living projections. No code may mutate an origin while any possibly-live accessible projection or deferred action aliases that origin. Field-sensitive analysis is not license for reference invalidation or early drop. This requirement applies transitively through returned aggregates and closures.

**Evidence gate:** before v2 Stable, include negative and positive cases for branches, loop backedges, disjoint/overlapping projections, nested reborrows, Box/List holding views, moves, captures, returned `from`, FFI, premature owner destruction, destructors, `defer`-registered future reads/edits and `try` cleanup, executed under available native sanitizer and target suites. A simple last-variable-occurrence heuristic **does not qualify**.

### 4.6 Deterministic scope actions and resource order (normative revision 1.3)

The new `defer` statement registers code to execute **when the innermost enclosing lexical block exits** through fallthrough, `return`, `break`, `continue` or propagated `try` failure. This is a scope-exit action, not a GC finalizer, coroutine or exception handler. `defer` never itself allocates merely because it is registered.

```kon
func compute(success: bool): Result<i32, i32> {
    if success {
        return ok(42)
    }
    return err(7)
}

func process(success: bool): Result<i32, i32> {
    let label = "Finished"
    defer {
        print(label)
    }
    let value = try compute(success)
    return ok(value)
}
```

- Canonical syntax is `defer { statements }`. A `defer` body must have `unit` effect and cannot contain a `return`, `break`, `continue`, `defer` registration, `try` propagation, `unsafe` operation without its own explicit `unsafe`, or suspend/escape the scope. `defer` is illegal at module scope, in const expressions and when its body would reference an uninitialized or subsequently moved place. Block syntax is required for legibility.
- Each encountered registration executes **once**; conditional branches register only on paths taken. Registration order is dynamic; actions execute LIFO within their block. An inner block's actions finish before outer block actions. The action body evaluates when exiting, not when registered; local variables are read at that time, so borrow liveness treats those future reads/edits as real uses. It cannot observe values after their storage has been destroyed.
- **Drop order:** pending defer actions execute *before* automatic destruction of local owners in that lexical scope; then remaining initialized owners drop in v1's reverse order. Explicit `drop` before a scheduled defer is rejected if that defer can use the owner. Actions cannot consume local owners whose automatic cleanup they would duplicate unless the compiler verifies move/drop state exactly. Error exits must run exactly the same actions and cleanup order as ordinary exits.
- **A value nobody names:** what a statement leaves behind and owns something is freed where the statement ends, once, before the next statement runs: the result of a call that stands alone (`names.pop()`), the value of a `match` or `try` that stands alone, `take name` as a statement. So is an argument of a call that is never made because a later argument left by `try` or `return`. Until then it counts as an owner like any other, so nothing borrowed from it can go on being used.
- A `defer` action is lowered into validated cleanup CFG paths before last-use analysis and Kon IR generation. Unknown effects and possible aliasing block premature loan shortening. No compiler may substitute C++ destructors or platform-specific exception semantics for this rule.
- Calls inside `defer` use normal `view`/`edit`/`take` rules. A `defer` action that might fail must explicitly consume/handle its `Result` in its own body (e.g. `match`; `K2-USE-002` when it does not, §8.3); it cannot propagate an error out of the exiting function. Traps remain traps and are not magically caught; a trap before scope-exit actions is not promised to unwind unless the corresponding runtime contract explicitly supports it.

**Revision 1.4 cleanup CFG contract:** Lower every reachable lexical scope exit into effect-checked LIFO cleanup nodes, then run liveness, borrow/provenance and initialization-state analysis across the same graph. `return expr` first evaluates its result and establishes all output-loan origin constraints, then executes defer actions, then drops remaining initialized owners. A pending `defer { mutate(edit x) }` conflicts with a returning borrow from `x`, even if local source variable names have no later textual uses. A previous read borrow may end before a later deferred edit **only if** no reachable execution path (including the return value and nested defer bodies) can observe it again. The compiler must not double-run defers or double-drop moved fields on `try` failure, `break`, `continue` or nested scopes.

**Conformance:** ordinary/failing/early exits, nested defers, conditional registration, loop iterations, last-use-borrow dependencies, at-most-once cleanup and no use-after-drop must pass native/sanitizer tests. In particular, `defer { print(x) }` keeps a loan-relevant future use of `x` until block exit.

## 5. Collections, strings, iterators

### 5.1 Arrays and lists

```kon
let fixed = [10, 20, 30]            // [i64; 3]
var dynamic = list[10, 20, 30]      // List<i64>
dynamic.add(40)
dynamic[0] = 50
print(dynamic.length)
```

- Fixed arrays `[T; N]` have compile-time length. `[value; N]` builds a fixed array of `N` copies: `value` is evaluated once, its type must be Copy, and `N` is an integer literal or a constant expression (§26.23) no larger than 65,536 (`K2-CONST-001` otherwise; a non-Copy value is `K2-TYPE-002`). Lists `List<T>` own heap storage with dynamic length and explicit capacity. `list[...]` allocates. `list[]` requires an expected `T`.
- `.length` is a **read-only property** returning `u64`; it is not a method and cannot be assigned. Fixed array length is compile-time-known.
- `.add(value)` appends and may reallocate; `.pop()` returns `Option<T>`; `.remove(index)` removes and returns `T`, shifting elements; `.set(index, value)` replaces an existing element; `.clear()` drops all elements, and `.truncate(length)` those behind the first `length` (§26.200). Indexing `list[i]` or `array[i]` performs checked access in all build modes.
- **Crucial ownership distinction:** `let x = list[index]` reads a Copy element by value but **does not move a non-Copy element out of a list**. To extract ownership, use `list.remove(index)` or `list.pop()`. `view list[index]` creates a shared element loan; `edit list[index]` creates an exclusive element loan. Index assignment is a checked replacement that destroys the old owner exactly once.
- Fixed array indexed owner extraction follows v1's consume-whole-array contract unless deliberately redesigned later; `view array[i]` is the safe in-place non-Copy access. This distinction MUST appear in diagnostic wording.
- No collection modification that reallocates/changes length while live element views/edits or iterators borrow the storage. The compiler rejects structural mutation until the relevant loan ends.
- `.capacity` is a read-only property for dynamic lists and strings when available; requesting capacity never allocates.
- `List<T>.filled(count: u64, value: T): List<T> where T: Copy` returns a list of `count` copies of `value`, with length and capacity both `count`, in one allocation. Its overflow and allocation failure trap like `.reserve(count)` on an empty list, before any element is written. `T` must be Copy and must not hold a borrow; a generic `T` is checked when instantiated. `List<T>.filled(0, value)` is an empty list.

### 5.2 Maps and sets

Core library types `Map<K,V>` and `Set<T>` are genuinely type-generic, with static `Hash` and `Equal` interface bounds on keys. They are not syntax magic and are not necessarily available in the v2.0 minimal freestanding runtime.

Canonical methods: `map.insert(key, value): Option<V>`, `map.get(view key): Option<view V>`, `map.remove(view key): Option<V>`, `map.length`, `set.add(value): bool`, `set.contains(view value): bool`, `set.remove(view value): bool`. `get` borrows rather than cloning an owning value. `map[key]` indexing and `map[key] = ...` are **not** in v2.0; use explicit APIs to avoid ambiguous missing-key and ownership behavior. Hashing must be consistent with equality and have documented adversarial-input handling.

### 5.3 Text

```kon
let literal: str = "Hello"
var message = String("Hello")
message.append(", Alex")
print(message)
```

- A string literal is static `str` without owning heap allocation. `String(source)` is an explicit allocation with owned UTF-8 storage. Its `source` may be `str`, `view str`, or `view String`; a `String`-owned input is instead moved only through a separately named ownership-taking operation. A text literal given as an argument, a field or a list element where a `String` is expected makes one, which allocates (§26.14). A `str` value is never converted without `String(value)`.
- `String` and `str` expose **`.byteLength`** (read-only `u64` property: UTF-8 bytes, not including any private trailing NUL). String `.length` is **invalid** in canonical v2 (K2-TEXT-001); `.length` is retained for arrays, Lists, Maps and Sets. This makes source code unambiguous about byte versus text measurements.
- **`.characterCount()`** returns `u64` number of Unicode scalar values (code points excluding surrogate code points, as guaranteed by valid UTF-8), not visual glyphs; `.graphemeCount()` returns `u64` number of Unicode *extended grapheme clusters* under Unicode UAX #29. Both receive a shared `view` and scan text without implicit persistent allocation; neither claims O(1) time.
- The Unicode tables and segmentation rules are part of a pinned, tested standard-library data release, **Unicode 17.0.0** for the v2.0 contract. Identical source must give identical counts on supported hosts and targets, regardless of host ICU/locale. The build must package/version the exact data and include reproducible checksums; no runtime downloads. The Unicode revision cannot be changed in a patch release without explicit compatibility review and updated golden tests.
- Example `"Xin chào"` has **9 UTF-8 bytes and 8 Unicode scalar values**; grapheme count is 8 in this example. Combining marks, regional-indicator flags, emoji ZWJ sequences, Indic conjuncts and CRLF must be represented in golden Unicode conformance fixtures. Counts never depend on terminal rendering.
- **VALID:** `text.byteLength`, `text.characterCount()`, `text.graphemeCount()`; **INVALID:** `text.length`, `text.characters()`, `text.graphemes()` (K2-TEXT-001 and an actionable replacement suggestion). `str` and `String` share these names and counting semantics. Collection `.length` remains O(1) as promised by §5.1. UTF-8 byte offsets are never silently interpreted as scalar or grapheme indices.
- `.byte(i)` returns the checked UTF-8 byte at index `i`; `text[i]` is **not** defined, avoiding confusing byte/codepoint indexing. `.sliceBytes(start, end)` returns a text view and requires UTF-8 scalar boundaries, or traps with an explicit bounds/UTF-8 error according to the API's declared return type.
- `.append(source)` mutates `edit String`; if invoked as a method on a mutable owning variable, receiver sugar borrows it exclusively. `.clear()` preserves the valid empty UTF-8 invariant.

**Example of unambiguous Unicode counts:**

```kon
let text = "Xin chào"
print(text.byteLength)          // 9 UTF-8 bytes
print(text.characterCount())   // 8 Unicode scalar values
print(text.graphemeCount())    // 8 extended grapheme clusters
```

### 5.4 For loops

```kon
for index in 0..10 {
    print(index)
}

for item in items {
    print(item)
}

for edit item in items {
    item.health += 1
}
```

- `start..end` denotes a half-open integer range; both bounds are evaluated exactly once, with no allocation. Both must be of the same integer type; step is +1. Decreasing or custom-step ranges use explicit loop/iterator APIs, not surprising implicit behavior.
- For built-in fixed arrays, lists and slices, `for item in collection` uses a **shared borrow of the collection** for the loop and yields: (a) a Copy value for Copy element types; (b) a `view T` for affine element types. A shared iteration never moves owners out of the collection.
- When `collection` is an owned temporary, such as a call result or a `list[...]` literal, it is kept alive until the loop ends and dropped exactly once on every exit (`break`, `continue`, `return` or the end). Iteration is by shared borrow, as above. A view of one of its elements cannot outlive the loop. `edit` and `move` iteration still require a named place.
- `for edit item in collection` requires a mutable collection and borrows each element exclusively while also locking collection structure. The `edit` element loan must not escape the iteration body; no length-changing operation is permitted inside the loop. Explicitly writing `edit` makes mutation visible to a beginner.
- `break`/`continue` run normal scope cleanup. Modifying a structural collection during iteration is rejected by the borrow checker, not deferred to a runtime surprise.
- Custom iterator objects are supported through an `Iterator<T>` interface with `next(edit self): Option<T>`; this yields **owned or Copy elements** by value, not references into the iterator. Borrowing custom iterators require separate lifetime-safe APIs; they are not secretly permitted through `Iterator<T>`. An explicit iterable protocol requires `intoIterator(take self): I` where `I: Iterator<T>`; `for item in move generator` uses this consuming form. Built-in collection borrowing is not desugared to this owning protocol.

## 6. Generics, interfaces and implementations

### 6.1 Generic declarations and instantiation

```kon
struct Pair<A, B> {
    first: A
    second: B
}

func identity<T>(value: T): T {
    return take value
}

let pair = Pair<i32, String> {
    first: 42,
    second: String("answer")
}
```

- Generic parameters are nominal type parameters with no runtime erasure in the base implementation. Monomorphization specializes generic functions and types for concrete type arguments.
- Code inside a generic function may use only operations valid for every type admitted by its constraints; it cannot rely on duck typing.
- Generic recursion/specialization explosion must have finite compiler limits with diagnostics, not silent truncation, stack overflow or unbounded JIT behavior.
- Generic instantiation must preserve precise ownership/drop/ABI of each concrete type. No implicit boxing, heap allocation or dynamic dispatch is introduced by using `<T>`.

### 6.2 Interfaces and declared conformance

`interface` defines required method signatures. A type opts into an interface **at its own declaration**, using the readable `implements` keyword; it supplies matching methods in that same body. This is the only user-source conformance syntax: there is no `impl Interface for Type`, separate extension block, or automatically inferred structural conformance.

```kon
interface Show {
    func toText(view self): String
}

struct Player implements Show {
    name: String
    health: i32

    func toText(view self): String {
        return String(view self.name)
    }
}

func describe<T>(value: view T): String where T: Show {
    return value.toText()
}
```

- `struct Name implements InterfaceA, InterfaceB` and `enum Name implements InterfaceA` are valid. Generic types may include `where` constraints before the `{` body, e.g. `struct Wrapper<T> implements Show where T: Show { ... }`. Each method's receiver, parameter types, return type, origin and visibility must satisfy its interface requirement. A required method has a signature only; one with a body is what a type gets that does not write it (§26.108).
- Required interface methods are implemented as ordinary methods inside the declaring type. One method can satisfy more than one interface only if **all** corresponding signatures and contracts are identical. Incompatible same-name requirements are rejected; no aliases or compiler-generated forwarding are invented.
- The coherence rule allows the type to declare each interface at most once, with no overlapping conditional conformance across instantiations. V2 does **not** allow downstream code to retrofit new interfaces onto a foreign type. Built-in primitives and collections have compiler/stdlib-owned conformance definitions; users cannot replace them.
- Generic constraints use `where T: Show + Equal`. Interface calls are statically selected and monomorphized, without runtime vtables, dynamic dispatch, specialization or type erasure. Dynamic dispatch exists only where the source asks for it with `as dyn I` (§26.18).
- Built-in interfaces include `Copy`, `Clone` (§26.202), `Equal`, `Order`, `Hash`, `Show`, and `Iterator<T>`. They need no import. `Copy` is a compiler-validated marker available only for eligible non-affine types; `implements Copy` cannot force a `Box`, `String`, or other owner to become bitwise-copyable. approved 2026-11-06: `Copy` is the single compiler-validated exception to declared conformance — an instantiated generic nominal satisfies `Copy` (including `where T: Copy`) by the structural rule in §2.3 rather than by declaration; `implements Copy` on a generic declaration remains rejected, and no other interface is ever inferred structurally. Standard-library core types can have pinned built-in implementations even when their source declaration is compiler-provided.
- `Equal` and `Hash` must agree on equality. `==` and `!=` work on numbers, `bool`, text (of every kind beside every other, §26.124) and enums without payloads, and `<` and the others on numbers and text (§26.141); a struct has `==` through its `equals` (§26.204) and `<` through its `compare`, and what holds others has both when all in it does (§26.207). V2 forbids user-defined arithmetic operator overloading, except that a Copy struct may opt into `+ - * /` and unary `-` through the core interfaces `Add`, `Sub`, `Mul`, `Div` and `Neg` (§26.17), which call its own method directly. Borrowed operand operations must not mutate the compared input.
- Name conflicts and interface qualification follow §3.2. There is one way to implement user-defined interface methods: inside the local type declaration.

### 6.3 Compile-time constants and value-parameter specialization (normative revision 1.3)

V2 supports a **restricted, pure compile-time value system**, not a general-purpose compile-time interpreter or macro language. Use `const` at module scope for typed, immutable integers, booleans and floating-point literals and as a modifier on generic value parameters.

```kon
const DefaultSlots: u64 = 16

struct Buffer<T, const Count: u64> {
    data: [T; Count]
}

func example(): Buffer<i32, 3> {
    return Buffer<i32, 3> { data: [1, 2, 3] }
}
```

- `const Name: IntegralOrBoolType = constExpression` is evaluated and typechecked at compile time, has no addressable mutable storage, generates no runtime initializer and is never an owning `String`, `List`, `Box`, pointer or `view`/`edit` handle. `const` declarations at function/block scope are not canonical v2. `const` generic parameters are compile-time `bool` or fixed-width integers only; no floats, strings or allocator values. A value argument may be inferred only if uniquely fixed by an expected type or an exact signature relationship.
- Module float constants. An `f32` or `f64` initializer may be a floating-point literal, a local module constant or a public constant from an imported module, or an expression of such (§26.149). Each form permits a leading minus. For example, `pub const RATE: f32 = settings.RATE` and `const REVERSE: f32 = -RATE` require `settings.RATE` to be an `f32`. Forward references are allowed. Cycles are rejected with `K2-CONST-001`.
  Literals are rounded once at their declared width. A reference preserves all bits and unary minus toggles the sign bit, including for zero. A reference never converts between widths. Module visibility and local shadowing follow the ordinary name rules. Float constants remain unavailable as array bounds and const generic arguments.
- **Text constants (2026-12-24).** `const NAME: str = "Kon"`, also `pub` and in three quotes. The value is a text in quotes; every use is that text, so it costs what writing it there costs. `NAME.byteLength`, `NAME == word`, `"{NAME}"`, `NAME` as an argument, a `const func` or another constant that reads it, and a pattern (§26.126) work as with the text itself. Refused with a reason: a `String`, which owns memory and is no constant; `{...}` in the text, which is known only while the program runs (a brace is `{{`); any other value. `v2/compiler/tests/compact.js` with `fixtures/compact/constant`.
- **A constant is a value and no place.** `NAME = x`, `edit NAME` and `NAME.field = x` are refused, and the message says that `NAME` is a constant. A constant and a function, a type or another constant of the same file cannot have one name; the private names of another file do not matter.
- The pure evaluator admits literals, named already-resolved constants, `const` parameters, parenthesized unary/binary primitive integer/bool operations and explicit safe scalar casts, plus the predeclared `sizeOf<T>()`/`alignOf<T>()` when target layouts are known. It forbids FFI, I/O, heap allocation, `unsafe`, mutation, raw pointer access, non-pure user calls, recursion and loops. Integer overflow/division and narrowing follow existing checked/defined v1 semantics, never host compiler UB. Const expressions are evaluated under the **selected target** ABI, not an accidental build-host layout.
- `[T; Count]` requires a nonnegative value representable in the array's size domain and within the v1 layout limits. Distinct const values create distinct concrete types/monomorphized code. Specialization is deterministic with finite depth/count/IR-size budgets, cache keys including target/optimization relevant properties and diagnostics when a bound is exceeded. No runtime JIT or user-defined partial specialization in v2.
- The standard library MAY expose additional const-evaluable intrinsics only through separately specified, pure and tested contracts. `Buffer<T, const Count: u64>` and literal instantiation are the binding syntax requirement; no unspecified `Array.filled` helper is assumed.
- Neither `const` nor specialization may create an implicit borrow, clone, ownership transfer, heap allocation, platform-specific behavior outside documented target layout or a different public C ABI for the same explicitly exported signature.

**NEGATIVE gates:** attempts to const-evaluate `File.read`, overflowing/ill-typed sizes, unbounded recursion, allocator use, non-constant value arguments, ambiguous inference, and target-layout-dependent mismatches must fail with deterministic source diagnostics.

### 6.4 Deterministic generic inference and interface bounds (normative revision 1.3)

Generic inference operates on resolved unique candidate signatures. The compiler unifies argument shapes with type parameters, collects constraints from explicit argument types and contextual expected return types, then verifies `where` bounds. An already known formal `view T` can trigger the **read-only** auto loan in §3.4; inference MUST NOT hypothesize an owning, borrowed and edited call as competing paths to avoid a type error. No implicit numeric coercion, dynamic cast, hidden heap box or compiler-generated clone is permitted.

```kon
func count<T>(values: view List<T>): u64 {
    return values.length
}

func main() {
    let data = list[1, 2, 3]
    let n = count(data)         // resolves T = i64, read-only loan of data
    print(n)
}
```

Value generics (`const N`) infer from exactly determined fixed-array lengths or explicit const parameters; conflicts/underdetermination produce `K2-GEN-001` rather than guess. `where` bounds select one statically known interface implementation; no overlapping conformances, dynamic dispatch, arbitrary trait solving or specialization-by-ambiguous-overload. Error messages MUST state inferred type/value arguments and the failing constraint.

**Revision 1.4 capability inference:** For an owning generic `T`, `foo(place)` rejects a non-Copy owner without `take`; `foo(take place)` infers `T = Owner`, and `foo(view place)` may infer `T = view Owner` only if the borrowed capability is permitted by bounds and does not escape unsafely. For a declared `view T` parameter, only sound read-only addressable autoborrow is inserted. Copy types retain value passing, and `take` on Copy is permitted but unnecessary. No overload or inference path invents a move, clone, heap box or mutable loan. Ownership/effect summaries are required for borrowed outputs.

## 7. Closures and first-class calls

Closures are expressions. Syntax is `func(params) => expression` for expression bodies and `func(params) { ... }` for block bodies. A closure **without** `capture(...)` may use only parameters, local declarations and static/imported names. Captures must be listed explicitly; there is no implicit environment capture.

```kon
let addOne = func(x: i32): i32 => x + 1
let offset = 5
let addOffset = capture(view offset) func(x: i32): i32 => x + offset
```

Four explicit capture forms: `capture(name)` is allowed **only for Copy** values; `capture(take name)` moves a non-Copy owner (or copies a Copy owner under the uniform rule); `capture(view name)` stores a tracked shared loan; `capture(edit name)` stores an exclusive loan. Non-Copy `capture(name)` without `take` is rejected. Captures are evaluated left-to-right and must have unique names, without illegally overlapping loan sources. A borrowed capture cannot outlive its source, including when a closure is returned or stored. Ownership moves performed by a capture are visible to subsequent code and obey exactly-once cleanup.

- Calling a closure must respect its inferred callable capability: `Call` (read-only/reusable), `CallEdit` (requires mutable receiver), or `CallOnce` (consumes captured ownership). `CallOnce` cannot be called twice. The inference is based on actual captured values used by the closure body and never promoted unsafely for convenience. A reference to a closure is called like the closure, `let look = view f` and `look()`, or `for f in fs { f() }`: a `view` calls a `Call`, an `edit` a `CallEdit` too, and neither a `CallOnce`.
- `Func<ArgTypes..., ReturnType>` holds noncapturing functions/closures with statically known calling convention; capture-bearing closures have unique inferred nominal types and are passed generically under callable constraints (§26.157), not silently heap-allocated and erased.
- Closures cannot be exported through the C ABI by value; C callbacks use declared `extern "C" func`/raw function-pointer bridges with their own checked ABI requirements.
- Reentrant or parallel invocation must honor `view`/`edit` exclusion. Capturing `edit` does not create interior mutability or turn unsafe code safe.

**INVALID:**

```kon
var value = 1
let closure = capture(edit value) func(): i32 => value
let other = edit value           // K2-BORROW-001: closure retains exclusive loan
```

## 8. Control flow, pattern matching and errors

### 8.1 Conditional, loops and termination

`if condition { ... } else if ... { ... } else { ... }`, `while condition { ... }`, `for`, `return`, `break` and `continue` use braces. Conditions require `bool`; numeric truthiness is forbidden. Every branch of a value-returning function must return/terminate. The last statement may be a block that returns on every way through it: `unsafe`, `region` (§26.39), `transaction` (§26.81), `handle` (§26.82) and a builder block whose call gives no `bool` (§26.84), one inside the other too. The body of a closure follows the same rule. A statement that can never run, because the one before it always returns, breaks or continues, is an error (`K2-FLOW-001`). A `while` never counts as leaving, not even `while true`. The v1 deterministic cleanup contract holds on every exit.

### 8.2 Enums, Option/Result and match

```kon
enum Message {
    Quit
    Count(i32)
    Text(String)
}

func describe(message: view Message): String {
    return match message {
        Message.Quit => { String("quit") }
        Message.Count(n) => { String("count") }
        Message.Text(word) => { String(word) }
    }
}
```

- `match value { ... }` is an expression **or** a standalone statement, resolved contextually. In an expression, each arm that reaches the end supplies its final expression as a value. Those values must have one static type. An arm that leaves by `return`, `break` or `continue` supplies no value (§26.16). In a standalone statement, each arm consists of statements. Calls at the ends of different arms may give different types. The usual rules for discarding an owned value (§4.6) and handling a `Result` (§8.3) apply in the selected arm.
- `match` must be exhaustive for known enum/Option/Result variants, with `_` catch-all allowed; duplicate/unreachable arms are errors or warnings as specifically defined in the diagnostics table. A bare name in a pattern is a binding, never a variant, unless a constant of the file has the name: then it compares (§26.126). So an unguarded bare name or `_` matches every remaining value. An arm after one is an error (`K2-MATCH-002`). When the bare name is also a variant of the scrutinee's enum, the error points at that name and suggests `Enum.Variant`. `let name = value else { ... }` stays valid although its `else` never runs, unless `name` is such a variant. Inside another pattern, as in `some(Up)`, a bare name that is a variant of the enum at that position is always an error (`K2-MATCH-003`), with or without a guard and even if no arm is hidden; rename the binding if one was meant. Plain `let` destructuring without `else` only declares names and is exempt, and a generic body is judged by its declared types, not by its type arguments. Pattern nesting is supported for enum/struct/Option/Result and fixed arrays, with explicit named subpatterns; no implicit move of an owner from a `view` scrutinee.
- Pattern binding on an owned **non-Copy named scrutinee** is read-only by default and MUST NOT move payload owners implicitly; write `match take ownedValue { ... }` to destructure and transfer ownership. `match` of a fresh owning rvalue may consume it without `take`. Matching `view` or `edit` scrutinees borrows payloads; `edit` pattern binding must explicitly mark mutable intent and track origin: `edit x` lends the part itself, also when it is `Copy`, and is refused when the matched value is not lent with `edit`. Owned nested extraction follows explicit transfer/partial-move checks (§2.3). An exhaustive `match` with branch-local owners destroys only initialized, untransferred payloads exactly once.
- A guard `when condition` runs in a **verified read-only, non-escaping effect context**: it may inspect matched values, evaluate arithmetic and call functions with a proven read-only/no-write/no-I/O effect summary; it may not move or `take`, construct an `edit` loan, mutate any accessible state, execute I/O/FFI with unknown effects, register `defer`, or escape a borrowed value. Unknown effects fail closed. This constraint is stronger than merely forbidding edits of the matched scrutinee. Guard order follows arm order after pattern success; guards cannot be sole evidence of exhaustiveness.
- **Automatic Guard Effect Inference (Decision 2):** KonLang v2.0 does NOT require developers to write mandatory `effect(pure)` annotations on function declarations. Instead, the compiler automatically performs interprocedural effect inference across functions, methods, generics, and recursive calls. An expression in a `when` guard is permitted to invoke functions whose inferred transitive effect set $\mathcal{E}$ satisfies $\text{Effect}(\text{when } e) \subseteq \{ \mathbf{Pure}, \mathbf{ReadOnly} \}$. Functions that perform mutation (`edit`), I/O, FFI/unsafe operations, heap allocation, or `defer` registrations are rejected at compile time (`K2-GUARD-001` through `K2-GUARD-004`). Across separate compilation and module boundaries, verified effect summaries are stored and loaded from module interface metadata; unverified or foreign calls with unknown effects fail closed and are rejected.
- Use `Type.Variant` for constructors and case patterns. `Option<T>` uses `some(value)`/`none`, `Result<T,E>` uses `ok(value)`/`err(error)` as named constructors and patterns.

### 8.3 `try` and explicit errors

```kon
func load(path: str): Result<String, FileError> {
    let contents = try File.read(path)
    return ok(take contents)
}
```

`try expression` unwraps `ok(T)` or `some(T)`. On `err(E)` it returns the **same** `err(E)` from the current function; on `none` it returns `none` from the current function. The surrounding return type must be the corresponding `Result<...,E>` or `Option<...>` with exact error type, or, for `Result`, an error type that declares the one explicit conversion `func from(e: E): E2` (§26.16); there is no implicit error conversion or exception. The RHS is evaluated once, and pending owners are cleaned before propagation. `try` does not catch arbitrary traps (bounds/division/runtime faults). For non-Result/Option types it is a type error. `try (complexExpression)` makes grouping explicit.

**A named operand is moved.** `try NAME` takes an owned `Result` or `Option` apart on both paths, so the name is moved from, as in `return NAME`; `try take NAME` says the same. This holds for a field of an owned struct too. Using the place again before it has a new value is `K2-OWN-001`.

**A dropped `Result` is refused.** A statement whose value is a `Result<T, E>`, or an `Option` with one in it (`door?.close()`), is `K2-USE-002`: what it was for may have failed, and nobody would hear of it. The place is the statement that makes the value, so it holds for a call, a method, a chain, an `await`, a name that stands alone, the last statement of each branch of an `if` or a `match` whose own value nobody takes, the body of a loop, of a `defer`, of an `unsafe` block, and of a function or closure that gives nothing back. `let _ = f()` says that the failure does not matter; the value is freed once, where the block ends, as that of any name is. The message offers `try f()` only where the function around can hand the error on. For any other type, `@must_use` (§26.48) asks the same.

**A name with a `Result` that nothing reads** is the same loss under a name, and `K2-USE-002` too: `let saved = save(file)` and then no word of `saved`. To give a `var` another value is not to read it. It holds for a `let` or `var` of the type `Result<T, E>` or of an `Option` with one in it, in a generic body as it is written. Not for a name that begins with `_`, a parameter, a name out of a pattern, or an unread name of any other type.

- An `Option` that nobody takes stays free: `none` says that something is not there, not that something failed, and `names.pop()` as a statement is how one takes away the last of a list.
- A generic body is judged as it is written, as in §8.2. A statement that gives `T` stays free there, whatever `T` is in one instance: the author of the body cannot know it, and an error inside a library would not help who calls it. A statement that gives `Result<T, E>` is refused there, once and not again for each instance; and where a call of the generic function gives a `Result` in the caller's program, the caller is refused.

Error-handling example:

```kon
match load("settings.toml") {
    ok(contents) => {
        print(contents)
    }
    err(error) => {
        print("Could not read configuration")
    }
}
```

### 8.4 Sound branch-based type/state refinement (normative revision 1.3)

The type checker may carry *branch-local facts* about an immutable or non-mutated `Option<T>`, `Result<T,E>`, boolean discriminant or enum tag after a recognized pure test, without changing the variable's declared static type. There is **no runtime dynamic cast** or implicit unwrapping, except that a name known to hold a `Copy` value stands for it (§26.54).

```kon
func maybePrint(value: Option<i32>) {
    if value.isSome() {
        print(value.unwrap())  // explicitly extracts; branch proves variant
    } else {
        print("No value")
    }
}
```

- To use the value, prefer the pattern: `if some(n) = value { print(n) }` tests and opens in one step (§26.2). Keep `isSome()` for a plain question and `unwrap()` for "stop if absent". `kon lint` points out an `unwrap()` that follows its own test.
- Canonical `isSome()`/`isNone()` and `isOk()`/`isErr()` are pure, read-only, type-specific predicates. `unwrap()`/`unwrapError()` remain explicit and retain their normal behavior outside a proven branch. The checker may eliminate redundant tag tests inside a proven branch, but observable behavior is unchanged; it must not silently move an owner or expose an uninitialized payload.
- Refinement facts hold only for a stable place/projection and are invalidated by mutation, reassignments, aliasing `edit`, a call with unknown write effects, a move, escape, or at a CFG join where not all incoming paths agree. Facts may be propagated through `&&`/`||` only when short-circuit paths are proved sound. Across loops, use a fixed point or conservative reset. `match` pattern knowledge obeys the same effect invalidation rules.
- An owned `Option<T>` may be explicitly consumed in the proven branch, with v1's field/owner cleanup. For `view Option<T>`, an owning `T` cannot be extracted by implicit copy; use explicit borrow pattern or a safe borrowing API. This feature does **not** introduce nullable pointers, runtime union type changes, unchecked field reads, or arbitrary smart casts.
- Any optimization based on refinement must be target-independent and must not replace a necessary runtime bounds/overflow/FFI check with an unchecked operation. Negative tests include mutation between check and use, interleaved exclusive aliases, borrowed affine owners, `try` edges, nested matches and loop joins.

## 9. Text interpolation and printing

Interpolation in a double-quoted literal is `"text {expression}"`. Literal braces are escaped with `{{` and `}}`. Interpolation produces a newly allocated **owned `String`**, since the final size is dynamic, and evaluates expressions from left to right. This is intentional, documented allocation — not a hidden conversion of plain `str`.

- Only scalar values and types implementing the `Show` interface may be interpolated. A `view` borrow is taken when displaying an owning value; formatting must not silently consume it.
- The expression inside `{...}` is a path, a simple scalar expression or a call that only looks (§26.125); no assignments, `edit`, `take`, `unsafe`, `try`, `await` or whole blocks. What does more is computed on a previous line and interpolated by name. Format specifiers and locale-sensitive presentation are not in v2.0. A form after a colon, `{a:.2}`, says how the value is shown (§26.106).
- `print(value)` is the standardized stdlib printing API; it accepts `str`, `String`, or `Show` values under the appropriate borrow rules and writes a newline. I/O failures have a separately documented `printResult` checked API; `print` traps on output failure rather than silently discarding errors.

```kon
let name = String("Alex")
let health: i32 = 100
print("Name: {name}, HP: {health}")
```

`print` of an interpolated value may allocate a temporary `String`, which is cleaned after the call; no persistent ownership changes occur to `name`.

**Multi-line raw text.** `"""` opens a `str` literal over several lines. A line break must follow the opening `"""`, and the closing `"""` stands alone on its line after only spaces or tabs. The value is the lines in between, joined by line feeds, each without the closing line's indentation; a carriage return before a line feed is dropped, a line of only spaces or tabs becomes empty, and no line break follows the last line. Nothing inside is an escape or an interpolation, so `\n`, `"` and `{}` stay as written. A non-blank line indented less than the closing delimiter, text after the opening `"""` or before the closing one, and a missing closing delimiter are `K2-SYN-003`.

```kon
let shader = """
    void main() {
        color = vec4(1.0);
    }
    """
```

### 9.1 Predictable costs and allocation visibility (normative revision 1.3)

KonLang keeps **no hidden copy, allocation or user-defined code in plain field access** as a design invariant. `object.field` is a checked field projection; it cannot dispatch a user-defined getter, allocate, call I/O or mutate the source. Read-only `.length` and `.byteLength` are built-in constant-time metadata projections, not arbitrary user properties. Nontrivial work must be a named function/method (`.characterCount()`, `.graphemeCount()`, `.append(...)`).

A `String(...)`, `list[...]`, `Box(...)`, `Map.new()` or `Arena.create(...)` is visibly an allocation-capable constructor. An operation such as `.add()`, `.insert()`, `.append()`, `.reserve()` or interpolation is **documented allocation-capable** where its capacity/size can change; the compiler must not claim these operations are zero-cost. Static views, field reads and `view` autoborrow cannot allocate or clone. A caller can inspect allocates/mutates/moves/borrows effects in diagnostics and the IDE; no unbounded hidden work is introduced by reading a property. Debug and release share observable language semantics even if optimization eliminates unobservable work.

**No universal zero-allocation guarantee:** native libc/stdio/platform operations and compiler-managed runtime checks may have platform costs, which must be declared in their API contracts. This rule is about predictability and absence of silent semantic work, not banning useful allocation.

## 10. FFI, native ABI, unsafe, and targets

### 10.1 Interoperability

```kon
extern "C" func puts(value: str): i32

export func kon_add(a: i32, b: i32): i32 {
    return a + b
}

func main(): i32 {
    unsafe {
        puts("Hello from Kon")
    }
    return 0
}
```

- C ABI support MUST preserve v1.0's verified scalar, pointer and supported non-owning struct-by-value contracts on approved targets, including bool/aggregate adapters. V2 may add explicitly tested shapes, but must never silently reinterpret owning `String`, `List`, `Box`, `view` or `edit` as C-compatible by value.
- `extern "C" func` imports a foreign symbol; `export func` publishes a native unmangled symbol; `pub export func` also makes it visible to Kon source imports. `unsafe` is required at foreign calls unless wrapped by a verified safe library API.
- An `export func`, or an `extern "C"` function whose body is `@naked` `@asm`, may not take a name that belongs to the toolchain. The name that counts is the linked one: `@link_name("…")` if there is one, and the function's own name otherwise (`K2-EXPORT-001`, a permanent rule by a decision of 2026-12-22). A name belongs to it when Kon's runtime or C library beside the compiler defines or calls it (the members of `kon-runtime.a` and `kon-crt.a` and the runtime objects, the system functions they call included, such as `HeapAlloc`); when the mingw C runtime that the O0 and `--release` builds link uses it (an external symbol of `crt2.o`, `crtbegin.o`, `crtend.o` or `libmingw32.a`, or a function that `libmingwex.a`, `libunwind.a` or `libmoldname.a` call, such as `write`), read from the toolchain of the clang the build would use; when the program imports it with `extern "C"`; when it begins with `_`; or when it is a function of the standard C library (`memcpy`, `malloc`, `fwrite` and the rest). A linker binds every reference to a name to the program's own definition before it looks in an archive or a DLL, so such an export replaced that part of the runtime: attack round 4 (2026-12-22, finding 02) replaced Kon's allocator from safe code. A name nothing linked uses, such as `kon_add` or `read`, stays free. The library objects of `--kon-opt --shared` (§26.36) are not checked, since defining the allocator is what they are for.
- Existing explicit raw ownership transfer APIs remain available with **canonical v2 names** `Box.intoRaw()`, `Box.fromRaw(...)`, `List.intoRawParts()`, `List.fromRawParts(...)`, `String.intoRawParts()`, `String.fromRawParts(...)`, which have no other spelling, where their safety requirements are specified individually. Adopting external storage requires `unsafe` and the same provenance/initialized-layout obligations as v1.
- Raw `*T` pointers and C function pointer callbacks keep their existing safety boundaries. Callback thunk/ABI support must be verified per target; no assumed closure/C ABI equivalence.
- **Slice addresses.** `slice.data()` on a named `ViewSlice<T>` or `EditSlice<T>` returns `*T`, the address of the slice's first element, and needs `unsafe` (`K2-UNSAFE-001` otherwise), like `List.data()`. It lets C receive one part of a list as a pointer with a count it chooses, such as bytes.
- **C callbacks.** An `extern "C" func` parameter may have a `Func<...>` type whose parameters are integers, floats or raw pointers and whose result is one of those or unit (`bool`, aggregates and owners are `K2-FFI-001`). The argument must name a function or be a closure that captures nothing; C receives that function's address and calls it with the C calling convention. A `Func` held in a local or field is `K2-FFI-001`, because C keeps only an address and never a closure's captures. Verified on Windows x86_64 GNU at O0 and release.

### 10.2 Platforms and output contracts

The minimum mandatory v2 target contract is *no regression* from the v1 Stable qualified target/host scope: Windows x86_64 GNU, Android AArch64, and native Ubuntu/Linux x86_64 as a host/runtime; LLVM text, object, executable, and shared library outputs where v1 supports them. Windows MSVC, macOS, iOS, WebAssembly, freestanding kernel, and arbitrary host-target matrices are not automatically claimed supported. Native runtime evidence and cross-link/header validation are different.

The `kon check`, `kon sources`, `kon build`, `kon test` commands retain their fundamental behavior, source/file overwrite safeguards, literal subprocess argv handling, fail-closed diagnostics and output atomicity, with any v2-specific changes documented. `kon fmt` and offline `kon explain` are mandatory commands. The compiler must retain native debug/release parity of language semantics.

**GPU shaders (`--target spirv`).** A source with one function marked `@compute(x, y, z)`, `@vertex` or `@fragment` goes through the ordinary frontend and ownership checks and is lowered from its typed IR to a SPIR-V 1.3 module; any shape the lowering does not cover is `K2-SPIRV-010` at its place, never lowered approximately.

- `@compute(x, y, z)` (each 1 to 1024): the first parameter is the invocation index (`u32`); each later parameter is a `ViewSlice<T>` or `EditSlice<T>` storage buffer at bindings 0, 1, … of set 0, `T` a 32- or 64-bit integer or float. Where the CPU traps, the invocation ends.
- `@vertex` and `@fragment`: the first parameter is a struct of the stage's inputs, one location per field in order; each later parameter is a struct read from a uniform buffer at bindings 0, 1, …, laid out at the byte offsets Kon gives its fields, refused at a field std140 would place elsewhere. A vertex shader returns a struct whose first field is the clip-space position (`Vec4`) and whose other fields go to locations 0, 1, …; a fragment shader returns its colour (`Vec4`).
- `Vec2`, `Vec3`, `Vec4` and `Mat4` of `v2/gpu/shader.kon` are vectors and a column-major matrix on the GPU, and its math functions are SPIR-V or GLSL.std.450 instructions. Other Kon functions, generic ones and those of other modules included, are called as SPIR-V functions (26.56); recursion is refused. Float operations do not fuse, so arithmetic gives the CPU's bits.
- `s.discard()` in a fragment shader, or in a function one calls, is `OpKill`: the pixel is not written and the invocation ends; the statements after it in its block are not lowered. Any other stage refuses it (`K2-SPIRV-010`). On the CPU it does nothing. Two uniform-block parameters may share a struct type: the type is decorated once. (Queued spec 6; `v2/compiler/tests/spirv_discard.js`.)

### 10.3 Explicit allocators, region ownership and bounded arenas (normative revision 1.3)

The v2 standard library provides user-selectable **owning allocation strategies** without requiring allocator arguments in normal programs. `list[...]`, `List<T>` and `String(...)` retain a documented default allocator. Performance-sensitive programs may use `Arena` and `AllocList<T, A>`, with `A: Allocator` and a statically selected allocator implementation, not runtime type erasure.

```kon
func buildGrid() {
    let arena = Arena.create(4096)
    var cells = AllocList<i32, Arena>.withAllocator(take arena)
    cells.add(10)
    cells.add(20)
    print(cells.length)
}
```

- `Arena.create(capacity: u64): Arena` returns an owning, affine region resource. `AllocList<T, A>.withAllocator(allocator: A): AllocList<T, A> where A: Allocator` **takes ownership** of its allocator. The named input is written `take arena` at the call, as required by §3.4. The container always drops its live elements and buffer before dropping its owned allocator, including after `try` failure or a `defer` action. A moved arena cannot be reset/accessed through the original name; `reset()` on the owned arena is not exposed through `AllocList` while allocations are live. The `AllocList` itself can be moved/returned with ownership of the allocator, with no dangling borrow origin.
- `Allocator` is a versioned compile-time interface with `allocate(edit self, bytes: u64, alignment: u64): Result<RawBlock, AllocationError>` and `deallocate(edit self, block: RawBlock)`. `RawBlock` is a standard-library-private affine allocation token `{data: *u8, size: u64, alignment: u64}`, creatable only through checked runtime allocation wrappers; `resize` may be provided as a separately named optional method. **The internal pointer manipulation behind these methods is an implementer-side unsafe capability**, not a safe user API for creating owners from any arbitrary pointer. Every allocator operation has documented OOM/provenance/alignment contracts, and layout overflow is diagnosed or trapped according to the qualified runtime API.
- An `Arena` serves one owning container. Give each container its own; values of one type that live and die together can use a `region` (§26.39). The built-in block allocator `Pool` and the adapter `SharedAllocator<A>` were removed by the decision of 2026-12-22; `Pool<T>` in `std/refs.kon` (§26.12) owns values and is another thing.
- `AllocList<T,A>` is a distinct generic standard-library type, not a stealth second arity of the canonical `List<T>`. Both share the statically checked `Sequence<T>` API subset (`add`, `pop`, `remove`, `clear`, indexing where supported, `length`, `capacity`, iterators); no reinterpreting memory layouts by cast. V2 does **not** expose borrowed-allocator `List` constructors with hidden `from` origins. That optional advanced model requires a separate explicit future extension with conformance tests before any safe implementation. Ordinary `List<T>` uses the documented default allocator.
- Allocation failure for existing infallible constructors retains v1's trap behavior. The fallible owning constructor is `AllocList<T,A>.tryWithAllocator(allocator: A, capacity: u64): Result<AllocList<T,A>, AllocationFailure<A>> where A: Allocator`. `AllocationFailure<A>` is an affine struct with public fields `{ allocator: A, error: AllocationError }`; it owns the same allocator supplied to the call, without cloning or erasure. Success transfers A to the new list. Failure transfers A into the error payload after releasing any partial buffer, so the caller may recover it explicitly; the original caller binding remains moved on both paths under §25.1. `tryReserve(edit self, additional: u64): Result<unit, AllocationError>` preserves the existing list's allocator, buffer, length, capacity and initialized values on failure. No infallible `.add()` silently becomes fallible. An infallible allocation attempt may trap; no dynamic exception is introduced. A different allocator may change performance/resource behavior, not value semantics.
- The standard library MUST pin exact layout/error signatures before code generation for the allocator family, including zero-sized requests, required alignment, reallocation, OOM, ordered drops and nested regions. Native and sanitizer controls cover every allocator adapter. There is **no implicit allocator context** propagated into arbitrary functions and no always-on tracing GC.

**No allocation magic:** plain field/properties and borrowing never allocate. Constructors and capacity-changing methods may allocate as explicitly documented. Configurations unsafe to share must fail static conformance; `unsafe` allocator implementations have the usual programmer obligations. The `Arena` memory model is not an excuse to abandon per-owner cleanup or expose dangling pointers.

## 11. Diagnostics and failure modes

All errors MUST carry: stable diagnostic code, human-readable description, file/line/column, primary source span, and a practical suggestion when one exists. Downstream errors should not obscure the earliest causal error; recovery must be bounded and must not execute/emit invalid IR.

Required codes/classes (numbers are illustrative stable namespaces; assignments must be frozen before release):

| Code | Trigger | Required message intent |
|---|---|---|
| K2-SYN-001 | Semicolon or multiple statements on one line | One statement per line; use newline |
| K2-SYN-002 | Missing newline/block separator | State exact expected boundary |
| K2-FLOW-001 | A statement after one that always leaves (§8.1) | Mark the statement that can never run |
| K2-USE-002 | A statement whose value is a `Result` that nobody takes, or a name with one that nothing reads (§8.3) | Say which call or name, what is lost, and `try`, `if err(why) = ...` or `let _ =` as they fit |
| K2-USE-003 | A statement whose value is a future that nobody waits for (§26.46) | Say which call, that nothing of it runs, and `await`, or `let _ =` when it need not |
| K2-SYN-003 | Legacy `fn`, `let mut`, `impl`, `-> ReturnType`, `self: ... Self`, `::`, `?` alone | Name the spelling to write instead |
| K2-TYPE-001 | Empty collection cannot infer `T` | Add type annotation or typed context |
| K2-TYPE-002 | Incompatible assignment or argument | Show expected and actual type |
| K2-ALIAS-001 | Cyclic alias expansion (including indirect cycles) | Show minimal alias cycle path |
| K2-OVERLOAD-001 | More than one overload takes the call's arguments, or an overloaded name used as a value | Give an argument its type (`2 as f32`) |
| K2-OVERLOAD-002 | No overload of the name takes arguments of these types or this count | List what the call supplies |
| K2-CONTEXT-001 | A context parameter that is not a loan, a call whose caller has no single context of the type, or a context function used as a value | Name the missing context; pass it as `w: edit world` |
| K2-ALIAS-002 | Duplicate type name or invalid alias visibility | Identify conflict/hidden nominal target |
| K2-OWN-001 | Move from already-moved place | Name source and move site |
| K2-OWN-002 | Named non-Copy affine place used in any ownership-consuming context without `take` | Show explicit `take place` at the exact transfer site |
| K2-CALL-001 | Edit argument missing `edit` or illegal auto loan | Show formal capability and required argument form |
| K2-DEFER-001 | Deferred action outlives owner, illegal control transfer or non-unit failure | Show registered site and conflicting exit |
| K2-CONST-001 | Invalid, impure, unbounded or ambiguous const expression/parameter | Explain compile-time constraint and limit |
| K2-ALLOC-001 | Invalid allocator ownership/provenance or incompatible raw layout | Show owner/resource lifetime or safe alternative |
| K2-REFINE-001 | Invalidated or unsupported branch refinement | Show mutation/alias/CFG invalidation point |
| K2-BORROW-001 | Overlapping shared/exclusive loans | Show conflicting roots and lifetime scope |
| K2-BORROW-002 | Attempted edit of immutable root | Suggest `var` or a valid edit source |
| K2-BORROW-003 | Illegal returned origin/escape | Show `from` source or lifetime obstacle |
| K2-BORROW-004 | Loan cannot be shortened safely or proven dead | Show CFG path, surviving capability, holder or unknown effect |
| K2-TEXT-001 | Ambiguous/legacy string `.length`, `.characters()` or `.graphemes()` | Suggest `.byteLength`, `.characterCount()` or `.graphemeCount()` |
| K2-GEN-001 | Ambiguous generic substitution | Ask for explicit type arguments |
| K2-IFACE-001 | Missing/overlapping interface conformance | Name conflicting declaration or unmet method |
| K2-MATCH-001 | Non-exhaustive match | Name what is missing: a variant, or a value such as `50..60` |
| K2-MATCH-002 | Arm after an unguarded bare-name binding or `_`, or an arm or alternative that others leave nothing (error) | Show the unreachable arm and the arm that hides it; if the bare name is a variant of the enum, suggest `Enum.Variant` |
| K2-MATCH-003 | Bare enum variant name inside another pattern | Suggest `Enum.Variant` |
| K2-FFI-001 | Unsupported C ABI shape | Name type and disallowed boundary |
| K2-UNSAFE-001 | Raw/foreign operation outside unsafe | Explain unsafe obligation |
| K2-FMT-001 | Formatter cannot preserve parsed structure | Stop; leave source unchanged |

Diagnostics themselves are part of conformance; exact text is not ABI-stable, but codes, source spans and error classification are pinned. Invalid programs must not crash the compiler or produce a supposedly valid native executable.

### 11.1 Offline diagnostic guide (`kon explain`), normative revision 1.2

`kon explain K2-BORROW-001` prints a structured, beginner-readable explanation **without accessing the network**. The diagnostic code is a stable identifier and must be shared by the compiler's emitted error and this offline catalog; use one source of truth rather than separately hand-edited messages.

**Required CLI contract:**

- `kon explain <CODE>` prints a concise title, meaning, typical trigger, what the checker knows, an accurate **VALID** and **INVALID** example, and one or more fixes that preserve ownership and meaning. It exits `0` for a recognized code, nonzero with available-code guidance for an unknown code or malformed command. It must work from the installed toolchain without source-tree paths or internet.
- `kon explain --format json <CODE>` emits machine-readable UTF-8 with a versioned schema containing `code`, `title`, `summary`, `why`, `invalid_examples`, `valid_examples`, `fixes`, `category`, and `since`. `--list` prints the complete stable catalog sorted by code. `--list --format json` emits the same information as an array. Stdout JSON has no unescaped terminal coloring or diagnostic chatter; errors go to stderr.
- The compiler's normal errors display **code, primary source span and a short actionable hint**, including `Run kon explain <CODE>`. Explanations must not claim fixes that violate `let` immutability, loan provenance, lifetime, C ABI, error propagation or move rules; an auto-fix is never assumed correct simply because it parses.
- Locales: catalog text defaults to English (`en`) with accurate examples. The compiler has no other language, and neither the environment nor the system's locale changes what it says (2026-12-24).
- All stable compiler codes in §11 MUST have a corresponding offline entry. An automated test enumerates compiler-emittable codes and checks catalog coverage, field presence, example compilation outcomes and internal links. New codes cannot be shipped without a catalog entry. CLI examples, test names and source paths are executable or explicitly illustrative as labeled; no fabricated line numbers or fixes.

**Example:**

```text
$ kon explain K2-BORROW-002
K2-BORROW-002 — Cannot edit immutable storage
Why: this place is bound by `let` and has no valid mutable capability.
Invalid example: let n = 1; then attempt edit n in the following statement.
Fix: declare `var n = 1` when mutation is required, or use a mutable owner.
```

### 11.2 Editor-friendly, machine-readable diagnostics (normative revision 1.3)

Compiler errors are data as well as prose. `kon check --json` emits a documented, versioned diagnostic object with `{code, severity, message, uri, range, related, notes, suggestions}` and no arbitrary terminal escape sequences. The same checker API serves `kon explain`, editor diagnostics and the Language Server (§12.1). A suggested code action is offered only when type/borrow checks prove the rewrite is safe; unknown effects produce guidance instead. No LLM or network service is required to understand, build or diagnose Kon programs. Diagnostic codes are stable even if human-readable text evolves.

## 12. Canonical formatter (`kon fmt`)

`kon fmt [files or directory]`, `kon fmt --check`, and `kon fmt --stdout file.kon` are mandatory. Without a name it formats every `.kon` file under the current folder. `--help` prints the usage, and any other flag is refused with exit 2 before a file is read or written. It also formats module-level `type` aliases using `type Name<T> = ExpandedType` without inlining aliases or changing nominal names. The formatter operates on a parsed syntax tree or a lossless syntax representation preserving comments and string bytes.

Canonical default style:

1. Indent four spaces. No tabs for indentation.
2. Keep one simple statement per line; one declaration or enum case per line.
3. Maximum **preferred** line width 140 columns; if token or literal cannot be split safely, keep it intact rather than altering semantics.
4. Braces on the declaration/control line; body on following lines. A block of one statement and a type with one part that were written on one line stay there, `if n == 0 { return none }`, while the line keeps to the width. `else` on the same line as the preceding closing `}` (`} else {`).
5. Spaces after commas and colons in type annotations; spaces around binary operators and `=`; no unnecessary spaces in `name(...)`, `List<T>`, and indexing.
6. Wrap long argument/generic/initializer lists with one item per line; preserve evaluation order and source comments.
7. No mandatory semicolons; `kon fmt` must never introduce them.
8. Preserve string content, numeric value, imported paths, visibility, source order, borrow/move effects, and all comments.
9. **Idempotence:** `fmt(fmt(source)) == fmt(source)` byte-for-byte under the same configuration. **Semantic preservation:** typed IR behavior and native observable results unchanged; formatter does not silently insert casts, borrows or allocations.
10. Format only successfully parsed input by default; error recovery may be provided via an explicit future mode, but no silent source loss.

Example:

**INPUT**

```kon
func heal(player:edit Player,amount:i32){player.health+=amount
let hp=player.health
print(hp)}
```

**OUTPUT**

```kon
func heal(player: edit Player, amount: i32) {
    player.health += amount
    let hp = player.health
    print(hp)
}
```

For long expressions, break after an operator or inside parentheses/list delimiters, never using indentation to encode control flow.

### 12.1 Developer-tooling contract: VS Code, GitHub and Godot path (revision 1.3)

The v2 release deliverables include: (1) a versioned Kon TextMate grammar with lexical token categories and comment/string/interpolation handling, (2) a publishable VS Code extension binding `.kon` to `KonLang` and to `kon fmt`, (3) a local `kon lsp` Language Server Protocol endpoint reusing the compiler's incremental diagnostics and symbol resolution, and (4) syntax fixture tests that run on canonical v2 code. The **minimum v2 LSP** must support text synchronization, diagnostics, completion, hover/type display, definition, references, rename and formatting, with UTF-16/UTF-8 position mapping tested. Incremental edits must never corrupt the on-disk source and should avoid rescanning unrelated modules when proven safe; a full recheck fallback is allowed.

- A syntax grammar highlights `func`, `struct`, `let`/`var`, built-in type annotations, string interpolation, comments, numbers, `view`/`edit`/`take`, `defer` and `const` **without relying on editor-specific hard-coded colors**. Semantic tokens from the LSP distinguish identifiers/types/methods where lexical scopes alone cannot. `kon fmt` is the source of truth for formatting, not separate editor-specific formatting rules.
- GitHub language statistics require upstream **GitHub Linguist** acceptance and cannot be guaranteed by a local extension or `.gitattributes`. Provide a Linguist-ready grammar, language metadata and representative public `.kon` samples; propose the upstream change when eligible, without claiming that GitHub has accepted it. A provisional repo-local mapping may color code as some other language, but it must not be misreported as official `KonLang` recognition.
- The Godot integration milestone comes **after** v2 release under the previously approved project sequence. First support VS Code as an external editor for `.kon`, then reuse `kon lsp` and the grammar for a Godot editor plugin / native Godot language service during Kon–Godot integration. Godot-specific syntax coloring or execution is **not a prerequisite for v2 Stable**, because it depends on the later engine integration. No separate incompatible Godot parser is permitted.
- Tooling must function offline with the packaged compiler, must not require proprietary services, and must truthfully distinguish completed support from experimental features. LSP conformance (open/change/close, malformed source, UTF-8 multi-byte text, rename across imports, private symbols, temporary move/borrow errors, formatter idempotence) is a release gate.

## 13. v1 → v2 migration and compatibility

**V2 has one parser.** It does **not** accept the v1 spelling as a second dialect. V1 has been retired since 2026-12-20, and the tool that converted it, `kon migrate`, was removed by the decision of 2026-12-22 with its diagnostic K2-MIG-001. This table is the reference for converting a file by hand.

Canonical mapping:

| v1 | v2 | Rule |
|---|---|---|
| `fn` | `func` | Syntax rename |
| `fn name(...) -> T` | `func name(...): T` | Translate the return annotation; avoid mistaking `:` in parameters for the function return |
| `fn main() -> i32` | `func main(): i32` | Keep explicit exit status unless behavior proves the entry can use unit return |
| `impl Type { ... }` | methods inside `struct Type`/`enum Type` | Move methods into local nominal declaration; preserve privacy, generics, order and recursion |
| `impl Interface for Type` | `struct Type implements Interface` (or `enum`) | Merge conformance with type declaration; reject foreign/orphan or overlapping v1 patterns requiring manual redesign |
| `self: Ref<T>` / `self: RefMut<T>` | `view self` / `edit self` | Only when receiver type and lifetime match; by-value-consuming receiver becomes `take self` |
| `let mut` | `var` | Mutability-preserving rename |
| `let` | `let` | Unchanged |
| `;` | newline | Only after syntax-aware statement reconstruction |
| `Vec<T>` | `List<T>` | Type name migration, retain owner ABI only when verified |
| `vec()` | `list[]` | Preserve expected element type |
| `push(x,y)` | `x.add(y)` | Only when receiver mutable loan semantics match |
| `get(x,i)` | `x[i]` or `.byte(i)` | Only for verified Copy elements; non-Copy require explicit view/edit |
| `len(x)` | `x.length` for fixed arrays/lists/maps/sets; `x.byteLength` for `str`/`String` | Source-type-resolved migration only; never change byte counts into scalar/grapheme counts |
| `borrow(x)` | `view x`, or omit `view` in a uniquely resolved read-only call | Track origin and nested reborrows; only simplify statically equivalent calls |
| `borrow_mut(x)` | `edit x` | Track uniqueness and suspension |
| `Ref<T>` | `view T` | Convert signature and stored origin constraints |
| `RefMut<T>` | `edit T` | Convert signature and stored origin constraints |
| `StrRef`, `Slice<T>`, `SliceMut<T>` | `view String/str`, `ViewSlice<T>`, `EditSlice<T>` | Convert only with proven lifetime and API parity |
| `?` | `try expression` | Preserve short-circuit boundary and cleanup |
| `name::symbol` | `name.symbol` | Resolve namespaces, reject ambiguous conversions |
| `Type::Variant` | `Type.Variant` | Verified enum resolution |
| `extern fn` | `extern "C" func` | Preserve ABI and exact symbol signature |

The v1 frozen compiler remains distributed/archived under its existing stable version for legacy projects and stage-bootstrap recovery. V2's canonical source tree uses only v2 syntax; check CI rejects legacy syntax in the v2 compiler and stdlib repositories.

## 14. Conformance suite: mandatory representative cases

These are **specification tests**, not claims of executed results. Every case needs positive and negative compiler tests plus native behavior where applicable. Identifiers become stable test inventory keys.

| ID | Scenario | Required result |
|---|---|---|
| SYN-01 | Newlines terminate statements; `;` rejected | Parse/diagnostic exact |
| SYN-02 | Multiline calls, initializer commas, nested braces | Unambiguous AST |
| SYN-03 | Ambiguous multiline operator/`return` | Reject or parse by §1.2 |
| TYP-01 | Integer defaults, contextual typing and saturation | Exact type/edge behavior |
| TYP-02 | Empty list inference negative | Rejected with K2-TYPE-001 |
| ALIAS-01 | Transparent generic/monomorphic aliases and nested nominal types | Same type identity, ownership, monomorphized IR and ABI as expansion |
| ALIAS-02 | Direct/indirect recursion, duplicate/private alias | Rejected with K2-ALIAS-001/002, no unsafe recursion |
| OWN-01 | Copy vs move, field partial moves, cleanup | No use-after-move/double free |
| OWN-02 | `view`/`edit` overlap, disjoint fields, loops | Sound static rejection/acceptance |
| OWN-03 | Returned `from` loan valid/invalid origins | No dangling borrowed return |
| OWN-04 | Receiver sugar vs explicit call | Identical ownership/IR observable semantics |
| OWN-05 | `try` cleanup and error propagation | Exact once cleanup and same E |
| OWN-06 | Provable last-use loan ending: live/dead branches, loops, match, reborrow | Only dead loans end; no overlapping access or premature owner drop |
| OWN-07 | Borrow holders, closures, recursive owners, destructors and unknown effects | Sound conservative rejection or exact protected lifetime |
| CALL-01 | `view` free-call autoborrow for places and static literals; since §26.14 a value an expression makes is held for the call (no clone, no extra allocation) | Correct resolved capability, zero implicit clone/alloc |
| CALL-02 | `edit` explicit, `take` in all consuming contexts, consuming receivers | No silent transfers or illegal aliases; precise errors |
| DEF-01 | `defer` LIFO and nested/conditional/loop exits, normal/error early returns | Exactly-once actions before owner cleanup |
| DEF-02 | Defer with future borrows/moves/drops and malformed control flow | Lifetime-safe rejection and reproducible native behavior |
| CONST-01 | Typed `const`, `const` value generics, target size/alignment evaluation | Pure deterministic specialization and correct layout |
| CONST-02 | Impure/bounded/overflow/ambiguous const inputs | Fail-closed compiler diagnostics |
| REF-01 | Option/Result branch narrowing and invalidation by edits/aliases | No implicit owner move, equivalent checked results |
| ALLOC-01 | AllocList owning allocator; Arena resource drop | No dangling allocator; correct alignment/OOM/drop order |
| TOOL-01 | VS Code grammar, semantic tokens, offline LSP, editor edits | Correct tokens, UTF spans, completion/hover/diagnostics |
| API-01 | Data-oriented records and host-interop guide/fixtures | Typed C ABI and no hidden scripting runtime |
| COL-01 | Fixed array vs List, indexing and owner removal | Correct bounds/ownership |
| COL-02 | Borrowed collection iteration and `for edit` | No move/reallocation while borrowed |
| COL-03 | Text `.byteLength`, `.characterCount()`, `.graphemeCount()` | Unicode 17.0.0 byte/scalar/grapheme golden and no accidental String `.length` |
| GEN-01 | Generic specialization and recursion limits | Same semantics for multiple types |
| GEN-02 | Interface coherence and ambiguity rejection | Deterministic resolution |
| CLO-01 | Move/view/edit closure capture, escape, call-once | Sound lifecycle and capture drops |
| MAT-01 | Exhaustive nested match, expression result typing | Correct values and diagnostics |
| MAT-02 | Borrowed vs consuming match on owning enum | No implicit moves from views |
| TXT-01 | Interpolation escaping, ordering and Show | Correct UTF-8 and explicit allocation |
| FFI-01 | C ABI scalar, aggregate, callback, export/import | Exact platform ABI preserved |
| FFI-02 | Raw buffer/foreign adoption and invalid contracts | Checked/trapped safe boundaries |
| FMT-01 | Idempotence and comments | Byte-identical second format |
| FMT-02 | Format before/after compile native oracle | Same observable results |
| MOD-01 | Import rings (§26.9), privacy, aliases, duplicate symbols, const and alias cycles across modules | Rings build and run; correct diagnostics |
| CLI-01 | check/build/test/sources/fmt/explain | All commands execute real work |
| EXP-01 | `kon explain` recognized/unknown code, `--list`, JSON, installed package | Stable catalog, offline operation, every emitted code covered |
| BOOT-01 | New syntax self-build Stage 0→1→2→3 | Stages verified under pinned tools |
| BOOT-02 | Stage2/3 semantic and binary/IR equivalence | Deterministic controlled comparison |
| QA-01 | ASan/fuzz/OOM across owner/closure paths | No unexpected finding |
| QA-02 | Windows/Linux/Android selected gates | Real platform evidence, not inferred |
| PF-01 | Performance on compiler + game-style workloads | No unaccounted severe regressions |

A machine-readable master inventory must expand these cases into feature-by-feature test files; passing only the summary rows alone is **not** enough to claim full v2. Every `MUST` obligation in this spec requires at least one positive and negative test or an explicit evidence rationale.

## 15. Implementation order and acceptance gates (no calendar)

The coding agent is free to optimize sequence for dependency and throughput, but the following **gates** cannot be skipped:

**Gate A — Frozen contract.** Spec plus EBNF/AST tests, alias expansion and signature contracts, Unicode 17.0.0 data/tables, loan last-use proof obligations, offline diagnostic schema/catalog, signature-guided autoborrow and `take` desugaring, defer cleanup ordering, const expression grammar/value-specialization budgets, branch refinement invalidation, allocator/resource type contract, editor/LSP fixtures, migration mappings and an explicit versioned change-control ledger; preservation of self-hosted v1 baseline. No unresolved semantic choices may be silently deferred.

**Gate B — Unified grammar.** Lexer/parser, statement line breaks, `defer` and `const` syntax, `take` expressions, declarations, new types/expressions, old syntax rejection, formatter roundtrip; diagnostics for malformed input.

**Gate C — Type and ownership.** Method lookup, inference, transparent alias normalization, generics/interface coherence and deterministic inference, compile-time value specialization, view/edit/take elaboration including proved last-use shortening, branch refinement, deferred uses/cleanup, closures, exhaustive match and try cleanup. Preserve all v1 Stable semantics not deliberately superseded and documented.

**Gate D — Native and stdlib.** LLVM/IR validation, runtime, default and explicit allocator collections, Unicode 17.0.0 byte/scalar/grapheme APIs, data-oriented stdlib/host-interop contracts and native C ABI; real compiled executable/shared artifacts, target-specific conformance.

**Gate E — Migration.** Met by revision 1.5; retired with `kon migrate` (§13).

**Gate F — Full self-hosting again.** Compiler source and stdlib use **only** canonical v2. Verify Stage 0(v1 or a pinned bridge compiler) → Stage 1(v2) → Stage 2(v2) → Stage 3(v2). Stage2/Stage3 equivalence, regressions, memory safety and performance measurements must all pass. V1 retained as recovery; no hidden Rust compiler work in v2.

**Gate G — Release.** Complete v2 feature contract, docs, published VS Code grammar/extension, offline `kon lsp` with source-derived diagnostics, formatter, offline explain catalog, reproducible packages, installed resources, CLI, validated local Windows/Linux and Android target evidence (with explicitly documented physical/emulator scope), no open critical bugs. Hosted CI blockage must be recorded honestly. Only then label v2.0 Stable.

There are **no mandatory day/week/month durations**. Optimize verified engineering throughput, not artificial scheduling. A parsed feature or successful bootstrap cannot substitute for full conformance.

### 15.1 Typed data-oriented and embedding-friendly APIs (normative design surface, revision 1.3)

KonLang shall remain suitable for native game and embedded-host development without importing Lua's dynamic runtime into the language core. The v2 library must provide readable `struct`/`enum`/`List`/`Map`/`Set` records, typed byte/text views, deterministic resource cleanup, and explicit C ABI exports/imports for host boundaries. It must publish a **host API guide** with static registration examples (typed resource IDs, data records, callbacks, lifecycle) and clear `unsafe` wrapper patterns. Registry/World/GameObject APIs for CubeCraft are **not implemented by the language compiler** and are deliberately reserved for the later Godot/CubeCraft milestone.

The goal learned from Lua is a small **mental model** and embeddable integration, not implicit table typing, garbage collection, silent table-to-struct casts or user code executed by a property access. Script-style mod authoring will use the canonical compiled Kon syntax and explicit host capability APIs; no Lua interpreter, dynamic type tag, network installer or plugin security sandbox is invented as a mandatory v2 runtime. This section adds API documentation/interop fixtures to v2, not a second syntax dialect.

## 16. Exclusions and future compatibility

The frozen V2.0 grammar uses `match` for destructuring Option/Result. The V3 [conditional pattern binding amendment](#262-conditional-patterns-and-error-cleanup) adds `if PAT = expr`. V2.0 does **not** promise: arbitrary reflection, dynamic typing, runtime trait objects, coroutine/`async` syntax, garbage collection, macro metaprogramming, variadic generics, user-defined arithmetic operator overloads, implicit try/catch exceptions, automatic `String` allocation from every literal, arbitrary platform targets, or unsupported freestanding kernel execution. These are intentional exclusions of the agreed v2.0 contract. The V3 amendments add two narrow, explicit forms: `as dyn I` handles with static tables (§26.18) and derive generators unrolled from a type's declaration (§26.20), which are not macros and run nothing while compiling.

**Future research, not v2 release criteria:** (1) coroutine/async schedulers inspired by Lua/Swift; (2) GPU/accelerator kernels inspired by Mojo; (3) reflective/comptime metaprogramming beyond the restricted pure `const` evaluator; (4) typed foreign-script interoperability and runtime plugin sandboxes for CubeCraft after Godot integration. They must not be silently enabled in v2 or used as blockers to deliver its agreed features. Dynamic typing, a default tracing GC, Python indentation grammar and unconstrained implicit allocations remain rejected design directions unless the owner explicitly authorizes a new major-language contract.

Future versions may add eligible capabilities only under new explicit conformance, compatibility and safety specifications. The declared v2 grammar and native ownership contracts are the baseline for such changes.

## 17. Worked example: native-friendly readable code

**This is the v2 language design target; it has not been executed by the v1 compiler.**

```kon
struct Player {
    name: String
    health: i32
    inventory: List<String>

    func heal(edit self, amount: i32) {
        self.health += amount
    }

    func alive(view self): bool {
        return self.health > 0
    }
}

func show(player: view Player) {
    print("Player: {player.name}")
    print("Health: {player.health}")
}

func main() {
    var player = Player {
        name: String("Alex"),
        health: 80,
        inventory: list[String("Sword"), String("Potion")]
    }

    player.inventory.add(String("Shield"))
    player.heal(20)
    show(player)

    for item in player.inventory {
        print(item)
    }

    if player.alive() {
        print("Player is alive")
    }
}
```

The entry point has no return annotation because it returns `unit` and exits successfully (native process status 0) on normal completion; runtime traps are not converted to success. The formatter enforces one statement per line. String elements in the list are explicitly allocated as owners. The `for` loop borrows rather than moves them; interpolation borrows `player.name` rather than transferring ownership. `player.heal(20)` performs a checked exclusive receiver loan.

## 18. Design-to-implementation traceability

| Area | Primary existing v1 reference | v2 change |
|---|---|---|
| Static frontend/typed IR | `docs/KON_V1_SPEC.md`, `docs/KON_IR.md` | Grammar/AST + new desugaring with typed validation |
| Ownership and lifetime | `docs/KON_REFERENCE_MODEL.md` | `view`/`edit`, returned `from`, closure borrows, §4.5 sound last-use loan ending |
| Native ABI | `docs/KON_ABI.md` | Syntax rename, preserve verified C boundary |
| Build target matrix | `docs/KON_TARGET_MATRIX.md` | Preserve target/profile/output evidence |
| Correctness inventory | `docs/KON_V1_TRACEABILITY.md` | New v2 mandatory test inventory, alias/Unicode/explain/liveness cases |
| Release baseline | `docs/releases/v1.0.0.md` | Immutable v1 recovery and migration |

**Precedence rule:** The explicit v2 rules in this document supersede v1 **only** for syntax and named semantic changes specified above. Every other verified v1 safety, numeric, cleanup, FFI, target and output invariant remains binding. If a v1/v2 semantic conflict is discovered that this document does not settle, **stop that specific feature, add a minimal reproducer, revise this spec explicitly, then implement**. Do not resolve it by accepting unsafe code or quietly changing runtime behavior.



## 19. Formal grammar and parser disambiguation (normative appendix)

This compact EBNF pins the main v2 source forms. `NL` is a significant newline under §1.2. `SEMI` exists *only* in fixed-array type syntax. Operator parsing and complete lexical escape rules are specified in §§1–9. Braces enclosing a type, interface or block do not suppress newlines.

```ebnf
program         = { top_item, { NL } } ;
top_item        = import_decl | type_alias_decl | const_decl | struct_decl | enum_decl
                | interface_decl | function_decl ;
type_alias_decl = [ 'pub' ], 'type', IDENT, [ type_params ], '=', type, terminator ;
const_decl      = [ 'pub' ], 'const', IDENT, ':', ( integer_or_bool_type, '=', const_expr
                  | ( 'f32' | 'f64' ), '=', [ '-' ], FLOAT_NUMBER ), terminator ;
(* FLOAT_NUMBER is a NUMBER token classified as a floating-point literal. *)
import_decl     = 'import', STRING, 'as', IDENT, terminator ;
struct_decl     = [ 'pub' ], 'struct', IDENT, [ type_params ],
                  [ implements_clause ], [ where_clause ], '{', { NL },
                  { field_decl }, { method_decl, { NL } }, '}' ;
enum_decl       = [ 'pub' ], 'enum', IDENT, [ type_params ],
                  [ implements_clause ], [ where_clause ], '{', { NL },
                  { enum_case }, { method_decl, { NL } }, '}' ;
field_decl      = [ 'pub' ], IDENT, ':', type, terminator ;
enum_case       = IDENT, [ '(', type_list, ')' ], terminator ;
implements_clause = 'implements', type, { ',', type } ;
interface_decl  = [ 'pub' ], 'interface', IDENT, [ type_params ],
                  '{', { NL }, { method_sig, terminator }, '}' ;
function_decl   = [ 'pub' ], [ 'export' ], 'func', IDENT, [ type_params ],
                  '(', [ params ], ')', [ ':', return_type ], [ where_clause ], block
                | 'extern', '"C"', 'func', IDENT, '(', [ params ],
                  ')', [ ':', type ], terminator ;
method_decl     = [ 'pub' ], 'func', IDENT, [ type_params ], '(', receiver,
                  [ ',', params ], ')', [ ':', return_type ], [ where_clause ], block ;
method_sig      = 'func', IDENT, '(', receiver, [ ',', params ], ')',
                  [ ':', return_type ], [ block ] ;
receiver        = ( 'view' | 'edit' | 'take' ), 'self' ;
return_type     = type, [ 'from', ( IDENT | 'self' | 'static' | '(', IDENT, ',', IDENT, { ',', IDENT }, ')' ) ] ;
params          = param, { ',', param }, [ ',' ] ;
param           = [ 'var' ], IDENT, ':', type ;
type_params     = '<', type_param, { ',', type_param }, '>' ;
type_param      = IDENT | 'const', IDENT, ':', integer_or_bool_type ;
where_clause    = 'where', constraint, { ',', constraint } ;
constraint      = IDENT, ':', type, { '+', type } ;
type            = IDENT, [ '<', type_or_const_list, '>' ]
                | 'view', type | 'edit', type | '*', type
                | '[', type, SEMI, const_expr, ']'
                | 'dyn', IDENT ;   // only under view, edit or Box<...> (§26.18)
type_list       = type, { ',', type }, [ ',' ] ;
type_or_const_list = type_or_const, { ',', type_or_const }, [ ',' ] ;
type_or_const   = type | const_expr ;
integer_or_bool_type = 'bool' | 'i8' | 'i16' | 'i32' | 'i64' | 'u8' | 'u16' | 'u32' | 'u64' ;
const_expr      = restricted_pure_expression ;
block           = '{', { NL }, { statement, terminator }, '}' ;
statement       = local_decl | assignment | expression | return_stmt
                | if_stmt | while_stmt | for_stmt | match_expr
                | break_stmt | continue_stmt | unsafe_stmt | defer_stmt ;
local_decl      = ( 'let' | 'var' ), IDENT, [ ':', type ], '=', expression ;
assignment      = place, assignment_op, expression ;
return_stmt     = 'return', [ expression ] ;
if_stmt         = 'if', expression, block,
                  { 'else', 'if', expression, block }, [ 'else', block ] ;
while_stmt      = 'while', expression, block ;
for_stmt        = 'for', [ 'edit' ], IDENT, 'in', expression, block
                | 'for', IDENT, 'in', 'move', expression, block ;
match_expr      = 'match', expression, '{', { NL },
                  { pattern, [ 'when', expression ], '=>', match_arm, { NL } }, '}' ;
match_arm       = '{', { NL }, { statement, terminator },
                  [ expression, [ NL ] ], '}' ;
break_stmt      = 'break' ;
continue_stmt   = 'continue' ;
unsafe_stmt     = 'unsafe', block ;
defer_stmt      = 'defer', block ;
terminator      = NL | block_end ;
expression      = precedence_expression
                | match_expr | closure_expr | struct_literal | list_literal ;
precedence_expression = unary_expr, { binary_op, unary_expr } ;  // resolved with §1.4 precedence table
binary_op       = '*' | '/' | '%' | '+' | '-' | '<<' | '>>' | '&' | '^' | '|'
                | '<' | '<=' | '>' | '>=' | '==' | '!=' | '&&' | '||' ;
unary_prefix    = '-' | '!' | '~' ;
unary_expr      = 'take', place | 'view', place | 'edit', place
                | 'try', unary_expr | unary_prefix, unary_expr | postfix_expr ;
postfix_expr    = primary_expr, { ( '.', IDENT ) | ( '[', expression, ']' ) | ( '(', [ expression_list ], ')' ) } ;
primary_expr    = IDENT | NUMBER | STRING | '(' expression ')'
                | struct_literal | list_literal | array_literal | closure_expr | match_expr | if_expr ;
if_expr         = 'if', expression, block, 'else', ( block | if_expr )
                | 'if', pattern, '=', expression, block, 'else', ( [ pattern ], block | if_expr ) ;   // §26.2, §26.16
// The compact grammar uses token categories and §1.4 precedence-climbing, not a
// complete executable parser; a formal machine-readable version remains a Gate A deliverable.
// Primary expressions include constructors, namespaced variants and typed constants as defined in §§1–9.
// Binary operators/precedence groups are exactly those in §1.4; this abbreviated
// production does not override their associativity or newline rules.
closure_expr    = [ 'capture', '(', capture_items, ')' ],
                  'func', '(', [ params ], ')', [ ':', type ],
                  ( '=>', expression | block ) ;
capture_items   = capture_item, { ',', capture_item }, [ ',' ] ;
capture_item    = [ 'take' | 'view' | 'edit' ], IDENT ;  // bare form Copy only
struct_literal  = qualified_name, '{', { NL },
                  { IDENT, ':', expression, [ ',' ], { NL } }, '}' ;
list_literal    = 'list', '[', [ expression_list ], ']' ;
array_literal   = '[', [ expression_list ], ']' ;
expression_list = expression, { ',', expression }, [ ',' ] ;
qualified_name  = IDENT, { '.', IDENT }, [ '<', type_or_const_list, '>' ] ;
place           = IDENT, { '.', IDENT | '[', expression, ']' } ;
assignment_op   = '=' | '+=' | '-=' | '*=' | '/=' | '%=' | '&=' | '|=' | '^=' | '<<=' | '>>=' ;
```

**Parser resolution requirements:**

1. Physical line endings and automatic `NEWLINE` tokens are decided before semantic typing; the compiler cannot reparse a line based on inferred types.
2. Module-level type aliases are single declarations terminated by `NL`, cannot appear inside types/functions, and do not create nominal types. Field declarations or enum cases must appear **before** method declarations. Mixing data declarations back in after a method is a syntax error with a clear diagnostic. Methods of one name within a type must differ in their parameter types after the receiver (§26.17); no overloading-by-return-type or receiver capability.
3. An `implements` clause is part of a **local type definition**, never a top-level extension or a source-level superclass. It is *conformance*, not inheritance or allocation of another object. Imported types cannot be reopened. Generic conformance cannot partially specialize or overlap.
4. `struct_literal` occurs in expression context only; `if`, `while`, `for`, `match`, `struct`, `enum`, and `interface` reserve their following braces as blocks. Ambiguous bare identifier plus `{` in an `if` condition requires parentheses around the constructor.
5. `<...>` is generic syntax only in a syntactically qualified reference; `a < b > c` remains comparisons. A `<` followed by `&&` or `||` before its `>` is a comparison too, because type and const arguments never contain them: `a < 0.0 && a > -b` is two comparisons. For the approved generic-boundary amendment, ungrouped `>`/`>>` close generic groups; parentheses protect comparison/shift const arguments such as `F<(N > 0)>` and `F<(N >> 1)>`. Nested `<...>` groups are retained as syntax, not inferred types. Lexical `:` after the **closing parameter list** is function return annotation; the `:` inside `name: Type` is a parameter annotation. A newline after that return `:` continues the signature; `kon fmt` typically keeps the short form on one line.
6. The final statement before `}` is terminated by `block_end`, and no two simple statements can share a physical line. `return` on its own line returns unit; it never implicitly captures the next line's expression.
7. `match` arm result typing is contextually determined, but is never permitted to reinterpret an assignment as an expression. Generics, overload selection and receiver loans never alter how the text is parsed.
8. `if some(x) = result {` (and `ok`, and any enum case) is the condition form of a one-arm `match` (§26.2).
9. `take` takes a syntactically valid named `place` (including an owned field or checked element place), not an arbitrary rvalue call. `take bag.name` means `take (bag.name)`. Postfix `.`/`[]`/calls bind before unary operators on ordinary expressions, but `take`'s operand is restricted to the `place` production; `take bag.consume()` is **invalid**, not an implicit `(take bag).consume()` and not `take (bag.consume())`. To consume a receiver, write `(take bag).consume()`. For a fresh rvalue, no `take` is needed. `defer` executes under §4.6. `const` expressions are parsed before purity/type checking; a lexer never executes them.
10. The `type_or_const` grammar is resolved against the declared ordered generic parameter kinds, never by speculative call-type inference. Expected `const` slots accept only pure const expressions, type slots only type expressions; malformed mixed arguments are diagnosed.
11. A machine-readable complete grammar plus AST golden fixtures is required before compiler implementation. This appendix lists the canonical source shapes; any extension needs an explicit spec revision.

## 20. Pinned core interface and API signatures (normative appendix)

To keep implementations from inventing incompatible APIs, these are required conceptual signatures. Method bodies for platform/core-library types may be compiler intrinsics, but the **user-visible types, receivers, ownership and return values** must agree. `view self`/`edit self` follow §3.2 and §4. The notation `#T` below stands for a generic type parameter, **not a literal Kon token**.

| Type/contract | Signature intent | Semantics |
|---|---|---|
| `List<T>` | `func add(edit self, value: T)` | Copy T or explicit `take` for named affine T; may grow |
| `List<T>` | `func addAll(edit self, items: ViewSlice<T>) where T: Copy` | Copies a slice, or text into a `List<u8>`, behind the last element; room is made once (§26.73) |
| `List<T>` | `func pop(edit self): Option<T>` | Transfers last value or none |
| `List<T>` | `func remove(edit self, index: u64): T` | Moves indexed value out, shifts tail, traps OOB |
| `List<T>` | `func set(edit self, index: u64, value: T)` | Replaces existing element with checked drop |
| `List<T>` | `func clear(edit self)` | Drops all elements exactly once |
| `List<T>` | `func editSlice(edit self, start: u64, end: u64): EditSlice<T> from self` | approved 2026-11-01: checked half-open element range; traps when start > end or end > length; retains exclusive access to the source List while the slice remains live |
| `EditSlice<T>`, `ViewSlice<T>` | `func splitAt(edit self, n: u64): (EditSlice<T>, EditSlice<T>) from self` | The first `n` elements and the rest, which never overlap; traps when `n > length` (§26.201). Of a `ViewSlice<T>` it gives two `ViewSlice<T>` |
| `List<T>` | `length: u64` and `capacity: u64` | Read-only properties, no allocation |
| `[T; N]` | `func slice(view self, start: u64, end: u64): ViewSlice<T> from self` and `func editSlice(edit self, start: u64, end: u64): EditSlice<T> from self` | The same part of an array where it lies, with the same stop (§26.130) |
| `ViewSlice<T>` | `func slice(self, start: u64, end: u64): ViewSlice<T>` | A part of the part, which borrows what the part borrows (§26.138) |
| `EditSlice<T>` | `func slice(view self, start: u64, end: u64): ViewSlice<T> from self` and `func editSlice(edit self, start: u64, end: u64): EditSlice<T> from self` | A part of the part, lent from it (§26.138) |
| `String` | `func append<S>(edit self, source: S) where S: TextSource` | Appends UTF-8; may reallocate; `S` is `str` or `view String`, never an implicitly moved owner |
| `String` | `func clear(edit self)` | Sets empty UTF-8 buffer |
| `String`/`str` | `byteLength: u64` | Read-only UTF-8 byte count, O(1) |
| `String`/`str` | `func characterCount(view self): u64` | Count Unicode scalar values; may scan, no implicit owner copy |
| `String`/`str` | `func graphemeCount(view self): u64` | Count Unicode extended grapheme clusters per pinned UAX #29 data; may scan |
| `String`/`str` | `func byte(view self, index: u64): u8` | Checked UTF-8 byte read |
| `Map<K,V>` | `insert(key: K, value: V): Option<V>` | Inserts new or replaces, returning moved previous owner |
| `Map<K,V>` | `get(key: view K): Option<view V> from self` | Borrowed lookup; absent means none |
| `Map<K,V>` | `remove(key: view K): Option<V>` | Removes and transfers owner |
| `Set<T>` | `add(value: T): bool` | Takes owner if new; duplicates dropped safely |
| `Set<T>` | `contains(value: view T): bool` | No transfer |
| `Equal` | `func equals(view self, other: view Self): bool` | Equality relation; no mutation |
| `Order` | `func compare(view self, other: view Self): i32` | Negative/zero/positive ordering |
| `Hash` | `func hash(view self): u64` | Equal keys must have equal hash |
| `Clone` | `func clone(view self): Self` | A copy that owns all it holds; allocates |
| `Show` | `func toText(view self): String` | Explicit allocation and owned return |
| `Iterator<T>` | `func next(edit self): Option<T>` | Moves/copies next element; no borrow escape |
| `Option<T>` | `func isSome(view self): bool` / `func isNone(view self): bool` | Pure discriminant test used for safe branch refinement |
| `Result<T,E>` | `func isOk(view self): bool` / `func isErr(view self): bool` | Pure discriminant test used for safe branch refinement |
| `Option<T>` | `func unwrap(take self): T` | Explicit extraction of owned payload; no hidden copy |
| `Result<T,E>` | `func unwrap(take self): T` / `func unwrapError(take self): E` | Explicit owned extraction with usual failure behavior |
| `Arena` | `func create(capacity: u64): Arena` | Creates affine region owner, may allocate |
| `AllocList<T,A>` | `func withAllocator(allocator: A): AllocList<T,A> where A: Allocator` | Moves named resource only with `take`, drops elements before allocator |
| `AllocList<T,A>` | `func tryWithAllocator(allocator: A, capacity: u64): Result<AllocList<T,A>, AllocationFailure<A>> where A: Allocator` | Success owns A; failure returns the same A in the error; caller binding remains moved |
| `AllocationFailure<A>` | affine struct `{ pub allocator: A, pub error: AllocationError }` | Owns A until recovered with explicit transfer or dropped; no clone or erased allocator |
| `AllocList<T,A>` | `func tryReserve(edit self, additional: u64): Result<unit, AllocationError>` | Failure preserves list storage, allocator, capacity, length and values |
| `Allocator` | `func allocate(edit self, bytes: u64, alignment: u64): Result<RawBlock, AllocationError>`; `func deallocate(edit self, block: RawBlock)` | Standard-library-private unsafe raw block; exact ownership/provenance, power-of-two alignment and matched free |
| `RawBlock` (stdlib-private) | `{ data: *u8, size: u64, alignment: u64 }` | Affine initialized allocation token; cannot be publicly forged by safe code |
| `AllocList<T,A>` | `func add(edit self, value: T)` / `func pop(edit self): Option<T>` | Same value semantics as List; allocation source is owned A |
| `Sequence<T>` | `length`, `add`, `pop`, `remove`, `clear` as applicable | Static common collection behavior, no implicit runtime trait objects |
| `const` | `sizeOf<T>()`, `alignOf<T>()` | Pure target-dependent compile-time layout intrinsics, verified by C ABI tests |

**ABI/API distinction:** In the textual table, `#T` is a documentation metavariable, not a literal Kon token. In actual stdlib source, `append` uses the single generic `TextSource` interface without hidden allocations. The permitted source argument types are `str` (Copy static text) and `view String` (tracked read-only borrow); a bare owned `String` is NOT silently moved; when the resolved required source capability is uniquely `view String`, §3.4 may introduce a read-only borrow without copying it. `Map.get` has a `view Map<K,V>` receiver and returns a reference whose origin is that receiver. There is no parser-level overloaded signature. The public `TextSource` contract defines `func bytes(view self): ViewSlice<u8> from self`, with standard implementations for `str` and `view String`. `append` obtains a scoped read loan of the source and an exclusive receiver loan; aliasing the same String as source and destination is rejected unless a sound implementation explicitly snapshots the source. This specification does not allow a hidden snapshot allocation. The precise internal representation of the `view String` implementation must be verified against the v1 text/view lifetime rules before release.

**`Show` and `print`:** `print` is a standard-library generic function accepting an immutable `view` input where necessary. A `str` literal and owned `String` can be displayed through `Show` or a primitive specialized path. Any format value moved into an argument accidentally is a compiler defect; formatting is semantically read-only.

**Hash behavior:** `Hash.hash` is deterministic within a process given a pinned algorithm/seed contract. A `Map` may randomize its table seed for collision mitigation; that choice must not affect externally observable key equality or unordered-map iteration guarantees. Algorithms/seed handling are runtime-library commitments documented separately; they cannot be guessed by frontends.

## 21. Explicit design boundaries that must not be improvised

The following decisions are intentionally frozen for v2.0 even though a different programming language might choose otherwise:

- `view`/`edit` preserve v1 loan/alias safety, with field-sensitive single/multi-origin `from` summaries (§4.3), proved last-use shortening (§4.5), signature-guided shared read calls (§3.4) and future-use-aware `defer` (§4.6). No loan may be released based solely on textual final occurrence or an unverified compiler heuristic.
- `func` is canonical; the v2 compiler does not accept `fn` as an alias. The archived v1 compiler still exists.
- `var` describes a **mutable binding**, not a dynamically typed variable.
- No implicit heap allocation to convert `str` into `String` or `[T;N]` into `List<T>`; all named non-Copy owned transfers require `take` (§2.3), while fresh owned rvalues flow directly into owning destinations.
- Method calls may borrow a receiver implicitly only under its statically declared receiver type; free-function `view` arguments can acquire a **checked shared auto loan** under §3.4, while `edit`/named affine ownership-taking arguments require explicit capability markers.
- `try` is Result/Option propagation, never an exception catcher. `match` and `if`/`else` (§26.16) are the only block-like constructs whose last expression yields a value.
- `for item in list` does not consume owners; `for edit item in list` gives mutable access without structural modification. An iterator that intentionally consumes data uses `move` and a separate iterator protocol.
- Default `Map`/`Set` key access is explicit `get`/`remove`, not magic indexing or implicit insertion.
- Unknown borrow patterns must be rejected with a helpful explanation; passing bootstrap is not grounds to weaken them. A compiler that cannot prove last-use shortening MUST fall back conservatively, and `kon explain` must document the relevant diagnostic.
- Full new-language completion is a **behavioral qualification** across accepted/rejected programs and platforms, not a percentage of translated source code.

## 22. Readability revision: valid/invalid fixture examples

**VALID — methods with explicit capabilities:**

```kon
struct Counter {
    value: i32

    func current(view self): i32 {
        return self.value
    }

    func increment(edit self) {
        self.value += 1
    }
}

func main() {
    var counter = Counter { value: 0 }
    counter.increment()
    print(counter.current())
}
```

**VALID — typed return and value-free return:**

```kon
func add(a: i32, b: i32): i32 {
    return a + b
}

func logCount(count: i32) {
    print(count)
}
```

**INVALID — legacy syntax:**

```kon
impl Counter { ... }             // K2-SYN-003: no separate implementation blocks
func f() -> i32 { return 1 }    // K2-SYN-003: use `: i32` after `)`
func change(self: edit Self) { } // K2-SYN-003: use `edit self` within a type
```

**INVALID — unsafe borrow or type conformance:**

```kon
struct Counter {
    value: i32

    func modify(view self) {
        self.value += 1           // K2-BORROW-002: view is immutable
    }
}

interface Named {
    func name(view self): String
}

struct Empty implements Named {
    value: i32                   // K2-IFACE-001: required method missing
}
```

**INVALID — moved receiver:**

```kon
struct Bag {
    values: List<i32>

    func consume(take self): List<i32> {
        return take self.values
    }
}

func main() {
    let bag = Bag { values: list[1, 2] }
    let values = (take bag).consume()
    print(bag.values.length)       // K2-OWN-001: bag has moved
}
```

The canonical formatter and compiler must share these surface rules. The old specification is retained for review but is not a second syntax. A full acceptance suite must also test owner cleanup, inferred `main` status, interface conformance, functions returning borrowed values and all new grammar errors on actual compiled targets.

## 23. Cross-language inspiration decision record (revision 1.3)

This section preserves **ideas** rather than importing foreign-language syntax or semantics. It is traceability metadata for architecture review, not an alternative parser grammar.

| Reference | Chosen for canonical v2 | Constrained by |
|---|---|---|
| Mojo | Read-only call-site autoborrow, explicit edit/take, controlled compile-time specialization, predictable ownership | §§3.4, 4, 6.3; no automatic owner moves or arbitrary metaprogramming |
| Zig | Clear allocation/side effects, `defer`, const evaluation with finite limits, explicit allocators | §§4.6, 6.3, 9.1, 10.3; no general comptime interpreter |
| Go | One consistent style, formatter, build/test, value-based Result errors | §§8.3, 12, 12.1; no default GC or silent interface dispatch |
| Lua | Small API mental model, data-oriented embeddable host integration | §15.1; no dynamic table type or scripting interpreter in the core |
| Swift | Static borrowing and locally proved last-use scope management; readable API contracts | §§4.5, 12.1; no unverified alias relaxation |
| Kotlin | Local type inference and sound variant-state refinement | §§2.2, 6.4, 8.4; no automatic dynamic cast |
| Odin | Arena/pool allocator choice and native/game-friendly resource organization | §10.3; no hidden global allocator context |

**Binding decision:** every feature in the "Chosen for canonical v2" column is subject to its normative semantics and release gates. GPU integration, general reflection, coroutines/async and Python/dynamic Lua syntax remain future-only or rejected as explicitly stated in §16. The name KonLang, its single grammar and its own ownership contract remain authoritative; resemblance to another language creates no implicit compatibility promise.

## 24. Revision 1.3 invalid/valid fixtures to freeze before implementation

```kon
// VALID: no move for shared read, explicit edit, named affine transfer
func inspect(player: view Player) {
    print(player.health)
}

func heal(player: edit Player) {
    player.health += 10
}

func consume(player: Player) {
    print(player.health)
}

func main() {
    var p = Player { name: String("A"), health: 20 }
    inspect(p)
    heal(edit p)
    consume(take p)
}
```

**Must reject with a clear diagnostic:** `heal(p)` without `edit`; `consume(p)` without `take`; `inspect(take p)` on a read-only formal; `consume(take p)` followed by any read of `p`; raw/borrowed `edit` overlap; `defer` that attempts to access a previously moved owner; const expressions performing I/O or heap allocation; `AllocList` returning an uninitialized resource or freeing region before elements.

**Must accept with evidence:** `inspect(p)` followed by `heal(edit p)` when the read loan is provably ended; branch-based `Option` narrowing that does not consume an owner through a borrow; a defer action that prints a live local on normal and `try` failure exits; creating an `AllocList` with a moved `Arena` and observing deterministic element/region cleanup; generic `const N` specializing two fixed-array sizes on Windows/Linux and Android. `kon fmt` must preserve every such outcome, and `kon lsp`/VS Code grammar must recognize the same canonical syntax.

**No fabricated certification:** these are specification fixtures awaiting implementation and execution. A future agent must publish source hashes, compiler stages, platform details and positive/negative outcomes before marking them Verified.

## 25. Revision 1.4 — change control, precedence and conformance (proposed normative)

**Approval gate:** This consolidated revision changes ownership and multi-origin semantics compared with Revision 1.3. The owner must approve it explicitly; the text does not imply the self-hosted v1 compiler or future v2 parser already implements any part. Revision 1.3, the v1 Stable baseline and Stage0 remain preserved, and any compiler implementation starts only after full v1 self-hosting acceptance.

### 25.1 Transfer contexts and evaluation

For an initialized place `p` of a non-Copy owning type, these source forms are required:

| Context | Accepted non-Copy named-owner form | Without `take` |
|---|---|---|
| Owning function argument | `use(take p)` | Reject |
| New local binding | `let q = take p` | Reject |
| Reassignment / replacement | `q = take p` | Reject |
| Owned return of local | `return p` (or `return take p`) | Allowed if meeting Safe Return-Move conditions (§2.3) |
| Owned return of projection/field | `return take p.field` | Reject without `take` |
| Struct or enum payload | `Bag { value: take p }` | Reject |
| Option/Result payload | `some(take p)` / `ok(take p)` | Reject |
| Closure owning capture | `capture(take p)` | Reject |
| Owned pattern destructuring | `match take p { ... }` | Non-consuming match only |
| Consuming method receiver | `(take p).consume()` | Reject |

Fresh owning expressions (`String("x")`, `makePlayer()`, `list[...]`, a checked `.remove()` result, and freshly built structures) flow into owning slots directly. Copy places are readable without a marker, and an explicit `take` of Copy performs a copy. Evaluation is left-to-right; `take` invalidates the selected affine place/field at the point of evaluation before subsequent expressions execute; later uses diagnose a moved/uninitialized place. Reassignment releases the old destination value exactly once after successful RHS evaluation according to v1 cleanup rules. Destructors, `defer` and partial moves cannot duplicate cleanup.

**Intentional migration impact:** Revision 1.3 programs containing implicit owner moves outside calls need manual fixes. This is a genuine semantic change and MUST be documented as such, not disguised as a mere erratum.

### 25.2 Origin analysis and owner lifetime

An aggregate origin summary is a mapping `projection path -> may-borrow-from set` plus a checked access capability (`view` or `edit`) and any destructor/callback effect. For `Pair { first: view a, second: view b }`, the initial mapping is `{first -> {a}, second -> {b}}`. Analysis may use subpath precision through nested structs, closures, and generics; at unknown projections or dynamic indices it must conservatively widen to a union. A user-visible `from (a,b)` declares permitted output roots, while a compiler-derived mapping verifies which output paths actually use each root. The mapping must survive return, assignment, moves, summary emission and separate compilation.

Last-use shortening of `a`'s view loan may happen only after all future feasible accesses to its aliases (including whole-aggregate reads, user-defined destructors, deferred actions, escaping references or callbacks) are impossible. It does not shorten `a`'s **owner** lifetime or justify early resource destruction. For unclear effects or aliasing, the checker rejects conflicting operations, even if a human might know a particular branch will not run.

### 25.3 Mandatory decision examples (proposed expectations)

The following example uses canonical newline-separated declarations and fields:

```kon
struct Config { id: i32 }

struct ConfigPair {
    left: view Config
    right: view Config
}

func borrowPair(a: view Config, b: view Config): ConfigPair from (a, b) {
    return ConfigPair { left: a, right: b }
}
```

**Valid if proven:** return two independent view fields sourced from `a` and `b`, then use only the second field after proving the first and all dependent aliases dead, without destroying either owner early. **Invalid:** mutate `a` while a still-accessible first projection may be read; return a loan from a local; capture an edit loan in a closure and write through the owner concurrently; run a `defer` edit that invalidates a returned borrow.

```kon
// VALID — borrowed read, explicit exclusive edit, explicit owning transfer
func inspect<T>(x: view T) { }
func consume<T>(x: T) { }

func demo() {
    let text = String("Kon")
    inspect(text)
    consume(take text)
}

func makeString(): String {
    let name = String("KonLang")
    return name // VALID: safe implicit move on return (§2.3)
}
```

**Invalid:** `consume(text)` for non-Copy `String`, `let other = text` without `take`. In contrast, `return text` from `func makeString(): String` is VALID under the Safe Implicit Return Move rule (§2.3) when `text` is an unborrowed local owner with no conflicting `defer`. In a generic function `func id<T>(x: T): T`, `return take x` or `return x` is valid for both Copy and affine `T` under §2.3. The `take` operator may not be applied to a function call or temporary; `(take owner).method()` is the canonical consuming receiver form.

```kon
// VALID — a read-only guard can test a Copy scalar or invoke an automatically inferred pure function
func isCritical(power: i32): bool {
    return power > 50
}

match action {
    Action.Attack(power) when isCritical(power) => { print("critical attack") }
    Action.Attack(power) when power > 20 => { print("medium attack") }
    _ => { print("other") }
}
```

A `when` guard with a mutating call, file I/O, heap allocation, or an unknown foreign effect is invalid under §8.2 (`K2-GUARD-001` through `K2-GUARD-004`); the arm body remains subject to normal ownership/effect rules. Guard purity does not make a guarded arm exhaustive by itself.

### 25.4 Acceptance gates

- **Syntax:** complete formal grammar and parser golden tests, including `take place` versus postfix calls, `from (a,b)` and `capture(take owner)`; canonical `: ReturnType` enforced; legacy `->` rejected; no acceptance based solely on TextMate tokenization.
- **Ownership:** each transfer context above has Copy, affine, fresh-rvalue, projected-place, partially moved and alias-conflict positive/negative tests; exact move site is diagnosed. Safe return-move exception audited against all 7 conditions.
- **Provenance:** independent fields, nested aggregates, merges, loops, partial moves, closures, collections, custom destructors, unknown FFI effects and cross-module summaries must pass sound positive/negative tests.
- **Cleanup:** NLL and LIFO `defer` correctness on success, `return`, `break`, `continue`, `try` propagation and nested exits; zero use-after-drop/double-free under available sanitizers.
- **Constraints:** deterministic generic inference, bounded const evaluation, automatic guard effect inference, and stable diagnostics are validated on every supported native target.
- **Tooling:** editor grammars and formatters must be revalidated for Revision 1.4; older Revision 1.3 highlighting tests passing does **not** establish Revision 1.4 compliance.
- **Release evidence:** full compiler/parser/native execution, target/platform evidence and selfhost parity are required. No version of this document constitutes proof of those tests.

### 25.5 Official Design Freeze Status

Revision 1.4 is the official frozen language specification approved by the project owner on 2026-10-29:
1. Field-sensitive origin mapping `from (a, b)` and independent field projection lifetime shortening formalized.
2. Safe Implicit Move on Return rule formalized with 7 strict safety invariants (§2.3, §25.1).
3. Automatic interprocedural effect inference for `when` pattern guards formalized without requiring user-facing `effect(pure)` syntax (§8.2, §25.3).
4. Canonical `: ReturnType` enforced throughout, rejecting legacy `-> ReturnType` with `K2-SYN-003`.

All language features, grammar productions, ownership semantics, borrow-provenance rules, and conformance criteria are locked for implementation. Implementation of the v2.0 compiler will begin after KonLang v1.0 Full Self-Hosting is completed.

**End of official KonLang v2.0 language contract, revision 1.4.**

## 26. V3 language amendments

### 26.1 Generic nominal Copy and enums

A concrete generic struct or enum is Copy when each substituted field and each variant payload is Copy and the instance has trivial drop. The proof checks nested instantiations to depth 64 and fails closed. Inside an unspecialized generic body, a wrapper of a type parameter remains affine even when the parameter has a `Copy` bound. Non-generic declarations opt in with `implements Copy` or `derive(Copy)` and must pass the field or payload proof. Reading or explicitly taking a Copy place copies it and leaves the source initialized. See the Track B Copy amendment.

User-defined enum instances specialize by declaration, type arguments and typed constant arguments. Constructors and patterns resolve to the instance's variants and substituted payload types. By-value recursive payloads are rejected. Use `Box` for recursive data that needs indirection. See L1 enum qualification.

### 26.2 Conditional patterns and error cleanup

`if PAT = expr { ... } else { ... }` tests a pattern and exposes its bindings only in the successful branch. The scrutinee is evaluated once. The same match rules determine ownership, borrowing and moves, including explicitly owned matching with `take`.

An explicit expression position accepts a conditional pattern with a required `else`. For example, `return if some(n) = o { n + 1 } else { 0 }` and `let delta = if ok(n) = r { n } else err(e) { -e }` each produce one value. The branches use the same type and control-flow rules as a value `match` (§26.16). A pattern after `else` must cover all remaining cases (§26.127). A bare name in `if x = y` is still invalid. In a list this form contributes a single item. The rules for implicit block tails are separate (§26.132).

`errdefer { ... }` registers an action in a function returning `Option` or `Result`. It runs when its scope unwinds on an error return (`none` or `err`), including error propagation through `try`. Registered `defer` and active `errdefer` actions run in reverse registration order. Success or an ordinary exit skips `errdefer` actions. See the B5 and A4 entries in the Track B ledger.

### 26.3 Compile-time functions and derives

`const func` marks a function or nominal method usable in required constant expressions, including constant initializers, const generic arguments and array lengths. The typed evaluator checks purity and enforces step and call-depth budgets. A required evaluation that traps or exceeds its budget is diagnosed at the call with a related callee location. An optional release fold keeps the runtime call if speculative evaluation fails, preserving trap behavior. See A5 and L3 evidence.

`derive(Copy, Equal, Hash, Order, Show)` on structs and enums applies the named interface checks and generates the corresponding ordinary typed methods. Each field and payload must satisfy its requested interface, using declared bounds for generic fields. Duplicate explicit methods or interfaces are diagnosed. The formatter preserves the clause, and diagnostics and editor definitions point to the derive entry. See the derive contract.

### 26.4 Borrowed iteration

`for item in edit iterator` exclusively borrows an initialized mutable iterator for the loop and calls `next(edit self)` to obtain owned or Copy items. The caller retains the iterator at its advanced position after the loan ends. Break and return release the loop loan, and the ordinary borrow checker forbids overlapping edit access or escaping loans. A list, array or slice is not an iterator: `for x in edit list` is `K2-TYPE-002`, and `for edit x in list` changes its elements (§5.4). See L1 iterator qualification.

### 26.5 C aggregate and slice ABI

`extern "C"` accepts supported C-compatible Copy aggregates by value. `ViewSlice<T>` and `EditSlice<T>` parameters lower to a pointer to the first selected element followed by a `uint64_t` element count. The element type must be C-compatible and Copy. The backing loan lasts through the unsafe call. A C callee may only access initialized elements in the slice, must respect the read or edit capability, and may not retain the pointer. Slice returns are rejected. With `editSlice`, the exclusive loan activates after evaluating both bounds. See L2 ABI qualification.

### 26.6 Scoped concurrency

`Send` is a compiler-verified transfer property. `scopedJoin` checks non-overlapping borrowed worker environments, slices among them (§26.201), and waits for both workers. `scopedChannel` runs a typed sender and receiver pair. `scopedTasks` opens a lexical `TaskScope`; `scope.spawn(take worker)` transfers a worker with owned captures and produces an affine `ScopedTask<T>`, and `(take task).join()` consumes the handle. `scope.channel<T>(capacity)` makes a channel, `scope.sender(channel)` and `scope.receiver(channel)` its endpoints. An endpoint has `send(value)`, or `receive()` and `tryReceive()`; a channel and a sender have `close()`. Send and receive transfer ownership of queued values. Scope exit closes registered queues, joins outstanding tasks in reverse registration order, and disposes unread messages and unclaimed results. The checker rejects escaping handles and unproved async borrowed captures. See the scoped concurrency contract for the worker checks, endpoint lifetimes and failure paths.

### 26.7 Caller-owned frame sequences (removed)

`sequence func` and `yield_frame` were removed by the decision of 2026-12-22. A struct that holds the values, with a
method that runs one step, does the same job and shows its state:

```kon
struct Blink {
    i: i64
    n: i64
    @noalloc
    pub func resume(edit self): bool {      // false when it has finished
        if self.i >= self.n { return false }
        self.i += 1
        return true
    }
}
```

`async func` (§26.46) is the other form that pauses.

### 26.8 Tuples and destructuring (I1 focused checkpoint)

Tuple types such as `(i64, bool)` and expressions such as `(42, true)`
are structural records. A one-element tuple expression has a trailing
comma, `(value,)`; `()` is unit. Numeric projections start at zero and
may be chained, as in `packet.0.1`. An invalid index is a type error.
Tuples support generic elements, nested tuples and ordinary borrow origins.
They are Copy exactly when all elements are Copy; owning elements retain
their ordinary deterministic drops. Constructing a tuple does not itself
allocate on the heap.

`let (a, b) = expr` binds an irrefutable pattern in the enclosing scope.
`let (some(a), b) = expr else { return ... }` supports refutable elements;
its failure branch must diverge. An owned source is consumed explicitly
with `take`, while `view` and `edit` sources grant the corresponding
field loans. Moving one field leaves other fields available, and a later
use of the moved field is rejected. References cannot outlive their
owners or escape their declared origins.

This checkpoint has focused execution, ownership, formatting, ASan and
accounting coverage. I1 remains open for default and named arguments,
implicit view bindings and its complete milestone gate.

The next focused I1 slice infers `view` for an unannotated `let` whose
initializer is a non-Copy list element or a field through a borrowed
owner. It retains the same loan and origin restrictions as spelling
`view` explicitly. This inference does not apply to `var`, annotated
bindings, owned local values or movable owned record fields. Copy values
keep their value semantics. Other implicit-place cases remain under I1
review before the milestone is closed.

### 26.9 Import rings

Added on 2026-12-15.
Modules may import each other in a ring, including a module that imports
itself. Each module is still loaded once. A program is checked as a whole:
the names of every module's types, interfaces, aliases, constants and
functions are known before any signature or body is checked, so a type or
function of one module of a ring may appear in another regardless of order.
Visibility is unchanged: a ring exposes only `pub` declarations.

A ring does not make anything else cyclic legal. Constants whose values
depend on each other remain `K2-CONST-001`, aliases that expand to each
other remain `K2-ALIAS-001`, and a struct that contains itself by value
through other modules is rejected as it is within one module. Kon has no
module-level runtime state, so a ring raises no question of initialization
order. Tests: `v2/compiler/tests/import_rings.js`.

### 26.10 Function overloads

Added on 2026-12-15.
Free functions of one module may share a name when their parameter types
differ, in count or in some position. The return type does not tell them
apart. A call chooses, before its arguments are lowered, the one overload
whose parameters take the arguments: by position, then by name, with
defaults for the rest. An argument's type is what its expression has
(a variable, field, index, cast, call result, method result, comparison or
string); an integer literal fits any integer type and a float literal any
float type, as it would in a declaration. Kon has no implicit conversions,
so there is no ranking: no overload taking the arguments is
`K2-OVERLOAD-002`, more than one is `K2-OVERLOAD-001`, settled by giving
an argument its type, as in `2 as f32`. A module calls another's
overloads as `alias.name(...)`; visibility is per declaration. Methods are
overloaded the same way since §26.17.

Some declarations have one meaning per name and stay unique: `extern` and
`export` functions (their C symbol is the name), `main`, and generic
functions. A second declaration of such a name, or of a name with the same
parameter types, is `K2-ALIAS-002`. An overloaded name used as a function
value is `K2-OVERLOAD-001`. Tests: `v2/compiler/tests/overloads.js`.

### 26.11 Context parameters

Chosen on 2026-12-15 as stage 1 of `docs/v3/language/REFERENCES.md`
A function may end its
signature with context parameters, after the result:
`func Heal(me: Ref, amount: f32) with w: edit World`. Several are
separated by commas. Each is a `view T` or `edit T` loan; it is an
ordinary parameter inside the function and comes after the others in the
parameter list.

A call that leaves a context parameter out gets a loan of the caller's own
context parameter of the same type: an `edit T` context serves both
`edit T` and `view T`. The loan is made where the argument would be, after
the written arguments, under the usual borrow rules. A caller with no such
context, or with two, is `K2-CONTEXT-001`; it gives the context as an
ordinary argument instead, by name (`Heal(first, 2.0, w: edit world)`)
or by position. Closures capture no context implicitly; one that captures
a loan with `capture(view w)` or `capture(edit w)` passes it on as its
context (§26.19). A function with
context parameters cannot be a function value, and `extern`/`export`
functions cannot have them (both `K2-CONTEXT-001`). Overloads (§26.10) are
chosen by the parameters a call writes; a context counts as given.
Tests: `v2/compiler/tests/contexts.js`.

### 26.12 Keyed places, Pool<T> and Ref<T>

Stage 2 of `docs/v3/language/REFERENCES.md`. A struct is *keyed by K*
when it says `implements Keyed<K>`. `Keyed<K>` is built in, like
`Iterator<T>`, and needs a field `items: List<T>` and a method
`slot(view self, key: K): u64` (which may have context parameters);
without them the clause is `K2-IFACE-001`. A struct that has both but
does not say `Keyed` cannot be indexed.

```kon
struct Shelf implements Keyed<u64> {
    items: List<i64>
    func slot(view self, key: u64): u64 { return key }
}
```

For such a struct `s`, `s[key]` is the place `s.items[s.slot(key)]`: it
can be read, written, viewed and edited like `list[i]`, and so can its
fields: `s[key].name.append(x)` calls the method on that field in place,
with no need to bind `edit s[key]` first. `slot` runs
before the element is reached and may stop the program; the bounds check
of `items` still applies. Indexing a struct that is not keyed, or with a
key of another type, is `K2-TYPE-002`.

`v2/lib/refs.kon` (`std/refs.kon`) provides `Pool<T>`, keyed by `Ref<T>`. A pool keeps its
values side by side in `items`; `add(value)` returns a `Ref<T>` (a slot
and that slot's generation), `remove(r)` drops the value, moves the last
one into its place and bumps the slot's generation, and `isLive(r)` tells
whether `r` still names a value. `pool[r]` with a removed or empty `Ref`
stops the program with "reference to a removed object". A loop over
`pool.items` visits every live value.

### 26.13 Fields of a key through the context

Stage 3 of `docs/v3/language/REFERENCES.md`. In a function with context
parameters, `r.field` where `r` is a local of type K, and `field` is
neither a field nor a method of K, is `table[r].field` for the one field
`table` of a context parameter whose type is keyed by K (§26.12). It is
the same place as written in full, so reads, writes, loans and method
calls on it (`r.name.append(x)`) follow the ordinary rules. No such table, or more than one, leaves `r.field` to the
ordinary lookup, which reports `K2-TYPE-002`.

```kon
func heal(me: Ref<Knight>, amount: f32) with w: edit World {
    if me.health > 0.0 { me.health = me.health + amount }
}
```

Tests: `v2/compiler/tests/references.js`.

### 26.14 Library type names, temporaries, text literals, List.clone, two-phase arguments, keyword names

A struct or enum that a module declares under the name of a library type
(`Arena`, `Mutex`, `RwLock`, `AllocList`, `TaskScope`, `ChannelSender` and
the other built-in handles) is that
struct or enum wherever the module names it, also inside a generic
function another module instantiates. An alias does not shadow: `type
AtomicU64 = AtomicU64` still names the library type.

`.length` and `.capacity` of a list, and `.byteLength` of a String, may
follow an expression that makes the value, such as a call or a list
literal: `names(3).length`. The value is held for the read through a view
and dropped after it, as if bound to a hidden local.

A generic struct declared `implements Copy` (`Ref<T>`) is Copy inside
generic bodies as well, so a parameter of that type is read, not moved.

A value an expression makes (a call, a literal) may be passed to a `view`
parameter, or be the receiver of a `view self` method: `count(make(3))`,
`bag(3).size()`. It is held in a hidden local for the call and dropped
after it. Arguments before it that are not places or literals are held
too, in order, so arguments are still evaluated left to right. A view the
call returns cannot outlive the held value (`K2-BORROW-004`).

Where a `String` is expected (a parameter, a typed binding, a field, a
return, a comparison with a `String`), a text literal is that `String`:
`greet("Anna")`, `let s: String = "Bo"`. Elsewhere it stays a `str`.

`List<T>.clone()` makes a separate list with the same elements when `T`
is Copy and holds no borrows: one allocation of exactly the length and
one block copy. Elements that own memory are copied one by one (§26.202).

Two-phase arguments: a Copy value read from a place after an `edit`
argument is copied before the edit loan begins, so `shift(edit w,
w.speed)` is accepted and passes the speed as it was. A `view` of a
place the `edit` argument covers is still rejected (`K2-BORROW-001`).
§26.151 widens this to every argument that only reads.

A keyword may be a name where no keyword can be meant: after `.`, as a
field, as a record field before `:`, and as a method name (`x.type`,
`Shape { from: 1 }`, `w.move(1.0)`). `self`, `Self`, and `pub`,

A type mismatch at an argument, a `return`, a typed binding, an
assignment or a record field still reports `K2-TYPE-002`, and its message
names both types as Kon spells them: `type: expected \`str\`, found
\`String\``. Operands of different types, a condition that is not
`bool`, a name nothing defines and a method the type does not have are
named the same way; their codes do not change.

Tests: `v2/compiler/tests/core_quality.js`.

### 26.15 Imported constants in ranges, `from` as a name, float bits, List.insert, worded syntax errors

A constant of an imported module has its declared type wherever a type
is worked out before lowering, so it may bound a range like a constant of
the module itself: `for y in 0..sizes.HEIGHT`.

`from` is a word only directly after a function's result type, where it
names the origins of a returned view (`: view T from items`). Anywhere
else it is an ordinary name: `let from = 3`.

`x.bits()` gives the IEEE 754 bits of an `f32` as `u32`, or of an `f64` as
`u64`; `f32.fromBits(u)` and `f64.fromBits(u)` give the number with exactly
those bits. Neither rounds or converts: signed zeros and infinities pass
through unchanged.

**Every NaN reads as one NaN**, the x86 hardware's: `x.bits()` of any NaN is
`0xFFC00000` for `f32` and `0xFFF8000000000000` for `f64`. Which NaN an
operation makes, and which payload survives it, differs between the
hardware, LLVM's folding and LLVM's choice of operand order, so this is what
lets O0, `--fast-dev`, `--kon-opt` and `--release`, and a replay, give the
same bits (decided 2026-12-22, round 4 of the attack campaign).
- **The price:** `f32.fromBits(u).bits() == u` and `f64.fromBits(u).bits() ==
  u` hold for every `u` except the NaNs other than the canonical one. A NaN's
  payload and sign cannot carry information: NaN boxing keeps its bits in an
  integer.
- The same NaN is seen by `simdBits` lanes, by `print` and `"{x}"` (which
  write it as `nan`), by every library function that reads
  bits (`std/save_bytes`, `std/replay`, the state hashes of `std/rollback`
  and `std/physics3d`), and by anything that reads a NaN's sign, such as the
  Kon C library's `copysign`: every NaN has its sign set.
- `fromBits` and loading keep the bits they are given; they are seen only
  on the way out. Equality, ordering and arithmetic do not change: a NaN
  equals nothing, and an operation on a NaN gives a NaN.
- Outside the guarantee: bytes copied as a block by `std/flat.kon` and GPU
  uploads (§26.41), memory read through raw pointers in `unsafe` code, and
  values passed to or returned from `extern "C"` functions. These see the
  bits the build left, which may differ between builds.

`List<T>.insert(index, value)` moves the elements from `index` on up by
one and puts `value` at `index`; `index` may equal the length, which adds
at the end. It may allocate, as `add` does. An index past the length
stops the program.

Syntax errors keep `K2-SYN-003` and their location, and say why: a
keyword where a name was expected, an `if` used as a value without an
`else` (§26.16), an interpolation `{...}`
holding more than a name, field, index, literal, arithmetic or a call that
only looks (§26.125), an unknown
escape (naming the escapes there are), and text with no closing quote on
its line.

Tests: `v2/compiler/tests/core_quality.js`.

### 26.16 `if` as a value, and `try` through an explicit error conversion

Phase 2 of the core-language plan (direction 2026-12-15: advance the
core language without implicit conversions, GC or silent allocations).

`if c { a } else { b }` is an expression wherever a value is expected:
`let sign = if n < 0 { -1 } else { 1 }`, `return if ok { x } else { y }`,
and as an argument. Each branch is a block whose last expression is its
value, as in a `match` arm, and `else if` chains. That last expression
may be an `if` or a `match` itself (§26.132). It is checked and lowered
exactly as `match c { true => { a } _ => { b } }`: the condition is a
`bool` (no truthiness), both branches have one type with no conversion,
and moves, borrows and drops follow the branch that runs. A branch that
leaves by `return` or by a valid loop transfer (`break` or `continue`)
does not constrain the type of the other branch. Binding a value from
an `if` or `match` whose branches all leave is `K2-TYPE-002`.
An `if` used as a value without
`else` is `K2-SYN-003`, saying an `else` gives it a value either way. An
`if` in statement position is unchanged, with or without `else`. `match`
arms follow the same rule. For example, inside a loop,
`let n = match item { some(x) => { x } none => { continue } }`
binds `n` only on iterations with a value. `kon fmt` writes the branches
as indented blocks.

`try x` where `x` is `Result<T, E1>` in a function returning
`Result<U, E2>` with `E1` not `E2` is accepted only when `E2` declares
the conversion itself, as an associated function:

```kon
struct AppError {
    code: i32
    func from(e: ParseError): AppError { return AppError { code: 1 } }
}
func doubled(text: view String): Result<i64, AppError> {
    let n = try digit(text)      // digit returns Result<i64, ParseError>
    return ok(n * 2)
}
```

The failure path is then `return err(AppError.from(e))`, the user's own
function called once and only on failure, with the same cleanup as any
`try` (`errdefer` runs). Options considered: an implicit `Into`-style
search, a `FromError<E>` interface, or one named associated function. The
last is chosen as the simplest with no magic: one place to look, one hop
(no chains through a third error type), and nothing allocated that the
user did not write. Two `from` functions taking the same `E1` cannot
exist (same parameter types are `K2-ALIAS-002`, §26.10), so the choice is
never ambiguous; a `from` taking another type is not used. No conversion
is `K2-TYPE-002`, naming the function to write. `Option` propagation is
unchanged. Tests: `v2/compiler/tests/core_quality.js` and
`v2/compiler/tests/phase2_values.js`.

### 26.17 Method overloads and operator interfaces

Methods of one type may share a name when their parameter types after
the receiver differ, with the rules of §26.10: a call picks the one
overload that takes its arguments by position, name and defaults, with no
conversions and no ranking (`K2-OVERLOAD-002` none, `K2-OVERLOAD-001`
more than one). This holds for `a.f(...)` and for associated functions
`T.f(...)`. The receiver does not tell overloads apart: `f(view self, x: i64)`
next to `f(edit self, x: i64)` is `K2-ALIAS-002`. Generic methods stay
unique, except beside an operator (§26.213). When an interface requires a method, the overload whose signature
matches it is the one that meets it.

`Add`, `Sub`, `Mul`, `Div` and `Neg` are core interfaces. A struct that is
Copy and names one in its `implements` list must have the matching method,
`func add(view self, other: T): T` (likewise `sub`, `mul`, `div`) or
`func neg(view self): T`, or one that takes another type (§26.213), or the clause is `K2-IFACE-001`. Then `a + b`,
`a - b`, `a * b`, `a / b` and `-a` on that struct are direct calls of
those methods, with the usual precedence; `a` is lent as the receiver and
`b` must be of a type that one of the methods takes (anything else is
`K2-TYPE-002`). An operator on a struct that has not opted in is
`K2-TYPE-002`, naming the clause and method to write. Nothing else
changes (§26.213 later added other right sides and `a += b`): a generic bound `T: Add` enables `+` on `T` as §26.23 says,
and a source interface of the same name is the user's own, not the
operator. Integer and float arithmetic is untouched. Tests:
`v2/compiler/tests/phase2_values.js`.

### 26.18 `dyn I`: interface values with a static table

Phase 3 of the core-language plan (direction 2026-12-15). `dyn I`
names a value of any type that implements the source interface `I`. It is
reached only through `view dyn I`, `edit dyn I` or `Box<dyn I>`; a bare
`dyn I` has no size and is `K2-TYPE-002`. Each of the three is two words:
the value's pointer and a pointer to a private constant table for its type
and `I`. The table holds the type's drop function (or null) and then the
type's method for each of `I`'s methods, in the interface's order. Tables
are made when the program is compiled; nothing is looked up or allocated
at run time, and `Box<dyn I>` owns the same allocation the `Box<T>` had.

A value becomes `dyn I` only by an explicit cast:
`view c as dyn Shape`, `edit c as dyn Shape`, or a `Box<T>` `as dyn Shape`
(`take b as dyn Shape` for a named box). The type must be a struct or enum
without type parameters that says `implements I` (`K2-IFACE-001`
otherwise); anything else on the left is `K2-TYPE-002`. The cast keeps
the loan or the owner: `view` and `edit` handles follow the borrow rules
of the loan they carry (an `edit dyn I` is exclusive, a returned one needs
`from`), and `Box<dyn I>` moves and drops like any owner, running the
type's own drop through the table. A `Box<T>` whose type holds a borrow (a
`view` field, a slice, a closure) cannot become `Box<dyn I>`, because the
borrow would be hidden behind the table (`K2-BORROW-004`; attack finding C
of 2026-12-16). A `view` or `edit` handle of such a value is allowed: it
stays a loan of the value.

`d.m(...)` calls the method through the table. A `view self` method needs
`view dyn I` or `edit dyn I`; an `edit self` method needs `edit dyn I`
(`K2-BORROW-002` through a `view`). On a named `Box<dyn I>` the box is lent
for the call. Arguments and results are exactly the interface's types.

An interface can be used as `dyn` only when every method takes `view self`
or `edit self`, has no type parameters, and names `Self` nowhere else
(`K2-IFACE-001` otherwise). Options considered for the representation were
a closed enum of implementors, per-call thunks, and a fat pointer with the
type's own methods in the table. The last needs no thunks, because a
`view self` method already takes the data pointer, so it was chosen.
Effects of a call through a table are unknown to inference: a `when` guard
cannot make one, and the caller gets no purity attributes from it.
Limits: no `dyn` of a generic type's instance, no `take self` methods, no
`dyn` across a C boundary. Where an `I` is asked for by a type parameter, a
`dyn I` stands for itself (§26.131). Tests: `v2/compiler/tests/phase3_dispatch.js`.

### 26.19 Closures borrowing a context

A closure inside a function with context parameters (§26.11) may capture
one of them, or any other loan, with `capture(view w)` or
`capture(edit w)`. Inside the closure, that capture is its context: a
call that leaves a context argument out gets a loan of the captured one,
by the same rules as a function's own contexts. A `view` capture serves
only `view` contexts. Two captures that fit are `K2-CONTEXT-001`, and a
closure that captures nothing still has no context. Nothing is captured
implicitly. A captured loan is a borrow held by the closure: using the
same place while the closure may still run is `K2-BORROW-001`. A closure
holding one cannot outlive it: it cannot be returned or stored in a
nameable type, and sending it to a task is `K2-IFACE-001` (not `Send`); a
borrow that would outlive its owner is `K2-BORROW-004` (§7). Tests:
`v2/compiler/tests/phase3_dispatch.js`.

### 26.20 Derive generators

A generator is a struct marked `@generator` that holds only methods (no
fields, type parameters, `implements` or `derive`; `K2-IFACE-001`
otherwise). Its methods are templates over `Self`. Naming it in a type's
derive clause, `struct Point derive(Describe, Copy) { ... }`, adds a copy
of each method to that type, with `Self` meaning the type. Inside them,
`for field in fieldsOf<Self>()` (a struct) and `for v in variantsOf<Self>()`
(an enum) are unrolled for the type's own members exactly as I11 loops
are (`field.name`, `field.ordinal`, `field.get`, `field.set`, `field.is`,
and the metadata of §26.40).
An attribute before a method goes with each copy of it.
A loop over any other type, or over the wrong kind of member, is
`K2-FIELDS-002`; using the loop variable as a value is `K2-FIELDS-001`.

Generation is a source expansion that runs before the other expansions:
the type's declaration is written again with the generated methods, the
generator's name is dropped from its clause, and the original declaration
and the generator are removed. Nothing is evaluated while compiling, a
generator sees only the declared members of the type it is applied to,
and its output is ordinary Kon, checked like written code: a method that
does not fit the type (`K2-TYPE-002`) or duplicates one of its methods
(`K2-ALIAS-002`) is reported at the derive entry. Options considered: a
compile-time interpreter over type values, user macros over tokens, and
templates unrolled from declared metadata. The last was chosen because it
cannot run arbitrary code or read anything but the declaration.
`@generator` anywhere but before a struct is `K2-ATTR-001`. Tests:
`v2/compiler/tests/phase3_dispatch.js`.

### 26.21 Ownership alias scopes

Phase 4 of the core-language plan. The compiler tells LLVM one alias fact
that the ownership rules already guarantee. While a function runs, the
heap elements an `edit` parameter owns, reached through its owned fields
and its `List`/`AllocList` elements, can be reached from no other
parameter. The caller cannot lend `edit a` together with any other loan of
`a`, and two owners never share a buffer. In such a function, loads and
stores of those elements carry that parameter's alias scope, and elements
reached the same way from any other parameter are marked `noalias` with
it. Nothing else gets a tag: places behind a `view`, `edit`, `Box`,
`Map`, pointer or lock, elements reached through a local, and
accesses inside called functions.

The fact also needs buffers to keep their owner for the whole call. A
function therefore gets no scopes if it writes anything of a parameter
that can hold heap memory whole, moves such a value, or lends `edit` to
one: a callee holding two such loans could swap their buffers. Moving out
of an `edit` parameter's place is already `K2-CALL-001`. Source code
cannot observe the tags; they only let the optimizer drop overlap checks
and vectorize. `KON_APEX_TBAA=0` turns off type-based alias facts, not
these.

`AoSoA.each`, `zip` and `zip2` give each Copy lane to the body as a local
copy and write it back. Without padding they run one loop over the live
lanes. With these scopes, `zip` is vectorized with no runtime overlap
check. A caller's `@noalloc` is still verified through `zip` when its body
is a known function. Tests: `v2/compiler/tests/alias_scopes.js`,
`v2/compiler/tests/language_cases.kon`, `i8_callback_effects.js`; measurement: `docs/v3/performance/I8_ZIP_AUDIT.md`.

### 26.22 `--fast-dev`: development builds without LLVM's code generator

`kon build game.kon --fast-dev` makes a plain debug executable for
windows-x86_64, on Windows, much sooner than the default build. The
compiler turns the LLVM text it already writes for each function into
x86-64 code itself, floating point and the vectors of `std/simd.kon`
included, with the program's constants and exported functions, and Kon's own
linker makes the image. Clang is started only for a module with something
this backend does not know, and for C sources that are not in the object
cache; `ld.lld` only for a link that Kon's does not handle or that is
wrong, so its messages stay. The program's start and C library are Kon's own
(`kon-crt.a` beside the compiler), so no file of llvm-mingw is needed. With `--hot-reload` it makes the game library
the same way, and KonLive builds games like that. Nothing about the language
changes. Every bounds, overflow and division check, every drop and every
move flag is already in that text, so both backends run the same checks,
and a program behaves as its default build does, trap reports with file,
line and call stack included. In every build a trap report names a source
from the project's folder (that of `kon.toml`, else the root source's own),
a library file as `std/NAME.kon` and a file outside with `../`. A Konpiler
program holds no path of the machine that built it, and the same tree in
another folder gives the same bytes.

Both kinds of function call each other under the platform's C
convention, and native frames carry unwind information, so debuggers and
crash reporters can walk them. The same source gives the same bytes.

Limits: no debug information, so a debugger shows no lines or locals; the
code runs somewhat slower than the default debug build's, vector code up to
twice as slow; and the flag is
refused (`K2-FAST-DEV`, exit 2) with `--release`, `--max-perf`,
`--shared`, `--sanitize`, `--profile`, `--deterministic`,
`--no-runtime`, `-g` or another target. `--large-program` raises the limits
for the size of a program here too and changes nothing else. A linked C
object must not define a global symbol named `f` and a number, which Kon
functions may use. `KON_BUILD_TIMINGS=1` prints how many functions were
native and why the others were not, and `KON_FAST_DEV_LLD=1` links with
`ld.lld`. On Windows `kon run`, `kon test`, `kon play` and `kon mcp` build
this way unless an option asks for another build. Design and measurements:
`docs/v3/research/FAST_DEV_BACKEND.md`. Tests:
`v2/compiler/tests/fast_dev.js`.

`--kon-opt` makes an optimized program the same way, with Kon's own optimizer
in place of clang, for windows-x86_64 on Windows and for linux-x86_64 (§26.135). It behaves as the
`--release` build does, whose checks it keeps (every contract check, `@invariant`
included: decision of 2026-12-22, attack round 4, finding 09), and takes the same limits as
`--fast-dev`, and no `--hot-reload`. It is new: `--release` remains the
supported way to ship. Design, speed and evidence:
`docs/v3/research/KON_OPTIMIZER.md`. Tests: `v2/compiler/tests/optimizer.js`.

On Windows x86-64, `--kon-opt --cpu=x86-64-v3` permits AVX2 for four-lane `f64` arithmetic and memory operations. The program requires an x86-64-v3 host. Without the CPU flag the same operations use SSE2.

### 26.23 Const generics: values in types

Owner direction 2026-12-16. Functions, methods, structs, enums,
interfaces and `type` aliases take `const N: T` parameters, where `T` is a
fixed-width integer or `bool`. Lengths and offsets are `u64`; there is no
`usize` or `isize`.

```kon
struct Matrix<T, const R: u64, const C: u64> implements Mul where T: Copy + Add + Mul {
    rows: [[T; C]; R]
    func mul<const K: u64>(view self, other: Matrix<T, C, K>): Matrix<T, R, K> { ... }
}
func dot<const N: u64>(a: view [f32; N], b: view [f32; N]): f32 { ... }
func joined<const A: u64, const B: u64>(x: [i32; A], y: [i32; B]): [i32; A + B] { ... }

let c = a * b                 // Matrix<f32, 2, 3> * Matrix<f32, 3, 4>: Matrix<f32, 2, 4>
let d = dot(u, v)             // N from the arrays
let z = Matrix<f32, 4, 4>.zero()
```

**Expressions.** An array length (`[T; R * C]`), a repeat count
(`[0; N + 1]`) and a const argument (`Packet<(N + M)>` in an expression,
`Packet<N + M>` in a type) is a constant expression: literals, module and
imported constants, const parameters, the integer and `bool` operators,
casts, `sizeOf`/`alignOf`, and `const func` calls whose arguments have
values. While parameters are unknown, a generic body compares types by the
expression's normal form. Constant arithmetic wraps at its width, so a sum
of products has one exact form: `R * C` is `C * R`, `(N + 1) - 1` is `N`,
`2 * N` is `N * 2`. Division, shifts, bit operations, comparisons and
casts of unknown values are equal only when their operands are. A
`const func` call or `if` over a parameter cannot stand in a type; pass
the result as its own const parameter (`K2-CONST-001`).

**Inference.** A call may leave all its parameters out. A parameter alone
in an argument's type (`[T; N]`, `Matrix<T, C, K>`) or in the expected
result is fixed by it; an expression over a parameter not known yet fixes
nothing and is compared once every argument has been read. A parameter
nothing fixes is `K2-GEN-001`. An argument whose sizes differ is
`K2-TYPE-002`, with the parameter as written, the values known and the
type found: ``expected `M<C, K>` with R = 2, C = 3, found `M<2, 3>` ``.

**Operators.** On a generic struct, the method behind `+ - * /` may have
parameters of its own that the right operand fixes, as `mul<const K>`
above; the operand and the result are instances of the same struct.
A bound `T: Add` (`Sub`, `Mul`, `Div`, `Neg`) lets a generic body use that
operator on two values of `T`. Every integer and float type meets these
bounds (`Neg`: floats and signed integers), and so does a struct that
implements the interface. A `T` with such a bound is taken to hold no
loans, so results need no `from`; each instance is checked again with its
own type.

**Copies.** A generic struct or enum whose fields are all Copy under its
bounds is Copy inside generic bodies too, and one with only const
parameters is Copy by the same rule (§2.3).

**Also.** `array.length` is the array's length as a constant.
The rows of `[xs, xs]` may have a length that depends on a const parameter. Reading `rows[i].length` evaluates and bounds-checks the index once, even when the length is known.

A const argument may read a scalar field of a struct constant (§26.40), including an imported one. In `size<Q.x>()` the field keeps its declared type. Use an explicit cast if the parameter has another width.

`Type<...>.f(...)` calls a receiverless method of a generic struct.
A method or a `view` parameter may take an element of a `ViewSlice`; it is
lent where it lies, also when its type is Copy (§4.3 rule 10). Type and const
arguments belong to the caller: a callee's parameter of the same name does
not capture them.

**Budgets and failures.** An instance is one entry of the 65,536
specialization budget and one level of the 64-level depth budget;
const evaluation keeps its step budget, and the normal form of one
expression is at most 4 KiB. Past any of them, on division by zero, on a
length of a type above 1,048,576 (so also below zero; the repeat form
`[value; N]` stops at 65,536, §5.1) or on a value that is not
constant, compilation stops with `K2-CONST-001`. A generic call inside a
type argument must be named by a module `const` first. Options considered
were opaque expressions (no `R * C` equal to `C * R`), an SMT-style
solver, and the normal form. The last is exact for wrapping `+ - *`,
decides equality by comparing bytes, and never asks for a proof. Tests:
`v2/compiler/tests/const_generics_full.js`; measurement:
`benchmarks/v3/const_generics/`.

### 26.24 Lanes: 4- and 8-wide vectors

Owner direction 2026-12-16. `[f32; 4]`, `[f32; 8]` and the same of `i32`
and `u32` are lane arrays. They are ordinary Copy arrays: the same size and
alignment (the element's), the same literals and `v[i]`, the same place in
structs, enums, lists and C layouts. In a register each is one vector, on
every target; where the CPU's vectors are half as wide, an operation is two
instructions.

`std/simd.kon` is the interface: one Copy struct per width, `F32x4`, `F32x8`,
`I32x4`, `I32x8`, `U32x4` and `U32x8`, each around the lane array `v`, with
`+ - * /` through the operator interfaces (§26.17) and a method for every
other operation (`min`, `fma`, `cmpGt`, `shl`, `shuffle<…>`, …). `f32x8Of(x)`
fills all lanes, `f32x8Load(values, at)` reads them, and
`F32x8 { v: [...] }` names them. The methods call built-in ones named
`simd…` on lane arrays and on slices of `f32`, `i32` and `u32`; another
element type or count is `K2-TYPE-002`.

**Meaning.** Each lane is the scalar operation. Integers wrap. Floats are
strict IEEE, never fused, reordered or approximated, so a program gives the
same bits at O0, `--release` and `--max-perf`; as for scalars, a NaN lane
reads as the one canonical NaN (§26.15). `min(a, b)` is
`if a < b { a } else { b }` and `max(a, b)` is `if a > b { a } else { b }`:
with a NaN or two zeros the result is `b`. `-v` flips the sign bit. Shift
counts are taken modulo 32. `toI32` and `toF32` convert as `as` does.
`a.fma(b, c)` rounds once; without FMA hardware it calls the C library for
each lane, so `a * b + c`, which rounds twice, is the portable fast form.
`i32` and `u32` have no vector division: no CPU has one, and each lane
would need its own zero check.

**Masks.** A comparison gives `u32` lanes, all bits set where it holds and
none where it does not (with a NaN only "not equal" holds). `mask.select(a,
b)` takes lane `i` of `a` where lane `i` of the mask is not zero, else of
`b`; both are already computed and nothing branches. `mask.bitMask()` is a
`u32` with bit `i` for lane `i`.

**Across lanes.** `sum` adds in a fixed order that halves the vector:
`((0 + 4) + (2 + 6)) + ((1 + 5) + (3 + 7))` for eight lanes,
`(0 + 2) + (1 + 3)` for four. `dot` is `sum(a * b)`. Shuffles take their
lanes as const arguments (§26.23).

**Slices.** `f32x8Load(values, at)` and `lanes.store(edit out, at)` move
eight elements from `values[at]` on, at any address. One check covers them
all and traps as an index outside does, also when `at + 8` would wrap. The
`Aligned` forms trap too when the address is not a multiple of 32 (16 for
four lanes) and use aligned instructions.

Options considered for the representation were a separate vector type with
its own alignment (a second array type, and different struct layouts),
arrays packed into vectors around each operation (left to the optimizer to
undo), and one array type that is a vector in registers. The last was
chosen: values stay in vector registers through locals, calls and loops,
and no layout changes. `KON_SIMD_SCALAR=1` computes one lane at a time as a
test control.

**Element by element.** Owner decision 2026-12-20: functions, not
`.+ .- .* ./` operators. `add`, `sub`, `mul`, `div` (`f32` only), `min`,
`max`, `mulAdd(a, b, c, out)`, `scale(a, k, out)` and `addScalar(a, k, out)`
take `f32` or `i32` inputs as `view` lists or slices and write an `edit`
list (an `EditSlice` value for slices) of the same length; any other length
stops the program in `listsHaveDifferentLengths`. They run eight lanes at a
time, one step of four, then the last elements one by one, allocate
nothing (`@noalloc`), and give the bits of the plain scalar loop at every
optimization level: `mulAdd` rounds after the product and after the sum.
`sum(a)` and `dot(a, b)` keep eight running lanes over the whole blocks of
eight, add them as a lane `sum` does, then a block of four as
`(0 + 2) + (1 + 3)`, then the rest one at a time; for `f32` that is not
the order of a single running total, so the result can differ from such a
loop in the last bits. The output cannot also be an input (`K2-BORROW-001`).
A slice made in the call, as in `add(xs.slice(0, n), ...)`, has its
element type when an overload is chosen, so it picks the `f32` or `i32`
form (`v2/compiler/tests/overloads.js`).

Measured on 2026-12-20 (`benchmarks/v3/simd_each/`, x86-64, `--release`,
medians of paired rounds; C built with `clang -O2`, no fast-math): over
lists of 4096 elements the library is 3.0x faster than the plain Kon loop
for `add` (`f32` and `i32`) and 3.3x for `mulAdd`: the plain loop, with a
bounds check per element, is slower even than unvectorized C, so LLVM does
not vectorize it. The library is 2.0-2.3x faster than C with
the vectorizer off, but C that clang vectorizes itself is still faster:
it takes 0.80-0.82 of the library's time. For 262144 elements, where memory
bounds the loop, those are 2.0-2.2x, 1.6-1.8x and 0.84-0.88 (quartiles
wider, as the machine was busy). `sum` and
`dot` are 6.8-8.4x faster than a single running total in Kon or C at 4096
elements and 4.3-6.5x at 262144: strict IEEE forbids clang to reorder that
total, so neither C build vectorizes it. `--max-perf` gives the same
picture. Tests: `v2/lib/simd_each_test.js`.

Copy structs, enums and arrays of at least 32 bytes that only pass from one
place to another are moved as one block, and methods, like functions,
return such values through the caller's memory. Tests:
`v2/compiler/tests/simd8.js`, `portable_simd.js`; measurement:
`benchmarks/v3/simd8/`.

### 26.25 The language server

`kon lsp` answers from a checked program that it keeps between edits (design). Keeping it changes when an answer comes, never what it is: after every edit the diagnostics are those a new server would give for the same texts.

**Synchronization.** `textDocument/didChange` takes ranges or whole texts. `textDocument/didSave` and `workspace/didChangeWatchedFiles` read modules that are not open from disk again. `initializationOptions.strictTaint` turns on `K2-TAINT-001`, as `kon check --strict-taint` does.

**Inlay hints.** Where the source leaves a word out, the page shows it:

| Place | Hint |
| --- | --- |
| `let x = ...`, `for v in ...` without a type | `: T`, in generic bodies with the parameters as written: `: [T; N + 1]` |
| `f(x)` where the parameter is a loan and the argument a place | `view ` or `edit ` |
| `xs.add(1)`, `o.unwrap()` | `edit ` or `take ` before the receiver. A `view self` call shows nothing |
| `return x` where an owned local leaves the function | `take ` |
| A call of a function with [contexts](#2611-context-parameters) given by the caller's own | ` with w` before the closing parenthesis |

**Completion.** Each overload is an item of its own, with its signature in `labelDetails`. A value of type `view dyn I`, `edit dyn I` or `Box<dyn I>` offers the methods of `I`. After `dyn` only interfaces and modules are offered.

**Quick fixes.** A fix is offered only when the syntax tree, the message and the type of the value determine it:

| Diagnostic | Fix |
| --- | --- |
| `K2-OWN-001` | Clone the value where it was moved |
| `K2-OWN-002` | Write `take` |
| `K2-BORROW-001`, `K2-BORROW-004` | Copy or clone the value instead of lending it |
| `K2-BORROW-002` | Make the variable `var`, or the parameter `edit` |
| `K2-BORROW-003` | Add the parameter to the result's `from` |
| `K2-CALL-001` | Write `edit` or `view` |
| `K2-TYPE-002` | Convert a number with `as`, make a `String`, wrap in `some`, correct a misspelled name, or add a missing import of `std` or of a module in the same folder |
| `K2-MATCH-001` | Add a `_` arm |
| `K2-TAINT-001` | Pass the value through a `@sanitize` function of the module, or add one. The added one traps until its check is written, so the fix never turns the finding off silently |

### 26.26 `@boundary` and `kon replay`

`@boundary` marks a function or an extern whose result comes from outside the program. In a `--trace-failure` build its results are recorded. `kon replay` runs a failed program again from the recording: a boundary returns what was recorded without being called, so every tick ends in the same state, bit for bit, and the replay can stop at any tick or event and show the state and the locals of every function. See time-travel replay.

- The result is unit or plain data: numbers, bools, fixed arrays and Copy structs of those. An extern returns a number, a bool or nothing. Parameters are Copy values or `view` loans. Anything else is `K2-ATTR-001` at the attribute.
- A generic function cannot be a boundary.
- The clock, network and input externs of `std`, `v2/gfx` and `v2/engine` are boundaries without the attribute.
- In any other build the attribute changes nothing, not even the bytes of the program.
- The effects the checker sees are those of the body. A clock read through a boundary is still not allowed in a `@deterministic` function; read it outside `step` and pass it in.

```kon
@boundary
func readKey(keys: view List<u8>, tick: u64): u8 {
    if tick >= keys.length { return 46 }
    return keys[tick]
}
```

### 26.27 `kon graph`

`kon graph index|query|slice|callers|find|docs` answers questions about a source tree from an index in `ROOT/.kon/`, in at most `--budget` bytes. `kon graph find --type "(view List<T>, T): bool"` finds functions by their types, in the tree and the standard library. `kon mcp` has the same as `kon_graph_find`, `kon_graph_find_type`, `kon_graph_callers`, `kon_graph_slice` and `kon_graph_docs`. It is a tool, not part of the language: the index is made by the parser without types, and the compiler never reads it. See [the guide](guide/KON_GRAPH.md).

### 26.28 `kon anything`

`kon anything analyze|record|bridge|diff|gate|reach|verify|batch|prove`, also `kon port`, compares a Kon port with the program or functions it replaces, and accepts it only when every compared call gives the same bits at O0 and with `--release`. `std/port_wire.kon` has the words in which both sides answer. `kon mcp` has the same as `kon_anything_*`. It is a tool for Windows, not part of the language. See [the guide](guide/KON_ANYTHING.md).

### 26.29 `--target wasm32 --web`

`kon build --target wasm32 --web ENTRY.kon -o DIR` makes `index.html`, `app.js` and `app.wasm`, and `kon play --web` serves them on loopback and builds again on a save. The entry is a module with `pub func init(): T` and `pub func step(state: edit T, dt: f64)`, called with `dt` of 1/60 s, with an optional `pub func render(state: view T)`; or a program with `main`. `std/web.kon` is the browser. No clang is needed (§26.220). The language is that of `wasm32-freestanding`, with `print`, allocation and text, and no WASI sysroot. See [the guide](guide/WEB.md).

### 26.30 `kon sandbox`

`kon sandbox run PROGRAM` runs a `.kon` or `.wasm` program in an interpreter with limits on time, steps, memory and output, inside a Windows AppContainer, and an `.exe` (or `--native`) in the container alone. It answers with `status`, `exitCode`, `stdout`, `stderr`, `durationMs`, `memPeakBytes`, `fuelUsed`, `truncated` and `files`. `std/sandbox.kon` is what an interpreted program has besides `print`. `kon mcp` has it as `kon_sandbox_eval`. See [the guide](guide/SANDBOX.md), which also says what it does not promise. A source may use the attributes that only say something of the program, `@wraps` among them; one that reaches the assembler, the linker or a file is refused.

### 26.31 The widget tree and input replays

A game that calls `publish` of `std/play_ui.kon` after `end` of `std/ui_widgets.kon` shows its widgets to `kon mcp`: `kon_ui_tree`, `kon_ui_act` and `kon_ui_assert_layout`, and `kon play --ui-check`. A widget's id is `widgetId(window, label)` and does not change between frames or builds. `kon_replay_save` and `kon play --record` write a run's inputs with sums of its state and widgets (`KIN1`, in `std/replay.kon`); `kon_replay_verify` and `kon play --verify` play them in a new process and compare. They are apart from the traces of `kon replay` (§26.26). See [the guide](guide/UI_REPLAY.md).

### 26.32 `opaque struct`

Added 2026-12-16 at a decision, to close finding E of the attack rehearsal: a library type holding a handle that it passes to C must not be forged by safe code elsewhere.

`opaque struct Name { ... }`, also `pub opaque struct`, declares a struct whose fields exist only for the file that declares it. In any other file, naming one of its fields is the error for an unknown field (`K2-TYPE-002`, with a note that the field belongs to an opaque struct): reading, writing, borrowing, a struct literal and a pattern alike. Inside an `unsafe` block another file may use them: a library spread over several files does so, and a program without `unsafe` cannot. The type itself, its `pub` methods and its values stay usable everywhere, so other modules make one only through a function of its own file. A generic function of the declaring file keeps its access when instantiated elsewhere. `opaque` is a word only before `struct`; elsewhere it stays a name. An `opaque` enum is not offered: its variants are its interface.

The standard library uses it for the types that hold a handle passed to C: `Reactor` and `Socket` (`async/reactor.kon`), the reactor a `Context` is bound to (`ReactorLink` in `std/future.kon`, set by the reactor), `Stream` and `Listener` (`tls`), and, since 2026-12-20 (second attack, finding K), `TcpStream`, `TcpListener`, `UdpSocket` and `Server` in `std/net.kon`. Their `close` forgets the socket number, so a second `close` cannot reach a socket opened later in the same slot. Tests: `v2/compiler/tests/language_cases.kon` (feature `opaque-structs`), `v2/compiler/tests/attack_second.js`.

### 26.33 Array constants

Added 2026-12-17 for queued spec 1, phase 3 (lookup tables made while compiling). Before, a constant was a scalar (§6.3) or an embedded file (`embedBytes`).

`const NAME: [T; N] = expression`, with `T` an integer type of 8, 16, 32 or 64 bits, `f32`, `f64`, `bool` or a struct of such (§26.149), is evaluated while compiling and stored as read-only data in the program, like `embedBytes("file")`, which gives a file's bytes. The expression is an array literal of constant expressions (`[1, 2, 3, 4]`), or anything a `const func` may compute, such as a call that fills a table in a loop. `T` may be an array of such elements too, which makes a table with rows (§26.137). A wrong element count, an element out of its type's range, a float or struct element, more than 65,536 elements, or a failed or over-budget evaluation is an error at the constant. All array constants and embedded files of a program together hold at most 1 MiB. `pub` constants are imported as other constants are.

`TABLE[i]` reads one element, with the usual bounds check (an integer index of any width is converted to `u64`); `let t = TABLE` copies the whole array. `TABLE.length` is the count, itself a constant, and `for x in TABLE` and `for i, x in TABLE` go through it. All of that also for `file.TABLE`, a `pub` table of an imported file. A constant is not a place: `TABLE[i] = x` is an error. The same holds for `embedBytes` constants. A `const func` may read an array constant written as a literal; one made by a call is evaluated after the `const func` bodies, so a `const func` cannot read it. Tests: `v2/compiler/tests/array_constants.js`.

### 26.34 Text in `const func`, and `@check`

Added 2026-12-17 for queued spec 1, phase 3 (checks of schemas, formats and queries while compiling).

A `const func` may take and use `str`: a text literal is read-only data, so `s.byteLength` and `s.byte(i)` are evaluated while compiling, and an index past the end is an error at the constant that asked for it. The same function can be called at run time.

`@check("message")` before `const NAME: bool = expression` evaluates the constant while compiling; when it is `false`, compiling stops with `K2-COMPTIME-001: message` at the constant. On a constant of another type it is `K2-COMPTIME-001` too. So a query, a format string or a schema written as text can be checked by a `const func` before the program exists:

```kon
const func params(q: str): u64 { ... counts the `?` ... }
@check("the user query takes exactly two parameters")
const QUERY_OK: bool = params("SELECT name FROM users WHERE id = ? AND age > ?") == 2
```

Tests: `v2/compiler/tests/comptime_checks.js`.

### 26.35 `parallelFor`

`parallelFor(edit items, workers, body)` calls `body` once for every element of a `List<T>`, on the calling thread and up to `workers` - 1 others, and returns when all are done. `body` is a named `func(edit T)`; a function value is `K2-TYPE-002`. Each call holds one element, so no two workers hold the same one.

A fourth argument gives every call the same value to read (2026-12-20): `parallelFor(edit items, workers, body, view shared)`, with `body` a `func(edit T, view S)`.

```kon
func advance(b: edit Body, w: view World) { b.pos = b.pos.add(w.wind.scale(w.dt)) }

parallelFor(edit bodies, 8, advance, view world)
```

- `body` may take its element's index as a `u64` right after the element (2026-12-22): `func(edit T, u64)`, `func(edit T, u64, view S)`.
- `S` may be a struct that holds views of `Send` values, by itself or in struct fields (2026-12-22): every worker only reads them, and the call ends before their borrows do. An `edit`, a raw pointer or a function in it is `K2-IFACE-001`. This is for the shared value alone: elements, channels and tasks take no borrowed value.
- `shared` is only ever a `view`. It is borrowed for the whole call, so sharing `items` itself is `K2-BORROW-001`. A `str` or `dyn` view is `K2-TYPE-002`: share what holds it.
- `T` and `S` must be `Send`, and `body` follows the rules for workers (§26.6): no I/O, no raw memory, no C function. `sqrt` and `sqrtf`, declared `extern "C"` with one `f64` or `f32`, are allowed on any worker, also in an `unsafe` block that holds nothing else unsafe: the compiler emits the processor's instruction for them. The library's `Map`, `Set`, sorting, `std/bytes` and SHA-256 are admitted too: their raw memory is that of the lists they are given.
- Elements are handed out in short runs, as workers become free, so a few costly elements do not hold the others up. The order in which elements are done is not defined; the results are the same for any number of workers as long as `body` changes its own element alone, which the rules ensure unless `shared` holds atomics or locks.
- `parallelRows(rows, size, workers, body)` is the same over an `EditSlice<T>` in rows of `size` elements (2026-12-22): `body` is a `func(EditSlice<T>, u64)`, with `view shared` a `func(EditSlice<T>, u64, view S)`, and gets one row and its number. The last row has what is left; a `size` of 0 counts as 1. No two calls hold the same element, whatever `size` is.
- `body` may call `parallelFor`. It cannot block: the caller does every element that no one else has taken.
- `body` may stand in a generic function and call plain functions and what a bound of the type parameter gives, as `a.join(b)` (2026-12-24). Each instance is checked with its own methods, so an instance whose `join` prints is `K2-IFACE-001`; the elements and the shared value need `where T: Send`.
- `workers` above 64 counts as 64, and 0 or 1 runs everything on the caller. On Windows the other threads belong to the process's thread pool and are kept between calls; elsewhere each call starts its own.

Tests: `v2/compiler/tests/language_cases.kon`, `v2/runtime/scoped_thread_test.c`. Times: `benchmarks/v3/runtime/parallel_bench.kon`.

### 26.36 Storage a program owns, and library objects

Added 2026-12-20 for roadmap item 15 (the runtime in Kon, PURE_KON_RUNTIME). Kon has no changing value at module scope; code that keeps state behind a C interface, as a memory allocator does, gets a block of memory instead and reaches it by address in `unsafe` code.

```kon
@static_bytes(64)
extern "C" func counters(): *u64

func bump(): u64 {
    unsafe {
        let p = counters()
        *p = *p + 1
        return *p
    }
}
```

- `@static_bytes(n)` on an `extern "C" func` with no parameter and a raw pointer result gives `n` zeroed bytes, 1 to 67,108,864, aligned to 16, that live as long as the program; every call returns their address and names no C symbol. `@thread_bytes(n)` gives each thread its own `n` bytes, zeroed when the thread starts. Each declaration has its own block, also when two modules use the same name (the declarations must agree in their types, else `K2-FFI-001`); the same holds for a name that a `@call_pointer` declaration uses. A parameter or another result is `K2-ATTR-001`, and so is either attribute on a Kon function. The call needs `unsafe`, as any foreign call does, and so does every read and write through the pointer: the program is responsible for what it stores and for sharing it between threads.
- `kon build FILE.kon --kon-opt --shared -o NAME.o` (or `.obj`) makes a **library object**: the module's exported functions and what they use, made by Kon's own backend and optimizer, for Kon's linker to put in another program (`--link NAME.o`). A module that needs clang for any part is an error, `K2-OPT`. A module that exports `kon_v2_alloc`, `kon_v2_realloc` or `kon_v2_free` defines the allocator other modules call.

- `--link NAME.def` links a DLL from the functions a **module-definition file** lists. Kon reads the file; the DLL need not be there during the build. It has `LIBRARY name.dll`, `EXPORTS`, then for each function `name[=inside] [@number [NONAME]] [DATA] [CONSTANT] [PRIVATE] [==name in the DLL]`; `;` starts a comment, and a name in quotes is never one of these words. `NONAME` is imported by its number, `DATA` only as `__imp_name`, the plain name of a `CONSTANT` is the pointer to it, `PRIVATE` is not imported. `HEAPSIZE`, `STACKSIZE`, `VERSION` and `BASE` say nothing here. Everything else is `K2-LINK` with its line, and so is a DLL named with its folder.
- `kon_atomic_add64(address, value)` and `kon_atomic_swap64(address, value)` (`std/hw.kon`) are hardware operations like `kon_volatile_*`: one sequentially consistent addition (wrapping) or exchange of the 8 aligned bytes at `address`, giving what was there.

Tests: `v2/compiler/tests/pure_runtime.js`.

### 26.37 `distinct type`

`distinct type WorldMeters = f32` makes a type of its own with the layout, operators and literals of `f32`. It costs nothing at run time; what it adds is that the checker refuses to mix it with `f32` or with another distinct type of the same shape (`distinct type ScreenPixels = f32`).

- The named type must be an integer or a float. Anything else is an error. A plain `type` alias still names the same type.
- A literal takes the distinct type where one is expected: `let a: WorldMeters = 2.5`. Arithmetic and comparison need both sides of that type.
- `as` converts, in both directions: `raw as WorldMeters`, `a as f32`, `a as ScreenPixels`.
- `pub distinct type` is allowed and is imported like any alias (`lib.Meters`). The type is made when it is first named.
- A mixing error names the types as declared: "expected `f32`, found `WorldMeters`".

Tests: `v2/compiler/tests/distinct.js`.

### 26.38 Struct invariants, `old(...)`, and range types

Added 2026-12-21 for queued spec 8, phase 2 (Eiffel contracts and Ada range types). It builds on the J3 contracts `@requires(cond)` and `@ensures(result => cond)` (TRACK_J_FEATURE_FREEZE, J3), whose predicates follow the rules of a `const func` and whose checks stay in every build. Design notes and the plan for the optimizer: CONTRACTS_AND_RANGES.

```kon
@invariant(self.low <= self.high)
struct Span {
    low: i64
    high: i64

    @requires(by >= 0)
    @ensures(self.high == old(self.high) + by)
    func widen(edit self, by: i64) { self.high = self.high + by }
}

distinct type Slot<const N: u64> = u64 in 0..N
func pick<const N: u64>(items: view [i32; N], at: Slot<N>): i32 { return items[at] }

let s: Slot<4> = 3            // checked while compiling
let t = (n % 4) as Slot<4>    // proved while compiling: no check
let u = n as Slot<4>          // checked here when the program runs
```

**`@invariant(cond)`** goes before a `struct`, one or more times. `cond` is a `bool` over `self` with the rules of a `@requires` predicate (an impure call is `K2-CONST-001`, a value that is not `bool` is `K2-TYPE-002`).

- It is checked when a method of the struct with an `edit self` receiver starts, after its `@requires`, and when it ends: at every exit, after the method's own `defer` and `errdefer` blocks have run, including a `try` that returns early (third attack, 2026-12-21). Its `@ensures` are checked after those blocks too, and before the invariant. Methods with `view self`, `take self` or no receiver are not checked, and neither is a struct literal: build values with a function that makes the invariant true. Fields stay writable from outside; only the struct's own `edit` methods check.
- An `edit` method that calls another `edit` method of the same value checks at both, so the invariant must hold between the two calls.
- A failure traps like a failed `@requires`: `assertion failed` at the `@invariant` line, with Kon frames.
- Every build checks, `--release` and `--max-perf` included, as for `@requires` and `@ensures` (decision of 2026-12-22, after attack round 4 found that release builds, which once left the checks out, disagreed with the other three, finding 09).
- Generic structs check every instance. `@invariant` before anything other than a `struct` is `K2-CONTRACT-001`.

**`old(expr)`** may appear only inside an `@ensures` predicate. `expr` is read once when the function starts, after the `@requires` and invariant checks, and the predicate sees that value at every return. Its value must be Copy (an integer, float, `bool`, distinct or range type, or a Copy struct) and not a borrow or a raw pointer: anything else is `K2-CONTRACT-002`. `old` in `@requires` or `@invariant`, or inside another `old`, is `K2-CONTRACT-001`. Inside a contract, `old(...)` always means this, even when the program has a function named `old`; elsewhere `old` is an ordinary name.

`@ensures` may now leave out the bound name: `@ensures(self.count == old(self.count) + 1)`. This form is allowed on any function, including one that returns nothing, and is checked at every `return` and at the end of the body. Since a decision of 2026-12-21, the check runs after the function's `defer` and `errdefer` blocks, so it sees what they changed. A named result (`r => ...`) is the value returned, bound before those blocks run. A `try` that returns an error early still skips `@ensures`, as J3 decided. One limit: when the result is not Copy and the function has `defer` blocks, a named `@ensures` is still checked at the `return`, before them, because no copy of the value can be kept for the later check. The bound form still needs a result (`K2-TYPE-002`). Like other `@ensures` checks, `old` values are kept in every build: one copy each when the function starts.

**Range types.** `distinct type Name = I in low..high` is a new type: the integer type `I` with values in `low <= v < high`. The word `distinct` is required, because a plain `type` only gives an existing type another name (§2.4); without it the declaration is `K2-RANGE-002`.

- A range type is a distinct type (§26.37): it has the layout of `I` and is never mixed with `I` or with another type. Two declarations with the same bounds are two types. `Slot<4>` and `Slot<4>` are one type, `Slot<4>` and `Slot<8>` are two. Like a distinct type, it is made, and its declaration checked, where it is first named.
- `low` and `high` are constant expressions (literals, module constants, `const func` calls) or a const parameter of the alias itself (§26.23). Both must fit `I` and `low` must be below `high`; otherwise, or when `I` is not an integer type, it is `K2-RANGE-002`. For a `u64` range, a bound above `i64`'s largest value is read as a `u64` (`u64 in 0..18446744073709551615`; attack round 4, finding 10).
- **Making a value.** An integer literal where the range type is expected is checked while compiling; one outside the range is `K2-RANGE-001`. `x as Name` converts from any integer or distinct integer type. When the compiler can prove that `x` is in range, the conversion costs nothing. It can prove this when `x` is a constant, a value of a range type whose range lies inside, `x % k` or `x & k` with a constant `k` and `x` not negative, or a conversion of one of these. A constant outside the range is `K2-RANGE-001`. Otherwise the conversion checks the value when the program runs, and a value outside the range traps as `assertion failed` at the `as`, in every build.
- **Using a value.** An operator reads a range value as `I`: `i + 1`, `i * 4`, `-i` and `i < 16` are of type `I` (or `bool`), so arithmetic can never make a value outside the range. Storing such a result back needs `as`. Everywhere else the distinct rules hold: `i as u64` converts out and costs nothing, and indexing takes a range value like any integer.
- `kon ai-prove` treats the run-time check of a conversion as one of the checks it proves never trap.

**Diagnostics:** `K2-CONTRACT-001` (misplaced `@invariant` or `old`), `K2-CONTRACT-002` (`old` of a value that is not Copy), `K2-RANGE-001` (a constant outside the range), `K2-RANGE-002` (a bad range declaration).

**With `kon ai-prove`.** The invariant check when a method starts is one more `@requires`: it is assumed. Every check at a return, `@ensures` and invariant alike, is an `ensures` obligation. The frontend marks which is which (a `contract` label for a check when the function starts, `postcondition` for one at a return); attack round 4 (2026-12-22, finding 04) showed that telling them apart by whether a return followed the check assumed a false `@ensures` before a branching `defer` and refuted a true `@requires` before a bare `return`. An `old` value is a plain value kept from the function's start, so z3 sees it as such. A range conversion the compiler could not prove is a check too, so z3 may still prove that it never traps (`if n > 3 { return 3 }` before `n as Slot`).

**Known limits.** The declared range of a value does not reach the optimizer yet (what a branch or a conversion in the same function says of it does, §26.54): indexing with a range value keeps its bounds check, and loops are not narrowed by it (CONTRACTS_AND_RANGES says how they will hook in). A bound may be a const parameter alone, not an expression over one (`0..N + 1` is `K2-RANGE-002`). A call does not infer a const parameter from a range type: write `wrap<4>(n)`, or let another argument fix it (`items: view [i32; N]`). A `try` that returns an error early skips the `@ensures` checks, as it does for J3; invariants are checked there too. Bytes read into a range type by `fromBytes` or raw memory are not checked. A `const func` cannot convert to a range type unless the conversion is proved.

Tests: `v2/compiler/tests/contracts_ranges.js`.

### 26.39 `region`: scoped arenas

Added 2026-12-21 for spec 8 phase 3 (QUEUED_SPECS), after Cyclone's regions. A region gives a program a graph, a tree, a syntax tree or a widget tree without one allocation per node and without a collector. Nodes point at each other with handles, cycles included. The whole region is freed at once when its block ends. The checker proves that no handle outlives its region, so ordinary functions need no lifetime annotations.

```kon
import "std/region.kon" as region

struct Node {
    value: u64
    next: Option<region.Handle<Node>>
}

func link(r: edit region.Region<Node>, from_node: region.Handle<Node>, to: region.Handle<Node>) {
    r[from_node].next = some(to)
}

func main(): i32 {
    region r: Node {
        let a = r.add(Node { value: 1, next: none })
        let b = r.add(Node { value: 2, next: some(a) })
        link(edit r, a, b)          // a and b now point at each other
        print(r[r[a].next.unwrap()].value)
    }                               // every node is freed here, in one step
    return 0
}
```

**The statement.** `region NAME: T { ... }` opens a block with a new variable `NAME` of type `Region<T>` from `std/region.kon`, which the file imports under any alias (it needs it anyway to write `region.Handle<T>` in a node's fields); without that import the statement is `K2-REGION-001`. `region` is a word only at the start of a statement followed by a name and `:`; elsewhere it stays a name.

**The library.** `Region<T>` and `Handle<T>` are `opaque` (§26.32), so a program cannot forge either without `unsafe`. It is the file of the toolchain (or of its packed library), or one that says the same byte for byte; a program's own file named `std/region.kon` is an ordinary file, and no region opens with it. `transaction` (§26.81) looks for `std/atomic_tx.kon` in the same way.

- `r.add(value)` moves `value` into the region and gives a `Handle<T>`. A handle is 8 bytes and Copy: an index and the number of its region.
- `r[h]` is the place of that value (a keyed place, §26.12): it can be read, written, viewed and edited like `list[i]`. Borrows of `r[h]` follow the ordinary rules, so a view of a node ends before the next `add`.
- `r.count()` and `r.reserve(n)`. Values are never removed one at a time, so a handle stays good for the whole region.
- At the end of the block the region frees its storage in one step. Values that own memory, such as a `String` field, are dropped first; a region of plain values costs O(1) to free, whatever its size.
- Every region gets a number that no other region in the process has had, and `r[h]` checks it: a handle of another region stops the program with "handle of another region". This check is a second line: the rules below already refuse every program in which a handle can outlive its region.

**What the checker enforces** (`K2-REGION-001`). Each `region` statement in a function has its own brand. A value carries the brands of what it is made from: the region variable carries its own brand; `r.add(...)`, and any call, carries the brands of all its arguments and its receiver; a struct, enum, list, tuple or closure carries the brands of its fields, elements and captures; a variable carries the brands of everything ever stored into it. A value whose type cannot hold a handle (numbers, `bool`, text, and structs, enums and lists made only of those) carries none, so counts and other plain results may go anywhere. Then:

1. **No store outward.** A value with the brand of `r` may be stored only into a variable declared inside `r`'s block. Storing it into a variable declared before the block, into a parameter, or into anything such a variable owns, is refused. This covers `let` and `=`, fields and elements, `list.add`, `map.insert` and every other call: a call that gets a value with the brand of `r` may store it into any of its `edit` arguments, so each `edit` argument (and an `edit self` receiver) must be declared inside `r`. A closure that captures a variable by `edit` counts as such a call. Nested regions follow from this: an inner region may hold handles of an outer one, not the reverse.
2. **No return.** A `return` of a value with any brand is refused: every region of the function has ended when it returns.
3. **No other thread.** `Region<T>` and `Handle<T>` are not `Send`, nor is anything holding one, so `parallelFor`, `TaskScope`, threads, channels and locks refuse them by the existing rules. A value with a brand passed to any of them is also `K2-REGION-001`.
4. **The region stays put.** The region variable cannot be moved (`take r`) or assigned (`r = ...`). It may be lent: `view r`, `edit r`.
5. **Functions need no annotations.** Inside a function, parameters and what comes from them carry no brand: the caller is checked instead, by rule 1 at the call. A function may store a handle parameter into an `edit` region parameter (`link` above) and return a handle made from its parameters, with no `from`. A borrow such as `view r[h]` still needs `from` as in §4.
6. A `region` statement inside an `async` function or a `@generator` is refused for now.

Handles are indices, not borrows, so a node may hold a handle to itself or to the node that holds it, and the region may grow while handles exist. A view or edit of a node is a borrow of the region and follows §4, including the rule that no value holds a borrow of its own storage.

Known limits: rule 1 is per variable and ignores order, so storing a handle into an outer variable is refused even if that variable is never read again; and a call that gets a handle and an `edit` argument from outside the region is refused even when the callee only reads the handle. Pass the outer value by `view` instead.

Tests: `v2/compiler/tests/regions.js` (escape suite `v2/ownership/tests/regions/`). Times (`benchmarks/v3/runtime/region_bench.kon`, release, 2026-12-21): building, walking and freeing a tree of 1,048,575 nodes takes 15 ms in a region against 38 ms with one `Box` per node, and an AST of 799,999 nodes 10 ms against 26 ms; a cyclic graph walk is bound by cache misses and costs about the same.

### 26.40 Struct metadata while compiling, and struct constants

Added 2026-12-21 for queued spec 1, phase 3 (reflection metadata). A `const func` reads a struct's declaration through the `fieldsOf` loop of §26.20 and I11, so serializers, inspectors and schema checks are written as ordinary Kon and cost nothing at run time. There is no new macro language and no run-time type information.

**Field metadata.** In a `for field in fieldsOf<S>()` loop, in any function, `const func` included, the loop variable has, besides `name`, `ordinal`, `get`, `set` and `is<U>()`:

| Member | Value |
| --- | --- |
| `field.typeName` | the field's type as declared, without spaces, as a `str` literal: `"Vec2"`, `"List<u8>"` |
| `field.size`, `field.align` | the field's size and alignment in bytes, a `u64` constant |
| `field.offset` | the field's byte offset in `S`, a `u64` constant, where the backend stores it (`@packed` and `@align(N)` included) |
| `field.has("word")` | whether the field has the attribute `@word`, a `bool` constant; an `if` decided by it keeps only the branch taken, as for `is<U>()` |
| `field.attr("word")` | the first argument of the field's `@word(...)`: a text literal stays text, an integer is a `u64` |

The three layout values are also intrinsics, for field number `k` (in declaration order, private fields counted) of a struct `S`: `offsetOf<S>(k)`, `fieldSizeOf<S>(k)` and `fieldAlignOf<S>(k)`, with `k` an integer literal. They are constants anywhere a constant is, as `sizeOf<S>()` is. `sizeOf` and `alignOf` count `@packed` and `@align(N)` too.

**Field attributes.** Lines `@word` or `@word(literal, ...)` before a struct field are metadata of that field, for the program to read with `has` and `attr`. They change nothing else: not the layout, not the checks. Their arguments are text or integer literals; an expression form (`@requires(...)`, `@tweak(...)`) on a field is `K2-COMPTIME-003`.

```kon
struct Hero derive(Copy) {
    @key("hp")
    health: i32
    @skip
    animTime: f32
    pos: Vec2
}

const func savedBytes(): u64 {
    var n: u64 = 0
    for field in fieldsOf<Hero>() {
        if !field.has("skip") { n = n + field.size }
    }
    return n
}
@check("a saved hero fits in 16 bytes")
const SAVE_FITS: bool = savedBytes() <= 16
```

**Struct constants.** `const NAME: S = expression` with `S` a non-generic Copy struct whose fields are integers of 8 to 64 bits, `f32`, `f64`, bools, or such structs is evaluated while compiling, from a struct literal or a `const func` call. Every use is the struct literal of the folded values, so it costs what writing that literal costs: `NAME`, `NAME.field`, `NAME.inner.field`, `lib.NAME` for a `pub` constant of another module, a method that reads it (`NAME.total()`), and other constants may read it (`const LIVES: u8 = RULES.lives`). It is not a place: `NAME.x = 1` is an error. A `const func` cannot read a struct constant (pass its fields), nor can an array constant or a type, which are evaluated before struct fields are known; a struct with a text or other field, and a constant that reads itself, are `K2-CONST-001`.

**Library use.** `std/save_bytes.kon` is a generator (§26.20): `struct Hero derive(Copy, SaveBytes)` gets `saveTo(view self, out: edit List<u8>)` and `loadFrom(edit self, bytes: view List<u8>, at: u64): Option<u64>`, which write and read every field without `@skip` little-endian with no padding, and the `const func`s `Hero.saveSize()` and `Hero.saveSchema()` (a hash of each saved field's name, type and size). The methods are unrolled for the struct's fields, so they are the code one would write by hand for it.

**Nested structs and refusals (queued spec 18).** For libraries that walk a struct's fields into nested structs, the loop variable also has `field.Type`, the field's type as declared, standing where a type or a type's path goes (`field.Type.leaves()`, `sizeOf<field.Type>()`), so a `const func` can call the same `const func` of a nested struct's type; `field.isStruct`, a `bool` constant that is true when the declared type names a non-generic struct of the program and that decides an `if` like `is<U>()`; and `field.reject("why")`, which stops compilation with `K2-COMPTIME-004` at the field it is kept for, naming the field and quoting `why`. Only the branch taken for a field is kept, so `if field.is<f32>() { ... } else if field.isStruct { ... } else { field.reject("...") }` refuses exactly the fields no branch accepts. `std/soa.kon`'s `derive(SoaRow)` uses all three.

**Diagnostics.** `K2-COMPTIME-002`: metadata the loop variable does not have (`field.sizee`, `field.length()`), or a layout intrinsic on a type that is not a struct or with a field number it does not have. `K2-COMPTIME-003`: `has` or `attr` with anything but a text literal, `attr` of an attribute the field does not have or that has no argument, or an expression attribute on a field. `K2-COMPTIME-004`: a kept `field.reject("why")` (with anything but a text literal it is `K2-COMPTIME-002`).

Tests: `v2/compiler/tests/reflection.js`. Times: `benchmarks/v3/comptime/save_bench.kon`.

**Library use: `Soa<T>` (queued spec 18).** `std/soa.kon` stores any struct of `bool`, integer and float fields (nested structs that derive it too are flattened) as one column per field: `struct Bullet implements soa.Row derive(Copy, SoaRow)`, then `soa.Soa<Bullet>.new()` with `push`, `pop`, `swapRemove`, `len`, `capacity`, `reserve`, `clear`, `get(i)` and `set(i, row)` copying a whole row, `row(i)` a borrowed row, `f32Column(c)` and `editF32Column(c)` (and so for each scalar type) a column as a slice, and `editColumns()` every column at once for loops over several. Column numbers are constants: `const X: u64 = Bullet.soaColumn("x")`, `"pos.x"` for a nested field. A generic type cannot unroll `fieldsOf<T>` (I11 unrolls only a concrete struct), so the per-row code is the generator's, reached through the interface `Row`; a column of the wrong type stops the program with its reason. Tests: `v2/compiler/tests/soa.js`; times: `benchmarks/v3/soa/soa_struct_bench.js`.

### 26.41 `derive(Flat)`: plain data as bytes (X1.5, 2026-12-22)

`struct Particle derive(Flat) { ... }` asks the compiler to prove the struct is its bytes: every field an integer or float of 8 to 64 bits, a fixed array of them, or a struct that derives `Flat` too (from any module), laid out with no padding byte (`@packed` counts). Then a value can be saved, sent or uploaded with one copy of its bytes, and any bytes of its size read back are a valid value. `derive(Flat)` implies `Copy`.

Anything else is `K2-FLAT-001` at the field, naming it and saying why: `String`, `List`, `Map`, `Set`, `Box`, views and edits (memory outside the value), raw pointers and function values (addresses), opaque structs such as region `Handle<T>` (handles), `bool` (two valid bytes of 256), range types (only the values in the range) and enums (a tag with few valid values), and padding before or after a field (with how many bytes). An enum, an opaque struct, a struct with type parameters, one without fields and one with an `@invariant` (bytes read back would skip its checks) cannot derive `Flat`.

`T: Flat` is a prelude bound like `Send`, met by the integers, the floats, fixed arrays of them and the structs that derive `Flat`, not by a range type; in a generic body it implies `Copy`. `std/flat.kon` uses it: `flat.bytes(view values)`, `flat.bytesOf(value)` and `flat.append(view values, take buffer)` make bytes with one `memmove`; `flat.load<T>(view bytes, at, count)` and `flat.loadOne<T>(view bytes, at)` read them back with one, or give none when fewer bytes remain or the type has none (`[u8; 0]`). `vk_compute.write_flat(view gpu, view buffer, view values)` uploads them to a GPU buffer in one copy. Bytes are in the machine's order (little-endian on x86-64).

Flat is the one place where a NaN's bits are copied as they are: a float field holding a NaN keeps the bits the build left, which may differ between builds (§26.15). Making the float fields canonical costs a pass over every value, measured at 1.3x to 1.5x the one copy even when vectorized, so the copy stays raw. For floats without NaNs the bytes equal what `derive(SaveBytes)` writes; for a NaN, `SaveBytes` writes the canonical NaN.

Tests: `v2/compiler/tests/flat.js`. Times: `benchmarks/v3/flat/flat_bench.kon`.

### 26.42 `@parallel_pure` (X1.6, 2026-12-22)

A function marked `@parallel_pure` whose body is one loop over the elements of the list it edits runs that loop on parallelFor's workers (§26.35):

```kon
@parallel_pure
func advance(bodies: edit List<Body>, world: view World) {
    for edit b in bodies { b.pos = b.pos.add(world.wind.scale(world.dt)) }
}
```

`for i in 0..items.length { ... items[i] ... }` is the same loop; there the body may also use `i` as a number, `items.length`, and other lists at any place (X1.7, 2026-12-22). So is a loop over a typed range (`std/index.kon`): `for k in move ix.every<S, N>() { ... points[k] ... }` with `points: edit ix.Table<S, N, T>`. The first parameter is the list or the table; after it come views and values, as many as needed (each iteration reads them). The compiler rewrites the loop body into an `@pure` element function and calls `parallelFor` with it, so the loop runs in parallel only when it is proved: `@pure` refuses I/O, clocks, processes, C calls, unsafe code, atomics and locks (`K2-EFFECT-001`), the worker rules refuse what no other thread may do (`K2-IFACE-001`, with the reason), and Kon has no global mutable state. `K2-PARALLEL-001` refuses, at the offending token, any other use of the list (`items[0]`, `items[i + 1]`, `items.add(...)`), anything else in the loop with the index's name (an inner `for i`, `let i`, `some(i)`), `break` and `return` in the loop, an `edit` parameter after the list, and any other shape (more than one statement, a generic, async or value-returning function). `continue` ends the iteration. Results are the serial loop's for any number of workers, since no iteration sees another's element; the order is not defined.

Tests: `v2/compiler/tests/parallel_pure.js`. Times: `benchmarks/v3/parallel_pure/pp_bench.kon` (`run_bench.ps1` records the machine's load).

### 26.43 Dead code and data left out of Konpiler images (X1.10, 2026-12-22)

`--fast-dev` and `--kon-opt` builds leave out every function and global that nothing the program can run reaches, with their texts and the trap reporter's descriptors. What the program shows outside is kept: `main`, `export func`, `@static_bytes` storage and other non-internal symbols, and everything any kept function or global names, so a function reached only as a value, through a `dyn` table or as `parallelFor`'s body stays. Hot-reload libraries, `--trace-failure` builds and the builds `kon ai-prove` and the `kon mcp` edit gate make keep everything (a proof may name a function nothing calls); an image build that uses saved proofs does not. `KON_DCE=0` turns it off; `KON_BUILD_TIMINGS=1` reports what was kept. **Struct fields.** A `--kon-opt` build of a whole program also leaves out the struct fields that no function in the image reads, with the stores to them. Only plain data goes (numbers, `bool`, `str`, and arrays, structs and enums of those), so no value is freed elsewhere, and a struct keeps at least one field. The expression stored is still evaluated and the way to the field still checked, with the same traps. A struct keeps every field when its layout can be seen: in the signature of an `extern` or `export` function, behind a raw pointer or a cast, with any attribute, in `sizeOf`, `alignOf`, `offsetOf`, `fieldsOf`, `savedSchema` or `derive(Flat)`, in a constant, and in or behind such a struct. Shared and hot-reload libraries, unit builds, freestanding targets, `--fast-dev`, `--debug-info`, `--race`, sanitizers, `--profile`, `--trace-failure` and programs with saved proofs keep all fields. `KON_DEAD_FIELDS=0` turns it off; `KON_BUILD_TIMINGS=1` names the fields that went. Guide.

Tests: `v2/compiler/tests/dce.js`, `v2/compiler/tests/dead_fields.js`.

### 26.44 `derive(Swizzle)`: vector swizzles as methods (X4.11, 2026-12-22)

A vector struct that derives `Swizzle` gets a method for every two and every three of its field letters, in any order and with repeats: `v.xz()`, `v.zyx()`, `v.xxx()`. Each returns a new vector by value.

```kon
struct Vec2 derive(Copy, Swizzle) {
    x: f32
    y: f32
}
struct Vec3 derive(Copy, Swizzle) {
    x: f32
    y: f32
    z: f32
}
let ground = position.xz()        // Vec2 { x: position.x, y: position.z }
let reversed = position.zyx()     // Vec3
```

A vector struct has two to four fields of one type, each named by one letter, and no type parameters. The result of a two-letter method is the struct of the same file that derives `Swizzle`, has two fields of that type and starts with the same letters; three-letter methods look for one with three. So `x`, `y`, `z`, `w` and `u`, `v` families can live in one file. A length with no such struct gets no methods; when neither length has one, when two structs fit, or when the struct is not a vector, the derive is `K2-IFACE-001` with the reason. A method the struct already declares under a swizzle's name is `K2-ALIAS-002` at the derive entry. A method is `pub` when both structs are.

There are no four-letter methods: 256 more on a four-field vector would cost every importing program about 10 ms of checking, for reorderings the constructor writes as clearly. The field form `v.xy`, for reading and writing, is §26.88; on fixed arrays `[T; 2..4]` it exists since I4. Methods a program does not call add nothing to a `--fast-dev` or `--kon-opt` image (§26.43).

Tests: `v2/compiler/tests/swizzle_derive.js`.

### 26.45 Thread tags and callback effects (X3.1 and X3.2, 2026-12-22)

`@render_thread`, `@no_blocking` and `@audio_thread` on a function or method refuse everything it can reach that may keep its thread waiting (`K2-EFFECT-001`, with the call chain): files, network, processes, `print`, sleeping, locks, blocking channel operations, joins, and foreign code that makes no promise. `@render_thread` allows `parallelFor`, whose workers are checked too; `@no_blocking` does not; `@audio_thread` also refuses heap allocation and the channel and task operations that take a short lock. On an `extern "C"` function `@no_blocking` is the author's promise that it returns at once; the other two do not apply there. The check follows direct calls, methods, generic instances, `dyn` (every method of that name), function values and closures (every function the program takes as a value with a type that fits), and functions handed to foreign code, through every package.

A function that calls its own parameter has, at each call, the effects of the function handed to it there. This needs no syntax and holds for `@noalloc`, `@pure` and `@deterministic` too, through several parameters, closures, `let` bindings and other such functions. A contract on the function with the parameter is checked against the worst it could be handed.

Guide: THREAD_TAGS. Tests: `v2/compiler/tests/thread_tags.js`.

### 26.46 `async func` and `await` (documented 2026-12-22)

An `async func` can pause while it waits for another one, and lets other work run meanwhile. The file imports `std/future.kon` as `future`.

```kon
import "std/future.kon" as future

async func one(): i32 { return 1 }

async func two(x: i32): i32 {
    let a: i32 = await one()
    return a + x
}
```

- Calling `two(3)` evaluates its arguments and makes a future of type `twoFuture`; nothing of the body runs yet. The future implements `Future<i32>`: `poll` runs it until it waits or ends, and returns `Poll.Pending` with the future or `Poll.Ready` with the result. A program normally leaves polling to an executor (`v2/async/executor.kon`).
- `await call()` waits for the future of the call. It stands alone: as the whole value of a `let`, `var`, assignment or `return`, as a statement, or as what an `if`, an `if` with a pattern or a `match` asks. Since 2026-12-22 (X3.7) that may be in any branch and any loop of the body. Inside another expression, in what a `while` asks and in an `unsafe` block it is `K2-ASYNC-002`; outside an async function it is `K2-ASYNC-001`.
- A name that is used after an `await` has its type written, in a branch and in a loop too; a name out of a pattern gets one with a `let` of its own. A loop with an `await` in it goes over a range, whose limit says what it counts in (`0..items.length`, `0..(n as u64)`).
- A borrow or a raw pointer may not live across an `await`, nor be a parameter, and a value given away before an `await` is not there after it, in this round of a loop or the next. These are the errors of any other code (`K2-BORROW-002`, `K2-BORROW-003`, `K2-OWN-001`), at the name or at the `await`.
- The call is `f(...)` of the same file, or `alias.f(...)` of an imported one with its types written when it is generic: `await line.next<String>(3)`. `f` is an async function, or one whose result is a future of its own file.
- **Lent at each poll.** `async func f(x: u64): u64 with here: edit World { ... }` is lent `here` anew whenever it is polled. Its future implements `Given<u64, World>` in place of `Future<u64>`, and whoever polls it gives the world: `frame.poll(edit cx, edit world)`. Inside the body `here` is an ordinary context parameter (§26.11): calls and awaited futures that need it get it by themselves, and a loan of it ends at the next `await` like any other. An async function is lent one thing, as `edit`. So many frames share a world that none of them owns.
- A loop gives way after 128 rounds in one poll, also when everything it waits for is ready at once. A round takes no room on the stack.
- **A future that nobody waits for** is refused, `K2-USE-003`: a statement whose value is one, `two(3)` alone on a line, does nothing at all, because calling an async function runs no line of its body. A future is what `await` can wait for, made by an async function or written by hand. `let _ = two(3)` says that it need not run; its arguments are evaluated, and freed with it where the block ends. A future under a name that nothing reads is not refused.
- `defer`, `try`, closures, `region` and `export` are refused in an async function for now.
- Dropping a future that has not finished cancels it and frees what it holds.

Ownership, cancellation and cleanup are specified in the async model. Tests: `v2/compiler/tests/async_syntax.js`, `await_flow.js`.

### 26.47 Default arguments, named arguments and parts of a vector (documented 2026-12-22)

**Default and named arguments.**

```kon
func area(width: i64, height: i64 = 1): i64 { return width * height }

area(3)                 // 3: height is 1
area(3, height: 2)      // 6
```

- A default is a literal, such as `1`, `-1`, `true` or `"x"`, or `caller()` (§26.158). A borrowed parameter has none.
- A named argument is `name: value`. Named arguments come after the positional ones, in the order of the parameters (`K2-ARG-004`). An unknown name is `K2-ARG-001`, a parameter given twice `K2-ARG-002`, a missing one `K2-ARG-003`.
- Names and defaults take part in choosing an overload (§26.10).

Tests: `v2/compiler/tests/language_cases.kon`.

**Parts of a vector.** On a fixed array of 2 to 4 Copy elements, such as `std/vec.kon`'s `Vec3`, the names `x y z w` and `r g b a` read and write elements 0 to 3:

```kon
var v = [1.0, 2.0, 3.0]
let depth = v.z          // one element
let flat = v.xy          // [1.0, 2.0], a new array
v.xz = [9.0, 8.0]        // writes two elements
```

- One to four letters of one set, in any order. Reading may repeat a letter; writing may not (`K2-SWIZZLE-002`). A letter past the length is `K2-SWIZZLE-001`.
- The right side of an assignment is evaluated before anything is written, so `v.yx = v.xy` swaps.

Tests: `v2/compiler/tests/language_cases.kon`.

### 26.48 All attributes

An attribute stands on its own line before a declaration. An unknown one, one on the wrong declaration, and wrong arguments are `K2-ATTR-001`. "Extern" means an `extern "C" func`.

| Attribute | Before | Meaning |
| --- | --- | --- |
| `@noalloc` | function | It and everything it calls take no heap memory (`K2-EFFECT-001`) |
| `@pure` | function | It and everything it calls have no effect outside their results |
| `@deterministic` | function | The same input gives the same result on every machine |
| `@no_blocking`, `@render_thread`, `@audio_thread` | function | It and everything it calls never keep their thread waiting (§26.45) |
| `@assume_noalloc` | function | The programmer promises `@noalloc` for code the compiler cannot see through |
| `@requires(cond)`, `@ensures(r => cond)` | function | Conditions at the start and at the return, one or several (§26.38) |
| `@invariant(cond)` | struct | A condition that holds around every `edit` method (§26.38) |
| `@decreases(expr)` | function, or a `while` in a body | An integer that gets smaller at every call of itself, or every round (§26.51) |
| `@always(cond)`, `@within(5.s, cond)` | the `step` of a game | Has to hold over its ticks; checked with `--check-temporal` (§26.78) |
| `@simulation(start: f, rate: 60)` | the `step` of a game | Its first state and its ticks a second, for those two (§26.78) |
| `@terminates` | function | Every call returns or stops with an error (§26.51) |
| `@tailcall` | function | Each call at its end is a jump and takes no stack, or it is `K2-TAIL-001` (§26.99) |
| `@ghost` | `const func`, struct field | Only proofs use it; it is not in the image (§26.50) |
| `@sanitize` | function | Its result counts as checked for `--strict-taint` |
| `@no_drop` | struct | Its value ends only in a method of its own that takes `self` (§26.52) |
| `@saved(steps)` | struct | Older saves are brought up to it by the named steps (§26.96) |
| `@preview_example` | function | Does nothing; it is behind `--preview example`, to test the flag (§26.97) |
| `@must_use` | function, extern, struct, enum | Throwing the value away is `K2-USE-001` |
| `@parallel_pure` | function | Its loop runs on several cores (§26.42) |
| `@cached(n)` | pure function, method | Its last `n` results are remembered (§26.114) |
| `@diff` | function | `<name>Grad` gives its result and its slope by every parameter (§26.57) |
| `@multi`, `@multi("0.0001")` | loop over lists | Scalar, SIMD and GPU bodies, proved equal; `<name>Best` calls the fastest (§26.59) |
| `@schedule(tile(i, 64), order(i, j), vector(j), parallel(i))` | loop nest | How the nest runs, proved to give what it gives as written (§26.95) |
| `@autotune(4, 8, 16)` | GPU tile program | One shader for each tile size, to be timed on the device (§26.58) |
| `@check("message")` | `const` of type `bool` | The build stops with the message when it is false (§26.34) |
| `@generator` | function | Writes methods for a `derive` (§26.20) |
| `@boundary` | function, extern | Its result is recorded for `kon replay` (§26.26) |
| `@bench` | function | `kon bench` measures it |
| `@fuzz` | function that gives a `bool` | `kon fuzz` and `kon test` call it with made-up numbers of any type, `bool`s, or one `ViewSlice<u8>` |
| `@snapshot` | struct | Plain data that may be saved and restored as bytes; a field with a pointer is `K2-ATTR-003` |
| `@packed` | struct | No gaps between fields; a field cannot be borrowed (`K2-ATTR-002`). C gets and gives it as a struct with that layout |
| `@align(n)` | struct | Aligned to `n` bytes, a power of two up to 4096, and so is the copy whose address C is given |
| `@link_name("name")` | extern, `export func` | The symbol's name in C, also for a function with a slice or a struct |
| `@call_pointer` | extern | Calls through its first parameter, a C function pointer; no slice or struct among the others or as the result |
| `@static_bytes(n)`, `@thread_bytes(n)` | extern | `n` zeroed bytes per program or per thread (§26.36) |
| `@asm("code", "constraints")` | extern | Its body is assembly text |
| `@naked` | extern with `@asm` | No entry or exit code is added |
| `@section("name")` | function, naked extern | Placed in this section of the image |
| `@interrupt` | function | An interrupt handler |
| `@panic_handler` | function | Called when a program without the runtime stops with an error (`K2-CORE-001`) |
| `@global_allocator` | struct | Gives heap memory to a program without the runtime (`K2-CORE-002`) |
| `@portable` | function | May run on the CPU and the GPU (`K2-PORTABLE-001`) |
| `@compute(x, y, z)` | function | A compute shader and its workgroup size |
| `@vertex`, `@fragment` | function | A drawing shader |
| `@binding("param", set, number)` | shader | Where a resource parameter is bound; once per parameter |
| `@push_constant("param")` | shader | Passes a struct parameter as push constants |

A line `@word` or `@word(literal, ...)` before a struct field is metadata for the program to read (§26.40), with any word but `@ghost`.

Tests for §3, §5, §6, §8 and §11 where they once differed from the compiler: `v2/compiler/tests/spec_agreement.js`.

### 26.49 `kon build --prove`: promises proved in the build (X2.1, 2026-12-22)

`kon build FILE --prove` (and `kon check FILE --prove`) proves, before it makes an image, every promise the program makes as its functions return: `@ensures`, and the check of a struct's `@invariant` when an `edit self` method ends (§26.38). One that is not proved is `K2-PROVE-001`, the exit code is 4, and no image is made or replaced. There is no new syntax; the image of a proved program has the bytes it has without `--prove`, and its contracts are still checked when it runs.

```text
K2-PROVE-001: what clamp promises is not proved (false for lo = 1, hi = 3, x = 7) at math.kon:3
K2-PROVE: 8 of 9 functions that promise something proved
```

**What is proved.** Every such function of the whole program, imported files included, and each instance of a generic one. A proof assumes the function's own `@requires` and the entry check of its invariant, and says: *whenever the function returns, the promise holds*. The program is lowered by the same front end as the image and z3 (`KON_Z3`, or on the `PATH`) is asked about the typed form the ownership checker accepted, as for `kon ai-prove`. A callee's body is read when it has no loop, to a depth of 4. One that calls itself is therefore known by its own `@ensures`, which it checks before it returns; of a callee with a loop nothing is assumed but its types.

**What is never called proved**, each with its reason:

- a promise that is false: the message gives arguments that break it;
- one z3 neither proves nor refutes (`unknown`), or not with the work it may do (`timeout`: what z3 does in about 60 s for a function, `KON_AI_PROVE_TIMEOUT=SECONDS`; it counts work and not time, so a busy machine gives the same answer). A loop may need an invariant: state it in `.kon/proofs/FUNCTION.json` (TRANSLATION_VALIDATION). A sidecar is only a suggestion here. Its invariants are proved with the rest, whatever source it was made for and whatever it claims;
- one that nothing can test (`vacuous`): the `@requires` contradict each other, or no run of the function gets to a return. A function that calls itself, straight or through others, needs a run that gets there without doing so. The bodies read are the ones named above, so a function that waits for ever in another callee is not found out: its promise is true, and `@terminates` is what asks for an end;
- a function the prover does not read (`unsupported`). The list of functions to prove comes from the checked program, not from what the prover managed to read;
- a promise of a generic function the program makes no instance of. It is named, and does not stop the build, because no image can contain it.

A proof does not show that a function returns; that is `@terminates`. The other checks of a proved function (bounds, overflow, a callee's `@requires`) stay in the image and may still trap: `kon ai-prove` says which cannot.

**Contracts of generics.** Until this change the contracts of a generic function, and of a method of a generic struct, were dropped without a word in every build. Now every instance checks them, as §26.38 says.

`--prove` works for `windows-x86_64` on Windows; for another target it is refused, because the proof is of the program as lowered for that one.

Tests: `v2/compiler/tests/prove_build.js`; `v2/compiler/tests/verify_mutants.js` takes checks out of the compiler and shows that the suite notices.

### 26.50 `@ghost`: what only proofs need (X2.2, 2026-12-22)

`@ghost` goes before a `const func` or a struct field, and before a `func` that gives nothing back, which makes it a lemma (§26.76). The compiler checks it like any other code, `--prove` and `kon ai-prove` use it, and then it is erased: the image has every byte of the image of the same program written without it (with its text left blank, because debug information and stop messages carry lines and columns).

```kon
struct Queue {
    waiting: u64
    @ghost
    added: u64

    @requires(self.waiting < 1000)
    @ensures(self.waiting == old(self.waiting) + 1)
    @ensures(self.added == old(self.added) + 1)
    func add(edit self) {
        self.waiting += 1
        self.added += 1
    }
}
```

**Where a ghost may be named.** In an `@ensures`; in a `@ghost` function; as the target of an assignment, whose value only computes (the rules of a `const func`) and changes nothing; and in a struct literal, where its value is a literal or a variable. Anywhere else is `K2-GHOST-001`, because the program that runs does not have it: not in a condition, an argument, a `view` or `edit`, a pattern, or a constant. Not in a `@requires` or an `@invariant` either: nothing would check those in the image.

**What may be one.** A field that is an integer, a float or a `bool`. Its struct has no `derive` and no layout attribute, and `sizeOf` and its relatives refuse a type that holds one: a proof would see another layout than the image. A `fieldsOf` loop passes ghost fields by. An async function, and one that holds a `fieldsOf` or `variantsOf` loop, may not name a ghost, because the compiler writes it again before the check.

**An `@ensures` that names a ghost leaves the image with it.** No build checks it as the program runs; `kon build --prove` does, once and for every input. An `@ensures` without a ghost is checked at every return as before, so a function may now have several `@requires` and `@ensures`, and one with a ghost takes no other along.

**A proof leans on no ghost.** In the proved form a ghost computation could stop the program (a division by zero) or never end, and what follows it would then hold for nothing, while the image goes on. So every function with a ghost computation has one more promise under `--prove`: that the computation ends without stopping the program, for every input its `@requires` allows. `kon ai-prove FILE FUNCTION` asks this of that function only.

**How it is erased.** A program with a `@ghost` attribute is lowered twice: once whole, for the checks above and for ownership, and once with the ghost text replaced by spaces. The second is checked again from the start and is what the image is made of, so a ghost the first pass missed would be an unknown name, never a wrong image. A `KON_UNITS=1` build refuses `@ghost`.

`@ghost` before a field was metadata with no meaning until now (§26.40).

Tests: `v2/compiler/tests/ghost.js`; `verify_mutants.js` with the ghost rules taken out.

### 26.51 `@decreases` and `@terminates`: code that ends (X2.3, 2026-12-22)

`@decreases(expr)` stands on the line before a `while`, or before a function that calls itself. `expr` is an integer that gets smaller at every round of the loop, or at every call the function makes of itself. An integer cannot get smaller for ever, so the loop or the recursion ends.

```kon
@terminates
func find(xs: view List<u64>, want: u64): u64 {
    var low: u64 = 0
    var high = xs.length
    @decreases(high - low)
    while low < high {
        let middle = low + (high - low) / 2
        if xs[middle] < want { low = middle + 1 } else { high = middle }
    }
    return low
}

@terminates
@decreases(n)
func power(base: u64, n: u64): u64 {
    if n == 0 { return 1 }
    return base * power(base, n - 1)
}
```

**Every build checks the measure as the program runs.** A round that starts with a value not smaller than the one of the round before stops the program like a broken contract: `assertion failed` at the `@decreases` of a loop, or at the call. The check of a loop is the first thing of a round, so `continue` does not pass it by; the check of a call comes after its arguments and before the call. `kon build --prove` proves that no check can fail; counting up or down, nested loops and a binary search need no help. In a constant the same rule is a compile error instead of the step limit.

**What the expression may say.** The rules of a contract: it computes and changes nothing. Before a function it reads parameters given by value, not `self`, not a borrow and nothing `@ghost`. Break these and it is `K2-TERM-001`, as is a call from a closure inside the function, a function that returns a borrow, or a borrowed argument in front of a measured one that takes a call to make.

**`@terminates`** goes before a function or method: every call of it returns or stops with an error. It and everything it calls may hold

- no `while` without `@decreases`, and no `for` over an iterator the program wrote (its `next` may never say `none`); `for` over a range or a list ends by itself;
- no call that can lead back to its own function, unless it is a direct call that a `@decreases` measures. Two functions that call each other are refused: write one of them as a loop;
- nothing that may wait for ever: what `@render_thread` refuses (§26.45), so no I/O, no lock and no foreign function without `@no_blocking`.

A break is `K2-EFFECT-001` with the chain of calls. A call through a value counts as a call of every function the program could have put there.

**`.length` in a contract.** `@requires`, `@ensures`, `@invariant` and `@decreases` may read the `length` of a list or a slice, which was `K2-CONST-001` before.

**Limits.** In an async function `@decreases` stands before a loop without `await`; one that waits is refused (`K2-ASYNC-002`), and `@terminates` does not stand before an async function. It proves that code ends, not when.

Tests: `v2/compiler/tests/expected_programs.kon`, suite `decreases`; `verify_mutants.js` with the measure and the termination rules taken out.

### 26.52 `@no_drop`: a value someone must end (X2.4, 2026-12-22)

`@no_drop` goes before a struct whose value stands for a duty: a transaction to commit or roll back, a file to sync, a reply that is owed. Such a value does not end by itself. It ends in a method of the struct that takes `self`, and a function that lets one go any other way does not build.

```kon
@no_drop
pub struct Transaction {
    writes: u64
    pub func commit(take self): u64 { return self.writes }
    pub func rollback(take self) { }
}

func save(good: bool): u64 {
    let work = begin()
    if !good {
        (take work).rollback()
        return 0
    }
    return (take work).commit()
}
```

Leave the `rollback` out and it is `K2-DROP-001: a value of @no_drop type Transaction can end here without a call that ends it`, at the line that made the value. Every way out counts: a `return`, `break` or `continue`, a `try` that leaves early, the arm of a `match` that ignores it, a parameter nobody hands on. `defer { (take work).rollback() }` covers them all at once, and `errdefer` the failing ones.

**What ends one.** A method that takes `self`, written in the same file as the struct. Inside it `self` ends as any value does, but a field that is itself `@no_drop` must be ended too. Everywhere else the value moves: into a variable, a parameter, a result, a field, an `Option`, a `Result`, a tuple or an enum. What holds one must be ended the same way, by taking the value out: `match take held { some(t) => { (take t).commit() } none => { } }`.

**Also refused:** a value nobody keeps (`begin()` as a statement, `begin().writes`), writing over one that is still there, taking one into a closure, making a second one with `..old` (§26.103), and holding one in a `List`, `Box`, map, channel, region or anything else that drops its items by itself. A struct that is `Copy` cannot be marked, nor can a generic one be used with arguments that make it `Copy`.

A stop (a failed check) ends the program with its values where they are. `@no_drop` costs nothing as the program runs: the image is the same with and without it.

`@no_copy` is not needed: a struct is not `Copy` unless it says so. Ending a value by hand uses `take`, so there is no new word for it.

Tests: `v2/compiler/tests/expected_programs.kon`, suite `no-drop`; `verify_mutants.js` with its rules taken out.

### 26.53 The `where` of a single method (2026-12-22)

A method of a generic struct or enum may put a `where` on the type's own parameters. It holds for that method only, so each method states what it needs:

```kon
struct Shelf<M> {
    items: List<M>

    func count(view self): u64 { return self.items.length }
    func first(view self): u64 where M: Named { return self.items[0].name() }
    func total(view self): u64 where M: Named + Sized { return self.first() + self.items[0].size() }
}
```

- **In the body** the method has the bounds of the type and its own. It may call a method of `self` whose bounds are among them. Nothing that follows from its `where`, `Copy` included, is known in another method, whichever is written first.
- **At a call** the bounds are checked with the arguments of the receiver's type: `Shelf<T>` in a generic function needs `T: Named` there for `first`, and `Shelf<Bare>` needs `Bare` to implement `Named`. Otherwise the call is `K2-IFACE-001`, at the call.
- **A type that does not meet a bound** may still be used in `Shelf<...>`; that instance has every method but the ones that ask for more.
- **An interface** is met only by a method that asks no more than the type does, because a call through the interface cannot see the difference: `K2-IFACE-001` at the `implements`. Put such a bound on the struct.
- Naming one parameter in two clauses of the same `where`, or one interface twice in a clause, is `K2-ALIAS-002`.

Until this change a method's bound stayed on the type's parameter: a second method with a `where` was refused, and a method without one could use the bound of a method written before it.

### 26.54 Flow narrowing: a branch says what a name holds (X2.5, 2026-12-22)

After `if n < 4`, `n` is a number below 4, and the compiler uses that. There is nothing to write:

```kon
distinct type Slot = u64 in 0..4

func place(n: u64): Slot {
    if n >= 4 { return 0 }
    return n                    // n is 0 to 3 here: a Slot, with no cast and no check
}

func twice(found: Option<u64>): u64 {
    if found.isNone() { return 0 }
    return found * 2            // found holds a u64 here
}
```

**What narrows.** A plain name: a parameter, a `let` or a `var`, of an integer type, or an `Option` or `Result` that is `Copy` and holds a `Copy` value. Not a field, an item or a borrow: bind it to a name first.

**What says something.**

- `<`, `<=`, `>`, `>=`, `==` and `!=` between a name and anything whose range is known: a number, a constant, a range type, or a name already narrowed. `isSome()`, `isNone()`, `isOk()` and `isErr()`.
- `!`, `&&` and `||` over those, also inside one condition: `n < 4 && use(n)`.
- It holds in the branch taken, in the `else` for the opposite, and after an `if` whose branch always leaves (`return`, `break`, `continue`), to the end of the block. The condition of a `while` holds in its body. `for i in low..high` says it of `i`. `@requires(n < 4)` says it for the whole function.

**What it gives.**

- Where a range type is asked for, a name of its integer type stands if its known values all lie in the range. `n as Slot` needs no check then.
- Where a `T` is asked for, and as an operand, an `Option<T>` or `Result<T, E>` known to hold a `T` stands for that `T`. Elsewhere it stays what it is: `let same = found` is an `Option`.
- Without the fact these are the errors they always were: `expected Slot, found u64`.

**What ends it.** For a `var`: an assignment, `edit`, `take`, a closure that captures it, and the start of any loop. A `defer` runs later, so nothing is known of a `var` inside one. A `var` that is narrowed keeps the check of its conversion, and an `Option` that is opened keeps the test `unwrap()` makes; so if a rule here were wrong the program would stop, not go on with a bad number. The optimizers drop both behind the same branch.

**Bounds checks.** `--kon-opt` now also answers a check against a constant from the branches above it, signed and unsigned, and from `& mask` and `% n` (`v2/compiler/limits_v2.kon`): `if i >= 0 && i < 4 { return a[i] }` over a `[i32; 4]` has no check left. Checks against a list's length went already. Each step is proved by `--kon-opt-validate`.

**Limits.** In the body of a generic function a bound such as `N` has no value yet, so write `n as Slot<N>`; each instance then drops the check where it can. `for i in 0..4` counts in `i64`: write a typed bound for another type. A value that is not `Copy` is opened with `if some(x) = found` or `let some(x) = found else { ... }`, which is also the better form whenever the test and the use stand together.

This replaces the sentence of §8.4 that keeps an `Option` closed inside a proven branch, for `Copy` values only. There is still no cast at run time.

Tests: `v2/compiler/tests/narrowing.js`; `verify_mutants.js` with its rules taken out.

### 26.55 `kon lint --profile verify`: code shaped to be proved (X2.8, 2026-12-22)

A proof (§26.49) and `@terminates` (§26.51) can follow some shapes and not others. `kon lint --profile verify FILE...` reports the ones they cannot, next to the usual lints, one line each:

```text
bag.kon:6: open-loop: this `while` in `drain` has no `@decreases`; count with `for i in low..high`, or say what gets smaller
```

| Name | What it reports | What to write |
| --- | --- | --- |
| `open-loop` | A `while` without `@decreases`; a `for` over `edit iterator` | `for i in low..high`, `for x in list`, or `@decreases(expr)` before the `while` |
| `open-recursion` | A function that comes back to itself, also through others of the file, without `@decreases` | `@decreases(expr)` |
| `no-promise` | A function that loops or calls itself, gives a result, and has no `@ensures` (`main` aside) | `@ensures(r => ...)` |
| `unread-call` | A function with an `@ensures` that calls one of which a proof knows nothing: it has a loop, it calls itself and has no `@ensures`, or the two call each other | Test the result where it is used, or give the recursive one an `@ensures` |
| `unseen-code` | A function with an `@ensures` that calls a function value or has an `unsafe` block | Move that part to a function of its own |

It adds no rule to the language: the file compiles as before, the exit code is 1 when something is reported, as for any lint, and `--fix` leaves these alone. A file with nothing reported is not proved, only easy to prove.

**Limits.** It reads one file as it is written, so it does not know the functions of an import, nor which method `value.step()` calls (`self.step()` and `Type.step()` it does).

Tests: `v2/compiler/tests/lint_verify.js` also shows that each report is true: `@terminates` is refused where a loop or recursion is open, `--prove` fails on an unread call, and a file with nothing reported is proved whole.

### 26.56 Shader modules and generics (X5.1, 2026-12-22)

A shader (`--target spirv`) may import any module and call what it exports; SHADER_MODULES.md is the guide.

- **Entry point.** The file being built has exactly one `@compute`, `@vertex` or `@fragment` function. Entry points of imported files are ordinary functions of those files and are not counted.
- **Generics.** The lowering takes the functions the frontend specialized, so type parameters, const generics and interface bounds need no rule of their own and leave nothing for run time.
- **Borrows.** A `view` parameter gets the value. An `edit` parameter gets a pointer to a whole local; a field, an array element or a buffer element is copied to a variable before the call and back after it. Nothing else can see the place meanwhile, because an `edit` is exclusive.
- **What is not a value.** A slice, texture, storage image or function passed to a parameter is bound to it: the callee is lowered once for every set of such things it is called with. A function must be known while compiling: a name, a literal without captures, or a parameter or `let` that holds one.
- **What is not written.** A uniform or push constant block passed on whole is bound to the parameter as well, so the callee reads only the fields it needs, where it needs them. A `bool` that is known while compiling (a constant, a comparison of two whole-number constants, an unchanging local or a parameter given one) has only the way that runs, and a function called with one is lowered for it. Behind a call of a function that cannot end the invocation nothing is checked. Buffers, inputs, types and constants that nothing reaches are left out.
- **Enums** are their variant's number and the fields of every variant; `match` tests its arms in order. **Fixed arrays** check every index that is not a constant below their length. **`for`** counts a range or walks a buffer or a fixed array.
- **Traps** in any called function end the invocation, as in the entry point.
- Everything else is `K2-SPIRV-010` at its place: captures, functions chosen while running, recursion (also through a function argument), heap types, 8- and 16-bit integers, `unit` fields, and operators on whole structs, enums and arrays.

Until this change the receiver of a method call was left out of the SPIR-V call, which made an invalid module without a message.

### 26.57 `@diff`: the gradient of a function (X5.2, 2026-12-22)

`@diff` stands before a top-level function that is not `async`, has no type parameters and returns `f32` or `f64`. It declares, in the same file and `pub` when the function is, `struct NameGrad implements Copy` and `func nameGrad` with the function's parameters. Sizes of the function, `<const N: u64>`, are those of both: each size that is used has a gradient body of its own. DIFF.md is the guide.

- **Fields.** `value` is the function's result, bit for bit. Every parameter that is not an integer or a `bool` has a field of its own name and type: the partial derivatives by each number in it. Integers and bools inside it are 0.
- **What is allowed.** Parameters and locals are numbers, bools, and fixed arrays and Copy structs of them. The function may call Kon functions that keep these rules, and `sqrt sin cos tan atan atan2 exp exp2 log log2 pow floor ceil`, also behind a number (§26.208). Loops have a number of rounds known while compiling, at most 65,536; `break`, `continue` and `return` may leave them early.
- **Slopes.** Exact for every step, by reverse mode; at a branch, that of the branch taken. `floor`, `ceil` and casts to integers have slope 0; so have `sqrt(0)`, `atan2(0, 0)` and the exponent of `pow(0, y)`.
- **Effects.** The gradient allocates nothing, has no input or output, and stops the program where the function would. It keeps at most 256 KB on the stack.
- **Refused** with `K2-ATTR-004` at its place: everything else, among it heap types, input and output, random numbers, foreign functions without a rule, recursion, `match`, function values, `%` on floats, the gradient of a gradient, a parameter called `value`, a `view`, `edit` or slice parameter, and `@diff` in a `KON_UNITS=1` build.

### 26.58 GPU tile programs and `@autotune` (X5.3, 2026-12-22)

A tile program is a function `func name<const N: u64>(t: tile.Program<N>, ...)` whose other parameters are buffers (`ViewSlice`, `EditSlice`) and that returns nothing. GPU_TILES.md is the guide; `v2/gpu/tile.kon` has the types. The compiler knows `tile.kon` and `shader.kon` by what they say, not by their names: a call into another file named `gpu/tile.kon` or `gpu/shader.kon` is refused in a shader.

- **`@autotune(sizes)`** stands before it, with powers of two from 2 to 32 from small to large. `kon build --target spirv -o x.spv` writes `x.N.spv` for each: a compute shader with N * N invocations in a workgroup, entry point `main`. The file has no other shader.
- **Meaning.** Each group of a dispatch is one run of the program (`t.group()`). A `Tile<N>` is N by N numbers of type `f32`. `dot`, `transposed` and `total` use the workgroup's memory and barriers; everything else is number by number. Additions are done in the order the guide gives, so a size has one result, and two sizes may differ in rounding.
- **One way for all.** Every value a program can name is the same in all invocations of its group. `K2-SPIRV-010` refuses what would break that: reading or indexing an `EditSlice` instead of `t.store`, and a function given to `mapped` that may end its invocation. The fields of `Tile` and `Program` are private.
- **`vk.tune`** (`v2/gpu/vk_compute.kon`) runs the sizes that fit the device's limits, compares their results within a given tolerance and names the fastest by the GPU's timestamps.
- Mistakes in the attribute or the signature are `K2-ATTR-001` with the reason.

### 26.59 `@multi`: one loop, several bodies (X5.4, 2026-12-22)

`@multi` stands before `func name(out: edit List<T>, ...)` whose other parameters are `view` lists and single numbers of `f32`, `i32` or `u32` and whose body is one loop `for i in 0..out.length` that reads its lists only as `a[i]` and ends with `out[i] = ...`. The file imports `std/simd.kon` and `std/multi.kon`. MULTI.md is the guide.

- **Declared.** `nameBest(choice: edit multi.Choice<D>, ...)`, `pub` when the function is, with the function's parameters after the choice. The function itself is unchanged.
- **Bodies.** The loop; eight elements at a time, written by the compiler or taken from `nameSimd` in the same file (lanes for lists, numbers as they are); and a compute shader. A loop with `f32` has a shader only with a tolerance, `@multi("0.0001")`.
- **Proof.** Every body gives the loop's result for every input, or the build stops with `K2-MULTI-001`: integers bit for bit in the lanes and in the SPIR-V, floats bit for bit in the lanes (one NaN) and by the same operations in the SPIR-V. Bodies of the same form need no solver; others are decided by z3 within a fixed amount of work, and an undecided one is refused. Lanes and a GPU wrap: with `--check-overflow` (§1.4) z3 also shows that every `+`, `-`, `*` of whole numbers the loop comes to fits, or the function has `@wraps`; otherwise it is refused.
- **Choice.** For each band of sizes from 2^n to 2^(n+1), `std/multi.kon` measures each body on the first calls and calls the fastest, measuring again after 2048 calls. The first GPU result of a band is compared with the CPU's: a difference beyond the tolerance, or a device that fails, ends the use of the device, and that call has the CPU's result.
- **Refused** with `K2-ATTR-001` and the reason: any other shape of loop, other uses of a list or the index, `break`, `continue`, `return`, and what has no lanes when there is no `nameSimd`. A `KON_UNITS=1` build refuses `@multi`.

### 26.60 What an incremental build lowers again (X4.5, 2026-12-22)

This section adds no syntax. It says when a unit build (`KON_UNITS=1`, one unit for each source module) may use the
object it has. The design has the details.

1. The result of an incremental build is byte for byte that of a clean build of the same sources with the same compiler
   and flags. `KON_CACHE_VERIFY=1` checks this and fails the build when it does not hold.
2. A unit is unchanged when its syntax tree is: comments, spacing, line ends that do not change the parse, and the names
   of locals are not part of it. The name of a parameter, a field, a declaration or a captured local is.
3. An unchanged unit is not lowered again, and neither is any other unit because of it.
4. A trap report names the file and the line the code has in the sources of the last build, also for a function whose
   object is older than that, and for each instance of a generic function.
5. With debug information or failure history the lines are part of the object: a unit whose source changed in any byte
   is lowered again.
6. A unit build refuses a program with an attribute it cannot take: `@ghost`, `@always`, `@within`, `@simulation`,
   `@diff`, `@schedule`, `@multi` or `@saved`, also written `@ ghost` or named by a macro's argument. The word in a comment
   or a text is no attribute, in any build.

```kon
pub func half(x: i64): i64 {
    // Adding this comment, or calling `part` something else, compiles nothing.
    let part = x / 2
    return part
}
```

### 26.61 Functions left unoptimized in an optimized build (X4.1, 2026-12-22)

This section adds no syntax. Code that is hard to follow in a debugger is often one function of a program that is too
slow without optimization. An optimized build can leave that function as it is written.

1. `--debug-function NAME`, given as often as needed with `--kon-opt`, leaves each function of that name unoptimized:
   its statements run in order, each on its own line of the debug information (`-g`), and it is not made part of its
   callers. The rest of the program is optimized as before.
2. NAME is the name a trap report shows: `step`, `Enemy.think`. `game.kon:step` means that function of that file only.
   Every instance of a generic function has the name of the function. A closure is `$closure`, all of a program at once.
3. A name that no function has stops the build (`K2-DEBUG-FN`), so a misspelt name is never taken for a choice.
4. A program behaves the same with any choice: output, traps, the lines in trap reports, and its exit code.
5. `--live-profile FILE` goes with `--hot-reload`. It reads the choice from a file on each build, so that it can change
   while the game runs. Without the file the build is as `--fast-dev` makes it. The file has one setting on each line:

```
# Everything optimized, apart from the function being looked into.
optimize
debug Enemy.think
```

   Any other line, or `debug` without `optimize`, stops the build (`K2-LIVE-PROFILE`) and the running game goes on.
6. `kon play` reads `src/live.profile` and `KonLive.exe` reads `live.profile` beside `game.kon`. Both watch the file:
   saving it builds the game again and swaps it in with its state, as saving a source file does.

**Limits.** The debug information of `--kon-opt` has functions and lines, no variables; that holds for the functions left
unoptimized too. `--release` builds (clang) and `--large-program` builds take no choice of functions.

### 26.62 Frozen images and live patches (X4.2, 2026-12-22)

A game or server built with `--hot-reload` can be frozen into a file and resumed from it, survives its own traps, and can
take a checked fix while it runs. Windows, `kon play` projects and host programs that use the libraries below.

1. **Images** (`std/hot_image.kon`). `freeze(tick, more)` gives the bytes of an image: the state schema the compiler put
   into the library, the state walked by it, what the host wants back (`more`), and a SHA-256. `resume(bytes)` puts it into
   the running library: as it was when the layout is the same, else through the migration of a live reload. `hold` and
   `restore` do the same inside one process, without the hash.
   - Everything is checked before anything is allocated: lengths against the bytes that are there, tags, `bool`s, UTF-8,
     the schema itself, 4 GiB in all, nesting of 64. A refused image leaves the game with the state it had.
   - An allocator in the state, or deeper nesting, is `CannotFreeze`. Nothing is left out silently.
   - The hash finds damage, not forgery: an image holds numbers a library trusts (the slots of a map), so it is a file of
     this program, like its saves.
2. **The guard** (`std/live_guard.kon`) keeps the newest image and the inputs since. A trap on the thread that runs the
   library, inside it, ends that one call: every block the library held is given back, the library is loaded again, and the
   state is the image plus the inputs since. The input that trapped is left out. An image may take a hundredth of the time;
   a game goes on without the guard, and says so, once three images in a row took over 4 ms; a program started with `--patches` keeps it.
   - The first three failures in a row are written as `failure-N.image` and `failure-N.inputs`; sixteen are kept.
   - Every other fault (a bad memory access, a stack overflow, a trap on another thread) ends the process as before.
   - Files and sockets the library itself opened are not in an image: a server keeps its connections in the host.
   - `kon play` in a window and its sessions run under the guard. `--ticks` and `--verify` do not: there a trap is the result.
3. **`kon snapshot save FILE [--session DIR] [FOLDER]`** freezes a running game. `kon play --save-snapshot FILE` freezes at
   the end of `--ticks`, and `kon play --resume-snapshot FILE` starts from an image, also with changed code.
4. **`kon play --patches`** (live, or with `--serve SESSION`) runs a program that loads nothing but approved patches: it
   watches no source and refuses `reload`.
5. **`kon patch propose [FOLDER] --file SOURCE --with NEW_SOURCE`** checks one changed file and touches neither the program
   nor the source. In this order, each refusing the patch:
   - the edit gate of `kon mcp`: `kon check`, contracts and replays; here a touched contract that does not prove is refused
     even when it did not prove before;
   - the last written failure, in a process of its own: it must trap again with the library that runs, and must not with
     the new one (`--no-failure` leaves this out, and the summary says so);
   - the program's present state, frozen: the new library must load over it and run 60 ticks. Another layout needs `save`
     and `load`, and an `@ensures` on `load` that is proved.
6. **`kon patch show|approve|refuse N`.** A patch is loaded only by `approve`, which shows the change and asks for the first
   eight digits of the library's hash at the console; an answer on a pipe is refused. The host then checks the hash again,
   and that the patch was made for the library that runs, and swaps it in between two ticks. If its `load` or `onReload`
   traps, or its layout does not fit, the old library and its state go on. After a load the source file is written, unless
   it was changed since.
   - This keeps a script or an agent from answering by accident. It is no wall against a program of the same user that
     writes the session's files or drives a console.

**Limits.** One source file a patch. KonEngine games (`KonLive.exe`) have neither the guard nor images yet: their states hold
handles of the graphics card. A patch cannot change what `init` made, as with every reload.

### 26.63 `[app]` and `[platform]`: a pure app and its hosts (X4.14, 2026-12-22)

```toml
[app]
sources = ["src/game.kon", "src/rules"]

[platform]
native = "src/native.kon"
bot = "src/bot.kon"
web = "src/game.kon"
```

1. **`[app]` lists files and folders that stay free of the operating system.** No function in them may reach files, the
   network, processes, the clock or foreign code, directly or through anything it calls: another module, a function value,
   an interface, a closure. `K2-APP-001` names the place in the app and each call from there down. These files hold no
   `unsafe` and no `export func` either.
   - Foreign code is every `extern` outside the toolchain's `std`, whatever its name. What `std/play.kon` gives a game (the
     input of the tick, events, the drawn frame) is allowed: that is the host's side of a game library.
   - `print` is allowed. It is for looking at a running program; a result belongs in a value.
2. **The rule belongs to the source.** The compiler looks for the `kon.toml` nearest above each file of a program, so `kon
   check`, every kind of `kon build`, `kon play`, a web build, the edit gate of `kon mcp` and `kon patch` all hold to it,
   and a dependency keeps the promise of its own `[app]`. A listed path that is not there is an error (`K2-APP-002`), so a
   wrong name does not switch the rule off. Unit builds (`KON_UNITS=1`) are off for such a project, because they skip bodies.
3. **The app talks to its host in values.** The host calls the app's functions, hands in what they need, and does what the
   results ask for. A host cannot hand in an interface whose methods reach the system: calling it is reaching it.
4. **`[platform]` names the host programs**, each a file with `main` or a game library. `kon build`, `kon run` and `kon check`
   take `--platform NAME`; without it the host is `native`, or `src/main.kon` when no `native` is listed. Each host builds a
   program of its own (`build/game.exe`, `build/game-bot.exe`). The name `web` builds a page in `build/web`; before that the
   program is checked with the project's `[capabilities]`.

**Limits.** A call of a function value counts as a call of every function with that many parameters whose value the program
takes, so an app that calls function values can be refused for a host's callback it never gets. `kon lsp` shows `K2-APP-001`
in the editor (since 2026-12-27).

### 26.64 `kon shell` scripts (X4.13, 2026-12-22)

`kon shell SCRIPT.kon [ARGUMENTS]` builds a Kon program with `--shell` and runs it ([guide](guide/SHELL.md)). No shell runs at any
point: a command of `std/shell.kon` is a program and a list of arguments, each of which the program gets as one argument.

1. **An argument says what it is.** `word`, the name in `option` and `setting`, and the program itself are the script's own words;
   `value`, `file`, `files` and `number` are data. A `value` that starts with `-` is refused, a `file` that does gets `./` before it.
2. **`--shell`** (also with `kon check`) refuses, before anything runs:
   - `K2-SHELL-001`: a program, a word or an option name that is not a text written at that place in the script;
   - `K2-SHELL-002`: a program that is a shell or a batch file;
   - `K2-SHELL-003`: `unsafe`, `export func`, and anything in `std` besides `std/shell.kon` that can start a program, called or
     taken as a value;
   - `K2-SHELL-004`: a `Command` that is built from its fields, or whose fields are read or changed.
3. **Failures are values.** `run`, `output`, `lines`, `bytes` and `input` fail when the program is not there or ends with another code than 0;
   `status` gives the code. With `K2-USE-002` (§8.3) a script does not go on after a failure by accident.
   On the Windows Kon runtime, `shell.input(view command, view content)` supplies the UTF-8 bytes of the string followed by
   EOF, without adding a newline. The result is the same as `command.output()`. Other calls inherit standard input.
4. **The program is looked for** in the absolute folders of `PATH`, never in the current folder; a name with `/` is a path.
   A batch file found there is refused, since `cmd.exe` would read its arguments as text.

5. **`kon shell` alone is a prompt** (2026-12-27). Each line is a script of its own, checked the same way before it runs: a value is shown,
   a `Command` runs, a line with an open bracket goes on in the next. Imports and declarations that check stay; `cd` and `exit` belong to
   the prompt. The status is that of the last line.

**Limits.** No text can be sent to a program's input. Output and error text come together. Programs that run their own
arguments (`env`, `ssh`) are not known to the check. At the prompt a `let` ends with its line.

### 26.65 A live profile of a running program (X6.4, 2026-12-22)

```kon
import "std/profiler.kon" as profiler

let port = profiler.listen(6060)
```

1. **`profiler.listen(port)`** makes the program answer on 127.0.0.1 and on no other address; 0 takes a free port. It gives the
   port, or none when the port is taken, the program listens already, or the system is not Windows. `profiler.stop()` ends it.
   A program that does not import the module has no part of it.
2. **`kon profile live PORT [--seconds 1-60] [--rate 10-1000] [--top N] [--folded FILE]`** shows the functions of the next
   seconds with their own time and their time with everything they called. `--folded` keeps the stacks, one `outer;inner
   microseconds` line each, as `kon profile folded` does. Any HTTP client gets the same at `/profile?seconds=5&rate=500`.
3. **How it looks.** One thread waits for a client. While a client reads, it looks at each thread that used processor time since
   the last look: it suspends the thread, copies its registers and stack, lets it go on, and walks the copy. A look counts when
   it finds the thread at work, so a function's part of the looks is its part of the time, and waiting counts nowhere: a look
   that finds a thread in a call to the system is taken back when the next one finds it resting there. The sum
   is the processor time the system measured. It takes no lock and no memory while a thread is held.
4. **Names** come from the PDB that `-g` writes, beside the program. Without it a function is its place, `0x1b50`, and the
   answer says so. Functions of other modules are `module!name`. A function that was put into its caller counts there.
5. **Who may ask.** Only GET. A request that names another host than 127.0.0.1 or localhost, or an `Origin`, is refused, so a
   page in a browser on this machine cannot ask. Other programs of any user of this machine can.

**Cost.** Listening, and being read 500 or 1000 times a second, stayed within the 2 % by which runs of the same program differ.

**Limits.** Windows. No memory profile. A stack over 4 MB counts at the function it is in, and of a deeper one than 256
functions the innermost 256 are kept. Functions of Kon's own runtime have no names. A thread that ends between two looks is
seen only in the sum.

### 26.66 What a reload keeps (X4.4, 2026-12-22)

A new build of a hot-reload library takes over the state of the old one between two ticks. [Beside Dart's hot
reload](v3/research/HOT_RELOAD_DART.md) this is compared change by change.

1. **The same state** goes on as it is: the same fields, in type, order and name, the same bounds of range types, and the same
   text of each `@invariant`. `init` does not run, so its new values show after a restart.
2. **Another state** is made by `init` and then gets every value of the old one that is a value of its new place, field by field by
   name, in lists, boxes, arrays and enums too:
   - on the Kon host, `@renamedFrom("score")` on `points` tries `score` when `points` is absent. The former name must be unique and cannot name a current field. The usual type and invariant checks still apply. This has no effect on `@saved` steps.
   - an integer or float of another size only if the value fits: it is never cut;
   - a value of a range type only inside the new bounds;
   - a struct with an `@invariant` whole, and only when its type did not change in any part;
   - an enum's value by the name of its variant.
   What is not kept has `init`'s value. An element that is new in a list starts from zero; a range type without zero takes its
   first value there. A list whose new elements could not be made this way keeps what `init` put into it.
3. **It is said.** `kon play` prints each place that is new, gone or not kept, such as `items[].at: not kept, the value is outside
   its new type`; the `reload` command of a session gives them as `changes`. At most 32 are kept.
4. **Start again.** F5 in the window of `kon play`, or the command `restart`, runs `init` of the code that runs now, in the same window.
   If it traps, the old state goes on. A program with `--patches` refuses.
5. `save` and `load`, when a game has both, take the place of point 2. `std/hot_reload.kon`'s `reload` and `kon patch` still refuse another
   state without them.

**Limits.** An `@invariant` is compared by its text, not by what it calls. A renamed field is one gone and one new, unless a step of `@saved` (§26.96) says what became of it.

### 26.67 `package.proof`: proofs that go with a package (X2.9, 2026-12-22)

```text
kon pkg prove [--locked] [--offline]     proves what the package promises and writes package.proof
kon pkg verify [NAME...]                 checks what the dependencies claim, from kon.lock and the cache alone
```

**The file.** `package.proof` stands beside `kon.toml` and `kon.lock` and is meant to be committed. Its head says what the proofs were made of and with; then comes each function that promises something as it returns (§26.49), with the promise as it is written:

```text
package world 0.1.0
source 3f6c...            the hash of src/, as in kon.lock
contracts 841d...         the hash of the promises below
compiler 338e...          the SHA-256 of the compiler's program
solver Z3 version 5.5.0 - 64 bit - build hashcode a73b...
library 09ab...           the hash of the std/ files read, when there are any
uses math/math.kon 77c1...   a file of a dependency that was read

proved world.kon small
    @ensures(r => r <= 7) pub func small(x: i32): i32
```

`proved` is for whatever the function is given. `instances` is a generic function proved for the types the package itself uses it with; `open` is one it never uses, of which nothing is proved. Either is proved for other types where they are used, by `--prove` of that program.

**`kon pkg prove`** lays the package out as those who depend on it see it and proves every file but `main.kon`, which is the package's own program. When a promise is not proved, of the package or of what it depends on, the file is not written and the exit code is that of `--prove`. With `--locked` a `package.proof` that would change is an error, for CI.

**`kon pkg verify`** reads no dependency's folder and no network: the sources come from the cache and are checked against `kon.lock`, which also pins the proof file (`proof = "..."`, written by `kon sync`). A claim counts only when both of these hold:

1. It was made for this package, source, compiler and solver, and its contracts have the hash it names. Anything else counts as not proved, before z3 is asked, and each part that differs is said:

   ```text
   package.proof of math: the compiler differs: it was made for 5c1e..., and here it is 338e...
   so nothing it says of math counts as proved; kon check --prove proves what a program uses of it
   ```

2. The package, proved again on this machine, gives the same text. A hash can be computed by whoever writes the file, so it shows what a claim is about and never that it is true. A promise added, dropped, changed or false is refused here, with the first line that differs.

A machine without z3 proves nothing and says so. A package without the file is listed as claiming nothing; named on the command line, it is refused. No build reads the file: with a true one, a false one and none the image has the same bytes, and every check stays.

What helps the solver goes with the package and is trusted as little: `src/.kon/proofs/FUNCTION.json` only suggests loop invariants (§26.49).

**`kon check FILE --prove-list OUT`** is what both use: `--prove`, and when everything is proved, OUT with the compiler, the solver, the files read and a line for each promise, with a tab between the fields. `kon ai-prove --tools OUT` writes the first two alone.

**Limits.** It says what is proved, not that the promises are the right ones, nor that a function returns. What an `unsafe` block or C code does with memory is not looked at; `--trust-report` lists those. A new compiler or z3 makes every older file count as not proved: its author writes it again. A package whose own sources need `[native-deps]` bindings cannot be proved yet. The file is not signed. It works where `--prove` does, for `windows-x86_64` on Windows. A `kon` from before this section does not read a `kon.lock` with a `proof` line.

Tests: `v2/dist/package_proof_test.js`; the planted faults are in `v2/compiler/tests/verify_mutants.js`.

### 26.68 The high half of a product (X1, 2026-12-22)

`a.mulHigh(b)` of two `u64` is the high 64 bits of their 128-bit product; `a * b` is the low 64. Together they are the
whole product, which hashes, big integers and numbers printed to the last digit are built on.

```kon
func fold(a: u64, b: u64): u64 {
    return (a * b) ^ a.mulHigh(b)
}
```

1. It never traps, and it is the same in every build.
2. It is one processor instruction with `--kon-opt`, `--fast-dev` and `--release`. Written as four products of 32 bits
   it takes more than a dozen.
3. Both sides are `u64`. For `u32` the whole product already fits: `(a as u64) * (b as u64)`.
4. A `const func` cannot use it yet.

### 26.69 64-bit lanes (X1, 2026-12-22)

`std/simd` has `U64x2` and `U64x4`: two and four `u64` numbers worked on at once.

```kon
let mixed = data.xor(key)
total = total + data.swap() + mixed.mulLow(mixed.shr(32))
```

1. **What each lane gives** is what the operator on two `u64` gives, wrapping included: `+`, `-`, `*`, `and`, `or`, `xor`, `shl`,
   `shr` (counts taken modulo 64). `mulLow` is the full product of the low 32 bits of each lane, `scale(n)` the low 64 bits of a lane
   times one `u32`. `*` costs three multiplications, `scale` two and `mulLow` one: x86-64 has no wider one for all processors.
2. **What there is not:** comparing, `min`, `max`, conversion to floats, and signed lanes. The oldest x86-64 processors have none
   of them for 64 bits. (The lanes of `f64`, below, have them.)
3. **`v` is `[u32; 4]` or `[u32; 8]`**, each number in two of them, the low half first. `[u64; 4]` stays an ordinary array: making it
   a vector would have changed how every program that has one keeps it. `lane(i)` is the number.
4. **Reading and writing:** `u64x4Load(values, at)` from a slice of `u64`, `u64x4Bytes(data, at)` from bytes at any address, `store` and
   `storeBytes`. One check says that all of it is inside; a place outside traps, also when its end would wrap.
5. The methods underneath are `simdAddPairs`, `simdSubPairs`, `simdMulPairs`, `simdShlPairs` and `simdShrPairs` on `u32` lanes, and
   `simdLoadPairs2`, `simdLoadPairs4`, `simdLoadBytes16`, `simdLoadBytes32` with the same for `Store`. A fixed array can be loaded
   from as a slice can: `self.words.simdLoadPairs4(at)`.

#### 26.69.1 Lanes of `f64` (2026-12-25)

`F64x2` and `F64x4` are two and four `f64` numbers, with the names and the meaning of the lanes of `f32` (§26.24): each lane is the
scalar operation, to the last bit, in every build and with `KON_SIMD_SCALAR=1`.

```kon
let a = simd.f64x4(1.0, 4.0, 9.0, 16.0)
let big = a.cmpGt(simd.f64x4Of(5.0))
let kept = big.select(a, simd.f64x4Of(0.0)).sum()     // 25
```

1. **`v` is `[u32; 4]` or `[u32; 8]`**, the bits of each number in two of them, the low half first, as for `u64`. `[f64; 4]` stays an ordinary
   array. So the numbers are named by `f64x2(a, b)` and `f64x4(a, b, c, d)`, not in `v`, and read by `lane(i)`, which traps outside.
2. **Operations:** `+ - * /`, `-v`, `min`, `max`, `clamp`, `abs`, `sqrt`, `fma`, `toI32` and `toF32` (four lanes), `bits`, `sum`, `dot`, `shuffle`,
   `shuffleWith`, `low`, `high`, `low.join(high)`, `f64x4Load`, `store` and the `Aligned` forms, on slices of `f64`. `F32x4` and `I32x4` have `toF64`.
   `sum` of four is `(0 + 2) + (1 + 3)`.
3. **Masks** are `U64x2` and `U64x4`, all bits of a lane set where the comparison holds. `mask.select(a, b)` takes lane `i` of `a` where lane `i` of
   the mask is not zero; `bitMask()` has one bit for each lane.
4. **`a.fma(b, c)` rounds once**, and is worked out in whole numbers one lane at a time on every processor: it is slow. `a * b + c` is the fast form.
5. **The methods underneath**, on `[u32; 4]` and `[u32; 8]`: `simdAddF64`, `simdSubF64`, `simdMulF64`, `simdDivF64`, `simdSqrtF64`, `simdLtF64`, `simdLeF64`,
   `simdGtF64`, `simdGeF64`, `simdEqF64`, `simdNeF64`, `simdSelectPairs(a, b)` and `simdMaskPairs()`. `simdLoadPairs2` and `4` and their `Store` take slices
   of `f64` as well as `u64`; `simdLoadAlignedPairs2` and `4` and their `Store` are new. Another type is `K2-TYPE-002`.
6. **Where they are fast:** `--kon-opt` and `--release` (two numbers an instruction), and both with `--cpu=x86-64-v3` (four). `--fast-dev` makes them two at
   a time. Kon's own WebAssembly works on one number at a time, with the same bits: there they cost more than plain `f64`.

Tests: `v2/lib/lanes_f64_test.kon`, 12 builds and 33 planted faults.

### 26.70 `--prove=decoder`: a decoder no bytes can stop (X2.7, 2026-12-22)

`kon build FILE --prove=decoder` (and `kon check FILE --prove=decoder`) proves, after what `--prove` proves (§26.49), that the decoders of FILE **never stop and never wrap, whatever they are given**. One that is not proved is `K2-PROVE-002`, the exit code is 4, and no image is made or replaced. There is no new syntax. The image is the one a build without the flag makes: every check is still in it.

```text
K2-PROVE-002: decode may stop: an index or a slice may be out of range at tga.kon:41
K2-PROVE-002: decode may stop: arithmetic may wrap at tga.kon:38
K2-PROVE: 0 of 1 decoders proved never to stop, whatever they are given
```

**Which functions.** Every `pub func` of FILE with a parameter that is bytes (`view List<u8>` or a slice of `u8`), or those named: `--prove=decoder:NAME,NAME`. None at all, or a name FILE does not have, is an error.

**What is proved**, for every argument that meets the function's own `@requires`, in the function and in each function read in place of its call:

- no index and no slice is out of range, so nothing outside the input or the output is read or written;
- no `+`, `-`, `*` or negation of integers gives another number than arithmetic has. In the image these wrap (§2), and a size that wraps is how a decoder comes to trust a wrong one;
- no division by zero, `unwrap` of nothing, broken contract or other check that stops the program.

**What is not.** A conversion with `as`, a shift and a bit operation are taken as meant. Memory may run out: a decoder that asks for more than there is still stops, so look at a size from the file before asking for it. Nor is it proved that the function ends (`@terminates`), that it stays within the stack, or that what it gives back is right (`@ensures`).

The checks of `+`, `-`, `*` are those of `--check-overflow` (§1.4), here proved and not run. **`@wraps`** before a function or method says that they are meant to wrap, as in a hash: the profile then does not ask about them, there and nowhere else. What a `const` declaration works out is not looked at.

**What makes a proof fail that should not.**

- A call of a function with a loop, whose body is not read. Name it as a decoder too: it is proved first, and once proved, without a `@requires`, its callers lean on it. Of what it gives back they know only that a `Result` or an `Option` is one of its two; a number in it, and what it left in an `edit` argument, is looked at again by the caller. `List.filled` needs no name: like `reserve`, it stops only where memory runs out.
- An index into a list after another list has grown: the solver does not know that the two are apart. Take a slice first (`let bytes = data.slice(0, data.length)`) and index that. In a loop that grows a list this does not help yet: such a loop is not proved. Make the list before it with `List.filled` and give the loop a slice of it to write (`edit EditSlice<T>`).
- In a loop, the length of the input kept in a `let` before it. Write `data.length` where it is compared.
- `unsafe`, in the function or in one read with it: what it does with memory is not checked.
- A product of two 64-bit numbers that do not both fit in 32 bits is hard for z3, unless one of them is a constant.
- A loop may need an invariant in `.kon/proofs/FUNCTION.json`, as for `--prove`. Found without one: what is compared before and in the loop, memory the loop does not write, and counters that go up together by fixed steps (`i` and a shift of 8 for each byte).

The first decoders proved are readers of `std/binary`: `readU64`, `readU32`, `readU16`, `readU8`, `readI64`, `readI32`, `readI16`, `readI8`, `readBool` and `finish`. `readF64` and `readF32` call C, `readLength` leans on where `readU32` left the cursor. A question z3 does not answer within its work counts as not proved: `qoiDecodePixels` of `std/image` (one loop, five kinds of chunk, a list that grows) is past that. Cut a decoder into functions that read one thing each. Tests: `v2/compiler/tests/decoder_profile.js`.

Readers of files that are proved, and kept so by the gate row `proved-readers` (`v2/compiler/tests/proved_readers.js`), which also plants a number that wraps and a read past the end in them and asks that both are refused: the whole WAV reader of `std/audio` (`wavChunks`, `wavFind`, `pcm16Into`, `pcm8Into`, `wavDecode`), and of the PNG reader of `std/image` `pngChunk`, `pngHeader` and `clearFits`. The rest of the PNG reader, the other pictures, the archives and the checksums of `std/crc` are not proved.

### 26.72 Local generic inference: types from the place or the values (X4.7, 2026-12-22)

```kon
struct Pair<A, B> {
    a: A
    b: B
}
enum Tree<T> {
    Leaf(T)
    Empty
}
func same<T>(a: T, b: T): T { return take a }

func main() {
    let small: u8 = 200
    let p = Pair { a: 7, b: true }             // Pair<i64, bool>, from the values
    let q: Pair<u8, bool> = Pair { a: 7, b: true }   // from the annotation
    let t = Tree.Leaf(small)                   // Tree<u8>
    let e: Tree<u8> = Tree.Empty               // from the annotation
    let s = same(1, small)                     // T is u8: the number takes the type of the other argument
}
```

No new syntax: only what may be left out grows.

1. **Struct literals and variants.** The arguments of a generic `struct` or `enum` may be left out of `Name { ... }`,
   `Name.Variant(...)` and `Name.Variant`. If the place expects an instance of that same type (an annotation, a parameter, a
   field, a result, an element), that instance is meant. Otherwise each value is matched with the type its field is declared
   with, as the arguments of a generic function are (§6.4), `const` parameters among them.
2. **Numbers and text last.** Values that are plain literals, or lists of them, are read after the others, and `none` and an
   empty list after those; so are the arguments of a generic function. `T` is then what a value with a type of its own says it
   is, whichever stands first. Only when nothing else says does an integer mean `i64` and a float `f64`. That is the order in
   which the compiler reads them; they still run in the order written.
3. **All or nothing.** Either every argument is written, or none is.
4. **No guess.** A parameter that nothing fixes is refused: ``nothing here says what `T` of `Tree` is``. Where two values, or a
   value and the place, disagree, the message names both candidates, the one read first before the other: ``` `T` would be both
   `u8` and `u16` ```. No number is widened: a `u8` does not fit where the place expects a `u64`.
5. **Only this expression and its place.** `var x = list[]` followed by `x.add(1)` stays refused (`K2-TYPE-001`): what a name
   is must be readable where it is made, and not change when a line further down does.
6. **Two functions of one name** (§26.10) that both take the arguments are refused with both signatures: ``` `pick(a: u8)` and
   `pick(a: u16)` both take these arguments ``` (`K2-OVERLOAD-001`). Neither the order of the declarations nor what the result is
   used for chooses one.
7. **A member right behind the call.** What a generic function gives is known from its arguments, so `newest(all).age()` and `count(few, 1).n`
   need no name in between. A plain number takes the type its parameter asks for. Where the result also hangs on a short function or on an
   argument written with its name, the value is named first.

An array takes the element type its field declares, and its length from the literal: with `a: [u8; N]`, `Next { a: [1, 2] }` is
`Next<2>`.

For a generic struct with one receiverless function of the given name, `Pair.of(1, true)` can infer the owner
from the function's parameter types. If the function returns the struct with its parameters in declaration order,
the expected type also works. For example, `let p: Pair<u8, bool> = Pair.of(1, true)` gives the literal 1 type
`u8`, and `let a: Bucket<i32> = Bucket.empty()` needs no argument values. An overloaded name or a function
with type parameters of its own requires an explicit owner such as `Pair<i64, bool>.of(1, true)`.

Tests: `v2/compiler/tests/expected_programs.kon`, suite `local-inference`; the planted faults are in `v2/compiler/tests/verify_mutants.js`.

### 26.73 `List<T>.addAll`: many elements at once (2026-12-22)

```kon
out.addAll(samples.slice(from_, to))   // a slice of any Copy type
out.addAll("Content-Length: ")         // text into a List<u8>: its bytes
out.addAll(view name)                  // the same of a String
```

Writing a buffer one `add` at a time asks for room before every element. `addAll` asks once and copies the elements in one piece.

1. **What it takes:** one `ViewSlice<T>` where `T` is Copy and holds no borrows, or for a `List<u8>` a `str` or a `view String`, whose
   UTF-8 bytes are meant; a text made in the call (`out.addAll("a/{name}.jpg")`) lives until they are copied. A list or an array itself, `out.addAll(items)`, is lent as all of its elements (§26.212) and stays; one list cannot be added to itself.
   `take items`, or a list that nobody has, as in `addAll(make())`, gives a whole `List<T>` of any `T` without borrows: its elements move (X4.29).
2. **Room once:** the list grows at most once for each call, to what is needed, or to twice its length when that is more, so many
   small calls take time in proportion to what they add. An empty slice changes nothing and allocates nothing.
3. **Too long:** a length whose elements would not fit in 2^63 - 1 bytes, also one that would wrap around, stops the program as a
   failed allocation does, before an element is read or written.
4. **Never the list itself:** a slice of the list that grows is still a borrow of it, so it is refused while compiling
   (`K2-BORROW-001`), in every form. Copy it first: `let old = xs.clone()`.
5. **What it counts as:** an edit of the list and an allocation, so `@noalloc` refuses it, and with `--strict-taint` the list is as
   untrusted as what was added to it.

`AllocList` does not have it.

**Copying a view into a list.** `part.toList()` on a `ViewSlice<T>` returns an independent `List<T>` in the same order.
The receiver is evaluated once. The call accepts no arguments and uses the same bulk copy as `addAll` on an empty list.
The elements must be `Copy` and contain no borrows. Generic instances are checked too. The operation counts as an allocation for `@noalloc`.

```kon
var values: List<i64> = list[3, 4, 5]
let saved = values.slice(1, 3).toList()
values[1] = 40
print(saved[0]) // 4
```

See `fixtures/compact/items/*slice-list*.kon`.

### 26.74 `where`: range types with a condition (X2.6, 2026-12-22)

```kon
distinct type Even = u64 where self % 2 == 0
distinct type Multiple<const N: u64> = u64 in 0..1000 where self % N == 0
distinct type Prime = u64 where prime(self)      // `prime` is a `const func`

func half(n: Even): u64 { return n / 2 }

let a: Even = 10          // checked while compiling
let b = n as Even         // checked here when the program runs
let c = half(n)           // K2-TYPE-002: expected `Even`, found `u64`
```

`where` and a condition after the integer type of a `distinct type`, or after its range, say which of the numbers are values of the type. Everything else is as for a range type (§26.38): it has the layout of the integer type, is never mixed with it or with another type, an operator reads it as the integer type, and a result goes back in with `as`.

- **The condition** is a `bool` over `self`, the number as the integer type, with the rules of a `@requires` predicate: what it calls is a `const func` (else `K2-CONST-001`), and what is not `bool` is `K2-TYPE-002`. It sees `self`, the type's own `const` parameters and what the file of the type declares, never a name around the conversion.
- **Making a value.** A constant is checked while compiling: one the condition does not hold for is `K2-RANGE-001`. `x as Even` asks first the range and then the condition, both of the whole value, before anything is cut: `258 as u8` is not asked as 2. A failed check is a trap at the line of the conversion, in every build. `x as Even` of an `Even` costs nothing. A constant whose condition calls a function that cannot be run yet while compiling is checked as the program runs.
- **After a test** `if n % 2 == 0` the number is still written `n as Even`. The compiler does not compare the test with the condition; an optimized build drops the check it can see to be the same.
- **In a `match`** (§26.100) a number has to be a value of the type; the ends of `lo..hi` need not be. The arms cover every number of the range, also those the condition leaves out: they need an arm too, or `_`.
- **Two types.** `Multiple<4>` and `Multiple<8>` are two types, as `Slot<4>` and `Slot<8>` are, although both hold 0 to 999.
- **Refused** (`K2-RANGE-002`): a condition on a plain `type`, on anything but an integer, on a type with a type parameter, and one that makes a value of its own type.
- A condition that divides by zero, or calls a function that traps, traps where it is asked.
- `derive(Flat)` refuses such a field, like any range type. A hot reload (§26.66) lets a value go on only under the same condition, spaces aside: under a new or another one what `init` made stays, and the reload says so.

**Known limits.** The condition is read where a value is made, so a wrong one is reported at its first use and not at the declaration. What it says of a value does not reach the optimizer or `kon ai-prove` yet, and floats, texts and structs have no `where`: a struct has `@invariant`.

Why `where`: it was a keyword already (generic bounds), it reads as the sentence it is, and `in` and `where` stand in the order they are asked. `@invariant` before the type would have been a second line for one fact, and could not be read together with the range.

Tests: `v2/compiler/tests/refined_types.js` (gate row `refined-types`), and the reloads in `reload_matrix.js`.

### 26.75 Laws: what an interface asks besides its methods (X2.14, 2026-12-23)

`sort` needs an order, not just a function called `compare`, and a map loses keys when equal keys have different hashes. A law says such a thing once, at the interface, and `kon build --prove` asks it of every type:

```kon
@law(Equal, (a, b) => a.join(b).equals(b.join(a)))
@law(Equal, (a) => Self.empty().join(a).equals(a))
interface Merge {
    func join(view self, other: view Self): Self
    func empty(): Self
}
```

**What is a law.** One condition over one to four values of the type, as a short function in `@law(...)`, on a line of its own before the `interface`. It speaks of its parameters, their methods, `Self.method()`, numbers, comparisons, `!`, `&&` and `||`, and of nothing else, so it says the same for every type. The methods are those of the interface and of the interfaces named before the parameters (`Equal` above), which a type then has to have too. They only read: `view self`, and arguments that are lent. Anything else is refused in every build (`K2-LAW-001`). An interface with type parameters has no laws yet.

With laws came that a method may follow a function of a type anywhere, as in `Seen.empty().join(a)`; the value needed a name before.

**Laws built in.** These interfaces have theirs without a word:

| Interface | For all `a`, `b`, `c` |
|---|---|
| `Order` | `(a.compare(b) < 0) == (b.compare(a) > 0)`, and from `a <= b` and `b <= c` follows `a <= c` |
| `Equal` | `a.equals(b) == b.equals(a)`, and from `a` equal to `b` and `b` equal to `c` follows `a` equal to `c` |
| `Hash`, of a type with `Equal` | `a.equals(a)`, and equal values have equal hashes |

`compare` may give 0 for two values that are not equal, as an order by one field does.

**What `--prove` does.** For each type of the program and each law of its interfaces, z3 is asked whether the law holds for all values. `f32` and `f64` get no pass: with NaN `a < b`, `b < c` and `a < c` no longer go together, and NaN is not equal to itself. The build then stops and names such values (`K2-LAW-002`):

```
K2-LAW-002: Real at prices.kon:42 breaks a law of Hash: a.equals(a) is false for a = Real { value: nan }
```

A law is about what the methods give back. A method that stops for some values has given nothing back, and breaks no law with them.

**What is tried.** What z3 cannot tell, text and lists above all, is tried: up to 1000 sets of values are made, alike in most of their parts and often where numbers end, and the law is worked out for each while compiling. One that fails stops the build with those values, like a counterexample of z3. If none fails, the build goes on and says so:

```
K2-LAW: tried, not proved: Tag at tags.kon:2, a law of Equal: a.equals(b) == b.equals(a) held for 1000 sets of generated values (...)
```

Tried is not proved. No proof ever leans on a law, tried or proved, and no check is left out for one. `--trust-report` lists each law with what became of it. A law that is neither proved nor tried, because z3 did not run or no value can be made (of a `Map`, a `Box`, an array), stops the build (`K2-LAW-003`).

**What is not asked.** A type whose `Order`, or `Equal` and `Hash`, are all derived: the derived methods go through its parts in order, so their laws are those of the parts, and a part that is a type of the program is asked for its own. The types of the standard library, unless the file is built as the program. A type with type parameters, which the build says. Without `--prove` nothing is asked: laws cost an ordinary build nothing, and the image has the same bytes with and without them.

**What z3 sees.** The functions a law calls are put where it calls them, each after its own locals have become values, so a law may compare structs that they give back. A function with a loop stays a call.

**Known limits.** A short function given to `sort` is no interface, so nobody asks it for an order. Three values with many parts can be past z3's work limit, and are then tried. The bounds of a range type (§26.74) are no knowledge of a proof, so a law that needs them is tried too.

Why a line before the interface and not a method of it: a type does not write its laws, so nothing of them belongs among what it has to write; and `@invariant` before a `struct` already reads this way.

Tests: `v2/compiler/tests/laws.js` (gate row `laws`); `verify_mutants.js`, twelve planted faults.

### 26.76 Lemmas: shown once, used by name (X2.15, 2026-12-23)

z3 multiplies two unknown numbers badly, and it does not find an induction. A lemma is where a person says the step it misses:

```kon
@ghost
const func power(b: u64, n: u64): u64 {
    if n == 0 { return 1 }
    return b * power(b, n - 1)
}

@ghost
@requires(b & 1 == 1)
@ensures(power(b, n) & 1 == 1)
@decreases(n)
func odd_power(b: u64, n: u64) {
    if n > 0 { odd_power(b, n - 1) }        // it holds for n - 1, so it holds for n
}

@ensures(r => (r * power(7, n)) & 1 == r & 1)
func kept(r: u64, n: u64): u64 {
    odd_power(7, n)                         // from here on power(7, n) is known to be odd
    return r
}
```

**What is a lemma.** A `@ghost func`, not `const`, that gives nothing back and has an `@ensures`. No new syntax: it is written, called and named like a function, and like every ghost (§26.50) it is not in the image, nor is a line that names it. It is a plain function: no method, no type parameters, not `async`. It takes `Copy` values and `view`s, and its body follows the rules of a `const func`: it only computes. Its `@requires` may name ghosts, because only proofs ask it.

**What naming one does.** `odd_power(7, n)` on a line of its own, in any function but a `const func` or an async one. There, `--prove` and `kon ai-prove` show that the lemma's `@requires` hold for those values, and from there its `@ensures` hold for them. The lemma is not proved again. The values only compute and change nothing (`K2-GHOST-001`); one that may stop the program is a promise not kept, as for every ghost computation.

**What is proved of a lemma**, once in a build and before anything that names it: for everything its `@requires` allow, its `@ensures` hold, *and its body and its promise end without stopping*. Nobody runs a lemma, so nobody would see one that says nothing: `let k = 100 / n` shows nothing about `n == 0`, and neither does a loop without end. So a loop in a lemma has `@decreases`, and one about a function that calls itself first has to show that this function ends, which the induction above does on the way. `@requires` that contradict each other are reported as `vacuous`.

**What may lean on what.** A lemma may name itself only with `@decreases`: the measure has to be smaller there, for every value. Lemmas that name each other in a circle are refused. A lemma that is not proved is of no use to anyone: whatever names it is not proved either, and the message says which lemma it was (`K2-PROVE-001`).

A place in a grid, `y * w + x < h * w`, is past z3 as a question; with three lemmas, each a line or three long, it takes four seconds (`fixtures/lemmas/good.kon`).

**Known limits.** A `const func` takes no `List`, so neither do the functions a lemma is about; a lemma may read a `view List<T>` itself. A `const func` with a loop is not shown to end. A lemma removes no check from an image: a proof that leaves checks out (`.kon/proofs`) is made for the program without its ghosts.

**A contract changes nothing** (corrected with this). `s.seen = bump(edit s.n)` with `seen` a ghost was accepted: the proof had the change to `s.n`, the image did not, and `@ensures(s.n == old(s.n) + 1)` was reported proved. The value given to a ghost field, a contract, an `old(...)` and a `@decreases` may now not take a value or lend one as `edit` (`K2-GHOST-001`, `K2-CONST-001`).

Tests: `v2/compiler/tests/lemmas.js` (gate row `lemmas`); `ghost.js`; `verify_mutants.js`, ten planted faults.

### 26.77 What a function costs: `@cost` and `@alloc_at_most` (X2.16, 2026-12-22)

```kon
@cost(n)
@alloc_at_most(8 * xs.length)
func doubled(xs: view List<u64>): List<u64> {
    var out: List<u64> = list[]
    out.reserve(xs.length)
    for x in xs { out.add(x * 2) }
    return take out
}
```

COSTS is the guide. The attributes stand before a function, a method or a foreign function.

1. **What is counted.** `@cost` counts steps, not time: one for each operation of the typed program, and for an operation that walks a text or a
   list what it walks. `@alloc_at_most` counts all bytes the function and what it calls ask of the heap, also those it frees again. A list asks for
   none where the program has just seen that there is room: `if xs.length < xs.capacity { xs.add(x) }`, or `assert(xs.length < xs.capacity)` before
   the `add`. That holds for one `add` or `insert`, and until something else is done to the list.
2. **The expression** is a sum of products of whole numbers and sizes: an integer parameter, `xs.length`, `each(rows).length` for the
   longest of a list, `log(size)` for its binary digits, `calls(f)` for one call of a function parameter, and `n`, when no parameter
   has that name, for any size the function is given. Anything else is refused (`K2-COST-003`).
3. **A cost is kept or the build stops.** `K2-COST-001` names the bound that was found, the place that breaks the stated one, and the loops
   and calls that lead there. `@cost` holds up to a fixed factor; `@alloc_at_most` holds to the byte.
4. **Unknown is an error.** What nothing bounds is never guessed: a marked function without a bound is refused with the reason and
   the place (`K2-COST-002`).
5. **Rounds.** A bound comes from a `for`, from a counter that every round of a `while` moves towards its limit or halves or doubles, from
   a list that every round shortens, or from `@decreases` (§26.51). What may wrap bounds nothing: `size - used` counts as at most
   `size` only where the program has asked or states `used <= size`.
6. **A call through `dyn`** costs as much as the dearest type with that interface, and is unknown when that depends on what the value holds.
7. **A function handed over** costs one `calls(f)` for each call where it is taken, which its `@cost` need not name, and all of them in full
   where it is handed over.
8. **A foreign function** has the cost its declaration states, which is not checked, and none that is known otherwise.
9. **The listing.** `kon check FILE --costs` prints the steps and the bytes of every function of the program, or `unknown` with the reason. The standard
   library is left out.

A generic function is judged for the types it is made with. Programs without these attributes take no longer to build.

Tests: `v2/compiler/tests/costs.js`, `costs_fuzz.js` (gate rows `costs`, `costs-fuzz`).

### 26.78 Contracts over time: `@always` and `@within` (X2.17, 2026-12-23)

```kon
@simulation(start: begin, rate: 60)
@always(state.hp <= old(state.hp) || state.healed)
@within(5.s, state.bullets == 0)
func step(state: edit Duel, tick: u64, fire: bool, heal: bool) { ... }
```

RULES_OVER_TIME is the guide. These attributes state what has to hold over a run of ticks, not in one call.

1. **Where they stand.** Before the function of a tick, `func step(state: edit T, tick: u64, ...)`: not generic, not a method, and returning
   nothing. Anywhere else they are refused (`K2-RULE-001`).
2. **`@always(cond)`** holds after every tick. `cond` is a pure `bool` over the state, the inputs of the tick and `old(...)`, the value from
   before it, as in an `@ensures` (§26.38). It is read after everything else the tick does, its `defer` blocks too.
3. **`@within(time, cond)`**: `cond` is never false for more than `time` in a row. The time is `5.s`, `500.ms` or `300.ticks`. Seconds need the `rate`
   of a `@simulation`, and have to be a whole number of ticks.
4. **`@simulation(start: begin, rate: 60)`** says which function of the same file makes the first state and how many ticks a second has. Each of the
   two may be left out.
5. **Read in every build, kept in one.** Every build checks the types of a rule and then leaves it out: the image has every byte of the
   program without it. `--check-temporal` keeps the rules and records the run as `--trace-failure` does.
6. **A broken rule stops the program** at the end of its tick, names the tick, the rule and how long it was false, and leaves the recording
   that `kon replay` shows it from. `kon replay` ends with 1 for a broken rule.
7. **Old recordings.** `kon replay RECORDING --exe CHECKED`, with a `--check-temporal` build of the same sources, checks the recording of a build
   without the rules. `KON_TRACE_KEEP=1` keeps the recording of a run that ends well.
8. **What a run that breaks no rule has shown** is "no break in N ticks", which the program prints at its end. Each state is counted for itself. Where a tick
   does not follow the one before, the time of `@within` starts again, and the line says how often.
9. **`kon check FILE --ticks N`** says whether an input breaks a rule, or stops the program, in the first N ticks of a `@deterministic` `step` with a
   `@simulation(start:)`. The `@requires` of `step` say which inputs there are. The answer is "no break in N ticks", the first tick that breaks with its
   inputs, or `unknown` from a tick on with the reason; it ends with 0, 1 or 5. A break is reported only after the program was run with those inputs and
   broke. It never says more than those N ticks.

### 26.80 `?.` and `?:` on an Option (X4.8, 2026-12-22)

`a?.b` goes on only when `a` holds something, and `a ?: b` gives `b` when it holds nothing. Both are short for a `match`,
which stays as good a way to write it.

```kon
struct Address {
    city: String
}
struct Player {
    name: String
    score: i64
    home: Option<Address>
}
func shown(player: view Option<Player>): i64 {
    let letters = player?.home?.city.byteLength ?: 0
    return (player?.score ?: 0) + letters as i64
}
func main(): i32 {
    let an = Player { name: String("An"), score: 40, home: some(Address { city: String("Hue") }) }
    let found: Option<Player> = some(take an)
    print(shown(found))
    let name = take found?.name ?: String("guest")
    print(name)
    return 0
}
```

This prints `43` and `An`.

1. **`a?.rest`** is `match a { some(x) => { some(x.rest) } none => { none } }`. The rest of the chain, its arguments
   included, is skipped when `a` is `none`. When `x.rest` is an `Option`, that is the result, never an `Option` of an
   `Option`. When it gives nothing, so does the chain: `door?.close()` is a statement.
2. **`a ?: b`** is `match a { some(x) => { x } none => { b } }`. `b` runs only when it is needed. It may be `return`,
   `return value`, `break` or `continue`.
   When `a` lends a `String` and `b` is a text that lasts (written out, a `str`, a `view str`), the `String` lends its text
   and both sides are a `view str`: `names.get(3) ?: "nobody"`.
3. **Precedence.** `?:` binds looser than arithmetic, shifts and bit operators and tighter than comparisons, and groups to
   the right: `n ?: 0 + 1` is `n ?: (0 + 1)`, and `n ?: 0 > 3` is `(n ?: 0) > 3`.
4. **Ownership.** `a?.b` and `view a?.b` look: a part that is not `Copy` comes out as a `view`. `edit a?.change()` lends
   what is inside to change. `take a?.b` uses the option up, as a call's result in front of `?.` is: the part comes out
   owned and the rest is dropped. `a ?: b` moves a value that is not `Copy` only out of `take a` or a call's result; to look, write
   `view a ?: view b`.
5. **`Result` takes no part**, since its error would be lost: `try` it or `match` it.

Neither form allocates. `?.` cannot be assigned to. What does not fit is `K2-OPTION-001`; everything else (a moved value, a
loan, a type) is the error the `match` would give.

### 26.81 `transaction`: all of it or none of it (X3.4, 2026-12-22)

```kon
import "std/atomic_tx.kon" as tx

struct Shop implements tx.State {
    gold: i64
    stock: List<u64>
    func duplicate(view self): Shop { return Shop { gold: self.gold, stock: self.stock.clone() } }
}
func afford(gold: i64, price: i64): Result<i64, String> {
    if gold < price { return err(String("too poor")) }
    return ok(gold - price)
}
func buy(shop: edit Shop, item: u64, price: i64): Result<i64, String> {
    transaction shop {
        shop.stock[item] -= 1
        shop.gold = try afford(shop.gold, price)
    }
    return ok(shop.gold)
}
func main(): i32 {
    var shop = Shop { gold: 10, stock: list[2] }
    print(buy(edit shop, 0, 4).isOk())
    print(buy(edit shop, 0, 40).isOk())
    print("{shop.gold} {shop.stock[0]}")
    return 0
}
```

This prints `true`, `false` and `6 1`: the second `buy` had already taken the item when it failed.

`transaction shop { }` works on a copy of `shop`, under the same name. At the end of the block the copy takes the state's
place. Leaving before that drops the copy. It is short for `let kept = edit shop`, `var shop = kept.duplicate()`, the
block, and `kept = take shop`; `tx.attempt` with a change of its own stays as good a way to write it.

1. **The list.** `transaction shop, log = edit game.log { }` changes several states together. `NAME = edit place` names a
   state that has a longer path; `transaction self { }` is for a method with `edit self`.
2. **The copy.** A `Copy` type is copied as it is. Any other implements `State` of `std/atomic_tx.kon`.
3. **Ways out.** `try`, `return err(...)` and `return none` undo the block. Any other `return`, and a `break` or `continue`
   that leaves it, are refused: they do not say whether the change stays. Loops inside the block are free.
4. **What would stay is refused.** What was lent to the function to change (an `edit` parameter, `edit self`, a lock's guard)
   may be changed inside only when it is in the list. The function's own locals may change: nobody sees them after an undo.
   A closure that is called inside counts by what it captured, wherever it was made.
5. The state is lent for the whole block, so reading it by another path is a borrow error. An `@ensures` checked at a way
   out reads the state, not the copy.
6. `transaction` is a word only before a name and `{`, `,` or `=`.

What is refused here is `K2-TX-001`. **Not undone:** output, files and sockets, and what is changed behind a `view`
(a `Mutex`, an atomic) or by `unsafe`. A state that threads share keeps `tx.commit`. Not offered in an async function yet.

### 26.82 `handle`: contexts for a block (X3.3, 2026-12-22)

```kon
import "std/outside.kon" as outside

func stamp(): i64 with clock: view outside.Clock { return clock.unix() }
func rest(millis: i64): i64 with clock: edit outside.Clock {
    clock.sleep(millis)
    return stamp()
}
func main(): i32 {
    var clock = outside.manualClock(1000)
    handle edit clock {
        print(rest(500))
        handle later = outside.manualClock(9000) {
            print(stamp())
        }
        print(stamp())
    }
    return 0
}
```

This prints `1500`, `9000` and `1500`, at once: the clock is one for tests.

Inside `handle edit clock { }` a call that needs a context parameter (26.11) gets `clock` for the type `Clock`. It is short
for writing `clock: edit clock` at each of those calls, which stays as good a way to write it.

1. **What a handler is.** `edit NAME` and `view NAME` lend what is there. `NAME = expression` makes a value, or takes a
   loan, that lives as long as the block. Several are separated by commas, and a later one may use an earlier one.
2. **Which one answers.** The one whose type the parameter names, in the nearest block that has one; after those, the
   function's own `with` parameters. An argument written at the call wins over both. Two of one type in one list are refused.
3. **By type and in this block only.** Nothing is looked up while the program runs. A function called in the block that
   needs a clock and does not say `with` does not compile; it never gets another clock in silence. The body of a closure
   starts without handlers.
4. **Loans.** Each call borrows the handler as a written argument would, so its name can be used between calls. A `view`
   handler never serves an `edit` parameter, and the search does not go on past it.
5. A handler that no call in the block asks for is an error: the block would not do what it says.
6. The key of a table (26.13) is not looked up through a handler. Where a handler lends such a table, the table is named.
7. `handle` is a word only before `NAME =`, `edit NAME` or `view NAME`. A record literal at the head needs parentheses, as in `if`.

What is refused here is `K2-HANDLE-001`. Not offered in an async function yet.

### 26.83 `actor` (X3.6, 2026-12-22)

```kon
import "std/actor.kon" as actor
import "std/supervisor.kon" as sup

actor Account {
    gold: u64

    on Deposit(amount: u64) { self.gold += amount }
    on Pay(to: actor.Address, amount: u64) {
        if amount > self.gold { return sup.Outcome.Failed }
        self.gold -= amount
        let _ = here.send(to, AccountMessage.Deposit(amount))
    }
    func restart(edit self) { self.gold = 0 }
}
func main(): i32 {
    var slots = sup.slots(actor.actors<Account, AccountMessage>(list[Account { gold: 9 }, Account { gold: 0 }]))
    let group = actor.office<AccountMessage>(2, 8)
    let _ = group.input().send(actor.at(0), AccountMessage.Pay(actor.at(1), 5))
    while group.input().waiting() > 0 {
        parallelFor(edit slots, 2, accountTurn, view group)
        let report = sup.settle(edit slots, sup.oneForOne(3, 60000, 10, 1000), 0)
    }
    for account in actor.states(sup.children(take slots)) { print(account.gold) }
    return 0
}
```

This prints `4` and `5`. `actor Account { }` declares what an actor of `std/actor.kon` is written as by hand
(ACTORS), which stays as good a way to write it:

- `enum AccountMessage`, with a variant for each handler, holding the types of its parameters;
- `struct Account implements actor.Behavior<AccountMessage>`, with the fields, the methods, and a `receive` that matches the
  message;
- `func accountTurn(slot, group)`, the worker for `parallelFor`. It takes a worker of its own file, so a program that
  starts the actors of another file writes a function that calls `accountTurn`.

1. The members are fields, then handlers and methods in any order. `on NAME(parameters) { }` handles one message; without
   parameters the parentheses are left out. A parameter is a name and a type, and arrives owned.
2. A handler has the state to itself as `edit self`, and `here`, the library's `Here`: `here.send(...)`, `here.address()`.
   Methods do not see `here` unless it is passed to them.
3. A handler that reaches its end waits for the next message. To stop early it returns an `Outcome`: `Running`, `Done` or
   `Failed`.
4. **`restart` puts the fields back.** Without one, each field gets its starting value (§26.156); a field that has none makes `restart` needed, for then only the program knows what a clean state is.
5. `pub actor` makes all three public. An actor has no type parameters, `implements`, `derive` or attributes; its fields
   and methods may have attributes.
6. The file imports `std/actor.kon` and `std/supervisor.kon`, under any names.
7. `actor` is a word only before a name at the top of a file, and `on` only before a name in an actor.

Every check is the one of the long form, at the line in the actor. What only this form can get wrong is `K2-ACTOR-001`.

### 26.84 Builder blocks (X4.9, 2026-12-22)

```kon
struct Page {
    lines: List<String>
    depth: u64
}

@builder("endBox")
func beginBox(p: edit Page, title: view str) {
    label(edit p, title)
    p.depth += 1
}
func endBox(p: edit Page) { p.depth -= 1 }
func label(p: edit Page, text: view str) {
    var line = String("")
    for i in 0..p.depth { line.append("  ") }
    line.append(text)
    p.lines.add(take line)
}
func main(): i32 {
    var page = Page { lines: list[], depth: 0 }
    beginBox(edit page, "Files") {
        .label("one")
        .beginBox("Old") {
            for i in 0..2 { .label("two") }
        }
    }
    label(edit page, "end")
    for line in page.lines { print(line) }
    return 0
}
```

This prints `Files`, `  one`, `  Old`, `    two`, `    two` and `end`. The block stands for these calls, which stay as good a
way to write it:

```kon
beginBox(edit page, "Files")
label(edit page, "one")
beginBox(edit page, "Old")
for i in 0..2 { label(edit page, "two") }
endBox(edit page)
endBox(edit page)
```

1. **Who may have a block.** `@builder("endBox")` on a function or method names the function that closes it: in the same file, or
   the same type for a method, with the same first parameter. A `pub` opener has a `pub` closing function. The closing function
   returns nothing, so that no failure is lost, and takes at most one more parameter, for the value of rule 3.
2. **When it closes.** Where the block ends, and before any `return`, `break`, `continue` or `try` leaves it, as `defer` does
   (section 17). A trap runs neither.
3. **What the opener gives.** Nothing: the block runs. A `bool`: the block and the closing call run only for `true`. Another
   value has to be named, as in `.beginList("files", count, 300) { rows =>`; a closing function with a second parameter gets it,
   by `view` or as a `Copy` value.
4. **`.name(arguments)`** calls `name` on what the block builds. After `w.begin(edit u)` it is `w.name(edit u, arguments)`,
   after `begin(edit u)` it is `name(edit u, arguments)`, and after `page.element("p")` it is `page.name(arguments)`. Inside
   blocks in blocks it means the nearest. A function that asks for `view` gets `view`; one that asks for `edit` is refused if
   the head lends `view`.
5. **What is built** is a name or a field path, lent as the first argument, because it is lent again at each call. It cannot be
   moved while the block is open, and no loan of it may last over a `.name(...)` that changes it.
6. **No name in between.** A `let`, `var` or parameter in the block that has the name of the module, the value or the function
   that `.name` stands for is refused. A block never quietly builds something else.
7. The block is ordinary code in its place, not a closure, and nothing is allocated for it. Inside a closure written in the
   block, `.name(...)` is refused: the closure captures what it needs and calls it in full.
8. The `{` stands on the line of the call. Such a block is a statement; it has no value.

What is refused here is `K2-BUILDER-001`. An opener has no type parameters yet, and an async or const function or a `defer` cannot hold a
block yet.

### 26.85 Macros (X4.10, 2026-12-22)

```kon
macro require(condition: expr, code: expr) {
    if !condition {
        print(textOf(condition))
        return code
    }
}
macro swap(left: edit place, right: edit place) {
    let held = left
    left = right
    right = held
}
macro larger(a: expr, b: expr) => if a > b { a } else { b }

func open(width: i64): i32 {
    try require!(width > 0, 4)
    return 0
}
func main(): i32 {
    print(open(-3))
    let held = larger!(3, 7)
    print(held)
    var one = 1
    var two = 2
    swap!(edit one, edit two)
    print("{one} {two}")
    return 0
}
```

This prints `width > 0`, `4`, `7` and `2 1`. A macro is a template: the call becomes its text with the arguments in it, and
that text is checked like any other code, for types, ownership, loans, failures and `@noalloc`. A function is the first
choice. A macro is for what a function cannot do: leave the function that calls it, take a block, show the text of an
argument, or declare something.

1. **A macro** is `macro NAME(parameters)`, with `=> expression` or `{ statements }`, at the top of a file; `pub` makes it
   usable elsewhere, as `module.name!(...)`. A body that begins with a declaration makes declarations, and is called at the
   top of a file.
2. **Parameters.** `expr` is a value; `expr...` any number of them; `view place`, `edit place` and `take place` something
   with a name, for which the call writes `view`, `edit` or `take`; `type` a type; `name` a word; `block` the block after the
   call. Arguments go by their order.
3. **What a call shows.** A template that can leave the function (`return` or `try`) is called with `try`. It may change only
   an `edit place` and move only a `take place`. An argument that calls something is refused where the template uses it more
   than once. A `break` or `continue` cannot leave the template.
4. **Names.** What the template binds is new at each call, so it never meets a name of the caller. Every other name means
   what it means in the macro's own file, also when that file is not imported at the call; a `pub` macro uses only what is
   `pub`. A call where a name of the caller would be meant instead is refused.
5. **`unsafe`.** A template with `unsafe` is called in an `unsafe { }` block, so the call counts for `--trust-report`,
   `--safe-only` and `kon lint`. A template of declarations cannot hold it.
6. **For each argument.** `for x in items` over an `expr...` is written out once for each, and `f(items)` or `list[items]`
   takes all of them. `textOf(x)` is the text of an argument as it stands in the file.
7. **Expansion ends and computes nothing.** Macros cannot lead back to themselves or go more than 100 deep, a program cannot grow by more than 16 MiB,
   and a template has nothing that could read a file, the network or a clock.
8. **Errors** in an argument are shown there. Those in the template's text are shown at the call, with the line of the macro.
   `kon expand FILE` prints a file with its macros and actors written out, for reading.

`K2-MACRO-001` is a macro or a call that is not formed right, `K2-MACRO-002` one that would hide something. In text in
quotes (`"{x}"`) only a `name` parameter can stand; bind an `expr` with `let` first.

### 26.86 Short functions and sections (X4.18, 2026-12-22)

```kon
import "std/array.kon" as arr

struct Rule {
    name: str
    test: Func<i64, bool>
}
func apply(f: Func<i64, i64>, x: i64): i64 {
    return f(x)
}
func main(): i32 {
    print(apply(x => x * 2, 5))
    print(apply((+ 1), 5))
    let xs: List<i64> = list[4, 1, 3]
    let order = arr.gradeBy(view xs, (a, b) => a < b)
    let sums = arr.scan(view xs, 0, (+))
    print("{order[0]} {sums[2]}")
    let rule = Rule { name: "even", test: n => n % 2 == 0 }
    let test = rule.test
    print(test(4))
    return 0
}
```

This prints `10`, `6`, `1 8` and `true`. `x => x * 2` is the function `func(x: i64): i64 => x * 2` with the types that its place
asks for. The long form always works, and is the one to learn first.

1. **Forms.** `x => value`, `(a, b) => value` and `() => value`; a block `{ ... }` may stand for the value, and gives what it
   returns. `(* 2)` is `x => x * 2` and `(+)` is `(a, b) => a + b`, for every operator between two values except `?:`, `as` and `..`.
2. **The types come from the place**: a parameter, a field, an element, a variable with a type or a result. In the call of a
   generic function the other arguments say them wherever they stand, and so does its `where`: with `I: Iterator<T>` and an
   iterator of `i64`, T is `i64`. Nothing is taken from a later line. A type that nothing says is an error that shows the long form.
3. **The result may be left to the body** when a generic function asks for any result and the body shows its type: a value, a
   field, arithmetic, a struct, a call. Otherwise the long form says it.
4. **Captures are written out**, `capture(k) () => k * 3`, as in the long form. A `Func` keeps nothing from around it, so a
   function that goes into one cannot capture, and a name of the function around it is refused.
5. **`(- 1)` is a number and `(*p)` reads a pointer.** Write `x => x - 1`, and `(* 2)` with a space.
6. **It is checked like the long form**: ownership, loans, `@noalloc` and what a function may change. It makes the same code.

`K2-SHORT-001` is a short function that does not fit its place or whose types are not known.

### 26.87 The pipe `x |> f(a)` (X4.15, 2026-12-22)

```kon
func add(x: i64, y: i64): i64 {
    return x + y
}
func check(x: i64): Result<i64, String> {
    if x > 9 {
        return err(String("too much"))
    }
    return ok(x)
}
func total(x: i64): Result<i64, String> {
    let sum = x + 1
        |> add(2)
        |> try check()
        |> add(3)
    return ok(sum)
}
func main(): i32 {
    print(total(4) |> valueOr(0))
    print(total(8) |> valueOr(0))
    3 |> add(4) |> print
    return 0
}
func valueOr(r: Result<i64, String>, other: i64): i64 {
    return match r {
        ok(v) => { v }
        err(_) => { other }
    }
}
```

This prints `10`, `0` and `7`.

1. **Meaning.** `x |> f(a)` is the call `f(x, a)`, and `x |> f` is `f(x)`: what is on the left becomes the first argument, with
   its word, so `take xs |> sorted()` is `sorted(take xs)`. A pipe goes from left to right: `x |> f() |> g()` is `g(f(x))`.
2. **What the call refuses**, the pipe refuses: a move without `take`, a change without `edit`, a lost error, a foreign function outside
   `unsafe`. The code is the same, and an error or a trap in a stage names the line of that stage.
3. **A stage is one call** of a function, `module.name`, `Type.name` or `value.name`, with its type arguments and its other
   arguments. `try` or `await` stands before the stage it belongs to. A stage with something after it, as in `x |> f() + 1` and
   `x |> f().size`, is refused; `(x |> f()) + 1` says it. A macro and a closure are not stages.
4. **Precedence.** `|>` binds loosest of all operators, also after `..`, and tighter than the `=>` of a short function:
   `1 + 2 |> f()` is `f(1 + 2)`, and `x => x |> f()` is a function that pipes.
5. **Lines.** A line that begins with `|>` goes on with the one before, over blank lines and comments, and so does the line after a `|>`.
6. **An async function** awaits a stage where it awaits a call: as the last stage of a `let` or of a statement.

### 26.88 Parts of a vector struct, `v.xy` (X4.11, 2026-12-22)

```kon
struct Vec2 derive(Copy, Swizzle) {
    x: f32
    y: f32
}
struct Vec3 derive(Copy, Swizzle) {
    x: f32
    y: f32
    z: f32
}
func main() {
    var position = Vec3 { x: 1.0, y: 2.0, z: 3.0 }
    let ground = position.xz
    print("{ground.x} {ground.y}")
    position.xz = position.zx
    position.xy = Vec2 { x: 7.0, y: position.x }
    print("{position.x} {position.y} {position.z}")
}
```

This prints `1 3` and `7 3 1`. The methods of `derive(Swizzle)` (§26.44) are also written without parentheses, and on the left of `=`.

1. **Reading.** `v.zyx` is `v.zyx()`: a new vector, with the same code. It stands wherever a value does, also after a call, an index or
   `?.`, and more parts may follow: `v.xyz.zy`.
2. **Writing.** `v.xz = w` takes the type that `v.xz` has. `w` is evaluated first, then the place of `v` once, then each letter's field
   is written, so `v.xz = v.zx` swaps. A letter written twice is `K2-SWIZZLE-002`; `v.xy += w` is refused. `v` has to be a place the
   function may change, and a view of it that lives is a conflict, as for `v.x = 1.0`.
3. **Not a place.** The parts are a value: `view v.xy`, `edit v.xy`, `v.xy.x = 1.0` and `v.xyz.xy = w` are refused. A `view` parameter
   takes `v.xy` as it takes any value.
4. **Own names come first.** A field is always itself, and a method the struct declares by hand still needs its `()`. Where the method
   cannot be called, in another file when the smaller struct is not `pub`, the parts cannot be read or written either.

Arrays of 2 to 4 elements have their own form (§26.47).

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/swizzle`, and `v2/compiler/tests/compact/swizzle.js`.

### 26.89 Numbers with units, `16.ms` (X4.19, 2026-12-22)

```kon
import "std/units.kon" as units

func turn(angle: units.Degrees = 90.deg): f64 {
    return angle as f64
}
func main() {
    let frame = 16.ms
    print((frame + 4.0) as f64)
    print(turn())
    print(units.pagesToBytes(2.pages) as u64)
}
```

This prints `20`, `90` and `8192`. In `std/units.kon` stands `@unit("ms")` before `pub distinct type Millis = f64`.

1. **Meaning.** `16.ms` is `16.0 as Millis`: the number, with the type that has the unit. Nothing of it is left in the machine code.
   The rules of a distinct type hold (§26.37): `16.ms + 5.m`, `16.ms < 5.m` and `let t: f64 = 16.ms` are type errors, `as` puts a unit
   on or takes it off, and no unit is turned into another by itself.
2. **Where a unit is known.** In the file of its type, and in a file that imports that one when the type is `pub`. The file is the one
   the number is written in, also for a default value or a macro. No type with the unit, or two types with it, is `K2-UNIT-001`; for
   two the error names both.
3. **Only a number written out has a unit.** `n.ms` is a field and `16.ms()` a method call, as before. `-90.deg` is the number -90 with
   its unit. `2.0e5` is a float; `2.e5` is 2 with a unit `e5`.
4. **Whole numbers and fractions.** A whole number fits a unit over a float. A fraction does not fit a unit over an integer, `0x10` does
   not fit one over a float, and a number outside the type or its range is refused.
5. **Constants.** `const PAGE: Bytes = 4096.bytes` holds for a type over an integer. The length of an array, the bound of a range type
   and a const argument are numbers without a unit: `4.kb as u64`. A `match` arm takes no unit.
6. **The mark** `@unit("ms")` holds one name and stands before a `distinct type` without parameters, which may have several. One
   file gives a unit to one type.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/units`, and `v2/compiler/tests/compact/units.js`.

### 26.90 Free functions as methods, `a.f(b)` (X4.16, 2026-12-22)

```kon
func atLeast(xs: view List<i64>, least: i64): List<i64> {
    var out: List<i64> = list[]
    for x in xs { if x >= least { out.add(x) } }
    return out
}
func mapped(xs: view List<i64>, f: Func<i64, i64>): List<i64> {
    var out: List<i64> = list[]
    for i in 0..xs.length { out.add(f(xs[i])) }
    return out
}
func double(x: edit i64) {
    x *= 2
}
func main() {
    let ages = list[12, 34, 56]
    let long = mapped(atLeast(ages, 30), x => x + 1)
    let short = ages.atLeast(30).mapped(x => x + 1)
    print("{long[0]} {short[0]}")
    var n = 4
    (edit n).double()
    print(n)
}
```

This prints `35 35` and `8`. Both forms stay; neither is a finding of `kon lint`, and `kon fmt` keeps the one that is written.

1. **Meaning.** `a.f(b)` is `f(a, b)`: the same checks, the same machine code. Default values, names, contexts, type arguments, `try` and
   a short function as an argument work as in the long form.
2. **A method comes first**: one of the type, of its bounds or of the language, also when this file may not call it or a bound of it
   does not hold, and then a field. Only when `a` has nothing named `f` is a function looked for. A number written out is an `i64` or an `f64` there: `(8).half()`.
3. **One file.** The function is one of the file the call is written in, or a public one of a file that this one imports, and its
   first parameter takes the type of `a`; a `view str` takes a `String` (26.133). When two files have such an `f`, the call is `K2-OVERLOAD-001`, which names both; so a new
   import can stop a call and never turn it to another function. Among functions of one file the arguments choose, as in the long form.
   What a macro writes looks in the macro's file.
4. **The value is written as a first argument.** `(edit a).f(b)` changes `a` and `(take a).f(b)` uses it up; without the word the call
   is refused where `f(a, b)` is.
5. **In a generic function** a value of a type parameter `T`, or a `Box<T>`, has the methods of its bounds and no others: `T` may have an `f` of its
   own, which is not known there. The call is `K2-OVERLOAD-001`; `f(a, b)` says what is meant.
6. **The type of the value** has to be known from the text before the dot, as for a method. A number written out has none: `f(8)`,
   or a name first. A text written out is a `str`: `"a,b".split(",")`.

An `async` function is awaited in the long form, `await f(a)`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/free`, and `v2/compiler/tests/compact/free.js`.

### 26.91 Operators over whole lists, `.+ .- .* ./` (X4.17, 2026-12-23)

```kon
func main() {
    var pos: List<f32> = list[1.0, 2.0]
    let vel: List<f32> = list[2.0, 4.0]
    let dt: f32 = 0.5
    pos .= pos .+ vel .* dt
    print("{pos[0]} {pos[1]}")
    pos .+= vel .* 0.75 .+ dt
    print("{pos[0]} {pos[1]}")
}
```

This prints `2 4` and `4 7.5`. The loop written out and the functions of `std/simd` stay; none of the three is a finding of `kon lint`.

1. **Meaning.** `out .= a .* k .+ b` is one loop, `out[i] = a[i] * k + b[i]` for every element of `out`, however long the expression is. Each element
   has the bits the plain operators give: integers wrap, floats are strict, `./` on integers traps on a zero. `out .+= e` is `out .= out .+ (e)`,
   and so are `.-=`, `.*=` and `./=`. `.+ .-` bind as `+ -` do and `.* ./` as `* /`; a line may begin with one of them.
2. **Operands.** An operand is a list, a slice or an array of the target's number type, or one number of that type. Each is evaluated once, from
   left to right, before the loop, and then the place of the target. Elements are plain numbers: no `bool`, no unit or range type, no type parameter.
3. **The target** is a place that holds a list, an edit slice or an array and may be changed, or a call that gives an edit slice:
   `out.editSlice(0, n) .= a`. It keeps its length.
4. **The lengths** are compared once, before the loop, for every operand that has elements. One of another length traps with the line it stands in;
   two arrays whose lengths are known not to be the same are a compile error.
5. **The target as an operand** is read through the one loan of the target when it is written with the same words: element `i` is read before it is
   written, and no other element is touched. Any other way to elements of the target is `K2-BORROW-001`, as two arguments of one
   call are: a slice of it, another row of the same list of lists, a place whose index is a call.
6. **No allocation.** The statement may stand in a `@noalloc` function.
7. **Only in this statement.** Anywhere else these operators are `K2-EACH-001`, as nothing says where the result goes. So is a plain operator
   on a list inside it: `(a .+ b) * 2.0`.
8. **Lanes.** `f32`, `i32` and `u32` run eight elements at a time, then four, then one by one, as `std/simd` does. The others, integers that are divided, arrays
   and lists in an arena run one by one.

A `const func` and a `@diff` function do not take the statement, and a shader does not take it for a buffer; they take the loop.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/each`, and `v2/compiler/tests/compact/each.js`. Speed: `benchmarks/v3/each/run.js`.

### 26.92 Patterns that ignore order, `any [...]` (X4.21, 2026-12-23)

```kon
func name(hand: [i64; 5]): i64 {
    return match hand {
        any [n, n, n, m, m] => { 100 * n + m }
        any [n, n, n, ..] => { n }
        _ => { 0 }
    }
}
func main() {
    print(name([3, 5, 3, 5, 3]))
    print(name([7, 1, 7, 2, 7]))
    print(name([1, 1, 2, 2, 3]))
}
```

This prints `305`, `7` and `0`. The loops written out stay, and neither is a finding of `kon lint`.

1. **Meaning.** `any [p, q, ..]` matches an array when each of its patterns can take an element of its own, wherever it stands. `..` at the end
   says that some elements may be left over; without it there are as many patterns as elements.
2. **Names.** A pattern binds what it binds in an array pattern. A name that stands again in the same `any [...]` asks for an equal value, and has
   an integer type, `bool`, or an enum without values. Elsewhere a guard compares.
3. **Which way is taken** is fixed: the first pattern takes the lowest place it can, then the second, and so on, and goes on to its next place only when
   the later ones find none. It does not depend on the build.
4. **The guard** belongs to the search: it is asked for each way in that order, until one holds. It may not move what is outside, as in a loop.
5. **The work has a bound** known when compiling: `k` patterns for `n` elements stand in `n * (n-1) * ... * (n-k+1)` ways, and more than 5040
   are an error. So the length of the array is a number, not a parameter.
6. **Copies.** The elements are `Copy`, the array is read once, before the first arm, and what an arm binds are copies: the body may change the array.
   `match edit xs` and `edit` before a name are refused.
7. **Never complete.** Such an arm covers nothing by itself: the arms after the last one cover every case, as `_` does.
8. **Where it stands.** `any [...]` is the whole pattern of an arm of a `match`, not a part of another pattern and not one of `let ... else`. `any` is a word only there, before `[`.
   What is refused here is `K2-ANY-001`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/any`, and `v2/compiler/tests/compact/any.js`.

### 26.95 `@schedule`: how a loop nest runs (X1.1, 2026-12-22)

`@schedule(...)` stands before `func name(out: edit List<T>, ...)` whose other parameters are `view` lists and single numbers and whose body is one nest of up to four `for` loops, each the only thing in the one around it, over ranges of `u64` made of parameters, `list.length` and constants. The innermost body ends with the nest's one store, `out[...] = ...` or `out[...] op= ...`; an index is a sum of loop variables times sizes, sizes and constants. It is optional: without it a nest runs as written. SCHEDULES.md is the guide.

- **Schedule.** `order(i, k, j)` names every loop from the outside in. `tile(i, 64, k, 64)` puts loops over blocks of 2 to 1048576 rounds outside, in that order. `vector(j)` runs the innermost loop in groups of eight `f32`, `i32` or `u32` values, or four `f64` values for `+`, `-`, `*` and `/`. Leftover rounds run one by one. The file imports `std/simd.kon` and the loop counter cannot be a lane value. Lists of `u8` allow scalar schedules. `parallel(i)` runs the outermost loop, or the first blocks, over `parallelRows` (§26.35). Each stands there at most once.
- **Meaning.** The function gives, for every input, the bits the plain nest gives, and stops at the same element with the same report. Sums of floats are not added in another order.
- **Proof.** z3 decides, within a fixed amount of work, that every round is run once and no other, that a round reads, computes and writes the same, that rounds which use one element, one of them writing it, keep their order and do not run at the same time, and that no index is outside its list. When one of these does not hold or is not decided, or z3 is missing (`KON_Z3`), the build stops with `K2-SCHEDULE-001`; for the order it names both rounds and the element. There is no fallback. With `--check-overflow` (§1.4) `vector` needs, as `@multi` does (§26.59), elements whose calculations are shown to fit, or `@wraps`.
- **Sizes.** The last point needs sizes that fit the lists. The program asks that first; when they do not fit, or a size is above 2^31 (2^20 with three factors in an index, 2^15 with four), the plain nest runs.
- **Refused** with `K2-SCHEDULE-001`: a second store, bounds that depend on another loop, an index that goes down with a loop or that only an `if` reads, `return`, `break` and `continue`, generic functions, and a `KON_UNITS=1` build.
- A nest scheduled by hand is proved the same way: `name__fits` with `@schedule` alone, `name__plain`, and `name`.

Tests: `v2/compiler/tests/schedule.js`.

### 26.96 Saved state brought up to date step by step (X4.20, 2026-12-22)

`@saved(first, second, ...)` stands before a struct that is not generic: the state a program saves today. It names functions of the same
file, the oldest first, each from one version of the state to the next (`func(old: State1): State2`). `@saved` alone is a state without
older versions. Guide.

1. **The chain is checked.** Each step starts at the type where the one before it ended, no two start from one type, none starts
   at the struct, and the last ends at the struct. The struct and every version can be kept: no raw pointer, `str`, function, borrow or lock at
   any depth (the rule of a hot-reload state), and no range type with a `where` condition (§26.74), which is code that reading a save does not run. No two versions have the same table. Anything else is `K2-SAVED-001`.
2. **Two functions are declared** in the file, `pub` when the struct is: `keepState(state: view State): Result<List<u8>, saved.Refused>` and
   `openState(data: view List<u8>): Result<State, saved.Refused>`, with the struct's name after `keep` and `open`. The file imports `std/saved.kon`.
3. **A save's version is its table**: the state schema of §26.62 and §26.66, made by the same function of the compiler. A save is read
   as the version whose table is the same byte for byte, then taken through the steps that follow it. Any other save is refused
   with a reason, and nothing is made of it: not a save, damaged, from a newer version, of an unknown version.
4. **Reloads and images.** When the state of a hot-reload library is `@saved` and the state to take over has the table of one of
   its versions, the steps make the new state from a copy of the old, in place of point 2 of §26.66. A library with `save` and `load`
   goes on using those, and a state of no known version goes by name as before.
5. **`value as *T`** in `unsafe` is the address of what `value: view T` shows. A `view str` or a `view dyn I` has none, and another pointer type is
   `K2-TYPE-002`. Like every raw pointer it keeps nothing alive.

`savedSchema<T>()` gives the table of T as hex digits; it is there for `std/saved.kon`.

### 26.97 Unfinished features (X6.14, 2026-12-22)

1. **A feature that is not finished** may be in the compiler, in a list of its own. A program that uses it is refused with `K2-PREVIEW-001`, which names
   the feature and its flag, unless the build or the check has `--preview NAME`. `kon preview` lists the open ones. Guide.
2. **No flag turns a check off** or makes one weaker. A flag only lets the compiler go on where it would refuse the unfinished feature itself.
3. **The flags are part of the build key.** Nothing built or proved with a flag is taken by a build without it.
4. A program that uses no unfinished feature is the same bytes with any flags. A name that is not open is `K2-USAGE`; the name of a feature that
   was finished since is accepted and does nothing.

### 26.98 What a real run showed (X1.12, 2026-12-22)

A counting build counts how often each function ran and which way each branch went; a later `--kon-opt` build arranges the program by it.
Guide.

1. **`--kon-opt --pgo-gen`** makes a counting build. The program writes `OUTPUT.konprof` in the folder it runs in when it ends, or the file
   named in `KON_PROFILE_OUT`. Runs of the same build add up in one file; the file of another build is written over. One that listens with
   `std/profiler.kon` (§26.65) hands over its counts so far: `kon profile live PORT --counts FILE`.
2. **`--kon-opt --pgo-use=FILE.konprof`** uses the counts, and says for how many functions it has some and how many changed since.
3. **No result depends on a count.** Counts choose between ways of making the same code: which call becomes a part of its
   caller, which block follows which, which value has a register, and which functions lie behind the others.
   A way never taken stays, every check stays, and `--kon-opt-validate` proves such a build like any other. A stale or a wrong
   file costs speed at most.
4. **What changed is left out, function by function.** A function's counts are used only when the hash of its own syntax tree (§26.60's, without
   layout, comments and the names of locals) and its number of branches are those of the counting build. The name of a function holds its file's
   path from the program's folder, so a file is good in another checkout.
5. **The same source and the same file give the same bytes.** Without `--pgo-use` a build is what it is without this section.
6. A file that is missing, cut off or not one of these is refused with `K2-PROFILE` or `K2-TUNING`, and no program is made. So are `--pgo-gen` for a
   library, and either flag with `--hot-reload`, `--race`, `--trace-failure` or `--prove`. clang's `.profdata` and `.profraw` go with `--release` and
   `--max-perf` only.
7. **Limits.** Threads that count one branch at once lose some counts. A program that ends in a trap or is killed writes no file. The ways of a jump
   table are not counted. The samples of `kon profile live` without `--counts` are not used.

### 26.99 A full stack, and calls at the end (X1.13, 2026-12-23)

1. **A full stack is a trap.** A Windows program whose stack is full says `trap: stack overflow at FILE:LINE` and the
   calls that led there, up to 64, then ends with the status of every trap. What it printed before is not lost. This holds in every kind of build,
   for the first thread and for every thread of the standard library. A build without line numbers (`--release`, `--no-debug-traps`) says `trap: stack overflow`.
   - The line is that of the call, or of the function, that found no room. Which one that is depends on where the system put the stack.
   - The trap ends the process: `std/live_guard.kon` does not catch it.
   - A library (`--shared`, `--hot-reload`) installs nothing: its host decides. A thread some other library started is reported too, with less room for the report.
   - Not yet: Linux, Android and the web, where the system or the engine ends the program in its own words.
2. **Calls at the end take no stack with `--kon-opt`**, as with `--release`. A function whose last act is a call of itself goes back to its start.
   `return n + f(n - 1)` counts as well when what is joined is an integer sum, product, `&`, `|` or `^`. Functions that call each other in a ring, each as
   its last act, jump. The default build and `--fast-dev` keep every call, so the trace of a trap names each one.
   - A `defer`, a value that still has to be freed, or a local whose address went anywhere stands after the call, so such a call is not the last act and takes
     stack in every build. Whether a call qualifies is no promise of the language: `@tailcall` makes it one.
   - The trace of a trap in such a build shows one call where there were many.
3. **`@tailcall` makes each call at the end a jump**, in every kind of build and on every target, or the build stops with `K2-TAIL-001`.

   ```kon
   @tailcall
   func even(n: u64): bool {
       if n == 0 { return true }
       return odd(n - 1)
   }
   @tailcall
   func odd(n: u64): bool {
       if n == 0 { return false }
       return even(n - 1)
   }
   func main() { print(even(3000000)) }
   ```

   This prints `true`, also in the default build.
   - A call is at the end when the function returns what the call gives, or nothing where the call gives nothing. Every such call of a Kon function, or of a function
     value, has to be a jump. A call of a C function and of what is built in stays a call, since it does not call back.
   - **Nothing may be left to do after the call.** A `defer`, a value that is still freed, an `@ensures` and an `@invariant` are each refused by name. `take` hands a
     value over; what is made in a function of its own, or inside an `if`, has ended by then.
   - **The call is handed no borrow of a local**, which ends with this function. Borrows the function was given itself may be handed on.
   - What is called takes the same parameter types in the same order and gives back the same type. It need not be `@tailcall` itself.
   - A result that does not fit in registers (more than three whole numbers or four floats, or 32 bytes and more) comes only from a Kon function called by its name,
     and below 32 bytes that one has to be `@tailcall` too.
   - Refused besides: a call through `dyn` or of a closure, a parameter that holds an array of four or eight 32-bit numbers, and a function without a call at its end.
     On `@boundary`, on `@interrupt`, on an `async func` and on a struct the attribute is an error.
   - A raw pointer to a local is not followed: handing one on is as wrong as returning it.
   - `@tailcall` says nothing about a function that is called and is not marked. The trace of a trap shows the last function in place of those that jumped to it.
4. **What was printed before a stop is there**, in every kind of build of a Windows program, also where a trap says nothing (`--release`, `--max-perf`, `--no-debug-traps`) and
   where the words go to a file or another program. Until 2026-12-30 such a build lost them. A library installs nothing here either.

### 26.100 Several cases and ranges in one pattern (X4.22, 2026-12-23)

```kon
enum Key {
    Left
    Digit(i64)
    Pad(i64)
}
func read(key: Key): i64 {
    return match key {
        Key.Digit(n) | Key.Pad(n) => { n }
        Key.Left => { -1 }
    }
}
func grade(points: u8): str {
    return match points {
        0..50 => { "again" }
        50..90 => { "good" }
        90.. => { "excellent" }
    }
}
func main() {
    print(read(Key.Pad(7)))
    print(grade(50))
    print(grade(255))
}
```

This prints `7`, `good` and `excellent`. One arm for each case stays, and neither is a finding of `kon lint`.

1. **Alternatives.** `p | q` fits what `p` or `q` fits, tried from left to right. It stands wherever a pattern stands: in an arm, inside another pattern, in
   `any [...]`, before the `=` of `if` and of `let ... else`. `|` at the end of a line or at the start of the next goes on with the pattern. A pattern has no
   arithmetic, so it is never the operator.
2. **Names.** Every alternative gives the same names, each with one type, and with `edit` in all or in none. What an alternative that moves leaves in the value is
   dropped before the body of its arm.
3. **Ranges.** `lo..hi` fits `lo <= n && n < hi`; `lo..` has no upper end and `..hi` no lower one. The ends are numbers or constants (§26.126), of the type of the value,
   which is an integer, a `distinct type` of one, or a float. A range that holds no number is an error.
4. **Every case is covered** as if each number stood in an arm of its own: `0..50`, `50..90` and `90..` are complete for a `u8`. An error says what is missing, also deep
   inside a pattern: "nothing takes `50..60`". Ranges of a float never cover every case, since `NaN` is in none.
5. **Nothing is written in vain.** An arm or an alternative whose values are all taken by what stands before it is an error (`K2-MATCH-002`) when a range, an
   alternative or a constant has a part in it.
6. **The guard** is asked once, for the first alternative that fits. When two alternatives can fit one value and give a name different parts of it, a guard is an error.
7. **Limits.** The patterns of one arm that move something fit in at most 64 ways. In a shader an alternative has no `edit` name.
   What is refused here is `K2-PAT-001`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/choice`, and `v2/compiler/tests/compact/choice.js`.

### 26.101 Struct patterns with short fields (X4.23, 2026-12-23)

```kon
struct Ball {
    name: String
    x: i64
    r: i64
}
func size(ball: view Ball): i64 {
    return match ball {
        Ball { r: 0, .. } => { 0 }
        Ball { r: 1..5, x, .. } => { x }
        Ball { r, name: _, x: _ } => { r * r }
    }
}
func main() {
    let ball = Ball { name: String("red"), x: 4, r: 9 }
    print(size(view ball))
    let Ball { name, r, .. } = take ball
    print("{name} {r}")
}
```

This prints `81` and `red 9`. The pattern with each field written as `x: pattern` was there and stays, and neither is a finding of `kon lint`.

1. **Fields.** `x` alone is `x: x`: the field `x` in a name like it. `edit x` is `x: edit x`, which lends the field to be changed. A field stands once, in any order.
2. **The rest.** `..` at the end stands for all other fields. A pattern that has a field alone, and one that is the whole of a `let` without `else`, names every field or
   ends with `..`, and an error says which are missing. A pattern that writes each field as `x: pattern` in an arm may leave fields out, as before.
3. **In a `let`.** `let P { x, y } = value` gives the names to the statements after it. A pattern that does not take every value needs `else`, as every such `let`. The pattern
   stands before the `=` of an `if` too.
4. **What moves** is as for tuples. `take value`, or a value nobody has, gives each part to its name, and the parts without one are dropped once, after the arm or at the end of
   the block. Otherwise the names are copies and views.
5. **A `@no_drop` struct** is taken apart only by its own methods that take `self`. Elsewhere it would end without a call that ends it.
6. **A name stands once** in a pattern, also in a tuple. `any [...]` is the exception: there it asks for an equal value.
   What is refused here is `K2-PAT-001`.

In an editor, renaming the name writes `x: new`, and renaming the field writes `new: x`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/parts`, and `v2/compiler/tests/compact/parts.js`.

### 26.102 `while` with a pattern (X4.24, 2026-12-23)

```kon
func main() {
    var tasks = list["paint", "saw", "plan"]
    while some(task) = tasks.pop() {
        if task == "saw" { continue }
        print("{task}, {tasks.length} left")
    }
}
```

This prints `plan, 2 left` and `paint, 0 left`. The long form is `while true { match tasks.pop() { some(task) => { ... } _ => { break } } }`, and the compiler sees the same
program for both.

1. **Each turn** asks for the value again and then compares it with the pattern. The names are there for one turn. The first value that does not fit ends the loop.
2. **Ways out.** `continue` goes to the next question, and `break`, `return` and `try` leave as in any loop. `@decreases` may stand before it.
3. **The pattern** is any pattern: variants, alternatives, ranges, tuples, structs. One that takes every value would never end the loop, so it is `K2-MATCH-002`, which
   names `while true`.
4. **What moves** is as in a `match`. The parts of a value that nobody else has belong to the turn and end with it, and a value that does not fit is dropped before the
   program goes on. `take x` as the value needs a new `x` before the next turn.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/turns`, and `v2/compiler/tests/compact/turns.js`.

### 26.103 A struct like another one (X4.25, 2026-12-23)

```kon
struct Style implements Copy {
    size: i64
    bold: bool
    gap: i64
}
struct Note {
    title: String
    tags: List<String>
    pinned: bool
}
func main() {
    let plain = Style { size: 12, bold: false, gap: 4 }
    let head = Style { size: 20, bold: true, ..plain }
    print("{head.size} {head.gap} {plain.size}")
    var note = Note { title: String("draft"), tags: list[String("a")], pinned: false }
    note = Note { title: String("final"), ..take note }
    print("{note.title} {note.tags.length}")
}
```

This prints `20 4 12` and `final 1`. The long form names every field and stays: `Style { size: 20, bold: true, gap: plain.gap }`.

1. **Copies.** `..p` stands last in the braces, once, and gives the fields that are not written. `p` is only read, so each of those has to be `Copy`. For one that is not, the
   error names it and shows `..take p`.
2. **Moves.** `..take p` moves the fields that are left and uses `p` up. So does a value nobody has, as in `..make()`. What a written field held in `p` is dropped once, after the
   new value is made. An `edit` field is a loan and does not go along.
3. **Order.** The written values are worked out as they stand, then `p`. One that leaves the function, such as `try f()`, leaves `p` as it is.
4. **The type** is that of `p`, with its arguments. A generic name without them takes them from `p` when `p` is a name or a part of one. `@invariant` is not
   asked of the new value, as of no other literal (§26.38). A `@no_drop` struct is made from an old one only in its own methods that take `self`; anywhere else `..p` and
   `..take p` are `K2-DROP-001`.
5. **What is refused** besides, as `K2-UPDATE-001`: `..p` when every field is written, or when only `@ghost` ones are left. Otherwise a `@ghost` field goes along.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/like`, and `v2/compiler/tests/compact/like.js`.

### 26.104 A loop with a name (X4.26, 2026-12-23)

```kon
func main() {
    let rows = list[list[3, 5, 4], list[7, 2], list[9, 1, 8], list[6]]
    rows: for i in 0..rows.length {
        for x in rows[i] {
            if x == 1 { break rows }
            if x % 2 == 0 {
                print("row {i} has {x}")
                continue rows
            }
        }
        print("row {i} is odd")
    }
}
```

This prints `row 0 has 4` and `row 1 has 2`, and stops in the third row. The long form notes the way in a variable and asks it after the inner loop; it stays.

1. **The name** stands before `for` or `while` on the same line, `name: while ...`, after `@decreases` when there is one. `break name` and `continue name` mean that loop from
   anywhere in it, also in `a ?: break name`. Without a name they mean the innermost loop, as always. The name is no variable: one of the same name can stand beside it.
   A `for` evaluates its collection, iterator or range bounds before its own loop and label become active. In `for n in names() ?: continue { ... }`,
   a missing collection continues the enclosing loop. With no enclosing loop this is an error. The same rule applies to `break`.
2. **What is passed** on the way is run as for `return`, from the inside out: each `defer`, the closing function of a builder block, the frees, and the ends of borrows. A
   value that is moved before the way out is gone after it.
3. **Where it goes.** `break name` goes on behind the loop, and `continue name` with its next round. A `@decreases` is asked there too. In a shader and in a function with `@diff`
   the same rounds are run.
4. **What is refused**, as `K2-LOOP-001`: a name that no loop around has, and one that a loop around has already. A closure has loops of its own. A `defer` leaves no loop
   (`K2-DEFER-001`), a `transaction` is not left this way (`K2-TX-001`), and a macro does not leave a loop of its caller, though a block given to it may (`K2-MACRO-002`).

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/outer`, and `v2/compiler/tests/compact/outer.js`.

### 26.105 The index beside the element (X4.27, 2026-12-23)

```kon
func main() {
    let names = list[String("ada"), String("kurt")]
    for i, name in names { print("{i} {name}") }
    var steps: List<i64> = list[10, 20, 30]
    for i, edit step in steps { step += i as i64 }
    print("{steps[0]} {steps[1]} {steps[2]}")
}
```

This prints `0 ada`, `1 kurt` and `10 21 32`. The long form, `for i in 0..names.length { let name = view names[i] ... }` or a counter beside the loop, stays.

1. **Two names.** The first is the index, the second the element, and `edit` stands before the element: `for i, edit x in xs`. All that `for` goes over can be counted this way: a list,
   an array, a slice, a value made on the spot, a range, an iterator (`in edit it`), what makes one (`in move xs`), `fieldsOf<T>()` and the rest parameter of a macro. `_` is a
   name that asks for nothing.
2. **What the index is.** A `u64` that counts the turns from 0, also over a range: in `for i, x in 5..9` it is 0 to 3. `continue` does not skip a number. It cannot be given
   another value. Over a list, an array and a slice it is the count the loop has anyway, so it costs nothing, and it is known to be below the length. The others get a counter.
3. **What the element is**, what is lent and for how long are as in the loop without an index: the list stays lent while the loop runs, numbers are copied, texts are lent.
4. **What is refused.** One name for both is `K2-PAT-001`. What the loop without an index refuses, this one refuses in the same words. `@parallel_pure`, `@multi` and `@schedule`
   take apart loops without an index, `for i in 0..xs.length`, and say so.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/index`, and `v2/compiler/tests/compact/index.js`.

### 26.106 How a value is shown in a text (X4.28, 2026-12-23)

```kon
func main() {
    let price = 1234.5
    let count = 7
    let name = String("tea")
    print("{name:8}{count:>4}{price:>10.2}")
    print("{count=} {count * 9:04x} {price / 4.0=:.1}")
}
```

This prints `tea        7   1234.50` and `count=7 003f price / 4.0=308.6`. `{a}` alone shows what it did.

1. **What a form says.** After the value and a colon come, in this order and each if wanted: a side (`<`, `>` or `^` for the middle), `+`, `0`, a width, `.` and the number of decimals,
   and `x`, `X` or `b`. A width counts characters, fills with spaces and never cuts; numbers stand right in it and all else left, unless a side is written. `+` writes the sign of a number that is not
   negative. `0` fills the width with noughts after the sign; NaN and the infinities get spaces. `x`, `X` and `b` show the bits of the type in 16 or in 2: `-1 as i8` is `ff`.
2. **What suits the type** is settled when the program is built: decimals are for floats, `x`, `X` and `b` for integers, `+` and `0` for numbers, a width for all that a text shows, a type with `Show` too.
   Of a list, a map and all else that holds others the width is that of the whole, and the rest is for each number in it (§26.206).
   The numbers in a form are written out, up to 1000.
3. **How it is rounded.** `.2` rounds the exact value to the nearest, and to the even digit when it lies in the middle: `0.125` is `0.12`, and `2.675`, which is a little less than that, is `2.67`.
   Every build and target shows the same digits. A float without digits is `nan`, `inf` or `-inf`.
4. **Where the form starts.** At the first colon outside brackets, quotes and comments that is not part of `?:`: `{a ?: b:>4}` has both. `{{` is still one brace.
5. **The text before the value.** `{a=}` shows what is written up to the value, the `=` and the spaces around it, and then the value; a form may follow: `{a + 1=:.1}`. In a macro it is the text of the
   template.
6. **By hand.** A form is calls of `std/format.kon`: `{a:>8.2}` is `right(fixed(a, 2), 8)`, also the same machine code when it is the whole text. The file needs no import for it. With
   `import "std/format.kon" as format` the functions can be called by name, with a width that is known only when the program runs. Each call gives a text of its own, so a form allocates.
7. **What is refused.** A form that does not suit the type, or that is no form, is `K2-FORMAT-001`, which names the type. What may stand in a text is as without a form (§9, §26.125).
8. **In an editor.** A name inside the braces is a name like any other: where it is declared, every place of it and a new name are asked for from there, and found there from elsewhere. A new name for
   the value of `{a=}` changes what the program shows, for the text before the value is what is written.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/shown`, `v2/compiler/tests/compact/shown.js`, `v2/compiler/tests/lsp_editor.js` and `v2/lib/format_test.kon`.

### 26.107 `if` and another list in a list (X4.29, 2026-12-23)

```kon
func basket(sale: bool, old: view List<i64>, tags: List<String>) {
    let prices = list[120, if sale { 90 }, ..old, 15]
    let all = list[String("new"), ..take tags, if sale { String("sale") }]
    print("{prices.length} {prices[1]} {all.length} {all[1]}")
}
func main() {
    basket(true, list[7, 8], list[String("tea")])
    basket(false, list[7, 8], list[String("tea")])
}
```

This prints `5 90 3 tea` and `4 7 2 tea`. The long form stays and is what the short one stands for: an empty list, `reserve`, then `add` and `addAll`.

1. **Items.** An item of `list[...]` is a value, `..` before a list, a slice or an array, or an `if` whose branches end with an item. An `if` without `else` adds nothing when its condition is false; it may
   stand in another one, and lines may stand before the item in a branch. `if a { b } else { c }` with a value in both is one value, as everywhere.
2. **Copies.** `..xs` adds the elements of `xs`, which is only read, so they have to be `Copy`. For others the error names the type and shows `..take xs`.
3. **Moves.** `..take xs` moves the elements and uses `xs` up. So does a list that nobody has, as in `..make()`. When such an item is the first one, its list is the one that grows. The elements of an array
   are only copied.
4. **Order.** Each item is worked out and added before the next one. One that leaves the function, such as `..try f()`, drops what was added, and the later items are not reached.
5. **Room** is made once for the values and for every `..` whose length is known when the list starts: that of an array, of a name that cannot have changed by then, and of any name when
   nothing before it is a call or an `if`. Everything else grows the list as `add` and `addAll` do.
6. **Arrays.** `[..a, 1, ..b]` takes arrays with `Copy` elements and a length that is a number, since its own is a constant. It has no `if` without `else`, and may be the value
   of a `const`.
7. **By hand.** `out.addAll(take xs)` adds the elements of a list that is used up, of any type (§26.73).
8. **What is refused** besides, as `K2-SPREAD-001`: `..` before a value without elements, a branch that ends without an item, an array whose length is a parameter, and elements that hold loans, which `add`
   does not take either.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/items`, and `v2/compiler/tests/compact/items.js`.

### 26.108 Methods with a body in an interface (X4.30, 2026-12-23)

```kon
interface Named {
    func name(view self): String
    func greeting(view self): String {
        let name = self.name()
        return "Hello, {name}"
    }
}
struct Guest implements Named {
    first: String

    func name(view self): String { return "{self.first}" }
}
struct Cat implements Named {
    func name(view self): String { return String("Miu") }
    func greeting(view self): String { return String("Meow") }
}
func welcome<T>(who: view T): String where T: Named { return who.greeting() }
func main() {
    print(welcome(Guest { first: String("An") }))
    print(welcome(Cat {}))
}
```

This prints `Hello, An` and `Meow`. A method without a body stays what the type has to write.

1. **One body.** The body is one function beside the interface, generic over the types that have the interface, and is checked once, also when no type has it.
2. **What a body may use.** `self` has the methods that the interface promises and no fields. `Self` is the type that has the interface.
3. **Who has it.** A struct or an enum that says `implements` and does not write the method has one that calls the body, with the types that `implements` gives. It is an ordinary method: it is called on a value, through a
   bound and through `dyn`, and there is one copy for each type.
4. **Before it** comes a method that the type writes or derives. It has to be the one the interface asks for (`K2-IFACE-001`).
5. **Names** in the method, its types included, are those of the interface's file, whatever the type's file calls the same.
6. **Two of one name.** Two interfaces that both bring a body for one name to a type are `K2-IFACE-002`, which names both: the type writes the method. An interface that only asks for the method is met by the
   body of another.
7. **Effects** are those of each type's copy: what a body does through `self` depends on the type, so `@noalloc`, `@pure` and
   the other marks that follow calls may hold for one type and not for another.
8. **What is refused** in a body is what a function with such a bound refuses: a move out of `view self`, a change through it, a loan of what ends with the body, `Self.f()`
   without a value. A body has no `await` and no `fieldsOf<Self>()`, and an attribute is written on the methods of types, not in the interface.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/given`, and `v2/compiler/tests/compact/given.js`.

### 26.110 The order of a struct's fields in memory (X1.9, 2026-12-23)

A `--kon-opt` build of a whole program chooses the order in which the fields of a struct lie in memory, when the struct gets smaller by it.
Guide.

```kon
struct Hit {
    crit: bool      // 24 bytes as written; 16 with `by` beside `crit`.
    amount: u64
    by: u8
}
@layout(fixed)
struct Header {     // As written, always.
    kind: u8
    size: u64
    flags: u8
}
```

1. **Only when nothing can tell.** A type keeps its written order when its layout can be seen, by the list of §26.43: the signature of an `extern` or
   `export` function, a raw pointer or a cast, any attribute, `sizeOf`, `alignOf`, `offsetOf`, `fieldsOf`, `savedSchema`, `derive(Flat)`, a constant, a
   tuple, and all that lies in or behind such a type. When in doubt it stays.
2. **Only when it gets smaller.** Fields move into the holes that alignment leaves, and else stay in the written order. No type gets larger. The
   values one case of an enum holds are ordered the same way, when the whole enum gets smaller.
3. **Only the places change.** Values are made, checked, freed, printed, compared and saved in the same order as without it, with the same traps.
4. **`@layout(fixed)`** on a struct or an enum, generic or not, keeps the written order, and all fields too (§26.43). `fixed` is the only word it
   takes; anything else is refused (`K2-ATTR-001`, or `K2-SYN-003` where it is no word).
5. **Builds that keep the written order** are those that keep every field (§26.43), and every build without `--kon-opt`. `KON_LAYOUT=0` turns it off.
   `KON_BUILD_TIMINGS=1` and `--trust-report` name each type that changed, with its size before and after.
6. **Limits.** A struct's rarely used fields are not split off, and a `List` of structs does not become columns: `Soa<T>` (§26.40) stays the way to
   ask for those. Closures and tuples keep their order.

Tests: `v2/compiler/tests/field_order.js`.

### 26.111 Frozen calls: `kon freeze` (X6.18, 2026-12-23)

A run of the program is the test: what a function was given and gave is kept, and `kon test` makes the same calls again. Guide.

```text
kon freeze shop.kon bill          keeps calls in frozen/shop.bill.json
kon test shop.kon                 gives.total: was 175, is 176
kon test shop.kon --accept        takes the new result
```

1. **`kon freeze FILE FUNCTION`** builds the program with that function wrapped, runs it, and keeps up to 20 calls with different arguments
   (`--count N`). `--program MAIN` names the program when FILE is one of its modules; what follows `--` goes to the program. No source file changes.
   Every kept call is made once more at once: one that does not give the same is not kept. A run that does not end with status 0 keeps nothing.
2. **What is kept** is the value of every argument, the result, and what the call left in its `edit` arguments, as JSON that loses no bit: numbers,
   `bool`, `String`, `List`, `Option`, arrays, and structs and enums of those, private fields too; for the result also `Result` and loans.
3. **`kon test FILE`** makes the kept calls again. Each value that differs is named with its place, before and now, and the status is 1. So it is
   for a call that traps, for arguments that no longer fit the types, and for a damaged file. `--accept` takes new results, and none of the other three.
4. **Secrets and outside data** are refused before the program runs: a name that says secret at any depth (`K2-FREEZE-003`), and arguments or a
   result that data from outside may reach by the taint check, unless through `@sanitize` (`K2-FREEZE-004`).
5. **What cannot be kept** is refused: generic, `async`, `const` and `export` functions, contexts, a place to write to (`K2-FREEZE-001`); `Map`, `Func`,
   `Box` and pointers (`K2-FREEZE-002`). A struct with concrete type arguments gets a reader and writer for each instantiation if the substituted fields can be kept.

Tests: `v2/compiler/tests/freeze.js`.

### 26.112 Types from data files (X6.17, 2026-12-23)

The import of a JSON or CSV file gives a module with the types of its values. Guide.

```kon
import "data/level.json" as level     // { "width": 32, "spawn": { "x": 1, "y": 2.5 } }
import "data/items.csv" as items      // name,price,stock

func wide(l: view level.File): bool { return l.width > 100 && l.spawn.x > 0 }
let made = level.read(text)           // Result<level.File, u64>
let rows = items.read(text)           // Result<List<items.Row>, u64>
```

1. **A data file is a module.** A path that ends in `.json`, `.csv` or `.tsv` is read while compiling. The outermost object is `File`; a list of objects, and
   a CSV file, give `Row`. An inner object is named after its member, `spawn_point` as `SpawnPoint`, with a number when the name is taken.
   With `.json?map` the sample must be a nonempty object whose values have a common type `T`. The generated `read` returns `Result<maps.Map<String, T>, u64>` and accepts new keys. The query selects the module and is stripped for filesystem access.
2. **Types.** `bool`, `String`, `i64` for whole numbers, `f64` when one has a fraction or an exponent, `List`, structs. The values at one place of
   the file are taken together; null among them, or a member missing in some objects of a list, gives an `Option`. A CSV column has the
   first of `i64`, `f64`, `bool` that fits every cell that is not empty, or else `String`; empty cells make the first three an `Option`.
3. **What gives no field.** A member that is always null or an empty list, that has values of different kinds or a whole number above 2^53, or whose
   name no field can have. The use of a name that is no field is `K2-TYPE-002` as everywhere, and the hint has the line of the file: the
   name that may be meant, or why this one gives no field.
4. **The separator** of a CSV file is the one its first line has most of: comma, semicolon, tab or `|`. `write(rows)` gives the text of rows with
   it, which `read` reads back; a number that is not finite leaves its cell empty.
5. **`read`** makes the value from a text of the same shape. A text of another shape is an `err`: 1, 2 and 4 for JSON (a value missing or of another
   kind; a number out of range; no JSON), and the line that does not fit for CSV. Members and columns the file does not have are passed over.
6. **An input of the build.** A change of the file's shape builds what uses it again. A file that holds no JSON or CSV, the same name twice in an
   object, or nothing to take a type from is `K2-DATA-001` at its line.
7. **Only files of the project**, in the folder of the nearest `kon.toml` above the source or below it, or else in that of the program's first source;
   links are followed first. Anything else is `K2-DATA-002`.

Tests: `v2/compiler/tests/data_files.js`.

### 26.113 Kept runs: a wait that survives a restart (X3.12, 2026-12-23)

An async function that waits for a person or an event is kept in a file, and goes on in another process. Guide.

```kon
@saved
async func order(table: u64): u64 with here: edit kept.Here<Ask, u64> {
    let price: u64 = await kept.ask<Ask, u64>(Ask.Price(table))
    let paid: u64 = await kept.ask<Ask, u64>(Ask.Pay(price))
    return paid - price
}
```

1. **`@saved` before an `async func`** says that its frame may be written to a file at each of its waits. It takes no steps. What it waits for is
   `@saved` too, or a future whose type implements `future.Saved`.
2. **What is kept can be saved.** Whatever is alive at a wait of such a function has a type that a saved state may have (26.96). Anything else is
   `K2-SAVED-002` at that `await`, with the name of the value.
3. **A wait in a file** is known by the name of its function, by the words of its statement up to the end of the `await`, without blanks and
   comments, and by the names kept there. Two waits of one function that agree in both are `K2-SAVED-001`. The file holds a number made of the words, not the words.
4. **A changed program** goes on with a run when it has the wait where the run stands, and each value kept there still has its type: a struct with
   the same names and types of fields, in any order; an enum that has the variant of the value. What comes before that wait and after it may be
   anything. Else the run is refused as `Changed`, and the file stays as it is.
5. **An answer is asked for once.** `run.answer` writes the answer down before the function goes on with it. A run that is read again after that
   goes on with the answer. A run that was read again without one says so (`again`), and the number of the question is the same as before.
6. **A crash leaves the old or the new.** The file of a run is written beside the old one, reaches the disk, and takes its name in one step. A
   process that ends at any moment leaves the state from before the step or the one after it.

Tests: `v2/compiler/tests/kept_runs.js`.

### 26.114 A pure function that remembers its results, `@cached(n)` (X1.14, 2026-12-23)

`@cached(n)` before a function keeps the results of the last `n` calls that ran it. A call with the same arguments as one of them gives that result.
Guide.

```kon
@cached(64)
func ways(steps: u64): u64 {
    if steps < 2 { return 1 }
    return ways(steps - 1) + ways(steps - 2)
}
```

1. **Same answers.** A program gives the same results and the same traps with the attribute and without it. Nothing about the function's type, its
   checks, its proofs or its contracts changes. Only time, memory and stack do (rule 8).
2. **At most n, the oldest first.** The store holds at most `n` results. When it is full, the one that was made first goes. Being found again does not make a
   result younger.
3. **Bit for bit.** Two calls are the same when every number in their arguments has the same bits. `0.0` and `-0.0` are two calls. A NaN is found again
   when it is the same NaN. A `str` is the same when it is the same text of the program at the same place. The type's own `equals` is never asked, and the bytes between fields never count.
4. **What it takes.** Arguments are numbers, `bool`, `str`, and arrays, structs and enums of those that are `Copy`, or a `view` of one. The result is of
   the same kinds, never a `view`. A method counts `self` as an argument. In a generic function every instance has to fit, and has a store of its own.
   Anything else is `K2-ATTR-001`, with the reason: an owned value (`String`, `List`), a slice, `view str`, `edit`, a function value, a
   pointer, a `@packed` or `@align` struct, no result.
5. **Only a pure function.** The compiler must know the function to be pure, as for `@pure`; if not, `K2-EFFECT-001` with the way to the effect.
   A call through a function value it cannot see through counts as unknown. `@boundary`, `@interrupt`, `@panic_handler` and shader functions cannot be `@cached`,
   and neither can one with `@tailcall`, whose calls at the end never come back. A `@tailcall` function may end in a call of a `@cached` one.
6. **Nothing from a trap.** The result is stored after the function returned. A call that traps leaves nothing, and traps again the next time. With
   `--kon-opt` the list of callers in the report may differ, as it follows what was built into what.
7. **A store per thread.** Each thread remembers for itself, so there is no lock and nothing to wait for; the first call on a thread runs the function. The
   store is part of the thread's storage: nothing is allocated, and nothing is freed.
8. **Limits.** `n` is at least 1. The arguments hold at most 64 numbers, and one store takes at most 65,536 bytes in each thread. A call that runs the
   function takes some stack for the comparison, and a call at the end of a `@cached` function takes stack in every build, so a recursion of
   very many levels can fill the stack where it did not without the attribute. That is a trap (§26.99), never another result.
9. **Builds without a store** call the function as written: `--hot-reload`, `--trace-failure`, a proof run (`kon ai-prove`), builds without a runtime, every target
   other than Windows and Linux on x86-64, and `KON_CACHED=0`.

Tests: `v2/compiler/tests/cached.js`.

### 26.115 Comparison chains and `in` (X4.31, 2026-12-23)

```kon
func grade(points: i64): str {
    if 90 <= points <= 100 { return "A" }
    if points in 50..90 { return "B" }
    return "C"
}
func main() {
    let primes = list[2, 3, 5, 7]
    print(grade(93))
    print(5 in primes)
    print(!(4 in primes) && 1 < primes[0] < primes[3] < 10)
}
```

This prints `A`, `true` and `true`. `90 <= points && points <= 100` stays the way to write it out, and `for x in xs` is the loop it was.

1. **One direction.** `a < b <= c` is `a < b && b <= c`, with any number of links. The links are all `<` and `<=`, or all `>` and `>=`. `==` and `!=` bind weaker, as before: `a < b == c` compares the answer of
   `a < b` with `c`.
2. **Asked once.** Every value is worked out at most once, from left to right, and none after the first link that does not hold. In `x in lo..hi` the order is `x`, `lo`, and `hi` when `x` is not below `lo`; in `x in xs` it is `x`, `xs`.
3. **A range.** `x in lo..hi` is `lo <= x && x < hi`. The upper end is not in it, as in a loop.
4. **A list.** `x in xs` for a `List`, an array or a slice looks at the elements from the first on, with `==`, and stops at one that is equal. The elements are numbers, `bool`, texts, or an enum whose cases hold nothing.
   The list is lent while it looks and nothing is copied. A text that has a place is lent too.
5. **A type of your own.** For any other type `x in xs` is the call `xs.contains(x)`, with `view x` where `x` cannot be copied: `Set<T>`, the keys of a `Map<K, V>`, and each type or bound with a method `contains` that gives a `bool`.
6. **What is learned.** A branch knows after a chain or a range what it knows after the `&&` written out (§26.38): a value fits a range type, and an index needs no second look. Rules (`@requires`, `@ensures`, `@invariant`) and
   constants take both.
7. **Precedence.** `in` binds as `<` does: `x + 1 in xs && ok` is `((x + 1) in xs) && ok`. `(in 0..10)` is a short function like `(< 10)` (§26.86).
8. **What is refused.** Links in two directions, and `in` inside a chain (`K2-SYN-003`); `x not in xs`, where `!(x in xs)` says it; something on the right that has no `contains`, elements that `==` does not compare or that
   have another type, and `x in xs` where both sides call something and `contains` would be asked in the wrong order (`K2-TYPE-002`); a list in a rule or a constant, and in a rule a chain in the middle of a chain (`K2-CONST-001`).

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/chain`, and `v2/compiler/tests/compact/chain.js`.

### 26.116 `assert` that says why it stopped (X6.16, 2026-12-23)

```kon
func half(n: i64): i64 { return n / 2 }
func main() {
    let a = 2
    let names = list["An", "Bo"]
    assert(a * 3 == 6)
    assert(names[0] == "An" && half(a) == 1)
    print("all hold")
}
```

This prints `all hold`. With `assert(a * 3 == 7)` on line 5 it stops there and writes to the error stream:

```text
assert failed: a * 3 == 7
  a = 2
  a * 3 = 6
trap: assertion failed at game.kon:5
```

1. **What it takes.** One condition, a `bool`, and nothing else: `assert(c, "why")` is refused (`K2-TYPE-002`), since the report says the condition. It is a statement and gives nothing. `assert` is not a
   keyword: a function of that name in the program is the one that is called.
2. **In every build.** It is asked in `kon run`, `kon test` and release builds alike; no flag leaves it out, so its condition may do work. When it does not hold the program stops with the trap `assertion failed`, as at a
   failed `@requires` (§26.38), and a `@panic_handler` hears of it.
3. **Worked out once.** Nothing in the condition runs twice, and nothing runs for the report alone. A value that is not a name is kept where it is worked out. While the condition holds no text is made, and
   nothing is ever allocated for the report, so it may stand in a `@noalloc` or `@pure` function and in a transaction.
4. **What is shown.** The condition as it is written, then its parts in the order they are worked out: names and fields, items of lists, arithmetic, casts, calls, and each comparison, `&&`, `||` and `!` inside. The values shown are
   numbers, bools (`a > 3 is false`), texts, enums, and what holds these: `some(2)`, `err("why")`, `(1, "a")`, a list, array or slice with its first 16 items, `["An": 3]` for a map, and a struct with its fields, `Hero(name: "An", bag: [1, 2])`,
   whether it has `Show` or not; no method of the program is asked for it. What was not asked, as the right side of an `&&` after a left side
   that is false, is not shown, but a name or a field is.
5. **What is not shown.** What is written out, `2 * 3` too; a name whose value the condition moved away; a struct of which only a field is asked for, `hero` in `hero.age > 3`; and a value that a call makes and that owns memory or holds
   others, except where it is a side of the first `==` or `!=` that is asked. A condition is shown to 160 bytes, a text to 240, and a condition of more than 32 parts to the 32nd. `...` stands for a function or a pointer, for what lies
   deeper than five values in each other and for what comes after 64 parts of one value.
6. **For a program.** With `KON_ASSERT_JSON` set in the environment the report is one line of JSON in place of the text, before the trap's own line:
   `{"assert":"a * 3 == 7","file":"game.kon","line":5,"values":[{"part":"a","value":2},{"part":"a * 3","value":6}]}`. A number is a number, `nan`, `inf` and `-inf` are texts, an enum is the name of its case, and what holds others is one text, as it is shown, except a list of what holds nothing, which is a list; a text that
   was cut has `"bytes"` and a list that was cut `"items"`, how many there are.
7. **What is learned.** The code after it knows the condition, as after `if !c { return }`: a value fits a range type, and an index needs no second look. `kon ai-prove` counts it among the checks and says whether it can fail, and an
   `@ensures` may rest on it. `@cost` counts the condition and not the report.
8. **Where it is less.** While a constant is worked out, a condition that does not hold is `K2-CONST-001`. A shader and an `@multi` loop cannot have one (`K2-SPIRV-010`, `K2-ATTR-001`). The gradient of a `@diff` function,
   WebAssembly and programs without a runtime stop without the report.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/assert`, and `v2/compiler/tests/compact/assert.js`.

### 26.117 Shorter forms, searched and proved: `--superopt` (X1.8, 2026-12-23)

`kon build --kon-opt --superopt` searches small pieces of the program's calculations for shorter ones that give the same, and uses one only when z3 proved it.
How, and what it gives.

1. **What is looked at.** Pieces of up to five calculations on whole numbers with up to four values going in: `+ - * & | ^`, shifts by a known number, comparisons, choices and changes of
   width. Nothing that reads or writes memory, calls, divides or can stop is part of a piece, so a form has no trap to lose. With `--pgo-use` (§26.98) functions that never ran are left out.
2. **Only what is proved.** A form is used when the translation validator proves it equal to its piece for every input. One it cannot prove, for lack of time too, is not used. `--kon-opt-validate` proves each
   changed function once more, as the result of any other pass.
3. **The file beside the program.** What was found is kept in `.kon/superopt/PROGRAM.txt` in the program's folder, with the hash of the compiler, the version of z3 and a hash of its own lines. A later build searches only what is
   not in it. Each form is proved again before a build uses it.
4. **A file that does not match is not used.** One changed by hand, cut off, made by another compiler or by another z3 is left out whole, with the warning `K2-SUPEROPT-001`. A form that is not equal to its piece is left out alone
   (`K2-SUPEROPT-002`).
5. **Without z3** nothing is searched and no form is used, whatever the file says: the build says so and makes the image `--kon-opt` makes. The hash in the file is no signature, so that a file
   matches is no proof of what stands in it.
6. **An ordinary build** neither looks for the file nor reads it, and makes the image it makes without this section. `--superopt` without `--kon-opt` is `K2-USAGE`.

Tests: `v2/compiler/tests/superopt.js`.

### 26.118 `todo("why")`: a place not written yet (2026-12-24)

```kon
struct Hero {
    name: String
    life: i64
}
func hit(hero: edit Hero, by: i64): i64 {
    hero.life -= by
    if hero.life <= 0 {
        todo("what happens when a hero falls")
    }
    return hero.life
}
func best(team: view List<Hero>): view Hero from team {
    return todo("choose by level")
}
func main() {
    var an = Hero { name: "An", life: 9 }
    print(hit(edit an, 4))
    print("so far so good")
}
```

This prints `5` and `so far so good`. Hit by 9 instead of 4, it stops and writes to the error stream:

```text
todo: what happens when a hero falls
trap: not written yet at game.kon:8
  hit at game.kon:8
  main at game.kon:17
```

1. **Checked as if it were written.** `kon check`, `kon run`, `kon test` and builds without optimization or with `--fast-dev` or `--hot-reload` take a program that has a `todo`. Everything around it is checked as ever: types, moves,
   loans, contracts, and what stands after it.
2. **It has the type asked for there.** An argument, a field, an operand, an item, a result: whatever is wanted, a number, an owner, a borrow, a function, `todo` gives it. Of a generic call the other arguments are read first. Where
   nothing says the type it is `K2-TYPE-002`, and `let x: T = todo("...")` says it.
3. **As a statement.** The last one of its block ends the function there, as `return` does: a function that gives a value needs no `return` after it, a `let ... else` may end with it, and code after the `if` around it knows
   the condition. With more after it in the same block it ends nothing: what follows is checked and never runs. In a `defer` it is only a place that stops.
4. **Where it stops.** The program stops with the trap `not written yet`, and a `@panic_handler` hears of it. As at every trap nothing is dropped any more; every way that does not come to it frees what it made. It
   allocates nothing, so it may stand in a `@noalloc` or `@pure` function and in a transaction.
5. **The text.** One text as it is written, over several lines too, without values in it (`K2-TYPE-002`). It says what is missing, not what went wrong: for that there is `assert` (§26.116).
6. **For a program.** With `KON_ASSERT_JSON` set in the environment the report is one line of JSON before the trap's own line: `{"todo":"what happens when a hero falls","file":"game.kon","line":8}`.
7. **Not in what is handed out.** `--release`, `--max-perf` and `--kon-opt` refuse a program that still has one, wherever it stands: also in a function nobody calls, in a generic one without an instance and in another file. There
   is one `K2-TODO-001` for each, with its text and place, and the program that was there before stays as it is.
8. **Proofs.** A function that comes to a `todo` is never counted as proved, neither by `--prove` nor by `kon ai-prove`, and a law (§26.75) that comes to one is tried with values only. That proof itself does not refuse the program.
9. **A name of your own.** `todo` is not a keyword: a function, a local or a parameter of that name in the program is the one that is meant, and is no `K2-TODO-001`.
10. **Where it cannot stand.** In a constant that is worked out (`K2-CONST-001`), in a `@diff` function (`K2-ATTR-004`), in a shader (`K2-SPIRV-010`) and as what is awaited (`K2-ASYNC-002`). WebAssembly and programs without a runtime
    stop without the report.
11. **Loans come with the code.** A function whose every way ends in a `todo` lends nothing yet, so a caller that changes what the result will be borrowed from is told so when the function is written.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/todo`, and `v2/compiler/tests/compact/todo.js`.

### 26.119 What somebody types: `readLine` and `ask` of std/input.kon (2026-12-24)

```kon
import "std/input.kon" as input
import "std/text.kon" as text

func main() {
    let name = input.ask("Your name: ") ?: String("nobody")
    print("Hello, {name}")
    print("Numbers, one on each line:")
    var sum: i64 = 0
    while some(line) = input.readLine() {
        if some(number) = text.parseInt(line) { sum += number } else { print("{line} is not a number") }
    }
    print("The sum is {sum}")
}
```

1. **What a line is.** `input.readLine()` gives the next line of the program's input as `some(text)`, without its line end, `\n` or `\r\n`. Nothing else is taken away: spaces, tabs and empty lines are what was typed.
   A last line without a line end is a line too.
2. **The end.** `none` when nothing more comes: at a console Ctrl-Z and Enter on Windows and Ctrl-D elsewhere, in a pipe when the other side closes it, after the last line of a file. A program without an input, or whose input cannot
   be read, gets `none` at once. A byte 26 in a pipe or a file is a character like any other. After the end of a file or a pipe every call gives `none`; at a console more can be typed.
3. **A question.** `input.ask(question)` writes the text without a line end and gives the line that follows. It is written wherever the program's output goes, also when nobody types.
4. **Text.** The input is read as UTF-8, and what is not becomes U+FFFD, as `utf.repair` has it (std/utf.kon). A byte order mark at the start of the input is left out, since some programs write one into a pipe.
5. **A console** on Windows gives what was typed whatever its code page is, and the question is shown the same way; the code page stays as it was.
6. **It waits** until a line is there, and what was printed is shown before it does. Nothing else of the thread goes on meanwhile, no other async task either, and a worker on another thread cannot call it, as with the rest of std/sys (`K2-IFACE-001`). A line may be as long as the memory allows.
7. **Data from outside.** With `--strict-taint` the line counts as such, a package needs the permission `process` for it, and it cannot stand in a `@pure` function.

**Limits.** One key at a time and hidden typing (passwords) are not there; keys of a game are `std/input_map.kon`. `kon replay` does not keep what was typed. A program that this one starts gets the same input, without what has been read already, which through a pipe can be more than the lines it asked for.

Tests: `v2/compiler/tests/typed_input.js`.

### 26.120 A list put together on several threads: std/parallel.kon (2026-12-24)

```kon
import "std/parallel.kon" as par

struct Total implements par.Join derive(Copy, Equal) {
    coins: u64
    func join(view self, other: view Total): Total { return Total { coins: self.coins + other.coins } }
}

func main() {
    var found: List<Total> = list[]
    for i in (0 as u64)..1000 { found.add(Total { coins: i }) }
    let all = par.parallelReduce(found, 4, Total { coins: 0 })
    let tenths = List<f64>.filled(1000000, 0.1)
    let sum = par.parallelSum(tenths, 4)
    print("{all.coins} coins, {sum}")
}
```

This prints `499500 coins, 99999.999999999767`, with any number in place of the 4.

1. **What can be joined.** A type with `implements par.Join`, whose `a.join(b)` makes one of two. The interface has a law (§26.75): grouping makes no difference, `a.join(b).join(c)` equals `a.join(b.join(c))`. `kon build --prove` asks it of the type and refuses one that breaks it, as a difference does. The type has `Equal`, with which the law compares, and is `Send`. Which side is which may matter, as with texts.
2. **Joining.** `parallelReduce(items, workers, start)` is `start` joined with each item in turn, on up to `workers` threads as with `parallelFor` (§26.35). `parallelReduceBy(items, workers, start, how)` joins `how.read(item, index)`, where `how` is a value with `Reads<T, M>` that carries what it needs. An empty list gives `start`.
3. **One answer for any number of threads.** How a list of n items is cut depends on n alone: parts of `s = max(2, ceil(n / 256))` items, `floor(n / s)` of them but at least one, the last with what is left over too. Each part is joined from left to right. Then neighbours are joined in pairs, the last pair with a third when one is over, until one is left, and `start` is joined before it. By the law this is the answer of joining from left to right. A type that breaks the law still gets the same answer every time.
4. **Sums of floats.** Floats have no such law: `(a + b) + c` and `a + (b + c)` round differently. `parallelSum(values, workers)`, for a list of `f64` or `f32`, therefore adds in this order. Runs of 1024 values, the last with what is left, are each added as `simd.sum` does it: value i of the whole blocks of eight goes to sum `i % 8`, which starts at 0; the eight are added as `((0 + 4) + (2 + 6)) + ((1 + 5) + (3 + 7))`; then comes a block of four as `(0 + 2) + (1 + 3)`, and the last up to three one by one. The runs are joined in pairs as in rule 3. The bits are the same with any number of threads and on every machine. An empty list sums to 0.
5. **Sums of what is read.** `parallelSumBy(items, workers, how)` adds what a `Reads<T, f64>` gives for each item, with the bits that `parallelSum` has for a list of those numbers.
6. **On another thread.** `join` and `read` run on any thread, so what a worker may not do they may not either (§26.6): I/O, C functions, raw memory and global state are `K2-IFACE-001`.

This order also rounds less than adding one by one: a million tenths are off by 0.0000000002 in place of 0.0000013.

Tests: `v2/lib/parallel_test.kon`, run by `v2/lib/game_libs_test.js` in five build modes, with six programs refused or stopped and twelve planted faults; `v2/compiler/tests/laws.js` for the law. Costs: `benchmarks/v3/parallel_reduce`, with the counts in the ledger.

### 26.121 Evenly spread points: `spread2D` and `spread3D` of std/noise.kon (2026-12-24)

```kon
import "std/noise.kon" as noise

func main() {
    for i in (0 as u64)..3 {
        let tree = noise.spread2D(0, i)
        print("{tree.x:.3} {tree.y:.3}")
    }
}
```

This prints `0.500 0.500`, `0.255 0.070` and `0.010 0.640`. Random points leave clumps and holes; these keep away from each other, for trees, light samples and anti-aliasing.

1. **What they give.** `spread2D(seed, index)` is point `index` of an endless row in the unit square, `spread3D(seed, index)` in the unit cube, each coordinate from 0 up to and not including 1. There is no state: point 1000 needs none of those before it.
2. **The same numbers everywhere.** Coordinate k of point i is what follows the point in `start + 1/2 + i / g^k`, counted in 64-bit fractions of one and cut to 53 bits. In the square `g^3 = g + 1` (g = 1.3247...), in the cube `g^4 = g + 1` (g = 1.2207...). Nothing is rounded on the way, so point 10^18 is as exact as point 1. This is the R2 sequence of Martin Roberts (2018).
3. **Any number of them is even.** The nearest two of the first n points are at least `0.54 / sqrt(n)` apart in the square and `0.59 / cbrt(n)` in the cube. That is tested for every n up to 2048 with three seeds, and not proved for all n.
4. **A seed** shifts the whole pattern around the edges. Seed 0 begins in the middle.

The points nearly form a grid. Where the eye would see one, move each a little at random. Beside random points and Halton's sequence they are measured in the ledger.

Tests: `v2/lib/spread_test.kon`, run by `v2/lib/game_libs_test.js` in five build modes, with five planted faults.

### 26.122 Ways through a net of roads: std/ways.kon (2026-12-24)

```kon
import "std/ways.kon" as ways

func main() {
    let town = ways.net(4, list[
        ways.road(0, 1, ways.shortest(4)), ways.road(0, 2, ways.shortest(1)),
        ways.road(2, 1, ways.shortest(2)), ways.road(1, 3, ways.shortest(5))
    ], ways.shortest(0))
    let found = town.search(0).unwrap()
    let best = found.worth(3).unwrap()
    let route = found.route(3)
    print("{best.cost} by {route.length - 1} roads")
}
```

This prints `8 by 3 roads`. With `ways.widest` in place of `ways.shortest` the same lines find the way whose narrowest road is widest, and with `ways.count(1)` how many ways there are.

1. **The type says what is asked.** `a * b` is one road after another, `a + b` is what two ways to the same place come to. `Shortest` adds costs and keeps the smaller, `Widest` keeps the narrower road and the wider way, `Count` multiplies and adds. Every other type with `implements Add, Mul derive(Copy, Equal)` works with the same code.
2. **What the type owes.** How `+` and `*` are grouped makes no difference, `a + b` is `b + a`, `*` spreads over `+` from both sides, and `stay`, the worth of not moving, changes nothing by `*`. The compiler does not check this. A type that breaks it gets wrong answers, or a search that does not end, and never unsafe memory.
3. **Searching.** `net.search(start)` says for each place what all ways there come to, and `none` where no way leads. Loops do no harm when `stay + road` is `stay` for every road, as with costs and widths. Otherwise `start` must not lead to a loop: the result is then `err(Endless)` with a place in that loop or behind it.
4. **Searching for one place.** `net.searchTo(start, goal)` stops when nothing can change `goal` any more. What it finds for `goal` is what `search` finds.
5. **The way itself.** `found.route(place)` lists the places of the best way with both ends, and is empty where no way leads. When `+` does not choose one of the two, it is one of the ways.
6. **Every place at once.** `ways.between(table, stay)` works out all ways between every two places of a `Matrix`. `ways.product(a, b)` is one table after the other: the product of matrices for numbers, the ways of exactly two roads for a table of roads by itself.
7. **Numbers too large for 64 bits** stay the largest number in `Shortest` and `Count`. They never wrap round.
8. **What does not fit stops the program:** a road, a start or a goal outside the net, a row or a column outside the table, two tables whose sizes do not match.

A search takes the best place first, in about `roads * log(roads)` steps. When the worths are not all better or worse than each other, as a time and a price side by side, that can settle a place too early; the search notices and starts again with places in turn, in at most `places * roads` steps. `between` takes `places^3`. What the general form costs beside the same work by hand is in the ledger.

Tests: `v2/lib/ways_test.kon`, run by `v2/lib/game_libs_test.js` in five build modes, with seven programs that must stop and fourteen planted faults.

### 26.123 Withdrawn (2026-12-24)

Withdrawn 2026-12-24: messages are English. The number is not used again.

### 26.124 One comparison for texts of every kind (2026-12-24)

```kon
struct Item {
    name: String
    price: i64
}
func price_of(shop: view List<Item>, name: str): i64 {
    for item in shop {
        if item.name == name { return item.price }
    }
    return 0
}
func main() {
    let shop = list[Item { name: String("bow"), price: 40 }, Item { name: String("axe"), price: 25 }]
    print(price_of(shop, "axe"))
    print(shop[0].name == "bow")
}
```

This prints `25` and `true`.

1. **Every kind beside every other.** On either side of `==` and `!=` may stand a `String`, a `str`, a text that is written out, a `view` of one, and a place that is lent `edit`. The two sides need not be of one kind.
2. **Nothing is made.** The bytes are read where they are. No side is copied, taken or changed, and nothing is allocated, so the comparison may stand in a `@noalloc` function. `String("bow")` around a text for the sake of a comparison still works, and still allocates.
3. **What is compared** is the bytes, as before: two texts are equal when they have the same length and the same bytes. Letter case, accents and ways to write one accent count as they are.
4. **Where.** In every place where `==` may stand: conditions, `assert`, `@requires`, and the search `x in xs` in a list, an array or a slice of texts (§26.115), where `x` may be another kind of text than the elements.
5. **What stays.** A text is no number, and no `Option`: `name == 5` is `K2-TYPE-002`. There is no `<` for texts, since an order of texts belongs to a language: `compare(a, b)` of std/text.kon orders two `String`s by their bytes. A parameter that asks for a `String` still takes no `str`, since that would make one.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/same` and `v2/compiler/tests/compact/same.js`.

### 26.125 Calls that only look, in a text (2026-12-24)

```kon
struct Hero {
    name: String
    health: i64
    func hurt(view self): bool {
        return self.health < 30
    }
}
func mood(health: i64): str {
    return if health < 30 { "weak" } else { "strong" }
}
func main() {
    let hero = Hero { name: String("An"), health: 20 }
    print("{hero.name} is {mood(hero.health)}, {hero.name.byteLength} letters, hurt: {hero.hurt()}")
    print("{mood(80):>8}")
}
```

This prints `An is weak, 2 letters, hurt: true` and `  strong`.

1. **What may be called.** Functions, methods and closures, also of another file, with type arguments and named ones, one in the other, and with `|>`. What is given to them is as plain as the rest of `{...}`. A form may follow (`{f(x):>8}`, `{f(x)=}`, §26.106).
2. **It looks.** The words `edit`, `take`, `try`, `await` and `unsafe` do not stand in a text, and a call may not do in silence what they say. Refused are a method that changes what it is called on (`{dot.bump()}`, `{all.pop()}`), one that takes it (`{word.unwrap()}` of an `Option<String>`), a parameter that takes an owner, a closure that holds an `edit`, and a call that needs `unsafe`, also inside `unsafe { }`. Each is `K2-SYN-003` and names what would change. What a call makes for itself is its own: `{found(3).unwrap()}` takes the `Option` that `found` made, which nobody else has. What a function does with a `view`, as to count in an atomic, or that it prints, is its own matter, as everywhere.
3. **Order.** The values of a text are worked out from left to right, each once.
4. **What it costs** is what a name on the line before costs. What a call makes is freed as soon as the text has it. A text that is one call alone, and that gives a `String`, is that `String`, with no copy.
5. **What it gives** is shown like any other value: numbers, bools, texts and types with `Show` (§9). A call that gives nothing is refused, and so is one that gives an `Option` or a list.
6. **In a macro** the names of functions in a text are those of the macro's own file, as in the rest of the template, and `textOf` works there. A parameter that may be any expression still needs a name before the text (§26.85).
7. **What stays outside:** short functions, list and struct literals, `if` and `match`, `?.`, macro calls, and a text with braces of its own (`{f("a {n}")}`; `{f("a")}` is fine). A name on the line before says them better.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/calls` and `v2/compiler/tests/compact/calls.js`.

### 26.126 Constants in patterns (2026-12-24)

```kon
const LEFT: i32 = 37
const RIGHT: i32 = 39
const Warm: i64 = 20
const Hot: i64 = 30

func turn(key: Option<i32>): i64 {
    return match key {
        some(LEFT) | some(RIGHT) => { 1 }
        _ => { 0 }
    }
}
func feels(degrees: i64): str {
    return match degrees {
        ..Warm => { "cold" }
        Warm..Hot => { "warm" }
        Hot.. => { "hot" }
    }
}
func main() {
    print(turn(some(39)))
    print(turn(some(4)))
    print(feels(29))
    print(feels(30))
}
```

This prints `1`, `0`, `warm` and `hot`. A number written out, and a condition (`k when k == LEFT`), stay as they were.

1. **A constant compares.** Where a pattern has a bare name, and a constant of the file has that name, the pattern compares with the constant and gives no name. This holds in every
   place of a pattern: an arm, inside another pattern, in `any [...]`, an alternative, before the `=` of `let`, `if` and `while`, and after `else` (§26.127). `file.NAME` compares with a `pub` constant of an
   imported file.
2. **Constants begin with a capital letter there.** A bare name with a small first letter reads as a new one, so if a constant has it too, the pattern is refused: it could mean both.
   `file.name` can mean one thing only, so it compares whatever its first letter is. A plain `let NAME = value` is no pattern and makes a new name, as before.
3. **The ends of a range** may be constants too: `LEFT..RIGHT`, `0..LAST`, `keys.LAST..`, `..Warm`. Any other name there is refused, with the condition to write instead.
4. **Every case is covered** as if the value stood there (§26.100). An arm that repeats a value an earlier one takes is an error (`K2-MATCH-002`) also when the two have different names, and
   the error says the value. In a match with a constant every arm is asked whether something reaches it.
5. **If a new name was meant,** the error says so: "`LEFT` is a constant, so its name compares and gives no name", where a case is missing, where the types differ, and behind `edit`.
6. **What compares** is a constant that is a number, a `bool`, a text (with a `String` or a `str`, §26.124) or a value of a `distinct type`, of the type of the part; one of the base type is converted to a range type as a number is (§26.38).
7. **Refused** with `K2-PAT-001`: a constant of another kind (an array, a struct), a parameter `const N` of the function, whose value the caller gives, a constant marked `@tweak`, which changes while
   the program runs, a constant that a name of the function hides, and the short field `P { NAME }` where `NAME` is both.
8. **In a macro** the names in the patterns of its text are looked up in the file of the macro (§26.85).
9. **What it costs** is nothing: the program is, byte for byte, the one with the numbers.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/constant`, and `v2/compiler/tests/pattern_names.kon`.

### 26.127 A pattern after `else` names what is left (2026-12-24)

```kon
func half(n: i64): Result<i64, String> {
    return if n % 2 == 0 { ok(n / 2) } else { err(String("n odd")) }
}
func shown(n: i64): String {
    let ok(got) = half(n) else err(why) {
        return "{why.byteLength} letters"
    }
    return "{got}"
}
func main() {
    print(shown(12))
    print(shown(3))
    let step = (0, 4)
    if (0, 0) = step { print("still") } else (_, y) { print("left {y}") }
}
```

This prints `6`, `5 letters` and `left 4`. `else { ... }` without a pattern stays, and so does the `match` with both arms.

1. **What it takes.** After the `else` of `let PATTERN = value` and of `if PATTERN = value` may stand a pattern for what the first one leaves. Its names are there in the block behind it, and nowhere
   else. A plain condition leaves no value, so nothing can stand after its `else`.
2. **Every value is taken** by one of the two, as in a `match` with two arms, and an error says which is not: "the patterns before and after this `else` do not take every value, such as `err(..3)`". A pattern
   that takes nothing the first one leaves is `K2-MATCH-002`. There is no `when` here. `let x = value else { ... }` is refused, too (`K2-FRONTEND-001`): the name `x` takes every value, so the `else`
   would never run, and what was meant is `let some(x)` or `let ok(x)`.
3. **It is a pattern like any other:** alternatives, ranges, constants (§26.126), `edit` names, and a struct with its fields (`else P { x, .. } { ... }`). A name alone takes the whole value: after
   `let Shape.Circle(r) = shape else other`, `other` is the shape.
4. **The block of a `let` leaves** by `return`, `break` or `continue` on every path, as without a pattern (`K2-LET-001`).
5. **What moves** is as in the arms of a `match`. Of a value that nobody has, or of `take value`, the parts move to their names, and what has no name is dropped once, whichever way the block is left. Of a value with a
   name the parts are lent.
6. **It waits like the rest.** In an `async` function the value may be an `await`; the block after the `else` of a `let` cannot wait, that of an `if` can.
7. **What it costs** is nothing: the program is, byte for byte, the one with the `match`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/after-else`, and `v2/compiler/tests/pattern_names.kon`.

### 26.128 The guide inside kon.exe: `kon guide` and `kon help` (2026-12-24)

```
kon                         what it is, how to begin, the commands
kon guide                   the first page: what is different here, by example, and the list of topics
kon guide TOPIC             one page, such as `kon guide errors`
kon guide std/NAME          what a module of the library offers: types, functions, conditions, comments
kon guide std               the modules, a line for each
kon guide --search WORDS    the places in the pages, and the functions, that speak of them
kon guide --all             every page in one text
kon help [COMMAND]          the commands; one command with its options
```

1. **Everything comes from the program.** The pages are packed into it (`v2/guide/pages`, packed by `v2/guide/pack.kon` with Kon's own deflate); the functions of a module are read from the library this program
   imports. Of a module only what is `pub` is shown, its comments, `@requires` and `@ensures`, and never a body.
2. **It is found without being told.** `kon` alone, `kon --help` and a command there is none of name `kon guide` first; `kon new` and `kon init` write an `AGENTS.md` that does; `kon mcp` says so when a client connects and has
   the tool `kon_guide` with `topic` and `search`. The pages are its resources too, `kon://guide/TOPIC`; an address there is none of gives the error -32002.
3. **Exit codes.** `kon`, `kon help` and `kon guide` succeed. A topic or module there is none of gives 1 and the nearest names, a command there is none of gives 2.
4. **Search** leaves out the words every page has and the `s` of a plural. Where no place speaks of all the words it says so and shows the places that speak of most of them.
5. **It is true of this program.** The gate row `guide` builds and runs every example and compares what it prints, looks up every command, option, module, function and message code that a page names, compares the table of
   commands and the list of modules with the sources both ways, runs a program for each rule that a page states in a sentence (`v2/guide/rules.md`), and plants a fault for each of these checks.
6. **In English,** as the messages.

Tests: `v2/guide/guide_test.kon`. How a page is written: `v2/guide/README.md`. What fresh readers made of it: `v2/guide/MEASURED.md`.

### 26.129 A stop tells its values (2026-12-25)

```kon
struct Map {
    width: u64
    tiles: List<i32>
    func at(view self, x: u64, y: u64): i32 { return self.tiles[y * self.width + x] }
}
@requires(by != 0)
func share(gold: i64, by: i64): i64 { return gold / by }

func main() {
    let map = Map { width: 8, tiles: List<i32>.filled(64, 0) }
    print(share(60, 4))
    print(map.at(3, 8))
}
```

This prints `15`, stops, and writes to the error stream:

```text
trap: index out of bounds at game.kon:4
  `self.tiles[y * self.width + x]`: index 67, length 64; ask first: `if y * self.width + x < self.tiles.length`
  Map.at at game.kon:4
  main at game.kon:12
```

The line behind the first says with which values the check failed. Behind it come the functions, the innermost first, as before.

1. **What each stop tells:**

   | The stop | Its line |
   | --- | --- |
   | an index | `` `all[at]`: index 7, length 3 `` |
   | a part of a list | `` `all.slice(a, b)`: from 3 to 9, length 4 `` |
   | a byte or a part of a text | `` `name.byte(4)`: index 4, byteLength 3 ``, with the name under which the program reads it |
   | a division by zero | `` `gold / by`: 60 / 0 `` |
   | a number that does not fit | `` `a + b`: 250 + 10 does not fit u8 `` |
   | an `unwrap` | `` `open(name).unwrap()`: it is err(Closed) ``, or `it is none`, or for `unwrapError` `it is ok(7)` |
   | a contract | `` requires `by < 10`: 16 < 10 is false ``, and so `ensures`, `invariant`, `decreases` and `lemma` |
   | a value for a range type | `` `n as Percent`: 140 does not fit Percent `` |

   A debug build also says what to ask before, where the words of the program are enough for it: `; ask first: `if at < all.length`` behind an index, `if by != 0` behind a division, `if a >= b` behind a difference below zero, and `if some(value) = found` behind an `unwrap`.

   A failed `assert` writes its own lines before the trap (§26.116), and a `todo` its text (§26.118).

   An index `xs[i]` in a loop `for i in 0..xs.length` that takes something out of `xs` is told with its reason: such a loop asked for the length once, so `index 3, length 2` is followed by the line of the loop and by the loop that asks each time.
2. **Which of several.** `a && b` in a contract is one check for each part, and the line names the part that is false, with its own two sides. The parts are checked from the left, as `&&` does.
3. **A large unsigned number** that a subtraction took below zero is shown both ways: `index 18446744073709551615, which is -1`.
4. **It costs nothing until it happens.** Not one instruction more is executed by a program that does not stop. `--fast-dev` and `--kon-opt` note beside the program where each value lies at the moment of the stop; a build made by Clang
   gives the values to the report in the stop's own block, and reads them there again. What it adds is size: the functions that print it, 2.5 KB in a small program, the notes, and in `--fast-dev` the words; `kon.exe` itself pays 1.6 % for its own stops. `KON_TELL=0` builds without it.
5. **What an optimized program does not know it does not say.** `--kon-opt` keeps no value for the report. One that is gone is a `?` (`? * -400000000 does not fit i32`), or is left out (`it is err`), and never a wrong one. Its line has
   the values without the words, for no text of the source goes into it. In `--fast-dev` the first side of a product that has no name of its own is a `?`. A build in units (`KON_UNITS=1`) has the values without the words, and so has a stop inside the standard library: nothing of its text is shown.
   So has a page: Kon's WebAssembly is always made as `--kon-opt` makes a program.
6. **A long way down is told once.** The same call over and over is one line, and under it `... and 1999 more like it`; at most 64 different ones are shown, and the walk ends after 1,000,000 steps. `--kon-opt` turns a function that calls itself last into a loop, which has no frames; the line has the values of the round that stopped.
7. **Where there is no report** there is no line: with `--release`, `--no-debug-traps` and in WebAssembly that Clang makes. Text, floats and values of a struct are not shown, and of the enum in an `err` the case is, without what it carries.

Tests: `v2/compiler/tests/tells.kon`: each kind of stop in each kind of build, random ones beside a model, and the count of instructions with and without; the same programs in the browser's engine: the part `tells` of `v2/compiler/tests/wasm_own.kon`; that messages name the place, the reason and the way on is held by `v2/tools/messages/messages.kon`.

### 26.130 Parts of arrays (2026-12-25)

```kon
const SIZE: u64 = 4
struct Board {
    cells: [i32; 16]
    func row(view self, y: u64): ViewSlice<i32> from self { return self.cells.slice(y * SIZE, y * SIZE + SIZE) }
}
func fill(out: edit EditSlice<u8>, first: u8) {
    for i in 0..out.length { out[i] = first + i as u8 }
}
func main() {
    var name: [u8; 5] = [46; 5]
    var middle = name.editSlice(1, 4)
    fill(edit middle, 65)
    print("{name[0]} {name[1]} {name[3]} {name[4]}")

    var board = Board { cells: [0; 16] }
    board.cells.editSlice(4, 8) .= 7
    let second = board.row(1)
    print("{second[0] + second[3]} {board.cells[8]}")
}
```

This prints `46 65 67 46` and `14 0`.

1. **What it is.** `a.slice(from, to)` and `a.editSlice(from, to)` of an array `[T; N]` give the same `ViewSlice<T>` and `EditSlice<T>` as those of a list, so whatever takes a part of a list takes a part of an array: a function,
   `addAll`, `parallelRows`, lanes, the operators over whole parts (§26.91), a function of C. The array may be a variable, a field, or an element of another array, and `T` any type a list may have.
2. **The ends** are `u64`. A part that would reach past the array, or ends before it starts, stops the program as with a list, also when nobody reads it: `` `a.slice(1, n)`: from 1 to 5, length 4 ``.
3. **It lies in the array** and nothing is copied. While it lives the array is lent: `editSlice` needs a `var` or an `edit` place (`K2-BORROW-002`), and nobody else reads or writes the array until the part was used for the last time
   (`K2-BORROW-001`). Two parts that change at once are refused, as for a list, also where they do not meet.
4. **It ends with the array.** A function gives back a part of an array it got by `view` or `edit`, with `from` in its signature; a part of its own variable is `K2-BORROW-003`, and one that is used after the block of the array `K2-BORROW-004`.
5. **Not of a value without a place:** what a call gives and what a constant stands for has none. The message says to give it a name first.
6. **What a part is made of** (all parts, of lists too): the address of the first element of the whole, and the two ends. A list that is lent cannot grow, so the address holds as long as the part. Reading an element takes one step less than
   before, when the part went by way of the list. The length of a part can be read where the part is made, `xs.slice(0, 2).length`, as that of a list.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/array`, and `v2/compiler/tests/expected_programs.kon`, suite `slices`.

### 26.131 `dyn I` stands where an `I` is asked for (2026-12-25)

```kon
interface Animal {
    func legs(view self): i64
    func grow(edit self)
}
struct Cat implements Animal {
    age: i64
    func legs(view self): i64 { return 4 }
    func grow(edit self) { self.age += 1 }
}
struct Snail implements Animal {
    size: i64
    func legs(view self): i64 { return 1 }
    func grow(edit self) { self.size *= 2 }
}
func pairs<A>(animal: view A): i64 where A: Animal { return animal.legs() / 2 }
func year<A>(animal: edit A) where A: Animal { animal.grow() }

func main() {
    var all: List<Box<dyn Animal>> = list[]
    all.add(Box(Cat { age: 3 }) as dyn Animal)
    all.add(Box(Snail { size: 8 }) as dyn Animal)
    for edit one in all {
        year(edit one as dyn Animal)
        print(pairs(view one as dyn Animal))
    }
}
```

This prints `2` and `0`.

1. **It has its own interface.** A `dyn I` meets the bound `I` of a type parameter, so a function written for `where A: I` takes one, by `view` or `edit`, beside every type that implements `I`. The function is made once for it, and calls the
   methods through the table (§26.18); for a value whose type is known nothing changes.
2. **And no other.** Every other bound is refused (`K2-IFACE-001`): `Send`, for nothing says that what stands behind it may go to another thread, `Copy`, and an interface it is not the `dyn` of.
3. **It is never kept by itself.** Its size is not known when the program is built. A function or a type that writes its parameter anywhere but behind `view` or `edit` or in a `Box` (`List<T>`, a result `T`, a field of type `T`) is refused for it at the
   call, and the message shows the place. `unbox` of a `Box<dyn I>` is `K2-TYPE-002`.
4. **Out of the box.** `view b as dyn I` and `edit b as dyn I` of a `Box<dyn I>` lend what is in the box, for as long as the box is lent. Of a name that is a `view dyn I` already they give the same again.
5. **A call through the box changes the box.** `b.grow()` with `edit self` is refused while something lent from `b` is still used, as for every other value (attack finding 40; before this day it was taken).
6. **What becomes one** (2026-12-27): a struct or an enum that says `implements I`, with type parameters or without. `Cell<f64>` and `Cell<String>` stand in one `List<Box<dyn I>>`, each with its own table.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/dyn`, and `v2/compiler/tests/phase3_dispatch.js`.

### 26.132 An `if` or a `match` at the end of a block that gives a value (2026-12-25)

```kon
enum Weather {
    Sun
    Rain(i64)
}
func speed(now: Weather, tired: bool): f64 {
    return match now {
        Weather.Sun => { if tired { 1.5 } else { 2.0 } }
        Weather.Rain(depth) => {
            let wet = depth > 3
            match depth {
                0 => { 2.0 }
                _ => { if wet { 0.5 } else if tired { 0.8 } else { 1.0 } }
            }
        }
    }
}
func main() {
    print(speed(Weather.Sun, true))
    print(speed(Weather.Rain(2), false))
    print(speed(Weather.Rain(5), false))
}
```

This prints `1.5`, `1` and `0.5`.

1. **What it is.** A block that gives a value ends with an expression (§26.16), and an `if` with an `else` and a `match` are expressions there too: `{ if c { a } else { b } }` is `{ (if c { a } else { b }) }`. The block is an arm of a `match` or a branch of an `if` whose value
   somebody uses, and such blocks may stand inside each other.
2. **It is the same `if` and the same `match`** as behind `let x =`. Branches that reach the end give one type without conversion. A branch that leaves by `return`, `break` or `continue` gives none. Moves, loans and drops follow the branch that runs.
3. **Where nobody uses the value** nothing changes. The arms of a `match` that is a statement may end with an `if` that has no `else`, or whose branches give different things.
4. **When it stays a statement.** At an implicit block tail, an `if` with no `else`, one with a pattern in its condition, or one whose branches all end without a value stays a statement. Where the block needs a value this is `K2-TYPE-002`. To use a conditional pattern as the value, write an explicit expression, for example `let result = if some(x) = f() { x } else { 0 }`, and end the block with `result`.
5. **Only the last one.** An `if` or a `match` with a statement behind it gives nothing to the block.
6. **After a `let` that takes apart.** A block that gives a value may hold `let some(x) = f() else { return }` or `let (a, b) = pair` and end with a value made from their names.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/last`.

### 26.133 A `String` where a `view str` is asked for (2026-12-27)

```kon
struct Hero {
    name: String
    func called(view self): view str from self { return self.name }
}
func letters(words: view str): u64 { return words.byteLength }
func tale(day: u64): String { return "It was day {day}." }

func main() {
    let rin = Hero { name: "Rin" }
    let known: view str = rin.called()
    print("{known} has {letters(rin.name)} letters")
    print(letters(tale(7)))
}
```

1. **The text is lent.** Where a `view str` is asked for, by a parameter, a `let` with a type, a field, a result or the end of a block, a `String` lends its text. Nothing is copied, and it means what `s.sliceBytes(0, s.byteLength)` says.
2. **It is a loan like any other.** While the `view str` is used, the `String` cannot be changed, given away or dropped (`K2-BORROW-001`, `K2-BORROW-004`), and a result that is lent from a parameter says so with `from`.
3. **A `String` without a name** may stand as the argument of a `view str` parameter: it is held until the call is over. (Not where the function itself is a value, `f(tale(7))` for an `f: view Func<view str, u64>`.) A `let`, a field or a result would keep a text that is gone after the line, so there it is refused (`K2-TYPE-002`).
4. **Not for `str`.** A `str` is text of the program itself and lives as long as it does; no `String` can promise that.
5. **Among functions of one name** the one that takes the arguments as they are goes first: with `f(view String)` and `f(view str)`, a `String` goes to the first.
6. **Not the other way round.** A `str` in a variable does not become a `String` by itself, for that costs memory: `String(name)` says it. A parameter that only reads text is best written `view str`, which takes both.

**Byte slices.** `"abcd".sliceBytes(0, 2)` yields a `view str` containing `ab`. Overload resolution uses that result type.
A literal, a module constant of type `str` and a call returning `str` provide static text. Their byte slices may be kept across statements.
A slice of a `String` borrows its owner. Bounds and UTF-8 scalar boundaries are checked in either case.
See `fixtures/compact/unnamed/*text-slice*.kon`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/lent`.

### 26.134 An element of a value without a name (2026-12-27)

```kon
func scores(): List<i64> { return list[3, 7, 5] }
func pair(): [i64; 2] { return [2, 4] }

func main() {
    print("{scores()[1]} {pair()[0]}")
}
```

1. **`f(x)[i]`** reads one element of the list, the array or the `ViewSlice` that a call gives. The value is made once, held while the element is read and dropped then; an index past the end stops the program as it does everywhere.
   With several indices, `rows()[y][x]` holds the collection for the whole read. The collection and each index are evaluated once, from left to right. Each dimension has its own bounds check.
   Intermediate rows may be owned lists. Only the final element must be `Copy` and free of borrows. This also applies to mixed lists and arrays and to a slice of rows.
2. **Only a copy leaves it.** The element's type is `Copy`; any other element would be lent from a value that is gone (`K2-FRONTEND-001`, with the way on: give the value a name).
3. **A text is still not indexed,** for an index would not say whether it counts bytes or letters.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/unnamed`.

### 26.135 A number written before a call, and at the front of an index (2026-12-25)

```kon
func wide(n: u64): u64 { return n + 1 }
func main() {
    let s = "a7"
    let xs = list[10, 20, 30, 40, 50, 60, 70]
    var k: i64 = 2
    if 2 <= wide(3) <= 9 && 48 <= s.byte(1) <= 57 { print("{xs[6 - k]} {1 + wide(3)}") }
}
```

This prints `50 5`. Before, `2 <= wide(3)` compared an `i64` with a `u64` and was refused, and `6 - k` a `u64` with an `i64`.

1. **A number before a call.** A whole number or a fraction written out takes the type that the other side of its operator or comparison gives, also when that is a call, a method, a keyed place, `try f()` or `~x`, and when several stand
   in a chain (§26.115). `2 <= f()` is what `2 <= x` always was. Where the number has a type of its own (`2 as u8`) that one stays.
2. **A number that begins an index.** `xs[6 - k]` is calculated in the type of `k` and then becomes the `u64` of the index, as `xs[k + 1]` does. A result below 0 is no index and stops the program.
3. **Nothing that built before means anything else.** The rule is asked only where the number would have been an `i64`, an `f64` or the `u64` of an index and could not stand beside the other side.

For a value `if` (§26.16) with no expected type, a later branch can also give a leading number its type. For example, when `width()` returns `i32`, both `let w = if hidden { 0 } else { width() }` and the choice with its branches reversed give an `i32`. The same applies to leading numeric expressions such as `6 * 7` and to a sequence of such branches in an `else if` chain.

The compiler examines only single-expression branches and stops at a block with local statements. It uses a known type of the same numeric kind (integer or float). An explicit type or cast still applies, and the literal must fit. If the type is unknown, the usual defaults apply. Only the selected branch runs.

Tests: `v2/compiler/tests/number_forms.kon`, `v2/compiler/tests/float_constants.js`.

### 26.136 `~`, `<<=` and `>>=` (2026-12-25)

```kon
const LOW: u8 = ~0xF0
func main() {
    var bits: u32 = 1
    bits <<= 5
    bits &= ~(1 << 2)
    let b: u8 = 5
    print("{bits} {~b} {LOW}")
}
```

This prints `32 250 15`.

1. **The bits of a number turned.** `~x` is `x` with every bit of its type turned over, for every whole type, signed ones too (`~5` is -6), and the same type comes out. `~` of anything else is `K2-TYPE-002`; for a `bool` there is `!`.
2. **Shift and assign.** `a <<= n` and `a >>= n` are `a = a << n` and `a = a >> n`, where the place `a` is worked out once, as for `+=` (§6): the count has the type of `a`, and `>>=` of a signed number keeps its sign. They are for whole
   numbers, and work in a `const func`, in a shader, in the lanes of `@multi` with one count for all, and under `--check-overflow` as `<<` does.
3. **`>>` stays two signs in a type:** `var xs: List<List<u8>>= list[]` is read as before.

Tests: `v2/compiler/tests/number_forms.kon`.

### 26.137 Constant tables with rows (2026-12-25)

```kon
const MOVES: [[i8; 2]; 4] = [[1, 0], [0, 1], [-1, 0], [0, -1]]
const func times(): [[u32; 4]; 3] {
    var t: [[u32; 4]; 3] = [[0; 4]; 3]
    for y in 0..3 as u32 { for x in 0..4 as u32 { t[y][x] = y * x } }
    return t
}
const TIMES: [[u32; 4]; 3] = times()
func main() {
    var sum: i32 = 0
    for step in MOVES { sum += step[0] as i32 }
    print("{MOVES[3][1]} {TIMES[2][3]} {MOVES.length} {sum}")
}
```

This prints `-1 6 4 0`.

1. **A table with rows.** What §26.33 says of `[T; N]` holds for arrays of arrays, however deep, whose innermost elements are whole numbers or `bool`: the rows are written in brackets or made by a `const func`, and each row has exactly the
   elements its type asks for. The message is at the row that has not.
2. **Reading a table.** `TABLE[y][x]` reads one element where it lies, every index checked; nothing is copied. `TABLE[y]` is a row, a value that `let` copies and `for` goes through. A constant is still not a place.
3. **The limits** of §26.33 count the innermost elements: 65,536 in one table, 1 MiB in a program.

Tables of fractions and of structs are not there yet. Tests: `v2/compiler/tests/number_forms.kon`, `v2/compiler/tests/array_constants.js`.

### 26.138 A part of a part (2026-12-25)

```kon
func sum(xs: ViewSlice<u32>): u32 {
    if xs.length == 0 { return 0 }
    let half = xs.length / 2
    if half == 0 { return xs[0] }
    return sum(xs.slice(0, half)) + sum(xs.slice(half, xs.length))
}
func main() {
    var xs: List<u32> = list[1, 2, 3, 4, 5, 6]
    var part = xs.editSlice(1, 5)
    part.editSlice(0, 2) .= 9
    print("{sum(xs.slice(0, 6))} {xs[0]} {xs[1]} {xs[3]}")
}
```

This prints `34 1 9 4`.

1. **A part of a part.** `slice` and `editSlice` work on a `ViewSlice<T>` and an `EditSlice<T>` as on a list (§26.130). The ends count from where the part begins, and one past the end of the part stops the program, though the list goes on
   behind it. Nothing is copied, and a part of a part costs no more to read than a part.
2. **What a part borrows.** A `ViewSlice` cut from a `ViewSlice` borrows what the first one borrows, so a function may cut the part it was given and give that back (`from xs`), and it stays when the name it was cut from ends. What is cut
   from an `EditSlice` borrows that `EditSlice` and whatever that one borrows: neither the part nor the list is used until the smaller part, or an element lent from it, was used for the last time (`K2-BORROW-001`).
3. **A look stays a look.** `editSlice` of a `ViewSlice` is `K2-TYPE-002`, and of an `EditSlice` that is lent by `view` `K2-BORROW-002`.

Tests: `v2/compiler/tests/number_forms.kon`.

### 26.139 A branch inside an index, and a value the compiler loses (2026-12-25)

1. **A branch in an index.** Every index of `a[i][j]` may be an `if`, a `match`, `o ?: 0` or a call that makes a value, whatever stands before it. The indexes are worked out from left to right, each once, and
   the list is followed after the last of them: where a branch clears it or takes something out, what counts is the list as the branch left it, and an index that is no longer there stops the program. Giving the list away in a
   branch is `K2-OWN-001`, and what is lent through such an index holds the list as after any other. Before, `l[0][if a { 0 } else { 1 }]` on a list
   of lists stopped with `K2-COMPILER-FACTS`.
2. **Where the compiler loses a value.** A function whose steps the compiler cannot follow to the end is never built: it stops with `K2-COMPILER-FACTS`, a fault of the compiler and not of the program. The message is at the first value that
   it lost, and not at the function; only where none can be named it is at the function.

Tests: `v2/compiler/tests/number_forms.kon`.

### 26.140 Programs for Linux: `--target linux-x86_64` (2026-12-27)

```powershell
kon build tool.kon --target linux-x86_64 --kon-opt -o tool
```

Konpiler makes a program for Linux on x86-64 from the same source, with `--kon-opt` or `--fast-dev`; without clang named by
`KON_CC`, `--fast-dev` is what is used. How it is done: `docs/v3/research/KON_ON_LINUX.md`.

1. **One file.** The program needs no library and no other file, and no tool made it but Kon.
2. **It says what it says on Windows.** Checks, stops with their place and trace, files, threads, sockets, clocks and other programs behave the same; a file's lines end with one byte.
3. **A failure stays a failure.** Linux keeps eight bits of a program's result; one of which these are 0 is given as 1.
4. **Local time follows the place's own rules,** those that held at each moment: from `TZ`, else from `/etc/localtime`.
5. **The compiler runs there too** and makes the same bytes as on Windows.
6. **What Linux has not is refused by the linker,** which names every function that is missing.

Tests: `v2/compiler/tests/linux_own.kon`.

### 26.141 Texts have an order (2026-12-30)

```kon
import "std/sort.kon" as sort

func main() {
    var names = list[String("Chi"), String("An"), String("Bình")]
    print("{names[1] < names[0]} {names[0] >= "Ch"}")
    sort.sort(edit names)
    for name in names { print(name) }
}
```

This prints `true true`, then `An`, `Bình` and `Chi`.

1. **`<`, `<=`, `>` and `>=`** stand between texts as `==` does (§26.124): a `String`, a `str`, a text written out, a `view` of one. Both sides are only looked at.
2. **The order is that of the bytes,** which for UTF-8 is that of the characters' numbers. The shorter of two texts that begin alike comes first. It is not the order of a dictionary: `Z` comes before `a`, and `z` before `ă`.
3. **`Order`.** `String` and `str` fill the interface `Order`, so `a.compare(b)` gives a number below 0, 0 or one above it, and a text may stand for a `T: Order`. `derive(Order)` takes fields that are texts.
4. **A text and something else** have no order: `name < 3` is `K2-TYPE-002`.

Tests: `v2/compiler/tests/language_cases.kon`, feature `generic-calls`.

### 26.142 What `try` asks of the call behind it (2026-12-30)

`try f(...)` where `f` is generic and its types are not written: what the arguments say comes first. The result of the function in which it
stands is asked only for what they leave open, and only when it fits.

```kon
func first<T>(xs: view List<T>): Option<T> from xs where T: Copy { return if xs.length == 0 { none } else { some(xs[0]) } }
func label(xs: view List<u64>): Option<String> {
    let one = try first(xs)
    return some("number {one}")
}
func main() { print(label(list[7, 8]) ?: "none") }
```

Tests: `v2/compiler/tests/language_cases.kon`, feature `generic-calls`.

### 26.143 Going through a program: `kon debug` (2026-12-30)

```powershell
kon debug shop.kon
kon debug shop.kon --at shop.kon:24 --if "sum > 30"
```

A `-g --fast-dev` build tells beside its lines where each variable is and what its type is made of. `kon debug` and an editor stop the program with it. How: the [guide](guide/debugging.md).

1. **The program is the one that was built.** Nothing is put into it to be stopped, and one that is gone through gives the results it gives alone.
2. **A variable is shown while it has a value:** from the statement after the one that gives it on, not before, and not in the next round of a loop. After `take` it is gone; a part that was given away says so.
3. **A stop is at the beginning of a statement,** before anything of it is done. A place on a line without one moves to the next line that has one in the same file; where there is none it is refused.
4. **A question only looks.** It reads names, fields, indexes, lengths and keys, and reckons with them; it calls nothing and changes nothing. An index outside, and a part of a kind the value is not, are answers that say so.
5. **Only a number or a `bool` can be set,** and only to one its type holds.
6. **Where a program goes wrong, it stands still first,** with its variables as they were, at the line the trap names.
7. **`--watch QUESTION` says who changes a value** (added 2026-12-31): each time another value stands where the question leads, with the line, the calls and both values. A list that moves is no change, nor is the same value
   once more; every thread is watched, also one that is made later. When the function it was asked in is over, that is said and it ends. A value in many places, as a whole struct, is refused.

Tests: `v2/tools/debug/debug_test.kon`.

### 26.144 A chain goes on after `unwrap()` (2026-12-30)

```kon
struct Room { size: i64
    func wide(view self): i64 { return self.size } }
func room(size: i64): Option<Room> { return if size < 0 { none } else { some(Room { size: size }) } }
func main() { print(room(3).unwrap().wide()) }
```

1. **A chain goes on after `unwrap()`** and `unwrapError()` as after any other call that makes a value: with a method, a free function (§26.90) or a field. Which of several functions of one name takes such a value is known from it too.
   Before, `.unwrap().wide()` needed a name for the value first.
2. **A part of what a call lends** is read at once when it is copied: `game.state().score`, `game.state().spot.far()`, where `state` gives a `view` of a struct. A part that is not copied, as a `String`,
   and one of what a call lends to be changed (`edit`), need a name for what the call lends, and the message says so (K2-FRONTEND-001).

Tests: `v2/compiler/tests/language_cases.kon`, feature `generic-calls`.

### 26.145 A Windows program without a runtime (2026-12-30)

```kon
extern "C" func ExitProcess(code: u32)

@panic_handler
func stopped(code: u64, file: view str, line: u64) { unsafe { ExitProcess(3) } }

func main(): i32 { return 7 }
```

1. **`kon build small.kon --kon-opt --no-runtime`** makes a program that starts at `main` and ends with what it returns. Nothing comes in that it does not name itself: no start code, no C library, no memory
   allocator. It imports from `kernel32.dll` alone, and what `extern "C"` asks of other system libraries named with `--link`. One that writes a word and ends is 2,560 bytes.
2. **Every check stays.** One that fails calls the `@panic_handler`, which the program must have (`K2-CORE-001`), with the file and the line where the function begins. What needs memory is refused where it
   stands (`K2-CORE-002`), unless the program has a `@global_allocator`. `print` needs a runtime.

### 26.146 A failed run made small (2026-12-30)

```text
kon replay kon-failure.ktr --shrink -o small.ktr
kon replay small.ktr --again --exe game.exe
```

1. **The same failure in less.** `--shrink` finds, by running the `--trace-failure` program again and again, a run of fewer ticks and with fewer values from its boundaries (§26.26) that are not the usual
   ones, which ends with the same status after the same last call or branch. It writes that run's trace, which replays as any other, and says which values are left.
2. **A mended program** is told from one that is not by `--again`: it runs a program, also one from changed sources, on the values of a trace, and ends with 1 when it fails and with 0 when it does not.

Both run on Windows. See time-travel replay. Tests: `v2/compiler/tests/replay_shrink.kon`.

### 26.147 `kon ship`: a program for other people (2026-12-30)

```text
kon ship web|windows|linux|android [FILE.kon] -o FOLDER --name NAME --version 1.0 --icon FILE.png
```

1. **For the browser** the folder of `kon build --web --release` (§26.29) gets a manifest, icons and a service worker that keeps the files: a browser offers to install it, and it starts without a network after
   the first visit. A folder with one changed file is a new set, which is fetched whole and used from the next start on.
2. **For Windows and Linux** Konpiler makes the program, and `assets/` of the project goes along. The Windows one has its icon, name and version as resources, and no console when it opens a window
   (`--console` keeps it); a DLL that Windows does not have goes along or is named.
3. **For Android** one signed APK is made with the Android SDK: with the key of `--key` and its password in `KON_KEY_PASSWORD`, or with `--trial` and a key for this once. Without either it is refused.
4. **No folder of this machine** goes out: when the project's, the user's or the compiler's folder stands in a file that was made, `kon ship` ends with 1 and names both.

The [guide](guide/SHIP.md) has the rest. Tests: `v2/compiler/tests/ship.kon`.

### 26.148 Two provers, and promises that say enough (2026-12-30)

```text
kon ai-prove FILE FUNCTION --provers 2|3
kon ai-prove FILE FUNCTION --faults
kon ai-prove FILE --list
```

1. **Two provers.** With `--provers 2` a promise is proved only when z3 and cvc5 (`KON_CVC5`, or on the `PATH`), programs of different people, both say so, and the answer names both. What one of them leaves open is not
   proved; when they contradict each other the command says so and keeps the question. The certificate names both, so such a proof is made again when either changes.
2. **Planted faults.** `--faults` changes one thing after another in the body of FUNCTION, a sign, a number, a condition or which parameter is named, and asks for the promise again. It counts the changes that break the promise, and
   names each that gets by with an input for which the answer is another one. The exit code is 1 when any gets by. Nothing in FILE is changed.
3. **A change that changes nothing** is no fault: when the changed function is proved to give what the function gives, for every input, it is counted apart. That can be asked when the function only computes (it could be a
   `const func`) and gives one number or truth; otherwise it says that this is not known.
4. **Kon's own prover.** With `--provers 3` the prover in `v2/prover`, written in Kon, has to say so too. Where no z3 is on the machine (and `KON_Z3` names none) it answers alone, and the answer says so: it knows whole numbers and
   memory, not floats, and what it does not know stays not proved. A z3 that is named and does not start is still an error. With one prover it is asked what z3 gives up, and what either shows is proved; the answer names both.
5. **What is proved and what is only tried.** `--list` names every public function of FILE with one of four words: `proved` (it has a promise, and that holds for every input the promise allows; it says no more than the promise does),
   `not proved`, `only tried` (`NAME_test.kon` beside it calls it) or `neither`. A promise may stand in `NAME_promises.kon` beside `NAME.kon`, in a function that calls the one it speaks of: those who use that one then pay
   nothing for it. The exit code is 1 when a promise is not proved.

Tests: `v2/compiler/tests/two_provers.kon`, `v2/compiler/tests/library_promises.kon`, `v2/prover/prover_test.kon`, `v2/prover/solve_test.kon`.

### 26.149 Constants with a fraction, and tables of structs (2026-12-30)

```kon
const TICK: f64 = 1.0 / 60.0
const SIDE: u32 = 16
const HALF: f32 = SIDE as f32 * 0.5
const RED: Color = Color { r: 1.0, g: 0.25, b: 0.0 }
const PALETTE: [Color; 2] = [RED, faded(RED)]      // `faded` is a `const func`
```

1. **Worked out as the program would.** A constant expression may hold `f32` and `f64`: literals, `+ - * / %`, comparisons, minus, conversions by `as` from and to whole numbers and between the two, names of constants, `if`, and calls
   of a `const func`, which takes, returns and stores such numbers too. Each operation is that of its own width, so a constant has the bits the same line has in the running program; there is no wider number in between.
2. **Tables of structs.** The elements of a constant table (§26.33) may be structs that could be constants themselves (§26.40), also in rows. It lies in the program as such an array lies in memory, and `TABLE[i].name` reads that one field.
   A table that reads itself, one whose struct is not `Copy`, and one read by a `const func` (pass what it needs) are `K2-CONST-001`; so is one that a type or the length of an array needs, since the fields of structs are known only
   after those.
3. **A constant for a `view`.** A parameter `view T` takes a constant struct, an element of a constant table, a whole table and an enum's case as it takes the result of a call: the value is held for the call.

What a fraction calls that is no `const func`, `x.sqrt()` for one, is not known while the program is built.

Tests: `v2/compiler/tests/constant_values.kon` (random constants against the running program), `v2/compiler/tests/compact.js` with `fixtures/compact/constant`.

### 26.150 Lines that go on, `var (a, b)`, and a loop without end (2026-12-30)

```kon
struct Shape derive(Copy) {
    x: i32
    n: i32
    func moved(view self, by: i32): Shape { return Shape { x: self.x + by, n: self.n } }
    func twice(view self): Shape { return Shape { x: self.x, n: self.n * 2 } }
}
func halves(n: i32): (i32, i32) { return (n / 2, n - n / 2) }
func turns(limit: i32): i32 {
    var i: i32 = 1
    while true {
        if i > limit { return i }
        i = i * 2
    }
}
func main() {
    let shape = Shape { x: 1, n: 3 }
        .moved(4)
        // a remark between the lines
        .twice()
    print("{shape.x} {shape.n}")
    var (left, right) = halves(7)
    left += right
    print("{left} {turns(20)}")
}
```

1. **A line that begins with `.`** goes on with the value the line before it ends with, as one that begins with `|>` does (§26.87). Remarks and empty lines may stand between. Inside the block of a builder (§26.84) such a line is a part of
   its own, as before.
2. **`var (a, b) = value`** takes a tuple apart as `let (a, b)` does, and every name in it is a `var`, also in a tuple inside. Each name is a value of its own: changing it changes nothing in what was taken apart. A pattern that may
   not fit (`some(x)`) has no `var` form.
3. **A loop without end.** `while true` that no `break` of its own leaves is never passed, so a function whose last statement it is needs no `return` behind it. Written means written: `while 1 == 1` and `while some(x) = f()` are loops
   that end. A `break` with a name counts as leaving the loop, whichever loop it names.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/lines`.

### 26.151 What an argument lends begins with the call (2026-12-30)

```kon
struct Bank {
    n: i32
    func next(edit self): i32 {
        self.n += 1
        return self.n
    }
    func pay(edit self, x: i32, k: i32): i32 {
        self.n += k
        return x * self.n
    }
}
func fill(row: edit List<i32>, at: u64, value: i32) { row[at] = value }
func read(row: view List<i32>, at: u64): i32 { return row[at] }
func main() {
    var row: List<i32> = list[1, 2]
    fill(edit row, 1, read(row, 1) + 1)     // `row` is read first, then lent
    var bank = Bank { n: 0 }
    print("{row[1]} {bank.n}")
    print(bank.pay(bank.next(), 3))         // both take `edit self`
}
```

1. **When the loan begins.** `edit place` as an argument, and a receiver that the method changes, are found where they stand in the order of §3.4, but lent when the call begins. The arguments behind it may read the place. This takes the
   place of the end of §3.4 rule 2 and of what §4.1 says about a receiver that an argument overlaps.
2. **Changing it before the call.** When the place is a name, or a field that lies in it, the arguments behind it may also change it: its address stays the same. The function then sees what they left. In `bank.pay(bank.next(), 3)` that
   is the bank after `next`.
3. **An element does not wait.** In `set(edit rows[0], f(edit rows))` the element is found, and its index checked, before `f` runs, so `f` may not change `rows`: `K2-BORROW-001`.
4. **Only what is changed waits.** A `view` argument is lent where it stands: `both(row, grow(edit row))` stays `K2-BORROW-001`, for the reader would not see which of the two `row` it is.
5. **In the call it is alone.** Whatever another argument still holds of the place when the call begins, a second `edit`, a `view`, a part of it, is `K2-BORROW-001`; one that was given away is `K2-OWN-001`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/waits`, and the attack programs of `v2/ownership/tests`.

### 26.152 `==` between lists (2026-12-30)

```kon
struct Key derive(Equal) {
    parts: List<i32>
}
func main() {
    let a: List<u32> = list[1, 2]
    let b: List<u32> = list[1, 2]
    print("{a == b} {a != b}")
    let key = Key { parts: list[4] }
    let other = Key { parts: list[4] }
    print(key.equals(other))
}
```

This prints `true false` and `true`.

1. **What is compared.** `a == b` and `a != b` take a `List<T>`, an array, a `ViewSlice<T>` or an `EditSlice<T>` on either side, when both hold the same type and `==` compares it: numbers, `bool`, texts, and enums whose variants hold nothing.
   They are equal when they are as long and each element equals its neighbour. Lists of structs, Options and lists compare too (§26.204). Another element is `K2-TYPE-002`; For `<` of two lists see §26.207.
2. **Each side once.** The left side is worked out first, then the right one; both are only looked at. The walk ends at the first pair that differs, and does not begin when the lengths differ.
3. **Fractions** compare as in §4: a list that holds a NaN is not equal to itself.
4. **`derive(Equal)`** takes such a list or array as a field, except one of fractions, as it takes no fraction alone.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/equal`.

### 26.153 Constants and functions by their name (2026-12-30)

```kon
const FILE: str = "a.json"
func size(name: view String): u64 { return name.byteLength }
func more(one: edit i32, by: view i32) { one += by }
func main() {
    print(size(FILE))
    var all: List<i32> = list[1, 4]
    let by: i32 = 3
    parallelFor(edit all, 2, more, view by)
    print(all[1])
}
```

This prints `6` and `7`.

1. **A text constant** where a `String` or a `view String` is wanted is that `String`, as the text written there would be: `size(FILE)`, `let s: String = FILE`, a field of a struct.
2. **`view` before a constant** may stand in a call whose parameter is a `view`: `at(view TABLE, 2)` is `at(TABLE, 2)`. A constant is stored nowhere, so `let t = view TABLE` is `K2-TYPE-002`.
3. **A function of another file** is a value like one of this file: `parallelFor(edit all, 2, steps.add, view by)`, `let f = steps.twice`. It needs `pub`. A function with type parameters is no value (`K2-FRONTEND-001`).

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/named`.

### 26.154 `panic("why")`: a stop with a reason (2026-12-30)

```kon
struct Level {
    name: String
    width: u64
}
func find(all: view List<Level>, name: view String): view Level from all {
    for i in 0..all.length {
        if all[i].name == name { return view all[i] }
    }
    panic("no level {name}; {all.length} are known")
}
func main() {
    let all: List<Level> = list[Level { name: "one", width: 7 }]
    print(find(all, "one").width)
}
```

This prints `7`. Asked for the level `two`, it writes to the error stream and ends:

```text
panic: no level two; 1 are known
trap: stopped by the program at game.kon:9
  find at game.kon:9
  main at game.kon:13
```

Use it for what a right program does not come to. What can go wrong in a right program, a missing file or a wrong word typed in, belongs into a `Result` or an `Option`.

1. **It goes the ways of a `todo`** (§26.118): it has the type that is asked for there, as the last statement of a block it leaves the function, nothing is dropped any more, and a `@panic_handler` hears of it.
2. **Every build takes it,** also `--release` and `--kon-opt`.
3. **Its text** is one written there, with values in it too, a `String` or a loan of one. It is worked out only when the program stops. A text without values allocates nothing, so it may stand in a `@noalloc`
   function. No text, or two, is `K2-TYPE-002`.
4. **What it writes:** `panic: ` and the text, then the place as at every stop. With `KON_ASSERT_JSON=1` the first line is `{"panic":"...","file":"...","line":9}`. Where there is nothing to write with, in WebAssembly without
   Kon's page and with `--no-runtime`, it stops without words.
5. **Where it cannot stand:** a constant that comes to one while it is worked out is `K2-CONST-001`, a function with `@diff` is `K2-ATTR-004`, a shader `K2-SPIRV-010`.
6. **A name of your own:** a function of the program called `panic` keeps its meaning.

Tests: `v2/compiler/tests/fixtures/compact/panic`, and every program of `fixtures/compact/todo` with `panic` in the place of each `todo` (`compact/todo.js`).

### 26.155 The text of a number with a fraction (2026-12-31)

```kon
func main() {
    let tenth: f32 = 0.1
    print("{tenth} {0.1} {0.1 + 0.2} {1.0} {1.0e20}")
}
```

This prints `0.1 0.1 0.30000000000000004 1 1e+20`.

1. **The fewest digits:** `print` and `"{x}"` write the fewest digits that read back as the same number, an `f32` those for an `f32`. Of two such texts of one length it is the nearer. For a set number of digits there is `"{x:.2}"` (§26.106).
2. **Its form:** no point where nothing stands behind it. A power of ten, as `1e+20` or `1.5e-07`, from 10^17 on (`f32`: 10^9) and below 0.0001. A zero below zero is `-0`; what is no number is `nan`, `inf` or `-inf`, and a `nan` has no sign.
3. **It is the same everywhere:** in every build, on Windows, Linux and Android, in a browser, and in what a stop tells.

Tests: `v2/compiler/tests/language_cases.kon`, `web.js`, `wasm_own.kon`, `pure_numbers.js`.

### 26.156 `score: i64 = 0`: a field with a starting value (2026-12-31)

```kon
struct Hero {
    name: String
    score: i64 = 0
    items: List<String> = list[]
}
func main() {
    var hero = Hero { name: String("Mơ") }
    hero.items.add(String("rope"))
    print("{hero.name} {hero.score} {hero.items.length}")
    print(Hero { name: String("Koni"), score: 5 }.score)
}
```

This prints `Mơ 0 1` and `5`.

1. **What it does.** A literal may leave out a field that has a starting value; it is made anew for each literal. A field without one still has to be written.
2. **Any value of the field's type,** also a call: `at: Point = middle()`. It is checked where it stands, whether or not a literal uses it.
3. **It means what it means there.** It sees the names of its own file, also those that are not `pub`, never the names of the function that writes the literal, and not the other fields.
4. **The order.** What the literal writes comes first, in the order it is written, then the starting values in the order of the fields.
5. **An actor's fields** may have one too (§26.83). The variants of an `enum` have none.
6. **What it costs** is the call it stands for: `@noalloc` and `kon check --costs` count it at the literal, and a stop inside names it, as `Hero.score=`. A constant may hold such a struct when the value is made of numbers, texts and names.
7. **`derive(Json)` reads a text that leaves such a field out** and gives it its starting value, so a program reads what an older one saved. A field that is there with a wrong value is refused as before, and one without a starting value must be there.

Tests: `v2/compiler/tests/fixtures/compact/start`.

### 26.157 `where F: Call<i64, i64>`: a function that takes any closure (2026-12-31)

```kon
func apply<F>(f: view F, n: i64): i64 where F: Call<i64, i64> { return f(n) + f(1) }
func each<F>(f: edit F, n: i64) where F: CallEdit<i64, ()> { for i in 0..n { f(i) } }
func main() {
    let k = 5
    let add = capture(k) func(x: i64): i64 { return x + k }
    let short = apply(x => x * 2, 3)
    print("{apply(add, 3)} {short}")
    var sum = 0
    if true {
        var more = capture(edit sum) func(x: i64) { sum += x }
        each(edit more, 4)
    }
    print(sum)
}
```

This prints `14 8` and `6`.

1. **What it says.** `F` is something that can be called: the types it takes, and last the one it gives, as in `Func<...>`; `Call<()>` takes and gives nothing. A named function, a short one and a closure with what it holds all fit.
2. **Three of them** (§7): `Call` only looks at what the closure holds, `CallEdit` may change it, `CallOnce` may use it up. What asks less fits where more is allowed: a `Call` where `CallEdit` or `CallOnce` stands.
3. **The call.** `f(x)` in the function is like the call of a closure of that kind: a `Call` through a `view`, a `CallEdit` through an `edit`, a `CallOnce` as `(take f)(x)`, once.
4. **The types are found from what is given:** in `func map<T, R, F>(xs: view List<T>, f: view F): List<R> from (xs, f) where F: Call<view T, R>`, `R` is what the closure gives. A short function takes the types of its values from the bound.
5. **It costs nothing:** each closure gets its own copy of the function, with a direct call and nothing on the heap.
6. **One of them for a type,** with other bounds beside it: `F: Call<i64, i64> + Copy`. The struct or the enum says it for its own parameters; a method says it for those of its own. An interface of the program with the same name comes first.

Tests: `v2/compiler/tests/fixtures/compact/called`.

### 26.158 `at: str = caller()`: a function that knows where it was called (2026-12-31)

```kon
func play(name: str, at: str = caller()) { print("{name} from {at}") }
func main() {
    play("coin")
    play("jump", at: "the menu")
}
```

In the file `game.kon` this prints `coin from game.kon:3` and `jump from the menu`.

1. **What it is.** The default value `caller()` is a text that names the place of the call: the file without its folder and the line, as a stop of the program names them.
2. **Which line.** The one with the name that is called, also in a chain over several lines.
3. **To hand it on,** a function has such a parameter of its own and gives it to the next: `func both(name: str, at: str = caller()) { play(name, at) }`. Else the place is the one in `both`.
4. **Only as a default,** and of a `str` or a `String`. Anywhere else `caller` is a name like any other.
5. **It costs nothing:** the text is made when the program is built.

Tests: `v2/compiler/tests/fixtures/compact/caller`.

### 26.159 A name made from written numbers takes the type of its first use (2026-12-30)

```kon
func total(xs: view List<u64>): u64 {
    var sum = 0
    for x in xs { sum += x }
    return sum
}
func main() {
    let n = 2
    let xs: List<u64> = list[4, 5, 6]
    print("{total(xs)} {xs[n]}")
}
```

This prints `15 6`.

1. **What it does.** A `let`, a `var` or the name of a loop without a type, whose value is made of written numbers alone (`0`, `-5`, `2 * 3`, `if a { 1 } else { 2 }`, or other such names), stays open. The first place that asks it for a
   number type settles it, and the names it was made from with it.
2. **Nothing asked** makes it an `i64`, or an `f64` when it was written with a fraction, as before.
3. **One type for the whole function.** Once it is settled, a place that asks for another type is `K2-TYPE-002`. A closure and a `transaction` settle what is open before them.
4. **The number has to fit.** `-1` does not become a `u64`, nor `300` a `u8`, nor `1.5` an `i64`: such a name keeps the type of rule 2, and the place that asks is `K2-TYPE-002`.

### 26.160 Words of the language as names (2026-12-30)

```kon
func take(n: i64): i64 { return n + 1 }
func main() {
    let match = 3
    print("{match} {take(match)}")
}
```

This prints `3 4`.

1. **Which:** `capture edit err export match move ok some take type view when where`. All others stay reserved (`K2-SYN-003`).
2. **Where a name is made:** behind `let` and `var` when `=` or `:` follows, as the name of a loop, of a parameter with its `:`, and of a function.
3. **Where it is used:** from there to the end of the function, wherever what follows cannot follow the word itself: `match)`, `match + 1`, `match.start`, `match[0]`, `match = 4`. With a blank on both sides also `match - 1`. In all other
   places it is the word: `match x {`.
4. **A function** with such a name is called with the `(` right behind it, `take(3)`. In a file without such a function `take(x)` stays what it was. Between the braces of a text, `match(`, `some(`, `ok(` and `err(` are
   never such a call.
5. **A file that makes no such name** reads as it always did.

### 26.161 A struct or an enum on one line (2026-12-30)

```kon
struct Point derive(Copy) { x: i64, y: i64 }
enum Side { Left, Right }
func main() {
    let p = Point { x: 1, y: 2 }
    print("{p.x} {p.y} {Side.Left == Side.Right}")
}
```

This prints `1 2 false`. A comma may stand behind each field and each variant; between two on one line it has to. Methods have none.

### 26.162 An arm of a `match` without braces (2026-12-30)

```kon
func word(n: i64): str {
    return match n {
        0 => "none"
        1..10 => "some"
        _ => "many"
    }
}
func main() { print("{word(0)} {word(5)} {word(50)}") }
```

This prints `none some many`.

1. **What it does.** `pattern => x` reads as `pattern => { x }`, where `x` is one value or one statement (`return`, `break`, `n += 1`, a call). A `let`, a `var` or a `defer` needs braces, for it would end at once.
2. **An arm ends** with its line or a comma; a comma may also stand behind a `}`. So a whole `match` fits on a line: `match n { 0 => "none", _ => "many" }`.

### 26.163 An enum whose variants hold nothing is copied (2026-12-30)

```kon
enum Way { Up, Down }
func main() {
    let a = Way.Up
    let b = a
    print(a == b)
}
```

This prints `true`. Such an enum only tells which variant it is, so it is Copy without `derive(Copy)`, which may still be written. An enum with a type parameter, with a variant that holds a value, or with a `drop` is as before.

Tests for 26.159 to 26.163: `v2/compiler/tests/fixtures/compact/easy`.

### 26.200 `truncate`: a list made shorter in one step (2026-12-24)

```kon
func withoutBlanks(line: edit List<u8>) {
    var end = line.length
    while end > 0 && line[end - 1] == 32 { end -= 1 }
    line.truncate(end)
}
func main() {
    var names: List<String> = list[String("An"), String("Bình"), String("Chi")]
    names.truncate(1)
    names.truncate(5)
    print("{names.length} {names[0]}")
    var line: List<u8> = list[75, 111, 110, 32, 32]
    withoutBlanks(edit line)
    print("{line.length}")
}
```

This prints `1 An` and `3`.

1. **What it does.** `all.truncate(length)` keeps the first `length` elements of a `List<T>` or `AllocList<T, A>`. A length at or beyond the end changes nothing. `truncate(0)` is `clear()`.
2. **What is behind the new end is dropped once,** as `clear` does it; what is kept is not touched.
3. **The room stays.** The list keeps its block, so filling it again up to where it was asks for no memory.
4. **It changes the list,** as `pop` and `clear` do: it needs a `var` or an `edit`, and while an element or a slice of the list is lent it is `K2-BORROW-001`. The length is a `u64`, and may be worked out from the list itself:
   `all.truncate(all.length - 2)`.
5. **What it costs** is one comparison and one write when the elements own nothing, whatever their number, in every build mode; otherwise the drops.

Tests: `v2/compiler/tests/truncate_test.kon`, with `fixtures/truncate`.

### 26.201 `splitAt`: one slice as two that do not overlap (2026-12-25)

```kon
func fill(given: EditSlice<u64>, value: u64) {
    var to = take given
    for i in 0..to.length { to[i] = value }
}
func main() {
    var xs: List<u64> = list[1, 2, 3, 4, 5]
    var all = xs.editSlice(0, xs.length)
    let (left, right) = all.splitAt(2)
    var l = take left
    var r = take right
    l[0] = r[2]
    r[0] = l[1]
    let (first, rest) = r.splitAt(1)
    fill(take rest, 9)
    print("{xs[0]} {xs[1]} {xs[2]} {xs[3]} {xs[4]}")
}
```

This prints `5 2 2 9 9`.

1. **What it gives.** `all.splitAt(n)` of an `EditSlice<T>` or a `ViewSlice<T>` is a pair of the same kind of slice: the first `n` elements, and the rest. Either may be empty. A `List` is made a slice first, which says whether it is lent to be read or to be
   changed: `xs.editSlice(0, xs.length).splitAt(n)`. So is an array (§26.130).
2. **How the whole is given.** An `EditSlice` with a name is lent, so it needs a `var` or an `edit`, and until the last use of both halves it is `K2-BORROW-001` to read it, change it, split it again or give it away. After that it is whole again. With `take`, `(take all).splitAt(n)`,
   it is given away, as a parameter has to be, and the halves may be given back from the function (`from all`). A `ViewSlice` is copied and stays usable.
3. **The two never overlap.** So one may be read while the other is changed, and both may change at once. For the ownership checker each half borrows what `all` borrows, for as long as that half lives: the list may not grow, and no half outlives it
   (`K2-BORROW-001`, `K2-BORROW-004`). That the halves are apart is what the compiler promises here. So the two workers of a
   `scopedJoin` may have one each, `capture(edit left)` and `capture(edit right)`, where `T` is `Send`: the call comes back when both are done. A task
   of `scopedTasks` or a channel, which may go on, gets no slice (`K2-IFACE-001`).
4. **A cut beyond the end** stops the program: `trap: index out of bounds`, with both numbers, `7 is beyond the end, length 5`. A cut at the end is right.
5. **What it costs** is one comparison and one addition; no element is touched. An index into a half is checked against that half.

Tests: `v2/compiler/tests/split_at_test.kon`, with `fixtures/split-at`, and `v2/ownership/tests/attack6/split-*.kon`.

### 26.202 `clone()` of all that can be copied, and `derive(Clone)` (2026-12-31)

```kon
struct Sword derive(Clone) {
    name: String
    marks: List<String>
}
struct Hero derive(Clone) {
    best: Option<Sword>
    bag: List<Sword>
}
func twice<T>(x: view T): List<T> where T: Clone { return list[x.clone(), x.clone()] }
func main() {
    let old = Hero { best: none, bag: list[Sword { name: String("iron"), marks: list[] }] }
    var new = old.clone()
    new.bag[0].name.append("!")
    print("{old.bag[0].name} {new.bag[0].name}")
    print(twice(new.bag).length)
}
```

This prints `iron iron!` and `2`.

1. **What has it.** `x.clone()` is a value of its own: changing one leaves the other. A `String` has it; so do numbers and everything else that is Copy; a `List<T>`, an `Option<T>`, a `Result<T, E>`, a `Box<T>`, a `Map`, a `Set` and several values together, `(a, b)`, when each value in them has it, however deep; and a struct or an enum with a method `func clone(view self): Self`.
   A list of what is Copy is one allocation and one block copy, as before; any other list is made with room for all, then each element is copied in order.
2. **`derive(Clone)`** writes that method: `T { field: self.field.clone(), … }`, and a `match` for an enum. It adds the conformance `Clone`, so each field has to meet `Clone` too; one that has no `clone()` is told at the `derive` (`K2-FRONTEND-001`). It shows nothing that is not `pub`, so a `pub` type may derive it with fields of its own.
3. **`where T: Clone`** is a built-in interface of that one method. What is Copy, `String`, and a `List`, an `Option`, a `Result`, a `Box`, a `Map`, a `Set` or several values together of what meets it meet it by themselves; a struct or an enum says so, by `derive(Clone)` or `implements Clone`.
4. **What has none.** A value that holds loans, and a type of its own memory that does not say how it is copied. `List<File>.clone()` is `K2-TYPE-002`, and names the `File` in it; the hint is the line that declares it, with `derive(Clone)`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/clone`.

### 26.203 What is in a `Box`, read and changed where it stands (2026-12-31)

```kon
struct Rain {
    drops: i64
    name: String
    func more(edit self, by: i64) { self.drops += by }
}
struct Link {
    value: i64
    next: Option<Box<Link>>
}
func total(head: view Link): i64 {
    var sum: i64 = 0
    var at = view head
    while true {
        sum += at.value
        let some(next) = at.next else { break }
        at = view *next
    }
    return sum
}
func main() {
    var b = Box(Rain { drops: 1, name: String("rain") })
    b.drops += 1
    b.more(2)
    b.name.append("!")
    print("{b.drops} {b.name}")
    let last = Link { value: 3, next: none }
    let middle = Link { value: 2, next: some(Box(take last)) }
    print(total(Link { value: 1, next: some(Box(take middle)) }))
    var n = Box(4)
    *n = *n * 2 + 1
    print(*n)
}
```

This prints `4 rain!`, `6` and `9`.

1. **What is reached.** On a `Box<T>` with a name, `.field`, `.method()`, `[index]` and `for x in b` mean those of the `T` in it, through a box in a box as well. `intoRaw` and `clone` are the box's own; a `Box<dyn I>` has the functions of `I`, as before. It costs one read of the box's address.
2. **The whole of it** is `*b`: `*b` reads a value that is Copy, `*b = value` and `*b += value` give it another, `view *b` and `edit *b` lend it, `f(*b)` lends it to a `view T`, and `"{*b}"` shows it. One star opens one box.
   Nothing is opened unasked: a `Box<T>` is no `T`, so `f(b)` where a `T` is wanted is `K2-TYPE-002`, and the hint has the star. On a raw pointer `*p` stays as in §4.4.
3. **Whose it is.** What is in a box belongs to the box. It changes when the box was made with `var` or is lent `edit`; what is lent of it lends the box, and lives no longer than the box. To the rules of borrowing it is the one element of a list.
4. **Nothing is taken out** of a box that stays: `take b.name`, `take *b` and a method with `take self` are refused, as is `let x = *b` when the value owns memory. `unbox(take b)` gives all of it and ends the box; `b.name.clone()` gives a copy.
5. **A chain** of boxes is walked by a name that moves on, `at = view *next`, with no copy and no call.
6. **Copies and comparisons.** `b.clone()` is a new box around a copy, when a `T` can be copied (§26.202). `derive(Clone, Equal, Hash, Order, Show)` takes a field `Box<T>` for what is in it, so a type that contains itself derives them.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/box`.

### 26.204 `==` of a struct, an `Option` and what is in a box (2026-12-31)

```kon
struct Item derive(Equal) {
    name: String
    count: i64
}
struct Chest derive(Equal) {
    best: Option<Item>
    items: List<Item>
    next: Option<Box<Chest>>
}
func apple(count: i64): Item { return Item { name: String("apple"), count: count } }
func main() {
    let a = Chest { best: some(apple(1)), items: list[apple(2)], next: none }
    let b = Chest { best: none, items: list[apple(2)], next: none }
    print("{a == b} {a.items == b.items} {a.best != none}")
    print(apple(2) in a.items)
}
```

This prints `false true true` and `true`.

1. **What has it.** `a == b` and `a != b` take, on both sides the same type: what §4 compares; a struct or an enum with a method `equals(view self, other: view T): bool`, which `derive(Equal)` writes; and an `Option`, a `Result`, a list, a slice, an array, a `Box`, a `Map`, a `Set` or several values together, `(a, b)`, of what has `==`, however deep. `none` and `some(x)` may stand on either side; inside `{...}` of a text `none` and `some` of a number, a text or a `bool` written out may.
2. **Part by part.** A struct or an enum is asked by its `equals`, also when it was written by hand. Two Options are equal when both are `none`, or both hold a value and the values are equal; two Results when both are `ok` or both `err` and what they hold is equal; two maps when they have the same keys with the same values, in whatever order they came; two boxes when what is in them is. Fractions compare as in §4, so `some(nan)` is not equal to itself. The answer comes at the first part that differs.
3. **Each side once.** The left side is worked out first, then the right one. A side with a name is only looked at and stays whole; one without a name is dropped after the comparison.
4. **What has none.** A struct or an enum without `equals`, a map whose values are fractions, a function and a value of a type parameter without the bound have no `==`: `K2-TYPE-002`, and the way on names the innermost type that lacks it. For `<` see §26.207.
5. **A type says so.** Behind `where T: Equal` a value of `T`, and what holds one, has `==`.
6. **Where else.** `x in items` (§26.74) looks for an element of any such type.
7. **`derive(Equal)`** takes every field and payload whose type has `==`, except one that holds a fraction; an `equals` it writes compares each with `==`.

### 26.205 What texts and lists can do without an import (2026-12-31)

```kon
func main() {
    let line = " pear, fig,apple "
    var fruits: List<String> = list[]
    for part in line.split(",") { fruits.add(part.trim()) }
    fruits.sort()
    print(fruits.join(" "))
    print(line.contains("fig"))
}
```

This prints `apple fig pear` and `true`.

1. **Texts.** Behind a `String`, a `str` or a text written out stand the functions of `std/text.kon` of these names, with no `import`: `contains`, `startsWith`, `endsWith`, `find`, `split`, `lines`, `trim`, `replace`, `toLowerAscii`,
   `toUpperAscii`, `parseInt`, `parseUint`, `parseFloat`, `substring`; and `join` behind a `List<String>`.
2. **Lists.** Behind a `List<T>` stand those of `std/sort.kon`: `sort()` where `T` has an order, `sortBy((a, b) => ...)`, `reverse()` and `swap(i, j)`, which stops the program when a number is no place in the list.
3. **Changed where they stand.** `xs.sort()` changes `xs` as `xs.add(1)` does, so no `edit` is written; `xs` has to be a `var` or an `edit` parameter (`K2-BORROW-002`), and a list without a name is refused, for nobody would see the change.
4. **What goes first.** A method or a field of the type, then a function of the file or of a file it imports (§26.90), and only then these. So a program that has an own `contains` means its own.

A file that writes none of these words behind a dot reads nothing more. The machine code is that of the call with the `import`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/ready`.

### 26.206 A list, an Option and several values in a text (2026-12-31)

```kon
struct Player derive(Show) {
    name: String
    scores: List<i64>
}
func main() {
    let all = list[Player { name: String("Mo"), scores: list[3, 5] }]
    let nobody: Option<Player> = none
    print(all)
    print("{all[0].scores} {all.length > 0} {nobody}")
    print((1, "a", list["", "b"]))
}
```

This prints `[Player(name: Mo, scores: [3, 5])]`, `[3, 5] true none` and `(1, "a", ["", "b"])`.

1. **What is shown.** A list, a slice and an array are `[1, 2]`, an Option is `some(1)` or `none`, a Result is `ok(1)` or `err("why")`, several values together are `(1, true)`, a `Map` of `std/map.kon` is `["An": 3]` and
   a `Set` is `["An"]`, in the order in which `keyAt` and `at` count them, and a box is what is in it, however deep one stands in another.
   A struct, an enum and a type parameter in them are what their `toText` gives (§9).
2. **Texts in it** stand between quotes, as they are: `["An", ""]`. By itself, or as a field of a struct with `derive(Show)`, a text has none.
3. **Where it may stand.** In `print(xs)` and in the braces of a text. The value is only looked at. A form (§26.106) says its width of the whole, `{xs:>12}`, and what it says of numbers of each number in it: `{xs:.2}` is `[1.00, 2.50]`
   for fractions, whole numbers beside them stay as they are, and `{bytes:x}` is `[a, ff]`. `K2-FORMAT-001` when no number in it is of that kind, and for `0`.
4. **`derive(Show)`** takes a field of such a type when all that is in it has `Show`. `where T: Show` asks for a type with `toText`; it does not take a list.
5. **What it costs.** One text grows as the values come; each number and each value with `toText` makes a text of its own on the way.
6. **What has no text.** A function, a raw pointer, and what holds one of them, or a type without `Show`: `K2-IFACE-001` names the type that lacks it.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/many`.

### 26.207 Several values, lists and Options as keys and in order (2026-12-31)

```kon
import "std/map.kon" as map

struct Rank derive(Equal, Order) {
    points: i64
    names: List<String>
}
func main() {
    var walls = map.map<(i64, i64), str>()
    walls.insert((3, 4), "stone")
    print(walls.get((3, 4)))
    var ages = list[("Mo", 12), ("An", 30), ("Mo", 9)]
    ages.sort()
    print(ages)
    print(Rank { points: 3, names: list["a"] } < Rank { points: 3, names: list["b"] })
}
```

This prints `some("stone")`, `[("An", 30), ("Mo", 9), ("Mo", 12)]` and `true`.

1. **What holds others.** Several values together, a list, a slice, an array, an `Option` and a `Box` meet `Equal`, `Hash` and `Order` (§6) when each value in them does. So they are keys of a `Map` and values of a `Set`, `sort()`
   puts them in order, and a struct or an enum with `derive(Hash, Equal, Order)` may have them as fields. They have `.hash()`, `.equals(other)` and `.compare(other)`.
2. **Order.** The first part that differs decides, and none behind it is asked. Of two lists that begin alike the shorter one is less; `none` is less than every `some`; what is in a box stands for the box.
3. **Hash.** Equal values have equal hashes. The number itself may be another in a later version, so none is saved.
4. **Less than.** `<`, `<=`, `>` and `>=` compare two values of one type that has `Order`: several values, lists, slices, arrays, a struct or an enum with `compare`, and `T` behind `where T: Order`. Each side is worked out once, the
   left one first. An `Option` or a box by itself is refused (`K2-TYPE-002`), for mostly what is in it was meant.
5. **Fractions** have none of the three, and so neither has what holds one: `K2-IFACE-001` or `K2-TYPE-002`, and the way on names the innermost type that lacks it.

6. **What has none.** A `Result`, a `Map` and a `Set` are compared with `==` (§26.204) and have neither a hash nor an order, and so neither has what holds one.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/keys`.

### 26.208 What numbers can do without an import (2026-12-31)

```kon
func main() {
    let lives: i32 = 3
    let speed: f64 = -7.5
    let point: f32 = 2.0
    print("{lives.min(5)} {speed.abs()} {(12).clamp(0, 9)}")
    var best: i64 = 0
    for score in list[2, 5, 4] { best = best.max(score) }
    print(best)
    print((point * point + 16.0).sqrt())
}
```

This prints `3 7.5 9`, `5` and `4.472136`.

1. **For every number.** Behind a number of any type stand `min(b)`, `max(b)` and `clamp(low, high)`; behind one that can be below 0 also `abs()`. `abs` of the smallest whole number of a type does not fit it and stops the program.
2. **Fractions.** Behind an `f64` or an `f32` stand `sqrt()`, `floor()`, `ceil()` and `round()`. Rounding gives a fraction again, and one half goes away from 0. `min` and `max` with NaN on either side give `b`.
3. **Curves.** Behind an `f64` or an `f32` stand `pow(by)`, `exp()`, `ln()`, and in radians `sin()`, `cos()`, `tan()`, `atan()` and `y.atan2(x)`. Behind an `i32`, `i64`, `u32` or `u64` stands `pow(by)` with a `u64`, and what does not fit stops the program.
4. **The type stays.** What comes out has the type of the number before the dot, and every other number given has it too (`K2-OVERLOAD-002`). A number written out before the dot is an `i64` or an `f64`: `(5).max(n)`.
5. **What goes first.** A method or a field of the type, then a function of the file or of a file it imports, and only then these (§26.205).

The functions are those of `std/numbers.kon` and `std/curves.kon`.

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/numbers`, and `v2/lib/numbers_test.kon`.

### 26.209 A part that is lent on out of a pattern or a loop (2026-12-31)

```kon
struct Shop { prices: List<i64> }
func dearest(shop: view Shop, least: i64): Option<view i64> from shop {
    for price in shop.prices {
        if price > least { return some(price) }
    }
    return none
}
func main() {
    let shop = Shop { prices: list[3, 5] }
    print(dearest(shop, 3) ?: 0)
}
```

1. **What is lent on.** In a function whose result lends a `view T`, by itself or in an `Option` or a `Result`, a name that a `for` over a list or a pattern of a `match` gives to a `T` is the part itself, for a `T` that can be copied too: it may be given back.
   Before, only a `String` or another type without copies could be, so a generic `Option<view T>` failed for numbers. A name made by `let` holds a copy, and a copy cannot be lent beyond the function (`K2-BORROW-003`).
2. **Everywhere else** such a name is the value, as in any other function: `let copy = price` copies, `price + 1` adds, and a function that takes an `i64` gets one.
3. **While it is used,** what it is a part of cannot change, as with a `String`: `held = none` after `match held { some(price) => ... }` has begun is refused in the arm that still reads `price` (`K2-BORROW-001`).

Tests: `v2/compiler/tests/compact.js` with `fixtures/compact/onward`.

### 26.210 Data that several machines change: std/merge.kon (2026-12-31)

```kon
import "std/merge.kon" as merge

func main() {
    var mine = merge.clock(1)
    var theirs = merge.clock(2)
    var here = merge.row<str>()
    here.insert(0, "milk", edit mine)
    var there = here.clone()
    here.insert(1, "bread", edit mine)
    there.insert(0, "eggs", edit theirs)
    there.remove(1)
    here.merge(there)
    there.merge(here)
    print(here.values())
    print(here == there)
}
```

This prints `["eggs", "bread"]` and `true`. Each machine works on its copy, also without a network, and nobody has to decide.

1. **The same everywhere.** `Count`, `Latest<T>`, `Table<K, V>` and `Row<T>` have `merge(other)`. Copies that have seen the same changes are equal, in whatever order they saw them, and seeing one twice changes nothing.
2. **Whose change stays.** In a `Count` all changes count. In a `Latest`, and in a `Table` under one key, the later change stays, a removal too. A change is later than all that its maker had seen in that value; of two that knew nothing of each other the one of
   the machine with the larger number is later. The time of day is not asked.
3. **A row.** What was put in behind an item stays behind it, and what one machine wrote in one go stays together. A removed item is gone from `values()`, but its place is kept, for something may still come to stand behind it.
4. **One change alone.** `insert` and `remove` give the name of the item, `row.part(name)` the item to be sent, and `other.apply(part)` takes it in. It is `false` when the item before it has not come yet: try it again after the next ones.
5. **One number for each machine.** Two machines with the same number in `merge.clock(number)` make changes that cannot be told apart, and end differently.
6. **What does not fit stops the program:** a place behind the end of a row, and a sum that does not fit an `i64`.

An `insert` or `remove` counts from the start of the row to its place, so a row suits texts and lists of some ten thousand items.

Tests: `v2/lib/merge_test.kon`, with four machines that change and merge at random, and `v2/compiler/tests/compact.js` with `fixtures/compact/merge`.

### 26.211 A calculation that stops the program every time: `always-stops` (2026-12-31)

```kon
func main() {
    let level: u8 = 200
    print(level + 100)
}
```

`kon lint` says `level.kon:3: always-stops: `level + 100` stops the program every time: 200 + 100 here, which does not fit `u8``. The program still builds, and stops there when it runs.

1. **What is found.** A `+`, `-`, `*`, `/` or `%` whose result does not fit its type, a division by 0, and a place outside an array or before the first item, where every number of it is known: written out, a constant, or a local that got such a number.
2. **Only what surely runs.** A function is read from its beginning to its first `if`, `match` or loop, with the condition of that one. What stands in it or comes after may never run, and so nothing is said of it. The right side of `&&` and `||` is left out for the same reason.
3. **What is not said.** A function under `@wraps`, where numbers go round on purpose; a number that somebody else may have changed, after `f(edit n)`; a generic function; and more than the first such place of a function.

Tests: `v2/compiler/tests/lint.js`.

### 26.212 A whole list where a slice is asked for (2026-12-31)

```kon
func total(xs: ViewSlice<i64>): i64 {
    var sum: i64 = 0
    for x in xs { sum += x }
    return sum
}
func main() {
    let sold: List<i64> = list[3, 4, 5]
    print(total(sold))
    print(total(sold.slice(1, 3)))
    print(total([10, 20]))
}
```

This prints `12`, `9` and `30`. `total(sold)` means `total(sold.slice(0, sold.length))`.

1. **What fits.** Where a call asks for a `ViewSlice<T>`, of a function, a method or a function value, a `List<T>` or a `[T; N]` lends all of its elements: a name, a field, an element, what is written in the call or what another call gives. The element type is the same; nothing is converted. In a generic function `T` is found from the elements.
2. **To change it.** Where an `EditSlice<T>` is asked for, `edit xs` lends all of it to be changed, and `xs` alone is refused with the word that is missing.
3. **An exact fit comes first.** Of several functions of one name, one that takes the list as it is, is called before one that takes a slice of it.
4. **Once.** What stands in the argument runs one time: `total(rows[next(edit at)])` calls `next` once.
5. **The loan** is that of `slice` (§26.138): what the call gives back `from xs` looks into the list, and a list without a name ends with the line.
6. **Only in a call.** `let part: ViewSlice<i64> = sold`, a field and a `return` write the slice out.

Tests: `v2/compiler/tests/fixtures/compact/entire`.

### 26.213 Operators whose two sides differ, and `+=` for structs (2026-12-31)

```kon
struct Vec implements Copy, Add, Mul {
    x: f64
    y: f64
    func add(view self, other: Vec): Vec { return Vec { x: self.x + other.x, y: self.y + other.y } }
    func mul(view self, by: f64): Vec { return Vec { x: self.x * by, y: self.y * by } }
}
func main() {
    let speed = Vec { x: 3.0, y: 4.0 }
    var at = Vec { x: 1.0, y: 1.0 }
    at += speed * 0.5
    at += 2.0 * speed
    print("{at.x} {at.y}")
}
```

This prints `8.5 11`. It adds to the operators of §26.17.

1. **By the right side.** A struct may have several `add`, `sub`, `mul` or `div`, each for another type on the right, and each with a result of its own. The one that takes the right side is called. A number written out fits a method for numbers with a fraction, and one for whole numbers when it is whole. Nothing else is converted: `v * n` with an `n: i64` is refused where only `f64` is taken.
2. **A number first.** `2.0 * v` is `v * 2.0`, by the same `mul`; the left side is still worked out first. This holds for `*` alone: `2.0 / v` is refused.
3. **With `=`.** `v += w`, `-=`, `*=` and `/=` mean `v = v + w` and so on. The result has to be of the type of `v`. While the right side is worked out `v` is lent, so it cannot change `v`.
4. **Once.** `all[next(edit at)] += v` calls `next` once.
5. **A bound.** `T: Mul` in a generic function asks for the `mul` that takes the type itself and gives it back, as §26.23 says. A struct that has only one for numbers does not meet it.
6. **Parameters of its own.** Beside those, one `add`, `sub`, `mul` or `div` may have type parameters (§26.23), as `func mul<const T: i64>(view self, other: Of<T>): Of<L + T>`. The methods without are tried first, in a call `a.mul(b)` too. `std/quantity.kon` is made so.

Tests: `v2/compiler/tests/fixtures/compact/mixed`.

### 26.214 Imports by name (2026-12-31)

```kon
import text
import std.map as maps
import units.hero
import level.act
```

A library is asked for by its name, not by the way to its file.

1. **The standard library.** `import text` is `std/text.kon`, and so is `import std.text`.
2. **The engine, by its group.** `import level.act` is the file `act` of the group `level`; `import konrender` is a group's main file. A file in no group has the group `engine`.
3. **One's own files.** `import tools` is `tools.kon` beside the source with the import, or in the folder with `kon.toml`; `import units.hero` is `units/hero.kon` there. `import deps.physics` is the package `physics` of `kon.toml`.
4. **The name in the file** is the last word, `hero.make()`; `as` gives another.
5. **Two meanings are refused.** A name that is a file of one's own and one that comes with Kon is an error that gives both ways to write it. Nothing is chosen in silence.
6. **A name that gives no file** is an error; where files of that name stand in groups, it names them.
7. **A path in quotes** stays as it was, and is the only form for a data file.

Tests: `v2/compiler/tests/named_imports.kon`.

### 26.220 WebAssembly without clang (2026-12-24)

```powershell
kon build game.kon --target wasm32-web --kon-opt -o game.wasm
```

Konpiler writes the module itself: its own graph, its own optimizer, a runtime in Kon. How is in
WASM_BACKEND.md.

1. **Who makes it.** With `--kon-opt` Kon does. Without it the clang named by `KON_WASM_CC` or `KON_CC` does, and Kon when neither is set. For `--web` and `kon play --web` (§26.29) Kon does, unless a clang that has `wasm-ld` is
   named or `--link` brings C.
2. **No other backend steps in.** What Kon cannot make yet is refused with `K2-WASM`, the reason and the function, exit code 14 and no file: a function the page does not
   have. A clang that is named and missing is an error, not a reason to take the other.
3. **It does what the program does on Windows:** the same lines, the same exit code, the same numbers to the last bit, with those of `sin` and `pow`.
4. **A trap says its kind, its file and line, its values** (§26.129) **and its function,** as on Windows, and then stops the module. The functions around it are left to the browser. A list that cannot grow says the kind alone. `--no-debug-traps` and
   `--release` say nothing.
5. **A stack that is full stops the module** before anything else in memory is written. It has 1 MiB.
6. **A call by `@tailcall` takes no stack,** also through a function value.
7. **The same source gives the same bytes.**
8. **The limits of the target stay** (§26.29): one thread, no files, no network, 4 GiB of memory, 2 GiB in one piece.
9. **A vector of `std/simd` is a vector there.** Its operations are those of SIMD128 and give the lanes that they give on Windows, to the last bit; `fma` rounds once, though SIMD128 has no instruction for it.
10. **A slice and a struct cross to the page** as C on wasm32 passes them, for an `extern` function and for an `export func` with a struct. A slice is an address and a count of 64 bits (a `BigInt` in JavaScript). A struct
    that holds one number and nothing else, no padding either, is that number. Of any other the address of a copy is passed; one that is given back is written at an address that comes first. `i8`, `i16`, `u8`, `u16` and `bool` are an
    `i32` with the same value. Addresses have 32 bits, also inside a struct. `@packed`, `@align` and `@link_name` count.
11. **What cannot cross is named:** `K2-WASM`, the function, its parameter, the place, exit code 14. Beside a slice or a struct that is a `str` or a function; for a `str`, pass a `ViewSlice<u8>`.
12. **The starter games run in the browser,** made by `--web`, as under `kon play --headless`: the same state, events, numbers and picture.
13. **An ordinary loop is done in lanes** where it is on Windows: a loop that does the same with each element of its lists, or adds up whole numbers. The result has the same bits as one element after the other; floats are added in
    the order the program says.

Tests: `v2/compiler/tests/wasm_own.kon`: the programs of `fixtures/web/own/programs.txt` and random ones in Node beside the same source on Windows, what stops tell, 52 planted faults, what crosses to a page that knows only C's rules, both starter games, and the rules above.

### 26.240 Shaders for browsers: `--target wgsl` (2026-12-25)

```powershell
kon build triangle_vert.kon --target wgsl -o triangle_vert.wgsl
```

A browser takes shaders as WGSL text only. Kon makes that text from the same source as the SPIR-V for Vulkan. How is in
WASM_BACKEND.md; how a page uses it, in the [guide](guide/WEB.md#webgpu).

1. **One text for each shader,** of both ways to write one: `@compute`, `@vertex`, `@fragment`, and `@shader(...)`. Without `-o` it stands beside the source with the end `.wgsl`. A tile program (§26.58) gives one for each size, `NAME.16.wgsl`.
2. **The names of the functions to start** are `vertex_main`, `fragment_main` and `compute_main`. No name of one stage is in another's text, so the texts of a vertex and a fragment shader put together are one module.
3. **Bindings and locations are those of the source.** A picture that is read between its pixels (`Texture2D`) needs two in a browser: the picture has its own number, its sampler 100 more. A push constant block is a uniform block at `@group(3) @binding(0)`.
4. **The picture is the one that Vulkan draws,** the same side up.
5. **Whole numbers give the same bits,** also those of 64 bits, which WGSL has not. For floats WGSL promises less than SPIR-V: a card may do a product and a sum with one rounding, and need not keep infinities and NaN.
6. **What a browser cannot do is refused** with `K2-WGSL-001` and the reason, exit code 3 and no file: rays, floats of 64 bits, and one picture that a shader both reads and writes.
7. **The same source gives the same text.**

Tests: `v2/compiler/tests/wgsl_own.kon`: every shader of the repository from its SPIR-V and from its WGSL, functions by chance beside the same source on Windows, 28 planted mistakes, 48 texts that are no WGSL, and in Edge on the graphics card a triangle and 38 functions.

### 26.215 Texts and guests (2026-12-31)

1. **A function from outside may take a `view str`.** It is given any text: a `str`, a `String`, a text put together in the call. The other side gets an address and a length of 64 bits, as for a `ViewSlice<u8>`, and no 0 behind it. The text is lent for the call.
2. **`export func` takes none.** Who calls it from another language gives an address and a length by themselves; `K2-FFI-001` says so.
3. **`--target wasm32-guest` makes a part for `std/guest`.** It has no `main`. Every `extern "C"` function that the runtime does not know is asked of the program that loads it. Kon's own backend makes it, without lanes.
4. **A guest reaches only what it is offered.** `guest.open` compares each function it wants, name and types, with the offers and refuses the first that is missing.
5. **It is counted.** A call ends with a reason past its steps or its memory, and at every fault; the program that called goes on, and the same call takes the same steps everywhere.

Tests: `v2/compiler/tests/guest_mods.kon`, `v2/lib/guest_test.kon`; the machine beside V8 in `v2/compiler/tests/sandbox.js`.
