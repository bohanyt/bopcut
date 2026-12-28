# Blood packages

The editor's new parts, written in [Blood](https://blood-lang.org) 0.0.25.

| Folder | What it does |
| --- | --- |
| `clock/` | Frame rates, times in ticks (120,000 a second), timecodes |
| `project/` | A project as typed data: open, save, find, change; steps of several writers, undo per writer |
| `editor/` | The interface: timeline, details, menu, theme. All looks are in `theme.blood` |
| `web/` | The page around it: drawing, files, video, preview |
| `check/` | Checks of the built page in a real browser |
| `pkg/` | The toolkit, copied from Blood. Don't edit it |

## Commands

Run these in `blood/`. Keep the compiler's cache outside the repository: set `BLOOD_DB` to a folder of your own first.

```sh
blood check project clock
blood lint project clock
blood test clock --engine vm
blood test project/edit_tests.blood --engine vm   # one file; all of project takes about two minutes
blood test project/writers_tests.blood --engine vm --seeds 100:20 --shrink-probes 0
blood bench project                               # needs Clang
blood map --sig project                           # what the package offers
```

The page:

```sh
blood build editor.wasm.root --cdylib --target wasm32-unknown-unknown -o web/editor.wasm   # needs Clang and wasm-ld
node check/exports.mjs                            # the module has what the page calls
node check/run.mjs                                # clicks through the page in Chrome; names of subjects run only those
sh check/vm-tests.sh                              # the tests of editor/ without a C compiler
```

The **Blood** workflow builds the module and runs all of this. Its `blood-page` artifact is the page with the module.

`--engine vm` needs no C compiler. Without it, tests are built with Clang.

`--seeds START:COUNT` runs only the tests that take a seed, about six seconds a seed for the three writers. A failing seed is made smaller for minutes unless `--shrink-probes 0` is given; `--seed N` runs it again. `-k TEXT` picks tests by name.

## How `project` works

- `open(text)` reads file version 31, and 32 when the project has a multicam scene. Older and newer files are refused with a message. A damaged file gives `Damage`, with the place in the file.
- `save(p)` writes the same bytes back when the file was compact JSON and nothing changed. A file with spaces and line breaks keeps its values, not its spacing.
- Each record has a `Layout`: the order its fields had, and raw JSON for unknown fields. A known field with an unusual spelling (`1.0`, `null`) is kept too, until its value changes.
- Every change is an `Edit`. `Project.apply` makes it and returns the edit that takes it back.
- An edit names what it changes by id. Where a new thing goes in its list (`hint`, `before`, `at`) is a wish: when that place is gone it goes last, and an edit is never refused for it.
- `Project.apply` first writes the edit as JSON and reads it back, so a project holds only what every other writer would hold too. What a file can't hold is refused as `Refused.Unwritable`: a time past 2^53 − 1, a setting that is no JSON, a scene with one clip id twice.
- An edit costs one clip, not a copy of the project. Inserting or removing also shifts the clips after it on that track. Adding, removing or moving a track costs nothing later: the place of a clip is kept by its track's id.
- `changed` on a scene, track and clip is the `revision` of its last change. A view compares it to see what to draw again.
- Edits don't check editing rules. Overlaps, snapping and ripple belong in a package on top.

## Steps: several writers on one project

A person's tab, a second tab and an agent are writers. Each sends steps to one `Log`, which puts them in an order; each follows that order with a `Client`. No network and no files here: the log takes and gives text.

| File | What it has |
| --- | --- |
| `step.blood` | `Step`, `Mode`, and how a step is judged against the project |
| `wire.blood`, `wire_read.blood` | The JSON of a step and of each edit, format `STEP_FORMAT` |
| `log.blood` | `Log.propose(text)` answers `Accepted`, `Known`, `Refused`, `Gap` or `Bad`; `since`, `forget` |
| `client.blood` | A writer's side: `run`, `undo`, `redo`, the open step, `receive`, `refused` |
| `history.blood` | What a writer can undo and redo, as text |
| `room_tests.blood` | A log with several writers and mail in any order, for tests |

- A step is `writer`, `seq` (that writer's count from 1), `base`, `label`, `mode`, `origin`, `edits` and `back`. Its id is `writer#seq`.
- `back` is what the step says it replaces: for each edit, the edit that takes it back as the writer saw it. The log applies an edit, gets the reverse it sees, and compares the two as text without the wishes.
- Only that decides. `base` (the last step the writer had seen) is used to name who changed something since, never to refuse.
- `Client.run` applies at once and keeps the step as unanswered. `receive(number, text)` takes every step of the log in its order: the own unanswered steps are taken back, the log's step is applied, the own ones are applied again. `refused(seq, why)` takes one's own step back for good.
- A step that is sent twice answers `Known`; one that skips a count answers `Gap` with the count wanted. So sending again is always safe.
- `Log.forget(number)` lets go of the steps up to a save. The log still knows the last count of each writer.
- `Client.alone(project)` is a writer without a log: steps and undo for one page, tests and tools.

### What a step meets

| Case | Strict | Forced |
| --- | --- | --- |
| The field is not what `back` says | Refused with `Changed { what }`, the writer in the way, and the reverse as it is now | Applied; the answer lists what it wrote over and whose it was |
| The clip, track, note, scene, effect, mask or keyframe is gone | Refused (`NoClip` …) | Refused the same way |
| The clip went to another scene | It is gone from the scene the edit names: refused | Refused |
| The clip went to another track | A change of a field applies: the track is no part of it. Moving or removing the clip is refused, as its track is not what `back` says | Applied |
| The thing was replaced under the same id | Judged field by field like any change | Applied |
| A new thing's id is taken | Refused (`IdTaken`) | Refused |
| One edit of several is refused | The whole step is refused; `at` says which edit | The same |
| The place for a new thing is gone | It goes last | It goes last |

- **A refused step of a person.** The page takes its own version back, with the steps made after it that no longer fit, and `Outcome.refused` holds the label and the reason to show.
- **Undo** is a new step of the same writer: its edits are the kept `back`, and it says it replaces the kept `edits`. Redo is the other way round. The caller picks the mode; strict is the safe one.
- **Undo across writers.** When another writer changed the same field since, a strict undo is refused and the step stays in the history. The person can undo by force, or `History.skip()` it: older steps can then be undone, the skipped one stays done, and `unskip()` brings it back.
- **Undo after a forced step.** Undoing the forced step puts back what it wrote over, and then the other writer's undo is exact again. Before that, the other writer's strict undo is refused with the reason.
- **Undo of a removed clip whose track is gone.** The reverse of a removal carries the track without its clips and where it was (`home`). The undo brings the track back with the clip; redo takes both away again. The main track can't be removed, so its clips need none.
- **A drag** is an open step: `begin`, then `again` (replace what the drag did so far) or `extend` (add to it), then `end` or `cancel`. Only the open step is touched by these. It is not sent before `end` and follows other writers' steps while open. When its clip is deleted meanwhile, the open step is dropped, `Outcome.open_lost` holds the reason, and `end` gives nothing.
- **Two tabs of one person** are two forced writers. The last one wins and is told what it wrote over.

### The step as JSON, format 1

Frozen. A change that an older reader can't ignore raises `STEP_FORMAT`; a reader refuses a higher number by name. Unknown keys are ignored, an unknown `do` or `set` is refused by name.

```json
{"v":1,"writer":"tab-1","seq":3,"base":17,"label":"Rename","mode":"forced","undo":"tab-1#2",
 "edits":[{"do":"setClip","scene":"s-main","id":"c-image","set":"name","to":"B"}],
 "back":[{"do":"setClip","scene":"s-main","id":"c-image","set":"name","to":"Photo"}]}
```

`mode` is `strict` or `forced`. `undo` or `redo` holds the id of the step it takes back or makes again; a fresh step has neither. `back[n-1-i]` belongs to `edits[i]`.

| `do` | Keys |
| --- | --- |
| `insertScene` | `value` (the scene), `before`, `keys` |
| `removeScene` | `id` |
| `replaceScene` | `id`, `value`, `keys` |
| `setSettings` | `value` |
| `insertClip` | `scene`, `track`, `value`, `hint`, `home`: `{value, layer, before}` |
| `removeClip` | `scene`, `id`, `andTrack` |
| `replaceClip` | `scene`, `id`, `value` |
| `moveClip` | `scene`, `id`, `track`, `hint` |
| `setClip` | `scene`, `id`, then a change of the clip |
| `insertTrack` | `scene`, `value`, `layer` (`overlay` or `audio`), `before` |
| `removeTrack` | `scene`, `id` |
| `replaceTrack` | `scene`, `id`, `value` |
| `moveTrack` | `scene`, `id`, `layer`, `before` |
| `setTrack` | `scene`, `id`, `set`, `to` |
| `insertNote` | `scene`, `value`, `key`, `before` |
| `removeNote` | `scene`, `id` (the note's key) |
| `replaceNote` | `scene`, `id`, `value`, `key` |
| `setScene` | `scene`, `set`, `to` |

A change of a clip:

- `"set":NAME,"to":VALUE` for `name`, `start`, `duration`, `trimStart`, `trimEnd`, `sourceDuration`, `hidden`, `locked`, `sourceAudio`, `group`, `agentId`, `humanFields`, `transitionOf`, `transitionFrom`, `captionOf`, `attached`, `retime`, `content`. `null` empties a field that may be empty.
- `"set":"param","key":K,"to":VALUE,"at":N`. Without `to` the setting is taken away; `at` is a wish.
- `"set":"animation","path":P,"to":CHANNELS,"at":N`, all keyframes of one setting. Without `to` they are taken away.
- `"set":"effect"`, `"mask"` or `"key"` with `"item":"insert"` (`value`, `before`), `"remove"` (`itemId`) or `"replace"` (`itemId`, `value`). A keyframe also has `path` and, for a value with parts, `part`.

A track's `set` is `name`, `muted`, `hidden`, `locked` or `audioFx`; a scene's is `name`, `kind`, `space`, `canvas`, `origin`, `angles` or `template`.

- `value` is the record as the file writes it, with one addition: `"~tail":1` (or `0` for a record that was never in a file) stands before the fields the record's file does not have. So the reader holds the record with the layout its maker has, and both save the same bytes after any later edit. The marker never reaches a file.
- `hint`, `before`, `at`, `home` and `andTrack` are wishes or help for undo. They are left out when two edits are compared.
- `keys` and `key` carry the keys of notes that have no id. They are written only then.

### A new kind of edit

It touches five places in `project`, and its tests:

1. The variant, in `edit.blood` or `change.blood`.
2. Its arm where edits are applied; it returns its exact reverse.
3. Its arm in `wire.blood`.
4. Its arm in `wire_read.blood`.
5. `Edit.thing` and `Edit.part` in `step.blood`: what it names when a step is refused.

Then the generator in `writers_tests.blood` and one line in `edit_tests.blood`. `Log`, `Client` and `History` don't change.

### Cost

Measured in the VM on 3,000 clips, held by `@budget` in `size_tests.blood`:

- One edit and its undo, already read: under 3,000 steps, at most 40 allocations. The same after tracks came, went and moved.
- The same through `Project.apply`, written and read as JSON: 20,000 to 40,000 steps, at most 40 allocations.
- Neither grows with the number of clips. A step's JSON is its edits only, never the project.

To measure natively (`speed_tests.blood` needs Clang): `Client.run` of a one-clip edit; `undo`; `receive` with 1, 10 and 100 unanswered steps, as each step of another writer makes the page read and apply those again; the comparison of a clip with many keyframes when it is removed; `Log.propose`.

## Rules

- Never drop a field. What the types don't know goes to `Layout` as raw JSON.
- A new field needs three things: its name in `*_FIELDS`, a line in the read and write function, and a place in `samples/everything_tests.blood`.
- A bad file gives `Damage`, never a trap.
- A new edit returns its exact reverse, and joins the generator in `writers_tests.blood`.
- Nothing in an edit may depend on a place in a list. Ids decide; places are wishes.
- All writers must end with the same bytes. A step is applied from its JSON, also by its maker.
- Samples are made up. No real projects or media.

## Language traps

- The VM can't read files of the computer, so samples are Blood source in `samples/`.
- In the VM, `std.json.push_str` and `Bytes.push_i64` copy the whole buffer on each call. `writer.blood` has its own.
- `"#ffffff"` ends an `r#"…"#` text. Use `r##"…"##`.
- A closure type can't name its failures. Write `fails E` on the function that takes it.
- A closure that owns what it is given needs `move` on the name: `{ t, move change => … }`.
- `@inline` is refused on a function whose closure is called in more than one place.
- In a function that returns `Option`, `x?` leaves early. A test isn't one: write `x is .Some(v)`.
- `.Some(x) != y` needs the full name, `Option.Some(x)`.
- In a function's signature, `from { … }` comes before `fails`.
- `priv fn Type.method` is seen in its own file only. For a helper used by several files of a package, write a free `priv fn name(mut x: Type, …)`.
- `.None` and `.Some(x)` as the two ends of an `if` need the type on the `let`.
- A generic function that calls `std.mem.replace` needs `<T: std.Storable>`.
- A function can't return a part of a `DocNode` it was given. Check with one call, then take the part where it is used.
- A failing test with a seed is made smaller for minutes and looks like a hang. Pass `--shrink-probes 0`.
- A compiler cache belongs to one workspace. With the `BLOOD_DB` of another workspace, `blood check` answers "ok" for that other one.
