# Against the old editor

The second check of [DESIGN.md](../../DESIGN.md) section 6: the same actions in the first editor and in the new one, and their projects compared by what they mean.

- **`scripts.mjs`** has the actions, in scripts of 3 to 16 so that a difference is easy to place. Each is written twice: the ops an agent sends to the first editor (`docs/agent/ops.md`), and the messages for the new one.
- **`old.mjs`** drives the first editor from outside, as an agent does: a new project, one draft for each action, and its project file after each. Its code is not read.
- **`new.mjs`** opens the first editor's project from before an action in `core.wasm`, sends the messages, and compares the saved project with the first editor's from after it. So a difference belongs to that one action. Each project is also opened and saved unchanged, and has to mean the same.
- **`meaning.mjs`** says what counts. Not counted: ids, the order of names, dates, settings written out though they are as usual, and empty tracks. A clip that is pointed at goes by its track and start.
- **`allowed.mjs`** lists where the two differ on purpose, with the reason, and what is open, with the package it belongs to. An entry nothing needs any more is named at the end of a run.

## Running it

`samples/` has what the first editor recorded, so a run needs only the module:

```sh
CORE_WASM=core.wasm node blood/check/against/new.mjs blood/check/against/samples OUT
```

It takes a second. `OUT` gets the differences, a file for each action.

The workflow **Against the old editor** does that for every push to `against-old`. Started by hand with `record`, or by a commit with `[record]` in its message, it fetches the published build of `main` first (or builds it), records the scripts again with films and sounds made by ffmpeg (`media.sh`), packs them (`pack.mjs`), and keeps the new samples as the artifact `recorded`. That is needed when a script changes or a new one comes.

## A line of the answer

| Line | Means |
|---|---|
| `ok` | The projects mean the same, or both editors refuse the action |
| `ok *` | They differ as `allowed.mjs` says, and the reasons follow |
| `open` | A difference, or a refusal, that waits for a package |
| `DIFF`, `NO`, `OPEN` | A difference nobody has explained, a message that was refused, a project that changes by opening it. The run fails |
| `-` | The first editor refused the action, so there is nothing to compare |
