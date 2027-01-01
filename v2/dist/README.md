# One-file Kon

`kon.exe` is the whole toolchain in one file: nothing else to install, no environment variables.

```
kon run game.kon                          build (quickly, without optimization), run, clean up
kon run game.kon --release -- a "b c"     with optimization and program arguments
kon build game.kon                        makes game.exe, which needs no Kon to run
kon check game.kon                        reports errors and makes nothing
kon fmt                                   tidies every .kon file under this folder
kon test                                  builds and runs every *_test.kon under this folder
kon doc src -o docs/api                   writes searchable docs to docs/api/index.html
kon test --doc src                        compiles and runs examples in documentation
kon run game.kon --link bridge.c -lgdi32  with C bridges and system libraries
```

In a project, `kon run`, `kon build` and `kon test` need no file name:

```
kon new game           makes game/ with kon.toml, src/main.kon and tests/main_test.kon
kon init [name]        makes the current folder a project, keeping its files (the name defaults to the folder's)
kon add ../mathlib     a dependency in another folder, which is itself a project
kon add URL --tag v1   a git dependency at a tag, or --rev with a full commit; --name if the URL does not give one
kon remove mathlib
kon deps               the dependency tree
kon sync [--locked]    refreshes build/deps and kon.lock; --locked refuses any change; kon install is the same
kon pkg prove          proves what the package's functions promise and writes package.proof
kon pkg verify         proves the dependencies' package.proof files again, from the cache alone; needs z3
kon clean              removes build/
kon watch              rebuilds and reruns the tests on every save
kon new shapes --lib   a library: src/lib.kon with a documented example, and tests/lib_test.kon
```

A folder whose `kon.toml` has `[workspace]` and `members = ["app", "tool"]` keeps one `kon.lock` for all its member
projects: `kon sync` at the root or in any member resolves every member's dependencies together, refuses two different
contents under one name, and fills each member's `build/deps`. The root may also be a package itself.

`[native-deps]` binds a C library from its header without hand-written `extern "C"` declarations:
`zlib = { header = "zlib.h", lib = "z" }`, with the header relative to `src/`. Each `kon sync` (and every build, run and
test that syncs) runs `kon bindgen` on it into `build/deps/NAME/NAME.kon`, so `import "deps/NAME"` reaches it; `lib`,
if given, is linked. A dependency's own native dependencies go below its copy, `build/deps/PKG/deps/NAME/`, so they are
imported from inside it and its `ffi` is counted against it. `kon.lock` records them as `bindings`.

A package may ship `package.proof` beside its `kon.lock`: what its functions promise, each proved, and the source, contracts,
compiler and solver the proofs were made with (spec 26.67). `kon.lock` pins the file, no build believes it, and
`kon pkg verify` proves it again; a part that differs is named and nothing then counts as proved.

A source imports a dependency as `import "deps/NAME"` (its `NAME.kon` or `lib.kon`) or `import "deps/NAME/file.kon"`,
from the project and from inside a dependency alike.

### kon.toml

| Section | Fields |
| --- | --- |
| `[package]` | `name = "game"` (letters, digits, `-` and `_`, starting with a letter), `version = "0.1.0"` |
| `[dependencies]` | `NAME = { path = "../NAME" }`, or `{ git = "...", tag = "v1" }`, or `{ git = "...", rev = "full 40-digit commit" }` |
| `[native]` | lists of paths inside `src/` and library names: `sources = ["zip.c"]`, `include = ["native"]`, `libs = ["m"]` |
| `[native-deps]` | `NAME = { header = "zlib.h", lib = "z" }` |
| `[capabilities]` | `allowed_effects = ["fs", "net", "process", "ffi", "unsafe"]`, `approve_ffi` and `approve_unsafe` (lists of package names), `safe_only = true` |
| `[workspace]` | `members = ["app", "tool"]` |
| `[app]` | `sources = ["src/game.kon", "src/rules"]`: files and folders that may not reach the operating system (spec 26.63) |
| `[platform]` | `NAME = "src/host.kon"`: a host program, built by `kon build --platform NAME`; `native` is the default, `web` makes a page |

Nothing else is accepted, and a field is set once. An error names the line, the field, what it holds and what was
expected: `line 4: [capabilities].safe_only is "true", expected true or false`. The table lives in
`manifest_schema.kon`; a new field is one line there and one where `project.kon` reads it.

`kon watch` polls `src/` and `tests/` every 100 ms and builds in the background, so a long build never blocks it and a
syntax error is reported without stopping it. It builds `src/main.kon` (a library has none) and runs the tests, prints how
long that took from the save, and shows the diagnostics; each step's full output is in `build/watch.log`.
`--max-builds n` stops after n builds. For a game made with `kon new name --game2d` or `--game3d`, `kon play --live`
swaps each rebuilt game into the running one.

Benchmarks and C libraries:

```
kon bench [folder] [--iterations 10] [--warmup 2] [--allocs] [--json]    --runs n is another name for --iterations
kon bindgen sdk.h -o sdk.kon [--layout sdk_layout.c] [--raw]
```

`kon bench` builds each `*_bench.kon` with `--release`, runs it `--warmup` times untimed and `--iterations` times timed,
and prints the mean and the 50th, 95th and 99th percentiles in microseconds. Each run is a whole process, so the times
include starting it (about 20 ms on Windows): put enough work in one run. A run that exits nonzero fails the benchmark.
`--allocs` builds it once more with a counting allocator (`bin/runtime/bench_allocs.o`) and reports the allocations, frees
and reallocations of one run. `--json` prints one array, for comparing runs over time.

A `pub func name()` with no parameters and `@bench` on the line before it, in any other `.kon` file under the folder, is
timed as well: `kon bench` writes a main beside the file that imports it and calls the function, builds that, and removes
it when the command ends. The result is named `file.kon::name`. A `@bench` function that is not `pub`, or takes
parameters, fails the run.

`kon bindgen` turns a C header's structs, enum constants, numeric `#define`s and function prototypes into Kon structs,
`pub const`s and `pub extern "C"` declarations (through `v2/tools/port/bindgen_c.kon`). It runs the toolchain's
`clang -E -dD` on the header first, so the types of its includes (`uint32_t`, `size_t`, typedefs of other headers) are
known, and binds only what the header itself declares. Pointers become `*u8`; a struct passed by value keeps its type;
`long` is 32 bits, as on Windows. What it cannot map exactly (an unknown type, a union, an array or bit field, a function
pointer parameter, varargs, a variable, an inline function, a macro that is not a number) is not guessed: the bindings end
with a comment naming each one and why. `--raw` reads the header text alone, knowing only the `stdint.h` names.
`--layout` also writes a C file of `_Static_assert`s on every struct size and field offset the bindings assume: compile it
with the SDK's own compiler to prove the layouts agree.

Code imports a dependency from where it is copied: `import "../build/deps/mathlib/math.kon" as math` from `src/`. A dependency
imports another as `import "../other/other.kon"`. Dependencies are local folders only: no registry and no download. A hash
shows a dependency changed, not that it can be trusted.

`kon test` passes a test when it exits 0. It skips hidden folders and `target`.

C files given to `--link` are compiled once and reused until they, their headers or the flags change. The objects are in
`%LOCALAPPDATA%\Kon\cache\objects`, which is safe to delete. `KON_OBJECT_CACHE=0` turns this off.
A `--release --lto` (ThinLTO) link keeps lld's compiled modules in `thinlto` inside that folder, so a relink
after an edit recompiles only the modules that changed; the program is the same byte for byte. At most 4 GB are kept,
and entries unused for two weeks are pruned. The same setting turns it off.

The library comes with it, with no files to copy and no `--link`:

```kon
import "std/sys.kon" as sys
import "std/gfx.kon" as gfx
```

The package includes an explicit set of modules. Imports look beside the source file first, so a project's own
`std/` folder wins over the toolchain's. The following modules are available alongside the core library and gfx.

| Area | Modules under `std/` |
| --- | --- |
| Data and messages | `archive`, `array`, `bytes`, `codec`, `compress`, `deflate`, `flat`, `format`, `http`, `index`, `peg`, `regex_lite`, `save_bytes`, `toml`, `ws`, `xxhash` |
| World data | `mca`, `nbt`, `noise`, `voxel` |
| Simulation | `ai`, `ecs`, `math3d`, `physics2d`, `roguelike`, `tween` |
| Development | `tweak`, and `hot_reload` with `kon build game.kon --hot-reload` |
| Tasks and threads | `cown`, `crew`, `crew_explore`, `explore`, `iso`, `multi`, `reactor`, `region`, `steal` |
| Media and UI | `earcut`, `flac`, `gamepad`, `gltf`, `image`, `jpeg`, `mesh`, `pbr`, `pcm`, `playback`, `proc_assets`, `qr`, `soft3d`, `spatial_audio`, `ui_layout`, `ui_widgets` |
| Games | `input_map`, `game_save`, `i18n`, `netcode` |

Use `std/audio.kon` for the gfx audio bridge and `std/pcm.kon` for sample buffers, synthesis, mixing and WAV files.
For example, save this as `clip.kon` and run `kon run clip.kon`.

```kon
import "std/pcm.kon" as pcm

func main(): i32 {
    let clip = pcm.pcmNew(8000 as u32, 2 as u16, 4)
    let wav = pcm.wavEncode(view clip).unwrap()
    let back = pcm.wavDecode(view wav, 8).unwrap()
    print(back.frameCount())
    return 0
}
```

The first run unpacks the toolchain to `%LOCALAPPDATA%\Kon\toolchain\<hash>`, about 15 seconds and 320 MB. Later runs
start at once. A new build unpacks beside the old one and never mixes with it. To remove Kon, delete `kon.exe` and
`%LOCALAPPDATA%\Kon`.

`kon fmt` changes only spacing, indentation, blank lines and line endings. It formats only files that parse, and leaves a
file alone if the result does not read back with the same tokens. `--check` writes nothing and exits 1 if anything would
change; `--stdout` prints the result. Not done yet from spec section 12, because they need the syntax tree: splitting
several statements off one line, moving a body onto its own lines, wrapping long lines, and spacing around `<` and `>`.

`kon license` prints the terms. Kon is under [MIT](../../LICENSE-MIT) or [Apache 2.0](../../LICENSE-APACHE), as you choose; programs you
build are yours. The file also holds LLVM and mingw-w64 under their own terms, whose texts it unpacks into `licenses/`.

## Documentation and examples

Use consecutive `///` lines directly above a declaration. Open the generated
`index.html` locally and search by file, signature or comment text. Generation
escapes HTML and never executes examples.

````kon
/// Returns the next integer.
/// ```kon
/// import "counter.kon" as counter
/// func main(): i32 {
///     if counter.next(4) != 5 { return 1 }
///     return 0
/// }
/// ```
pub func next(value: i32): i32 { return value + 1 }
````

Save this as `counter.kon`, then run `kon test --doc counter.kon`. Only run
examples from trusted sources. Each fenced Kon example is a complete program.
The runner creates a temporary sibling of the source so relative imports
resolve normally. The source directory must be writable. A nonzero program
exit fails the test. For a negative example use an opening line such as
```` /// ```kon compile_fail(K2-BORROW-003) ````. The check must fail and include that
exact diagnostic code. Related locations do not count.

Both commands accept a file or directory. With no path, `kon test --doc`
starts in the current directory. Directory scans skip hidden names, `build`
and `target`. An unclosed fence fails with its source location.

## Building it

```
node v2/dist/build.js <folder self_host.js built> <llvm-mingw folder> <output kon.exe>
node v2/dist/closed_test.js <output kon.exe> <folder self_host.js built>
node v2/dist/test.js <output kon.exe>
pwsh -NoProfile -File v2/dist/install_lock_test.ps1 <output kon.exe>
node v2/dist/fmt_check.js <output kon.exe>
```

The package holds no source of Kon: the library is one compiled file and the runtime is objects.
[CLOSED_PACKAGE.md](../../docs/guide/CLOSED_PACKAGE.md) says what is in it, which variables add the runtimes for Linux, Android
and WebAssembly, and what a closed package cannot prevent. `closed_test.js` checks it.

`test.js` copies the result alone into an empty folder and runs it with no compiler on PATH, no `KON_CC`, and spaces and
Vietnamese letters in every path. `kon.kon` decides the commands; `kon_dist.c` holds the OS calls, because V2 FFI cannot
pass pointers yet. `pack.c` is a build step only.

## Linux x86-64 output from Windows

Provide an x86-64 GNU/Linux sysroot with glibc headers and libraries, Linux
headers, startup objects and GCC support libraries. The package supplies Clang,
LLD and, when it was made with `KON_LINUX_SYSROOT` set, the Kon runtime for Linux. It uses the supplied sysroot for the Linux C
runtime and passes its path to Clang as a single argument.

```powershell
$env:KON_LINUX_SYSROOT = (Resolve-Path 'path/to/linux-sysroot').Path
kon build hello.kon --target linux-x86_64 --release -o hello
```

`--shared` produces a Linux shared library. `kon check --target linux-x86_64`
selects the same frontend profile and does not need Clang or a sysroot. For the
Linux-hosted compiler bootstrap, see the L6 instructions.

## WebAssembly output

Both `--target wasm32-wasi` and `--target wasm32-freestanding` default to
`.wasm` output. Point `KON_CC` at a Clang distribution with WebAssembly
support and `wasm-ld`. WASI also needs a Preview 1 sysroot and compiler
builtins, and a package made with `KON_WASI_SYSROOT` set. See the Omni-3 toolchain and verification guide.

## Not done

- The single-file launcher is Windows x64. Packaging it for another host needs a compressor other than the Windows Compression API.
- It still contains clang, which is most of the 71 MB. A backend of Kon's own would remove it.
- The file is not signed, so Windows SmartScreen or antivirus may warn about it.
- The home folder must stay under about 200 characters, or unpacking fails with a message.

## Verify a local release pair

Run `node v2/dist/verify_release.js COMPILER_DIR LLVM_MINGW` on Windows. Use a
compiler staging directory with the inputs listed by `v2/dist/build.js`.
The verifier builds the single-file compiler and the VSIX twice, compares
their SHA-256 digests, looks for sources in the first one (`closed_test.js`)
and runs the installed-package tests on it. It keeps the outputs, toolchain hashes and per-step logs in a new
`target/release-check-*` directory.

The bundled `release.json` and the VSIX manifest use the version in
`editors/vscode/package.json`. Record the generated manifest and measured
checksums when preparing release notes.
