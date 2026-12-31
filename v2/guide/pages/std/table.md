# std/table
> CSV: rows and columns of a text.

The first line has the names. Rows are counted from 0 without it. `kon guide data` has a whole program.

```kon
import "std/table.kon" as table

func main() {
    let ok(t) = table.open("name,age\nAnna,30\nBen,x\n") else err(line) { return }
    let ok(age) = table.column(t, "age") else err(_) { return }
    for row in 0..table.rows(t) {
        match table.whole(t, row, age) {
            ok(n) => { print("{table.text(t, row, 0)} {n}") }    //> Anna 30
            err(line) => { print("line {line} has no number") }  //> line 3 has no number
        }
    }
}
```
