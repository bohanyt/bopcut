# What an agent edits with

The operations an AI sends through the server. They are for a small model: few names, times in seconds, short answers, and a refusal that says in one line what to send instead.

Every operation is one step. It is made by the rules of `timeline`, as an agent's action, so it is sent to the other writers, can be undone, and leaves alone what a person set on a clip.

## The way in

An AI program has four calls, and no more: `read` (the timeline in a few lines), `do` (a list of operations), `check` (what is wrong or worth a look, each with what to send) and `guide` (a few lines on one topic).

Start the server, with the editor's module `core.wasm`:

```sh
node blood/server/run.js --root FOLDER --wasm core.wasm --port 3127
# steps   http://127.0.0.1:3127/steps
# agents  http://127.0.0.1:3127/agent
```

`FOLDER` holds the projects, a folder each. It is made when it is not there.

**Over HTTP**, with JSON:

```sh
curl http://127.0.0.1:3127/agent                       # where to start, and the topics
curl http://127.0.0.1:3127/agent/guide/split
curl -X POST http://127.0.0.1:3127/agent/do -d '{"ops":[{"do":"new","name":"My short","shape":"tall"},{"do":"place","media":"recording","duration":20,"from":95,"length":3600,"id":"take"}]}'
curl http://127.0.0.1:3127/agent/read
curl http://127.0.0.1:3127/agent/check
```

The first guide over HTTP ends with these addresses; `guide topics` names every operation. Operations posted to `/agent` itself are done, as if posted to `/agent/do`.

An answer is `{"ok":true,"text":…}`, or `{"ok":false,"why":…}` with one line. `text` is what a model reads; with `?results=1` `do` also has `results`, one for each operation. `?agent=NAME` tells two programs apart: each has its own undo.

**As a server of the Model Context Protocol**, with the same four as tools (the first page of the editor shows all of this with its own address, under "Connect your AI"):

| A chat program that | Give it |
|---|---|
| Connects to an address | `http://127.0.0.1:3127/agent/mcp` (Streamable HTTP) |
| Starts its servers itself, and takes extensions | `bopcut.mcpb` from the first page (`app/extension.js`): it finds the editor on its ports, and says so when it is closed |
| Starts its servers itself | `node blood/server/run.js mcp --url http://127.0.0.1:3127` : it passes every call on to the server that runs |
| Starts its servers itself, and no server runs | `node blood/server/run.js mcp --root FOLDER --wasm core.wasm` : the projects are in that process. A folder has one server, so not while another one has it |

The protocol's messages are written by hand in `server/mcp.js` (JSON-RPC, four requests); there is no library behind it.

**Who may call:** programs on this computer. The server listens on `127.0.0.1` only, refuses a caller from another address or one that called it by another name than this computer's, and refuses what a browser sends for a page of another site. An agent does what a person can do in the editor and no more: the operations below and those of the feature packages, its own undo and redo, a new project. It can't send bare edits, unlock what a person locked, or change what a person set without `"over":true`.

## A list of operations

```json
{"ops":[{"do":"split","clip":"take","at":3},{"do":"delete","clip":"a1","ripple":true}]}
```

```
1 split: ok left=take right=a1
2 delete: ok deleted=a1
```

- The operations run in order. The first one that is refused stops the list; its line says what to send instead, and the last line says which were done and how many were not run. One that finds everything as it asks for is no refusal: `ok unchanged=true`, and the list goes on.
- With `"one":true` the list is one step: one undo takes all of it back. Each operation still sees what the ones before it did. Without it, each operation is a step of its own.
- An operation is answered when the server has taken its step. So what the answer names is there.
- `"project"` names the project. It can be left out while there is one. `{"do":"new","name":…,"shape":"tall"}` as the first operation makes one, and the rest of the list goes on in it.
- A name with a point is a message of a feature package, as `{"do":"example.nudge","clip":"c1","by":4000}`; a bare name is one of this package.

**Two agents at once.** Each works on its own copy and the server puts the steps in one order. When two make a clip in the same moment, both would name it `a1`: the server takes the first, and the second operation is made again on what is there now, so it gets `a2`. The agent sees only the answer. After three tries the answer says to read and send again.

## From code in the server

```js
const did = seat.message("agent.split", { clip: "take", at: 4 });   // web/host/seat.js
// { ok: true, seq: 2, got: { left: "take", right: "a1" }, ... }
// { ok: false, kind: "refused", why: "The clip \"take\" plays from 0 to 10 s. Send \"at\" between them, in seconds." }
```

`got` is the whole answer a model needs: the ids the step made. `agent.read` shows the result.

The guides an agent reads are in `guides.txt`: a topic for each operation, with a line that runs. The checks run every one.

## The operations

| Message | Fields | Does |
|---|---|---|
| `agent.read` | | The scene in a few lines, after the first line of the answer: one line for each track, as `track a1 (audio), clips: song audio 0-20 of music \| end audio 20-25 of music`: the track's id, then its clips in their order as `id kind start-end` and what they show. A clip's part also names what is set on it and is not as usual (`x`, `y`, `scale`, `turn`, `opacity`, `volume`, `moves` for keyframes), its speed, its group, the scene a compound clip shows and the angle of a multicam clip. The notes that are open follow, a line each |
| `agent.check` | | What is wrong, a line each with what to send: a timeline without clips, a main track that starts late or has a gap, clips on each other, an empty text, sound that goes on after the last picture. `got.problems` counts them. The server adds what `export.check` finds under "Worth a look before an export:", counted in `got.findings`, and leaves out what is said of the main track alone: only a hole that is seen is one |
| `agent.view` | `at` or `clips`, `area`, `grid`; or `from`, `to` | With `at`: the film itself at 1 to 12 seconds, or in the middle of each of `clips`, on one picture; a page that nobody sees draws it (`shots` in `server/films.js`), and a line for each says which clips are seen. `area` is a part of the frame, `grid` draws lines. Without: the timeline as a picture: a lane for each track as they lie on each other, every clip with its id, pictures out of the videos, how loud each sound is, yellow lines at the cuts and red stripes where the main track has nothing. The text says the same in lines: the cuts, the holes, where no words stand, and where nothing is heard; a compound clip or a sound of the library is heard, but not how loud. The module answers the lanes, the server draws them (`server/timeline-picture.js`) |
| `agent.place` | `duration` (without it a video or a sound plays to the end of its file); `media` and `kind` (`video`, `image`, `audio`), or `text` (its letters get smaller where the words would leave the frame); `start`, `from` (where in the file it begins), `length` (of the whole file), `rate` (its speed; `duration` stays the time on the timeline), `loop` (a file that is shorter plays again and again up to `duration`, as clips called `-1`, `-2` and so on; `volume` and `muted` go to each, `fadeIn` to the first, `fadeOut` to the last), `track` (a name that no track has makes one of that name), `id`, `name`; `insert` (without `start` after the last clip of the main track); `fill` (`top`, `bottom`, `left`, `right`; `"top":true` is the same) with `width`, `height` | Puts a new clip in. Without `track` it goes to the first track with room, or a new one; a video starts an empty main track. A file lies in the middle, as large as fits in the frame; `fill` makes it cover the frame, and needs the size of the file in pixels |
| `agent.split` | `clip`, `at` | Cuts a clip in two. The left part keeps the id, `got.right` is the new one |
| `agent.trim` | `clip`, and `start` or `end` | Moves one end to that time, as far as the clip, its file and its neighbours let it |
| `agent.cut` | `from`, `to`, `keep` | Takes that time out of every track but those of `keep` (as music) and moves what comes after up. Send several from the last to the first |
| `agent.delete` | `clip`, `ripple` | Takes a clip away |
| `agent.move` | `clip`, and `start`, `track` or both; `insert` | Moves a clip in time or to another track. With `insert` it goes between two clips of the main track, and what comes after makes way |
| `agent.text` | `clip`, `text` | The words of a text clip |
| `agent.volume` | `clip`, `db` | How loud, from -60 (silent) to 20; 0 is as recorded |
| `agent.transform` | `clip`, any of `x`, `y`, `scale`, `turn`, `opacity`; `fill` (`top`, `bottom`, `left`, `right`, `whole`; `"top":true` is the same) with `width`, `height` | Where it is in the picture: pixels from the middle with y down, 1 as large as fits in the frame, degrees, 0 to 1. `fill` is the scale at which the file covers the frame, or a half of it, cut off there; keyframes for its place and size go along. A clip in a half stays there with `true`; `whole` takes it out |
| `agent.roll` | `clip`, `by`, `edge` (`start` or `end`), `sound` | Moves the cut between the clip and the one that touches it at that edge, by seconds in whole frames. `got.by` is how far it went, `got.stopped` why not further |
| `agent.slip` | `clip`, `by`, `sound` | Shows another part of the recording, at the same place and length |
| `agent.slide` | `clip`, `by`, `sound` | Moves the clip between the two that touch it, which give and take the room |
| `agent.freeze` | `clip`, `at`, `duration` (2), `image` | Holds the picture `image` (a file of the project; left out, the server takes the frame of that moment out of the video) and plays the video on after it. `got.still` and `got.after` are the new clips |
| `agent.speed` | `clip`, `rate` | Plays it faster or slower, from 0.01 to 100; 1 is as recorded. Where a clip is faster than 6 it is silent. The clip gets shorter or longer, and `ripple` closes the room after it or makes room. A ramp it had goes. The answer has the new `end` |
| `agent.ramp` | `clip`, `kind` (`slow-in`, `slow-out`, `fast-middle`, `slow-moment`, `none`), `at` | A ready-made speed ramp around that moment of the timeline, or none |
| `agent.group` | `clips` | Makes one group of the clips: they are picked and moved together |
| `agent.ungroup` | `clips` or `clip` | Takes apart the groups the clips are in |
| `agent.compound` | `clips`, `name` | Puts the clips into one compound clip with a scene of its own. `got.clip` is the new clip |
| `agent.uncompound` | `clip` | Takes a compound clip apart: its clips come back where they were |
| `agent.multicam` | `clips`, `names`, `heard`, `name` | Makes one multicam clip of recordings that are lined up; each camera is an angle, counted from the main track up |
| `agent.angle` | `angle` (from 1), `at`, `clip` | Shows that camera from `at` on up to the next cut, or in the whole clip without `at`. Without `clip` it is the multicam clip that plays at `at` |
| `agent.note` | `text`, `start`, `end`, `clips` | Leaves the person a note at that time, or about the time up to `end`. `got.note` is its id |
| `agent.resolve_note` | `note`, `resolved` | Marks a note as done, so that `read` no longer lists it |
| `agent.delete_note` | `note` | Takes away a note an agent wrote that nobody answered. A person's note stays |
| `agent.packs` | `skill`, as `"short-form:hook"` | The packs a person put beside the projects, a few lines each: their skills, styles, templates, fonts and sounds, and what is wrong with one. With `skill` the text of that skill. The server reads them (`text/README.md`, "Packs"). It changes nothing |
| `undo`, `redo` | `steps`: how many; for `undo` also `step`: one by its number, or `list` | Take the agent's last step back, or do it again, and say which it was and which is next. A step out of the middle goes alone when no later one changed the same; otherwise the refusal names that one. Several go all or not at all |

Every message may name a `scene`; without it the open one is meant.

A flag or a number in quotes counts (`"ripple":"false"`, `"at":"3.5"`). Any other value of the wrong kind is refused by the name of its field, as `"ripple" is true or false, as "ripple":true.`: it is never read as if the field were not there.

- **`ripple`:** `true` closes the gap an operation leaves on its track, `false` leaves it. Without it the project's own setting counts: where gaps on the main track close by themselves, they close for an agent too. The server refuses a step that leaves a gap on that track only when somebody else changed the project meanwhile; the server's side for agents then makes it again on what is there.
- **`over`:** an operation that would change what a person set on an agent's clip is refused, and the line names the setting. So is one that takes such a clip away (`delete`, `cut`, `scenes.delete`), or a compound clip with one in it (`delete`, `cut`); a part that was cut off a recording may go while the part beside it has the same settings, and the end that the person chose stays. Send the same message with `"over":true` to do it anyway.
- **What others did:** the next `read` or `do` after somebody else changed the project says so once, at the end of its text, in at most 12 lines: `Since your last call the person changed this.`, and what, as `review.compare` writes it. What the person answered to an edit that waited is in it.
- **`clips`:** a list of ids, one id, or ids with commas in one text. `clip` names one.
- **`now`:** the server tells these operations the date and time, for what gets a date (a new scene, a note). The module has no clock. `wants.txt` says what the server fills in: `now` for all, and for `place` and `transform` the facts of the file (`kind`, `length`, `width`, `height`), so `"fill":true` needs nothing more for a file of the project (`media/README.md`).
- **Names:** `resolve-note` is read as `resolve_note`. An operation of another package goes by its full name, as `animation.zoom`; `guide` with the package's name lists its operations.
- **What follows:** every step goes through `animation.with_follows`, so that a clip that follows another one comes along.
- **Ids:** a new clip gets the `id` of the message, or `a1`, `a2` and so on. An id that is taken gets the next free one, and the answer says which. A new track is numbered the same way, so a track and a clip can both be `a1`: `track` always names a track, `clip` a clip.

## A short from a recording

```json
{"do":"agent.place","media":"recording","duration":20,"from":95,"length":3600,"id":"take"}
{"do":"agent.cut","from":6,"to":8.5}
{"do":"agent.split","clip":"take","at":3}
{"do":"agent.delete","clip":"a2","ripple":true}
{"do":"agent.place","text":"NOBODY SAW IT COMING","duration":2.5,"id":"hook"}
{"do":"agent.transform","clip":"take","scale":1.2,"y":-160}
{"do":"agent.volume","clip":"take","db":-4.5}
{"do":"agent.check"}
```

`server/tests/agent.test.mjs` sends a script like this through the server, compares the project with `server/tests/short.expected.json`, and undoes it back to the bytes of the start.

## What waits

These need rules or data that are not behind a message yet. An agent that sends one is told that the editor knows no such message.

| Operation | Waits for |
|---|---|
| Captions from what is said | `text.caption` makes them; the words of a recording come with the next part of the media package |
| Looking at a frame | The frames come from `reel` in the server (the player) |
| Templates, and the size, font and colours of a text | The text package has them (`text.style`, `text.template`). Transitions, effects and masks are `looks`, keyframes and animations `animation`: `guide` lists their topics |
| Speed points by hand, playing backwards | The rules are in `timeline` (`add_speed_point`, `turn_around`); backwards is `place.reverse` |
| An answer to a note | `timeline` has no rule that adds one |
| Several angles in one message, lining recordings up by their sound | `timeline.switch_angles` takes a list; lining up needs the sound of the files |
| Covers, sound of a track, replacing a file | Their feature packages |
| Export | `export.video`: a page that nobody sees makes the file (`server/films.js`, `server/hidden.js`). The setting `BLOOD_BROWSER` names its browser, where Chrome or Edge are not to be taken |
