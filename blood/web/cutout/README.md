# Cutouts, in the page

Makes the mask that `cutout.make` says it needs, on the person's computer: the pictures go nowhere. Which seconds need a mask, where it is kept and what an edit does to it are messages of the package `cutout` (`cutout/README.md`); nothing here decides them.

```js
import { Cutouts } from "./cutout/cutout.js";
import { cutoutCard } from "./cutout/card.js";  // and <link>s to speech/card.css and cutout/card.css

const cutouts = new Cutouts({
	address: (media) => `/media/${project}/${media}`,
	keep: async (file, { name, seconds, width, height }) => …,  // PUT /media/PROJECT?name=…&duration=…&width=…&height=…&for=mask, answers the id
});
const card = cutoutCard({
	room: { element, open, small, close, progress },            // as for the card for captions
	cutouts,
	post: async (name, fields) => …,                             // a step of the person
	box: async (clip) => …,                                      // sends { do: "cutout.press", key: "pick" } where the clip has no box yet
	say: (english, indonesian) => …, note: (text) => …,
});
if (got.needs.includes("mask")) card.cut(got, goOn);             // sends got.send itself, with the mask in it
```

Don't wait for `cut` where nothing else may go on meanwhile: it ends when the person closes the card or the clip is cut out.

The card says first when there is no graphics card, and asks for nothing then. It says how much is fetched and from where before it fetches. It shows one picture of the clip with only what would stay, and how long the rest takes, before it works on the whole clip.

Without the card: `cutouts.begin(got, { told })` answers `{ look(), cut(), stop() }`. They fail with an `Uncut`, whose message is for the person; its `code` is `stopped`, `card` (no graphics card), `away` (no internet, or no server), `full` (no room on the disk), `model` (it does not run here), `nothing` (nothing was found) or `broken`.

## How a mask is made

**Drawn characters.** The model sees 1024 by 1024 pixels. A few moments of the film say where the characters are, and from then on only that part is looked at, so that a small character has a fine edge too. What is only a speck, or stands where nobody was, is left out.

**One thing in a box.** A second model finds what is in the box, and follows it both ways, 15 times a second. It knows a shape of 256 by 256. Where that thing is a drawn character, the first model draws its edge and the shape says which character it is. Everything else gets its edge from the colours of the picture.

**From picture to picture.** Up to 30 pictures a second are looked at; in a faster film those between two looks get what lies between their masks. A pixel that differs from the looks before and after it, which agree with each other, is taken for a mistake.

**The film of the mask** has a picture for every one of the clip, at the same second less `from`, and shows the whole upright picture.

## The parts

| file | what it does |
|---|---|
| `cutout.js` | the order of things: the graphics card, the models, the worker, keeping the mask |
| `worker.js` | the worker with its messages |
| `film.js` | the pictures of a file, and the mask written as a film |
| `tasks.js` | the two ways to cut out, over a whole film |
| `models.js` | what goes into the models and comes out |
| `follow.js`, `numbers.js` | what the follower remembers, and in which order |
| `shape.js`, `edge.js`, `line.js` | the arithmetic of masks: specks, views, the edge by the colours, the order of time |
| `card.js`, `card.css` | the card |
| `stand-in.js` | a worker with the same messages and no model, for tests |
| `get.mjs` | fetches the library into `lib/`: `node blood/web/cutout/get.mjs`. For a release and the checks |

The addresses, lengths and SHA-256 of the models are `CUTOUT` in `server/models.js`. Whose they are stands in `NOTICES.md`.

## Tests

`check/cutout` has the arithmetic (`node --test`), and `real.mjs`, which cuts made-up films out in Chrome with the models themselves and compares every picture of the mask with what was painted: an American frame rate, one that changes, a file that begins at 5 s, a turned one, a still, one of two characters, and a cup. `check/cutout-card` goes through the card with the stand-in. All of them run in `.github/workflows/blood-cutout.yml`.
