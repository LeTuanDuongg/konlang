# Coming from Python
> Types, owners and braces: what Kon asks for and what you get for it.

```kon
// def average(values): ...
func average(values: view List<f64>): Option<f64> {
    if values.length == 0 { return none }
    var sum = 0.0
    for value in values { sum += value }
    return some(sum / (values.length as f64))
}

func main() {
    let words = "7 8 9.5".split(" ")
    var values: List<f64> = list[]
    for word in words { if some(n) = word.parseFloat() { values.add(n) } }
    print("{average(values) ?: 0.0:.2}")  //> 8.17
}
```

| Python | Kon |
|---|---|
| `x = 5`, then `x = 6` | `var x = 5`, then `x = 6`; `let` when it never changes |
| `[1, 2]`, `xs.append(3)`, `len(xs)` | `list[1, 2]`, `xs.add(3)`, `xs.length` |
| `xs[-1]`, `xs[1:3]` | `xs[xs.length - 1]`, `xs.slice(1, 3)` |
| `{"a": 1}`, `d.get("a", 0)` | `map.map<String, i64>()` of `std/map.kon`, `d.get("a") ?: 0` |
| `[x * 2 for x in xs if x > 1]` | a loop with `if` and `add` |
| `for i in range(3)`, `for i, x in enumerate(xs)` | `for i in 0..3`, `for i, x in xs` |
| `f"{x:.2f}"`, `", ".join(xs)` | `"{x:.2}"`, `xs.join(", ")` |
| `None`, `if x is None` | `none`, `if x.isNone()`; only an `Option` can be empty |
| `try` / `except` | a `Result` and `match`: `kon guide errors` |
| `with open(p) as f: f.read()` | `text.readFile(p) ?: return` |
| `class A(B)` | `struct`, and `interface` for what several types can do |
| `a if c else b` | `if c { a } else { b }` |
| `7 / 2`, `7 // 2` | `7.0 / 2.0`, `7 / 2` |
| `xs.sort(key=...)` | `xs.sortBy((a, b) => a.age < b.age)` |
| `min(a, b)`, `abs(x)`, `sqrt(x)` | `a.min(b)`, `x.abs()`, `x.sqrt()` |
| `argv[1]`, `input()` | `text.argument(1)`, `input.readLine()` of `std/input.kon` |

- Every value has one owner. `b = a` on a list is `let b = take a`, and then `a` is gone; or `a.clone()`. See `kon guide ownership`.
- A whole number has 64 bits. It does not grow without end.
- Mistakes in types and names are found before the program runs, not in the middle of it.
