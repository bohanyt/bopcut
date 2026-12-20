// Short recipes for the usual jobs, with the MCP tools and draft ops they take. The MCP tool `guide` reads them out.

export type Job = { what: string; steps: string[] };

export const JOBS = {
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
			"get_words on the recording, then read_transcript. Look for one moment with a setup and a payoff. Not sure? propose_candidates with media, and the person picks.",
			"submit_draft {op: mix, name: Short, width: 1080, height: 1920, empty: true}. Its answer has the sceneId: pass it to every next call.",
			"add the moment: element {mediaId, start: 0, duration, trimStart: where it begins in the recording, sourceAudio: true, cut: words}.",
			"Fill the tall frame: split-layout (game above, facecam below) or face-follow (one person). get_frames shows where the face is.",
			"Job edit-talk for its pauses, then captions. A hook text in the first 2 seconds: add.",
			"get_frames, then export_video.",
		],
	},
	captions: {
		what: "captions from what is said",
		steps: [
			"read_transcript. No words? get_words on each recording that speaks.",
			"Do the cuts first: captions follow their clips, but new words are easier.",
			"{op: captions, count: 3}; with a colour for the word that is said: highlight {color}.",
			"Another place: params {transform.positionY: 500} (pixels below the centre). A word heard wrong: set the caption's params.content, or set_glossary for every next time.",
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
		what: "a video from a script, with a voice and pictures",
		steps: [
			"get_brief and get_script: what the person wants, the lines and their codes.",
			"The voice: a recording in the project, or make_voice for each line when it is set up.",
			"submit_draft: add each voice clip on a track {name: Voice, type: audio}, one after the other.",
			"A picture or video for each line on Main: find_media, or propose_candidates so the person picks. Each as long as its line.",
			"captions, then job music, then job check-export.",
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
