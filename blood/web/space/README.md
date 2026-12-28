# space: 3D for the player

Plain modules, no build step. three.js is the library; it is loaded when a project shows its first 3D model, not before.

| file | holds |
|---|---|
| `source.js` | `Models`: the picture of a clip that is a 3D model, as a source of the drawer. All a caller needs |
| `settings.js` | what a model's settings say, as numbers; the clock of its animations. No three.js |
| `draw.js` | `Painter`: one graphics context, the models read for it, a model posed and drawn at a moment |
| `parse.js` | reads `.glb` and `.gltf` |
| `stage.js` | light, shadow, ground, sky |
| `shading.js`, `outline.js`, `soft-edge.js`, `textures.js` | flat and cartoon shading, the line around it, a soft edge, pixel art |

## Use

`Sources` (`web/sources`) does all of this by itself: an image layer whose settings hold `modelPlacement` is a 3D model, and the module says so for each file whose `model` is true in the list of files.

```js
const models = new Models({ address, changed });
models.source(layer, frame, scale);   // { image, slot, version, size }, or null while the file is on its way
await models.settled();
models.names(id);                     // { animations, parts }, for a panel
models.warm(id);                      // its file is read ahead
models.forget(id);
models.close();
```

**A page has to resolve two names** in its import map, next to `mediabunny`:

```json
"three": "…/three/build/three.module.js", "three/addons/": "…/three/examples/jsm/"
```

The version is in `package.json` here. Without them a model is left out and `notes` says why.

## What holds

- **A picture depends on the file, the settings and the clock of its clip**, on nothing drawn before it. Every moment sets the model back as stored, then its animations to their second, then the settings on top. Animations are never stepped.
- **The names and values of the settings** are those of projects so far; they are looked up in the frame, with the same rest values as `picture/defaults.blood`.
- A fitted model is a square as high as the shorter side of the frame; one placed `file` has the frame's shape. Its picture is drawn for the size it is seen at, in steps, up to 2,048 pixels.
- One that stays the same is drawn once. After its animation is over it stays the same.
- Nothing outside a file is fetched for it.
- A lost graphics card: the models are read and drawn anew. After three times `notes` says so.

## Not yet

- Frames that are a 3D space, with several clips, cameras, lights and a floor (`isSpace` in the frame).
- `held.*` and hands that hold a part (`hold.*`).
- Motion blur of what a model does inside its picture. The frame gives its settings only for the moment itself; the clip's own movement is blurred by the drawer.
- Models packed with Draco or KTX2, and other formats than glTF: a note says so.

## Checks

[`blood/check/space`](../../check/space), in Chrome on the build server, with models written by code: `model` measures places, movement, light, shading, damaged files and a lost graphics card; `film` draws a whole project through the module and the drawer.
