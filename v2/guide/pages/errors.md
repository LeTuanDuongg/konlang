# Errors are values
> `Option`, `Result`, `?:`, `try`, `defer`, what stops a program, and exit codes.

There are no exceptions. What may be missing is an `Option<T>`: `some(value)` or `none`. What may fail is a `Result<T, E>`: `ok(value)` or `err(why)`. The compiler does not let you use the value before you have said what happens otherwise.

## Six ways to take the value out

```kon
func parsed(word: str): Option<i64> {
    return match word { "one" => { some(1) } "two" => { some(2) } _ => { none } }
}

func main() {
    let a = parsed("three") ?: 0                      // another value
    let b = parsed("one") ?: return                   // leave: also `break`, `continue`, `return err("...")`
    let some(c) = parsed("two") else { return }       // with more to do before leaving
    if some(d) = parsed("two") { print("d {d}") }     //> d 2
    match parsed("five") {
        some(n) => { print(n) }
        none => { print("no such word") }             //> no such word
    }
    let e = parsed("one").unwrap()                    // stops the program when there is nothing
    print("{a} {b} {c} {e}")                          //> 0 1 2 1
}
```

After `?:` stands a value or one of these words, not a block. With more to do before leaving there is `let ... else`, below. `if some(x) = f() { ... }` is a statement: for a value write `f() ?: other` or `match`. `?:` reaches as far as it can: `a ?: 0 + 1` is `a ?: (0 + 1)`, so write `(a ?: 0) + 1`.

`isSome()`, `isNone()`, `isOk()` and `isErr()` only ask. `?.` goes on only when there is something: `player?.name`.

## A function that can fail

```settings.txt
speed 12
size x
```

```kon
import text

enum Problem {
    Missing(String)
    NotANumber(u64, String)
}

func number(line: u64, word: view String): Result<i64, Problem> {
    let some(n) = text.parseInt(word) else { return err(Problem.NotANumber(line, word.clone())) }
    return ok(n)
}

func total(file: str): Result<i64, Problem> {
    let all = text.readFile(file) ?: return err(Problem.Missing(String(file)))
    var sum = 0
    for i, line in text.lines(all) {
        let words = text.split(line, " ")
        if words.length < 2 { continue }
        sum += try number(i + 1, words[1])
    }
    return ok(sum)
}

func told(problem: view Problem): String {
    return match problem {
        Problem.Missing(file) => { "there is no {file}" }
        Problem.NotANumber(line, word) => { "line {line}: `{word}` is not a number" }
    }
}

func main() {
    for file in list["none.txt", "settings.txt"] {
        match total(file) {
            ok(sum) => { print(sum) }
            err(problem) => { print(told(problem)) }  //> there is no none.txt / line 2: `x` is not a number
        }
    }
}
```

The word before `else` says what you want to have: `let some(x) = option else { ... }`, `let ok(x) = result else err(why) { ... }`. Without it, `let x = result else ...`, `x` would be the whole `Result`.

`try` hands the error to the caller, so it stands in a function that gives a `Result` with the same error type. For another type, turn it: `let ok(n) = number(1, word) else err(why) { return err(...) }`. An error of type `String` is enough for a small program.

`std/result.kon` has `mapErr`, `context`, `collect` and more. **A `Result` that nobody takes is refused** (`K2-USE-002`), so that no error is lost by accident. Take it with `try`, `match` or `let ok(x) = ... else`. When there is nothing to do with what came out, ask only for the error: `if err(why) = save(file) { print(why) }`. Where a failure does not matter, `let _ = f()` tells the reader so; the value is freed where the block ends, as that of any name is. **A name does not hide it**: `let saved = save(file)` is refused too when nothing reads `saved`. An `Option` may be left lying: `names.pop()` alone on a line is fine.

## Clean up on every way out

```kon
func work(isReady: bool): bool {
    print("open")
    defer { print("close") }
    if !isReady { return false }
    print("work")
    return true
}
func main() {
    let _ = work(false)  //> open close
    let _ = work(true)   //> open work close
}
```

Values are freed by themselves; `defer` is for the rest, such as a temporary file.

## What stops a program

An index past the end, a division by zero, `unwrap()` of nothing and `assert(...)` that does not hold stop it in every build, and it says the line and the values, as in `index 2, length 2`; one of `--release` says it only when it was built with `--debug-traps` too. The exit code is not 0: 132 in Git Bash, -1073741795 in PowerShell and `kon test`.

```kon stops
let ages = list[30, 41]
let at = ages.length
print(ages[at])  //> trap: index out of bounds at example.kon:4
```

Ask first: `if at < ages.length`. A whole number that no longer fits its type stops there as well; `@wraps` before a function says that its numbers are meant to wrap around.

`func main(): i32` gives the exit code: 0 is good. `return 1` after a message is the usual end of a program that failed.
