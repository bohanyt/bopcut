# Agent guide: 3D models

Part of the [bopcut agent guide](../../AGENT.md): 3D models (GLB/glTF, VRM, FBX, OBJ, COLLADA, STL, PLY), their parts and their animation, 3D text, 3D scenes, models made from a picture, skeletons for models without bones, editing a model in Blender, and sending a scene from Blender.

## 3D models
Assets with `type:"model"` accept GLB or glTF with embedded resources, and the formats under **Model files from other programs** below. A file that is cut off or damaged, is not glTF 2.0, or points to separate files is refused at import with that reason (`The 3D model file is incomplete or damaged`, `This is not a glTF 2.0 model`, or the embedded-resources message), so it never reaches the timeline. An embedded picture (texture) the browser cannot decode does not stop the import: the editor warns, and the model is drawn without it. On an element, use `model3d:{params:{rotationY:0,modelScale:1,cameraDistance:3.5,cameraFov:45,lightIntensity:2,lightX:3,lightY:4,lightZ:5}}`; `rotationX/Y/Z` are in degrees. Numbers and colors can be animated through `keyframes` (e.g. `path:"rotationY"`). Transform and opacity work as for image elements. `modelPlacement` says where the model sits:
- `"fit"` (default): centred on its bounding box and scaled to fill a square in the middle, turning around its middle.
- `"file"`: as stored in the file, with its own units, position and origin, drawn over the whole canvas. Models placed this way with the same camera settings line up as in the scene they came from. `rotationX/Y/Z` and `modelScale` turn and scale the file's single top node around that node's own origin (with several top nodes, around the scene's origin). Export each object of a scene as its own GLB, its top node at the object's place and its origin at the object's pivot, so every object is its own clip that can be moved, turned and keyframed. The Blender add-on does this for a whole scene (**Sending a scene from Blender** below).

**Camera.** The camera looks at a point, `cameraTargetX/Y/Z` (default 0: the origin), from `cameraDistance` away. The point is in the model's units: the file's own under `"file"`; under `"fit"` the model is 2 units across, centred on the origin.
- `cameraOrbit` (degrees) takes the camera around that point: positive to the right (toward +x), so 90 looks from the right side and 180 from behind.
- `cameraElevation` (−89 to 89 degrees) raises it above the point to look down; negative looks up from below.
- `cameraRoll` (degrees) turns it about the line it looks along; positive turns the picture clockwise.
- All 0 is the camera on +z looking at the origin, where it was before these settings existed.

They and `cameraFov` take keyframes, so a camera can circle (`cameraOrbit` from 0 to 360), rise, push in (`cameraDistance`) or pan by moving its look-at point. The light (`lightX/Y/Z`) stays where it is in the scene when the camera moves, so every angle of a scene is lit alike; turning the model (`rotationX/Y/Z`) still relights it. Several clips of the same model, each with its own camera, are several angles of one scene: cut between them on one track. In the editor these settings are in the 3D tab's Camera section.

```json
{"op":"set","match":{"agentId":"scene"},"keyframes":[{"path":"cameraOrbit","time":0,"value":-30,"easing":"ease-in-out"},{"path":"cameraOrbit","time":3,"value":30},
  {"path":"cameraElevation","time":0,"value":10,"easing":"ease-in-out"},{"path":"cameraElevation","time":3,"value":25}]}
```

**The file's own animations.** A model's glTF animations play with the clip: second 0 of the animation at the clip's start, all of them together, each once, holding its last frame. The clip's time counts from the start of its source, like a video's: the second part of a split goes on where the first stopped, and trimming the clip's start skips that much of the animation.
- `modelAnimationName`: play only the animation with this name (the glTF animation's `name`; an unnamed one is `animation_<index>`). `""` (default), or a name the file does not have, plays them all.
- `modelAnimationLoop`: past its end an animation `"once"` holds its last frame (default), `"loop"` starts again, `"pingpong"` plays back and forth. With all of them playing, each loops on its own length.
- `modelAnimationSpeed` (0–10, default 1): 2 plays twice as fast, 0.5 half as fast, 0 holds the start frame.
- `modelAnimationStart` (seconds, default 0): where in the animation the clip's source starts. A walk cycle can start mid-stride.
- `modelAnimation: "still"` holds the frame at `modelAnimationStart` for the whole clip: a pose picked from an animation.

These do not take keyframes. In the editor they are in the 3D tab's Animation section, shown for a model that has animations. The params apply on top of the animation, so an animated object can still be turned and scaled. Bake moving parts (a character's arms, a shaking lock) into the GLB's animation, or move them on the clip as parts (below).

```json
{"op":"set","match":{"agentId":"runner"},"params":{"modelAnimationName":"Run","modelAnimationLoop":"loop","modelAnimationSpeed":1.2,"modelAnimationStart":0.3}}
```

**Parts.** Every named node of the file (a character's arm, a lock's shackle, a fan's blades) can be moved on its own with clip params `part.<node>.<channel>`. They take keyframes like any other param.
- **Channels:**
  - `positionX/Y/Z`: an offset in the node's parent space, in the file's units;
  - `rotationX/Y/Z`: degrees, about the node's own axes and its origin, so put each part's origin at its pivot, such as a shoulder or a hinge;
  - `scale`: default 1;
  - `visible`: `true` or `false`, default `true`. A hidden part is not drawn and casts no shadow, and neither does anything below it. Its keyframes hold until the next one. Use it for parts of which one shows at a time, such as mouth shapes, eyelids, or an open and a closed hand. A bone of a rigged model has no shape of its own: hide the mesh.
- **Order:** they apply on top of the file's own animation and pose. A clip that stops setting a part puts it back as stored.
- **Node names** are the file's, as three.js reads them: spaces become `_`; `.`, `:`, `/`, `[` and `]` are dropped; a repeated name gets `_1`, `_2`. A name a GLB or glTF does not have moves nothing: the op's `warnings` say so, with the part most likely meant and the parts there are.
- **In the editor:** the 3D tab has a Parts section. Pick a part (parts that move are marked •, hidden ones say so), then use Show, Move, Rotation and Scale.
- **Posing in the preview:** the Parts section's **Pose in the preview** turns on pose mode for that clip.
  - Clicking the model picks the part under the pointer. On a rigged mesh it picks the bone that moves that spot most.
  - Dragging turns the part about its pivot, as the camera sees it: like a clock hand in the screen's plane, or with Shift like a trackball (a drag across the clip's height, or in a 3D scene the picture's, is half a turn).
  - It works in a 3D scene too, through its camera and in the free view. The clip's arrows, rings and size handles are away meanwhile, and a drag next to the model does what it always does.
  - The drag writes the part's `rotationX/Y/Z`: as values, or as keyframes at the playhead when that channel already has keyframes. Each drag is one Undo step.

**Holding a part.** A character's hand can hold another part of the same model, such as a tool, with clip params `hold.<hand>.<channel>`. The arm is worked out on every frame after the animation and every part has moved, so only the tool needs keyframes. Both hands can hold the same part, and one hand can hold what the other carries.
- **The arm** is the two parts right above the hand (forearm, upper arm), each turning at its own origin. If the file has helper bones in between, name them with `forearm` and `upperArm`; names the hand does not hang from count as none. A hand that does not hang from two parts cannot hold anything.
- **Channels** (the numbers take keyframes):
  - `object`: the part it holds, which must not hang from the same arm. Nothing happens without it; `""` lets go;
  - `positionX/Y/Z`: where on that part the hand's origin (the wrist) is, in the part's own space and units, so the spot moves and turns with it (default its origin);
  - `strength`: 0 (the arm as posed) to 1 (on the part, the default). Keyframe it to let go and take hold again;
  - `elbow`: degrees that turn the elbow around the line from the shoulder to the hand. At 0 it points where the arm's pose has it, and the elbow of an arm that is almost straight goes down and back (for a character facing +z).
- **Out of reach**, the arm is straight and points at the part. The hand's own turn stays yours: `part.<hand>.rotationX/Y/Z`.
- **In the editor:** in the Parts section, choose the hand and then **Hold with a hand**. A hand posed by the part holds it right there; any other takes the nearest spot. A note says when the part is out of reach at the playhead. **Turn into keyframes** writes the arm's turns as ordinary keyframes on its two parts (`part.<node>.rotationX/Y/Z`), up to the clip's end, and lets go.

```json
{"op":"set","match":{"agentId":"digger"},
  "params":{"hold.HandR.object":"Shovel","hold.HandR.positionY":-0.15,"hold.HandL.object":"Shovel","hold.HandL.positionY":0.25},
  "keyframes":[{"path":"part.Shovel.rotationX","time":0,"value":-30,"easing":"ease-in-out"},{"path":"part.Shovel.rotationX","time":0.6,"value":40},
               {"path":"hold.HandL.strength","time":2,"value":1},{"path":"hold.HandL.strength","time":2.3,"value":0}]}
```

```json
{"op":"add","track":{"name":"Chef","type":"video"},"element":{"agent_id":"chef","name":"Chef","asset":{"path":"models/chef.glb","type":"model","name":"Chef"},"start":3,"duration":4,
  "model3d":{"params":{"modelPlacement":"file"}},
  "keyframes":[{"path":"part.mouth_open.visible","time":0,"value":false},{"path":"part.mouth_open.visible","time":0.5,"value":true},
               {"path":"part.mouth_shut.visible","time":0,"value":true},{"path":"part.mouth_shut.visible","time":0.5,"value":false},
               {"path":"part.ArmL.rotationZ","time":0,"value":0,"easing":"out-back"},{"path":"part.ArmL.rotationZ","time":0.4,"value":35},
               {"path":"part.Head.rotationY","time":0,"value":-15,"easing":"ease-in-out"},{"path":"part.Head.rotationY","time":1,"value":15}]}}
```

**Light.** A model stands in one light from a direction and an even light around it:
- `lightX/Y/Z`: where the light shines from (x right, y up, z toward the camera), with its strength `lightIntensity` (0–10, default 2) and `lightColor` (default `#ffffff`).
- `ambientIntensity` (0–10, default 0.5) and `ambientColor` (default `#ffffff`): the light that reaches every side. At 0, a side turned away from the light is black.

Colors are `#rrggbb`. All of them take keyframes, so a light can go from noon to sunset. For a night scene, try `ambientColor:"#3350a0"`, `ambientIntensity:0.6` and a dim `lightColor:"#9db8ff"`. A light's color does not change the color of a sky or background behind the model. In the editor these settings are in the 3D tab's Light section.

```json
{"op":"set","match":{"agentId":"hero"},"params":{"lightX":-5,"lightY":1.5,"lightZ":2,"ambientColor":"#5a4a8a"},
  "keyframes":[{"path":"lightColor","time":0,"value":"#ffffff"},{"path":"lightColor","time":3,"value":"#ff8a3d"}]}
```

**Flat light (a flat motion-graphics look).** `modelShading:"flat"` gives each face one color from a single light. It is computed in sRGB like a 2D painter, with no tone mapping and no physically based lighting:
- `lit = flatDiffuse × max(0, n·l)`, `lum = flatAmbient + lit`;
- `color = clamp(base × (flatAmbient × ambientColor + lit × lightColor) × flatGain + flatTint × (1 − lum) × flatTintAmount)`.

What goes into it:
- **The light:** `l` points from the model toward `lightX/Y/Z` (x right, y up, z toward the camera). `lightIntensity` and `ambientIntensity` do not apply: `flatDiffuse` and `flatAmbient` are the strengths.
- **The face:** `n` is the face's own normal facing the camera, so every triangle is flat and the file needs no normals.
- **The base color:** the material's color, texture and vertex colors, read as sRGB.

The defaults are a common flat look: `flatAmbient` 0.5, `flatDiffuse` 0.62, `flatGain` 1.06, `flatTint` `#1a0f42` (purple in the shade), `flatTintAmount` 0.55. Turning the model relights it, so put plain, unshaded base colors in the GLB (unlit materials are fine). Colors already shaded per face would be shaded twice. `"file"` (default) keeps the file's own materials and lights.

**Toon light (cel shading).** `modelShading:"toon"` cuts the light into a few bands, for a clean cartoon look that suits simple, low-poly models:
- `toonSteps` (2–5, default 3): the bands. The brightest shows the base color in the light's color (as it is in white light), the darkest the base color times `toonShade` (default `#7d82c4`, a cool blue-violet), the ones between in even steps.
- `toonSoftness` (0–1, default 0.1): how soft the edge between two bands is; 0 is a hard edge.
- `toonHighlight` (0–1, default 0): a hard-edged bright spot where the light reflects toward the camera.
- `toonOutline` (canvas pixels, default 3; 0 = none) and `toonOutlineColor` (default `#1f1a2e`): a line around the model's silhouette and folds, the same width at any distance, in the preview and the export.

It follows the surface (smooth normals; a mesh stored without normals gets them worked out) and uses the light `lightX/Y/Z` and its `lightColor` in sRGB, like flat light. The file's own lights and the other light settings do not apply: `toonShade` is the color of the dark side. Transparent (`BLEND`) and cut-out (`MASK`) materials get no outline, nor does a material whose glTF `extras` has `"outline": false` (a thin cable whose line would be too heavy). `"flatLight": false` keeps a material's baked colors under toon light too. `toonSoftness`, `toonHighlight`, `toonOutline` and the two colors take keyframes.

**Shadow and background.** `modelShadow` makes the light (`lightX/Y/Z`) cast a real shadow, so a model stands on the ground instead of floating:
- `"ground"`: on a ground under the model. The ground itself is invisible; only the shadow on it is drawn, so it falls on the clips below (a floor in footage, a color).
- `"all"`: on the model too (an arm's shadow on the body), with the file's own shading. Flat and toon light still draw the ground shadow but none on the model.
- `modelShadowOpacity` (0–1, default 0.45), `modelShadowSoftness` (0–20, default 2; 0 is a hard edge) and `modelShadowColor` (default black) set its look. See-through (`BLEND`) materials cast none, as glass or a painted shadow should not; cut-outs (`MASK`) cast their shape.
- The ground is level with the model's lowest point as stored, so an animation or parts moving a character (a jump) move it away from its shadow. `modelGround` raises it (negative lowers it), in the model's units, for a model standing on something in its own file or one turned on its side.

`modelBackground` draws behind the model: `"none"` (default; the model sits on the clips below), `"color"` (`modelBackgroundColor`), `"gradient"` (top `modelBackgroundColor`, bottom `modelBackgroundBottom`, over the clip's picture) or `"sky"`: a daylight sky whose sun is where the light comes from, so a light low in the sky gives a sunset, with `skyClouds` (0–1, default 0.3) and `skyHaze` (0–1, default 0: clear). The sky turns with the camera, its horizon at the camera's height: it is bluest high up, pale near the horizon and below it, so look level or up at a model to show it. Under `"fit"` placement the background fills the model's square; under `"file"` the whole canvas. A background leaves no edge, so `modelSoftEdge` does nothing with one. The opacities, softness, ground, colors, clouds and haze take keyframes. In the editor these settings are in the 3D tab's Shadow & background section.

```json
{"op":"set","match":{"agentId":"hero"},"params":{"modelShadow":"ground","modelShadowOpacity":0.5,"modelBackground":"sky","lightX":-4,"lightY":2,"lightZ":3}}
```

**Pixel textures.** `modelTexture:"pixel"` samples every texture of the model at its nearest texel, with no blending and no mipmaps, so small pixel-art textures (a 16 × 16 block face, a 64 × 64 character skin) keep hard pixel edges at any size. `"smooth"` (default) keeps the file's own filtering. Blockbench exports blocky models with their pixel textures and pivots as GLB.

**Model files from other programs.** Besides GLB and glTF, a model can be a VRM avatar (read as the GLB it is), FBX 7 or newer, OBJ, COLLADA (`.dae`), STL or PLY. Each is read directly as one file, without converting it. A file whose start does not match its extension is refused at import as damaged, and an FBX older than FBX 7 (2011) is refused with that reason.
- **Pictures:** only pictures inside the file are used, such as an FBX exported with its media embedded. A picture the file only names (an OBJ's `.mtl` and its textures, a texture path in an FBX or COLLADA file) is never fetched: those faces are drawn in their material's color. For a textured model, export a GLB, or an FBX with embedded media.
- **Parts:** named objects become parts as in a GLB: OBJ objects and groups, FBX models and bones, COLLADA nodes. An STL or PLY holds one mesh, the part `Model`.
- **Animation:** FBX and COLLADA animations play like a GLB's (see **The file's own animations** above). OBJ, STL and PLY have none.
- **Colors:** an STL is drawn light grey; a PLY in its vertex colors when it has them. A PLY without faces (a scanned point cloud) is drawn as points.
- **Units and up axis:** the file's own. Many programs write FBX in centimetres, and CAD programs often write STL with Z up. `"fit"` placement sizes any of them; turn a Z-up model upright with `rotationX:-90`.
- **Compressed glTF:** geometry compressed with Meshopt (`EXT_meshopt_compression`, as gltfpack writes) or Draco (`KHR_draco_mesh_compression`, as Blender's glTF export can), and KTX2 textures (`KHR_texture_basisu`), are read. The editor serves the Draco and KTX2 decoders itself, from the installed three.js, so no model needs the internet. They start with the first model that uses them and stop when the project closes.

**Blocky characters from a skin.** `bun apps/web/scripts/blocky-character.ts --skin skin.png --out character.glb [--slim]` builds a character GLB from a skin picture in the common 64 × 64 box layout (or the older 64 × 32 one, whose left limbs reuse the right ones). A skin PNG that is cut off or has no picture data is refused.
- **Size:** in skin pixels, the head is 8 × 8 × 8, the body 8 × 12 × 4, the arms 4 × 12 × 4 (3 wide with `--slim`) and the legs 4 × 12 × 4. One pixel is 1/16 unit, the feet stand at 0, and the character faces the camera.
- **Outer layer:** each part has one (hat, jacket, sleeves, trousers), slightly larger and see-through where the skin is.
- **Parts:** `Body` (turning at the hips) carries `Chest`, and that `Head` (neck) and `ArmR`/`ArmL` (shoulders). `LegR`/`LegL` turn at the hips. `R` and `L` are the character's own right and left. So `part.ArmR.rotationX: -90` raises the right arm forward, and the parts can be posed in the preview.
- **Joints:** `ForearmR`/`ForearmL` bend at the elbows (`rotationX` below 0 bends forward), `ShinR`/`ShinL` at the knees (above 0 bends back) and `Chest` in the middle of the body. The surface bends with them, without a gap. `HandR` and `HandL` are empty parts at the wrists. A character built before this has none of these: build it again.
- **Face:** `Mouth`, `Mouth_Happy`, `Mouth_Sad`, `Mouth_O`, `Eyelids`, `BrowR` and `BrowL` wait inside the head. `part.<name>.positionZ: 0.0625` brings one onto the face, and 0 hides it again; key it with `interpolation:"hold"` for a blink or a spoken word. `part.Mouth.scale: 1.8` is a shout, and brows turned to each other (`part.BrowR.rotationZ: -18`, `part.BrowL.rotationZ: 18`) are angry. Where they sit, and their colors, are read from the skin's own face. A skin PNG this cannot read (interlaced, 16 bits per channel) gives a character without them.
- **Look:** the skin is embedded with nearest sampling, so it stays crisp. Its materials take light, so the lights of a 3D scene and `modelShadow:"all"` shade it as it is; `modelShading:"flat"` gives a flatter look instead. A character built before this was unlit: no light changes it until you build it again or set `modelShading`. A draft that puts any unlit model in a 3D scene with lights warns about it.
- **Free ones:** the Stickers tab has a few under **3D**, a plain one among them. They are drawn by code, so anybody may use them in anything.
- **Use your own skins,** not a game's built-in characters.

**Buildings from Minecraft.** The MCP tool `make_building` turns a building saved in the game into a GLB: with the Litematica mod (`.litematic`), WorldEdit (`//schem save`, a `.schem`) or a structure block (`.nbt`). Put the file under `AGENT_FILES_ROOT` and call `make_building {name: "house", path: "house.litematic"}`. A person drops the file into Media instead, which gives the same model (`POST /api/agent/building` with the file as the body answers the GLB; errors come with `{error}`: `413` over 64 MB, `422` a building that cannot be read or shown, `503` no Minecraft on this computer).
- **Looks:** every block has the shape and the pictures the game gives it: stairs, fences, doors, panes, chests, beds, signs (without their words), banners (without their pattern), water and lava. They are read from Minecraft: Java Edition on the computer bopcut runs on, the newest release its launcher (or CurseForge, Modrinth or Prism) has. `BOPENCUT_MINECRAFT` names another version's `.jar`. bopcut brings none of them along: they belong to Mojang, so the [Minecraft usage guidelines](https://www.minecraft.net/en-us/usage-guidelines) count for what you publish with them.
- **What it reads:** that one game file and the building, nothing else of Minecraft's folder. Neither is changed.
- **Size:** one unit is a block, and a blocky character is two high. The ground (the lowest layer) is at 0, the middle at x 0 and z 0, east is +x and south is +z. In a 3D scene, give the element `model3d: {params: {modelPlacement: "file"}}` to keep it so.
- **Light:** torches, lanterns, lava and what else glows shine, and up to 12 lamps light what is around them. Those near each other become one. The corners are a little darker, as in the game. The sun is yours to set, with a light of the scene.
- **Old files:** a `.schematic` from before Minecraft 1.13 has numbers for its blocks and cannot be read: load it with WorldEdit in a newer Minecraft and save it again. One that holds the newer format is read.
- **Left out:** mobs, item frames, armor stands and blocks of mods the game file does not know. The answer names them.
- **As a place to act in:** `make_animation` takes the building's file itself as the `place` of a scene, without this tool. `areas` in the answer says where people can stand (see *Your own Minecraft building* below).

**An animation from names.** The MCP tool `make_animation` writes 3D scenes with blocky characters without a single coordinate. `guide animation` has an example.
- **Voice and times:** `voice` is a recording (`path` or `media`, with `from` and `to` for a part of it), and its words are heard as `get_words` does. A time is the words said then (`when: "but why"`) or seconds: of the recording from `voice.from` on, also where pauses are cut, or of the animation when there is no voice. `lines` say who speaks: `{who, says}` in order, or with `from` and `to` when the words are not known. `who: "narrator"` is heard and not seen. With one character and a voice, `lines` can be left out. Pauses and fillers are cut from the voice, whole words only, checked against the sound itself (`pauses: "keep"` leaves them); `leaveOut` takes out words that are said, and `pauseAfter` keeps the pause after some. When the words are not known, what is silent in the sound goes. Lines without times are then refused with where the voice sounds, and times that do not fit those sounds get a note. A scene in which nothing is said keeps its time. The answer's times are on the timeline.
- **Characters:** `{name, skin}` (a skin PNG, or a GLB) or `{name, look}`, up to six in a scene. `skin: "streamer"` is a free character that comes with bopcut: an anime streamer in a hoodie, who talks and blinks.
- **Your own 3D characters:** a GLB in `skin` acts as it is, with its own shape and pictures, when its bones (or parts) are called `Body`, `Chest`, `Head`, `ArmR`, `ForearmR`, `HandR`, `ArmL`, `ForearmL`, `HandL`, `LegR`, `ShinR`, `LegL` and `ShinL`; `R` is the character's own right. For other names, `parts` says which is which: `{name, skin: "robot.glb", parts: {"ArmR": "RightArm"}}`. How the bones are turned in the file does not matter, nor whether the arms are spread, which way it faces or its units: it is put upright, facing the camera and, when far from a person's size, made as tall as the others. What it has not stays still, and the answer names it. `Mouth` (open, for talking), `Mouth_<Name>` (one for each feeling, such as `Mouth_Grin`), `Eyelids` or `LidR` and `LidL`, `BrowR` and `BrowL` are optional: flat shapes 0.0625 units inside the face, brought forward to show. `EyebrowR`, `EyebrowL`, `PupilR` and `PupilL` are on the face and move there. With `ShoulderR` and `ShoulderL` (collarbones, which the arms hang on) the shoulders go along when an arm is raised or reaches forward, and with `TwistR` and `TwistL` (on the forearms) the skin before the wrist turns with the hand; both come as keyframes like the rest. Its own animations do not play. A model without bones gets them from `rig_model`.
- **Scenes:** `{from, place, light, cast, actions, shots}`, one after another. Places: `yard`, `house`, `room`, `studio`, `street`, `stage`, each with named spots. Lights: `day`, `sunset`, `night`, `room`, `tense`, `dark`, `studio`, `neon`; each place has its own when left out.
- **Your own place:** `place: "hall.glb"` takes a model of yours as the place of a scene, as it is. Its origin is the middle of the place, with the floor there at height 0, and the viewer's side is +z; a person is 1.9 tall.
  - Every named part of the model is a spot: before it, on the side of the middle, or on it when it is wide and its top is a step up at most (0.6), as a low stage is. Every named empty is a spot where it is, on the floor under it: put one on a higher stage or a balcony to stand up there. `left`, `middle`, `right`, `back`, `front` and the others are there too, where the model has room. `notes` in the answer lists them.
  - The names work wherever a spot does: `at` in `cast`, `to` of a walk, `at` of `look`, `point` and `tap` (they turn to the part itself), and `on` of a shot: `{"shot": "thing", "on": "Door"}` shows all of that part.
  - People stand on the floor the model has under a spot, also on a step or a stage. The camera stays inside its walls and never looks through one; with no roof over the middle the light is `day`, else `room`, unless `light` says otherwise.
  - It goes with characters and things of your own in the same call. A spot that is not there is told with the names that are.
- **Things that look different from a moment on:** a thing that stands in a scene, or a named part of a place of your own, changes at a word or a second: `things: [{"what": "Car", "at": "middle"}, {"what": "Car", "state": "broken", "from": "it melts"}]`. The entry without `at` is the change.
  - `state` is `gone` (not seen), `there` (as its file is), or a look of your own that the thing names at the top: `{"name": "Car", "model": "car.glb", "states": {"broken": {"hide": ["Roof"], "show": ["Smoke"]}}}` by the names of its parts, or `{"broken": {"model": "car-broken.glb"}}` for another file, which stands where the thing stood. A part that some state shows is not seen until then.
  - `from` is the words said then or seconds; left out, it is so as the scene begins. With `at`, `state` says how the thing starts: `{"what": "Sign", "at": "left", "state": "gone"}` is not there yet. `pop: true` lets what comes be small for a moment and a little too large before it is as it is (0.18 s); left out, it is a cut.
  - It stays so in the scenes after, until another change. A part of a place has `gone` and `there`. On the timeline these are keyframes of `part.<name>.visible` and `part.<name>.scale` on the clip of the thing or the place, and another file is its own clip. `check` tells a shot of a thing that is gone then.
- **Your own Minecraft building:** `place: "house.litematic"` (see *Buildings from Minecraft* above) lets them act there, and `area` says where in it.
  - `front` (default) is outside, on the side that shows the most of the building, with its door behind them when there is one. The ground goes on to the horizon. `inside`, `inside-2` and so on are its rooms, the largest first.
  - Spots are `left`, `middle`, `right` and, where there is room, `back`, `back-left`, `back-right` and `front`, and one beside each thing worth going to: `door`, `chest`, `bed`, `furnace`, `table`, `books` and more. Whoever walks to one looks at that thing, and `look` and `point` with `at: "chest"` mean the chest itself.
  - When no `shots` are given, the first scene before a building opens on all of it (`far`) for a moment.
  - A room is open on the camera's side, as a set in a studio is: what stands between the camera and the people is left out in that scene.
  - `day` is the light outside and `room` inside, unless `light` says otherwise.
  - The light of the building is worked out once, in a few seconds for each area and light, and is part of its model: every torch and lamp with its shadows, darker corners, and light that comes back from walls and floors in their color. The people take the light of where they stand, and shade the floor under them. Moving the scene's first light later leaves what comes back from the walls as it was; make the animation again for that. Torches throw no shadows of people.
- **Actions:** `{who, do, at, when, until}`. Gestures: `nod`, `shake-head`, `shrug`, `point`, `wave`, `shout`, `angry`, `shocked`, `jump`, `cheer`, `laugh`, `type`, `hold-out`, `hold-up`, `cross-arms`, `point-at-camera`, `think`, `head-down`, `chin-up`, `relax`, `sit`, `stand`. Also `walk` and `run` (`to` a spot), `turn` (`faces`), and `take-out` (`what`: `Phone`, `Mic`, `Book`, `Paper`, `Cup`, `Sword`, `Shovel`) and `put-away`. Whoever speaks moves the mouth and hands, and the others look at them, without being asked.
- **Two characters:** `at` says whom or what an action is done to: a person, a thing somebody holds (`Phone`), and for `look`, `lean-in` and `point` also a spot of the place or `camera`. Left out, it is the only other person.
  - `offer` holds out what they hold, and the hand stays there until it does something else. `give` hands it over, and `take` takes it: it is in the other hand from then on.
  - `at` can name one part of a thing that stands there, for `tap`, `insert`, `look`, `lean-in` and `point`: `Machine.Slot`, `Machine.Key5`. A part is a named node of its GLB with everything on it, so `slot` is enough when one name has that in it, and a name that is not there answers with those that are. Names are the file's own: a `Key5` may well show a 6, when they are counted from 0, so look at a picture of the first tap.
  - `tap` touches a thing or a shoulder at the moment named, with the hand that is free. For a machine that stands there, they step before its front and turn to it, and a `close` shot on them shows both from the side.
  - `insert` puts what they hold into something that stands there: a card or a letter goes in level and is gone, held in line with the fingers with the thumb on top, a key stays in the lock, and a plate goes in with the hand. They push until their fingers are there and let go; with `tries: 2` (to 4) it sticks first and they push again. `take` with `at` that thing, or `take-out` with `what` went in, takes it out again: it comes out a little way, and the hand pulls it.
  - `type` types on the phone or paper they hold (or a thing of your own), with their eyes on it; with empty hands, on a keyboard. `check` raises what they hold, turns its front to their eyes, bows the head over it and stays. `show` turns its front to the viewer, or to the person in `at`, and stays: something flat stands up on the fingers beside their face, anything else in a hand that is held out. With `back: true` they turn it round to its back and then to its front again (3.7 s). `look` and `lean-in` last 1.6 s, or until `until`; whoever leans in to somebody who holds a phone looks at the phone.
  - They step nearer when they have to, wind up, go a little past and settle. Their heads, hats and hair included, stay out of each other: whoever would lean into the other one makes room in time. The other one looks at it and leans in, or starts back when pointed at or tapped. A `look` of their own takes the place of that.
  - The hands are worked out on every frame after the body has moved, so they stay on a thing while its holder leans. Nobody holds it, or a hand cannot get there? The answer says so, with what to change.
- **Faces:** `face` in `cast` (from the start) or on an action (from then on, until the next one) is `neutral`, `happy`, `sad`, `angry`, `surprised`, `worried` or `smug`, or a mouth of their model by its name (`Mouth_Grin`: `Grin`). `{who, do: "feel", face, when}` changes only the face. `angry`, `shout`, `shocked`, `laugh`, `cheer`, `jump` and `head-down` bring a face of their own while they last. The mouth that talks takes over while somebody speaks, and eyes go ahead of a head that turns.
- **A face of stickers:** `make_character` with `path` (the character's GLB) and `face: "basic"` saves a copy whose eyes, pupils, brows and mouth are pictures laid on its head, in place of its own; `hide` names more parts of the head that go. Then `face` also takes the parts one by one: `{eyeR: "angry", eyeL: "closed", mouth: "open", extra: "tears", look: [0.5, 0]}`. `eyes` and `brows` are both sides at once, `R` and `L` the character's own right and left, `look` where the pupils go (to the picture's right, up; -1 to 1), and `feeling` is what the rest follows. A feeling alone changes the eyes with it, and they blink. The result lists what there is; `basic` has the eyes `open`, `wide`, `angry`, `sad`, `sleepy`, `closed`, `happy` and `squeezed`, twelve mouths, and `blush`, `tears` and `sweat`. The character's older clips keep the file they have. A person changes such a face under **Parts > Face** in the 3D tab: a pick goes on the clip as keyframes from the playhead to the next change of that place.
- **Stickers of your own:** a folder `faces/<pack>` under the agent files folder with PNGs (transparent around the drawing) and a `pack.json`, used as `face: "<pack>"`:
  ```json
  {"stickers": [
    {"file": "eye.png", "slot": "eye", "look": "open", "size": [0.8, 0.6]},
    {"file": "wink.png", "slot": "eye", "look": "closed", "size": [0.8, 0.6], "pupil": false},
    {"file": "pupil.png", "slot": "pupil", "look": "open", "size": [0.4, 0.45]},
    {"file": "grin-grandpa.png", "slot": "mouth", "look": "grin", "size": [0.9, 0.4], "style": "grandpa"}
  ]}
  ```
  - `slot` is `eye`, `pupil`, `brow`, `mouth` or `extra`; `look` is the name it is asked for by. Resting are the eye and pupil `open`, the brow `neutral` and the mouth `smile`; a mouth `talk` (or `open`) is used while they speak.
  - `size` is the width and height of the whole picture, in distances between the middles of the two eyes, so a pack fits every head. The middle of the picture lies on the middle of the eye, brow or mouth; `shift: [away from the nose, up]` moves it, in the same measure.
  - Without `side`, a sticker is drawn for the character's right (the picture's left) and mirrored for the other; `side: "R"` or `"L"` is for one only.
  - An eye says what happens to the pupil: left out, the resting one shows; `false`, none (closed, or already drawn in); `[away from the nose, up, size]`, moved and sized for this eye.
  - `style` holds the faces of several characters in one pack: `face: "<pack>/grandpa"` takes those, then the ones without a style. What the pack lacks comes from `basic`, unless it says `"only": true`.
- **Hands:** a character whose hand has bones for fingers uses them by itself: loose and never quite still, open to wave, one finger out to point or tap, closed around what it holds until each finger is on it, with the thumb over the fingers or the thing, and open a moment before it takes something and after it lets go. Bones under the hand count when their names have `Thumb`, `Index`, `Middle`, `Ring`, `Pinky` or, for a mitten, `Fingers`. They become the joints `IndexR`, `IndexR2`, `IndexR3` and so on, from the hand out: `part.IndexR.rotationZ` above 0 bends a right finger to the palm, below 0 a left one. To say it yourself, `hand` with any action: `loose`, `open`, `flat`, `fist`, `point`, `pinch`, `claw`, `thumbs-up`, `peace`, `ok`, `palm-up` or `palm-down`, for as long as the action lasts, such as `{who, do: "hold-up", hand: "thumbs-up"}`. It is the hand of the arm the action uses (`side`), else the right one.
- **Your own things:** `things: [{name: "Receipt", model: "receipt.glb"}]` beside `characters`, and `Receipt` works wherever a thing is asked for: `holds`, `take-out`, `offer`, `give`, `take`, `check`, `show`, and `tap`, `look` or `point` with `at`. Each is there once, as a clip of its own that goes with the hand on every frame and from hand to hand; its keyframes are ordinary ones. The file stands upright with its front to +z. How it is held follows from its shape: a stick in the fist, something flat by its edge, and a card or a ticket between thumb and fingers, where the model has them. The wrist turns it to who reads it or gets it. Whoever offers it turns its front to the other one, and whoever reads it to themselves. `size` is how long its longest side is (a person is 1.9 tall, a phone 0.38); left out, the file's own size is kept when it fits. Three more, only for what its shape does not say: `grip` is `pinch` (a card: between thumb and fingers, by its side, so that nearly all of it is seen), `level` (a book or money: as `pinch`, and it lies level while it is handed over), `edge` (a phone), `handle` (in the fist), `palm` (stands on the open hand, such as a cake) or `hang` (from the hand, such as a bag), and the last two stay upright however the arm moves; `at` is how far up it is held, from 0 (its foot) to 1; `front` is the side of the file that is its front (`back`, `left`, `right`, `top`), when that is not +z.
- **Things that stand there:** `things: [{what: "Machine", at: "back"}]` in a scene puts one of them on the floor of a spot, its front to the camera or where `faces` says. A finger that taps it gets to its front. Put it beside whoever uses it, half turned to the camera (`at: "right", faces: "half-left"`), so that nobody stands in front of it.
- **What they do by themselves:** the body leads the hands and settles after them, a foot that stands on the floor stays exactly there while the other one steps (walks, runs, a small step nearer and turns alike, with long legs or short ones; in a skirt, a robe or a sarong, the legs stay together and the steps are small and quick), the weight goes from leg to leg at uneven times, arms trail and never hang quite straight, the head dips as it turns, and eyes blink. `alive` says how much, from 0 (still between actions) to 2 (restless); 1 when left out. Send it again with another number to try. It makes good acting livelier, not a scene without actions interesting.
- **Shots:** `{shot, on, when, move, lens, angle}`: `far` (a Minecraft building seen whole, with them small before it; elsewhere as `wide`), `wide`, `two`, `close`, `face`, `over-shoulder`, `hand` (near one hand and what it holds or touches, going along with it; it stays there when the hand goes down, over a shoulder while they read something, and from where the key they press is seen; with two people in `on` it goes along with what one hands the other; and `check` says when the hand does nothing in that shot); `still`, `in`, `out`, `orbit-left`, `orbit-right`, `handheld`, `jolt` (default `still`); `lens` `natural`, `wide` (near and pushy) or `long` (calm); `angle` `level`, `low` (looks up) or `high`. The camera goes round whoever and whatever stands in the way and stays inside the walls. When it cannot, `check` says what hides them. A shot without a `move` that would stand still for over 3.5 s goes nearer at the lines said in it. Left out, it cuts to who speaks, stands still, jumps close and low when somebody shouts, and goes slowly nearer on the last line. A tall picture shows two people over a shoulder, not side by side; those with large heads side by side.
- **Shots of things and places:** `thing` shows all of something that stands there, `detail` goes near it, and `inside` looks out of it. `on` names what, and after it whoever is seen with it: one of the scene's things (`Tower`), a part of its model (`Tower.Door`), or a spot of the place (`back`, `door`). `{"shot": "thing", "on": ["Tower", "Ann"], "angle": "low", "when": "the tower"}` leaves room for Ann beside the tower. `guide shots` has the short form.
  - With one thing in the scene, `on` can be left out. `wide` and `close` with a thing in `on` mean `thing` and `detail`.
  - `angle: "low"` stands near the floor and looks up, however high the thing is; `high` looks down on it.
  - `detail` of a whole thing shows its upper middle; of a part, that part fills the picture.
  - `inside` stands in the thing, or at the spot, and looks at who is named, or else out of its front. With a part, as in `"on": ["Car.Window", "Ann"]`, it looks out through the middle of that part. Its lens is `wide` unless `lens` says otherwise, and `orbit-left` and `orbit-right` look round from where it stands.
  - A spot that is beside something of the place, such as `desk`, `bed` or `door` of `room`, shows that. Who is named with a thing is seen beside it, not behind it, and a flat part is seen from its broad side.
  - The camera takes a side from which nobody and nothing hides the thing, inside the walls and over the floor. Somebody who is not named and would stand near the camera in the picture is kept out of it; when no side is free, `check` says who. `check` names what hides it from every side, and `notes` says when the walls leave no room to see all of it.
  - When shots are left out, a thing whose name is said is shown for 1.4 s at that word, the first time, and the camera goes back to the people. With shots of your own, `check` says when a thing is said and not in the picture then, with the shot to add. A scene with nobody in its cast shows what stands there.
- **One camera through several shots:** a shot with `via` is not a cut: the camera of the shot before goes to it and is there on the word. `{"shot": "close", "on": "Dad", "when": "the tower", "via": "whip"}` turns fast (0.10 to 0.17 s, blurred), `sweep` goes over slowly (0.35 to 0.6 s), `through` goes straight on, through whatever is between, as out of a car's window. `cut`, or no `via`, cuts as before.
  - The camera sets off before the word and is at the new shot on the picture where the word begins. It turns the short way, goes round people and things, and stays over the floor and inside the walls. When every way round goes through something, `check` names it.
  - Going to another `lens` or distance, the picture grows or shrinks evenly to the eye.
  - The shots are one camera clip, named after them (`Camera 1: close > close > thing`), with a few ordinary eased keyframes on its place, distance, turn, height and lens, to move by hand.
- **On the timeline:** a 3D scene for each scene (on Main when nothing else is there, else on the track *Animation*), the voice, and captions outlined in a color for each speaker. All of it is ordinary clips and keyframes to change by hand.
- **How a gesture is done:** `side` (`left` or `right`, their own; one gesture with each arm can go on at once, and whoever holds something waves and points with the free hand), `strength` (0.2–2: 0.5 small, 1.6 overdone) and `speed` (0.25–3). Left out, it is as made. A pose that stays (crossed arms, a hand held up, one of your own) ends when it has an `until`.
- **Moves of your own:** `moves` gives poses and movements a name, and `do` asks for them by it, with `side`, `strength` and `speed` as for any gesture. Written: `{"name":"proud","pose":{"ArmR":[10,0,-40],"ArmL":[10,0,40],"Chest":[-8,0,0]}}` stays; `{"name":"knock","keys":[{"at":0,"ArmR":[-60,0,0],"ForearmR":[-100,0,0]},{"at":0.2,"ForearmR":[-60,0,0]},{"at":0.4,"ForearmR":[-100,0,0]}],"repeat":true}` goes on until its `until`. Taken from a character somebody posed or animated by hand on a timeline: `{"name":"lazy","from":{"who":"Ann","at":3.2}}`, with `to` for a movement. A move given once is kept in the agent workspace (`moves.json`) and is there by its name in every project, for every character. Only the joints it names move, so the rest goes on: a move with one arm leaves the other free.
- **It looks itself over.** `check` in the answer says in plain words what still looks wrong, with the seconds: a foot that slides or hangs over the floor, an elbow, knee, wrist or neck that goes further than it can, an elbow inside its own body, a jump from one picture to the next, somebody still as a statue, two heads in each other, a thing in the air away from every hand, a speaker whose face is not in the picture, a thing before somebody's mouth, a text over a face. It also names a gesture the camera does not show, with the shot that would; shots you leave out are planned so that they show it. Nothing in the answer means nothing was found. With characters that have fingers it also says when no finger touches a thing that goes along with a hand, when something flat is touched from one side only and does not lie on the hand, when a thumb is in its own fingers, when a wrist seen from near is bent by more than about 50 degrees, and when a finger or the palm is in a thing, with whose hand it is and how many centimetres. A mitten gives way more than a finger does. A pupil that slides behind the white of a round eye is named too, with how far to bring it to the front. What no camera sees comes last. A line about a hand, an elbow, a knee or an eye ends with the call that shows just that spot, enlarged: `get_frames` with `times` and `area`. Where a hand matters, still look at a close picture (`shot: "hand"`). The tool `check` says the same about any 3D scene with characters, also one built by hand from keyframes.
- **Made again under the same name,** it takes the place of the earlier version, and what was changed on that one since (in the editor or with `submit_draft`) is done again on the new one, as a second Undo step. The answer lists it as `kept`; `keepEdits: false` leaves it out.
  - Keyframes: exactly as they were where the new version moves the same. Where it moves another way, a joint that was turned 20 degrees further at 1.2 s is turned 20 degrees further there, and only there.
  - Place, size, turn, effects, masks, names, deleted parts of a scene, clips put into a scene, moved cuts of the camera, and the words and the look of captions stay too.
  - A scene is found again by the words said in it, a caption by its words, a shot by its kind. A clip that was added and attached to one of the animation's own clips is attached to the same one again. What has no place in the new version, and when a scene or the voice starts and ends on the timeline, is not kept: `notes` says so, clip by clip.
  - How a version was made is kept in the project's folder, in `animations/`.

**Acting in a scene that is there.** The MCP tool `act` makes characters act that stand in a 3D scene of the timeline already, with its own camera, lights and room, which stay exactly as they are. `guide act` has an example.
- **Who:** the names of their clips, however they are written (`Pak Kos.glb` is also `pak kos` or `Pak-Kos`). Everybody named acts, also when something is only done to them; the others stay as they are. The scene is the one these characters are in, or `scene`: the name of its clip.
- **What:** the `actions`, `lines`, `things`, `moves` and `alive` of `make_animation`. A time is the words said then, in the voice that is on the timeline, or seconds of the timeline.
- **Where:** everybody starts where they stand, as large as they are and turned as they are; the front is where the camera of the scene looks from. Whoever sits stays seated (seen from the bent legs, or `sits: true` in `characters`). `at` can be a thing of the scene by the name of its clip: a finger that taps it gets to its side. `walk` goes to a person, to a thing, back to their own place (their own name), or `left`, `right`, `front`, `back`, `far-left` and `far-right` as the camera sees it. Nobody knows of walls: look at the frames.
- **Your own GLB** is read as in `make_animation` (`parts` for bones with other names), whichever way it was placed. Its clip shows a copy that has the joints, and keeps its place, timing, name, opacity, effects and masks. Whoever leans or lies has to be stood upright first, and whoever is attached to a clip that has carried them elsewhere is let go first (`attachTo: null`).
- **Asked again,** they act anew from where they stand: send everything they do each time. What was changed by hand on their keyframes since is not kept; one Undo takes the acting back.
- **`check`** in the answer looks it over as for `make_animation`.

**Ready-made motions.** `{op:"motion", match, motion, start?, duration?, intensity?, speed?, side?, to?, face?, voice?, parts?}` puts a motion of a character's parts on the clip as ordinary keyframes on `part.<node>.*`, so everything stays editable. A character that is added brings its own: `motions:[{motion, start?, ...}, ...]` on the element, in an `add`, a compound or 3D scene, and a bundle. They go on after its `keyframes`, in the order given, so a whole scene with its acting is one op.
- **Motions:**
  - `wave`: an arm swings up and out and waves at the top. Right arm by default; `side:"left"` for the left.
  - `idle`: breathing. The arms open a little and close, and the head tilts with them. Without a `duration` it lasts to the end of the clip. It fills only the time nothing else moves those parts, and keeps every key that is there, so give it last to everyone who stands around. Characters with different names do not breathe in step.
  - `nod`: the head nods. `shake`: the head turns from side to side ("no").
  - `point`: an arm comes up straight ahead (`side:"left"` for the left). Turn the character with `rotationY` to what it points at.
  - `shrug`: both arms open and the head tilts. `cheer`: both arms up, pumping, with small hops.
  - `walk`: legs swing against each other, arms against the legs, and the figure bobs. With `to:{x, z}` (pixels, as in `transform.positionX` and `transform.positionZ`; one is enough) the clip also goes there, turned the short way to where it walks. `face:false` keeps the way it faces.
  - `jump`: a crouch, a spring up with the arms thrown up, the landing.
  - `talk`: small head bobs and turns on a speaking rhythm, and a hand gesture.
  - `talk` with `voice:<match of a voice clip>` speaks that clip's words: a nod on every word (bigger for long words), still in the pauses, a glance aside now and then, and the right hand opening each phrase (after a pause of 0.45 s or more).
    - The words are the voice media's own (from a `words` op, `asset.words`, or Get words in the editor), placed through the voice clip's start, trim and speed. Words the voice clip cuts off are left out.
    - Without `start` and `duration`, the motion spans the spoken words. With them, only the words inside that window are used.
    - The voice may play in the character's scene or on another timeline, such as beside the 3D scene the character stands in: the words go through the place and trim of the clips between them. It is only read, so a locked one is fine.
    - `voice` is a match, or just the clip's `agent_id`. A bundle's voice needs its words in the asset (`words`).
    - A voice without words is refused.
- **Timing:** `start` is in seconds into the clip (default 0). `duration` has a default per motion (wave, walk and talk 2 s; nod and jump 1 s). `intensity` (0–3) scales the moves, and `speed` (0.25–4) the tempo.
- **From where the part is:** every motion starts and ends on the value the part has there (at rest when nothing moved it), so motions in a row join cleanly and a motion can go on a pose. It takes over its own stretch of the properties it moves: send it again with other settings and it replaces itself.
- **An arm that holds something up** (turned more than 30°, by a param or keys) stays there while the character walks, jumps or talks.
- **Past the clip:** a motion stops at the clip's end. One that starts after it is refused.
- **Part names:** the defaults are the blocky character's (`Character` for the whole figure, `Body`, `Head`, `ArmR`, `ArmL`, `LegR`, `LegL`). `parts:{head:"Kepala", armR:"Lengan_kanan", ...}` maps them onto another rig. The limbs are `character`, `body`, `head`, `armR`, `armL`, `legR` and `legL`.
- **The result:** `motion` and the number of `keyframes` added.
- **In the editor:** **Ready-made motions** under **Parts** in the 3D tab has a button for each. It adds the motion at the playhead, and breathing to the whole clip. The buttons show when the model has the parts named above.

```json
[{"op":"motion","match":{"agentId":"boc"},"motion":"wave","start":0.3,"duration":2},
 {"op":"motion","match":{"agentId":"boc"},"motion":"talk","start":2.4,"duration":2},
 {"op":"motion","match":{"agentId":"boc"},"motion":"jump","start":4.6}]
```

A scene whose two characters act, one of them on a voice that plays beside the scene:

```json
{"op":"compound","agent_id":"shop","name":"Shop","start":0,"duration":6,"space":"3d","elements":[
 {"agent_id":"ann","name":"Ann","mediaId":"media-ann","start":0,"duration":6,"track":{"name":"Ann","type":"video"},
  "motions":[{"motion":"talk","voice":"voice-1"},{"motion":"shrug","start":4},{"motion":"idle"}]},
 {"agent_id":"ben","name":"Ben","mediaId":"media-ben","start":0,"duration":6,"track":{"name":"Ben","type":"video"},
  "params":{"transform.positionX":900},
  "motions":[{"motion":"walk","to":{"x":300},"duration":1.6},{"motion":"shake","start":4.4},{"motion":"idle"}]}]}
```

**Keeping baked colors under flat light.** A material whose glTF `extras` has `"flatLight": false` keeps its own colors when the clip uses flat light, for parts whose shading is already in their colors (a gradient baked into a cylinder). The other materials of the model are still lit.

**Soft edge.** `modelSoftEdge` (canvas pixels, full width, 0 = none) draws the model's picture a little larger in its own colors, as if every face were also stroked with its own color: the silhouette grows by half the width on every side and its corners round off.
- It works on the rendered picture, so edges between faces inside the model do not change.
- Where two faces meet at the silhouette, the edge takes one of their colors.
- For a renderer that strokes faces with `soft × 1.8` px, give that number (for example 5.4 for `soft` 3).

**Per-face transparency.** Use the material's alpha (`alphaMode:"BLEND"`) rather than the clip's opacity. Faces then blend over one another (the loader turns off depth writes for blended materials), so overlapping faces look denser, as in a painter that draws each face with its alpha. The clip's opacity fades the finished picture as one layer.

**Blending.** The compositor blends layers on their sRGB values (8-bit textures, no linear conversion), like 2D painters and most editors. Stacked translucent shapes (a glow made of rings, a soft shadow made of discs) add up as they do there.

Lines, arrows and paths take `lineCap` (`round`, `butt`, `square`) and `lineJoin` (`round` by default, `miter` for sharp corners, `bevel`). Shapes that should add up like light (a neon line drawn as many overlapping strokes, stacked glows) go on separate elements with `blendMode:"plus-lighter"`: each adds its light to what is under it, as additive painters do.
Text takes `fontKerning:"none"` to turn the font's kerning off, so every letter keeps its own advance plus `letterSpacing`: for matching typesetting that uses fixed spacing.

Graphic elements can use `graphic:{definitionId:"line"|"arrow"|"path"|"rectangle"|"ellipse"|"polygon"|"star"|"hit-burst"|"speed-lines"|"sparkles"|"slash"|"smoke-puff"|"smoke-ring"|"splash"|"hand-circle"|"hand-arrow"|"hand-underline"|"hand-box"|"hand-brackets",params:{...}}` on a `graphic` track. The seven from `hit-burst` to `splash` are hit effects that play once over their clip's length (a shorter clip plays them faster) on a transparent background: `hit-burst` (a spiky burst that flickers and fades, with streaks; `color`, `accent`, `count` 4–40 spikes, `seed`), `speed-lines` (`kind:"focus"` wedges toward the middle with `opening` 0–90 % of it clear, or `kind:"straight"` lines along `angle` degrees; `color`, `count` 8–200, `seed`), `sparkles` (four-pointed stars popping in and out at their own places; `color`, `accent`, `count` 1–40, `seed`), `slash` (a crescent swipe turned by `angle`; `color`, `accent`), `smoke-puff` (round two-tone clouds that burst out of the middle, drift up and shrink away; `color` the light part, `accent` the shade, `count` 3–30 clouds, `seed`), `smoke-ring` (a dust ring seen from the side, for a landing or a stomp: clouds on a flat ellipse rush out of the middle, shrink and fade; `color`, `accent`, `count` 6–48, `seed`) and `splash` (a crown of spray and drops that fly up from below the middle, turn and fall back, turned by `angle`; `color` the water, `accent` the shine, `count` 4–40 drops, `seed`). The burst's and the speed lines' random parts, and the smoke's and the dust ring's wobble, change 12 times a second; sparkles and splash drops keep their places for the whole clip; `seed` (0–999) picks another variation; a frame looks the same in the preview and in an export. Size them with `size`, like other graphics: speed lines are usually the canvas's size. The five `hand-*` graphics are hand-drawn annotations in a sketchy marker look that draw themselves on from their clip's start over `drawTime` seconds (default 0.8; over the clip's length if that is shorter; 0 shows them at once) and then stay: `hand-circle` (a loop round its box from the top left, going round `passes` times; with some roughness it ends a bit past its start), `hand-arrow` (from the box's left to its right, bowed by `bend` -1 to 1 toward the top, then its head as one more stroke, `headSize` 4–40 % of its length), `hand-underline` (a line along the middle of its box from left to right; give it a wide, low box), `hand-box` (four sides from the top left; with some roughness each runs a little past its corner) and `hand-brackets` (square brackets at the box's sides, `sides:"both"|"left"|"right"`). All five take `color` (default `#ff3b30`), `strokeWidth` in pixels, `roughness` 0–3 (0 is clean lines, 1 a steady hand), `passes` 1–3 (how many times each line is traced), `seed` (0–999, another wobble) and `drawProgress` 0–1 (keyframable: a still or the drawing holds at that share). Turn or mirror one with the clip's transform. `path.params.d` accepts an SVG path; `path.params.viewBox` is an optional `"minX minY width height"` string, otherwise path bounds are calculated automatically. `drawProgress` (0–1) on lines, arrows, and paths can be animated through `keyframes` with `path:"drawProgress"`. `rectangle`, `ellipse`, `polygon` (`sides` 3–12) and `star` (`points` 3–12, `depth` 1–99) can change into another shape: `morphTo` (`"rectangle"`, `"ellipse"`, `"triangle"`, `"diamond"`, `"pentagon"`, `"hexagon"` or `"star"`; default `"none"`) says into which, and `morph` (0–1, default 1: all the way) how far, so `keyframes:[{path:"morph", time:0, value:0}, {path:"morph", time:0.6, value:1}]` plays the change. `size:[w,h]` sets display size in pixels.

Add a picture of a thing with `icon:{name:"cat"}` on a `graphic` track: a plain English word (`printer`, `money`, `angry`) gives its colour emoji, about a third of the frame's shorter side unless the element has a `size` or a scale. A full name gives that icon at full size: `icon:{name:"lucide:server",color:"#ffffff"}`, whose color can be changed in the editor. Icon data is fetched during import.
Add text with `text:"Text"` on a `text` track; text attributes can be set through `params`.

## 3D text
`"text3d.enabled": true` in a text clip's `params` gives its letters a thickness and light, like a title made in a 3D program. It stays a text clip: the words, font, size, color, letter spacing, line height, alignment, place, animation presets and typewriter work as before, and it can be flat again at any time (`false`; its 3D settings stay stored). Any font works, also Arabic, Hindi and emoji (an emoji keeps its picture on the front). New words keep the look and the keyframes.

```json
{"op":"add","track":{"name":"Titles","type":"text"},"element":{"agent_id":"title","name":"Title","text":"GAME OVER","start":0,"duration":4,
  "params":{"fontFamily":"Anton","fontSize":22,"color":"#ffd24a","text3d.enabled":true,"text3d.depth":45,"text3d.sideColor":"#a8452a","cameraElevation":12},
  "keyframes":[{"path":"rotationY","time":0,"value":-70,"easing":"out-back"},{"path":"rotationY","time":1.2,"value":-15}]}}
```

- **Its shape:** `text3d.depth` (how thick, in percent of the text's size, default 25; keyframable), `text3d.edge` (how much of the front's and back's edge is cut off, 0–20 % of the size, default 2; a thin stroke loses less) and `text3d.edgeShape` (`"round"`, default, or `"straight"`).
- **Its colors:** `color` is the front, `text3d.sideColor` (default `#8f96a8`) the sides. `text3d.shine` (0–100, default 30) makes it glossier, `text3d.metal` (0–100, default 0) mirrors a plain room as metal does: 100 with a warm color is gold. All four take keyframes. Flat and toon shading have neither shine nor metal.
- **The rest is as on a 3D model** (above), with the same names and keyframes: `rotationX/Y/Z`, `modelScale`, the camera (`cameraOrbit` …), the light, `modelShading:"flat"` or `"toon"` with its outline, the shadow and the background. The light starts brighter than a model's (`lightIntensity` 3.5, `ambientIntensity` 1.2), so a front that faces the camera has about the color you gave it. The clip's own place, size and turn (`transform.*`) move the finished picture, so it looks the same anywhere on the canvas; in a 3D scene they place it in that space.
- **Letters and words are parts**, as a model's parts are: `part.letter_3.rotationY`, `part.word_2.positionY` and so on, counted from 1 in reading order without the spaces. Positions are canvas pixels, y up. A part's keyframes belong to its number: after a change of words, the third letter still drops in third.

```json
{"op":"set","match":{"agentId":"title"},"keyframes":[
  {"path":"part.word_2.positionY","time":0.4,"value":600,"easing":"bounce"},{"path":"part.word_2.positionY","time":0.9,"value":0},
  {"path":"part.letter_1.rotationY","time":1.5,"value":0,"easing":"ease-in-out"},{"path":"part.letter_1.rotationY","time":2.1,"value":360}]}
```

- **Not drawn in 3D:** outlines, glow and shadow of flat text (use `modelShading:"toon"` for an outline, `modelShadow` for a shadow), a gradient color, the background box, underline and strikethrough, the typing cursor, and the color's transparency. Presets that bring letters in make them grow in place of fading. Captions stay flat.
- **Saved text styles** made from 3D text carry its 3D look (not the keyframes or moved letters). On a caption such a style gives only its flat part.
- **The first frame of new letters** takes up to a few tenths of a second, as their shape is worked out from the font once.

## 3D scenes
On its own, every 3D clip is a picture from its own camera, so two of them can never pass behind each other. In a **3D scene**, models, pictures, videos, text and shapes stand in one space and are seen by one camera. A 3D scene is a compound clip whose content has `space:"3d"`: its clips stay ordinary clips on tracks, with their own times, trims, keyframes and effects.

```json
{"op":"compound", "agent_id":"room", "name":"Room", "start":4, "space":"3d", "track":{"name":"Main"}, "elements":[
  {"agent_id":"screen", "name":"Screen", "asset":{"path":"demo.mp4", "type":"video", "name":"demo"}, "start":0, "duration":5, "params":{"transform.positionZ":-400, "transform.rotateY":20}, "track":{"name":"Screen"}},
  {"agent_id":"robot", "name":"Robot", "asset":{"path":"robot.glb", "type":"model", "name":"robot"}, "start":0, "duration":5, "params":{"transform.positionX":-250, "transform.positionZ":150}, "model3d":{"params":{"rotationY":30}}, "track":{"name":"Robot"}},
  {"agent_id":"title", "name":"Title", "text":"Meet Robo", "start":1, "duration":4, "params":{"transform.positionY":-300, "transform.positionZ":200, "transform.faceCamera":true}, "track":{"name":"Title"}},
  {"agent_id":"cam", "name":"Camera", "graphic":{"definitionId":"camera3d"}, "start":0, "duration":5, "track":{"name":"Camera"},
   "keyframes":[{"path":"cameraOrbit", "time":0, "value":-40,"easing":"ease-in-out"}, {"path":"cameraOrbit", "time":5, "value":40}]}]}
```

**Making one.** Give `space:"3d"` to the `compound` or `group` op, or to a `set` on a compound clip there is (`space:"flat"` makes it flat layers again; the places below stay stored for later). The snapshot shows `space:"3d"` in the scene's `compounds` entry. `space` is for compound clips only: to turn a whole timeline into a scene, group its clips.

[3D text](#3d-text) stands in the scene with its thickness, lit and hidden like a model and casting a shadow. It is turned as a flat clip is (`transform.rotateX/Y`, `transform.faceCamera`), and its own camera, light, shadow and background settings do not count there.

`group` with `space:"3d"` keeps the look. 3D text that its own camera saw from the side is turned as far itself; without a 3D model among the clips, the scene gets the light of the first 3D text. The scene gets the camera of its first 3D clip as a clip of its own, with its keyframes, and its light (also its ambient light, and a ground, where that clip had its own). Flat clips on tracks under the models go behind them and those on tracks over them in front, larger or smaller so that they look as large as before, and lie flat to the camera as it is at the start. From then on one camera sees them all: where the 3D clip's camera moved, it now moves past the flat clips too. The background color or sky of a 3D clip does not come along. The other ways to make a scene leave every clip where it is, at `transform.positionZ` 0.

**Where a clip is.** Places are canvas pixels, as everywhere: the canvas is a flat sheet in the scene, and a clip at `transform.positionZ` 0 is where, and as large as, it would be on it. So with nothing else set a 3D scene looks like the flat one. On a video, image, text, sticker, shape or compound clip in the scene:
- `transform.positionX` and `transform.positionY`, as always, and `transform.positionZ`: pixels toward the viewer. A clip nearer to the camera looks larger and hides what is behind it. The starting camera is about 1.2 canvas heights away (1300 pixels on a canvas 1080 high), so a clip nearer than that is behind it.
- `transform.rotateX` (degrees; positive tips the top back) and `transform.rotateY` (positive turns the right side back), next to `transform.rotate`. These are for flat clips; they turn a 3D model too, but its own `rotationX/Y/Z` are the ones to use.
- `transform.faceCamera: true`: the flat clip always lies flat to the camera, for a label that stays readable. No keyframes; the others take them.

Set any of them with `params` and `keyframes`, as usual. Outside a 3D scene they do nothing.

**The camera** is a clip of its own in the scene: `graphic:{definitionId:"camera3d"}`. It draws nothing. It looks at its own position (`transform.positionX/Y/Z`, default the middle of the canvas), with the camera settings of a 3D clip: `cameraOrbit`, `cameraElevation`, `cameraRoll`, `cameraDistance` (3.5 sees exactly the canvas; 7 sees twice as much) and `cameraFov`, all with keyframes. Give its settings in `graphic.params` or `params`. `transform.rotate` and camera shake roll and shake it. `motionBlur: true` on it blurs the whole picture while it moves ([Motion blur](visuals.md#motion-blur)). `attachTo` makes what it looks at go with another clip (see *Attached clips* in [Drafts](drafts.md#draft-reliability)). Where two cameras overlap the one on the higher track is used, so cameras one after another are cuts between angles. Without one, the scene is seen as the flat canvas is.

**The look of the picture** is on the camera clip too, each 0 to 100 (default 0, which costs nothing) and with keyframes:
- `cameraBlur`: what is farther or nearer than the point the camera looks at gets blurred, as with a real lens. Aim the camera at the face or thing that matters. 30 to 50 sets a person off from the background.
- `cameraGlow`: bright things glow (lamps, windows, a white sky). A higher value also takes in lamps of a dark scene, and in a bright scene it makes everything hazy: 20 to 40 by day, 60 to 90 at night.
- `cameraCorners`: soft dark corners where things meet or stand on the ground, so they no longer seem to float. Seen from very near they get smaller, so a flat surface stays clean.

- `cameraTone` (no keyframes): how light becomes color. `"none"` (default) cuts off everything brighter than white, so strong light leaves flat white patches. `"natural"` keeps the detail in them and the colors rich; `"film"` has more contrast and paler highlights, as a film camera. Flat and toon models and flat clips keep their colors.
- `cameraExposure` (-5 to 5, default 0): lighter or darker in stops, so 1 is twice as much light. It works on what `cameraTone` works on.

They are drawn by the graphics card with the scene, in the preview and the export alike. A sunny outdoor scene, as the preset **Sunny day** lights it: a directional light in `#ffdca8` at 4 with `lightShadow`, and surroundings in `#bcd2ff` with `lightGround` `#94907c` at 1.3.

```json
{"op":"set","match":{"agentId":"cam"},"params":{"cameraBlur":45,"cameraGlow":30,"cameraCorners":80, "cameraTone":"natural"}}
```

**Lights** are clips too: `graphic:{definitionId:"light3d"}`. Without one, the scene has the light a 3D clip starts with. All their settings take keyframes except `lightKind`, `lightRoom`, `lightShown`, `lightShadow` and the photo of a light, and the clip's opacity (or an animation in or out) fades the light and its shadows.

```json
{"op":"compound", "agent_id":"stage", "name":"Stage", "start":0, "space":"3d", "track":{"name":"Main"}, "elements":[
  {"agent_id":"floor", "name":"Ground", "graphic":{"definitionId":"ground3d", "params":{"groundShow":"color", "groundColor":"#9098a8"}}, "start":0, "duration":4, "track":{"name":"Ground"}},
  {"agent_id":"hero", "name":"Hero", "asset":{"path":"robot.glb", "type":"model", "name":"robot"}, "start":0, "duration":4, "track":{"name":"Hero"}},
  {"agent_id":"red", "name":"Red", "graphic":{"definitionId":"light3d", "params":{"lightKind":"point", "lightColor":"#ff2010"}}, "start":0, "duration":4, "params":{"transform.positionX":-700, "transform.positionY":-100, "transform.positionZ":300}, "track":{"name":"Red"}},
  {"agent_id":"blue", "name":"Blue", "graphic":{"definitionId":"light3d", "params":{"lightKind":"point", "lightColor":"#1040ff"}}, "start":0, "duration":4, "params":{"transform.positionX":700, "transform.positionY":-100, "transform.positionZ":300}, "track":{"name":"Blue"}},
  {"agent_id":"spot", "name":"Spot", "graphic":{"definitionId":"light3d", "params":{"lightKind":"spot", "lightIntensity":5, "lightAngle":35, "lightShadow":true}}, "start":0, "duration":4, "params":{"transform.positionY":-1000, "transform.positionZ":450}, "track":{"name":"Spot"},
   "keyframes":[{"path":"lightTargetX", "time":0, "value":-400}, {"path":"lightTargetX", "time":4, "value":400}]},
  {"agent_id":"dim", "name":"Ambient", "graphic":{"definitionId":"light3d", "params":{"lightKind":"ambient", "lightIntensity":0.15}}, "start":0, "duration":4, "track":{"name":"Ambient"}}]}
```

- `lightKind`: `"directional"` (default; the same from everywhere, as the sun), `"point"` (shines every way, as a bulb), `"spot"` (a cone), `"ambient"` (reaches every side alike) or `"surroundings"`. Until the scene has an ambient light or surroundings it keeps the one a 3D clip starts with (white, 0.5): give it one of 0.1 or less for a dark scene.
- `"surroundings"` is light from everything around the scene: `lightColor` from above, `lightGround` (default `#8a7a68`) from below. Metal and glossy materials mirror it; without it metal is nearly black. `lightRoom`: `"sky"` (default) for outdoors, `"studio"` for lamps that shine as bright shapes in metal, glass and paint, `"photo"` for a photo of a real place (below). It is as strong as an ambient light of the same `lightIntensity`, so use it in place of one: 1 to 1.5 by day, 0.5 at night, with a directional light for the shadows. It is not seen behind the scene. With the camera's `cameraTone:"natural"` black and dark colors stay deep. One counts at a moment, the one on the highest track.
- **A 360° photo of a real place** lights the scene in place of the drawn sky: `lightRoom:"photo"` on a `"surroundings"` light, with the photo as the element's own `asset`: an `.hdr`, or an ordinary `.jpg` or `.png` twice as wide as high. Of a picture already in the project, give `"mediaId"` beside `graphic`, or set `params.mediaId`. Glossy things mirror the place. `lightIntensity` 1 lights as the photo was taken: an `.hdr` holds its lamps and sky far brighter than white and lights like the place itself, an ordinary photo is cut off at white, so give it 2 to 4. `lightTurn` (degrees, with keyframes) turns the place about the scene, the way `rotationY` turns a model: at 0 the middle of the photo is to the right of a camera that has not gone round and a quarter in from the photo's left edge is straight ahead, behind the scene; 90 brings the middle ahead. `lightShown: true` shows it behind the scene too, as bright and turned as it lights; without it the scene stays see-through there. `lightColor` and `lightGround` do not count for it. The sun in a photo casts no shadow: add a directional light where it stands. Until its picture is read, and without one, it lights as `"sky"`.

```json
{"agent_id":"place", "name":"Street at night", "asset":{"path":"street-night.hdr", "type":"image", "name":"street-night"}, "graphic":{"definitionId":"light3d", "params":{"lightKind":"surroundings", "lightRoom":"photo", "lightIntensity":1, "lightTurn":120, "lightShown":true}}, "start":0, "duration":6, "track":{"name":"Place"}}
```

- **Where it is:** `transform.positionX/Y/Z`, in canvas pixels. A new light is above, to the right and in front (0.6, -0.8 and 1 canvas heights). A directional and a spot light shine at `lightTargetX/Y/Z` (default the middle of the scene); for a directional light only the direction counts, not how far away it is.
- `lightColor` (`#rrggbb`) and `lightIntensity` (0–100, default 2). A point or spot light is as strong as a directional one at one canvas height from it, and four times as strong at half of that: lower the strength of a lamp close to a model.
- `lightAngle` (1–160 degrees, default 45) is how wide a spot light's cone is, `lightEdge` (0–1, default 0.3) how soft its edge.
- `lightShadow: true` makes a light cast shadows, with `shadowOpacity` (0–1, default 0.5) and `shadowSoftness` (how wide the soft edge is, in canvas pixels, default 10). A light weaker than 1 casts a fainter shadow, one at 0 none.
- At most 16 lights count at a moment, and 3 of them cast shadows: the ones on the highest tracks. A point light's shadows take six times the work of another one's.

**The ground** is a clip as well: `graphic:{definitionId:"ground3d"}`, flat, at the clip's `transform.positionY` (a new one is under a model fitted to the frame). By default it shows only the shadows on it, so they fall on whatever is behind the scene, in `groundShadowColor` (default black). With `groundShow:"color"` it is a surface in `groundColor` that the lights light, `groundSize` pixels from its middle to its edge, which fades out. In a scene with a ground and no light of its own, the starting light casts a shadow. Where two grounds overlap, the one on the higher track is used.

**A wet or polished floor** mirrors what stands on it. On a ground with `groundShow:"color"`: `groundWet` (0 to 1, default 0, with keyframes) is how wet: 1 is a mirror, 0.4 to 0.7 a wet road or a polished floor whose mirror picture is blurred, mostly up and down as on a real road. Wet ground is darker and glossy, so lamps glint on it. `groundPuddles` (0 to 1): 0 is evenly wet, 1 only puddles with dry ground between them, each about `groundPuddleSize` canvas pixels across (default 600). A picture as the ground's own `asset` says where it is wet: white is, black is not, a grey in between is a soft edge, stretched over the ground with its top at the far edge. A named part of a model is wet the same way with `part.<name>.wet` and `part.<name>.puddles` on its clip (a road in a street model): what of it faces up mirrors, at the height of its top. Lamps and bright things show in the floor as bright as they are, so the camera's `cameraGlow` makes their mirror pictures glow too.

```json
{"agent_id":"street", "name":"Street", "graphic":{"definitionId":"ground3d", "params":{"groundShow":"color", "groundColor":"#20242c", "groundWet":0.7, "groundPuddles":0.5}}, "start":0, "duration":6, "track":{"name":"Street"}}
```

What counts: the mirror picture is half the frame's size and drawn anew for every frame, so the preview and the export show the same. Floors at two heights mirror at a moment (the ground first); a wet part beyond them is glossy and shows the surroundings. A model drawn on its own (one that fades, has effects, masks or another blend mode than normal) is not in the mirror picture and its parts are not wet; toon outlines are not mirrored. A ground that shows only shadows is never wet.

**A scene that looks real** takes four things together: light from a photo of a place, a directional light with `lightShadow` and `shadowSoftness` 20 to 40 for soft-edged shadows, the camera's `cameraCorners` (60 to 80) for the soft dark where things meet and stand, with `cameraTone:"natural"`, and a wet or polished floor. `bun run agent guide real-light` has them in a few lines.

**Who casts a shadow.** A 3D model does, a flat clip does not, and shadows fall on both (not on a model with flat or toon shading). Change it per clip with `params`: `transform.castShadow` and `transform.receiveShadow` (`true` or `false`). Let a title cast one, or keep a sky or a backdrop model from shading the scene. A clip that fades casts a fainter shadow; see-through materials, and clips with another blend mode than normal, cast none.

**What counts in the scene.**
- What is in front is settled for each pixel, so clips that cross cut into each other, and a camera that goes around sees the other side. Flat clips in the same plane stay in the order of their tracks.
- A 3D clip keeps its own settings (shading, outline, parts, animation, `modelPlacement`), except its camera, light, shadow and background: those are the scene's. Flat and toon shading work from one light: the directional light on the highest track, else the highest other light, as strong as it reaches the model. The ambient light counts for their dark side. Under `modelPlacement:"file"` the file's origin is at the clip's position, in the file's own units; a model fitted to the frame is as large as it would be on its own.
- Several clips may show the same model, each with its own pose and moment of the animation.
- A lamp in a model's file (`KHR_lights_punctual`) lights the whole scene, besides the scene's own lights. The same lamp in the files of several clips, as files exported from one scene have it, counts once: a sun by its color, strength and direction, a bulb or a spot light also by where it stands.
- Opacity, effects, masks, animations in and out, and camera shake work on each clip as usual. A mask on a 3D model is as large as the canvas, and one on 3D text is on the box its flat words would have where it stands, however it is tipped. The blend modes `plus-lighter`, `screen` and `multiply` blend with what is behind the clip in the scene; the others show as `normal`.
- An adjustment layer, and the flash or dip of a transition, work on the whole picture of the scene. The other transitions between flat clips play where the clip after the cut stands; a 3D model fades.
- Flat clips keep their own colors: lights do not change them, only shadows fall on them.

In the editor a 3D scene is opened, trimmed, moved and exported like any compound clip. The person makes one with **Put in a 3D scene** on the clip menu, or with the **3D scene** switch in a compound clip's properties; both keep the look. Switched off, its clips lie flat where they were seen and the camera, lights and ground are gone. They add a camera, a light or the ground and pick a light preset in those properties, or inside the scene with **Add to scene** over the timeline. Each clip's place (with keyframes) and shadows are in its Transform tab. In the preview they click a clip and drag it, or its arrows, rings or corners (Move, Turn, Scale), also a light, the ground and the point a light shines at. A model that stands on the ground or on another model slides along it, and its Y arrow lifts it. A free view there looks around without changing the camera, and **Use for camera** gives the camera that view: as settings, or as keyframes at the playhead where the camera has some. The free view is not in the project: an export and a draft never see it.

## 3D models from a picture

`image-to-3d` turns one picture (a character, a prop, a logo), or a video's frame, into a GLB model with a model you install. The model then goes on the timeline as a 3D clip like any other, to turn, light and keyframe.

- **The command:** bopcut ships no image to 3D model. Set `BOPENCUT_IMAGE_TO_3D` to a command you install, for example in `apps/web/.env.local`. Without it, `image-to-3d` says what to set and MCP does not offer `image_to_3d`. The command is called as `<BOPENCUT_IMAGE_TO_3D> --in IN.png --out OUT.glb`. It must write a GLB with its resources embedded, at most 256 MB. The setting is one executable path or a command line with quoted parts, as for `BOPENCUT_TTS`.
- **A wrapper:** around TRELLIS (adjust it to your install), saved as `image_to_3d.py` and set as `BOPENCUT_IMAGE_TO_3D="python /path/to/image_to_3d.py"`. TRELLIS's code and weights are MIT, but not everything it installs is: nvdiffrast, which it uses to bake textures, is for non-commercial use. Check that what you install fits your use. bopcut does not bundle or download any of it.
  ```python
  import argparse
  from PIL import Image
  from trellis.pipelines import TrellisImageTo3DPipeline
  from trellis.utils import postprocessing_utils
  parser = argparse.ArgumentParser()
  for name in ("--in", "--out"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  pipeline = TrellisImageTo3DPipeline.from_pretrained("microsoft/TRELLIS-image-large")
  pipeline.cuda()
  outputs = pipeline.run(Image.open(args["in"]), seed=1)
  postprocessing_utils.to_glb(outputs["gaussian"][0], outputs["mesh"][0], simplify=0.95, texture_size=1024).export(args["out"])
  ```
- **What it reads:** `bun run agent image-to-3d --name NAME --file PATH` reads a picture or a video under `AGENT_FILES_ROOT`. `--project-id ID --media NAME` reads a project's stored media (by name or ID). For a video, `--at SECONDS` picks the frame (default 0); a picture has only second 0. The server can be closed. ffmpeg gives the command a PNG with square pixels at the shape the picture shows.
- **What it writes:** `AGENT_FILES_ROOT/models/NAME.glb`, after the checks an imported model gets: a model that is cut off or damaged, is not glTF 2.0, points to separate files, or declares more geometry than can be drawn fails the run with that reason. The JSON has `model`, `source`, `at` (for a frame), `bytes` and `asset` (`type:"model"`), which goes into a draft `add` element as it is.
- **In the editor:** when the server has `BOPENCUT_IMAGE_TO_3D`, right-clicking a picture clip offers **Make 3D model**. The model comes into Media, and the clip shows it in place of the picture, in the same place and time, with the 3D tab to turn and keyframe it. A model is drawn in a square in the middle of the clip's frame (`modelPlacement:"fit"`), so a wide picture's clip covers less of the frame as a model: scale it up if needed. One Undo brings the picture back; the model stays in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip moved to other media, locked or deleted meanwhile stays as it is.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 1800 s, `--timeout SECONDS`), or a model that would not load, leaves the earlier file unchanged.

## A skeleton for a 3D model

`auto-rig` gives a 3D model without bones (a character from an image to 3D tool, a scan, a sculpt) a skeleton and skin weights with a model you install. Its arms, legs and head can then be posed and keyframed like the parts of any rigged model.

- **The command:** bopcut ships no rigging model. Set `BOPENCUT_AUTO_RIG` to a command you install, for example in `apps/web/.env.local`. Without it, `auto-rig` says what to set and MCP does not offer `rig_model`. The command is called as `<BOPENCUT_AUTO_RIG> --in IN.<extension> --out OUT.glb`, where IN is a copy of the model with its own extension (`glb`, `gltf`, `vrm`, `fbx`, `obj`, `dae`, `stl` or `ply`). It must write a GLB with its resources embedded, at most 256 MB, whose meshes are bound to the bones. The setting is one executable path or a command line with quoted parts, as for `BOPENCUT_TTS`.
- **A wrapper:** around UniRig, with the three steps of its README (adjust it to your install), saved as `auto_rig.py` and set as `BOPENCUT_AUTO_RIG="python /path/to/auto_rig.py"`. UniRig's code and weights are MIT. It needs an NVIDIA GPU with at least 8 GB of memory, and reads GLB, VRM, FBX and OBJ. Check the licences of what it installs (Blender's `bpy` is GPL). bopcut does not bundle or download any of it.
  ```python
  import argparse, pathlib, subprocess
  parser = argparse.ArgumentParser()
  for name in ("--in", "--out"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  model, out = pathlib.Path(args["in"]), pathlib.Path(args["out"])
  bones, skin = model.with_name("bones.fbx"), model.with_name("skin.fbx")
  def step(name, **paths):
      options = [part for key, path in paths.items() for part in (f"--{key}", path.as_posix())]
      subprocess.run(["bash", f"launch/inference/{name}.sh", *options], cwd="/path/to/UniRig", check=True)
  step("generate_skeleton", input=model, output=bones)
  step("generate_skin", input=bones, output=skin)
  step("merge", source=skin, target=model, output=out)
  ```
  Merge the skin, not the skeleton: a skeleton no mesh is bound to moves nothing, so such a result is refused. SkinTokens (MIT, 14 GB of GPU memory) does it in one step: `python demo.py --input IN --output OUT --use_transfer`.
- **A hosted service:** the command may also send the model to a service and save its answer. The model then leaves your computer, so check the service's terms first. bopcut itself sends it nowhere.
- **What it reads:** `bun run agent auto-rig --name NAME --file PATH` reads a 3D model under `AGENT_FILES_ROOT`. `--project-id ID --media NAME` reads a project's stored media (by name or ID). The server can be closed. The source model is never changed, also with `--replace`. A GLB, glTF or VRM that has a skeleton already is refused (`The 3D model already has a skeleton`): pose its bones instead. An FBX or COLLADA file goes to the command as it is, also when it has bones.
- **What it writes:** `AGENT_FILES_ROOT/models/NAME.glb`, after the checks an imported model gets. The JSON has `model`, `source`, `bones` (how many), `boneNames` (those with a name nothing else in the file has), `bytes` and `asset` (`type:"model"`), which goes into a draft `add` element as it is.
- **Moving the bones:** each name in `boneNames` is a part, so `part.<bone>.rotationX` and the other channels under *Parts* turn it. Rigging tools often number the bones (`bone_12`) and each bone has its own axes, so look at a frame after the first turns, or use **Pose in the preview** to pick a bone by clicking the mesh. The ready-made motions are written for the blocky character's axes: map them with `parts`, then check the frames. A clip that already moved parts or played an animation of the old model keeps doing so only where the tool kept those names and animations.
- **In the editor:** when the server has `BOPENCUT_AUTO_RIG`, right-clicking a 3D clip offers **Add a skeleton**. The model with bones comes into Media, and the clip shows it in place of the old one, in the same place and time, with its bones in the 3D tab's Parts section. One Undo brings the earlier model back; the one with bones stays in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip moved to other media, locked or deleted meanwhile stays as it is.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 1800 s, `--timeout SECONDS`), or a result without bones, leaves the earlier file unchanged.

## Editing a model in Blender

**Open in Blender**, on a 3D clip's menu and at the top of its 3D tab, opens the clip's model in Blender, and each save there comes back to the clip. It is for the person at the editor: agents change a model by replacing its media (a draft's `replace`).

- **Where it shows:** only in a browser on the computer bopcut runs on, when Blender is there: in its usual install folder (the newest version), on `PATH`, or set as `BOPENCUT_BLENDER` (the program's path or a command line). bopcut does not bundle or download Blender.
- **In Blender:** bopcut starts it with a copy of the model and a small script of its own. The script loads the model and adds **Save to bopcut**: Ctrl+S (Cmd+S on a Mac), a button above the 3D view, and an item in the File menu. Save As still writes a `.blend` file, which bopcut does not keep.
- **What a save does:** the scene is exported as GLB, with modifiers applied (unless the model has shape keys), animations and custom properties, and without cameras and lights. bopcut checks it as an import. Then every clip of that model shows the new one, with its place, time, params and keyframes, as one Undo step. The model as it was opened stays in Media; each later save takes the place of the one before it.
- **Keep the project open.** With no tab of it open, Blender says so and nothing changes: open it and save again. Saving also works after bopcut was started again at the same address.
- **Names:** `part.<node>.*` values and keyframes follow the objects' names, so keep them. If a part that a clip moves is gone, the editor names it. FBX, OBJ, COLLADA, STL and PLY models come back as GLB. Blender 5 no longer reads COLLADA.
- **Compressed models:** Blender 5.3 reads Meshopt compression and KTX2 textures; Blender 4.5 reads neither and says the extension is not available.

## Sending a scene from Blender

`blender/send_to_bopcut.py` is bopcut's Blender add-on (MIT, Blender 4.2 or newer). It puts the open Blender scene on the timeline of the project open in bopcut as one [3D scene](#3d-scenes): each object is a clip in it, and Blender's camera is its camera. Like Open in Blender it is for the person at the editor, on the computer bopcut runs on.

- **Install it:** in Blender, Preferences > Add-ons > the menu at the top right > Install from Disk, and pick the file. Its preferences hold bopcut's address (default `http://127.0.0.1:3000`).
- **Send:** open the project in bopcut, then press **Send to bopcut** in the 3D view's sidebar (N, the bopcut tab) or under File > Export. It sends the selected objects, or every visible one when none is selected (meshes, curves, surfaces, metaballs and text; a GLB holds no hair curves, volumes or grease pencil), to the project that is open for editing (with several open, the one opened last). Blender names that project in its message, or says why nothing was sent.
- **The clips:** one per object, with everything parented to it as its parts, so a character with its armature is one clip. Each is a GLB with modifiers applied (unless it has shape keys), at its place in the scene (`modelPlacement:"file"`), on a track of its own in the 3D scene. An object without a material is matte grey, as Blender shows it. The 3D scene starts at the playhead, as one Undo step. At most 100 at once. A single object comes as a 3D clip, with Blender's camera in its own settings (`cameraOrbit`, `cameraTargetX` and the others), not as a 3D scene.
- **The camera:** the scene's active camera becomes the 3D scene's camera clip, so the picture lines up with Blender's render. It looks at a point as far away as the objects, so changing `cameraOrbit` goes around them. Give the project the render's shape; another shape shows more or less at the sides. A scene without a camera is seen from the front.
- **A camera that moves** (keyframes, a constraint, what it hangs from, its lens) arrives as keyframes on that clip, as few as show the same. Markers that hand over to another camera become jumps of that one camera.
- **What differs from Blender's render:** a lens shift is left out, an orthographic camera and a lens longer than about 230 mm become a camera with bopcut's narrowest angle (5 degrees) from farther or nearer, and straight down is drawn from 89 degrees. Blender's lights and world are not sent: the 3D scene starts with bopcut's light, as a light clip to change or add to.
- **Movement:** when an object moves over the scene's frames (keyframes, constraints, drivers, rigid bodies), its clip plays that movement. When an object or the camera moves, the 3D scene gets the length of the frame range.
- **Which is in front** is as in Blender: the objects hide and pass through each other. Laid flat again (the **3D scene** switch off), clips cover one another whole, by track, what reaches farthest from the camera at the bottom.
- **Sending again** adds a new 3D scene and leaves the earlier one. To change one object's model, use **Open in Blender** on its clip.
