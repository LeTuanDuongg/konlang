# Coming from Rust
> The same idea of owners with fewer signs: what is called differently, and what is not there.

| Rust | Kon |
|---|---|
| `fn f(x: &T, y: &mut T, z: T)` | `func f(x: view T, y: edit T, z: T)` |
| `f(&x, &mut y, z)` | `f(x, edit y, take z)` |
| `let mut n = 0;` | `var n = 0` |
| `-> &'a str` | `: view str from x` |
| `impl P { fn new() -> Self }` | `func new(): P` inside the struct, called as `P.new()` |
| `&self`, `&mut self`, `self` | `view self`, `edit self`, `take self` |
| `x?` | `try x` |
| `x.unwrap_or(0)`, `let Some(n) = x else { return };` | `x ?: 0`, `let n = x ?: return` |
| `Some`, `None`, `Ok`, `Err` | `some`, `none`, `ok`, `err` |
| `trait`, `impl Trait for T` | `interface`, `struct T implements Trait` |
| `Vec<T>`, `vec![1, 2]`, `v.push(1)` | `List<T>`, `list[1, 2]`, `v.add(1)` |
| `HashMap::new()` | `map.map<K, V>()` of `std/map.kon` |
| `Box<dyn Shape>` | `Box<dyn Shape>`, made with `Box(circle) as dyn Shape` |
| `*b`, `&*b` | `*b`, `view *b` |
| `match x { 1 => a, _ => b }` | `match x { 1 => { a } _ => { b } }` |
| `0..=9` | `0..10` |
| `format!("{a} {b:.2}")` | `"{a} {b:.2}"` |
| `#[derive(Clone, Copy, Debug, PartialEq)]` | `derive(Copy, Show, Equal)` after the name; `Clone` for what owns memory |
| `rayon`'s `par_iter_mut` | `parallelFor(edit xs, 8, f)` |

- There are no lifetimes to name: `from x` says whose value a returned borrow belongs to. A struct holds owned values.
- A call that only reads needs no sign. A named value that is given away needs `take`, always.
- `return` is always written. The last line of a function is not its value.
- `.clone()` is there for `String`, for lists, maps, options and results of what has it, and for a type with `derive(Clone)`.
- A whole number that does not fit its type stops the program in every build, not only in a debug build as in Rust; `@wraps` before a function lets its numbers wrap around, `--no-check-overflow` those of a whole build.
- No iterator chains by habit: a `for` loop is the usual form.
- `unsafe`, `Send`, `Mutex` and atomics mean what you expect.
