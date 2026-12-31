# A whole small program
> A command-line tool from end to end: commands with options, a JSON file that is never spoiled, exit codes, a test.

`books add "Emma" --pages 474`, `books read 1`, `books list`. The rules know no files and no command line, so a test can ask them everything. In a project they are `src/books.kon`.

```books.kon
import json

pub struct Book {
    pub title: String
    pub pages: i64
    pub isRead: bool
}

/// The books in a JSON text. What is wrong is said and not guessed, so that nothing is lost by writing it again.
pub func fromJson(source: view String): Result<List<Book>, String> {
    let doc = json.parse(source)
    if !doc.isValid() { return err(doc.errorText(source)) }
    if !doc.isArray(doc.root()) { return err("not a list of books") }
    var books: List<Book> = list[]
    var at = doc.first(doc.root())
    while doc.exists(at) {
        let title = doc.get(at, "title")
        if !doc.isText(title) { return err("book {books.length + 1} has no title") }
        let pages = doc.intOf(doc.get(at, "pages")) ?: return err("book {books.length + 1} has no number of pages")
        books.add(Book { title: doc.textOr(title, ""), pages: pages, isRead: doc.boolOr(doc.get(at, "isRead"), false) })
        at = doc.next(at)
    }
    return ok(take books)
}

pub func toJson(books: view List<Book>): String {
    var out = json.document()
    let all = out.newArray()
    out.setRoot(all)
    for book in books {
        let one = out.newObject()
        let title = out.newTextOf(book.title)
        let pages = out.newInt(book.pages)
        let isRead = out.newBool(book.isRead)
        out.set(one, "title", title)
        out.set(one, "pages", pages)
        out.set(one, "isRead", isRead)
        out.push(all, one)
    }
    return out.toText(true) ?: String("[]")
}

/// Marks book `number`, counted from 1.
pub func read(books: edit List<Book>, number: i64): Result<bool, String> {
    if number < 1 || number as u64 > books.length { return err("there is no book {number}") }
    books[number as u64 - 1].isRead = true
    return ok(true)
}
```

The other half, `src/main.kon`: every way out that is not the good one is an `err(...)`, and `main` alone turns it into an exit code.

```kon args: add Emma --pages 474
import books as shelf
import sys
import text

const FILE: str = "books.json"

/// The words of the command line without `--name value`, and that value.
func option(words: edit List<String>, name: str): Option<String> {
    for i, word in words {
        if word != name || i + 1 == words.length { continue }
        let value = words[i + 1].clone()
        let gone = words.remove(i)
        let also = words.remove(i)
        return some(take value)
    }
    return none
}

func run(): Result<bool, String> {
    var words: List<String> = list[]
    for i in 1..sys.argumentCount() { words.add(text.argument(i) ?: "") }
    var books: List<shelf.Book> = list[]
    if sys.exists("books.json") {
        let source = text.readFile(FILE) ?: return err("cannot read {FILE}, or it is not UTF-8")
        books = try shelf.fromJson(source)
    }
    let pages = option(edit words, "--pages") ?: "0"
    let command = if words.length > 0 { words[0].clone() } else { String("list") }
    match command {
        "add" => {
            if words.length != 2 { return err("books add TITLE --pages N") }
            let count = text.parseInt(pages) ?: return err("`{pages}` is not a number of pages")
            books.add(shelf.Book { title: words[1].clone(), pages: count, isRead: false })
        }
        "read" => {
            if words.length != 2 { return err("books read NUMBER") }
            let _ = try shelf.read(edit books, text.parseInt(words[1]) ?: 0)
        }
        "list" => {}
        _ => { return err("there is no command `{command}`; there are add, read and list") }
    }
    for i, book in books { print("{i + 1} {book.title}, {book.pages} pages") }  //> 1 Emma, 474 pages
    // The old file stays whole until the new one is safe on the disk.
    if command != "list" && !sys.writeLasting(text.toBytes(String(FILE)), text.toBytes(shelf.toJson(books))) {
        return err("cannot write {FILE}")
    }
    return ok(true)
}

func main(): i32 {
    let ok(_) = run() else err(why) {
        print("books: {why}")
        return 1
    }
    return 0
}
```

`tests/books_test.kon` begins with `import "../src/books.kon" as shelf` there; `kon test` runs it.

```kon
import books as shelf

func main() {
    let ok(books) = shelf.fromJson("[{{\"title\": \"Emma\", \"pages\": 474}}]") else { return assert(false) }
    assert(books.length == 1 && books[0].pages == 474 && !books[0].isRead)
    let ok(again) = shelf.fromJson(shelf.toJson(books)) else { return assert(false) }
    assert(again[0].title == "Emma")
    for wrong in list["", "{{}}", "[1]", "[{{\"title\": \"Emma\"}}]"] { assert(shelf.fromJson(String(wrong)).isErr()) }
}
```

`kon build --kon-opt` then makes `build/NAME.exe`, which needs nothing beside it. Where a value may stand after `=` too, `std/args.kon` reads `--pages=474`.
