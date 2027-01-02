// What an AI did to the project while the person was away: one line when it is opened, which plays the parts that are
// different now. It goes by itself with the person's first edit. When the project was open last is this browser's to
// remember; what was changed since, `review.since` says (review/versions.blood).
import { changedSince } from "./ai-changes.js";
import { corner } from "./aside.js";
import { onFrame, onMade, projectText, send, where } from "./bridge.js";
import { partsBetween } from "./changes.js";
import { openId, post, serverRoot, sharedSeat } from "./projects.js";
import { refusedFor } from "./refusals.js";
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

/** What an AI wrote to the person after the date `since`: its answers under their notes, and notes of its own that are open. */
const saidSince = (project, since) =>
	project.scenes
		.flatMap(({ bookmarks = [] }) => bookmarks)
		.flatMap(({ note, author, review, resolved, createdAt, replies = [] }) => [
			...(author === "agent" && !review && !resolved && note ? [{ text: note, createdAt }] : []),
			...replies.filter((one) => one.author === "agent"),
		])
		.filter(({ createdAt }) => createdAt > since)
		.map(({ text }) => text);
const short = (text) => (text.length > 90 ? `${text.slice(0, 88).trimEnd()}…` : text);

/** Tells what happened since the last time, each time a project of the server is opened. `versions()` opens their
 * window, `changes()` the list of what is different, clip by clip. */
export function awayCard(surface, versions, changes) {
	const line = make("p", { className: "text" });
	line.setAttribute("role", "status");
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const play = make("button", { type: "button" });
	const earlier = make("button", { type: "button" });
	const each = make("button", { type: "button" });
	const card = make("section", { id: "away", hidden: true }, line, close, make("div", { className: "buttons" }, earlier, each, play));
	corner().append(card);
	/** The version to compare with, by its id, and its project once it was read. */
	let version = null;
	let before = null;

	const shut = () => {
		if (card.hidden) return;
		const had = card.contains(document.activeElement);
		card.hidden = true;
		if (had) surface.focus({ preventScroll: true });
	};

	/** The places that are different now, as they are played: `{ scene, parts }`, or null. */
	async function different() {
		if (before?.version !== version) {
			const from = version;
			const response = await fetch(`${serverRoot("versions")}/${encodeURIComponent(from)}`, { cache: "no-store" });
			if (!response.ok) throw refusedFor((await response.json()).why);
			const text = await response.text();
			before = { version: from, text, project: JSON.parse(text) };
		}
		return partsBetween(before.project, JSON.parse(projectText()), where().scene);
	}

	async function playChanges() {
		const found = await different();
		if (found) send({ kind: "playParts", scene: found.scene, parts: found.parts.flat() });
		else note(say("No clip is different", "Tidak ada klip yang berbeda"));
	}

	async function look(seat, id) {
		const since = lastOpen()[id];
		isOpen(id);
		if (!since) return;
		const { changes, version: from } = await post("review.since", { since });
		if (!(changes > 0) || seat !== sharedSeat()) return;
		version = from;
		before = null;
		// As many as are played: a note is no change of the film, and two changes in one place are one to look at.
		const found = await different();
		if (seat !== sharedSeat()) return;
		const count = found?.parts.length ?? 0;
		line.textContent = count
			? say(`The AI changed ${count === 1 ? "1 place" : `${count} places`} while you were away`, `AI mengubah ${count} bagian selama kamu pergi`)
			: say("The AI was here while you were away. No clip is different", "AI bekerja selama kamu pergi. Tidak ada klip yang berubah");
		const said = saidSince(JSON.parse(projectText()), since);
		if (said.length) {
			const words = said.length === 1 ? `"${short(said[0])}"` : say(`${said.length} notes`, `${said.length} catatan`);
			line.textContent = count ? `${line.textContent}. ${say("It wrote", "Katanya")}: ${words}` : say(`The AI wrote to you: ${words}`, `AI menulis untukmu: ${words}`);
		}
		play.hidden = !count;
		each.hidden = !changedSince(before.text);
		each.textContent = say("Clip by clip", "Per klip");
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
	each.addEventListener("click", () => {
		shut();
		changes();
	});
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
