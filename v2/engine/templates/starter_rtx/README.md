# GAME_NAME (KonEngine Vulkan RTX Live Game)

Built from `v2/engine/templates/starter_rtx` in pure Kon: an animated glTF hero, a pool that answers to what moves in it, sparks and mist, an overlay with real letters, hardware ray tracing (`VK_KHR_ray_query`), HDRI skies, clearcoat/iridescent/dispersive glass, volumetric sunbeams, AgX, and live `.kon` hot-reload.

A GPU without ray queries plays it too: the raster renderer takes over by itself. Set `KON_FORCE_RASTER=1` to see that on any machine.

Your own hero: a `.glb` with PNG pictures and clips named `idle`, `run` and `jump`; put its path into `heroFile()` in `rules.kon`.

Run live:
```powershell
target\konengine\KonLive.exe v2\games\GAME_NAME
```

Controls:
- `W A S D` + `Space` jump + `Shift` sprint + Mouse orbit
- `P` toggle Progressive Path Tracing (converges studio-clean when still)
- `F6` HDR sky | `F7` AgX | `F8` Volumetric fog | `F9` Depth of field | `L` Lens
- `F1` HUD timings | `F2` SVGF/Reflection denoiser | `F3` Hardware RT vs Raster (where there is RT)
- `[` / `]` sweep sun angle | `F12` PNG screenshot (`target/render_ng/shots/`) | `Esc` quit

Edit `rules.kon` while the game runs and save — `KonLive.exe` rebuilds in the background and hot-swaps your code in place without closing the Vulkan RTX window or losing your score/world.
