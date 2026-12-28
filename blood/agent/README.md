# What an agent edits with

The operations an AI sends through the server. They are for a small model: few names, times in seconds, short answers, and a refusal that says in one line what to send instead.

Every operation is one step. It is made by the rules of `timeline`, as an agent's action, so it is sent to the other writers, can be undone, and leaves alone what a person set on a clip.

## The way in

An AI program has four calls, and no more: `read` (the timeline in a few lines), `do` (a list of operations), `check` (what is wrong, each with what to send) and `guide` (a few lines on one topic).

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
curl "http://127.0.0.1:3127/agent/guide?topic=split"
curl -X POST http://127.0.0.1:3127/agent/do -d '{"ops":[{"do":"new","name":"My short","shape":"tall"},{"do":"place","media":"recording","duration":20,"from":95,"length":3600,"id":"take"}]}'
curl http://127.0.0.1:3127/agent/read
curl http://127.0.0.1:3127/agent/check
```

An answer is `{"ok":true,"text":…}`, or `{"ok":false,"why":…}` with one line. `text` is what a model reads; `do` also has `results`, one for each operation. `?agent=NAME` tells two programs apart: each has its own undo.

**As a server of the Model Context Protocol**, with the same four as tools:

| A chat program that | Give it |
|---|---|
| Connects to an address | `http://127.0.0.1:3127/agent/mcp` (Streamable HTTP) |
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

- The operations run in order. The first one that is refused stops the list; its line says what to send instead, and the last line says which were done and how many were not run.
- With `"one":true` the list is one step: one undo takes all of it back. Each operation still sees what the ones before it did. Without it, each operation is a step of its own.
- An operation is answered when the server has taken its step. So what the answer names is there.
- `"project"` names the project. It can be left out while there is one. `{"do":"new","name":…,"shape":"tall"}` as the first operation makes one, and the rest of the list goes on in it.
- A name with a point is a message of a feature package, as `{"do":"example.nudge","clip":"c1","by":4000}`; a bare name is one of this package.

**Two agents at once.** Each works on its own copy and the server puts the steps in one order. When two make a clip in the same moment, both would name it `a1`: the server takes the first, and the second operation is made again on what is there now, so it gets `a2`. The agent sees only the answer. After three tries the answer says to read and send again.

## From code in the server

```js
const did = seat.message("agent.split", { clip: "take", at: 4 });   // server/seat.js
// { ok: true, seq: 2, got: { left: "take", right: "a1" }, ... }
// { ok: false, kind: "refused", why: "The clip \"take\" plays from 0 to 10 s. Send \"at\" between them, in seconds." }
```

`got` is the whole answer a model needs: the ids the step made. `agent.read` shows the result.

The guides an agent reads are in `guides.txt`: a topic for each operation, with a line that runs. The checks run every one.

## The operations

| Message | Fields | Does |
|---|---|---|
| `agent.read` | | The scene in a few lines, after the first line of the answer: one line for each track, its clips in their order as `id kind start-end` and what they show |
| `agent.check` | | What is wrong, a line each with what to send: a main track that is empty, starts late or has a gap, clips on each other, an empty text. `got.problems` counts them |
| `agent.place` | `duration`; `media` and `kind` (`video`, `image`, `audio`), or `text`; `start`, `from` (where in the file it begins), `length` (of the whole file), `track`, `id`, `name` | Puts a new clip in. Without `track` it goes to the first track with room, or a new one; a video starts an empty main track |
| `agent.split` | `clip`, `at` | Cuts a clip in two. The left part keeps the id, `got.right` is the new one |
| `agent.trim` | `clip`, and `start` or `end` | Moves one end to that time, as far as the clip, its file and its neighbours let it |
| `agent.cut` | `from`, `to` | Takes that time out of every track and moves what comes after up. Send several from the last to the first |
| `agent.delete` | `clip`, `ripple` | Takes a clip away |
| `agent.move` | `clip`, and `start`, `track` or both | Moves a clip in time or to another track |
| `agent.text` | `clip`, `text` | The words of a text clip |
| `agent.volume` | `clip`, `db` | How loud, from -60 (silent) to 20; 0 is as recorded |
| `agent.transform` | `clip`, any of `x`, `y`, `scale`, `turn`, `opacity` | Where it is in the picture: pixels from the middle with y down, 1 as it is, degrees, 0 to 1 |
| `undo`, `redo` | | Take the agent's last step back, or do it again |

Every message may name a `scene`; without it the open one is meant.

A flag or a number in quotes counts (`"ripple":"false"`, `"at":"3.5"`). Any other value of the wrong kind is refused by the name of its field, as `"ripple" is true or false, as "ripple":true.`: it is never read as if the field were not there.

- **`ripple`:** `true` closes the gap an operation leaves on its track, `false` leaves it. Without it the project's own setting counts: where gaps on the main track close by themselves, they close for an agent too. In such a project the server refuses a step that leaves a gap on the main track.
- **`over`:** an operation that would change what a person set on an agent's clip is refused, and the line names the setting. Send the same message with `"over":true` to change it anyway.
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
| Captions from what is said, words per caption, words | The words of a recording reach the module with the media package; `picture` has the caption rules |
| Looking at a frame | The frames come from `reel` in the server (the player) |
| Transitions, templates, animations, keyframes, effects, masks | Their feature packages: Looks, Motion, Text |
| Speed, freeze, roll, slip, slide | The rules are in `timeline`; the messages are not written |
| Compound clips, multicam, angles, groups | The rules are in `timeline`; the messages are not written |
| Notes, covers, sound of a track, replacing a file | Their feature packages |
| Export | The export worker |
