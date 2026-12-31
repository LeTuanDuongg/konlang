# A 3D game in a few lines

`v2/engine/game3d.kon` owns the window, the graphics card, the frame, the swap to new code, the quality and the end. A game says what is
there and what happens; it has no Vulkan word, no handle and no `unsafe`. The example is
[small_lake](../../v2/games/small_lake/game.kon): the place, the light and Koni of Koni by the lake in 85 lines.

```kon
import "../../engine/game3d.kon" as g3
import "../koni/figure.kon" as koni

pub struct Game { pub app: g3.App }

func build(app: edit g3.App) {
    g3.ground(edit app, g3.lake(16.0, 1.5))
    g3.plant(edit app, g3.pines(7))
    g3.plant(edit app, g3.meadow(7))
    let who = g3.figure(edit app, koni.figure())
}

pub func init(): Game {
    var g = Game { app: g3.open("My lake") }
    build(edit g.app)
    g3.stand(edit g.app, 0, 0.0, -19.0, 0.0)
    return take g
}
pub func onReload(g: edit Game) { build(edit g.app) }

pub func step(g: edit Game, dt: f64) {
    if !g3.begin(edit g.app, dt) { return }
    g3.walk(edit g.app, 0)
    g3.follow(edit g.app, 0, 5.4)
    g3.end(edit g.app)
}
pub func render(g: view Game) {}
pub func save(g: view Game): List<u8> { return g3.saved(g.app) }
pub func load(g: edit Game, data: view List<u8>) { g3.restore(edit g.app, data) }
```

Beside `game.kon` lies a file `kon.rtx` (its words do not matter): it tells the live host that the game opens its own window. Koni and the
shaders come from `target/koni`, made once by `v2/engine/game3d/build_shaders.kon` and `v2/games/koni/bake_koni.kon`.

To have it in Kon Hub, where every game is opened and played, put a hub.toml (name, one line, `shelf = "game"`) and a picture `hub.png` into its
folder; nothing else has to be told.

## Three rules

1. `build` makes the place, `step` moves it. Shapes, plants and lanterns are made only in `build`; the engine says so once when they are not.
2. `init` and `onReload` both call `build`. After a change of the code the engine makes the new place beside the old one and swaps in one
   step. A place that lacks something (a model file, a figure) does not replace a whole one. What the player did stays in the game's own state.
   The surfaces drawn on, the letters and the wool are kept over the swap; F2 makes them anew, which only a change inside the engine needs.
3. What is given in a frame (`show`, `lamp`, `spark`, `text`, `panel`) is there for that frame. What is given to `put` or `glow` stays.

Metres, seconds and radians everywhere. `y` is up; a turn of 0 looks along `+z`. Colours are linear light, 0 to 1. Water stands at height 0.

## Names

| Part | Names |
|---|---|
| Running | `open(title): App`; `begin(edit app, dt): bool`, false when there is nothing to do this time; `end(edit app)` draws and shows; `leave(edit app)` ends the game; `app.dt`, `app.clock`, `app.closed`, `app.card` (milliseconds of the graphics card) |
| Points | `vec(x, y, z)`, `at(x, z)` for a place on the ground, `apart(a, b)`, `toward(a, b, rate, dt)`, `pick(a, b)` (the same number from 0 to 1 every time), `sin(turn)`, `cos(turn)` |
| Light | `evening(edit app, late, side)`: 0 golden afternoon, 1 sunset, 2 dusk with stars, 3 night under a moon; `side` is where the sun stands. `lamp(edit app, at, reach, color)`, at most 32 with the lanterns; `spark(edit app, at, size, color, halo)` |
| Ground, water | `lake(radius, deep): Land`, `flat(): Land`; on a `Land`: `bay(reach, times, turn)`, `isle(x, z, wide, top)`, `stretch`, `rolling`. `ground(edit app, take land)` comes first. `height(app, x, z)`, `shore(app, x, z)` |
| Plants | `plant(edit app, pines(seed))`, also `stones`, `reeds`, `meadow`. They give a plain value to change first: `var few = g3.pines(7)`, `few.count = 60` |
| Far away | `hills(edit app)`, `mountains(edit app)`, `clouds(edit app)` |
| Things | `mesh()`, `ball`, `box`, `turned`, then `shape(edit app, m): Thing`; `model(edit app, "x.glb", stuff): Thing`, 1 high. `stuff` is `STONE`, `WOOD`, `PAPER` or `FELT`; a file with pictures, bones or materials keeps its own look, and its first clip goes round and round. `put(edit app, thing, at, size, turn)` for good, its height counted from the ground; `show(...)` for this frame, at a point of the world. `solid(edit app, x, z, radius)` keeps feet and camera out |
| Things of the shelf | one line each in `build`, which Kon Hub writes too (HUB.md): `place(edit app, mesh, x, z, size, turn)` stands it on its lowest point and in the way, `placeFile(edit app, "x.glb", x, z, size, turn)`, `placeFigure(edit app, figure, x, z, turn)` (its number comes after all of the game's own), `placeSound(edit app, "x.wav", x, z)` is heard when figure 0 comes by |
| Lanterns | `lantern(edit app, at, high, color)` in `build`; `glow(edit app, which, bright)`; `heart(edit app, which)`. It is made of names every game has: `staff`, `rings` and `paper` fill a mesh, `hook(foot, high, turn)` says where it hangs, and `shine(edit app, thing, at, size, turn, bright)`, `lamp` and `spark` light it |
| Figures | `figure(edit app, new): u64` in `build` gives a number, 0 for the first; `stand(edit app, who, x, z, turn)`; `walk(edit app, who)` by the keys, `go(edit app, who, wish)` as the game wants, `send(edit app, who, goal, run): bool` until it is there. `app.cast[who]` has `at`, `turn`, `walks` and `runs` (how fast it can, not whether it does; `pace(app, who)` is how fast it goes), `joy`, `standing`, `floating`, `limit`, `wool` (another colour for its wool, 0 to 1 each, `vec(-1.0, 0.0, 0.0)` for its own; not for figures from a file), and `free` for one the game moves itself |
| Camera | `follow(edit app, who, far)`, `orbit(edit app, middle, far)` (dragging turns it), `look(edit app, eye, aim)`; `app.camera` has `yaw`, `pitch`, `fov` |
| Keys | `down(app, key("W"))`, `pressed(app, KEY_SPACE)`, `button(app, BUTTON_LEFT)`, `clicked(...)`, `app.dragX`, `app.dragY` |
| Sound | `tone(edit app, hz, toHz, seconds, loud)`; `sound(edit app, "x.wav")` in `build`, `play(edit app, it, loud, side)`. |
| Words | `text(edit app, words, x, y, size, color)`, `panel(edit app, x, y, wide, high, color, solidity)`; the picture counts as 720 high, whatever the window is. `cream()`, `red()` |
| For an AI | `note(edit app, name, value)`: a number of the game that `kon_game_inspect` and `kon_hands_see` show; `sees(edit app, kind, at)`: something the engine does not know by name, given every frame while it is there. `happened(edit app, "splash")`, right before the sounds it makes: `heard` then says "splash happened" before "tone 700.0 to 200.0 in 0.3 s", and `kon_sense` calls the sound by this name and tells when it is missing |
| What you changed | one sentence for the player in `target/konengine/games/NAME/changes/say`: it stands beside the two pictures of your change in Kon Hub, where it can be taken back (HUB.md) |
| Kon Hub | `asked("my_game"): Option<String>`: the word of the button that was pressed on the game's card, once; look in every step (HUB.md) |
| Numbers to turn | `@tweak(0.5, 6.0)` before a `const` that `step` reads: a slider in Kon Hub while the game runs, which writes it into the code (HUB.md) |
| Keeping | `saved(app)`, `keep(edit out, name, value)`, `kept(data, name, usual)`, `restore(edit app, data)` |
| Pictures | `picture(edit app, "x.png")` writes what `end` drew last; `pixels(edit app)`, `wide(app)`, `high(app)` |
| Quality | F2, or `quality(edit app, HIGH)`, `MEDIUM`, `LOW`, and `STILL` for pictures |

## Figures

The engine knows nobody by name. A game describes who lives in it, in one of three ways, and hands the result to `figure`:

- **From files** a baker wrote: `figure.baked("Koni", "target/koni/koni.bin", "target/koni/koni.rgba")` in `konrender/figure.kon`. This is all
  that [Koni](../../v2/games/koni/figure.kon) is.
- **From a `.glb` or `.gltf`** made in Blender or another program: `let knight = g3.figure(edit app, g3.fromFile("knight.glb", 1.8))`, 1.8 metres
  high. More [below](#somebody-made-in-blender).
- **Sewn in code** with `konrender/doll.kon`. The [fox](../../v2/games/small_lake/fox.kon) is the example:

```kon
import "../../engine/konrender/doll.kon" as doll

var d = doll.doll("Fox")
d.ball(doll.BODY, g3.vec(0.0, 0.36, 0.0), g3.vec(0.20, 0.25, 0.18), orange, 0.9)
d.ball(doll.HEAD, g3.vec(0.0, 0.76, 0.02), g3.vec(0.25, 0.21, 0.21), orange, 0.8)
d.horn(doll.EARS, g3.vec(0.125, 0.89, 0.0), g3.vec(0.185, 1.07, -0.01), 0.085, 0.22, orange, 0.4)
d.limb(doll.ARMS, g3.vec(0.17, 0.50, 0.02), g3.vec(0.27, 0.32, 0.07), 0.055, orange, 0.5)
d.limb(doll.LEGS, g3.vec(0.095, 0.17, 0.0), g3.vec(0.10, 0.055, 0.03), 0.060, dark, 0.3)
d.eyes(0.095, 0.79, 0.046, black)
d.mouth(0.655, 0.085, dark)
let fox = doll.sewn(view d)
```

`ball(joint, middle, size, color, hair)`, `limb(joint, from, to, thick, color, hair)`, `horn` the same with a thinner end. The joints are `BODY`,
`HEAD`, `ARMS`, `LEGS`, `EARS`, `TAIL`; arms, legs and ears are said for its left side (`+x`), the right one comes by itself. `hair` is 0 for
felt and 1 for hair as long as Koni's. Eyes and mouth find the surface themselves. It is about 1 metre high, stands on `y = 0` and looks
along `+z`. It walks, runs, hops, waves, blinks and laughs without more code.

### Somebody made in Blender

`g3.fromFile("knight.glb", 1.8)` brings the whole file: pictures for colour, relief, roughness, metal and glow, holes and glass, and the bones
with their clips. Then the figure is like every other: `walk`, `go`, `send`, `follow`, `joy`, shadow, mirror.

- **Clips are found by their names.** Standing: idle, stand, breath. Walking: walk, stroll. Running: run, jog, sprint. Jumping: jump, hop, leap.
  Being glad: wave, greet, hello. Ducking: duck, crouch, crawl, slide. Capitals, signs and words round it do not matter (`Armature|Walk_Cycle` is
  the walk). Without a walk it glides, and `app.said` tells so.
- **Feet stay where they are put.** The engine measures how far a round of the walk and of the run goes, plays them as fast as the figure
  goes, and mixes both between their paces. A clip that carries the body away works as well as one on the spot.
- **Any other clip:** `g3.act(edit app, who, "Sit_Down", false)` once, or `true` round and round, until the figure moves. A name it does not
  have is answered with the names it has.
- **From Blender:** File, Export, glTF 2.0 (.glb), Compression off, pictures as PNG or JPEG. The figure stands on `z = 0` and looks along `-y`,
  Blender's own front.

A broken or strange file is refused in a sentence, and what is only left out is told too:

```
game3d: figure: knight.glb: its shapes are packed with Draco, which is not read; export it again with "Compression" off
game3d: figure: knight.glb: mesh "Cape" hangs on bone 41, and its skeleton has 20
game3d: figure: knight.glb: mesh "Face" has 12 shape keys: they are left out, it keeps its first shape
```

## When something is wrong

A call that cannot do what it is asked says so once, with its name, what it got and what it takes, on the console and in `app.said`:

```
game3d: send: there is no figure 7; build() made 2, their numbers begin at 0
game3d: model: there is no file houses/barn.glb
game3d: camera: the eye at 0, -8, 0 is under the ground, which is 0 high there
```

The game goes on without it. The engine also looks at the first picture of every place and reports an empty one, with where the camera stands.
An empty `app.said` after some steps is the first thing to check in a test.

## For a tool that drives the game

`kon mcp`, started at the top of the repository, plays such a game: `kon_game_start` with the game's folder, then

- `kon_game_step` with ticks or `inputs`. `{"repeat":240,"walkTo":[8.6,-20.2],"run":true}` sends figure 0 to a place on the ground, whatever way the camera looks; it goes straight and stops at a tree. Keys and buttons work too, but keys go by the camera, which turns.
- `kon_game_inspect`: its `game` says without a picture where every figure is and what it does, which lanterns burn, what was given to `spark` and `show` in this frame, where the camera looks, the words on the screen, the tones since the last look, the numbers given to `note`, and in `wrong` what the engine had to say about the code.
- `kon_sense`: what the last seconds sounded like, what is wrong with it, and which frames came late and why, with file and line.
- `kon_eyes` with the `session`: what is wrong with the picture of this moment and with every model the game has read, each with place and way on (MODEL.md).
- `kon_game_screenshot`, `kon_game_tweak_live` for a constant with `@tweak(low, high)`, `kon_game_reload` after an edit, `kon_game_stop`.

To play quickly instead of tick by tick there are [`kon_hands_see`, `_play`, `_try` and `_back`](HANDS.md): plans with conditions, reflexes of a few lines, many runs without a window, and the way back. Such a game needs no line of its own for them.

A mistake comes back with file, line and column while the old version goes on. A save in any file that the game imports reaches the game. When the game itself ends, by a trap or its own `leave`, the next call says so at once, with what it printed last. The same inputs from a fresh start give the same `stateHash` and `pixelHash`. [ai_test.kon](../../v2/games/small_lake/ai_test.kon) holds all this; [fireflies](../../v2/games/fireflies/game.kon) was made this way.

The engine listens to the live channel (`v2/engine/live_channel.kon`): scripted keys, buttons and mouse replace the player's; number 7 asks for a
picture (`target/konengine/shot.ppm`); number 5 is a rehearsal; number 15 keeps the window hidden; number 14 says that the game has left. A
scripted game has a hidden window and no sound. `step(0)` draws and moves nothing, and the same script with the same steps gives the same
picture.

## Limits

- Of a `.glb` are left out: shape keys, a second set of picture coordinates, more than 4 bones a corner, lamps. At most 1,000,000 corners and
  1,024 bones; pictures are made 1,024 wide at most. A figure from a file has no fur and does not blink; Koni and the dolls do.
- The grass, the warm ground and the soft shadow at the feet go by figure 0 alone. The other figures are bent by the processor.
- Light from afternoon to dusk; no noon, night, rain or snow.
- A field or a lake about 100 metres wide.
- After a reload the last picture stands still for up to a second while the new place is made.
- Windows, and a graphics card with Vulkan 1.3.

## Test

`v2/games/small_lake/lake_test.kon` (its first lines say how to build it) runs the small lake with scripted keys in a hidden window. `faults`
plants faults in a copy of the engine and wants each one noticed.
`v2/engine/swap_test.kon KON [faults]` changes the code of a small world again and again in a real live host, three times with the same state
and three times with one of a new shape, and counts what stands on the card after each change: to the byte what stood there before.
`v2/games/small_lake/ai_test.kon` plays it through `kon mcp` alone, with planted faults of its own.
