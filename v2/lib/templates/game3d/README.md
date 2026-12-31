# GAME_NAME

A 3D Kon game made by `kon new GAME_NAME --game3d`: an orange runner on a checkered field picks up coins. It draws
with the pure-Kon software renderer (`std/soft3d.kon`), so a run with no window gives the same pixels every time.

| Command | What it does |
| --- | --- |
| `kon play` | Plays it live in a window. Save `src/game.kon` while it runs: it is rebuilt beside the game and swapped in, the state kept. A failed build leaves the game running. |
| `kon play --headless --ticks 120 --shot-dir build/play/shots --inputs "60*moveX=1;60*jump"` | 120 fixed ticks with no window: PNG frames and `telemetry.json` (frame time, allocations, live blocks, state checksum). |
| `kon test` | Runs `src/game_test.kon`. |
| `kon run` | Runs `src/main.kon`: two seconds of the game with no window. |
| `kon mcp` | The same through MCP tools for an AI agent: `kon_game_start`, `kon_game_step`, `kon_game_screenshot`, `kon_game_inspect`, `kon_game_tweak_live`, `kon_game_reload`. |

`src/game.kon` holds the six functions the host calls: `init`, `step`, `render`, `save`, `load`, `onReload`.
`step(dt = 0)` only draws. A reload keeps the running state: what `init` made stays as it was, so change the code in
`simulate`, `draw` or `render` to see a change at once (or restart for a new `init`). `@tweak` constants (`speed`, `sky`) can be changed while the game runs.
`kon.ai.json` tells an agent where everything is.

Keys in the live window: W A S D move, mouse looks, Space jumps, Shift runs, Esc quits.
