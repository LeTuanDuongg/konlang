# std/save_bytes
> A small struct of numbers in as few bytes as it can be, without names or types in them.

For a network packet or thousands of equal records. For a whole state with lists and texts take `std/saved.kon`.

```kon
import "std/save_bytes.kon" as saves

struct Hero derive(Copy, SaveBytes) {
    hp: i32
    x: f32
    @skip
    shown: f32
}

func main() {
    var bytes: List<u8> = list[]
    let hero = Hero { hp: 7, x: 1.5, shown: 0.0 }
    hero.saveTo(edit bytes)
    print("{bytes.length} {Hero.saveSize()}")  //> 8 8
}
```
