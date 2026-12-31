# std/sys
> Files as bytes, folders, the environment and clocks.

For text files `std/text.kon` is shorter. The names ending in `At` take the path as bytes: `text.toBytes(path)`.

```kon
import "std/sys.kon" as sys

func main() {
    var bytes: List<u8> = list[1, 2, 3]
    if !sys.writeFile("data.bin", bytes) { return }
    bytes.clear()
    if sys.readFile("data.bin", edit bytes) { print(bytes.length) }  //> 3
    print(sys.removeFile("data.bin"))                                //> true
    var path: List<u8> = list[]
    print(sys.environment("PATH", edit path))                        //> true
    print(sys.unixMillis() > 1_700_000_000_000)                      //> true
}
```

`monotonicMillis` is for measuring, `unixMillis` for the date. Starting a program is easier with `std/process.kon` or `std/shell.kon`.
