# Contracts

What packages may count on without reading each other's code. Each page is short, has samples, and `check.mjs` runs the samples against the built modules, so a page can't say what isn't so.

| Page | For |
|---|---|
| [features.md](features.md) | Writing a feature package: how its messages reach it, what a call and an answer look like, how a change becomes a step, how it refuses |
| [frame.md](frame.md) | Drawing: the answer for one frame that a player reads |

```
node contracts/check.mjs
```

It needs `CORE_WASM` (the module of `core`) and `REEL_WASM` (the module of `reel`); `web/host/tests/run.sh` builds both and runs it. A sample that is not true fails the run and prints what the module answered instead.

Change a contract in one commit with its samples and with every reader and writer of it.
