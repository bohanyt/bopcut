# sound: effects, pitch and measuring

What makes the settings of the package `sound` heard, and what measures. Plain modules, no build step, no library.

| file | holds |
|---|---|
| `sound.js` | the calls for a graph of Web Audio: `ready`, `make`, `change`, `end`, `drop`, and what the settings ask of a mix |
| `processor.js` | the `AudioWorklet` behind them; the page only loads it |
| `chain.js` | `Chain`: the effects in their order, on arrays of samples. The same code runs in the worklet, in a Worker or in Node |
| `stretch.js` | `Stretch`: a sound at another pitch, or at another speed with its pitch kept |
| `meter.js`, `meter.css` | the loudness meter beside the preview |
| `down.js` | the part `meter` of a panel: how much an effect turns the sound down while it plays |
| `ear.js` | which clips and tracks the preview plays without their effects for now, who watches what an effect does, and the tones of a clip or a track for the graph of an equalizer (`../bands.js`), after its effects. An export never asks it |
| `measure.js` | `loudness`, `beats`, `speech`, `covered` |
| `settings.js` | the keys, limits and rests of the package `sound`, and the order of the effects. `check/sound` compares it with `sound/kinds.blood` |
| `noise.js` | steady noise: `Listener` hears it in the pauses of a recording, `Quieter` is the effect that takes it away. It holds the sound back for 2048 samples (`delay`) |
| `dynamics.js`, `voice.js`, `saturation.js`, `reverb.js`, `tools.js` | the effects themselves |
| `between.js` | what a sound is between two samples: for files of another rate than the mix, and other speeds |
| `sides.js` | what a sound of many channels, as 5.1, is on two sides |
| `align.js` | where two recordings of one moment belong beside each other |
| `typing.js` | the clicks of a keyboard for a text that types itself: `typing(keys)` answers one channel, for `sound.typing` |
| `loud.js` | how loud a recording is as it goes on, and where it is silent, for the package `moments` |
| `loudness.js`, `beats.js`, `spectrum.js` | the measuring itself |

`settings` is always the settings of a clip or a track as the project has them (`sound.settings.all()`, `bus.settings.all()`). What is missing, of the wrong kind or out of range is read as the package `sound` reads it.

## Effects

One node holds the whole chain of a clip or of a track, in the order of `audioChain`.

```js
import { change, drop, end, make, ready, works } from "../sound/sound.js";

await ready(context);                 // once for each context, before the first node; an OfflineAudioContext too
const node = make(context, settings); // an AudioWorkletNode: one input, one output, two channels
source.connect(node).connect(next);
change(node, settings);               // while it plays: glides there, no click, nothing starts afresh
end(node, seconds);                   // the clip ends at this time of the context
drop(node);                           // takes it out and lets it go
```

- **`ready(context)`** loads the worklet. It fails where the browser has no `AudioWorklet` (a page that is neither `https` nor `localhost`). Then `new Chain(rate, settings).run(left, right)` still does an export: it changes arrays in place, from the first sample to the last, in pieces of any size. An array does not end with its clip as a node does: cut it at the clip's end plus `tail(settings)` yourself.
- **`make(context, settings, { end, zero })`** answers at once. `zero` is the time of the context at which the timeline begins, also one before the context: the wave of the robot goes by it, so it sounds the same wherever the playing began. In an `OfflineAudioContext` give `end` here, not later: a message may come after the mix has begun.
- **`change(node, settings)`** takes everything: numbers, an effect on or off, another style, another order. A strip can keep its node for as long as its clip plays. A node with nothing at work passes the sound on, bit for bit.
- **`works(settings)`** is false when no effect changes the sound. Such a strip needs no node, until it does.
- **`end`** is for clips, not for tracks. An echo stops with its clip, also one in front of a reverb; a reverb rings on until it has faded. In a `Chain` over arrays, `chain.end` (a sample on its own count) only keeps an echo out of the reverb behind it; the node also goes silent after the clip and its reverb.

What a mix has to know, each from the settings alone:

| call | answers |
|---|---|
| `tail(settings)` | seconds the sound goes on after a clip's end: the reverb's, else 0. Keep the strip that long |
| `lead(settings)` | seconds a mix begun in the middle has to start earlier to sound as if it had begun at the start |
| `delay(settings)` | samples the sound comes later: 37 with a saturation at work, else 0 |

`meter(node, heard)` calls `heard({ gate: { level, down }, comp: … })` about 20 times a second, with the level that went into each effect and how far it is turned down, both in decibels. `meter(node, null)` stops it.

`loudnessMeter(context, heard)` answers a node that hears how loud everything is together, ten times a second: `lufs` of the last 0.4 s, `short` of the last three seconds, `whole` of all since `afresh(node)`, the highest `peak`, and `sides`, how high each side went just now. Give it the mix before the volume of the preview.

### The meter

```js
import { Meter } from "../sound/meter.js";

const meter = new Meter(parent, { language });
await meter.listen(context, mix); // the node that has everything, before the volume of the preview
meter.play();                     // the film begins to play: what was heard before is forgotten
meter.stop();                     // "Whole" and "Peak" stay, to be read
```

Two bars of 48 dB, the loudness of the last three seconds, of all that played, and the highest peak. The numbers change twice a second. A peak above 0 dB turns it red until somebody presses it.

## Pitch, and speed with the pitch kept

A pitch is not a node: another speed needs more or less of the file than time passes. So it stands where the samples are read from the file.

```js
import { Stretch } from "../sound/stretch.js";

if (Stretch.needed(points, { pitch, keepsPitch })) {
	const held = new Stretch({ points, rate, pitch, keepsPitch }); // keep it for as long as the clip has these points
	const [from, to] = held.reach(seconds, frames);                // the seconds of the file it is going to read
	await decoded(from, to);
	held.fill(seconds, frames, read, left, right);                 // instead of reading the file at its own speed
}
```

- `points` are triples in one flat list: second of the timeline, gain, second of the file. The gain is in what `fill` writes.
- `read(first, count, left, right)` writes `count` samples of the file at the rate of the mix; sample `n` is second `n / rate` of the file. Before its start and after its end it writes zeros.
- A window comes out the same whatever its size and wherever the reading begins. A clip cut in two goes on without a step.
- `Stretch.needed` is also true for a clip that is more than 1.2 times as fast and not `keepsPitch`. It then sounds like a tape, and tones that would go beyond what the mix can hold are left out instead of folding back.
- For the first window, and near every fifth second, `reach` answers up to a few seconds more than the window plays; else only the window and a little around it.
- `spans(points, seconds, frames, rate)` answers the parts of a window that are heard, with the seconds of the file each of them needs. A clip may be a hundred times as fast where it is silent: ask for these parts one by one, and the file is not read in between.
- `Stretch` keeps what it found about the grains, not the sound. Made again from the same points it finds the same.

## Measuring

Every call takes the sound as pieces, one after the other: a list or an async iterator of `AudioBuffer`s, as `mix.render(from, to)` gives them. They let the page breathe between two pieces. Another way is `[left, right]` arrays with `{ rate }` as the second argument.

```js
import { beats, covered, loudness, speech } from "../sound/measure.js";

await loudness(pieces);          // { lufs: -23.4, peak: -4.1 }, or null when it is silent
await beats(pieces);             // { at: [0.31, 0.81, …], bar: 0, bpm: 120, strength: 0.8 }, or null without a steady beat
await speech(pieces, { from });  // [[0.5, 3.2], [4, 7.1]]: seconds, counted from `from`
await covered(alone, rest);      // null when it is heard, or { raise: 13 }: the whole decibels that bring it out
```

| answer | goes into |
|---|---|
| `loudness` of a clip alone, with its volume, fades and effects | `"measured":{"take":…}` of `sound.normalize` and `sound.clean`, as it is |
| `beats` of the whole file of a song | `at` and `bar` of `sound.beats` |
| `speech` of what plays over the music, `from` its second on the timeline | `speech` of `sound.duck` |
| `covered`: `alone` the clip, `rest` everything else while it plays, both as loud as they play there | `"covered"` of `sound.unheard`, which says what to listen to and what to do |

### Lining up

```js
import { placesOf, printOf } from "../sound/align.js";

const prints = {};
for (const clip of clips) prints[clip] = await printOf(wholeFileOf(clip)); // its file from the start, not as it is cut
const places = placesOf(prints); // { cam: { at: 0, sure: true, … }, mic: { why: "weak" } }
```

`places` goes into `sound.line_up` as it is. `printOf` takes pieces as the others do, at any rate, and at most four hours. A print is small: a minute of sound is 190 kB. `lineUp(one, other)` compares two of them.

A place is sure when three things hold: it stands out seven times over chance, a quarter over the second best (so a song that repeats is not sure), and at least 45% of the sound that is shared agrees on it to 25 ms. The offset is measured to a few milliseconds. For recordings of hours, call `placesOf` in a Worker: it takes a second or two. Nothing in it needs a browser, so a server can hear for an agent with the same two functions.

### A long recording

```js
import { loud } from "../sound/loud.js";

await loud(pieces); // { step: 0.5, levels: [-41, -38, …], quiet: [[12.3, 14.1], …] }
```

It goes into the messages of `moments` as `"loud":{"FILE":…}`. `levels` is the power of each half second in whole decibels, without what is below 80 Hz. `quiet` are the silences of 0.18 s and more, in seconds of the file: what a person would hear as silent beside the rest of this recording. The sound itself is not kept, so hours are fine: an hour is about 35 kB of answer. A server can do it with `new Loudly(rate)`, `add(left, right)` and `result()`, at any rate from 8000 on.

`new Loudness(rate)` measures as the pieces come: `add(left, right)`, then `result()`.

## What was chosen here

The numbers come from `docs/agent/audio.md`, `docs/behaviour.md` and the old editor's tests of its effects. Where those are silent:

| | |
|---|---|
| Changing settings | numbers glide in 10 to 20 ms; an effect fades in or out in 10; another kind or size of room in 30; another order goes through 20 ms of quiet; another kind of voice, curve or equalizer is crossfaded |
| Equalizer | filters of the RBJ cookbook, cuts are Butterworth filters |
| Gate | hears a level fall in 5 ms |
| Compressor | punchy lets go in 35% of its release after a short peak and in all of it after a long stretch; smooth lets half go in 30 ms and the rest in 0.5 to 5 s |
| De-esser | the bend of its shelf is at 0.78 of the frequency, so that from the frequency on nearly all of the amount is there |
| Muffled | a low pass at 2000 Hz (amount 0) down to 250 Hz (100) |
| Radio | 300 to 3400 Hz (0), 800 to 2000 Hz (100) |
| Echo | the first repeat is 0.25 (0) to 0.75 (100) of the sound, each next one 0.2 to 0.7 of the one before |
| Robot | a wave of 45 Hz and repeats 11 ms apart |
| Reverb | eight delays: 13 to 38 ms for a room, 34 to 88 for a hall, 7 to 27 for a plate, times 0.5 to 1.5 for the size; the lows are cut below 110, 70 and 140 Hz before them |
| Pitch | grains 20 ms apart, moved by at most 12.5 ms |
| Speech | the line is at 40% between the quiet tenth and the loud twentieth of the sound; pauses under 0.35 s belong to it, sounds under 0.12 s are none |

Known limits: a song's bar is always four beats, and one faster than about 170 a minute is counted at half its speed.
