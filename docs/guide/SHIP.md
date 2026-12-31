# `kon ship`: a program for other people

```text
> kon ship web src/game.kon -o out/web --name "Snake" --icon snake.png
> kon ship windows src/game.kon -o out/windows --name "Snake" --version 1.2
> kon ship linux src/game.kon -o out/linux --name "Snake"
> kon ship android src/game.kon -o out/android --name "Snake" --id dev.kon.snake --build 3 --key my.keystore
```

Without a file it takes the project or game in this folder (`src/main.kon`, `src/game.kon`, `main.kon`, `game.kon`). `--icon` is a square PNG of at least 256 pixels, from which every size is made; without one the program gets a tile whose color comes from its name. Files made before are written over; others in the folder stay. `--link FILE` hands a C file or a library to the build, once for each.

Before it says that it is done, `kon ship` looks through what it made for the folders of this machine (the project's, the user's, the compiler's), which would tell others who built it and where. If one stands in there, nothing is handed out and the message names the file and the folder.

## For the browser

The folder of [`kon build --web --release`](WEB.md) and what makes it an app:

| File | |
| --- | --- |
| `manifest.webmanifest`, `icon-192.png`, `icon-512.png` | the browser offers to install it: its own window, its icon among the other programs |
| `worker.js` | keeps the files on the first visit, so that it starts without a network from then on |

Put the folder on any web server with `https`. When one of its files changes and the folder is put there again, a visitor's browser fetches the new set at the next visit and uses it from the start after that, all of it or nothing: a page never runs with half of each.

## For Windows and Linux

One program made by Konpiler, and beside it the folder `assets` of the project when there is one, and each file or folder of `--with`. The folder can be zipped, or sent to a shop as it is.

On Windows the program also has its icon, and its name and version in the properties of the file. One that opens a window (it imports `CreateWindowExW`) starts without a console; `--console` keeps that. A DLL that Windows does not have is taken from beside the source, and when it is not there the message names it. Nothing is signed: Windows warns before the first start of a program that few have started, and only a bought certificate changes that.

## For Android

One APK for phones (`arm64-v8a`) and emulators (`x86_64`). It needs the Android SDK with an NDK, its build tools and a platform, and a JDK, and it works with the `kon.exe` in `target/` of Kon's own sources, since what joins a program with Android is there. What a program can do on a phone, and `--controls`: [Kon on Android](../../v2/android/README.md).

Android takes a newer version of a program only when it is signed with the same key and has a larger `--build`. So the key is yours, and must not get lost:

```text
> keytool -genkeypair -keystore my.keystore -alias me -keyalg RSA -keysize 4096 -validity 10000
> $env:KON_KEY_PASSWORD = Read-Host
```

The password is read from the variable `KON_KEY_PASSWORD` by Android's own signing tool. `kon ship` never prints it and never puts it into a command line. `--trial` takes a key made for this one build instead: for your own phone, not for giving away.
