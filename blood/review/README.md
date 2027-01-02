# With an agent

What a person and an agent tell each other about a timeline: notes and their answers, edits that wait for the person, earlier versions and what is different, and files and moments to choose from. `guides.txt` is what an agent reads.

```json
{"do":"review.note","text":"Is this pause meant?","start":7.5,"end":8}
{"do":"review.note","clip":"take","person":true}
{"do":"review.pick","goal":"jump","item":"1"}
```

`"person":true` marks what a person does. Each may name a `scene`. A message that gets a date takes it from `now`, which the server puts on it (`"2026-01-02T03:04:05.000Z"`): `note`, `answer` and `version`.

## Notes

| Message | Fields | Does |
|---|---|---|
| `review.note` | `text`, `start`, `end`, `clip`, `clips`, `area`, `review` | Leaves a note, which goes along with its clip, one open one on a frame: one that is done or was answered can stay beside it. A person's without text asks the agent to look; on a frame with a note it answers that one, with `there`. `area` is a part of the picture in shares of it |
| `review.notes` | `all`, `media` | The open notes, the newest first, also those in compound clips. An outdated one says why. `media` is `[{"id","made"}]`, for files that are newer than a note |
| `review.answer` | `note`, `text` | Writes an answer under it |
| `review.resolve` | `note`, `resolved` | Marks it as done, or opens it again |
| `review.delete` | `note` | An agent only takes away its own that nobody answered |
| `review.note` with `"review":true` | | Stages an edit: its clips are held until the person answers. Without `clip` those across the span, or on both sides of the frame |
| `review.held` | `clip` | What is held, or whether this clip is. No other package has to ask: `core` refuses each step of an agent's message that changes, moves or removes a held clip, or its note, also with `"over":true` (`held_after`). What is before a held clip may change; the clip then goes along, and its note with it |
| `review.keep`, `review.reject` | `note`, `undone` | The person's answer. `undone` says that the edit was taken back already, also of a note that was rejected before; otherwise the note tells the agent to |

The page lists the edits that wait with the function `waiting`: each with its text and the part to look at. One that was rejected and is still in the film is in that list too, with `rejected`, until it is taken back.

`agent.note`, `agent.resolve_note` and `agent.delete_note` write the same notes, in fewer words.

## Versions

The server keeps the files (`server/versions.js`), in the folder `versions` of the project. It keeps one before the first change of an agent's draft (`draft`), before `review.restore` (`restore`), and when a page or an agent asks for one. A draft ends after ten minutes, when the agent sends another `label`, or when a person changed something or left the project: what they did and saw is then in a version of its own. An agent and a page name a version by its id, as `"version":"v3"`, or two for `compare` as `"from":"v1","to":"v3"`: the server takes the id out and sends the text of that project after the first line of the message, and the list as `versions`: `[{"id","at","kind","label","seconds","clips","draft":{"at","changes"}}]`.

| Message | Fields | Answers |
|---|---|---|
| `review.version` | `kind` (`draft`, `export`, `saved`, `restore`), `label`, `versions`, and the text of the latest one | `make`: keep the project as it is now, with `seconds`, `clips` and which old ones are `gone`. Or, when the latest is the same, its `id` and the reason that stays |
| `review.versions` | `versions` | A line each, and which are `gone`: the latest 12 and the first of each hour of that day stay, then the last of each of 8 earlier days, and all that a person saved |
| `review.restore` | `label`, and the text | Brings it back in one step, with what other packages keep in the project. What the person chose since stays. `media` names files that nothing used any more; the server answers `missing` instead, those of them that are not in the bin. An agent needs `"over":true` |
| `review.compare` | `limit` (40), and the text, or `{"from":…,"to":…}` with two | A line for each difference |
| `review.away` | the same | The same, and the notes that are open: for an agent that comes back |
| `review.changes` | the text | `changes`: each clip that is different, as `{"scene","clip","how","kind","name","from","to","fields","asked","shows"}` with its settings as they were and are; `shows` is the scene of a compound clip. Clips that only moved up with the film are left out |
| `review.back` | `clip`, and the text | Puts this one clip back as it was then: one that is gone comes again, a new one goes, and one that changed has its settings, length and place again, over the same moment of the film. The rest stays. An agent needs `"over":true` where a person changed it too |
| `review.back_all` | `keep`, and `{"from":PROJECT,"edits":[…]}` | The film without what an agent did, as one step: the project from before it, with the edits of the person since done again on it. Order, tracks and times come back too, and notes stay. `keep` lists clips that stay as they are now, `[{"scene","clip"}]`; `back` those that go: with it, any other clip that would be different stays as it is too, but for its place; `"then":[{"from":PROJECT,"clips":[…]}]` after the first line has those that go back to a later project. An agent needs `"over":true` |
| `review.since` | `since`, `versions` | For a person who comes back: how many changes drafts made, and the `version` to compare with |

```
+ pic (image) on "Overlay", 3-4 s
hook (text "LOOK"): content "WAIT" -> "LOOK", fontSize none -> 12
b, c, d: 1 s earlier
note n1: the person answered "Yes"
```

## To choose from

| Message | Fields | Does |
|---|---|---|
| `review.offer` | `goal`, `label`, `start`, `duration`, `track`, `replaces`, `items` | Offers 1 to 6 files for a place: `{"media","title","why","kind","from","to","length"}`. Again for the same goal: new cards, and what the person said about a file stays |
| `review.offers` | `goal` | The goals, their cards, and what the person chose |
| `review.pick` | `goal`, `item` | Puts it on the timeline. Another pick takes its place: the same clip, start, track and look. What `replaces` names goes with its captions and transitions; on a main track that closes its gaps the others make room |
| `review.pass` | `goal`, `item`, `back` | Turns one down, or takes that back |
| `review.propose` | `media` or `clip`, `length`, `items` | 1 to 12 moments of a recording: `{"title","start","end","why"}`. They take the place of those that wait. A person's are kept for later |
| `review.moments` | `media` or `clip` | A line each, with what became of it |
| `review.mark` | `moment`, `as` (`kept`, `rejected`, `waiting`, `gone`) | What the person says about it |
| `review.use` | `moment`, `at`, `start`, `end`, `kind` | Puts it on the timeline, at the end when nothing is said |

Goals and moments are in the data of the project (`review.goal.NAME`, `review.moments.FILE`), so they are there without a clip, and stay when clips go. Projects from before have them as settings of a clip: they are read there, and the next change of one brings it over. An earlier version that comes back leaves them as they are today, and `review.compare` says nothing about them.

## What is held by a test

| Behaviour | Test |
|---|---|
| Leave, answer, resolve, open again, delete | `notes_tests` "an agent leaves a note" |
| A person's request on a clip or a moment | `notes_tests` "a person asks for a look", "a plain bookmark" |
| The newest first, and outdated ones | `notes_tests` "the newest note is first" |
| What is under an area | `notes_tests` "a note about a part of the picture" |
| Notes in compound clips | `notes_tests` "a note in a compound clip" |
| Edits that wait, keep, reject, keep after all | `notes_tests` "a staged edit", "a rejected edit" |
| Which versions stay | `versions_tests` "the latest twelve stay" |
| A version is kept once | `versions_tests` "a version is kept once" |
| Bring one back, in one step | `versions_tests` "an earlier version comes back", "an earlier version without the open scene", "a version restored twice" |
| Compare two | `versions_tests` "two versions are compared", "a clip that went to another track" |
| What is different clip by clip, and one clip back | `changes_tests`, and where it goes: `timeline/put_back_tests.blood` |
| While the agent or the person was away | `versions_tests` "what a person did", "a person who comes back" |
| Pick, pick another, a placeholder, room | `offers_tests` "a pick goes to its place", "a pick takes the place of a placeholder", "on a main track that closes its gaps" |
| Offered again; a clip that was cut | `offers_tests` "files proposed again", "a goal from before" |
| Kept in the project: without clips, held clips, versions | `offers_tests` "goals and moments need no clip", "a held clip", "an earlier version keeps" |
| Moments | `offers_tests` "moments are proposed" |
| The guides for agents | `guide_tests` runs each of their lines |
| Refusals in one line, and nothing stops the module | the tests "refusals of …", `offers_tests` "no message stops the module" |

Not in this package:

| Behaviour | Why |
|---|---|
| A rejected edit is taken back at once | In one step of the person: `server/tests/agents.test.mjs` "an edit that waits is taken back". The server knows which steps an edit was (`Agents.takenBack`), and the page sends what takes them back and `review.reject` with `undone`. It stays when the same was changed after it, or when nothing the agent did belongs to the note; then the list says why |
| Keeping and deleting the files of versions | The server: `server/tests/versions.test.mjs` |
| A version after an export | Who exports tells the server: `POST /versions/PROJECT {"kind":"export"}` |
| Files that left the bin come back with a version | The bin does not remember them yet. They are named, and are brought in again |
| A damaged project goes on from its latest version | The server, when it opens the project: `server/tests/room.test.mjs` |
| Pictures of a note, of a past state, or of two versions | The player and the server |
| Finding moments in a recording | It needs its sound and its pictures |
| Moving, stretching and rewriting a note by hand | `timeline` has it (`notes.blood`) |

## Where the rules are from

`docs/agent/notes.md`, `drafts.md` and `media.md`. Where they are silent, these tests of the first editor were read, and no other code of it: `agent/` notes, review-holds, while-away, changes, draft-versions, reject-review; `timeline/bookmarks/` agent-check, review-guards; `project/` versions; `services/storage/server/` versions; `candidates/` moments, candidates; `editing/` pick-candidate.
