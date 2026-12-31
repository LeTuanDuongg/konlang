# std/args
> Options of the command line: `--loud`, `--size=3`, and the words between them.

```kon args: notes.txt --size=3 --loud
import "std/args.kon" as args

func main(): i32 {
    let given = args.read()
    let file = given.positional(0) ?: return 2
    print("{file} {given.valueOr("size", "1")} {given.has("loud")} {given.count()}")  //> notes.txt 3 true 1
    return 0
}
```

A value stands after `=`. With `--size 3` the module cannot know that the 3 belongs to `--size`: `has("size")` is true, `valueOr` gives the fallback, and the 3 is a word. Where both shall work, read the words yourself: `option` in `kon guide program`.
