# `kon anything`: moving a program to Kon piece by piece

A rewrite is safe when each piece is shown to do what the old one did, and the old program keeps running meanwhile. `kon anything` (also `kon port`) does this with five steps. An agent or a person writes the Kon code; these commands only say what to write next, and whether it is right.

```text
> kon anything analyze ../shop              what to port first
> kon anything record shop-pack             what the original does, as fixtures
  ... write shop.kon ...
> kon anything diff shop-pack               the simplest call on which the two differ
> kon anything gate shop-pack               accepted only when equal in every bit; a signed receipt
> kon anything bridge shop-pack             a DLL the original program calls
> kon anything batch libraries              the gates of many libraries, and one report
> kon anything prove tally-pack -- --least 7   a program: this run recorded, then the simplest input on which the two differ
```

The same commands are the tools `kon_anything_analyze`, `_record`, `_bridge`, `_diff`, `_gate` and `_verify` of `kon mcp`. With `--json` a command answers in one JSON object. The exit status is 0 when it did what was asked, 1 when the port is not accepted or something is missing, and 2 for a wrong command line. It runs on Windows.

## A pack

A pack is a folder with a `pack.json` you write. For functions of a Python or Node module, or of C sources:

```json
{
  "name": "ledger",
  "original": { "host": "python", "module": "ledger.py" },
  "kon": "ledger.kon",
  "functions": [
    { "name": "parse_amount", "parameters": [{ "type": "text", "longest": 14 }], "result": "i64", "fails": true },
    { "name": "settle", "parameters": ["f64", { "type": "f64", "range": [0, 1] }, { "type": "u32", "range": [0, 400] }], "result": "f64" }
  ]
}
```

For a command-line program: `"original": { "command": ["python", "tally.py"] }` and no `functions`. `"stopped": 1` beside it is the exit code of the original when an exception nobody catches stops it: a port that a trap stops there has then done the same, unless both name what stopped them and the names differ. Paths are relative to the pack. `host` is `python`, `node` or `c` (with `"sources": ["a.c"]`; C++ goes in `.cpp` files whose functions are `extern "C"`).

| Type | Python | Node | Kon |
| --- | --- | --- | --- |
| `i8`..`i64`, `u8`..`u64` | `int` | `number`, and `BigInt` for 64 bits | the same name |
| `f32`, `f64`, `bool` | `float`, `bool` | `number`, `boolean` | the same name |
| `bytes` | `bytes` | `Uint8Array` | `view List<u8>`, `ViewSlice<u8>` or `List<u8>`; a result is `List<u8>` |
| `text` | `str` | `string` | `view String`, `view str` or `String`; a result is `String` |

- `"fails": true`: the original may raise, or give `None`, `null` or `undefined`. The port then gives `Option` or `Result`, and any failure equals any other.
- `range` limits a number, and `longest` the bytes of a text (48 when not said). They say what the function is for. A call for which the original has no result of the declared type stops the command, so a pack cannot quietly skip calls.
- `"original": "Class.method"` in a function names it when it is called something else there.
- `link` lists C files and `-l` names the port needs. `timeoutMs` is the longest one run may take (60000).

- `"result": "none"`: the function gives nothing back.
- `builds` in the pack names how the port is built and compared: `["O0", "--release", "--kon-opt"]` when not said.

The functions must be pure: the same arguments, the same result. `record` asks twice and refuses what differs.

A C function gives bytes or text by writing them: `int64_t f(arguments, uint8_t *out, uint64_t room)` gives the count, and a negative one for no value; `"room"` in the function is the most it may write (1 MiB when not said). Bytes go in as a pointer and a length. A number that may be missing is `int32_t f(arguments, R *out)`, and 0 is no value.

### Sessions

What a decoder, a hash or a parser does with one call depends on the calls before it. A pack with a `session` compares whole scripts of calls on one handle:

```json
{
  "name": "xxh64",
  "original": { "host": "c", "sources": ["shim.c"] },
  "kon": "stream.kon",
  "session": { "open": { "name": "start", "original": "shim_open", "parameters": ["u64"], "fails": true }, "close": "shim_close", "steps": 12 },
  "functions": [
    { "name": "add", "original": "shim_add", "parameters": ["bytes"], "result": "none" },
    { "name": "end", "original": "shim_end", "parameters": [], "result": "u64" }
  ]
}
```

A made-up session opens a handle and makes up to `steps` calls (16 when not said). In C, opening gives a pointer, null for a failure, each call takes it first, and `close` frees it. In Python and Node, `open` names a class or a function that gives an object, and the calls are its methods. In Kon, `open` gives a value and the functions take it as `view` or `edit`. All the answers of a session are one transcript. The first difference is shown with the shortest script that still shows it:

```text
start(0, 0); add("a"); reset(); end()
call 3 is 0 in the original, and in the port 1
```

A session pack has no bridge.

### Libraries

A pack that compares the port of a library fetched from elsewhere names a `library.json` beside it (`"library": "library.json"`):

```json
{
  "name": "qoi",
  "source": "https://github.com/phoboslab/qoi",
  "version": "1.0",
  "commit": "ffb2d2cb74a1de60819b21b939f7209aa53e91c1",
  "licence": "MIT",
  "notice": "../../THIRD_PARTY_NOTICES.md",
  "folder": "qoi",
  "files": [{ "path": "qoi.h", "sha256": "...", "why": "the reference encoder and decoder the pack compares with" }],
  "mustNotRead": [{ "path": "tools/", "why": "not needed" }],
  "corpus": "made by corpus.js",
  "packs": ["."]
}
```

The sources are in `folder` under `target/absorb/src` of the repository, or under `KON_ABSORB_SOURCES`. Nothing is downloaded. Only the files named are used: each must have the bytes of its `sha256`, and they are copied into a folder of their own with the pack's shim, so an `#include` cannot reach another file of the library. A file goes where it was in the library, or where its `"as"` says, for C that is built with folders for headers. When its C includes another library, `"needs": ["../zlib/library.json"]` names that one's manifest, and its files are checked and copied too. `original.compile` in the pack lists those that are compiled by themselves. A manifest is refused when a file is not explained, leaves its folder or is on the `mustNotRead` list, when the fetched copy is at another commit, when the licence is not one this repository takes in, or when `notice` does not name the source.

## The steps

**`analyze DIR`** reads Rust, Python, Node and TypeScript, C#, C and Go files and gives JSON: the files that need each other as one slice, in an order in which each slice comes after those it needs, with sizes, complexity, packages from outside, and `plain` functions, which do nothing but compute and can be compared call by call. It reads words and brackets, not types, so a dependency through a name built at run time is not seen, and two functions of one name are one to it. Files are data: nothing in them is run, build scripts included. Large programs are often one knot: in a Unity game of 848 files, 817 need each other, and there the `plain` functions are where to start.

**`prove PACK [--stdin FILE] [--file FILE] [-- ARGUMENTS]`** is `record` and `diff` in one word, for a program: it records what the original does with this input, then gives the port the same, and 40 more inputs made from it (shorter, longer, other letters, numbers where a type ends: 2147483648). Without an input it uses the recorded ones. What differs is shown with the shortest input that shows it. A program ported by `kon port` comes with its `pack.json`, so this is all there is to do:

```
> kon anything prove out --stdin names.txt
recorded run-3f2a9c01: exit 0, 43 bytes of output, 0 files changed
FAIL asking: 1 recorded and 40 new, 18 comparisons equal at --kon-opt
case run-3f2a9c01 with other input: stopped by FormatException instead of OverflowException
input: " 4444444444"
```

**`record PACK`** asks the original `--count` calls of each function (200), most of them at the edges of the types, and keeps them in `vectors.jsonl`. `--add LOG` takes the calls of a shadow log instead. For a program, `record PACK --case NAME --stdin FILE --file FILE -- ARGUMENTS` runs it in a folder of its own and keeps the output, the exit code and the files it wrote, changed or removed under `cases/NAME/`. Its error text is not kept.

**`record PACK --corpus DIR`** asks the original about every file of a folder, and keeps only the SHA-256 of each file and answer in `corpus.jsonl`. In a function, the parameter marked `"corpus": true` is the file and the others are made up. In a session, the file is given to that parameter in parts. A program gets the file as its input. `diff` and `gate` then replay the whole corpus, and refuse a file that changed.

**`diff PACK`** builds the port at O0, with `--release` and with `--kon-opt`, and compares it with every recorded call and with new ones (`--fuzz N`, 1000 of each function, 12 runs of a program). New calls combine edge values, random values, and small changes of recorded calls. The first difference is made as simple as it still differs, shown with both results, and added to `vectors.jsonl`:

```text
FAIL ledger: 685 recorded and 4000 new, 1203 comparisons equal at O0, --release and --kon-opt
settle(1 (0x3ff0000000000000), 0.2 (0x3fc999999999999a), 12) is 8.916100448256 (0x4021d50b1e32388e) in the
original, and in the port 8.916100448255998 (0x4021d50b1e32388d)
```

A trap, or a call that never ends, is a difference too. Floats are compared by their bits, NaN included. For a program, `--any-line-end` takes CRLF and LF as the same. Making a difference simple can take a minute or more for large files; `--as-found` shows it as it was found.

**Numbers that wrap.** Unsigned numbers in C wrap by definition, and hashes, random numbers and checksums need it: `state * 16777619u`. Python and Node code cuts the bits off itself, `(state * 16777619) & 0xffffffff`. A Kon port that does the same in a `u32` or `u64` says so with `@wraps` on the line before the function. Without it a build with `--check-overflow` stops there (spec 1.4), and the gate reports a difference that is none:

```text
checksum("a", 256) is 541423212 in the original, and in the port it stopped: trap: integer overflow at ../../ledger.kon:44
If the original means to wrap there, as unsigned numbers do in C, write `@wraps` on the line before the Kon function. If not, the port calculates something else.
```

Mark only what means to wrap. A size or an index that wraps in C is a mistake of the original, and the mark would carry it over in silence. The mark covers a whole function, so put the line that wraps into a small one of its own when the rest is long. Signed numbers in C must not overflow; those of C# and Java wrap, and need the mark where a program relies on it.

**`--search N`**, for `record`, `diff`, `gate` and `reach`, looks for calls that reach code no call reached before. The port, and a C original with it, are built once more so that each place of their code is counted. A call that reaches a new place, makes one run another number of times, or brings the two sides of a comparison in the C nearer together, is kept, and the next calls are made from the kept ones: parts taken out, repeated or swapped between two inputs, lengths and limits put in, constants of the sources, and in sessions whole steps. `N` calls are tried after the recorded ones and the corpus. With a C original both sides are compared on every one of them, at `--release`; the smallest calls that together reach everything are then compared in each build. `record --search N` keeps them in `vectors.jsonl`, so the gates after it need no search.

```text
> kon anything record frames-pack --search 100000 --seed 5980
recorded 29 calls, 183 in all
search: 100000 calls tried, 29 kept; 71 of 183 places of the code ran
```

The places are those of the whole program: the port, the original, and also the code around them, much of which never runs. Python and Node originals are not counted, only the port is, and its kept calls are compared as other new calls are.

**`reach PACK [--search N]`** says which lines of a C original ran in the recorded calls and the corpus, for each file, and which never did. What never ran was never compared:

```text
earcut.hpp: 702 of 709 lines ran, and 508 of 518 ways of its conditions
  lines that never ran: 162-163, 165-166, 168-170
```

It needs `llvm-profdata` and `llvm-cov` beside the Clang of `KON_CC`.

**`gate PACK`** is the same with 10,000 new calls of each function, or 40 runs. Only a port equal in all of them passes. `--jobs N` is how many programs run at the same time (4), and `--budget SECONDS` how long all of it may take. Out of time is not a pass.

**`batch DIR`** finds every `library.json` under a folder, runs the gates of its packs at the same time within the same `--jobs` and `--budget`, and gives a table: which libraries are absorbed, which are not and why. `--out FILE` writes it as Markdown. It passes only when every library does.

**`bridge PACK [--out DIR]`** builds the port as `NAME.dll` with wrappers beside it: `NAME_kon.py` (ctypes), `NAME_kon.mjs` with the addon `kon_node.node`, `NAME.rs`, and `NAME.h` with `NAME.lib` for C. The wrappers also have `shadow`, so the original program can keep its own result while the port is tried on its real calls:

```python
import ledger_kon as kon
parse_amount = kon.shadow("parse_amount", parse_amount)
```

`KON_SHADOW` is `diff` (log where the two differ, as when it is not set), `record` (log every call), `off`, or `kon` (the port's result). The log goes to `KON_SHADOW_LOG`, or beside the wrapper, and `record --add` turns it into fixtures. A Kon trap ends the whole process, the host program too: pass the gate before shadowing one that matters.

## What a pass means

A gate is evidence, not a proof. It compares the calls it made, and new calls cannot find every edge: in our tests, 300 changed inputs of a program did not always reach a limit of nine digits. Record the edges you know of, and use `--search` where the code has many branches: a line that ran was compared, but only with the values that reached it, and only when its effect was still in the result. The random part starts from `--seed` (5980), so a run can be repeated.

`receipt.json` is written by a gate that passed, and removed by one that did not. It holds the counts, the seed, and the SHA-256 of the compiler, the pack, the original's named files and every Kon file of the port. It is signed with HMAC-SHA-256 and a key of 32 random bytes in `%LOCALAPPDATA%\Kon\receipt.key`, made at first use.

- The signature shows that a program with that key wrote these words and that nobody without it changed them. `kon anything verify` checks this, and that the named files still have the same bytes.
- It shows nothing to another computer: the key is secret and checks only what it signed. Any program of the same Windows account can read the key and sign whatever it likes. It is a guard against stale or edited receipts, not against someone with your account.
- The modules an original imports are not listed. Neither is the runtime, such as the version of Python.

## Keep packs private

A recording holds what went through the program: arguments, input files, output, and in a shadow log the calls of real use. These can be passwords, tokens or customers' data. The environment is not recorded. Nothing is sent anywhere, but a pack in a repository is as public as the repository. Look through `vectors.jsonl`, `cases/` and shadow logs before committing them.

`record`, `diff` and `gate` start the original named in `pack.json`, with your rights and no sandbox. Do not run them on a pack you have not read.

## How it is made

The program is [`v2/tools/port/anything`](../../v2/tools/port/anything), in Kon, beside the compiler as `kon-anything`. It starts programs through `kernel32` in a Windows job ([`process.kon`](../../v2/tools/common/process.kon)), so what they leave running ends with them. The parts in other languages are the ones their hosts must load: two harnesses and two wrappers in Python and JavaScript, and 69 lines of C for Node, all in [`templates/anything`](../../v2/lib/templates/anything). [`tests/anything.js`](../../v2/compiler/tests/anything.js) ports four fixtures through all steps and refuses 16 wrong ports. [`tests/anything_modes.js`](../../v2/compiler/tests/anything_modes.js) does the same for sessions, corpora, searches, budgets, library manifests and batches. A search counts places with Clang's profile counters and comparisons with its `trace-cmp` callbacks, read in the process by [`port_cover.kon`](../../v2/lib/port_cover.kon) and [`cover.c`](../../v2/lib/templates/anything/cover.c). The Rust wrapper is written but was not compiled there, since no Rust toolchain is installed.

Not done: taking one library out of a file that joins many, making allocations and reads fail on purpose, a C program as the original of a program pack, and `batch` as a tool of `kon mcp`. Originals in Python and Node answer in one process, however many `--jobs` there are.

The older C#, C and Rust body translators and the oracles of one game are separate: `v2/tools/port/README.md`.
