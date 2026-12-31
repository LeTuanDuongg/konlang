# Promises that are checked or proved
> `@requires`, `@ensures`, types with a range, and proofs with Z3.

```kon
@requires(size > 0)
@ensures(r => 0 <= r < size)
func wrap(at: i64, size: i64): i64 {
    let rest = at % size
    if rest < 0 { return rest + size }
    return rest
}
func main() { print(wrap(-1, 10)) }  //> 9
```

`@requires` is what the caller owes, `@ensures` what the function gives back. Both are asked while the program runs, and a broken one stops it with its line. `kon ai-prove FILE wrap` shows with Z3 that they hold for **every** input; when they do not, it prints an input that breaks them. `kon build --prove` does that for the whole program before building it, and then leaves out the checks that are proved.

Does the promise say enough? `kon ai-prove FILE wrap --faults` changes one thing after another in the body and names each change the promise does not notice, with an input that shows it: say more in `@ensures` until none is left. `--provers 2` counts as proved only what Z3 and cvc5 both prove, and `--provers 3` also asks the prover written in Kon, which answers alone where no Z3 is installed. `kon ai-prove FILE --list` says of each public function whether a promise of it is proved, whether a test only tries it, or neither.

A type can carry its limits. A number that does not fit is refused while compiling where it is known, and stops the program where it is not:

```kon
distinct type Percent = i64 in 0..101
distinct type Even = i64 where self % 2 == 0

func half(p: Percent): Percent { return (p / 2) as Percent }
func main() {
    let shown: Percent = 80
    print(half(shown) as i64)  //> 40
    let n = 6
    print((n as Even) as i64)  //> 6
}
```

```kon
distinct type Meters = f64
distinct type Seconds = f64

func speed(way: Meters, time: Seconds): f64 { return (way as f64) / (time as f64) }
func main() { print(speed(100.0 as Meters, 8.0 as Seconds)) }  //> 12.5
```

`Meters` and `Seconds` cannot be mixed up. `std/units.kon` has ready ones: `16.ms`, `90.deg`.

Also: `@noalloc` (takes no memory), `@pure` (no effect besides its result), `@deterministic` (the same on every machine), `@invariant` on a struct, `@cost` and `@alloc_at_most` for the steps and bytes of a function. The compiler checks them; none of them is only a comment.
