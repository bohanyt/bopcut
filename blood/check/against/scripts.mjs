// The actions of the check, each as the first editor is told it (`old`: the ops of one draft, docs/agent/ops.md)
// and as the new one is (`new`: messages). In a message, "@take" is the id of the clip an agent named take,
// "@Main:2" the second clip on the track Main, "@#Main" that track, "@file:film" the media of a file.

export const FILES = {
	film: { path: "film.mp4", type: "video" },
	second: { path: "second.mp4", type: "video" },
	voice: { path: "voice.wav", type: "audio" },
	photo: { path: "photo.png", type: "image" },
};

// The first editor's ops, short

const on = (name, type) => ({ name, ...(type && { type }) });
const clip = (agent_id, asset, start, duration, more = {}) => ({ agent_id, name: agent_id, asset, start, duration, ...more });
const main = (...args) => ({ op: "add", track: on("Main", "video"), element: clip(...args) });
const add = (track, type, element) => ({ op: "add", track: on(track, type), element });
const text = (agent_id, words, start, duration, more = {}) =>
	add("Titles", "text", { agent_id, name: agent_id, text: words, start, duration, ...more });
const sound = (agent_id, asset, start, duration, more = {}) => add("Sound", "audio", clip(agent_id, asset, start, duration, more));
const set = (id, more) => ({ op: "set", match: { agentId: id }, ...more });

/** An action: its name, what the first editor is told, what the new one is. */
const act = (name, old, now, more = {}) => ({ name, old: [old].flat(), new: [now].flat(), ...more });

export const scripts = [
	{
		name: "split-trim",
		start: [
			main("take", "film", 0, 10, { sourceAudio: true }),
			text("title", "Hello there", 1, 3),
			sound("voice", "voice", 0, 8),
		],
		actions: [
			act("split at 3, 5.5 and 8", { op: "split-shots", match: { agentId: "take" } }, [
				{ do: "agent.split", clip: "@take", at: 3 },
				{ do: "agent.split", clip: "@Main:2", at: 5.5 },
				{ do: "agent.split", clip: "@Main:3", at: 8 },
			]),
			act("trim an end", set("title", { duration: 2 }), { do: "agent.trim", clip: "@title", end: 3 }),
			act("trim a start", set("take~after", { start: 3.5, trimStart: 3.5, duration: 2 }), { do: "agent.trim", clip: "@take~after", start: 3.5 }),
			act("delete, the gap stays", { op: "delete", match: { agentId: "take~after2" } }, { do: "agent.delete", clip: "@take~after2", ripple: false }),
			act("cut a second out of every track", { op: "cut", start: 1.5, end: 2.5 }, { do: "agent.cut", from: 1.5, to: 2.5 }),
		],
	},
	{
		name: "transitions",
		start: [
			main("one", "film", 0, 4, { sourceAudio: true }),
			main("two", "second", 4, 4, { trimStart: 1 }),
			main("three", "photo", 8, 3),
		],
		actions: [
			act("a crossfade", { op: "transition", match: { agentId: "two" }, type: "crossfade", duration: 0.5 }, { do: "looks.transition", clip: "@two", kind: "crossfade", seconds: 0.5 }),
			act("a whip", { op: "transition", match: { agentId: "three" }, type: "whip", duration: 0.4 }, { do: "looks.transition", clip: "@three", kind: "whip", seconds: 0.4 }),
		],
	},
	{
		name: "words",
		start: [
			main("take", "film", 0, 10, { sourceAudio: true }),
			text("plain", "Hello there", 1, 3),
			add("Captions", "text", { agent_id: "cap", name: "cap", start: 0.5, duration: 2, captionOf: "take", caption: { text: "one two three four", words: [{ text: "one", start: 0, end: 0.4 }, { text: "two", start: 0.5, end: 0.9 }, { text: "three", start: 1, end: 1.4 }, { text: "four", start: 1.5, end: 1.9 }] } }),
		],
		actions: [
			act("two words in a caption", { op: "words-per-caption", count: 2, track: "Captions" }, { do: "text.count", count: 2 }),
		],
	},
];
