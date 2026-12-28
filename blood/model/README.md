# model

3D clips on the timeline: models and characters, how they stand and move, the camera, the lights, and the scenes they share. Each message works on one clip or one scene and is one step. Loading files, drawing, bones and working out how somebody acts belong to the engine, which is not Blood.

## What a 3D clip stores

| What | Where in the project | Who writes it |
|---|---|---|
| A model | A clip of the kind image, with the file's id. That it is a model shows in its settings | `model.add` |
| Its place | `transform.positionX`, `Y`, `Z` in pixels from the middle of the canvas (y down, z to the viewer), `transform.scaleX`, `Y`, `opacity`. In a 3D scene also `transform.faceCamera`, `castShadow`, `receiveShadow` | Blood |
| Its turn and size | `rotationX`, `Y`, `Z`, `modelScale`; `modelPlacement`: `fit` to the frame, or `file` as large as the file has it. A flat clip in a scene turns by `transform.rotate`, `rotateX`, `rotateY` | Blood |
| An animation of the file | `modelAnimation` (`play`, `still`), `modelAnimationName`, `Loop`, `Speed`, `Start` | Blood |
| Its parts | `part.NAME.positionX/Y/Z`, `rotationX/Y/Z`, `scale`, `visible`. A pose, an own move and a face are values and keyframes of these. NAME is the part's name in the file with spaces as `_`, without `.:/[]` | Blood; keyframes of a worked-out act come from the engine |
| What a hand holds | `hold.HAND.object`, `positionX/Y/Z`, `strength`, `elbow`, `forearm`, `upperArm` | Blood; the bones' names come from the engine |
| How it is drawn | `modelShading`, `modelTexture`, `toon...`, `flat...`, `modelSoftEdge`, `modelBackground...`, `sky...` | Blood |
| A camera and a light of its own, for a model alone | `cameraOrbit`, `Elevation`, `Roll`, `Distance`, `Fov`, `cameraTargetX/Y/Z`; `lightX/Y/Z`, `lightColor`, `lightIntensity`, `ambient...`, `modelShadow...` | Blood |
| A 3D scene | A compound clip whose scene has `space: "3d"` | Blood |
| Who did what in a scene | `model.act` on the clip that shows it: the script as it was sent, with ids and seconds | Blood |
| Its camera, lights and ground | Clips in the scene of the kinds `camera3d`, `light3d`, `ground3d`, with the settings of these. The camera on the highest track counts; one after another they are cuts | Blood |
| What is in the file | `model.file` on the clip: `{"parts","animations":[{"name","seconds"}],"height"}` | The engine hands it over as `"file"` with any message about the clip; Blood keeps it, and then refuses names that are not there |

A setting has one value for the whole clip or keyframes: those of a model and of a place under the setting's own name, those of a camera, light and ground under `params.NAME`. Colors have four channels, `r`, `g`, `b`, `a`. Switches and choices jump. Settings that are not in this table stay as they are, whatever a message changes.

## What the engine works out

| Blood asks for nothing and needs nothing | The engine hands over with the message |
|---|---|
| Places, turns, poses by name, single parts, cameras, lights, the look | `"file"`: parts, animations and height of the model. Without it every name of a part or an animation is taken as it is sent, and a character counts as 1.9 units tall |
| Where a clip stands on the ground, who faces whom, where the camera stands, ready-made moves, faces, a head that turns, shots of people and things by their size | For `model.act`: `"acted"`, the keyframes of every body, `{"ann":{"part.ArmR.rotationX":[[0,0],[0.4,-80],[1,-80,"hold"]]}}`, as `sound` is handed `measured`. Without them the message changes nothing and answers `"needs":["acted"]` with the script: people as ids, times as seconds |
| | Not asked for yet: what hides somebody from the camera, a camera that goes round things, what a hand touches (the shots `hand` and `inside`), and checks of how it looks |

Room is left for light from a photo all around (a light of the kind `surroundings` with a picture) and for blows that land (keyframes of parts, as every other act). Neither has a message yet.

## Messages

Times are seconds: `"at"` from the start of the clip, over `"seconds"` (0.5; 0 for a jump), with `"ease"`. Without `"at"` and `"seconds"` a value counts for the whole clip. `"scene"` is a 3D scene by its name, or by the name of its clip.

| Message | What it does |
|---|---|
| `model.scene` | Puts clips into a 3D scene, makes an empty one, turns a compound clip into one or back, gives it a ground. Clips look as before |
| `model.add` | Puts a model on the timeline or into a scene |
| `model.place` | Moves, turns and sizes a clip; on the ground, toward a clip or the camera |
| `model.play` | Plays an animation of the file, or holds one moment of it |
| `model.pose` | Poses a character by a name, or single parts |
| `model.camera` | What the camera sees, its moves and its look |
| `model.light` | Lights a scene as a preset does, puts in, changes or removes a light |
| `model.move` | A character waves, nods, walks somewhere, talks on a voice, breathes |
| `model.face` | The feeling of a face, or one eye or mouth of it, until the next change |
| `model.look` | Turns the head to a clip or the camera |
| `model.hold` | A hand holds another part of the model, or lets go |
| `model.show` | A clip or a part comes or goes at a moment |
| `model.shot` | Cuts to a camera that shows somebody, or takes the camera there |
| `model.act` | Characters act with each other, from a script |
| `model.save` | Keeps a pose, or the lights of a scene, for every project |
| `model.forget` | Forgets one of them |
| `model.style` | Shading, outline, background, and any other setting of a model by its own name |
| `model.read` | What stands where, or what one clip has |
| `model.kinds` | The poses, presets, moves and settings there are |

`"when"` with words that are said takes the place of `"at"` in every message that has it. The words are those of the captions, in the scene or on the timeline that shows it.

Clips that go into a scene look as before: the first model gives it its camera, light, shadow and ground, what lay under the model stands behind it, what lay over it in front, each as large as it looked. Places that move keep their keyframes; those a rule moves, or whose directions move at different times, get many short ones. A clip that is attached to another, or follows one, stays as it is. `"space":"flat"` keeps the places in the space for later; with `"seen":true` each clip lies where the camera showed it when it began, and camera, lights and ground go. A compound clip that is made 3D by `"space":"3d"` leaves every clip where it is, at z 0. The background of a model alone does not come along.

Not yet: the moves `handheld` and `jolt` of a shot are effects of `animation` on the camera's clip.

## Behaviour and its tests

| Behaviour | Test |
|---|---|
| Clips go into a space; the ground is under a model fitted to the frame | `scene_tests` "clips go into one 3D scene" |
| They stay where they were in the picture, also while they move or jump, behind and in front of the model | `into_tests` "clips that go into a scene", "a clip that moves", "a place that jumps" |
| The camera, the light and the shadow of the first model come along; without one nothing changes | `into_tests` "the light and the shadow", "without a model" |
| Letters in 3D turn as far as their own camera stood beside them | `into_tests` "letters in 3D" |
| Laid flat as seen, everything is as it was | `into_tests` "a scene laid flat" |
| Scenes are numbered after the highest | `scene_tests` "an empty scene" |
| Flat again and back, the places stay | `scene_tests` "a scene becomes flat layers" |
| Placed by the file, blocky, on the ground | `place_tests` "in a 3D scene it stands on the ground", "a model goes onto the timeline" |
| Values, keyframes, jumps | `place_tests` "a place is set at once" |
| Toward somebody the short way | `place_tests` "it turns to another clip" |
| Flat clips in a scene, with the face to the camera | `place_tests` "a flat clip in a 3D scene" |
| Animations of the file | `place_tests` "an animation of the file" |
| Look settings, all by name | `place_tests` "a style" |
| Joints and their signs; a pose after a pose | `pose_tests` "a pose turns the joints", "the other hand" |
| Single parts by their names | `pose_tests` "single parts move" |
| The camera: what it looks at, moves, lens, look | `camera_tests` "the camera of a scene", "it moves slowly", "the lens" |
| The topmost camera counts, a new one goes on top | `camera_tests` "a scene without a camera" |
| Lights: presets, kinds, aim, colors over time | `camera_tests` "a preset lights", "a light is put in", "a color moves" |
| A model alone: its camera and its light | `camera_tests` "a model alone has a camera", "a model alone has one light" |
| Ready-made moves: sides, from the pose that is there and back, done again they replace themselves | `move_tests` "a wave raises", "a move starts and ends" |
| A walk to a place or to somebody, turned the short way | `move_tests` "a walk swings" |
| An arm that holds something up stays | `move_tests` "an arm that holds" |
| Breathing fills only free time and is out of step between characters | `move_tests` "breathing keeps every key" |
| Talking on words: nods, pauses, a hand for each phrase; a voice beside the scene | `move_tests` "talking nods", "a voice beside the scene" |
| Faces hold until the next change; stickers with their pupils; one that always smiles | `face_tests` "a face stays", "a face for some seconds", "a face of stickers" |
| Holding and letting go | `face_tests` "a hand takes hold" |
| Things that come with a pop: 0.3, 1.18, 1 at 0, 0.08, 0.18 s | `face_tests` "things come and go" |
| Shots by name, never under the ground; one camera through several shots, there on the moment | `shot_tests` |
| A script with times by words; acting again replaces the last acting | `act_tests` "a script is checked", "what the engine worked out" |
| Poses and lights of one's own | `act_tests` "a saved pose" |
| Refusals name the right form, and nothing stops the module | the tests "refusals of ...", `scene_tests` "no message stops the module" |
| The guides | `guide_tests` runs each of their lines |

Read for this: `docs/agent/models.md`, `docs/agent/ops.md`, `docs/features.md`, `docs/behaviour.md`. Where they are silent, the tests `agent/motions`, `agent/face-pick`, `agent/acting/act`, `faces` and `thing-shots`, `model3d/parts`, `model3d/pose`, `model3d/hold-keys`, `space3d/lights`, `space3d/into-scene` and `timeline/scene3d` of the old editor.
