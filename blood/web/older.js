// The projects of the editor before this one, on the first page: a place of their own, one press to bring one here, and a
// line on those here that changed there since. The server looks for them (server/older.js); this only asks it when the page
// opens or comes to the front.
import { askFolder } from "./home-asks.js";
import { lengthOf } from "./project-facts.js";
import { inWords } from "./refusals.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const button = (textContent, does, className = "plain") => {
	const made = make("button", { type: "button", className, textContent });
	made.addEventListener("click", () => does(made));
	return made;
};
/** So many stand there before one asks for all. */
const FIRST = 4;
const FOLDED = "editor.older-folded";

/** Asks the server, or tells it something. With `waits` it looks for that editor to the end first. What it answers has `why` when it did not work, in the words of the page. */
export async function askOlder(message, waits = false) {
	const asked = fetch(new URL(`../older${waits ? "?waits=1" : ""}`, import.meta.url), message ? { method: "POST", body: JSON.stringify(message) } : { cache: "no-store" });
	const answer = await asked.then((response) => response.json()).catch(() => ({ ok: false }));
	return answer.ok ? answer : { code: answer.code, why: inWords(answer.why) ?? say("bopcut doesn't answer. Is it still running?", "bopcut tidak menjawab. Masih jalan?") };
}

/** Lets the person say where the older editor keeps its things. Answers as `askOlder`, and null when they did not. */
export async function chooseOlder() {
	const title = say("The folder of the older editor", "Folder editor lama");
	const answer = await askOlder({ choose: true, title });
	if (answer.code !== "none") return answer.chosen === false ? null : answer;
	const path = await askFolder(title);
	return path ? askOlder({ open: path }) : null;
}

/** `place` is the section on the page, `dayOf` writes a day, `tell` says a line on top, and `again` brings the list of projects anew. */
export function olderOn(place, { dayOf, tell, again }) {
	let there = { folders: [], projects: [], newer: {} };
	let [seen, query, isHidden, isAll, isBusy, isLooking, hasArchived] = ["", "", false, false, false, false, false];
	const line = make("p", { className: "line" });
	line.setAttribute("role", "status");

	const bring = async (folder, from) => {
		if (isBusy) return;
		isBusy = true;
		place.ariaBusy = "true";
		const label = from.querySelector(".bring");
		const was = label.textContent;
		label.textContent = say("Bringing it here…", "Dibawa ke sini…");
		line.textContent = "";
		const answer = await askOlder({ take: folder });
		isBusy = false;
		place.ariaBusy = "false";
		label.textContent = was;
		if (answer.why) line.textContent = answer.why;
		else location.href = `web/?shared=${encodeURIComponent(answer.id)}${answer.wanted ? "&fonts=1" : ""}`;
	};

	function row({ folder, name: called, changed, seconds, damaged }) {
		const name = called || say("A project without a name", "Proyek tanpa nama");
		const room = make("span", { className: "room" }, sign("film"));
		const image = make("img", { alt: "", loading: "lazy", decoding: "async", draggable: false });
		image.addEventListener("error", () => image.remove());
		image.src = `older?picture=${encodeURIComponent(folder)}&v=${Date.parse(changed)}`;
		room.append(image);
		const isLost = damaged === "";
		const state = isLost ? [say("Damaged there, with no earlier version", "Rusak di sana, tanpa versi sebelumnya")] : damaged ? [say(`Damaged there. Its version of ${dayOf(damaged)} comes`, `Rusak di sana. Yang dibawa versi ${dayOf(damaged)}`)] : [dayOf(changed)];
		const about = [...state, ...(seconds > 0 && !isLost ? [lengthOf(seconds)] : [])].join(" · ");
		const what = [room, make("span", { className: "what" }, make("b", { textContent: name, title: name }), make("small", { textContent: about, title: about }))];
		if (isLost) return make("li", {}, make("div", { className: "lost" }, ...what));
		const one = make("button", { type: "button", title: name }, ...what, make("span", { className: "bring", textContent: say("Bring here", "Bawa ke sini") }));
		one.addEventListener("click", () => bring(folder, one));
		return make("li", {}, one);
	}

	function draw() {
		const found = (all = []) => all.filter(({ name }) => name.toLowerCase().includes(query));
		const archived = found(there.archived);
		const shown = [...found(there.projects), ...(hasArchived || query ? archived : [])];
		const isKnown = there.folders.length > 0;
		place.hidden = isHidden || (isKnown ? !shown.length && !archived.length : !!query);
		place.classList.toggle("quiet", !isKnown);
		if (place.hidden) return;
		if (!isKnown) {
			// One that lies elsewhere: the person knows where.
			const choose = async (from) => {
				from.disabled = true;
				const answer = await chooseOlder();
				from.disabled = false;
				line.textContent = answer?.why ?? "";
				if (answer && !answer.why) take(answer);
			};
			return place.replaceChildren(button(say("Bring projects from the older editor", "Bawa proyek dari editor lama"), choose, "link"), line);
		}
		const count = shown.length > FIRST && !isAll && !query ? FIRST : shown.length;
		const list = make("ul", {}, ...shown.slice(0, count).map(row));
		const more = count < shown.length ? [button(say(`Show all (${shown.length})`, `Lihat semua (${shown.length})`), () => {
			isAll = true;
			draw();
			place.querySelectorAll("li button")[FIRST]?.focus();
		})] : [];
		if (archived.length && !hasArchived && !query) more.push(button(say(`Show archived (${archived.length})`, `Lihat arsip (${archived.length})`), () => {
			const at = place.querySelectorAll("li").length;
			hasArchived = isAll = true;
			draw();
			(place.querySelectorAll("li")[Math.max(at, shown.length)] ?? place).querySelector("button")?.focus();
		}));
		const box = make("details", { open: !!query || localStorage.getItem(FOLDED) !== "yes" }, make("summary", {}, make("h2", { textContent: say("Still in the older editor", "Masih di editor lama") }), make("span", { textContent: shown.length })), list, ...more, line);
		box.firstChild.addEventListener("click", () => localStorage.setItem(FOLDED, box.open ? "yes" : "no"));
		place.replaceChildren(box);
	}

	/** Takes what the server said. Who comes back to the same keeps the place. */
	function take({ seeking: _, ...answer }) {
		const now = JSON.stringify(answer);
		if (now === seen) return;
		const lines = JSON.stringify(there.newer);
		[seen, there] = [now, answer];
		line.textContent = "";
		draw();
		if (JSON.stringify(there.newer) !== lines) again();
	}

	return {
		async look() {
			// A folder on a network that is away answers late: one look at a time.
			if (isLooking) return;
			isLooking = true;
			const answer = await askOlder();
			if (!answer.why && !isBusy) take(answer);
			// It is looked for on this computer, which takes a moment: what is known stands there already.
			if (answer.seeking) {
				const last = await askOlder(null, true);
				if (!last.why && !isBusy) take(last);
			}
			isLooking = false;
		},
		/** What the search and the views of the page leave of it. */
		show(words, hidden) {
			if (words === query && hidden === isHidden) return;
			[query, isHidden] = [words, hidden];
			draw();
		},
		/** The line of a project that changed there since, or null. What the press does stands on it. */
		lineOf({ id, name }) {
			const newer = there.newer[id];
			if (!newer) return null;
			const does = async (from) => {
				from.disabled = true;
				const answer = await askOlder({ take: newer.of, newer: true, label: say("Before the newer one of the older editor", "Sebelum yang lebih baru dari editor lama") });
				from.disabled = false;
				if (answer.why) return tell(`${name}: ${answer.why}`);
				tell(answer.made === "over" ? say(`${name}: this is the newer one now. The one before is under its versions.`, `${name}: sekarang yang lebih baru. Yang sebelumnya ada di versinya.`) : say(`"${answer.name ?? name}" is in the list now.`, `"${answer.name ?? name}" sekarang ada di daftar.`));
				delete there.newer[id];
				seen = "";
				again(true);
			};
			return make("div", { className: "changed" }, make("span", { textContent: say("Newer in the older editor", "Ada yang lebih baru di editor lama") }), button(newer.edited ? say("Add it beside this", "Tambah di sampingnya") : say("Update", "Update"), does));
		},
	};
}
