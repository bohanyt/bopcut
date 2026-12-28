# Handover

The timeline as a file that Premiere Pro and DaVinci Resolve open: Final Cut Pro 7 XML, which both read. The file is the text of the answer. This package writes it and nothing reads it here: work that goes on in the other editor doesn't come back.

```json
{"do":"handover.write","for":"premiere"}
```

## The messages

| Message | Fields | Answers |
|---|---|---|
| `handover.write` | `for` (`premiere`, `resolve`), `scene` | The file after the first line, and how it is to be called (`save`), how many `clips` it has, what is `left` behind, what to do `next`, and `also`, the message of `text` whose answer is the file of captions, with its name |

`left` is a list for a page and for an agent: `{"kind","what","count","clips"}`. `kind` is one of `files`, `texts`, `captions`, `shapes`, `effects`, `masks`, `blend`, `layers`, `transitions`, `ramps`, `steady`, `stretched`, `space`, `sounds`, `short`, `background`; `what` says it in words. With `lang` (`en`, `id`) from a page all words are in that language.

**Who asks saves the file** under the name in `file`. An agent needs only the first line: the text is as long as the timeline, so a server that answers an agent stores it and leaves it out.

What the project doesn't hold comes with the message:

- `media`: `[{"id","name","length","width","height","silent"}]`.
- `paths`: `[{"id","path","fps":[30000,1001],"channels":[2]}]`. The other editor finds a file by its full path on this computer; one without a path goes along by its name and is told in `left`. `channels` has a number for each sound track of the file. Without it a sound counts as stereo. The server fills this field itself (`wants.txt`), so nobody has to send it.

## How it is written

- **Frames.** All times are frames of the timeline, each counted by itself from its moment, so nothing adds up over an hour. 29.97 is 30 with `ntsc`. The format knows no 12.5: such a rate becomes the nearest whole one.
- **A file with another rate than the timeline.** `start`, `end`, `in`, `out` and `duration` of a clip count in the `rate` that stands in its own `clipitem`, and that is the rate of the timeline. Only `duration` in `file` counts in the rate of the file. One second of a video of 30 in a timeline of 25 is `in` 0, `out` 25, and not 30. The reasons, looked up on 28 December 2026:
  - Apple's description of the format says of [`mixedratesoffset`](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/Elements/Elements.html): "In points are stored in the frame rate of a sequence", with a clip of 60 in a sequence of 30 whose in point 3 becomes 1; and of `rate`, that it is the time scale to read the time values of a clip with.
  - [OpenTimelineIO's reader](https://github.com/OpenTimelineIO/otio-fcp-adapter/blob/main/src/otio_fcp_adapter/fcp_xml.py) takes `in` with the `rate` of the `clipitem`, or of what is around it, and the length of a file with that of the file.
  - Premiere's own exports say each in point twice, as `in` and in ticks that need no rate (`pproTicksIn`). Of 77 clips at normal speed in public files, whose video has another rate than the sequence, 72 agree with the rate of the `clipitem`, 64 of them with that alone, and none with that of the file alone. The other 5 agree with neither: they are of one file that a program made, and its ticks drift. In all 77 the `clipitem` has the rate of the sequence.
  - In exports of DaVinci Resolve all 270 such clips have the rate of the sequence in their `clipitem`, and `out - in` is as long as `end - start` in it; for 228 it would not be in the rate of the file.
  - The first editor writes the same numbers for files of 30 in a project of 25 (`handover-rates` in `check/against`).
- **Between two frames.** A video of 60 can begin on a frame that a timeline of 24 has no number for. The format has whole numbers only, so there the first picture is up to half a frame of the timeline beside ours. It is so for each clip by itself and does not add up.
- **Speed.** `in`, `out` and the length of a file count frames after the speed: at twice the speed a file is half as long. Premiere's own files do the same: of a clip at 200.151 % its `in` times the speed is its ticks, to a frame. A ramp gets the one speed that takes it through the same part in the same time. A clip that plays backwards counts from the end of its file and says `reverse`.
- **Place.** A size is in percent of the file's own pixels, a place in widths and heights of the file from the middle of the frame.
- **Movement.** A clip that can move is looked at on every frame, as `picture` draws it: keyframes with their curves, animations that come in and go out, what it follows, a shake, a hand that holds the camera, a slide. Keys with straight lines between them pass all of that within half a pixel, a tenth of a percent of size, a twentieth of a degree and a quarter of a percent of opacity.
- **Tracks.** One track there can't have two clips at one moment, or sounds of one channel and of two. Then ours becomes several, in the order they are drawn.
- **Stereo.** Premiere reads the two channels from two tracks that carry its own marks; Resolve gets the two tracks without them. So the file is written for one of the two.
- **Transitions** that fade or move go along as the clip they are, with their keys. Those that mix two pictures are a cut.
- **A compound clip** is a timeline of its own, described where it first shows. A multicam clip has one for each angle that shows, with the other angles switched off and heard.

## What is held by a test

All in `write_tests`, with a reader of the file in `kit_tests` that shares nothing with the writer. `check/against` reads the files of the first editor and of this package for the same projects with one more reader, and compares them clip by clip.

| Behaviour | Test |
|---|---|
| File, in, out, start, end, place, speed | "the file read back has every clip" |
| Frame rates over 1001 | "at 29.97 the frames are counted in thirties" |
| A file with another rate than the timeline | "a file with another rate than the timeline is counted in the frames of the timeline" |
| Paths of Windows, of other computers, with any letters | "the address of a file" |
| Stereo, one channel, a recording with several sound tracks | "a stereo sound is on two tracks" |
| Size against the file's own pixels, boxes of images | "a wide video in a tall frame" |
| Ramps and backwards | "a ramp gets the one speed" |
| Movement plays the same, with few keys | "keys, an ease and an animation", "a straight line is two keys" |
| Volume and fades | "a volume is a factor" |
| What stays behind, markers | "what does not go along is told" |
| Compound clips, also damaged ones | "a compound clip is a timeline of its own" |
| Hidden and muted tracks, angles | "a hidden track is off and silent" |
| Clips over each other on one track | "clips that lie over each other" |
| Files nobody can find | "a file that is not here" |
| Refusals | "refusals, for an agent and for a person" |
| The guides for agents | `guide_tests` runs each of their lines |

Not in this package:

- **Opening a file of another editor.** The first editor doesn't either.
- **Whether the real programs open it.** The file was never opened in Premiere or in Resolve. The numbers follow Apple's public description of the format and files of the first editor. Clips that play backwards are the least sure of: the first editor has none in its files.
- **A pitch that is kept at another speed.** The format has no word for it: switch it on in the other editor.
- **Sounds of the library that were never brought in**: they have no file, so they are told as `files`.
