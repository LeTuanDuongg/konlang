# Calling C and running in Godot

## Call a native function

[ffi.kon](examples/ffi.kon) declares a read-only `ViewSlice<i32>` parameter.
At the C ABI boundary it becomes `const int32_t *samples` followed by
`uint64_t count`. The count is in elements. The C function must use the
buffer only during this call. The Kon program owns the list and borrows it
for the duration of the call. See [ffi.c](examples/ffi.c) for the full
function and the ABI reference for layout details.

```powershell
kon build docs/guide/examples/ffi.kon -o target/ffi-guide.exe --link docs/guide/examples/ffi.c
& ./target/ffi-guide.exe
```

The result is `42`. Keep foreign functions independent of Kon allocator
internals and keep calls that read borrowed memory inside `unsafe`.

## Run a game in Godot

Use the [Godot integration README](../../v2/godot/README.md) for installation
and build commands. The bridge registers a `KonProgram` node through
GDExtension. Code before the first `godot.next()` initializes that node.
Each subsequent step returns control to Godot and resumes on its next event.

The [Skyroll demo](../../v2/godot/games/skyroll/main.kon) includes a scripted
route. The [voxel demo](../../v2/godot/voxel/stream.kon) builds chunk meshes and
passes contiguous buffers to the engine. Use the
[Godot test runner](../../v2/godot/test.js) to run both headless in a fresh
project copy. On Windows, set `KON` and `GODOT` to the tested executables
and `KON_CLANG` to Clang before running `node v2/godot/test.js`.

For editor iteration, see the Lantern hot reload comparison
for measured Windows debug builds before introducing an incremental build
step into the project.
