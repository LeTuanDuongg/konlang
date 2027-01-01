# The compiler

Kon's compiler is written in Kon and builds itself. Files that end in `_v2.kon` are the compiler of today. The ones of the same name
without it are the seed's sources from the first version of the language; some tests still read them.

## The way of a program

| Step | Files |
|---|---|
| Command line | `cli_v2.kon`, `shell_v2.kon` |
| Files, imports, tokens, syntax | `source_graph_v2.kon`, `tokens.kon` |
| Names, types, generics; typed tree | `source_ir_v2.kon`, `derive_v2.kon`, `generators_v2.kon` |
| Who owns what, borrows, drops | [`../ownership`](../ownership) |
| Contracts and proofs | `contracts_v2.kon`, `prove_v2.kon`, `tv_v2.kon` |
| LLVM IR text | `llvm_native_v2.kon` |
| Kon's own back end | `optimizer_v2.kon`, `regalloc_v2.kon`, `spill_v2.kon`, `asm_v2.kon` |
| Object files, debug information, linking | `coff_v2.kon`, `codeview_v2.kon`, `pdb_v2.kon`, `link_v2.kon` |
| Other targets | `wasm_v2.kon`, `spirv_ir_v2.kon` (Vulkan shaders), `wgsl_v2.kon` (WebGPU) |
| New code in a running program | `hot_reload_v2.kon` |
| Editors and agents | `lsp_v2.kon`, `mcp_v2.kon` |

There are three ways to a program. `--fast-dev` is the quickest to build; `kon run` uses it. `--kon-opt` optimizes and needs no other
compiler. `--release` hands LLVM IR to Clang.

## Build it

From the root of the repository, with a Kon that works and its `kon-runtime.a` beside it:

```text
node v2/compiler/self_host.js PATH_TO_KON PATH_TO_CLANG --bootstrap-only
```

It builds the compiler, builds it again with the result, and once more with that. The last two have to be the same byte for byte.
Without `--bootstrap-only` the tests in `tests/` run too, which takes much longer.

`KON_BUILD_TIMINGS=1` prints how long each part of a build took.
