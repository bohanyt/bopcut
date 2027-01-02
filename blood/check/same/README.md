# Older projects look and sound the same

Made-up upright projects, given to the editor before this one and taken over here. The same moments are drawn in both and compared, and so are the sounds and a finished film. It is run by hand, after a change to what draws or mixes: nothing here runs on the build server. The older editor is only seen from outside, as `check/against` does it.

| File | What it has |
| --- | --- |
| `cases.mjs` | The projects, as ops of the older editor: captions, titles, overlays, motion blur, effects, cuts, shapes, 3D scenes, a whole short, sounds, grounds, shutters, and some by chance (`SEED`) |
| `files.mjs` | The films, pictures, sounds, models and the font they use |
| `old.mjs` | Makes the projects there, and keeps pictures, sound and film |
| `new.mjs` | Takes them over with `app/takeover.js`, draws them in the page, exports them as a person does, and compares |
| `compare.mjs` | How far two pictures or two sounds are apart |

## Running it

The older editor runs as in the workflow **Side by side** (its published build, port 3111), with `BOPENCUT_DATA`, `AGENT_WORKSPACE` and `AGENT_FILES_ROOT` in folders of their own. This one has to be built: `core.wasm`, `web/editor.wasm` and `web/vendor`.

```sh
node blood/check/same/files.mjs $AGENT_FILES_ROOT $AGENT_WORKSPACE
export DATA=$BOPENCUT_DATA WORK=$AGENT_WORKSPACE PLAYWRIGHT=…/playwright-core/index.mjs CHROME_ARGS="…"   # as in blood.yml
node blood/check/same/old.mjs OUT captions cuts       # without names: all, about 15 minutes without a graphics card
node blood/check/same/new.mjs OUT captions cuts
ONLY="star|arrow" ALL=1 node blood/check/same/new.mjs OUT shapes
```

`OUT/<project>/<case>-<second>.png` has the older picture on the left and the new one on the right, for each moment that is another one; with `ALL=1` for every one. A text in a font that Google Fonts has needs the network in both editors.

## What is allowed

| | Allowed | Why |
| --- | --- | --- |
| A picture | 0.2 % of its points another one, 0.1 % of a text | A point counts when nothing within 4 pixels of the film comes near its colour, so edges, softer letters and a pixel of place are none. A single letter of a caption is about 0.2 %, a line 5 pixels off 0.5 % and more |
| A moment of the film | 0.4 % | The encoder's own noise comes on top |
| A twentieth of a second of sound | 1.5 dB, in the mean 0.4 dB, and 5 ms of time | Less is not heard; a stretched sound begins its pieces at other places |

A case may have its own number, with the reason beside it in `cases.mjs`.

## Other on purpose

- A caption with a word or a line that runs out of the frame gets other rows, and is smaller where that is not enough, until it is in, also at the largest size its keyframes give it. The older editor cuts it off.
- A text with a fixed width that is too long at half its size gets more rows. There it runs out of its room.
- The head `triangle` of an arrow is filled. There one of its sides is missing.
- The export holds what goes over the top with a limiter that begins 5 ms before a peak; the older one begins 50 ms before.
- A blur is round. In the older editor it is uneven on anything that is not square: on the whole upright picture 0.11 pixels for each step across and 0.36 down, where it is 0.2 both ways here. In the mean it is as strong, so a blurred upright picture looks softer across and less smeared down.
- The patches of the cuts `burn` and `film-burn` come from noise of our own: they lie elsewhere, and come at the same pace.

## Open

- The line of a mask is mixed with what lies below by the blend mode of its clip. In the older editor only the clip is, and the line lies on top in its own colour. Seen with a mask that has a line, on a clip with a blend mode (`SEED=2`, 10 and 12).
- Poppins, Montserrat and the other families of this editor that come in one weight stay bold in a plain text when the project was taken over without a network. Nothing asks for the plain one later: adding its file to the project brings it.
- The box behind a line whose letters or words come in one by one: its right edge is up to 50 pixels elsewhere for half a second, once the first word is there and two others are on their way. With a leaving text it is so at its left edge.
