// How the work of an edit grows with the film: CORE_WASM=core.wasm node check/long/growth.mjs
// The same edits on a talk in pieces and on one four times as long. Work that goes with the length takes four times as
// long, work that goes with its square sixteen times: the times themselves depend on the machine and are only told.
import { clock } from "../lib/clock.mjs";
import { makeHost, startModule } from "../../web/host/tests/setup.mjs";
import { wordsOf } from "./media.mjs";

const T = 120_000;
const TIMES = 4;
const MOST = 9;
/** Less than so many milliseconds is too little to compare. */
const LEAST = 1;
if (!process.env.CORE_WASM) throw Error("CORE_WASM is not set: it names the module of core");

const clip = (id, type, start, long, from, all, more = {}) => ({ id, name: id, type, ...(type === "audio" && { sourceType: "upload" }), ...(type !== "text" && { mediaId: type === "video" ? "cam" : "mic", sourceDuration: all * T }), startTime: Math.round(start * T), duration: Math.round(long * T), trimStart: from * T, trimEnd: type === "text" ? 0 : (all - from - long) * T, params: {}, ...more });
const track = (id, type, elements) => ({ id, name: id, type, elements });
const film = (overlay, main, audio) => JSON.stringify({ metadata: { id: "p", name: "Long" }, scenes: [{ id: "s", name: "Main", isMain: true, tracks: { overlay, main: track("m", "video", main), audio } }], currentSceneId: "s", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, version: 31 });

/** A talk of so many minutes in one piece, with its words. */
function whole(minutes) {
	const all = minutes * 60;
	const said = wordsOf(all).map(({ text, start, end }) => [text, start, end]);
	return { text: film([], [clip("v", "video", 0, all, 0, all)], [track("a", "audio", [clip("x", "audio", 0, all, 0, all)])]), words: { cam: said, mic: said } };
}
/** The same in shots of 20 seconds with a caption for every three words, and some of them end with their shot, in the middle of what is said. */
function captioned(minutes) {
	const all = minutes * 60;
	const { words } = whole(minutes);
	const captions = [];
	for (let i = 0; i + 3 < words.cam.length; i += 3) {
		const part = words.cam.slice(i, i + 3);
		const [from, to, shot] = [part[0][1], part[2][2], Math.floor(part[0][1] / 20)];
		captions.push(clip(`c${i}`, "text", from, Math.min(to, shot * 20 + 20) - from, 0, 0, { captionOf: `v${shot}`, params: { content: part.map(([text]) => text).join(" ") }, caption: { words: part.map(([text, start, end]) => ({ text, start: start - from, end: end - from })) } }));
	}
	const shots = Array.from({ length: all / 20 }, (_, i) => clip(`v${i}`, "video", i * 20, 20, i * 20, all));
	return { text: film([track("c", "text", captions)], shots, [track("a", "audio", [clip("x", "audio", 0, all, 0, all)])]), words };
}
/** The same cut already: so many pieces of two seconds, a microphone cut along, a caption for each. */
function pieces(count) {
	const each = (id, type, more) => Array.from({ length: count }, (_, i) => clip(`${id}${i}`, type, i * 2, 2, type === "text" ? 0 : i * 3, count * 3, more?.(i)));
	const said = (i) => ({ captionOf: `v${i}`, params: { content: "so it went" }, caption: { words: ["so", "it", "went"].map((text, k) => ({ text, start: k * 0.6, end: k * 0.6 + 0.5 })) } });
	return { text: film([track("c", "text", each("c", "text", said))], each("v", "video"), [track("a", "audio", each("a", "audio"))]) };
}

/** The same with its words: what a second look for pauses goes through. */
function again(count) {
	const words = wordsOf(count * 3).map(({ text, start, end }) => [text, start, end]);
	return { ...pieces(count), words: { cam: words, mic: words }, along: Array.from({ length: count }, (_, i) => `a${i}`) };
}

const idsOf = (text) => {
	const { overlay, main, audio } = JSON.parse(text).scenes[0].tracks;
	return [...overlay, main, ...audio].flatMap(({ elements }) => elements.map(({ id }) => id));
};

const person = { lang: "en", person: true };
const EDITS = [
	["all pauses are counted", whole, 30, "moments.tighten", ({ words }) => ({ ...person, words, along: ["x"], try: true })],
	["all pauses are cut", whole, 30, "moments.tighten", ({ words }) => ({ ...person, words, along: ["x"] })],
	["all pauses are cut, with captions", captioned, 15, "moments.tighten", ({ words }) => ({ ...person, words, along: ["x"] })],
	["pauses are counted in a talk that is cut already", again, 600, "moments.tighten", ({ words, along }) => ({ ...person, words, along, shortest: 0.3, try: true })],
	["the button for the pauses of a talk that is cut already", again, 600, "moments.press", ({ words }) => ({ ...person, key: "tool:tighten", clips: ["v5"], words, media: [] })],
	["two seconds are cut out near the start", pieces, 500, "agent.cut", () => ({ from: 10, to: 12 })],
	// What is shown beside the preview when all is selected. Of more clips, as less would hide in the time of the rest what goes with the square.
	...["text", "place", "looks", "sound", "animation", "moments"].map((feature) => [`all clips are selected: the panel of ${feature}`, pieces, 1000, `${feature}.panel`, ({ text }) => ({ place: "settings", scene: "s", clips: idsOf(text), at: 0, lang: "en", words: {}, media: [] })]),
];

/** The best of a few: `{ edit, undo }` in milliseconds. */
function timed({ text, ...rest }, name, fields) {
	const host = makeHost({ start: startModule });
	const opened = host.open(text, { as: "writer", writer: "one" });
	if (!opened.ok) throw Error(opened.why);
	const best = { edit: Infinity, undo: Infinity };
	const sent = fields({ text, ...rest });
	for (let i = 0; i < TIMES; i++) {
		let took = clock();
		const answer = host.message(name, sent);
		best.edit = Math.min(best.edit, took());
		if (!answer.ok) throw Error(`${name}: ${answer.why}`);
		if (!answer.send?.length) continue;
		took = clock();
		host.undo("strict");
		best.undo = Math.min(best.undo, took());
	}
	host.dispose();
	return best;
}

let failed = 0;
for (const [what, make, size, name, fields] of EDITS) {
	const [short, long] = [timed(make(size), name, fields), timed(make(size * 4), name, fields)];
	for (const [part, said] of [["edit", what], ["undo", `${what}: taken back`]]) {
		if (long[part] === Infinity) continue;
		const grew = long[part] / Math.max(short[part], LEAST);
		if (grew > MOST) failed++;
		console.log(`${grew > MOST ? "FAILS" : "ok   "}  ${said}: ${short[part].toFixed(1)} ms, with four times as much ${long[part].toFixed(1)} ms, ${grew.toFixed(1)} times`);
	}
}
console.log(failed ? `${failed} failed` : "PASS");
process.exit(failed ? 1 : 0);
