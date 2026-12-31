# Give each kind of number its own table: `std/index`

A program with teams, days and rooms often keeps each in a list and reads the lists with plain numbers. Nothing then
stops a day from being used to read the teams. `std/index` gives each set a name and a size, and the compiler keeps the
numbers of different sets apart. The idea is from the language Dex; there is no new syntax.

The program below is [examples/index.kon](examples/index.kon).

```kon
struct Team {}                              // the name of a set: an empty struct
type TeamAt = ix.Index<Team, 3>             // a number from 0 to 2 that is a team

var points = ix.table<Team, 3, i64>(0)      // one i64 for each team
let home: TeamAt = ix.at(1)
points[home] += 3
for team in move ix.every<Team, 3>() { points[team] += 1 }
```

`points[4]` and `points[friday]` do not compile, even when there are as many days as teams.

## Making an index

| Call | Result |
| --- | --- |
| `ix.index<Team, 3>(n)` | `some(index)`, or `none` when `n` is 3 or more. Use it for numbers from outside. |
| `ix.at<Team, 3>(n)`, or `ix.at(n)` where the type is known | The index. A number outside the set stops the program. |
| `ix.every<Team, 3>()` | All of them in order, for `for team in move ...` |
| `team.next()` | The one after it, `none` after the last |
| `team.number()` | The number, as `u64` |

There is no other way to make one, so an index that exists is inside its set. It is one `u64` and is copied freely.

## Making a table

| Call | Result |
| --- | --- |
| `ix.table<Team, 3, i64>(0)` | The same value everywhere |
| `ix.tabulate<Team, 3, String>(nameOf)` | `nameOf(team)` for each team |
| `ix.fromList<Team, 3, i64>(list)` | The list as a table, or `none` when it does not have exactly 3 values |

`table[i]` is a place: read it, write it, or edit it where it is (`names[home].append("!")`). `values()` gives the
values as a list to view, so the functions of [`std/array`](ARRAYS.md) work on it.

## Two dimensions

`ix.pair(team, day)` is an index into the set `Both<Team, Day>`, whose size is the product. All days of one team are
side by side. Swapping the two does not compile. `ix.first<Team, 3, Day, 7>(p)` and `ix.second<Team, 3, Day, 7>(p)`
give the halves back; their sets have to be named, because 21 alone does not say 3 times 7.

A function can work for sets of any size: `func total<const N: u64>(t: view ix.Table<Team, N, i64>): i64`.

## When to use something else

- One set, and mixing is not a danger: a range type, `distinct type Slot = u64 in 0..16`
  ([spec 26.38](../KON_V2_SPEC.md)).
- Things that come and go while the program runs: `Pool<T>` and `Ref<T>` in `std/refs`.
- A key that is text or any number: `Map`.
