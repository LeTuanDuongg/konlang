# Debugging Kon programs

## `kon debug`: line by line

`kon debug shop.kon` builds the program, starts it and stops at the first line of
`main`. Nothing has to be added to the source. It is for Windows programs, is
written in Kon ([v2/tools/debug](../../v2/tools/debug/main.kon)) and needs no
other debugger.

```text
> kon debug shop.kon
main at shop.kon:36
> 36      let sword = Item { name: String("Sword"), price: 12, kind: Kind.Sword }
(kon) b 24 if sum > 30
  1 shop.kon:24
(kon) c
total at shop.kon:24
> 24          sum += part
(kon) v
  items = [Item { name: "Sword", price: 12, kind: Sword }, Item { name: "Tea", price: 5, kind: Potion(3) }]
  sum = 35
  item = Item { name: "Tea", price: 5, kind: Potion(3) }
  part = 14
(kon) p items[0].price * 2
24
```

| Word | What it does |
| --- | --- |
| `b PLACE`, `b PLACE if CONDITION` | stop at `FILE:LINE`, a `LINE` of the file with `main`, or where a function begins |
| `b`, `d NUMBER` | the stops there are; take one away |
| `c` | go on to the next stop |
| `n`, `s`, `o` | the next line, over calls; into them; to the end of this function |
| Enter | the same again |
| `v`, `p QUESTION` | all variables; one question |
| `e QUESTION`, `e` | stop when that value changes; no more of it |
| `set PLACE = VALUE` | change a number or a yes or no in the running program |
| `w`, `f NUMBER` | the calls that led here; look from one of them |
| `l`, `t`, `t NUMBER` | the lines around; the threads |
| `q` | end the program |

A question may have names, `.field`, `[index]`, `["key"]` of a map, `.length`,
`+ - * / %`, comparisons, `&&`, `||` and `!`. `item.kind == Potion` asks which of
several it is. It only looks: it calls nothing.

**Without a keyboard**, for scripts and for an AI:

```powershell
kon debug shop.kon --at shop.kon:24 --if "sum > 30"
kon debug shop.kon --at total --from 3 --show "items.length" --show "items[0].name"
kon debug shop.kon --at 24 --say "{item.name}: {sum}"
kon debug shop.kon --at total --watch "items[0].price"
kon debug shop.kon --fault
```

`--at` stops there, says where it is and what is there, and ends the program;
`--stops N` lets it stop N times, 0 for as often as it comes. `--say` writes its
words each time and never stops. `--fault` runs until the program goes wrong,
which the others report too.

`--watch` answers **who changed this value**: from the first stop on it says each
change with its place, `items[0].price: 12 -> 9  at shop.kon:31 in sell, from
main`, and `--stops N` ends it after N of them. The processor itself watches the
place in memory, so the program runs as fast as before, and every thread is
seen. It takes one number, `bool`, text or list (whose length it watches, as it
does for `items.length`), and ends when the function that has the name is over.

The exit code is 0 when it got there, 1 when the
program ended without, 2 when there is no such place. What stands behind `--` is
given to the program, and `--link` is passed to the build.

What one sees:

- A variable is listed from the line on where it has a value. One that was given
  away with `take` is gone, and a part of one says `(given away)`.
- A list, a map, a value of several kinds, an `Option`, a tuple and what a
  function without a name took along are shown as they are written in Kon.
- A field that nothing in the program reads is there too: a build with values
  told keeps every field.
- The build is a `-g --fast-dev` one, where every variable stays in memory. An
  optimized program runs through other code, and `kon debug` has nothing to show
  of it. A finished program can be given in place of the source when it was
  built with `-g --fast-dev`.

**In VS Code** click left of a line number, then run *KonLang: Debug Current
File*. Stops with conditions, counts and messages, the variables, watched
questions, changing a value and all three steps go through `kon debug --dap`,
which speaks the Debug Adapter Protocol, so other editors with it work too. A
`launch.json` is only needed for arguments:

```json
{ "type": "kon", "request": "launch", "name": "Shop", "program": "${workspaceFolder}/shop.kon", "args": ["fast"] }
```

Stops are one changed byte (`int3`) at the start of a line, and a step puts them
at the lines of the function and at the place it returns to, so a step over a
long call takes as long as the call. With several threads all stand still
together, and a step belongs to one.

[debug_test.kon](../../v2/tools/debug/debug_test.kon) goes through a program with
all of this, plays an editor, and has 22 planted faults to notice.

## Other debuggers

Build from the workspace root. For example, with a local `game.kon` entry point,

```powershell
kon build game.kon -o game.exe
kon build game.kon --release -g -o game-fast.exe
```

Regular development builds emit debug information. Use either `-g` or
`--debug-info` for an optimized build. Optimization can remove variables,
merge lines or inline functions. On Windows the matching symbols for
`game.exe` live in `game.exe.pdb`. Keep the pair together. A release build
without the flag does not generate a PDB. Use separate output names to avoid
confusing an older PDB with the current build.

Hot reload uses a separate fast object cache. Request `-g` explicitly to
debug a hot-reload library. This selects whole-module code generation.
`--debug-traps` independently controls runtime stack reports in release builds.
`--no-debug-traps` leaves them out of a `--fast-dev` or `--kon-opt` program, which
then stops with the bare trap, as a release build does.

A trap report names each source from the project's folder: the one with
`kon.toml`, or without one the folder of the file you built. A library file is
`std/NAME.kon`, and a file outside the project starts with `../`:

```text
trap: index out of bounds at src/inventory.kon:41
  Inventory.take at src/inventory.kon:41
  main at src/main.kon:12
```

So a program does not tell where it was built. The PDB of a `-g` build has the
full paths, for the debugger. In VS Code the Kon extension opens these places
from the terminal, those under `std/` too.

`assert(condition)` stops the program when the condition does not hold, in every
build, and says what its parts were:

```text
assert failed: slot < bag.items.length && bag.gold >= price
  slot = 2
  bag.items = [7, 7, 9, 4]
  bag.items.length = 4
  slot < bag.items.length is true
  bag.gold = 10
  price = 25
  bag.gold >= price is false
trap: assertion failed at src/shop.kon:30
  buy at src/shop.kon:30
  main at src/main.kon:12
```

With the environment variable `KON_ASSERT_JSON` set, the report is one line of
JSON for a tool to read (specification, 26.116).

`todo("why")` marks what is not written yet, as a statement or in the place of a
value of any type. The program is checked and runs up to it:

```text
todo: what happens when a hero falls
trap: not written yet at src/hero.kon:8
  hit at src/hero.kon:8
  main at src/main.kon:17
```

A build with `--release`, `--max-perf` or `--kon-opt` lists every `todo` that is
left and makes no program (specification, 26.118).

## VS Code with another extension

In a workspace with the Microsoft C/C++ or CodeLLDB extension, choose the
matching entry in `.vscode/launch.json`. Build first. Both configurations
assume the Windows paths above.

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Kon Windows",
      "type": "cppvsdbg",
      "request": "launch",
      "program": "${workspaceFolder}/game.exe",
      "cwd": "${workspaceFolder}",
      "symbolSearchPath": "${workspaceFolder}"
    },
    {
      "name": "Kon LLDB",
      "type": "lldb",
      "request": "launch",
      "program": "${workspaceFolder}/game.exe",
      "cwd": "${workspaceFolder}",
      "preRunCommands": [
        "target symbols add \"${workspaceFolder}/game.exe.pdb\""
      ]
    }
  ]
}
```

The LLVM-MinGW LLDB used for testing required the explicit symbol load.
For a terminal session run `lldb game.exe`, then
`target symbols add game.exe.pdb`, `breakpoint set --file game.kon --line 3`,
`run` and `frame variable`. Choose an executable line in your source.

## Verification scope

The [debug fixture](../../v2/compiler/tests/prod1_debug.js) checks both
flag spellings, development and release defaults, the published PDB path,
function names, and a live LLDB stop at `score.kon:3` with `points = 42`.
It also stops inside the generated `compare` method. The top frame should
point to the `Order` token on line 2 and the caller to line 10.
Run `node v2/compiler/tests/prod1_debug.js KON CLANG` with LLVM-MinGW.
To check Android AArch64 and Wasm DWARF, append the NDK Clang path with
`KON_WASI_SYSROOT`, `KON_WASI_BUILTINS` and `wasm-ld` configured.
The test verifies both binaries and checks line 3, byte column 12.
Set `KON_LINUX_SYSROOT` to a GNU/Linux x86-64 sysroot
to include a Linux ELF. LLDB checks the breakpoint address and the type of
`points` in this binary without launching it.

Local inspection currently covers addressable integer, boolean and
floating-point values. Aggregate inspection,
native Linux execution and both VS Code frontends remain unverified.
