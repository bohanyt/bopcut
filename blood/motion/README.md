# motion

How things move. Each message works on one `"clip"` or on a list of `"clips"`, all of them or none, as one step that undo takes back. A clip goes by its id or by the name an agent gave it. Times are seconds from the start of the clip, and a time that can only be one of the timeline is refused with the one to send.

| Message | Fields |
|---|---|
| `motion.kinds` | A line for each message, curve and animation. With a clip: its settings that can move, and their values |
| `motion.read` | What moves on the clips |
| `motion.keys` | `set` (a setting or a list), `keys` (`[seconds, value, curve]` or `{"set","time","value","ease"}`), `ease` for all; or `from`, `to`, `at`, `seconds`. `replace`: the keys of these settings go first. `window`: those between the first and the last sent go |
| `motion.set` | `set`, `value`; `at` when the setting has keys |
| `motion.move` | `at` and `to`, or `by`; `set`, `from`, `until` pick keys |
| `motion.copy` | `to` (clips), `at`, `set`, `from`, `until` |
| `motion.delete`, `motion.clear` | `at` (a time or a list) or `from` and `until`; `set` |
| `motion.ease` | `ease`: a name or `[x1,y1,x2,y2]`; `set`, `at` |
| `motion.animate` | `in`, `out` (a name, or `{"type","seconds"}`), `inSeconds`, `outSeconds`; `"none"` takes one off |
| `motion.sway` | `how` (`float`, `rock`, `pulse`), or `set` and `amount`; `seconds` for a round |
| `motion.wiggle` | `set`, `amount`, `perSecond`, `seed` |
| `motion.loop`, `motion.spring` | `set`; `mirror`; `past`, `settle` |
| `motion.follow` | `set`, `to`, `their` (the setting there), `amount`, `offset`, `delay`, `step`, `keep`, `at` |
| `motion.stop`, `motion.bake` | Ends what moves by itself, or turns it into keyframes; `set` |
| `motion.shake` | `kind` (`hit`, `hand-held`, `off`), `at`, `intensity`, `frequency`, `rotation`, `seconds`, `seed` |
| `motion.blur` | `on`; `shutter` for the project, a person's |
| `motion.zoom` | `clip`, or `from` and `seconds`; `amount` in percent, `x`, `y` in percent of the frame, `ease` in seconds; `off` |
| `motion.attach`, `motion.detach` | `to`; `at` in seconds of the timeline |

Settings go by short names (`x`, `y`, `scale`, `turn`, `opacity`, `volume`, `shake`), by those of the file (`transform.positionX`), and by the kind of an effect or a mask (`effects.blur.intensity`, `masks.rectangle.centerX`). `scale` in `keys` counts from the size the clip has; in `set` it is the size itself.

`"over":true` changes what a person set on an agent's clip. `"person":true` is for the interface: the step leaves the marks of a person.

Other packages use what is `pub` here: `with_follows` has to see the edits of every action that changes or moves a clip, or the settings that follow it stay behind.

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Keyframes: add, one at the same time is replaced, undo | keys move a setting from one value to the next |
| `scale` is a share of the clip's size, a warning for the size itself | scale counts from the size a clip has |
| `merge`, `window`, `replace` | window takes away the keys between those sent |
| Values stay in range; colors have keys | a value is held to the range of its setting |
| Curves, bounce, own curves | the curves |
| Moving, copying, deleting, clearing | moved keys keep their curve; copies go to other clips; single keys go |
| Several clips at once | one message changes several clips as one step |
| A changed value on a setting with keys | a value set on a setting with keys needs a time |
| Locked clips, a person's changes | a locked clip is left alone; what a person set stays |
| Sway, "while it shows" | a sway swings around the value |
| Wiggle, its seed, the range | every clip wiggles its own way |
| Loop, mirror, spring | a loop plays its keys again; a color can loop |
| Rules as keyframes | rules become keyframes that play the same; a jump that loops back and forth |
| Follow: delay, amount, offset, chains, step, keep, circles, both parts of a split | the tests that begin with "a setting follows", "a list of clips follows", "keep", "stop leaves", "nothing follows itself", "after a split" |
| In and out animations, lengths, a clip too short for both | a clip comes and goes; animations for texts only; the names and lengths |
| Camera shake | a hit shakes and is gone |
| Motion blur | motion blur is a switch on clips |
| Zoom to a point | a zoom to a point |
| Attached clips | an attached clip goes with another one |

Not here:

- Keys of texts and switches (a word that changes at a moment): the pages don't say how they are sent.
- `replace` takes away the keys of the settings in the message only. The old operation took all keys of the clip: that is `motion.clear`.
- Following a face or a point, and keeping still what moves in footage: they read the pictures of a file, which no package can.
- The typing sound of a typewriter text: it makes a sound file.
- The rows of `docs/behaviour.md` are of other packages (sound, duplicate and delete, cut-outs); the one on slides is in `looks`.
