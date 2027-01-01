# Models in code

`v2/engine/model` makes a 3D model from a few lines of Kon: no other program, no file, no graphics card. A shape is said, not drawn; what comes
out is a closed mesh for a game, for a `.glb` or for a printer. The names are those of [shape.kon](../../v2/engine/model/shape.kon).

```kon
import "../../v2/engine/model/shape.kon" as m

pub func cup(): m.Shape {
    let glaze = m.paint(0.75, 0.80, 0.85, m.GLAZE)
    let bowl = m.cylinder(0.040, 0.090).cut(m.cylinder(0.036, 0.090).up(0.006)).up(0.045)
    let ear = m.ring(0.024, 0.005).turnX(90.0).move(0.052, 0.048, 0.0).cut(m.cylinder(0.038, 0.2).up(0.05))
    return bowl.join(ear, 0.004).part("cup", glaze)
}
```

Larger ones: [house](../../v2/engine/model/examples/house.kon), [teapot](../../v2/engine/model/examples/teapot.kon),
[boat](../../v2/engine/model/examples/boat.kon), [bicycle](../../v2/engine/model/examples/bicycle.kon), an [orrery with gears](../../v2/engine/model/examples/orrery.kon), and a [snail with a house](../../v2/engine/model/examples/snail.kon).

## Which of them for which part

One model may use all three; the best ones do. A shape becomes a net with `n.ofShape(shape, cell)`, a net a shape with `net.shape(cell)`.

| Part | Take |
|---|---|
| Soft bodies, limbs that grow out of each other, a hill a house grows from | A shape: `join` with a soft seam. Or tubes and balls as a net, then `fused` |
| Walls with openings, steps, anything cut or in one piece | `join` and `cut`, of nets where edges are to stay sharp, of shapes where seams are soft; `stairs`, `plate`, `frame` |
| A creature's body | `limbs` round a skeleton, or balls and tubes made `even`; then clay brushes for folds, brows, mouth |
| A snail's shell | `coil`, with a wide outline so that the turns lie on each other |
| A dragon's or a bat's wing, a fin, an ear between ribs | `web`: ribs and the skin between them. Scales in layers: `scales` |
| A person | `human.person(male, years).whole()`, see [People](#people). Never build a face out of balls and tubes |
| A tree, ivy, grass, a rock, crystals, a flower | `tree`, `ivy`, `grass`, `rock`, `crystals`, `whorl` |
| Horns, bars that grow thinner, bands of colour along them | A net: `tube`, `sweepSized`, `loft`, then `paint(columns(..))` |
| A house by its plan, with rooms | `house.plan(corners, walls)`, its doors and windows, `built()`; `hipped` or `gabled` for the roof |
| A pretty small house | `plate(gable(slope, ..))` as its walls, `cut` for doors and windows, `gabled` as its roof, with a hollow slope and a little sag; several kinds of tile that differ in tone |
| Spots, mouth, buttons, lamps, flower pots | Made by themselves, then laid on with `surface` |
| Eyes | One ball for each, its colours cut into it with `slice` and `paint(inside(..))`. Balls inside each other show ragged borders once the mesh is lightened. Do not cut the skin wide open round them: an eye with its white all round stares |
| Furniture, kitchen, trees, fruit, vehicles, rooms | [The shelf](#things-that-are-ready-the-shelf) has them ready |
| Lids, wheels, doors that turn | A scene |

Boxes that only stand beside each other look like boxes. Let parts run into each other, and round what a hand would touch. A good model is rich in small things: slats, sills, pots with flowers, a lamp, a ridge, bricks.

## What to know first

- Metres and degrees. `y` is up, a model stands on `y = 0` and looks along `+z`; its left is `+x`.
- A form is made round (0, 0, 0) and then moved. `turnX`, `turnY`, `turnZ` turn about that place, so turn first and move after.
- A colour is light from 0 to 1, not what a colour picker shows: 0.5 is already bright.
- `part(name, paint)` names everything in the shape that has no name yet. Name a thing before joining it to the next.
- What is no model gives no mesh and says why, with the part: `chimney: it is cut away whole`, `stone: it lies whole inside other parts`, `leaf: it is 0.0004 m thin`,
  a cutter that meets nothing, a radius of 0. It stands in the `fault` of what `make` gives; `mesh` prints it; `kon mcp` adds the line that names the part.
- Of the language: a chain of calls stands in one line; a count becomes a number with `(i as f32)`, a result of `f64` with `as f32`; a shape used for the last time and handed on by its name is `take one`.

## People

`v2/engine/model/human.kon` holds one good mesh of a person and 462 shapes that pull it. A dressed figure takes a few lines:

```kon
import "../../v2/engine/model/human.kon" as human
import "../../v2/engine/model/human_pose.kon" as pose
pub func grandmother(): n.Net {
    var one = human.person(0.0, 72.0)
    one.hair = 1.0
    one.sleeves = 0.9
    one.cut = human.Cut.bun
    one.skirt = 0.8
    one.pose = pose.sitting()
    one.pose.head.turn = 20.0
    one.pull("nose-point-up", 0.3)
    return one.whole()
}
```

- `person(male, years)`: 1 a man, 0 a woman; 1 to 90 years. Height follows from both, year by year for children, or set `high` in metres. A child has a larger head, a thin neck and narrow shoulders by itself; to look younger than its years, give fewer years, not a larger head.
- `muscle` and `weight` from -1 to 1; `africa`, `asia`, `europe` as shares; `smile`, `red` (lips) from 0 to 1.
- `hair` 0 none, 1 short, 2 to the shoulders, 3 to the waist; `sleeves` 0 to 1 of the arm; `dressed`; the paints `color hairColor iris shirt trousers shoes`.
- `pull(name, share)` for one shape of the face or body; `human.names()` lists them. One without `l-` or `r-` before it is done on both sides.
- `cut`: `parted`, `back`, `tail`, `bun`, `curls`, `crop`. `hair` says how long the first three are.
- `trousersLong` 0 to 1, 0.42 ends above the knee; `skirt` above 0 puts a skirt on, 1 to the ankles, in the colour of `trousers`; `jacket = true` with `jacketColor`, open in front.
- `pose`: `standing() walking(at) running(at) sitting() waving() cheering() proud()`. `at` runs from 0 to 1 through a double step. Every joint is a number of degrees:
  `one.pose.left.elbow = 90.0`, `one.pose.rightLeg.knee`, `one.pose.back.bow`, `one.pose.head.turn`; [human_pose.kon](../../v2/engine/model/human_pose.kon) tells each. Left is the left of the body.
- `one.spot("hand", "left")` is where a joint is in that pose, to put a cup into the hand or a hat on the `head`.
- `feel(name, share)`: `happy laughing sad crying angry furious surprised afraid disgusted doubtful proud shy tired asleep kiss wink blink`, and the mouths of sounds, `say aa`, `say m`
  and so on; `feel.names()` of [human_feel.kon](../../v2/engine/model/human_feel.kon) tells all. Two of them add up. `gaze` and `gazeUp` turn the eyes, in degrees.
- `human.someone(seed)` is a stranger, always the same for one seed; `human.personLike(...)` one of a sex and age that you say.
- Parts, to paint or to take: `skin lips eyes lashes brows hair shirt trousers skirt jacket shoes`.

A face that moves is asked for before the body is made. Whoever has motions blinks without being told.

```kon
    var one = human.person(0.0, 24.0)
    one.talks("happy")                  // it will speak, and be glad while it does
    one.shows(list["surprised"])        // and can show this too
    let body = one.body()
    var m = body.moving()
    body.says(edit m, "hello", "Hello, all of you!", "idle", "happy")
```

`says` makes a motion called `hello`, as long as the words last, over one that goes round. It goes into the `.glb` as morph targets with their weights; KonRender plays it,
and `kr.face(app, what, "blink", 0.5)` lays one of them on a figure by hand. A figure of about 13,000 triangles has about 28,000 when it speaks.

It is set on the ground, also when it sits: move it up by the height of the seat. Cloth is made for the pose, it does not swing by itself. Run from the top folder of the repository: the mesh is read from `v2/engine/model/human.pack`.
Mesh and shapes come from MakeHuman, whose makers gave them away as CC0; see [the note](../../v2/engine/model/human_licence.md).

## Animals

```kon
import "../../v2/engine/model/animal.kon" as animal
import "../../v2/engine/model/animal_pose.kon" as pose
pub func guard(): n.Net {
    var one = animal.dog()
    one.high = 0.6
    one.pose = pose.sitting()
    one.pose.head.turn = 25.0
    return one.whole()
}
```

- `animal(name)`: 21 of them, `animal.names()` lists them, horse and wolf to crocodile, raven and rooster. Reshaped from those: `dog cat lioness leopard zebra donkey pig fawn`. Grown from joints alone: `elephant giraffe bear camel kangaroo`.
- Proportions, 1 as it is: `legs neck body tail muzzle horns head ears stout limbs bushy eyes`; `high` in metres.
- `pose`: `standing() walking(at) trotting(at) running(at) sitting() lying() grazing() howling() rearing()`, `flying(at)` for birds, `raised()` for a snake. A foot that stands is on the ground; legs keep their length, so a step that is too wide becomes shorter.
- `coat`: `base under belly mark tip socks brush nose muzzle hoof horns hair eyes` and `marks`: `plain stripes patches spots saddle`, with `share`, `size` and `seed`.
- `one.spot("nose")` is where a place is in that pose.
- A kind that is not there: `animal.made(joints, like)`. `joints` is a text of about ten lines, one for each limb, `NAME x y z thick | x y z thick ...` in metres with the head towards +z; `ELEPHANT` in [animal.kon](../../v2/engine/model/animal.kon) is one to begin with. `like` names the animals whose flesh it gets, `list[]` for the mean of all. Marked on 17 known animals, a body grown with the flesh of the *others* covers about 83 % of the outline of the real one, with its own about 92 %.

Makers of the meshes: [the note](../../v2/engine/model/animal_licence.md). Wings and fins are not learned yet; use a frame that has them.

## From a picture

[figure.kon](../../v2/engine/model/figure.kon) takes what stands before the ground of a `.png` or `.jpg`: the ground is what is seen through, or one colour that runs in from the rim.

```kon
let front = figure.load(String("orc_front.png"))
let side = figure.load(String("orc_side.png"))                 // from its left: its front is on the left
let sign = n.ofShape(front.pulled(1.0, 0.03), 0.004)           // cut out of a board 3 cm thick, holes too
let toy = n.ofShape(front.puffed(1.0, 0.0), 0.01)              // blown up; the second number is how thick, 0 as it comes
let clay = n.ofShape(front.carved(side, 1.8, 1.0), 0.01)       // 1.8 m high, right from both sides; 1 round, 0 square
```

`front.lines(high, off)` gives the outlines for `plate`, `sweep` or `lathe`. `carved` is a lump to work on: two outlines say nothing of what lies between them, a shield before the body and the body become one.

**Mark your work against the picture.** `workshop show FILE FUNC front=a.png side=b.png above=c.png held=h.png` answers for each side `cover` (1 is the same outline), `missing`, `extra`, and where in metres the most is missing or too much; `h.png` shows red for missing, blue for too much.
In code it is `figure.compare(net, figure, 0)`. Against another mesh: `net_learn.likeness(mine, like)`, which also tells how far the skins are apart.

## Light by itself

What the workshop shows, writes into a `.glb` or hands to a game has triangles only where the form bends. Nobody has to ask for it: a flat board keeps two triangles, a round cheek
keeps many, and no corner moves further than a 2500th of the model's length, or a tenth of the usual side where the net is fine, as in a face. `workshop show FILE FUNC light=0.002` allows 2 mm, `light=0` leaves everything as it was made. The answer
tells both numbers, `triangles_before` and `triangles`. So work with a skin as fine as clay needs, and do not thin it by hand.

A picture of the workshop throws shadows: a thing that floats shows a gap to its shadow.

## Names

| Part | Names |
|---|---|
| Forms | `box(wide, high, deep)`, `ball(radius)`, `egg(x, y, z)`, `cylinder(radius, high)`, `cone(bottom, top, high)`, `ring(radius, thick)`, `rod(from, to, thick)`, `tube(places, thick)`; the last two take one more number for another thickness at the end |
| Outlines | `outline(corners)`, `curve(corners)`, `polygon(radius, corners)`; `roundBox(wide, high, radius)`, `arch(wide, high)`; then `pulled(deep)` or `turned()` |
| Together | `a.join(b)`, `a.cut(b)`, `a.common(b)`; a second number is how many metres wide the two grow into each other. `together(list)` joins many |
| Placed | `move(x, y, z)`, `up(y)`, `turnX`, `turnY`, `turnZ`, `scale(by)`, `mirrored()`, `bothSides()`, `repeat(times, x, y, z)`, `around(times)` |
| Changed | `thicker(by)`, `hollow(wall)`, `round(radius)`, `bend(degrees)`, `twist(degreesPerMetre)` |
| Looks | `paint(red, green, blue, stuff)` with `FELT`, `STONE`, `WOOD`, `PAPER`, `METAL`, `GLASS`, `GLAZE`; `fur(red, green, blue, long, brushed)` for a figure |

## Nets: faces and edges one by one

A shape is said as a solid. A net is said as a surface, and worked on as in Blender's edit mode: choose faces or edges by what they are, then pull, set in, bevel, cut, fill or bridge them.
The names are those of [net.kon](../../v2/engine/model/net.kon).

```kon
import "../../v2/engine/model/net.kon" as n
import "../../v2/engine/model/shape.kon" as m

pub func crate(): n.Net {
    let block = n.box(1.0, 0.6, 0.6).up(0.3)
    let dug = block.insetEach(block.facing(0.0, 0.0, 1.0), 0.06, -0.04)
    return dug.bevel(dug.sharp(60.0), 0.01, 3).part("crate", m.paint(0.35, 0.2, 0.1, m.WOOD))
}
```

- Every call gives a new net and leaves the old one. A choice belongs to the net it was made on: after a change, choose again. An old choice is refused.
- `tops()` and `sides()` are what the last call pulled out or set in, and the walls round it. So after `let up = block.extrude(roof, 0.2)` comes `up.inset(up.tops(), 0.05)`.
- What cannot be done stands in `fault`, with the call, the place and the way on. The first fault counts.
- Soft forms come out of a coarse box: a few squares, `extrude` for legs and ears, then `smooth(3)`. `crease` keeps an edge sharp.
- A body with a head, legs and a neck: `tube` and `ball` that overlap, all `with` each other, then `fused`. It gives one soft skin.
- `GLAZE` and `METAL` throw hard lights; skin, wood, plaster and roof tiles look better as `FELT`, `WOOD` or `STONE`.
- A net may be open. `rims()` lists its holes, the longest first, and the workshop tells them as `holes`.

| Part | How it is called |
|---|---|
| To begin with | `box(wide, high, deep)`, `ball(radius, sides)`, `evenBall(radius, rounds)`, `cylinder(radius, high, sides)`, `cone(bottom, top, high, sides)`, `ring(radius, thick, sides, round)`, `grid(wide, deep, across, along)`; the middle of each is (0, 0, 0). `raw(places, faces)`, `ofShape(shape, cell)` |
| Out of an outline | `plate(outline, thick, bevel)` a board from z = 0 to `thick`; `frame(outline, wide, thick, bevel)` only its border; `sheet(outline)` one flat face; `lathe(line, sides)` turned about y. Outlines, of shape.kon: `outline`, `curve`, `polygon(radius, corners)`, `roundBox(wide, high, radius)`, `arch(wide, high)` which stands on y = 0 |
| Along a line | `tube(places, thicks, sides)` with round ends and a thickness for each place, or a few spread evenly: `list[0.02 as f32, 0.01]`. `sweep(outline, places, end)`, `sweepSized(outline, places, sizes)`. `loft(rounds)`, a skin over rounds of equally many places. Lines: `line(places, each)` smooth through all of them, `spiral(from, to, turns, rise, steps)` round the y axis, `bezier(places, each)` place, handle, handle, place ..., `evenly(places, gap)` |
| Said in one call | `block(wide, high, deep, bevel)` a box with round edges; `coil(outline, from, to, turns, rise, steps)` a shell round the y axis, x of the outline outward; `limbs(places, thick, bonds, cell, soft)` one skin round a skeleton, `bonds` naming two places at a time; `gabled(kinds, columns, rows, wide, slope, sag, seed)` both slopes and the ridge caps; `gable(slope, wide, foot, under)` the outline of the wall below it; `thread(radius, deep, pitch, high, sides)`; `hull(places)`; `letters(font file, words, high, thick, bevel)`; `pebble(wide, seed)` |
| Between ribs, in layers | `web(ribs, thicks, skin, sag, belly)`: every rib a line of places, the skin hangs `sag` between their ends; then `tops()` is the skin and `sides()` the ribs. `body.scales(faces, kinds, gap, way, lift, sizes, seed)`: laid over each other along `way`, a line of places or one direction; a scale is made lying flat, its free end at +z. `sizes` spread along the way |
| Cloth and paper | `cloth.drape(skin, held, stiff, off, seconds)` falls onto a body and hangs in folds; `crumple(corners, path, share, seed)` |
| Kit | `rope(places, thick, strands, turn)`, `chain(places, long, thick)`, `pipe(places, radius, bow)`, `gear(teeth, tooth, thick, hole)`, `bolt(radius, long)`, `nut(radius)`, `bricks(wide, high, brick, mortar, seed)`, `gem(wide, sides)`, `evenBody(4, 6, 8, 12 or 20 faces, radius)`, `moulding(outline, places, up, closed)` with mitred corners, `hipped(outline, degrees)` a roof that slopes on all sides |
| Grown and broken | `tree(high, thick, branches, levels, spread, lift, seed)` and `ivy(skin, from, stems, long, thick, seed)` give `wood` and `leaves(kinds, share, vary, seed)`; a leaf lies flat, its stalk at (0, 0, 0), its tip at +z. `rock(wide, cuts, rough, seed)`, `crystals(count, high, thick, spread, seed)`, `grass(blades, high, wide, spread, seed)`, `whorl(kind, count, wide, low, high, small)` petals and seeds, `lock(places, wide, thick, core)` hair. `body.shatter(count, seed)` gives a list of pieces that fit together again; `skin.grow(corners, rounds, more, apart, seed)` lays a rim in frills |
| A whole scene as text | `map(list[String("##.."), String("#..T")], "#T", list[wall, tree], 1.0)`: each letter one of the things, on squares so many metres wide, the first line at the back |
| Many of them | `body.strew(faces, kinds, count, apart, vary, seed)` over a skin, `inRow(places, kinds, gap, vary, seed)` along a line; one more argument for `strew`, a choice of corners, says where it is dense. `chance(seed, k)` from 0 to 1 |
| Rows | `tiles(kinds, columns, rows, wide, down, seed)`: roof tiles and shingles, laid from y = 0 down on a wall that looks to the front; turn it to the slope of the roof. `roof(kinds, columns, rows, wide, slope, sag, seed)`: one slope of a roof with its boards, bent along `slope`, places `m.at(out, up)` from the ridge down, the ridge hanging `sag` metres through; `turnY(180.0)` gives the other side |
| In one piece | `stairs(wide, high, deep, steps, bevel)`: the highest step against z = 0, going down to the front |
| Faces | `all()`, `facing(x, y, z, degrees)`, `inside(low, high)`, `nearest(x, y, z)`, `named(part)`, `withCorners(count)`, `byChance(share, seed)`, `grown(faces, times)`, `shrunk(faces, times)`, `linked(faces)`, `flat(faces)`, `tops()`, `sides()`, `like(faces, off)`, `every(faces, step, first)`, `ofArea(from, to)`, `closedIn(edges, at)`. Of a loft, tube, sweep or lathe: `rows(from, to)` the rounds, `columns(from, to)` the strips along it, for bands of colour |
| Edges | `edges()`, `sharp(degrees)`, `border(faces)`, `edgesOf(faces)`, `along(x, y, z)`, `edgesInside(low, high)`, `nearestEdge(x, y, z)`, `loopsOf(edges)`, `ringsOf(edges)`, `open()`, `ridges(degrees)`, `folds(degrees)`, `path(from, to)` |
| Corners | `cornerAt(x, y, z)`, `cornersInside(low, high)`, `cornersOf(faces or edges)`, `cornersAlong(path, reach)`, `cornersFacing(x, y, z)`, `cornersByChance(share, seed)`, `ramp(from, to)`, `clouds(size, seed)`, made softer by `soften(corners, times)`. They are chosen by shares from 0 to 1, so an edit fades out. `times(2.0)`, `with`, `both`, `without`, `others`; `facesOf`, `edgesOf` turn them into faces and edges |
| Corners changed | `moveCorners(corners, x, y, z)`, `scaleCorners`, `turnCorners(corners, axis, degrees)`, `raise(corners, by)` along the skin's own direction, `mixBy(other, corners)`, `weld(corners)`, `tie(from, to)` an edge between two of one face, `faceOver(places)` |
| Choices together | `a.with(b)`, `a.both(b)`, `a.without(b)`, `a.others()`, `a.count()` |
| Faces changed | `extrude(faces, by)`, `extrudeTo(faces, x, y, z)`, `extrudeEach(faces, by)`, `inset(faces, wide, deep)`, `insetEach(faces, wide, deep)`, `subdivide(faces, times)`, `poke(faces, by)`, `extrudeAlong(faces, places, end)`, `circle(faces)`, `plane(faces)`, `remove(faces)`, `only(faces)` |
| Edges and cuts | `bevel(edges, wide, steps)`, `bevelUpTo` and `insetUpTo` take the width that still fits, `spin(faces, at, axis, degrees, steps)` pulls faces out in a bow, `beside(edges, wide)` a line of edges on both sides, `knife(places, way)` cuts a drawn line into what looks against `way` (a round line marks its inside as `tops()`), `collapse(edges)`, `bevelShaped(edges, wide, list[at(x, y)])` a moulding of your own, `bevelCorners(wide)`, `turnEdges(edges)`, `slide(edges, way, share)`, `dissolve(edges)`, `rip(edges)`, `extrudeEdges(edges, x, y, z)`, `loopCut(edges, times)`, `loopCutAt(edges, share)`, `slice(at, way)`, `half(at, way)` |
| Holes | `fillHole(which)`, `fillHoles(most)`, `gridFill(which, across)`, `bridge(faces, faces, steps)`, `bridgeHoles(one, two, steps)` |
| Cleaned | `merge(far)`, `outward()`, `flipped()`, `flattened(degrees)`, `triangles()`, `squares(degrees)`, `coarser(times)` takes a subdivision back, `fewer(count)`, `pieces()` every loose body as a net of its own. `quads(size)`: the skin laid out anew in nothing but squares about `size` wide that run along the form and along its sharp edges, for a body that is to be worked on by hand, bent or smoothed |
| Placed | as a shape, and `stretch(x, y, z)`, `stand()`; `with(other)` puts two into one net and does not grow them together |
| Joined and cut | `join(net)`, `cut(net)`, `common(net)`: both closed, edges stay sharp, faces out of reach stay as they are. Then `tops()` is what came from the other one, and `border(tops())` the rim, ready for `bevel`. `imprint(net)` only draws the line where the other one passes through |
| Clay | A brush led along a stroke, places on or near the skin; one place is a dab. `stroke(path, reach, by)` puts on, below 0 dents; `groove(path, reach, deep)` a fold, below 0 a ridge; `swellAlong(path, reach, by)`; `pinch(path, reach, share)`; `rub(path, reach, times)` smooths; `level(path, reach, share)` flattens, `scrape` only takes off and `fill` only fills up; `layer(path, reach, by)` puts on a strip of one thickness; `nudge(path, reach, by)` pushes the skin along; `draw(path, reach, end)` draws out a horn, an ear, a leg. First `even(cell)` for a fine skin, or `fine(path, reach, size)` only there. `skin.led(places)` lays a stroke on the skin, `across(path)` is the same on the other side, `keep(old, faces)` a mask |
| Grown together | `fused(cell, soft)`: all pieces become one skin of even faces `cell` wide, grown together `soft` metres where they meet; then `relax(0.5, 4)` calms it. For a body 0.3 m long a cell of 0.003 does. `shape(cell)`: the net as a shape, to `join`, `cut` or `round` it |
| Formed | `follow(places)` what stands along y goes along a line, `lattice(across, up, along, list[knot(x, y, z, by)])`, `wave(way, long, by)`, `lean(x, z)`, `whirl(at, way, reach, degrees)`, `joint(at, way, axis, reach, degrees)` bends a neck or a knee, `carry(moved, held, by, axis, degrees)` moves some faces while others stay and the skin between bends, `calm(times)` smooths without shrinking, `keener(share)`, `symmetric(1.0)`, `mix(other, share)`, `toBox(share)`, `toTube(share)`, `blocks(cell)` built of cubes, `cells(by, size, seed)`, `struts(wide, thick)`, `smooth(times)`, `crease(edges, hard)`, `solid(thick)`, `relax(share, times)`, `toBall(share)`, `cage(before, after)` bends it as a coarse closed skin round it was bent, `bend(degrees)`, `twist(degreesPerMetre)`, `taper(top)`, `pull(at, reach, by)`, `swell(at, reach, by)`, `rough(by, size, seed)` |
| Looks | `part(name, paint)`, `paint(faces, name, paint)`, `shade(degrees)`, `likeOf(other)`, `laidBox(size)`, `laidRound()` once round, `laidRound(size)` as often as it fits |

Places are `vec(x, y, z)`; `sine(degrees)` and `cosine(degrees)` are there too.

### Laying one thing on another

Eyes, spots, buttons, windows and vines lie on something. Do not work out where: make a `surface` of the body once and ask it.

```kon
func dots(body: view n.Net): n.Net {
    let skin = n.surface(body)
    let spot = n.ball(0.01, 16).stretch(1.0, 0.25, 1.0).part("spots", m.paint(0.4, 0.2, 0.1, m.FELT))
    var out = n.empty()
    for y in list[0.02 as f32, 0.05, 0.08] {
        // From the left side straight in; the spot stands on what is met.
        out = out.with(spot.on(skin.ray(n.vec(1.0, y, 0.0), n.vec(-1.0, 0.0, 0.0))))
    }
    return take out
}
```

- `skin.ray(from, way)` is the first place a line meets, `skin.near(place)` the nearest one. A `Touch` has `found`, `at`, `out` (straight out of the surface) and `far`.
- `thing.on(touch)` or `on(touch, degrees)` stands it there, its y axis straight out. `thing.against(touch)` hangs it as on a wall, its front outward and its top up. A line that
  met nothing is a `fault` of the thing.
- `cloth.dropped(skin, way, off)` lets every corner fall along `way` onto it, `net.onto(skin, off)` sends every corner to the nearest place. `thing.align(its three places, three others)` lays one thing on another by three places. For a line that has to lie on a body, take the `at` of
  many rays, a little way along `out`, and lead a `tube` through them.
- `net.blend(skin, reach)`, said last, lights its rim like the body under it, so that no seam is seen.

Two larger ones: a [chest](../../v2/engine/model/examples/chest.kon) and a [piggy bank out of one box](../../v2/engine/model/examples/pig.kon).

### Houses from a plan

```kon
import "../../v2/engine/model/house.kon" as house

pub func home(): scene.Scene {
    var plan = house.plan(list[m.at(0.0, 0.0), m.at(6.0, 0.0), m.at(6.0, 4.0), m.at(0.0, 4.0)], list[0, 1, 1, 2, 2, 3, 3, 0])
    (edit plan).door(2, 2.5)
    (edit plan).window(0, 2.0, 1.6)
    return plan.built()
}
```

Corners are seen from above, x to the right and z to the front; walls name them two by two. A door or window says its wall and how far along it begins. `built()` gives walls, floor and windows, and
each door as a thing on its hinge. `rooms()` tells the corners, middle and floor of every room, to put furniture in. Walls that cross or a door too near a corner are refused with the reason.
`house.fromPicture(picture.load(file), wide, high)` raises what is dark in a drawn plan.

### A drawing with rules

[sketch.kon](../../v2/engine/model/sketch.kon) finds places by what is known about them. Put them down roughly with `at(x, y)`, say `level`, `upright`, `apart`, `same`, `square`, `along`, `corner`, `on`, `middle`,
`off`, `mirror`, `fix`, then `solved().outline(list[a, b, c])` goes into `plate` or `sweep`. `free` tells how much is still open; rules that contradict each other are a `fault` with a name.

### Pictures and other people's models

`picture.load(file)` of [picture.kon](../../v2/engine/model/picture.kon): `on(net, touch, wide, degrees)` is a stamp, a choice of corners for `raise` or `strew`; `land(wide, deep, high, across)` makes hills of a map of heights.
`open.glb(file)` of [open.kon](../../v2/engine/model/open.kon) reads a `.glb` as a net, to be mended and changed; `blend.of(bytes, name)` of [blend.kon](../../v2/engine/model/blend.kon) reads a `.blend` of Blender 2.63 to 3.4 without Blender, each mesh with its name, place and groups.
`net.tint(corners, name, paint)` colours what is chosen by more than a half, with a clean border cut through the faces.

### Things that stay apart: a scene

[scene.kon](../../v2/engine/model/scene.kon) keeps a body, its lid and its wheels as things of their own. `put(name, net or shape)` stands one there, `hang(name, on, net or shape, x, y, z)` hangs one on another and says
where it turns. In the `.glb` each is an object with its own origin, so in Blender the lid turns on its hinge. A function that gives a `scene.Scene` is shown like the others.

### Things that are ready: the shelf

226 things stand on a shelf ([shelf.kon](../../v2/engine/model/shelf.kon)): furniture, kitchen, machines, lamps, roads, trees, stones, fruit, vehicles, and whole rooms and streets. Look there before you build one. One call gives the thing with its lids, doors and wheels:

```kon
import "../../v2/engine/model/shelf.kon" as shelf

pub func corner(): n.Net {
    let sofa = shelf.made("sofa", list[3.0], 1)          // name, sizes, seed
    let red = shelf.made("house", list[8.0, 6.0], 1).painted("walls", m.pictured(m.paint(0.27, 0.10, 0.06, m.STONE), m.BRICK))
    let open = shelf.made("fridge", list[], 1).open(0.7)  // a net, its doors 0.7 open
    return sofa.whole().with(red.whole().move(0.0, 0.0, -9.0)).with(open.move(3.0, 0.0, 0.0))
}
```

`whole()` is it shut, `open(share)` open, `alive()` a model that moves, `sized(high)` the same in another size, `put(other, x, y, z, degrees)` one more thing beside it, `weight()` its kilograms.

Without writing Kon, [maker.kon](../../v2/engine/model/maker.kon) builds by words:

```text
maker list home                          what there is
maker make bed 1.4 glb=bed.glb           one thing; seed=, open=, high=, picture=
maker plan room.txt glb=room.glb         a scene, one thing a line: sofa 3 at 0.2 0 -1.4 turn 90
maker many oak count=12 out=trees        twelve oaks, none like the other
maker check                              looks over the whole shelf
```

### What it is made of

A picture that lies on a part is said by a word and drawn into the `.glb` with its relief: `part("wall", m.pictured(m.paint(0.27, 0.10, 0.06, m.STONE), m.BRICK))`. No file is read. The colour is that of the stuff; mortar and lichen bring their own.

| For | Stuffs |
|---|---|
| Buildings, roads | `BRICK`, `PLASTER`, `CONCRETE`, `TILES`, `MARBLE`, `ASPHALT` |
| Wood | `GRAIN` upright, `GRAIN_ACROSS` lying, `BARK`, `BIRCH` |
| Cloth, leather | `CLOTH`, `DENIM`, `KNIT`, `CARPET`, `LEATHER`; torn and dirty: `WEAVE`, `HIDE` |
| Ground, stones | `SOIL`, `ROCK`, `MOSS`, `SPECKS` for sand, salt, ash |
| Skin, iron | `BARE`, `SCARS`, `RUST` |

- They lie on in metres by themselves: a brick is 21.5 cm long on a wall of any size. On a round trunk say `laidRound(0.36)` while it stands upright, then turn it.
- Fruit and all that grew has a skin of its own, [skins.kon](../../v2/engine/model/skins.kon): `skins.on(body, "skin", m.GLAZE, skins.skin(0.6, 0.05, 0.02).top(0.3, 0.34, 0.03, 0.25).blush(0.7, 0.4, 0.05, 0.4), seed)`. `foot`, `top` and `blush` change the colour where the stalk was, where the sun came; `spots`, `stripes`, `pores`, `ridges`. `buds` covers it with small round buds side by side, and `skins.shared` lets many copies of one body use one picture. `skins.leafy` colours a leaf from its root to its tip, `skins.slice` is a cut fruit. `n.grains(line, rows, long, deep, seed)` is one closed body of cushions pressed together, as the grains of an ear of corn.
- Every stuff is told by [stuffs.kon](../../v2/engine/model/stuffs.kon) as a colour and a height at a place. A new one is one function there, a number in shape.kon, and a line in `shelf_test.kon`.

### Things that move

[machine.kon](../../v2/engine/model/machine.kon) turns parts about an axle: `machine.machine(still, list[machine.wheel("sails", sails, at, axis, 1.0)], "turn", 6.0)`; `opens` swings to and back, `lifts` goes along a line. People and animals: `human.person(1.0, 30.0).alive(list["idle", "walk", "slash"])`, and `who.carry(sword, "right")` before it puts a thing into the hand, which closes round its handle. Whoever moves does not go through himself.

`workshop show` takes `move=walk time=0.3` for one moment. It also says what runs into what, at which second and how deep ([meet.kon](../../v2/engine/model/meet.kon)); `meet.gap(a, b)` tells how far two things are apart.

### Before you say it is good

What the owner of this library found wrong, more than once, in things that had passed every check:

- **Hollow in life is hollow here**: a kettle, a sink, a drawer as wide as its front.
- **What carries is joined to what it carries**: a chair's back to its post, a leg to its seat. Look from behind and from below.
- **Nothing is a mark painted on a lump**: a fruit has a stalk, a tip and a colour that changes along it.
- **Nothing repeats evenly in nature**: another seed, another length, another angle for each branch.
- **Square things stay square**: a round of four sides stands at 45 degrees until you turn it.
- `workshop calls WORD` finds what is there already; ask it before you write a function.

## From a shape to a mesh

For a net: `net_out.mesh(net)` of [net_out.kon](../../v2/engine/model/net_out.kon). For a shape, [model.kon](../../v2/engine/model/model.kon): `make(shape, cell)` gives corners with normals, parts and how open each place is; `mesh(shape, cell)` the same for a game,
`g3.shape(edit app, model.mesh(cup, 0.002))`; `levels(shape, cell, count)` coarser ones for far away. `cell` is the size of the smallest thing that is
seen. `fair(shape)` chooses one that shows the thinnest form whole, down to the longest side in 500 parts.

The mesh is always closed. Edges are as sharp as they were said, and flat walls take few triangles however small the cells are.

## Figures

[rig.kon](../../v2/engine/model/rig.kon) sews a figure for `game3d` from a shape: `rig(name, body)`, `hang(joint, part, about)` for each part that moves, `eyes`, `lay` for what lies on
the body, `draw` for colour alone, `mouth`, then `sewn()`. How much a bone holds a place is how much its part decides the surface there, so a soft seam is a soft joint and nothing else has to be said.
It walks, runs, laughs and blinks as every figure of [game3d](GAME3D.md) does.

## For an AI: through `kon mcp`

The tools below take a shape, a net or a scene.

Start `kon mcp` at the top of the repository.

| Tool | What it does |
|---|---|
| `kon_model_show` | Eight views in one picture, or one large with `turn` and `high`. In words: size, triangles, whether it is closed, its parts with size and colour, pieces that do not touch, parts that differ from the last time, and remarks such as "spokes is 0.008 m thin". Writes `.glb` and `.stl` |
| `kon_model_change` | Puts a new text where an old one stands once. The file keeps it only when it passes the edit gate, builds and is a model; otherwise it stays as it was. A net that was open when it was last shown may stay open |
| `kon_model_back` | Takes the last change back, and the one before |

### What is wrong with it: `kon_eyes`

`kon_model_show` shows a shape; `kon_eyes` says what is wrong with any model or picture, whoever made it. Its findings are short, each with a place and, once for each word, the way on:

```json
{"path":"target/bird.glb"}
{"ok":false,"seen":[{"name":"target/bird.glb","ok":false,"faults":1,"facts":0,"findings":[{"kind":"fault","code":"K2-EYE-301","word":"floats",
 "said":"floats: nothing touches it, the nearest is Block (Stone), 5.00 cm away","at":[0.2,1.05,-0.2],"object":"Bird","part":"Feather",
 "hint":"move it until it goes in a little, or join the two"}],"notes":["24 triangles, 2 parts, 2 loose pieces, 1.000 x 1.350 x 1.000 m"]}]}
```

| Argument | What it does |
|---|---|
| `path` | A `.glb`, `.png` or `.jpg` file. With `other`, a second picture: where the two differ |
| `session` | Instead of `path`: the running game, its picture now and every model it has read (a game on `game3d.kon` says which) |
| `meant` | What is as it should be: `["through", "floats:Bird"]`, a word, or a word and a part or object |
| `facts` | `true` lists also what may be meant, such as a horn that goes into a head. Without it they are only counted |
| `pose` | `"Run@0.4"`: bent as 0.4 s into its movement. Joints open there, not at rest |
| `sheet` | `true`: its eight sides as a picture. `near` `[x, y, z, how far]` shows only what lies round a place, `side` `[round, up]` one side large |
| `dot` | `[x, y]` in that picture: which object, part and bone it shows, and where. Say the same `pose`, `near` and `side` |
| `from` | The `.kon` file the model was made from; findings then name its line |

[The eyes](../../v2/engine/eyes/README.md) lists every word and what they do not see.

The same without `kon mcp`: [workshop.kon](../../v2/engine/model/workshop.kon) says how at its top.
