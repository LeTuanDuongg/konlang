# std/json
> Read, change and write JSON.

A `Document` owns everything; a value in it is a number of type `u64`. What is not there is 0, and every function takes that: `doc.intOr(doc.get(root, "age"), 0)`. Writing is shown in `kon guide data`.

```kon
import "std/json.kon" as json

func main() {
    let source = String("{{\"items\": [{{\"name\": \"bow\", \"price\": 25}}, {{\"name\": \"axe\"}}]}}")
    let doc = json.parse(source)
    if !doc.isValid() {
        print(doc.errorText(source))
        return
    }
    // One after another: `first`, then `next` until there is none.
    var item = doc.first(doc.get(doc.root(), "items"))
    while doc.exists(item) {
        print("{doc.textOr(doc.get(item, "name"), "?")} {doc.numberOr(doc.get(item, "price"), 0.0)}")  //> bow 25 axe 0
        item = doc.next(item)
    }
}
```

`first` and `next` also go through the fields of an object, and `doc.keyOf(item)` is the name of one. A name that stands there twice is no error; `get` gives the last.

When the shape is known, `import "data/items.json" as items` gives structs instead: `kon guide data`.
