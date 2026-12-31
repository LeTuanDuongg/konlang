# Coming from C# or Java
> No objects by reference, no garbage collector, no exceptions: what takes their place.

| C# | Kon |
|---|---|
| `class Player { ... }` | `struct Player { ... }`, a value with one owner |
| `void Hit(int by)` | `func hit(edit self, by: i64)` |
| `new Player { Name = "An" }` | `Player { name: "An" }`, every field without a starting value (`lives: i64 = 3`) is given |
| `player = null` | `Option<Player>` and `none` |
| `Math.Min(a, b)`, `Math.Sqrt(x)` | `a.min(b)`, `x.sqrt()` |
| `throw`, `try` / `catch` | `return err(why)`, `match` or `try`: `kon guide errors` |
| `List<int>`, `list.Add(1)`, `list.Count` | `List<i64>`, `list.add(1)`, `list.length` |
| `Dictionary<string, int>` | `map.map<String, i64>()` of `std/map.kon` |
| `$"{name} {price:F2}"` | `"{name} {price:.2}"` |
| `foreach (var x in xs)` | `for x in xs` |
| `c ? a : b`, `a ?? b`, `a?.B` | `if c { a } else { b }`, `a ?: b`, `a?.b` |
| `switch` | `match`, which has to cover every case |
| `interface IShape`, `where T : IShape` | `interface Shape`, `where T: Shape` |
| `x => x * 2` | the same; it sees outer names only through `capture(...)` |
| `using (...)`, `finally` | freed by itself; `defer { ... }` for the rest |
| `Parallel.For` | `parallelFor(edit xs, 8, f)` |
| `async` / `await` | the same words, for tasks of `std/crew.kon` |
| `static readonly` | `const NAME: i64 = 5` |

- Giving a struct to a function lends it. `edit player` lets the function change it, `take player` gives it away.
- Two objects do not point at each other. Keep both in lists and store the number of one in the other, or use `std/refs.kon`.
- No inheritance: put the shared part into a field, or use an `enum` whose cases carry data.
- Nothing pauses the program to collect garbage, which is why games in Kon keep their pace.
- A Unity script becomes `init`, `step(dt)` and `render`: `kon guide games`.
