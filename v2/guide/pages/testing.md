# Tests
> `*_test.kon`, `assert`, expected prints, random inputs, and proof.

A test is a program whose file name ends in `_test.kon`. It passes when it ends with 0. `kon test` runs all of a project, `kon test FOLDER` those of a folder. In a project it stands in `tests/` and begins with `import "../src/purse.kon" as purse`.

```purse.kon
pub func pay(coins: i64, price: i64): Option<i64> {
    if price > coins { return none }
    return some(coins - price)
}
```

```kon
import purse

func main(): i32 {
    assert((purse.pay(10, 4) ?: -1) == 6)
    assert(purse.pay(3, 4).isNone())
    return 0
}
```

`assert` takes one condition. When it does not hold, the program stops and shows the condition with the values in it:

```text
assert failed: price <= coins
  price = 4
  coins = 3
trap: assertion failed at purse_test.kon:4
```

What holds others is shown whole, a struct without `Show` too, so compare the whole value and not a part of it:

```text
assert failed: found == some(Hero { name: "An", bag: [3] })
  found = some(Hero(name: "An", bag: [3, 4]))
```

## Other kinds

```sh
kon test --doc                        # the examples in /// comments
kon test --snapshot                   # what each test prints, against tests/snapshots
kon test --update-snapshots           # keeps the new results
kon fuzz parse.kon --runs 5000        # random inputs for functions marked @fuzz
kon freeze shop.kon price             # what the function answers today, as a test
kon bench                             # times for functions marked @bench
```

- `todo("what is missing")` stands where a value is wanted and stops the program when it gets there; an optimized build refuses it.
- Give every random number a seed (`std/random.kon`), so that a failure comes back.
- `kon play --headless --ticks 120 --shot-dir shots` tests a game with pictures.

What must hold for every input can be proved: `kon guide contracts`.
