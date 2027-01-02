// The edits of an AI that wait for the person (`Laid.staged`, review/README.md): a list under the button of the header
// that counts them. A press on one plays its part of the film, and each is kept or rejected there. A rejected one that
// could not be taken out stays in the list, and says why it is still in the film.
import { send } from "./bridge.js";
import { post, rejectEdit } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

/** Ticks a second. */
const SECOND = 120000;

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const clock = (ticks) => {
	const whole = Math.floor(ticks / SECOND);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/** Why the edits that were rejected here are still in the film, by their note. */
const stays = new Map();
const STAYS = {
	changed: () => say("Still in the video: the same was changed after it", "Masih ada di video: bagian yang sama sudah diubah setelahnya"),
	unknown: () => say("Still in the video until the AI takes it back", "Masih ada di video sampai AI membatalkannya"),
};

/** The person's answer to the edit of this note. */
export async function answerEdit(keep, scene, id) {
	try {
		if (keep) return void (await post("review.keep", { scene, note: id, person: true }));
		const how = await rejectEdit(scene, id);
		if (how === "back") return void note(say("Rejected and taken out of the video", "Ditolak dan dikeluarkan dari video"));
		stays.set(id, how);
		note(`${say("Rejected", "Ditolak")}. ${STAYS[how]()}`);
	} catch (error) {
		note(error.message);
	}
}

/** Answers `{ show(staged), open() }`. */
export function waitingCard(surface) {
	const title = make("h2");
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const list = make("ul");
	const card = make("section", { id: "waiting", hidden: true }, title, close, list);
	document.body.append(card);
	let staged = [];
	let shown = "";

	const shut = () => {
		const had = card.contains(document.activeElement);
		card.hidden = true;
		if (had) surface.focus({ preventScroll: true });
	};

	function line({ scene, note: id, text, from, to, rejected }) {
		const name = text || say("An edit", "Sebuah editan");
		const play = make("button", { type: "button", className: "part", ariaLabel: `${say("Play", "Putar")}: ${name}, ${clock(from)}` }, sign("play"), make("span", { className: "label", textContent: name }), make("span", { className: "side", textContent: clock(from) }));
		play.addEventListener("click", () => send({ kind: "playParts", scene, parts: [from, to] }));
		const answer = (label, does, isMain = false) => {
			const button = make("button", { type: "button", textContent: label, ariaLabel: `${label}: ${name}`, className: isMain ? "go" : "" });
			button.addEventListener("click", does);
			return button;
		};
		if (!rejected)
			return make("li", {}, play, make("div", { className: "buttons" }, answer(say("Reject", "Tolak"), () => answerEdit(false, scene, id)), answer(say("Keep", "Pakai"), () => answerEdit(true, scene, id), true)));
		const why = make("p", {}, make("b", { textContent: say("Rejected", "Ditolak") }), ` ${STAYS[stays.get(id) ?? "unknown"]()}`);
		const done = () => post("review.reject", { scene, note: id, person: true, undone: true }).catch((error) => note(error.message));
		return make("li", { className: "rejected" }, play, why, make("div", { className: "buttons" }, answer(say("Off the list", "Hapus dari daftar"), done), answer(say("Keep after all", "Pakai saja"), () => answerEdit(true, scene, id))));
	}

	function draw() {
		const lang = document.documentElement.lang;
		const now = JSON.stringify([lang, staged, [...stays]]);
		if (now === shown) return;
		shown = now;
		title.textContent = staged.some(({ rejected }) => !rejected) ? say("Edits to check", "Editan yang perlu dicek") : say("Rejected edits", "Editan yang ditolak");
		card.ariaLabel = title.textContent;
		close.ariaLabel = say("Close", "Tutup");
		const had = list.contains(document.activeElement);
		list.replaceChildren(...staged.map(line));
		if (had) list.querySelector("button")?.focus({ preventScroll: true });
	}

	/** Under its button. */
	function stand() {
		const box = document.querySelector('#head [data-key="waiting"]')?.getBoundingClientRect();
		if (!box) return;
		card.style.top = `${box.bottom + 6}px`;
		card.style.right = `${Math.max(12, innerWidth - box.right)}px`;
	}

	close.addEventListener("click", shut);
	card.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		event.stopPropagation();
		shut();
	});
	window.addEventListener("resize", () => card.hidden || requestAnimationFrame(stand));

	return {
		show(now) {
			staged = now;
			if (card.hidden) return;
			if (!staged.length) return shut();
			draw();
			stand();
		},
		open() {
			if (!card.hidden) return shut();
			draw();
			card.hidden = false;
			stand();
			list.querySelector("button")?.focus({ preventScroll: true });
		},
	};
}
