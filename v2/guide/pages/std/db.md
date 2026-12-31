# std/db
> Tables of structs in a file, with indexes and sums, that lose nothing in a power cut.

Each table holds rows of one struct; the function you give says which part of a row is its key. What is done counts from `commit` on.

```kon
import "std/db.kon" as db
import "std/disk.kon" as disk

struct Hero {
    id: u64
    name: String
    team: u32
    hp: i64
}

func main() {
    // `db.open("heroes.kdb")` for a file; this one lives in memory.
    var shelf = (db.on(Box(disk.memory()) as dyn disk.Disk)).unwrap()
    let heroes = (shelf.table<Hero, u64>("heroes", one => one.id)).unwrap()
    let byTeam = (heroes.index(edit shelf, "by team", one => one.team)).unwrap()
    let hpOf = (heroes.counted(edit shelf, "hp of a team", one => one.team, one => one.hp)).unwrap()
    heroes.put(edit shelf, Hero { id: 1, name: String("Anna"), team: 7, hp: 40 })
    heroes.put(edit shelf, Hero { id: 2, name: String("Chi"), team: 7, hp: 25 })
    if err(why) = shelf.commit() { print("not kept: {why}") }
    if some(hero) = heroes.get(edit shelf, 2) { print(hero.name) }         //> Chi
    for hero in byTeam.at(edit shelf, 7) { print(hero.name) }              //> Anna Chi
    print(hpOf.at(edit shelf, 7).sum)                                      //> 65
}
```

| | |
|---|---|
| `heroes.put`, `get`, `remove` | one row, by its key; `put` takes the place of the row with the same key |
| `heroes.all`, `between(low, high)`, `first(n)`, `last(n)` | rows in the order of their keys; an index has `at`, `between`, `first`, `last` |
| `heroes.walk()` and `next` | one row at a time, for more than fits in memory |
| `shelf.undo()` | forgets all since the last `commit` |
| `shelf.changed<Old, New, u64>("heroes", old => New { ... }, h => h.id)` | brings the rows of an older program up to a new struct; before `table` |

The file is of one program at a time, and `table` refuses rows of another struct. An index is known by its name and type: when the function behind it means something else, give it a new name. Keys may be 1,000 bytes long.
