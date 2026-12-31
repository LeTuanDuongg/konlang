# How good the messages are

The owner's bar, "messages are where Kon puts its weight"): somebody who sees a message mends the program with the first try, more often than with Rust. That cannot be told by reading the messages. It is measured,
and what is measured once is held by the gate.

## The sets

A set holds small programs with one fault each, and what mends it. Each program says at its top what it is for and what it prints when it is right, so a repair is judged by the compiler and by what the program does, not by its looks.

| File | What it holds |
| --- | --- |
| `first.txt` | 36 faults of five kinds: types, ownership, forms Kon does not have, effects, stops at run time; 33 with the same fault in Rust. There were 40: two were forms that Kon has since 2026-12-29, and two since 2026-12-31 |
| `second.txt` | 25 others, 23 of them in Rust too; there were 28 when it was measured, and Kon has the other forms since |
| `third.txt` | 15 others, 13 of them in Rust too, and there were 16 |
| `fourth.txt` | 8 others, all of them in Rust too |
| `fifth.txt`, `sixth.txt` | 26 others each, all of them in Rust too |
| `seventh.txt` | 26 harder ones, several places to mend in most, all of them in Rust too |
| `every.txt` | 247 very small ones, a message each: does it name the line, and show the form that mends it? |
| `alone.txt` | the sentences that need no way on, each with its reason |

## Measuring

```text
messages SET.txt check KON RUSTC        # is every wrong program refused or stopped, and right when mended?
messages SET.txt ask KON RUSTC FOLDER N # writes the programs with their messages, for N readers of each language
messages SET.txt judge kon KON ANSWERS  # what came back
```

A reader is a fresh agent that gets one file: the programs and what the compiler said, nothing else. It is told that it does not know the language, has one try, may run nothing and may open nothing. It writes all programs back, mended. `judge` builds and runs
them. Four rules keep it honest:

- The readers never see two forms of the same fault, and each set is read once by a reader.
- When messages were rewritten because of a set, the next measurement uses another set.
- Between seeing what a set's messages say and measuring with it, no message is changed.
- Rust gets the same faults, the same words and the same kind of reader. For a computer without `rustc` the column stays open: write `none`.

`messages.kon` holds all of it. Build it with `kon build v2/tools/messages/messages.kon --kon-opt -o messages.exe` and run it at the top of the repository.

## What came out, 2026-12-24 and 25

The reader was Claude Haiku each time, two for a set and a language (in round 1 each read half; in round 4 one for Rust). "Shared" counts the faults that both languages have.

| Round | Set | Messages of Kon | Kon, all | Kon, shared | Rust, shared |
| --- | --- | --- | --- | --- | --- |
| 1 | first | the older ones, stops with their values | 33 of 40 | 29 of 34 | 33 of 34 |
| 2 | second | the older ones | 44 of 56 | 40 of 48 | 46 of 48 |
| 2 | second | rewritten after round 1 | 50 of 56 | 42 of 48 | 46 of 48 |
| 3 | third | rewritten after round 2 | 28 of 32 | 24 of 28 | 28 of 28 |
| 4 | fourth | rewritten after round 3 | 16 of 16 | 16 of 16 | 8 of 8 |
| 5 | fifth | as after round 4, and those for arrays and `dyn` | 47 of 52 | 47 of 52 | 52 of 52 |
| 6 | sixth | rewritten after round 5 | 50 of 52 | 50 of 52 | 52 of 52 |
| 7 | seventh | rewritten after round 6 | 47 of 52 | 47 of 52 | 52 of 52 |

**The bar is not reached.** Over the six rounds with rewritten messages Kon has 226 of 248 on the shared faults and Rust 238 of 240. Rust missed none in the last three rounds, so on faults like these Kon can draw level and not be better: sets that Rust's messages do not all mend are what is needed to tell more. The seventh set was meant to be one, and was not. Round 4 is even, but small, and it asks again after the kinds of fault that round 3 got wrong. Sets differ in how hard they are, so a round compares
the two languages, or two sets of messages, and not one round with the next.

What the numbers leave out: a reader has seen a great deal of Rust and no Kon. In Rust it often mends from memory; in Kon it has the message alone. That is how it will be for a while, so it is no excuse, but it says what the message has to do: **name the word of Kon to write.**
In the rounds with rewritten messages every failure was a new fault, never the same one again. The reader had understood what was wrong, and then guessed a name:

- `where T: Ord`, because the message said an interface was missing and not which;
- `name.length`, because a stop said `length 1` of a text, whose length is its `byteLength`;
- `sortI64(xs)` without its module, because the hint left it out.

So a hint now shows the form with the names of the program, the module with its import, and the interface by its name.

Rounds 5 and 6 failed at another place: the message was right, and showed a part of what to write, or the wrong place for it.

- `derive(Hash)` on the line before the struct, because the hint said `derive(Hash)` and not where: it now writes the whole line, `struct Place derive(Equal, Hash) {`;
- `from a, b`, because one name was shown and two were needed: now the whole head of the function;
- `take name.clone()`, because the hint said `name.clone()` while `take` stood before the name: now "write `name.clone()` in place of `take name` on line 9";
- `[i64; 3] = [0; wide]`, because a `let` as the length of an array was "not defined here": now where it gets its value, and `const wide: u64 = 3` with the line to put it above.

So **the hint is the line as it is to stand**, taken from the program (`mended_line_v2.kon`). What round 6 found was rewritten after it, with about thirty messages like it, and round 7 measured that.

Round 7 failed where a fault has more than one place, or its reason lies in another line:

- both readers mended `: i64, i64` in the head of the function and left `return low, high`, because the message named the first of three places: now it names all three;
- both walked a list from its end, and got the numbers wrong, because a stop said `index 3, length 2` and nothing of the loop: now it names the loop that asked for the length once, and the loop to write;
- one wrote `self.state.clone()` where the enum has no `clone`, because the hint said "let that hold a copy" and not of what: now `let kept = name.clone()`, on the line before.

These three were rewritten after round 7, with about ten like them. **No set has measured that yet.**

How much there is to read, in bytes of the programs with their messages: 3,925 for the 8 of round 4 against 7,086 in Rust; 7,043 for 16 against 11,491 for 14 in round 3. A whole reader used between 72,000 and 90,000 tokens, nearly all of it its own start, with no difference between the languages.

## The gate

`messages gate KON` is the row `messages`:

1. Every refused program in the folders of the tests, more than 2,200, gets a message with a place, a reason and a way on. A way on is a hint, or a form in the sentence that does not stand there already. What cannot have one is in `alone.txt` with its reason, and a line there that nothing needs any more is a failure too.
2. Every case of `every.txt` names the line to mend and shows the form that mends it.
3. Every wrong program of the seven sets is still refused or stops, and every right one still prints what it says.

Whoever writes a new message adds its case to `every.txt`.
