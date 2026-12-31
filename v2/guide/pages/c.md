# Calling C
> `extern "C"`, `unsafe`, pointers, linking, and headers read by the compiler.

```kon
import text

extern "C" func abs(value: i32): i32
extern "C" func strlen(text: *u8): u64
extern "C" func getenv(name: *u8): *u8

func main() {
    var size: i32 = 0
    unsafe { size = abs(-42) }
    print(size)  //> 42

    // A list lends its memory with `data()`. C wants a 0 after a text.
    var bytes = text.toBytes("PATH")
    bytes.add(0)
    var length: u64 = 0
    var hasPath = false
    unsafe {
        length = strlen(bytes.data())
        let found = getenv(bytes.data())
        // `as u64` asks for null; `*found` reads what a pointer points at.
        hasPath = found as u64 != 0 && *found > 0
    }
    print("{length} {hasPath}")  //> 4 true
}
```

The compiler cannot check what C does, so every call stands in `unsafe { }`, and a result goes to a `var` from outside. Keep the block small and put a safe function around it. The null pointer is `0 as *u8`. What stands at an address `p: *Unit` is lent with `edit *p` or `view *p`, and `edit unit as *Unit` is the address of `unit`.

## A struct that C fills

There is no `&value`. Put the struct into a list of one and give `data()`:

```kon
import date

struct SystemTime derive(Copy) {
    year: u16
    month: u16
    weekday: u16
    day: u16
    hour: u16
    minute: u16
    second: u16
    millisecond: u16
}
extern "C" func GetLocalTime(out: *SystemTime)

/// Today, by the clock of this Windows computer.
func today(): date.Date {
    var now = list[SystemTime { year: 0, month: 0, weekday: 0, day: 0, hour: 0, minute: 0, second: 0, millisecond: 0 }]
    unsafe { GetLocalTime(now.data()) }
    return date.date(now[0].year as i64, now[0].month as i64, now[0].day as i64)
}

func main() {
    print(today().year > 2024)  //> true
}
```

The list must live as long as C uses the pointer, and must not grow in that time.

## C files and libraries

```sh
kon run main.kon --link sound.c -lws2_32          # C files, libraries, folders
kon bindgen sound.h -o sound.kon                  # writes the Kon side of a header
```

| C | Kon |
|---|---|
| `int`, `unsigned`, `long long`, `size_t` | `i32`, `u32`, `i64`, `u64` |
| `float`, `double`, `char` | `f32`, `f64`, `u8` |
| `T*` | `*T`, given as `items.data()` of a `List<T>` |
| `const char *text, uint64_t length` | `text: view str`, given any text; there is no 0 behind it |
| a struct passed by pointer | a `struct` with the same fields in the same order |

Functions of Windows itself need no `--link`. Compiling a C file needs a clang. A program without C needs nothing beside `kon`.
