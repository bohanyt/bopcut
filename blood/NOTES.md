# Blood packages

The editor's new parts, written in [Blood](https://blood-lang.org) 0.0.25.

| Folder | What it does |
| --- | --- |
| `clock/` | Frame rates, times in ticks (120,000 a second), timecodes |
| `project/` | A project as typed data: open, save, find, change, undo |
| `timeline/` | The editing rules: what adding, moving, trimming, ripple, speed and so on do to a project |
| `picture/` | What one frame shows, and which sounds play: every value worked out, for preview and export alike |
| `reel/` | A frame, or the sounds of a stretch of time, as flat numbers that JavaScript reads in place. The layout is in its `README.md` |
| `editor/` | The interface: timeline, details, menu, theme. All looks are in `theme.blood` |
| `web/` | The page around it: drawing, files, video, preview. `web/host/` is the toolkit's browser host, taken over as ours (`ORIGIN.md` in it) |
| `check/` | Checks of the built page in a real browser |
| `pkg/` | The toolkit, copied from Blood. Don't edit it |

## Commands

Run these in `blood/`. Keep the compiler's cache outside the repository: set `BLOOD_DB` to a folder of your own first.

```sh
blood check project clock
blood lint project clock
blood test clock --engine vm
blood test project/edit_tests.blood --engine vm   # one file; all of project takes about two minutes
blood test project/random_tests.blood --engine vm --seeds 100:60
blood test timeline/place_tests.blood --engine vm # one file at a time
blood test timeline/random_tests.blood --engine vm --seeds 100:4 --shrink-probes 0
blood test picture/picture_tests.blood --engine vm # against the frames of the editor before this one
blood test reel/reel_tests.blood --engine vm      # the numbers of a frame
node check/frame/read.mjs                         # `web/frame/read.js` against the same numbers
blood bench project                               # needs Clang
blood map --sig project                           # what the package offers
```

The page:

```sh
blood build editor.wasm.root --cdylib --target wasm32-unknown-unknown -o web/editor.wasm   # needs Clang and wasm-ld
blood build reel.core.root --cdylib --target wasm32-unknown-unknown -o core.wasm           # without an interface
node check/frame/module.mjs core.wasm             # frames and sounds out of that module, against the editor before this one
node check/exports.mjs                            # the module has what the page calls
node check/layout.mjs                             # the page reads a frame as the toolkit writes it
node check/run.mjs                                # clicks through the page in Chrome; names of subjects run only those
CHROME_WAY=boxes node check/run.mjs               # the same, with the toolkit laying out what the page lays out itself
sh check/vm-tests.sh                              # the tests of editor/ without a C compiler
```

The **Blood** workflow builds the module and runs all of this. Its `blood-page` artifact is the page with the module.

`--engine vm` needs no C compiler. Without it, tests are built with Clang.

## How `project` works

- `open(text)` reads file version 31, and 32 when the project has a multicam scene. Older and newer files are refused with a message. A damaged file gives `Damage`, with the place in the file.
- `save(p)` writes the same bytes back when the file was compact JSON and nothing changed. A file with spaces and line breaks keeps its values, not its spacing.
- Each record has a `Layout`: the order its fields had, and raw JSON for unknown fields. A known field with an unusual spelling (`1.0`, `null`) is kept too, until its value changes.
- Every change is an `Edit`. `Project.apply` makes it and returns the edit that takes it back. `History` stores those.
- An edit costs one clip, not a copy of the project. Inserting or removing also shifts the clips after it on that track.
- `changed` on a scene, track and clip is the `revision` of its last change. A view compares it to see what to draw again.
- Edits don't check editing rules. Overlaps, snapping and ripple belong in a package on top.
- `repaired(p, fresh)` runs after `open` and gives the project the editor always had after opening that file, with a list of what it did. `open` itself only reads.
- A repair is `Assumed` when it fills in or reads differently what the file says (settings left out, a frame rate of 0, a length, a note's box pulled into the picture). The file keeps its own text there until that value changes, so opening and saving still writes the same bytes. `Changed`, `Removed` and `Added` repairs change the file: an id that is there twice, a note without a time, a link to a clip that is gone, keys of a followed setting made again, a main scene made. `Repaired.changes_file()` says which it was.
- The places in the list are those of the file as it was opened. `fresh` hands in what the package can't make by itself: an id for a new scene and track, and the time now.
- `open` lets through what the editor let through: no settings or scenes, two things with one id, a clip without its source (kept as `.Other`), an old bookmark that is only a number. It still refuses a value of the wrong kind, with its place.

## How `timeline` works

- Each action is a function: it reads a scene (compound clips and multicam read the project) and returns `Vec<project.Edit>` for `History.run`, or fails with a `Refusal`. `Refusal.message()` is the text for the person. Nothing changes until the edits run.
- `How` holds the frame rate and the ripple setting. `Ids` makes new ids; keep one for the session. `emit.blood` says which clips are new: `new_clips(edits)`.
- An action fills a working table (`table.blood`), changes that, and calls `finish`. `finish` closes gaps, starts the main track at 0, lets linked clips follow, makes room, checks for overlaps and compares the result with the scene to get the edits. A new action needs no code for any of that.
- `emit.blood` is the only file that builds edits.
- Clips are found by id. The file keeps the clips of a track in any order, so sort by start where order matters.
- Clips never overlap on a track. An action that would make them overlap picks another track, pushes the others, or is refused.
- `How.by` says whose action it is. A person's leaves marks in `Clip.human_fields` on clips an agent made; `keep_persons(project, edits)` takes out of an agent's edits what would undo those.
- `pose.blood` knows where a clip is, with what it follows. A clip whose followed clip goes keeps its way: it gets keys that give the same place on every frame.
- `copy_from` and `paste_into` take the scenes of compound clips along; `copy` and `paste` only the clips.
- `trim_in` stretches a template that shows as a whole. Keep the scene from before the first stretch and hand it in: times are whole ticks, so a very short template has lost its exact ones.

## How `picture` works

- Keep one `Picture` per project. `Picture.frame(project, scene, time, media)` gives a `Frame`: layers from the lowest up, with every place, setting, effect and mask at that moment. `Picture.sounds(…)` gives the sounds of a stretch of time, each with `gain_at` and `source_at`. A renderer needs nothing else from the project.
- Frames that are equal look the same, so the second one needs no drawing. What moves by itself has a `Clock` or `seconds`, which makes its frames differ.
- `Media` says what the project doesn't know of its files: size, no sound, a 3D model, moves by itself.
- `Picture` keeps the clips of each track by start, and looks again only at tracks whose `changed` is new. A frame then finds its place by halving and walks back over the clips that still play.
- Not here: how a text is laid out, 3D scenes, pixels. Their layers carry all settings, already worked out. `Layer.size` is `None` where only the one who draws it knows.
- `defaults.blood` has what a setting is when nobody set it, and its limits. A new effect, mask or shape goes there.
- A setting that follows another clip is read from the keys in the file. Whoever changes the other clip makes those keys again.
- `samples/` has what the editor before this one gave for made-up projects. The tests allow a difference of 0.0001, of a value's size.

## How `reel` works

- `Reel` writes one frame after another into the same memory: `write(frame)` says whether it is another one, `copy_to(out)` gives it away once. Keep one `Reel` for each place that draws.
- `README.md` in it is the layout. A change of it needs `FORMAT` in `reel.blood` and in `web/frame/read.js`, the page, `check/frame/sample.mjs`, and `node check/frame/sample.mjs` to write the sample again. That script works out the numbers from the page, not from the package.
- The first row of a list is taken before its rows are filled, so that the rows of a list lie together.

## How `editor` works

- `app.blood` holds the state and one message for everything a person can do. `view.blood` draws it and has the keys. All looks are in `theme.blood`.
- The editor has no editing rules. `edits.blood`, `clip_edits.blood`, `copies.blood` and `notes.blood` ask `timeline`, do its edits as one step, and show the reason when it refuses.
- Use `Editor.step`, not `History.run`: it also keeps the compound clips right that show the changed scene.
- `commands.blood` is the list of what the menus offer. A new command is a line there and one in `choose`; a key for it goes in `view.blood` and, with Ctrl, in `web/keys.js`.
- `Editor.look` runs after every message and looks again only at tracks that changed.
- A held clip or note is worked out from where it was at the press: the last move is taken back first. The toolkit sends the moves to the element of the press, so that one must stay declared (`draw_grip`).
- Blood never adds letters up. A text on the canvas goes through `say`: the page tells how wide the whole text is (`widths.blood`, `web/widths.js`) and cuts what does not fit (`web/draw/cut.js`). A time goes through `say_time`, measured once for every time of its form. `tell` is for a name only a screen reader gets.
- The toolbar, the way back, the row at the bottom, a menu and a dialog are lists of parts (`parts.blood`). The page builds them as its own elements (`web/chrome.js`, `web/chrome.css`) and answers with `News.Press` and `News.Typed`. With `?chrome=boxes`, and in the tests of Blood, the toolkit lays the same lists out as boxes, and `write` marks their texts as texts of the page.
- Without a graphics card only the places where a frame differs from the one before are drawn again (`web/draw/changes.js`). `editor.drawWhole()` draws all of it, and a check compares the two pictures.
- A control that shows no name, or only a part of it, says its name in a tip (`web/tips.js`).
- A switched-off button is not among the controls of the page. In a check, ask `page.offers(name)`.
- What the page has to know: `Editor.report` after every frame, `plays` for the preview, `wishes` for files only the page can make. What it tells is `News`. A new number in the report goes in `REPORT` of `web/bridge.js` too.
- `?project=<folder>` opens `project.json` of a folder on the same server, with its files as `media.json` lists them (`web/projects.js`).

## The toolbar, a menu and a dialog, two ways

The same lists of parts (`parts.blood`) get on the screen in two ways. `check/subjects/ways.mjs` and `ways-speed.mjs` run both; the numbers are from GitHub's machine, which has no graphics card.

| | Boxes: the toolkit lays out, the page puts its text in | Page: the page builds its own elements (`?chrome=page`) |
| --- | --- | --- |
| Looks | the same picture, to a few pixels | the same picture, to a few pixels |
| Text | an element of the page over the canvas, placed by Blood. Blood needs the width of every whole text first: a guess, the page's answer, then a second layout before anything shows | the browser lays it out. Blood never hears a width |
| Arabic, Hindi, emoji | as the browser draws them | as the browser draws them |
| A screen reader | buttons with names. A switched-off button is not there at all. A menu is not called a menu, a dialog is called "Dialog" | a toolbar, a menu called "Clip", a dialog called by its title. Switched-off buttons are there and say so |
| Keys | Tab goes through the toolkit's order; the host moves the focus | Tab goes through the page's order, toolbar first; arrows move in a menu; a dialog keeps the focus by itself |
| Typing with an input method | arrives right, through the host's own field code | arrives right, by a plain field of the browser |
| Scrolling 3,000 clips | work 2.0 / 2.7 / 4.5 ms a frame (middle / 95% / worst) | 2.0 / 2.8 / 4.9 ms |
| To the first frame | 37 files, 2.40 MB, 181 ms | the same files, 181 ms |
| Tests in Blood | press the real boxes | say what the page would say (`News.Press`); where a button is, only the browser check sees |
| Code | marks in the text sizes, a measuring round trip, a layer of text elements, the mirror buttons | one list as JSON, one style sheet, and elements the browser already knows how to work |

The page wins for everything that is text and controls: it is less code on both sides, and names, states, the order of Tab and a real dialog come with the browser. Boxes stay right for what is drawn: clips, the ruler, handles. Texts on those stay on the canvas.

What the page way costs: its looks are a style sheet (`web/chrome.css`), fed by `Theme.vars`, so a colour is in the theme but a distance can be in two places; and a test in Blood can't see where the page put a button.

## Rules

- Never drop a field. What the types don't know goes to `Layout` as raw JSON.
- A new field needs three things: its name in `*_FIELDS`, a line in the read and write function, and a place in `samples/everything_tests.blood`.
- A bad file gives `Damage`, never a trap.
- A new edit returns its exact reverse, and joins the generator in `random_tests.blood`.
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
- The VM never frees memory. Run random tests a few seeds at a time.
- A random test that fails first looks for a smaller case. In the VM that can run out of time or memory and hide the failure: `--shrink-probes 0` shows it.
- In a function's signature, `from { … }` comes before `fails`.
- A `view` into the state that reaches what a function returns is refused (`view_escapes`), also through a call that copies it, and `.clone()` on the result does not help. Make the copy first: `let name = "${c.name}"`.
