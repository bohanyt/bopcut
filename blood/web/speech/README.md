# Speech to words

Hears what `text.hear` says is still to be heard and gives the words, with their seconds, to the project.
Everything runs on the person's computer: the sound goes nowhere. The rules (what counts as speech, where a
sentence is cut, which words were made up) are messages of the package `text`; nothing here decides them.

```js
import { Speech } from "./speech/speech.js";
import { soundOf } from "./speech/sound.js";

const speech = new Speech({
	rules: async (name, fields) => …,             // sends { do: "text." + name, ...fields }, answers its `got`
	sound: soundOf({
		voice: (file, from, until) => `/voice/${project}/${file}?from=${from}&until=${until}`,
		whole: (file) => `/media/${project}/${file}`,
	}),
	keep: (file, words, heard) => …,              // sends { do: "media.words", media: file, words, heard }
});

const { hear, language } = answer;                // of `text.hear`, or of `text.caption` that needs it
const run = speech.listen({ hear, language, model: "small", names, told: show });
button.onclick = run.stop;                        // what was heard so far stays
const { heard, words, failed } = await run.done;  // then send the first message again
```

`told` gets, in this order:

| `stage` | with | a line for it |
|---|---|---|
| `model` | `part`, `bytes`, `of`, `left` | Fetching the speech model, once: 40 % |
| `start` | | Starting |
| `listen` | `name`, `done`, `of`, and `left` when it is known, in seconds | Listening to take.mp4: 2:10 of 9:00, about 3 minutes left |
| `words` | `name`, `words`: `[text, from, until, sure]` | the words, as they come |

`speech.known()` answers which models the server has. `speech.about(hear, model)` says how many seconds it will take, from
how fast this computer was the last time (`memory`), or null before that. `names` is a text with names that may be said.

`run.done` fails with an `Unheard`, whose message is for the person. Its `code` is `stopped`, `away` (no
internet, or no server), `full` (no room on the disk), `model` (it does not run here) or `broken`. A file whose
sound can't be read is in `failed` and the others go on. One thing is heard at a time.

## The card

`card.js` is all of this for a person: which model, how far it is, the words as they come, Stop, and afterwards the words
to put right. A click on a word plays it and lets the person write it; Tab writes it and goes to the next one the model was
unsure of. What it needs comes from outside, so it runs in any page (`check/speech-card` has a small one):

```js
import { speechCard } from "./speech/card.js";  // and a <link> to speech/card.css

const card = speechCard({
	room: { element, open, small, close, progress },  // its place; progress(share), or null when nothing runs
	speech, memory: localStorage,
	ask: async (name, fields) => …,                   // a message that only reads, answers its values
	post: async (name, fields) => …,                  // a step of the person
	say: (english, indonesian) => …, note: (text) => …,
	play: (from, to) => …,                            // seconds of the timeline
});
if (got.needs.includes("heard")) card.hear(got, goOn);     // sends got.send itself, then shows the words
if (got.needs.includes("review")) card.review(got);
```

Don't wait for `hear` where nothing else may go on meanwhile: it ends when the person closes the card or the words are there.

## The parts

| file | what it does |
|---|---|
| `speech.js` | the order of things: model, sound in stretches of ten minutes, parts, language, words |
| `sound.js` | sound from the server, or from the browser for a short file when there is no FFmpeg |
| `loudness.js` | loudness over time, for the rules |
| `worker.js`, `model.js` | the model in a worker of its own |
| `card.js`, `card.css` | the card |
| `stand-in.js` | a worker with the same messages and no model, for tests |
| `get.mjs` | fetches the library into `lib/`: `node blood/web/speech/get.mjs`. For a release and the checks |

With `cross-origin-opener-policy: same-origin` and `cross-origin-embedder-policy: require-corp` on the page and
on every file it loads, the model uses up to four threads. Without them it uses one and gives the same words.

## Tests

`server/tests/speech.test.mjs` runs all of it with the stand-in and the real rules, `server/tests/voice.test.mjs`
the sound of real files, and `check/speech-card` goes through the card in Chrome. `check/speech` measures the real models in Chrome (`.github/workflows/blood-speech.yml`).
