# Where this folder comes from

These files are the browser host of Blood's interface toolkit, taken over as ours:

- from https://github.com/anomalyco/blood, v0.0.25 (commit 427981f4d5a53da52eaa1f70b75170bd23c2de46)
- `abi.js`, `editor.js`, `host.js`, `render.js`, `trap.js`, `window.js` from `pkg/ui/web/js/`
- `ui.wgsl` from `pkg/ui/linux/shaders.wgsl.inc`
- MIT, Copyright (c) 2026 Anomaly: `LICENSE` beside this file

The toolkit itself, `blood/pkg/`, stays an unchanged copy. `check/layout.mjs` compares the byte
layouts in it with the ones in `abi.js`, so a newer toolkit can't silently disagree with this host.

## What is changed here

Changes are marked `Ours:` in the files.

- `host.js`: opens its window through `../bridge.js` and draws with `../draw/renderer.js`; is started
  by `../main.js` and no longer by itself; gives the page its step (`send`), so an event the page
  adds is drawn and mirrored like one of its own; has no canvases for text; Enter in a field of a
  dialog goes to the dialog; the focus still counts as the surface's after the control that had it
  went away; fields take their direction from their text; a control that did not move or change is not
  written to the page again.
- `window.js`: also answers the module's exports and its handle; takes a compiled module in place
  of its bytes, so that a new window after a trap starts at once.
- `render.js`: the renderer that owned the canvases and drew text on two more is gone. In its place
  `gpuShapes` and `canvasShapes` draw only the boxes and lines, on what the caller hands them.
  Its letters are those of the page (`../letters/letters.js`).
  `readRuns` reads the two marks the interface puts in a text's size (`editor/text.blood`).
- `abi.js`, `editor.js`, `trap.js`, `ui.wgsl`: unchanged.
