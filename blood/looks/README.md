# looks

How things look: effects, masks, blending, and the transitions between clips. Each message works on one `"clip"` or on a list of `"clips"`, all of them or none, as one step that undo takes back. `"over":true` and `"person":true` are as in `animation`.

| Message | Fields |
|---|---|
| `looks.kinds` | A line for each message, effect, look, mask and transition. With `of`: the settings of one of them |
| `looks.read` | What the clips have |
| `looks.effect` | `effect` (a kind, or the id of one there is) and its settings, on the line or under `settings`. `new`: a second one of the kind. `on`. Without a clip: `from` and `seconds`, a layer |
| `looks.lut`, `looks.curves`, `looks.greenscreen`, `looks.outline` | The same for one kind. `media` for a LUT; `master`, `red`, `green`, `blue` as lists of points |
| `looks.look` | `look`: a few effects at once; `none` takes them off |
| `looks.switch`, `looks.order` | `effect` and `on`; `effects` in the order they work in |
| `looks.mask` | `shape` (or `mask`: an id, a shape, a place from 0) and its settings; `how`: `add`, `subtract`, `intersect`, `none`; `new`. For `freeform`: `points`, each `[x, y]` from the middle of the clip, or `[x, y, inX, inY, outX, outY]` for a curve |
| `looks.remove` | `effect` or `mask`, or `"all":"effects"`, `"all":"masks"`, or `"all":true` for both |
| `looks.blend`, `looks.opacity` | `blend`; `opacity` from 0 to 1 |
| `looks.transition` | `clip` (the one after the cut) or `all` with an optional `track`; `kind`, `seconds`, `ease`, and the settings of the kind. `none` takes it away |

The part of a transition wears the effects and masks of the clip before the cut, as that clip is now, so a message about its own is refused and names that clip.

A setting that has keyframes is not overwritten: the answer names the message that moves it.

A transition sent to a clip that has one changes it, and what is left out stays: the kind, the length, the curve, and for the same kind its settings. When the new one can't be made, the old one stays. With `all`, a cut that can't have one is left out, and `warning` says why.

## The panels

`looks.panel` answers the tabs Effects and Transitions of the bin (`"tab"` says which; without it both) and a tab of the settings. A press, a typed value and a tile let go over the timeline are made of the messages above, each as one step of a person. The keys of the settings are explained at the top of `panel.blood`; `names.blood` has what everything is called.

| Part | What it does | Test |
|---|---|---|
| Bin: search, tiles for filters, `.cube` files, effects, transitions | On the selected clips. Without one an effect is a layer of 3 s at the playhead, a filter goes on the clip there, a transition to the nearest cut | the bin has tiles; a tile goes on the selected clips |
| A tile let go over the timeline (`drop`) | On the clip under it, or at the nearest cut of the track | a tile let go over the timeline |
| Filter, and the list of effects: settings, keyframes, on, earlier, later, remove | `look`, `effect`, `switch`, `order`, `remove`, and `animation` for keyframes. The effects of a filter are listed once somebody changed one | the effects of a clip; a look, and the sliders for colors |
| Several clips | The effects and masks all of them have, by their kind; a slider is empty where they differ | several clips share the settings of one kind |
| Adjust | Sliders that put the effect on when one moves | a look, and the sliders for colors |
| Mask, more masks and how they combine | `mask`, `remove` | masks: one that is chosen, more that are combined |
| Blend, chroma key, outline, LUT, curves | `blend`, `effect`, `remove` | chroma key, outline, colors of a file and curves |
| The transition at a cut, its length and settings, to all cuts | `transition`. The cut is that of a selected transition, the one before a lone clip, or those between clips selected together | the transition at the selected cut |
| An effect layer | Its settings | an effect layer shows its settings |

A curve is drawn: the part `curve` has a line for all colors and one each for red, green and blue, and a line that is changed comes back with all its points ("0/0 0.5/0.6 1/1"). The usual ones have a name in "Light and dark". The `.cube` files are those of `"media"`, by their name.

## Guides

`guides.txt` has a short text for each topic, as an agent reads it, with lines that run as they stand (`guide_tests.blood` sends each of them). What people ask for most:

| Wish | Message |
|---|---|
| A glow on the title | `{"do":"looks.effect","clip":"title","effect":"glow","intensity":60}` |
| Whip to the next clip | `{"do":"looks.transition","clip":"next","kind":"whip","seconds":0.4}` |
| A crossfade at every cut | `{"do":"looks.transition","all":true,"kind":"crossfade","seconds":0.5}` |
| Warm colors | `{"do":"looks.look","clip":"take","look":"warm"}` |
| Show only a circle of the clip | `{"do":"looks.mask","clip":"take","shape":"ellipse","width":0.5,"height":0.5,"feather":20}` |

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Effects: add, change, order, switch off, remove, undo | an effect is added, changed, switched, ordered and taken off |
| Two effects of one kind | two effects of a kind go by their ids |
| Several clips at once, all or none | one message gives several clips an effect as one step |
| An effect layer | an effect over a part of the timeline is a layer under the texts |
| LUTs, curves, green screen, outline | LUTs, curves, green screen and outline have messages of their own |
| Effect presets | a look is a few effects, and another one takes its place |
| Masks: add, combine, feather, turn over, remove | masks are added, combined, turned over and taken off |
| A mask of any shape | a freeform mask is drawn from its points |
| A new star, heart or diamond is not stretched | a star is as wide as it is high in pixels when the size of the file is known |
| What a mask refuses | a mask says what to send instead |
| Settings with keyframes | a setting with keyframes is not overwritten without a word |
| Blend modes, opacity | blend and opacity |
| Locked clips | a locked clip is left alone |
| Crossfade, its sound, its place on the timeline | a crossfade goes on with the clip before |
| All 22 kinds, and removing them | every kind can be made and drawn |
| Change the length, the kind, the curve | what a change leaves out stays; a new one that can't be made leaves the old one |
| A slide is as long as the picture is wide now (#2281) | a slide moves both, as far as the picture is wide now |
| A slide into a clip that moves | a clip that moves by itself can't slide in |
| Footage that runs out | footage that runs out holds its last picture, without sound |
| A compound clip that runs out | a compound clip gives what it has left |
| A clip too short | a clip shorter than the transition shortens it |
| Flash and dip | a flash is brightest on the cut |
| All cuts at once | every cut at once is one step |
| Cuts between texts | texts that touch have transitions on a track of their own |
| How the part begins, out animations | the part begins as the clip before looked last |
| The clip before goes | without the clip before, the transition goes |
| Silent clips, tracks used again | a silent clip gives a silent part |

The other rows of `docs/behaviour.md` are of other packages. How a transition goes along with edits to its clips is `timeline`'s, and tested there.

Chosen here, as no page says it:

- The looks and their settings.
- The names of the blend modes are those of CSS.
- A new star, heart or diamond is as wide as it is high in pixels where the size of the file is known: the server adds it (`wants.txt`). On a text or a shape it has the usual 0.6 both ways.
- An effect sent for a kind that the clip has changes that one.

Not here:

- Keyframes for the points of a freeform mask: its place, turn, size and edge can move.
- Finding the color of a green screen in the clip itself: it reads the pictures of a file. Send `color`.
- Whether the media of a LUT is there: a project doesn't list its media.
