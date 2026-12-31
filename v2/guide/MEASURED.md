# What fresh readers made of the guide

The question behind `kon guide`: can an AI that has never seen Kon write a working program with nothing but `kon.exe`? So a fresh agent gets an empty folder with the whole program in it, a task in plain words, and the rule to
look nowhere else, neither in this repository nor on the web. It is not told that there is a guide. It says at the end what it asked, what failed because of its code, and what it missed.

"Failed" counts the checks, builds and runs that its own code made fail. Tokens are all that the agent read and wrote. The programs were tried again by hand after the agent was done.

## Round 1 (2026-12-24)

| Task | Works | Failed | Steps | Tokens | Time |
| --- | --- | --- | --- | --- | --- |
| A report from a CSV file: quoted cells, columns in any order, bad rows named and left out | yes | 3 | 15 | 104,000 | 1 min 53 s |
| Snake in a window, with pictures and tests without one | yes | 7 | 39 | 163,000 | 7 min 30 s |
| Bubbles in the browser: click, burst, count, clear; rules in a tested file of their own | yes | 2 | 21 | 128,000 | 4 min 5 s |

All three typed `kon` first and went on to `kon guide`, two to four pages of topics and the pages of the modules they used. None of the failures was one of layout or of ownership between functions; most were small forms:

| What was written | Now |
| --- | --- |
| `if some(x) = f() { x } else { 0 }` as a value, `?: { ... }` with a block | first page, `errors`, table in `ai` |
| `array.gradeDown` with a list of `f64` | `lists`, `std/array`, table in `ai` |
| `a == b` for structs and for enums that hold values | "Equal, smaller" in `functions` |
| `show(Dir.Up)` and `show(ORIGIN)` where `show` takes a `view` | works since 2026-12-30 |
| `const TICK: f64 = 1.0 / 60.0` | works since 2026-12-30 |
| a `List` where a `ViewSlice` is wanted; the page on lists was wrong here | `lists` mended, `ownership` |
| a `String` where a `view str` is wanted | first page, `text`, `ownership` |
| `step(edit tank, tank.level / 2)`, right since 2026-12-30 | `ownership` |

What they looked for and did not find is there now: the names in `--inputs` and which key is which, drawing text and rectangles into a picture, saving a state with `@saved`, rules of a game in a tested file of their own, trying
a page without a browser, and a search that also answers when no place has all the words.

What the guide cannot mend went to FOUND_IN_USE.md: messages without a way on, a `String` that does not fit a `view str`, a page that cannot be run without a browser.

## Round 2 (2026-12-24), other tasks, with the pages mended after round 1

| Task | Works | Failed | Steps | Tokens | Time |
| --- | --- | --- | --- | --- | --- |
| A list of things to do: `add`, `done`, `list`, dates, a JSON file that is never spoiled, tests | yes | 5 | 33 | 159,000 | 5 min 7 s |
| Breakout: paddle, bricks, score, sounds, best score in a file, tests and pictures | yes | 13 | 72 | 232,000 | 22 min 16 s |
| A guest book on the web: a page, JSON, 400 and 404, a file, tests. By a **small** model (Haiku) | yes | 7 | 19 | 119,000 | 3 min 21 s |

The tasks were larger. The rules of Breakout, 250 lines, passed their first check, and those of the list needed one word; what failed was again small forms and what lies around the language.

**Two sentences of the guide were wrong,** and no test had seen it: `panic("why")`, which Kon did not have then, and `--size 3` for `std/args.kon`. The test now looks up every name that is called.

| What was missing | Now |
| --- | --- |
| a whole program with options, a JSON file, exit codes and a test | the page `program` |
| constant texts, `?:` only for an `Option` | first page, `ai` |
| a pointer for C, a struct that C fills, today's date | `c`, `std/date` |
| what a `Mutex` holds and how to change it | `threads` |
| sound in a game, one press for one action, where a file lies | `games`, `std/audio` |
| a whole server: reading until the request is complete, silent callers, too much, wrong requests | `network` |
| the words that cannot be names; when `else` wants `ok(x)` | `syntax`, `errors`, `ai` |

Two faults of the tools were mended: a number alone in `--inputs` waits so many ticks, as three documents say, and a name it does not know is reported. The largest one is open: a mixer of `std/audio.kon` that is not closed
stops `kon play` (9 of 12 runs). It cost this reader most of the time.

The small model wrote the server so that it passed its first check, and every case of the task worked when tried by hand: letters such as `<`, a body that is no JSON, a restart. All of them began in the same way without being told: `--help`,
`kon guide`, the page of their task.

**Then every sentence that states a rule was tried** (44 in the pages of the language), because the test reads examples and names, not sentences. Six were wrong: that two files cannot import each other, that a field without `pub` is hidden, that
`parallelFor` takes no short function, that a dropped `Result` is reported, that a line may begin with a `.`, and that every build says the line of a trap. None of the six readers had noticed. A seventh came to light with a find that was tried again: that a call cannot read a field of what it edits. They are mended, and [rules.md](rules.md) has a
program for each rule, which the gate runs.
