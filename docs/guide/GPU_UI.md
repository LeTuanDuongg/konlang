# GPU UI: desktop apps drawn by Vulkan, in Kon

The widgets of [`ui_widgets.kon`](../../v2/lib/ui_widgets.kon) drawn by the GPU in a native window, at the monitor's own scale. Roadmap item 1, Phase 6 (QUEUED_SPECS). Everything is Kon, the shaders too; Windows only for now.

## The parts

| File | What it does |
| --- | --- |
| [`v2/gpu/gpu_ui.kon`](../../v2/gpu/gpu_ui.kon) | `Glyphs`: a monospaced system font (Consolas, else Courier New or DejaVu Sans Mono) drawn into an atlas at 13 px × scale, so text is drawn at its real size, not stretched. `theme_for`: a theme for a scale. `Batch`: a frame's draw list as quads, one draw call. `Screen`: a Win32 window and swapchain that reads the mouse, keys, typed text and the window's DPI, and shows a batch each frame. `render_cpu` and `render_batch`: the same batch on the CPU and offscreen on the GPU, for tests |
| [`v2/gpu/shaders/ui_paint.kon`](../../v2/gpu/shaders/ui_paint.kon) | The pixel: a rounded rectangle, ring or soft shadow from its signed distance, or a glyph from the atlas; and the quad's clip rectangle. The fragment shader and `render_cpu` both call it |
| [`v2/lib/ui_widgets.kon`](../../v2/lib/ui_widgets.kon) | New: `Theme.charW`, `charH`, `radius`, `shadow`; `Ui.dt` for smooth scrolling and `Ui.animating`; mouse click and drag selection in `textInput`, which also slides long text and shows its label when empty; `beginArea`, `labelBytes`, `selectable`, `splitter`, `graph`; `DrawKind.Shadow`. A steady frame allocates nothing. With the default theme the output is as before |
| [`v2/gpu/ui_app/`](../../v2/gpu/ui_app/) | Kon Inspector, the demo: a live profiler beside a file list of 100 000 rows (only the visible ones are laid out) and an inspector, in panels resized by two splitters, with a filter field, a rename field and a settings dialog |

Each widget command becomes one quad carrying its shape, colour and clip, so a frame is one draw call whatever it shows. The CPU cuts each quad to its clip rectangle, which does the scissor's work, and the shader tests the clip again.

## Run it

```text
kon build v2/gpu/ui_app/main.kon --release -o kon_inspector.exe --link v2/lib/sys.c v2/gpu/vulkan-1.def -luser32
kon_inspector.exe                    use it; --scale 150 forces a scale, --record run.kui keeps the input
node v2/gpu/ui_app/test.js KON CLANG target/v2-selfhost/own_emit.exe
```

`test.js` checks that the embedded SPIR-V (`ui_spirv.kon`, made by `build_shaders.js`) is current. Then at -O0 and `--release` it runs:

- **`check.kon`** (headless): layout in 18 cases, the replay, a change of scale and steady frames. The layout cases are 100%, 125%, 150% and 200%, two smaller windows, and the settings dialog with and without its open list. The rules are `kon_ui_assert_layout`'s, through `ui.layoutProblems`. The replay is a script of input written to `target/gui_app/script.kui` and played in a new app.
- **`check_gpu.kon`**: the GPU against the CPU, and the screenshots.
- **The window**: hidden, scrolling for 600 frames.

It also counts allocations at two frame counts and runs ASan at -O0 and -O2.

## Measured (2026-12-20, Intel Arc 130T, 165 Hz display at 125%)

The GPU was shared with another session's recordings, so frame times are noisy.

| What | Result |
| --- | --- |
| Release binary (`kon_inspector.exe`) | **366 080 bytes (0.35 MB)**, -O0 1.7 MB. Goal: 2-5 MB at most. Needs only Windows DLLs and `vulkan-1.dll` |
| Window, 600 frames of scrolling, `--release` | one frame every 6.06 ms on average (165 Hz, the display's rate), p99 7-9 ms; CPU per frame 0.16-0.17 ms average, p99 0.43-1.06 ms, about 1 090 quads |
| Same at -O0 | 164 Hz, CPU 1.16 ms average |
| Headless frame (app and batch, no GPU), `--release` | 0.12 ms average, 0.46 ms at most |
| Allocations in a steady frame | **0** (100 and 400 frames: 18 061 allocations both times); **0** live blocks at exit |
| GPU against CPU (`ui_paint` on both) | 0 pixels differ by more than 3 of 255; the largest difference is 1, at 100% and 150% |
| Layout | 18 cases, 0 faults |
| Replay | 72 frames, 72 checks of the widget tree, all equal, at -O0 and `--release` |
| Smooth scrolling | 3 wheel notches at 144 Hz: 9 px on the first frame, then 36 more frames (0.25 s) to 69 px |
| Change of scale | 100% to 150% while running: text 13 to 19 px high, glyphs made again, no layout fault |
| ASan | `check`, `check_gpu`, `ui_widgets_test`: clean at -O0 and -O2; the window app ran 200 frames under ASan too |

## Pictures

GPU renders, saved by `check_gpu.kon` (pixel for pixel what the CPU draws, within 1/255):

![100%](gpu_ui/inspector_100.png)

![150%](gpu_ui/inspector_150.png)

![The settings dialog at 150%](gpu_ui/settings_150.png)

## Not done, and limits

- **Windows only.** Linux (X11/Wayland) has neither window nor input code (Phase 5.1).
- **Monospaced text only.** Widgets measure every character as one cell. The font is not hinted and has no subpixel anti-aliasing, and characters the font lacks show its missing-glyph box.
- **Moving to another monitor:** the window's DPI is read every frame and the glyphs and theme follow it. The window keeps its pixel size, because Windows' suggested size (`WM_DPICHANGED`) never reaches us: the window procedure is `DefWindowProcA`. Tested by changing the scale in the settings and with `--scale`, not by moving a window between two monitors.
- **Replays:** `--record` keeps a person's input and `check.kon` plays such files. The automated test plays a scripted file, not a recorded one. The Win32 input path itself (`gpu_ui.poll`) is not exercised by any test, because that would move the user's mouse.
- **Not built:** copy and paste, double-click to select a word, image quads with textures (they draw as their tint colour, as before), and idling when nothing changes (the app draws every vsync).
- **`kon play` games** take `std/ui_widgets.kon` from the compiler folder's copy, which does not have these changes yet. Run `v2/compiler/tests/ui_replay.js` again after the next compiler switch.
- **Location:** the spec names `v2/lib/gpu_ui.kon`; the file is `v2/gpu/gpu_ui.kon`, beside the Vulkan modules it uses.
