# Read text with a grammar: `std/peg`

`std/peg` turns a grammar into a parser: settings files, small languages, formats with nesting. The grammar is written
with named functions, so there is no pattern language to learn and the compiler checks the names. The program below is
[examples/peg.kon](examples/peg.kon).

```kon
var g = peg.grammar()
g.token("name", peg.oneOrMore(peg.range("a", "z")))
g.token("number", peg.oneOrMore(peg.range("0", "9")))
g.token("text", peg.seq(list[peg.text("'"), peg.zeroOrMore(peg.noneOf("'\n")), peg.text("'")]))
let value = peg.choice(list[peg.named("number"), peg.named("text")])
g.rule("setting", peg.seq(list[peg.named("name"), take equals, take value, blanks(), peg.text("\n")]))
g.rule("file", peg.zeroOrMore(peg.named("setting")))
let parser = (take g).ready("file").unwrap()
```

For `title = Kon` on line 2 the example prints `line 2, column 9: expected a space, number or text`.

## The parts

| Part | Matches |
| --- | --- |
| `text("=")` | exactly this text |
| `range("0", "9")`, `scalars(0, 31)` | one character in a range, by spelling or by Unicode number |
| `oneOf("+-")`, `noneOf("'\n")`, `anyOne()` | one character of a set, outside it, or any |
| `seq(list[a, b])` | `a`, then `b` |
| `choice(list[a, b])` | `a`, or `b` where `a` does not match |
| `zeroOrMore(a)`, `oneOrMore(a)`, `optional(a)`, `times(a, 2, 4)` | repetitions, as many as match |
| `ahead(a)`, `notAhead(a)` | a look at what follows, reading nothing |
| `named("sum")` | another rule, or the one being defined |
| `end()` | the end of the text; `parse` requires it by itself |

A choice never goes back once an alternative has matched, so put the longer one first: `<=` before `<`. That rule is
also why a grammar has one meaning and cannot be ambiguous.

`g.rule` makes a node of the tree with the rules inside it below it. `g.token` makes a leaf for one word of the
language, and an error says its name: "expected number", not "expected 0 to 9". A part is moved into the grammar; a
piece needed twice is a rule, named in both places.

## The result

`parser.parse(source)` gives `Result<Tree, ParseError>`. `tree.children(i)` lists the nodes directly inside node `i`
(node 0 is the start rule), `tree.textOf(i, source)` is what it matched, a borrow of the source, and
`tree.isRule(i, number)` tests its rule, with `parser.ruleNumber("sum")` asked once beforehand. `ParseError` has the byte
offset, what was expected there, and `message(source)` with line and column.

## Text you do not trust

Nesting is kept on the heap, never on the program's stack, and both limits are errors, not crashes:

- more than 1000 rules inside each other is `Problem.TooDeep`;
- more than 10,000 steps plus 256 for each byte of the text is `Problem.TooMuchWork`, so the time to refuse a text grows
  only in proportion to its length, even for a grammar that would need 2^60 steps.

`parser.parseWithin(source, peg.Limits { depth: 50, steps: 100000 })` sets your own.

`ready` checks the grammar itself before any text: a rule used but not defined, defined twice, starting with itself
(`sum` as `sum "+" number`), or repeating something that can match nothing is a `GrammarError` that names the rule and
the fix.

## Compared with the rest of std

`std/regex_lite` finds a pattern somewhere in a line; it cannot nest. `std/json`, `std/toml` and `std/codec` (CSV) are
faster than a grammar for their formats. A grammar without shared beginnings runs in time proportional to the text; one
whose alternatives begin alike reads that beginning again for each, which is what the step limit is for.

Tests: `node v2/lib/game_libs_test.js --only peg`.
