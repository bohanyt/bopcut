# Agent guide: Draft ops and jobs

Part of the [bopcut agent guide](../../AGENT.md): every draft op in a few lines with an example that runs, and the steps of the usual jobs. The MCP tool `guide` answers the same, one at a time. Written from `apps/web/src/agent/guide/`: change it there and run `bun apps/web/scripts/ops-page.ts`.

## Jobs

### animation: a Minecraft-style 3D animation or animated short, from skins or described characters

1. One make_animation makes it all: project, characters, places, light, camera, captions. Place no models or cameras yourself.
2. find_media {type: model} first: what acts is a skin, the rest things. {type: building}: a place.
3. With a voice, give its path. No words yet? Call make_animation with the voice, the characters and one scene: its answer lists the words heard. Then give lines: who says what. Key missing? Pass its message on, wait. Never guess seconds.
4. Cut before you animate: pauses go by themselves, but put repeats, half sentences and asides in voice.leaveOut. Aim for 20–40 s with one point and the punchline last.
5. One gesture on its word, none to fill time. Between two: offer, take, tap, look. side, strength, speed vary it; moves: your own. The mood changes? feel, with a face. A new scene when they retell another place or time. Leave shots out, or give each what the viewer must get: a feeling, a place, a thing (guide shots).
6. Example: {"name":"Homework","voice":{"path":"talk.mp3"},"characters":[{"name":"Ann","skin":"ann.png"},{"name":"Dad","look":{"hair":"black","beard":true,"shirt":"green"}}],"lines":[{"who":"Dad","says":"where is your homework"},{"who":"Ann","says":"the dog ate it"},{"who":"Dad","says":"we have no dog"}],"scenes":[{"place":"room","cast":[{"who":"Ann","at":"left"},{"who":"Dad","at":"right","holds":"Paper"}],"actions":[{"who":"Dad","do":"offer","at":"Ann","when":"homework"},{"who":"Ann","do":"shrug","face":"smug","when":"the dog"}]},{"from":"we have","place":"yard","light":"tense","cast":[{"who":"Dad","at":"right"},{"who":"Ann","at":"left"}],"actions":[{"who":"Dad","do":"angry","when":"we have"},{"who":"Ann","do":"shocked","when":"no dog"}],"shots":[{"shot":"face","on":"Dad"},{"shot":"two","when":"no dog","move":"jolt"}]}]}
7. Put right what check names. get_frames at its times: faces seen. To change it, send all again with projectId and same name: hand edits stay.
8. export_video.

### act: make characters act that stand in a 3D scene of the timeline already

1. One call of act. Its camera, lights and room stay as they are; you give no angles and no keyframes.
2. Who: the names of their clips in the scene. Words not known yet? get_words on the voice first.
3. What: one gesture on its word, none to fill time; between two people offer, take, tap, look. walk goes to a person, a thing there, left, right, front or back.
4. Example: {"projectId":"…","lines":[{"who":"Ann","says":"can you help me"},{"who":"Dad","says":"give it here"}],"characters":[{"name":"Ann","holds":"Phone"}],"actions":[{"who":"Ann","do":"offer","at":"Dad","when":"help me"},{"who":"Dad","do":"take","at":"Ann","when":"give it"},{"who":"Dad","do":"type","when":4.5},{"who":"Ann","do":"lean-in","at":"Dad","when":5}]}
5. Put right what check names, then get_frames at its times. To change it, send all of it again: they act anew.

### edit-talk: cut dead air and bad takes out of somebody talking

1. read_transcript. No words? get_words on the recording, then read it again.
2. plan_silence_cuts, and put its ops in submit_draft as they are.
3. Said twice or said wrong: cut {start, end} of the worse one, from the last to the first. Keep whole words.
4. Check: read_transcript again, and get_frames at the new cuts.

### short-from-stream: one short vertical video out of a long recording

1. get_words on the recording, then read_transcript. Look for one moment with a setup and a payoff; with sounds: true it shows where they laugh or shout. Not sure? propose_candidates with media, and the person picks.
2. submit_draft {op: mix, name: Short, width: 1080, height: 1920, empty: true}. Its answer has the sceneId: pass it to every next call. A new, empty project with shape tall needs no Mix: skip this.
3. add the moment: element {mediaId, start: 0, duration, trimStart: where it begins in the recording, sourceAudio: true, cut: words}.
4. Fill the tall frame: split-layout (game above, facecam below) or face-follow (one person). get_frames shows where the face is.
5. Job edit-talk for its pauses, then captions.
6. Job punch-up, so it is not flat.
7. The hook, what makes them stay, in a few words: {op: template, template: slab-hook, start: 0, duration: 3, fields: {title}}.
8. get_frames, then export_video.

### punch-up: make a flat edit lively: zooms, pictures and sounds on the words that matter

1. Cuts and captions first. read_transcript and pick 3 to 6 moments: the turn, a thing that is named, the punchline. One help each; between them the picture rests.
2. Every op takes when: the words said there, not start.
3. A strong word: track {name: Zoom, type: effect}, element {name, when, effect: zoom, effectParams: {amount: 125, centerX, centerY: the face, in % of the frame}}. 150 only for the punchline. Rising tension: ease as long as duration.
4. A thing that is named: show it beside the face: track {name: Pictures}, element {name, when, duration: 1.5, icon {name: cat}, params {transform.positionX/Y}, animate {in: pop}} (emoji) or a photo (find_media).
5. A hit: track {name: SFX, type: audio}, asset {sfx: vine boom, type: audio, name: Boom}, params {volume: -8}. Two or three; check names any unheard.
6. Right before the punchline nothing moves.
7. get_frames in the middle of each: the face is seen, no words covered.

### captions: captions from what is said

1. read_transcript. No words? get_words on each recording that speaks.
2. Do the cuts first: captions follow their clips, but new words are easier.
3. {op: captions, count: 3}; with a colour for the word that is said: highlight {color}.
4. Another place, for all: {op: set, match: {track: Captions}, params: {transform.positionY: 400}} (pixels below the centre). A word heard wrong: set the caption's params.content, or set_glossary for every next time.
5. get_frames at two captions: inside the frame, not over a face.

### title: a title, or somebody's name

1. A ready design: list_templates, then {op: template, template, start, fields}.
2. Your own: add with text on a text track, and animate {in: pop}. fontSize 5 is a caption, 10 a title; transform.positionX and positionY are pixels from the centre.
3. Leave it at least 2 seconds on screen, longer for a long line. get_frames in the middle of it.

### put-on: a cut-out head, a hat or a label on a spot of a photo

1. look_at_media {files: [photo, head], grid: true}: read both eyes off each, in fractions.
2. submit_draft: [{"op":"add","track":{"name":"Main"},"element":{"agent_id":"photo","name":"Photo","asset":{"path":"photo.jpg"},"start":0,"duration":6,"place":{"fill":true,"point":[0.68,0.38]}}},{"op":"add","track":{"name":"Head"},"element":{"agent_id":"head","name":"Head","asset":{"path":"head.png"},"start":2,"duration":4,"place":{"on":"photo","point":[[0.65,0.35],[0.72,0.35]],"its":[[0.42,0.5],[0.62,0.5]]},"animate":{"in":"pop"}}},{"op":"add","track":{"name":"Zoom"},"element":{"name":"Zoom","effect":"zoom","effectParams":{"amount":120,"centerY":38,"ease":6},"start":0,"duration":6}}]
3. fill: no bars. One spot only (a hat)? One point, one its, width: 0.3 of the photo.
4. Zoom grows both, towards placed x, y times 100. Words: a text track, place {point: [0.5, 0.17]}, not on the head; higher is under the phone's buttons.
5. Inside a video: op follow-point.

### music: music under a voice

1. find_media {type: audio}; with a music catalog set up, asset {music: calm piano} also works.
2. analyze_music for the beats, when cuts should land on them.
3. add on a track {name: Music, type: audio}: params {volume: -20, fadeIn: 1, fadeOut: 2} (dB, seconds), duration as long as the video.
4. Louder where nobody speaks: volume keyframes on it, times from read_transcript: [{path: volume, time, value}], counted from the clip's start.

### narrated: a narrated video from a script: a story, a recap, an explainer

1. One call of make_story makes it all: times, captions, loudness, music. Place no clips yourself.
2. find_media for what the person did not name. get_words {file} tells what is said in the voice or a clip, and when: say is what the voice says, word for word.
3. parts, in order: {say, show}, or a real clip with its own sound. Example: {"name":"The heist","voice":"vo.wav","music":"calm.mp3","parts":[{"say":"They planned it for weeks. But one of them talked.","show":["map.png",{"file":"phone.mp4","when":"But one"}]},{"clip":"meeting.mp4","from":52.3,"to":55,"crop":{"bottom":20},"said":[{"who":"Ann","says":"we go tonight"}]},{"say":"Nobody came.","show":{"need":"an empty street"}}]}
4. No voice yet? Leave it out: the lines are read aloud or their times are a guess.
5. get_frames at its times. To change it, send all again with projectId and the same name. Then job check-export.

### notes: do what the person's notes ask

1. get_notes: what each one says, where it is and which clip it is about. get_frames {noteId} shows it.
2. get_selection when they say this one.
3. submit_draft with the change, with basedOn from get_status, and reply-note with one line on what you did. resolve-note only when it is surely done.
4. Want them to choose? note with review: true on the clips you changed: they Keep or Reject.

### check-export: look it over and export

1. check: each line names its fix. Send the fixes in one draft.
2. get_frames at the hook, the middle and the end, and at each text: nothing cut off, nothing over a face.
3. read_transcript: every sentence whole, no word cut.
4. get_notes: none still open.
5. export_video {preview: true} for a quick look, then export_video {loudness: -14} for YouTube, TikTok and Reels. get_job follows it.

## Draft ops

### `add`

Puts a new clip on a track: a file, a text, a shape or an icon. The track is made when there is none with that name. It must not overlap another clip there. A hook or title: the op template looks designed, plain text does not.

- Fields: track {name, type? video|audio|text|graphic|effect, index? (0 = on top)}; element {agent_id, name, start or when (the words said then), duration, trimStart?, and one of asset {path, type, name} | mediaId | text | icon {name: cat, money, …: a colour emoji} | graphic {definitionId} | effect, sourceAudio? (a video's own sound), params?, keyframes?, place? {on, point {x, y}, its?, width?} (on a spot of another clip) or {fill: true} (no bars): job put-on, animate?, effects?, speed?}. See topic element.
- More: [workspace](workspace.md)

```json
{"op":"add","track":{"name":"Hook","type":"text","index":0},"element":{"agent_id":"hook","name":"Hook","text":"Nobody saw it coming","start":0,"duration":2.5,"params":{"fontSize":9,"color":"#ffffff","transform.positionY":-300},"animate":{"in":"pop"}}}
```

### `set`

Changes a clip: place, length, settings, keyframes, speed, effects, masks or name. Only the fields you send change.

- Fields: match {agentId} or {id}: the clip, or {track: Captions}: every clip on that track; start?, duration?, trimStart?, name?, params? {content, fontSize, color, opacity, volume (dB), transform.positionX/Y (pixels from the centre), transform.scaleX/Y (below 0 mirrors), …}, keyframes? [{path, time, value, easing?}] (topic keyframes), speed?, effects?, masks?, rules?, attachTo?, place? {on: another clip, point {x, y}, its?, width?} or {fill: true} (job put-on), cut? "words" (never through a word), sourceAudio? (a video's own sound).
- More: [drafts](drafts.md)

```json
{"op":"set","match":{"agentId":"title"},"start":1.5,"duration":3,"params":{"content":"It was the baker","fontSize":8}}
```

### `delete`

Removes a clip. What comes after it stays where it is: use cut to close the gap.

- Fields: match {agentId} or {id}: the clip, or {track: Captions}: every clip on that track.
- More: [workspace](workspace.md)

```json
{"op":"delete","match":{"agentId":"photo"}}
```

### `replace`

Takes a clip out and puts another in its place, at its time unless the element says otherwise.

- Fields: match {agentId} or {id}: the clip; element as in add (what it leaves out of start, duration and agent_id comes from the old clip); track?.
- More: [drafts](drafts.md)

```json
{"op":"replace","match":{"agentId":"title"},"element":{"name":"Question","text":"Who took it?","params":{"fontSize":10}}}
```

### `replace-media`

Shows another file in a clip and keeps its place, length, trim, keyframes and effects.

- Fields: match {agentId} or {id}: the clip, or mediaId: every clip that shows that file; asset {path, type, name} or toMediaId (a file already in the project).
- More: [drafts](drafts.md)

```json
{"op":"replace-media","match":{"agentId":"photo"},"asset":{"path":"images/bakery.png","type":"image","name":"Bakery"}}
```

### `cut`

Takes a time range out of every track and moves what comes after up. Send several from the last to the first, so the times stay right.

- Fields: start, end: seconds of the timeline.
- More: [workspace](workspace.md)

```json
{"op":"cut","start":4.2,"end":5.1}
```

### `roll`

Moves the cut between two clips that touch: one gets longer, the other shorter. The timeline stays as long.

- Fields: match {agentId} or {id}: the clip; by (seconds, + is later) or toWord / afterWord (a word said there); edge? start (default) | end.
- More: [visuals](visuals.md)

```json
{"op":"roll","match":{"agentId":"talk-2"},"by":0.5}
```

### `slip`

Shows another part of the recording in the same place and length.

- Fields: match {agentId} or {id}: the clip; by: seconds (+ shows a later part) or toWord / afterWord.
- More: [visuals](visuals.md)

```json
{"op":"slip","match":{"agentId":"talk-2"},"by":0.5}
```

### `slide`

Moves a clip between its two neighbours, which fill in.

- Fields: match {agentId} or {id}: the clip; by: seconds (+ is later).
- More: [visuals](visuals.md)

```json
{"op":"slide","match":{"agentId":"talk-2"},"by":0.5}
```

### `freeze`

Holds one frame of a video clip; what comes after it moves later.

- Fields: match {agentId} or {id}: the clip; at: second of the timeline, inside the clip; duration? (default 2).
- More: [visuals](visuals.md)

```json
{"op":"freeze","match":{"agentId":"talk-1"},"at":4,"duration":1.5}
```

### `split-shots`

Splits a video clip where its picture changes shot.

- Fields: match {agentId} or {id}: the clip; sensitivity?, shortest? (seconds), skip? [numbers of cuts to leave out].
- More: [visuals](visuals.md)

```json
{"op":"split-shots","match":{"agentId":"talk-1"}}
```

### `captions`

Makes captions from the words that the timeline's clips have. A recording without words needs get_words first.

- Fields: count? (words in each, default 3), preset? (a text style from list_presets; default the person's, else Bold), style? (text params), highlight? {color}, match? (only these voices), track?, params? (place).
- More: [captions](captions.md)

```json
{"op":"captions","count":3,"highlight":{"color":"#ffd400"}}
```

### `words-per-caption`

Cuts the captions that are there into shorter or longer ones, at the times of their words.

- Fields: count: words in each; match? (only these captions), track?.
- More: [captions](captions.md)

```json
{"op":"words-per-caption","count":2}
```

### `words`

Stores the spoken words of a file you already know. To have them heard, use get_words instead.

- Fields: mediaId; words [{text, start, end}]: seconds of the file.
- More: [audio](audio.md)

```json
{"op":"words","mediaId":"media-vo-1","words":[{"text":"Hello","start":0.1,"end":0.5}]}
```

### `transition`

A transition into a clip from the one right before it on its track.

- Fields: match {agentId} or {id}: the clip: the clip after the cut; type; duration? (seconds), color? (flash, dip), easing?, replace? (change the one there), params?. Types: topic transitions.
- More: [visuals](visuals.md)

```json
{"op":"transition","match":{"agentId":"talk-2"},"type":"crossfade","duration":0.5}
```

### `animate`

How a clip comes in and goes out.

- Fields: match {agentId} or {id}: the clip, or {track: Captions}: every clip on that track; in?, out?: a name, or {type, duration}; "none" removes it. Names: topic animations.
- More: [visuals](visuals.md)

```json
{"op":"animate","match":{"agentId":"title"},"in":"pop","out":{"type":"fade","duration":0.4}}
```

### `rules`

Gives clips a movement that goes on by itself.

- Fields: match: a list of agentIds; rules {path: {kind: "sway" | "wiggle", amount, seconds?} | {kind: "loop" | "spring"} (on its keyframes)}. See drafts for one clip that follows another.
- More: [drafts](drafts.md)

```json
{"op":"rules","match":["title","photo"],"rules":{"transform.positionY":{"kind":"sway","amount":12,"seconds":3}}}
```

### `template`

Places a ready-made design (a name, a title, an end card), filled in. list_templates names the designs and their fields.

- Fields: template: its id; start, or when: the words said then; fields {id: value}; agent_id?, duration?, track?.
- More: [compounds](compounds.md)

```json
{"op":"template","template":"margin-name","agent_id":"guest","start":2,"duration":4,"fields":{"title":"Sari Wulandari","subtitle":"Marine biologist"}}
```

### `split-layout`

The game on top and the facecam below, from one video clip, in a vertical project.

- Fields: match {agentId} or {id}: the clip; seen {x, y, width, height}: where the facecam is in the picture get_frames shows of the timeline now, in fractions from its top left (or facecam, the same in the video's own whole picture); at?: the second of that picture; split? (share of the height for the game), gameX?.
- More: [visuals](visuals.md)

```json
{"op":"split-layout","match":{"agentId":"talk-1"},"seen":{"x":0.72,"y":0.53,"width":0.26,"height":0.11},"at":1}
```

### `face-follow`

Keeps a face in the middle of the frame as the video plays, for a wide video in a vertical project. Pieces cut off the clip (talk-1~after, …) follow with it.

- Fields: match {agentId} or {id}: the clip; seen {x, y}: the nose in the picture get_frames shows of the timeline now, in fractions from its top left (or point, the same in the video's own whole picture); at?: the second of that picture.
- More: [visuals](visuals.md)

```json
{"op":"face-follow","match":{"agentId":"talk-1"},"seen":{"x":0.5,"y":0.4},"at":1}
```

### `follow-point`

A text, picture or shape stays on a point of a video: a face, a hand, a thing.

- Fields: match {agentId} or {id}: the clip that follows; video {agentId}; point {x, y}: fractions of the video's picture; at?, offset? {x, y} (pixels), size?, turn?.
- More: [visuals](visuals.md)

```json
{"op":"follow-point","match":{"agentId":"title"},"video":{"agentId":"talk-1"},"point":{"x":0.5,"y":0.4},"at":1,"offset":{"x":0,"y":-200}}
```

### `group`

Puts clips into one compound clip, which moves and is cut as one.

- Fields: match: a list of {agentId}; agent_id?, name?, space? "3d" (one 3D scene with a camera).
- More: [compounds](compounds.md)

```json
{"op":"group","agent_id":"card","name":"Card","match":[{"agentId":"title"},{"agentId":"photo"}]}
```

### `ungroup`

Takes a compound clip apart again.

- Fields: match {agentId} or {id}: the clip.
- More: [compounds](compounds.md)

```json
{"op":"ungroup","match":{"agentId":"badge"}}
```

### `compound`

A new compound clip with its own clips inside, their times counted from its start.

- Fields: name, start; agent_id?, duration?, elements: a list like an add's element, each with track {name, type}; params?, space? "3d".
- More: [compounds](compounds.md)

```json
{"op":"compound","agent_id":"stat","name":"Stat","start":5,"elements":[{"agent_id":"stat-number","name":"Number","text":"72%","start":0,"duration":3,"track":{"name":"Number","type":"text"},"params":{"fontSize":20}}]}
```

### `multicam`

Recordings of one moment become one clip with an angle per camera, lined up by their sound.

- Fields: match: a list of {agentId}, or media: a list of media ids with start?; agent_id?, name?, sound? (which of them are heard: agentIds, or media ids with media), names? (of the angles).
- More: [compounds](compounds.md)

```json
{"op":"multicam","agent_id":"cams","match":[{"agentId":"talk-1"},{"agentId":"cam-b"}],"sound":["talk-1"]}
```

### `angles`

Which camera of a multicam clip shows from when on.

- Fields: match {agentId} or {id}: the clip; cuts [[second of the timeline, angle from 1], …]; to?, fill?.
- More: [compounds](compounds.md)

```json
{"op":"angles","match":{"agentId":"cams"},"cuts":[[0,1],[2,2],[4,1]]}
```

### `line-up`

Moves recordings of one moment to where their sound matches.

- Fields: match: a list of {agentId}; move? false only says where they belong.
- More: [audio](audio.md)

```json
{"op":"line-up","match":[{"agentId":"talk-1"},{"agentId":"vo-1"}]}
```

### `replace-voice`

The voice read again: clips, captions and notes go to the same words of the new recording.

- Fields: match: the old voice clips; to: the new voice clips on the timeline, or media: files; trim? (leave out what is not in the script), keep?.
- More: [audio](audio.md)

```json
{"op":"replace-voice","match":["vo-1"],"to":["vo-2"]}
```

### `audio-track`

Which sound track of a file is heard (a recorder can keep the microphone apart). Its stored words go.

- Fields: mediaId; track: from 0.
- More: [audio](audio.md)

```json
{"op":"audio-track","mediaId":"media-talk","track":1}
```

### `track-sound`

Sound effects for a whole track: every clip on it goes through them together, after its own.

- Fields: track: its name or id; params: a clip's effect settings (compOn, compThreshold, eqLowDb, revOn, audioEffect, …), only what changes; clear? true (take off what it has first).
- More: [audio](audio.md)

```json
{"op":"track-sound","track":"Voice","params":{"compOn":true,"compThreshold":-20,"compRatio":3}}
```

### `typing-sound`

The clicks of a typed text (typewriter), one per letter, as a sound clip under it. Again after the text changed: the sound at the same moment is replaced.

- Fields: match: the text (it may be added earlier in the draft); volume? dB; track? {name}, agent_id?.
- More: [audio](audio.md)

```json
{"op":"typing-sound","match":{"agentId":"title"},"volume":-4}
```

### `evidence`

A screenshot that zooms to one box after another, with a marker stroke over each.

- Fields: image: a file, or mediaId; start, duration; boxes [{x, y, w, h: shares of the picture from its top left, at: second into the clip, hold?}]; agent_id?, track?, style?.
- More: [notes](notes.md)

```json
{"op":"evidence","agent_id":"proof","mediaId":"media-photo","start":5,"duration":4,"boxes":[{"x":0.1,"y":0.2,"w":0.5,"h":0.08,"at":0.8}]}
```

### `cover`

A cover picture as a new scene: one frame, the person cut out, big text.

- Fields: at: second of the frame; lines? (one or two), frame? "same" | "16:9", subject? false, name?.
- More: [visuals](visuals.md)

```json
{"op":"cover","at":3,"lines":["HE SAID NO"],"name":"Thumbnail"}
```

### `motion`

A ready-made motion of a 3D character's body.

- Fields: match {agentId} or {id}: the clip; motion: wave | nod | shake | walk | jump | talk | idle | point | shrug | cheer; start? (into the clip), duration?, intensity?, speed?, side?, to? {x?, z?} (for walk: where to), voice? (for talk: the clip whose words it speaks), parts? (the rig's own names). An added element takes the same in motions: [{motion, …}].
- More: [models](models.md)

```json
{"op":"motion","match":{"agentId":"hero"},"motion":"wave","start":0.5}
```

### `mix`

Another cut of the project as a new scene, copied from one, with its own frame.

- Fields: name; from? (a sceneId, default the open one), shape? tall|wide|square, or width? and height?; empty?.
- More: [compounds](compounds.md)

```json
{"op":"mix","name":"Short","width":1080,"height":1920}
```

### `note`

Leaves the person a note at a time. With review: true they Keep or Reject the clips it names.

- Fields: text, start; end?, match? (a list of {agentId}), review?.
- More: [notes](notes.md)

```json
{"op":"note","text":"Is this pause meant?","start":7.5,"end":8}
```

### `reply-note`

Answers a note, for example with what you changed.

- Fields: id: the note's, from get_notes; text.
- More: [notes](notes.md)

```json
{"op":"reply-note","id":"note-1","text":"Made the title smaller."}
```

### `resolve-note`

Marks a note as done.

- Fields: id: the note's, from get_notes.
- More: [notes](notes.md)

```json
{"op":"resolve-note","id":"note-1"}
```

### `delete-note`

Removes a note.

- Fields: id: the note's, from get_notes. Only one you wrote, that nobody answered.
- More: [notes](notes.md)

```json
{"op":"delete-note","id":"note-2"}
```

### `restore-version`

Puts the whole project back to an earlier version. It must be the only op of its draft.

- Fields: id: from list_versions.
- More: [drafts](drafts.md)

```json
{"op":"restore-version","id":"2026-01-31T10-00-00-000Z-draft"}
```
