# gfx: a window, pixels, keyboard and mouse in canonical V2

`gfx.kon` opens a window, draws to a software canvas and reads input. `audio.kon` is a
synthesizer in V2 with square, triangle and noise voices, used for the effects and music of the games; `stereoMixer` adds
recorded clips through `samples`. `pad.kon` reads gamepads for `../lib/gamepad.kon`. Windows only for now; elsewhere `open` reports -1.
`kon_gfx.c` makes the OS calls, and all drawing and demo logic is V2.

## Build and run

From this directory, with Clang and its runtime DLLs on `PATH`:

```bash
clang -O2 kon_link.c -o kon_link.exe
```

```bash
KON_GFX_CLANG=<clang> KON_CC=<this-dir>/kon_link.exe <kon> build lantern.kon -o lantern.exe
```

Replace `lantern` with `skyhold` to build the other game, or run `play.cmd lantern`.

`kit.kon` adds key presses, timers, animation, overlap tests, a scrolling camera and tile maps with
solid tiles. `lantern.kon` is a small scrolling platformer built on it.

`skyhold.kon` is a 3D block world drawn by a raycaster in integer math: dig, build bridges between floating islands,
and gather seven crystals.

## Limits that come from V2 today

Each is marked `shortcut:` in the source, to remove when V2 gains the feature:

- The demo launcher uses `kon_link.c` through `KON_CC` to supply its C inputs and linker flags.
- `List` has no `remove` or `clear` in native code yet, so the game swaps with the last item and pops.
- The current drawing and audio wrappers cross into C once per pixel or sample.
- One window per process; the library has no resize event. `mixer()` sound is mono at 22,050 Hz, with about 100 ms of latency.

For batched imports, `extern "C"` accepts C-compatible structs by value and
`ViewSlice<T>` or `EditSlice<T>` parameters for contiguous `Copy` elements.
Each slice becomes two adjacent C parameters, `const void *` or `void *`
followed by `uint64_t` element count. The pointer starts at the first selected
element. A zero-length slice need not have a dereferenceable pointer. The
`unsafe` caller must ensure that C only accesses those elements during the
call, writes only through an edit slice, and releases all uses before returning.
