// What an AI did to the project while the person was away: one line when it is opened, which plays the parts that are
// different now. It goes by itself with the person's first edit. When the project was open last is this browser's to
// remember; what was changed since, `review.since` says (review/versions.blood).
import { corner } from "./aside.js";
import { onFrame, onMade, projectText, send, where } from "./bridge.js";
import { partsBetween } from "./changes.js";
import { openId, post, serverRoot, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

/** Where the browser keeps when each project was open last, and of how many. */
const KEPT = "editor.last-open";
const MOST = 100;

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

function lastOpen() {
	try {
		return JSON.parse(localStorage.getItem(KEPT)) ?? {};
	} catch {
		return {};
	}
}

/** The person has the project `id` before them now. */
function isOpen(id) {
	const all = Object.entries({ ...lastOpen(), [id]: new Date().toISOString() }).sort(([, a], [, b]) => (a < b ? 1 : -1));
	try {
		localStorage.setItem(KEPT, JSON.stringify(Object.fromEntries(all.slice(0, MOST))));
	} catch {
		// No storage: nothing is said the next time.
	}
}

/** Tells what happened since the last time, each time a project of the server is opened. `versions()` opens their window. */
export function awayCard(surface, versions) {
	const line = make("p", { className: "text" });
	line.setAttribute("role", "status");
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const play = make("button", { type: "button" });
	const earlier = make("button", { type: "button" });
	const card = make("section", { id: "away", hidden: true }, line, close, make("div", { className: "buttons" }, earlier, play));
	corner().append(card);
	/** The version to compare with. */
	let version = null;

	const shut = () => {
		if (card.hidden) return;
		const had = card.contains(document.activeElement);
		card.hidden = true;
		if (had) surface.focus({ preventScroll: true });
	};

	async function playChanges() {
		const response = await fetch(`${serverRoot("versions")}/${encodeURIComponent(version)}`, { cache: "no-store" });
		if (!response.ok) throw Error((await response.json()).why);
		const found = partsBetween(await response.json(), JSON.parse(projectText()), where().scene);
		if (found) send({ kind: "playParts", scene: found.scene, parts: found.parts.flat() });
		else note(say("No clip is different", "Tidak ada klip yang berbeda"));
	}

	async function look(seat, id) {
		const since = lastOpen()[id];
		isOpen(id);
		if (!since) return;
		const { changes, version: from, more } = await post("review.since", { since });
		if (!(changes > 0) || seat !== sharedSeat()) return;
		version = from;
		const count = `${changes}${more ? "+" : ""}`;
		line.textContent = say(`The AI made ${count} ${changes === 1 ? "change" : "changes"} while you were away`, `AI membuat ${count} perubahan selama kamu pergi`);
		play.textContent = say("Play the changes", "Putar perubahannya");
		earlier.textContent = say("Earlier versions", "Versi sebelumnya");
		card.ariaLabel = say("While you were away", "Selama kamu pergi");
		close.ariaLabel = say("Close", "Tutup");
		card.hidden = false;
	}

	/** The seat and the id of the open project. */
	let open = { seat: null, id: "" };
	onFrame(() => {
		const seat = sharedSeat();
		if (seat === open.seat) return;
		if (open.id) isOpen(open.id);
		shut();
		open = { seat, id: seat ? openId() : "" };
		if (seat) look(seat, open.id).catch((error) => console.info(`What was changed is not known: ${error.message}`));
	});
	const leaves = () => open.id && isOpen(open.id);
	document.addEventListener("visibilitychange", () => document.hidden && leaves());
	// One that is hidden was left before.
	window.addEventListener("pagehide", () => document.hidden || leaves());
	onMade(({ send: steps }) => steps?.length && setTimeout(shut));

	play.addEventListener("click", () => playChanges().catch((error) => note(error.message)));
	earlier.addEventListener("click", () => {
		shut();
		versions();
	});
	close.addEventListener("click", shut);
	card.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		event.stopPropagation();
		shut();
	});
}
