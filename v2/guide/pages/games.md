# Games
> A window or none, pictures, keys, changing the game while it runs, and what the library has for games.

```sh
kon new gems --game2d
kon play gems
kon play gems --headless --ticks 120 --shot-dir shots --shot-every 30
```

`kon new NAME --game2d` makes a small game that works. `kon play` opens it, and every save of `src/game.kon` is in the running game a moment later: the place, the score, everything stays. The second form has no window: see below.

`src/game.kon` has these functions. This is a whole game:

```kon game
import image as im
import play
import ui_layout as ui

const WIDTH: u32 = 160
const HEIGHT: u32 = 90

pub struct Game {
    pub x: f64
    pub score: i64
    wasDown: bool
    frame: im.Image
}

pub func init(): Game { return Game { x: 80.0, score: 0, wasDown: false, frame: im.imageNew(WIDTH, HEIGHT) } }

pub func step(game: edit Game, dt: f64) {
    let input = play.input()
    game.x += input.moveX * 60.0 * dt
    // `held` is true as long as the key is down; one press shall count once.
    let isDown = play.held(input, play.JUMP)
    if isDown && !game.wasDown {
        game.score += 1
        play.event("jump")
    }
    game.wasDown = isDown
    if input.draw { draw(edit game) }
}
func draw(game: edit Game) {
    for y in 0..HEIGHT { for x in 0..WIDTH { game.frame.setPixel(x, y, 30, 34, 50, 255) } }
    ui.fillRect(edit game.frame, ui.UiRect { x: game.x as i32, y: 40, w: 10, h: 10 }, ui.rgb(90, 200, 255))
    let line = "SCORE {game.score}"
    ui.drawText(edit game.frame, 4, 4, line, 1, ui.rgb(255, 255, 255))
}
pub func render(game: view Game) { let shown = play.present(game.frame) }

pub func save(game: view Game): List<u8> { return list[] }
pub func load(game: edit Game, data: view List<u8>) { }
pub func onReload(game: edit Game) { }
```

- `step` gets the time since the last one in seconds. Everything that moves is multiplied by `dt`; with `dt` 0 it only draws.
- `ui.fillRect` and `ui.drawText` of `std/ui_layout.kon` draw into an `im.Image` and cut off what lies outside; `setPixel` sets one pixel and stays inside. The letters of `ui.drawText` are A to Z, 0 to 9 and `: - / .`, 6 pixels wide at size 1. Small letters come out as large ones and a letter with marks without them (`Điểm` as `DIEM`); anything else is a box.
- `save` and `load` carry the state over when you change the fields of `Game`. With `@saved` (`kon guide data`) they are two lines each; empty ones start the game anew.
- `@tweak(20.0, 200.0)` before a `const` lets a host turn it while the game runs.
- `play.event("hit")` and `play.setNumber(0, value)` appear in `telemetry.json`, for a test or an AI: the last 64 events and 16 numbers.
- A file, such as one for the best score, is read and written as anywhere (`kon guide files`). Its name counts from the folder in which `kon play` was typed, and a run without a window writes it too.

## Keys

| In the window | In `play.input()` | In `--inputs` |
|---|---|---|
| A, D, left, right | `moveX` from -1 to 1 | `moveX=-1`, `moveX=1` |
| W, S, up, down | `moveY`, up is 1 | `moveY=1`, `moveY=-1` |
| Space, J or left button, K or right button | `play.JUMP`, `play.FIRE`, `play.ALT` | `jump`, `fire`, `alt` |
| E, Shift, Tab | `play.USE`, `play.RUN`, `play.MENU` | `use`, `run`, `menu` |
| moving the mouse | `lookDx`, `lookDy` | `lookDx=0.1` |

Escape closes the window.

## Without a window

```sh
kon play --headless --ticks 180 --shot-dir shots --shot-every 30 --inputs "60*moveX=1;1*jump;90"
```

A tick is 1/60 s. `--inputs` has pieces with `;` between them, each a number of ticks, `*`, and what is held, with commas; `90` alone lets go of everything. A name it does not know is reported and does nothing. `--shot-every 30` keeps a picture of each 30th tick; without it there is one, of the last. `telemetry.json` beside the pictures has the events and numbers. Look at the pictures: only they show a letter that is missing.

## Rules apart, with a test

Put what happens into a file that knows no pictures and no keys, and test that:

```rules.kon
pub struct Runner {
    pub x: f64
    pub coins: i64
}

pub func run(runner: edit Runner, turn: f64, dt: f64) {
    runner.x += turn * 60.0 * dt
    if runner.x > 100.0 {
        runner.x = 0.0
        runner.coins += 1
    }
}
```

```kon
import rules

func main() {
    var runner = rules.Runner { x: 90.0, coins: 0 }
    for _ in 0..30 { rules.run(edit runner, 1.0, 1.0 / 60.0) }
    assert(runner.coins == 1 && runner.x < 100.0)
}
```

The second file is `src/rules_test.kon`; `kon test` runs it.

## Sound

Make the sounds as files in `init` and let Windows play them:

```kon check
import pcm
import sys
import text

extern "C" func PlaySoundA(file: *u8, module: u64, how: u32): i32

/// A tone that slides down in `seconds` and fades out, as a file.
pub func make(file: str, hertz: f64, seconds: f64) {
    var tone = pcm.genTriangle(22050, hertz, seconds, 0.4)
    tone.applyAdsr(0.002, seconds * 0.3, 0.5, seconds * 0.6)
    if ok(wav) = pcm.wavEncode(tone) { let _ = sys.writeFile(file, wav) }
}

/// Starts it and goes on at once. One at a time: it ends the one before.
pub func play(file: view String) {
    var name = text.toBytes(file)
    name.add(0)
    unsafe { let _ = PlaySoundA(name.data(), 0, 131075) }
}

func main() { make("hit.wav", 660.0, 0.08) }
```

`std/audio.kon` mixes many sounds at once. It is for a program with a window of its own (`std/gfx.kon`), which calls `pump` for every picture and `close` at the end. Not yet for `kon play`: a game is not told when it ends or is loaded anew, and a mixer still open then stops the program with exit code 1 and no word.

`--record FILE` keeps a run and `--verify FILE` proves that it still comes out the same. `kon new NAME --game3d` begins with light, shadows and a camera on the graphics card.

## What there is already

| For | Module |
|---|---|
| shapes, texts and pictures in a window of your own | `std/gfx.kon`, with `std/kit.kon` for keys, timers, cameras, tile maps |
| a page in the browser | `kon guide web` |
| vectors, matrices, rotations | `std/math3d.kon` |
| physics | `std/physics2d.kon`, `std/physics3d.kon`, `std/cloth.kon` |
| ways and crowds | `std/ways.kon`, `std/navmesh.kon`, `std/crowd.kon` |
| made-up worlds | `std/noise.kon`, `std/pcg.kon`, `std/roguelike.kon`, `std/voxel.kon` |
| chance that can be repeated | `std/random.kon` |
| models and animation | `std/gltf.kon`, `std/fbx.kon`, `std/skin.kon`, `std/anim_graph.kon`, `std/tween.kon` |
| sound | `std/pcm.kon`, `std/audio.kon`, `std/flac.kon`, `std/spatial_audio.kon` |
| keys that the player chooses, saves, several players | `std/input_map.kon`, `std/game_save.kon`, `std/together.kon`, `std/netcode.kon` |
