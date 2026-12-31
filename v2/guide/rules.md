# What the pages say without an example

A page shows most things by an example, and the gate builds and runs those. Some rules stand in a sentence only, and a sentence can be wrong for a long time: six were, found on 2026-12-24. So each of them has a small program here. `guide_test.kon`
looks whether the page still has the sentence, and whether the compiler does what it says. This file is not in `kon.exe`.

Write a rule here when you write one into a page: the name of the page, the sentence or a part of it, and one or more programs as in the pages ([README](README.md)).

## projects

> Two files may import each other.

```even.kon
import "odd.kon" as odd

pub func even(n: i64): bool { return n == 0 || odd.odd(n - 1) }
```

```odd.kon
import "even.kon" as even

pub func odd(n: i64): bool { return n != 0 && even.even(n - 1) }
```

```kon
import "even.kon" as even

func main() { print(even.even(10)) }  //> true
```

## projects

> There is no top-level code besides

```kon compile_fail(K2-SYN-003)
print("x")
func main() { }
```

## projects

> always with a name after `as`

```kon compile_fail(K2-SYN-003)
import "std/text.kon"
func main() { }
```

## projects

> A field can always be seen and changed, `pub` or not

```safe.kon
pub struct Safe { gold: i64 }
pub func safe(): Safe { return Safe { gold: 7 } }
func hidden(): i64 { return 3 }
```

```kon
import "safe.kon" as safes

func main() {
    var mine = safes.safe()
    mine.gold += 1
    print(mine.gold)  //> 8
}
```

## projects

> Only a function, method, type or constant marked `pub` can be seen from outside.

```kon compile_fail(K2-TYPE-002)
import "safe.kon" as safes

func main() { print(safes.hidden()) }
```

## start

> There are no global variables

```kon compile_fail(K2-SYN-003)
var count = 0
func main() { print(count) }
```

## start

> only constants: `const LIMIT: i64 = 5`, `const FILE: str = "todo.json"`

```kon
const FILE: str = "todo.json"
func size(text: view String): u64 { return text.byteLength }
func main() { print("{FILE} {size(String(FILE))}") }  //> todo.json 9
```

```kon compile_fail(K2-TYPE-002)
const NAME: str = "x"
func main() { NAME = "y" }
```

## compile-time

> It also fits where a `view String` is wanted; a `let` that holds it does not.

```kon
const TITLE: str = "Kon"
func size(text: view String): u64 { return text.byteLength }
func main() { print(size(TITLE)) }  //> 3
```

```kon compile_fail(K2-TYPE-002)
const TITLE: str = "Kon"
func size(text: view String): u64 { return text.byteLength }
func main() {
    let title = TITLE
    print(size(title))
}
```

## compile-time

> it is a `str`, never a `String`, and takes no `{name}`

```kon compile_fail(K2-TYPE-002)
const NAME: String = "x"
func main() { print(NAME) }
```

```kon compile_fail(K2-TYPE-002)
const NAME: str = "x {1}"
func main() { print(NAME) }
```

## start

> there is no `;`

```kon compile_fail(K2-SYN-001)
func main() { let a = 1; print(a) }
```

## start

> bodies always have braces

```kon compile_fail(K2-SYN-003)
func main() { if 1 < 2 print("a") }
```

## start

> `return` is always written

```kon compile_fail(K2-TYPE-002)
func three(): i64 { 3 }
func main() { print(three()) }
```

## start

> Nothing is converted by itself

```kon compile_fail(K2-TYPE-002)
func main() {
    let a: i32 = 1
    let b: i64 = a
    print(b)
}
```

## start

> Texts are not joined with `+`

```kon compile_fail(K2-TYPE-002)
func main() { print("a" + "b") }
```

## start

> There is no `..=`

```kon compile_fail(K2-SYN-003)
func main() { for i in 1..=3 { print(i) } }
```

## start

> no `++`, no `'c'`

```kon compile_fail(K2-SYN-003)
func main() {
    var i = 0
    i++
}
```

```kon compile_fail(K2-SYN-003)
func main() { let c = 'c' }
```

## start

> the other way costs memory and is written, `String(name)`

```kon
func bytes(s: view String): u64 { return s.byteLength }
func main() { print(bytes("abc")) }  //> 3
```

```kon compile_fail(K2-TYPE-002)
func bytes(s: view String): u64 { return s.byteLength }
func main() {
    let word = "abc"
    print(bytes(word))
}
```

## start

> A `String` lends itself where a `view str` is wanted

```kon
func letters(s: view str): u64 { return s.byteLength }
func main() {
    let name = String("Rin")
    print(letters(name))  //> 3
}
```

## start

> While something reads a list, nothing can change it.

```kon compile_fail(K2-BORROW-001)
func main() {
    var xs = list[1, 2]
    for x in xs { xs.add(x) }
}
```

## start

> never a block

```kon compile_fail(K2-SYN-003)
func f(): Option<i64> { return none }
func main() {
    let n = f() ?: { return }
    print(n)
}
```

## syntax

> after an operator, a comma or a `.`, and where the next line begins with `|>` or a `.`

```kon
func double(n: i64): i64 { return n * 2 }
func main() {
    let n = 3
        |> double
    let m = 1 +
        2
    let count = list[1, 2, 3].
        length
    let same = list[1, 2, 3]
        .length
    print("{n} {m} {count} {same}")  //> 6 3 3 3
}
```

## syntax

> `main` has no parameters and gives nothing or an `i32`

```kon compile_fail(K2-TYPE-002)
func main(words: List<String>) { }
```

```kon compile_fail(K2-TYPE-002)
func main(): i64 { return 3 }
```

## functions

> It sees nothing of what is around it

```kon compile_fail(K2-TYPE-002)
func main() {
    let k = 5
    var xs = list[1, 2, 3]
    parallelFor(edit xs, 2, (x) => { x += k })
}
```

## functions

> does not fit a `Func<...>`

```kon compile_fail(K2-TYPE-002)
func apply(f: Func<i64, i64>): i64 { return f(1) }
func main() {
    let k = 2
    let times = capture(k) func(x: i64): i64 { return x * k }
    print(apply(times))
}
```

## functions

> a struct without it has no `==`

```kon compile_fail(K2-TYPE-002)
struct Cell { x: i64 }
func main() {
    let a = Cell { x: 1 }
    let b = Cell { x: 1 }
    print(a == b)
}
```

## functions

> An interface in `where` is all a generic function knows of `T`

```kon compile_fail(K2-TYPE-002)
func same<T>(a: view T, b: view T): bool { return a == b }
func main() { print(same(1, 1)) }
```

## ownership

> a second name needs `take`, or a copy

```kon compile_fail(K2-OWN-002)
func main() {
    let xs = list[1]
    let ys = xs
    print(ys.length)
}
```

## ownership

> and a `List`, a `Map`, an `Option` or a `Result` with all it holds

```kon compile_fail(K2-TYPE-002)
struct Pet { age: i64 }
func main() {
    let pets = list[Pet { age: 1 }]
    let more = pets.clone()
    print(more.length)
}
```

## ownership

> From a `view` it can only be copied.

```kon compile_fail(K2-BORROW-003)
struct Pet { name: String }
func name(pet: view Pet): String { return take pet.name }
func main() { print(name(Pet { name: "Mo" })) }
```

## ownership

> with a `view` in a field it cannot live longer than what it looks at

```kon
struct Tag { name: view String }
func main() {
    let name = String("Mo")
    let tag = Tag { name: view name }
    print(tag.name)  //> Mo
}
```

```kon compile_fail(K2-BORROW-003)
struct Tag { name: view String }
func tag(): Tag {
    let name = String("Mo")
    return Tag { name: view name }
}
func main() { print(tag().name) }
```

## ownership

> what stands behind `edit tank` may still read `tank`: it is lent when the call begins

```kon
struct Tank { level: i64 }
func fill(tank: edit Tank, more: i64) { tank.level += more }
func spare(tank: view Tank): i64 { return 20 - tank.level }
func main() {
    var tank = Tank { level: 5 }
    fill(edit tank, tank.level * 2)
    print(tank.level)  //> 15
}
```

## ownership

> so `both(tank, grow(edit tank))` is refused

```kon compile_fail(K2-BORROW-001)
struct Tank { level: i64 }
func grow(tank: edit Tank): i64 {
    tank.level += 1
    return tank.level
}
func both(tank: view Tank, more: i64) { print(tank.level + more) }
func main() {
    var tank = Tank { level: 5 }
    both(tank, grow(edit tank))
}
```

## start

> A call says nothing more: `shop.sell(rope, 3)`.

```kon compile_fail(K2-SYN-003)
struct Shop {
    coins: i64
    func sell(edit self, price: i64) { self.coins += price }
}
func main() {
    var shop = Shop { coins: 1 }
    edit shop.sell(3)
}
```

## syntax

> A name made from written numbers takes the type of the place that first uses it

```kon
func main() {
    let xs = list[1, 2, 3]
    var sum = 0
    sum += xs.length
    let whole: u64 = sum
    print(whole)  //> 3
}
```

## syntax

> as in `let match = 3`

```kon
func take(view: i64): i64 { return view + 1 }
func main() {
    let match = 3
    print(take(match))  //> 4
}
```

## ownership

> A type that contains itself needs a list or a `Box`

```kon compile_fail(K2-TYPE-002)
struct Node { next: Option<Node> }
func main() { let node = Node { next: none } }
```

## errors

> `a ?: 0 + 1` is `a ?: (0 + 1)`

```kon
func main() {
    let a: Option<i64> = some(5)
    print("{a ?: 0 + 1} {(a ?: 0) + 1}")  //> 5 6
}
```

## errors

> A `Result` that nobody takes is refused

```kon compile_fail(K2-USE-002)
func told(): Result<i64, String> { return err("no") }
func main() { told() }
```

## errors

> A name does not hide it

```kon compile_fail(K2-USE-002)
func told(): Result<i64, String> { return err("no") }
func main() { let said = told() }
```

## std/crew

> A call without `await` runs nothing of the function

```kon compile_fail(K2-USE-003)
import future
async func one() { print(1) }
async func two() { one() }
func main() { }
```

## errors

> `if err(why) = save(file) { print(why) }`

```kon
func told(): Result<i64, String> { return err("no") }
func main() {
    if err(why) = told() { print(why) }  //> no
    let _ = told()
    print("on")  //> on
}
```

## errors

> `names.pop()` alone on a line is fine

```kon
func main() {
    var names = list["a", "b"]
    names.pop()
    print(names.length)  //> 1
}
```

## errors

> A whole number that no longer fits its type stops there as well; `@wraps` before a function says that its numbers are meant to wrap around.

```kon stops
func main() {
    var n = 9223372036854775807
    n += 1  //> 9223372036854775807 + 1 does not fit i64
}
```

```kon
@wraps
func next(n: i64): i64 { return n + 1 }
func main() { print(next(9223372036854775807)) }  //> -9223372036854775808
```

## lists

> An empty list needs its type

```kon compile_fail(K2-TYPE-001)
func main() {
    let xs = list[]
    print(xs.length)
}
```

## lists

> `remove` puts the last pair into the place of the one that goes.

```kon
import map

func main() {
    var ages = map.map<i64, i64>()
    for i in 1..4 { ages.insert(i, i * 10) }
    ages.remove(1)
    for i in 0..ages.count() { print(ages.keyAt(i)) }  //> 3 2
}
```

## lists

> A function for parts takes a `ViewSlice<i64>`

```kon
func count(xs: ViewSlice<i64>): u64 { return xs.length }
func main() {
    let xs = list[1, 2]
    print("{count(xs)} {count(xs.slice(1, 2))}")  //> 2 1
}
```

## text

> so `for c in name` is refused

```kon compile_fail(K2-TYPE-002)
func main() {
    let name = "ab"
    for c in name { print(c) }
}
```

## text

> nothing in it means anything: no `{name}`, no `\n`

```kon
func main() {
    let raw = """
        {name}\n
        """
    print(raw == "{{name}}\\n")  //> true
}
```

## text

> A `str` parameter takes only text of the program, never a part of a `String`.

```kon compile_fail(K2-BORROW-003)
func shout(word: str) { print("{word}!") }
func main() {
    let name = String("Anna")
    shout(name.sliceBytes(0, 2))
}
```

```kon
func shout(word: view str) { print("{word}!") }
func main() {
    let name = String("Anna")
    shout(name.sliceBytes(0, 2))  //> An!
    shout("Ben")                  //> Ben!
}
```

## ownership

> a text in quotes, a `str` (in a `let`, a field and a result too)

```kon
struct Tag { word: view str }
func short(name: view String): view str from name {
    if name.byteLength < 2 { return "none" }
    return name.sliceBytes(0, 2)
}
func main() {
    let name = String("Anna")
    let word: view str = "Ben"
    let tag = Tag { word: "Cy" }
    let found: Option<view str> = none
    let shown = found ?: "nobody"
    print("{short(name)} {word} {tag.word} {shown}")  //> An Ben Cy nobody
}
```

## threads

> does not print, read files or call C

```kon compile_fail(K2-IFACE-001)
func show(n: edit i64) { print(n) }
func main() {
    var xs = list[1, 2]
    parallelFor(edit xs, 2, show)
}
```

## testing

> `assert` takes one condition.

```kon compile_fail(K2-TYPE-002)
func main() { assert(true, "why") }
```

## c

> every call stands in `unsafe { }`

```kon compile_fail(K2-UNSAFE-001)
extern "C" func abs(n: i32): i32
func main() { print(abs(-3)) }
```

## debug

> shows names and values

```kon
func main() {
    let x = 3
    let y = "a"
    print("{x=} {y=}")  //> x=3 y=a
}
```

## messages

> The second line has the values: an index and the length

```kon stops
func price(prices: view List<i64>, at: u64): i64 { return prices[at] }
func main() {
    print(price(list[3, 5], 2))  //> `prices[at]`: index 2, length 2
}
```
