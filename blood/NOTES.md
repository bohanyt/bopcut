# Blood packages

The editor's new parts, written in [Blood](https://blood-lang.org) 0.0.25.

| Folder | What it does |
| --- | --- |
| `clock/` | Frame rates, times in ticks (120,000 a second), timecodes |
| `project/` | A project as typed data: open, save, find, change, undo |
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
- In a function's signature, `from { … }` comes before `fails`.
