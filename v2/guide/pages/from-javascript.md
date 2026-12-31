# Coming from JavaScript or TypeScript
> Types that are true while running, values with an owner, and a canvas instead of a document tree.

| TypeScript | Kon |
|---|---|
| `const x = 5`, `let y = 6` | `let x = 5`, `var y = 6`; `const` is for values known while compiling |
| `function add(a: number, b: number): number` | `func add(a: i64, b: i64): i64` |
| `(x) => x * 2` | `x => x * 2`, as an argument |
| `` `${name} is ${age}` `` | `"{name} is {age}"` |
| `[1, 2]`, `xs.push(3)` | `list[1, 2]`, `xs.add(3)` |
| `xs.map(...)`, `xs.filter(...)` | a loop with `add` |
| `{ name: "An" }` | `Player { name: "An" }` of a declared `struct` |
| `string` and `number`, `"a" \| "b"` | `String` and `i64` or `f64`, an `enum` |
| `x ?? 0`, `a?.b` | `x ?: 0`, `a?.b` |
| `null`, `undefined` | `none` of an `Option` |
| `throw`, `catch` | a `Result`: `kon guide errors` |
| `Math.min(a, b)`, `Math.round(x)` | `a.min(b)`, `x.round()` |
| `===` | `==`: it compares what is inside, for structs with `derive(Equal)` too |
| `Map`, `Set` | `map.map<K, V>()`, `map.set<T>()` of `std/map.kon` |
| `JSON.parse`, `stringify` | `std/json.kon`: `kon guide data` |
| `import { f } from "./a"` | `import "a.kon" as a`, then `a.f()` |
| `npm run dev` | `kon watch`, `kon play`, `kon play --web` |

- Every line and body has its form: no `;`, no brackets around a condition, always braces.
- A list or a text has one owner. `let b = a` is refused for them: `take a` or `a.clone()`.
- `for (const c of text)` does not exist; a text is bytes in UTF-8: `kon guide text`.
- A page in the browser draws on a canvas and has no `document`: `kon guide web`.
