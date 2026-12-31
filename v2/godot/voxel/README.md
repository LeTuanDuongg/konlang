# Voxel stress benchmark

`terrain.kon` owns terrain cells, a reusable face mask and a bounded
quad arena per chunk. It merges exposed rectangles by axis, sign, plane
and material. Chunks currently treat neighbors beyond their individual
boundaries as air. `buildPair` gives each closure exclusive access to its
chunk and joins before the caller reads the meshes. The existing
`scopedJoin` backend runs the first closure on a worker and the second
on the calling thread.

```text
node v2/godot/voxel/headless_test.js COMPILER CLANG OWN_EMIT
```

The headless run checks empty and solid chunks, merging adjacent voxels
and preserving different materials. On Windows, 96 iterations built 192
seeded chunks with checksum `963849` at O0/O2. ASan and allocation
accounting passed in both modes with zero live blocks and bytes at exit.
Both Android ARM64 ELF variants cross-linked.

`stream.kon` expands each quad into four lanes in a three-column SoA table,
translates the lanes with SIMD and emits six vertices into a reusable frame
arena. It uploads one typed vertex slice to an `ArrayMesh` surface per frame,
checks that Godot reports the expected vertex count and displays the mesh with
a fixed camera. The upload copies into Godot-owned storage before returning.

```text
node v2/godot/build.js v2/godot/voxel/stream.kon PROJECT_DIR
godot --headless --path PROJECT_DIR --import
godot --headless --path PROJECT_DIR --quit-after 500
```

`PROJECT_DIR` contains a copy of `project.godot` and `voxel.tscn` from
this directory. The existing Godot test runner creates this copy and checks
the completion message.

On Windows Godot 4.7.2 headless, the bridge uploaded 24,522 vertices in
96 frames. One run measured 41 ms of CPU-side work across the 96 updates,
with a 1 ms maximum at the timer's 1 ms resolution. This covers terrain,
meshing, staging and Godot API calls in headless mode. The same extension cross-linked for Android
ARM64. Native Android timing remains open.

## Windows renderer and memory checks

```text
node v2/godot/voxel/render_test.js REPORT_JSON OWN_EMIT
```

Set `KON`, `KON_CLANG` and `GODOT` to the compiler, Clang and Godot Windows
console executable. Three Windows Godot 4.7.2 runs on Intel Arc 130T used
OpenGL at 640×360 with VSync disabled. Each completed the 96-frame workload.
After ten warmup intervals, the median frame-post-draw interval was
0.72–0.80 ms and p95 was 1.09–1.14 ms. These intervals measure elapsed time
between render callbacks, including CPU and render work. They do not measure
GPU execution in isolation. The target at 60 FPS is 16.67 ms per frame.

The O0/O2 renderer runs also passed ASan for the Kon IR and C extension,
including the bridge. Test-only accounting redirects both sets of
allocations through the Kon counters. Both modes had 110 allocations,
110 frees and zero live blocks or bytes at exit. Windows LeakSanitizer
and the Godot engine's internal allocator were outside this measurement.
Raw renderer results

## Windows burst retention

```text
node v2/godot/voxel/burst_test.js COMPILER CLANG REPORT_JSON
```

Seven fresh processes each built and released 32, 128, 32 and 128 resident
chunks. The 128-chunk bursts raised private commit by 25.87–25.88 MiB over
the pre-burst reading. Post-release commit was 7.09–7.10 MiB above that
reading. After every burst the small-block live count was zero and the
allocator retained 1 MiB in small-block chunks. Process private commit
also captures large quad buffers and the Windows heap. These are headless
process measurements. Raw samples
