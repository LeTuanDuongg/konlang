# Kon

A native programming language without a garbage collector and without lifetime annotations. Who owns a value stands in
plain words: `view` reads it, `edit` changes it in place, `take` gives it away.

It is also 100% vibe coded. One person talked, an AI wrote all of it: the compiler, the library, the tools. Kon was made so
that you and an AI can both read and understand it. The AI is just better at it.

**[Download for Windows](https://github.com/LeTuanDuongg/kon/releases)** ·
**[Learn Kon](v2/guide/pages)** ·
**[Specification](docs/KON_V2_SPEC.md)** ·
**[Take it over](#wanted-someone-to-take-it-over)**

```kon
struct Player {
    name: String
    health: i32
}

func describe(player: view Player) {
    print("{player.name}: {player.health}")
}

func heal(player: edit Player, amount: i32) {
    player.health += amount
}

func main() {
    var hero = Player { name: String("Anna"), health: 80 }
    heal(edit hero, 20)
    describe(hero)
}
```

## Try it

1. Download `kon-windows-x64.exe` from the [releases](https://github.com/LeTuanDuongg/kon/releases) and rename it to
   `kon.exe`. It is one file; nothing else has to be installed.
2. Windows warns about it, since it is not signed: "More info", then "Run anyway". Its SHA-256 stands beside it.
3. In a terminal, in the folder it is in:

```text
.\kon.exe new hello
cd hello
..\kon.exe run
..\kon.exe guide
```

`new` makes a small project, `run` builds and starts it, and `guide` holds the whole language, page by page. There is no
download for Linux or macOS yet.

## How it is made

The compiler is written in Kon and builds itself. It makes native programs, and its own back end (`--kon-opt`) needs no
other compiler on Windows.

## What it catches

A value that was given away is gone, and the message says where it went:

```text
K2-OWN-001: `names[0]` was given away on line 4 and is gone at moved.kon:5:11
hint: give away a copy on line 4, `names[0].clone()`, or use `names[0]` before that line
```

A list that is being walked through cannot be changed, an `Option` has to be looked into before it is used, and two
threads cannot write to one place. What only shows while the program runs stops it at that line:

```text
trap: index out of bounds at bounds.kon:5
  index 3, length 3
```

Whole numbers that no longer fit their type stop the program in the same way. `unsafe` blocks are there for work with C
and raw memory; inside them this care is yours.

## What is here

| Folder | Holds |
| --- | --- |
| `v2/compiler`, `v2/ir`, `v2/ownership` | The compiler, its own back end and the ownership checker, with their tests |
| `v2/lib` | The standard library: text, files, JSON, pictures, sound, network, cryptography, a database, numbers, games |
| `v2/runtime` | The runtime and the small C library that go into programs |
| `v2/dist`, `v2/tools` | The `kon` command, formatter, documentation, debugger, sandbox, web build |
| `v2/engine`, `v2/gpu`, `v2/gfx` | Kon Engine: a Vulkan renderer with its shaders in Kon, physics that breaks things, sound, hot reload, a level editor |
| `v2/engine/model` | [Kon Modeler](docs/guide/MODEL.md): 3D models described in code |
| `v2/games` | Scenes that show the engine, and the level editor. There is no finished game here |
| `v2/guide` | The pages of `kon guide`; [start here](v2/guide/pages) to learn the language |
| `docs/KON_V2_SPEC.md` | [The specification](docs/KON_V2_SPEC.md) |
| `docs/guide` | [Longer guides](docs/guide/README.md) |
| `editors/vscode` | [The extension for VS Code](editors/vscode/README.md) |
| `compiler` | Parts of the first compiler that some tests still read |

## Where it stands

Kon is young and changes quickly. Most work and testing happens on Windows x86-64; Linux, macOS, Android, iOS and the web
have run, with less testing. There are faults that nobody has found yet, so do not trust it with money or with data you
cannot lose.

The engine is younger still. It draws well and breaks walls, and much around that is rough.

This repository is a cleaned copy of a private one, so its history starts here.

## Wanted: someone to take it over

Kon is free, open source, and rough. It was vibe coded, so what it needs most is people who know their trade: to review it, fix
what is wrong, and take it further. The person who started it has stopped working on it. It is under the licenses Rust uses, so
you need no permission: fork it, change it, rename it, sell it. If you would rather carry on here, under this name,
[open an issue](https://github.com/LeTuanDuongg/kon/issues) and say so.

Good places to begin:

- Use it for something small and write down what breaks. [Issues](https://github.com/LeTuanDuongg/kon/issues) and pull requests are
  welcome, large and small.
- Make downloads for Linux and macOS. The compiler runs on both.
- Have someone who knows cryptography read `v2/lib`'s TLS and certificates. Nobody from outside has.
- Read the code as a person. Very little of it has been read by one.

## Building the compiler

Kon is needed to build Kon. The download unpacks to `%LOCALAPPDATA%\Kon\toolchain`; `bin/kon.exe` there is the compiler,
with its `kon-runtime.a` beside it. With that, Node.js and Clang:

```text
node v2/compiler/self_host.js PATH_TO_KON PATH_TO_CLANG --bootstrap-only
```

It builds the compiler three times and compares the last ones byte for byte.

## License

[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), whichever you choose. What you send in is taken under both, unless you
say otherwise. Programs you build with Kon are yours ([LICENSE-PROGRAMS.md](LICENSE-PROGRAMS.md)). Parts from other projects
keep their own terms ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
