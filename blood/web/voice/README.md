# Recording a voice

A person speaks over the film, and what they said becomes a file of the project and a clip. The parts of the Sounds tab and what a take does to the timeline are in `blood/sound` ("Recording a voice" in its README). Here is the recorder.

```js
import { Recorder, Refused } from "./voice/recorder.js";

const recorder = new Recorder(page);
recorder.look(); // a project was opened: is there a voice that never got into it?
```

- `recorder.state` goes along as `"recorder"` with `sound.panel`, `sound.press` and `sound.typed`.
- An answer with `{"recorder":{"do":"start"}}` goes to `recorder.do(answer.recorder)`.
- `recorder.key()` is the key for recording (Shift+R): it opens the microphone, starts, stops.
- `recorder.do({ do: "now" })` is one button for all of it: it opens the microphone and begins, and pressed again it ends the take. `"onward"` then keeps the take and leaves the playhead at its end, as `"keep"` does.
- `recorder.do({ do: "redo", value: clip, ticks })` is the same button for a line that is on the timeline already: another take of that clip from where it begins, in place of all its pieces.
- `recorder.do({ do: "line", value: clip, ticks })` says that the script shows another line before the take began. The take is about that one then: another one of `clip`, which begins at `ticks`, or without these a new one.
- `recorder.do({ do: "whole" })` reads the whole script in one go, and pressed again ends it. The film does not play. `recorder.mark()` when another line is on screen, and `"over"` for the same line once more. `lines.js` hears when a line was said (`onward()`), and cuts the take into lines at its end. The take goes to `whole()` and not onto the timeline as a clip.
- `recorder.follow()` when the project changed: which takes there are, and which one plays, is read from there.
- A take goes into the project as soon as it is made, so it lies on the timeline and can be heard there. `"review"` then lasts until a person is done with it: `{ do: "again" }` makes another take of the same clip, `{ do: "listen" }` plays it, `{ do: "swap", value: 1 }` lets another one play, and `{ do: "keep" }` ends it, with its pauses closed when that was asked for. A take that nobody wants is undone or deleted as any clip.
- `recorder.do({ do: "discard" })` throws away a take that is not in the project. It lies aside in the store of the browser for 30 days (`aside()`, `putBack(id)`, `end(id)`), and `page.aside(take)` hears of it. One that the store never had, and one that is silent, goes at once.
- `recorder.do({ do: "anew" })` is for a take that can't be kept, as a silent one: it goes as with `"discard"`, and the same one begins again.
- `recorder.do({ do: "over" })` is for a line that was misread: what was said so far goes, and the take begins again where it began, with the microphone on all the while. `recorder.goesBack` is true until the film plays again.
- `recorder.stop()` when the film is paused or the playhead moved while it records. Not when the film just ends: people speak on.
- `recorder.busy` says that something was said which is not in the project yet: ask before the page closes.

`page` is what the recorder needs from the editor. All but `place` may answer later, and throw when they can't. `Refused` is for an answer that will be the same next time, as a refusal of the project. Everything else counts as a server that is away, and is tried again.

| Function | What |
|---|---|
| `place()` | `{ project, scene, at, plays, lines, line, script }`: the scene that is open, the playhead in seconds, whether the film plays (it stops before a take). `lines` is `{ first, last }`, the codes of the lines of a script on screen, `line` the number of the one in the middle, and `script` its text, when there is one |
| `play()` | Plays from the playhead. `{ at, latency }`: when it began (`Date.now()`), and after how many seconds a person sees and hears it |
| `stop()`, `seek(at, scene, isPast)` | Without a scene in the one that is open. `isPast`: to the first frame that is not before `at` |
| `listen(from, to, scene)` | Plays that part of the film, in seconds. It may be missing |
| `mute(on)` | The preview is silent while somebody speaks, and then as it was |
| `send(project, message)` | A message of `sound`, with what the server gives (`/given`). Answers its values |
| `settled()` | Waits until the server has all steps. False when it took one back. It may be missing |
| `next()` | Where a new take begins when that is not the playhead, in seconds: the place of the line of the script. Lines after it make room for it (`"between"`). Null for the playhead. It may be missing |
| `rejoin()` | Where the playhead goes when a take is kept and that is not its end: where the person was before a line from earlier was said again. Asked once for each. Null for the end. It may be missing |
| `before(scene, at)`, `endOf(scene, voice)` | The voice that ends right before this moment, and when that one is over now: the place of a take whose step the server took back. Null for none. They may be missing |
| `voice(scene, clip)` | That clip as the project has it now: `{ at, end, media, takes, lines }`, in seconds. `media` is the take that plays, `takes` are `[{ media, length, name }]`, and `lines` the codes in the name of the one that plays. None without such a clip |
| `holds(scene, id)` | Whether a clip of that scene has this file among its takes |
| `back()` | A take that was gone from the timeline was put back when it was kept. It may be missing |
| `files(project)` | `[{ id, name }]` of the bin |
| `upload(project, name, length, blob)` | Into the bin. `{ id }` |
| `read(project, id)`, `download(name, blob)` | A file of the bin as a `Blob`; a file for the person |
| `heard(peak)` | How loud the microphone is, from 0 to 1, about ten times a second. It may be missing |
| `changed()` | Draw the tab again |
| `say(text)` | Something went wrong |
| `other(name)` | The microphone that was chosen is not there, and this one is open instead. Once, until it was back. It may be missing |
| `kept(clip, { project, media, name })` | The take is a clip now. It may be missing |
| `found(lines)` | A take from before is there that is not kept yet, and the codes of its lines, or null. It may be missing |
| `whole(project, { scene, media, name, length, lines })` | `sound.script` for a take of the whole script; `lines` are `[[code, from, to]]` in seconds of it. `allSaid(got, { scene, media, name, lines, told })` gets the answer once it is in the film. `place()` also has `letters` then: how long the line on screen is |
| `onward()` | The line on screen was said: the script shows the next one, and calls `mark()` |
| `began()`, `ended()`, `over()` | A take begins; it ends; it starts over, so the script goes back to the line it began with. They may be missing |

## Nothing that was said gets lost

- **While it records,** each piece goes from the thread of the sound (`capture.js`) straight to a thread that stores it in the browser (`keep-worker.js`), fifty times a second as it grows, and waits for the disk once it is whole, ten times a second: a computer that falls loses a tenth of a second. So a page that is busy with a long film holds nothing up. The page stores each piece too (`keep.js`), under the same number, its frame. The server is not needed until the take is ended. Another thread (`tail-worker.js`) writes the last seconds into a file every ten milliseconds, so a browser that is ended hard loses a few hundredths of a second also while its store waits for a slow disk, and `look()` finds the rest. A page that is closed or loaded again loses nothing: the thread of the sound also writes into memory that the page shares (`tail.js`), and when the page goes (`goes()`), what is not stored yet is read from there and written to the browser's quick storage at once. That needs a page that may share memory (`crossOriginIsolated`), as the editor's are; another one stays for 0.3 s until its thread has the end. A second page leaves the take alone as long as the first one is there: the first holds a Web Lock, and a browser gives both the microphone and Web Locks only to a page that is `https` or `localhost`, so there is no recording without the lock.
- **When it is read again,** the same moment may be in the store, in the quick storage and in the file: each is taken once.
- **When the microphone lives and gives nothing,** as the browser has one sometimes, its samples are exactly zero, which no quiet room is. After 1.5 s of that from its beginning, or 3 s later on, it is closed and opened again, twice at the most: a muted one gives the same. A take goes on with the new one, its frames set by the clock, and is told of as `take-gaps`. One that shuts itself off between words is known by its shorter silences and left alone (`Pulse` in `listen.js`).
- **When the store or the microphone does not answer,** as may be after a computer slept, neither is waited for longer than a few seconds: the take goes on from memory.
- **When the store is full or closed,** as in a private window, the pieces stay in memory until the page closes.
- **When it is saved,** the browser forgets a take only after the server has the step with its clip. A step that was refused, as when another window put something in that place, is done again. Who keeps a take whose clip is gone since, as after an undo, gets it back.
- **A server that answers and is not heard:** each step can be done again. The file is looked up by its name and what is in it before it is sent twice, and `sound.take` puts one recording on the timeline once. A server that is away is tried every five seconds.
- **Pressing stop, a pause, a jump, a microphone that is pulled out and closing the panel** all end the take and keep it. Only "Start over" throws it away, and after 30 days "Discard", and "Record again" where it could not be saved, and "Record it again" keeps the last one as another take.

## Microphones that come and go

While the microphone is being chosen, `watchMicrophones` tells when one comes or goes and when the browser may use one after all: one that did not open is tried again by itself, the chosen one is taken when it is back, and the list has what is there. During a take nothing changes.

## In its place in time

Each piece has the frame of the microphone's clock and the time of the computer's clock. `clocks.js` tells a clock that was set from a computer that slept, which ends a take. `still-there.js` tells whether somebody paused the film or moved it, which ends a take; a computer that was too busy for a moment does not. `track.js` finds the frame at which the film began to be seen, with the delay of the microphone on top, and cuts what is before it. When the computer was too busy to listen, the two clocks move apart by more than 0.15 s for good: the hole becomes silence, so that what follows stays in its place, and the panel says that a little is missing.

## What it tells (`listen.js`)

Levels are of a fiftieth of a second. These numbers are this folder's own; a person should judge them with a few microphones.

| What | When |
|---|---|
| `good` | 0.26 s of the last second louder than -45 dB and 10 dB above the room. It stays |
| `silent` | Nothing but zeros for 3 s; for 6 s after a voice was heard |
| `woke` | For 6 s after a microphone that gave nothing at all was opened again |
| `loud` | Three samples in a row at the top. It stays for 2 s |
| `take-loud` | The same in more than 0.5% of a take, three times at least |
| `take-quiet`, `take-silent` | The loudest twentieth of a take is below -42 dB, below -60 dB |
| `take-gaps` | More than 0.1 s is missing |
| Pauses | Below a line between the room and the voice, 35% of the way up. None when they are less than 12 dB apart |

The microphone's own echo removal and its automatic level are off. "Less noise" is the browser's.

## Checks

`blood/check/voice`: `sounds.mjs` (pieces, files, what it tells), `recorder.mjs` (each press, with a made-up microphone and server), `page-run.mjs` (in Chrome, with the microphone it makes up from a file: the take is that file sample by sample, also when the page is loaded again in the middle or the connection ends).
