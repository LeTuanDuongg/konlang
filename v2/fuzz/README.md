# Differential fuzzing of the V2 compiler

`gen.js` writes one random program twice, in canonical V2 and in C, with the same meaning. `fuzz.js` builds
both, at `-O0` and `-O2` or `--release`, runs them and compares the printed output.

```bash
KON_CC=<clang> node fuzz.js <kon> <clang> <work-dir> <first-seed> <count> [jobs]
```

Generated programs use integer arithmetic of all four widths, casts, bit operations, division, control flow
with `break` and `continue`, `for` and `while`, `&&` and `||` with side effects, structs and copies, lists,
enums with payloads and guards, `Option`, `try`, `defer`, `edit` and `take` arguments, and methods.
Values stay small, so nothing overflows. Without `--prod3`, strings, closures, generics, floats and traps
are not covered. Closures and floats are not covered with it either.

## Prod-3 campaign

`--prod3` adds the features in `features.js` and checks three builds of every program:

```bash
KON_CC=<clang> node fuzz.js <kon> <clang> target/<run> 3000 1000 10 --prod3
```

| Feature | Generated form |
| --- | --- |
| `iter` | `for v in edit counter` over an `Iterator<i64>`, with `break`, `continue`, `return` and `defer` in the body; the cursor is read after the loop |
| `genum` | `Pick<T>` at `i64` and `i32`, matched with guards and `_`, and `if Pick.One(x) = g` |
| `derive` | `derive(Copy, key.Equal, key.Hash, Order, Show)` on a struct and on `Pick<T>`: equality, ordering, hash agreement and `"{value}"` length |
| `constfn` | `const func` bodies with `if` and `while`, folded into a `const` and also called at run time |
| `attr` | `@section` and `@link_name` on internal and exported functions, and `@link_name("llabs")` on an extern |
| `packed` | a `@packed` struct with `u8`/`u32`/`u16` fields |
| `vrp` | index loops, guarded and reverse indexing, and `i64`/`i32`/`u8`/`u64` arithmetic that wraps |
| `arena` | `FrameArena<i64>` and `FrameArena<String>`: bounded `tryPush`, rejected values returned through `err`, `writeSlice`, `readSlice`, `reset` |
| `arenaview` | reading `items[i].byteLength` through the `ViewSlice<String>` returned by `readSlice` |
| `async` | async frames over `Delay` futures, nested frames and early returns, polled at most N times and then dropped |
| `trap` | a flushed output prefix, then a list bounds, division by zero or `unwrap` of `none` trap |

Before a campaign `fuzz.js` builds the probe for each feature in `features.js`. A feature whose probe the
compiler rejects is turned off for the run, and `results.json` records the diagnostic under `probes`.
`--features=a,b` picks a subset. Without features, `gen.js` output is identical to the original generator.

For each seed, `fuzz.js` builds O0, `--release` and `--max-perf`. O0 uses `-g` once the compiler accepts it.
It then checks:

- Each stdout equals the C program's output. For a trap program, this is the prefix C prints before it
  stops.
- All three exit codes agree. A trap program must exit nonzero. Its O0 report must include
  the expected kind, source line and main frame. The two optimized builds must be silent.
  Rebuilding both with `--debug-traps` must reproduce the exact O0 report and exit code.
- `benchmarks/v3/core/tools/asan_run.js` passes, or, for a trap program, exits nonzero without an ASan
  report.
- `acct_run.js` reports exit 0 and zero live blocks and bytes. A trap program reports only its exit code.

ASan and accounting use `own_emit` beside `<kon>`, or the one `--own-emit=<exe>` names. `--no-asan` and
`--no-acct` skip them. The work directory must be inside the repository. `results.json` adds the seed
range, the probe decisions, the number of passes per feature, exit codes, a digest of every stdout
checksum, the run time and the tool versions.

`node reduce.js <kon> <clang> <work-dir> <seed> --prod3` removes generated statements while the failure
category stays the same, then writes `reduced-<category>-<seed>.kon` and `.c`.
