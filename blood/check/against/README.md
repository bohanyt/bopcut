# Against the old editor

The second check of [DESIGN.md](../../DESIGN.md) section 6: the same actions in the first editor and in the new one, and their projects compared by what they mean.

- **`scripts.mjs`** and the files `scripts-….mjs` it joins have the actions, in scripts of 1 to 16 so that a difference is easy to place. Each is written twice: what is done in the first editor, and the messages for the new one. `kit.mjs` has the words they are written with.
  - `act`: the ops an agent sends (`docs/agent/ops.md`).
  - `person`: steps on the first editor's page, for what only a person can do there: its buttons, its menus, dragging.
  - `asked`: a question, such as what an export will be. The answers are compared instead of the projects.
- **`old.mjs`** drives the first editor from outside: a new project, one draft for each action, and its project file after each. **`person.mjs`** is its page in a browser: things there are found by the names a person reads. Its code is not read.
- **`new.mjs`** opens the first editor's project from before an action in `core.wasm`, sends the messages, and compares the saved project with the first editor's from after it. So a difference belongs to that one action. Each project is also opened and saved unchanged, and has to mean the same.
- **`meaning.mjs`** says what counts. Not counted: ids, the order of names, dates, settings written out though they are as usual, and empty tracks. A clip that is pointed at goes by its track and start.
  What the first editor measured (a loudness, where somebody speaks, a saved picture) is worked out from its project or its answer and sent along with the message, since `core.wasm` hears and sees nothing.
- **`allowed.mjs`** lists where the two differ on purpose, with the reason, and what is open, with the package it belongs to. An entry nothing needs any more is named at the end of a run.

## Running it

`samples/` has what the first editor recorded, so a run needs only the module:

```sh
CORE_WASM=core.wasm node blood/check/against/new.mjs blood/check/against/samples OUT
```

It takes a second. `OUT` gets the differences, a file for each action.

The workflow **Against the old editor** does that for every push to `against-old` and `against-more`. Started by hand with `record`, or by a commit with `[record]` in its message (`[record sound,place]` for the scripts with these words in their names), it fetches the published build of `main` first (or builds it), records the scripts again with films and sounds made by ffmpeg (`media.sh`), packs them (`pack.mjs`), and keeps the samples as the artifact `recorded`, with a picture of the page for each step that failed there. `[look]` runs only `look.mjs`, which walks through the page and keeps what it shows, to find the names for new steps. That is needed when a script changes or a new one comes.

## A line of the answer

| Line | Means |
|---|---|
| `ok` | The projects mean the same, or both editors refuse the action |
| `ok *` | They differ as `allowed.mjs` says, and the reasons follow |
| `open` | A difference, or a refusal, that waits for a package |
| `DIFF`, `NO`, `OPEN` | A difference nobody has explained, a message that was refused, a project that changes by opening it. The run fails |
| `-` | The first editor refused the action, so there is nothing to compare |
