# What a program was like to look at and to hear: `kon sense`

`kon check` reads a program. `kon sense` runs one, looks and listens as a player would, and says what was wrong in the same way: a code, the moment, the line, what is wrong, why, and what to do.

```
> kon build game.kon --kon-opt -o game.exe
> kon sense --seconds 20 game.exe
1 fact
fact K2-TIME-002 at 1.966 s, forest.kon:151:13: a picture came 140 ms after the one before, 16.4 ms is usual; 2 times until 2.97 s
  151 | if clearing { plantForest() }
  why (certain): in 7 of 7 looks while it was overdue the program was in `main`, at this line or in what it calls
watched game.exe for 20.1 s: 1208 pictures, 16.4 ms apart as a rule, 2 late; then it was ended
heard 20.0 s of sound, loudest -15 dB; the program does not say which sounds they are
```

`kon explain K2-TIME-002` says more about a code.

## The program is the one people get

It imports nothing for this, is built in no other way, and has not one instruction more. `kon sense` starts it as a debugger does and stops it only where it calls Windows: to give samples to the loudspeaker, to show a picture, or because it fell. Each stop takes a fraction of a thousandth of a second, and only while somebody listens. When a picture is overdue, it looks every few milliseconds where the program is.

Lines come from the table that every Kon program carries for its own messages.

What it cannot do:

- Windows only.
- It sees programs that hand samples over with `waveOutWrite` and show pictures with Vulkan, `SwapBuffers` or `StretchDIBits`. Others are watched for stops alone.
- A program without the table (`--max-perf`, freestanding, or not made by Kon) is watched just the same, but nothing leads back to a line; it says so.
- Which sound it was, only the program knows. A game on `game3d.kon` or with a mixer that feeds `nerve.kon` tells the names by itself, and then a missing or drowned sound is found, too. For others there are clicks, a mix that is too loud, the empty side, and a loudspeaker that ran dry.
- Of a long run only the last 50 seconds of sound are looked at, and the first 20 pictures are not judged: a program loads then.
- A press that did nothing is not found yet.

| Option | |
|---|---|
| `--seconds N` | end it after so long; without it `kon sense` waits until the program ends |
| `--source FOLDER` | where its source is, when that is neither here nor beside the program |
| `--mute` | the loudspeaker stays silent; what is heard here is the same |
| `--json` | the findings as data |
| `--picture FILE.png` | the wave and its pitches |
| `--keep FILE` | keep what this run was like, as the good one |
| `--against FILE` | say what is not as it was in that run |

It ends with 1 when there is a fault, 0 when there is none, and 2 when the program could not be watched.

A running game under `kon mcp` is asked with `kon_sense`, which gives findings of the same form.

## Faults and facts

A **fault** is wrong whatever the game wants: the program stopped, a sound was asked for and is not there, a sample is no number, left and right are exchanged.

Everything else is a **fact**, plain and measured: this sound breaks off, this one is twice as loud as its like, this picture came late. Whether that is bad only the one who makes the game can know. So a fact is told only when it is clearly over its limit, and once for each place.

Where a game's intent cannot reach, there is nothing to ask. A picture is late when the computer finished it late; a blow that lets the game stand still for eight pictures is not. A mix is too loud where all sounds come together, not inside a guitar that is distorted on purpose. A sound is cut when its samples end in a jump, not when it is short.

What was not so in a run you kept as good is neither: it is told as **changed**.

```
> kon sense --seconds 20 --keep good.txt game.exe
> kon sense --seconds 20 --against good.txt game.exe
```

Play both alike; a sound that is gone may only be a place this run did not come to.

## While you play

The live host (`KonLive`) listens to the game it runs, and what it finds is shown in three places:

- **The terminal**, one line each: kind, code, moment, file and line, words.
- **The editor**, at the line that names the sound or the late picture: a fault like an error, a fact fainter. The host leaves the list in `target/kon-sense/findings.json`, and `kon lsp` reads it. A line you have changed since shows nothing until the game has run with it, and new code that is right takes the message away.
- **The window**, one small line in the corner for a few seconds. It comes from the live host; a program that is given away has none.

`KON_SENSE=0` in the environment turns it off. With `kon mcp`, an AI asks with `kon_sense`.

## Saying that something is meant

At the end of the line that names the sound, or alone on the line before:

```kon
play("record scratch", 0.8)   // meant: cut, click
```

It holds for this line and these words only. The report then counts it, "1 marked as meant", and shows it no more. A fault cannot be marked. The words are those in the table; `kon explain` gives them for each code.

| Code | Word | |
|---|---|---|
| K2-SOUND-001 | | something happened that makes a sound at other times, and none was asked for; fault |
| K2-SOUND-002 | cut | breaks off without fading |
| K2-SOUND-003 | | asked for, and nothing of it came out; fault |
| K2-SOUND-004 | too loud | the whole mix over the limit |
| K2-SOUND-005 | click | the samples jump |
| K2-SOUND-006, 007 | louder, quieter | than its like, though asked for alike |
| K2-SOUND-008 | twice | in the same moment |
| K2-SOUND-009 | drowned | another sound covers it |
| K2-SOUND-010, 011 | one side, cancels | one side is empty, or both take each other away |
| K2-SOUND-012 | | left and right are exchanged; fault |
| K2-SOUND-013 | | a sample that is no number; fault |
| K2-SOUND-014 | | the loudspeaker had nothing to play in the middle of a sound |
| K2-TIME-001, 002 | | the usual frame is too long; a late frame |
| K2-STOP-001 | | the program stopped; fault |
| K2-STOP-002 | | it ended with a number other than 0 |
| K2-CHANGED-001 | | a sound of the good run is not heard; changed |
| K2-CHANGED-002, 003 | | it has another loudness, or another pitch; changed |
| K2-CHANGED-004, 005 | | the pictures come slower; the exit code is another; changed |

## Certain and likely

Each finding says how sure its reason is. `why (certain)` was measured: the program stopped there, or was seen at that line in nearly every look. `why (likely)` fits what was measured, and something else might fit too. `why: not known` means just that.
