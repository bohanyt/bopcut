# What an agent edits with

The operations an AI sends through the server, one message each. They are for a small model: few names, times in seconds, short answers, and a refusal that says in one line what to send instead.

Every operation is one step. It is made by the rules of `timeline`, as an agent's action, so it is sent to the other writers, can be undone, and leaves alone what a person set on a clip.

```js
const did = seat.message("agent.split", { clip: "take", at: 4 });   // server/seat.js
// { ok: true, seq: 2, got: { left: "take", right: "a1" }, ... }
// { ok: false, kind: "refused", why: "The clip \"take\" plays from 0 to 10 s. Send \"at\" between them, in seconds." }
```

`got` is the whole answer a model needs: the ids the step made. `agent.read` shows the result.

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
