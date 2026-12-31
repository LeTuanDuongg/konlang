# std/simd
> Two, four or eight numbers worked on at once.

`F32x4`, `F32x8`, `I32x4`, `I32x8`, `U32x4`, `U32x8`, `F64x2`, `F64x4`, `U64x2` and `U64x4` hold that many numbers. `+ - *` and, for floats, `/` work on all of them; each number comes out as the plain operator would give it, to the last bit, in every build. `f64x4Of(x)` puts one number in every place, `f64x4Load(slice, at)` reads four, `store` writes them back; a place outside stops the program. The other widths have the same names.

```kon
import "std/simd.kon" as simd

func total(values: view List<f64>): f64 {
    let all = values.slice(0, values.length)
    let whole = values.length / 4 * 4
    var four = simd.f64x4Of(0.0)
    var at: u64 = 0
    while at < whole {
        four = four + simd.f64x4Load(all, at)
        at += 4
    }
    var sum = four.sum()
    while at < values.length {
        sum += values[at]
        at += 1
    }
    return sum
}

func main() {
    print(total(list[1.0, 2.0, 3.0, 4.0, 5.0, 6.0]))  //> 21
    let a = simd.f64x4(1.0, 4.0, 9.0, 16.0)
    let b = a.sqrt()
    print("{b.lane(0)} {b.lane(3)}")                  //> 1 4
    let big = a.cmpGt(simd.f64x4Of(5.0))
    print(big.bitMask())                              //> 12
    let zero = simd.f64x4Of(0.0)
    print(big.select(a, zero).sum())                  //> 25
}
```

A comparison gives a mask: `select(a, b)` takes `a` where it holds and `b` elsewhere, `bitMask()` has one bit for each place. There are `min`, `max`, `abs`, `sqrt`, `clamp`, `dot`, `shuffle<...>` and more. `sum` adds in its own fixed order, so it may differ in the last bits from adding one after the other.

For adding or multiplying whole lists `simd.add(a, b, edit out)` and its like are shorter. The lanes of `f64` gain most with `--cpu=x86-64-v3`. `fma` of `f64` is slow everywhere.
