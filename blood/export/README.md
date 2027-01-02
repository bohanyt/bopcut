# Export

What an export needs to know, as data: what to look at before it, what its file is, and what comes along with it. Nothing here changes the project, and nothing here encodes: the worker does what `export.plan` says. The same project and the same message always give the same plan. `guides.txt` is what an agent reads.

```json
{"do":"export.check"}
{"do":"export.plan","size":1080,"from":3,"to":18,"subtitles":"srt"}
```

## The messages

Each may name a `scene`. `from` and `to` are seconds of the timeline, on whole frames; one left out is its start or its end.

| Message | Fields | Answers |
|---|---|---|
| `export.check` | `from`, `to`, `media`, `words`, `texts`, `fonts`, `list` | A line for each thing that is likely wrong, with what to send about it. With `"list":true` the first line has them too, as `kind`, `clip`, `from`, `to` for a page |
| `export.plan` | `as` (`mp4`, `webm`, `gif`, `wav`), `from`, `to`, `size`, `fps`, `quality`, `bitrate`, `preview`, `sound`, `loudness`, `subtitles`, `title`, `name`; for a GIF `width`, `fps`, `colors`, `loop`; `media`, `allowMissing`, `limit`, `pace`, `lang` (of a name that nobody gave) | The plan, and one line about it |
| `export.video` | as `export.plan` | The same plan. For an agent the server then makes the file without a person, puts its subtitles beside it, looks through it and answers where it is (`server/films.js`, `web/unattended.js`) |
| `export.presets` | | Sizes, frame rates, qualities, GIF widths, loudness, and how much a device draws |
| `export.picture` | `at`, `size`, `transparent`, `name`, `media`, `allowMissing`, `lang` | The plan of a PNG of one moment. Without `at` the scene has to be a still picture |
| `export.credits` | `from`, `to`, `media` | Lines that name whose sounds and pictures are in it, for the description |
| `export.chapters` | `from`, `to`, `title` | Lines for the description of the video, from notes as `Chapter: The fight` |

What the project doesn't hold comes with the message, from who has it:

- `media`: `[{"id","name","missing","light","width","height","silent","moves","model","credit"}]`. `missing` is a file that is not here, `light` one that is here only as a small copy.
- `words`: `{"file id":[["Hello",0.5,0.8]]}` in seconds of the file, also after the first line of the message. Only then are cut words found.
- `texts`: `{"clip id":[width,height]}` in pixels of the frame, from who measures letters. Without it the size is worked out from the number of letters.
- `fonts`: `["My Font"]`, the font families that are here besides those of the editor.
- `limit`: the most pixels on a side that this computer draws.

**The plan** has `ticks` (from and to, exact), `width`, `height`, `scale` (what the frame is multiplied with), `fps` as a fraction, `frames`, `video` (the codec) with `bitrate`, `sound` (or `false`), `media` (what shows and what is heard), about how many `bytes`, and the name of the `file`. `subtitles` is the message of `text` that writes the file. `chapters`, `credits`, `emptyStart` and `emptyEnd` (only sound plays from there on, for 3 s or more, and none of it was recorded in the editor; `songGoesOn` says that it is nothing but whole songs, which nobody cut) are there when there are any: a page shows the first two after the export, to be copied, and leaves out the empty start and end unless the person wants them.

**A size** is the shorter side of the frame: 1080 is 1080 x 1920 for a tall one. A larger one than the frame draws texts sharper; a recording gets no better. A bitrate goes with the number of pixels to the power of 0.95, doubles over 30 frames a second, and is 0.6 of it for WebM.

## What is held by a test

| Behaviour | Test |
|---|---|
| Files that are missing, or here as a small copy | `check_tests` "missing files come first", "a file that is here as a small copy"; `plan_tests` "a plan names the files" |
| Inside a compound clip, once | `check_tests` "what is wrong inside a compound clip" |
| Empty start and end | `check_tests` "an empty screen at the start", "an end with only sound"; `plan_tests` "a video that opens on nothing" |
| Gaps, and pictures of a frame or two | `check_tests` "a gap under a voice", "clips and gaps of a frame or two" |
| A word that is cut | `check_tests` "a word is only cut" |
| The same sound from two clips at once | `check_tests` "a sound that is heard twice" |
| Texts outside the frame, at its edge, under the buttons of an app | `check_tests` "on a tall frame", "a text that is too large", "where a person put a text" |
| A text in a font that is not here | `check_tests` "a font that is not here" |
| A small picture on a text, and a free corner for it | `check_tests` "a small picture on a text" |
| Captions over each other, and none at all | `check_tests` "captions on top of each other", "a tall video in which somebody talks" |
| Bars beside the picture, an icon as large as the frame | `check_tests` "a wide recording in a tall frame" |
| A cutout whose mask is gone, or that is cut out only in part | `check_tests` "a clip that is cut out" |
| A box that shows the background behind it, and the picture of that is gone | `check_tests` "a box whose background is gone" |
| Edits that wait for the person's answer | `check_tests` "edits that wait for an answer" |
| Three alike are one line | `check_tests` "three alike" |
| Part of the timeline (#1987), on whole frames | `plan_tests` "a part is on whole frames" |
| Size, frame rate, quality | `plan_tests` "a size keeps the shape", "a preset follows the size", "what there is to choose from" |
| Only the sound; no sound | `plan_tests` "a WAV is only the sound" |
| GIF | `plan_tests` "a GIF goes by its width" |
| A picture of a scene, or of one moment (#2281) | `still_tests` "a scene of images and texts", "a scene that is no picture" |
| Subtitles without words that were trimmed off (#2280) | `text.subtitles` writes them; `plan_tests` "subtitles are the message" |
| Chapters, also of a part | `chapters_tests` |
| Whose sounds and pictures have to be named, also of a part | `credits_tests` |
| Names of files, also on Windows | `plan_tests` "names of files" |
| The same plan each time | `plan_tests` "the usual export" |
| The guides for agents | `guide_tests` runs each of their lines |
| Refusals in one line, and nothing stops the module | `plan_tests` "refusals of a plan", `check_tests` "refusals of a check", `still_tests` "no message stops the module" |

Not in this package:

| Behaviour | Why |
|---|---|
| Encoding, stopping and going on, several exports in a row | JavaScript, in the worker |
| Whether the computer has a codec, how long it takes | Only the browser knows. `limit` and `bytes` are here |
| Sounds covered by others (#2277) | That needs the sound itself, not its place |
| A full disk (#2264) | The server writes the file. `bytes` tells it how much |
| A timeline for other editors | Files of their own, not an export of the video |

## Where the rules are from

`docs/agent/exports.md` and `docs/behaviour.md`. Where they are silent, these tests of the first editor were read, and no other code of it: `export/` check-before-export, empty-start, range, resolution-choices, still-picture, export-file-name, video-encoding, gif, sound-file, output-file, room, subtitle-file (chapters); `agent/` export, export-extras-server, after-draft-checks, series; `editing/` marked-range.
