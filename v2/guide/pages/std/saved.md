# std/saved
> A whole struct in bytes and back, also from an older version of the program.

`@saved` before `struct Game` makes `keepGame` and `openGame`; `kon guide data` shows them with a file. Here the struct has changed since, and the old save still opens:

```kon
import "std/saved.kon" as saved

struct Game1 {
    gold: i64
}
@saved(renamed)
struct Game {
    coins: i64
    lives: i64
}
func renamed(old: Game1): Game { return Game { coins: old.gold, lives: 3 } }

func main() {
    let ok(bytes) = keepGame(Game { coins: 7, lives: 2 }) else { return }
    let ok(game) = openGame(bytes) else err(why) {
        print(saved.why(why))
        return
    }
    print("{game.coins} {game.lives}")  //> 7 2
    if openGame(list[1, 2, 3]).isErr() { print("refused") }  //> refused
}
```
