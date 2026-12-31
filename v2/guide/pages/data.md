# CSV, JSON and other formats
> Read a table, read and write JSON, and which module reads which format.

## A table (CSV)

`table.open` takes the text of a `.csv` file: names in the first line, then rows. It checks that every row has as many cells.

```shop.csv
name,price,left
bow,25.5,3
"axe, large",40,0
```

```kon
import table
import text

func worth(file: str): Result<f64, String> {
    let all = text.readFile(file) ?: return err("cannot read {file}")
    let ok(shop) = table.open(all) else err(line) { return err("line {line} has another number of cells") }
    let ok(price) = table.column(shop, "price") else err(_) { return err("there is no column `price`") }
    let ok(left) = table.column(shop, "left") else err(_) { return err("there is no column `left`") }
    var sum = 0.0
    for row in 0..table.rows(shop) {
        let ok(each) = table.number(shop, row, price) else err(line) { return err("line {line}: no number") }
        let ok(count) = table.whole(shop, row, left) else err(line) { return err("line {line}: no whole number") }
        print("{table.text(shop, row, 0)}: {count}")  //> bow: 3 / axe, large: 0
        sum += each * (count as f64)
    }
    return ok(sum)
}

func main(): i32 {
    let ok(sum) = worth("shop.csv") else err(why) {
        print(why)
        return 1
    }
    print("{sum:.2}")  //> 76.50
    return 0
}
```

To skip a bad row and go on, say so and `continue`:

```kon
import table
import text

func main() {
    let ok(shop) = table.open("name,left\nbow,3\naxe,many\nrope,2\n") else { return }
    var sum = 0
    for row in 0..table.rows(shop) {
        let ok(left) = table.whole(shop, row, 1) else err(line) {
            print("line {line}: `{table.text(shop, row, 1)}` is no number")  //> line 3: `many` is no number
            continue
        }
        sum += left
    }
    print(sum)  //> 5
}
```

Line numbers count the lines of the file, names included. Windows line ends and a mark at the beginning of the file (BOM) are fine. A row with another number of cells ends `table.open` with its line.

`table.openWith(text, 59)` reads with another separator, and `table.separator` finds it. To write CSV, `table.addText`, `addWhole`, `addNumber` and `addFlag` add a cell to a `List<u8>` and quote it where needed.

## Types made from a file

Importing a `.csv` or `.json` file reads it while compiling and gives a struct for its rows: `Row`, or `File` for a JSON object. `read` then takes any text of that shape. This is the shortest way when you have an example of the data.

```kon
import "shop.csv" as shop
import text

func main(): i32 {
    let all = text.readFile("shop.csv") ?: return 1
    let ok(rows) = shop.read(all) else err(line) {
        print("line {line} does not fit")
        return 1
    }
    for row in rows { print("{row.name} {row.price} {row.left}") }  //> bow 25.5 3 / axe, large 40 0
    return 0
}
```

## JSON

A `json.Document` holds all values; a value is a number that names its place. Asking for something that is not there is no error: it gives the fallback.

```kon
import json

func main() {
    let doc = json.parse("{{\"name\": \"Anna\", \"tags\": [\"a\", \"b\"], \"pet\": {{\"age\": 3}}}}")
    if !doc.isValid() { return }
    let root = doc.root()
    print(doc.textOr(doc.get(root, "name"), "?"))        //> Anna
    print(doc.intOr(doc.at(root, "/pet/age"), 0))         //> 3
    let tags = doc.get(root, "tags")
    for i in 0..doc.count(tags) { print(doc.textOr(doc.item(tags, i), "")) }  //> a b

    var out = json.document()
    let object = out.newObject()
    out.setRoot(object)
    let points = out.newArray()
    for n in list[3, 5] {
        let value = out.newInt(n)
        out.push(points, value)
    }
    out.set(object, "points", points)
    let name = out.newText("Ben")
    out.set(object, "name", name)
    print(out.toText(false) ?: "")                       //> {"points":[3,5],"name":"Ben"}
}
```

`json.load("file.json")` and `out.save("file.json")` go with files. When a text is not JSON, `doc.errorText(source)` says where.

## A struct as JSON

`derive(Json)` gives a struct `toJson` and `fromJson`. A field with a starting value may be missing in the text, so a program reads what an older one saved; one that is there and wrong is still refused.

```kon
import json

struct Player derive(Json) {
    name: String
    gold: i64
    lives: i64 = 3
}

func main() {
    let doc = json.parse("{{\"name\": \"Ben\", \"gold\": 5}}")
    let ok(ben) = Player.fromJson(doc, doc.root()) else { return }
    print("{ben.name} {ben.gold} {ben.lives}")  //> Ben 5 3
    var out = json.document()
    let root = ben.toJson(edit out)
    out.setRoot(root)
    print(out.toText(false) ?: "")              //> {"name":"Ben","gold":5,"lives":3}
}
```

## A state in a file and back

`@saved` before a struct makes two functions for it, `keepNAME` and `openNAME`, which turn all of it into bytes and back. A file from an older form of the struct, or a damaged one, is refused with its reason.

```kon
import saved
import sys

@saved
struct Game {
    gold: i64
    names: List<String>
}

func main() {
    let ok(bytes) = keepGame(Game { gold: 7, names: list["Anna"] }) else { return }
    if !sys.writeFile("game.sav", bytes) { return }
    var read: List<u8> = list[]
    if !sys.readFile("game.sav", edit read) { return }
    let ok(game) = openGame(read) else err(why) {
        print(saved.why(why))
        return
    }
    print("{game.gold} {game.names[0]}")  //> 7 Anna
}
```

`@saved(from1)` names a function that makes the new struct from the old one, so old files go on working: `kon guide std/saved`.

## Others

| Format | Module |
|---|---|
| TOML, YAML, XML | `std/toml.kon`, `std/yaml.kon`, `std/xml.kon` |
| MessagePack, CBOR, Protocol Buffers | `std/msgpack.kon`, `std/cbor.kon`, `std/protobuf.kon` |
| zip and tar, gzip | `std/archive.kon`, `std/deflate.kon`, `std/compress.kon` |
| PNG and JPEG pictures | `std/image.kon`, `std/jpeg.kon` |
| Markdown to HTML | `std/markdown.kon` |
| your own language or format | `std/peg.kon` |
