# How Kon is best written
> The main path runs straight, words speak of rights, signs speak of arithmetic.

None of this is a rule of the compiler. `kon fmt` takes care of spacing. A block of one statement stays on its line where you wrote it so, `{ return none }`.

```kon
struct Gem {
    x: f64
    taken: bool
}

// 1. Leave early, with one reason to a line. The main path is not indented.
func taken(gems: edit List<Gem>, x: f64, reach: f64): Option<u64> {
    if reach <= 0.0 { return none }
    // 2. A loop names the thing, not the counter.
    for i, edit gem in gems {
        if gem.taken { continue }
        // 3. A range reads as in mathematics.
        if x - reach <= gem.x <= x + reach {
            gem.taken = true
            return some(i)
        }
    }
    return none
}

// 4. Several cases for one value are a `match`.
func mood(health: i64): str {
    return match health {
        ..1 => { "dead" }
        1..30 => { "weak" }
        _ => { "strong" }
    }
}

func main() {
    // 5. Like another one: say only what differs.
    let near = Gem { x: 2.0, taken: false }
    var gems = list[Gem { x: 9.0, ..near }, Gem { x: 2.5, ..near }]
    // 6. `?:` instead of asking and then unwrapping.
    let at = taken(edit gems, 1.5, 1.0) ?: return
    print("{at} {mood(12)}")  //> 1 weak
}
```

- Types `Monster`, functions and values `findItem`, constants `WIDTH`, files `game_save.kon`.
- A name says what it is: `gem`, `price`, `places`; not `tmp` or `data2`. A bool asks: `isReady`, `hasKey`.
- `///` above a `pub` function says what it gives and when it gives nothing. Other comments say why, not what.
- Compact means nothing superfluous, not few lines. Two `?:` inside each other are a `match`.
