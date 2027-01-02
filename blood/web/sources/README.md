# sources: real pictures and sound for the player

Plain modules, no build step. A page needs `show.js` only.

| file | holds |
|---|---|
| `show.js` | `Show`: a film in a canvas, with its sound: a moment, playing, a still picture, an export |
| `film.js` | `openFilm`: a film from a project's text. `show.js` hands it on; by itself it needs no page |
| `sources.js` | `Sources`: what the player asks for, from the files below |
| `text.js`, `graphics.js`, `moving.js` | texts, shapes, hit effects and marks drawn by hand, painted when they change |
| `rows-of.js` | where each letter of a painted text stands, for who types in it on the picture |
| `emoji.js` | stickers without a file: emoji and plain shapes |
| `pictures.js`, `video.js` | pictures, moving pictures, stickers with a file; frames of videos by time |
| `lottie.js`, `lottie-facts.js` | a Lottie animation at a moment, as sharp as it is shown (its player loads with the first one); what one is, from its bytes |
| `sound.js` | `Mix`: the sounds, played or mixed without a loudspeaker, through the effects of `web/sound` |
| `blocks.js`, `sound-worker.js` | the sound of a file decoded in blocks, in the page and beside it |
| `files.js` | reads a file in parts, all of them from one version of it |
| `export.js` | `exportFilm`: pictures and a mix as an MP4 or a WebM |
| `lead.js` | the silence a browser packs before a sound, measured and left out |
| `gif.js`, `gif-write.js`, `gif-worker.js` | `exportGif`: pictures as a GIF, packed in a worker |
| `onward.js` | `Onward`: a sound file piece after piece with the same decoder, so that they join without a seam |
| `wav.js`, `level.js` | `exportSound`: the mix alone; `leveled`: a mix as loud as it is asked for, with a limiter |
| `clock.js`, `clock-worker.js` | a wait that is not held back in a page nobody sees |
| `target.js` | Where an export writes: a file, a stream or the memory, and never half of it |
| `cutout.js` | `Cutouts`: a picture and what is kept of it, always of one moment |
| `yuv.js` | a picture of a 2D canvas as a frame for the encoder, in the colours of an HD video: without a card the file would have others, and another contrast from one picture to the next |
| `breaks.js` | Breaks in long work, so that the computer stays usable |
| `look.js` | `lookThrough`: a finished file beside its timeline |
| `frame.js`, `quality.js` | a moment as a file; how many pixels the preview draws |
| `chase.js` | draws a paused film whose playhead moves faster than its pictures come |
| `ahead.js`, `cast.js`, `soon.js`, `early.js` | gets ready what shows soon: when, what is new in a frame, its sources, what was painted early |
| `rooms.js` | the rooms in the module's memory that frames and sounds are written into |
| `slowest.js` | the slowest pictures while a film plays, and what had to be made in each |

## Use

```js
import { openFilm, Show } from "./sources/show.js";

const film = openFilm(core, projectText, { files });   // or an object of your own: see "The film"
const show = await Show.open({ canvas, film, address: (kind, name) => (kind === "media" ? `/media/${project}/${name}` : null), told });

show.resize(960, 540);          // pixels of the canvas, not of the page
show.at(12.5);                  // the picture of that second
await show.play();              // from where it stands; call it from a click or a key
show.time;                      // the second that is heard and seen now
show.stop();
show.changed();                 // the project or a file changed: shows it, also while playing

const made = await show.export({ file, progress: (share) => …, signal });
show.close();
```

| call | does |
|---|---|
| `Show.open({ canvas, film, address, near, told, device, space, photoBytes, quality })` | Answers a `Show`. Fails in plain words where the browser has no WebGPU. `device` is a `GPUDevice` the page has already; else it asks for one, and for a new one when that is lost. One of the page's own is never replaced: it is told `"lost"`. `near`: see "A video that is late"; `photoBytes`: see "What stays in memory"; `quality`: see "The quality of the preview" |
| `use(device)` | Goes on with the page's next device after its own was lost |
| `resize(width, height)` | Sets the canvas and draws again. Keep the shape of the film. Fewer pixels are quicker: texts are painted for the size they are seen at |
| `at(seconds)` | Shows that moment at once with what is there. What is still on its way comes into the picture when it arrives; nothing has to be called again. While playing it goes on from there |
| `follow(seconds)` | The same for who says one moment after another: see "A playhead that moves" |
| `play(seconds)` | Plays, with the clock of the sound leading the picture. Resolves when the sound starts. Fails when the browser wants a click first |
| `stop()` | Stops picture and sound at once. Answers the second |
| `changed()` | Asks the film for its picture and sounds once more. Call it after every change of the project; it costs one frame. Sound that is already on its way is mixed anew |
| `changedAgain()` | The same where it can change many times in a row, as with a key that is held: only the last of it is drawn |
| `forget(name)` | A file has other bytes or is back: it is read again |
| `lookFrom(camera)` | The open 3D scene is seen from there in place of through its camera, in this canvas only: `still`, `save` and `export` never are. `camera` as `cameraOf` in `web/space/scene.js` answers one; `null` goes back |
| `textSizes([clip, …])` | How large texts stand in the picture that is shown now, such as for lining them up: `{ clip: [width, height] }`, in pixels of the frame before the clip's own scale. It is the block of letters, or its box when it has one, without outline and shadow, and all of it also while its letters are still coming. A clip that is not in the picture is left out. When a font arrives sizes change: ask again after `"picture"` |
| `textMiddles([clip, …])` | Where the middle of such a text is from the place of its clip, before its scale and its turn: `{ clip: [x, y] }`, y down. `[0, 0]` for most. The place is the left edge of a text aligned to the left and the right edge of one to the right, as in the first editor, and `fit.grow` moves it up or down |
| `typeIn(clip, words)` | Somebody types in this text of the scene on the picture: it is shown whole, also where its letters would only come or leave, and `written` says where they stand. `words`, when they are given, show in place of its own: for a text that is empty for now, which a project can't hold. `null` ends it |
| `written` | That text in the picture that is shown now: `{ says, rows, space, block, look, frame, version }`, or `null` when it is not in it. `rows` is `null` for one that runs along the frame or is turned in 3D, else it has for each line what `rows-of.js` says, in pixels of the frame from the place of the clip, before the scale and the turn in `look`. `version` changes with each painting |
| `still({ seconds, width, height, transparent, notes })` | That moment as an `ImageBitmap`, with every frame of a video exact. For a cover or a picture for an agent. With `transparent` nothing lies behind the clips: the background of the project is left out. The canvas is not touched. `notes`, when it is given, is a list that gets what could not be shown |
| `save({ seconds, type, transparent, width, height, times, quality, name })` | That moment as a file, a PNG with `transparent` as `still` has it: `{ bytes, type, width, height, name, notes }`. `type` is `"png"` or `"jpeg"`, `quality` of a JPEG 0 to 1 (0.92). As large as the film, or `times` that, or with a `width` or a `height`; it keeps the shape of the film, and texts and shapes are painted for that size. `name` is the start of the file's name, such as that of the project: the answer has it with the moment, `My film 02-05-14.png` (minutes, seconds, picture), without signs a system refuses |
| `export(…)` | See below |
| `close()` | Lets go of everything. Not of a `device` or a `film` you gave |

`show.time`, `show.playing`, `show.shown`, `show.notes`. `shown` is the second of the picture that the canvas has: with `follow` it can be behind `time`. **`notes`** is a list of `{ name, problem }` in plain words: files that cannot be read, sound effects that could not be loaded, kinds that are not drawn. Show them; the film goes on without those parts.

`told({ kind })` is called when something happened by itself: `"picture"` with its `seconds` each time the canvas has a new picture, so also when something arrived, `"ended"`, `"note"` when `notes` grew, `"lost"` when the graphics card could not be had again, or the device the page gave is gone.

### The quality of the preview

`show.quality = "full"`, `"half"`, `"quarter"` or `"automatic"`; `QUALITIES` is the list. It is a setting of the page and stands in no project. `half` draws half the width and half the height. **Give the canvas its size on the page with CSS** and tell `resize` the pixels there is room for, as always: `show` sets `canvas.width` and `canvas.height` to its share of them, and the browser stretches the picture. Texts, boxes and `textSizes` stay where they are. `still`, `save` and `export` are full whatever is set. With `weak` given to `open`, for a phone, `automatic` begins at half while it plays, and takes more when that went well for a while.

`automatic` is full while it stands still. While it plays it goes a step down when more than one picture in eight is missing over 0.7 seconds, and a step up again after 4 smooth seconds; when that was too much, it waits twice as long before the next try, up to a minute. A step down that did not bring the pictures at least 15 % sooner is taken back, and none is tried for 5 seconds, then 10, up to a minute; and no step leaves less than 50,000 points, which are never what is slow. The next play begins with the step the last one ended with. `show.share` is what is drawn now: 1, 0.5 or 0.25.

`show.isBehind` says that the computer is too slow for the film and all that moves beside it, whatever the quality is: the same share of missing pictures, over the same time. Who shows the film then lets the rest move seldom; in the editor the playhead on the timeline moves 4 times a second. After 8 smooth seconds it tries all of it again, and after each try in vain twice as late.

**Without a graphics card** WebGPU is a program, and it takes half a second to take over a decoded frame of 1080 by 1920, and some 50 milliseconds for a canvas that a text is painted on. So while the picture moves, frames are read as bytes (`readsBytes` in `video.js`: 9 milliseconds) and texts, shapes and emoji are painted by the processor (`penOf` in `text.js`: 2). Both are a few shades off at some edges. Once the picture stands still all of it is sent and painted anew as ever, and a still and an export never do it.

### A playhead that moves

A key that is held and a playhead that is pulled ask for more pictures than a slow computer draws. `follow(seconds)` only writes down the newest place (`time` is that at once); `chase.js` draws it with the next frame of the screen, and not before the card is done with the picture before. So nothing queues up, and of the places in between none is begun. A picture that takes the page more than 8 ms is drawn after that frame of the screen, so that the time and the playhead are seen first.

Where a whole picture takes more than 40 ms with the card, those on the way have no motion blur, which can be 32 pictures of a 3D scene for one. The first one is whole, as it may be the only one. 200 ms after the last one it is drawn whole. Everything else is the same, and so is its size: texts and flat clips of a 3D scene are painted for the size they are seen at, and another one would have all of them painted anew. `at` draws at once and whole, as it always did; `still`, `save` and `export` know nothing of this.

### What is got ready

While a film plays, `ahead.js` looks at the frames to come. Where something shows that did not show in the one before (a clip, an effect that begins to change something, a transition, a 3D scene), that frame is a plan, and what it needs is made one thing at a time in the time that is left between two pictures of the screen: 2 seconds ahead (as many times more as it plays faster) models are loaded, and the programs of both graphics libraries compiled beside the page; 0.8 seconds ahead files are opened, texts and shapes painted, pictures sent to the card, large ones in parts, and 3D drawn once, small, a few objects at a time. The frame is joined and drawn for that as any other, with a stage that only writes down what it lacks (`web/gpu/dry.js`), so nothing has to be listed by hand.

After a jump and after an edit it looks afresh. Of a 3D scene only what was not made before is got ready: a text that comes into one that shows has its picture sent to the card, and the scene is not touched (`web/space/kinds.js`). What was ready and did not show is let go of after 4 seconds, and a second after the film stops. A film that stands still does nothing, and a still, a saved frame and an export have none of this: they wait for what they need as ever.

`show.measure(20)` writes down the slowest pictures of the screen while it plays, and `show.measured.list` answers them: `{ seconds, gap, drawing, ahead, firsts }`, where `gap` is the milliseconds until the next picture and `firsts` names what had to be made in the middle of drawing. In the editor: `editor.measure()`, play, `editor.slowest()`. `show.stats.firsts` has those of the last picture.

### The export

```js
const file = await showSaveFilePicker({ suggestedName: "film.mp4" });
const stop = new AbortController();
const made = await show.export({ file, signal: stop.signal, progress, film: openFilm(core, projectText, { files }) });
```

| field | is |
|---|---|
| `as` | `"mp4"`, else `"webm"`, `"wav"` (the sound alone, 16 bits, to the sample) or `"gif"` (without sound): the list `FORMATS` of `show.js` |
| `film` | The film to write. **Give one that does not change**, opened from the saved text; else the one that is shown, and every edit goes into it |
| `file` or `writable` | A file handle or a stream. Without either `made.bytes` is the whole film: for short ones |
| `width`, `height`, `fps` | Else those of the film |
| `from`, `to` | Seconds. Else all of it |
| `sound` | `false` for a film without sound |
| `bitrate`, `soundBitrate` | Bits a second |
| `loudness`, `ceiling` | LUFS, such as -14, and the highest true peak in dB, -1 unless given. The mix is heard once, then gets one gain, and a limiter where that goes over the ceiling. `ceiling` alone only limits. Without either, what is too loud together is held 0.3 dB below full level, and nothing else is changed. Not for a GIF |
| `colors`, `loop` | For a GIF: `"smaller"`, one table of 255 colours for all pictures, or `"better"`, one for each; and whether it begins again, `true` unless given. Give it a small `width` and `height` too |
| `gently` | `true`: after each stretch of work comes a break as long, so that the computer stays usable (`breaks.js`). It takes up to twice as long; `made.times.breaks` are the milliseconds of them |
| `progress(share)`, `signal` | How far, 0 to 1; an `AbortSignal` that stops it |

It answers `{ bytes, type, size, frames, seconds, picture, sound, level, times, notes }`; `level` is `{ was, gain, lufs, peak }` when a loudness or a ceiling was asked for; `times` are the milliseconds each part took. The preview can go on meanwhile. Stopped, failed or with the page closed there is no file, and a file that was there before stays as it was. An export that is stopped is over within a second or so: it waits for the piece of sound at hand. A `writable` of your own is closed only when the film is whole, and aborted otherwise: a server keeps it under another name until it is closed.

H.264 and AAC where the browser has them. Else the next best, and `notes` says so: Chrome on Linux has no AAC and writes Opus.

### Looking through the finished file

```js
const seen = await show.look({ file, film, as, from, to, fps, sound, signal, progress });   // the settings of the export
```

`file` is what was written: a handle, a `Blob`, `made.bytes`, or an address. It answers `{ ok, found, lines, … }`: `found` has `{ kind, from, to, text }` for each odd thing, in seconds of the timeline, and `lines` the texts alone, for a message.

| `kind` | says |
|---|---|
| `black`, `frozen` | The picture is black, or stands still for a second or more, where the timeline has another one |
| `silent`, `no-sound` | Nothing is heard for 0.3 seconds or more, or the file has no sound at all, where the timeline has some |
| `first`, `last`, `other` | The first or the last picture, or one between them, is not the one of the timeline |
| `short`, `long` | Pictures are missing at the end, or there are too many |
| `damaged`, `no-picture` | The file cannot be read there, or has no picture |

**What was meant so is no alarm.** Where the file looks odd, that moment is drawn or mixed once more from the timeline, and only a difference counts. So black footage, a fade, an empty stretch, a still picture and a muted clip pass. It does not say that a file is missing: `export.check` does that before the export.

It is light: of the picture it reads the sizes of all packets, and decodes only the frames that stand alone (one in two seconds) and those around stretches where hardly anything changes. A single wrong frame between them is not seen. The sound is decoded once from end to end.

With `whole: true`, for a person who asks for it, the film is looked at every quarter of a second from end to end (4,000 pictures at most), and what was meant black or silent is told too: `dark` for black of half a second or more, `quiet` for silence of a second or more.

### The film

What `Show` asks. `openFilm(wasm, text, { scene, files })` makes one from the module of `reel/core.blood`; `files` is the list `media_core` takes. `film.files(list)` tells it of new ones, `film.open(text)` gives it another text, `film.close()` ends it. An editor whose module already holds the project gives an object of its own, and saves reading the text after each edit:

```js
{
	wasm,                                  // its exports: memory, blood_alloc, blood_free
	width, height, fps, seconds,           // of the scene; asked anew each time
	frame(ticks, at, cells),               // as frame_core answers, without handle and scene
	sounds(from, to, at, cells),           // as sounds_core answers
	again(),                               // as again_core
	made,                                  // a number that changes when the module starts counting anew: another
	                                       // handle, or a new window after it stopped
}
```

### What the page and the server have to give

- **`address(kind, name)`**: a URL, or a promise of one. `media` is a file of the project by its id: videos, pictures, sounds, colour tables. `sticker` is a sticker by its id; without an address it is looked for among the files of the project. `sound` is a sound of the library: its name in the frame is where it came from, usually a URL that can be answered as it is, or by a copy the server keeps. `null` when there is none: a note says so. `light` is the light copy of a video, see "Light copies", or `null`.
- **A route with ranges.** Videos and sounds are read in parts of 0.5 to 8 MB: `Range: bytes=a-b` has to answer 206 with `Content-Range`. Without it a file is loaded whole. `Accept-Ranges`, a `Content-Length` and a stable URL for the same bytes. With an `ETag`, each part is asked for with `If-Match`; a 412 means the file changed: it is opened again, and `notes` says so. The server's `/media/PROJECT/ID` does all of this.
- **The size of each picture and video**, and whether it has sound (`silent`), for `files`. Without a size a picture is drawn at its own pixels instead of fitted into the film.
- **The fonts a person brought**, as `fonts.own([{ id, family, weight, italic, url }])` of [`web/fonts`](../fonts/README.md). Those that come with the editor are there by themselves. A text is not painted before its font is here; an export waits for it. One of a font nobody has is painted in Arial, and `notes` says so.
- **`mediabunny`** by its name, in an import map of the page: `{ "imports": { "mediabunny": "…/mediabunny/dist/bundles/mediabunny.mjs" } }`. The version is in `package.json` here.

## What it draws, and how

Texts and shapes are painted with the browser's 2D canvas when they change, at the next size of a ladder above the one on screen, and lie on the card after that. A picture that stays the same costs nothing.

**Texts.** The browser sets the letters, so Arabic, Hindi and emoji come out as in any page. The rules are those of `docs/agent`; where they are silent, this is assumed:

- `fontSize` is a share of the height: size × height / 90 pixels. Letter spacing, the offsets of the box, outlines and the blur of a shadow are pixels of the film. The padding of the box and the line around it are too, for a text of size 15, and grow with the size; a text made smaller to fit has them smaller. One that is still too long at half its size gets more rows than `fit.lines`, and then smaller again, so that no word leaves the frame. In such a text a row that fits stays as it was typed, and where one is broken no single word is left for the last row.
- A corner radius of 100 is half the shorter side.
- A line stands with the middle the browser gives its letters in the middle of its room (size × `lineHeight`), and the boxes of lines and words are as high as that room.
- Letters and words that come one by one: each takes 2/n of the time, between 0.2 and 0.6 (`write-on` 3/n, between 0.3 and 0.7), and they start evenly spread over the rest; one alone takes all of it. That, how far they rise, how soft they start and how large a `pop` gets are measured from pictures of the first editor. In `scramble` letter i of n stands from i/n on, and until then any letter of the alphabet does, small or large as its own; how often it changes is of our own making.
- A word that never comes keeps its room. There is no setting for a glow in the frame; a glow is a layer effect.
- `texts.widths(list, style, height)` answers how wide each text is in one line, once `texts.ready([style])` has brought its font.

**Shapes.** Rectangle, ellipse, polygon, star, line, arrow, path, icon. Corner radius: a share of the shorter side. Depth of a star: how far its inner corners go in. Dash and line width: pixels of the film. Head of an arrow: a share of its length. A line may reach out of its box and is not cut. **The scale of a clip makes the shape larger and not its line**: a box of 600 by 60 has sides as thick as its top, and round corners. `docs/agent/models.md` gives the width in pixels and nothing else; that a scale does not count is taken for granted. A path is stretched by an uneven scale, an icon too, line and all. **A shape of an older project** (`ofBox`, which `picture` says by the settings that are stored with it) is the other way around, as it looked there: drawn in a square box of 512 and stretched with its line and corners, the line inside of the box, a star's depth counted from the middle, an arrow's line first and then its head.

**Stickers.** `emoji:🐱`, `1f431`, `emoji:1f468-200d-1f4bb` and `flags:id` are painted with the emoji font of the computer, as large as their box lets them be; nothing is fetched. `shapes:circle`, `square`, `triangle`, `diamond`, `pentagon`, `hexagon` and `star` are painted white, which is a guess: the project says no colour. Every other name is the picture of a file, and `notes` says when there is none. Windows has no pictures of flags: their two letters show, and `notes` says so.

**Hit effects and marks drawn by hand** follow what `docs/agent/models.md` says of them. How the clouds, sparks and lines look in detail is of our own making. A moment always looks the same, since what is random comes from `seed`.

**Boxes.** An image in a box (`box.shape`, `box.fit`) is cut to it or stands whole in its middle, as `reel/README.md` says.

**Moving pictures** (GIF, WebP, PNG, AVIF) go round and round. A photo stands as its file says. Larger than 4096 pixels a side is made smaller once.

**Videos.** The frame of a moment is the last one that has begun; one that begins within a millisecond counts, since WebM rounds to those. One file is opened once, each clip has a decoder of its own. Where a file does not say how its colours were written, one below 720 lines is read as Rec. 601 and others as Rec. 709, as the browser's own player does. While playing, the nearest decoded frame shows; `still` and `export` wait for the exact one. In an export, and played more than four times as fast, the frames in between are decoded too, until a key frame lies nearer than they do: then it goes there. A damaged stretch keeps the last good picture. A format the browser cannot decode by frames goes through its own player: a frame may be off, and `notes` says so.

**Light copies.** A picture of 3840 by 2160 costs four times what one of 1920 by 1080 does. For a video with more pixels than that the preview asks `address("light", id)`, and `null` says there is none. A light copy has the same frames at the same times, fewer pixels and the same colours: H.264 with a longer side of 1280, a key frame at least each half a second and no B-frames is right. It shows while the film plays or somebody drags along the timeline; 0.2 seconds after the last jump was drawn, and when the film stops, the file itself takes its place, and a step to the next frame shows the file at once. **Exports, stills, saved frames and measuring always take the file.** Tell `show.light(id)` when a copy is there now, or gone. One that is missing, cannot be read or is no smaller changes nothing and is no note.

**A video that is late.** While the film plays, a cut to a video that is not decoded yet leaves the picture before it for 0.7 seconds. From then on a stand-in shows where that video belongs, with its crop, place, effects and masks: the picture of the same file nearest to that time, of those that are here already. They are what other clips of the file show or showed last (a small copy stays on the card, 256 pixels wide, of the last 32 clips that are gone), and what `near(name, seconds)` answers: `{ image, seconds }` or null, a small picture with the whole picture of the video in it that the page has anyway, such as those of a film strip. `near` is called for each picture while a video is late and must be quick: it starts nothing. Without any of them the clip is missing, as before. The stand-in goes when the frame is there. It never shows in a still, a saved frame, an export or after a jump; where the film is stopped it stays until the frame is there. A video with a cutout that moves with it has none. `show.stats.standIns` counts them in the picture that shows.

**Cutouts.** The effect `cutout` names a second file, `mask`, which says what is kept of the clip's picture: grey, white stays, black goes. It lies over the file's whole picture, whatever its size. `time` is the second in that file, for a video; its frames have the times of the video's, or every second one of them. Without `time` it is one picture. A picture and its cutout only change together: until both are there, the last two stay. A clip that was whole stays whole until its first cutout is read, and one whose cutout is made anew keeps the last one; one that comes into the picture is not seen before its cutout, and an export waits. While it plays on a computer that does not keep up they are late together: a picture whose cutout is not there yet waits for it, up to a second of the film, while the video goes on. A cutout that cannot be read is a note, and the whole picture shows.

**What is behind a box.** The effect `erase` with the fill `behind` names a still picture, `plate`, of the file's whole picture without the thing. Until it is there the frame counts as not ready; when it cannot be read, the box is filled from around it.

**Sound.** Effects, pitch and speed at a kept pitch are those of [`web/sound`](../sound/README.md): one chain for each strip a sound goes through, with tails that ring on after the clip. An export begins its strips early enough that a piece from the middle of a film sounds as it does in the whole. Speed, ramps and playing backwards are read from the points of `reel`, sample by sample. The mix for an export is the one that plays. Of a file with several sound tracks the first is heard, and a sound of more than two channels is put on two sides (`web/sound/sides.js`).

While it plays, the mix is made 0.8 seconds ahead at once, and then up to 4 seconds, a piece at a time: that long a slow page may be busy with something else before anybody hears it. What is past when its turn comes is left out. A file that is slow to come is waited for until its piece has 0.3 seconds left (4 seconds at the start), then the others play without it and it joins in. Files of a mix that plays are decoded in a worker (`sound-worker.js`), since a decoder hands over some fifty pieces for each second and none comes while the page draws; an export, and a page where no worker starts, decode them in the page with the same code (`blocks.js`). A piece waits for no more of a file than it plays: a block comes a quarter of a second at a time, each from the decoder the one before it came from (`onward.js`), and where that one is gone the two give way to each other within 10 ms. A sound that can't be made, as where the memory is full, is named in `notes`, and the others go on. A second after it stopped the blocks that were decoded go, but for the last two of each file.

## A source of its own: 3D

`Show.open({ …, space })` takes a function `(given) => source`. It is called once for the preview, and once more for each still and export: each has a source of its own. `given` is

- `address(kind, name)`, as above, and `changed()`: call it when something arrived and the same moment looks different now.
- `exact`: true for a still or an export. Then answer nothing until everything of the moment is there.
- `arrived(isStill)`: a number that is another one when a picture, a font, a file or a frame of a video has come: a flat clip whose settings are the same can look different then. `isStill`: for a picture or a text by itself, which no frame of a video changes.
- `soon`: what `soonLayer` and `soonSpace` ask for the flat clips of a space that shows soon: see `soon.js`.
- `standing(layer, frame)`: where the letters of a text stand, for one with a thickness: see `Texts.standing` in `text.js`.
- `flat(layer, frame, scale, keep)`: the picture of a flat clip in the space (video, text, sticker, compound clip) with its effects and masks: `{ texture, width, height }`, or nothing yet. `width` and `height` are how large it stands, in pixels of the frame, with its `scale x` and `scale y` in it and the room a glow takes. Place, turns, opacity and mirroring (a scale below 0) are yours. `scale` is how many pixels you want for one of the frame. Hand the last answer in as `keep`, one for each layer and frame: its texture is used again, or destroyed and replaced. Destroy it when the clip is gone.

| the source has | |
|---|---|
| `use(device)` | the `GPUDevice` to draw with, before the first picture and **again after a lost one**: nothing of the old device works any more, make everything anew |
| `begin()` | a frame begins (may be missing) |
| `space(frame, layer, scale)` | the picture of a whole space. `frame` and its `items` are those of `web/frame/read.js`, `layer` is the compound clip it is, or null when it is the scene itself |
| `layer(layer, frame, scale)` | a 3D model, or a text with `text3d.enabled`, that stands alone on a flat canvas. In a space it comes with the `items` |
| `waiting`, `settled()` | something of the last moment is still on its way; resolves when it is there or cannot come |
| `notes`, `forget(name)`, `warm(layer, early)` | `{ name, problem }` in plain words; a file has other bytes; this comes in less than a second (the last two may be missing) |
| `soonLayer(layer, frame, scale, work)`, `soonSpace(frame, layer, scale, work, isNear)`, `letGoSoon(time)` | one step of getting it ready, called until the answer is `"done"`; let go of what never showed (these may be missing) |
| `close()` | let go of every texture, buffer and file |

- **The answer** of `space` and `layer` is `{ texture }`, or null: then the clip is left out. The texture is `rgba8unorm`, of that device, usable as `TEXTURE_BINDING`, with colours multiplied by their opacity, and stays yours. **Submit your work before you answer**: the frame is drawn right after. Write into the same texture again, and keep it as it is until the next `begin()`.
- **Size.** A space is `frame.width × scale` by `frame.height × scale` pixels, and at most the 8192 a card takes. A picture alone says how large it stands with `size: [w, h]` in pixels of the frame, when it is not `layer.width` by `layer.height`; a text has neither, so there always. The drawer puts it at `x`, `y`, turns it by `turn`, scales it and does its effects, masks and opacity.
- **Motion blur.** The looks in `layer.motion` have the `settings` and `seconds` of their moment where the model may turn meanwhile. `layer` may then answer `blur` as well, a list of `{ texture }`: these pictures share out the looks, one after the other, and the drawer takes the mean. With just one in the list the clip is drawn once, where its `look` says: for one that stays in its place.
- **Time.** `layer.seconds` is the clock of a model, `layer.time` (ticks, 120,000 a second) that of a video. There is no other clock: the same frame has to give the same picture, in any order.
- **The same moment** can be asked for several times (`exact` asks until nothing is waiting). What did not change should cost nothing. The reader writes into the same objects each frame, so keep values and not its objects; `layer.clip` is the name to keep things by.

## What stays in memory

A project may have any number of files and clips: what is kept has bounds, and what falls out of them is read again when it is needed. All of it for one `Show`; a `still` or an export has the same once more, until it is over.

| | at most |
|---|---|
| video files that are open | those the decoders read, and the 6 used before them |
| video decoders | those on screen or about to begin, and up to 6 more for 4 seconds, 2 of 1920 by 1080 and none of 3840 by 2160; each with 5 frames ahead and up to 8 on their way |
| sound files that are open | those heard, and the 8 used last |
| of each file, bytes as they lie on the disk | 24 MB of a video, 16 MB of a sound |
| last pictures of clips that are gone, as stand-ins | 32 of 256 pixels, on the graphics card: 5 MB |
| photos and moving pictures, decoded | `photoBytes`, else 384 MB; or what the last 8 pictures of the film and the one to come need |
| on the graphics card: photos, texts, results that stay the same | 512 MB, or what one moment shows |
| the project itself | its text, read into the memory of the module: that is the film's, and goes with `film.close()` |

`show.stats` has the numbers of now: `videoFiles`, `decoders`, `soundFiles`, `photos`, `photoBytes`, `kept`, `keptBytes`. `close()` lets go of all of it at once.

A page has one `GPUDevice` for everything that draws: give it to each `Show` with `device`, and shaders are made once.

## Not yet

- 3D spaces and 3D models without `space`: give `space3d` of [`web/space`](../space/README.md). It loads three.js when a film shows the first of them.

## Checks

In [`blood/check/sources`](../../check/sources), all in Chrome with made-up media, by the workflow `blood-sources`: texts, pictures and shapes, video, sound, export, and with real projects through the real module

- `colours`, `h265`: the colours of videos that say how they were written, or do not, beside the browser's own player; H.265 on a Mac, where GitHub's Chrome may have a decoder for it, only when that part is asked for
- `formats`: each kind of file read again by the browser and by ffmpeg, the colours of a GIF, how loud a film is, the limiter
- `look`: files with faults made on purpose, and films with black, still and silent stretches that were meant so
- `show`: played, stopped, changed, written to a file; boxes, and a 3D scene with a made-up drawer
- `letgo`: what is stopped, closed, changed or broken while something is on its way
- `server`: the files come from [`blood/server`](../../server), and one changes while it is open
- `keeps`: opened and closed 20 times, and a project of 100 files and 1,000 clips
- `process`: what the process of the page gains in 240 rounds, beside the browser alone with the same requests
- `long`: an export of three minutes, every frame read again, with the time each part takes
- `ten`, `unseen`, `sync`, `card` (the workflow `blood-long`): a film of ten minutes with 300 cuts, its pace, what is held, each picture and each click read again by ffmpeg; an export in a page nobody sees; whether the sound of films from Windows and a Mac lies where its picture is; what the program in place of a card keeps by itself
- `cutout`: a video and its cutout belong together in an export, after jumps and while it plays; one that is missing
  is told. Its edge lies within a pixel of the one in the picture, also cropped, mirrored, kept steady, turned, and in the preview at half size
- `light`: large pictures without light copies and with them: which one shows when, the same frame in both, memory
- `hour`: a film of an hour with 600 clips and 2,000 captions beside one of a minute: opening, jumps, playing, an edit, two minutes of its export, memory

In [`blood/check/frames`](../../check/frames), by the workflow `blood-frames`: **what one sees is what comes out**. A program makes films of every effect, mask, blend, transition, text, shape, speed, scene, size and frame rate, and two at a time on the same pixels (about 700 in all). Each is drawn as the preview does it, large and small, standing and played, and written to a file that ffmpeg reads; `run.mjs` compares pictures and sounds and says which limits it holds them to. Without names it takes the 27 films that tell most. The subject `seen` of `check/run.mjs` does the same once through the whole page.
