# Coming from C, C++ or Go
> What replaces pointers, `new` and `delete`, headers and `if err != nil`.

| C, C++ | Go | Kon |
|---|---|---|
| `int f(int a)` | `func f(a int) int` | `func f(a: i32): i32` |
| `const T*`, `const T&` | `T` | `view T` |
| `T*`, `T&` | `*T` | `edit T`, and `f(edit x)` in the call |
| `std::move(x)` | | `take x` |
| `unique_ptr<T>`, `p->x`, `*p` | | `Box<T>`, `p.x`, `*p` |
| `std::vector<int>` | `[]int` | `List<i32>` |
| `std::string`, `const char*` | `string` | `String`, `str` |
| `std::min(a, b)`, `fabs(x)`, `sqrt(x)` | `min(a, b)` | `a.min(b)`, `x.abs()`, `x.sqrt()` |
| `nullptr` | `nil` | `none` of an `Option` |
| `switch` | `switch` | `match`, every case covered |
| error codes, exceptions | `if err != nil { return err }` | `try f()`, or `f() ?: return` |
| `~T()`, RAII | `defer` | values free themselves; `defer { ... }` for the rest |
| `template<class T>` | `[T any]` | `func f<T>(x: view T) where T: Show` |
| `virtual` | `interface` | `Box<dyn Shape>` |
| `#include`, headers | packages | `import "a.kon" as a`; one file is one module |
| `std::thread`, OpenMP | `go f()`, channels | `parallelFor`, `std/crew.kon` |
| `printf("%.2f", x)` | `fmt.Printf` | `print("{x:.2}")` |
| `for (int i = 0; i < n; i++)` | `for i := 0; i < n; i++` | `for i in 0..n` |

- Nothing is converted by itself, not even `i32` to `i64`: `n as i64`.
- Every index is checked, and a use after free or a data race does not compile. `unsafe { }` is for calling C.
- There is no undefined behavior in safe code: whole numbers wrap around, a division by zero stops the program.
- No build files: `kon build` reads the imports.
- Your C code can be used as it is: `kon guide c`.
