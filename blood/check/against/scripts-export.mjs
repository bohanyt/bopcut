// What an export is, and what is looked at before one: questions, so their answers are compared.
import { act, add, asked, caption, clip, film, music, text } from "./kit.mjs";

const near = (a, b) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 0.002;
/** Lines of a subtitle file, without how its lines end. */
const lines = (words) => (typeof words === "string" ? words : new TextDecoder().decode(words)).replaceAll("\r", "").trim();
/** What an export of the first editor said about its file, beside the plan of the new one. */
function file(old, [plan, subtitles]) {
	const made = old.result ?? old;
	const now = plan.got ?? {};
	const list = [];
	const tell = (what, a, b) => list.push([what, a, near(a, b) ? a : b]);
	if (made.width) tell("width", made.width, now.width), tell("height", made.height, now.height);
	if (made.fps) tell("frames a second", typeof made.fps === "object" ? made.fps.numerator / made.fps.denominator : made.fps, Array.isArray(now.fps) ? now.fps[0] / now.fps[1] : now.fps);
	tell("seconds", made.duration, now.ticks ? (now.ticks[1] - now.ticks[0]) / 120000 : now.seconds);
	if (made.video?.targetMbps) tell("bits of a second", made.video.targetMbps, Math.round(now.bitrate / 1e4) / 100);
	tell("empty start", made.emptyStart, now.emptyStart);
	tell("chapters", made.chapters, now.chapters);
	if (subtitles) tell("subtitles", lines(old.subtitleText), lines(subtitles.text));
	return list;
}
const plan = (name, ask, fields, more = []) => asked(name, { tool: "export_video", ...ask }, [{ do: "export.plan", ...fields }, ...more], file);

/** The kinds of what a line of the first editor's check is about. */
const KINDS = [
	["text-outside", /goes outside the frame/], ["text-edge", /at (?:the|its) edge|close to the edge/], ["bars", /half of|empty bars|leaves .* empty/], ["large-icon", /as large as the frame/],
	["cut-word", /cuts? (?:the |a )?word|word .* cut/], ["flash", /flash|frames? (?:long|or two)|only \d+ frames?/], ["gap", /Main is empty from/], ["no-captions", /captions/], ["empty-start", /opens on|starts? (?:empty|with an empty)|empty (?:screen )?at the start/], ["empty-end", /Only sound plays from .* to the end/], ["empty-end", /empty (?:screen )?at the end|ends? (?:empty|with an empty)/],
];
const kindOf = (line) => KINDS.find(([, words]) => words.test(line))?.[0] ?? line;
const found = (old, [now]) => {
	const mine = (now.got?.found ?? now.got?.list ?? []).map((one) => one.kind);
	return [["what it finds", (old.checks ?? []).map(kindOf).sort().join(", "), mine.sort().join(", ")]];
};
const PIXELS = { film: [1280, 720], photo: [800, 600] };
/** The sizes of the files are known to who has them, not to the project. */
const check = (name, ask = {}, fields = {}) =>
	asked(name, { tool: "check", ...ask }, ({ files }) => ({ do: "export.check", list: true, media: Object.entries(PIXELS).filter(([one]) => files[one]).map(([one, [width, height]]) => ({ id: files[one], width, height })), ...fields }), found);

const talk = [["Hello", 0.2, 0.6], ["there", 0.7, 1.1], ["my", 1.2, 1.4], ["friend.", 1.4, 1.9]];
const note = (words, start) => ({ op: "note", text: words, start });

export const exportScripts = [
	{
		name: "export-file",
		start: [film("one", 1, 4, { sourceAudio: true }), text("title", "Hello there", 1, 2), caption("cap", 2, 2, talk), note("Chapter: Intro", 0), note("Chapter: The fight", 3)],
		actions: [
			plan("a small one with subtitles", { size: 360, quality: "low", subtitles: "srt" }, { size: 360, quality: "low", subtitles: "srt" }, [{ do: "text.subtitles", as: "srt" }]),
			plan("a part, high", { size: 240, quality: "high", start: 1.5, end: 3.01, subtitles: "vtt" }, { size: 240, quality: "high", from: 1.5, to: 3.01, subtitles: "vtt" }, [{ do: "text.subtitles", as: "vtt", from: 1.5, to: 3 }]),
			plan("a quick look", { preview: true, end: 1.5 }, { preview: true, to: 1.5 }),
			plan("sixty a second", { size: 180, quality: "medium", fps: 60, end: 1.5 }, { size: 180, quality: "medium", fps: 60, to: 1.5 }),
			plan("an odd size", { size: 333, quality: "low", end: 1.2 }, { size: 333, quality: "low", to: 1.2 }),
			plan("only the sound", { format: "wav", start: 1, end: 3 }, { as: "wav", from: 1, to: 3 }),
			plan("a small picture that moves", { format: "gif", start: 1, end: 2, gif: { width: 300, fps: 12 } }, { as: "gif", from: 1, to: 2, width: 300, fps: 12 }),
			plan("a narrow one", { format: "gif", start: 1, end: 2, gif: { width: 200 } }, { as: "gif", from: 1, to: 2, width: 200 }),
			plan("for the web", { format: "webm", size: 240, quality: "medium", end: 1.5 }, { as: "webm", size: 240, quality: "medium", to: 1.5 }),
		],
	},
	{
		// How many bits each quality has at the size it is said for.
		name: "export-bits",
		start: [film("one", 0, 2)],
		actions: [["low"], ["medium"], ["high"], ["very_high"], ["high", { fps: 60 }], ["very_high", { format: "webm" }, { as: "webm" }], ["very_high", { size: 720 }, { size: 720 }], ["low", { size: 2160 }, { size: 2160 }]].map(([quality, ask = {}, fields = ask]) =>
			plan([quality, ...Object.values(ask)].join(" "), { size: 1080, quality, end: 0.2, ...ask }, { size: 1080, quality, to: 0.2, ...fields })),
	},
	{
		name: "export-check-wide",
		start: [film("one", 0, 3), film("two", 4, 0.0334), film("three", 4.0334, 3), text("wide", "A line of words that is far too long for the frame it is in", 0, 2, { params: { fontSize: 30 } }), text("low", "At the edge", 4.5, 2, { params: { "transform.positionY": 525 } }), music("song", "song", 0, 9)],
		actions: [
			check("a gap, a flash and texts"),
			check("only a part", { from: 0, to: 2 }, { from: 0, to: 2 }),
			act("closed", [{ op: "delete", match: { agentId: "two" } }, { op: "set", match: { agentId: "three" }, start: 3 }], [], { setup: true }),
			check("without them", { from: 2.5, to: 6 }, { from: 2.5, to: 6 }),
		],
	},
	{
		name: "export-check-tall",
		project: { shape: "tall" },
		start: [film("one", 0.5, 3), add("Icons", "video", clip("photo", "photo", 0.5, 1)), text("top", "Right at the top", 1, 2, { params: { "transform.positionY": -940 } })],
		actions: [check("bars, and an empty start")],
	},
];
