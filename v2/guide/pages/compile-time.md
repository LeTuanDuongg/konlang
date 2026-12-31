# Work done while compiling
> `const func`, checked constants, files inside the program, sized types, `derive` and macros.

```kon
const func power(base: i64, times: i64): i64 {
    var out = 1
    for i in 0..times { out *= base }
    return out
}
const SIZE: i64 = power(2, 10)

const func squares(): [u32; 8] {
    var out: [u32; 8] = [0; 8]
    for i in 0..8 { out[i] = (i * i) as u32 }
    return out
}
const SQUARES: [u32; 8] = squares()

@check("the table has to end with 49")
const FITS: bool = SQUARES[7] == 49

func main() { print("{SIZE} {SQUARES[3]}") }  //> 1024 9
```

A `const` needs its type and is known when the program starts. `@check` stops the build when its constant is false. `const TITLE: str = "Kon"` is a text; it is a `str`, never a `String`, and takes no `{name}`. It also fits where a `view String` is wanted; a `let` that holds it does not.

A file goes into the program with its exact size in bytes:

```hello.txt
hello
```

```kon
const SIZE: u64 = 6
const HELLO: [u8; SIZE] = embedBytes("hello.txt")
func main() { for i in 0..SIZE { print(HELLO[i]) } }  //> 104 101 108 108 111 10
```

A type can carry a number:

```kon
struct Grid<const W: u64, const H: u64> {
    cells: List<u8>
    func new(): Grid<W, H> { return Grid<W, H> { cells: List<u8>.filled(W * H, 0) } }
    func at(view self, x: u64, y: u64): u8 { return self.cells[y * W + x] }
}
func main() {
    let grid = Grid<8, 4>.new()
    print("{grid.cells.length} {grid.at(3, 2)}")  //> 32 0
}
```

`derive(Show, Copy, Clone, Equal, Hash, Order)` writes the usual methods. A macro is for what a function cannot do, such as returning from its caller:

```kon
macro require(condition: expr, code: expr) {
    if !condition {
        print(textOf(condition))
        return code
    }
}
func open(width: i64): i64 {
    try require!(width > 0, 4)
    return 0
}
func main() { print(open(-3)) }  //> width > 0 4
```

`kon expand FILE` shows what they become.
