# Files, folders, input, other programs
> Read and write files, the words of the command line, the keyboard, starting programs, the clock.

```kon args: Anna --loud
import args
import path
import sys
import text

func main(): i32 {
    // The command line: text.argument(1) is the first word; std/args.kon knows options.
    let given = args.read()
    let name = given.positional(0) ?: "nobody"
    print("{name} {given.has("loud")} {given.valueOr("size", "10")}")  //> Anna true 10

    // Whole files. The names ending in At take a String, the others a text in quotes.
    if !text.writeFile("notes.txt", "one\ntwo\n") { return 1 }
    let done = text.appendFile("notes.txt", "three\n")
    let all = text.readFile("notes.txt") ?: return 1
    for i, line in text.lines(all) { print("{i + 1} {line}") }  //> 1 one 2 two 3 three

    // Folders.
    if !sys.exists("made") { let ok_ = sys.makeDirectory("made") }
    let file = path.join("made", "a.txt")
    let written = text.writeFileAt(file, name)
    for entry in text.listDirectory("made") ?: list[] { print(entry) }  //> a.txt
    print("{path.baseName(file)} {path.extension(file)} {path.stem(file)}")  //> a.txt .txt a
    print(sys.exists("nothing.txt"))  //> false
    return 0
}
```

`text.readFile` gives nothing for a file that is not there and for one that is not UTF-8. `sys.writeLasting` replaces a file so that the old one stays whole until the new one is safe: for what must not be lost. `path.walk(folder)` lists all files below a folder. For bytes instead of text, `sys.readFile(path, edit bytes)` fills a `List<u8>`.

## Errors, text without a line end, and when a file was changed

```kon
import files
import output
import text

func main() {
    output.write("counting ")  // no line end
    print("done")              //> counting done
    let kept = text.writeFile("source.txt", "abc")
    if some(file) = files.look("source.txt") { print("{file.size} {file.kind == files.Kind.File}") }  //> 3 true
    // Is there something to make, or is what was made still newer?
    print(files.newer("source.txt", "made.txt"))  //> true

    // The error output is still seen when the rest goes into a file or to the next program.
    output.error("nothing made")  //> nothing made
}
```

`changed` of what `look` gives is in milliseconds since 1970: `clock.at(file.changed / 1000)` makes a date of it.

## The keyboard

```kon input: Anna / 12 / x
import input
import text

func main() {
    let name = input.ask("Your name? ") ?: return
    print("Hello, {name}")
    var sum = 0
    while some(line) = input.readLine() { sum += text.parseInt(line) ?: 0 }
    print(sum)  //> Your name? Hello, Anna 12
}
```

`readLine` gives `none` when the input ends.

## Another program, the clock

```kon
import process
import sys

func main() {
    var parts = process.command("cmd")
    for word in list["/c", "echo", "hello"] { parts.add(String(word)) }
    let done = process.run(parts)
    if done.succeeded() { print(done.outputText()) }  //> hello

    let start = sys.monotonicMillis()
    sys.sleepMillis(5)
    print(sys.monotonicMillis() - start < 5000)       //> true
}
```

The clock on the wall is `clock.now()` of `std/clock.kon`, in the time zone of the computer. Dates and times are in `std/date.kon`, other time zones in `std/zone.kon`. A script that starts many programs is shorter with `kon shell SCRIPT.kon`: see `kon guide std/shell`.
