# std/audio
> Tones and recorded clips, mixed while a program with a window of its own runs.

```kon check
import "std/audio.kon" as audio
import "std/sys.kon" as sys

func main() {
    var sounds = audio.mixer()
    // The wave, from and to how many hertz, how many milliseconds, how loud: 0 to 32767. It falls to silence by itself.
    sounds.play(audio.square(), 880, 220, 150, 9000)
    for _ in 0..60 {
        sounds.pump()          // once for every picture: hands the device what it has room for
        sys.sleepMillis(16)
    }
    sounds.close()             // before the program ends
}
```

A recorded clip goes through `sounds.samples` (`std/playback.kon`): `load` once, `play` as often as wanted. The sound of a game for `kon play` is in `kon guide games`.
