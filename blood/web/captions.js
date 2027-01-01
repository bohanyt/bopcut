// Captions from speech (speech/README.md): the place of its card, and what the card needs of this page. It is all
// loaded with the first press that asks for it.
import { makeRoom, styleFrom } from "./aside.js";
import { onFrame, projectHost, report, send, where } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { serverAddress, post } from "./projects.js";
import { refusedFor } from "./refusals.js";
import { toolIn } from "./tool-in.js";
import { withTool } from "./tools.js";
import { heldWhile } from "./updates.js";
import { say } from "./words.js";

let made = null;

/** The card: `hear(got, goOn)` and `review(got)`. */
export const captionsCard = () =>
	(made ??= makeCard().catch((error) => {
		made = null;
		throw error;
	}));

let listener = null;
/** What listens: the card, and the words of a take in the background, have the same one. */
export const speechHere = () =>
	(listener ??= makeSpeech().catch((error) => {
		listener = null;
		throw error;
	}));

/** The service the person has a key of, or null. A project that is edited alone has no server, and so no key. */
export const serviceHere = async () => {
	if (!serverAddress("voice", "")) return null;
	const { serviceAt } = await import("./speech/service.js");
	return serviceAt(speakAt(), { refused: refusedFor })();
};
const speakAt = () => new URL("../speak", location.href).pathname;

const note = (text) => send({ kind: "note", text });

async function makeCard() {
	const [{ speechCard }, { keyForm }, { keepKey }, speech] = await Promise.all([import("./speech/card.js"), import("./speech/key.js"), import("./speech/service.js"), speechHere()]);
	const keys = serverAddress("voice", "") ? (done) => keyForm({ say, save: keepKey(speakAt(), { refused: refusedFor }), done }) : null;
	styleFrom(new URL("./speech/card.css", import.meta.url).href);
	return speechCard({ room: makeRoom("speech", () => "Caption"), speech, memory: speech.memory, ask: post, post, say, note, play, keys });
}

async function makeSpeech() {
	const [{ Speech }, { soundOf }] = await Promise.all([import("./speech/speech.js"), import("./speech/sound.js")]);
	let memory = null;
	try {
		memory = localStorage;
	} catch {
		// No storage: it asks for the model again the next time.
	}
	return new Speech({
		// These only count: nothing of them is a step.
		async rules(name, fields) {
			const answer = projectHost().message(`text.${name}`, fields, undefined, "forced");
			if (!answer.ok) throw refusedFor(answer.why);
			return answer.got;
		},
		sound: soundOf({
			voice: (file, from, until) => serverAddress("voice", `${encodeURIComponent(file)}?from=${from}&until=${until}`),
			whole: (file) => media.get(file)?.url,
			// A project that is edited alone has no server that reads its files: the browser does.
			fetch: async (address, how) => {
				if (!address) return new Response(null, { status: 404 });
				let last = null;
				const once = async () => {
					last = await fetch(address, how);
					const why = last.status === 501 ? (await last.clone().json().catch(() => null))?.why : "";
					if (toolIn(why)) throw refusedFor(why);
					return last;
				};
				// Without the tool the browser reads the sound itself, as far as it can.
				return withTool(once).catch((error) => {
					if (error.refused || toolIn(error.english ?? error.message)) return last;
					throw error;
				});
			},
		}),
		keep: (file, words, heard) => post("media.words", { media: file, words, heard }),
		models: new URL("../models/speech", location.href).pathname,
		service: serviceHere,
		memory,
		during: (work) => heldWhile("speech", work),
	});
}

/** The part that plays: from where it was started to its end, in ticks. */
let part = null;

/** Plays the open scene from one second to another. Another part, or a press on play, ends it; `then` is done when it came to its end. */
export function play(from, to, then) {
	send({ kind: "pause" });
	send({ kind: "go", scene: where().scene, at: Math.round(from * SECOND) });
	const { playhead, length } = report();
	part = { from: playhead, end: Math.min(Math.round(to * SECOND), length), begun: false, then };
	if (part.end > playhead) send({ kind: "press", part: "player", key: "play" });
}

onFrame(({ state }) => {
	if (!part) return;
	const { from, end } = part;
	if (state.playing) part.begun = true;
	else if (part.begun) part = null;
	// Somebody went elsewhere: it goes on as any film does.
	if (part && (state.playhead < from || state.playhead > end + SECOND)) part = null;
	if (!part || state.playhead < end) return;
	const { then } = part;
	part = null;
	// Not in the middle of a frame.
	setTimeout(() => {
		send({ kind: "pause" });
		then?.();
	});
});
