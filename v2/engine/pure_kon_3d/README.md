# Kon-only toon voxel demo (Track G4)

A low-resolution 3D voxel island, drawn entirely by Kon: the host program, the vertex and fragment shaders and
two compute shaders are `.kon` files. There is no C, GLSL or HLSL here; the shaders are lowered from the typed IR
by `kon build --target spirv` ([spirv_ir_v2.kon](../../compiler/spirv_ir_v2.kon)), and Vulkan is called from Kon
through [vk_compute.kon](../../gpu/vk_compute.kon), [vk_render.kon](../../gpu/vk_render.kon) and
[vk_window.kon](../../gpu/vk_window.kon).

## The frame

1. [terrain.kon](terrain.kon), a compute shader, builds a 24 x 24 height field of voxel columns (height and
   material per column) with integer arithmetic.
2. [voxel_frag.kon](voxel_frag.kon) casts an orthographic ray per pixel through the voxels (Amanatides-Woo
   traversal over the `world` texture), colours the face it hits from the 8 x 8 tiles of
   [assets/atlas.png](assets/atlas.png) (loaded with std `image.kon`), lights it in three cel bands and quantizes
   each channel to six levels with a 4 x 4 ordered dither. Its alpha names the surface it hit.
3. [outline.kon](outline.kon), a compute shader, draws a 1-pixel ink line wherever that name changes between a
   pixel and its right or lower neighbour, and packs the frame as RGBA8.
4. In a window, [present_frag.kon](present_frag.kon) shows that 160 x 120 frame scaled to the window.

The work is in [scene.kon](scene.kon), which the shaders call and which [demo.kon](demo.kon) also calls on the CPU
with `Texture2D` values pointing at the same bytes. The float steps use only addition, subtraction,
multiplication, floor and comparisons, which Vulkan rounds exactly as the CPU does, so the CPU and the GPU must
agree bit for bit. The demo checks that they do.

## Run

```powershell
node v2/engine/pure_kon_3d/build_shaders.js <kon.exe>
kon build v2/engine/pure_kon_3d/demo.kon -o demo.exe --link v2/gpu/vulkan-1.def -luser32 v2/lib/sys.c
demo.exe --png frame.png        # one frame on the GPU and the CPU, compared bit for bit
demo.exe --window 0             # the island turning in a window until it is closed or Escape is pressed
node v2/engine/pure_kon_3d/test.js <kon.exe> <own_emit.exe> <clang.exe>
```

`build_shaders.js` writes the shaders' SPIR-V into `shaders_spirv.kon`; the test fails when that file is stale.
`make_atlas.kon` remakes `assets/atlas.png`.

## Limits

- Windows only for the window path (`vk_window.kon` is Win32). The offscreen check needs any Vulkan 1.1 device.
- Khronos `spirv-val` was not installed on the development machine. The modules pass the structural check in
  [spirv_check.kon](../../gpu/spirv_check.kon) and run on the Intel Arc 130T driver.
- The window path re-uploads each frame from the CPU; it shows the frames, it is not a fast renderer.
