# std/random
> Random numbers that come again with the same seed.

```kon
import "std/random.kon" as random
import "std/sys.kon" as sys

func main() {
    var dice = random.random(7)                         // the same numbers in every run
    let first = dice.between(1, 6)
    print(1 <= first <= 6)                              //> true
    print(dice.below(10) < 10)                          //> true
    let rains = dice.chance(30)                         // true 30 times in 100
    var other = random.random(sys.unixMillis() as u64)  // others every time
    print(other.below(1))                               //> 0
}
```

`between` includes both ends, `below` leaves its limit out.
