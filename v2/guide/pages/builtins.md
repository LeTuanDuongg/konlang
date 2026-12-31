# What is there without an import
> `print`, `assert`, and the functions of `List`, `String`, `Option`, `Result`, slices and `Box`.

| `List<T>` | |
|---|---|
| `xs.length`, `xs.capacity` | how many (a `u64`), and how many fit before it grows |
| `xs[i]`, `xs[i] = value` | one element; outside the list the program stops |
| `xs.add(value)`, `xs.addAll(more)` | at the end; numbers and other values that are copied from a list that stays, all others by `take more` |
| `xs.insert(i, value)`, `xs.remove(i)` | in the middle; `remove` gives the element to you |
| `xs.pop()` | the last one as an `Option` |
| `xs.slice(from, to)` | a part, without a copy |
| `xs.clone()` | a second list with a copy of each; a struct in it needs `derive(Clone)` |
| `xs.clear()`, `xs.reserve(count)` | empty it; make room before |
| `xs.truncate(length)` | keep the first `length`, drop the rest; a length beyond the end changes nothing |
| `List<i64>.filled(count, value)` | many of the same |
| `xs.sort()`, `xs.sortBy((a, b) => a.hp > b.hp)` | in order where it stands: the smallest first, or what you say comes first |
| `xs.reverse()`, `xs.swap(i, j)` | turned round; two change places |
| `list[1, ..old, if more { 9 }]` | written out, with another list and a condition in it |

| `String` | |
|---|---|
| `s.byteLength`, `s.byte(i)` | its length in bytes, one of them as a `u8` |
| `s.append(other)` | grows |
| `s.sliceBytes(from, to)` | a part as a `view str`, without a copy |
| `s.clone()`, `s.clear()` | |
| `String("text")`, `String(name)` | from a `str` |
| `String.fromBytes(take bytes)` | an `Option`: `none` when they are not UTF-8 |
| `s.contains("a")`, `s.startsWith("a")`, `s.endsWith("a")`, `s.find("a")` | look for a text; `find` gives an `Option` of its place |
| `s.split(",")`, `s.lines()`, `parts.join(", ")`, `s.trim()`, `s.replace("a", "b")` | take apart, put together, change into a new one |
| `s.toUpperAscii()`, `s.toLowerAscii()`, `s.substring(from, to)` | a new text; a part as an `Option<String>` |
| `s.parseInt()`, `s.parseUint()`, `s.parseFloat()` | an `Option` of the number |

These stand behind a `str` and `"..."` too. Everything else for texts is in `std/text.kon`.

| Numbers | |
|---|---|
| `a.min(b)`, `a.max(b)`, `x.clamp(0, 9)` | the smaller, the larger, held between two; every number in it has the same type |
| `x.abs()` | how far it is from 0 |
| `x.sqrt()`, `x.floor()`, `x.ceil()`, `x.round()` | of an `f64` or an `f32`, and gives one again: `x.round() as i64` |
| `x.pow(2.0)`, `x.exp()`, `x.ln()`, `n.pow(3)` | powers and logarithms, right to the last digit; a whole number to a whole power |
| `a.sin()`, `a.cos()`, `a.tan()`, `a.atan()`, `y.atan2(x)` | angles in radians, right to the last digit for any angle |

| `Option`, `Result` | |
|---|---|
| `some(v)`, `none`, `ok(v)`, `err(why)` | make one |
| `o ?: other`, `o?.field` | only for an `Option`: the value or another; go on only if there is one |
| `isSome()`, `isNone()`, `isOk()`, `isErr()` | ask |
| `unwrap()`, `unwrapError()` | take it out, or stop the program |

| Others | |
|---|---|
| `print(value)` | one value and a line end; several go into a text: `print("{a} {b}")`. What holds others is shown whole: `[1, 2]`, `some(1)`, `none`, `(1, "a")`, `ok(2)`, `err("why")`, and a map as `["An": 3]` |
| `assert(condition)` | stops when it does not hold, and shows the values |
| `todo("why")` | stands for what is not written yet, and stops the program with that text |
| `panic("no level {name}")` | stops the program with that text, in every build; for what a right program never comes to |
| `Box(value)`, `unbox(take b)` | a value in a place of its own, as for a type that contains itself; `b.name` and `b.more()` reach what is in it, and `*b` is all of it: `*b = 5`, `f(*b)` |
| `parallelFor(edit xs, threads, function)` | `kon guide threads` |
| `sizeOf<T>()` | bytes of a value |
| `x as f64` | another number type; a fraction is cut off, a number too large wraps |
| `AtomicU64(0)`, `Mutex(value)`, `RwLock(value)` | what several threads share |

```kon
var xs = list[5, 6]
xs.addAll(list[7, 8])
xs.insert(0, 4)
let six = xs.remove(2)
xs[0] = 1
let more = true
let made = list[0, ..xs, if more { 9 }]
var out = String("")
for x in made { out.append("{x} ") }
print("{out}{six} {xs.length} {xs.capacity >= 4}")     //> 0 1 5 7 8 9 6 4 true
let part = made.slice(1, 3)
print("{part.length} {part[1]}")                       //> 2 5
xs.truncate(2)
print(xs.length)                                       //> 2
xs.reserve(10)
xs.clear()
print(xs.pop().isNone())                               //> true

var s = String("tea")
s.append(" for two")
print("{s.byte(0)} {s.sliceBytes(4, 7)} {s.clone().byteLength}")  //> 116 for 11
print(String.fromBytes(list[104, 105]) ?: "")          //> hi
s.clear()
var boxed = Box(5)
*boxed += 1
print(unbox(take boxed))                               //> 6
print("{sizeOf<i32>()} {2.9 as i64} {300 as u8}")      //> 4 2 44
```
