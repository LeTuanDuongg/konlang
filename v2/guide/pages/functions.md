# Functions as values, methods, interfaces, generics
> Short functions, `capture`, methods, interfaces with `where` and `dyn`, `derive`, operators.

## A function as a value

Its type is `Func<A, B>`: what it takes, last what it gives.

```kon
func apply(xs: view List<i64>, f: Func<i64, i64>): List<i64> {
    var out: List<i64> = list[]
    for x in xs { out.add(f(x)) }
    return out
}
func double(x: i64): i64 { return x * 2 }

func main() {
    let xs = list[1, 2]
    let doubled = apply(xs, double)
    let more = apply(xs, x => x + 10)
    print("{doubled[1]} {more[0]}")  //> 4 11
    let by = 3
    let times = capture(by) func(x: i64): i64 { return x * by }
    print(times(5))                  //> 15
}
```

A short function `x => ...` works where the type is known from the place, as in a call. It sees nothing of what is around it: name what it needs in `capture(by)`, which copies it, or `capture(take name)`, which moves it in.

A function that captured something has a type of its own and does not fit a `Func<...>`. A function that takes such a one says so with `Call<A, B>`:

```kon
func total<F>(xs: view List<i64>, f: view F): i64 where F: Call<i64, i64> {
    var sum = 0
    for x in xs { sum += f(x) }
    return sum
}
func each<F>(n: i64, f: edit F) where F: CallEdit<i64, ()> { for i in 0..n { f(i) } }

func main() {
    let by = 3
    let times = capture(by) func(x: i64): i64 { return x * by }
    print(total(list[1, 2], times))  //> 9
    print(total(list[1, 2], x => x)) //> 3
    var seen = 0
    if true {
        var count = capture(edit seen) func(i: i64) { seen += i }
        each(4, edit count)
    }
    print(seen)                      //> 6
}
```

`Call` only looks at what was captured, `CallEdit` may change it (lend it `edit`), `CallOnce` may use it up (call it as `(take f)(x)`, once).

A value may be left out where the parameter has one: `func area(w: i64, h: i64 = 1)`. The default `caller()` is the place of the call:

```kon
func play(name: str, at: str = caller()) { print("{name} from {at}") }
func main() { play("coin") }   //> coin from example.kon:2
```

## Methods

They stand in the struct. Without `self` it is a function of the type, called as `Purse.empty()`.

```kon
struct Purse {
    coins: i64

    func empty(): Purse { return Purse { coins: 0 } }
    func total(view self): i64 { return self.coins }
    func put(edit self, n: i64) { self.coins += n }
    func open(take self): i64 { return self.coins }
}

func main() {
    var purse = Purse.empty()
    purse.put(5)
    print(purse.total())          //> 5
    print((take purse).open())    //> 5
}
```

Any other function can be called the same way: `double(4)` is `4.double()`, and `x |> f |> g(2)` is `g(f(x), 2)`.

## Interfaces and generics

```kon
interface Animal {
    func name(view self): String
    func greet(view self): String { return "I am {self.name()}" }  // may be replaced
}
struct Cat implements Animal { func name(view self): String { return "Miu" } }
struct Dog implements Animal {
    age: i64
    func name(view self): String { return "Rex, {self.age}" }
}

func hello<T>(who: view T) where T: Animal { print(who.greet()) }
func largest<T>(xs: view List<T>): T from xs where T: Copy + Order {
    var best = xs[0]
    for x in xs { if x.compare(best) > 0 { best = x } }
    return best
}

func main() {
    hello(Cat {})                          //> I am Miu
    print(largest(list[3, 9, 4]))          //> 9
    // Different types in one list: Box<dyn Animal>.
    let all: List<Box<dyn Animal>> = list[Box(Cat {}) as dyn Animal, Box(Dog { age: 3 }) as dyn Animal]
    for one in all { print(one.name()) }   //> Miu Rex, 3
    // One of them for a function with `where T: Animal`.
    hello(view all[1] as dyn Animal)       //> I am Rex, 3
}
```

An interface in `where` is all a generic function knows of `T`: `where T: Equal` gives it `==`, and `where T: Order` gives `a.compare(b) < 0`.

There is no inheritance: hold the shared part in a field, or make an `enum` when all the kinds are known.

## Equal, smaller

| | Equal | In order |
|---|---|---|
| numbers, `bool` | `a == b` | `a < b` |
| `str`, `String` | `a == b` | `a < b` |
| an enum whose cases hold nothing | `a == Dir.Up` | `match` |
| a struct, an enum that holds values | `derive(Equal)`, then `a == b` | `derive(Order)`, then `a < b`, its first field first |
| several values, `(1, 2)`; a `List`, an array | `a == b` | `a < b`, the first that differs decides |
| `Option`, a `Box` | `a == b`, `a == some(3)`, `a != none` | in one of the others, `none` first |
| `Result` | look inside: `if ok(x) = a { ... }` | |

For one case of an enum that holds values, `match` or `if Out.Ate(points) = out { ... }`.

## `derive`

```kon
import map

struct Cell derive(Copy, Show, Equal, Hash) {
    x: i64
    y: i64
}

func main() {
    let a = Cell { x: 1, y: 2 }
    print(a)                                  //> Cell(x: 1, y: 2)
    print(a == Cell { x: 1, y: 2 })           //> true
    var seen = map.set<Cell>()
    seen.add(a)
    print(seen.contains(Cell { x: 1, y: 2 })) //> true
}
```

`Copy` makes a small struct copy by itself, `Clone` gives `a.clone()` to one that owns texts and lists, `Show` lets `print` and `"{a}"` show it, `Equal` gives `a == b` (a struct without it has no `==`), `Hash` with `Equal` makes it a key of a map, `Order` lets it be sorted. Several values, lists and Options need none of these words: `(3, 4)` is a key, and `xs.sort()` puts a `List<(i64, String)>` in order. A struct can have operators: `struct V implements Add derive(Copy)` with `func add(view self, other: V): V` makes `a + b` work; `Sub`, `Mul`, `Div` and `Neg` are the others.

The right side may be of another type, and `a += b` comes with `a + b`:

```kon
struct V implements Add, Mul derive(Copy, Show) {
    x: f64
    y: f64

    func add(view self, other: V): V { return V { x: self.x + other.x, y: self.y + other.y } }
    func mul(view self, by: f64): V { return V { x: self.x * by, y: self.y * by } }
}

func main() {
    var at = V { x: 1.0, y: 2.0 }
    let speed = V { x: 0.5, y: 0.0 }
    at += 2.0 * speed
    print(at)  //> V(x: 2, y: 2)
}
```
