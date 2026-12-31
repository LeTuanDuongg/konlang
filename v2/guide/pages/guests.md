# Mods and plugins
> `std/guest`: a part written by somebody else, inside your own program, with no more than you offer it.

The mod is a Kon file. What it needs from you it declares `extern "C"`, and what you may call it marks `export`:

```kon check
extern "C" func spawn(kind: i32, x: f64, y: f64): i32
extern "C" func say(text: view str)

export func wave(count: i64) {
    unsafe {
        for i in 0..count { spawn(3, i as f64 * 1.5, 0.0) }
        say("{count} more")
    }
}
```

```sh
kon build mod.kon --target wasm32-guest -o mod.wasm
```

Your program offers the same functions, opens the file and answers what it asks:

```kon check
import guest
import text

func run(file: List<u8>) {
    let offers: List<str> = list["func spawn(kind: i32, x: f64, y: f64): i32", "func say(text: view str)"]
    var mod = match guest.open(take file, offers, guest.Limits { steps: 1000000, memory: 4194304 }) {
        ok(one) => take one,
        err(why) => {
            print(why)
            return
        }
    }
    var turn = mod.start("wave", list[guest.Value.Int(5)])
    while turn == guest.Turn.Asks {
        // The mod waits until you answer.
        if mod.asked() == "spawn" {
            print("a figure at {mod.number(1)}")
            turn = mod.answerInt(1)
        } else {
            print(mod.text(0) ?: "")
            turn = mod.answer()
        }
    }
    if turn == guest.Turn.Stopped { print("the mod was stopped: {mod.why()}") }
}
```

- It reaches nothing else: no file, no network, no clock. What it calls and you do not offer is refused by `open`, before a line of it runs.
- `steps` are the most of one call and `memory` the most for good. The same call takes the same steps on every machine, so a replay stays a replay.
- A fault ends the call and not your program. `why()` says it with the line of the mod, and the next `start` goes well.
- A text goes to you as `view str` and is read with `text(0)`; you fill an `out: EditSlice<u8>` of the mod with `fill`. Numbers are `i32`, `i64`, `f32` and `f64`.
- To let it keep files, offer `func save(name: view str, words: view str)` and write them with a `Folder` of `std/folder`: whatever name it gives, nothing beside that folder is touched.
- Run as many at once as you like: each `Guest` has its own memory, steps and answers, and one waits for you while another goes on.
- It keeps nothing between two calls. What has to last you keep for it, and so it is in your saves too.
- It is run step by step, about 120 million a second: right for rules, not for drawing.
