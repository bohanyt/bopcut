// The voice of a clip apart from what plays under it (sound/README.md, "The voice apart"). The server does it and that
// takes a while, so a small button at the edge says how far it is. Pressed, it is a card on which it can be stopped.
import { makeRoom, styleFrom } from "./aside.js";
import { send } from "./bridge.js";
import { givenBy, post, sharedSeat } from "./projects.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });
/** What is taken apart now, by its clip: each clip once at a time. */
const runs = new Map();
let room = null;
let rows = null;

const title = () => say("Separate voice", "Pisahkan suara");

function makeCard() {
	styleFrom(new URL("./speech/card.css", import.meta.url).href);
	room = makeRoom("separate", title);
	const element = (tag, given = {}, ...inside) => {
		const made = Object.assign(document.createElement(tag), given);
		made.append(...inside);
		return made;
	};
	const small = element("button", { type: "button", className: "signed small", textContent: "–", ariaLabel: say("Make it small", "Kecilkan") });
	small.addEventListener("click", () => room.small());
	rows = element("div", { className: "inside" });
	const card = element("section", { className: "speech separate", ariaLabel: title() }, element("header", {}, element("h2", { textContent: title() }), small), rows);
	// A key that is pressed here is not one for the timeline.
	card.addEventListener("keydown", (event) => event.stopPropagation());
	room.element.append(card);
}

function show() {
	const all = [...runs.values()];
	if (!all.length) return room.close();
	room.progress(all.reduce((sum, { share }) => sum + share, 0) / all.length);
}

/** Carries out an answer with `"needs":["parts"]`: has them made, and sends the message again with them. */
export async function separateFor(got) {
	const { send: message, ...asked } = got;
	const { v: _v, do: name, mode: _m, ...fields } = message;
	const seat = sharedSeat();
	if (!seat) throw Error(say("Only a project on the server can do this.", "Ini cuma bisa untuk proyek di server."));
	const key = `${got.media} ${got.clips[0] ?? ""}`;
	if (runs.has(key)) return note(say("This one is being separated already.", "Yang ini sedang dipisahkan."));
	if (!room) makeCard();
	const named = got.name ?? got.clips[0] ?? got.media;
	const line = Object.assign(document.createElement("p"), { textContent: `${named}: 0%` });
	line.setAttribute("role", "status");
	const stop = Object.assign(document.createElement("button"), { type: "button", textContent: say("Stop", "Hentikan") });
	const run = { share: 0, stopped: false };
	stop.addEventListener("click", () => {
		run.stopped = true;
		// The answer to this is that it was stopped: the one that waits says so.
		givenBy(name, { ...fields, asked: { ...asked, stop: true } }).catch(() => {});
	});
	runs.set(key, run);
	rows.append(line, stop);
	if (runs.size === 1) room.small();
	show();
	try {
		await seat.settled();
		const { fields: more } = await givenBy(name, { ...fields, asked }, () => !run.stopped, (share) => {
			run.share = share;
			line.textContent = `${named}: ${Math.floor(share * 100)}%`;
			show();
		});
		if (run.stopped) return note(say("Stopped.", "Dihentikan."));
		// Another project is open by now: the files are in the media of the one that asked.
		if (sharedSeat() !== seat) return;
		await post(name, { ...fields, parts: more.parts });
		note(say("The voice and the background are on their own tracks.", "Suara dan latarnya ada di track sendiri-sendiri."));
	} catch (error) {
		if (run.stopped) return note(say("Stopped.", "Dihentikan."));
		throw error;
	} finally {
		runs.delete(key);
		line.remove();
		stop.remove();
		show();
	}
}
