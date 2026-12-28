# Blood packages

The editor's new parts, written in [Blood](https://blood-lang.org) 0.0.25.

| Folder | What it does |
| --- | --- |
| `clock/` | Frame rates, times in ticks (120,000 a second), timecodes |
| `project/` | A project as typed data: open, save, find, change, undo |
| `timeline/` | The editing rules: what adding, moving, trimming, ripple, speed and so on do to a project |
| `picture/` | What one frame shows, and which sounds play: every value worked out, for preview and export alike |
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
blood test project/random_tests.blood --engine vm --seeds 100:60
blood test timeline/place_tests.blood --engine vm # one file at a time
blood test timeline/random_tests.blood --engine vm --seeds 100:4 --shrink-probes 0
blood test picture/picture_tests.blood --engine vm # against the frames of the editor before this one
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

## How `project` works

- `open(text)` reads file version 31, and 32 when the project has a multicam scene. Older and newer files are refused with a message. A damaged file gives `Damage`, with the place in the file.
- `save(p)` writes the same bytes back when the file was compact JSON and nothing changed. A file with spaces and line breaks keeps its values, not its spacing.
- Each record has a `Layout`: the order its fields had, and raw JSON for unknown fields. A known field with an unusual spelling (`1.0`, `null`) is kept too, until its value changes.
- Every change is an `Edit`. `Project.apply` makes it and returns the edit that takes it back. `History` stores those.
- An edit costs one clip, not a copy of the project. Inserting or removing also shifts the clips after it on that track.
- `changed` on a scene, track and clip is the `revision` of its last change. A view compares it to see what to draw again.
- Edits don't check editing rules. Overlaps, snapping and ripple belong in a package on top.

## How `timeline` works

- Each action is a function: it reads a scene (compound clips and multicam read the project) and returns `Vec<project.Edit>` for `History.run`, or fails with a `Refusal`. `Refusal.message()` is the text for the person. Nothing changes until the edits run.
- `How` holds the frame rate and the ripple setting. `Ids` makes new ids; keep one for the session. `emit.blood` says which clips are new: `new_clips(edits)`.
- An action fills a working table (`table.blood`), changes that, and calls `finish`. `finish` closes gaps, starts the main track at 0, lets linked clips follow, makes room, checks for overlaps and compares the result with the scene to get the edits. A new action needs no code for any of that.
- `emit.blood` is the only file that builds edits.
- Clips are found by id. The file keeps the clips of a track in any order, so sort by start where order matters.
- Clips never overlap on a track. An action that would make them overlap picks another track, pushes the others, or is refused.

## How `picture` works

- Keep one `Picture` per project. `Picture.frame(project, scene, time, media)` gives a `Frame`: layers from the lowest up, with every place, setting, effect and mask at that moment. `Picture.sounds(…)` gives the sounds of a stretch of time, each with `gain_at` and `source_at`. A renderer needs nothing else from the project.
- Frames that are equal look the same, so the second one needs no drawing. What moves by itself has a `Clock` or `seconds`, which makes its frames differ.
- `Media` says what the project doesn't know of its files: size, no sound, a 3D model, moves by itself.
- `Picture` keeps the clips of each track by start, and looks again only at tracks whose `changed` is new. A frame then finds its place by halving and walks back over the clips that still play.
- Not here: how a text is laid out, 3D scenes, pixels. Their layers carry all settings, already worked out. `Layer.size` is `None` where only the one who draws it knows.
- `defaults.blood` has what a setting is when nobody set it, and its limits. A new effect, mask or shape goes there.
- A setting that follows another clip is read from the keys in the file. Whoever changes the other clip makes those keys again.
- `samples/` has what the editor before this one gave for made-up projects. The tests allow a difference of 0.0001, of a value's size.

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
