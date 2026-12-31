# `kon graph`: small answers about a large source tree

An agent that wants to change one function should not read a file of 2,000 lines to do it. `kon graph` keeps an index of a source tree's declarations, uses and Markdown sections in `ROOT/.kon/`, and answers from it in at most the bytes asked for.

```text
> kon graph slice readLineOrFrame --budget 1500
> kon graph callers Renderer.finish
> kon graph find "frame graph"
> kon graph find --type "(view List<T>, T): bool"
> kon graph docs K2-BORROW-001
```

| Command | MCP tool | Gives |
| --- | --- | --- |
| `slice` (or `query`) | `kon_graph_slice` | The symbol's code, the types it names, the signatures it calls, up to `--depth` steps (2 by default), and its callers. For a `file.kon`, its declarations. For words that name nothing, what `find` gives |
| `callers` | `kon_graph_callers` | `path:line in function: the line` for each use |
| `find` | `kon_graph_find` | `path:line` and the signature of each match, best first |
| `find --type` | `kon_graph_find_type` | The functions with these types, the closest first: [below](#a-function-by-its-types) |
| `docs` | `kon_graph_docs` | Markdown sections, with their lines about the words |
| `index` | | Only updates the index, and reports what changed |

A symbol is named by `name`, `Type.member`, `module.name`, `file.kon:name`, `file.kon:Type.member` or `file.kon:LINE`. When several have the name, the first is the one outside tests, and the answer lists where the others are.

| Option | |
| --- | --- |
| `--root DIR` | The tree, the current folder by default |
| `--budget BYTES` | The most bytes to print, 6000 by default and at least 400. MCP: `budget` |
| `--tokens N` | The same as `--budget` of 3N |
| `--no-refresh` | Answers from the index as it is |
| `--` | What follows is the question, even when it looks like an option |

The last line of an answer says what did not fit, such as `-- 12 callers not shown; budget 1500 bytes`.

## A function by its types

Before writing a function, ask whether there is one. The question is what the caller has, and what it wants back:

```text
> kon graph find --type "(view List<T>, T): u64"
std/array.kon:164 pub func lowerBound<T>(sorted: view List<T>, value: T): u64 where T: Copy + Order
src/shop.kon:31 func placeOf(ids: view List<u32>, wanted: u32): u64
    T = u32
```

It looks in the tree and in the standard library beside the compiler, of which it gives only what is `pub`.

- **Open names.** One capital letter, with or without digits, stands for any type, the same one everywhere in the question; `_` stands for any type each time. `<Item>(view List<Item>, Item): bool` declares other names, so the head of a function can be pasted as it is.
- **Order.** Parameters may come in any order. When a function takes them in another one, the line under it says so: `arguments 2, 1` means that your first goes second and your second first.
- **Modes.** `view`, `edit` and a plain type count. A value also fits where a borrow is taken, and an `edit` borrow where a `view` is. A borrow does not fit where a value is taken, except of a number, `bool` or `str`, which are copied.
- **Methods** are functions whose first parameter is the type itself: `(view Shelf<T>): Option<T>`.
- **Result.** Without one, any will do; `: unit` asks for functions that give nothing.
- **More parameters** than asked for are fine when they have a default or come from the context (`with`).
- **Aliases** are followed: `Point` and `[f32; 3]` are one type after `type Point = [f32; 3]`. An alias whose name several files declare is followed only in its own file.

The closest is first: a function that says just what was asked, then one that is more general, then one for a certain `T`. Functions in tests come last. A type is known by its last name, so two types of one name in two modules are one here. What a function asks of `T` after `where` is not checked, but it is in the answer.

Methods built into the compiler, such as those of `List` and `str`, are not declared in any file, so they are not found.

## What it knows

The compiler's own parser reads each `.kon` file, without types. A use is recorded with how its name was reached: alone, through a module's alias, or as a member of a parameter, a local, a field or a call's result. A query resolves that against the whole index. A member of something whose type is not known this way, such as a closure's parameter, is listed as `possible`.

It is an index, not the compiler. It does not see through generic parameters or chosen overloads, and two types of one name are one to it. For an exact rename use `kon lsp`.

A file that does not parse, such as one in the middle of an edit, is read by its keywords and braces: its names are still found, and its receivers are not known.

Every question first compares the size and time of each file with the index. Only files that differ are read, and only files whose bytes differ are indexed again. Folders named `target` or `node_modules`, and names that start with a dot, are passed over. All of an update is stored or none of it, and several processes may ask at once.

In the documents and the code, a word is a run of letters, digits and `_`. Capitals and the marks of Latin letters do not count, so `hoc` finds `Học`. Words joined by `-` or `.` are looked for together, in that order.

## How it is made

[`v2/tools/graph`](../../v2/tools/graph) is a program of its own, `kon-graph`, which stands beside the compiler. It is all Kon, its store too: [`store.kon`](../../v2/tools/graph/store.kon) describes the one file, `ROOT/.kon/graph-3.index`, and [`search.kon`](../../v2/tools/graph/search.kon) is the text search, ranked by BM25. Until 2026-12-22 this was SQLite with FTS5.

The file is read whole and replaced whole:

- An update writes a new file beside the old one, then puts it in its place. A program that is stopped halfway leaves the old index.
- The file ends with a hash of all before it. A file that is damaged, for example by a power cut, is refused with an error that names it. Deleting it loses nothing but the time to index again.
- Of several processes that update at once, the last one to finish leaves its index. Each answers from what it read itself, and the next question compares the files again.

`tests/graph.js` copies `v2/engine`, `v2/lib` and the documents (870 files, 9.8 MB) and checks, on 2026-12-22 (Core Ultra 5 225H):

- All 7,081 declarations a separate reader finds are in the index.
- Of the 498 places where the compiler's language server says 200 functions of five modules are used, the callers hold all 498. The server sees only the modules the five import, so uses elsewhere are not part of this number.
- After an edit, a removal, a rename and a changed document, the index is equal to one built anew.
- 450 answers, at budgets from 400 to 6,000 bytes, stay within them.
- Forty updates stopped partway, half of them while the new file was being written, each left a whole index. Six at once all end well.
- An index cut short, with a bit turned, or changed at random and given a right hash again is refused, or answers without a fault.

The whole repository (4,404 files, 23.5 MB) was indexed in 1.7 s, into 13.4 MB, once its files are in the system's cache; from the disk it took up to 30 s. A question takes 40 ms of processor time, and comparing the files before it 0.3 to 0.8 s, depending on how busy the machine is.

SQLite, which was here before, gave the same answers to 1,699 of 1,701 questions. The other two differ because Vietnamese letters with two marks, and `đ`, now lose their marks as well: `kiem` finds `kiểm`, which SQLite did not.
