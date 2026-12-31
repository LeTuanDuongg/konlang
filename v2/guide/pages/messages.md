# What a message says, and what to do
> How to read a message, `kon explain`, the most frequent ones with their repair, and programs that stop.

```text
K2-OWN-002: `price` is given away here, which has to be written at src/shop.kon:12:9
hint: `take price` gives it away, and it is gone here after that; `price.clone()` gives a copy and keeps it; a function that only reads it says `view` before the type of its parameter
```

First the code, then what is wrong, then file, line and column. The hint shows what Kon writes there, with the names of your program; where it shows two ways, the program has to say which it means. `K2-RELATED` names another line that belongs to it. `kon explain K2-OWN-002` shows wrong and right programs for a code, `kon check --json` gives the message as data. All mistakes of a program are told at once, up to twenty, in the order of each file. A function where one was found is not asked about ownership yet, so a new one may show when you check again.

| Message | Usual reason | Write |
|---|---|---|
| `K2-OWN-002` | a named `String`, `List` or struct is given away | `take name`, `name.clone()`, or a `view` parameter |
| `K2-OWN-001` | used after `take` | use the new owner, or copy before |
| `K2-BORROW-001` | changed while something reads it | end the reading first; collect changes, then make them |
| `K2-BORROW-002` | changed through a `let` or a `view` | `var`, `edit` in the parameter and the call |
| `K2-BORROW-003` | a borrow is returned | `from PARAMETER` after the type, or return an owned value |
| `K2-BORROW-003`, a `str` is text of the program | a part of a `String` is given or kept as a `str` | `view str` as the type, or `String(part)` |
| `K2-TYPE-002`, two number types | `u64` meets `i64` | `n as u64`, `xs.length as i64` |
| `K2-TYPE-002`, `String` and `str` | a `str` in a variable where a `String` is wanted, or the reverse | `String(name)`; a `String` fits a `view str` by itself, never a plain `str`: make that parameter `view str` |
| `K2-TYPE-002`, not defined here | no such name; or it is not `pub`, or the module is not imported | `kon guide std/NAME` lists what a module has |
| `K2-MATCH-001`, `K2-MATCH-002` | a case is missing, or can never be reached | add it, or `_ => { ... }` |
| `K2-SYN-001`, `K2-SYN-003` | `;`, `'c'`, `++`, a missing brace | the hint says what Kon writes |
| `K2-USE-001` | a value marked `@must_use` was thrown away | use it, or `let _ = f()` |
| `K2-USE-002` | nobody looks at a `Result`, or at the name it has, so its error would be lost | `try f()`, `if err(why) = f() { ... }`, or `let _ = f()` |
| `K2-USE-003` | an async function is called and nobody waits, so nothing of it runs | `await f()` |

`K2-COMPILER-FACTS` says that the compiler cannot follow the function, not that you are wrong: make it shorter, or give intermediate values a name.

## A program that stops

```kon stops
func price(prices: view List<i64>, at: u64): i64 { return prices[at] }
func main() {
    let prices = list[3, 5]
    print(price(prices, 1))  //> 5
    print(price(prices, 2))  //> trap: index out of bounds at example.kon:1
}
```

It writes this:

```text
trap: index out of bounds at example.kon:1
  `prices[at]`: index 2, length 2; ask first: `if at < prices.length`
  price at example.kon:1
  main at example.kon:5
```

The second line has the values: an index and the length, both sides of a comparison, the numbers of a sum that does not fit, what an `unwrap` found instead. Where the words of the program are enough for it, it also says what to ask before. With `--kon-opt` it has the values without the words of the program, and `?` for one that is no longer there. Under it stand the calls that led there, the innermost first. The exit code is not 0. `kon guide debug` has more ways to find out why.
