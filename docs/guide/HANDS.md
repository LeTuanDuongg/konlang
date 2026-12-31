# Hands: an AI plays a game as quickly as a person

An AI that takes a picture, thinks, presses a key and takes the next picture is too slow for a game. `kon mcp` gives it hands instead: it
writes a few lines of Kon, and they run inside the game before every tick, sixty to a second of the game. The AI thinks between two runs,
and the game stands still while it does.

```json
{"session": "...", "seed": 7, "until": "points > 5315",
 "reflex": "if !h.yes(\"running\") { h.tap(\"jump\") }\nif h.ahead(\"bee\") < 1.5 { h.press(\"duck\") }\nif h.ahead(\"bin\") < 1.8 { h.tap(\"jump\") }"}
```

The answer names what happened, with its tick, and only the numbers that changed. No picture is needed; `kon_game_screenshot` takes one.

## The tools

Start `kon mcp` at the top of the repository and a game with `kon_game_start`. `window` says how it is to be seen:

| `window` | |
|---|---|
| `"none"` | No window, no graphics card, no sound. The fastest, and the only one that can go back and try many seeds |
| `"hidden"` | A window nobody sees. This is the default; `kon_game_screenshot` works |
| `"shown"` | The game in its window at its own pace, for a person who watches. What the AI looks for and does stands over the picture |

| Tool | |
|---|---|
| `kon_hands_see` | The game's numbers, the five nearest things of each kind (metres ahead, up, right), the controls by name and what the game says of itself. No time passes |
| `kon_hands_play` | Plays a plan or a reflex and says what happened |
| `kon_hands_try` | The same in many runs, each with another seed, from one tick. Gives each run's end and `score`, and the worst, the middle and the best, with the last second of the worst that ended. The game is then where it was |
| `kon_hands_back` | Puts the game back to an earlier tick |

`seed` begins the next run with a number: the same number and the same keys give the same run. `from` goes back to a tick first, so
`"from": 0` plays from the start again.

## A plan

`steps` is a list. Each step holds what it presses until its condition is there, `atMost` so many ticks:

```json
{"steps": [{"press": ["jump"]},
           {"until": "ahead bin < 2 or ahead mushroom < 2", "atMost": 600},
           {"press": ["jump"], "until": "grounded = 0", "atMost": 20}]}
```

A step has `press`, `tap` (down anew), `walkTo` ([x, z]), `reflex`, `until`, `atMost`. Conditions are `metres >= 500` for a number of the
game's, `ahead bee < 3` and `near fox < 2` for the nearest thing of a kind, `happened star` for something that came about, joined with `and`
and `or`. When a condition does not come in time, the rest of the plan is left out: `step` and `why` say where it ended.

## A reflex

The lines become the body of `pub func tick(h: edit hands.Hands)`. Write that function yourself to have others beside it.

| | |
|---|---|
| `h.ahead("bee")`, `h.near("bee")` | Metres to the nearest one in front, or anywhere; `hands.FAR` when there is none |
| `h.things("bee")` | All of them, each with `.ahead`, `.up`, `.right`; `""` for every kind |
| `h.fact("metres")`, `h.yes("grounded")` | A number of the game's; whether it is not 0 |
| `h.happened("star")` | Whether something with this word came about in the tick before |
| `h.press("duck")`, `h.tap("jump")` | Held in this tick; pressed anew |
| `h.walkTo(x, z)`, `h.walkBy(ahead, right)`, `h.drag(right, down)` | Where a figure can walk to a place; turning the view |
| `h.stop("why")`, `h.say("words")` | Ends the step; a line for the answer |
| `h.tick`, `h.keep[0]` to `h.keep[15]` | The tick, and numbers that stay from tick to tick. Everything else is forgotten |

A reflex runs in the interpreter of [`kon sandbox`](SANDBOX.md): no file, no network, no clock. It has 3,000,000 steps and half a second a
tick, and 16 MiB. One that goes beyond that, or stops itself, ends the plan with `why: "fault"`; the game goes on being playable. The
interpreter runs in the game's host, without the container that `kon sandbox run` puts round a process.

## What an answer says

`why` is `until`, `atMost`, `stop`, `over` (the game says that the run has ended), `time`, `closed` or `fault`; `words` says it in words.
`events` lists what happened, `changed` the numbers that are not as they were. `notSeen` names what the reflex looked for and never found,
with the names there are. After `over` and `fault`, `lastSecond` is a table of the last sixty ticks: numbers, how far the things were, and
what was held. That is where to read why it fell.

## A game that shows itself

A game on [`game3d.kon`](GAME3D.md) shows its figures, lanterns, sparks, shown shapes and `note` numbers by itself; `g3.sees(edit app, "firefly", at)`
names something else. A game without that engine calls [`hands.kon`](../../v2/engine/hands.kon) in every step:

```kon
if hands.watched() {
    hands.control("jump", 32)
    hands.fact("metres", run.metres)
    hands.thing("bee", bee.x - run.x, bee.y, 0.0)
    if fell { hands.over("ran into the bee") }
}
```

- Say in `hands.about("bee: duck under it")`, when `dt == 0.0`, what a control does, what comes and how points are made: that is what whoever has never seen the game asks first.
- Show what a player could see, and no more: what lies behind the edge of the picture is not there.
- `hands.seed()` gives the number the next run is to begin with, once.
- `hands.blind()` says that there is no window. Make none, draw nothing, and do the rest as ever.
- `hands.goingBack()` holds in `onReload` while an earlier moment is put back: whatever the state holds is there already.
- `hands.caption()` is the line for a person who watches.
- Take no time and no chance from outside. A game has to come to the same place from the same state and keys, or going back leads elsewhere.

[`kon_chay/sense.kon`](../../v2/games/kon_chay/sense.kon) is an example of one page.

## Limits

- Building a reflex takes 1.2 to 1.6 seconds, since WebAssembly still goes through Clang ([what it needs](WEB.md)). The same lines are built once.
- Games that `kon` runs in KonLive only: `game3d.kon`, and games with their own window (`kon.rtx`).
- `kon_hands_try` plays its runs one after the other, in one process.
- An image of the state is kept every five seconds of the game, at most 64 and 256 MB; then every second one goes. Going back plays the rest again.
- An edit of the code or a tweak forgets the images: from there it goes back no further.

## Test

`v2/engine/hands_test.kon` plays Koni Chạy and the fireflies through `kon mcp`; its first lines say how to build it. `faults` plants faults and
wants each one noticed.
