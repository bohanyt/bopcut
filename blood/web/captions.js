// Captions from speech (speech/README.md): the place of its card, and what the card needs of this page. It is all
// loaded with the first press that asks for it.
import { onFrame, projectHost, report, send, where } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { serverAddress, post } from "./projects.js";
import { say } from "./words.js";

let made = null;

/** The card: `hear(got, goOn)` and `review(got)`. */
export const captionsCard = () =>
	(made ??= makeCard().catch((error) => {
		made = null;
		throw error;
	}));

async function makeCard() {
	const [{ speechCard }, { Speech }, { soundOf }] = await Promise.all([import("./speech/card.js"), import("./speech/speech.js"), import("./speech/sound.js")]);
	document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("./speech/card.css", import.meta.url).href }));
	let memory = null;
	try {
		memory = localStorage;
	} catch {
		// No storage: it asks for the model again the next time.
	}
	const note = (text) => send({ kind: "note", text });
	const speech = new Speech({
		// These only count: nothing of them is a step.
		async rules(name, fields) {
			const answer = projectHost().message(`text.${name}`, fields, undefined, "forced");
			if (!answer.ok) throw Error(answer.why);
			return answer.got;
		},
		sound: soundOf({
			voice: (file, from, until) => serverAddress("voice", `${encodeURIComponent(file)}?from=${from}&until=${until}`),
			whole: (file) => media.get(file)?.url,
			// A project that is edited alone has no server that reads its files: the browser does.
			fetch: async (address, how) => (address ? fetch(address, how) : new Response(null, { status: 404 })),
		}),
		keep: (file, words, heard) => post("media.words", { media: file, words, heard }),
		models: new URL("../models/speech", location.href).pathname,
		memory,
	});
	return speechCard({ room: makeRoom(), speech, memory, ask: post, post, say, note, play });
}

/** The place of the settings beside the preview, and when it is made small a button at the edge that brings it back. */
function makeRoom() {
	const element = Object.assign(document.createElement("div"), { id: "speech", hidden: true });
	const line = document.createElement("i");
	const words = document.createElement("span");
	const back = Object.assign(document.createElement("button"), { type: "button", id: "speech-small", hidden: true });
	back.append(words, line);
	document.body.append(element, back);
	const show = (large, small) => {
		element.hidden = !large;
		back.hidden = !small;
	};
	const stand = () => {
		if (element.hidden) return;
		const boxes = ["title", "settings"].map((id) => document.getElementById(id)?.getBoundingClientRect()).filter((box) => box?.width);
		const wide = Math.max(250, ...boxes.map(({ width }) => width));
		const top = boxes.length ? Math.min(...boxes.map((box) => box.top)) : 48;
		const bottom = boxes.length ? Math.max(...boxes.map((box) => box.bottom)) : innerHeight / 2;
		const left = Math.min(boxes[0]?.left ?? innerWidth, innerWidth - wide);
		const place = [left, top, wide, Math.max(220, bottom - top)].map((v) => `${v}px`);
		["left", "top", "width", "height"].forEach((side, i) => {
			if (element.style[side] !== place[i]) element.style[side] = place[i];
		});
	};
	onFrame(stand);
	back.addEventListener("click", () => room.open());
	const room = {
		element,
		open() {
			show(true, false);
			stand();
		},
		small: () => show(false, true),
		close: () => show(false, false),
		progress(share) {
			line.style.width = `${Math.round((share ?? 0) * 100)}%`;
			words.textContent = share === null ? "Caption" : `${Math.floor(share * 100)}% · Caption`;
		},
	};
	room.progress(null);
	return room;
}

/** The part that plays: from where it was started to its end, in ticks. */
let part = null;

/** Plays the open scene from one second to another. Another part, or a press on play, ends it. */
export function play(from, to) {
	send({ kind: "pause" });
	send({ kind: "go", scene: where().scene, at: Math.round(from * SECOND) });
	const { playhead, length } = report();
	part = { from: playhead, end: Math.min(Math.round(to * SECOND), length), begun: false };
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
	part = null;
	// Not in the middle of a frame.
	setTimeout(() => send({ kind: "pause" }));
});
