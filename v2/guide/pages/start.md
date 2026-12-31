# Kon on one page
> This page: what is different, three programs, how to build and test, and where to read on.

Kon is a compiled language, close in spirit to Rust and Go but smaller. Each value has one owner, which frees it. There is no garbage collector, no null and no exception. This guide is inside `kon.exe` and belongs to this version: every program in it was built and run by it.

## What is different from other languages

- A line ends a statement; there is no `;`, not even between two short ones: `{ i += 1; j += 1 }` goes on lines of its own. Conditions have no brackets, bodies always have braces: `if a > b { ... }`.
- `func add(a: i64, b: i64): i64 { return a + b }`. A type stands after its name, the result after a `:`, and `return` is always written.
- `let` gives a name for good, `var` a name whose value may change. There are no global variables, only constants: `const LIMIT: i64 = 5`, `const FILE: str = "todo.json"`.
- A plain number is an `i64` or an `f64`. **Lengths and indexes are `u64`.** Nothing is converted by itself: `n as u64`. There is no `1u8` or `0.5f32`: a number takes the type of its place.
- `"{name} is {age + 1}"` puts values into a text. A brace itself is written twice: `"{{"`. A call in there may only look, not change. Texts are not joined with `+`.
- A text in quotes is a `str` and lives as long as the program; text made while it runs is a `String`. A text in quotes fits both. A `String` lends itself where a `view str` is wanted; the other way costs memory and is written, `String(name)`.
- **Methods stand inside the braces of their type,** behind the fields, and begin with `view self`, `edit self` or `take self`. There is no `impl`. A call says nothing more: `shop.sell(rope, 3)`.
- `match` covers every case: `match n { 0 => "none", 1..10 => "some", _ => "many" }`. An arm with more to do has braces.
- On one line, commas stand between fields and cases: `enum Side { Left, Right }`. On lines of their own they need none.
- `1..5` leaves the 5 out, everywhere. There is no `..=`.
- There is no `a ? b : c`, no `++`, no `'c'`, no class and no inheritance. `if` is a value: `let word = if n == 1 { "day" } else { "days" }`.

## Three words: `view`, `edit`, `take`

A function says what it does with a value, and a call that changes it or gives it away says so too.

```kon
struct Shop {
    items: List<String>
    coins: i64

    func rich(view self): bool { return self.coins > 12 }
    func sell(edit self, name: String, price: i64) {
        self.items.add(take name)
        self.coins += price
    }
}

func worth(shop: view Shop): i64 { return shop.coins }          // reads it
func earn(shop: edit Shop, coins: i64) { shop.coins += coins }  // changes it
func close(shop: Shop) { print("{shop.items.length} left") }    // keeps it: the caller's is gone

func main() {
    var shop = Shop { items: list["bow", "axe"], coins: 10 }
    print(worth(shop))  //> 10
    earn(edit shop, 5)
    print(shop.coins)   //> 15
    shop.sell("rope", 3)
    print(shop.rich())  //> true
    close(take shop)    //> 3 left
}
```

Numbers, bools and enums whose cases hold nothing are copied, and small structs marked so: `struct Point derive(Copy) { x: i64, y: i64 }`. Everything else moves with `take`. A `String` and a list of numbers have `.clone()`; for your own struct write the function that copies it. While something reads a list, nothing can change it. More: `kon guide ownership`.

## A program: files, a map, errors as values

`Option<T>` is `some(value)` or `none`, `Result<T, E>` is `ok(value)` or `err(why)`. `a ?: b` is the value of an `Option`, or `b` when nothing is there; `b` may also be `return ...` or `continue`, never a block. With more to do, write `let some(x) = a else { ... }`.

```notes.txt
tea bread tea
milk bread tea
```

```kon args: notes.txt
import map
import text

struct Word {
    name: String
    count: i64
}

func counted(file: view String): Result<List<Word>, String> {
    let all = text.readFileAt(file) ?: return err("cannot read {file}")
    var places = map.map<String, u64>()
    var words: List<Word> = list[]
    for name in all.replace("\n", " ").split(" ") {
        if name.byteLength == 0 { continue }
        if some(at) = places.get(name) {
            words[at].count += 1
            continue
        }
        places.insert(name.clone(), words.length)
        words.add(Word { name: name.clone(), count: 1 })
    }
    return ok(take words)
}

func main(): i32 {
    let file = text.argument(1) ?: return 2
    let ok(words) = counted(file) else err(why) {
        print(why)
        return 1
    }
    for word in words {
        if word.count > 1 { print("{word.name}: {word.count}") }  //> tea: 3 / bread: 2
    }
    return 0
}
```

Inside a function that gives a `Result`, `let all = try read(file)` hands an error on to the caller. An index past the end, a division by zero or an `unwrap()` of nothing stops the program and says where.

## A page in the browser, or a game

Both have the same three functions. This one is built with `kon build --target wasm32 --web ball.kon -o site`; a game begins with `kon new NAME --game2d` and `kon play`.

```kon web
import web

pub struct Ball {
    x: f64
    speed: f64
}
pub func init(): Ball {
    web.canvas(320, 180)
    return Ball { x: 20.0, speed: 90.0 }
}
pub func step(ball: edit Ball, dt: f64) {
    ball.x += ball.speed * dt
    if ball.x < 10.0 || ball.x > 310.0 { ball.speed = -ball.speed }
}
pub func render(ball: view Ball) {
    web.clear(web.rgba(20, 24, 40, 255))
    web.circle(ball.x as f32, 90.0, 10.0, web.rgba(255, 200, 80, 255))
}
```

## Build, test, read a message

```sh
kon new shop              # a project: kon.toml, src/main.kon, tests
kon run                   # in a project; or kon run FILE.kon -- WORDS FOR THE PROGRAM
kon check FILE.kon        # only looks for mistakes; says nothing when there is none
kon test                  # runs every *_test.kon; one passes when its main gives 0
kon build --kon-opt       # an optimized .exe that needs nothing beside it
```

A message has a code, what is wrong, the place, and often a `hint:` with what to write instead. `kon explain K2-OWN-002` shows a wrong and a right program for its code. Mend the first message, then build again.

## Read on

`kon guide TOPIC` prints a page, `kon guide std/NAME` a module of the library with all its functions, `kon guide --search WORDS` the places that speak of something. Before writing a helper, look whether `kon guide std` has it.

{{topics}}
