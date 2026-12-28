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

What the agent reads about your messages is `NAME/guides.txt`. Its first line, before the first topic, says what a person would want from the package, in at most 60 characters ("The project's files: add one, list them, find one again."). That line is all the first guide says of the package, so the first guide grows by a line with a package and not with every message; `guide NAME` then lists the package's topics. A line `== topic` starts a topic; name it after the message, as `== NAME.message`. A topic `== NAME` is the package's own guide, told after the list of its topics. A message without a topic is told by its row in the table of `NAME/README.md` (`| `NAME.message` | fields | what it does |`, or two columns; a row may name several messages), and a package without the first line by the first sentence of its README. Say in two or three lines what it takes, and show one call that runs, on a line of its own that starts with `{`. A small model pays for every word, each time it asks. The check of the server lists the topics, reads every sample line as JSON, and fails when a message has no guide or the line of a package is longer than 60 characters.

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
| `facts` | `"kind"`, `"length"` (seconds), `"width"`, `"height"` of the file that `"media"` names, or that the clip in `"clip"` plays |
| `words` | `"words"`: the words of that file, `[{"text","start","end","highlight"}]` in seconds of the file. When there are none the server refuses the call and says how to send them |
| `gone` | `"gone"`: the ids of the project's files that are not where they were |
| `files` | `"files"`: the project's files with a picture, `[{"id","width","height"}]` |
| `media` | `"media"`: every file of the project, `[{"id","name","missing","width","height","silent"}]`; `missing` for one that is not where it was, `silent` for a video without sound |
| `spoken` | `"words"`: the words of every file that has some, by its id: `{"take-1":[["so",0.5,0.8]]}` |
| `versions` | `"versions"`: the earlier versions of the project, `[{"id","at","kind","label","seconds","clips","draft"}]` |
| `version` | not a field: the text of the project as it was in the version the caller names (`"version":"v3"`) follows the first line, or `{"from":…,"to":…}` with two of them. The server takes those names out of the line |

- **To keep something**, put it into the answer as a value of the same name: `v.json("kept", …)` or `v.json("library", …)`. The server stores it and takes it out of what the caller sees. Keep it small: it travels with every call that wants it.
- **Who wins.** A field the caller sends itself wins over a filled one. Not `"kept"` and `"library"`: those are the server's alone, and what a caller sends under these names is dropped.
- **Not a step.** What is kept outside the project is not undone by undo. A change that has to be undone belongs into the project, as an edit.
- **Nothing else is added** to a call: a package may refuse fields it does not know.
- The files are `<project>/kept/NAME.json` and `.library/NAME.json` in the folder of the projects (`server/outside.js`). `media` is the package to copy from.

## From JavaScript

```js
host.message("example.nudge", { clip: "c2", by: 4000 });   // web/host/host.js
seat.message("example.nudge", { clip: "c2", by: 4000 });   // web/host/seat.js: sends the step on by itself
```

Both answer the first line as an object. A read has what followed the first line as `text`.

## Tests

- **In the package:** call `call` with a project made in the test, and run the step of the answer with `project.Client.alone`, as `example/messages_tests.blood` does. State each rule, each refusal, and that undo gives the bytes of before.
- **Through the module:** a sample on this page, or a check beside the server's (`server/tests/`), when the message matters to an agent or a page.
