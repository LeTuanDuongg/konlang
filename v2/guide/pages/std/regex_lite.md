# std/regex_lite
> Patterns whose time grows only with the length of the text.

```kon
import "std/regex_lite.kon" as regex

func main() {
    let ok(date) = regex.compileRegex("[0-9]+-[0-9]+") else { return }
    let line = String("due 2026-12 or later")
    let some(found) = regex.regexFind(date, line) else { return }
    print(line.sliceBytes(found.start, found.end))     //> 2026-12
    print(regex.globMatch("*.kon", "main.kon"))        //> true
}
```

For a format of your own with names and nesting, `std/peg.kon`.
