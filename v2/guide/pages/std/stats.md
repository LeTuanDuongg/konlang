# std/stats
> What many numbers say together, and how sure one may be of it.

```kon
import "std/stats.kon" as stats

func main() {
    let before = list[12.1, 11.8, 12.6, 12.0, 12.3, 11.9]
    let after = list[11.2, 11.5, 11.0, 11.4, 11.1, 11.6]
    let all = stats.of(before)
    print("{all.mean():.3} {all.spread():.3} {stats.median(before):.2}")  //> 12.117 0.293 12.05
    // Would chance alone make two groups differ so much?
    let told = stats.differ(before, after)
    print("{told.chance < 0.001}, by {told.low:.2} to {told.high:.2}")  //> true, by 0.47 to 1.16
}
```

| Call | For |
|---|---|
| `of(xs)` | `Moments`: `count`, `least`, `most`, `mean()`, `variance()`, `spread()` (standard deviation), `doubt()` (of the mean) |
| `moments()`, then `add(x)`, `join(other)` | the same one number after another, keeping none; parts of several threads joined |
| `median(xs)`, `share(xs, 0.95)` | the middle one; what 95 of 100 lie below |
| `heaps(xs, from, to, parts)` | how many lie in each part of a range (a histogram) |
| `line(xs, ys)` | the nearest line, `none` when all `xs` are the same |
| `differ(first, second)` | Welch's test: `chance`, and between what the difference lies (`low`, `high`) |
| `between(xs, ask, 0.95, 2000, edit dice)` | between what the answer of `ask` lies, by drawing again (bootstrap) |

An empty list answers 0. Exact chances of dice and loot are in `std/odds`.
