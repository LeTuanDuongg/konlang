# Kon on Android

`build.js` compiles a Kon program with the Android NDK, either as a command-line program or as an installable APK.
No Java, Gradle or Android Studio project is involved. It needs Android 9 (API 28) or newer on the device, because
`std/process` uses `posix_spawn`.

On the build machine: `target/v2-current` built, the Android SDK with an NDK and build-tools, and a JDK for `keytool`.
The SDK is found through `ANDROID_HOME` or `%LOCALAPPDATA%\Android\Sdk`.

## A command-line program

```bash
node v2/android/build.js exe v2/android/hello.kon target/android/out/hello --abi x86_64
```

`--abi` is `x86_64` or `arm64-v8a`. Push it to `/data/local/tmp` with `adb` and run it there.

## An APK

A program that uses `gfx.kon` runs unchanged. The APK holds both `arm64-v8a` (phones) and `x86_64` (emulators) unless
`--abi` narrows it, and is signed with a debug key made in `target/android`.

```bash
node v2/android/build.js apk v2/gfx/lantern.kon target/android/out/lantern.apk --name "Lantern Run" --id dev.konlang.lantern --controls "pad,J=32,M=77"
```

`--controls` chooses what is drawn on screen:

| Item | Meaning |
| --- | --- |
| `pad` | direction pad that holds the arrows and WASD together |
| `wasd` | direction pad that holds only WASD, for a game where the arrows do something else |
| `J=32` | button labeled J, holding key code 32; labels are one capital letter or digit |
| `D=1000` | button labeled D, holding mouse button 0; 1001 is mouse button 1 |

A finger on the picture is the left mouse button, or mouse look once the program calls `lookEnable`. The back button
sends the close event. Without a window, `poll` waits, so the program stops while the app is in the background.

The controls for the games in `v2/gfx`:

| Game | `--controls` |
| --- | --- |
| `lantern` | `pad,J=32,M=77` |
| `skyhold` | `wasd,J=32,D=1000,B=1001,M=77` |

## Device verification

```powershell
$env:ANDROID_SERIAL = "127.0.0.1:16384"
node v2/android/test.js
```

The test checks the ELF architecture, pushes binaries through ADB, and verifies
their exit codes on the selected device. It covers allocation/printing, floats,
cleanup, fixed arrays and C aggregate imports/exports for both ABIs, plus an owning
aggregate rejection. MuMu Player Android 15/API 35 passed these 11 checks:
x86_64 runs natively in the VM; arm64-v8a runs through MuMu's ARM translation.
This is emulator evidence, not physical ARM hardware or APK graphics qualification.

## Limits

- The builder passes `--target android-x86_64` or `--target android-aarch64`, so
  LLVM uses the actual target layout. `kon_cc.c` still supplies APK/native-activity
  linker flags; removing that wrapper remains a separate integration change.
- Output from `print` does not appear anywhere in an APK.
- The navigation bar stays visible, because hiding it needs a Java call on the UI thread.
- `kon_gfx_android.c` repeats the frame clock and sound ring of `v2/gfx/kon_gfx.c`.
- Screenshots through `KON_GFX_DEMO_SHOT` and the scripted game runs are not available on Android.
