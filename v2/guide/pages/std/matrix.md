# std/matrix
> Tables of `f64`: solve `A x = b`, and find the nearest answer when there are more equations than unknowns.

```kon
import "std/matrix.kon" as matrix

func main() {
    let a = matrix.of(2, list[2.0, 1.0, 1.0, 3.0])  // 2 columns, row after row
    let some(halves) = a.halves() else { return }   // none: no inverse
    let x = halves.solve(list[5.0, 10.0])           // 2x + y = 5, x + 3y = 10
    print("{x[0]:.3} {x[1]:.3}")  //> 1.000 3.000

    // The line nearest to (0, 1), (1, 3), (2, 5), (3, 7.4).
    let points = matrix.of(2, list[1.0, 0.0, 1.0, 1.0, 1.0, 2.0, 1.0, 3.0])
    let some(line) = points.nearest(list[1.0, 3.0, 5.0, 7.4]) else { return }
    print("{line[0]:.2} + {line[1]:.2} x")  //> 0.92 + 2.12 x
}
```

| Call | For |
|---|---|
| `of(columns, cells)`, `matrix(rows, columns)`, `same(n)` | a table of these numbers, of zeros, the one that changes nothing |
| `at(row, column)`, `put(row, column, x)`, `row(i)` | its numbers |
| `times(other)`, `on(x)`, `flipped()` | products, and rows for columns |
| `halves()` | then `solve(b)`, `inverse()`, `growth()` (the determinant) |
| `nearest(b)` | least squares; `reflected()` for many `b`, and `spread()` for how sure the answer is |

Small vectors and rotations are in `std/math3d`, tables of other numbers and shortest ways in `std/ways`.
