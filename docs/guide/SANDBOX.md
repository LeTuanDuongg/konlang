# `kon sandbox`: running a program nobody has to trust

```text
> kon sandbox run snippet.kon --timeout 2000 --json
{"status":"ok","exitCode":0,"stdout":"42\n","stderr":"","durationMs":28,"memPeakBytes":1114112,"fuelUsed":2222,"truncated":false,"files":[]}
```

For code an agent wrote, a plugin, or anything else that should compute and no more. `kon mcp` has the same as `kon_sandbox_eval`, which also takes the source as text. It runs on Windows.

| Option | MCP | |
| --- | --- | --- |
| `--timeout MS` | `timeoutMs` | Wall-clock time, 5000 |
| `--fuel STEPS` | `fuel` | Interpreted steps, 2,000,000,000. The same program with the same input always takes the same number |
| `--memory BYTES` | `memoryBytes` | 256 MiB, at least 1 MiB |
| `--output BYTES` | `outputBytes` | What is kept of the output and of the error text, 1 MiB each |
| `--read FOLDER` | `read` | Copies the folder's files (not its folders) where the program can read them, by name; 64 MiB together |
| `--stdin FILE` | `input` | The program's input; MCP takes the text |
| `--out FOLDER` | `out` | Where the files it wrote are put; without it they are only counted in `files`. 16 MiB together |
| `--native` | `native` | See below |
| `-- ARGUMENTS` | `arguments` | |

| `status` | |
| --- | --- |
| `ok` | It ended by itself; `exitCode` is its own |
| `trap` | It stopped itself: an index out of range, a division by zero, memory out of range, a full stack |
| `timeout`, `fuel`, `memory`, `output` | A limit. An interpreted program that prints more than `--output` goes on, with `truncated` |
| `denied` | It asks for something the sandbox does not have, or its source acts while it is built |
| `invalid`, `compile-error` | Not a module the sandbox runs; does not build |
| `error` | The sandbox could not be made, or the program was not found. Nothing was run |

Messages name files without their folders. Without `--json`, the output and error text are passed on, and the exit status is the program's own, or 100 when it has none.

## Two ways to run

**A `.kon` or `.wasm` program is interpreted.** Kon source is first compiled to WebAssembly. The interpreter ([`vm.kon`](../../v2/tools/sandbox/vm.kon)) is Kon: every slot is a list element, every address is compared with the memory's length, and every step costs fuel. A program has `print`, mathematics and [`std/sandbox.kon`](../../v2/lib/sandbox.kon): its input and arguments, the given files, files of its own, error text and an early end. There is no clock, no randomness, no network and no path, so there is nothing to refuse at run time: a module that imports anything else does not start. This is the way for code from anywhere.

The interpreter itself runs in a second process inside a Windows AppContainer with one process, limited memory and no capabilities. A mistake in it would leave an attacker there.

**With `--native`, or for an `.exe`,** the program runs as Windows code in the AppContainer. When Windows makes no container, nothing is run; there is no weaker way. Use it for a program that must be native, not because it is faster.

Source is checked before it is built, since building happens outside the container: attributes that reach the assembler or linker, `embedBytes`, imports from outside the program's folder other than `std/`, and (unless native) C declarations are `denied`. The compiler then has a minute and 4 GiB. A fault in the compiler or in Clang that a source could use is not held by the sandbox.

## Building once, running often

`kon sandbox build FILE.kon --out FILE.wasm` checks and builds as `run` does and runs nothing. The module can be given to `kon sandbox run`
later. The [reflexes of an AI that plays](HANDS.md) are made so and run once a tick inside the game's host: by the same interpreter with
limits of its own, but without the container of a process.

## What was tried

[`tests/sandbox.js`](../../v2/compiler/tests/sandbox.js) and [`escape.c`](../../v2/compiler/tests/fixtures/sandbox/escape.c), on 2026-12-16, Windows 11 Home 26300:

- The interpreter gives V8's bits for 136 number instructions on 7,989 operands, and V8's memory and result for 40 random programs with blocks, loops, jump tables, calls and memory. NaN's bits are not compared.
- 120 damaged modules ended with a status; none stopped the interpreter.
- Endless loops, endless recursion, memory out of range, large allocations, floods of output and a full disk ended with their status.
- A native program in the container was refused 21 things it can do outside: reading a user's file by three kinds of path, writing or listing outside its folder, the raw disk, loopback and the network, starting a process or itself, opening another process, the environment, the registry's user part, and the clipboard. The same program did them outside the sandbox, so the test can tell.
- It may read files Windows shows to every program, such as `C:\Windows\win.ini`, and write in its own folder.
- A run leaves no folder and no container profile. One that is killed ends with its sandbox; a later run removes what it left once it is a day old.

## What it does not promise

- The container is Windows' own. A fault in the Windows kernel, or in a service a container may talk to, is not held. It is not a virtual machine.
- A native program can learn about the computer: Windows' version and files, the processor, the time, and the user's name from the paths Windows gives a container. It has the limits above but no fuel, and its time and memory tell others a little about it.
- A processor core is busy for as long as `--timeout` allows. Nothing limits how many sandboxes run at once.
- Nobody outside this project has reviewed it. Do not put it between an attacker and something that matters as the only wall.

## What it costs

The least module takes 118 to 132 ms from the command to its answer (medians of 15 runs, Core Ultra 5 225H): about 46 ms to start `kon` and the sandbox program, 20 ms to make and remove the container, and 28 ms for the process in it. Building Kon source adds about half a second. The interpreter does 380 to 490 million steps a second.
