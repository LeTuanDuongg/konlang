# std/map
> A map from keys to values, and a set.

Keys are numbers, `String`, or a struct with `derive(Equal, Hash)`. `insert` gives back the old value, `get` lends the value.

```kon
import "std/map.kon" as map

struct Hero {
    level: i64
}

func main() {
    var heroes = map.map<String, Hero>()
    heroes.insert("Anna", Hero { level: 3 })
    if some(hero) = heroes.get("Anna") { print(hero.level) }  //> 3
    // To change a value: take it out, change it, put it back.
    if some(old) = heroes.remove("Anna") { heroes.insert("Anna", Hero { level: old.level + 1 }) }
    if some(hero) = heroes.get("Anna") { print(hero.level) }  //> 4
    print(heroes.count())                                     //> 1
}
```

A set has `add`, which tells whether the value is new, `contains`, `remove`, `count()` and `at(i)`.

To walk a map, count its pairs. They stand in the order in which their keys came; `remove` puts the last one into the place of the one that goes.

```kon
import "std/map.kon" as map

func main() {
    var ages = map.map<String, i64>()
    ages.insert("Anna", 31)
    ages.insert("Bo", 7)
    for i in 0..ages.count() { print("{ages.keyAt(i)} {ages.valueAt(i)}") }  //> Anna 31 Bo 7
}
```

When you change the values often, keep them in a `List` and only their places in the map:

```kon
import "std/map.kon" as map

struct Count {
    name: String
    seen: i64
}

func main() {
    var places = map.map<String, u64>()
    var counts: List<Count> = list[]
    for name in list["tea", "milk", "tea"] {
        let key = String(name)
        if some(at) = places.get(key) {
            counts[at].seen += 1
        } else {
            places.insert(key.clone(), counts.length)
            counts.add(Count { name: take key, seen: 1 })
        }
    }
    for count in counts { print("{count.name} {count.seen}") }  //> tea 2 milk 1
}
```
