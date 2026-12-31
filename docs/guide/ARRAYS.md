# Work on whole lists by name: `std/array`

Array languages (APL, Uiua) have a small set of verbs that combine into most data work, written as symbols. `std/array`
has the same verbs as named functions, so `arr.pick(names, arr.grade(ages))` reads as what it does: names in order of
age. There are no symbols and no new syntax.

The program below is [examples/array.kon](examples/array.kon).

```kon
let order = arr.gradeDown(points)          // positions, best first
let ranked = arr.pick(names, order)        // any other list in that order
let totals = arr.foldGroups(points, group, 2, 0 as i64, func(a: i64, x: i64): i64 => a + x)
let up = arr.pairwise(heights, func(a: i64, b: i64): bool => b > a)
```

## The functions

Every function reads `view List<T>` with `T` a Copy type and makes a new list; the input is never changed.

| Function | Result for `xs = [30, 10, 20, 10]` |
| --- | --- |
| `indices(3)` | `[0, 1, 2]` |
| `pick(xs, [0, 0, 3])` | `[30, 30, 10]` |
| `whereTrue([true, false, true])` | `[0, 2]` |
| `keep(xs, [true, false, false, true])` | `[30, 10]` |
| `replicate(xs, [2, 0, 1, 0])` | `[30, 30, 20]` |
| `rotate(xs, 1)`, `rotate(xs, -1)` | `[10, 20, 10, 30]`, `[10, 30, 10, 20]` |
| `grade(xs)`, `gradeDown(xs)` | positions in order: `[1, 3, 2, 0]`, `[0, 2, 1, 3]` |
| `gradeBy(xs, before)` | the same with your own order |
| `lowerBound([10, 20, 20], 20)` | `1`: how many are smaller, by halving a sorted list |
| `scan(xs, 0, add)` | running totals `[30, 40, 60, 70]` |
| `pairwise(xs, step)` | each neighbouring pair: `[-20, 10, -10]` |
| `foldWindows(xs, 2, 0, add)` | each run of 2: `[40, 30, 30]` |
| `combine(xs, ys, f)` | `f(xs[i], ys[i])` |
| `outer(xs, ys, f)` | the table of `f(x, y)`, one row per x |
| `transpose(table, width)`, `foldRows(table, width, 0, add)` | columns as rows; one result per row |
| `classify(xs)` | group numbers by first appearance: `[0, 1, 2, 1]` |
| `unique(xs)` | `[30, 10, 20]` |
| `foldGroups(xs, groups, count, 0, add)` | one result per group |

`grade` is stable: equal elements keep their order, so grading by one key and then by another sorts by both. It needs
`Order`, which integers, bools and structs with `derive(Order)` have. Floats do not, because of NaN; use
`gradeBy(xs, func(a: f64, b: f64): bool => a < b)`.

A table is a flat list in row order and its width: row `r`, column `c` is `xs[r * width + c]`.

## What stops the program

Lists that must be equally long and are not stop in `listsHaveDifferentLengths`; a width of 0 or one that does not
divide the length stops in `lengthIsNotAMultipleOfTheWidth`; a position or group number outside its list stops at the
index. The trap report names your line. A list of owners such as `String` is refused while compiling (`K2-IFACE-001`),
because picking an element would copy it.

## What is elsewhere

Element-wise arithmetic, `sum` and `dot` with vector instructions are in `std/simd`; `mapList`, `filterList`, `fold`,
`any` and `all` in `std/iter`; `repeat` in `std/repeat`; `sortI64`, which sorts a list in place, in `std/sort`.
Each function here allocates its result. In a loop that runs every frame, a hand-written loop over one reused list
is cheaper.

Tests: `node v2/lib/game_libs_test.js --only array`.
