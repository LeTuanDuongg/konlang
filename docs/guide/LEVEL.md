# Levels: a scene made by hand, by a program or by an AI

A level is a text file. The level editor works on it, a game opens the same file, and an AI writes it like any other text.

Open it from Kon Hub, the card "Dựng cảnh", or from the top of the repository:

```powershell
target\konengine\KonLive.exe v2/games/level_editor
```

The editor keeps its scenes in `target/levels`, or in the folder of the file that `KON_LEVEL` names in the environment, opens the last one and saves by itself. It follows the file too: change the file elsewhere and the
picture changes, and Ctrl+Z takes that back like anything else. A file with a mistake leaves the picture as it is; the editor says which line is wrong.

## The hands

| What | How |
| --- | --- |
| Look round, fly | right button held, W A S D, Q and E down and up, Shift faster |
| Slide, come nearer | middle button held, wheel |
| Choose; choose more | press on it, in the picture or in the tree; Ctrl held |
| Put in something new | drag it from the shelf below, or press it and then press where it goes |
| Move, turn, size | W, E, R, then pull a handle; Ctrl held: with or without the steps of 0.25 m and 15° |
| Down on what is below | End |
| Twice, away, hidden | Ctrl+D, Delete, H |
| Back, forth | Ctrl+Z, Ctrl+Y |
| Belong to another | drag its row in the tree onto the other's row; below all rows: to nobody |
| A number | drag it sideways, or press it and type |
| Look at it; along an axis | F; press a ball of the small axes in the corner |
| Play in it, stop | P or F5, Esc |
| Bring in a model | drop a `.glb` file on the window, or Ctrl+V after copying it |
| Another scene | press the name at the top left |
| Write scripts | the `</>` button above the picture, or F4 |

With nothing chosen, the right side has the sun, the weather, the season and the ground.

## Models and figures

Drop a `.glb` file on the picture and the model stands there. The editor keeps a copy in the folder `models` beside the level, so that the level can be carried elsewhere with it, and shows
all models of that folder on the shelf below, under "Mô hình", each with its picture. A file that is put into the folder by anybody else is on the shelf a second later.

- A model is as large as its file says. One that would be smaller than 30 centimetres or larger than 100 metres is made 1.5 metres, for many programs do not say what one of their lengths is;
  "Về cỡ gốc của tệp" gives back the file's own size.
- One bumps into its real shape: through a gate one can go, on a table one can stand. What is to fall is taken as some boxes that fill it. A figure with movements is a post as wide as a body.
- A figure goes through the movement that is chosen under "Cử động"; a script changes it with `me.clip = act.clip("run")`.
- Very heavy models (millions of triangles) are welcome: the first time takes some seconds, then the card draws only what the picture needs.
- Other kinds (`.fbx`, `.obj`, `.blend`) are saved as `.glb` first; in Blender: File, Export, glTF 2.0.

## Scenes

The name at the top left opens the list of the folder's scenes. A press opens one, "Cảnh mới" makes one, "Nhân đôi cảnh này" makes the same once more with scripts of its own, and the name in
the field above can be typed anew. The bin moves a scene with its scripts into the folder `bo` beside them; nothing is deleted, and moved back out it is in the list again.
All scenes of a folder share its models.

## Scripts: what things do

Choose a thing and press a pattern under "Mã" at the right: turning, a door that opens, a lift, something to pick up, a pad that throws one up, a light that
blinks, or an empty one. The thing now lives by a script, and the pane beside the picture has it open. Press play and it runs.

A script is a Kon file beside the level: `canh.level` has its scripts in the folder `canh`. It has one function, called for each thing that lives by it, many times a second:

```kon
import "../../../v2/engine/level/act.kon" as act

const SPEED: f64 = 60.0

pub func step(me: edit act.Thing, w: edit act.World, dt: f64) {
    me.turn.y += SPEED * dt
}
```

| Word | What it is |
| --- | --- |
| `me.at`, `me.turn`, `me.size` | where, how it is turned in degrees, how large; `.x .y .z` each. Change them and it is so; what belongs to it goes along |
| `me.color`, `me.tinted`, `me.power`, `me.hidden` | its looks; what is hidden is in nobody's way |
| `me.touched` | the player stands on it, leans on it or is in it; also of a hidden thing, which so notices who comes in |
| `me.clip` | of a figure: the movement it goes through, `me.clip = act.clip("run")` |
| `me.speed` | of what falls: metres a second |
| `w.player.at`, `.round`, `.up`, `.rising` | the player's feet, where they look, how fast they rise; all can be changed |
| `w.near(me, 3.0)` | is the player nearer than 3 metres |
| `w.key("e")`, `w.pressed("space")` | is a key held; did it go down now |
| `w.say("...")` | shows words for two seconds |
| `w.things`, `w.find("Lamp")`, `w.who("coin")` | all things; the place of one by its name; the places of those with that script |
| `w.time`, `dt` | seconds since one began; seconds since the call before |
| `act.toward(now, to, step)`, `act.wave(time, seconds)`, `act.vec(x, y, z)` | helpers |

A script that has to remember something says what, and each thing gets its own; the pattern `door` shows it: a `pub struct Own`, a `pub func begin(me: act.Thing): Own`, and
`own: edit Own` as the first argument of `step`. Numbers at the top, written `const NAME: f64 = 3.0`, can be pulled and typed at the right side; they are the same for all things with that script.

The file is saved and tried by itself a moment after the last letter. What is wrong is told below the text and marked in its line, and one cannot play until it is right. While one plays the scripts
run in a program of their own, so one that goes wrong or never ends stops the play and not the editor; it is opened at the line where that happened.
Any other program may write the files too: the pane follows.

In the pane: Ctrl+C, X, V, Z, Y, A as everywhere, Ctrl+S, Tab and Shift+Tab for lines in and out, Ctrl+/ for remarks, Esc gives the keys back to the picture.

## The file

```text
level 1
sun high 34 side -52 strong 4.2
sky fair year 0 land grass
thing 1 box "Floor" at 0 0.1 0 size 10 0.2 8 stuff stone
thing 2 lamp "Lamp" at 0 3 -2.6 power 1.5
thing 3 ball "Ball" at -0.6 0.55 1.2 size 0.7 0.7 0.7 stuff gloss falls of 1
```

The first line may have the scene's name: `level 1 "Yard"`. Then one line is one thing: its number, its kind, its name, and then only what is not as usual. Metres and degrees, y goes up, `at` is the middle.
A line that begins with `#` is a remark; the editor does not keep it.

| Word | Meaning |
| --- | --- |
| kind | `box ball drum cone ramp stairs arch pipe lamp fire start model` |
| `at x y z`, `turn x y z`, `size x y z` | where, how it is turned, how large each way |
| `stuff` | `plaster paint gloss brick concrete stone cobble marble wood dark_wood steel rust copper gold mirror glass clay leather earth grass sand` |
| `color r g b` | its own colour, 0 to 1 each |
| `falls` | while one plays it falls, rolls and can be pushed |
| `power` | how strong a lamp or a fire is; 1 is usual |
| `of n` | it belongs to thing n and goes along with it |
| `hidden` | it is there, but not seen |
| `file "models/name.glb"` | of a `model`: its file, from the level's folder |
| `clip "Walk"` | of a figure: the movement it goes through |
| `code name` | the script it lives by, `name.kon` in the folder beside the level |
| `sky` | `clear fair clouds rain storm snow`; `year` 0 summer to 2 |

`start` is where one begins to play.

## In your game

[level_game.kon](examples/level_game.kon) is a whole game in some seventy lines: it opens [a level](examples/yard.level) with a door, a lift, coins and a lamp that blinks, and one walks in it. Copy it, with a `kon.rtx` beside it as
in `v2/games/level_editor`. Its parts, in `v2/engine/level`:

| File | What for |
| --- | --- |
| `level.kon` | `read` and `written` the text, `add`, `remove`, `join`, `shift`, `spin`, and the history |
| `stand.kon` | the level as KonRender shows it: `scene`, `furnish`, `show`, `live` for the figures' movements, `place` for one thing that has moved, `met` for what a ray meets |
| `play.kon` | walking, steps, slopes, jumping, things that fall: `begin` with the models in one's way, or `start` without, `step`, `eye`, `now` |
| `models.kon`, `solid.kon`, `portrait.kon` | models out of their files, what of them is in one's way, their small pictures |
| `scenes.kon` | the scenes of a folder: `there`, `add`, `twin`, `away`, `last` |
| `act.kon`, `lives.kon` | what a script sees, and how what it does becomes so: `before`, then `all.step`, then `after`. `all.kon` is written by the editor into the folder with the scripts |
| `code.kon`, `scripts.kon`, `apart.kon`, `pad.kon` | scripts as files, made while one works, run beside the editor; a text that is written by hand |
| `handles.kon`, `panes.kon` | the handles and the panes of the editor, for tools of your own |

## What it does not do yet

- The see-through parts of a model are drawn solid.
- Up to 1500 shapes at once, 24 lamps and 8 fires; what is more is not shown.
- Scripts cannot make new things; hide some and show them when they are wanted. The pane has no search and proposes no words.
