# The syntax by example
> How every common part of the language is written, one short example each.

A line ends a statement. It goes on in the next line inside brackets, after an operator, a comma or a `.`, and where the next line begins with `|>` or a `.`. `//` starts a comment, `/* */` holds one, `///` above a declaration is its documentation.

## Values and numbers

```kon
const LIMIT: i64 = 100
let name = "Anna"
var points = 40
points += 2
let small: u8 = 200
let ratio: f32 = 1.5
let hex = 0xff
let big = 1_000_000
print("{name} {points} {LIMIT} {small} {ratio} {hex} {big}")  //> Anna 42 100 200 1.5 255 1000000
print("{ratio as i64} {7 / 2} {7 % 3} {7.0 / 2.0}")           //> 1 3 1 3.5
```

Whole numbers: `i8 i16 i32 i64 u8 u16 u32 u64`. With a fraction: `f32 f64`. Also `bool`, `str`, `String`. Operators: `+ - * / %`, `== != < <= > >=`, `&& || !`, `& | ^ ~ << >>`.

A name made from written numbers takes the type of the place that first uses it: after `var sum = 0`, the line `sum += xs.length` makes `sum` a `u64`. With no such place it is an `i64` or an `f64`.

These words cannot be names: `Self as async await break const continue defer else enum extern false fn for func if impl implements import in interface let none pub return self struct true try unsafe var while`. A name may end in `_`: `for_`. These may, for a variable, a parameter or a function, where nobody can take them for the word: `capture edit err export match move ok some take type view when where`, as in `let match = 3`.

## Choices

```kon
let points = 72
if points >= 90 {
    print("great")
} else if points >= 50 {
    print("passed")   //> passed
} else {
    print("again")
}
let sign = if points > 80 { "+" } else { "-" }
if 50 <= points < 100 { print(sign) }  //> -
if points in 0..100 { print("in") }    //> in
```

```kon
func grade(points: i64): str {
    return match points {
        ..0 => "no such points"
        0..50 => "again"
        50 | 51 => "just"
        n when n % 2 == 1 => "odd"
        _ => "good"
    }
}
func main() {
    print(grade(51))  //> just
    print(grade(72))  //> good
    match "tea" {
        "tea" | "coffee" => { print("hot") }  //> hot
        _ => { }
    }
}
```

## Loops

```kon
for i in 0..3 { print(i) }          //> 0 1 2
let names = list["Anna", "Ben"]
for name in names { print(name) }   //> Anna Ben
for i, name in names { print("{i} {name}") }  //> 0 Anna 1 Ben
var steps = list[10, 20]
for edit step in steps { step += 1 }
print(steps[1])                     //> 21
var left = 3
while left > 0 { left -= 1 }
while some(step) = steps.pop() { print(step) }  //> 21 11
rows: for y in 0..3 {
    for x in 0..3 {
        if x == y { continue rows }
        if y == 2 { break rows }
        print("{x}{y}")             //> 01
    }
}
for i in 0..3 { print(2 - i) }      //> 2 1 0
```

## Functions

```kon
func spawn(name: str, health: i64 = 100, speed: f64 = 1.0) {
    print("{name} {health} {speed}")
}
func divide(a: i64, b: i64): (i64, i64) { return (a / b, a % b) }
func apply(f: Func<i64, i64>, x: i64): i64 { return f(x) }

func main() {
    spawn("zombie", speed: 0.5)     //> zombie 100 0.5
    let (whole, rest) = divide(17, 5)
    print("{whole} {rest}")         //> 3 2
    print(apply(x => x * 2, 5))     //> 10
    let bonus = 5
    let add = capture(bonus) func(x: i64): i64 { return x + bonus }
    print(add(10))                  //> 15
}
```

`main` has no parameters and gives nothing or an `i32`, the exit code. Any function reads like a method: `f(a, b)` is also `a.f(b)`.

## Types

```kon
struct Player {
    name: String
    health: i64
    lives: i64 = 3                  // a starting value: a literal may leave it out

    func alive(view self): bool { return self.health > 0 }
    func hit(edit self, by: i64) { self.health -= by }
    func named(name: str): Player { return Player { name: String(name), health: 100 } }
}
enum Shape {
    Circle(f64)
    Box(f64, f64)
    Empty
}
func area(shape: view Shape): f64 {
    return match shape {
        Shape.Circle(r) => 3.14 * r * r
        Shape.Box(w, h) => w * h
        Shape.Empty => 0.0
    }
}
interface Named {
    func name(view self): String
}
struct Cat implements Named {
    func name(view self): String { return "Miu" }
}
func greet<T>(who: view T) where T: Named { print("Hello, {who.name()}") }

func main() {
    var anna = Player.named("Anna")
    anna.hit(30)
    print("{anna.name} {anna.health} {anna.alive()}")  //> Anna 70 true
    print(area(Shape.Box(3.0, 4.0)))                   //> 12
    greet(Cat {})                                      //> Hello, Miu
    let twin = Player { health: 5, ..anna.copied() }
    print(twin.name)                                   //> Anna
}
# func copied(p: view Player): Player { return Player { name: p.name.clone(), health: p.health } }
```

## Nothing, and errors

```kon
func half(n: i64): Option<i64> {
    if n % 2 != 0 { return none }
    return some(n / 2)
}
func small(n: i64): Result<i64, String> {
    if n > 100 { return err("{n} is too big") }
    return ok(n)
}
func sum(a: i64, b: i64): Result<i64, String> { return ok(try small(a) + try small(b)) }

func main() {
    print(half(7) ?: 0)                    //> 0
    if some(h) = half(10) { print(h) }     //> 5
    if 1 > 2 { print("no") }
    else if some(h) = half(8) { print(h) }  //> 4
    match sum(40, 200) {
        ok(n) => { print(n) }
        err(why) => { print(why) }         //> 200 is too big
    }
    let some(n) = half(4) else { return }
    defer { print("last") }
    print(n)                               //> 2 last
}
```

## Files of a program

```shapes.kon
pub struct Point {
    pub x: f64
    pub y: f64
}
pub func far(p: view Point): f64 { return p.x * p.x + p.y * p.y }
```

```kon
import shapes
import random

func main() {
    print(shapes.far(shapes.Point { x: 3.0, y: 4.0 }))  //> 25
    var dice = random.random(7)
    print(dice.below(6) < 6)                            //> true
}
```

Only functions and types that are `pub` can be used from another file. A path that begins with `std/` is in the library.
