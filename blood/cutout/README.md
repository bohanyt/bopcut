# cutout

Cuts the background away behind a drawn character, a person or a thing, without a green screen. The clip keeps its file, and gets a mask beside it. What stands behind is the clip on the track below.

| Message | Fields |
|---|---|
| `cutout.kinds` | A line for each message |
| `cutout.make` | `clip`. Every drawn character stays; with `box` `[left, top, width, height]` from 0 to 1 and `at`, the second of the timeline, only what is in the box, wherever it goes. `people`: the people in it, where the person has a program for that. `all`: every character again, after a box. `keep`: the cutout goes on a new track above, silent, and the clip stays whole. `on`: `false` shows the background, `true` cuts it away again at once. `outline`: `true` for a white line (12 px on a 1080p short side, the outline default), a color as `"#ffd60a"`, or `false` to take it off; the same effect as in looks |

`{"do":"cutout.make","clip":"take"}` is all that is needed. The first time it answers `"needs":["mask"]`:

| Value | What it says |
|---|---|
| `clip`, `media`, `kind` | The clip, its file, `video` or `image` |
| `what` | `characters`, `people`, or `box` with `box` and `at`, the second of the file at which it fits |
| `from`, `to` | The seconds of the file that need a mask, half a second more on both sides than the clip plays |
| `look` | The second of the file whose picture a person sees first, before the rest is worked out |
| `send` | The message to send then, with `"mask":{"media","from","to"}` in it: the file that was made, and the seconds of the clip's file it covers |

A mask that ends early is taken as well, and `left` says what has none yet. The same message asks for the rest. At most 300 s are cut out at a time, 120 s for a thing in a box, 1800 s for people. Without a program for people `people` is refused, with the box as the way.

## Where it is kept

| Setting of the clip | What it holds |
|---|---|
| `cutout.media` | The file of the clip that the masks belong to |
| `cutout.masks` | `mask-1 0 4.5;mask-2 4.5 9`: the masks and the seconds of that file they cover; for a picture `mask-1` |
| `cutout.box`, `cutout.at` | The box, as shares of the whole picture, and its second of the file |
| `cutout.people` | The masks are of the people in it |
| `cutout.off` | The masks are there, and the background shows |

A mask covers a part of the file, not of the clip. So it stays on its picture when the clip is trimmed, split, copied, sped up or played backwards, and none of these has to know about it. A clip that is made longer is whole where no mask is, and `cutout.make` asks for those seconds only. Masks of other clips with the same file and the same wish are used before a new one is asked for. A clip that gets another file loses them. Where the file of a mask is gone, `cutout.make` asks for those seconds again.

## The mask

A grey video (VP9 in WebM, no sound), white where the clip stays and black where it goes, with the grey between as the soft edge. It shows the whole picture of the file, upright, before it is cropped, mirrored or moved. It is no larger than that picture, and its longer side is at most 1920. For every picture of the file there is one of the mask, at the same second less `from`, also where the frame rate changes. A mask of a still picture is a PNG. Of two masks that have the same second, the one further back in `cutout.masks` counts: the one that was added later, whatever its seconds are.

It is a file of the project with `"for":"mask"` (`media`). `picture` gives the clip an effect `cutout` after `erase` and before everything else, with `mask`, the file, and `time`, the second in it. A mask that is gone or can't be read shows the clip whole, with a note.

A project of the editor before this one has cutouts as clips of their own, see-through videos and pictures. They stay what they are.

## The panel

`cutout.panel` answers a tab of the settings for one video or picture.

| Part | What it does | Test |
|---|---|---|
| Cut out | `make`, with the picture under the playhead first | the panel |
| Cut out people | `people`, only where the person has a program for that | the panel |
| Only one thing: the box | `box`. It is drawn first, and nothing is worked out until "Cut out" | the panel |
| Background away | `on` | the panel |
| Outline | the looks outline effect on the cutout | outline on a cut-out clip |
| Put something behind it | `keep` | the panel |
| Cut out the rest | `make` for the seconds that have no mask | the panel |
