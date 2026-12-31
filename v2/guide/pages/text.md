# Texts
> `str` and `String`, putting texts together, taking them apart, numbers in texts, letters.

A `String` owns its text and can grow. A `str` is a text in quotes and lives as long as the program. A `view str` looks at either for a while. All are UTF-8, and `byteLength` counts bytes.

```kon
import text

func greet(name: view String): String { return "Hello, {name}!" }

func main() {
    let fixed = "Anna"                   // str
    let owned = String(fixed)            // a String with the same text
    let more: String = "Ben"             // quotes fit a String as well
    print(greet(owned))                  //> Hello, Anna!
    print(greet("Chi"))                  //> Hello, Chi!
    print(owned == "Anna" && more != owned)  //> true

    var out = String("")
    for i in 1..4 { out.append("{i};") }
    print("{out} {out.byteLength}")      //> 1;2;3; 6
}
```

A parameter that reads a text is best written `view str`: it takes a `String`, a text in quotes, a `str` in a variable and a part of any of them. Much of the library asks for `view String`, which takes a `String` and a text in quotes; a `str` in a variable needs `String(name)` there. A `str` parameter takes only text of the program, never a part of a `String`. A result that is made anew, `"{a} {b}"` too, is a `String`.

## Formats

```kon
let price = 3.14159
let name = "tea"
let n = 42
print("{price:.2} [{name:>6}] [{name:<6}] [{name:^7}]")  //> 3.14 [ tea] [tea ] [ tea ]
print("{n:05} {n:x} {n:b} {n:+} {n=}")                    //> 00042 2a 101010 +42 n=42
let speeds = list[1.0, 2.75]
print("{speeds:.1} [{speeds:>12}]")                      //> [1.0, 2.8] [   [1, 2.75]]
print("a brace {{ and a quote \" and a tab\t.")          //> a brace { and a quote " and a tab .
print("C:\\folder")                                      //> C:\folder
let page = """
    <p title="{as it stands}">
      <b>C:\folder</b>
    """
print(page)                                              //> <p title="{as it stands}"> <b>C:\folder</b>
```

A text of several lines stands between `"""`. The indent of its last line is taken off every line, and nothing in it means anything: no `{name}`, no `\n`. To put values in, use `text.replace`, or `"..."` with `\n`.

## Take apart and search

```kon
func main() {
    let line = String("  bow, 25, wood  ")
    let parts = line.trim().split(", ")
    print("{parts.length} {parts[0]} {parts[1].parseInt() ?: 0}")  //> 3 bow 25
    print(parts.join("-"))                  //> bow-25-wood
    print(line.replace("wood", "iron"))     //> bow, 25, iron
    print(line.find("25") ?: 0)             //> 7
    print(line.contains("bow"))             //> true
    print(parts[2].startsWith("wo"))        //> true
    print(parts[0].substring(0, 2) ?: "")   //> bo
    print(parts[0].toUpperAscii())          //> BOW
    print("a\nb\n".lines().length)          //> 2
    print("2.5".parseFloat() ?: 0.0)        //> 2.5
}
```

These need no `import`; they are functions of `std/text.kon`, and `text.split(line, ",")` with its import is the same.

## Byte by byte, letter by letter

A `String` is not a list, so `for c in name` is refused. `name.byte(i)` gives a `u8`, `name.sliceBytes(from, to)` looks at a part without copying it. `std/unicode.kon` knows letters of every language.

```kon
import unicode

func isDigit(c: u8): bool { return c in 48..58 }
func main() {
    let word = String("a1b22")
    var digits = 0
    for i in 0..word.byteLength { if isDigit(word.byte(i)) { digits += 1 } }
    print(digits)                                   //> 3
    print(word.sliceBytes(3, word.byteLength))      //> 22
    let name = String("Đạt")
    print("{name.byteLength} bytes, {unicode.clusters(name).length} letters")  //> 6 bytes, 3 letters
    print(unicode.caseFold(name) == unicode.caseFold("ĐẠT"))  //> true
}
```

There is no type for one letter: write its number (`97` is a) or a text of one letter.

See also `kon guide std/text`, `kon guide std/regex_lite` and `kon guide std/peg` for patterns.
