# place

Where clips are in the picture, and what the handles in the preview do. Each message works on one `"clip"` or on a list of `"clips"`, all of them or none, as one step that undo takes back. A clip goes by its id or by the name an agent gave it.

- **Places** are canvas pixels from the middle of the frame, x to the right and y down, and turns are degrees clockwise. They say where a clip is *seen*, also when it goes with another one.
- **Points** in a picture go from 0 to 1, across and down the whole picture of the file.
- **`"at"`** is a second of the timeline. A setting with keyframes gets one there; the others get a plain value. Without it, or when the clip doesn't show then, all its keyframes go along.

| Message | Fields |
|---|---|
| `place.kinds` | A line for each message |
| `place.read` | Where clips are; without a clip, all that shows at `at` |
| `place.set` | `x`, `y`, `scale`, `scaleX`, `scaleY`, `turn`; from where it is `dx`, `dy`, `times`, `turnBy`; `width`, `height` in pixels, or up to 5 as a share of the frame. In a 3D scene also `z`, `turnX`, `turnY` |
| `place.reset` | Only the clips: they go back to the middle, at their usual size and upright, without the keys that moved them |
| `place.align` | `to` (`left`, `right`, `top`, `bottom`, `center`, `center-x`, `center-y`, or two of them), `within` (`frame`, `safe`, `clips`), `margin`, `safe` |
| `place.spread` | `way` (`across`, `down`), `gap` |
| `place.fit`, `place.fill` | For `fill`: `point`, and `part` (`top`, `bottom`, `left`, `right`, `whole`) for a half of the frame, cut off there; `area` (`[left, top, width, height]`, shares of the picture) in place of `point` shows no more than that box. A clip over a half stays so without `part`. Keyframes for place and size go along, so a zoom stays one |
| `place.people` | `media`, `people` (each `name`, `point`, `said`), `shortest`, `closer` (1 to 4 times larger than the frame needs, for a picture of the frame's own shape): cuts the clips of a recording where another one begins to speak and fills the frame with who does. A turn that would show for less than `shortest`, until the next one begins, is cut too, but doesn't get the picture; a word while another one goes on is no turn |
| `place.halves` | `face` (a box as `[left, top, width, height]`), `media`, `game` (a box), `side` (`bottom`, `top`), `share` (of the height for the game, 0.3 to 0.8; without it a clip keeps its own, a new one gets that of the others, and the first ones a half), or `clips`: each clip of the recording on the main track gets one part and a second clip with the face of the same moment gets the other, right above the main track and without its sound. Whatever is done to a clip afterwards, by anybody, its second clip follows in the same step (`follow_faces`, called by `core`): a cut, a trim, a move, another speed, a copy, hiding and taking away. One that was given other times of its own stays as it is, and one that was taken away does not come back. Sent again, clips that came in later get theirs, and what was set on the others stays, unless the box is another one. A clip that shows only a box of its picture stays, and is named in `stay` |
| `place.face` | `seen` (where the nose is in the frame at the second `at`, `[x, y]` as shares) or `point` (the same in the picture of the file), `alone`; `path`, what was measured. The clip gets keys for its position and one size that keep the nose in the middle. See "A face in the middle" |
| `place.mirror` | `way` (`across`, `down`) |
| `place.crop` | `left`, `top`, `right`, `bottom` as shares; for an image `shape` (width by height) and `fit` (`cover`, `contain`); `off`. A still clip over a half of the frame stays over it when an agent sends the sides: what they leave of the picture fills the half |
| `place.order` | `to` (`front`, `back`, `forward`, `backward`), or `above`, `below` with a clip |
| `place.put` | `on` (a clip; without it the frame), `point`, `its`, `width` (up to 5 times the width of the other picture, or pixels), `attach`; or `beside`, `side`, `gap`. Two points in `point` and `its` set size and turn |
| `place.go` | `to` (`[left, top, width, height]`, shares of the frame; with several `clips` one for all, or a list of them), `at` or `after` (seconds from the start of the clip), `seconds` (0.4), `ease`. The clip leaves then and is whole in that box, as large as goes, `seconds` later: keys for its position and size |
| `place.copy` | `to`, `what` (`all`, `place`, `effects`) |
| `place.attach` | `to` (a clip, or `controller`) |
| `place.detach` | `clip` or `clips` |
| `place.follow` | `video`; `point` (`[x, y]` at the second `at`) and `box` (`[width, height]`), or `points` (`[second, x, y, size, turn]`, or `[second]` where the point isn't seen); `on`, `size`, `turn`, `from` |
| `place.reverse` | `on` |
| `place.swap` | `media`; `clip`, `clips`, or `file` (or a file's id as `clip`) for every clip that shows that file; `from`, `fit` (`slow`, `short`), `captions` |
| `place.stabilize` | `on`, `strength` (`light`, `medium`, `strong`), `edges` (`false`: does not zoom in to hide them); `shake`, what was measured |
| `place.drag` | `dx`, `dy`, or the pointer's `from` and `to`; `line` for straight on |
| `place.resize` | `handle` (`top-left`, `right`, ...), `from` and `to`, or `times` |
| `place.turn` | `by`, or `from` and `to` |
| `place.panel`, `place.press`, `place.typed` | See `contracts/features.md`, "A panel". For the page, not for agents |

`drag`, `resize` and `turn` take what a clip is grouped with along, unless `"alone":true`. `"snap":8` lets them stop at the frame and its middle from 8 pixels away (degrees for `turn`), `"safe":true` or a box of shares adds the safe part of the frame, and `"others":true` other clips. The answer's `lines` are what to draw.

**Captions stand as one.** `captions.blood`. With `"captions":true`, as the editor sends it, `drag`, `resize` and `turn` of one caption take the others of its track along, and so does the tab: the same way, the same number of times as large, with their lower edges still in one line. Not along go one that a person changes by itself (`text.alone`), and those that are locked, hidden or have keyframes for their place. Of several that are selected only those go (`"among"` has their ids), also when only one of them is seen now, has to change or is not locked.

**A drag in a host.** Send every step of the drag with the project as it was when the drag began, and the whole way of the pointer. The edits of the answer replace those of the step before. An answer without edits (`Says`) means that nothing moves: the clips are back where they were.

**Sizes.** A project doesn't say how large a file is, nor how large a text is drawn. The server adds the sizes of the files itself (`wants.txt`), so an agent sends none. Another host adds them to the message: `"sizes"` has the pixels of a file by the id of the media, or the size of a text at scale 1 by the id of its clip; `"areas"` the part `[left,top,right,bottom]` of a clip that has something in it, for a compound clip that is mostly empty. Where a size is needed and missing, the refusal says which one to send.

**The tab.** `panel.blood` says what stands in the settings of a selected clip: scale, position, rotation and opacity, each with its keyframe at the playhead; fitting the frame, filling it or a half of it; a game above and the face below, with a box drawn in the whole picture (`web/halves.js`, `place.typed` with the key `halves`); lining up, mirror, layers, and behind "more" crop, width and height, and the speed. `press.blood` does a press with the messages above, as one step of a person; the speed goes by the rules of `timeline`, as `agent.speed` does. The page gets the sizes of the files from the server. For a text, whose size only the page knows, it can send `"sizes"` along; without it a text lines up with the middle only.

**A point that has to be measured.** `place.follow` with a `point` and no `points` changes nothing yet. It answers

```json
{"needs":["path"],"clip":"hat","video":"v1","media":"take-1","from":3,"to":9.5,"at":5,"x":0.4,"y":0.2,"width":0.1,"height":0.2,"send":{"do":"place.follow","scene":"s","clip":"hat","video":"v1","at":2}}
```

With `from` there is also `"known":{"at":4.9,"x":0.31,"y":0.22}`: where the thing was last, by the keys that stay. It is looked for by how it looked there, near the click, so its size and turn go on.

`from`, `to` and `at` are seconds of the file `media`, `x`, `y`, `width` and `height` shares of its upright picture. Who measures it sends `send` again with `"path"`: rows as those of `points`, with the seconds of the file. The way from there to the timeline (trim, speed) is this package's.

**A face in the middle.** `face.blood`. `place.face` with where the nose is changes nothing yet, and answers as `place.follow` does, with `"face":true` and, where only a part of the picture may show, `"area":[left,top,width,height]`: what is followed then is a face, and only in that part (`web/measure/README.md`). With the rows in `"path"` it is one step.

- A clip over a half of the frame is seen in that half as before, through a mask that stands still, and its picture moves behind it. That of `place.halves` shows no more than the box of its face: the zoom is the least with which the nose is in the middle for 95 % of the time, from 1.15 to 1.6 times what fills the half, and near the edge of the box the nose goes off the middle.
- Any other clip fills the frame. It is enlarged only when it has less than 15 % of its width to move across. A crop stays, and nothing beyond it shows.
- The other clips on the track that play the same file at the same size go along with one zoom: they are what cuts left of one clip. Those that are locked, cropped otherwise or in another half stay, and for an agent those that a person placed. One in which this face is nowhere is another shot and stays too, so that each shot can have its own click. They are in `skipped`. `"alone":true` follows only the clip that is named.
- Where the face is nowhere the picture stands still, and jumps to where it is seen again. `lost` has those seconds, `lostShare` their share, and `told` says it to the person. For less than a quarter of a second it goes straight on.
- The way is made calm with a bell curve of 0.07 seconds, which does not reach over a jump, and gets as few keys as keep it within 1.2 pixels.
- A person picks **Follow the face…** in the menu of the clip, among the quick tools or in the tab, and clicks the nose (`web/nose.js`). The click comes as `typed` with the key `face`, or `face:CLIP` from the menu.

**Backwards.** The clip plays its own file from the other end, so nothing is made or waited for. The setting `place.back` marks it (`timeline/back.blood`), and `picture` reads the file accordingly. The length of the file has to be known.

**Follow a point.** For one selected clip with a video under it (or over it) at the playhead, `point.blood` offers the part `pick` with the id of that video in `clip`. A click comes back as `typed` with "x y" from 0 to 1, and the answer is that of `place.follow`: what to measure, and the message to send then. "Let go of it" detaches it. Where the point was not seen, the tab has a button for each part, which takes the playhead there, and the clip on the timeline has a line at its foot. "Click it again" is a click for the same thing: from where it was lost when the playhead is in such a part, else from the playhead on. What was before stays.

**Steady.** No other file is made. `place.stabilize` on a video that was not measured yet changes nothing and answers

```json
{"needs":["shake"],"clip":"clip","media":"film","from":4,"to":10,"send":{"do":"place.stabilize","scene":"s","clip":"clip","strength":"medium","edges":true}}
```

`from` and `to` are seconds of the file, a second more than the clip plays on both sides. Who measures sends `send` again with `"shake"`: a row `[seconds of the file, x, y, turn, scale]` for each picture, how it moved since the one before, or `[seconds]` where nobody knows. A single row like that is a cut to another scene, several within half a second are a flash. The clip keeps this way of the camera, so another strength needs no measuring, nor does a clip that was split, trimmed to less, slowed down or turned around.

`smooth.blood` works out how each picture has to be moved: a bell curve of up to 0.3, 0.6 or 1.2 seconds over the way, less where the camera swings, so that the picture is enlarged at most 1.08, 1.14 or 1.25 times. One zoom is for the whole clip. `picture` puts the move of the picture that is shown into the look, as the effect `steady`: `x`, `y` (shares of the whole picture of the file, to the right and down), `turn` (degrees clockwise) and `scale`, both about its middle and before the move. It comes after `erase` and before all other effects; what the moved picture doesn't cover is empty. A point that is followed (`place.follow` with `path`) is put where the steady picture has it; one that was followed before the clip was made steady has to be picked again.

**Another file.** `swap.blood`. A clip shows another file and keeps its place, length, speed, direction, settings, keyframes and transitions. The kind, length and size of the new file come with the message.

- *Which part.* From second 0 of the new file, or from `from`. A clip that goes backwards ends there. With `file` it is the same recording made anew: each clip keeps the part it had, and its captions and what follows a point of it stay. Locked clips are listed under `locked`.
- *Too short.* Refused, with the seconds there are and what works: a smaller `from`, `"fit":"slow"` (down to 0.6 of its speed), or `"fit":"short"`, which ends the clip sooner. A person's own choice does the last by itself, and says so.
- *What goes with what.* A video and an image take each other's place; the video comes muted then, and one that was heard before is heard again when it comes back. A sound clip takes a sound or the sound of a video. An image for a sound, a sound for a picture, a text, a shape, a compound clip and a 3D model are refused with what to send.
- *Size.* A picture of another shape covers what the old one covered, the frame or its half. A smaller one gets the same area. One that lies in the frame as it came in stays so.
- *What was made for the old file.* Its captions go, but not while its sound still plays in a clip of its own, nor with `"captions":true`. Its cutout, steadying and beats go. What stood by a point of it stands still where it was. The sound taken out of it goes on, or changes along when it is named in `clips`. A drawn mask and keyframes for the place stay, and `warnings` says to look at them. Whatever is lost is named there.
- *Whose.* The file is a setting like others: one that a person chose is changed only with `"over":true`. A story that is made again keeps it (`story/own.blood`).

**Refusals.** An agent gets the line that names the field and what to send. A press in a panel (or any message with `"lang"`) gets a few plain words in that language: `animation/plain.blood`, and `told` behind a refusal.

`"over":true` changes what a person set on an agent's clip. `"person":true` is for the interface: the step leaves the marks of a person.

## Guides

`guides.txt` has a short text for each topic, as an agent reads it, with lines that run as they stand (`guide_tests.blood` sends each of them). What people ask for most:

| Wish | Message |
|---|---|
| The title at the bottom, clear of the player's buttons | `{"do":"place.align","clip":"title","to":["center-x","bottom"],"within":"safe"}` |
| The photo over the whole frame, around a face | `{"do":"place.fill","clip":"photo","point":[0.68,0.38]}` |
| The game above, my face below | `{"do":"place.halves","media":"talk","face":[0.75,0.65,0.23,0.3]}` |
| A hat on a head | `{"do":"place.put","clip":"hat","on":"photo","point":[0.4,0.2],"its":[0.5,0.9],"width":0.3}` |
| Bring it to the front | `{"do":"place.order","clip":"photo","to":"front"}` |
| Play it backwards | `{"do":"place.reverse","clip":"take"}` |
| Show another file here, as long as before | `{"do":"place.swap","clip":"take","media":"market"}` |

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Place, size and turn of one or several clips, by numbers or from where they are | numbers set where clips are, and undo takes a step back |
| A changed value on a setting with keyframes | a setting with keyframes gets one at the second asked for, and goes along as a whole without one |
| Mirrored and stretched stay so; widths | a mirrored clip stays mirrored, and a width can be a share of the frame |
| Aligning with the frame, its safe part, or each other | clips line up with the frame, its safe part, and each other |
| Spreading | clips get the same room between them |
| Fill (#2286): around a point, just large enough, no corner bare | a photo fills the frame around a point; no corner of the frame is bare, however the photo lies |
| Fill with own keyframes for the size | a photo that grows covers the frame at its smallest |
| Game above, face below, for a whole cut; again after a change | `stream_tests` |
| A clip that zooms or moves takes its keyframes along, into a half too, and never shows a bar there | a photo that zooms goes to a half with its zoom |
| Fill is refused for other kinds, clips that go with another, keyframes for the turn, 3D | what can't fill the frame; in a 3D scene a clip lies in the plane of the one it is on |
| Fit | fit shows all of a clip |
| Mirror | mirroring turns a clip over where it is, and twice brings it back |
| Crop, and the box of an image | a crop cuts the sides off, and off brings them back |
| Reset | reset puts a clip back, without the keyframes that moved it |
| Order of layers | clips go to the front and the back, one layer at a time, and next to another |
| Placing by a point (#2284) | a clip goes on a point of the frame; a clip on a point of a photo stays on it |
| A clip that is on another one already | a clip that is on another one already can be put elsewhere on it |
| Two points on two (#2286) | two points on two set the size and the turn |
| A clip that moves or grows in | a clip that moves or grows in is put as a whole |
| Beside another clip | beside another clip, with or without going along |
| Warnings and refusals of placing | what may not be meant is said; what can't be put |
| Placing in a 3D scene (#2284) | in a 3D scene a clip lies in the plane of the one it is on |
| Settings of one clip on others | settings go to other clips of the kind, and what has keyframes keeps them |
| Dragging, straight on, with keyframes | a drag moves clips, keyed at the playhead; a drag goes on from where it began: the last step is all that counts |
| Groups, locked and hidden clips | clips of a group move together, but for one that is alone, hidden or locked |
| Snapping while dragging | a drag stops at the frame, its middle, and other clips; a mirrored clip stops as its size says, and several go the same way |
| Corners and sides | a corner sizes both ways, a side one, and the middle stays; a size stops at a line, for a turned side near the pointer |
| Several clips together | several clips are sized and turned around the middle of them all |
| Handles with clips in and outside of the playhead | a clip that shows gets a key, one that doesn't goes along as a whole |
| Turning, 90° steps | a turn stops upright and lying, and only changes the turn |
| A compound clip that is mostly empty | the middle of what shows stays, not that of an empty frame around it |
| Handles on a clip that goes with another | a clip that goes with another one is dragged to where the pointer is |
| Attach, detach, controller | an attached clip stays where it is seen, and goes along from then on; a controller moves the clips that go with it |
| Following a point, few keyframes, dragging it, letting go | a clip stays by a point of a video, with few keyframes; a point that is not measured yet, and its way in seconds of the file; on the point, growing and turning with it |
| The point is covered | a clip waits where the point is lost, and jumps to it when it is back |
| Pick the point again | a new pick goes on from a second and leaves what was before; picked again, a clip goes on as large and as turned as it was where the point was lost |
| The parts in which the point is lost: in the tab, on the clip, and picking it again there | the parts in which the point is lost are listed, and a click in one goes on from where it began |
| A face in the middle: what to measure, a tall frame, a small camera over a game, lost and found again (#2271), pieces, refusals, the click | `face_tests` |
| Reverse | a clip plays its own file backwards, and forwards again |
| Another file in a clip, in one or in all clips of a file; too short; other kinds; size; captions, sound, cutout and points of the old one; a person's choice | `swap_tests` |
| Stabilize: what to measure, strengths, edges, off, cuts and flashes, a swing | `steady_tests` |
| Locked clips, a person's changes, settings that follow | a locked clip, and what a person set on an agent's clip; a setting that goes as that of another clip is not changed here |
| Whatever is sent, nothing breaks, and undo gives the bytes of before | an odd message is answered with a line, and never with a step that can't be made; steps in any order can all be taken back |
| The sizes of files that the server adds are enough | the sizes of the files that the server adds are enough, and those of the caller go first |
| A field of the wrong kind is refused, and never read as if it were absent | a field of the wrong kind is refused by its name, and never passed over |
| The tab for place and size: what it shows, and each press | `panel_tests` |
| Of a camera, a light and the ground of a 3D scene only what does something to them, a camera's turn where it came with one; no layers in a 3D scene | `panel_tests` "a camera, a light and a ground show only" |
| The speed drawn as a line: x is the part of the file that plays, y 0 is 0.1x, 0.5 is 1x, 1 is 10x | the speed is a line that is drawn |
| The line where a clip is faster than that | a clip faster than the line can show stays as fast where the line is not touched |
| The slider of the speed: 0.1 to 100, 1 to 10 in its middle third, and from where on there is no sound | the slider of the speed goes by factors to a hundred |
| Following a point from the tab | a click in the video asks for the way of that point |
| Refusals say what to send | a wrong message is refused with one line that says what to send |

In `timeline`: keyframes at the playhead, loops, sizes that never go through nothing, and clips by a point of a video, in `placing_tests.blood`.

Not here:

- Measuring a point or the shake of a camera, and looking at files side by side (#2284): they read pictures, which no package can.
- The handles of masks, and sizes of a text by its font: those are of the packages for looks and text.
