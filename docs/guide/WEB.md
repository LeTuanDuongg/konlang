# Kon programs in a browser

```text
> kon build --target wasm32 --web src/game.kon -o site --release
> kon play --web
```

The first makes a folder that any static server can give out: `index.html`, `app.js` and `app.wasm`. The second builds the program, serves it at `http://127.0.0.1:8642/`, and builds it again when a source changes; the page then loads again, and a build that fails is shown over the old page. `kon play --web` takes a project of `kon new`, a folder with `game.kon` or `main.kon`, or a `.kon` file, and the options `--port`, `--seconds` and `-o`. It puts its files in `build/web`.

Nothing has to be set up in a program. Both games of `kon new` run as they are.

## What runs

- **A game of `kon play`**: a module with `pub func init(): T` and `pub func step(state: edit T, dt: f64)`, and `pub func render(state: view T)` when it wants one call for each picture. `std/play.kon` works as in the native host: the same keys, the frame given to `play.present`, events, inspector rows and numbers. Hot reload with the state kept, `save`, `load` and `onReload` are for the native host; here the page starts again.
- **The same with [`std/web.kon`](../../v2/lib/web.kon)**: a 2D canvas with rectangles, circles, lines, text and pictures; WebGL2 under it with programs, buffers, textures and uniforms; tones and samples; keys, mouse and wheel. [`orbit.kon`](../../v2/compiler/tests/fixtures/web/orbit.kon) is a small example.
- **A program with `func main(): i32`**: it runs once, and what it prints appears in the page and in the console.

## WebGPU

`std/web.kon` also has WebGPU, for work on the graphics card and for drawing. Shaders are WGSL text: browsers take no other shader language. `kon build x.kon --target wgsl` makes it from a shader written in Kon ([below](#a-shader-written-in-kon)). Everything is named by a number from 1; 0 is nothing, and a call given 0 or the wrong kind of number does nothing.

| Function | What it does |
|---|---|
| `gpuReady(): bool` | whether the browser gave a device; without one every other call does nothing |
| `gpuBuffer(bytes, usage)` | a buffer filled with zeros; `usage` adds up `STORAGE`, `UNIFORM`, `VERTEX`, `INDEX`. Every buffer can be written and read back |
| `gpuWrite(buffer, offset, List<f32>)`, `gpuWriteWords(..., List<u32>)` | writes from byte `offset`, a multiple of 4; what does not fit is not written |
| `gpuShader(wgsl)` | a shader module; the browser prints what is wrong with it |
| `gpuCompute(shader, entry)` | a compute pipeline, with the bindings the shader declares |
| `gpuRender(shader, vertex, fragment, sizes, blend)` | a render pipeline of triangles on the canvas; `sizes` are the f32 counts of the vertex inputs at locations 0, 1, ... in one buffer, empty when the shader makes its corners |
| `gpuBind(pipeline, group, List<i32>)` | binds buffers to `@group(group) @binding(0)`, `@binding(1)`, ... |
| `gpuDispatch(pipeline, bind, x, y, z)` | runs x*y*z workgroups |
| `gpuFrame(r, g, b)`, `gpuDraw(pipeline, bind, vertices, count, instances)`, `gpuDrawIndexed(..., indices, ...)`, `gpuPresent()` | one picture: cleared, drawn, shown |
| `gpuRead(buffer, offset, bytes)` | starts reading a buffer back; gives a ticket |
| `gpuReadDone(ticket, edit List<f32>)`, `gpuReadDoneWords(..., List<u32>)` | 1 when the bytes were copied into the list, 0 while they are on the way, -1 when the read failed |
| `gpuFree(thing)` | lets go of a buffer, shader, pipeline or binding |

A browser gives a device and the bytes read back only later, never during a call, so the page asks for the device before the program starts, and a read is collected in a later step: [`gpu_sum.kon`](../../v2/compiler/tests/fixtures/web/gpu_sum.kon) adds 65,536 numbers on the card and checks the sum, and [`gpu_triangle.kon`](../../v2/compiler/tests/fixtures/web/gpu_triangle.kon) draws a turning triangle. WebGPU draws on the canvas WebGL2 would use, so a program uses one of the two; the 2D canvas stays over both. There is no depth buffer or texture yet.

### A shader written in Kon

```powershell
kon build triangle_vert.kon --target wgsl -o vert.wgsl
kon build triangle_frag.kon --target wgsl -o frag.wgsl
```

The same source that becomes SPIR-V for Vulkan becomes the browser's text. Put the two texts one after the other into the text for `gpuShader`, between `"""`; no name is in both. The functions to start are `vertex_main`, `fragment_main` and, for `@compute`, `compute_main`:

```kon
let pipeline = web.gpuRender(web.gpuShader(TRIANGLE), "vertex_main", "fragment_main", view sizes, false)
```

Bindings and locations are those of the source, and the picture is the same side up as under Vulkan. What a browser cannot do is refused with `K2-WGSL-001` and the reason: rays, 64-bit floats, a picture that one shader both reads and writes. `gpuBind` binds buffers only, so shaders with pictures have to wait for textures in `std/web.kon`. A buffer the shader never uses has no binding, and `gpuBind` then fails with a line on the page. The rules are in the [spec](../KON_V2_SPEC.md#26240-shaders-for-browsers---target-wgsl-2026-12-25).

The JavaScript behind these functions (`kon_webgpu.js`) is added to `app.js` only when `app.wasm` imports one of them; other bundles stay as they were. The browser reports a wrong use later than the call, as a line `kon: webgpu: ...` on the page.

`--link` takes C files that need no C library. Files, the network, threads and `std/sys.kon` are not there: a program that calls them does not link, and the error names the function. Pointers are 32 bits, so a program has at most 4 GiB of memory, and one allocation at most 2 GiB.

A step is always 1/60 s. After a pause the page catches up by at most a quarter of a second.

In Node, or a test, `app.js` is a module: `new KonHost({ print, gl })`, `await host.load(bytes)`, `host.start()`, `host.step()`, `host.render()`, `host.stop()`. `host.input` fixes a step's input, `host.calls` has what was drawn on the canvas, and `host.frame` the last picture. For a program with WebGPU, `host.load(bytes, gpu)` takes a stand-in for `navigator.gpu`. [`tests/web.js`](../../v2/compiler/tests/web.js) shows all of it.

## Kon makes the WebAssembly, or a Clang

Kon writes the `.wasm` itself, with its own optimizer and a runtime in Kon (how, [spec §26.220](../KON_V2_SPEC.md)). `std/play`, `std/web` and `std/simd` work there, the last with the vector instructions of the browser (SIMD128).
A trap prints its place and the values its check failed with, as on Windows: `trap: index out of bounds at game.kon:4`, and under it `index 67, length 64`. With `--release` it only stops the program.

A Clang makes it when `KON_WASM_CC` names one, when the one in `KON_CC` can, when `--link` brings C or objects, and in a Kon without `runtime/web/kon_web.ll` beside it. The Clang packed with Kon has no WebAssembly code generator.
Then `--web` looks for one that has, with `wasm-ld.exe` beside it, in this order: `KON_WASM_CC`, `KON_CC`, a `wasm/bin` folder of the toolchain, the Android NDK (`ANDROID_NDK_HOME`, then the newest in Android Studio's folder) and `Program Files/LLVM`. No WASI sysroot is needed: [`runtime/web`](../../v2/runtime/web) has the memory, printing and few C functions a program uses.

The `.wasm` alone, without the page:

```powershell
kon build --target wasm32-web --kon-opt src/game.kon -o site/app.wasm
```

## The server

`kon play --web` listens on 127.0.0.1 only. It answers `GET` and `HEAD` for the three files and one address the page asks for new builds, and nothing else, so no request can name another file. A request whose `Host` is not `127.0.0.1` or `localhost` with its port gets 403: a page elsewhere that points its own name at this computer cannot read the program. It ends with the command that started it. It is for trying a program, not for giving it out.

The page's content policy allows scripts from its own folder only.

## What was measured

`node v2/compiler/tests/web.js KON CLANG` passes with Kon's own WebAssembly, on 2026-12-25 in Edge with an NVIDIA card: `app.wasm` with `--release` has 8,749 bytes for the 2D game, 93,019 for the 3D one, 7,741 for the WebGL2 demo, and 5,112 and 4,371 for the two WebGPU programs.

The same, on 2026-12-16 with Clang 19 of NDK 28.2 and Edge:

- A program that prints 4,536 lines of integers, texts and floats of any bits gives the same lines on Windows and in JavaScript, at O0 and with `--release`. Only the kind of a NaN, which Windows adds as `nan(snan)`, is left out.
- After 240 steps of the same input both games have the state hash and numbers they have under `kon play --headless`. `+ - * /` and square roots are the same everywhere; `sin`, `pow` and the like come from the browser and may differ in the last bits.
- With `--release`, `app.wasm` has 8,499 bytes for the 2D game, 33,554 for the 3D one and 8,746 for the WebGL2 demo, whose whole bundle is 39,480 bytes.
- In headless Edge the demo's cube is drawn, a click changes its colour, and a saved change appears. Only Edge was tried.
- WebGPU, on 2026-12-20: in headless Edge on an Intel Xe-LPG the sum of `gpu_sum.kon` is equal to the processor's, and `gpu_triangle.kon`'s pixels are the triangle's and the clear colour. In Node the same programs run against a stand-in device. With `--release` their `app.wasm` has 5,550 and 4,547 bytes and `app.js` 40,466; a program without WebGPU keeps the 29,712-byte `app.js`.
