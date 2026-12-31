# What is in the kon.exe that people download

The package holds the standard library as one compiled file. That was made while Kon's source was private; it stays, since the file
is small and a damaged or changed one is refused. This page says what is in the `kon.exe` that `v2/dist/build.js` makes, what is not, and what that cannot
prevent. Making a package publishes nothing.

## What is in it

| Part | Form |
| --- | --- |
| The compiler and its tools | Machine code, without debug information. The compiler, `kon graph` and the launcher are built for the package, with no table of source files |
| The runtime and what the library calls in the operating system | Objects and archives |
| The standard library | One file, `std/std.konlib` (below) |
| The guide, `kon guide` | Inside the compiler, packed. Pages written for readers; the gate row `guide` finds no line of 44 letters or more of Kon's sources in them |
| Project templates, the examples `kon new`, `kon build --web` and `kon anything` copy | Readable, for their users |
| `bin/runtime/web/stdlib.h` and `string.h` | Readable: C declarations for C code in a browser program |
| Clang, LLD, the headers and libraries of mingw-w64 | As their authors give them out, with their licences |

## The compiled library

A generic function is compiled in the user's program, a contract is proved there, and an editor shows a function's documentation, so
the library cannot be machine code alone. `std.konlib` holds each module as its declarations, and each declaration as numbers: which
word, name or line break comes next.

- **Gone:** comments, the spacing, the names of locals (`v1`, `v2` in each function), and those of private functions, types and
  constants (`f1`, `T1` in each module).
- **Kept:** the names of `pub` items, their parameters, fields and variants, since programs write them; the documentation (`///`) of
  `pub` items; texts a program prints; and a private name that the compiler also
  writes in a text of its own, since it might look for it. `closed_test.js` prints how many.
- The line of every declaration is the line it has in the source, so a trap in the library reads `std/refs.kon:28`, which tells us where
  to look and a reader nothing more. Columns differ, since indentation is not kept.

The format is described at the top of `v2/compiler/library_v2.kon`; `v2/dist/library` writes it. The packer reads back what it wrote and
compares every word, and checks every module once more from the packed form.

### Nothing in it is believed

The file holds no result of a check. The compiler turns a declaration back into tokens and then parses, types and checks it like any
other source, so a library file cannot say "this is safe", and what `--safe-only` and `--trust-report` say of a program comes from the
code, as it does with sources.

That it is the right file is known from its digest. The head of the file holds a SHA-256 of every module, and `kon.exe` holds the SHA-256
of that head. A file that is damaged, cut, changed by somebody with digests of its own, or of another Kon is refused:

```
K2-FRONTEND-001: the standard library beside this compiler, std/std.konlib, is missing, damaged or of another version; install Kon again
```

A module is hashed when a program uses it. A `.kon` file laid beside `std.konlib` is not part of the library. A program's own `std/`
folder still comes before the toolchain's, as [the package's README](../../v2/dist/README.md) says, and in the trust report its code
counts as the program's.

Whoever can write into the installation can also replace `kon.exe` itself. The digest guards against damage and mixed versions and against
a library passed around by itself, not against somebody who already controls the machine.

### Only what a program reaches is read

A build takes the declarations whose names the program writes, those that they write, and so on. The rest is never parsed. What is
left out becomes blanks of the same size, so every line of a module stays where it was, and the program consists of the same functions as
one made from the sources. Now and then two helpers for lists stand in another order in it.
If a program does not compile that way it is compiled once more with the whole library, so an error message is never the result of
something left out.

Measured on 2026-12-22 in processor cycles, against the same compiler reading sources: a build of a program with `std/json` takes 9% less, a
small server with five modules 21%, one that imports every module 46%, and one that imports nothing the same. The library is 1.2 MB
where its sources are 2.3 MB.

## What this cannot prevent

- **Machine code can be disassembled.** `kon.exe` shows its instructions, its texts and its calls to the system to anyone with a
  disassembler. That takes work and gives no names and no comments, but it cannot be prevented, only made slower. Kon adds no
  obfuscation: it would cost speed and stop nobody who is patient.
- **The library's code can be turned back into Kon.** The compiler has to do it for every build, so a determined person can too, by
  reading the format out of the compiler. They get working code, without comments, without the names of locals and of most private functions,
  one declaration at a time. How an algorithm of the library works can be learned from that.
- **A program holds the library code it uses**, compiled, as it did before.
- The licence forbids recovering the source where the law lets a licence do so. That is a rule for people, not a lock.

What must not be learned by anyone must not be in the package.

## Making one

```
node v2/dist/build.js COMPILER_DIR LLVM_MINGW kon.exe
node v2/dist/closed_test.js kon.exe COMPILER_DIR
node v2/dist/test.js kon.exe
```

`COMPILER_DIR` is what `self_host.js` built. The parts of the runtime for other targets are C, and are compiled when the package is made.
A Linux, Android or WASI object needs its system's headers, and llvm-mingw's Clang makes no WebAssembly. A target whose variable is not
set is left out, `build.js` says so at its end, and the compiler then answers `K2-TARGET: this Kon came without the runtime for TARGET`.

| Variable | For |
| --- | --- |
| `ANDROID_NDK_HOME` | `android-aarch64`, `android-x86_64`, and WebAssembly in a browser |
| `KON_WASM_CC` | WebAssembly, with another Clang that makes it |
| `KON_LINUX_SYSROOT` | `linux-x86_64` |
| `KON_WASI_SYSROOT` | `wasm32-wasi`, with a Clang for WebAssembly |

A new module of the library joins the package through the list in `v2/dist/library/closed.js`. Only `crypto` and `jwt` are left out: nobody
independent has checked them. If it has `pub` generic items that no test uses,
`closed_test.js` fails until one does.

`verify_release.js` builds a package twice, compares the two and runs both tests.

Two findings of `closed_test.js` do not need a package: a generic item without a test, and a path of the repository in a text of the compiler. The gate rows `package-names` and
`package-paths` look for them in the sources (`node v2/dist/closed_quick.js names` or `paths`), in seconds.

`closed_test.js` opens the finished file the way its user has it and fails when it finds

- a source file, or a first line's worth (28 bytes) of any line or comment of Kon's sources in any file of Kon's, but for the documentation;
- the path of a private source, of the machine or of its user, in UTF-8 or UTF-16;
- a program whose functions are not the same as in the one the library's sources give (compared in the compiler's intermediate code), among the tests of the library, the
  compiler's own programs that import it, and one that imports every module;
- a `pub` generic item that none of those programs uses;
- a changed, cut, missing or forged library that is not refused, or an answer of `--safe-only`, the trust report, an error message, a trap,
  the editor, `kon mcp` or `kon graph` that differs from the one with sources.

`v2/dist/preview_pack.js`, which three workflows use to pass a compiler from one machine of the repository to the next, holds the
sources. It is not a package for others, and says so inside.
