// Short recipes for the usual jobs, with the MCP tools and draft ops they take. The MCP tool `guide` reads them out.

export type Job = { what: string; steps: string[] };

export const JOBS = {
	animation: {
		what: "a Minecraft-style 3D animation or animated short, from skins or described characters",
		steps: [
			"One make_animation makes it all: project, characters, places, light, camera, captions. Place no models or cameras yourself.",
			"find_media {type: model} first: what acts is a skin, the rest things. {type: building}: a place.",
			"With a voice, give its path. No words yet? Call make_animation with the voice, the characters and one scene: its answer lists the words heard. Then give lines: who says what. Key missing? Pass its message on, wait. Never guess seconds.",
			"Cut before you animate: pauses go by themselves, but put repeats, half sentences and asides in voice.leaveOut. Aim for 20–40 s with one point and the punchline last.",
			"One gesture on its word, none to fill time. Between two: offer, take, tap, look. side, strength, speed vary it; moves: your own. The mood changes? feel, with a face. A new scene when they retell another place or time. Leave shots out, or give each what the viewer must get: a feeling, a place, a thing (guide shots).",
			`Example: ${JSON.stringify({
				name: "Homework", voice: { path: "talk.mp3" }, characters: [{ name: "Ann", skin: "ann.png" }, { name: "Dad", look: { hair: "black", beard: true, shirt: "green" } }],
				lines: [{ who: "Dad", says: "where is your homework" }, { who: "Ann", says: "the dog ate it" }, { who: "Dad", says: "we have no dog" }],
				scenes: [
					{ place: "room", cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right", holds: "Paper" }], actions: [{ who: "Dad", do: "offer", at: "Ann", when: "homework" }, { who: "Ann", do: "shrug", face: "smug", when: "the dog" }] },
					{ from: "we have", place: "yard", light: "tense", cast: [{ who: "Dad", at: "right" }, { who: "Ann", at: "left" }], actions: [{ who: "Dad", do: "angry", when: "we have" }, { who: "Ann", do: "shocked", when: "no dog" }], shots: [{ shot: "face", on: "Dad" }, { shot: "two", when: "no dog", move: "jolt" }] },
				],
			})}`,
			"Put right what check names. get_frames at its times: faces seen. To change it, send all again with projectId and same name: hand edits stay.",
			"export_video.",
		],
	},
	act: {
		what: "make characters act that stand in a 3D scene of the timeline already",
		steps: [
			"One call of act. Its camera, lights and room stay as they are; you give no angles and no keyframes.",
			"Who: the names of their clips in the scene. Words not known yet? get_words on the voice first.",
			"What: one gesture on its word, none to fill time; between two people offer, take, tap, look. walk goes to a person, a thing there, left, right, front or back.",
			`Example: ${JSON.stringify({ projectId: "…", lines: [{ who: "Ann", says: "can you help me" }, { who: "Dad", says: "give it here" }], characters: [{ name: "Ann", holds: "Phone" }], actions: [{ who: "Ann", do: "offer", at: "Dad", when: "help me" }, { who: "Dad", do: "take", at: "Ann", when: "give it" }, { who: "Dad", do: "type", when: 4.5 }, { who: "Ann", do: "lean-in", at: "Dad", when: 5 }] })}`,
			"Put right what check names, then get_frames at its times. To change it, send all of it again: they act anew.",
		],
	},
	"edit-talk": {
		what: "cut dead air and bad takes out of somebody talking",
		steps: [
			"read_transcript. No words? get_words on the recording, then read it again.",
			"plan_silence_cuts, and put its ops in submit_draft as they are.",
			"Said twice or said wrong: cut {start, end} of the worse one, from the last to the first. Keep whole words.",
			"Check: read_transcript again, and get_frames at the new cuts.",
		],
	},
	"short-from-stream": {
		what: "one short vertical video out of a long recording",
		steps: [
			"get_words on the recording, then read_transcript. Look for one moment with a setup and a payoff; with sounds: true it shows where they laugh or shout. Not sure? propose_candidates with media, and the person picks.",
			"submit_draft {op: mix, name: Short, width: 1080, height: 1920, empty: true}. Its answer has the sceneId: pass it to every next call. A new, empty project with shape tall needs no Mix: skip this.",
			"add the moment: element {mediaId, start: 0, duration, trimStart: where it begins in the recording, sourceAudio: true, cut: words}.",
			"Fill the tall frame: split-layout (game above, facecam below) or face-follow (one person). get_frames shows where the face is.",
			"Job edit-talk for its pauses, then captions.",
			"Job punch-up, so it is not flat.",
			"The hook, what makes them stay, in a few words: {op: template, template: slab-hook, start: 0, duration: 3, fields: {title}}.",
			"get_frames, then export_video.",
		],
	},
	"punch-up": {
		what: "make a flat edit lively: zooms, pictures and sounds on the words that matter",
		steps: [
			"Cuts and captions first. read_transcript and pick 3 to 6 moments: the turn, a thing that is named, the punchline. One help each; between them the picture rests.",
			"Every op takes when: the words said there, not start.",
			"A strong word: track {name: Zoom, type: effect}, element {name, when, effect: zoom, effectParams: {amount: 125, centerX, centerY: the face, in % of the frame}}. 150 only for the punchline. Rising tension: ease as long as duration.",
			"A thing that is named: show it beside the face: track {name: Pictures}, element {name, when, duration: 1.5, icon {name: cat}, params {transform.positionX/Y}, animate {in: pop}} (emoji) or a photo (find_media).",
			"A hit: track {name: SFX, type: audio}, asset {sfx: vine boom, type: audio, name: Boom}, params {volume: -8}. Two or three; check names any unheard.",
			"Right before the punchline nothing moves.",
			"get_frames in the middle of each: the face is seen, no words covered.",
		],
	},
	captions: {
		what: "captions from what is said",
		steps: [
			"read_transcript. No words? get_words on each recording that speaks.",
			"Do the cuts first: captions follow their clips, but new words are easier.",
			"{op: captions, count: 3}; with a colour for the word that is said: highlight {color}.",
			"Another place, for all: {op: set, match: {track: Captions}, params: {transform.positionY: 400}} (pixels below the centre). A word heard wrong: set the caption's params.content, or set_glossary for every next time.",
			"get_frames at two captions: inside the frame, not over a face.",
		],
	},
	title: {
		what: "a title, or somebody's name",
		steps: [
			"A ready design: list_templates, then {op: template, template, start, fields}.",
			"Your own: add with text on a text track, and animate {in: pop}. fontSize 5 is a caption, 10 a title; transform.positionX and positionY are pixels from the centre.",
			"Leave it at least 2 seconds on screen, longer for a long line. get_frames in the middle of it.",
		],
	},
	"put-on": {
		what: "a cut-out head, a hat or a label on a spot of a photo",
		steps: [
			"look_at_media {files: [photo, head], grid: true}: read both eyes off each, in fractions.",
			`submit_draft: ${JSON.stringify([
				{ op: "add", track: { name: "Main" }, element: { agent_id: "photo", name: "Photo", asset: { path: "photo.jpg" }, start: 0, duration: 6, place: { fill: true, point: [0.68, 0.38] } } },
				{ op: "add", track: { name: "Head" }, element: { agent_id: "head", name: "Head", asset: { path: "head.png" }, start: 2, duration: 4, place: { on: "photo", point: [[0.65, 0.35], [0.72, 0.35]], its: [[0.42, 0.5], [0.62, 0.5]] }, animate: { in: "pop" } } },
				{ op: "add", track: { name: "Zoom" }, element: { name: "Zoom", effect: "zoom", effectParams: { amount: 120, centerY: 38, ease: 6 }, start: 0, duration: 6 } },
			])}`,
			"fill: no bars. One spot only (a hat)? One point, one its, width: 0.3 of the photo.",
			"Zoom grows both, towards placed x, y times 100. Words: a text track, place {point: [0.5, 0.17]}, not on the head; higher is under the phone's buttons.",
			"Inside a video: op follow-point.",
		],
	},
	music: {
		what: "music under a voice",
		steps: [
			"find_media {type: audio}; with a music catalog set up, asset {music: calm piano} also works.",
			"analyze_music for the beats, when cuts should land on them.",
			"add on a track {name: Music, type: audio}: params {volume: -20, fadeIn: 1, fadeOut: 2} (dB, seconds), duration as long as the video.",
			"Louder where nobody speaks: volume keyframes on it, times from read_transcript: [{path: volume, time, value}], counted from the clip's start.",
		],
	},
	narrated: {
		what: "a narrated video from a script: a story, a recap, an explainer",
		steps: [
			"One call of make_story makes it all: times, captions, loudness, music. Place no clips yourself.",
			"find_media for what the person did not name. get_words {file} tells what is said in the voice or a clip, and when: say is what the voice says, word for word.",
			`parts, in order: {say, show}, or a real clip with its own sound. Example: ${JSON.stringify({ name: "The heist", voice: "vo.wav", music: "calm.mp3", parts: [
				{ say: "They planned it for weeks. But one of them talked.", show: ["map.png", { file: "phone.mp4", when: "But one" }] },
				{ clip: "meeting.mp4", from: 52.3, to: 55, crop: { bottom: 20 }, said: [{ who: "Ann", says: "we go tonight" }] }, { say: "Nobody came.", show: { need: "an empty street" } }] })}`,
			"No voice yet? Leave it out: the lines are read aloud or their times are a guess.",
			"get_frames at its times. To change it, send all again with projectId and the same name. Then job check-export.",
		],
	},
	notes: {
		what: "do what the person's notes ask",
		steps: [
			"get_notes: what each one says, where it is and which clip it is about. get_frames {noteId} shows it.",
			"get_selection when they say this one.",
			"submit_draft with the change, with basedOn from get_status, and reply-note with one line on what you did. resolve-note only when it is surely done.",
			"Want them to choose? note with review: true on the clips you changed: they Keep or Reject.",
		],
	},
	"check-export": {
		what: "look it over and export",
		steps: [
			"check: each line names its fix. Send the fixes in one draft.",
			"get_frames at the hook, the middle and the end, and at each text: nothing cut off, nothing over a face.",
			"read_transcript: every sentence whole, no word cut.",
			"get_notes: none still open.",
			"export_video {preview: true} for a quick look, then export_video {loudness: -14} for YouTube, TikTok and Reels. get_job follows it.",
		],
	},
} satisfies Record<string, Job>;

export type JobName = keyof typeof JOBS;
