# shapes

Shapes over the picture: boxes, circles and arrows on a thing in a clip, lines and stars, hit effects, and emoji. A shape is a clip on a track of graphics, so everything else works on it as on any clip: `place.set`, `animation.set`, `looks.effect`, `trim`, `delete`.

| Message | Fields |
|---|---|
| `shapes.add` | `kind` (below), `hand`; where: `on` with `area` or `point`, or `x`, `y`, `width`, `height`, `turn`; `from` for an arrow or a line; `start`, `duration`, `id`; the look: `color`, `fill`, `line`, `draw`, and every setting of the kind |
| `shapes.set` | `clip` or `clips`, and any of these but `kind`, `hand`, `start`, `duration` and `id`. A place is for one clip |
| `shapes.icon` | `icon`: its name, as `lucide:star`. `svg`: its drawing, which is kept in the clip. `color`; where and when as in `shapes.add`. The page fetches the drawing, never this package |
| `shapes.emoji` | `emoji`: a word or the sign. Where and when as in `shapes.add` |
| `shapes.wave` | `of`: the clip, or a list of clips, whose sound it shows; `style` (bars, line, dots), `color`, `count`, `thickness`; `x`, `y`, `width`, `height`, `turn` or `area`; `id`; `hear` (below) |
| `shapes.kinds` | A line for each message and shape. With `of`: the settings of one |
| `shapes.read` | The shapes of the scene, or those of `clip` or `clips` |

## Where

`area` is `[left, top, width, height]` and `point` is `[x, y]`, as shares from 0 to 1 of the picture of the clip `on`: the picture of its file, before the clip is cropped, mirrored, scaled or turned, as `looks.erase` takes it. So what somebody sees in the file is where the shape goes, also in a tall frame with the clip cut at its sides. Without `on` they are shares of the frame.

- The shape is attached to the clip (`timeline.go_with`), so it goes, grows and turns with it from then on, by its place, its keyframes and what it follows itself. Its line stays as thick as it is. It also goes with a zoom of that clip (`animation.zoom`, on the clip, for a while, or as a layer over everything) and with a video that is kept steady: `Attachment.rest` has the box of the clip as `width` and `height` for that. A layer's zoom comes on top: what `box` says and the room for an arrow are without it.
- On a clip above the main track it is put right above that clip and the shapes that are on it then, so the newest is on top. Any other is above all that shows then. A hidden or locked track takes none.
- `box`, `rectangle` and the like cover the area; the line of a `box` lies outside of it. `circle` goes around its corners. `underline` lies under it. One drawn by hand keeps the width of its line off it.
- An arrow has its tip at the nearest edge of the area, a little off it, or exactly on `point`. `from` is `left`, `right`, `above`, `below` or a point of the same picture. Without it the arrow comes from the side with the most room in the frame, at the moment the clip is largest: a zoom has come close then. Without `width` it is at most 0.3 of the frame's shorter side long.
- `start` is that of the clip when it isn't sent, and `duration` 3 seconds (0.8 for a hit effect), never past the end of the clip.
- The answer has `area`: where the shape is then, as `[left, top, width, height]` in shares of the frame, and `warnings`.
- A thing that the frame cuts off has a warning with the messages that show it, ready to send (`unseen.blood`): `place.set` with the smallest move after which the clip still covers what it covered, and `scenes.fill` with `on` false, or `place.fit`, when the clip is larger than the frame and all of it shows after that. There are no numbers for a clip whose place has keyframes, is a person's or follows another clip, nor inside of a compound clip.

`width` and `height` up to 5 are shares of the frame, from 10 on pixels, as in `place.set`.

## The look

`color` is what one sees: the line of an outline or an arrow, the inside of a filled shape. `line` is how thick the line is in pixels of the frame. `draw` is the seconds in which a line draws itself on: keyframes of `drawProgress`, or for one drawn by hand its `drawTime`. Colors are `#rrggbb`, `rgb(...)`, a few names (`red`, `yellow` ...), and for `fill` and `stroke` a gradient. A setting with keyframes is not overwritten.

A shape that changes into another: `"morphTo":"star"`, and keyframes from 0 to 1 on `morph` with `animation.keys`.

## Emoji

An emoji is a sticker whose picture is a sign, drawn with the font of the computer. Nothing is fetched, and no set of pictures comes along, so an export has the emoji of the computer that made it. `signs.blood` has the words. The id of a sticker of another set is refused: its picture has to be brought in with `media.add`.

## The wave of a sound

A graphic of the kind `wave` that goes with a clip by `links.captionOf`, as a caption does: `timeline` moves, trims, splits, copies and deletes it with that clip. Where it is as long as the clip it stays so, also when the clip gets longer; one that was made shorter keeps its place in the recording.

- **What it shows.** `picture/wave.blood` works out for each frame how loud the clip is heard now and in the moments just before, by its trim, its speed, its fades and its silences, and gives the graphic those few numbers as `levels`. The sound begins in the middle and goes out to both sides. `web/sources/wave.js` draws them. The volume of a whole clip says nothing about its wave; where the volume goes down for a while, the wave does too. Muted, or with the sound taken away, it is flat. The sound of a video that is a clip of its own is found by its file.
- **How loud the file is** lies once for each file in `Project.data`, as `shapes.wave.FILE`: `25:` and a character of base64 for each 0.04 seconds, 90 kB for an hour. So nothing is decoded for a frame, and a wave that is split doesn't double it. A video whose clip plays another audio track has `FILE#1`.
- **Who hears it.** The message answers `"needs":["wave"]` with `clips`, one for each file, and `send`. The server (`server/hear.js`) or the page (`web/needs.js`) hears those files with `web/sound/loud.js` and sends the message again with `"wave":{"song":"25:…"}`. An agent sees none of this.
- A file that took the place of another was never heard: the wave is flat, `shapes.read` and the settings say so, and `"hear":true` hears it without adding a wave.

## The panels

| Part | What it does |
|---|---|
| Draw on the picture: Box, Circle, Arrow, Underline | One drag over the preview draws it at the playhead (`web/drawing.js`). It comes as `typed` with `on:box` and `"x y x y"` in shares of the frame, and is one step. It goes with the video, picture or compound clip that is under it, for an arrow under its tip, and ends with that clip |
| Draw on the picture: Blur | The box blurs what is under it: an `erase` of `looks` with `fill` "blur" on the clip under its middle, so it stays there for all of that clip |
| Bin: a tile for each shape, emoji, those drawn by hand, hit effects | At the playhead for 3 s, in the middle of the frame. `drop`: where it is let go |
| Wave of the selected sound: Bars, Wavy line, Dots | On the clip with sound that is selected, or on the only one there is; the page listens to its file first |
| Another emoji | A word or the sign |
| Icons | A window of the page that looks for one in Lucide (`web/icon-window.js`) |
| Settings: colors, line, what the kind has, size, More | On the selected shapes, one slider for several of one kind; keyframes with `animation` |
| Draw itself on | `draw` of 0.6 s |
| Goes with | The clip that the shapes follow, or nothing, as in the settings of `place` |
