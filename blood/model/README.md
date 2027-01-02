# model

3D clips on the timeline: models and characters, how they stand and move, the camera, the lights, and the scenes they share. Each message works on one clip or one scene and is one step. Loading files, drawing, bones and working out how somebody acts belong to the engine, which is not Blood.

## What a 3D clip stores

| What | Where in the project | Who writes it |
|---|---|---|
| A model | A clip of the kind image, with the file's id. That it is a model shows in its settings | `model.add` |
| Its place | `transform.positionX`, `Y`, `Z` in pixels from the middle of the canvas (y down, z to the viewer), `transform.scaleX`, `Y`, `opacity`. In a 3D scene also `transform.faceCamera`, `castShadow`, `receiveShadow` | Blood |
| Its turn and size | `rotationX`, `Y`, `Z`, `modelScale`; `modelPlacement`: `fit` to the frame, or `file` as large as the file has it. A flat clip in a scene turns by `transform.rotate`, `rotateX`, `rotateY` | Blood |
| An animation of the file | `modelAnimation` (`play`, `still`), `modelAnimationName`, `Loop`, `Speed`, `Start` | Blood |
| Its parts | `part.NAME.positionX/Y/Z`, `rotationX/Y/Z`, `scale`, `visible`, and for a floor `wet` and `puddles`. A pose, an own move and a face are values and keyframes of these. NAME is the part's name in the file with spaces as `_`, without `.:/[]` | Blood; keyframes of a worked-out act come from the engine |
| What a hand holds | `hold.HAND.object`, `positionX/Y/Z`, `strength`, `elbow`, `forearm`, `upperArm` | Blood; the bones' names come from the engine |
| How it is drawn | `modelShading`, `modelTexture`, `toon...`, `flat...`, `modelSoftEdge`, `modelBackground...`, `sky...` | Blood |
| A text in 3D | `text3d.enabled` on the text's clip; `text3d.depth`, `edge`, `shine`, `metal` in percent, `edgeShape` (`round`, `straight`), `sideColor`; `color` is the front. The rest as on a model, but `modelPlacement`, `modelTexture` and `modelAnimation...`; its light starts at 3.5 and 1.2. Its parts are `word_1`, `letter_1`, counted as they are read. A caption stays flat | Blood: `picture/solid.blood` has the looks and what the switch does, for the packages `model` and `text` |
| A camera and a light of its own, for a model alone | `cameraOrbit`, `Elevation`, `Roll`, `Distance`, `Fov`, `cameraTargetX/Y/Z`; `lightX/Y/Z`, `lightColor`, `lightIntensity`, `ambient...`, `modelShadow...` | Blood |
| A 3D scene | A compound clip whose scene has `space: "3d"` | Blood |
| Who did what in a scene | `model.act` on the clip that shows it: the script as it was sent, with ids and seconds. `said` has the words that were a time: `[[0,"when","but why"]]` | Blood |
| Its camera, lights and ground | Clips in the scene of the kinds `camera3d`, `light3d`, `ground3d`, with the settings of these. The camera on the highest track counts; one after another they are cuts | Blood |
| Light from a photo | On a `light3d` of the kind `surroundings`: `lightRoom` is `photo`, `mediaId` the picture, `lightTurn` degrees, `lightShown` | Blood |
| A wet floor | On a `ground3d` that shows a color: `groundWet`, `groundPuddles` (0 to 1), `groundPuddleSize` in pixels, `mediaId` a picture that is white where it is wet | Blood |
| How a camera is held | `held.like` (`calm`, `walk`, `run`, `jolt`, `video`), `held.strength`, `held.smooth`, `held.start`, `held.curve`, on the camera's clip, one value each | Blood; the curve of a video comes from the engine |
| The word and the sound of a hit | A text and a sound in the scene, `SCENE-hit-N` and `SCENE-hit-N-sound`, with `model.hit` | Blood |
| What is in the file | `model.file` on the clip: `{"parts","animations":[{"name","seconds"}],"height"}` | The engine hands it over as `"file"` with any message about the clip; Blood keeps it, and then refuses names that are not there |

A setting has one value for the whole clip or keyframes: those of a model and of a place under the setting's own name, those of a camera, light and ground under `params.NAME`. Colors have four channels, `r`, `g`, `b`, `a`. Switches and choices jump. Settings that are not in this table stay as they are, whatever a message changes.

## What the engine works out

| Blood asks for nothing and needs nothing | The engine hands over with the message |
|---|---|
| Places, turns, poses by name, single parts, cameras, lights, the look | `"file"`: parts, animations and height of the model. Without it every name of a part or an animation is taken as it is sent, and a character counts as 1.9 units tall |
| Where a clip stands on the ground, who faces whom, where the camera stands, ready-made moves, faces, a head that turns, shots of people and things by their size | For `model.act`: `"acted"`, the keyframes of every body, `{"ann":{"part.ArmR.rotationX":[[0,0],[0.4,-80],[1,-80,"hold"]]}}`, as `sound` is handed `measured`. Without them the message changes nothing and answers `"needs":["acted"]` with the script: people as ids (also who only speaks), times as seconds, and with `lines` the `"words"` heard in the scene, `[["hello",0.4,0.8]]`. `"notes"`, a list of sentences beside `"acted"`, comes back in the answer. `"carried"` is what is in the hands then, a clip each until the next acting: `[{"name","media","start","seconds","params","acted"}]`, in seconds of the scene, `acted` in those of the clip |
| A hit: when it lands (a picture of 30 a second, 0.5 s or more into the scene), its word and its sound | In `"acted"`: the step up and the fist before that moment, both still on it and the two pictures after, then 0.55 back for whoever is hit |
| Where the camera stands for the shot `hand`, how it goes along, and for any shot with a part of a thing in `on` (`Tower.Door`) | `"points"`, `{"ann.HandR":[[1,-200,150,30]]}`: the second of the scene and the place in pixels, and for a part after them how wide (along x), high and deep it is (a third of the thing's height without them). Without them the answer is `"needs":["points"]`, with `"of"`, `"from"` and `"until"` |
| Who is a character in a shot and in acting, when a clip of an older project does not say it itself | `"models"`: the same as `"file"` for every 3D file of the project, by the id of the file. It is read, not kept |
| Which walls the camera of a shot has to stay inside, when a model stands around it as its file has it (`"placement":"file"`, over 2.4 units high and no character) | `"rooms"`, `{"hall":{"side":4.7,"back":-3.7}}`: how far to either side and back from its middle, in units of its file, and `{}` in the open. Without them `model.shot` answers `"needs":["rooms"]` (also together with `points`), with their ids as `"rooms"`, and `"from"`. They stay on the clip (`model.room`), so they are asked for once |
| Shots of a thing: from which side, from how high and how far, and which of these a person hides | `"boxes"`, `{"car":[-300,-500,-400,300,0,400]}`: the least and the most x, y and z of a thing in pixels. Without them `model.shot` answers `"needs":["boxes"]` (also together with `points` and `rooms`), with the ids as `"things"` |
| Which camera of up to 40 is taken | `"clear"`, `[["0100","crane"]]`: for each of the answer's `"eyes"` a 1 for each of its `"marks"` that a thing hides, and which thing hides most. A mark is `[second,x,y,z,own]`, or with a box as `x,y,z` of its middle and half of its sizes after them, whose insides hide nothing; what `"own"` names does not hide marks with 1. `[]` when nothing hides anything |
| The way of one camera to the next shot, round people and inside the walls | `"ways"`, `[[2,"crane"],[0,""]]`: how many pieces of each of the answer's `"ways"` go through a thing, and through which. `[]` when there is none |
| Where one stands on a part of a place, `"on":"hall.Stage"` in `model.place` and `model.add` | `"spots"`, `{"hall.Stage":[0,224,-931]}` in pixels of the scene. Without them the answer is `"needs":["spots"]`, with `"of"` and `"from"` |
| The model of a free character (`web/characters`) as a file of the project | `"character_file"`, `{"media":"m7","file":{"parts","animations","height"}}`. Without it `model.add` with `"character"` answers `"needs":["character"]`, with the key of the character as `"of"`; everything else of the message is checked before |
| The model that `model.add` with `"look"`, `"skin"` or `"set"`, and `model.stickers`, ask for | The same, with what to make as `"make"`: `{"look":{…}}`, `{"media":"m3"}` for a skin, `{"set":"street","sky":"night"}`, `{"face":"basic","media":"m1"}`. `"of"` is then the name of the file. `server/made-models.js` makes it and knows the words |
| Which movement of a hand a camera has, and how much | For the movement of a video: `"curve"`, `h1:RATE:MOMENTS:SECOND:NAME`. Without it the answer is `"needs":["curve"]`, with the video, `"start"` and `"seconds"` |

## Messages

Times are seconds: `"at"` from the start of the clip, over `"seconds"` (0.5; 0 for a jump), with `"ease"`. Without `"at"` and `"seconds"` a value counts for the whole clip. `"scene"` is a 3D scene by its name, or by the name of its clip.

| Message | What it does |
|---|---|
| `model.scene` | Puts clips into a 3D scene, makes an empty one, turns a compound clip into one or back, gives it a ground, also a wet one. Clips look as before |
| `model.add` | Puts a model on the timeline or into a scene: `"media"` of the project, or a free `"character"` by its name (`free.blood`), which stands on the ground of a scene beside who is there. `"look"` draws one from a few words and `"skin"` takes a PNG skin; `"set"` brings a place to stand in, with its floor on the ground (`made.blood`) |
| `model.place` | Moves, turns and sizes a clip; on the ground, toward a clip or the camera |
| `model.play` | Plays an animation of the file, or holds one moment of it |
| `model.pose` | Poses a character by a name, or single parts |
| `model.camera` | What the camera sees, its moves and its look. `"held"` holds all cameras of the scene by hand, or one that is named |
| `model.light` | Lights a scene as a preset does, also in colors of one's own that are kept by a name; puts in, changes or removes a light; light from a photo |
| `model.move` | A character waves, nods, walks somewhere, talks on a voice, breathes |
| `model.face` | The feeling of a face, or one eye or mouth of it, until the next change |
| `model.stickers` | The clip shows a copy of its character with a face of stickers, whose looks `model.face` changes: a drawn face that comes with the editor, or `"pack"`, a folder of one's own (`NOTES.md`, "Face stickers of one's own"). Other clips keep the file they have |
| `model.look` | Turns the head to a clip or the camera |
| `model.hold` | A hand holds another part of the model, or lets go |
| `model.show` | A clip or a part comes or goes at a moment, or with `"state"` a thing looks different from then on: `{"hide":["Roof"],"show":["Smoke"]}`, `{"media":"m2"}` for another model in its place, `"there"` for how its clip begins. A state is all of it: what it does not name is as at the start of the clip, except the face |
| `model.shot` | Cuts to a camera that shows somebody or something, for `"seconds"` or until the next shot, or takes the camera there |
| `model.act` | Characters act with each other, from a script; a hit brings its word and its sound, and a thing in a hand is there as long as it is held. `"again":true` plays the kept script anew: what was timed by words goes where they are said now |
| `model.save` | Keeps a pose, or the lights of a scene, for every project |
| `model.forget` | Forgets one of them |
| `model.style` | Shading, outline, background, a part that is a wet floor, and any other setting of a model by its own name |
| `model.letters` | Gives the letters of a text a thickness, in a ready-made look or with sizes and colors of one's own, and makes them flat again. Then `model.place`, `camera`, `light`, `style`, `show`, and `pose` with `"parts"` work on it |
| `model.read` | What stands where, or what one clip has |
| `model.kinds` | The poses, presets, moves and settings there are |

`"when"` with words that are said takes the place of `"at"` in every message that has it. The words are those of the captions, in the scene or on the timeline that shows it.

Clips that go into a scene look as before: the first model gives it its camera, light, shadow and ground, what lay under the model stands behind it, what lay over it in front, each as large as it looked. Places that move keep their keyframes; those a rule moves, or whose directions move at different times, get many short ones. A clip that is attached to another, or follows one, stays as it is. `"space":"flat"` keeps the places in the space for later; with `"seen":true` each clip lies where the camera showed it when it began, and camera, lights and ground go. A compound clip that is made 3D by `"space":"3d"` leaves every clip where it is, at z 0. The background of a model alone does not come along.

A shot can begin with a `jolt`, written as keyframes. A shot alone is not held by hand: `held` is for the scene, and shots made later have it too.

**The tab "3D".** `model.panel`, `model.press`, `model.typed` and `model.drag` are for the page (`contracts/features.md`, "A panel"), not for agents. `panel.blood` says what stands in the settings of a model, a camera, a light, a ground and a clip that shows a 3D scene; `press.blood` does it with the messages above. The press `into` is for clips of any kind: the menu of a clip sends it too. In the bin the tab has a tile for each free character: a press puts it at the playhead, and it can be dragged to the timeline. Under the ready-made motions one press takes them off: all keyframes of the parts go, those of the clip itself stay. A keyframe does not say whether a motion or a person made it, so turns that were keyed by hand go as well; one undo brings all of them back. A video chosen under "Held by hand" answers `"needs":["curve"]` and the message to send with the curve as `"send"`. The names of animations are there when the clip knows its file (`model.file`). `parts.blood` has the fold "Parts": one part is picked in the list or over the preview, the page keeps which and tells it as `"part"`. Of a character the limbs come first, then every other part its file names, as hair, a mouth or a tool; several clips have the parts that all of them have. Over the preview the limbs are turned by a drag (`typed` with the key `pose`). In the fold a part is shown or hidden (`press` with `part.NAME.visible`), turned, moved and sized by numbers, each with keyframes; what has keyframes gets one at the playhead. Under a hand stands what it holds: a choice answers `"needs":["grip"]` with `"clip"`, `"hand"` and `"part"`, and as `"send"` the message `model.hold`, to which the page adds `"x"`, `"y"` and `"z"`, the place on the part where this hand takes it. `wardrobe.blood` has the fold "Face" of a character: the feelings, each place of a face of stickers with what it can wear, what comes on top, as sweat or tears, and for one without stickers a button that puts them on. Not there: the photo of a light, and more than the lights a scene can have as a whole.

Not yet: `held` on a clip that is no camera has no message here; the settings are the same.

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
| A view for the camera by hand: one that moves keeps its views at the keyframes around it, one that stands gets it for its whole clip, and one press keys all of where it stands | `drag_tests` "a camera that moves keeps", "a camera that stands still" |
| A new keyframe in the middle of a soft move of the camera leaves the move as it was; another view there is reached and left as softly | `drag_tests` "a keyframe in the middle" |
| The same on a camera that was trimmed or split, whose other keyframes may lie outside its clip | `drag_tests` "a camera that was trimmed", "both parts of a camera" |
| The topmost camera counts, a new one goes on top | `camera_tests` "a scene without a camera" |
| Lights: presets, kinds, aim, colors over time | `camera_tests` "a preset lights", "a light is put in", "a color moves" |
| Free characters: by name, on the ground beside each other, with one press or dragged to a track | `free_tests` |
| A model alone: its camera and its light | `camera_tests` "a model alone has a camera", "a model alone has one light" |
| A light of one's own: the colors of key, edge and around, a lamp from the other side where there is none, its strength, kept by its name | `camera_tests` "a light of one's own" |
| Light from a photo: in place of the even light, turned over time, shown; a picture that is not taken all around is refused | `camera_tests` "a photo of a place" |
| Wet floors: a ground with a color, a part of a model, over time | `camera_tests` "a floor is wet" |
| Held by hand: all cameras, one, later shots, a jolt at one moment, off again | `camera_tests` "a scene is held by hand" |
| The movement of a video | `camera_tests` "a camera moves as the one of a video" |
| Ready-made moves: sides, from the pose that is there and back, done again they replace themselves | `move_tests` "a wave raises", "a move starts and ends" |
| A walk to a place or to somebody, turned the short way | `move_tests` "a walk swings" |
| An arm that holds something up stays | `move_tests` "an arm that holds" |
| Breathing fills only free time and is out of step between characters | `move_tests` "breathing keeps every key" |
| Talking on words: nods, pauses, a hand for each phrase; a voice beside the scene | `move_tests` "talking nods", "a voice beside the scene" |
| Faces hold until the next change; stickers with their pupils; one that always smiles | `face_tests` "a face stays", "a face for some seconds", "a face of stickers" |
| A face of stickers place by place: what there is, what is worn, a pupil that goes along with its eye; the fold "Face" | `wardrobe_tests` |
| Characters and places made from a few words, and a face of stickers put on: what is asked for, and where they stand | `made_tests` |
| Holding and letting go | `face_tests` "a hand takes hold" |
| Things that come with a pop: 0.3, 1.18, 1 at 0, 0.08, 0.18 s | `face_tests` "things come and go" |
| A thing that looks different from a moment on: what a look shows was not there before, the next look takes its place, another model stands where it stood | `state_tests` |
| A place of one's own: the camera stays inside its walls, goes round to the open side or nearer; a part of it seen from inside; standing on a part | `room_tests` |
| Shots by name, never under the ground; one camera through several shots, there on the moment | `shot_tests` |
| The side of a thing from which nobody and nothing hides it, all of it on 88 % of the width and 72 % of the height; round somebody who stands before the one shown | `sight_tests` |
| A cut to a thing for some seconds, and the shot before goes on; a thing that is named and not shown is told, with the message that shows it | `sight_tests` "after some seconds", "a thing that is named" |
| `through` on a straight line; any other way round people, things and walls, or a note of what it goes through | `way_tests` |
| A jolt at the start of a shot | `shot_tests` "a shot begins with a jolt" |
| Near a hand: along with it, still when it stands still, not down with it; between two hands | `shot_tests` "the shot of a hand", "what one hands the other" |
| `detail` and `thing` of a named part | `shot_tests` "a part of a thing fills the picture" |
| Out of a thing, at somebody or out of its front, through a part of it | `shot_tests` "from inside a thing" |
| A hit: when it lands, its word over the head, its sound; gone with the next acting | `act_tests` "a hit lands", "a hit needs time" |
| The landing goes along with its word when pauses are cut, 0.5 s into the scene at the earliest | `act_tests` "a hit goes along with its word" |
| A script with times by words; acting again replaces the last acting | `act_tests` "a script is checked", "what the engine worked out" |
| Who speaks acts too, on the words that are heard; what the engine says of the result is passed on | `act_tests` "who only speaks" |
| A thing in a hand is a clip until the next acting | `act_tests` "a thing in a hand", "what is carried" |
| Poses and lights of one's own | `act_tests` "a saved pose" |
| The tab "3D": what it shows for each kind of clip, and each press | `panel_tests` |
| A text in 3D: its first look, its own camera and light, its parts, the tab | `letters_tests` |
| Refusals name the right form, and nothing stops the module | the tests "refusals of ...", `scene_tests` "no message stops the module" |
| The guides | `guide_tests` runs each of their lines |

Read for this: `docs/agent/models.md`, `docs/agent/ops.md`, `docs/agent/visuals.md`, `docs/features.md`, `docs/behaviour.md`. Where they are silent, the tests `agent/motions`, `agent/face-pick`, `agent/acting/act`, `faces`, `thing-shots`, `hit` and `own-light`, `agent/held-field`, `rendering/held`, `model3d/parts`, `model3d/pose`, `model3d/hold-keys`, `space3d/lights`, `space3d/into-scene` and `timeline/scene3d` of the old editor.
