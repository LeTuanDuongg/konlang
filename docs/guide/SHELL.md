# `kon shell`: scripts without a shell

A shell script pastes text together and lets a shell read it again, so a file name with a space, a quote or a `;` in it
can become another command. A Kon script starts programs directly. Every argument reaches the program as one argument,
whatever is in it, and the compiler checks the script before anything runs.

```kon
// tidy.kon: list the commits since a tag into a file, and remove old logs.
import "std/shell.kon" as sh

func work(): Result<unit, sh.Failure> {
    let words = sh.given()
    if words.length != 1 { return err(sh.Failure.File("usage: kon shell tidy.kon TAG")) }
    let range = "{words[0]}..HEAD"
    let commits = try sh.command("git").word("log").word("--oneline").value(view range).lines()
    try sh.write("commits.txt", sh.join(view commits))
    print("{commits.length} commits")
    let all = try sh.files("logs")
    for old in sh.ending(view all, ".log") { try sh.remove(old) }
    return ok(())
}
func main(): i32 { return sh.finish(work()) }
```

```powershell
kon shell tidy.kon v1.2
```

What follows the script's name goes to the script; `sh.given()` holds it. `kon shell` builds the script without
optimization each time, 0.3 s of work for a small one (0.5 to 0.8 s by the clock on a busy machine), and ends with the
script's exit code.

## Giving arguments

| Call | What it is |
| --- | --- |
| `word("log")` | A word of the script itself: a subcommand or an option. It has to be written there. |
| `value(view text)` | Data. Refused when it starts with `-`, since the program would read it as an option. |
| `file(path)`, `files(view list)` | A path. `-x` becomes `./-x`. |
| `number(20)` | A number. |
| `option("--name", view text)` | An option of the script with data as its value, two arguments. |
| `setting("--name", view text)` | The same as one argument, `--name=text`. |

## Running it

| Call | What it gives |
| --- | --- |
| `run()` | Nothing; the program writes to the terminal. |
| `status()` | The exit code. |
| `output()`, `lines()`, `bytes()` | What it wrote, as a text, a list of lines or bytes. Output and error text come together. |

Any exit code but 0 is a failure, except for `status()`. A failure is a value, and a script may not
leave one lying: `try` stops the script there, and `finish` says what went wrong.

The steps between programs are Kon functions with types, so a step that gets the wrong thing is refused before the first
program starts. `sh.files`, `sh.read`, `sh.readLines`, `sh.write`, `sh.copy`, `sh.rename`, `sh.remove` and `sh.makeFolder` work with
files, `sh.ending` and `sh.containing` pick texts out of a list, and the rest of `std` is there too. To ask whoever runs the script, take
`std/input.kon`: `let name = input.ask("Which tag? ")` gives the line that is typed, or none when no input comes.

## A prompt

`kon shell` without a file reads lines. Each is Kon, is checked like a script, and then runs:

```text
> sh.command("git").word("status")
> 1 + 2
3
> func tag(n: i64): String { return "v{n}" }
> tag(7)
v7
> for f in try sh.files(".") { print(f) }
```

A value is shown and a command runs. Imports and declarations stay for the lines behind them, unless the compiler refuses
them. A line with an open bracket goes on in the next one. `cd FOLDER` changes the folder and `exit` ends; `sh` is
`std/shell.kon`. The prompt is part of the packed `kon.exe`.

## What is refused

| Message | Reason |
| --- | --- |
| `K2-SHELL-001` | The name of a program, a `word`, or the name of an option comes out of data. |
| `K2-SHELL-002` | The program is a shell: `sh`, `bash`, `cmd`, `powershell` and others, and `.bat` and `.cmd` files. |
| `K2-SHELL-003` | `unsafe` code, or something in `std` other than `std/shell.kon` that starts programs. |
| `K2-SHELL-004` | A `Command` is built by hand, or one of its fields is used, instead of `command` and its methods. |
| `K2-USE-002` | A step that can fail stands alone, with neither `try` nor a look at its result. This holds in every Kon program. |

While it runs, a program is looked for in the folders of `PATH` only, never in the current folder; `./tool` names one there.
A batch file that `PATH` leads to (`npm` on Windows is one) is refused, because `cmd.exe` reads its arguments as text again:
start what it starts, such as `node` with the script's path.

## Give a program text to read

On Windows with the Kon runtime, `sh.input` sends UTF-8 text to a command's standard input. For example, inside
`work()` you can ask Git to compute the object name of some text without writing a file.

```kon
let hash = sh.command("git").word("hash-object").word("--stdin")
let message = String("hello\n")
let name = try sh.input(view hash, view message)
print(name)
```

No newline is added. An empty string sends EOF immediately. The result follows `output()` for both output and errors.
Other commands still inherit the terminal's input. To pass the first program's output to a second one, remember that
`output()` drops trailing line endings and includes error text.

## Limits

- `sh.input` takes a complete string. There is no streaming pipeline between two programs.
- Programs that run other programs from their arguments (`env`, `xargs`, `ssh`, `find -exec`) are not known to the check. A word
  written in the script can still ask them for a shell.
- At the prompt each line is a script of its own, so a value that `let` names ends with its line; a `func` stays.
