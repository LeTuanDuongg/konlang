# The guide inside kon.exe

`kon guide` teaches Kon to somebody, a person or an AI, who has nothing but the program.

| Here | What it is |
| --- | --- |
| `pages/` | One Markdown file for each page, `pages/std/` for modules of the library, `pages/order.txt` for the order in the list |
| `pack.kon` | Packs the pages into `v2/compiler/generated/`: run `kon run v2/guide/pack.kon` after every change of a page |
| `guide_test.kon` | The gate row `guide`: builds and runs every example, and looks every name up |
| `v2/compiler/guide_v2.kon` | The commands `kon guide` and `kon help` |
| `v2/compiler/commands_v2.kon` | The table of commands and options. `kon`, `kon help`, the page `commands`, a mistyped command and a wrong option all print from it |
| `v2/compiler/api_v2.kon` | What a module offers, read from its source: `kon guide std/NAME` |
| `v2/compiler/agents_v2.kon` | `AGENTS.md` of a new project |
| `v2/compiler/mcp_guide_v2.kon` | The tool `kon_guide` of `kon mcp`, with the same pages |

## A page

    # Title
    > One line that says what the page is about; the list on the first page shows it.

Write for a reader who knows other languages and has never seen Kon: an example first, what differs from what they
expect, plain words, no history and no promises. `start` stays under 3,000 tokens (12 KB), the others under two screens
where they can. `{{topics}}` and `{{commands}}` stand for the lists.

| Block | What the test does |
| --- | --- |
| ```` ```kon ```` | Builds it, runs it, compares all it prints with its `//> ` comments. Without `func main` the lines go into one |
| ```` ```kon args: a b ```` | With these arguments |
| ```` ```kon input: x / y ```` | With these lines typed in |
| ```` ```kon stops ```` | It has to stop with an error |
| ```` ```kon compile_fail(K2-OWN-001) ```` | It has to be refused with this code |
| ```` ```kon check ```` | Only checked, with the library as the package has it: a window, a sound |
| ```` ```kon game ````, ```` ```kon web ```` | Built as a game or for the browser |
| ```` ```prices.kon ````, ```` ```shop.csv ```` | A file that lies beside the later examples of the page |
| ```` ```sh ```` | Every command and option has to exist |
| ```` ```text ```` | Nothing |

In an example a line that begins with `# ` goes to the compiler and is not shown. A reader sees `//> 3` as `// 3`, and
the marks as a comment (`// Refused: K2-OWN-001`).

Outside of blocks the test looks up what stands between backticks: `kon COMMAND --option`, `std/NAME` and `std/NAME.kon`,
`K2-CODE`, `kon guide TOPIC`, and `name(` or `module.name` of a module that the page speaks of.

**A sentence can be wrong too,** and neither of these sees it. A rule that a page only states, "a line cannot begin with a `.`",
gets a line and a program in [rules.md](rules.md): the test looks whether the page still says it and whether it is true.

## Choices

- **Packed file in the repository.** `generated/guide.bin` is checked in, as the catalogue of error codes is, so that the
  installed compiler builds the next one without a step before it. The test fails when it is older than the pages.
- **Under `v2/compiler/generated`,** because `embedBytes` reads only below the folder of the program's first file.
- **One table of commands.** It holds the commands of the compiler and those of the whole program; the test compares it
  with the words that `cli_v2.kon` and `v2/dist/kon.kon` ask for, both ways.
- **The functions of a module come from the library beside the program,** the one it will really import. So they need no
  page and cannot be out of date. A page in `pages/std/` adds an example where the module's own comments have none.
- **Exit codes.** `kon`, `kon help` and `kon guide` succeed; a topic there is no page of gives 1, a command there is none of
  gives 2.
- **English only,** as the compiler's messages.
- **Nothing of Kon's source** is in the pages: the test looks for every line of 44 letters or more in the sources. Of a module only signatures, comments and conditions are shown, never a body.

## Measured

See [MEASURED.md](MEASURED.md): fresh agents with only `kon.exe` in an empty folder.
