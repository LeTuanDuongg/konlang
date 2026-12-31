# For an AI that writes Kon
> How to work with this program without having seen Kon before: the order of steps, and the mistakes made most.

1. Read `kon guide` once. It is short and every program in it runs. Then `kon guide syntax` and the page of your task: `kon guide data`, `kon guide web`, `kon guide games`.
2. Before you write a helper, look: `kon guide std` lists the modules, `kon guide std/text` all functions of one, `kon guide --search sort list` the places that speak of it.
3. Write a small program that runs, then add to it. `kon check FILE.kon` takes a moment and makes nothing.
4. Mend the first message only, then check again. It names the line, and often the right form in its `hint:`. `kon explain CODE` has a wrong and a right program.
5. Run it. For a game: `kon play --headless --ticks 60 --shot-dir shots`, and look at the pictures.

What is written wrong most, coming from other languages:

| Not | But |
|---|---|
| `let x = cond ? a : b` | `let x = if cond { a } else { b }` |
| `func f() -> i64`, `x: int` | `func f(): i64`, `x: i64` |
| a last line without `return` | `return value` |
| `for i in 0..=9`, `for (int i...)` | `for i in 0..10` |
| `xs[i]` with a negative number, `i < xs.length` with an `i64` | `for i in 0..xs.length`, `i as u64` |
| `a + b` for texts, `+=` | `"{a}{b}"`, `a.append(b)` |
| `for c in text` | `for i in 0..text.byteLength { text.byte(i) }` |
| `for key, value in map` | `for i in 0..map.count() { map.keyAt(i) }`; `kon guide lists` |
| `other = items` | `other = take items` or `items.clone()` |
| `fn(&x)`, `f(&mut x)` | `f(x)`, `f(edit x)` |
| `Some`, `None`, `Ok`, `Err` | `some`, `none`, `ok`, `err` |
| `impl Shop { fn worth(&self) }`, `func Shop.worth(self: view Shop)` | `func worth(view self): i64 { ... }` inside the braces of `struct Shop` |
| `edit shop.sell(3)` | `shop.sell(3)`: a method takes what stands before the `.` by itself |
| `match x { 1 => a, 2 => b }` | with a last arm for all others: `match x { 1 => a, 2 => b, _ => c }` |
| `let at = if some(x) = f() { x } else { 0 }` | `let at = f() ?: 0`; as a value, `if` takes a plain condition only |
| `f() ?: { print("no"); return 1 }` | `let some(x) = f() else { ... }` with the lines in the block |
| `else { if a { 1 } else { 2 } }` as a value | `else if a { 1 } else { 2 }` |
| `enum Side { Left Right }` | `enum Side { Left, Right }`, or a line for each |
| `let x = result else { ... }` | `let ok(x) = result else err(why) { ... }`, `let some(x) = option else { ... }` |
| `"{"name": 1}"` | `"{{\"name\": 1}}"`: a brace that is only a brace is written twice |
| `let none = 0`, `let for = "a"` | another name; the words that are taken are in `kon guide syntax` |
| `result ?: 0` for a `Result` | `let ok(x) = result else { ... }`, or `try` |
| `kon run --release FILE.kon` | the file first: `kon run FILE.kon --release` |
| `array.gradeDown(xs)` of a `List<f64>` | `array.gradeBy(xs, (a, b) => a > b)` |
| `print("a", b)`, `println!` | `print("a {b}")` |
| `a == b` for structs, and enums that hold values | the same, with `derive(Equal)` behind the name of the type |

`kon mcp` offers the same pages, checks, edits and running games as tools for an assistant that speaks MCP.
