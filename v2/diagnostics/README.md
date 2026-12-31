# Offline diagnostic data

`catalog.json` is the editable English catalog. Example paths refer to authored
fixtures or explicitly labeled formatter scenarios. They are not
passing test receipts. Examples written for one code live in `examples/`; an entry
may give `check`, the flags its examples need, an example may give `project`, the
`kon.toml` it stands beside (`examples/APP-001-valid.toml`), and an entry without an example
says why in `example_note`. The earliest causal error can classify an allocator,
holder or refinement example under another code; these cases say so explicitly.

Run `node v2/diagnostics/generate.js` from any working directory using the script's
absolute path when needed. The generator validates metadata and example paths,
embeds example bytes, sorts codes and writes `generated/catalog.json`,
`generated/catalog.kon` and a deterministic hash manifest. Installed JSON is an
array; entries have schema version 1 and the fields required by specification
section 11.1. It contains no source-tree lookup dependencies. The canonical v2
module escapes interpolation braces and returns static data through `allJson`,
`codesText`, `entryJson` and `entryText`; unknown codes return the empty string.

The generator only produces data. Native `kon explain` uses it offline.
`v2/compiler/tests/explain_command.js` checks every entry, that every code spelled in the
compiler's sources has one, the CLI exit/stdout/stderr contracts and every source example against the real compiler,
including located rejections and documented earlier causal classifications.
Two formatter scenarios require separate execution and are never
counted as source-example passes.

Guard subclass assignments are frozen in the source catalog: ownership/state
effects 001, I/O 002, allocation 003, unknown/foreign/unsafe 004. A function with
multiple effects remains forbidden regardless of the selected primary code.
