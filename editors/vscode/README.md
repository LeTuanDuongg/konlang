# KonLang for Visual Studio Code

Official Visual Studio Code extension for **KonLang v2.0** (`.kon`).

KonLang is a native, statically typed programming language with ownership and borrowing. The extension connects to the local Kon compiler for language services: unified readable syntax, inline methods, explicit capabilities (`view`, `edit`, `take`), scope actions (`defer`), transparent type aliases, pattern matching, and offline compiler diagnostics.

---

## Features

### 1. Syntax Highlighting (KonLang v2.0)
- **Functions & Methods**: Highlights `func name(...)`, inline methods with explicit receivers (`view self`, `edit self`, `take self`), and return origin annotations (`from source`).
- **Data Types**: `struct`, `enum`, `interface`, `implements`, `where`, and `type` aliases.
- **Ownership & Capabilities**: `view`, `edit`, `take`.
- **Control Flow & Scope**: `if`, `else`, `while`, `for ... in`, `for edit ... in`, `match ... when`, `defer { ... }`, `try`.
- **V3 syntax**: Highlights `errdefer { ... }`, `const func`, and `derive(...)` clauses on structs and enums.
- **String Interpolation**: Full support for `"text {expression}"` with `{{` and `}}` escaping.
- **Literals & Collections**: `list[...]`, `[...]`, numbers (hex, octal, binary, floats with underscores), nested block comments `/* /* */ */`.
- **Legacy Migration Warnings**: Subtle highlighting of obsolete v1 syntax (`fn`, `let mut`, `Vec<T>`, `?`, `->`, `::`).

### 2. Editor Intelligence
- **Document Symbols & Outline**: View all functions, structs, fields, enums, variants, interfaces, type aliases, and constants in the breadcrumb and outline view.
- **Go to Definition**: Jump directly to definitions in the same document or across relative `import "..." as alias` files.
- **Hover Documentation**: Hover over any keyword, standard type (`String`, `List`, `Option`, `Result`, `Arena`, `AllocList`), or method (`byteLength`, `characterCount()`, `graphemeCount()`) for detailed contracts from the v2.0 specification.
- **Autocompletion**: Source-derived scope, field, method and public import completions, plus keywords and built-in types. Semantic completion requires source that the frontend can analyze.
- **Find References**: Resolve references across the open project import graphs; shadowed bindings remain separate.

- **Rename**: Versioned edits across checked open import graphs; candidates are rechecked for name capture, type and ownership errors before returning edits. Malformed open roots can prevent rename. Sources are never written by the server.
- **Semantic tokens**: The same frontend identities classify types, parameters, variables, fields, functions and methods.

### 3. Snippets
Includes 25+ standard snippets for KonLang v2:
- `func`, `func-unit`, `method-view`, `method-edit`, `method-take`
- `struct`, `struct-impl`, `enum`, `interface`, `type`, `const`
- `defer`, `if`, `ifelse`, `while`, `for`, `for-edit`, `for-range`, `match`
- `main`, `main-i32`, `print`, `list`, `try`, `unsafe`, `closure`

### 4. Compiler Integration
- **Run**: The play button at the top right, or F5, saves the file and runs it in the terminal.
- **Debug**: Click left of a line number to stop there, then **KonLang: Debug Current File**. The program is built and stops at that line: every variable is there with its value, a list opens element by element, and one can go on by a line, into a call or out of it. A stop may have a condition such as `gold < 0`, or only write `{name} has {gold}` to the debug console. Windows only. Without the editor it is `kon debug`.
- **Formatting**: Saving a file runs `kon fmt` on it, or use Format Document. Turn it off with `"[kon]": { "editor.formatOnSave": false }`.
- **Errors in place**: Opening or editing a file runs the local `kon lsp` on unsaved overlays and marks errors in the original file, including imports and related borrow locations.
- **Inlay hints**: Inferred types, the `view`, `edit` and `take` the source leaves out, and the contexts a call passes on. Turn them off with `editor.inlayHints.enabled`.
- **Quick fixes**: Missing `take` or `edit`, borrows that need a copy or clone, a missing `from`, number conversions, missing imports, misspelled names and unsanitized input.
- **Completion**: One entry for each overload with its signature, the methods behind `dyn`, and interfaces after `dyn`.
- **Strict taint**: `konlang.strictTaint` reports external input that reaches a sensitive call (`K2-TAINT-001`).
- **Overflow**: `konlang.checkOverflow` says whether numbers that do not fit their type are errors (`K2-CONST-001`, and a stop when the program runs): `on`, `off`, or as `kon` itself does.
- **What a running game was like**: what `kon sense` finds in a game that runs live, a sound that is missing or a picture that came late, stands at its line and goes away when the next run no longer has it.
- **Offline Diagnostics Guide**: Command `KonLang: Explain Diagnostic Code (kon explain)` provides instant offline explanations, invalid examples, and recommended fixes for codes like `K2-BORROW-001`, `K2-OWN-002`, `K2-SYN-001`, etc.

---

## Replay timeline

**KonLang: Replay Timeline (.ktr)** opens a trace written by a `--trace-failure` build. Drag the slider or use the
arrows to move through the ticks: the state after each tick is listed with what changed marked, and the functions on
the stack with their locals. It runs the traced program, so it needs a trusted workspace. See
`docs/v3/language/REPLAY.md`.

## Installation

### From VSIX Package

1. In VS Code, open the Command Palette (`Ctrl+Shift+P` or `Cmd+Shift+P`).
2. Run **Extensions: Install from VSIX...**.
3. Select `konlang-2.0.6.vsix`.
4. Reload or restart VS Code.

### From Command Line

```bash
code --install-extension konlang-2.0.6.vsix
```

---

## Configuration

| Setting | Default | Description |
|---|---|---|
| `konlang.compilerPath` | `""` | Path to `kon.exe`. When empty, uses `%LOCALAPPDATA%\Kon\kon.exe`, then `kon` on `PATH`. |
| `konlang.link` | `[]` | Passed to `--link` when checking and running. Not needed for `std/` imports. |

---

## Specification Reference

Designed according to **KonLang v2.0 Specification Revision 1.3** (`KON_V2_SPEC.md`).
