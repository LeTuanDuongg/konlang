# KonRender fidelity: skies, materials, film, fog, path tracing

What the renderer gained on top of KonRender-NG and KonRender-AAA. Every feature is a bit in `Renderer.flags`, off by
default; with none set a frame equals the one before this work (`golden_m3.txt` is unchanged).

| Flag | What it does | Knobs on `Renderer` |
|---|---|---|
| `FLAG_ENV` | Lights the scene from an HDR map: irradiance, prefiltered reflections, the sky behind, every ray that leaves | `set_environment(map)`, `env.intensity`, `env.turn`, `env.glow`, `sky`, `ground` (tint of procedural maps) |
| `FLAG_AGX` | AgX instead of ACES | `punch` 0..1 |
| `FLAG_DOF` | Bokeh depth of field | `focus` (distance), `aperture` (blur in pixels at infinity) |
| `FLAG_LENS` | Vignette and colour fringes | `vignette`, `aberration` |
| `FLAG_VOLUMETRIC` | Fog with sunbeams, also in reflections; ray-traced or cascade shadows | `fog[0]`: `density`, `falloff`, `g`, `albedo`, box `low`..`high`; `albedo.w` and `low.w` where it begins and over how far it thickens, `high.w` how dark shaded air is |
| `FLAG_DENOISE` | SVGF on the diffuse light, and a filter of its own on reflections and glass | `sv.cells` |
| `FLAG_PATHTRACE` | Adds up real light paths while nothing moves (needs `FLAG_RT`) | `path_spp`, `path_limit`, `path_filter` (0: plain mean) |

Materials need no flag: wrap a draw and add the item.

```kon
rn.add_item(edit sc, first, rn.coated(rn.material(red, zero, half, black, zero), one, 0.05 as f32))   // lacquer
rn.add_item(edit sc, first, rn.filmed(steel, one, 1.45 as f32, 420.0 as f32))                         // oil sheen
rn.add_item(edit sc, first, rn.glass(clear, 0.02 as f32, 3.0 as f32))                                 // a prism; casts a spectrum
```

Stone, concrete, brick and marble for what is large and still (`surfaces.kon`): cover items while the scene is built, attach
the textures once. Reflections and the path tracer see them too.

```kon
sf.cover(edit scene, 0, sf.TRAVERTINE, 4.0 as f32)               // item 0, four units to the repeat
let surfaces = sf.attach(view dev.gpu, edit r)                   // after the renderer is made; sf.free() after it is gone
```

A sky, from nothing or from a Radiance file:

```kon
let sky = ev.procedural(512, 256, sun, 1.0 as f32, 0.15 as f32)   // daylight, and a little neon studio
let lit = rn.set_environment(edit r, view dev.gpu, view sky)
let file = ev.load_hdr("studio.hdr")                              // Result<EnvMap, i32>
```

`extras.kon` builds scenes: `lathe_mesh`, `tube_catmull_rom`, `extrude_poly_bevel`, `instanced_scatter`, `OrbitCamera`,
`screen_ray` and `pick_item`. `gallery.kon` shows every material; `rtx_arena.kon` is playable (P path traces, F6 - F9 and
L switch the features).

## How it is put together

- `passes/*.kon` hold the lighting passes and the path tracer once; each lighting pass is compiled twice, with and without environment map and extended
  materials. Frames that use neither run the smaller shader.
- The reflection pass has a third version, `rt/rt_reflect_deep_comp.kon`, for frames with fog or surface textures.
- Reflections and glass (`rt/reflect_temporal_comp.kon`, `rt/reflect_spatial_comp.kon`): last frame's light, found by the surface's
  motion or the mirrored point's, then three small blurs as wide as the surface is rough. Roughness up to 0.04 is never
  blurred; a clearcoat counts by its own roughness.
- Depth of field has two layers: what is behind the focus, and what is in front of it with the share of each pixel it covers.
- Bindings 20 - 24 of set 0 are the environment map, its block, the materials buffer, the fog and the surface textures. A
  surface's material record number is the alpha of the G-buffer's normal target.
- Instance records are 36 floats; the first 24 are as they were, the last four the surface texture.
- `rt/rt_caustic_comp.kon` sends 192 x 192 photons a frame from the sun through dispersive glass onto the pixels that see
  where they land. Each has its own colour of the spectrum. A still picture may ask for more in `rt_cell[0].photons`; the pass costs in
  proportion to the square of that number. Such glass blocks the direct sun; other glass still casts no shadow.
- The path tracer keeps raw sums. Only what is shown is filtered, by the estimated error of each pixel, so the filter
  fades as samples add up.
- `draw_still(gpu, r, bands)` gives still pictures a path tracer of their own (`rt/rt_path_still_comp.kon`), so games pay nothing for it. Leaves
  (`rn.foliage`) pass about half of the light on, a little yellower. The fog on the camera's own ray is lit at four points a sample, for smooth
  shafts. With `stained` the plain panes colour the sun that comes through them, on surfaces and in fog. Each sample is drawn in `bands` strips, one a
  frame, so that no single submission holds the GPU for long; only a frame that adds no sample (`path_limit` reached) shows the whole picture.

## Still pictures

`stills.kon` draws a picture with the path tracer, without a window: `stills OUT.png glade|garden|hall|prism [WIDTH HEIGHT
[SAMPLES [SECONDS]]]`. A wood in the evening sun (`glade.kon`), a winter garden behind a stained window (`garden.kon`), a stone
hall and a prism's spectrum in a dark room; the plants of the first two are in `flora.kon`. Judge a picture from 100 samples a pixel
on; foliage in sunbeams wants several hundred.

## Limits

- What a reflection shows has one light sample and a guess for further bounces: a mirror facing a dim room looks darker than in
  the path traced picture. A mirror settles over about 30 frames; while the camera moves, soft shadows in it are grainy, since
  blurring would cost its sharpness.
- Behind glass the filter follows the glass, not what is seen through it, so fast movement there leaves a short trail.
- Surface textures are read without their own bumps, and the light that bounces off a covered surface has its mean colour.
- Caustics are not seen in reflections or after a bounce, and only dispersive glass casts
  them (at most eight items).
- Without `FLAG_GLASS_SSR` ([ENGINE.md](ENGINE.md)) the raster path shows only the environment in and through glass, bent as by a
  ball, not the scene behind it; without an environment map glass is then a plain white surface.
- Up to 16 glowing items are sampled directly by the path tracer; more are found by its bounces only and take longer.

## Dynamic diffuse GI and meshlet LOD

All three flags are off in `FLAG_ALL`.

- Use `FLAG_RT | FLAG_DDGI` on a hybrid renderer. **I** toggles DDGI in the RTX arena.
  `rt_hybrid.frame` prepares probes automatically. In a custom frame loop, call
  `rn.prepare_probes(edit r, view gpu)` after `rn.update` and before recording, once the previous frame has retired.
  The path tracer takes precedence while active.
- For water, attach a `water.surface` pool with `water.attach` before creating the hybrid renderer.
  Call `water.step` each frame. Use `FLAG_RT | FLAG_OCEAN | FLAG_DDGI` with `DETAIL_WATER`
  for capillary waves on reflection and refraction rays. Pro passes preserve the traced result.
  Cover the reflected geometry and submerged receivers with the probe grid. Secondary diffuse
  hits blend from environment fill to visibility-weighted probe radiance as confidence rises.
  Only geometry in the ray-query acceleration structure can appear as a hit. Misses use the
  environment. The primary surface still comes from the G-buffer.
- `r.probe_grid` sets the first probe's world-space origin, uniform spacing, counts per axis
  (2–256, at most 16,384 total), and hysteresis (default 0.8). Cover the surfaces that should receive bounce.
  Moving the grid clears history. The GI pass blends in the regular ray-query estimate near the boundary and
  during warmup. A quarter of the probes update each frame with 64 rays each. Trace, integration and sampling
  run in order on the frame's compute-capable queue. No separate queue or CPU readback is required.
- `extras.meshlets` takes a world-space indexed mesh, parent center and switch distance. It uses the streaming
  quadric simplifier to produce the second level. For authored levels, append pairs to `meshlets.batch()`
  with `meshlets.pair`. A nonpositive distance keeps the full mesh. Use `rn.renderer_meshlets` to render a
  batch in the raster scene. It uses the M4 material and world-space transforms. `FLAG_MESHLETS` selects
  distance-based LOD per parent. `FLAG_GPU_CULL` enables frustum, normal-cone and two-pass Hi-Z rejection.
  With both off the batch draws all fine clusters.

## Checks

`node v2/engine/render_ng/phase1_test.js KON CLANG` builds the release tests. Put `spirv-val` on PATH or
set `SPIRV_VAL`, and install the Khronos layer or set `VK_LAYER_PATH` to its manifest directory.
The tests need ray queries and write PNGs to `target/render_ng/shots/`. The benchmark uses 16 warmup frames
and 32 timed frames per mode. CPU time includes submission and waiting for completion.

## Graphics Pro II

Use `rn.renderer_pro(view gpu, width, height, format, tier, take scene, particleCount)` to allocate
the extra passes. Tier 0 leaves the new bits off. The original constructors and `FLAG_ALL` keep
their defaults. Set `r.flags` before drawing. `rn.apply_tier(edit r, tier)` replaces the preset
without resizing existing buffers. Recreate the renderer to change resolution or particle capacity.

* `TIER_MOBILE` uses 67% internal dimensions, short cascades, a 16,384 particle cap, TSR, AgX,
  bloom, film effects, MSDF and toon. `TIER_BALANCED` uses 80% and adds atmosphere and SSS
  in place of MSDF and toon. `TIER_RTX` uses native dimensions. Use `rt.open_rt()` and attach
  `hy.hybrid(view dev, edit r)` for ray queries. None of these presets enables path tracing.
* `FLAG_ATMOSPHERE` integrates a sky lookup table with approximate higher orders of scattering.
  Set `r.sun` to a unit direction and positive intensity. `FLAG_CLOUDS` marches a quarter-size
  image, reprojects the previous layer and attenuates the composited scene, including fog.
* `FLAG_VSM` requests receiver pages every frame. The physical pool holds 1024 pages of
  64 × 64 depths across four virtual cascades. Unallocated pages are unshadowed.
  `FLAG_SSS` selects diffusion and transmission on `rn.skin` and `rn.foliage` draws.
* `FLAG_RIBBONS` enables particle simulation and a single instanced billboard and trail draw.
  `FLAG_TERRAIN` enables procedural clipmaps, relief shading, a projected decal and indirect grass.
  `FLAG_OCEAN` uses the CPU inverse FFT and wake grid with GPU wave displacement.
  Use `water.surface`, `water.attach`, `water.disturb` and `water.step` for basin geometry and wakes.
  Foam uses basin edges and curvature.
* `FLAG_TSR` uses temporal reconstruction with adaptive sharpening. `FLAG_FILM` groups
  half-resolution GTAO, histogram exposure, velocity blur and 16³ grading.
  `FLAG_MSDF` uses a world label set by `msdf.label` from a rasterized font mask.
  `FLAG_TOON` quantizes lighting and draws screen-space edges.
* Call `surfaces.cover` before construction and `surfaces.upload_mobile` after. Supply a
  512 × 2048 column with ten mip levels, largest first. Use empty byte lists for unavailable
  encodings. The mobile preset tries ASTC 6×6, ASTC 4×4, ETC2 RGBA, then RGBA8.
  Each compressed level must encode the whole column, including rows crossing a block boundary.

On Windows run `node v2/engine/render_ng/pro_test.js KON OWN_EMIT CLANG` with the Khronos
layer and validator installed. This uses Arial, saves images in `target/render_ng/shots/`
and compares native and scaled GPU times after 16 warmup frames over 32 timed frames.
Run suites sequentially since shader builds and the live reload test share output files.

### Decals and colour tables

* **Decals** (`decals.kon`) paint signs, stains, scorch marks or runes onto whatever lies in their box, before it is
  lit. `renderer_pro` and `game_setup()` have room for the newest 256: `r.decals.all.add(dc.decal(point, normal, turn,
  half_width, half_height, colour))`. `rn.set_decal_map` gives them pictures; `bump`, `glow`, `rough` and `metal` do
  the rest. Rays that meet a surface off the screen do not see them, and what walks through a box is painted too.
* **Colour tables** (`lut.kon`) are `.cube` files of 2 to 64 steps over 0 to 1. `rn.set_grade(edit r, view gpu, view
  look)` works on every renderer after ACES or AgX; `r.grade` is how much, `lut.plain()` takes it away.

* **Looks by knobs** (`look.kon`): `rn.set_grade(edit r, view gpu, view look.table(look.ready(look.DUSK)))`, or a
  `Look` of your own: warmth, tint, contrast, saturation, middle, a tint in the dark and in the light.
* **Grains** (`grain_shared.kon`) are materials worked out in the item's own space, without a picture or a seam:
  `sf.grained(edit sc, item, gr.WOOD)` for one that looks like the thing (also VEINS, RUST, EARTH, PEBBLES, HAMMERED,
  LEATHER, BRUSHED), `sf.grain(...)` with your own colour, size and depth. Rays and mirrors show their colours, not
  their hollows.

### Edges, the open film and the lens

* `r.smooth` is `NONE`, `FXAA` or `SMAA` (`smooth_shared.kon`), used while FLAG_TAA and FLAG_TSR are off. A scale of 200
  draws twice as wide and high and shrinks (SSAA). On `stage.kon` the player chooses all of it with F2.
* `r.shutter` is how much of a frame's time the film is open: 0.5 is a film camera. What moves is drawn out along its
  way (`shutter_shared.kon`); a still picture stays the same to the byte.
* `r.flare`, about 0 to 2, gives lens flare from what is very bright. It needs FLAG_BLOOM.
* Frame Warp (`frame_warp.kon`), after what Nvidia tells of Reflex 2; how theirs works inside is not published. When a frame is
  done the mouse is asked once more, and the picture is turned to the newest view just before it is shown. Places the turn lays
  open come from earlier frames, or are guessed where none has shown them. A carried thing, the cross and the words stay in place.
  Only looking about gets fresher, not walking or shots. A game on `stage.kon` sets `Stage.look` in each step; the player turns it
  on with F2 (off by default). `konrender.kon` does not have it yet. On an Arc 130T at 1540 x 941 the view was about 1 ms old
  when the picture was done instead of 15 to 32, for 1.6 to 2.8 ms more of the card; not yet tried by hand in a real window.
  `frame_warp_test.kon` of the material table holds it against the true picture.

`after_test.kon`, `grain_test.kon` and `look_test.kon` check these. `decals_test.kon` and `lut_test.kon` check both on the card; `faults KON` plants their faults. `gate_test.js` runs them.

### Surface detail on the Pro graph

`Renderer.detail_flags` defaults to zero. The separate word keeps all 32 existing
feature bits intact. Set it on a renderer created with `renderer_pro`.

```kon
r.detail_flags = rn.DETAIL_FOLIAGE | rn.DETAIL_WATER | rn.DETAIL_LIGHT
```

* `DETAIL_FOLIAGE` bends standard untextured `rn.foliage` draws about local
  Y = 0 with previous-frame wind for velocity. Use a local origin at the root.
  `FLAG_TERRAIN` grass draws five three-segment blades per visible clump.
  The normal target's fourth channel stores -2 for foliage and -3 minus
  normalized blade height for grass. It feeds backlighting and tip shading.
* `DETAIL_WATER` with `FLAG_OCEAN` marks water draws with -5. The shared
  surface lighting shader combines capillary slopes, directional specular,
  Fresnel reflection and a depth trace against prelit pixels. The underlying
  radiance survives missed traces. Occluded or off-screen geometry can be
  missing from reflections.
* `DETAIL_LIGHT` uses short sun visibility rays and twelve depth samples
  for local occlusion and approximate diffuse bounce. These screen-space
  estimates are limited to the visible camera buffer. The foliage deformation
  affects the primary untextured G-buffer pass, leaving shadow and ray-query
  geometry static.

### Lake showcase (Windows Vulkan)

Run from the checkout root so the program can find `target/render_ng/*.spv`.
Use `node v2/engine/render_ng/build_shaders.js KON`, then
`KON build v2/engine/render_ng/pro_demo.kon --release -o target/render_ng/pro_demo.exe --link v2/gpu/vulkan-1.def v2/lib/sys.c`.
Start `target/render_ng/pro_demo.exe` with no argument for the interactive scene.
Space cycles through three cameras. The arrow keys steer the sun. Keys 1 through 5
toggle clouds, waves, terrain, fireflies and depth of field. Key 6 toggles all three
shared detail features for comparison. Escape exits.

The demo generates all geometry at startup. The shoreline function in `terrain.kon`
places trees, stones, reeds and grass and estimates the water column. The demo
selects its own horizontal lighting pass for the lake material palette. It traces
the reflected view through screen depth and falls back to procedural mountains
and sky where the depth buffer has no hit. Off-screen trees can disappear in
reflections. The mountains are a distant height field. They do not cast shadows
into the foreground. The light shafts use screen depth.

Arguments 1, 2 and 3 run fixed-time captures of the corresponding camera.
`pro_test.js` exercises all three, checks output dimensions, luminance range
and the indirect draw count, and saves `target/render_ng/shots/lake_0.png`
through `lake_2.png`. Reported GPU time covers 64 frames after 85 warmup frames
at native 1280 × 720. It excludes screenshot readback and presentation.

The Android sample uses Render-NG BRDF math on the CPU and presents the canvas via a Vulkan
swapchain. Build with `node v2/android/build.js apk v2/engine/render_ng/android_sphere.kon target/render_ng/ProSphere.apk --abi arm64-v8a,x86_64 --id dev.konlang.prosphere --controls pad --vulkan`.
This checks the presentation host independently of the Windows deferred graph.

`node v2/engine/render_ng/fidelity_test.js KON OWN_EMIT CLANG` runs the fidelity suite; `aaa_test.js` and `test.js` cover the
renderer underneath. It uses Khronos `spirv-val` and the Khronos validation layer when it finds them (`SPIRV_VAL`,
`VK_LAYER_PATH`, or an installed Android SDK) and says so when it does not.
