# Lists, maps, and walking them
> `List`, slices, sorting, `Map` and `Set`, summing and filtering, fixed arrays.

```kon
var ages = list[41, 30, 25]
ages.add(60)
ages.insert(1, 33)
print("{ages.length} {ages[0]} {ages[ages.length - 1]}")  //> 5 41 60
let gone = ages.remove(0)
let last = ages.pop()
print("{gone} {last ?: 0} {ages.length}")  //> 41 60 3
for age in ages.slice(1, 3) { print(age) }       //> 30 25
for age in ages { if age in 28..32 { print(age) } }  //> 30
var empty: List<String> = list[]
let zeros = List<i64>.filled(4, 0)
print(empty.length + zeros.length)         //> 4
```

An empty list needs its type, `List<String>`. The places are `u64`, and `length` too: write `for i in 0..xs.length`, and `xs.length as i64` before you subtract something that may be larger. `add` gives a value away, so a named `String` needs `take` or `.clone()`.

## Sort

`gradeBy` gives the places of the elements in order, so the elements need not move. `grade` and `gradeDown` need no rule, but take whole numbers and texts, not `f64`: for those it is `gradeBy(xs, (a, b) => a < b)`.

```kon
import array

struct Score derive(Copy) {
    player: str
    points: i64
}

func main() {
    var numbers = list[3, 1, 2]
    numbers.sort()
    print("{numbers[0]} {numbers[2]}")  //> 1 3
    let scores = list[Score { player: "Anna", points: 7 }, Score { player: "Ben", points: 9 }]
    for i in array.gradeBy(scores, (a, b) => a.points > b.points) { print(scores[i].player) }  //> Ben Anna
}
```

`gradeBy` wants elements that are copied by themselves (`derive(Copy)`). When yours own a `String`, sort a list of their keys, or go through the places yourself:

```kon
import array

struct Player {
    name: String
    points: i64
}

func main() {
    var players = list[Player { name: "Chi", points: 7 }, Player { name: "Anna", points: 9 }]
    var points: List<i64> = list[]
    for player in players { points.add(player.points) }
    for i in array.gradeDown(points) { print(players[i].name) }  //> Anna Chi
    // Where it is, by what you say comes first. `names.sort()` is enough for numbers and texts.
    players.sortBy((a, b) => a.name < b.name)
    for player in players { print(player.name) }                 //> Anna Chi
}
```

## A map from keys to values, and a set

```kon
import map

func main() {
    var stock = map.map<String, i64>()
    stock.insert("bow", 4)
    stock.insert("axe", 2)
    stock.insert("bow", (stock.get("bow") ?: 0) + 1)  // the brackets are needed
    print("{stock.get("bow") ?: 0} {stock.count()}")  //> 5 2
    if stock.contains("axe") { stock.remove("axe") }
    print(stock.contains("axe"))                      //> false

    var seen = map.set<i64>()
    let isNew = seen.add(7)
    let again = seen.add(7)
    print("{isNew} {again}")                          //> true false

    var walls = map.map<(i64, i64), str>()             // a place on a grid as the key
    walls.insert((3, 4), "stone")
    print(walls.get((3, 4)) ?: "air")                  //> stone

    print("{stock} {seen}")                            //> ["bow": 5] [7]
    let kept = stock.clone()                           // a second map, with a copy of each pair
    stock.insert("rope", 1)
    print("{kept == stock}")                           //> false
    stock.remove("rope")

    // Each pair has a number; they stand in the order in which their keys came.
    for i in 0..stock.count() { print("{stock.keyAt(i)}: {stock.valueAt(i)}") }  //> bow: 5
    for i in 0..seen.count() { print(seen.at(i)) }                               //> 7
}
```

`remove` puts the last pair into the place of the one that goes. When the order has to stay, or you change the values often, keep them in a list and let the map say where each one is, as in `kon guide`: `places.insert(name.clone(), words.length)`.

## Sum, filter, transform

Write the loop: it is what a chain of calls would become, and as fast.

```kon
let prices = list[12, 40, 7, 25]
var sum = 0
var cheap: List<i64> = list[]
for price in prices {
    sum += price
    if price < 30 { cheap.add(price * 2) }
}
print("{sum} {cheap.length} {cheap[0]}")  //> 84 3 24
```

`std/array.kon` works on whole lists (`scan`, `combine`, `unique`, `foldGroups`), `std/iter.kon` joins steps that make no list on the way.

## Fixed arrays

`[i64; 3]` has its size in its type and needs no memory of its own: `let corner: [f64; 3] = [1.0, 2.0, 3.0]`, `[0; 256]` for 256 zeros. A function takes one as `view [f64; 3]`.

A function for parts takes a `ViewSlice<i64>`, or an `EditSlice<i64>` when it writes. Lists and arrays both give one, without a copy:

```kon
func fill(out: edit EditSlice<u8>, by: u8) { for i in 0..out.length { out[i] = by } }
func main() {
    var line: [u8; 6] = [46; 6]
    var middle = line.editSlice(1, 3)
    fill(edit middle, 35)
    print("{line[0]} {line[1]} {line[2]} {line[3]}")  //> 46 35 35 46
}
```

A whole list may be given where a `ViewSlice` is asked for: `sum(prices)`. What fits which parameter is in `kon guide ownership`.
