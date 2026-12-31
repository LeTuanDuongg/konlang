# See, use and replay a game's menus

A game whose menus are made with `std/ui_widgets.kon` can be read and used by an agent through `kon mcp`: the widgets with their places and state, a click by name, the faults of a layout, and the whole run kept as a file that a test plays again.

## In the game

```kon
import "std/play_ui.kon" as play_ui
import "std/ui_widgets.kon" as w

let input = play_ui.input(edit game.held)      // held: play_ui.Held, made with play_ui.held()
w.begin(edit game.ui, view input, screen)
if w.button(edit game.ui, "Play") { ... }
w.end(edit game.ui)
play_ui.publish(edit game.ui, edit game.widgets) // widgets: List<u8>, room that is used again
```

Do this once in each step with `dt > 0`, and only draw when `input.draw` is set. The same game takes the real mouse and keyboard under `kon play`, and in a browser with [`--web`](WEB.md). [The demo of the tests](../../v2/compiler/tests/fixtures/ui_demo/src/game.kon) has a menu, settings, a HUD and a dialog.

A widget you draw yourself joins the tree through `w.note(...)`, with the id you interact with.

## The tools

| Tool | What it does |
| --- | --- |
| `kon_ui_tree {session}` | The last frame's widgets in drawing order: `id`, `parent`, `kind`, `label`, `x y w h`, `visible`, `enabled`, `focused`, `clipped`, `overlapped`, and `text`, `checked` or `value` |
| `kon_ui_act {session, action, id or label, ...}` | `click`; `type` with `text` and `replace`; `drag` to `toId`, by `dx` and `dy`, or a slider to `value` from 0 to 1; `key`; `wheel`. Gives the widgets afterwards |
| `kon_ui_assert_layout {session}` | `clean`, and `problems`: `clippedText`, `cut`, `offScreen`, `zeroSize`, `overlap` (two clickable widgets) and `sameId` |
| `kon_replay_save {session, path}` | Writes the run so far |
| `kon_replay_verify {project, path}` | Builds the project, plays the file in a new process and compares |

An `id` is made from the window's title and the widget's label, as decimal text because JSON numbers do not hold 64 bits. It stays the same while those two do. A label is enough when one widget that answers has it.

An action is the input a person would give, over several ticks: the pointer moves there, the button goes down, then up. So a widget behind a dialog or an open list does not answer, and the tool says so instead of acting. A widget scrolled out of sight must be scrolled to first. What lies in a scroll view and is merely out of sight is no fault of the layout.

Without `ui_widgets` there is no tree, but `kon_game_step` takes `pointerX`, `pointerY`, `mouseBtn` and `wheel` in frame pixels.

## Without a server

```text
kon play GAME --ui-check --ticks 2          exit 1 when the layout has faults or the game shows no widgets
kon play GAME --record run.kin              keep the inputs of a game you play, until its window closes
kon play GAME --ticks N --inputs SPEC --record run.kin   the same for a headless run, with a check after every tick
kon play GAME --verify run.kin              exit 1 when the run differs, 2 when the file is not one or was changed
```

A project's `replays/*.kin` are its test replays: the edit gate of `kon mcp`
refuses an edit that changes one, unless the agent declared it, and then writes it again with the play host's
`--verify FILE --rebase NEW` (every input runs, and NEW gets what the game has now at each check).

`--ui-check` looks at the last frame of `--ticks`, so `--inputs` can bring another screen there first.

## What a replay compares

The file (`KIN1`) has every input in order, ticks that are alike once: buttons, sticks, pointer, wheel, menu keys and typed text, and the length of a tick. At checks on the way it has three sums: the state hash the game gave with `play.setState`, the sum of what its `save` writes, and the bytes of its widget tree. Checks are made at every report of `kon_game_step`, every action, each second of a recorded window, and after every tick of a headless `--record` run. `--verify` stops at the first check that differs and says at which tick and in which of the three. The cause lies between that check and the one before.

The replay holds inputs and no state. It comes out the same only when the game depends on nothing else: not on the clock, the network, files or a random seed from outside. After `kon_game_reload` or `kon_game_tweak_live` the answer of `kon_replay_save` has a `note`, because the inputs alone no longer make that run. What a game neither saves, hashes nor shows as a widget is not compared. The pixels are not compared.

Typed text is in the file as it was typed. Do not record a run with a password in it.

This is not `kon replay`, which runs a program that failed again from its crash trace.

## Limits

- Windows for the window and the sessions. The replay's inputs gave the same sums in WebAssembly, in the tests.
- KonEngine games have neither the widget tools nor replay files yet.
- One step takes at most one menu key and the text typed after it, so bursts keep their order and take some steps.
- In a browser, text comes from key events. An input method that composes in its own box (Chinese, Japanese) gives none.
- `overlap` looks at pairs of clickable widgets of the same layer. A picture over a button is not seen.
