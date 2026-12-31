# v2/engine — Track F Pure-4 Thin Shell & Kon-First Renderer

See the KonEngine product roadmap for the proposed pure-Kon toolchain, production milestones and comparison tests.

**Trusted code, outside the memory-safety claim** (decision 2026-12-21, third attack, finding Q). `render_ng/` here, and `v2/gpu` under it, use `unsafe` behind `pub` functions that look safe. Their handle and mapping types have `pub` fields, and functions such as `write_raw` take raw addresses. So a program that imports them can reach any memory without writing `unsafe`. Kon's memory-safety claim covers safe code and `std`, not these modules: a program that imports them trusts them as it trusts its own `unsafe`. Typed opaque handles and slice-based writes come with KonEngine E1 (KONENGINE.md).

Minimal cross-platform engine shell and Kon-first 3D renderer:

- **`engine_shell.h`**: Shared C ABI (`KonGpuVertex`, `KonSpriteQuad`, `KonUniformFrame`) and entry points for windowing, raw input/touch, GPU buffer submission via L2 `ViewSlice<T>`, and a stereo `i16` audio callback ring buffer.
- **`engine_win32.c`**: Win32 + OpenGL 3.3 Core Profile shell (`#version 330 core` mesh and sprite shaders, VAO/VBO/EBO batched upload, RGBA8 atlas texture, Win32 input queue, audio ring buffer). The live hosts take `engine_window.kon` in its place since 2026-12-24; Pure-4 and Kon Play below still build this file.
- **`device.kon`, `device.def`**: `device.dll`, the one library that a live host and its game draw through: `engine_window.kon` (window, keys, pointer, sound), `scene/gl_device.kon` (drawing) and `gl.kon` (OpenGL 3.3 by name and address), all Kon. `device_test.kon` compares it with the two C files.
- **`engine_android.c`**: Android `ANativeActivity` + EGL + OpenGL ES 3.0 (`#version 300 es`) shell with touch input queue and the same L2 slice FFI contract.
- **`renderer.kon`**: Pure Kon renderer built on `v2/lib/math3d.kon`, `v2/lib/pool.kon` (`FrameArena`), `v2/lib/image.kon`, `v2/lib/compress.kon`, and `v2/lib/voxel.kon`. Implements `Camera3D`, column-major uniform packing, verified PNG atlas encode/decode, LZ4 subchunk compression/decompression, 2D greedy voxel meshing into `FrameArena`, and batched sprite/UI quads.
- **`arena_demo.kon`**: Textured 3D arena demo exercising PNG atlas round-trip, LZ4 chunk round-trip, greedy meshing vs naive culling, `FrameArena` UI batching, batched GPU submission, and stereo audio ring buffering.

## Verify Pure-4

```powershell
node v2/engine/test.js <kon.exe> <own_emit.exe> <clang.exe> [ndk_clang.exe]
```

## Track N — Kon Play (Live Host, Inspector & Rewind)

- **`play_channel.h` / `play_channel.c` / `play_channel.kon`**: Shared host/game channel compiled alongside `engine_win32.c` into `kon_play_shared.dll` so `kon_play.exe` and hot-reloaded game DLLs share one OpenGL 3.3 context, read-only ECS entity inspector rows (N2), and deterministic H4 input/checkpoint/rewind buffers (N3).
- **`kon_play.kon`**: Desktop Play Host (`N1` hot reload preserving `GameState` + layout-mismatch refusal, `N2` live tweak table & read-only ECS inspection, `N3` `std/replay` recording, rewind, and first-divergence reporting).
- **`play_sample_game.kon`**: Hot-reloadable 3D voxel arena sample game built on `std/ecs`, `std/tweak`, and `renderer.kon`.

### Verify Kon Play (N1 + N2 + N3)

```powershell
node v2/engine/kon_play_test.js <kon.exe> <clang.exe>
```

### Launch Live OpenGL 3.3 Window

```powershell
.\v2\engine\run_kon_play.ps1
# While running, edit v2/engine/play_sample_game.kon and hot-reload in place:
.\v2\engine\run_kon_play.ps1 -RebuildGameOnly
```

## KonEngine live SDK — new live 3D games in one command

Every game made with it runs live: save a `.kon` file and the change is built beside the running game and swapped in,
its state kept. The proven design of `v2/games/blockworld/` (live host + game library + save/load), made reusable.

| File | Job |
| --- | --- |
| `live_host.kon`, `konlive.kon` | `target\konengine\KonLive.exe GAME_FOLDER [--hidden] [--seconds N] [--rehearse FRAMES]`. Builds `GAME_FOLDER/game.kon` into `target/konengine/games/NAME/game.dll`, runs it through `v2/lib/hot_reload`, watches the `.kon` files of the game's folder and every file the game imports, directly or through others, data files among them (file size and time; only what changed is read again, for its imports), rebuilds in the background (`sys.startCommand`) and swaps between two frames: in place for the same state layout, through the game's `save`/`load` for a new one. A failed build leaves the game running and sends the compiler's message to its banner. A saved shader is read again. `--rehearse` runs fixed steps headless with one save/load round trip halfway. |
| `GAME_FOLDER/live.profile` | Optional: `optimize`, and `debug NAME` for each function to leave as it is written ([spec 26.61](../../docs/KON_V2_SPEC.md)). Watched like the sources. Without it the game is built as `--fast-dev` makes it. Needs a compiler of 2026-12-22 or later. |
| `live_core.kon` | The host's windowless parts: the watch over folders and imports, the build script, the message excerpt, frame figures. |
| `live_channel.kon`, `live_channel.def` | What the host tells the game (status, compiler text, build and swap times, rehearsal, screenshot request), kept in `live_channel.dll`, so it outlives reloads. |
| `live_window.kon` | The host's window, from `device.dll`, which is loaded only for a game that draws with it. A game with a `kon.rtx` beside its `game.kon` opens a window of its own and needs no `device.dll`. Neither kind holds C or needs a clang. |
| `app.kon` | The App API for games: `begin`/`end`/`render`/`present` per frame, keys and mouse, window size, camera (`orbit`), materials and textures, models in compact 56-byte mesh pages (`meshes.kon`), TrueType text and panels (`scene/letters.kon`), PCM tones on the winmm device, versioned snapshots (`snapshots.kon`), the reload banner and the **F1 inspector**: frame mean/p99, draws, mesh-page use, last build/swap, live `@tweak` values (up/down choose, left/right change, R resets). |
| `templates/starter3d/` | The starter: a runner on a checkered island picking up coins; `rules.kon` (the game) and `game.kon` (the six hooks). |
| `new_game.js` | `node v2/engine/new_game.js NAME [--play]` makes `v2/games/NAME` from the template (imports rewritten), builds the host if missing, and starts it live; `--auto` picks `live1`, `live2`, ... |
| `build_live.kon` | Makes `live_channel.dll`, `KonLive.exe` and `device.dll` in `target/konengine` with Kon alone. Where it finds an `llvm-dlltool` it also makes `libdevice.dll.a`, for `kon mcp` of a compiler made before `play_v2.kon` read `device.def`. `node v2/engine/build_live.js` builds and runs it. |
| `studio/` | Kon Hub (guide): `cards.kon` finds `hub.toml` files, `opening.kon` builds, starts and explains, `hub.kon` draws, `platform.kon` is what it needs of Windows. `studio.kon` also holds the older scene editor. `build_studio.kon` makes it. |
| `host_place.kon` | The one place of the live host, how one knows that it is fresh, and how it is replaced while it runs. |
| `ask.kon` | The word that a card of Kon Hub leaves for a game. |

```powershell
node v2/engine/new_game.js forest --play
target\konengine\KonLive.exe v2\games\forest
```

In a visible, interactive KonLive window, press **F5** to discard the current game state and run the loaded game's
`init` again. Holding the key does this once. Hidden runs, rehearsals and scripted sessions ignore the shortcut.
When a reload migrates the state, the console lists the fields that changed. Games using `app.kon` also show up
to six lines for six seconds. A game with its own `save` and `load` decides what to keep itself.

After a successful hot reload, KonLive suggests **F5** if `init` or a free function it reaches has changed.
For example, if `init` calls `rules.world()` and that calls `config.seed()`, editing the body of `seed` triggers
the reminder. KonLive follows relative `.kon` imports by alias and compares syntax trees, so comments, spacing
and unrelated functions do not trigger it. It skips the comparison if a watched file changed during compilation.
The check does not follow methods, `std/` imports or constants outside the functions. F5 remains optional.

A game may run for days: what the host keeps of its frames stays the same size. The host calls `step` again as soon as it has returned and
never tells it of more than 0.1 s, so a game that needs fewer turns sleeps in its own `step`. `live_alone_test.kon` holds both.

### Verify

```powershell
node v2/engine/live_test.js --studio
```

(a) a new starter rehearses headless (exit 0, save/load round trip); (b) an edit swaps in place with the clock and
score kept, and a field added to `World` is carried over through save/load; (c) a syntax error keeps the game running,
the banner is checked in a picture of the window, and the fix swaps in again; a touched shader is read again;
(d) `live_core_test.kon` under ASan and with zero live allocations (`acct_run.js`); (e) the old scene editor `KonEditor.exe --smoke`.

Measured 2026-12-15 (Intel Arc 130T, hidden 1280 × 720 window, debug game library): first build 0.8 s; background
rebuild 0.8–1.8 s with the slowest frame meanwhile 8–20 ms; in-place swap 38–61 ms; state-shape migration 310–470 ms
(the App and scene are made again: shaders, mesh page, font); frames mean 4.7 ms, p99 9 ms. Core test: ASan clean,
allocs 77 = frees 77, live 0.

Gaps: a first build that fails ends the host with the message printed (no window yet to show it); a panic inside the
game library ends the host; a migration costs one visible hitch of about 0.4 s; the watch uses Windows file times
(`GetFileAttributesExA`); a hidden window is paced at about 4 ms a frame (unpaced, the driver's queue filled and
stalled for 800 ms); a model must fit one mesh page of 65,536 corners; the screenshot hook (`OUT/shot`) is for tests.
