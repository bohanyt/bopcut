# The frame as numbers

`reel` writes a frame, or the sounds of a stretch of time, into one flat list of numbers. JavaScript reads it where it lies in the memory of the module, with `web/frame/read.js`. This page is the layout, format 2. A change of it changes three things together: this page, the writer (`FORMAT` in `reel.blood`) and the reader (`FORMAT` in `read.js`).

Who draws or plays needs nothing else of the project. Where a frame comes from is in `picture/frame.blood`.

## Cells

The buffer is a list of cells of 8 bytes, each a 64-bit float, low byte first. The buffer starts at a multiple of 8.

- **Number:** the cell itself.
- **No value:** NaN. Written "or none" below.
- **Yes or no:** 1 or 0.
- **Time:** ticks, whole numbers. A second is 120,000. Only cells named "seconds" hold seconds.
- **Text:** the row of the table `texts`. Each text is there once.
- **List:** two cells, the first row in another table and how many rows follow. Only the count says whether a list is empty.
- **Colour:** the number `0xRRGGBBAA`.

## Head

| cell | holds |
|---|---|
| 0 | `0x5245454C`, to know the buffer by |
| 1 | the format, 2 |
| 2 | 1 for a frame, 2 for sounds |
| 3 | the size of the buffer in cells |
| 4 | the number of this buffer: one more than the last different one |
| 5 | the number of its texts: as long as it stays, so do all rows of `texts`, and a reader keeps what it decoded |
| 6 + 2t | the first cell of table t |
| 7 + 2t | the number of its rows |
| 36 | the first cell of the bytes of the texts, UTF-8 without an end mark, filled up with zeros |
| 37 | how many bytes they are |

The tables follow in the order of their numbers, then the bytes. Row r of table t begins at `cells[6 + 2t] + r × width`.

| t | table | width | | t | table | width |
|---|---|---|---|---|---|---|
| 0 | frames | 10 | | 8 | words | 5 |
| 1 | items | 7 | | 9 | pictures | 3 |
| 2 | layers | 22 | | 10 | sounds | 14 |
| 3 | looks | 16 | | 11 | buses | 5 |
| 4 | effects | 4 | | 12 | names | 1 |
| 5 | masks | 4 | | 13 | points | 3 |
| 6 | settings | 3 | | 14 | texts | 2 |
| 7 | numbers | 1 | | | | |

A row of `texts` is the first byte, counted from the first byte of all texts, and the number of bytes.

## Colours and order

- **Space:** all colours are sRGB values as they are written in the project, 0 to 255 a part. Layers are blended, faded, blurred and mixed on those values, without a step to linear light. This is how projects look so far.
- **Opacity:** colours here are **straight**: red, green and blue are not multiplied by the opacity. Effects and blending work on **premultiplied** colour, so multiply when a colour goes to a shader. `rgbaOf(color, out, true)` does it.
- **Places:** pixels of the frame's own canvas, x to the right and y **down**. A place counts from the middle of the canvas. Turns are degrees; one above 0 is clockwise.
- **Order on the way to the canvas:** the source, its effects from first to last, its masks from first to last, then place, opacity and blend mode.

## frames

Row 0 is the frame. The others are those of compound clips.

| cell | name | holds |
|---|---|---|
| 0, 1 | width, height | the canvas in pixels, above 0 |
| 2 | is space | the layers stand in one 3D space, see "Space" |
| 3 | background | 0 none: see-through; 1 a colour; 2 a CSS gradient; 3 pictures, blurred |
| 4 | | the colour (1), or the text of the gradient (2) |
| 5 | intensity | of the blur (3), as the setting of the effect `blur`, 0 to 100 |
| 6, 7 | pictures | (3): each fills the canvas whole, cut at the edges, and is blurred; the lowest first |
| 8, 9 | items | what is drawn, the lowest first |

`pictures`: 0 is the kind of source (0 image, 1 video), 1 the media, 2 the time in the media, or none for an image.

## items

| cell | 0: a layer | 1: an adjustment | 2: a transition |
|---|---|---|---|
| 0 | 0 | 1 | 2 |
| 1 | none | its clip, a text | its kind, a text |
| 2 | row in `layers` | row in `effects` | the layer that goes, row in `layers` |
| 3 | 0 | 0 | the layer that comes, row in `layers` |
| 4 | 0 | 0 | how far it is, 0 on its first frame to 1 on its last |
| 5, 6 | 0 | 0 | list in `numbers`: what the shader reads |

An adjustment puts its effect on all that is drawn so far in this frame, over the whole canvas.

A transition draws both layers to pictures as large as the canvas, each with its own look, and lets the shader make one of them.

| kind | numbers |
|---|---|
| `wipe`, `warp` | the way the edge goes as x and y (-1, 0 or 1), softness 0 to 1 |
| `circle` | 1 opens and 0 closes, softness 0 to 1 |
| `cross-zoom`, `ripple` | strength 0 to 1 |
| `pixelize` | size of the blocks 0.01 to 1 |
| `burn` | red, green, blue of the edge, 0 to 1 |
| `glitch`, `film-burn`, `cube` | none |

## layers

| cell | name | holds |
|---|---|---|
| 0 | clip | its id |
| 1 | source | 0 image, 1 video, 2 text, 3 sticker, 4 graphic, 5 scene (a compound clip), 6 other |
| 2 | name | the media (0, 1), the sticker, the kind of graphic, the scene, the type of the clip (6); none for a text |
| 3 | time | of a video: the time in its media; else none |
| 4 | frame | of a scene: its row in `frames`; else none |
| 5, 6 | width, height | of the source on the canvas before its look scales it, in pixels: as large as fits. An image with a box is as large as the box. None when only the one who draws it knows, as for a text |
| 7 | blend | the blend mode, a text, `normal` as a rule |
| 8, 9 | looks | list in `looks`, at least one row: the first is the look now. With motion blur the others follow: draw the layer once for each of them and take the average, **in place of** the first |
| 10, 11 | settings | of a text, graphic or 3D model; of an image only its box, see "Boxes" |
| 12, 13 | seconds, duration | of what moves by itself, such as sparkles or a 3D model: seconds since its clip began, for a file with the trim of the clip added, and how many the clip lasts; else none |
| 14 | typed | how much of a text is typed, 0 to 1: a share of its letters and spaces in reading order. 1 is all of it. The settings `typewriter` and the preset are both in it. Below 1, and with the setting `typewriterCaret`, a caret stands after the last letter |
| 15 | letters | how letters come one by one, a text: `letters`, `words`, `scramble` or `write-on`; else none |
| 16 | motion | `pop` or `blur` in place of rising; else none |
| 17 | share | how much of the text is there, 0 to 1. When the letters leave it goes from 1 to 0 |
| 18 | step | goes up 20 times a second: scrambled letters change with it |
| 19 | leaves | the letters go instead of coming |
| 20, 21 | words | of a caption, in reading order |

A row of `words`:

| cell | holds |
|---|---|
| 0 | the word, a text |
| 1 | it is a key word: `caption.highlightColor` and `caption.highlightScale`; with `caption.highlightStays` it keeps that color while it is spoken |
| 2 | it is spoken now, and this caption marks that: `caption.activeColor` and `caption.activeScale` |
| 3 | how far it has come in, 0 to 1; 1 when the caption shows all words at once |
| 4 | the words come one by one and this one is spoken outside the clip, so it never comes. It keeps its room in the line, but `typed` and `letters` count without it |

**Boxes.** An image can stand in a box of another shape than its own. Then `width` and `height` are those of the box, and its settings are `box.shape` (the width of the box divided by its height) and `box.fit`. The image keeps its own shape and stands in the middle of the box: with `contain` as large as fits, with nothing around it; with `cover` so large that it fills the box, cut off at its edges. Effects and masks work on the whole box. An image without a box has neither setting.

## looks

| cell | name | holds |
|---|---|---|
| 0, 1, 2 | x, y, z | the place of its middle from the middle of the canvas, in pixels. z counts only in a space, towards the viewer |
| 3 | turn | around z, in the canvas; degrees |
| 4, 5 | turn x, turn y | around the other two, only in a space or for a 3D model; degrees |
| 6, 7 | scale x, scale y | times the size of the source. Below 0 is mirrored |
| 8 | opacity | 0 to 1 |
| 9, 10 | effects | list in `effects`, first to last |
| 11, 12 | masks | list in `masks`, first to last |
| 13, 14 | settings | list in `settings`. Only among the moments of a motion blur, for a model, a text in 3D or the camera of a space: what holds at that moment **in place of** the settings of its layer. Else empty |
| 15 | seconds | the same for the clock of a model, or none |

On a flat canvas a layer of size w × h is a quad: its middle is (canvas width / 2 + x, canvas height / 2 + y), its size w·|scale x| × h·|scale y|, turned by `turn` around its middle, and mirrored in its own frame where the scale is below 0.

## effects

| cell | holds |
|---|---|
| 0 | the kind, a text |
| 1, 2 | list in `settings` |
| 3 | seconds since its clip began, for `grain`, `old-film` and `zoom`; else none |

All settings of a kind are always there. A kind that is not in this list comes as the project has it: draw the picture as it was.

"px" is a pixel when the short side of the canvas is 1,080: multiply by short side / 1,080.

| kind | settings |
|---|---|
| `blur` | `intensity` 0 to 100 |
| `color-adjust` | `brightness` (100 is one stop), `contrast`, `saturation`, `temperature`, `tint`, each -100 to 100, 0 changes nothing |
| `curves` | `master`, `red`, `green`, `blue`: texts of points `from/to` from 0 to 1, as `0/0 1/1` |
| `lut` | `mediaId` a text (empty is none), `strength` 0 to 100 |
| `sharpen` | `intensity` 0 to 100, `radius` 0.5 to 5 px |
| `grain` | `intensity` 0 to 100, `size` 0.5 to 10, `colored`; new 24 times a second |
| `glow` | `intensity` 0 to 100, `radius` 1 to 100 px, `threshold` 0 to 100 |
| `zoom` | `amount` 100 to 400 %, reached after `ease` seconds (0 to 60); `centerX`, `centerY` 0 to 100 % of the picture |
| `vignette` | `intensity`, `size` 0 to 100 |
| `black-white` | `intensity` 0 to 100, `contrast` -100 to 100 |
| `old-film` | `intensity`, `wear` 0 to 100; new 18 times a second |
| `rgb-split` | `distance` 0 to 200 px, `angle` in degrees: 0 right, 90 down |
| `pixelate` | `size` 1 to 400 px |
| `mirror` | `side`: `left`, `right`, `top`, `bottom`, `quarter`; `position` 0 to 100 % |
| `green-screen` | `color`, `similarity`, `softness`, `spill` 0 to 100, `showMask` |
| `outline` | `width` 0 to 60 px **of the layer's own short side** (of the canvas for a text), `color`, `softness` 0 to 100 |

## masks

| cell | holds |
|---|---|
| 0 | the kind: `split`, `cinematic-bars`, `rectangle`, `ellipse`, `heart`, `diamond`, `star`, `text`, `freeform` |
| 1 | 0 adds to what the masks before it leave, 1 takes away, 2 keeps what both have. When the first takes away, it does so from the whole layer |
| 2, 3 | list in `settings` |

A mask lives in the frame of its layer, so it moves, turns, mirrors and scales with it.

- `centerX`, `centerY`: from the middle of the layer, as shares of its width and height.
- `width`, `height`: shares of the layer's width and height.
- `rotation`: degrees. `scale`: times its size.
- `feather`: 0 to 1,000, how soft the edge is. `strokeWidth` 0 to 100, `strokeColor`, `strokeAlign` (`inside`, `center`, `outside`): a line along it.
- `inverted`: it keeps the outside.
- `text` has `content` and the font settings of a text; `freeform` has its `path`, as the project has it.

## settings

| cell | holds |
|---|---|
| 0 | the name, a text |
| 1 | the type: 0 number, 1 text, 2 yes or no, 3 JSON, 4 colour |
| 2 | the value: the number, the row of the text, 1 or 0, the row of the JSON text, or the colour |

Every value is the one at this moment: keyframes, rules and limits are already in it. The names, defaults and ranges of texts, graphics and models are in `picture/defaults.blood`.

A text setting that is one CSS colour comes as a colour. `content`, what a person wrote, never does. A gradient stays a text.

## Space

In a frame with "is space" the layers stand in one 3D space. A place counts from the middle of the canvas in its pixels: x right, y down, z towards the viewer. A flat layer at z 0 is where, and as large as, it would be on a flat canvas. What is in front is settled for each pixel; flat layers in one plane stay in the order of the items.

Turns are around z first, then x, then y. `turn x` above 0 tips the top back, `turn y` above 0 turns the right side back.

Every layer can have these settings: `transform.faceCamera` (it lies flat to the camera; not for a 3D model), `transform.castShadow` (missing: yes for a 3D model and a text in 3D, no for the rest) and `transform.receiveShadow` (missing: yes). A mask on a 3D model is as large as the canvas.

Three graphics draw nothing themselves. In a frame that isn't a space they don't come.

**`camera3d`**, the highest one counts. It looks **at** the place of its look.

| setting | holds |
|---|---|
| `cameraOrbit` | degrees around that point, above 0 to the right: 90 looks from the right side |
| `cameraElevation` | degrees above it, -89 to 89 |
| `cameraRoll` | degrees; the `turn` of its look comes on top |
| `cameraDistance` | 0.1 to 200. One unit is as many pixels as makes 3.5 see the whole canvas at z 0 with the usual `cameraFov` |
| `cameraFov` | degrees from the top of the picture to its bottom, 5 to 150, as a rule 45 |
| `cameraBlur`, `cameraGlow`, `cameraCorners` | 0 to 100: blur away from the point it looks at, glow of bright things, dark corners where things meet |
| `cameraTone`, `cameraExposure` | `none`, `natural` or `film`; -5 to 5 stops |
| `held.turn`, `held.up`, `held.roll`, `held.near` | only for a camera in somebody's hands: degrees it is turned where it stands, to its right, up and clockwise, and how much nearer it comes along the way it looks (things are `exp` of it larger) |

Without a camera: orbit, elevation, roll 0, distance 3.5, 45 degrees, at the middle of the canvas.

**`light3d`**, at the place of its look. Its strength is `lightIntensity` times the opacity of its look. At most 16 count and 3 of them cast shadows, the highest ones.

| setting | holds |
|---|---|
| `lightKind` | `directional`, `point`, `spot`, `ambient` (everywhere alike), `surroundings` (from all around; the highest one counts) |
| `lightColor`, `lightIntensity` | 0 to 100. A point or spot light is as strong as a directional one at a canvas height from it, and four times as strong at half of that |
| `lightTargetX`, `Y`, `Z` | what a directional or spot light shines at, as a place |
| `lightAngle`, `lightEdge` | the cone of a spot light from side to side, 1 to 160 degrees; how much of it is a soft edge, 0 to 1 |
| `lightShadow`, `shadowOpacity`, `shadowSoftness` | whether it casts shadows; 0 to 1; the width of their edge in pixels |
| `lightGround`, `lightRoom` | of `surroundings`: the colour from below; `sky`, `studio` or `photo` |
| `mediaId`, `lightTurn`, `lightShown` | of `photo`: a picture once around a real place, twice as wide as high; the degrees it is turned about the scene, as a model is; whether it is seen behind the scene. At a strength of 1 it lights as it was taken. Until its picture is there it is `sky` |

**`ground3d`**, the highest one counts: flat, at the y of its look. `groundShow` is `shadow` (only the shadows on it, in `groundShadowColor`) or `color` (a surface in `groundColor`), `groundSize` is the pixels from its middle to its edge. A `color` one is wet by `groundWet`, 0 to 1 (a mirror), of which `groundPuddles`, 0 to 1, gathers in puddles about `groundPuddleSize` pixels across; `mediaId` is a picture over all of it, wet where it is white.

A light weaker than 1 casts a weaker shadow: `shadowOpacity` times its strength. Without an `ambient` or `surroundings` light there is an ambient one of 0.5 in white. Without a `directional`, `point` or `spot` light there is a white directional one of 2 from (3, -4, 5) towards the middle; with a ground it casts a shadow of 0.5 with an edge of 10.

A **3D model** is an `image` whose media is a model. Its settings say how it stands, moves and is shaded, and `seconds` is the clock of the animation in its file. `toonSteps` is rounded to a whole number. `part.<name>.wet` and `part.<name>.puddles` make one of its parts wet as a ground is. In a space its own camera, light, shadow and background don't count.

## sounds

Buffer 2 has a row for each sound that plays in the time asked for.

| cell | name | holds |
|---|---|---|
| 0 | clip | its id |
| 1 | source | 0 a media file, 1 a sound of the library |
| 2 | name | the media, or the address |
| 3, 4 | start, duration | when it is heard on the timeline; can reach out of the time asked for |
| 5 | keeps pitch | speeding up and slowing down leave its pitch |
| 6, 7 | settings | its pitch and its effects, as the project has them |
| 8, 9 | within | list in `names`: the compound clips it is in, the outermost first. With `clip` it names a sound for good |
| 10, 11 | buses | the tracks whose effects it goes through after its own, in this order |
| 12, 13 | points | how it runs, only inside the time asked for |

`buses`: 0 is the track, 1 and 2 a list in `names` with the compound clips the track is in, 3 and 4 the settings of its effects. Sounds whose bus has the same track and the same compound clips go through one and the same bus.

`points`: 0 is the time on the timeline, 1 the gain (1 is unchanged, 0 silent; 20 · log10 gives decibels), 2 the time in the media in ticks. Between two points both run in a straight line. On every whole tick the gain is then within 0.0005 of the exact one and the media time within one tick, also where a volume jumps: that takes one tick. Only a volume that loops in under 1,200 ticks can be further off. The speed is the change of the media time over the change of the time. A sound that doesn't change has two points.

Volume, fades, the volume of compound clips around it, the silence at a jump in speed and the 3 ms in which a sound comes or goes where it was cut in the middle are all in the gain. A sound from the library that is not on the computer, or a file that has gone, is still listed: who plays it leaves it out.

## From a module

`core.blood` has the functions of a module without an interface. All texts go in as UTF-8 bytes.

| export | answers |
|---|---|
| `open_core(project, length)` | a handle, a BigInt; 0 when the project can't be read |
| `media_core(handle, json, length)` | 1, or 0 when it can't be read. `[{"id","width","height","moves","model","silent"}]`, only `id` is needed. Call it when a file changes, not for each frame |
| `frame_core(handle, scene, length, ticks, room, cells)` | see below |
| `sounds_core(handle, scene, length, from, to, room, cells)` | see below |
| `again_core(handle)` | Nothing. The next frame and the next sounds are copied, also when they are what was copied last |
| `close_core(handle)` | |

`room` is memory from `blood_alloc(cells * 8, 16)`. `frame_core` and `sounds_core` answer

- `0`: it is what was copied last, so there is nothing to draw;
- a number up to `cells`: the size of what is now in `room`;
- a number above `cells`: nothing was copied, that much is needed. Ask again with more;
- `0xFFFFFFFF`: there is no such scene (`frame_core` only). For `sounds_core` a scene that isn't there is an empty list.

**Times** are numbers of any kind. A part of a tick goes to the nearest tick, a half up. Before 0 nothing plays, so there is only the background. NaN counts as 0, and what is too large counts as the last tick there can be. None of them stops the module.

**The project** is the text the editor saves. `open_core` reads it and repairs nothing, so give it what the server's log saves: preview and export are then the same. A file from elsewhere goes through `project.open_first` first. Without a main scene it opens too, since the caller names the scene.

**A file `media_core` was not told of**, or was told of without a size, has a layer without width and height, like a text: the one who draws it knows the size once the file is there.

**Two rooms on one handle:** what was copied last is one for all rooms, so call `again_core` before asking for a room other than the last one. Two handles are the other way, each with its own project.

**Counting:** cells 4 and 5 start at 1 for each handle, once for its frames and once for its sounds. A reader that outlives its handle would take the texts of the old one for the new one's. So make a `Reader` for each handle, one for its frames and one for its sounds.

A frame and a list of sounds need a room each. `Room.fill` in `read.js` does all of this:

```js
const room = new Room(wasm);
const reader = new Reader();
const isNew = room.fill((at, cells) => wasm.frame_core(handle, sceneAt, sceneLength, ticks, at, cells));
if (isNew) draw(reader.read(wasm.memory.buffer, room.at));
```

What the reader answers holds until its next `read`. Once the rooms have grown to their size, writing, copying and reading a frame take no more memory. A colour that is not written `#rrggbb` is the exception: it is read anew each time.
