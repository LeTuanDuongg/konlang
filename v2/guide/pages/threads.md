# Threads
> `parallelFor`, shared values, tasks that send each other messages, and what the compiler rules out.

Two threads can never change the same value at once: a program where they could does not compile. So there is no lock to forget.

## The same work on every element

```kon
struct Particle {
    x: f64
    speed: f64
}
struct World { dt: f64 }

func advance(p: edit Particle, world: view World) { p.x += p.speed * world.dt }

func main() {
    var all: List<Particle> = list[]
    for i in 0..1000 { all.add(Particle { x: 0.0, speed: i as f64 }) }
    let world = World { dt: 0.5 }
    parallelFor(edit all, 8, advance, view world)  // up to 8 threads; back when all are done
    print(all[999].x)                           //> 499.5
}
```

The function sees nothing of what is around it, changes only its own element, and does not print, read files or call C. A second parameter of type `u64` is the place of the element: `func advance(p: edit Particle, i: u64)`. Whatever each element works out goes into a field of it, and the sum is made afterwards:

```kon
struct Part {
    from_: i64
    to: i64
    sum: i64
}
func add(part: edit Part) { for i in part.from_..part.to { part.sum += i * i } }

func main() {
    var parts: List<Part> = list[]
    for i in 0..8 { parts.add(Part { from_: i * 1000, to: (i + 1) * 1000, sum: 0 }) }
    parallelFor(edit parts, 8, add)
    var sum = 0
    for part in parts { sum += part.sum }
    print(sum)  //> 170634668000
}
```

It pays when the whole takes more than about a tenth of a millisecond.

## Counters and locks

What several threads share is `Atomic` or stands in a `Mutex`.

```kon
struct Shared { found: AtomicU64 }
func look(n: edit i64, shared: view Shared) {
    if n % 7 == 0 { let before = shared.found.fetchAdd(1, MemoryOrder.Relaxed) }
}

func main() {
    var numbers: List<i64> = list[]
    for i in 0..100 { numbers.add(i) }
    let shared = Shared { found: AtomicU64(0) }
    parallelFor(edit numbers, 4, look, view shared)
    print(shared.found.load(MemoryOrder.SeqCst))  //> 15
}
```

What an `Atomic` cannot hold stands in a `Mutex`. `lock()` gives a guard, `get()` reads through it, `getMut()` changes, and the lock is free again at the end of the function or block that has the guard:

```kon
struct Bank { accounts: Mutex<List<i64>> }

func pay(coin: edit i64, bank: view Bank) {
    var guard = bank.accounts.lock()
    let all = guard.getMut()
    all.add(coin)
}

func main() {
    var coins = list[1, 2, 3]
    let bank = Bank { accounts: Mutex(list[10]) }
    parallelFor(edit coins, 2, pay, view bank)
    let guard = bank.accounts.lock()
    var sum = 0
    for one in guard.get() { sum += one }
    print(sum)  //> 16
}
```

## Tasks and messages

| Want | Use |
|---|---|
| many tasks that wait for each other's messages | `std/crew.kon`, with `async func` and `await` |
| objects that only talk by messages, restarted when they fail | `actor`, `std/actor.kon`, `std/supervisor.kon` |
| a value several threads change, all or nothing | `transaction`, `std/atomic_tx.kon` |
| to stop work that is under way | `std/cancel.kon` |
| to share out uneven work | `std/steal.kon` |
| to try every order in which threads may run | `kon test --explore 1000 FILE_test.kon` |

`kon guide std/crew` and `kon guide std/actor` have an example each. `kon test --race FILE_test.kon` looks for races in code that calls C.
