# std/shell
> Scripts that start programs, where every step can fail and says so.

```kon
import "std/shell.kon" as sh

func work(): Result<unit, sh.Failure> {
    try sh.makeFolder("out")
    try sh.write("out/names.txt", "Anna\nBen\n")
    for name in try sh.readLines("out/names.txt") { print(name) }     //> Anna Ben
    let host = try sh.command("hostname").output()
    print(host.byteLength > 0)                                        //> true
    try sh.remove("out/names.txt")
    return ok(())
}
func main(): i32 { return sh.finish(work()) }
```

No shell runs, so spaces, quotes and `;` in data mean nothing. `word` is a word of the script, `value` and `file` are data that can never turn into an option. `kon shell SCRIPT.kon` runs such a file after it has been checked.
