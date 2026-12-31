# std/process
> Run another program and read what it wrote.

The program and its words go in as a list, so no quoting can go wrong.

```kon
import "std/process.kon" as process

func main() {
    var parts = process.command("cmd")
    for word in list["/c", "exit", "3"] { parts.add(String(word)) }
    let done = process.run(parts)
    print("{done.didStart()} {done.succeeded()} {done.exitCode()}")  //> true false 3
}
```

`run` shows the output as it comes; `runKept` keeps it for `outputText()`.
