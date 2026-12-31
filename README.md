# Kon

A native programming language without a garbage collector and without lifetime annotations. Who owns a value stands in
plain words: `view` reads it, `edit` changes it in place, `take` gives it away.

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
| `v2/engine`, `v2/gpu`, `v2/gfx` | A game engine, shaders written in Kon, the renderer |
| `v2/games` | Small games and trials |
| `v2/guide` | The pages of `kon guide`; [start here](v2/guide/pages) to learn the language |
| `docs/KON_V2_SPEC.md` | [The specification](docs/KON_V2_SPEC.md) |
| `docs/guide` | [Longer guides](docs/guide/README.md) |
| `editors/vscode` | [The extension for VS Code](editors/vscode/README.md) |
| `compiler` | Parts of the first compiler that some tests still read |

## Where it stands

Kon is young and changes quickly. Most work and testing happens on Windows x86-64; Linux, macOS, Android, iOS and the web
have run, with less testing. There are faults that nobody has found yet, so do not trust it with money or with data you
cannot lose.

This repository is a cleaned copy of a private one. Its history starts here, and notes, plans and some tests stayed
behind, so a few comments name files that are not here.

## Building the compiler

Kon is needed to build Kon. With an earlier `kon` program, its `kon-runtime.a` beside it, Node.js and Clang:

```text
node v2/compiler/self_host.js PATH_TO_KON PATH_TO_CLANG --bootstrap-only
```

It builds the compiler three times and compares the last ones byte for byte. A ready-made `kon` is not attached to this
repository yet.

## License

You may read the source; it is not open source. [LICENSE](LICENSE) says what is allowed. Programs you build with Kon are
yours ([LICENSE-PROGRAMS.md](LICENSE-PROGRAMS.md)). Parts from other projects keep their own terms
([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
