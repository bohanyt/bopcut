# animation

How things move. Each message works on one `"clip"` or on a list of `"clips"`, all of them or none, as one step that undo takes back. A clip goes by its id or by the name an agent gave it. Times are seconds from the start of the clip, and one outside the clip is refused with what to send. In a list of keys those are left out, and `warning` says which.

| Message | Fields |
|---|---|
| `animation.kinds` | A line for each message, curve and animation. With a clip: its settings that can move, and their values |
| `animation.read` | What moves on the clips |
| `animation.keys` | `set` (a setting or a list), `keys` (`[seconds, value, curve]` or `{"set","time","value","ease"}`), `ease` for all; or `from`, `to`, `at`, `seconds`. `replace`: the keys of these settings go first. `window`: those between the first and the last sent go |
| `animation.set` | `set`, `value`; `at` when the setting has keys |
| `animation.move` | `at` and `to`, or `by`; `set`, `from`, `until` pick keys |
| `animation.copy` | `to` (clips), `at`, `set`, `from`, `until` |
| `animation.delete`, `animation.clear` | `at` (a time or a list) or `from` and `until`; `set` |
| `animation.tune` | Other numbers for what moves settings already: `amount`, `seconds`, `perSecond`, `seed`, `past`, `settle`, `mirror`; `set` |
| `animation.marks` | For the interface: keyframes picked on the timeline, by setting and tick. `does`: `move` (`by` ticks), `delete`, `ease` (`ease`) with `marks` as `[path, ticks]`; `paste` with `at` and `list` |
| `animation.ease` | `ease`: a name or `[x1,y1,x2,y2]`; `set`, `at` |
| `animation.animate` | `in`, `out` (a name, or `{"type","seconds"}`), `inSeconds`, `outSeconds`; `"none"` takes one off. `cursor`: a bar after the last letter of a text while it is typed |
| `animation.sway` | `how` (`float`, `rock`, `pulse`), or `set` and `amount`; `seconds` for a round |
| `animation.wiggle` | `set`, `amount`, `perSecond`, `seed` |
| `animation.loop`, `animation.spring` | `set`; `mirror`; `past`, `settle` |
| `animation.follow` | `set`, `to`, `their` (the setting there), `amount`, `offset`, `delay`, `step`, `keep`, `at` |
| `animation.stop`, `animation.bake` | Ends what moves by itself, or turns it into keyframes; `set` |
| `animation.shake` | `kind` (`hit`, `hand-held`, `off`), `at`, `intensity`, `frequency`, `rotation`, `seconds`, `seed` |
| `animation.blur` | `on`; `shutter` for the project, a person's |
| `animation.held` | `like` (`calm`, `walk`, `run`, `jolt`, `none`), `strength` from 0 to 2, `smooth` from 0 to 1, and for a jolt `at`, a second of the clip; `fill` zooms in as far as it takes for no edge to show; or `video` with `start`, `seconds` and `curve` as the cameras of a 3D scene do in `model.camera` |
| `animation.zoom` | `clip`, `from` and `seconds` of the timeline, or both: one clip, everything below the texts, or one clip for a while in its own place; `amount` in percent, `x`, `y` the point that stays where it is, in percent of the frame (without them the middle of what shows of the clip, or of the frame), `ease` in seconds or `slow` (all along the clip; without `clip` and times all photos of the main track that have no zoom yet, and the answer names the others); `off` |

Settings go by short names (`x`, `y`, `scale`, `turn`, `opacity`, `volume`, `shake`), by those of the file (`transform.positionX`), and by the kind of an effect or a mask (`effects.blur.intensity`, `masks.rectangle.centerX`). A text or a switch (`content`, `background.enabled`) has keys too: each value holds until the next one. It takes no curve, sway, wiggle, loop, spring or follow. The choices of a shape don't move.

`scale` in `keys` counts from the size the clip has; in `set` it is the size itself.

`"over":true` changes what a person set on an agent's clip. `"person":true` is for the interface: the step leaves the marks of a person.

Other packages use what is `pub` here: `with_follows` has to see the edits of every action that changes or moves a clip, or the settings that follow it stay behind.

## The panel

`animation.panel` is the tab Animation of the settings; it is empty without a clip that can move. `press` and `typed` are made of the messages above (`Turn` in `sheet.blood`), so each is one step of a person. `labels.blood` has the names of settings in both languages, and what their sliders go through. `looks` builds its panels with `Sheet` and `Turn` too.

| Part | What it does | Test |
|---|---|---|
| In, Out, Combo, and their length | `animate`; a combo sets both | in, out and both at once |
| Typing cursor, where a text types itself and its letters are not in 3D | `animate` with `cursor` | a text that types itself offers a cursor and its sound |
| Loop, a round, how far | `sway` with `how` | a loop, how long and how far |
| Scale, position, rotation, opacity, and behind "more" the clip's own settings | `set`, or a keyframe at the playhead when it has some; the mark adds or takes one | keyframes at the playhead; a size keeps its proportion |
| The wave beside each setting, also in the panels of other packages (`moves.blood`) | `sway`, `loop`, `wiggle`, `spring`, `follow`, `stop`, `bake`, and `tune` for its numbers | the tests of `moves_tests.blood` |
| Previous and next keyframe | Answers `"at"` in ticks: the page puts the playhead there | keyframes at the playhead |
| Easing: the way from the keyframe at the playhead to the next one, as a graph with two handles (`web/easing.js`) and the ready ones under it | `ease`, with a name or the four numbers of the handles | keyframes at the playhead |
| A curve of one's own, whoever made it: kept for every project, and taken away (`own_curves.blood`) | `"library"` of the answer; `animation.kinds` names them to an agent | a curve of one's own is kept |
| Repeat, remove all keyframes | `loop`, `clear` | keyframes at the playhead |
| Handheld camera, its strength | `held` | filmed by hand in the tab |
| Shake at the playhead, one more, strength, speed | `shake` | shakes at the playhead |
| Motion blur, go along with a clip, with what, how much later | `blur`, `follow` with `keep` | a clip goes along with another one |
| Nothing selected, locked, a sound | | the settings show what the selected clip can; a locked clip says so |

## Guides

`guides.txt` has a short text for each topic, as an agent reads it, with lines that run as they stand (`guide_tests.blood` sends each of them). What people ask for most:

| Wish | Message |
|---|---|
| Zoom in on one clip at 4 s, in its place in the frame | `{"do":"animation.zoom","clip":"take","from":4,"seconds":3,"amount":140,"ease":1}` |
| Zoom in smoothly at 4 s, all but the texts | `{"do":"animation.zoom","from":4,"seconds":3,"amount":140,"ease":1}` |
| The same on one clip, and stay there | `{"do":"animation.keys","clip":"take","set":"scale","keys":[[4,1,"ease-in-out"],[5,1.4]]}` |
| Shake for a second | `{"do":"animation.shake","clip":"take","at":2,"seconds":1}` |
| A title that pops in and fades out | `{"do":"animation.animate","clip":"hook","in":"pop","out":"fade"}` |
| Count down in one text | `{"do":"animation.keys","clip":"hook","set":"content","keys":[[0,"3"],[0.5,"2"],[1,"1"]]}` |

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Keyframes: add, one at the same time is replaced, undo | keys move a setting from one value to the next |
| `scale` is a share of the clip's size, a warning for the size itself | scale counts from the size a clip has |
| `merge`, `window`, `replace` | window takes away the keys between those sent |
| Values stay in range; colors have keys | a value is held to the range of its setting |
| Curves, bounce, own curves | the curves |
| Moving, copying, deleting, clearing | moved keys keep their curve; copies go to other clips; single keys go |
| A time outside the clip | a time outside the clip is refused, and in a list left out and told |
| Several clips at once | one message changes several clips as one step |
| Keyframes picked on the timeline: moved, deleted, eased, taken along | the tests of `marks_tests.blood` |
| A changed value on a setting with keys | a value set on a setting with keys needs a time |
| Locked clips, a person's changes | a locked clip is left alone; what a person set stays |
| Sway, "while it shows" | a sway swings around the value |
| Wiggle, its seed, the range | every clip wiggles its own way |
| Texts and switches jump at their keys | the words of a text and a switch jump at their keys; a text or a switch says what to send instead of a curve or a sway |
| Loop, mirror, spring | a loop plays its keys again; a color can loop |
| Rules as keyframes | rules become keyframes that play the same; a jump that loops back and forth |
| Follow: delay, amount, offset, chains, step, keep, circles, both parts of a split | the tests that begin with "a setting follows", "a list of clips follows", "keep", "stop leaves", "nothing follows itself", "after a split" |
| In and out animations, lengths, a clip too short for both | a clip comes and goes; animations for texts only; the names and lengths |
| A clip that is filmed by hand | a clip is held by hand |
| Camera shake | a hit shakes and is gone |
| Motion blur | motion blur is a switch on clips |
| Zoom to a point | a zoom to a point |
| Zoom on one clip for a while: its own middle, its place in a layout | a zoom on one clip for a while |
| In and out animations keep the size a clip has | an in and out animation keeps the size a clip has |
| The names that `place` has now | attach and detach are messages of place |

Not here:

- Clips that go with another one: `place.attach` and `place.detach`. The names these had here are refused with the message to send.
- `replace` takes away the keys of the settings in the message only. The old operation took all keys of the clip: that is `animation.clear`.
- Following a face or a point, and keeping still what moves in footage: they read the pictures of a file, which no package can.
- The typing sound of a typewriter text: it makes a sound file. The button for it is here, beside the animation, and its press goes to `sound` (`Editor.panel_did`).
- The rows of `docs/behaviour.md` are of other packages (sound, duplicate and delete, cut-outs); the one on slides is in `looks`.
