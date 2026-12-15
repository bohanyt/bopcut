# Agent guide: Visual tools

Part of the [bopcut agent guide](../../AGENT.md): subject cutout, camera shake, split layout, face following, transitions, freeze frames, quote cards and Lottie animations.

## Subject cutout

`cutout` cuts the subject (a person) out of a video, or a range of it, into a WebM with a transparent background that lines up with it. On a track above the original clip, it keeps the subject in front of text, graphics or 3D models on the tracks between the two, such as a title behind the speaker.

- **The command:** bopcut ships no matting model. Set `BOPENCUT_CUTOUT` to a command you install, for example in `apps/web/.env.local`. Without it, `cutout` says what to set and MCP does not offer `cut_out_subject`. The command is called as `<BOPENCUT_CUTOUT> --in IN.mp4 --matte MATTE.mp4`. It must write a matte video as long as the input (within 0.1 s): white where the subject is, black where the background is, and grey for soft edges such as hair. Its size is scaled to the input's. The setting is one executable path or a command line with quoted parts, as for `BOPENCUT_TTS`.
- **A wrapper:** most matting tools take other arguments, so a few lines adapt them. For example, around Robust Video Matting (adjust it to your install), saved as `cutout.py` and set as `BOPENCUT_CUTOUT="python /path/to/cutout.py"`:
  ```python
  import argparse, subprocess, sys
  parser = argparse.ArgumentParser()
  for name in ("--in", "--matte"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  subprocess.run([sys.executable, "inference.py", "--variant", "mobilenetv3", "--checkpoint", "rvm_mobilenetv3.pth", "--device", "cuda",
                  "--input-source", args["in"], "--output-type", "video", "--output-alpha", args["matte"]],
                 cwd="/path/to/RobustVideoMatting", check=True)
  ```
- **What it reads:** `bun run agent cutout --name NAME --file PATH` reads a video under `AGENT_FILES_ROOT`. `--project-id ID --media NAME` reads a project's stored media (by name or ID). `--start` and `--end` (source seconds) pick a range; the default is the whole file, at most 30 minutes per run. The server can be closed. ffmpeg cuts the range to an MP4 for the command (an odd width or height is rounded down to an even one) and joins the picture and the matte into a VP9 WebM with transparency.
- **What it writes:** `AGENT_FILES_ROOT/cutouts/NAME.webm`, with no sound. The JSON has `cutout`, `source`, `start`, `end`, `duration`, `width`, `height` and `asset`, which goes into a draft `add` element as it is.
- **In the editor:** when the server has `BOPENCUT_CUTOUT`, right-clicking a video clip offers **Cut out subject**. The server cuts out the range of stored media the clip plays into `cutouts/clip-<hash>.webm` (the same range again replaces it). The cutout comes into Media and goes on a new track right above the clip, as a copy of it: the same timing, speed, transform, keyframes, effects and mask. The clip stays as it is. One Undo takes the track back; the cutout stays in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip trimmed, moved to other media or deleted meanwhile gets nothing on the timeline.
- **Lining up:** second 0 is `start` of the source. A clip that plays the source from `trimStart` T at timeline second S for D seconds: cut out `--start T --end T+D` and add the cutout at `start: S` on a new track right above the clip, with the clip's transform, speed and keyframes. Then put the text on a track between the two. Matting runs on every frame, so cut out only the range a clip plays.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 1800 s, `--timeout SECONDS`) leaves the earlier file unchanged. A matte of another length than the input fails the run, because it would not line up.

## Camera shake

Visual elements (video, image, text, sticker, graphic and compound clips) take a shake that is added on top of their own transform. Position, zoom and rotation keyframes stay as they are.

- `shake.intensity`: maximum offset in project pixels (0 = off). It is keyframable, so a hit can decay.
- `shake.frequency`: shakes per second, default 8.
- `shake.rotation`: maximum rotation in degrees, reached at the strongest intensity (the base value or the highest keyframe). When intensity is keyframed, rotation scales down with it.
- `shake.seed`: picks the pattern. The same seed always shakes the same way.

Typical settings:
- **Hit:** intensity 30, frequency 12, rotation 2, with intensity keyframes from 30 to 0 over 0.4 s (`keyframes:[{path:"shake.intensity",time:0,value:30},{path:"shake.intensity",time:0.4,value:0}]`).
- **Hand-held:** intensity 3, frequency 1.5, rotation 0.3 over a whole shot.

The settings are in the Transform tab of the properties panel. Preview and export render the shake the same way.

## Split layout (game on top, facecam below)

`{op:"split-layout", match:<a video clip>, facecam:{x,y,width,height}, split?, gameX?}` makes the vertical layout of stream clips from one 16:9 clip (root timeline, vertical canvas such as 1080×1920; a landscape project is refused, because a draft does not change the canvas). `facecam` is the facecam's part of the picture in fractions from its top left; find it with `get_frames` first. `split` is the game's share of the height, 0.3 to 0.8 (default 0.6). The clip itself becomes the game: it fills the top window with the whole height of the picture and keeps the sound. The window shows only part of the picture's width (about half at 0.6); `gameX` is where that crop starts, from 0 (the left edge) to 1, and by default it is centred or, when that would show part of the facecam, moved to the side away from it. A silent copy on a new top track, `agentId` `<the clip's agentId>~facecam` (returned as `facecam`), fills the bottom window with the facecam part. Each window is a rectangle mask locked to the canvas (`canvasLocked: true`: centre and size in canvas fractions), so the clip can later move or zoom behind it, for example to follow a face, while the window stays put. Transform keyframes on the clip are replaced; other keyframes and effects stay. The editor has the same as **Split into game and facecam (9:16)…** in a video clip's menu, which also makes a landscape canvas vertical. When a clip of a landscape recording new to the timeline lands in a vertical frame as it is (fit, with bars above and below), from an import or a draft, or the frame turns vertical under one, the editor shows the person a bar below the preview, once per recording in each project: **Fill the frame** (every clip of that recording still as it landed is sized to cover the frame, in one Undo step), **Game + facecam** (this dialog) or **Keep bars**. A clip the draft sizes, moves, masks or locks brings no bar.

## Following a face

**Follow the face…** in a video clip's menu asks for a click on the nose: the editor reads the clip ten times a second, follows the nose through the clip, and writes `transform.positionX/Y` keyframes plus a zoom. A click on a flat part of the picture (no detail to follow) is refused. The keyframes are ordinary and editable; one Undo removes them. Where the nose is not found (a hand in front, a cut), the clip holds still, and the editor says how much of the clip that was.

- **Behind a window** (the facecam of a split layout, which remembers its part of the picture in `reframe.facecam`): the window stays and the picture moves behind it, so the nose stays at the window's centre. The zoom is the least that keeps the nose centred for 95 % of the clip, from 1.15× up to 1.6× (a small facecam or a face that moves far needs more); beyond that, near the facecam's edge, the window stops and the nose moves off centre, so the window never shows the game.
- **Any other video clip** (one subject, such as a talking head): the clip fills the frame (no black bars) and moves so the nose stays at the frame's centre, as far as the picture reaches; near the picture's edge the nose moves off centre instead of showing an empty edge. A landscape clip on a vertical frame is not zoomed in further (it only moves sideways); a clip as wide as the frame zooms in 1.15× to have room to move. To turn a 16:9 talking head into a 9:16 Short, make a 9:16 Mix of it (or set the canvas to 9:16) and follow the face on each of its clips.

An agent does the same with `{op:"face-follow", match:<a video clip>, point:{x,y}, at?}`. `point` is the nose in the clip's picture, in fractions from its top left, as `facecam` is given; read it off a `get_frames` picture of the source. `at` is the root-timeline second where that is true (inside the clip; default its start). Before the draft runs, the editor reads the clip's frames and follows the point, as for a click. The op then sets the zoom and replaces the clip's position keys; its result has `follow`: `keys` (how many), `zoom`, `lost` (the share of the clip where the nose was not found) and `fills` (true when the clip fills the frame rather than moving behind a window). It works on a root-timeline video that is on the timeline before the draft. For a split layout, make the layout in one draft and follow the face in the next: the `<agentId>~facecam` copy that `split-layout` makes can be matched by that agent id. For a vertical version of a landscape talking head, make the Mix with `{op:"mix", name, width:1080, height:1920}` in one draft, then send the `face-follow` ops with that Mix's `sceneId`, one per clip of the speaker (a jump cut is a new clip; point at the nose in each). A point outside the facecam's part, a flat spot, or a clip whose frames cannot be read fails that op alone and says why. It is stale when the person moved, zoomed or keyed the clip since `basedOn`. With live sync on and no tab open, the server follows the point itself, reading the frames with ffmpeg; otherwise the editor does (a tab, or the hidden editor).

## Transitions

`{op:"transition", match:<the clip after the cut>, type, duration?, color?, easing?, params?}` adds a transition into the matched clip from the clip before it on its track (root timeline). The matched clip and its track must be visible. A continuation skips hidden outgoing clips. It is made of ordinary, editable parts (nothing is locked or baked, and the preview and the export render it the same way). `duration` is in seconds (default 0.5, at most 5, rounded to whole frames, at least 2 frames, and never longer than the clip it leads into). `easing` (as for keyframes: `linear` by default, `ease-in-out`, `[x1, y1, x2, y2]`, ...; not `bounce`) shapes each fade, slide or other move of it. In the editor, the person does the same from a clip's right-click menu (*Transition in*: a kind, a length and *Even* or *Smooth*; the picker at a cut also has a stylised kind's settings); choosing another kind or length there replaces the transition, and *None* removes its parts and a slide-in.
- `flash` (white) and `dip` (black, or `color:"#rrggbb"`): a full-canvas shape on the track "Transition flashes" just above the clip's track, centred on the cut, fading in to the cut and out after it (opacity keyframes; at the very start of the timeline it starts at full strength).
- `crossfade`: the end of the clip before continues for `duration` on a track "Transitions" just above the clip's track (a video track, or a text or graphic track for a title or a shape): a copy that starts where the clip before was cut, starting as the clip ended (its animated opacity, position and volume at its last frame), with an opacity keyframe to 0. Of clips ending at the cut, the one drawn on top is continued. The clips themselves do not move. It needs footage after the end of the clip before; with less than `duration`, the transition is as long as the footage allows (the result has the `duration` used), and with none it fails (use `flash` or `dip`).
- `slide-left`: the same continuation slides out to the left (position keyframes) while the matched clip slides in from the right (position keyframes on it; refused when it already animates its position). `slide-right`, `slide-up` and `slide-down` do the same the other ways (up and down move `transform.positionY`, by the canvas height).
- `whip`: a `slide-left` whose continuation also blurs as it goes: a Blur effect of its own, after the clip's effects, its intensity keyed from 0 to 60.
- `blur`: the continuation fades out while it blurs (its own Blur effect, intensity from 0 to 50).
- `zoom-in` and `zoom-out`: the continuation fades out while it grows to 1.6× or shrinks to 0.5× its size as it ended (scale keyframes). `spin`: it fades out while it turns 180° and shrinks to 0.4×. The matched clip does not move.
- `wipe`, `circle`, `cross-zoom` and `glitch` (the editor's *Stylised* kinds): the same continuation, but nothing moves. The preview and the export draw it together with the matched clip through the kind's shader, where the matched clip is drawn (each clip keeps its own crop, position, effects and mask; a circle stays round on a vertical frame). `params` sets the kind, as in the table; an unknown key, or a value out of range or not in the list, fails the op, and the error names the valid ones. The result has the `params` used. The part keeps them as `transition.<key>` params and its curve as `transition.curve` (`linear`, or `x1,y1,x2,y2`); it reaches its end on the part's last frame, also after a trim shortens the part. When the matched clip draws nothing at a frame (its footage not loaded yet), the continuation fades out over it as a crossfade does.

| type | params (default) |
|---|---|
| `wipe` | `direction`: `left`, `right`, `up` or `down`, the way the edge travels (`left`); `feather`: softness of the edge, 0 to 100 (20) |
| `circle` | `direction`: `open` (the matched clip grows from the centre) or `close` (`open`); `feather`: 0 to 100 (30) |
| `cross-zoom` | `intensity`: 0 to 100 (40) |
| `glitch` | none |

- The continuation kinds (all but `flash` and `dip`) need the clip before and footage after its end, as `crossfade` does. Each move takes `easing`.
- The result has `type`, `duration`, `shortened: true` when the transition is shorter than asked (the footage the clip before has left, or the matched clip's own length), and the address of the added part (`element`). Its agentId is `<agentId of the clip>~<type>`. A transition is refused if a part with that agentId already exists. A transition at another cut reuses the track just above when it has that name and kind, is visible and free there and, for video, muted (not muted, for a continuation with sound).
- Sound: a continuation (every kind but `flash` and `dip`) keeps the sound of the clip before when that clip plays its own: a video with its source audio on, not muted, on a track that is not muted, and without a `fadeOut` of its own. It then plays on under the next clip and fades out over the transition (`fadeOut` the part's length, on a "Transitions" track that is not muted). Otherwise the part is silent. The next clip's sound is not changed, and `flash` and `dip` change no sound (use `fadeIn`/`fadeOut` on audio clips).
- The parts belong to the matched clip: each stores its id (`transitionOf` in the snapshot), and edits to that clip, in a draft or in the editor, carry over in the same step (one Undo takes back both). Deleting the clip deletes its parts. Moving it, or trimming its start, moves them by as much, unless the same edit moved the part itself; a part moved before 0 s loses what would be there. A part never runs past the clip's end: a clip trimmed shorter cuts its parts there (pieces split off the clip in the same edit count as the clip, so a split inside a transition leaves it whole), a clip trimmed to the playhead passes its parts to the piece that is left, and a clip a `replace` op swaps passes them to the new clip. Hiding the clip, or its track, hides its parts in the preview and the export. Locked parts stay as they are. A continuation (any kind but `flash` and `dip`) also stores the clip before the cut, whose footage it goes on showing (`transitionFrom` in the snapshot). Deleting that clip, or moving its end off the cut (a trim or speed change that leaves a gap), removes the part. Trimming its end or changing its speed while it still ends at the cut (ripple editing, Premiere's ripple trims) makes the part go on from the clip's new end at its speed, for as long as its footage lasts (a part that gets shorter still makes its whole move). A split, a freeze frame or a range cut inside that clip passes the link to the piece at the cut. The part also starts from how the clip now looks on its last frame: a change to the clip's own values or keyframes there (opacity, position, size, turn, volume) carries over, apart from a value the same edit set on the part itself; its animation presets do not. Edits to the clip after the cut alone (moving it, trimming its start) still only move the parts. A flash or dip does not depend on the clip before. Parts from before the links follow by their agentId (`<agentId of the clip>~<type>`), and a crossfade or slide from before `transitionFrom` finds the clip before by its footage (same file, ending at the cut on the clip's track, playing up to where the part starts). Copying, cutting or duplicating a clip takes its parts along, linked to the copies; a continuation only goes when the clip before it is copied too. A part copied by itself is a plain clip and follows nothing.

### Animation presets

`animate:{in?, out?}` on an element (bundles, draft `add`), or the draft op `{op:"animate", match, in?, out?}`, gives a visual clip an in and an out animation. Each side is a preset name or `{type, duration}` (seconds, 0.05 to 10):
- in: `fade` (0.3 s), `pop` (grows past its size and settles, 0.35 s), `impact` (comes down from 1.6x and lands, 0.25 s), `push` (a slow push in: shown from the first frame, grows from 0.92x to full size at an even pace that eases out, 1 s; set it to the clip's length for a zoom through the clip, its last tenth at full size; meant for text and other clips smaller than the frame, as a video that fills the frame shows what is behind its edges early on), `blur` (from blurred, 0.4 s), `typewriter` (text only: the letters appear in reading order, 1 s), `letters` (text only: the letters rise and fade into place one after another, 1 s), `words` (text only: the same a word at a time, 0.8 s), `scramble` (text only: random letters in the letters' places settle into the text in reading order, changing 20 times a second, 1 s).
- out: `fade` (0.3 s), `fall` (drops a quarter of the canvas and tips over 8°, 0.5 s), `dissolve` (blurs, grows a little and fades, 0.5 s).
- `none` removes that side's preset.

A preset is a setting of the clip (the params `animation.in`, `animation.inDuration`, `animation.out`, `animation.outDuration`; `"none"` for no preset; also in the editor's Animation tab), drawn on top of the clip's own opacity, transform and effects; the clip's keyframes are never changed. Raw `params` with these keys (`set`, elements) are checked like `animate`. An in preset runs from the clip's start and an out preset up to its end, so trims and speed changes keep them in place; when both would not fit, both are shortened alike and leave the clip whole for a moment (so an in preset completes on a drawn frame). A split keeps the in preset on the left part and the out preset on the right part (like audio fades); ungrouping a trimmed compound clip drops the preset of a side that was cut off; copies keep both. A transition's continuation starts as the clip looked at the cut (presets included) and has no presets of its own. The selection box in the preview shows the clip's own position, not the preset's motion.
- `typewriter` is for text: the letters appear in reading order (right-to-left text from its right edge); a line mixing both directions appears whole once typed; underlines appear with the whole text. The text param `typewriter` (0 to 1, keyframable) does the same by hand.
- `letters`, `words` and `scramble` are for text: each letter or word stays where it is in the finished text, a line with right-to-left letters comes in as one piece (it is not scrambled), a per-line box grows as its letters come in and a per-word box comes in with its word's first letter, and underlines appear with the whole text. Caption words a trim cut off take none of the preset's time. Scramble's random letters are taken from the text's own letters and fitted into each letter's place; a frame shows the same letters in the preview and in an export. While the `typewriter` param is below 1, the typewriter decides what is shown and these presets wait.
- The op's result has `animate:{in, out}` (each `{type, duration}` or null). With `basedOn`, the op is stale when the user changed a side it sets since the snapshot.

## Freeze frames

`{op:"freeze", match:<a video clip>, at, duration?}` holds the clip's frame at `at` (root timeline seconds, put on the nearest frame, inside the clip) for `duration` seconds (default 2, at most 60, whole frames), like **Freeze frame** in the menu under the arrow beside the timeline toolbar's Split. The clip is split at `at`, a still of that frame (read from the clip's own media, after its trims and speed, and saved as image media named `<clip> freeze <seconds>s.png`) holds there, and the rest of the clip plays after it. The still keeps the clip's look at that moment (transform, opacity, effects and masks, with keyframed values fixed there) but has no sound and no in or out animation.
- What starts at or after `at` on the clip's track moves right by `duration`. With ripple editing on in the editor, every track does; with it off, other tracks (voice, captions) stay, so plan a matching gap or `cut` if they must stay in sync.
- The still's agentId is `<agentId>~freeze` and the part after it `<agentId>~after`, numbered (`~freeze2`, `~after2`, …) when taken already (at the clip's first frame there is no part before, and the clip itself plays after the still).
- The frame is read before the timeline changes, like an asset: if it cannot be read, nothing in the draft is applied. If the clip changed meanwhile so that `at` no longer shows that frame, the op fails (resend).
- A locked clip is refused (`locked:`); with `basedOn`, a clip the user changed since the snapshot is left alone.
- The result has `at`, `duration`, `sourceTime` (the moment of the file frozen), `element` (the still) and `after`.

## Splitting into shots

`{op:"split-shots", match:<a video clip>, sensitivity?, shortest?, skip?}` splits a root-timeline video clip where its picture changes to another shot, one clip per shot, like **Split into shots…** in a video clip's menu. Before the draft runs, the editor reads the clip's frames (small and grey, after its trims and speed), or the server does with ffmpeg when it applies the draft itself; the op then splits at what was found.
- A frame is a cut when it changes enough and by several times as much as the frames around it, so pans and fast motion are not cuts; a flash that goes back to the same picture within a quarter second is not one either. Fades and dissolves are not found.
- `sensitivity` is 0 to 100 (default 50): higher finds fainter cuts. `shortest` is the shortest shot in seconds, 0.1 to 10 (default 0.5): of two cuts closer than that the bigger change stays, and no cut is made that close to either end of the clip. `skip` is a list of root-timeline seconds: a cut within a frame of one is not made. To check the cuts first, look at frames around them with `get_frames`, then send the op with `skip` for the wrong ones.
- The parts keep the clip's name, end to end; the first keeps the clip's id and agentId, the later ones get `<agentId>~shot2`, `~shot3`, … (numbered further when taken). The first part keeps the fade in and the last the fade out. Captions and transitions linked to the clip follow the parts. Nothing else moves.
- It works on a video clip that is on the timeline before the draft, not one an earlier op of the same draft moved, trimmed or sped up (the op fails: split it in a draft of its own). A locked clip is refused; with `basedOn`, a clip the user changed since the snapshot is left alone. Settings out of range, or frames that cannot be read, fail the op alone and say why.
- The result has `found` (cuts found before `skip`), `cuts` (the root-timeline seconds it split at) and `parts` (each part's address, in order). With no cut found, the clip stays whole and `parts` is the clip.

## Quote cards (native, editable)

A quote card is a rounded box with a frame, a small source label, and two or three bold lines in different colors. Build it from native text so the person can edit it. Never draw it as a PNG.

- **The card:** one text element.
  - Make it a `caption`, so words can take a second color (word times must not overlap, but without `caption.reveal` or active highlighting they change nothing on screen): words with `highlight:true` take `caption.highlightColor`, and the rest take `color`.
  - Line width: `caption.maxWidth`.
  - Bold: `fontWeight:"bold"`.
  - All caps without retyping: `textCase:"upper"` (or `"lower"`; `"none"` shows the text as typed). The typed text is kept, and word times and highlights still match.
- **The box:** set these params on the same element.
  - `background.enabled:true`, `background.color` (the fill, or `transparent` for a frame only);
  - `background.cornerRadius` (0 to 100, % of the shorter side);
  - `background.paddingX` and `background.paddingY`;
  - `background.borderColor` and `background.borderWidth` (canvas pixels, drawn inside the box's edge; 0 for none).
- **How it fits:** the box sizes itself around the text, so it grows and shrinks when the person edits the words.
- **The label:** a second, small text element just above the box's top edge, in the same `group` as the card, so they move together.
- **A third color:** put that line in its own text element under the first, without a box, inside the same group.

```json
{"op":"add","track":{"name":"Cards","type":"text"},"element":{"agent_id":"quote-1","name":"Quote","group":"quote-1","start":12,"duration":4,
  "caption":{"text":"Harga naik 30% dalam setahun","words":[{"text":"Harga","start":0,"end":0.8},{"text":"naik","start":0.8,"end":1.6},{"text":"30%","start":1.6,"end":2.4,"highlight":true},{"text":"dalam","start":2.4,"end":3.2},{"text":"setahun","start":3.2,"end":4}]},
  "params":{"fontSize":7,"fontWeight":"bold","color":"#ffffff","caption.highlightColor":"#ffd400","caption.maxWidth":800,
    "background.enabled":true,"background.color":"#101828","background.cornerRadius":12,"background.paddingX":48,"background.paddingY":40,
    "background.borderColor":"#ffd400","background.borderWidth":6}}}
```

## Lottie animations

Lottie JSON (exported from After Effects with Bodymovin, or from LottieFiles) and dotLottie (`.lottie`) files import like pictures, from the Media panel, a drop or a draft asset with `type:"image"`. A clip of one is a picture clip: position, scale, rotation, opacity, keyframes, effects, masks and trims work as on any image.

- **Length:** a new clip is as long as the animation. Make it longer and the animation plays again from its start; a split clip's later part goes on where the first part stopped.
- **Drawing:** every frame is drawn from the file for the time shown, at the size it is shown (larger where the clip is scaled up, up to 4096 pixels on the longest side), so the shapes stay sharp and preview and export show the same frame. A 30 fps animation is drawn between its frames on a 60 fps timeline. Transparency is kept.
- **The player:** dotLottie's player (MIT, ThorVG in WebAssembly) loads with the first Lottie a project draws. The editor serves its WebAssembly itself (`/api/lottie/player.wasm`), so nothing is fetched from the internet. Expressions in a file run inside that module, not as page scripts. A dotLottie with several animations plays its first one. Sound inside a dotLottie is not played.
- **Refused at import, with the reason:** a `.json` file that is not a Lottie animation (`This file is not a Lottie animation`), a file the player cannot read (`The Lottie animation could not be read`), and a file over 64 MB (`The Lottie animation is larger than 64 MB`).

```json
{"op":"add","track":{"name":"Overlays","type":"video"},"element":{"agent_id":"confetti","name":"Confetti","asset":{"path":"lottie/confetti.lottie","type":"image","name":"Confetti"},"start":3,"duration":2}}
```
