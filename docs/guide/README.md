# KonLang V3 guide

[The guide that `kon.exe` carries inside, `kon guide`: how its pages are written and checked](../../v2/guide/README.md)

[Go through a program line by line: `kon debug`, VS Code, LLDB](debugging.md)

[Kon Browser and Kon Reader for agents, including web pages, YouTube and audio](READER.md)

[Nine local agent libraries and MCP examples](AGENT_TOOLS.md)

Make games with an AI agent: the AI-native closed-loop studio

[Make a 3D game in a few lines: engine/game3d.kon](GAME3D.md)

[What KonRender has ready for a game: weather, woods, cloth, hair, things that break](PICTURE_KIT.md)

[Levels: a scene made by hand, by a program or by an AI, and the level editor](LEVEL.md)

Kon Hub: open a game or an experiment, and give yours a card

The library of things: figures, movements, materials, pictures and sounds of all games

Models in code: a shape, its mesh, a figure with bones, and how an AI works on them

Short films in code: people, shots, camera, words, an upright .mp4

[Let an AI play as quickly as a person: plans and reflexes](HANDS.md)

Ask a question and have it answered with its doubt: experiments

[Small answers about a large source tree: `kon graph`](KON_GRAPH.md)

[Move a program to Kon piece by piece: `kon anything`](KON_ANYTHING.md)

[Kon programs in a browser: `--target wasm32 --web`](WEB.md)

[A program for other people: `kon ship`](SHIP.md)

[Run a program nobody has to trust: `kon sandbox`](SANDBOX.md)

[What a program was like to look at and to hear: `kon sense`](SENSES.md)

[A Kon that can be given out without its source](CLOSED_PACKAGE.md)

[Scripts without a shell: `kon shell`](SHELL.md)

[See, use and replay a game's menus](UI_REPLAY.md)

[Work on whole lists by name: `std/array`](ARRAYS.md)

[Read text with a grammar: `std/peg`](PARSERS.md)

[Give each kind of number its own table: `std/index`](INDEX_SETS.md)

[Draw who sent what to whom: `std/message_chart`](MESSAGE_CHART.md)

[What the clocks of a place show: `std/zone`](TIME_ZONES.md)

The examples in this guide use V2 syntax and the V3 toolchain. Run them
from the repository root with a Windows x86-64 compiler and its matching
LLVM-MinGW toolchain.

| Example | What it demonstrates |
| --- | --- |
| [ownership.kon](examples/ownership.kon) | Shared and exclusive borrows, ownership transfer and error cleanup |
| [frame.kon](examples/frame.kon) | Compile-time evaluation, deriving interfaces, frame scratch and column blocks |
| [Async driver](../../v2/compiler/tests/fixtures/async-frame/driver.kon) | Awaiting, polling and canceling an owning future |
| [array.kon](examples/array.kon) | Sorting, grouping and running totals with `std/array` |
| [peg.kon](examples/peg.kon) | A settings file read by a grammar, with an error that says what was expected |
| [index.kon](examples/index.kon) | Tables that only an index of their own set can read |
| [message_chart.kon](examples/message_chart.kon) | Two actors whose messages are drawn as a sequence diagram |
| [zone.kon](examples/zone.kon) | Local times in two places, and an hour that never comes or comes twice |
| [ffi.kon](examples/ffi.kon) and [ffi.c](examples/ffi.c) | Passing a contiguous read-only slice across the C ABI |

```powershell
kon build docs/guide/examples/ownership.kon -o target/ownership-guide.exe
& ./target/ownership-guide.exe
node docs/guide/test.js <path-to-kon.exe> <path-to-clang.exe>
```

Replace both paths in the last command with the compiler and its Clang
executable. The test checks the examples at O0 and with `--release`.

## Ownership and cleanup

[ownership.kon](examples/ownership.kon) shows how a binding lends a read-only
borrow with `view` and an exclusive mutable borrow with `edit`. A call that
receives an owning value uses `take` at the call site to move it out of a named
binding. The caller cannot read the moved value again.

Keep a borrow live only as long as it is needed. For example, a list cannot
grow while a live slice refers to its buffer. Use `try` to return a failed
`Result` to the caller. `defer` runs on normal and error exits, while
`errdefer` runs on the error exit. In the example, `rollback` prints exactly
once, just before the caller receives the error code.

## Compile-time values and frame storage

In [frame.kon](examples/frame.kon), `const func square` computes the initial
value at build time. `derive(Copy, key.Equal)` gives the record value-copy
semantics and a generated equality method. Copy the first row into a local
before borrowing it for that method.

The frame arena reserves capacity once. Each frame can push rows up to
that capacity, read them through a slice, and clear them with `reset()` after
its final use of the slice. The AoSoA container groups lanes into blocks.
Use `live(block)` to skip padding in the final block. This example prints the
sum `55` and the final block's live count `1`.

Use the measured Apex workloads and
AoSoA iterator comparison when deciding
whether these layouts suit a particular hot loop.

## Async execution

Read the [async driver](../../v2/compiler/tests/fixtures/async-frame/driver.kon)
from its `Delay.poll` implementation to the event loop in `main`. A future
returns either `Ready(value)` or a new owned frame in `Pending(frame)`.
`yieldNow(edit cx)` schedules that frame again. The example also cancels a
queued task and checks that its future is dropped without another poll.

For C, Rust and C# comparisons, see [Moving code to Kon](migration.md).
For a native library or game project, see [C and Godot integration](godot.md).
Try editing scalar examples in the Wasm playground.
