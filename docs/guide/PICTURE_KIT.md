# What KonRender has ready for a game

Each part below is a file of `v2/engine/render_ng`. A game puts it into its scene in a few lines, and pays for it only where it is used. The head of
each file shows the whole of its use; the material table (`v2/games/material_table`) shows all of them running, at every level of the picture.

| You want | File | The line that matters | See it in the material table |
| --- | --- | --- | --- |
| Clouds | `clouds.kon` | `r.clouds.weather.cover = 0.45` | F7 |
| Rain, storm, snow, puddles, the time of the year | `weather.kon` | `we.turn(edit r.weather, we.RAIN)` | F7 |
| Woods and meadows that sway | `plants.kon`, `stands.kon` | `st.plant(edit wood, oak, at, 1.1, turn)` | F7 |
| Flags, curtains, capes | `cloths.kon` | `cloths.hang(edit rail, edit scene, view net, 20, 10, 6, cloths.silk(red))` | not there yet |
| The cape or hair of a figure from a file | `loose.kon` | `ls.loosen(edit loose, view cast, who, view one.free, ls.like(one.what))` | not there yet |
| Hair and fur | `strands.kon` | `st.grow(edit salon, edit scene, head, list[], st.long(brown, 0.45), over)` | not there yet |
| Things that break as their material does | `matters.kon`, `ruins.kon` | `ma.put(edit site, edit scene, edit world, shape, ma.OAK, blow, 60)` | F6 |
| Sand, earth, snow and mud that keep marks | `matters.kon` | `ma.field(edit site, edit scene, corner, 2.0, 3.0, 0.09, 0.02, ma.SNOW)` | F6 |
| A mesh that a formula moves | `warps.kon` | `wp.bend(edit w, edit scene, item, wa.JELLY, 1.0)` | F4, "Soft ball" |
| A shader of your own over the picture | `films.kon` | `rn.add_film(edit r, view gpu, "film_ink_comp", false)` | F3, "Post effect" |
| Fire and smoke, water thrown up, particles | `blaze.kon`, `spray.kon`, `swarm.kon` | `rn.fire(edit r, at, 0.2, 1.0)` | F4, "Particles", for the particles |
| An explosion | `swarm.kon` | `swarm.goes_off(bang, edit r, at)`, after one `swarm.bang(edit r, 1.5)` | F6 |

## A formula of your own

Copy `shaders/warp_swim_comp.kon` for a mesh. Its one function takes a point at rest and gives where it is now; the normals, the shadows and the
blur of motion follow by themselves. Tell the game with `wp.own(edit w, "my_warp_comp")` and use the kinds from `wa.OWN` on.

Copy `shaders/film_ink_comp.kon` for the picture. It gets the picture so far, how far away everything is and which way it looks, and twelve numbers
of the game's. `rn.add_film(..., false)` runs it on the light of the scene, before the bloom; `true` on what the screen shows.

## What they do not do

- A mesh that is moved keeps the grain it is covered with, but a photograph on it would swim: give it a grain, or only a colour.
- Leaves do not keep the rain off what stands under them; roofs do.
- Hard ground gets soot from a charge, and no crater; loose ground gets both.
- None of this has been measured on a telephone.
