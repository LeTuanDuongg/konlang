# std/array
> Order by anything, unique, running sums, groups: functions over a whole list.

`grade`, `gradeDown` and `gradeBy` give the places of the elements in order; `pick` makes the ordered list of them. `grade` and `gradeDown` order whole numbers and whatever has `derive(Order)`; an `f64` has no order of its own, so sort those with `gradeBy(xs, (a, b) => a < b)`. The elements have to be copied by themselves (numbers, `derive(Copy)`).

```kon
import "std/array.kon" as array

struct Card derive(Copy) {
    suit: i64
    value: i64
}

func main() {
    let numbers = list[30, 10, 20, 10]
    for n in array.pick(numbers, array.grade(numbers)) { print(n) }  //> 10 10 20 30
    print(array.unique(numbers).length)                              //> 3
    let down = array.gradeDown(numbers)
    print(down[0])                                                   //> 0
    for sum in array.scan(numbers, 0, (a, n) => a + n) { print(sum) }  //> 30 40 60 70
    let cards = list[Card { suit: 2, value: 5 }, Card { suit: 1, value: 9 }]
    let order = array.gradeBy(cards, (a, b) => a.suit < b.suit)
    print(cards[order[0]].value)                                     //> 9
    for even in array.keep(numbers, list[true, false, true, false]) { print(even) }  //> 30 20
}
```
