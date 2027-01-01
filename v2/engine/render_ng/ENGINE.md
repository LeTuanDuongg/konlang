# KonRender for games: characters, water, sparks, an overlay, and no need for ray queries

`renderer_game` is the hybrid renderer with the parts a game wants. `rn.game_setup()` asks for all of them; each costs its passes and
memory only when asked for, and the older constructors are unchanged.

```kon
var cast = gb.cast()
let loaded = gb.load("hero.glb")                                  // Result<Model, String>: why, when it cannot be used
let hero = gb.adopt(edit cast, (take loaded).unwrap())
gb.stand(edit cast, hero, 1.8)                                    // 1.8 units tall, feet at 0
let who = gb.spawn(edit cast, edit scene, hero)                   // before the renderer is made
let pool = wa.dig(edit scene, -5.0, 1.0, 3.0, 6.0, -0.1, 0.9, stone, sf.MARBLE, 1.6)
var r = rn.renderer_game(view dev.gpu, w, h, format, 75, take scene, true, rn.game_setup())
if dev.has_rt { hybrids.add(hy.hybrid(view dev, edit r)) }        // only with ray queries
sf.attach(...)   gb.attach(...)   wa.attach(...)   rn.hud_font(edit r, view dev.gpu, "", view sizes)
```

Each frame: `gb.play`, `gb.place`, `gb.update`, `wa.disturb`, `wa.step`, `rn.burst`, `rn.draw_*`, then `rn.update`; with a hybrid renderer
`hy.write_instances` and, in the command buffer, `hy.record_geometry`; then `rn.record`. `engine_demo.kon` and the `starter_rtx`
template show all of it. A frame allocates nothing.

| Part | Files | What to know |
|---|---|---|
| glTF characters | `gltf_bridge.kon`, `skin_shared.kon`, `page_shared.kon`, `hero_fixture.kon` | Base colour, normal, metal-roughness, occlusion and emissive pictures, in the G-buffer and where rays meet them. A compute pass bends the vertices into the one buffer that everything reads; the acceleration structures are refitted each frame and rebuilt every 32. |
| Overlay | `hud.kon` | `draw_panel`, `draw_frame`, `draw_text`, `draw_number` in output pixels, after everything else. `hud_font` takes up to four sizes; Vietnamese letters are in. |
| Pool | `water.kon`, `water_shared.kon` | One pool. Waves are stepped on the CPU (128 x 128) and evaluated by one function everywhere, caustics included. |
| Sparks, mist, drops | `fx_shared.kon` | `rn.burst`, up to 8 a frame, in a ring of `Setup.particles`. Sparks are also a mesh that rays and mirrored views see. |
| Mirrors without rays | `mirror.kon`, `FLAG_PLANAR` | Flat boxes with metalness over 0.9 and roughness under 0.08; the two largest in view, or the pool and one. |
| Glass without rays | `passes/light.kon`, `FLAG_GLASS_SSR` | Drawn after the rest, refracting the finished picture, colours apart when dispersive. |
| Rays by plain computing | `plain_rays.kon`, `plain_shared.kon`, `passes/plain.kon`, `passes/plain_glass.kon` | For every card: a compute shader walks boxes around the triangles, for what surfaces mirror, for the way through glass and, where the rays meet all of the scene, for how open a place is. `stage.kon` sets it up; elsewhere `build`, `attach`, `follow` before each frame and `free`. Not met: skinned items, pools, terrain, and the heaviest shapes above 600,000 triangles; those come from the screen where it shows them. |
| Light from surface to surface | `shaders/bounce_plain_comp.kon`, `passes/ddgi.kon`, `plain_rays.kon` | With rays by plain computing that meet all of the scene, no terrain in it. Up to 4096 probes in a grid over the whole scene, at least half a unit apart, a quarter of them each frame with 64 rays each; what they see is lit by the sun, the lamps and the probes themselves. Takes the place of the voxels. `gi_strength` 0 turns it off. A probe inside something solid is left out. |
| Sun gathered by glass | `passes/lens.kon`, `shaders/lens_plain_comp.kon`, `shaders/lens_fold_comp.kon` | With the probes above: 128 x 128 rays of the sun a frame through each of the first four dispersive glasses, kept as a picture seen from the sun, a mean of up to 64 frames. |
| Soft sun shadows | `soft_shadow` in `pbr.kon` | With plain rays: sharp at the foot of what throws the shadow, wider farther off. |
| Quality | `Quality` and `quality()` in `renderer.kon`, `settings.kon`, F2 in a window of `stage.kon` | Mirrors, glass, shadows and bounced light each from `OFF` to `ULTRA`, at any time. Plain rays go out from every pixel (`ULTRA`), one of 2, 4 (`MEDIUM`, as it begins) or 8 (`LOW`) in turn, and the others take what those beside them met. With one of 8 thin lines get teeth while the view turns. The level for all of them also sets the size drawn: 50, 80, 100 and 100 percent, for light, contact shadows and the joining of reflections cost the same at every level otherwise. "Automatic" (`fitting.kon`, as it begins) finds the level by itself: it hears how long the card took for a frame and stays below 15.5 ms, from half the size without reflections up to `HIGH`. One file, `target/konengine/graphics.txt`, keeps the choice for all games. |
| Level by itself | `fitting.kon`, "Automatic" under F2 | Seven rungs of quality and drawn size, chosen by the card's own time for a frame (aim 60 a second) and kept for the next start. Another size keeps the surfaces, the window's chain and the card's memory (`surfaces_out`, `sf.again`, `g.rooms_out`), so it takes about a tenth of a second. Seen on one card, an Arc 130T. |

`FLAG_RT` switches at run time. A GPU without ray queries, or `KON_FORCE_RASTER=1` in the games and checks here, gets cascaded
shadows, mirrored views, reflections, glass and bounced light by rays of plain computing; without those, voxel light in a grid around the whole
scene and screen-space glass.

For a slow card a window of `stage.kon` can draw a smaller picture and enlarge it with what the frames before showed: `KON_RENDER_SCALE=67` (50 to 99, percent
of each side) before the game starts. A room with bounced light took 6.8 ms whole, 4.6 ms at 67 and 3.5 ms at 50 (1280 x 720, Intel Arc 130T, 2026-12-27);
standing still, the three look alike.

## Feet on steps and slopes

`walk_demo.kon` drives an actor with `std/anim_graph.kon` instead of `gb.animate`, then calls `sk.placeFeet` on `Actor.pose` before
`gb.bend`. The game gives the ground's height and normal under each foot, in the model's own units. Look a tenth of a second ahead of
a swinging foot, as the demo does, or it meets the edge of a step before it has risen. Two heroes go over steps and a ramp, one with
its feet placed: build it with the links named at its top, and set `KON_WALK_FRAMES=1` for every second frame as a picture.

## Limits

- Pictures in a `.glb` or beside a `.gltf` must be PNG or JPEG (`v2/lib/jpeg.kon`: baseline and progressive, greyscale and YCbCr, any sampling, restart markers). Others, and a damaged JPEG, are named in `Model.warnings`, and a missing base colour is drawn as a checker.
- Cut-out and see-through glTF materials are drawn solid: Kon's shaders have no `discard` yet. No morph targets.
- The voxel grid holds 64 boxes; moving and small items take its light but do not block it. Its voxels are a sixty-fourth of the scene.
- Glass without any rays shows what is on the screen, and the sky for the rest. In a mirrored view glass shows the sky alone.
- By plain computing only four glasses, with `dispersion`, gather the sun's light; what stands in the shadow of any other is a quarter lit, whatever its colour.
- A metal seen in a metal is traced once more; what that one mirrors is the surroundings alone. Reflections by rays fade into the probes' light up to a roughness of 0.7.
- Glass behind glass is bent through too; a third pane is looked past.
- Bounced light knows only what lies farther apart than its probes: in a large scene they stand far apart, and light may then come faintly through
  a thin wall's corner. It follows a change within a second or two.
- Caustics are drawn stronger than so shallow a pool would cast them, and only where the sun reaches. The pool does not light its walls above.
- Particles have no motion vectors; a fast one leaves a short trail.
- The first start after a driver or shader change waits while the driver compiles the reflection shader, up to about a minute.

## Checks

`node v2/engine/render_ng/engine_test.js KON OWN_EMIT CLANG`: `engine_demo.kon` with ray queries and without, under the validation layer,
the allocator's accounts and ASan, and a game made from `starter_rtx`, edited while it runs. `aaa_test.js`, `fidelity_test.js` and `test.js`
cover the renderer underneath.

The common gate runs `gate_test.js KON CLANG` (row `konrender`): every shader and program builds, and what needs no window runs. It takes a minute or two and
leaves out windows, golden pictures, times, allocations per frame and ASan, so run the four tests above after a change to the renderer, one at a time:
`aaa_test.js` also asks for even frame times, which other work on the machine spoils.
