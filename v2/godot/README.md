# Writing a Godot game in Kon

This folder lets a Kon program run inside Godot 4.7 or newer, without changing the engine. `kon_godot.c` is a
GDExtension that adds one node class, `KonProgram`. Put that node in a scene, and the Kon program's `main` runs when the
node is ready.

The program is a loop that hands control back to Godot once per step:

```kon
import "godot.kon" as godot

func main(): i32 {
    let sprite = godot.keep(godot.create("Node2D"))
    godot.addChild(godot.me(), sprite)
    var x: f64 = 0.0
    while true {
        let kind = godot.next()
        if kind == godot.eventStop() { return 0 }
        if kind == godot.eventProcess() {
            if godot.actionHeld("ui_right") { x += 100.0 * godot.delta() }
            godot.set(sprite, "position", godot.vector2(x, 0.0))
        }
    }
    return 0
}
```

Code before the first `next()` is the node's `_ready`. `next()` returns `eventProcess()` for each `_process`,
`eventPhysics()` for each `_physics_process`, `eventSignal()` for a connected signal, and `eventStop()` when the
node is going away.

For batched data, `floatBuffer(ViewSlice<f32>)` copies the selected elements
into one Godot `PackedFloat32Array`. `setTransforms3D` takes one
`ViewSlice<TransformRows3D>` for a 3D `MultiMesh`. Each record stores three
rows as `xx, xy, xz, tx`, `yx, yy, yz, ty`, and `zx, zy, zz, tz`. Set the mesh's
instance count to the slice length and leave color and custom-data channels
disabled. The call returns `false` for an invalid mesh or count. The bridge
caches Godot method bindings and uploads the whole buffer in one call.

## Signals

`connect` gives a number for the connection, or 0 if it failed. Each time the signal fires, `next()` returns
`eventSignal()`, and `signalConnection()` says which one it was:

```kon
let pressed = godot.connect(button, "pressed")
while true {
    let kind = godot.next()
    if kind == godot.eventStop() { return 0 }
    if kind == godot.eventSignal() {
        if godot.signalConnection() == pressed { print("pressed") }
    }
}
```

Signals wait in a queue until the next `next()`, even one fired by a call from Kon, and they come before the step that
follows them. So Kon code never runs in the middle of Godot's work, and it is safe to change the scene while handling
one. `signalArgCount` and `signalArg` read up to six arguments, and those handles last until the next `next()`. A
signal connected this way cannot return a value to Godot, and up to 1024 can wait at once; beyond that one is dropped
with an error.

## Set up a project

From the root of the source, for a new or existing folder:

```bash
KON=<kon.exe> GODOT=<Godot console exe> node v2/godot/install.js <project folder>
```

This adds the Kon plugin in `addons/kon` and enables it, and makes `main.kon` and `main.tscn` if they are not there.
Keep your code in `main.kon` and in files it imports, with `import "addons/kon/godot.kon" as godot`.

Then everything is in Godot. `.kon` files show in the FileSystem dock and open in the Script editor on double-click, and
pressing Run saves and builds `main.kon` first. A mistake stops the run and its error appears in
the Output panel, with the file, line and column. For colors, choose Edit > Syntax Highlighter > Kon. In the editor the
`KonProgram` node exists, but the program runs only when the project does.

The plugin finds kon at `%LOCALAPPDATA%\Kon\kon.exe`, or through the `KON` environment variable. It adds `kon` to the
editor's list of text file types, a setting that applies to all projects on the machine.

`demo/main.kon` is a small game using Godot's own nodes for drawing, physics and collision. `games/skyroll` is a 3D game
with three levels, moving platforms, a menu and sound. Install the plugin into either with `install.js`, then open it.
Add `-- --autoplay` to the Godot arguments and it plays itself.

## Scenes and export

Scenes can be made in the editor and used from Kon. `instantiate("res://enemy.tscn")` makes a copy, `addChild` adds it,
`node` finds its children by path, and `connect` takes their signals, such as a button's `pressed`.

To ship a game, add a Windows Desktop preset, as in `demo/export_presets.cfg`, and export from the editor or with
`godot --headless --path <project> --export-release "Windows Desktop" game.exe`. This needs Godot's export templates.
The game is `game.exe`, `game.pck` and the program's DLL, kept in one folder.

Before exporting Android, run `node v2/godot/build.js <source.kon> <project>`
with the same `KON`, `GODOT` and `KON_CLANG` used for Windows. The build finds
an installed Android NDK through `NDK_CLANG`, `ANDROID_NDK_HOME`, or the Android
SDK's `ndk` folder. It emits both `windows.x86_64` and `android.arm64` entries in
the `.gdextension` and links the Android ARM64 library against API 28. Set
`KON_GODOT_ANDROID=0` for a Windows-only build. The editor plugin rebuilds the
Windows DLL on Run. Re-run `build.js` after Kon changes destined for Android.

## Tests

`node v2/godot/test.js` builds and runs the bridge test and the demo in headless Godot. It needs the same `KON` and
`GODOT`.

## The API

Every Godot value is an `i64` handle, and 0 is nil. A handle lasts until the next `next()` unless `keep` holds it, and
then until `release`. Methods and properties are found by name at run time, so all of Godot's API is reachable, and a
misspelled name is reported at run time rather than by the compiler.

| Purpose | Calls |
| --- | --- |
| Make values | `ofBool`, `ofInt`, `ofFloat`, `ofText`, `ofString`, `vector2`, `vector3`, `color` |
| Read values | `isNil`, `asBool`, `asInt`, `asFloat`, `asText`, `x`, `y`, `z` |
| Objects | `me`, `create`, `instantiate`, `singleton`, `node`, `addChild` |
| Use objects | `call`, `call1`, `call2`, `call3`, `get`, `set` |
| Upload buffers | `floatBuffer`, `setTransforms3D` |
| Steps | `next`, `delta`, `eventStop`, `eventProcess`, `eventPhysics`, `eventSignal` |
| Signals | `connect`, `signalConnection`, `signalArgCount`, `signalArg` |
| Other | `keep`, `release`, `actionHeld`, `quit` |

## Limits

- The supported extension targets are Windows x86-64 and Android arm64. The
  program has its own stack and runs on Godot's main thread on both targets.
- One running `KonProgram` per process. A second node stays idle and reports an error.
- The demo uses the Mobile renderer on D3D12, which has been stable. On the Intel graphics this was developed on, Godot's
  Compatibility renderer on OpenGL crashes inside the driver at times, and once began hanging every OpenGL window until
  the machine restarted, including in projects with no Kon in them. Whether running Kon programs makes this more likely
  has not been settled. If Godot stops responding, restart the machine, and prefer D3D12.
- `call` takes at most three arguments through this API.
- A `String` crosses one byte per call, and each call looks its method up by name, so a very large number of calls per
  frame will cost more than the same work in C++.
- A running game keeps its DLL locked, so stop the game before building. The editor itself holds only a copy.
- The plugin builds `main.kon` only when the project runs, and has no completion or error marks in the Script editor.
- If Godot exits within the first seconds of a project's first open, while it is still recording the new class, it can
  crash. `godot --import` on a new project does this every time. The next open works, and so does staying open until
  the editor has loaded.
- A failing Kon panic ends the Godot process with it.
