# The frame a player reads

`picture` works out what a project shows at a moment. `reel` writes that answer as one flat list of numbers, and a player reads it where it lies in the memory of the module. A player needs nothing else of the project: not the file, not the rules of the timeline.

**The layout is [reel/README.md](../reel/README.md), format 2.** That page is the contract: every cell of every table, the colours, the order of drawing. This page adds what is frozen around it and one frame as a sample.

## What is frozen

- **The head.** Cell 0 is `0x5245454C`, cell 1 the format (2), cell 2 is 1 for a frame and 2 for sounds, cell 3 the size in cells. A reader refuses a format it doesn't know.
- **The tables and their widths:** frames 10, items 7, layers 22, looks 16, effects 4, masks 4, settings 3, numbers 1, words 5, pictures 3, sounds 14, buses 5, names 1, points 3, texts 2.
- **A new cell means a new format.** A new kind of effect, mask, transition or setting is not a new format: a reader draws the picture as it was for a kind it doesn't know.
- **The reader.** `web/frame/read.js` turns the numbers into objects. A player uses `Reader` and `Room` and never reads a cell itself.
- **The functions** of a module without an interface: `open_core`, `media_core`, `frame_core`, `sounds_core`, `close_core`, and `again_core`, which was added later. And what `frame_core` and `sounds_core` answer (0: nothing new; up to `cells`: the size; above `cells`: ask again with more; `0xFFFFFFFF`: no such scene).
- **Preview and export read the same answer.** Neither works anything out from the project itself.

Not frozen: how `picture` gets there, the names of settings (`picture/defaults.blood` has them), and the numbers a transition hands to its shader beyond those the layout lists.

## A sample

`samples/project.json` at 0.5 s (tick 60,000) of its scene `s`, with these facts about its files:

```json
[{"id":"recording","width":1920,"height":1080,"moves":true},{"id":"photo","width":800,"height":600}]
```

The answer, as `Reader` gives it, is `samples/frame.json`: the canvas, the background, and two items from the lowest up: the video `c0`, half a second into the clip and so 1.5 s into its file (the clip starts 1 s in), and the text `title` above it. `check.mjs` asks the module of `reel` for this frame, checks the head and the widths cell by cell, and compares what the reader answers with the file.

At 2.25 s (tick 270,000) the photo `c1` shows alone, in a box as wide as it is high that it fills: `samples/box.json`. The size of the layer is that of the box, and `box.shape` and `box.fit` are among its settings; [reel/README.md](../reel/README.md#layers) says how the image stands in it.

Asking for the same moment again answers 0: there is nothing to draw.

## Questions to the writer of `reel`

All are answered, in [From a module](../reel/README.md#from-a-module).

1. *`frame_core` takes `ticks` as a float and the page calls times whole numbers. What happens to a part of a tick, to a time below 0, and to a number that fits no whole number: is each of them safe to send?* **Answered:** each is safe. It goes to the nearest tick; below 0 there is only the background; NaN counts as 0.
2. *Answer 0 means "what was copied last". Is that kept for each room or for each handle? With two rooms on one handle, such as a preview and a small picture of another moment, the second could be told 0 for a frame it never held.* **Answered:** for each handle. The new `again_core(handle)` has the next answer copied whatever it is: call it when the room is another one.
3. *`sounds_core` has no answer for a scene that isn't there. Is it an empty list?* **Answered:** yes.
4. *Cell 4 of the head counts buffers and cell 5 counts texts. Where do they start for a new handle, and can a reader that lives longer than a handle see an old number again?* **Answered:** at 1, and yes, it can. Make a `Reader` for each handle.
5. *The width and height of a layer are none "when only the one who draws it knows". Is that also what a picture gets whose file `media_core` was never told about?* **Answered:** yes, and also one that was told without a size.
6. *Does `open_core` want a file as it is on disk, or one that was repaired first? A file without a main scene opens in `project` but lacks what the editor counts on.* **Answered:** one that was repaired, as the server's log saves it. `open_core` repairs nothing.
