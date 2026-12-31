# Senses

For an AI that makes a game and cannot hear it: what sounded, when, how loud, how high and from where, and what is wrong with it.

- `hearing.kon` judges a `Tape`: the samples as the loudspeaker gets them, the sounds that were asked for, and what happened to make them. `judge(tape)` gives the faults in the order of their time and, for each sound, what was heard of it. `pitchesAt(tape, at, most)` gives the pitches at a moment.
- `nerve.kon` is what a mixer feeds: samples and sounds go into the folder that the environment variable `KON_SENSE` names. Without it each call costs one look at a length. While it listens, no loudspeaker is opened and the sound is made tick by tick, so two equal runs are heard the same; with `KON_SENSE_LIVE=1` the program plays aloud as always. At least the last 50 seconds are kept.
- `tell.kon` reads that folder and says in a few lines what is wrong, with the moment and the line of the program that names the sound, and then what sounded. `drawnTo` draws the same moments (`drawn.kon`): the wave, its pitches, red lines where something is wrong.
- `pace.kon` finds the frames that came late and what went on in each: models made, new code, a build beside it, allocations.
- `spectrum.kon` finds pitches: a transform of its own, with the overtones of a tone counted to it.
- `findings.kon` holds what was found in one form and says it like a message of `kon check`, in words or as JSON. It reads the `// meant:` marks.
- `outside.kon` watches a program from outside, `places.kon` leads an address back to its line, `report.kon` puts both into findings: this is `kon sense`.

- `kept.kon` compares a run with one that was kept as good. `follow.kon` runs beside a live game (`v2/engine/live_senses.kon` starts it): it says each finding once and leaves the list for the editor.

What is found, what it is called and how something is marked as meant: [the guide](../../../docs/guide/SENSES.md).

| Test | |
|---|---|
| `hearing_test.kon` | sounds whose truth is known, among them a distorted guitar, a staccato, a brush and a silence that are meant and give nothing, and their faulty twins. `hearing_test many 1 200` hears other games, without a fault and with one, and counts what is told wrong |
| `koni_test.kon` | both Koni games play themselves without a window and nothing is wrong with them; faults planted in their sounds are named with moment and line. `koni_test lake 45` says and draws what 45 seconds of the lake sound like |
| `pace_test.kon` | late frames, and a hit-stop that is none |
| `findings_test.kon` | the wording, the marks, the JSON, the comparison with a good run, and that each is said once while a game runs |
| `outside_test.kon` | runs `outside_sample.kon`, which knows nothing of the senses, once for each thing it can do wrong |
| `live_sense_test.kon` | `chime_sample` runs live and loses a sound: the terminal, the editor's server and the kept list name the line; mended while it runs, all are quiet. Needs a graphics card |
| `sense_test.kon` | `kon_sense` through `kon mcp`, over a reload that takes a sound away |

With a compiler as argument each plants its faults in the sources and every one must be noticed.

What hearing gets wrong, counted over 26 games and 832 short sounds that `many` makes: of 832 that end as they should, 2 are told as cut; of 832 that break off, 769 are told. Without a fault no game is called wrong.
