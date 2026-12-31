# std/zstd
> Make data small and get it back: whole or in pieces, and whatever `zstd` packed, with a dictionary too.

```kon
import "std/zstd.kon" as zstd

func main() {
    let data = List<u8>.filled(100000, 7)
    let packed = zstd.pack(data, 3)
    print("{packed.length < 100} {zstd.unpack(packed, 100000).unwrap().length}")  //> true 100000
}
```

The level says how long it looks: 1 is quickest, 3 a good middle, 9 makes it smallest. On one machine a program file of 15 MB took 0.1 seconds at level 1 to 3, 0.4 at 6 and 1.8 at 9, and came down to 42, 40, 37 and 35 of 100. Reading it back takes the same short time for all. The same data gives the same bytes on every machine.

```kon
import "std/zstd.kon" as zstd

func main() {
    let packed: List<u8> = list[40, 181, 47, 253, 32, 3, 25, 0, 0, 75, 111, 110]
    match zstd.unpack(packed, 1000) {
        ok(out) => { print("{out.length} {out[0]}") }  //> 3 75
        err(why) => { print("{why}") }
    }
}
```

| Call | For |
|---|---|
| `pack(data, level)` | one frame with a checksum, which every reader of the format takes |
| `writer(level)` | for data that comes in pieces, with at most 2 windows of it in memory (1 MB at level 1, 4 MB at 3 to 7, 16 MB at 9) |
| `writer.add(piece, edit out)` | puts what is ready behind `out`; `writer.flush(edit out)` sends all that came so far; `writer.finish(edit out)` ends the frame |
| `unpack(data, most)` | all that comes out, or `TooLarge` when that is more than `most` bytes |
| `frame(data.slice(0, 18))` | what the beginning says: `size` (an `Option`), `window`, `dictionary`, `checksum`, `skipped` |
| `reader(window)` | for data in pieces; a frame that reaches further back is `WindowTooLarge`. 8_388_608 reads what `zstd` packs unless told otherwise |
| `reader.read(piece, edit out)` | puts up to 128 KB behind `out` and gives how many bytes of the piece it took; call again with the rest |
| `reader.done()` | whether the data may end here |
| `dictionary(bytes)` | then `unpackWith(data, known, most)` or `readerWith(take known, window)` |

```kon
import "std/zstd.kon" as zstd

func main() {
    let packed: List<u8> = list[40, 181, 47, 253, 32, 3, 25, 0, 0, 75, 111, 110]
    var reader = zstd.reader(8_388_608)
    var out: List<u8> = list[]
    var at: u64 = 0
    while at < packed.length {
        let ok(took) = reader.read(packed.slice(at, packed.length), edit out) else err(why) {
            print("{why}")
            return
        }
        at += took
        // Use what is in `out`, then `out.clear()`.
    }
    print("{out.length} {reader.done()}")  //> 3 true
}
```

```kon
import "std/zstd.kon" as zstd

func main() {
    var w = zstd.writer(3)
    var out: List<u8> = list[]
    for day in 0..10 {
        let piece = List<u8>.filled(20000, day as u8)
        w.add(piece.slice(0, piece.length), edit out)
        // Send what is in `out`, then `out.clear()`.
    }
    w.finish(edit out)
    print("{out.length < 200} {zstd.unpack(out, 200000).unwrap().length}")  //> true 200000
}
```

Packing takes no dictionary. Damaged or cut data is an error and never stops the program. The checksum is compared when the frame has one, which `zstd` writes and most libraries leave out.
