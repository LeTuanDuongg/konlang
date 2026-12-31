# v2/gpu — Track G Native Vulkan & SPIR-V Foundation

Self-contained Track G1+G2+G3 foundation for native GPU acceleration in pure KonLang:

**Trusted code, outside the memory-safety claim** (decision 2026-12-21, third attack, finding Q). The `v2/gpu` and `v2/engine/render_ng` modules use `unsafe` behind `pub` functions that look safe. Their handle and mapping types have `pub` fields, and functions such as `write_raw` take raw addresses. So a program that imports them can reach any memory without writing `unsafe`. Kon's memory-safety claim covers safe code and `std`, not these modules: a program that imports them trusts them as it trusts its own `unsafe`. Typed opaque handles and slice-based writes come with KonEngine E1 (KONENGINE.md).


- **`vk_abi.h` + `vulkan.kon` (G1):** `vulkan.kon` probes the Vulkan device, checks shader modules and compute pipelines, dispatches a compute shader and draws offscreen, all in Kon over the Vulkan loader (`vk_compute.kon`, `vk_render.kon`, linked through `vulkan-1.def`); it replaced `vk_bridge.c`. `vk_abi.h` remains as the C struct subset the bindgen ABI proof checks.
  - Dynamic runtime loader for `vulkan-1.dll` (Windows) / `libvulkan.so.1` (Linux) — zero Vulkan SDK link dependency.
  - Creates a live Vulkan 1.3 `VkInstance`, enumerates physical GPUs, opens a graphics+compute `VkDevice`, submits raw SPIR-V binaries to `vkCreateShaderModule` and `vkCreateComputePipelines`, dispatches live 1,024-thread GPU compute (`vkCmdDispatch`) with bit-exact CPU IEEE-754 FNV-1a readback verification, and executes a live offscreen Vulkan 3D graphics render pass (RGBA8 + D32_SFLOAT depth) encoding the hardware-rendered frame with Pure-2 PNG (`v2/lib/image.kon`).
  - Every C ABI struct in `vk_abi.h` is parsed by `v2/tools/port/bindgen_c.kon` and proven via Clang `-Wall -Wextra -Werror` `_Static_assert(sizeof/offsetof)`.
- **`std140_layout.kon` + `std140_proof.h` (G2):**
  - Verifies CPU/GPU `std140`, `std430`, and packed vertex layouts for Track M4 / Pure-4 Engine structs (`GpuPointLight` 32B, `GpuDirectionalLight` 32B, `GpuMaterial` 48B, `GpuUniformFrame` 112B, `GpuVertexPacked` 36B) plus negative layout-mismatch rejections.
- **Kon shaders (G2/G3):** every shader the engine, `gpu_smoke.kon` and the examples run is a Kon `@vertex`, `@fragment` or `@compute` function lowered from the typed IR by `v2/compiler/spirv_ir_v2.kon` (`kon build x.kon --target spirv`). `shader.kon` holds `Vec2`/`Vec3`/`Vec4`/`Mat4`, `FragCoord`, `Texture2D` with `sample2d`/`texel`, and the math, as Kon the CPU runs and as SPIR-V instructions on the GPU.
  - `shaders/` holds the realtime engine's shaders and the uniform block and toon lighting they share with the CPU (`engine_frame.kon`). `shaders/build_engine_spirv.js` compiles them (and gpu_smoke's) into `engine_spirv.kon`; `--check` fails when that file is stale.
  - `spirv_check.kon` is a structural SPIR-V check (header, layout order, ids, blocks, merges, entry-point interfaces, decorations, types); `examples/check_spirv.kon` runs it over `.spv` files. It is not Khronos `spirv-val`; the tests run that as well where it is installed (the Android NDK has one).
  - A shader may import modules and call generic functions: SHADER_MODULES.md.
  - The hand-built emitter `spirv_emitter.kon` is gone.
- **`gpu_smoke.kon` + `test.js`:** End-to-end verification across `O0`/`--release`/`--max-perf`, live Vulkan driver compilation, `acct_run.js`, and `asan_run.js`.
- **`multi_vk.kon` (X5.4):** the Vulkan device behind the GPU body of `@multi` functions (guide, `v2/compiler/tests/multi.js`).
- **`tile.kon` (X5.3):** tile programs: `@autotune(4, 8, 16)` makes one compute shader for each tile size and `tune` in `vk_compute.kon` finds the fastest on the device (guide, `v2/compiler/tests/tiles.js`).
- **`vk_engine.kon` + `vulkan_realtime.kon` + `vulkan_realtime_test.js` + `run_vulkan_3d.ps1` (G4):** Live Win32 `VK_KHR_win32_surface` + `VkSwapchainKHR` realtime 3D Voxel Arena rendered via 100% pure-Kon SPIR-V 1.3 shaders (`acct live_blocks=0`, `asan PASS`). The renderer (shadow map, cel-shaded world, ink outlines, HUD, sound) is Kon over `vk_window.kon`, `vk_render.kon` and `vk_compute.kon`, calling the Vulkan loader through `vulkan-1.def`; it replaced `vk_window.c`.
- **`v2/compiler/spirv_v2.kon` + `v2/compiler/tests/spirv.js` (G2/G3 CLI):** Native `kon build <shader.kon> --target spirv -o <out.spv>` & `kon check --target spirv` lowering `@shader(vertex|fragment|compute)`, `@workgroup`, `@std140`/`@std430`, `@binding`, `@location`, `@builtin` with pinned `K2-SPIRV-001..006` diagnostics.

## Verify

```powershell
node v2/gpu/test.js <kon.exe> <own_emit.exe> <clang.exe>
node v2/gpu/vulkan_realtime_test.js <kon.exe> <own_emit.exe> <clang.exe>
node v2/compiler/tests/spirv.js <kon.exe> <clang.exe>
node v2/compiler/tests/spirv_ir.js <kon.exe> <clang.exe>
node v2/gpu/shaders/build_engine_spirv.js <kon.exe> --check
```
