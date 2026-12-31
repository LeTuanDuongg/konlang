# Finding out why
> Where a program stopped, going back in a run that failed, threads, memory, slow programs.

- **It stopped.** The message has the line and the calls that led to it, in debug builds and in those of `--kon-opt`; a `--release` build needs `--debug-traps` for that.
- **What was in there when it stopped?** `kon debug FILE.kon --fault` runs it and shows every variable at the place where it went wrong.
- **What is in there at this line?** `kon debug FILE.kon --at shop.kon:41 --if "gold < 0"` stops there once, shows the calls and variables, and ends; no change to the source, no keyboard. `--show "bag.items[1].price * 2"` asks one thing, `--say "{name} has {gold}"` writes it each time and goes on.
- **Who changed this value?** `kon debug FILE.kon --at shop.kon:12 --watch "bag.gold"` says from there on each change of it: from what to what, at which line, and who called; `--stops 1` ends after the first. The processor watches the place, so the program is as fast as before. It takes a number, a `bool`, a text or a list (its length), and ends when the function that has the name is over. At the keyboard: `e bag.gold`.
- **Going through it.** `kon debug FILE.kon` asks at the keyboard: `b 41` stop, `c` go on, `n` next line, `s` into a call, `o` out of it, `v` variables, `p QUESTION`, `h` for the rest. In VS Code it is **Debug Current File**. Windows only.
- **Shown by the program itself.** `print("{x=} {y=}")` shows names and values. A list and an `Option` can be printed whole, and so can a struct with `derive(Show)`.
- **A game or a program with ticks went wrong.** Build it with `--trace-failure`: when it stops it leaves a file. `kon replay FILE --back 5 --inspect` goes back five ticks and shows the values. `kon replay FILE --shrink -o small.ktr` finds the few ticks and inputs that make it fail, and `kon replay small.ktr --again --exe game.exe` says whether it still fails after you mended it.
- **It looks or sounds wrong.** `kon sense --seconds 20 game.exe` runs the finished program and says which sounds click, which pictures came late and where it stopped, each with its line. What is meant to be so gets `// meant: click` at the end of that line.
- **Numbers that no longer fit.** A whole number that does not fit its type stops the program and names the line. A hash or a random number that means to wrap around says `@wraps` before its function.
- **C code in it.** `--sanitize=address` finds wrong accesses to memory, `kon test --race FILE_test.kon` two threads at the same data.
- **Only sometimes, with threads.** `kon test --explore 1000 FILE_test.kon` tries orders and keeps the one that fails.
- **Too slow.** `kon guide speed`.
- **Another debugger.** `-g` writes names and lines; WinDbg and LLDB read them.
- **What a macro or `derive` made.** `kon expand FILE`.
