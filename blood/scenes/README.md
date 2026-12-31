# The cuts of a project

Several cuts of the same media in one project, covers, compound clips and multicam, as messages. The rules of compound clips and multicam are in `timeline`.

Every message is one step. Times are seconds. `"scene"` names a cut by its id or its name; without it the open one is meant. A person's interface sends `"person":true`: without it a message comes from an AI, which leaves alone what a person set unless it says `"over":true`. Without a clock of its own, a new cut gets its date from `"now"`.

A field of the wrong kind is refused by its name. A number or a switch in quotes counts, and `null` is as if it were not there. `guides.txt` is what an agent reads: one line to copy for each job. `compound`, `uncompound`, `multicam` and `angle` are operations of `agent` too, with their guides there. `wants.txt` says what the server fills in: the date, and the pixels of the files.

| Message | Fields | Does |
|---|---|---|
| `scenes.kinds` | | What can be made, and the sizes with a name |
| `scenes.read` | | Every cut and compound clip, a line each |
| `scenes.open` | `scene` | The scene that messages without `scene` are about, and that an interface shows |
| `scenes.new` | `name`, `from`, `size` or `width` and `height`, `empty`, `open` | Another cut: a copy of one, or empty. A person is in it then. For an agent the open cut stays open, `"open"` in the answer says which, and `"open":true` opens the new one. In another size what filled the frame, or a half of it, fills the same part of the new one, its zooms go along, and the rest keeps its place as a share of the frame |
| `scenes.size` | `scene`; `size` or `width` and `height` | The frame: `9:16` (`tall`), `16:9` (`wide`), `1:1` (`square`), `4:3` (`classic`), `4:5` (`post`), or pixels |
| `scenes.rate` | `fps` | Frames of a second, for every cut. The clips keep their times |
| `scenes.rename` | `scene`, `name` | Names a cut, or a compound clip and all that show it |
| `scenes.delete` | `scene` | Takes a cut away, with the insides nothing else shows |
| `scenes.fill` | `sizes` (width and height by file, `{"rec":[1920,1080]}`); `clip`, `on` | Pictures of the main track, or every camera of a multicam clip, cover the frame; `"on":false` shows them whole |
| `scenes.background` | `blur` (1 to 500) or `color` | What shows where no clip covers the frame, in every cut: the video itself, blurred, or a color |
| `scenes.cover` | `at`; `lines`, `frame`, `name`, `clip`, `picture`, `subject`, `open` | A cover as a cut of its own, opened as `scenes.new` does |
| `scenes.cover_source` | `at`; `clip` | Which file a cover at this time takes its picture from, and where in it |
| `scenes.subject` | `scene`, `subject` | Puts the person in a cover that is there already |
| `scenes.compound` | `clips`; `name` | Several clips as one |
| `scenes.uncompound` | `clip` | Its clips back on the timeline |
| `scenes.multicam` | `clips`; `names`, `heard`, `name` | Recordings that are lined up already as one clip |
| `scenes.cameras` | `clip` | Its cameras, which tracks are heard, who shows when, where nothing was recorded |
| `scenes.angle` | `clip`, `angle`; `at`, `whole` | Another camera, by number from 1 or by name: from `at` to the next cut, or in the whole piece |
| `scenes.angles` | `cuts`; `clip`, `to` | Who shows when as one list: `[[0,1],[12.4,2]]`. `clip` can be left out where there is one multicam clip |
| `scenes.camera` | `clip`, `angle`; `name`, `heard`, `to` | Name, sound and place of one camera |

```json
{"do":"scenes.new","name":"Short","size":"9:16"}
{"do":"scenes.cover","at":4.2,"lines":["HE SAID NO"]}
{"do":"scenes.angles","clip":"talk","cuts":[[0,1],[12.4,2],[18,1]]}
```

## Covers

Saving a frame and cutting a person out of it is JavaScript. For a video `scenes.cover` answers `{"needs":["picture"],"media":"rec","time":13,…}` and changes nothing. Send the same with `"picture":{"media":"m1","width":1920,"height":1080}`, and with a cutout `"subject":{"media":"m2","width":1920,"height":1080,"box":[0.3,0.1,0.6,1]}`: `box` is where the person is in it, as shares from the left and the top. A picture on the timeline is used as it is.

## The tab of the cuts

`scenes.panel`, `scenes.press` and `scenes.typed` are for the page (`contracts/features.md`, "A panel"), not for agents. In the bin: the cuts, with the open one marked; a copy, an empty one, the name; the size of the video; what is behind it; the cover at the playhead. Every press is the step of a message above, as a person's.

A cover of a video needs its frame as a picture. The press answers what `scenes.cover` answers, `{"needs":["picture"],"media":"rec","time":13,…}`, and with it `"send"`: the message to send when the picture is there. It lacks only `"picture"`.

## Copies

A copied cut keeps the ids of its clips and tracks, which count in their own scene: so links, templates and the names an agent gave stay right. The old editor gave them new ones. Keyframes get new ids, and settings that shared one go on sharing it. Compound and multicam clips get insides of their own, each once.

## Own values

The letters and where they stand in 1920x1080 and 1080x1920 are as the first editor saves them. The rest is this package's own, and a person should judge it by eye. All of it is in `cover.blood`.

| What | Value |
|---|---|
| Letters | Anton in capitals, 0.16 of the shorter side; fitted to 0.46 of a wide frame, 0.88 of others |
| Colours | first line white, second #ffd60a, black line of 0.12 along the letters, soft shadow below |
| Wide frame | from 1.7 times as wide as high: text to the left, else in the middle |
| Text in a wide frame | the first line 0.12 of the height above the middle, the second 0.07 below it |
| Text in other frames | starts at 0.14 of the height in a tall one, else at 0.05; lines 1.15 letters apart |
| Room for the person | wide: 0.52 of the width and 0.92 of the height; else 0.92 of the width, below the text |
| Outline of the person | white, 24 pixels where the shorter side is 1080 |
| Picture behind a person | blur 25, brightness -25, 1.08 times as large |
| Nobody was found | a box below 0.015 of the picture, or over 0.99 of it both ways |
| Length of a cover | 5 s |

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Another cut in its own size; the project's frame stays; one undo | `cuts_tests`: "a cut is made from the open one…" |
| In another size: halves, what filled the frame, zooms, texts, small pictures, files of unknown size | `reshape_tests` |
| Without a size it has its source's; notes stay behind; an empty cut | "a copy keeps its source's frame…" |
| Compound clips are copied, so a change never shows in the source | "a copy has compound clips of its own…" |
| Names are new among all; pixels are whole, 2 to 8192 | "a new cut is refused with what to send" |
| The main cut's size is the project's and counts as chosen; another's doesn't | "the size of the main cut is the project's…" |
| A compound clip uses the frame of what holds it | "a compound clip has no size of its own" |
| Rename, delete | "a cut and a compound clip get another name", "a cut is deleted with the insides…" |
| Open another cut; deleting the open one opens the main one | "another cut is opened…" |
| Fields of the wrong kind, numbers and switches in quotes, `null` | "a field of the wrong kind…" |
| Every line of the guide runs, and does what it says | `guide_tests` |
| Fill and fit; mirroring stays; what a person sized stays | "pictures fill the frame…", "a size that a person set stays…", `compounds_tests`: "every camera fills a tall frame at once" |
| The clean frame of a cover: selected clip, main track, topmost; time in the file at its speed | `cover_tests`: "the picture of a cover is the one that shows…" |
| Also inside compound clips and at the camera that shows | "it is found in compound clips…" |
| A cover is a cut of ordinary clips; the frame is asked for first | "of a video it asks for the frame first…" |
| Names count up; a person gets lines to type over | "a picture on the timeline is used as it is…" |
| Text beside the person in a wide frame, above them in others | "in a tall frame the text is in the middle…" |
| The person stands on the bottom edge, and never past the frame | "a person stands on the bottom edge…" |
| Behind them: blurred, darker, covering, moved so that they show once | "behind a person the picture is blurred…" |
| The person with an outline, at once or later; nobody found | "a person is cut out over the picture…" |
| Compound clips and back | `compounds_tests`: "clips become one and come back" |
| Multicam from recordings; which are heard | "recordings become a multicam clip…" |
| A camera from a time on; where it stops, the one before comes back and it is said | "another camera shows from a time on…" |
| The list of cuts can be read and sent again | "who shows when is one list…" |
| A person's choice of camera stays | "an angle that a person chose stays…" |
| Behind the video: a blur or a color, one for all cuts | `cuts_tests`: "the background…", `panel_tests`: "what is behind the video…" |
| The tab of the cuts: what it shows, and each press | `panel_tests` |
| Names, order and sound of the cameras | "a camera gets a name, a place and a sound" |

## Not here

- Lining recordings up by their sound, saving a frame, cutting a person out, finding out how large a file is: JavaScript measures, and sends it with the message.
- A compound clip that gets longer because its inside did: `core` adds that to the step that changes the inside.
- The first clip sizing a new project or an empty cut: that belongs to adding media.
