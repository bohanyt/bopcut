// One short card per draft op: what it does, its fields and an example. The MCP tool `guide` reads them out,
// an unknown op is answered from them, and docs/agent/ops.md is written from them (a test keeps it so).
// Every example runs in ops.test.ts.
import type { DraftOp } from "../draft";

export type OpName = DraftOp["op"];
export type OpCard = {
	/** What it does, in one or two sentences. */
	does: string;
	/** Its fields, `?` for one that may be left out. Times are seconds. */
	fields: string;
	example: DraftOp;
	/** The docs page that has the rest. */
	page: "drafts" | "workspace" | "captions" | "compounds" | "visuals" | "notes" | "audio" | "models";
};

const MATCH = "match {agentId} or {id}: the clip";
const MATCH_ANY = `${MATCH}, or {track: Captions}: every clip on that track`;

export const OP_CARDS: Record<OpName, OpCard> = {
	add: {
		does: "Puts a new clip on a track: a file, a text, a shape or an icon. The track is made when there is none with that name. It must not overlap another clip there. A hook or title: the op template looks designed, plain text does not.",
		fields: "track {name, type? video|audio|text|graphic|effect, index? (0 = on top)}; element {agent_id, name, start or when (the words said then), duration, trimStart?, and one of asset {path, type, name} | mediaId | text | icon {name: cat, money, …: a colour emoji} | graphic {definitionId} | effect, sourceAudio? (a video's own sound), params?, keyframes?, place? {on, point {x, y}, its?, width?} (on a spot of another clip) or {fill: true} (no bars): job put-on, animate?, effects?, speed?}. See topic element.",
		example: { op: "add", track: { name: "Hook", type: "text", index: 0 }, element: { agent_id: "hook", name: "Hook", text: "Nobody saw it coming", start: 0, duration: 2.5, params: { fontSize: 9, color: "#ffffff", "transform.positionY": -300 }, animate: { in: "pop" } } },
		page: "workspace",
	},
	set: {
		does: "Changes a clip: place, length, settings, keyframes, speed, effects, masks or name. Only the fields you send change.",
		fields: `${MATCH_ANY}; start?, duration?, trimStart?, name?, params? {content, fontSize, color, opacity, volume (dB), transform.positionX/Y (pixels from the centre), transform.scaleX/Y (below 0 mirrors), …}, keyframes? [{path, time, value, easing?}] (topic keyframes), speed?, effects?, masks?, rules?, attachTo?, place? {on: another clip, point {x, y}, its?, width?} or {fill: true} (job put-on), cut? "words" (never through a word), sourceAudio? (a video's own sound).`,
		example: { op: "set", match: { agentId: "title" }, start: 1.5, duration: 3, params: { content: "It was the baker", fontSize: 8 } },
		page: "drafts",
	},
	delete: {
		does: "Removes a clip. What comes after it stays where it is: use cut to close the gap.",
		fields: `${MATCH_ANY}.`,
		example: { op: "delete", match: { agentId: "photo" } },
		page: "workspace",
	},
	replace: {
		does: "Takes a clip out and puts another in its place, at its time unless the element says otherwise.",
		fields: `${MATCH}; element as in add (what it leaves out of start, duration and agent_id comes from the old clip); track?.`,
		example: { op: "replace", match: { agentId: "title" }, element: { name: "Question", text: "Who took it?", params: { fontSize: 10 } } },
		page: "drafts",
	},
	"replace-media": {
		does: "Shows another file in a clip and keeps its place, length, trim, keyframes and effects.",
		fields: `${MATCH}, or mediaId: every clip that shows that file; asset {path, type, name} or toMediaId (a file already in the project).`,
		example: { op: "replace-media", match: { agentId: "photo" }, asset: { path: "images/bakery.png", type: "image", name: "Bakery" } },
		page: "drafts",
	},
	cut: {
		does: "Takes a time range out of every track and moves what comes after up. Send several from the last to the first, so the times stay right.",
		fields: "start, end: seconds of the timeline.",
		example: { op: "cut", start: 4.2, end: 5.1 },
		page: "workspace",
	},
	roll: {
		does: "Moves the cut between two clips that touch: one gets longer, the other shorter. The timeline stays as long.",
		fields: `${MATCH}; by (seconds, + is later) or toWord / afterWord (a word said there); edge? start (default) | end.`,
		example: { op: "roll", match: { agentId: "talk-2" }, by: 0.5 },
		page: "visuals",
	},
	slip: {
		does: "Shows another part of the recording in the same place and length.",
		fields: `${MATCH}; by: seconds (+ shows a later part) or toWord / afterWord.`,
		example: { op: "slip", match: { agentId: "talk-2" }, by: 0.5 },
		page: "visuals",
	},
	slide: {
		does: "Moves a clip between its two neighbours, which fill in.",
		fields: `${MATCH}; by: seconds (+ is later).`,
		example: { op: "slide", match: { agentId: "talk-2" }, by: 0.5 },
		page: "visuals",
	},
	freeze: {
		does: "Holds one frame of a video clip; what comes after it moves later.",
		fields: `${MATCH}; at: second of the timeline, inside the clip; duration? (default 2).`,
		example: { op: "freeze", match: { agentId: "talk-1" }, at: 4, duration: 1.5 },
		page: "visuals",
	},
	"split-shots": {
		does: "Splits a video clip where its picture changes shot.",
		fields: `${MATCH}; sensitivity?, shortest? (seconds), skip? [numbers of cuts to leave out].`,
		example: { op: "split-shots", match: { agentId: "talk-1" } },
		page: "visuals",
	},
	captions: {
		does: "Makes captions from the words that the timeline's clips have. A recording without words needs get_words first.",
		fields: "count? (words in each, default 3), preset? (a text style from list_presets; default the person's, else Bold), style? (text params), highlight? {color}, match? (only these voices), track?, params? (place).",
		example: { op: "captions", count: 3, highlight: { color: "#ffd400" } },
		page: "captions",
	},
	"words-per-caption": {
		does: "Cuts the captions that are there into shorter or longer ones, at the times of their words.",
		fields: "count: words in each; match? (only these captions), track?.",
		example: { op: "words-per-caption", count: 2 },
		page: "captions",
	},
	words: {
		does: "Stores the spoken words of a file you already know. To have them heard, use get_words instead.",
		fields: "mediaId; words [{text, start, end}]: seconds of the file.",
		example: { op: "words", mediaId: "media-vo-1", words: [{ text: "Hello", start: 0.1, end: 0.5 }] },
		page: "audio",
	},
	transition: {
		does: "A transition into a clip from the one right before it on its track.",
		fields: `${MATCH}: the clip after the cut; type; duration? (seconds), color? (flash, dip), easing?, replace? (change the one there), params?. Types: topic transitions.`,
		example: { op: "transition", match: { agentId: "talk-2" }, type: "crossfade", duration: 0.5 },
		page: "visuals",
	},
	animate: {
		does: "How a clip comes in and goes out.",
		fields: `${MATCH_ANY}; in?, out?: a name, or {type, duration}; "none" removes it. Names: topic animations.`,
		example: { op: "animate", match: { agentId: "title" }, in: "pop", out: { type: "fade", duration: 0.4 } },
		page: "visuals",
	},
	rules: {
		does: "Gives clips a movement that goes on by itself.",
		fields: 'match: a list of agentIds; rules {path: {kind: "sway" | "wiggle", amount, seconds?} | {kind: "loop" | "spring"} (on its keyframes)}. See drafts for one clip that follows another.',
		example: { op: "rules", match: ["title", "photo"], rules: { "transform.positionY": { kind: "sway", amount: 12, seconds: 3 } } },
		page: "drafts",
	},
	template: {
		does: "Places a ready-made design (a name, a title, an end card), filled in. list_templates names the designs and their fields.",
		fields: "template: its id; start, or when: the words said then; fields {id: value}; agent_id?, duration?, track?.",
		example: { op: "template", template: "margin-name", agent_id: "guest", start: 2, duration: 4, fields: { title: "Sari Wulandari", subtitle: "Marine biologist" } },
		page: "compounds",
	},
	"split-layout": {
		does: "The game on top and the facecam below, from one video clip, in a vertical project.",
		fields: `${MATCH}; seen {x, y, width, height}: where the facecam is in the picture get_frames shows of the timeline now, in fractions from its top left (or facecam, the same in the video's own whole picture); at?: the second of that picture; split? (share of the height for the game), gameX?.`,
		example: { op: "split-layout", match: { agentId: "talk-1" }, seen: { x: 0.72, y: 0.53, width: 0.26, height: 0.11 }, at: 1 },
		page: "visuals",
	},
	"face-follow": {
		does: "Keeps a face in the middle of the frame as the video plays, for a wide video in a vertical project. Pieces cut off the clip (talk-1~after, …) follow with it.",
		fields: `${MATCH}; seen {x, y}: the nose in the picture get_frames shows of the timeline now, in fractions from its top left (or point, the same in the video's own whole picture); at?: the second of that picture.`,
		example: { op: "face-follow", match: { agentId: "talk-1" }, seen: { x: 0.5, y: 0.4 }, at: 1 },
		page: "visuals",
	},
	"follow-point": {
		does: "A text, picture or shape stays on a point of a video: a face, a hand, a thing.",
		fields: `${MATCH} that follows; video {agentId}; point {x, y}: fractions of the video's picture; at?, offset? {x, y} (pixels), size?, turn?.`,
		example: { op: "follow-point", match: { agentId: "title" }, video: { agentId: "talk-1" }, point: { x: 0.5, y: 0.4 }, at: 1, offset: { x: 0, y: -200 } },
		page: "visuals",
	},
	group: {
		does: "Puts clips into one compound clip, which moves and is cut as one.",
		fields: 'match: a list of {agentId}; agent_id?, name?, space? "3d" (one 3D scene with a camera).',
		example: { op: "group", agent_id: "card", name: "Card", match: [{ agentId: "title" }, { agentId: "photo" }] },
		page: "compounds",
	},
	ungroup: {
		does: "Takes a compound clip apart again.",
		fields: `${MATCH}.`,
		example: { op: "ungroup", match: { agentId: "badge" } },
		page: "compounds",
	},
	compound: {
		does: "A new compound clip with its own clips inside, their times counted from its start.",
		fields: 'name, start; agent_id?, duration?, elements: a list like an add\'s element, each with track {name, type}; params?, space? "3d".',
		example: { op: "compound", agent_id: "stat", name: "Stat", start: 5, elements: [{ agent_id: "stat-number", name: "Number", text: "72%", start: 0, duration: 3, track: { name: "Number", type: "text" }, params: { fontSize: 20 } }] },
		page: "compounds",
	},
	multicam: {
		does: "Recordings of one moment become one clip with an angle per camera, lined up by their sound.",
		fields: "match: a list of {agentId}, or media: a list of media ids with start?; agent_id?, name?, sound? (which of them are heard: agentIds, or media ids with media), names? (of the angles).",
		example: { op: "multicam", agent_id: "cams", match: [{ agentId: "talk-1" }, { agentId: "cam-b" }], sound: ["talk-1"] },
		page: "compounds",
	},
	angles: {
		does: "Which camera of a multicam clip shows from when on.",
		fields: `${MATCH}; cuts [[second of the timeline, angle from 1], …]; to?, fill?.`,
		example: { op: "angles", match: { agentId: "cams" }, cuts: [[0, 1], [2, 2], [4, 1]] },
		page: "compounds",
	},
	"line-up": {
		does: "Moves recordings of one moment to where their sound matches.",
		fields: "match: a list of {agentId}; move? false only says where they belong.",
		example: { op: "line-up", match: [{ agentId: "talk-1" }, { agentId: "vo-1" }] },
		page: "audio",
	},
	"replace-voice": {
		does: "The voice read again: clips, captions and notes go to the same words of the new recording.",
		fields: "match: the old voice clips; to: the new voice clips on the timeline, or media: files; trim? (leave out what is not in the script), keep?.",
		example: { op: "replace-voice", match: ["vo-1"], to: ["vo-2"] },
		page: "audio",
	},
	"audio-track": {
		does: "Which sound track of a file is heard (a recorder can keep the microphone apart). Its stored words go.",
		fields: "mediaId; track: from 0.",
		example: { op: "audio-track", mediaId: "media-talk", track: 1 },
		page: "audio",
	},
	"track-sound": {
		does: "Sound effects for a whole track: every clip on it goes through them together, after its own.",
		fields: "track: its name or id; params: a clip's effect settings (compOn, compThreshold, eqLowDb, revOn, audioEffect, …), only what changes; clear? true (take off what it has first).",
		example: { op: "track-sound", track: "Voice", params: { compOn: true, compThreshold: -20, compRatio: 3 } },
		page: "audio",
	},
	"typing-sound": {
		does: "The clicks of a typed text (typewriter), one per letter, as a sound clip under it. Again after the text changed: the sound at the same moment is replaced.",
		fields: "match: the text (it may be added earlier in the draft); volume? dB; track? {name}, agent_id?.",
		example: { op: "typing-sound", match: { agentId: "title" }, volume: -4 },
		page: "audio",
	},
	evidence: {
		does: "A screenshot that zooms to one box after another, with a marker stroke over each.",
		fields: "image: a file, or mediaId; start, duration; boxes [{x, y, w, h: shares of the picture from its top left, at: second into the clip, hold?}]; agent_id?, track?, style?.",
		example: { op: "evidence", agent_id: "proof", mediaId: "media-photo", start: 5, duration: 4, boxes: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.08, at: 0.8 }] },
		page: "notes",
	},
	cover: {
		does: "A cover picture as a new scene: one frame, the person cut out, big text.",
		fields: 'at: second of the frame; lines? (one or two), frame? "same" | "16:9", subject? false, name?.',
		example: { op: "cover", at: 3, lines: ["HE SAID NO"], name: "Thumbnail" },
		page: "visuals",
	},
	motion: {
		does: "A ready-made motion of a 3D character's body.",
		fields: `${MATCH}; motion: wave | nod | shake | walk | jump | talk | idle | point | shrug | cheer; start? (into the clip), duration?, intensity?, speed?, side?, to? {x?, z?} (for walk: where to), voice? (for talk: the clip whose words it speaks), parts? (the rig's own names). An added element takes the same in motions: [{motion, …}].`,
		example: { op: "motion", match: { agentId: "hero" }, motion: "wave", start: 0.5 },
		page: "models",
	},
	mix: {
		does: "Another cut of the project as a new scene, copied from one, with its own frame.",
		fields: "name; from? (a sceneId, default the open one), shape? tall|wide|square, or width? and height?; empty?.",
		example: { op: "mix", name: "Short", width: 1080, height: 1920 },
		page: "compounds",
	},
	note: {
		does: "Leaves the person a note at a time. With review: true they Keep or Reject the clips it names.",
		fields: "text, start; end?, match? (a list of {agentId}), review?.",
		example: { op: "note", text: "Is this pause meant?", start: 7.5, end: 8 },
		page: "notes",
	},
	"reply-note": {
		does: "Answers a note, for example with what you changed.",
		fields: "id: the note's, from get_notes; text.",
		example: { op: "reply-note", id: "note-1", text: "Made the title smaller." },
		page: "notes",
	},
	"resolve-note": {
		does: "Marks a note as done.",
		fields: "id: the note's, from get_notes.",
		example: { op: "resolve-note", id: "note-1" },
		page: "notes",
	},
	"delete-note": {
		does: "Removes a note.",
		fields: "id: the note's, from get_notes. Only one you wrote, that nobody answered.",
		example: { op: "delete-note", id: "note-2" },
		page: "notes",
	},
	"restore-version": {
		does: "Puts the whole project back to an earlier version. It must be the only op of its draft.",
		fields: "id: from list_versions.",
		example: { op: "restore-version", id: "2026-01-31T10-00-00-000Z-draft" },
		page: "drafts",
	},
};

export const OP_NAMES = Object.keys(OP_CARDS) as OpName[];

/** Words for an op that does not exist, and what does that here. */
const INSTEAD: Record<string, string> = {
	trim: "set with duration and trimStart", move: "set with start", update: "set", edit: "set", modify: "set", change: "set", remove: "delete",
	split: "cut takes a range out; to keep both parts, set the clip's duration and add the rest with the same mediaId and a later trimStart",
	text: "add with element.text", title: "template, or add with element.text", subtitle: "captions", subtitles: "captions", caption: "captions",
	speed: "set with speed", volume: "set with params.volume (dB)", mute: "set with params.volume", fade: "set with params.fadeIn and params.fadeOut, or animate", effect: "set with effects",
	filter: "set with effects", crop: "set with masks, or split-layout", keyframe: "set with keyframes", insert: "add", create: "add", import: "add with element.asset", zoom: "add on a track {name: Zoom, type: effect} with element {effect: zoom, effectParams: {amount: 130, centerY: 40}, when: the words}, or set with keyframes of scale",
};

function distance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		row = next;
	}
	return row[b.length];
}

/** The nearest of `names` to what was asked, when it is near enough to be a slip of the pen. */
export function nearest(asked: string, names: readonly string[]): string | undefined {
	const [best] = names.map((name) => ({ name, off: distance(asked, name) })).sort((a, b) => a.off - b.off);
	return best && best.off <= Math.max(1, Math.floor(asked.length / 3)) ? best.name : undefined;
}

/** The error for an op that does not exist: what to send instead, and every op there is. */
export function unknownOp(op: unknown): string {
	const asked = typeof op === "string" ? op : String(op);
	const key = asked.toLowerCase().replace(/[_ ]/g, "-");
	const near = OP_NAMES.includes(key as OpName) ? key : Object.hasOwn(INSTEAD, key) ? INSTEAD[key] : nearest(key, OP_NAMES);
	return `unknown op: ${asked}.${near ? ` Use ${near}.` : ""} The ops are ${OP_NAMES.join(", ")}.`;
}
