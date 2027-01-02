# A feature package

A feature package holds the rules of one part of the editor: what a message does to a project. It never changes the project itself. It reads the project and answers what is to be done; `core` does it. So every change is one step: it goes to the server, is in the journal, and undo takes it back.

`example/` is a whole package with three messages. Copy it.

## The parts

| File | Holds |
|---|---|
| `NAME/package.blood` | The name, small letters and digits. It is the prefix of the messages. Deps: `project`, `feature`, and `tempo` for times |
| `NAME/messages.blood` | `pub fn call(name, ask, body, p) -> feature.Reply`. Having this file makes the package a feature package |
| `NAME/*_tests.blood` | Its rules as tests, without a module |

1. Add the folder to `members` in `workspace.blood`.
2. Run `node check/features.mjs`. It writes `core/features.blood` and the `deps` of `core/package.blood` from the members that have a `messages.blood`. No feature edits those two files, or a file of another feature.

The scripts of the checks take the names from there, so every feature package is checked and tested on its own. After a merge, run `node check/features.mjs` again.

What a package keeps about one clip goes in the settings of that clip (`project.Edit.set_param`), and what it keeps about the project in `Project.data` (`project.Edit.set_data`); both under names that begin with its prefix, as `review.goal.jump`. What lies on a clip goes and is copied with that clip; what lies in the project stays, also when no clip is left. It adds no kind of edit: that is a change of `project` (`NOTES.md`).

## A call

A call is one line of JSON, and after a line break any bytes. `"do"` is `"NAME.message"`. Every other name on the line is the feature's own, but for `"v"`, `"do"` and `"mode"` (`"strict"`, or `"forced"` to write over what another writer changed since).

```blood
pub fn call(name: str, ask: std.json.DocNode, body: [u8], p: project.Project) -> feature.Reply
```

`name` is what follows the point. `ask` is the first line. `feature.scene_of(ask, p)` is the scene named by `"scene"`, or the one that is open. `body` is what follows the first line.

### Reading a field

Read every field with `feature.text`, `feature.number`, `feature.flag` or `feature.texts` (a list of texts; one text, or texts with commas in one, count as a list); `feature.has` says whether it is there. They are the only way in, so that every message of every package reads a field the same way:

| The field holds | The reader gives |
|---|---|
| Nothing, or `null` | Nothing: the field is absent |
| The kind asked for | The value |
| A flag or a number in quotes, as `"false"` or `"3.5"` | That flag or number: small models write them so |
| A number, read as a text | Its text, as an id `7` |
| Any other kind, as `"ripple":0` or `"at":"soon"` | They fail with `feature.Wrong`, whose `why` names the field and what to send |

A field of the wrong kind is never passed over as if it were absent: a model that sends `"ripple":"no"` must not get the opposite of what it asked for. The readers fail, so the compiler makes each call say what happens then. Let it reach `call`, and refuse there with its line:

```blood
pub fn call(name: str, ask: std.json.DocNode, body: [u8], p: project.Project) -> feature.Reply {
    let reply = answer(name, ask, body, p) catch { wrong => return feature.refuses(wrong.why) }
    reply
}

priv fn answer(name: str, ask: std.json.DocNode, body: [u8], p: project.Project) -> feature.Reply fails { feature.Wrong } {
    match name {
        "nudge" => nudge(ask, p)?,
        _ => .Unknown,
    }
}

priv fn nudge(ask: std.json.DocNode, p: project.Project) -> feature.Reply fails { feature.Wrong } {
    let id = feature.text(ask, "clip")? ?? return feature.refuses(NO_CLIP)
    let ripple = feature.flag(ask, "ripple")? ?? false
```

The same call on the same project must give the same answer: no clock, no random numbers, nothing kept between calls. A host plays its journal again after a trap and has to arrive at the same project. Nothing a caller sends may trap: check a number before it is used as an index or added to a time.

Every message is also sent at random: `check/random/run.mjs` takes the messages and their fields from the tables of the README of the package (those that begin with "Message" or "Operation"), its `guides.txt` and the refusals, and sends them as a person and two agents to one project with every kind of clip. No package has to say anything for it. What it finds names a seed: `CORE_WASM=core.wasm node check/random/run.mjs SEED`.

Times are ticks, 120,000 a second.

## The four answers

| `feature.Reply` | The caller gets |
|---|---|
| `.Says { values, text }` | `"ok":true,"same":true`, the values as `"got"`, and `text` after the first line. Nothing changed |
| `.Does { label, edits, values }` | The edits run as one step under `label`. `"ok":true`, its count as `"seq"`, the values as `"got"`, and the step to send. When `project` refuses an edit, the step is not made and the answer is `"kind":"refused"` with the reason of `project` |
| `.Refuses { why }` | `"ok":false,"kind":"refused","same":true` and the line. Nothing changed |
| `.Unknown` | `"ok":false,"kind":"call"`: no such message |

`"same":true` says that the project is as it was. A host does not keep such a call in its journal.

Values are written with `feature.Values`: `text`, `count`, `whole`, `number`, `flag`, `json`.

A refusal is one line for a person or a small model. It says what is wrong and what to send instead: the name that is missing with a sample, the ids there are, the smallest number that works.

## Samples

`check.mjs` opens `samples/project.json` as the writer `tab` and sends these in this order. `>` is the call, `|` what follows its first line, `<` the first line of the answer, `=` what the step it sends holds. A `*` stands for a count that is not part of the contract.

A message that reads:

```sample
> {"v":1,"do":"example.where","clip":"c2"}
< {"v":1,"ok":true,"same":true,"got":{"clip":"c2","track":"t-main","start":360000,"duration":240000}}
```

A message that changes. The answer is that of `run`: `send` lists the steps to send on, as their count and length, and their texts follow the first line.

```sample
> {"v":1,"do":"example.nudge","clip":"c2","by":4000}
< {"v":1,"ok":true,"seq":1,"got":{"clip":"c2","start":364000},"send":[[1,*]],"writer":"tab","seen":0,"next":2,"waiting":1,"open":false,"quiet":false,"undo":"Nudge"}
= {"writer":"tab","seq":1,"label":"Nudge","edits":[{"do":"setClip","scene":"s","id":"c2","set":"start","to":364000}]}
```

A message with bytes after its first line:

```sample
> {"v":1,"do":"example.rename","clip":"c0"}
| Cold open
< {"v":1,"ok":true,"seq":2,"send":[[2,*]],"writer":"tab","seen":0,"next":3,"waiting":2,"open":false,"quiet":false,"undo":"Rename"}
= {"writer":"tab","seq":2,"label":"Rename","edits":[{"do":"setClip","scene":"s","id":"c0","set":"name","to":"Cold open"}]}
```

A refusal, and a message nobody has:

```sample
> {"v":1,"do":"example.nudge","clip":"c9","by":4000}
< {"v":1,"ok":false,"kind":"refused","why":"There is no clip \"c9\". Send one of: title, c0, c1, c2.","same":true}
```

```sample
> {"v":1,"do":"example.nudge","clip":"c0","by":-4000}
< {"v":1,"ok":false,"kind":"refused","why":"The clip would start before 0. Send \"by\" of 0 or more.","same":true}
```

A field of the wrong kind is refused by its name, by the readers of `feature`:

```sample
> {"v":1,"do":"example.nudge","clip":"c2","by":"far"}
< {"v":1,"ok":false,"kind":"refused","why":"\"by\" is a number, as \"by\":3.5.","same":true}
```

```sample
> {"v":1,"do":"example.fly"}
< {"v":1,"ok":false,"kind":"call","why":"this editor knows no \"example.fly\"","same":true}
```

Undo takes a feature's step back like any other:

```sample
> {"v":1,"do":"undo"}
< {"v":1,"ok":true,"seq":3,"send":[[3,*]],"writer":"tab","seen":0,"next":4,"waiting":3,"open":false,"quiet":false,"undo":"Nudge","redo":"Rename"}
```

After these, and one more undo, the project saves to the bytes of `samples/project.json`. `check.mjs` checks that too.

## Clips that wait for the person

An agent can stage an edit for the person (`review.note` with `"review":true`). Until the person keeps or rejects it, `core` refuses each step of an agent's message that changes, moves or removes a clip the note holds, or the note itself: a package does not have to ask, and `"over"` does not help. A change before such a clip is free; the clip goes along and `core` moves its note with it, in the same step. An agent is a writer named `agent`, or `agent-` and more. What it sends with `"person":true` counts as the person's. Undo takes back only the writer's own last step and is not held.

## Several messages as one step

Between `begin` and `end` of a writer, what a message does is more of the step that is open, and not a step of its own. Each message sees what the ones before it did. `end` sends them as one step, and one undo takes all of it back. The answer of such a message has `"got"` and no `"seq"`. A list of operations of an agent with `"one":true` is made this way (`server/agents.js`).

## For agents

An AI program reaches every message of every feature package through the server's `do` (`agent/README.md`): `{"do":"NAME.message", ...}`. Nothing is to be added to the server for it.

What the agent reads about your messages is `NAME/guides.txt`. Its first line, before the first topic, says what a person would want from the package, in at most 60 characters ("The project's files: add, list, find again."). That line is all `guide topics` says of the package, so it grows by a line with a package and not with every message (the first guide names only the lists for whole jobs: a small model reads about every name it sees); `guide NAME` then lists the package's topics. A package that is rarely wanted has a second line there, `also: ` and at most 24 characters ("also: check, GIF, chapters"): such packages share its last line. A line `== topic` starts a topic; name it after the message, as `== NAME.message`. A topic `== NAME` is the package's own guide, told after the list of its topics. A message without a topic is told by its row in the table of `NAME/README.md` (`| `NAME.message` | fields | what it does |`, or two columns; a row may name several messages), and a package without the first line by the first sentence of its README. Say in two or three lines what it takes, and show one call that runs, on a line of its own that starts with `{`. A small model pays for every word, each time it asks. The check of the server lists the topics, reads every sample line as JSON, and fails when a message has no guide or the line of a package is longer than 60 characters.

- **The samples run.** Hold every sample line by a test of your package that runs it (`animation/guide_tests.blood` is one). The check of the server runs those of `agent`, in the order of the topics, in one project. What a sample needs and that is not there yet, a line `#{"do":…}` before it makes: the check runs it, an agent never reads it.
- **What another package does.** A line `[animation] …` is read only while there is a feature package of that name, a line `[no text] …` only while there is none. Say in one line what has no operation yet, so that a model does not search for it.
- **The time.** The module has no clock. The server tells the date and time as `"now"` (`2026-01-02T03:04:05.000Z`) to the messages of `agent`; another package gets it when it asks for it.
- **What follows.** Pass the edits of a step that moves a clip or changes its settings through `animation.with_follows`, or clips that follow others fall behind. `core` adds two things to every step of a message by itself: a compound clip gets as long as the scene it shows, and a new clip plays the audio track that was chosen for its file.

### What a package keeps outside the project

The project's text has no place for the data of a package, and the module reads no files and has no clock. What a message needs from outside, the package names in `NAME/wants.txt`, a line each: `caption: words`, or `*: kept` for every message. The server fills it into the first line of the call before the module sees it, so it is part of the call the journal holds, and a replay needs neither the files nor a clock.

| Thing | The field a message reads |
|---|---|
| `now` | `"now"`: the date and time as text, `2026-01-02T03:04:05.000Z` |
| `kept` | `"kept"`: what the package keeps beside this project, as the JSON it gave back last; `{}` at first |
| `library` | `"library"`: what the package keeps for the person, for every project (styles, templates, presets); `{}` at first |
| `templates` | `"templates"`: the person's own templates, `[{"id","name","group","seconds","fields":[{"id","name"}]}]`, from the `"about"` of each file. When the call names one (`"template":"own:ID"`, or a panel's `"key"` that ends so), that one whole instead, as `"template_file"`, left out when it is gone. `"keep_template":{"id","file"}` in an answer keeps one of 256 kB at most, `"file":null` takes it away. The files of the project that its clips play (`mediaId`, masks, fonts by their family) are kept with it, 40 and 200 MB together at most: nothing to do for the package, and `keep_template` is refused when one is missing. Always the server's own |
| `template_files` | No field. When the call places one of those templates (`"template":"own:ID"`, or the `"key"` `template:own:ID`), the files it plays are among the project's files before the package sees the call, and `"template_file"` names them by the ids they have there. What was brought for a call that is refused goes again |
| `packs` | `"packs"`: the text styles and fonts of the packs (`server/packs.js`), `{"styles":{"short-form: Bold":{…}},"fonts":{"Brush Pen":"Short form"}}`; left out when they have none. A look is `{}` but in a panel and for the style that the call names. Their templates come after the person's own in `"templates"`, with the `"pack"` they are from, and are named `"short-form:opener"`. Always the server's own |
| `pack_list` | `"pack_list"`: what an agent hears of the packs, or of the skill in `"skill"`: `{"text"}`, or `{"why"}`. Always the server's own |
| `facts` | `"kind"`, `"length"` (seconds), `"width"`, `"height"` of the file that `"media"` names, or that the clip in `"clip"` plays |
| `file` | `"file"`: what is in the 3D model that `"media"` names or the clip in `"clip"` shows, `{"parts":["Head"],"animations":[{"name","seconds"}],"height":1.9}`; left out for any other file |
| `words` | `"words"`: the words of that file, `[{"text","start","end","highlight"}]` in seconds of the file. When there are none the server refuses the call and says how to send them. With `"voice"` naming a clip they are the words of what that clip plays, left out when there are none; a 3D model has none |
| `gone` | `"gone"`: the ids of the project's files that are not where they were |
| `opened` | `"opened"`: what lies in the opened folders and is not in the project yet, `[{"folder","files","more"}]`; left out unless the project has no files or the message has `"folders":true` |
| `files` | `"files"`: the project's files with a picture, `[{"id","width","height"}]`; a 3D model has no size and is seen in a picture as large as the frame: `{"id","frame":true}` |
| `media` | `"media"`: every file of the project, `[{"id","name","kind","length","missing","width","height","silent","audio"}]`; `kind` is video, image or audio, `length` in seconds, `missing` for one that is not where it was, `silent` for a video without sound, `audio` how many audio tracks it has when there are several |
| `found` | `"found"`: what the sources of sounds have by the name in `"query"`. Always the server's own. It takes time: an agent may be told to send the call again, and a page gets 202 with `"fetching"` |
| `fetched` | `"fetched"`: the sound that `"source"` and `"ref"` name, brought into the project's files: `{"id","name","length","credit"}`. Always the server's own, and it takes time |
| `places` | `"places"`: where the files of the clips in `"clips"` belong beside each other, by what they heard. It takes time |
| `before` | `"before"`: the words the file in `"media"` has already, when `"heard"` comes with the call. Always the server's own |
| `heard` | `"heard"`: the seconds that were listened to, by the id of the file, also of one in which nobody speaks: `{"take-1":[[0,60]]}`. A file with words that is not in it was heard as a whole |
| `spoken` | `"words"`: the words of every file that has some, by its id: `{"take-1":[["so",0.5,0.8]]}` |
| `versions` | `"versions"`: the earlier versions of the project, `[{"id","at","kind","label","seconds","clips","draft"}]` |
| `version` | not a field: the text of the project as it was in the version the caller names (`"version":"v3"`) follows the first line, or `{"from":…,"to":…}` with two of them. The server takes those names out of the line |

- **To keep something**, put it into the answer as a value of the same name: `v.json("kept", …)` or `v.json("library", …)`. The server stores it and takes it out of what the caller sees. Keep it small: it travels with every call that wants it.
- **A message a page sends at its own seat** needs the same: the page asks the server for it (`POST /given/PROJECT`, NOTES.md), and sends back what is to be kept.
- **Who wins.** A field the caller sends itself wins over a filled one. Not `"kept"` and `"library"`: those are the server's alone, and what a caller sends under these names is dropped.
- **Not a step.** What is kept outside the project is not undone by undo. A change that has to be undone belongs into the project, as an edit.
- **Nothing else is added** to a call: a package may refuse fields it does not know.
- The files are `<project>/kept/NAME.json` and `.library/NAME.json` in the folder of the projects (`server/outside.js`). `media` is the package to copy from.

## A panel

A feature shows itself in a place of the editor's frame. It draws nothing: it answers what is in its panel as a list of parts, and the page lays them out, in every editor style and both languages. The frame is the package `shell`.

**The place.** The frame has four places: `bin`, `preview`, `settings` and `timeline`. A place has a row of tabs, and a tab is the panel of one feature. A feature can have a tab in two places, such as `text` in the bin and in the settings, and answers each by `"place"`. In the settings a tab is only there while its panel has parts: answer an empty list when nothing that is selected is yours. `shell/panels.blood` lists them, one line each: the place, the prefix of the feature, and the name on the tab. That line is all a feature adds outside its own folder. Tabs are few: a feature that only helps with what another tab shows stands in that panel (`guests_of` there; `moments` does, under the files and over the settings of a clip, and `cutout` among the effects). Where a place stands and how big it is belongs to the editor style and to the person, who drags the lines between the places.

**The data.** While its tab is open, the frame sends the feature `NAME.panel`. It sends it again when the project, the selection or the playhead has changed, so the answer depends on nothing else:

| Field | Holds |
|---|---|
| `"place"` | `"bin"` or `"settings"`: where the panel stands |
| `"scene"` | The scene that is open |
| `"clips"` | The ids of the selected clips, none when nothing is selected |
| `"at"` | The playhead, in ticks |
| `"lang"` | `"en"` or `"id"`: the language of the labels to answer |
| `"tab"` | Only for `looks` in the bin, in a style where transitions have a tab of their own: `"effects"` or `"transitions"`. Without it, both |

The answer is `.Says` with one value, `"parts"`: a list in the order of reading. A part is `{"kind", "key", "label", "side", "on"}` and what its kind has more; `"side"` may be left out, and `"on"` is true when left out.

| `"kind"` | Shows | `"side"` | More | Comes back as |
|---|---|---|---|---|
| `"text"` | The label on a line of its own | `"title"` for a heading, `"quiet"` for a hint, else plain | | |
| `"button"` | A button. Buttons that follow each other share a line. Not `"on"`: grey, and no press comes | What holds now, shown beside the label, as `"2x"`. `"now"`: this is the one of several that is in use | | `press` |
| `"switch"` | A label with a switch | `"on"`, or empty | `keyed` as for a number | `press`; the mark as `press` with `keyed KEY` |
| `"field"` | A line to type in, with the label as its name | The text in it | | `typed` |
| `"lines"` | A field of several lines. Enter makes a line. While it is typed in, the text comes as it is so far, as with a slider, so the film shows it; leaving the field or Ctrl+Enter keeps it, Escape takes it back. An empty field sends nothing | The text in it | | `typed` |
| `"number"` | A number to type; a slider with it when it has both ends. It is shown with one digit after the point at most, or with as many as its `step` has; the value itself stays exact | The number as text. Empty: the selected clips differ | `least`, `most`, `lowest` and `highest` where a typed number may go further than the slider, `step`, `unit` (shown after it). `first`: where the clips differ, the value of the first one, from which an arrow key or a pull goes on. `byFactor`: true, the slider goes by factors: as far from 1 to 10 as from 10 to 100. `keyed`: `"on"` with a keyframe at the playhead, `"off"` without, `"away"` while the playhead is beside a selected clip; it shows a mark to press. `moves`: what the setting does by itself, `{"now","slider","color","curve","inside"}`; it shows a wave that opens the movements to choose, a picture of `curve` (heights from 0 to 100) and the parts `inside`. `Sheet.setting` of `animation` makes it | `typed`; the mark as `press` with `keyed KEY`, the movement with `moves KEY sway SLIDER`, which goes to `animation` |
| `"choice"` | One line that opens a list | The key of the item in use | `items`: `[{"key","label"}]`. `font`: true draws each label in the font it names | `typed` with the key of the item |
| `"color"` | A swatch that opens a colour picker | The colour as `"#ffd60a"`, empty for none | `none`: true when it can be switched off. `keyed` as for a number | `typed` with the colour, or empty for none |
| `"sample"` | A tile with its label drawn in a text style, beside others of its kind | `"now"` for the one in use | `look`: `font`, `color`, `bold`, `upper`, `outline`, `outlineWidth`, `background`, `radius`, `shadow`, `spoken`, `important`; what is missing is none. Widths are shares of the size of the letters, `radius` is percent. The second word is drawn in `spoken` or `important` | `press` |
| `"tile"` | A tile with the picture of a file, and its name under it | What stands in its corner, as `"0:12"` | `media`: the file, or nothing for something that has no picture: with `drag` the tile then shows what a press on it does to a picture of the project, tried on a small project of the page's own. `shape`: `{"kind","width","height","settings","seconds","duration"}`, a graphic that the tile shows itself, painted as in the film at that second. `letters`: an emoji that stands for it. `picture`: the address of a picture beside the page's own scripts, as `"characters/cap.webp"`. With one of these three a single press is enough. `hint`: a short line for the tip. `drag`: true when it can be dragged to the timeline. `listen`: the address of a sound, which a press on the tile plays | `press`, by its plus, a double click or Enter; let go over the timeline as `drop` |
| `"more"` | A line that unfolds what follows, up to the next `"more"` or `"end"` | `"open"` when it is unfolded at first, else a word for the end of the line, as `"8 s"` | `play`: `{"media":"rec","parts":[[57.8,59.2],[60.5,66]]}` gives it a button that plays these seconds of the file. Without `parts` it is the whole file, and a picture is shown large. `reorder`: true when this heading can be dragged above or below the next `"more"` with `reorder`, until `"end"` | Nothing: the page keeps what a person folded, by its key. `reorder`: `moved` with this `"key"` and `text` the key it lands before, or empty to land after the last |
| `"end"` | The end of what a `"more"` folds | | | |
| `"space"` | Room between two groups | | | |
| `"curve"` | A curve drawn by hand in a graph, with a dot above it for each of its channels. A drag moves a point, a press on the line adds one, a double click takes one away, as does dragging it out | | `channels`: a list of `key`, `label`, `color` and `side`, the points as `"0/0 0.25/0.15 1/1"`: x to the right and y up, 0 to 1, in the order of x; empty when the selected clips differ. `least`, `most`: how many points. The line between them is the one of the effect `curves`, or with `soft`: true one that is level at each point. `level`: how high the usual value stands, 0 to 1; without it the usual line goes straight up. `far`: the line is one of speeds, so many times slower at the bottom and faster at the top, and says them. `behind`: a message about the shown frame, whose answer has bars from 0 to 100 as `all`, `red`, `green` and `blue`; they stand faintly behind the lines of the channels whose keys end so, `all` behind any other. It is sent with `at`, the playhead in seconds, whenever that stops | `typed` with the key of the channel and all its points |
| `"easing"` | The way from one keyframe to the next as a graph with two handles, and the ready ones as small drawings under it | The key of the ready one in use, empty for another | `handles`: `"0.42 0 0.58 1"`, x and y of the first and of the second one, as in CSS; empty for a curve that has none. `items`: `[{"key","label"}]`; one whose key is four numbers is the person's own, and has a cross. `keeps`: true when a curve made by hand can be kept | `typed` with the key of the item, or with the four numbers. `typed` with the key `keepCurve` or `dropCurve` and the four numbers: to keep it beside the projects, or to take it away |
| `"bands"` | An equalizer as a graph: across is the pitch from 20 Hz to 20 kHz, up is louder, to 24 dB either way. A drag moves the point of a band, a double click makes it flat, the arrow keys go by small steps | | `bands`: a list of `key`, `label`, `name` as `mid1`, and `cuts`: true for one that only goes to the sides. `values`: the settings of the effect by their names, as `mid1Hz`, `mid1Db` and `mid1Q`. `clip` or `track`: whose sound is drawn behind the curve while the film plays | `typed` with the key of the band and `"1200 4.5"`, its hertz and decibels; one that cuts has only the first |
| `"area"` | A box over the clip in the preview, with eight handles, as long as the part is on the page. In the panel stands how large it is. The handles are on one at a time: the first, the one that came last, or the one pressed; the others are dashed | Left, top, width and height, as shares of the whole picture of the clip before its place, size and turn: `"0.72 0.04 0.2 0.08"` | `clip`: a clip of the open scene. `turn`: degrees clockwise around the middle of the box. `loose`: true when it may lie outside of the picture. `shape`: `ellipse` or `diamond` to draw that inside the box. Without a `side` (the selected clips differ) there is no box | `typed` with the four numbers |
| `"pick"` | A button. After a press the pointer is a cross over the clip in the preview, until a click, a second press or Escape. Grey while the clip is not in the picture | | `clip`. `color`: true to get the colour there too, from the file of the clip, before its effects | `typed` with `"x y"`, shares as above, and with `color` `"x y #00b140"` |
| `"pose"` | A hint, and over the preview a line for each part of a 3D model, as long as it is on the page. A press picks a part, a drag turns it, with Shift toward the viewer or away; the arrow keys turn the one that has them | The part that is picked | `clip`: a clip of the open scene. `items`: `[{"key","label"}]`, the parts by the names of the file | `typed` with the name and its three turns in degrees: `"ArmR 10 0 -45.5"`. The one that is picked comes as `typed` with the key `part` |
| `"draw"` | A button with a sign, beside others of its kind. After a press the pointer is a cross over the preview, and one drag there draws a shape; a second press or Escape gives up. Shift makes a square, or a line in steps of 45 degrees | | `shape`: `box`, `circle`, `arrow` or `underline` | `typed` with `"x y x y"`: where the pointer went down and where it came up, in shares of the frame from its left top |
| `"corners"` | A shape of one's own over the clip in the preview. Without a `side` a button: after it each press in the picture is a corner, a drag makes a curve, and the first corner or Enter closes the shape. With one a hint, and the corners can be dragged as long as the part is on the page; a press on the edge adds one, two presses or Delete take one away, Alt makes a curve | The corners: `"x y inX inY outX outY;…"`, from the middle of the shape and before its size and turn, as shares of the picture; the handles count from their corner | `clip`. `x`, `y`: the middle of the shape from that of the picture, in shares. `scale`, `turn` | `typed` with the corners in the same words, from the middle of the picture |
| `"face"` | A button that opens the whole picture of a clip over the preview, to draw a box in it and to choose below or above. Escape gives up | The box and the side it has now: `"0.72 0.04 0.2 0.08 bottom"`, empty for none | `media`: the file. `second`: which moment of it. `on` | `typed` with the same text, once, when it is done |
| `"meter"` | How much an effect turns the sound down now, in decibels, with a bar, while the film plays | | `clip` or `track`: whose effect. `effect`: which, as `"comp"` | Nothing: the page listens by itself (`web/sound/down.js`) |
| `"search"` | A field that shows only the buttons, samples and tiles after it that have its letters in their label or hint, and unfolds them | | | Nothing: the page looks by itself |

The page gives the settings the names of the editor style, by feature and key (`web/names.js`). A panel says its own names and keeps its keys.

A kind the page does not have yet is added once, in `web/panel.js` and in this table, not by a feature.

**Presses.** A press on a button comes back as `NAME.press` with the `"key"` of the part and the fields above. A reorder that ends somewhere else comes as `NAME.moved` with the `"key"` of what was dragged and `text` the key it lands before, or empty to land after the last in the list. A typed text comes as `NAME.typed` with the `"key"`, when the field is left or Enter is pressed; the text follows the first line. So do numbers, colours and choices, as text. While a slider, a colour, a curve or an area is dragged, or a text of several lines is typed, `typed` comes again and again, each time for the project as it was before the drag, and all of it is one step in the end: the editor takes the step back and opens it again, and a feature need not know. A tile let go over the timeline comes as `NAME.drop` with `"key"`, `"at"` in ticks and `"track"`, the id of the track under it or empty. When several clips are selected, a press is for all of them. Answer `.Does` to change the project: it is one step, and undo takes it back. Answer `.Says` when nothing is to change, and `.Refuses` with a line for the person: it shows over the timeline for a while.

The values of an answer to `press`, `typed` or `drop` can hold two more things for the page: `"select"`, a list of ids of clips to select, such as the ones it made, and `"at"`, a moment in ticks for the playhead.

**What the project does not hold.** `wants.txt` works for `panel`, `press`, `typed` and `drop` as for every message, with one more line for each in `editor/wants.blood`; `check/wants.mjs` says when it is missing. `check/names.mjs` finds a name that two files of a package both declare, before the compiler does. The page knows `media`, `files`, `now` and `spoken`, and `part`: what `model` answered last as `"part"`, the part of a 3D model that is picked.

**What takes time.** When a clip has to be heard first, or a picture taken out of a video, a press answers `.Says` with `"needs"` (`"measured"`, `"beats"`, `"picture"`, or none when only the server has to fill the message in) and `"send"`, the message to send then. `web/needs.js` gets it and sends the message as the person's step. `sound/README.md` and `scenes/README.md` have the fields.

**The files.** The tab `media` of the bin is the page's own (`web/bin.js`): the files are the page's and the server's, not the project's.

**Not written yet.** A feature without `panel` answers `.Unknown`. Its place shows the name of the tab and nothing else.

A worked example: a panel for `example` that moves the selected clip a second at a time. The line in `shell/panels.blood`:

```blood
tab(.Settings, "example", "Nudge")
```

In `example/messages.blood`, two more names in `call`, and:

```blood
priv const SECOND: i64 = 120000

/// Reads: what the panel shows for what is selected.
priv fn panel(ask: std.json.DocNode, p: project.Project) -> feature.Reply fails { feature.Wrong } {
    let s = feature.scene_of(ask, p) ?? return feature.refuses(NO_SCENE)
    let ids = feature.texts(ask, "clips")? ?? []
    let indonesian = (feature.text(ask, "lang")? ?? "en") == "id"
    let v = feature.Values.new()
    if ids.len() != 1 {
        let hint = if indonesian { "Pilih satu klip" } else { "Select one clip" }
        v.json("parts", "[{\"kind\":\"text\",\"key\":\"hint\",\"label\":\"$hint\",\"side\":\"quiet\"}]")
        return feature.says(v)
    }
    let c = s.clip(ids[0]) ?? return feature.refuses(no_such(s, ids[0]))
    let back = if indonesian { "Mundur 1 detik" } else { "Back 1 s" }
    let on = if indonesian { "Maju 1 detik" } else { "On 1 s" }
    // A clip at 0 can't go back: the button is there, and grey.
    let can = if c.start.ticks >= SECOND { "true" } else { "false" }
    v.json("parts", "[{\"kind\":\"button\",\"key\":\"back\",\"label\":\"$back\",\"on\":$can},{\"kind\":\"button\",\"key\":\"on\",\"label\":\"$on\"}]")
    feature.says(v)
}

/// Changes: a press is the same step as the message an agent sends.
priv fn press(ask: std.json.DocNode, p: project.Project) -> feature.Reply fails { feature.Wrong } {
    let s = feature.scene_of(ask, p) ?? return feature.refuses(NO_SCENE)
    let ids = feature.texts(ask, "clips")? ?? []
    if ids.len() != 1 { return feature.refuses("Select one clip.") }
    let c = s.clip(ids[0]) ?? return feature.refuses(no_such(s, ids[0]))
    let by = match feature.text(ask, "key")? ?? "" { "back" => 0 - SECOND, "on" => SECOND, _ => return .Unknown }
    if c.start.ticks + by < 0 { return feature.refuses("The clip would start before 0.") }
    .Does { label: "Nudge", edits: [project.Edit.set_clip(s.id, c.id, .Start(tempo.Time { ticks: c.start.ticks + by }))], values: "" }
}
```

What travels, with the clip `c2` selected and "On 1 s" pressed:

```json
{"v":1,"do":"example.panel","place":"settings","scene":"s","clips":["c2"],"at":0,"lang":"en"}
{"v":1,"ok":true,"same":true,"got":{"parts":[{"kind":"button","key":"back","label":"Back 1 s","on":true},{"kind":"button","key":"on","label":"On 1 s"}]}}
{"v":1,"do":"example.press","key":"on","place":"settings","scene":"s","clips":["c2"],"at":0,"lang":"en"}
```

The press answers like every message that changes, and the frame asks `example.panel` again. Test a panel as any message: call `call` with `"panel"` and `"press"` in the package's tests. Labels are few words; a label with a quote or a backslash in it has to be written as JSON writes it.

## From JavaScript

```js
host.message("example.nudge", { clip: "c2", by: 4000 });   // web/host/host.js
seat.message("example.nudge", { clip: "c2", by: 4000 });   // web/host/seat.js: sends the step on by itself
```

Both answer the first line as an object. A read has what followed the first line as `text`.

## Tests

- **In the package:** call `call` with a project made in the test, and run the step of the answer with `project.Client.alone`, as `example/messages_tests.blood` does. State each rule, each refusal, and that undo gives the bytes of before.
- **Through the module:** a sample on this page, or a check beside the server's (`server/tests/`), when the message matters to an agent or a page.
