// How the work of an edit grows with the film: CORE_WASM=core.wasm node check/long/growth.mjs
// The same edits on a talk in pieces and on one four times as long. Work that goes with the length takes four times as
// long, work that goes with its square sixteen times: the times themselves depend on the machine and are only told.
import { makeHost, startModule } from "../../web/host/tests/setup.mjs";
import { wordsOf } from "./media.mjs";

const T = 120_000;
const TIMES = 4;
const MOST = 9;
/** Less than so many milliseconds is too little to compare. */
const LEAST = 1;
if (!process.env.CORE_WASM) throw Error("CORE_WASM is not set: it names the module of core");

const clip = (id, type, start, long, from, all, more = {}) => ({ id, name: id, type, ...(type === "audio" && { sourceType: "upload" }), ...(type !== "text" && { mediaId: type === "video" ? "cam" : "mic", sourceDuration: all * T }), startTime: start * T, duration: long * T, trimStart: from * T, trimEnd: type === "text" ? 0 : (all - from - long) * T, params: {}, ...more });
const track = (id, type, elements) => ({ id, name: id, type, elements });
const film = (overlay, main, audio) => JSON.stringify({ metadata: { id: "p", name: "Long" }, scenes: [{ id: "s", name: "Main", isMain: true, tracks: { overlay, main: track("m", "video", main), audio } }], currentSceneId: "s", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, version: 31 });

/** A talk of so many minutes in one piece, with its words. */
function whole(minutes) {
	const all = minutes * 60;
	const said = wordsOf(all).map(({ text, start, end }) => [text, start, end]);
	return { text: film([], [clip("v", "video", 0, all, 0, all)], [track("a", "audio", [clip("x", "audio", 0, all, 0, all)])]), words: { cam: said, mic: said } };
}
/** The same cut already: so many pieces of two seconds, a microphone cut along, a caption for each. */
function pieces(count) {
	const each = (id, type, more) => Array.from({ length: count }, (_, i) => clip(`${id}${i}`, type, i * 2, 2, type === "text" ? 0 : i * 3, count * 3, more?.(i)));
	const said = (i) => ({ captionOf: `v${i}`, params: { content: "so it went" }, caption: { words: ["so", "it", "went"].map((text, k) => ({ text, start: k * 0.6, end: k * 0.6 + 0.5 })) } });
	return { text: film([track("c", "text", each("c", "text", said))], each("v", "video"), [track("a", "audio", each("a", "audio"))]) };
}

const idsOf = (text) => {
	const { overlay, main, audio } = JSON.parse(text).scenes[0].tracks;
	return [...overlay, main, ...audio].flatMap(({ elements }) => elements.map(({ id }) => id));
};

const person = { lang: "en", person: true };
const EDITS = [
	["all pauses are counted", whole, 30, "moments.tighten", ({ words }) => ({ ...person, words, along: ["x"], try: true })],
	["all pauses are cut", whole, 30, "moments.tighten", ({ words }) => ({ ...person, words, along: ["x"] })],
	["two seconds are cut out near the start", pieces, 500, "agent.cut", () => ({ from: 10, to: 12 })],
	// What is shown beside the preview when all is selected.
	...["text", "place", "looks", "sound", "animation", "moments"].map((feature) => [`all clips are selected: the panel of ${feature}`, pieces, 500, `${feature}.panel`, ({ text }) => ({ place: "settings", scene: "s", clips: idsOf(text), at: 0, lang: "en", words: {}, media: [] })]),
];

/** The best of a few: `{ edit, undo }` in milliseconds. */
function timed({ text, ...rest }, name, fields) {
	const host = makeHost({ start: startModule });
	const opened = host.open(text, { as: "writer", writer: "one" });
	if (!opened.ok) throw Error(opened.why);
	const best = { edit: Infinity, undo: Infinity };
	const sent = fields({ text, ...rest });
	for (let i = 0; i < TIMES; i++) {
		let from = performance.now();
		const answer = host.message(name, sent);
		best.edit = Math.min(best.edit, performance.now() - from);
		if (!answer.ok) throw Error(`${name}: ${answer.why}`);
		if (!answer.send?.length) continue;
		from = performance.now();
		host.undo("strict");
		best.undo = Math.min(best.undo, performance.now() - from);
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
