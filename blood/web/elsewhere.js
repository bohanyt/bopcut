// The files that a project plays from another disk (server/elsewhere.js): what the first page says of them, the press that
// copies them into the project, and how far that is. The bin of an open project does the same (elsewhere-bin.js).
import { inWords } from "./refusals.js";
import { say, sizeOf } from "./words.js";

const at = (query = "") => new URL(`../elsewhere${query}`, import.meta.url);

/** Asks the server, or tells it something. What it answers has `why` when it did not work, in the words of the page. */
export async function askElsewhere(query, message) {
	const asked = fetch(at(query), message ? { method: "POST", body: JSON.stringify(message) } : { cache: "no-store" });
	const answer = await asked.then((response) => response.json()).catch(() => ({ ok: false }));
	return answer.why ? { ...answer, why: inWords(answer.why) } : answer.ok ? answer : { why: say("The editor does not answer", "Editornya tidak menjawab") };
}

/** Hears how far the copying of a project is, `hear({ files, bytes, done, copied })`, until it is over. Answers what lies there still. */
async function follow(id, hear) {
	const response = await fetch(at(`?follow=${encodeURIComponent(id)}`)).catch(() => null);
	let last = {};
	let rest = "";
	try {
		const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			const lines = (rest + value).split("\n");
			rest = lines.pop();
			for (const line of lines) if ((last = JSON.parse(line)).ok === undefined) hear(last);
		}
	} catch {
		// The editor ended.
	}
	return last.ok ? { ...last, ...(last.why && { why: inWords(last.why) }) } : askElsewhere(`?project=${encodeURIComponent(id)}`);
}

const shareOf = ({ copied, bytes }) => `${bytes ? Math.min(99, Math.floor((copied / bytes) * 100)) : 0}%`;
/** What a line says, and what its button does next. */
export const textOf = ({ bytes, copying }) => (copying ? say(`Copying… ${shareOf(copying)}`, `Menyalin… ${shareOf(copying)}`) : say(`On another disk: ${sizeOf(bytes)}`, `Di disk lain: ${sizeOf(bytes)}`));
export const pressOf = ({ copying }) => (copying ? say("Stop", "Berhenti") : say("Copy the files here", "Salin filenya ke sini"));

/**
 * What is known of projects, by their ids. The server copies one project after the other, and the page follows that one
 * alone: each that is followed keeps one of the few connections that a browser has for all of its pages.
 * `changed(id)` is called when it is another, `over(id, why)` when a copying ended: with why not all is here, or with nothing.
 */
export function watching(changed, over) {
	const known = new Map();
	let isFollowing = false;
	const learn = (id, now) => {
		const { files, bytes, copying } = now;
		if (files || copying) known.set(id, { files, bytes, copying });
		else known.delete(id);
		changed(id);
		if (copying && !isFollowing) watch();
	};
	/** The one that is being copied, or the first that waits. */
	const next = () => {
		const all = [...known].filter(([, { copying }]) => copying);
		return (all.find(([, { copying }]) => !copying.waits) ?? all[0])?.[0];
	};
	const watch = async () => {
		isFollowing = true;
		// All that are known by now.
		await null;
		for (let id = next(); id; id = next()) {
			const last = await follow(id, (copying) => {
				known.set(id, { ...known.get(id), copying });
				changed(id);
			});
			// The line was cut and not the work: not at once again.
			if (last.copying) await new Promise((done) => setTimeout(done, 2000));
			learn(id, last);
			if (!last.copying) over(id, last.why ?? "", !last.files);
			// Which one comes now, the server knows. Another page may have stopped one.
			for (const [other, { copying }] of known) if (copying && other !== id) await ask(other);
		}
		isFollowing = false;
	};
	const ask = async (id) => {
		const now = await askElsewhere(`?project=${encodeURIComponent(id)}`);
		if (!now.ok) return;
		learn(id, now);
		// A small one may have come and gone.
		if (!now.copying) over(id, now.why ?? "", !now.files);
	};
	return {
		known,
		learn,
		async press(id) {
			const isOn = !!known.get(id)?.copying;
			const answer = await askElsewhere("", isOn ? { stop: id } : { copy: id });
			if (!answer.ok) return over(id, answer.why, false);
			learn(id, answer);
			if (!isOn && !answer.copying) over(id, answer.why ?? "", !answer.files);
		},
	};
}

/** On the first page. `tell` says a line on top, `nameOf(id)` is what a project is called, and `again` draws the list anew. */
export function elsewhereOn({ tell, nameOf, again }) {
	/** The lines that stand there now: a text and a button of each project. */
	const lines = new Map();
	/** Those that were known when the list was drawn last. */
	let drawn = new Set();
	const fill = (id) => {
		const [now, line] = [watched.known.get(id), lines.get(id)];
		if (now && line) [line.text.textContent, line.press.textContent] = [textOf(now), pressOf(now)];
	};
	const watched = watching(
		// The list keeps its place while a number changes.
		(id) => (watched.known.has(id) === drawn.has(id) ? fill(id) : again()),
		(id, why, isAll) => (why ? tell(`${nameOf(id)}: ${why}`) : isAll && tell(say(`${nameOf(id)}: all its files are here now.`, `${nameOf(id)}: semua filenya sudah di sini.`))),
	);
	let isLooking = false;
	return {
		async look() {
			if (isLooking) return;
			isLooking = true;
			const { projects } = await askElsewhere("");
			isLooking = false;
			if (!projects) return;
			for (const id of watched.known.keys()) if (!projects[id]) watched.learn(id, {});
			for (const [id, now] of Object.entries(projects)) watched.learn(id, now);
		},
		/** The list is drawn anew: its lines are made again. */
		clear() {
			lines.clear();
			drawn = new Set(watched.known.keys());
		},
		/** The line of a project with files on another disk, or null. */
		lineOf({ id }) {
			if (!watched.known.has(id)) return null;
			const [text, press] = [document.createElement("span"), document.createElement("button")];
			Object.assign(press, { type: "button", className: "plain" });
			press.addEventListener("click", async () => {
				press.disabled = true;
				await watched.press(id);
				press.disabled = false;
			});
			lines.set(id, { text, press });
			fill(id);
			const line = document.createElement("div");
			line.className = "changed";
			line.append(text, press);
			return line;
		},
	};
}
