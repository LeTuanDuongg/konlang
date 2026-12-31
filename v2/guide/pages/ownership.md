# Ownership: read, change, hand over
> Who owns a value, what `view`, `edit` and `take` mean, and what to write when the compiler refuses.

Every value has one owner: a name, a field or a list. When the owner ends, the value is freed. So there is nothing to free by hand and nothing that collects garbage. Everything else borrows.

| Written | In a parameter it means | In the call |
|---|---|---|
| `view T` | reads it | nothing: `count(names)` |
| `edit T` | may change it, and nobody else touches it meanwhile | `extend(edit names)` |
| `T` | keeps it | `keep(take names)`, or a value just made: `keep(list[1])` |

```kon
func count(names: view List<String>): u64 { return names.length }
func extend(names: edit List<String>) { names.add("Chi") }
func keep(names: List<String>) { print(names.length) }

func main() {
    var names: List<String> = list["Anna", "Ben"]
    print(count(names))    //> 2
    extend(edit names)
    print(count(names))    //> 3
    keep(take names)       //> 3
}
```

A method says it with its first parameter: `view self` reads, `edit self` changes, `take self` uses up. Its call says nothing more: `names.add("Chi")`.

## What is copied and what moves

Numbers, bools, `str`, enums whose cases hold nothing, and types marked `derive(Copy)` are copied. `String`, `List`, `Map`, `Box` and every other struct have an owner, so a second name needs `take`, or a copy.

**A copy is asked for**: `.clone()` copies a `String`, and a `List`, a `Map`, an `Option` or a `Result` with all it holds. A struct or an enum of yours has it after `derive(Clone)`.

```kon compile_fail(K2-OWN-002)
let items = list[1, 2, 3]
let other = items
```

```kon compile_fail(K2-OWN-001)
let items = list[1, 2, 3]
let other = take items
print(items.length)
```

```kon
struct Point derive(Copy) {
    x: f64
    y: f64
}
struct Team derive(Clone) {
    name: String
    players: List<String>
}

func main() {
    let a = Point { x: 1.0, y: 2.0 }
    let b = a
    print(a.x + b.y)                    //> 3
    let items = list[1, 2, 3]
    let other = items.clone()
    print(items.length + other.length)  //> 6
    let red = Team { name: "red", players: list["Anna"] }
    let blue = Team { name: "blue", ..red.clone() }
    print("{red.players[0]} {blue.players[0]}")  //> Anna Anna
}
```

A field leaves its struct with `take`: `return take team.name` when the function owns `team`. From a `view` it can only be copied.

## Not while somebody reads it

```kon compile_fail(K2-BORROW-001)
var ages = list[30, 41]
for age in ages { ages.add(age) }
```

Collect first, change afterwards, or go by number:

```kon
var ages = list[30, 41]
var more: List<i64> = list[]
for age in ages { more.add(age + 1) }
ages.addAll(take more)
print(ages.length)  //> 4
```

An element is changed in place, by its number or in a loop with `edit`:

```kon
struct Monster {
    name: String
    health: i64
}
func hurt(m: edit Monster, by: i64) { m.health -= by }

func main() {
    var all = list[Monster { name: "slime", health: 5 }, Monster { name: "bat", health: 3 }]
    all[0].health -= 1
    hurt(edit all[1], 3)
    for edit m in all { m.health += 10 }
    print("{all[0].health} {all[1].health}")  //> 14 10
    var i: u64 = 0
    while i < all.length {
        if all[i].name == "bat" { all.remove(i) } else { i += 1 }
    }
    print(all.length)                         //> 1
    let last = all.pop()
    print(all.length)                         //> 0
}
```

What is in an enum or an `Option` is changed where it is with `edit` twice: before the value, and before each name that changes.

```kon
enum Shape { Circle(i64), Label(String) }
func grow(shape: edit Shape) {
    match edit shape {
        Circle(edit radius) => { radius *= 2 }
        Label(edit words) => { words.append("!") }
    }
}

func main() {
    var shape = Shape.Circle(4)
    grow(edit shape)
    if Circle(radius) = shape { print(radius) }   //> 8
    var name = some(String("Mo"))
    if some(edit word) = edit name { word.append("ni") }
    print(name)                                    //> some("Moni")
}
```

## Giving a borrow back

`from` says whose value it is. Nobody can keep it longer than its owner lives.

```kon
struct Shop { items: List<String> }
func first(shop: view Shop): view String from shop { return view shop.items[0] }

func main() {
    let shop = Shop { items: list["bow"] }
    print(first(shop))  //> bow
}
```

What a `for` or a `match` takes out of a lent value can be given back the same way: `for item in shop.items { if item == name { return some(item) } }` in a function with `: Option<view String> from shop`. What a `let` holds is a copy and stays.

Let a struct hold values, not borrows: with a `view` in a field it cannot live longer than what it looks at. When two things need to know of each other, keep them in a list and store their number, or use `std/refs.kon`, whose `Ref` notices when its object is gone. A type that contains itself needs a list or a `Box`: `next: Option<Box<Node>>`.

```kon
struct Node {
    value: i64
    next: Option<Box<Node>>
}
func sum(first: view Node): i64 {
    var total: i64 = 0
    var at = view first
    while true {
        total += at.value
        let some(next) = at.next else { return total }
        at = view *next  // what is in the box
    }
    return total
}
func main() {
    let two = Node { value: 2, next: none }
    print(sum(Node { value: 1, next: some(Box(take two)) }))  //> 3
}
```

Arguments are worked out in order, and what stands behind `edit tank` may still read `tank`: it is lent when the call begins. What is only looked at is lent at once, so `both(tank, grow(edit tank))` is refused: do the change on the line before.

```kon
struct Tank {
    level: i64
}
func fill(tank: edit Tank, more: i64) { tank.level += more }
func drain(tank: edit Tank): i64 {
    tank.level -= 1
    return 3
}

func main() {
    var tank = Tank { level: 5 }
    fill(edit tank, tank.level / 2)
    print(tank.level)              //> 7
    let more = drain(edit tank)    // not inside the call: fill(edit tank, drain(edit tank))
    fill(edit tank, more)
    print(tank.level)              //> 9
}
```

## What fits which parameter

| Parameter | You can give it |
|---|---|
| `view String` | a `String`, a text in quotes; a `str` in a variable as `String(name)` |
| `view str` | a text in quotes, a `str` (in a `let`, a field and a result too); a `String`, which lends its text |
| `str` | a text in quotes, a `str`; nothing of a `String` |
| `view List<T>` | a whole `List<T>`, nothing else |
| `ViewSlice<T>` | a whole `List<T>` or array, `[1, 2, 3]` too, or a part of one: `xs.slice(1, 3)` |
| `EditSlice<T>` | `edit xs` for all of a list or array, or a part of one: `xs.editSlice(1, 3)` |
| `view T` | a variable, a field, or a value made on the spot such as `Cell { x: 1 }`, a `const` or `Dir.Up` |
| `edit T` | a `var`, or a part of one, always with the word `edit` |
| `T` | a value that is copied, or `take name`, or a value made on the spot |

Small things that are copied (numbers, enums, a struct with `derive(Copy)`) are best taken plainly, as `T`: then everything fits.

## When it is refused

| Message | Write |
|---|---|
| `K2-OWN-002` a named value needs `take` | `take name` to give it away, `name.clone()` to keep it, or make the parameter a `view` |
| `K2-OWN-001` used after it moved | the new name, or `.clone()` at the first use |
| `K2-BORROW-001` changed while it is read | collect first, or end the reading before; inside a call, a `let` on the line before |
| `K2-CALL-001` no addressable place | a `let` before the call, or take the value plainly instead of as a `view` |
| `K2-BORROW-002` given another value, and not a `var` | `var`, or `edit` for a parameter |
