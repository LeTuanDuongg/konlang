# std/crew
> Many tasks that wait for each other's messages without holding a thread.

A task is an `async func` that is lent a `crew.Here`. A line is a queue of messages with a limit. `receive` waits for a message and gives `none` when the line is closed and empty. **A call without `await` runs nothing of the function**, and is refused (`K2-USE-003`).

```kon
import "std/crew.kon" as crew
import "std/future.kon" as future

async func cook(orders: crew.Line, plates: crew.Line): u64 with here: edit crew.Here<String> {
    var made: u64 = 0
    while true {
        let order: Option<String> = await crew.receive<String>(orders)
        if order.isNone() { break }
        let plate: String = (take order).unwrap()
        let _ = await crew.send<String>(plates, take plate)
        made += 1
    }
    await crew.close<String>(plates)
    return made
}
func work(seat: edit crew.Seat, all: view crew.Crew<cookFuture, u64, String>) { crew.work(edit seat, view all) }

func main() {
    var plan = crew.plan<String>()
    let orders = plan.line(4)
    let plates = plan.line(4)
    let all = crew.crew<cookFuture, u64, String>(take plan, list[cook(orders, plates)])
    let _ = all.post(orders, "soup")
    all.shut(orders)
    var seats = crew.seats(2)                      // two threads
    parallelFor(edit seats, 2, work, view all)
    print(all.fetch(plates) ?: "nothing")          //> soup
    for made in crew.results(take all) { print(made ?: 0) }  //> 1
}
```
