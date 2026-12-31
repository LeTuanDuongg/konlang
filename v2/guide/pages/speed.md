# Fast programs
> Which build to measure, and what makes a program slow.

Measure an optimized build: `kon build --kon-opt` or `--release`. `kon run` builds for quick starts, not for speed.

```kon
import sys

func work(): i64 {
    var sum = 0
    for i in 0..10_000_000 { sum += i & 3 }
    return sum
}
func main() {
    let start = sys.monotonicMillis()
    let sum = work()
    let took = sys.monotonicMillis() - start
    print("{sum}")  //> 15000000
    if took > 5000 { print("slow: {took} ms") }
}
```

What helps, most first:

1. **Fewer allocations.** A `String` or `List` made in every round of a loop costs more than the arithmetic. Make it before and `clear()` it; `reserve(n)` when you know how many come. `@noalloc` above a function lets the compiler hold you to it.
2. **Data beside each other.** A `List` of small structs is read quickly, a list of `Box` is not. For millions of elements of which you read one field, `Soa<T>` keeps each field in its own row (`std/soa.kon`).
3. **All cores**: `kon guide threads`.
4. **Work done while compiling**: `kon guide compile-time`.
5. **Eight numbers at once**: `std/simd.kon`; `out .= a .* 2.0 .+ b` works on whole lists without lists in between.

Indexes are checked, which costs little: `for x in xs` needs no check, and one `assert(xs.length >= n)` before a loop often removes them all. `kon check --costs` prints what each function costs, `kon bench` keeps times and compares them.
