# sound: effects, pitch and measuring

What makes the settings of the package `sound` heard, and what measures. Plain modules, no build step, no library.

| file | holds |
|---|---|
| `sound.js` | the calls for a graph of Web Audio: `ready`, `make`, `change`, `end`, `drop`, and what the settings ask of a mix |
| `processor.js` | the `AudioWorklet` behind them; the page only loads it |
| `chain.js` | `Chain`: the effects in their order, on arrays of samples. The same code runs in the worklet, in a Worker or in Node |
| `stretch.js` | `Stretch`: a sound at another pitch, or at another speed with its pitch kept |
| `measure.js` | `loudness`, `beats`, `speech`, `covered` |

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

- **`ready(context)`** loads the worklet. It fails where the browser has no `AudioWorklet` (a page that is neither `https` nor `localhost`). Then `new Chain(rate, settings).run(left, right)` still does an export: it changes arrays in place, from the first sample to the last, in pieces of any size.
- **`make(context, settings, { end })`** answers at once. In an `OfflineAudioContext` give `end` here, not later: a message may come after the mix has begun.
- **`change(node, settings)`** takes everything: numbers, an effect on or off, another style, another order. A strip can keep its node for as long as its clip plays. A node with nothing at work passes the sound on, bit for bit.
- **`works(settings)`** is false when no effect changes the sound. Such a strip needs no node, until it does.
- **`end`** is for clips, not for tracks. An echo stops with its clip, a reverb rings on until it has faded.

What a mix has to know, each from the settings alone:

| call | answers |
|---|---|
| `tail(settings)` | seconds the sound goes on after a clip's end: the reverb's, else 0. Keep the strip that long |
| `lead(settings)` | seconds a mix begun in the middle has to start earlier to sound as if it had begun at the start |
| `delay(settings)` | samples the sound comes later: 37 with a saturation at work, else 0 |

`meter(node, heard)` calls `heard({ gate: { level, down }, comp: … })` about 20 times a second, with the level that went into each effect and how far it is turned down, both in decibels. `meter(node, null)` stops it.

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
- With the pitch kept, `reach` answers up to a few seconds more than the window plays. After the first window it is only the window and a little around it.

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
| `covered`: `alone` the clip, `rest` everything else while it plays | `sound.set` with `"louder":13` |

`new Loudness(rate)` measures as the pieces come: `add(left, right)`, then `result()`.
