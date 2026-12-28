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
		script: "compound", action: "apart again", at: /^\/tracks\/over \d$/, when: (d) => /"Transitions"/.test(d.old ?? "") && d.now === undefined,
		why: "the part of a transition goes with the clip before the cut (docs/agent/visuals.md, \"Transitions\"); the first editor leaves it there, pointing at the compound clip that is gone",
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

	// Open
	{
		open: "timeline", script: "keys-and-edits", action: "split a clip that moves", at: at("/params/animation\\.(in|out)(Duration)?"), when: (d) => d.old === undefined,
		why: "both parts of a split keep the in and the out animation: the left one has to keep the in, the right one the out (docs/agent/visuals.md, \"Animation presets\")",
	},
	{
		open: "timeline", script: ["transition-edits", "captions"], action: ["delete the clip before", "delete the recording"], at: at("/(start|transitionOf|transitionFrom|captionOf)"),
		why: "without the first clip the main track moves up to 0, also with \"ripple\":false; titles and music stay, so they no longer fit",
	},
	{
		open: "timeline", script: "captions-tall", action: "a recording that moves", at: /^\/refused$/,
		why: "the first clip of the main track can't start later than 0, though gaps stay open in this project and a draft of the first editor puts it there; the answer says that nothing changes",
	},
	{
		open: "timeline", script: "multicam", action: "two cameras in one clip", at: at("/inside/tracks/[^/]+/clips/[^/]+/isSourceAudioEnabled"), when: (d) => d.old === true && d.now === false,
		why: "a camera whose sound was off keeps it off inside, so it stays silent when it is chosen to be heard; the first editor turns it on and mutes the track",
	},
	{
		open: "text", script: /^captions/, action: /^captions /, at: at("/params/transform\\.positionY"),
		why: "captions stand elsewhere: in the first editor their lower edge is 0.45 of the frame's height below its middle, 0.3 in a tall frame, however many lines they have",
	},
	{
		open: "text", script: /^captions/, action: /^captions /, at: at("/params/(font(Family|Weight)|textCase|text\\.style|stroke\\.inner\\.width|shadow\\.(blur|opacity)|caption\\.(wordSpacing|active\\w+|highlight\\w+))"),
		why: "the starter styles have other values, and plain captions are bold in the first editor",
	},
	{ open: "text", ...captions, action: "one text said another way", at: at("/caption/approximate"), when: (d) => d.old === true, why: "a word that was written another way has a guessed time, and the caption doesn't say so (docs/agent/captions.md)" },
	{ open: "core", script: "masks", action: "a star on a photo", at: at("/masks/0/params/width"), why: "a new star, heart or diamond is as wide as high in pixels; the module doesn't know how large the file is" },
];
