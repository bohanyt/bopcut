// The timeline handed to another editor: the file each of the two writes for the same project.
import { act, add, asked, clip, film, keyed, music, set, sound, text } from "./kit.mjs";
import { besides, readTimeline } from "./xmeml.mjs";

const cards = (...elements) => elements.map((element) => add("Cards", "video", element));
const second = (id, start, duration, more = {}) => ({ op: "add", track: { name: "Main", type: "video" }, element: clip(id, "second", start, duration, { trimStart: 0.5, ...more }) });

/** What the server says of the files, as their sizes and lengths are in the scripts' made-up media. */
const FACTS = {
	film: { path: "mp4", length: 12, width: 1280, height: 720, fps: [30, 1], channels: [1] },
	second: { path: "mp4", length: 6, width: 1280, height: 720, fps: [30, 1], channels: [1] },
	photo: { path: "png", width: 800, height: 600 },
	tall: { path: "png", width: 600, height: 900 },
	voice: { path: "wav", length: 10, channels: [1] },
	song: { path: "wav", length: 16, channels: [1] },
};
const paths = (files) => Object.entries(FACTS).filter(([name]) => files[name]).map(([name, fact]) => ({ id: files[name], name, ...fact, path: `/project/media/${files[name]}.${fact.path}` }));
/** What stays behind, by the first words of the first editor's lines. */
const kind = ({ what, count }) => `${/^(texts|captions|shapes|effects|masks|transitions|speed ramps|stretched)/.exec(what)?.[1].replace("speed ", "") ?? what} ${count}`;

const forEditor = (name, editor) =>
	asked(name, { tool: "save_editor_timeline", for: editor }, ({ files }) => ({ do: "handover.write", for: editor, paths: paths(files) }), (old, [now]) => [
		["the name of the file", old.file.split("/").at(-1), now.got.save],
		["what stays behind", old.left.map(kind).sort(), now.got.left.map((one) => `${one.kind} ${one.count}`).sort()],
		...besides(readTimeline(old.fileText), readTimeline(typeof now.text === "string" ? now.text : new TextDecoder().decode(now.text))),
	]);
const both = [forEditor("for Premiere", "premiere"), forEditor("for Resolve", "resolve")];

export const handoverScripts = [
	{
		name: "handover-cuts",
		start: [
			film("one", 0, 4, { sourceAudio: true }),
			second("two", 4, 3),
			second("fast", 8, 2, { sourceAudio: true, speed: 1.5 }),
			...cards(clip("photo", "photo", 1, 2, { params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5, "transform.positionX": 300, "transform.positionY": -120, "transform.rotate": 12, opacity: 0.8 } }), clip("tall", "tall", 5, 2)),
			sound("voice", "voice", 0.5, 6, { trimStart: 1, params: { volume: -6, fadeIn: 0.5, fadeOut: 1 } }),
			music("song", "song", 0, 10, { params: { volume: -12 } }),
			text("title", "Hello there", 1, 2),
			{ op: "note", text: "Look here", start: 2, end: 3 },
		],
		actions: both,
	},
	{
		name: "handover-moving",
		start: [
			film("one", 0, 6, { sourceAudio: true, keyframes: [...keyed("transform.positionX", [[0, 0], [2, 400]]), ...keyed("opacity", [[0, 0], [1, 1]])] }),
			...cards(clip("photo", "photo", 0, 4, { keyframes: keyed("scale", [[0, 0.5, "ease-out"], [2, 1]]), animate: { in: "fade" } })),
			music("song", "song", 0, 6, { keyframes: keyed("volume", [[1, 0], [2, -20]]) }),
			second("ramp", 6, 3, { speed: [{ at: 1, rate: 1 }, { at: 2, rate: 0.5 }] }),
			{ op: "transition", match: { agentId: "ramp" }, type: "crossfade", duration: 0.5 },
			set("photo", { effects: [{ type: "blur", params: { intensity: 40 } }] }),
		],
		actions: both,
	},
	{
		// Files of 30 frames a second in a project of 25: a second of them is 25 frames there.
		name: "handover-rates",
		project: { fps: 25 },
		start: [film("one", 0, 4, { sourceAudio: true }), second("two", 4, 3, { trimStart: 1 }), second("fast", 8, 2, { sourceAudio: true, trimStart: 1.2, speed: 2 }), sound("voice", "voice", 0.4, 6, { trimStart: 1 })],
		actions: both,
	},
	{
		name: "handover-tall",
		project: { shape: "tall" },
		start: [film("one", 0, 4, { sourceAudio: true }), ...cards(clip("photo", "photo", 1, 2, { params: { "transform.positionY": 200 } })), text("title", "Hello there", 0, 2), film("last", 4, 3)],
		actions: [act("two of them as one", { op: "group", match: [{ agentId: "one" }, { agentId: "photo" }, { agentId: "title" }], agent_id: "both", name: "Both" }, [], { setup: true }), ...both],
	},
];
