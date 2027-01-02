# space: 3D for the player

Plain modules, no build step. three.js is the library; it is loaded when a project shows its first 3D model or 3D scene, not before.

| file | holds |
|---|---|
| `source.js` | `space3d`: the 3D source of a player. All a caller needs |
| `scene.js` | what the frame says of a 3D scene, as numbers: things and their places, the camera and the hands that hold it, lights, ground. No three.js |
| `settings.js` | what a model's settings say, as numbers; the clock of its animations. No three.js |
| `flats.js` | pictures of flat clips on their way from the drawer (WebGPU) to three.js (WebGL) |
| `draw.js` | `Painter`: one graphics context, the models read for it, a model alone or a whole space drawn at a moment |
| `space.js` | a space drawn: things, light, shadow, camera, moments of a motion blur |
| `cards.js` | flat clips as cards that stand in a space |
| `lamps.js`, `around.js`, `own-light.js` | lights and their shadows, the ground; light from all around; lamps in the files of models |
| `wet.js` | wet floors and wet parts of models: the scene seen from below the floor, and where it shows |
| `photo.js` | a photo once around the scene as light |
| `lens.js`, `average.js` | dark corners, glow, blur, tone; the mean of several pictures |
| `stand.js` | where a thing of a space stands |
| `kinds.js` | what of a space is made only once, in words: what has the same words was made before |
| `unseen.js` | gets a drawing ready without showing it: its programs compiled beside the page, its textures one at a time, the rest by drawing it small |
| `letters/` | text in 3D. `place.js` says what the letters are and where, `shapes.js` and `trace.js` find their outlines in what the browser draws, `solid.js` gives them a thickness, `model.js` makes a model of them |
| `sight.js` | how large a thing is, what hides a place from a camera, what a way of the camera goes through |
| `answer.js` | what a message of `model` needs before it can be done, such as where a hand is |
| `curve.js` | the shake of a camera, from what FFmpeg measured in a video |
| `acted.js` | people who act: from who does what in a scene to the keyframes of their clips |
| `act/` | what acting is made of. `read.js` reads the script, `stage.js` says who stands where, `play.js` goes through it, `own-place.js` finds the spots, the floor and the walls of a model that is the place, `body.js` moves a body, `keys.js` tells that in the bones of a file |
| `look.js` | the frames and models of a scene, for `answer.js` and `things.js` |
| `things.js` | what stands in the open scene, for the hands over the preview (`web/scene-hands.js`): places, boxes, and what a line meets |
| `hands/` | the sums of those hands, without a page or three.js: `view.js` looks into a scene and around in it, `drag.js` moves, turns and sizes, `shapes.js` says where the handles are |
| `model.js`, `parse.js` | a model posed at a moment; reads `.glb`, also packed with Draco, Meshopt or KTX2 |
| `other.js`, `cloud.js` | makes a `.glb` of FBX, OBJ, COLLADA, STL, PLY and `.gltf`; points without surfaces |
| `stage.js`, `shading.js`, `outline.js`, `soft-edge.js`, `textures.js` | a model alone: light, ground, sky; flat and cartoon shading, the line around it, a soft edge, pixel art |

## Use

```js
import { space3d } from "../space/source.js";
const show = await Show.open({ canvas, film, address, device, space: space3d });
```

`Show` and `Sources` do the rest ([what they ask of it](../sources/README.md#a-source-of-its-own-3d)). For a panel, `sources.threeD.names(id)` answers `{ animations, parts }` of a model.

**A page has to resolve two names** in its import map, next to `mediabunny`:

```json
"three": "…/three/build/three.module.js", "three/addons/": "…/three/examples/jsm/"
```

The version is in `package.json` here. Without them 3D clips are left out and `notes` says why.

## What `model` asks for

Some messages answer `{"needs":["points"],…}`: they are sent once more with what is missing.

```js
import { answer } from "../space/answer.js";
const film = openFilm(wasm, text, { scene: reply.scene, files });
const more = await answer(reply, { film, message, bytes: async (name) => (await fetch(await address("media", name))).arrayBuffer() });
```

`message` is what was sent; only `acted` needs it. Everything here works without a graphics card and without a page, so the server can do it too, when it finds `three`.

**`rooms`**: how far a camera may go to the sides and back in a model that is a place (`act/own-place.js`), in the units of its file: `{ "hall": { "side": 4.7, "back": -3.7 } }`, and `{}` for one without walls.

**`spots`**: where one stands at a named part of a model, or at an empty of it: `{ "hall.Stage": [x, y, z] }` in pixels of the scene, as the clip stands at `from`.

**`points`**: the middle of a part of a model, 20 times a second, in seconds and pixels of the scene, and of a part that is no hand also how wide, high and deep it is.

**`boxes`**: how large a thing is as it stands at `from`: `{ "car": [x0, y0, z0, x1, y1, z1] }` in pixels of the scene.

**`clear`**: what of the `marks` each of the `eyes` cannot see for the things of the scene, and what hides most: `[["0100", "crane"], …]`. People are left out: `model` knows where they stand.

**`ways`**: how often each of the `ways` goes through a thing, and through which: `[[2, "crane"], [0, ""], …]`.

**`curve`**: how the camera of a video shook, as `held.curve` keeps it. The page cannot measure that, so whoever has FFmpeg with vid.stab hands in `motions(video, start, seconds)`: `-vf vidstabdetect=shakiness=10:accuracy=15:result=FILE:fileformat=ascii`, and with it the video's size, its pictures a second and its name.

**`acted`**: how everybody moves who has something to do or to say in `actions` and in the message's `lines`: `{ "acted": { "ann": { "part.ArmR.rotationX": [[0,0],[0.4,-80],[1,-80,"hold"]] } }, "notes": [ … ] }`, in seconds of the clip. `notes` are for whoever sent the message: what does not look as it was asked for.

- The file of a model stays as it is. Its bones may be turned any way and have any size; joints whose names say nothing are named in `characters: [{ "name": "ann", "parts": { "ArmR": "Bone_12" } }]`.
- Somebody begins where their clip has them, also when they acted before.
- A line needs its words: the reply may have `"words": [["hello", 0.4, 0.8], … ]`, in seconds of the scene. Without them a line needs `from` and `to`.
- In a hand comes what the model has as a part (`Phone`, `Mic`, `Book`, `Paper`, `Cup`, `Sword`, `Shovel`) or a file of the project: `things: [{ "name": "Card", "model": "m7", "size": 0.3 }]`, with `grip`, `front` and `at` as in [the guide](../../../docs/agent/models.md). For these the answer has `carried`, a new clip for each time one is in a hand: `{ name, media, start, seconds, params, acted }`, `start` in seconds of the scene. Clips with `model.carried` or `model.hit` are from the last acting and are passed over.

`answer` fails in plain words when something cannot be worked out.

For agents that work without a page the server asks it by itself, in a thread of its own: [`server/needs.js`](../../server/needs.js).

## Buildings

A building saved in Minecraft becomes a model beside the server: `buildingModel(path, { area, sun })` in [`server/buildings.js`](../../server/buildings.js) reads a `.litematic`, a `.schem` or a structure block's `.nbt`, in a thread. The looks of the blocks come from the game on this computer (the newest release its launchers have, or the `.jar` that `BLOOD_MINECRAFT` names), and nothing of it is kept or sent along. Without `area` it is the whole building. With one it is a set to act in: `front`, `inside`, `inside-2` …, open on the camera's side, the middle of its stage at 0.

Such a set brings two things along in the extras of its file. `bakedAir` and the attributes `_AROUND`, `_LAMPS` and `_KEY` are its light, worked out once ([own-light.js](own-light.js) draws it). `place.spots` are the places in it by name (`{ x, z, turned, looks }` in the units of the file), and `model.act` takes those names: `{"who":"Ann","do":"walk","to":"chest"}`. Any model may bring `place.spots` along on its top node. Put the set and the people into the scene with `modelPlacement: "file"`, so that a block is a unit for all of them.

## Text in 3D

A text clip with `text3d.enabled` is a model without a file. Its letters stand where the flat text has them ([`Texts.standing`](../sources/text.js)) in any font the page has, and the rest is as on a model: turn, camera, light, shading, shadow, parts. Each word and each letter is a part, `word_1` and `letter_1`, counted in reading order; a word whose letters join is one letter. The front has the text's `color`. Letters that come in grow, in place of fading. Outlines, glow, the box behind a text, underlines, gradients and the typing cursor belong to flat text only, and captions stay flat.

## What holds

- **A hand that holds a part** of its model (`hold.*`) has its arm worked out last, in [hold.js](hold.js): after the animation, and after every part is where it belongs.
- **A picture depends on the frame and the files**, on nothing drawn before it. Every moment sets a model back as stored, then its animations to their second, then the settings on top. Animations are never stepped. The preview and an export show the same.
- **The names and values of the settings** are those of projects so far, with the rest values of `picture/defaults.blood`.
- Flat clips at depth 0 look as on a flat canvas; a model in a space without lights looks as it does alone.
- What cannot stand in a space as it is, is drawn first and stands there as a picture: a clip with effects or masks, a compound clip, two flat clips at a cut. A model at a cut fades.
- Alone, a fitted model is a square as high as the shorter side of the frame; one placed `file` has the frame's shape.
- What stays the same is drawn once.
- **Motion blur of a model alone** (or a text in 3D) that turns, plays or is seen by a camera of its own that moves: it is drawn at up to 32 moments. Where it stays in its place they become one picture. Where it goes somewhere at the same time they become 8, and the drawer lays each at the places of its own time. One that looks the same all the while is drawn once, as without the blur.
- Nothing outside a file is fetched for it.
- A lost graphics card: the models are read and drawn anew. After three times `notes` says so.
- On a card where a canvas of WebGPU arrives empty in WebGL, the pictures of flat clips are read back. They are then there one round later; an export waits.

## Not yet

- A move taken from another character. It is sent as a pose or as keys.
- More than two wet heights in one scene: the ground and the first part of a model.
- Raw `.hdr` files as a photo: only one an earlier editor already kept as a picture.
- Motion blur of lights, and of keyframes on the effects and masks of a model.

## Checks

[`blood/check/space`](../../check/space), in Chrome on the build server, with models and pictures written by code:

- `model`: a model alone. Places, movement, light, shading, damaged files, a lost graphics card.
- `space`: whole 3D scenes. Places, what hides what, light, shadow, the lens, cuts, compound clips.
- `smooth`: a film with something new all the time plays, and nothing has to be made for the first picture of it.
- `film`, `film3d`: whole projects through the module and the drawer; a 3D film as an MP4, every frame of it looked up.
- `letters`: text in 3D. The shapes of letters, where they stand, sides, light, parts, and how they come in.
- `building`: a house of made-up blocks as a place: its lamp, and somebody in its room and before it.
- `answer`, `acted`: what `model` asks for, without a browser. Whoever acted is looked at again with the keyframes in the project.
- `server`: the same through the server, also the movement out of a real video.
- `beside`: the same scenes in the first editor and in this one, and how far they are apart.
