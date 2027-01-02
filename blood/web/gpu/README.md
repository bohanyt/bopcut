# gpu: the drawing half of the player

Plain modules, no build step, no packages. A `Drawer` gets a WebGPU device and a size, and draws a frame given as plain JavaScript objects: layers in order, adjustments over what is under them, transitions between two layers.

It draws what [`picture`](../../picture) can name and nothing else: the effects, masks, blend modes and transitions of [`reel/README.md`](../../reel/README.md). Reading a frame out of the module's memory is not here but in [`web/player`](../player).

| file | holds |
|---|---|
| `drawer.js` | `Drawer`: the frame, its layers, backgrounds, motion blur, compound clips |
| `stage.js` | the device side: pictures kept for reuse, pipelines, the numbers of a frame, passes |
| `wgsl.js` | the shared shader text: placing, the blend function, the blur, the distance field, masks, colour |
| `effects.js` | the effects: when each one rests and the passes it runs |
| `masks.js` | mask shapes and their numbers; text and free shapes |
| `dry.js` | a stage on which nothing is drawn: writes down what a frame lacks, for who gets it ready before it shows (`drawer.lacks`) |
| `transitions.js` | the transitions a shader mixes |
| `color.js` | colours, curves and `.cube` tables as numbers |
| `gradient.js` | CSS gradients for a background |
| `shaders.js`, `passes.js` | all shader text joined into one module, and the names of its passes |

## Use

```js
import { Drawer } from "./gpu/drawer.js";

const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
const device = await adapter.requestDevice();
const drawer = new Drawer(device, { width: 540, height: 960, onLost: () => rebuild() });

drawer.draw(frame, context.getCurrentTexture()); // to a canvas
drawer.draw(frame);                              // or keep it on the card …
const { width, height, data } = await drawer.read(); // … and read it: RGBA, 8 bits, not multiplied
```

`width` and `height` are the pixels to draw. They need not be the frame's own: a frame of 1080 × 1920 drawn at 540 × 960 is the same picture at half the size.

Other calls: `resize(width, height)`, `setLut(id, cubeText)`, `rebuild(device)`, `time(frame, rounds)`, `stats`, `faults()`, `close()`.

## The frame it takes

Every number is the one at this moment. Places and sizes are pixels **of the frame's own canvas** (`frame.width` × `frame.height`), counted from its middle, x to the right, y down. Turns are degrees, clockwise.

```js
frame = {
  width, height,          // the canvas in its own pixels
  background,             // see below
  items: [item, …],       // the lowest first
}

item = { layer }                                    // a layer
     | { adjust: effect }                           // an effect on all that is drawn so far
     | { transition: { kind, numbers, share, from: layer, to: layer } }

layer = {
  source,                 // see below
  size: [width, height],  // of the source on the canvas before its look scales it. Left out: the source's own pixels
  blend: "normal",        // a blend mode by name; one it does not know is "normal"
  kind: "text",           // optional. Only tells `outline` to count its width against the canvas
  looks: [look, …],       // at least one. More than one is motion blur: the average of looks[1…] in place of looks[0]
}

look = {
  x, y,                   // its middle from the middle of the canvas
  turn,                   // degrees
  scaleX, scaleY,         // times `size`; below 0 is mirrored
  opacity,                // 0 to 1
  effects: [effect, …],   // first to last
  masks: [mask, …],       // first to last
}

effect = { kind, settings: { name: value, … }, seconds }   // all settings of the kind; seconds since its clip began
mask   = { kind, mode: "add" | "subtract" | "intersect", settings: { name: value, … } }
```

`source` is one of

| source | is |
|---|---|
| `{ texture }` | a `GPUTexture` the caller owns, colours multiplied by their opacity: a 3D scene, a decoded frame already on the card |
| `{ image, slot, version }` | anything `copyExternalImageToTexture` takes: a `VideoFrame`, an `ImageBitmap`, a canvas, a video or image element |
| `{ pixels: { width, height, data }, slot, version }` | RGBA bytes, not multiplied |
| `{ color }` | one colour filling `size` |
| `{ frame }` | another frame: a compound clip. It is drawn in its own shape, as large as the longer way `size` shows it on the target, and stretched to `size` when it is placed |

A source with `blur: [source, …]` looks another way in the course of the motion blur of its layer, as a 3D model that turns does: the looks from the second on show these in turn, each for an equal share of them.

A source can also have `crop: [left, top, width, height]` as shares of the source, and `straight: true` for a texture whose colours are not multiplied.

An `image` or `pixels` source is sent to the card when it is new and kept there. `slot` is any value that names the place it is kept in: a clip's id, so that each new frame of a video writes over the last one in the same texture. Without `slot` the object itself is the name. It is sent again when the object under a slot is another one, or `version` differs.

A colour is `[red, green, blue, opacity]` from 0 to 1, `"#rgb"`, `"#rrggbb"`, `"#rrggbbaa"`, or the number `0xRRGGBBAA`: not multiplied.

`background` is `null` (see-through), a colour, the text of a CSS gradient, or `{ pictures: [source, …], intensity }`: each picture fills the canvas whole, cut at its edges, and all of it is blurred as the effect `blur` with that `intensity` does.

`transition.share` is how far it is, 0 to 1. `transition.numbers` is the list `picture` hands out for its kind. `transition.to.blend` is the blend mode the mixed picture goes on the canvas with.

Kinds, modes and settings carry the names of `reel/README.md`. A kind the drawer does not know draws the picture as it was; a transition it does not know fades.

### Joining it to the frame reader

[`web/player`](../player) does it: `join.js` turns what `web/frame/read.js` answers into the object above, with settings read as fields and sources handed over by the caller, and `player.js` reads, joins and draws. It keeps one object for each of the reader's and writes into it again, so the joining makes nothing new for a frame of the same shape either.

A frame with "is space" is not drawn here. Who draws the space hands its picture over as a `{ texture }` source.

## Colour and opacity

One space throughout: **sRGB values as the project writes them**, blended, faded, blurred and mixed as they are, without a step to linear light. That is what `reel/README.md` states for a frame.

Inside the drawer every colour is **multiplied by its opacity**. A source that is not (`pixels`, `straight: true`, a colour) is multiplied on its way in. Effects that change a colour divide it by the opacity first and multiply it again after. `read()` divides at the end.

Pictures between passes hold 8 bits a part (`rgba8unorm`); distance fields and colour tables hold 16-bit floats.

## How a layer is drawn

The order is the one `reel/README.md` gives: the source, its effects from first to last, its masks from first to last, then place, opacity and blend mode.

- A layer without effects and masks is one pass straight onto the canvas.
- With them, the layer is first brought to a picture **as large as it is on the target**, not turned. Effects and masks work there, and that picture is placed. So a blur is as wide on the canvas as its setting says whatever the source's own pixels are, and an effect turns with its layer.
- **Some effects go by the frame, not by the layer**: `vignette`, `mirror`, `zoom`, `pixelate` and `old-film` measure their places on the canvas, and `blur`, `glow` and `rgb-split` spread past the layer's own edge. Where the layer is not exactly the canvas, the first of them gets a picture as large as the canvas with the layer in its place on it, and all that follows works there, masks too. What lies outside the canvas is not in it. Effects before it work on the layer as above. `erase`, `cutout` and `steady` go by the picture of the file, and the frame is only looked at after the last of them (the reader puts them first).
- `flat` hands out a layer without its place: there the frame is one of the canvas's shape around the layer, in its middle, large enough to hold it.
- "px" in a setting is a pixel of a layer whose shorter side is 1,080, or of such a canvas for a text. So a setting covers the same share of the picture at every size, and a layer made smaller looks the same, only smaller. Masks, and the softening of a key, count in pixels of a canvas whose short side is 1,080.
- A blend mode other than `normal` reads what is under the layer from a copy of the canvas.
- Edges of a placed layer are worked out from the distance to the edge, not from samples: a turned layer has smooth edges at any size.
- A source drawn smaller than it is, is read at one point for each of its pixels under a pixel of the target (up to 4 × 4), each between its pixels: the mean of what the pixel covers. It does not flicker when small, and a preview is the whole frame made smaller there too. Definition (area mean).

## Results do not depend on the size

Everything a setting measures is a share of the picture: places and sizes scale with `target / frame`, "px" with the short side. Noise (`grain`, the dust of `old-film`) is counted in "px" too, so its pattern is the same at every size; grains smaller than a pixel of a small preview average out there.

The checks draw every case at full and at half size and compare the half-size picture with the full one scaled down.

## No steady cost

- **Pipelines** are made on first use, one for each pass and target format, and kept.
- **Pictures** between passes come from a store keyed by size and format, and go back to it after the frame. The frame drawn last is kept until the next one is done, so that it can be read: the second frame of a shape makes one picture more, every frame after it none.
- **Numbers** of all passes of a frame go into one buffer of 256 slots, written once a frame. Bind groups are kept by the pictures they name.
- **Sources** are sent to the card only when new or changed.
- **Curve strips and colour tables** are made once for their settings.
- **Effects at rest cost no pass**: each kind says when its settings change nothing (`blur` with intensity 0, `color-adjust` with all at 0, curves that are straight lines, a `lut` with no table or strength 0, `zoom` at 100 % …). A layer whose effects all rest and that has no mask is the one pass of a plain layer.
- Every 256 frames the store lets go of pictures that 600 frames did not ask for.
- **Decoded video frames** are refused by some cards, software ones among them. The first are watched: once one is refused, all go over a 2D canvas, and `onAgain` is called to have the frame drawn again. An export waits for `await drawer.sure()` instead, which is true when it has to draw again.
- **A lost device** is reported through `onLost` (and `drawer.lost`); `draw` answers `false` from then on. `rebuild(device)` goes on with a new device: pipelines, pictures and sources are made again as frames ask for them. Colour tables given with `setLut` are kept as numbers and need not be given again.

`drawer.stats` says how many passes the last frame took, how many pictures it had to make (0 when nothing changed), and what the drawer holds. `drawer.time(frame)` measures the card's own time with timestamp queries where the device has them.

## Where each formula comes from

Three kinds of source. **Standard**: a published definition, named. **Definition**: the plain meaning of the setting, written down here. **Measured**: read off pictures that the editor before this one drew of made-up test pictures (`blood/check/gpu/references.mjs` makes them); no code of that editor was read. A measured number is given with the pictures it fits.

| What | Formula | Source |
| --- | --- | --- |
| Colours | sRGB values as they are, multiplied by opacity; no step through linear light | Definition; the old pictures agree (plain layers 43–99 dB) |
| Opacity, layers | "source over" on multiplied colours | Standard: Porter and Duff; W3C *Compositing and Blending Level 1* |
| Blend modes | the sixteen separable and non-separable modes; `plus-lighter` is min(1, under + over), mixed in by the opacity as the others are | Standard: W3C *Compositing and Blending Level 1*. `plus-lighter`: the look of the editor before this one |
| Luma, colour differences | Rec. 709 weights 0.2126, 0.7152, 0.0722 | Standard: ITU-R BT.709 |
| Background gradient | the gradient line through the middle | Standard: W3C *CSS Images Level 3* |
| Motion blur | the mean of the layer at each of its moments | Definition |
| `blur` | a bell curve, separable; sigma = 0.2 px of the canvas × intensity × √(layer area / canvas area); a text's is not made smaller | Bell curve: definition. 0.2 and the shrinking with the layer: measured |
| `color-adjust` | colour × 2^brightness × (1 + 0.2 t, 1 − 0.2 tint, 1 − 0.2 t); then (c − 0.5)(1 + contrast) + 0.5; then away from its luma by (1 + saturation) | Measured (65 dB with all five set) |
| `curves` | each colour through its curve, then the curve of all three; a curve is a cubic piece between two points whose slope at a point is the harmonic mean of the straight slopes beside it (level where they differ in sign), at an end the slope of the parabola through three points | Standard: Fritsch and Butland, *A method for constructing local monotone piecewise cubic interpolants* (1984). That the old editor uses this one was measured (58–69 dB; with the plain mean of the two slopes a curve with a nearly level stretch was 35 dB off) |
| `lut` | `.cube` table, the colour between its eight nearest points | Standard: the `.cube` format; mixing by strength: definition |
| `black-white` | luma with contrast, mixed in by intensity | Measured (63–70 dB) |
| `sharpen` | c + intensity/50 × (c − blurred c), sigma = radius px | Unsharp masking: definition. The factor 1/50: measured |
| `glow` | what is above the threshold, c × (luma − t)/(1 − t), blurred with sigma = radius px, times intensity/50, laid on as `screen` | Measured |
| `vignette` | × (1 − intensity × smoothstep(a, a + 0.45, distance from the middle in shares of the canvas)), a = 0.5 − 0.45 size | Measured (60 dB) |
| `zoom` | the part around the point, read between pixels; reaches its size along smoothstep in `ease` seconds | Definition; smoothstep: measured |
| `pixelate` | blocks of size px from the middle, each the mean of what it covers | Measured: block size, a block edge through the middle, the mean (59–66 dB; see below for large blocks) |
| `erase` | a box is taken out: `around` is the mean of the second pixel off the box in its row and its column, each by 1 / its distance; `blur` a bell curve of a quarter of the shorter side over the box alone; `pixelate` the means of squares of that size from its middle; `behind` the same place in a second picture, `source` beside the settings, laid over the file's whole picture, and `around` while there is none. `x`, `y`, `width`, `height` are shares of the file's whole picture; what lies outside of it counts for nothing; the edge is hard and the opacity stays | Definition |
| `cutout` | the opacity times the luma of a second picture, `source` beside the settings, laid over the file's whole picture: white stays, black goes | Definition |
| `steady` | the picture is turned by `turn` degrees clockwise and made `scale` times as large, both about the middle of the file's whole picture, then moved by `x` and `y`, shares of its width and height. Where it does not reach, nothing is. Between the pixels of the file it is read by the Catmull-Rom curve, so it is as sharp in one frame as in the next. Standing first it is read straight from the file, also what the crop leaves out | Definition |
| `mirror` | the kept side reflected at the line; past the edge the picture goes on as its mirror image | Definition; the mirrored edge: measured (the answer equals the old picture) |
| `rgb-split` | red read `distance` px against the angle, blue with it; past the edge the last pixel | Measured (the answer equals the old picture) |
| `green-screen` | see "The key" below | Measured |
| `outline` | a line `width` px of the layer's short side at 1,080 around where the layer is a quarter opaque, under the layer; `softness` is the share of the width that fades, along smoothstep | Width, the quarter, the fade: measured. Distance: exact Euclidean (definition) |
| `grain` | smooth noise from whole-number hashing between −1 and 1, a new pattern 24 times a second, × intensity / 4 × (1 − 0.7 (2 luma − 1)²): most between black and white | The strength and size of the editor before this one; the noise is our own |
| `old-film`, its wear | 18 pictures a second: each up to 1 px aside and 2.5 down, a flicker of 8%, grains of 1.5 px; up to three scratches about a px wide, each there three times out of four, for 7 pictures, dark or light, coming and going along its way; in 9 of 100 squares of 150 px a speck of 1.5 to 6.5 px, all by `wear` | The look of the editor before this one; the noise is our own |
| `old-film`, its colours | 85% of the way to (0.95, 0.83, 0.64) × luma + (0.07, 0.055, 0.035), then × (1 − 0.35 × smoothstep(0.6, 1.5, distance from the middle of the canvas, 1 at the middle of each side)), both by intensity | The look of the editor before this one |
| What goes by the frame, and "px" of a layer | see "How a layer is drawn" | The behaviour of the editor before this one: saved projects look as they did |
| Masks | shapes by their exact distance; a soft edge feather pixels of the frame wide, whatever its size, half on each side, along smoothstep (a split: a straight ramp); a line width of them, with pointed corners | Distances: definition (geometry); an ellipse's by the multiplier of its nearest point, halved and finished with Newton's steps. Pointed corners of a line (a miter join: the star's line ends 40 px past a point that is 14.5° wide): measured. One pixel for each (measured on frames 540, 720, 1,080 and 1,920 pixels wide), the star's dent 0.45, the heart's outline (20 points), `scale` ignored for shapes that have width and height: measured. `cinematic-bars` are a box as wide as the layer whose end is an edge only where it lies inside the layer: measured (turned bars end at the layer's width with the same soft edge; bars straight across stay whole up to the layer's sides however soft they are) |
| Transition `fade` | a mix by the share | Definition |
| `wipe`, `circle` | an edge at share × (1 + feather), smoothstep over the feather; the circle reaches the corners | Measured (56–99 dB) |
| `cross-zoom` | a smear towards (0.25 + 0.5 share, 0.5), length number × sin²(π share) of the way there, weighted 4(t − t²) along it; the mix follows 2^(20 s − 10)/2 up to the middle and its mirror image after | Measured (46–60 dB; 36 dB at full strength half-way, where the old one shows its few taps as stripes) |
| `pixelize` | blocks of number × 0.2 × short side × d, d = the share's distance from the nearer end rounded up to fiftieths; each block shows the colour at its middle; a plain mix by the share | Measured (59–63 dB) |
| `ripple` | the picture that goes is read at p × (1 + (sin(share × (69.4 r − 50)) + 0.5) × number / 7.5) from the middle, r in short sides, mirrored past the edges; the one that comes fades in by smoothstep(0.2, 1, share), still | Measured (37–50 dB) |
| `warp` | the wipe's edge t; the picture that goes is drawn t times its size around the middle, the one that comes (1 − t) times | Measured (62–72 dB) |
| `cube` | a box with a square base in true perspective, the eye 0.8 / 0.7 of the longer side before its front, turned by 90° × smoothstep(share), drawn 1 / (1 + 0.3 sin(π share)) times its size; each side × (0.5 + 0.5 cos of its angle to the eye); a floor shows the box from 0.03 heights below it at 0.4 × (1 − how far down)² | Perspective: definition (geometry). Eye, size, shade, floor: the numbers of the editor before this one |
| `burn` | four sizes of smooth noise from a quarter of the short side on, each half as strong; where it is under 1.05 share − 0.05 the picture is gone, with an edge of 0.05 that glows 5 k (1 − k) times the colour | The look of the editor before this one; the noise is our own |
| `glitch` | the whole picture jumps by up to 0.15 (1 − share) of itself, red 0.2, green 0.3 and blue 0.5 of the way, to one of 64 places across (1,200 steps) and down (3,500 steps); a plain mix by the share | The look of the editor before this one |
| `film-burn` | thirteen broad waves of light and as many bright spots that wander, warm, × sin(π share); under them the pictures out of focus by 0.03, changing fast in the middle | The look of the editor before this one; the numbers by chance are our own |

### The key

`green-screen` was measured on a chart of 729 colours with two screen colours, and on shapes before a screen at three settings. All of it is read off pictures; the numbers are fitted.

**How far a colour is from the screen.** In the plane of the two Rec. 709 colour differences, turned and scaled so that the screen's own colour lies at 1 on the first axis, a colour at (x, z) with luma Y is

    far = (1 − x) + |z| / 2 + |k| (Y − Y of the screen)

from the screen (|k| is the length of the screen's colour in that plane).

**What stays.** A colour begins to stay at `begin = 0.0254 + similarity / 119.6` and stays whole `softness / 105.3` of the way from there to 1.045: `stays = (far − begin) / (softness × (1.045 − begin) / 105.3)`, cut off at 0 and 1. Fitted over five mask pictures at once (root mean square error 0.004 to 0.025 of patch middles).

**Hard colour edges.** `far` is taken from a softened picture: each pixel with its eight neighbours, weights 1 2 1 across and down. So a thin line of another colour does not punch a hole, and a hard edge next to the screen keeps its outermost pixel at tight settings. Measured at 540 × 960 as one pixel; here it is one pixel where the short side has 540 and grows with the frame, so that a preview shows what the export will. The colour that stays is the pixel's own, not the softened one.

**The colour that stays.** A pixel is taken as a mix of its own colour and the screen's. With `spill` at 0 the screen's share is what does not stay: `colour − (1 − stays) × screen`, cut off at 0 and at `stays` (the result is multiplied by its opacity). With `spill` at 100 the share is how much the colour itself leans to the screen's:

    leans = (x + 0.4 × clamp(−z, 0, 0.275)) × clamp((x − |z| / 4.8) / 0.12, 0, 1)

that is: all it has along the screen's colour, a little more on one side of it, and nothing outside a wedge of hues around the screen's. In between, the share is mixed by `spill`. What is left is brightened as if it were the whole pixel, but never from less than the smaller of `stays` and 0.55 of it:

    out = stays × (colour − share × screen) / max(1 − share, min(stays, 0.55))

The five numbers were fitted on 649 flat colours of the chart, whole and partly kept: 0.7 levels of 255 off (root mean square).

Against the old pictures the shapes before a screen come to 51–58 dB (their masks 45–54 dB), the charts to 35–38 dB: the law of `far` is not exact for every hue. Not measured: other screen colours than one green and one blue, and whether the softening counts in pixels of the frame or of the source.

## Where it differs from the editor before it, and which side is right

| What | The old one | This one | Right |
| --- | --- | --- | --- |
| `blur` on a layer that does not fill the canvas | sigma across = 0.2 × intensity × layer width / canvas **height**, down = layer height / canvas **width**: wider one way than the other on any canvas that is not square | round, the mean of both | This one: a blur has no direction |
| `color-dodge` where under is 0 and over is 1 | 1 | 0 | This one, by the standard |
| The edge of a layer that ends inside a pixel | all or nothing, by the pixel's middle | the share of the pixel it covers | This one: a layer that moves slowly would jump from pixel to pixel |
| Hard mask edges | four samples a pixel | exact share of the pixel | This one |
| A line along a mask's ellipse | up to 2 px off the line's width away from the axes | the exact distance | This one |
| Soft mask edge | jumps a little where it meets the shape's hard edge | continuous | This one |
| A soft mask edge on the layer's own border or past it | no fade at all: the layer stays whole up to its border, and fades in full as soon as the edge lies a pixel inside | the part of the fade that falls inside the layer | This one: a mask that slides over the border does not jump. `mask-two-add` and `mask-rectangle-inverted` differ from the old pictures only there (35 and 41 dB); where two masks overlap they agree |
| `blur` and what follows it (`mask-after-blur`) | see the first row | | This one |
| A layer drawn smaller than its picture | nearer to one point a pixel (`blur-card-turned`, a picture at a quarter of its size: 48 dB with one point, 45 dB with the mean) | the mean of what the pixel covers | This one: one point flickers on fine patterns, and a preview would be sharper than the frame it stands for |
| `pixelate` with large blocks | not quite the mean (26 dB at 50-pixel blocks over fine stripes) | the mean | This one: only the mean is the same at every preview size |
| `outline` | counts from the middle of the last pixel inside: about a pixel wider at 540 × 960, hard steps | counts from the edge itself, smooth | This one; the difference shrinks with larger previews |
| Turning-box and smear transitions | hard edges, 40-odd taps | four points a pixel, taps that begin at a different place in each pixel | This one |

## Limits

- At most 15 masks a layer; three of them may be drawn shapes (text, freeform).
- The numbers of a `cube`, `glitch` or `film-burn` transition are none; `burn` takes a colour.
- `pixelize` (the transition) reads one point a block, as the old one does. On fine detail that is not the same at every preview size; the effect `pixelate` is.
- `zoom` enlarges the layer as large as it is on the target: a half-size preview has half the detail to enlarge.
- A layer with effects or masks goes through a picture of whole pixels. When its edges do not lie on whole pixels of the target, placing that picture reads between its pixels and softens it by up to half a pixel. A preview can have such edges where the whole frame has not (a layer an odd number of pixels high, `blur-card`: 42 dB at half size on its one-pixel lines).
- `cinematic-bars` were measured straight and turned by 10 and 25 degrees. Turned by less than a degree with a wide soft edge, the end's soft edge comes in along part of the layer's side at once; what the old editor does there was not measured.
- A text mask takes its letters from the browser's canvas: the font has to be there, or the browser's own sans-serif stands in. One step of `fontSize` is a ninetieth of the layer's height (measured on one text: the old letters are 160 px high at size 15 on 960 px).
- A freeform mask was not compared: in the old picture of that case the layer is not there at all, so its import did not take the path. Here the path is a closed line through points, each a share of the layer from its middle.

## Checks

They are in [`blood/check/gpu`](../../check/gpu); the head of each file says how it is run.

| File | What it does |
| --- | --- |
| `cases.mjs` | the list of cases: every effect, transition, blend mode and mask, most at three strengths |
| `expect.mjs` | the answer of a case worked out in plain JavaScript numbers, from the same formulas written a second time |
| `run.mjs`, `page.js` | draws every case with the drawer in Chrome, at full and at half size; measures the time on the card's own clock, the steady cost, effects at rest and a lost device |
| `references.mjs` | has the editor before this one draw every case. The pictures stay outside the repository |
| `compare.mjs` | the drawer against the answers, against the old pictures and against itself at half size; `--answers` sets the answers against the old pictures without a graphics card |

`compare.mjs` fails when a case is under the limit of its group (`LIMITS` in `cases.mjs`), in dB of PSNR:

| Group | Drawer against the answer | Half size against the whole scaled down |
| --- | --- | --- |
| Places and turns | 50 | 45 |
| Blend modes | 55 | 48 |
| Effects | 45 | 34 |
| Adjustment clips | 45 | 42 |
| Masks | 45 | 45 |
| Transitions | 45 | 34 |
| Sources of a layer's own (crop, motion blur, backgrounds) | 45 | 38 |

A few cases have a lower limit of their own, each with its reason next to it (`OWN_LIMITS`): noise, and looks that read single points of fine detail. The goal of the task, 40 dB and 35 dB at soft edges, is under every limit of the first column.
