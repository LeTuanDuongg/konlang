# std/ode
> What becomes of a thing when only its rate of change is known: a swing, a planet, a warm room.

```kon
import "std/ode.kon" as ode

/// A swing: its place, and its speed. It is pulled back, and rubbed.
struct Swing implements ode.Motion<f64> {
    friction: f64
    func rates(view self, time: f64, swing: view List<f64>, change: edit List<f64>) {
        change[0] = swing[1]
        change[1] = -swing[0] - self.friction * swing[1]
    }
}

func main() {
    let swing = Swing { friction: 0.2 }
    match ode.follow(swing, list[1.0, 0.0], 0.0, 10.0, ode.care(1.0e-9, 1.0e-9)) {
        ok(path) => {
            for time in [0.0, 5.0, 10.0] {
                let now = path.at(time)
                print("{time}: {now[0]:.4}")
            }
        }
        err(why) => { print(why.text()) }
    }
}
//> 0: 1.0000
//> 5: 0.0986
//> 10: -0.3369
```

| Call | For |
|---|---|
| `follow(motion, begin, from, to, care(share, least))` | a `Path`, with steps as long as this care allows; read at any time with `at`, and at its end |
| `followDual(...)` | the same with `Dual` numbers: how the end depends on one quantity |
| `leap(world, edit places, edit speeds, step, count)` | springs, planets, atoms over a long time: the energy stays; the world is a `Pushes` |
| `leapBack(...)` | the slopes of an answer by every number of such a world at once |

A thing whose parts are a thousand times faster than what you watch (stiff) needs very short steps here. To find the numbers of a model from measurements see `std/fit`.
