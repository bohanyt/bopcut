# player: from the cells of a frame to a picture

Two plain modules, no build step.

| file | holds |
|---|---|
| `player.js` | `Player`: reads a frame where `reel` wrote it (`web/frame/read.js`), joins it, and has the drawer (`web/gpu`) draw it |
| `join.js` | `Join`: the reader's frame as the frame the drawer takes |

## Use

```js
import { Reader, Room } from "../frame/read.js";
import { Player } from "./player.js";

const player = new Player(device, { width, height, sources });
const room = new Room(wasm);

const isNew = room.fill((at, cells) => wasm.frame_core(handle, scene, length, ticks, at, cells));
if (isNew) player.show(wasm.memory.buffer, room.at, context.getCurrentTexture());
```

The preview and the export are this one call. The preview gives it the texture of the page's canvas and fewer pixels (`resize`). The export gives it the texture of a canvas of its own at the frame's size and makes a `VideoFrame` of that canvas, or asks `await player.bytes(memory, at)` for RGBA. `check/player` draws each check frame all three ways and compares them byte for byte.

A frame that `Room.fill` says is not new is not read and not drawn. `player.again(target)` draws the frame read last once more: after `resize`, or when a video has a new picture for the same frame.

## Sources

The frame names its pictures; `sources` hands them over. Each function gets what the reader answers and returns a source of the drawer, or nothing while there is none: the layer is then left out for this frame and counted in `player.left`.

| function | is asked for | answers |
|---|---|---|
| `layer(layer)` | every layer but a flat compound clip: `layer.source` is `image`, `video`, `text`, `sticker`, `graphic` or `other`, with `name`, `time`, `settings`, `typed`, `letters`, `words` | `{ image, slot, version }` for a decoded frame or bitmap (`slot` the clip, `version` the time), `{ texture }` for what is on the card already, `{ pixels }`, `{ color }` |
| `picture(picture)` | each picture of a blurred background: `kind`, `name`, `time` | the same |
| `space(frame, layer)` | a frame whose layers stand in one 3D space; `layer` is the compound clip it is, or null for the frame itself | `{ texture }` of the space drawn as large as the frame |
| `lut(mediaId)` | each colour table an effect `lut` names, until it has one | the text of the `.cube` file. `player.setLut(id, text)` gives it later |

A flat compound clip needs no source: its frame is joined and drawn as a picture of its own.

## What the joining does

Names are those of [`reel/README.md`](../../reel/README.md).

| the reader's | the drawer's |
|---|---|
| `frame.background`: none, a colour, a CSS gradient, blurred pictures | `null`, the number `0xRRGGBBAA`, the text, `{ pictures, intensity }` |
| an item of kind `layer`, `adjust`, `transition` | `{ layer }`, `{ adjust }`, `{ transition: { kind, numbers, share, from, to } }` |
| `layer.width`, `height`, or none | `size`, or left out: the source's own pixels |
| `layer.look`, then `layer.motion` | `looks`: with more than one the drawer averages those after the first, in its place |
| `layer.source === "text"` | `kind: "text"`: `outline` counts its width against the canvas |
| `settings`, looked up by name | read as fields: `settings.intensity`. A value is looked up once a frame |
| `effect.seconds`, or none | `seconds`, or 0 |

Nothing new is made for a frame that has as many rows as the frames before it: each object of the reader has one of the joining, written into again. `player.stats.joined` counts them.

`z`, `turnX` and `turnY` of a look, and the settings of a layer, are for who draws a space, a text or a 3D model. The joining passes the reader's layer to `sources` and does not read them.

## What the frame does not say

Found while joining; `reel` was not changed.

- **Which blend mode a transition goes on the canvas with.** The drawer takes the one of the layer that comes.
- **Whether all settings of a mask are always there**, as the page says for effects. The drawer takes 0 for a missing place, turn, soft edge and line, and the whole layer for a missing width and height.
- **The path of a `freeform` mask** is "as the project has it": its shape is not written down. The drawer draws a closed line through `[{ x, y }, …]` or `[[x, y], …]`, each a share of the layer from its middle, or an SVG path in the same measure.
- **The font settings of a `text` mask** by name. The drawer reads `content`, `fontSize`, `fontFamily`, `fontWeight` (`bold`) and `fontStyle` (`italic`), and needs the font in the page.
- **A part of a source.** The drawer can show a part of a picture (`crop`); a layer row has no cell for it, so a source always shows whole.
- **A frame that is a space** is not drawn by this drawer. Who draws it gets the picture of each flat clip in it, with effects and masks, from `player.flat(layer, frame, scale, keep)`. Until someone draws spaces, such a frame or compound clip stays empty and is counted in `player.left.spaces`.
- **Texts, stickers, graphics and 3D models** come as pictures from `sources`; a text without `width` and `height` is shown at its picture's own pixels, so who draws it has to draw it for the size on screen.

## Without a card

`plain.js` draws a frame on a 2D canvas: pictures, colours, texts and compound clips that are placed, turned, scaled and see-through, nothing else. `isProgram(device)` says whether WebGPU is a program here, as SwiftShader. Then an export asks `Plain.can` of every frame and draws the plain ones this way, many times faster; the others go through the drawer as ever.

## Checks

In [`blood/check/player`](../../check/player):

| file | what it does |
|---|---|
| `frames.mjs` | the check frames: the sample of `check/frame/sample.mjs` as written, at half the size, and with one thing changed at a time (no motion blur, a text mask, three moments of a transition, a colour behind, a known adjustment, a flat compound clip, nothing behind) |
| `join.mjs` | without a browser: the cells of each frame, read and joined, are the frame the drawer should get; a frame joined again is the same objects |
| `plain.mjs`, `plain.js` | in Chrome: plain frames on a 2D canvas against the same from the drawer (36 dB), which frames count as plain, and how long each way takes |
| `run.mjs`, `page.js` | in Chrome: the player draws each frame from its cells, with made-up pictures as media. The picture is compared with the answer worked out in plain numbers (`check/gpu/expect.mjs`, 40 dB), a preview with an export byte for byte, and the frame shown again must make nothing new |

On software graphics (the workflow `blood-gpu`) the eleven frames come to 43–52 dB against their answers, the sample at half size to 60 dB against the whole one made half as large; a preview in the page's canvas, an export into a canvas of its own and the bytes read from the card are the same bytes in every frame; the frame shown again makes no picture and no object.

Headless Chrome with a software card loses the card's process at the first use of any canvas unless it is started with `--enable-features=Vulkan --use-angle=swiftshader` beside `--use-webgpu-adapter=swiftshader`. `run.mjs` finds that out with a probe that does not use the player (`page.html?probe`) and takes the first switches that work.

Not checked here: the same frames against the editor before this one. That needs real timelines drawn by it and by a module with `reel` in it.
