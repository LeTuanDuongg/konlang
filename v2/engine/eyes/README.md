# Eyes

`eyes` looks at a model or a picture and says what is wrong with it, without a window and without a graphics card. It is for whoever builds things in
code and does not see them, an AI first: steps A4 and A3 of [the engine for an AI first].

```text
kon build v2/engine/eyes/eyes.kon --kon-opt -o target/eyes.exe

eyes FILE.glb                              what is wrong with a model
eyes FILE.glb --pose=Chay@0.4              the same 0.4 s into its movement "Chay"; joints open there, not at rest
eyes FILE.glb --sheet=OUT.png              its eight sides in one picture
eyes FILE.glb --sheet=OUT.png --near=0,0.9,0.1,0.1   what lies within 0.1 m of that place, from eight sides
eyes FILE.glb --dot=812,140                what that dot of the sheet shows: object, part, bone, place, line
eyes FILE.png                              what is wrong with a picture (.jpg too)
eyes FILE.png OTHER.png                    where two pictures differ, and by how much
```

All switches stand at the top of [eyes.kon](eyes.kon). The program ends with 0 when nothing is wrong, 1 when something is, 2 when it could not look.

```text
fault K2-EYE-301 floats: Traveller, part Cloth, bone Arm.L, at (0.2260, 1.4200, 0.0500): floats: nothing touches it, the nearest is Traveller (Cloth, at bone Chest), 2.60 cm away
  hint: move it until it goes in a little, or join the two
```

A **fault** is something a player would see, or that breaks when the figure moves; it alone makes the exit code 1. A **fact** may be meant, and only
who made the thing knows: a horn goes 7.8 cm into a head because it was put there. `--meant=floats:Bird` takes out what is meant, by word and by part or
object.

## Models

| Code | Word | What it says | Kind |
|---|---|---|---|
| 101 | hole | An opening through which one looks into the model and at the back of its far wall. One that ends inside another part is none | fault |
| 102 | crack | Edges that lie against each other without being joined, or a pinhole | fact |
| 103 | empty | Triangles without area | fact |
| 104 | turned | Faces that look the other way than those around them | fault |
| 105 | lit-from-behind | The directions in the file point into the model, so its light is wrong; below 1 cm2 of a model of a metre a fact | fault |
| 106 | doubled | The same face twice | fault |
| 107, 108 | open, one-sided | An opening whose inside is drawn too; a sheet that is not there from behind | fact |
| 109 | inside-out | A closed form that looks inwards. The wall of a hollow does so rightly | fault |
| 201, 202, 203 | no-bone, weights, tears | Corners on no bone; weights that do not make 1; corners in one place that go two ways when the figure moves | fault |
| 301 | floats | A part that touches nothing and does not stand on the ground: how far from what | fault |
| 302 | through | A part that goes into another: how deep | fact |
| 303 | flicker | Two parts in one plane, looking the same way | fault |
| 304 | hidden | A part that lies whole inside another | fact |
| 401, 402 | no-picture, no-uv | The picture cannot be read; the file does not say where it lies | fault |
| 403 | smeared | Faces that show one line of their picture; below 1 cm2 of a model of a metre a fact | fault |
| 404 | shared-uv | How much of a picture is worn by two places | fact |
| 405 | seam | A cut in the picture with another colour on each side | fault |

Sizes are measured in parts of the model's longest side: parts that are 0.1 % of it apart touch, a gap below 0.3 % is not told.

Every line names the object, the part (the name of the material in a file, of `part("...")` in a shape in code), the bone, and the place in metres. For a
shape in code it names the line of the part as well: `form.ofShape(model, name, "that/file.kon")`, or `--from=that/file.kon` for a .glb that was made from it.

## Pictures

A scene with light has hardly two dots alike beside each other; a window with words has hardly anything else. The eyes tell the two apart by that
(`--rendered` and `--drawn` when they are wrong) and look for different things.

| Code | Word | What it says |
|---|---|---|
| 501 | empty | One colour, or all transparent |
| 502, 503, 504 | black, blown-out, one-colour | A patch of a scene in one exact colour. One that goes over into what is around it is a shadow or a sky: a fact for black, nothing for a colour |
| 505 | no-picture | The pink that stands for a missing picture; a fact in a drawn picture |
| 506 | wrong-dots | Single dots of black, white or a pure colour in an even place: a number that is none, or a crack |
| 507 | cut-words | In a drawn picture, a line of letters that runs into its left or right edge |
| 601, 602 | other-size, differs | Two pictures: each place that differs, as a box, with its worst dot. Colours up to 2 of 255 apart are the same (`--allow=N`) |

## The sheet

`--sheet=OUT.png` draws the model from eight sides with [../model/look.kon](../model/look.kon), each triangle in one colour, that of its picture in its middle: enough to see
what is where, not how fine the picture is. `--near=X,Y,Z,R` keeps only the triangles round a place, so what is behind them and what covers them is gone, and the
edge of such a view is ragged. `--pose=CLIP@SECONDS` bends the model as its movement does; the checks take it too. `--dot=X,Y` answers for the same switches.
A file and a line come only with shapes in code (`--from`): a .glb from Blender has none.

## For a program

`--json` gives one object: `name`, `ok`, `findings` (each with `kind`, `code`, `word`, `object`, `part`, `bone`, `at` or `box`, `much` and its `unit`, `path`,
`line`, `said`, `hint`), `more` (how many were left out of each word: at most 8 are told, `--most=N`), `meant` (how many were taken out) and `notes`. When it
could not look: `{"ok":false,"error":"..."}` and exit code 2.

The library is four calls: `form.load(path)` or `form.ofShape(...)`, `mesh.look(form)`, `picture.look(image, name, kind)`, `picture.compare(a, b, name, allow)`,
each giving a `finding.Found`; `finding.settled` sorts it, `finding.report` and `finding.json` write it.

## Through `kon mcp`

`kon_eyes` ([mcp_eyes_v2.kon](../../compiler/mcp_eyes_v2.kon)) gives an AI all this in the middle of its work: a model or a picture, or the picture and the models of a game that runs.
It builds `eyes` when it is first asked for and after a change of it. [The guide](../../../docs/guide/MODEL.md#what-is-wrong-with-it-kon_eyes) says how to ask.

## What it does not see

- A part that goes through itself: only separate pieces are held against each other.
- Shape keys: a mesh keeps its first shape, and a note says so. An eyelid that closes by one is not tested.
- Whether a thing looks good, or like what it is to be. That is what the sheet is for.
- Words cut off by a window inside the picture, or above and below: the program that draws them knows better (`kon_ui_tree`). Letters must stand apart from
  each other; joined writing is not taken for words.
- What moves: a single picture says nothing about a frame that comes too late.
- Files packed with meshopt or Draco, and pictures in WebP or KTX2, are refused with the reason or told as `no-picture`.

## Tests

[eyes_test.kon](eyes_test.kon): for every check a small thing with that fault, which must give exactly that word, and sound things that must give none; the
examples of [../model](../model) and the models of the games; three of the faults that were once found on Hero by eye, planted again; the dots of a sheet against
what is told of them. `program KON` runs `eyes` itself as well, `faults KON` changes the eyes in many places, one at a time, and wants the check to notice.
Two rows of the common gate, `eyes-build` and `eyes`.

[mcp_test.kon](mcp_test.kon) asks `kon_eyes` through `kon mcp` (rows `eyes-mcp-build` and `eyes-mcp`); `mcp_test KON game` does it in a running game, which needs a graphics card.
[mcp_faults.kon](mcp_faults.kon) plants faults in the tool.
