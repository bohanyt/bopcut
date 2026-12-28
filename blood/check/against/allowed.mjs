// Where the two editors differ. Each entry names the script and the action (or a list, or neither for all), the
// place, and what is there, as narrow as it goes, and says why.
//   allowed: different on purpose.
//   open:    not decided or not right yet, with the package it belongs to.
// An entry that no difference needs any more is told at the end, to be taken out.

const TRACKS = /^\/tracks\/[^/]+/;
const at = (rest) => new RegExp(`${TRACKS.source}/clips/[^/]+${rest}$`);
const captions = { script: "captions" };

export const allowed = [
	{ at: at("/moves/[^/]+/keys"), when: (d) => d.plays, why: "the keyframes are written another way and play the same" },
	{ at: at("/params/[^/]+"), when: (d) => d.under, why: "the value a setting would have without its keyframes" },

	// A trim
	{
		script: "split-trim", action: ["trim the end of a text", "trim the start of a text"], at: at("/trim(Start|End)"),
		why: "the op `set` gives a text another length; a trim keeps what it cut off, as the edge does when it is dragged",
	},
	{
		script: "transition-edits", action: "trim the clip into the transition", at: at("/trimEnd"),
		why: "the same for a picture",
	},
	{
		script: "keys-and-edits", action: "trim its start", at: at("/moves/transform\\.(positionX/keys/\\d/time|rotate/rule/shift)"), when: (d) => Math.abs(d.now - d.old) === 120000,
		why: "the op `set` leaves the keys at their seconds of the clip; a trim leaves them on the footage (docs/agent/drafts.md, \"Keys a trim hides\")",
	},

	// The look of the clip before the cut
	{
		script: "transition-edits", action: "a look for the clip before", at: at("/effects/0"), when: (d) => d.now === undefined,
		why: "the part of a transition stores no copy of the effects and masks: it wears those of the clip before when it is drawn (picture/layers.blood)",
	},
	{
		script: "transition-ends", action: "between texts", at: at("/moves/opacity/keys/0/value"), when: (d) => Math.abs(d.now - d.old) < 0.005,
		why: "the first editor rounds the opacity a text ends with to hundredths",
	},

	// Keyframes
	{
		script: "keys", action: "one more, and one again", at: at("/moves/transform\\.positionX/keys/1/segmentToNext"), when: (d) => d.now === "bezier",
		why: "a key that gets another value keeps the curve it has, unless the message gives one",
	},

	// Masks
	{
		script: "masks", action: "bars", at: at("/masks/0/params/width"), when: (d) => d.now === undefined && Math.abs(d.old - Math.hypot(16, 9) / 16) < 1e-6,
		why: "the bars go across the whole clip, so their width isn't seen; the first editor writes the clip's diagonal there",
	},

	// Compounds. Here the first editor is wrong.
	{
		script: "compound", action: "apart again", at: at("/transitionFrom"), when: (d) => d.old === "a clip that is not there" && d.now === undefined,
		why: "the part of a transition out of the compound clip goes on, and names no clip before the cut any more; the first editor leaves it pointing at the compound clip that is gone",
	},

	// New clips
	{ script: "settings", action: "put a film after the last", at: at("/isSourceAudioEnabled"), when: (d) => d.now === true, why: "a video that is put in is heard; the first editor's op wants `sourceAudio` for that" },
	{ script: "styles", action: "put a text in", at: at("/name"), why: "a text is named after its words" },
	{ script: /^captions/, at: at("/name"), when: (d) => /^Caption \d/.test(d.old ?? ""), why: "a caption is named after its words, not numbered" },

	// Captions
	{
		...captions, action: "back to three", at: at("/duration"), when: (d) => d.old - d.now === 48000,
		why: "the last caption ends with its last word, as it did before it was shared out; the first editor leaves it as long as the piece it came from",
	},
	{ ...captions, action: "cut a part of it", at: at("/trimEnd"), when: (d) => d.now === 0, why: "the words that were cut off are gone, so there is nothing to make the caption longer with" },

	{ script: /^captions-/, action: "captions in the usual style", at: at("/params/text\\.style"), when: (d) => d.old === undefined, why: "a text keeps the name of the style it wears, so that the page can show which one it is" },

	// Sound
	{ script: "sound-effects", action: "no effect", at: at("/params/audioEffectAmount"), when: (d) => d.now === undefined, why: "an effect that is taken out takes its settings along" },
	{
		script: "sound-recording", at: /\/params\/sound\.track$|^\/audioTracks$/, when: (d) => d.old === undefined,
		why: "which sound of a recording plays is in the project, so undo brings it back; the first editor keeps it with the file",
	},
	{ script: "sound-beats", at: at("/params/sound\\.beats"), when: (d) => d.old === undefined, why: "the beats stay with the song in the project; the first editor finds them again in every tab" },

	// Place
	{
		script: "place-buttons", action: ["fill the frame", "show all of it", "fill with a turned one"], at: at("/params/transform\\.position[XY]"), when: (d) => d.now === undefined,
		why: "a clip that fills the frame, or shows whole in it, is in its middle; the first editor leaves it where it was, so a part of the frame stays bare",
	},
	{ script: "place-buttons", action: "fill with a turned one", at: at("/params/transform\\.scale[XY]"), when: (d) => d.now > d.old, why: "a turned clip fills the corners too (place/README.md); the first editor leaves them bare" },

	{
		script: "tabs-place", action: "over the whole frame", at: at("/params/transform\\.(position[XY]|scale[XY])"), when: (d) => d.now === undefined || Math.abs(d.now) > Math.abs(d.old),
		why: "a clip that fills the frame is in its middle, and a turned one fills the corners too (place/README.md); the first editor leaves them bare",
	},
	{
		// The first editor's new file is the seconds 0 to 6 (or 0 to 4.5) of the old one, so the same part is this much further on in the whole.
		script: "backwards", at: at("/(mediaId|trimStart|sourceDuration|params/place\\.back)"), when: (d) => typeof d.now === "string" || d.old === undefined || [6, 1.5].includes((d.now - d.old) / 120000),
		why: "a clip plays its own file backwards and shows the same part; the first editor writes a new file of the part first",
	},

	{
		// The first editor's new file is the seconds 0 to 6 of the 12 of the old one.
		script: "steady", at: at("/(mediaId|trimEnd|sourceDuration|params/steady\\..*)"), when: (d) => typeof d.now === "string" || d.old === undefined || (d.now - d.old) / 120000 === 6,
		why: "a steady clip keeps its own file and says how each picture is moved; the first editor writes a new file first",
	},
	{
		script: "ramps", action: "none again", at: at("/(duration|trimEnd)"), when: (d) => Math.abs(d.now - d.old) < 4000,
		why: "a clip that gets another speed ends on a frame; the first editor leaves it a part of a frame after one",
	},
	{ script: "ramps", action: "another ramp", at: at("/retime/rate"), why: "the speed a clip had before its ramp stays with it, for when the ramp is taken away; nothing plays at it" },

	// Cuts and cameras
	{ at: /\/params\/transform\.scale[XY]$/, when: (d) => Math.abs(d.now - d.old) < 6e-5, why: "a size has four places after the point" },
	{
		script: "scenes-cuts", action: "a tall cut", at: /^\/cuts\/Short\/.*\/params\/transform\.scale[XY]$/, when: (d) => d.old === undefined && [(16 / 9) ** 2, (9 / 16) ** 2].some((size) => Math.abs(d.now - size) < 1e-5),
		why: "a cut of another shape keeps the part of the frame each clip has: a film over all of it fills the tall one too, and a title is as wide as it was; the first editor leaves a film with bars and a title that goes past the sides",
	},
	{ script: "scenes-cameras", action: "all of them fill the frame", at: /refused/, when: (d) => /Nothing changes/.test(d.now), why: "cameras as wide as the frame fill it already, and a message that changes nothing says so" },
	{ script: /^scenes-cover/, at: /\/(tracks\/over \d\/name|clips\/[^/]+\/name)$/, why: "the names of the tracks and the picture of a cover say what they are" },

	// Export
	{ script: /^export-check/, at: /finds/, when: (d) => d.now.replace("empty-start, ", "") === d.old, why: "an empty start is told by the check too; the first editor tells it only after the export" },
	{ script: "export-bits", action: "very_high 720", at: /^\/bits of a second$/, when: (d) => Math.abs(d.now - d.old) < 0.011, why: "a hundredth of a megabit a second; no encoder comes that near" },
];
