// Small copies of large videos, which the server makes (server/media-http.js): one card offers them once, and from
// the menu of the preview it is where they are turned on and off.
import { corner } from "./aside.js";
import { onFrame, send } from "./bridge.js";
import { media } from "./media.js";
import { serverRoot } from "./projects.js";
import { inWords, refusedFor } from "./refusals.js";
import { sign } from "./signs.js";
import { say, sizeOf } from "./words.js";

/** More pixels than this is a large video. */
const LARGE = 1920 * 1080;
/** The server goes on by itself a minute after the last word. */
const PAUSE = 60;
const isLarge = ({ what, width, height }) => what === "video" && width * height > LARGE;
const note = (text) => send({ kind: "note", text });

/** Asks the server. Null for a project that is edited alone. */
async function ask(fields = {}) {
	const address = serverRoot("media");
	if (!address) return null;
	const response = await fetch(address, { method: "POST", body: JSON.stringify({ do: "small", ...fields }) });
	const answer = await response.json();
	if (!answer.ok) throw refusedFor(answer.why);
	return answer;
}

let rests = 0;
/** Whether something that needs the whole computer runs, like an export. */
export const copiesRest = () => rests > 0;
/** Nothing is made until the function this answers is called, by everybody who asked. */
export function pauseCopies() {
	const tell = (pause) => ask({ pause }).catch(() => {});
	rests++;
	tell(PAUSE);
	const timer = setInterval(tell, (PAUSE / 2) * 1000, PAUSE);
	return () => {
		clearInterval(timer);
		if (!--rests) tell(0);
	};
}

function offer({ files, seconds, bytes }) {
	const minutes = Math.max(1, Math.round(seconds / 60));
	return say(
		`Make small copies of ${files} large ${files === 1 ? "video" : "videos"} for smooth playing? About ${minutes} ${minutes === 1 ? "minute" : "minutes"}, ${sizeOf(bytes)}.`,
		`Buat salinan kecil dari ${files} video besar supaya lancar diputar? Sekitar ${minutes} menit, ${sizeOf(bytes)}.`,
	);
}

function state({ on, files, bytes, left }) {
	const there = files ? say(`Small copies: ${files}, ${sizeOf(bytes)}.`, `Salinan kecil: ${files}, ${sizeOf(bytes)}.`) : "";
	if (left) return `${there} ${say(`Making ${left}.`, `Sedang dibuat: ${left}.`)}`.trim();
	return there || (on ? say("Large videos get small copies.", "Video besar dibuatkan salinan kecil.") : say("Small copies of large videos play smoothly.", "Salinan kecil dari video besar lancar diputar."));
}

/** Answers what opens the card. */
export function smallCard(surface) {
	const line = Object.assign(document.createElement("p"), { className: "text" });
	line.setAttribute("role", "status");
	const buttons = Object.assign(document.createElement("div"), { className: "buttons" });
	const close = Object.assign(document.createElement("button"), { type: "button", className: "signed" });
	close.append(sign("close"));
	const card = Object.assign(document.createElement("section"), { id: "small", hidden: true });
	card.append(line, close, buttons);
	corner().append(card);

	const shut = () => {
		const had = card.contains(document.activeElement);
		card.hidden = true;
		if (had) surface.focus({ preventScroll: true });
	};
	const press = async (fields, stays) => {
		try {
			const now = await ask(fields);
			if (stays && now) show(now);
			else shut();
		} catch (error) {
			note(error.message);
		}
	};
	const button = (label, does, main) => {
		const made = Object.assign(document.createElement("button"), { type: "button", textContent: label, className: main ? "go" : "" });
		made.addEventListener("click", does);
		return made;
	};

	function show(now) {
		const { on, chosen, files, here, why } = now;
		const offers = !on && here?.files > 0;
		card.ariaLabel = say("Small copies", "Salinan kecil");
		close.ariaLabel = say("Close", "Tutup");
		line.textContent = inWords(why) ?? (offers ? offer(here) : state(now));
		const row = [];
		if (files) row.push(button(say("Delete them", "Hapus"), () => press({ on: false, clear: true }, true)));
		if (on) row.push(button(say("Turn off", "Matikan"), () => press({ on: false }, true)));
		else if (!why) {
			if (!chosen && offers) row.push(button(say("No", "Tidak"), () => press({ on: false })));
			row.push(button(offers ? say("Make them", "Buat") : say("Turn on", "Nyalakan"), () => press({ on: true }, chosen || !offers), true));
		}
		buttons.replaceChildren(...row);
		card.hidden = false;
	}

	/** Whether nobody has to be asked any more while this page lives. */
	let offered = false;
	let seen = -1;
	onFrame(() => {
		if (seen === media.changes) return;
		seen = media.changes;
		if (!card.hidden) {
			ask().then((now) => (now && !card.hidden ? show(now) : shut()), shut);
			return;
		}
		if (offered || !serverRoot("media") || !media.all().some(isLarge)) return;
		offered = true;
		ask().then(
			(now) => {
				if (!now || now.chosen || now.why) return;
				if (now.here?.files > 0) show(now);
				else offered = false;
			},
			(error) => console.info(`No small copies: ${error.message}`),
		);
	});
	card.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		event.stopPropagation();
		shut();
	});
	close.addEventListener("click", shut);

	return () =>
		ask().then(
			(now) => {
				if (!now) return note(say("The files of this project are only in this browser.", "File proyek ini hanya ada di browser ini."));
				show(now);
				buttons.lastElementChild?.focus();
			},
			(error) => note(error.message),
		);
}
