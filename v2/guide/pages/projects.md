# Projects, files, packages
> The folders of a project, `kon.toml`, importing your own files, using another project.

One file is a program already: `kon run hello.kon`. `kon new shop` makes a project:

```text
shop/
    kon.toml             the name, the version, what it uses
    src/main.kon         begins here
    tests/main_test.kon  every file whose name ends in _test.kon is a test
    AGENTS.md            what an AI should know first
```

In its folder `kon run`, `kon check`, `kon test`, `kon watch` and `kon build` need no file name. `kon build` says nothing when all is well; the program is `build/shop.exe`.

## Several files

Each file is a module, and `import` takes it by its name, without a path and without `.kon`.

```prices.kon
pub const TAX: f64 = 0.25

pub struct Item {
    pub name: String
    pub price: f64
}

/// The price with tax.
pub func full(item: view Item): f64 { return round(item.price * (1.0 + TAX)) }

func round(value: f64): f64 { return ((value * 100.0) as i64) as f64 / 100.0 }
```

```kon
import prices

func main() {
    let bow = prices.Item { name: "bow", price: 19.99 }
    print("{bow.name} {prices.full(bow):.2} {prices.TAX}")  //> bow 24.98 0.25
}
```

- Only a function, method, type or constant marked `pub` can be seen from outside. `round` above is private.
- A field can always be seen and changed, `pub` or not; `pub` says that it is meant for others. To shut all fields, write `opaque struct`:

```purse.kon
pub opaque struct Purse {
    gold: i64

    pub func holds(view self): i64 { return self.gold }
}
pub func purse(gold: i64): Purse { return Purse { gold: gold } }
```

```kon compile_fail(K2-TYPE-002)
import purse as purses

func main() {
    let mine = purses.purse(7)
    print(mine.holds())
    print(mine.gold)  // refused: only purse.kon sees the field
}
```

- Two files may import each other.
- `import text` is the standard library's, there without installing anything; `kon guide std` lists it. `import level.act` is the file `act` of the engine's group `level`.
- `import units.hero` is `units/hero.kon` in the folder with `kon.toml`, from whichever file. `as` gives another name: `import units.hero as heroes`.
- A name that is both a file of yours and one of Kon's is refused with the two ways to say which: `import std.text`, or `import "text.kon" as text` for yours.
- There is no top-level code besides `import`, `const`, types and functions.

## Use another project

```sh
kon add ../physics
kon add https://example.org/physics.git --tag v1.2
kon remove physics
```

`import deps.physics` then finds its `src/lib.kon`. `kon.lock` keeps the exact version, so commit it; `kon sync` fetches what it names. `kon new physics --lib` begins a library.

A path in quotes works too, always with a name after `as`: `import "../world/rules.kon" as rules` from the file itself, `import "@/src/world/rules.kon" as rules` from the folder of `kon.toml`. A data file is always named so, `import "shop.csv" as shop`.

## Merge two branches

```sh
kon merge --setup
```

From then on git merges the `.kon` files of this repository by functions and types instead of lines. Two functions put in at one place, a field each in one struct, or one more parameter each are no conflict any more. A function that one branch moved and the other changed is moved and changed, and a new name goes into what the other branch wrote. What both changed in different ways is still marked `<<<<<<< ours` for you to choose, and a line says which function it is.

`--setup` writes a line into `.gitattributes`; commit it. The setting of git itself stays on your machine, so each person runs it once.
