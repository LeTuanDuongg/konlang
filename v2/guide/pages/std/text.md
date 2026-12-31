# std/text
> Search, split, join and replace; numbers in texts; whole text files.

Texts go in as `view String`, so a text in quotes fits. The names without `At` take a `str` as the path. More in `kon guide text`.

```kon
import "std/text.kon" as text

func main() {
    for part in text.split("a, b", ", ") { print(part) }      //> a b
    print(text.parseInt("12") ?: -1)                          //> 12
    print(text.parseInt("12 ") ?: -1)                         //> -1
    print(text.fromFloat(2.0 / 3.0, 3) ?: "")                 //> 0.667
    let bytes = text.toBytes("hi")
    print(bytes.length)                                       //> 2
    print(text.compare("ant", "bee") < 0)                     //> true
}
```

`argument(0)` is the program itself, `argument(1)` the first word behind it.
