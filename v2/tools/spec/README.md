# Which test holds which rule of the specification

Extra roadmap X6.12 (from Rue), 2026-12-22. [`docs/KON_V2_SPEC.md`](../../../docs/KON_V2_SPEC.md) lays down the language in some 770 rules. `rules.js`
numbers them, reads in the tests which rules each one tests, and lists the rules that no test names. The gate row `spec-rules` compares
that list with `untested.txt`, which only gets shorter.

```text
node v2/tools/spec/rules.js --list 26.35       # the rules of a section, with their names and tests
node v2/tools/spec/rules.js --untested 26      # those without a test
node v2/tools/spec/rules.js                    # what the gate runs
node v2/tools/spec/rules.js --shorten          # after naming tests: takes their rules off untested.txt
```

## When you write a rule

A new numbered item, bullet, table row or sentence with "must", "cannot", "refused" or an error code is a new rule, and comes with its test. Find
its name with `--list SECTION` and write it into the test, in a comment on a line of its own:

```js
// spec: 26.35/shared-is-only-ever-a-view-it, 26.35/t-and-s-must-be-send-and
```

A test names a rule when it would fail if the compiler broke that rule. A file that only uses the feature does not. Several tests may name one
rule, and one test several rules. The marks are read in `.js`, `.kon` and `.c` files that are tests: in a `tests`, `testdata`, `fixtures` or
`conformance` folder, or called `..._test`.

Most rules are held by the suite of their feature. For a rule that has none, write a small program into
[`v2/compiler/tests/spec_rules/`](../../compiler/tests/spec_rules.js): refused with a code at a line, taken, run, or stopped. A refused
program says next to it which one change makes it right, so it cannot be refused for another reason. Where the compiler breaks a rule
today, `finding('what is wrong', ...)` pins what it does instead, and fails on the day the compiler is right. The gate row is `spec-cases`.

Most of what is left in `untested.txt` cannot fail in a program: history, intentions, process, and headings. The
ledger says why for each.

## Numbers and names

- `26.35#4` is the fourth rule of section 26.35: for reading. It moves when a rule is put before it.
- `26.35/shared-is-only-ever-a-view-it` is its name: the section and the words in bold at its start, or its first seven words. It does not move. When those
  words change, a test that names the rule fails the row until its mark is changed too, which is the moment to look whether it
  still tests it. For a rule without a test the row takes one new name for each old one that is gone from the section.

## What the row refuses

- a rule without a test that is not in `untested.txt`: a new rule, one whose test was deleted, or one taken off the list by hand;
- a mark that names no rule;
- a line twice in the list.

## Limits

- Whether a test really tests what it names is for a person to judge; the script only reads that it says so.
- Sections that lay down nothing are left out: 13 (moving from V1), 14 and 24 (tests to write), 15 (order of work), 17 and 22 (examples), 18 and 23
  (reasons), and what is marked as removed. The list stands in `rules.js`.
- A paragraph is a rule only by its words. One that lays something down without any of them is not counted.
- The text of the specification is read and never written.
