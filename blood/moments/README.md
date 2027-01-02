# Moments of a long recording

Where something happens in it, the short cuts prepared from that, and the tools of one press. Finding goes by what is said and how loud it is. Only `moments.shots` goes by the pictures, which `web/measure` looks through.

Every message that changes something is one step. Seconds are those of the file, only `moments.tighten` counts on the timeline. `"media"` names a file, `"clip"` a clip that plays it. A person's interface sends `"person":true`.

| Message | Fields | Does |
|---|---|---|
| `moments.find` | `media` or `clip`; `from`, `to`, `most` (5), `least` (35), `delay` (12), `keep`, `tight` | The moments that stand out, the best first, each with a score and why. It says so when nothing does. `keep` keeps them in the project |
| `moments.search` | `media` or `clip`; `query`, `from`, `to` | Where words are said, however they were written, and after them what looks alike |
| `moments.sounds` | `media` or `clip`; `from`, `to` | What is heard without a word: silence from 1 s on, laughs, shouts |
| `moments.propose` | `media` or `clip`; `items` (`title`, `from`, `to`, `why`), `tight` | Passages somebody else found, for the person to judge: 12 at most |
| `moments.list` | `media`, `state` | The moments that are kept, a line each |
| `moments.keep` | `moment`, or `media` or `clip` with `from`, `to`; `title`, `why`, `tight` | Marks a moment for later, or a passage nobody has |
| `moments.change` | `moment`; `from`, `to`, `title`, `tight` | Other ends, or another title |
| `moments.take` | `moment`, or `media` or `clip` with `from`, `to`; `name`, `title`, `size` or `width` and `height`, `open`, `fill`, `tight` | A scene of its own, made with `scenes.new`, whose picture covers its frame |
| `moments.add` | `moment`, or `media` or `clip` with `from`, `to`; `title`, `tight` | At the end of the open scene. Several moments are one step |
| `moments.reject`, `moments.restore` | `moment`, or `card` | Turned down, and back again |
| `moments.forget` | `moment`, or `goal` | Out of the project |
| `moments.footage` | `goal`, `start`, `items` (`media`, `title`, `why`, `from`, `to`, `same`); `label`, `duration`, `track`, `replaces` | Files for one place on the timeline, for the person to pick one of: 6 at most |
| `moments.cards` | `goal` | The footage that was proposed, and what the person made of it |
| `moments.pick` | `card` | Puts a card on the timeline, or in the place of the one picked before. `left` in the answer: clips that still show that one |
| `moments.tighten` | `clip`, `clips`, `from`, `to`; `shortest`, `pad`, `fillers`, `lead`, `tail`, `music`, `try` | Pauses and every "eh" out of the timeline. What comes after moves up, on all tracks. A person first sees the count (`web/pauses.js`), and without words the clips in `"voices"` are cut where `"loud"` says that they are quiet. `"along"` names sounds that are cut too, which would play on uncut otherwise (`uncut` in the answer to a person's `"try"`) |
| `moments.shots` | `clip`; `sensitivity` (50), `shortest` (0.5), `skip`, `try` | One clip for each shot of a video that was cut already, see "The shots of a video" |
| `moments.tools` | `clip`, `clips` | The quick tools that fit |
| `moments.quick` | `tool`; `clip`, `clips` | One of them: `tighten`, `clean`, `captions`, `duck`, `beats`, `fade`. `face` is only for a person, who clicks the nose; `place.face` is the message |

A field of the wrong kind is refused by its name. `guides.txt` is what an agent reads.

## How a moment is found

Seven signs, each with its second and its reason:

| Sign | When | Weight |
|---|---|---|
| louder | 8 dB over the middle of the 20 s before, and in the loudest quarter of the recording | 0.55 |
| laugh | a laugh was written down: "haha", "wkwk", "[laughter]" | 0.6 |
| chat | many more people write than usual around there | 0.5 |
| wordless | 3 dB over the voices and no word was written there: a shout, a laugh, a gasp | 0.45 |
| cry | "no way", "gila", "astaga" and so on | 0.4 |
| again | one word three times and more, one right after another | 0.35 |
| fast | 12 words in 3 s, and 1.6 times as many as usual here | 0.25 |

Signs up to 6 s apart are one moment, 45 s at most. It begins with the line that is spoken about 4 s before the first sign and ends with the last line begun in the 3 s after. No word is cut in half. Each kind counts once, by its strongest, and the score is `1 - (1 - a)(1 - b)…` of 99. From 35 on a moment stands out: one clear laugh or shout is enough, talking fast is not.

### The chat of a stream

The server counts it, without names, as the thing `chat`: `{"rec":{"step":5,"counts":[2,14],"people":[2,9],"said":[[5,"wow",6]]}}`, by the seconds of the file. Without one finding is as before.

- **What counts** is how many different people write in 5 s. More messages of the same people add a fifth of their number at most, so two who fill the chat are still two.
- **The usual** is the middle of the 5 minutes before and after, not of the whole stream: a chat wakes up, grows and sleeps. At least 1.
- **A flood** is 2.5 times the usual, 5 people or more, and more than chance (`usual + 3 √usual`). 6 times the usual is the strongest.
- **It comes late.** The stream reaches people some seconds after it happened, and then they type. So what they write about lies `delay` seconds before the flood begins, 12 unless the message says another, and 6 s sooner or later. A laugh or a shout in those 12 s says it more exactly, and is taken instead.
- **Commands** such as "!join" for a prize are asked for by the streamer: a flood that is mostly that is none.
- `why` says it: `chat 6x the usual, "wkwkwk"`.

It knows nothing of what is meant. A quiet sentence that turns everything around has no sign: whoever reads `media.said` finds it, and brings it with `moments.propose`.

## How loud a recording is

`web/sound/loud.js` measures it, and it comes with a message by the file's id. The server measures a file when a message first asks for the thing `loud`, and gives the same shape:

```json
{"loud":{"rec":{"step":0.5,"levels":[-41,-38,-12],"quiet":[[12.3,14.1]]}}}
```

The line between quiet and heard lies a little above the room, which is what the quietest places stay under: a second voice that is far softer than the first is heard. Where the two can't be told apart nothing is quiet.

For a person's press the page measures only what the clips play. Then `parts` has those seconds of the file, and another audio track than the first has a name of its own, `"rec#1"` (`picture.wave_file`). A sound beside them is cut along, and holds a cut back where it is heard, unless it goes on as music, noise or a beat does: somebody may say one thing in an hour (`may_speak`).

Without it finding goes by the words alone, without words by the loudness alone, and the answer has a `note` that says so. Silences are only ever cut where they were measured, never where words are merely missing: somebody may be laughing there.

## In the project

`Project.data` has a setting for each moment, `moments.kept.m1`, so that judging one is a step undo takes back:

```json
{"media":"rec","kind":"video","length":120,"from":57.8,"to":66,"parts":[[57.8,59.2],[60.5,66]],"title":"haha stop","why":"somebody laughs","score":82,"state":"waiting"}
```

`state` is `waiting`, `kept`, `rejected`, `taken` (then `scene` says which) or `added`. `person` is there when a person made it. `parts` is what plays of it, left out when all does.

- Two passages are the same when they share four fifths of the longer one. What somebody judged is not brought again: the answer says what became of it.
- New ones take the place of those an agent brought before and nobody judged.
- One recording has 200 at most.

## Footage for a place on the timeline

`moments.footage` proposes a few files for a goal: the line of a script, or any moment that lacks a picture. The files are in the project already (`media.add`, `media.fetch`). `Project.data` has a setting for each goal, `moments.footage.A03`:

```json
{"label":"The harbour","scene":"s","start":12,"duration":4,"cards":[{"id":"f1","media":"harbour","kind":"video","length":30,"from":3,"to":8,"title":"Harbour","why":"boats leave"}]}
```

- **How long a pick plays:** as long as the goal says, else as long as its part, 5 s for a picture. Never longer than its file goes, nor over the next clip when it takes another's place.
- **Where it goes:** exactly to `start`, on `track` when that has room, else on the first track with room, else on a new one. A track that would move it is passed over, such as an empty main track, whose first clip starts at 0.
- **`replaces`** names a clip that keeps the place, by its id or the name an agent gave it. The first pick takes its place, and its start, in the same step. A locked one stays, and the pick goes beside it.
- **Another pick for the same goal** takes the clip's place where it is now, under the same id, and keeps how it looks: place, size, keyframes, effects, masks, no sound. Its speed goes. A sound in a picture's place goes on a track for sound.
- **A pick that was cut** is one place as long as its pieces lie side by side as they were cut: the new one takes it whole. A piece that was moved away, locked, or given something of its own stays with the old file, and the answer names it in `left`. When the front of a pick was cut off and deleted, the rest is the pick.
- **Too short for the place,** what follows on the main track moves up where that closes its gaps, and stays where it doesn't.
- **The same goal again** replaces its cards. A card is the same seconds of the same file: turned down once, it stays so, and an agent can't pick it. 100 goals at most.
- The clip has the name `candidate-A03` (`agent_id`) and the setting `moments.card` with the id of its card. What is picked is read from the timeline, so undo needs nothing more.

## The tabs

`moments.panel`, `moments.press` and `moments.typed` are for the page (`contracts/features.md`).

- **In the bin:** a button for each recording of 30 s and more, those of the selected clips first. Then the moments, the best first. Each unfolds to why, "Make a tall short" (9:16), "Make a cut", "Add at the end", "Keep for later", "Turn down", its two ends and its name.
- **Footage** comes first, a title for each place: its cards unfold to why, "Put on the timeline" or "Use this one instead", and "Turn down". A card has `play` too, without `parts` for a picture.
- **A moment can be played:** its part `more` has `"play":{"media":"rec","parts":[[57.8,59.2],[60.5,66]]}`, seconds of the file, one after another.
- **In the settings:** the quick tools for what is selected. A tool only shows when it fits every selected clip.

A press on a recording that nobody measured answers

```json
{"needs":["loud"],"media":["rec"],"send":{"do":"moments.find","media":"rec","keep":true,"person":true}}
```

The page measures these files as in `web/sound/README.md`, "A long recording", and sends `send` with `"loud":{"rec":…}`. "Clean voice" and "Show beats" answer the `needs` of the package `sound`, as in its own tab.

Whether somebody speaks in a clip the tab reads from the list of files: `"words":true` beside a file that has words, `false` beside one that has none. Without either, a sound gets the tools for a voice and for a song.

## The pauses of a timeline

`moments.tighten` cuts through all tracks. That is not `sound.tighten`, which makes the silences of one recorded voice short and leaves some of each.

- **A pause** is 0.4 s and more without a word on any track. 0.08 s stay on each side. An "eh" or "hmm" goes at any length, with the pause around it.
- **The start** before the first word goes too, the end only with `"tail":true`: a last picture or music often stands there.
- **What stands in a pause goes with it**, as a title from 2.2 to 3.8 s when nobody speaks from 2 to 4 s. `gone` names those clips, with `try` too, so that they can be moved to where somebody speaks first.
- **Music plays on.** A person's sound without words counts as music; an agent has to name it in `music`.
- **Where a clip is heard whose words nobody knows** nothing is cut. `skipped` and `unknown` say where and which. With its `loud` a clip without words is cut by its silence.
- **A cut keeps off sounds:** where the measure hears somebody and no word was written, the cut is made shorter or falls in two (`onVoice`).
- All of them in one message, also the 2,000 of a talk of two hours. The answer names the first 400.

## The shots of a video

- **Where:** `cuts` has what was measured, `[second of the file, how sure, how long it takes]`. Without it the answer `needs` it, for the part the clip plays and half a second beside that: the server measures it for an agent, the page for a person, who sees the cuts first (`web/shots.js`).
- **What counts:** a change at once that is sure enough for `sensitivity`, 0 to 100; 50 is what `web/measure` calls a scene change. Fades, flashes, a shaken camera and a lamp are none. Of two cuts nearer than `shortest` the surer stays, and none is that near to an end.
- **On which frame:** the first one of the timeline that shows the new shot, at any speed and backwards.
- **`skip`** are seconds of the timeline that are no cut after all, to a frame. Where none is, the message is refused.
- **`plays`** is the file that was looked through: when the clip plays another by then, it says so.
- 1,000 cuts at most in one message; `left` counts the rest.
- **What is cut:** the first part keeps the id of the clip. Captions and transitions go along, as after any cut. A person's clip is cut with its group, a detached sound among it, as by hand; any other sound stays whole.
- **`read`** is the part that was looked through. When the clip plays more by then, it says so.

## Own values

Nobody's yet but this package's; a person should judge them. Each is a line at the top of its file: the weights and times above (`find.blood`), silences of 1 s in a moment of which 0.15 s stay on each side (`loud.blood`), 0.15 s of air around a passage (`words.blood`), a fade of 0.5 s in and 2 s out, at most a quarter of the clip (`quick.blood`).

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Spellings, laughs, fillers, whole words, lines | `words_tests` |
| What stands out, why, how it ends, only words, only loudness, nothing | `find_tests` |
| The chat: floods, spam, commands, what is usual, how late it comes | `chat_tests` |
| Searching with other spellings; sounds without words | `find_tests` |
| Proposing, judging, not again, other ends, forgetting, undo | `kept_tests` |
| A scene from a moment; at the end of the scene; several at once | `take_tests` |
| Pauses, fillers, music, unknown sounds, voices without words, a second microphone, audio tracks, videos without sound, `try` | `pauses_tests` |
| Footage: checked, turned down for good, placed, swapped, a kept place, locks, the tab | `footage_tests` |
| The shots of a video: frames, speed, backwards, how faint, how short, which are none, groups, locks | `shots_tests` |
| Which tools fit, and each as one step | `quick_tests` |
| The tabs and their presses | `panel_tests` |
| Every line of the guide runs | `guide_tests` |

Not here: changes of the picture (the server looks at frames), words that are read beside the picture (the interface), following a face, finding files in the person's folders (`media.list` with `folders`).
