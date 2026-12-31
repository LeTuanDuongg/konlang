# std/fit
> The numbers of a model, found again from what was measured, and how sure they are.

```kon
import "std/dual.kon" as dual
import "std/fit.kon" as fit

/// A cup that cools: how warm it is after 0, 1, 2, 3 and 4 minutes.
struct Cup implements fit.Model {
    warmth: List<f64>
    func misses(view self, guess: view List<dual.Dual>, missed: edit List<dual.Dual>): bool {
        for i, warm in self.warmth {
            // By how much this guess misses each measurement.
            missed.add(guess[0] * guess[1].scaled(-(i as f64)).exp() - dual.fixed(warm))
        }
        return true
    }
}

func main() {
    let cup = Cup { warmth: list[60.0, 44.449, 32.929, 24.394, 18.072] }
    match fit.find(cup, list[40.0, 0.1]) {
        ok(found) => { print("{found.values[0]:.2} {found.values[1]:.3}") }  //> 60.00 0.300
        err(why) => { print(why.text()) }
    }
}
```

`find` begins at the second argument and goes downhill to the least sum of squares near it, so begin near the truth or try several. `found.doubts` says how far each number may be off. Give `false` from `misses` for a guess that makes no sense. For a straight line `stats.line` is enough.

A `Dual` (`std/dual`) carries its slope through `+ - * /`, `exp`, `ln`, `sin`, `cos`, `sqrt` and `power`: `dual.moving(x)` is the quantity one asks about, `dual.fixed(x)` everything else, and the answer's `slope` is exact.
