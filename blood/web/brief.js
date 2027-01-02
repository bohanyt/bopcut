// The brief: what the person wants to make and what to use for it, in the place for AI. An agent reads it first. The
// server keeps it (server/brief.js) a moment after it was typed, and tells when somebody else wrote in it.
import { holdClose } from "./before-close.js";
import { projectText } from "./bridge.js";
import { media } from "./media.js";
import { isShared, onBrief, openId, serverRoot } from "./projects.js";
import { sign } from "./signs.js";
import { holdUpdate } from "./updates.js";
import { say } from "./words.js";

/** So long after the last letter it is kept, in milliseconds. */
const LATER = 800;
/** Room for new sources (MOST_SOURCES in server/brief.js). */
const MOST = 200;
const KINDS = [
	["link", () => "Link"],
	["file", () => "File"],
	["document", () => say("Document", "Dokumen")],
	["note", () => say("Note", "Catatan")],
];
const nameOf = (kind) => KINDS.find(([one]) => one === kind)?.[1]() ?? kind;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** What waits for an agent in the notes of a project: those of the person that are open, and edits they rejected. */
export function waitingNotes(text) {
	const notes = (JSON.parse(text).scenes ?? []).flatMap(({ bookmarks }) => bookmarks ?? []).filter(({ note, resolved }) => note?.trim() && !resolved);
	return { open: notes.filter(({ author, review }) => author !== "agent" && !review).length, rejected: notes.filter(({ review }) => review === "rejected").length };
}

/** What a person says to their agent: where it is, and to read this first. */
export const startWords = (at, { id, name }) =>
	say(`Work on my project "${name}" (${id}) in bopcut. ${at}/agent tells you how. Read the brief first: {"do":"brief.read"}`, `Kerjakan proyekku "${name}" (${id}) di bopcut. Caranya ada di ${at}/agent. Baca brief-nya dulu: {"do":"brief.read"}`);
export function notesWords(at, { id, name }, { open, rejected }) {
	const lines = [say(`This is about my project "${name}" (${id}) in bopcut. ${at}/agent tells you how.`, `Ini soal proyekku "${name}" (${id}) di bopcut. Caranya ada di ${at}/agent.`)];
	if (open) lines.push(say(`Do what my ${open === 1 ? "open note asks" : `${open} open notes ask`}, and answer each.`, `Kerjakan ${open} catatanku yang masih terbuka, dan balas satu-satu.`));
	if (rejected) lines.push(say(`I rejected ${rejected === 1 ? "an edit" : `${rejected} edits`} of yours: take ${rejected === 1 ? "it" : "them"} back.`, `Aku menolak ${rejected} editanmu: batalkan.`));
	return lines.join(" ");
}

/** The sources in the page once an answer came: the person's list as it is now, and after it what they have not seen. */
export function joined(now, sent, answered) {
	const seen = new Set([...now, ...sent].map(({ id }) => id));
	const known = new Map(answered.map((one) => [one.id, one]));
	return [...now.map((one) => known.get(one.id) ?? one), ...answered.filter(({ id }) => !seen.has(id))];
}

/** Answers `{ box, show(isOpen) }`. */
export function briefPanel() {
	/** What the page shows, and what the server had when it was heard last. */
	const here = { of: "", at: null, goal: "", sources: [], began: "", base: 0, there: false, theirs: null, state: "" };
	let kind = "link";
	let timer = 0;
	/** Counts what the person changed, to know whether an answer has all of it. */
	let turn = 0;
	let kept = 0;
	let isOpen = false;
	/** The request that is on its way. The next one waits for it, as it goes by what that one answers. */
	let busy = null;
	/** What was typed in other projects and is not kept yet, by project: the person finds it there again. */
	const unsent = new Map();

	const goalName = make("label", { htmlFor: "brief-goal" });
	const goal = make("textarea", { id: "brief-goal", rows: 4, maxLength: 20000 });
	const state = make("p", { className: "quiet" });
	state.setAttribute("role", "status");
	const theirs = make("p", { className: "theirs" });
	const take = make("button", { type: "button" });
	const mine = make("button", { type: "button" });
	const other = make("div", { className: "other", hidden: true }, make("p"), theirs, make("div", { className: "row" }, take, mine));
	other.setAttribute("role", "alert");
	const copyStart = make("button", { type: "button" });
	const copyNotes = make("button", { type: "button", hidden: true });
	const heading = make("h3");
	const none = make("p", { className: "quiet" });
	const list = make("ul");
	const kinds = make("div", { className: "kinds" });
	kinds.setAttribute("role", "radiogroup");
	const add = make("button", { type: "submit" });
	const wanted = make("div", { className: "row" });
	const remark = make("input", { type: "text", hidden: true, maxLength: 2000 });
	const more = make("button", { type: "button", className: "plain" });
	const full = make("p", { className: "quiet", hidden: true });
	const form = make("form", {}, kinds, wanted, full, remark, more);
	const box = make("section", { id: "brief", hidden: true }, goalName, goal, state, other, make("div", { className: "row" }, copyStart, copyNotes), heading, none, list, form);
	/** The field for the value of a new source: another one for a file and for a document. */
	let value = null;

	const project = () => ({ id: openId(), name: document.title });

	function draw() {
		goalName.textContent = say("What do you want to make?", "Mau bikin apa?");
		goal.placeholder = say("For example: part 3 of the series, about a minute, same style as part 1, end on the price question.", "Contoh: part 3 dari seri, sekitar satu menit, gaya sama dengan part 1, tutup dengan pertanyaan soal harga.");
		if (goal.value !== here.goal) goal.value = here.goal;
		goal.disabled = !here.there;
		state.hidden = here.theirs !== null;
		state.textContent = {
			saving: say("Saving…", "Menyimpan…"),
			saved: say("Saved. Your AI sees it on its next read.", "Tersimpan. AI kamu melihatnya saat membaca lagi."),
			failed: say("Could not save. It tries again on the next change.", "Gagal menyimpan. Dicoba lagi di perubahan berikutnya."),
			away: say("The brief can't be read now.", "Brief-nya sedang tidak bisa dibaca."),
		}[here.state] ?? say("Your AI reads this first when it works on this project.", "AI kamu membaca ini pertama kali saat mengerjakan proyek ini.");
		other.hidden = here.theirs === null;
		other.firstChild.textContent = say("This was changed elsewhere while you were typing. What is saved now:", "Isian ini diubah di tempat lain saat kamu mengetik. Yang tersimpan sekarang:");
		theirs.textContent = here.theirs || say("(empty)", "(kosong)");
		take.textContent = say("Use the saved one", "Pakai yang tersimpan");
		mine.textContent = say("Keep mine", "Tetap pakai punyaku");
		heading.textContent = say("Sources", "Sumber");
		none.textContent = say("No sources yet: add links, documents or notes your AI should use.", "Belum ada sumber: tambahkan link, dokumen, atau catatan yang perlu dipakai AI kamu.");
		none.hidden = here.sources.length > 0;
		list.ariaLabel = heading.textContent;
		list.replaceChildren(...here.sources.map(line));
		drawForm();
	}

	function line(source) {
		const about = make("p", { className: "quiet", textContent: nameOf(source.kind) }, ...(source.by === "agent" ? [make("b", { textContent: "AI" })] : []));
		const isLink = source.kind === "link" && /^https?:\/\//.test(source.value);
		const what = isLink ? make("a", { href: source.value, target: "_blank", rel: "noreferrer", textContent: source.value }) : make("p", { className: "value", textContent: source.value });
		const away = make("button", { type: "button", className: "signed", ariaLabel: `${say("Remove source", "Hapus sumber")}: ${source.value.slice(0, 60)}` }, sign("close"));
		away.addEventListener("click", () => changed({ sources: here.sources.filter((one) => one !== source) }));
		return make("li", {}, make("div", {}, about, what, ...(source.note ? [make("p", { className: "quiet", textContent: source.note })] : [])), away);
	}

	function drawForm() {
		kinds.ariaLabel = say("Kind of source", "Jenis sumber");
		kinds.replaceChildren(
			...KINDS.map(([key, name]) => {
				const button = make("button", { type: "button", textContent: name() });
				button.role = "radio";
				button.ariaChecked = String(key === kind);
				button.addEventListener("click", () => {
					kind = key;
					value = null;
					drawForm();
					kinds.querySelector('[aria-checked="true"]').focus();
				});
				return button;
			}),
		);
		value ??= fieldFor(kind);
		value.ariaLabel = nameOf(kind);
		add.textContent = say("Add source", "Tambah sumber");
		wanted.className = kind === "document" ? "row low" : "row";
		if (value.parentElement !== wanted) wanted.replaceChildren(value, add);
		const isFull = here.sources.length >= MOST;
		full.hidden = !isFull;
		full.textContent = say("The brief is full. Remove some sources to add more.", "Brief sudah penuh. Hapus beberapa sumber untuk menambah.");
		add.disabled = isFull || !here.there || !value.value?.trim();
		remark.ariaLabel = say("Remark", "Keterangan");
		remark.placeholder = say("Remark, for example: only 12:30–14:00", "Keterangan, contoh: hanya 12:30–14:00");
		more.textContent = say("+ remark", "+ keterangan");
		more.hidden = !remark.hidden;
	}

	function fieldFor(kind) {
		if (kind === "file") {
			const names = [...new Set(media.all().map(({ info }) => info.name))];
			if (!names.length) return make("p", { className: "quiet", textContent: say("This project has no files yet: import some under Media first.", "Proyek ini belum punya file: impor dulu di Media.") });
			return make("select", {}, make("option", { value: "", textContent: say("Choose a file of this project", "Pilih file dari proyek ini") }), ...names.map((name) => make("option", { value: name, textContent: name })));
		}
		if (kind === "document") return make("textarea", { rows: 3, maxLength: 50000, placeholder: say("Paste the text of an article, a transcript or your notes.", "Tempel teks artikel, transkrip, atau catatanmu.") });
		return make("input", { type: "text", maxLength: 50000, placeholder: kind === "link" ? "https://…" : say("Something your AI should know or use", "Hal yang perlu diketahui atau dipakai AI kamu") });
	}

	/** Takes in what an answer of the server has. */
	function took({ goal, sources, updated }) {
		Object.assign(here, { goal, sources, began: goal, base: updated, there: true, theirs: null });
	}

	async function read() {
		const of = openId();
		if (here.of !== of) {
			clearTimeout(timer);
			if (turn !== kept) void leave({ ...here });
			Object.assign(here, { of, at: serverRoot("brief"), goal: "", sources: [], began: "", base: 0, there: false, theirs: null, state: "", ...unsent.get(of) });
			turn = unsent.has(of) ? 1 : 0;
			kept = 0;
			unsent.delete(of);
			value = null;
			draw();
			warn();
			if (turn) return keep();
		}
		// What is typed is kept first, and its answer has what came from elsewhere.
		if (!here.at || turn !== kept) return;
		try {
			const answer = await (await fetch(here.at, { cache: "no-store" })).json();
			// Another project was opened meanwhile, or something typed.
			if (here.of !== of || turn !== kept) return;
			if (!answer.ok) throw Error(answer.why);
			took(answer);
			if (here.state === "away") here.state = "";
		} catch (error) {
			console.info(`The brief: ${error.message}`);
			if (here.of !== of) return;
			here.state = "away";
		}
		draw();
	}

	/** Another project is opened while this one has something that is not kept: it is sent, and waits here when that fails. */
	async function leave(old) {
		const { of, at, goal, sources } = old;
		const waiting = { goal, sources, began: old.began, base: old.base, there: true };
		unsent.set(of, waiting);
		warn();
		// The other choice is the person's: it is asked again when they are back.
		if (!at || old.theirs !== null) return;
		await busy;
		if (unsent.get(of) !== waiting) return;
		const { began, base } = waiting;
		try {
			const answer = await (await fetch(at, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal, sources, base, began }) })).json();
			if (answer.ok && !answer.other && unsent.get(of) === waiting) unsent.delete(of);
		} catch (error) {
			console.info(`The brief: ${error.message}`);
		}
		warn();
	}

	holdClose("typed", () => unsent.size > 0 || turn !== kept, () => void keep());
	const stays = (event) => event.preventDefault();
	let letGo = null;
	/** Asks before the page closes, while something typed could not be kept, and an update waits for it. What is only on its way goes along (`pagehide`). */
	function warn() {
		if (unsent.size || (turn !== kept && (here.state === "failed" || here.theirs !== null))) {
			addEventListener("beforeunload", stays);
			letGo ??= holdUpdate("typed");
		} else {
			removeEventListener("beforeunload", stays);
			letGo?.();
			letGo = null;
		}
	}

	/** `isLeaving`: the page goes, and the request has to outlive it. */
	async function keep(isLeaving = false) {
		clearTimeout(timer);
		while (busy && !isLeaving) await busy;
		busy = send(isLeaving);
		await busy;
		busy = null;
	}

	async function send(isLeaving) {
		const address = here.at;
		if (!address || turn === kept || here.of !== openId()) return;
		const [mark, of, sent] = [turn, here.of, here.sources];
		const body = JSON.stringify({ goal: here.goal, sources: sent, base: here.base, began: here.began });
		here.state = "saving";
		if (!isLeaving) draw();
		try {
			// A browser lets go with a page only so much of what is still on its way.
			const answer = await (await fetch(address, { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive: isLeaving && body.length < 60_000 })).json();
			if (here.of !== of) {
				// What waits for that project goes by what this one has kept.
				if (answer.ok && !answer.other && unsent.has(of)) Object.assign(unsent.get(of), { began: answer.goal, base: answer.updated });
				return;
			}
			if (!answer.ok) throw Error(answer.why);
			here.sources = joined(here.sources, sent, answer.sources);
			here.base = answer.updated;
			here.state = "saved";
			if (answer.other) here.theirs = answer.goal;
			else {
				if (turn === mark) {
					kept = turn;
					here.goal = answer.goal;
				}
				here.began = answer.goal;
				here.theirs = null;
			}
		} catch (error) {
			console.info(`The brief: ${error.message}`);
			if (here.of !== of) return;
			here.state = "failed";
		}
		draw();
		warn();
	}

	function changed(what) {
		Object.assign(here, what);
		turn += 1;
		clearTimeout(timer);
		timer = setTimeout(() => keep(), LATER);
		if (what.sources) draw();
	}

	goal.addEventListener("input", () => changed({ goal: goal.value }));
	take.addEventListener("click", () => {
		Object.assign(here, { goal: here.theirs, began: here.theirs, theirs: null });
		changed({});
		draw();
	});
	mine.addEventListener("click", () => {
		Object.assign(here, { began: here.theirs, theirs: null });
		turn += 1;
		keep();
	});
	more.addEventListener("click", () => {
		remark.hidden = false;
		more.hidden = true;
		remark.focus();
	});
	form.addEventListener("input", drawForm);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		if (add.disabled) return;
		const source = { id: crypto.randomUUID().replaceAll("-", ""), kind, value: value.value.trim(), ...(remark.value.trim() && { note: remark.value.trim() }), by: "person" };
		value = null;
		remark.value = "";
		remark.hidden = true;
		changed({ sources: [...here.sources, source] });
		if (kind !== "file") value.focus();
	});
	// What is typed here is no key of the editor.
	box.addEventListener("keydown", (event) => event.key !== "Escape" && event.stopPropagation());

	const copies = (button, name, words) => {
		const calm = () => (button.textContent = name());
		button.addEventListener("click", async () => {
			await keep();
			const text = words();
			try {
				await navigator.clipboard.writeText(text);
				button.textContent = say("Copied", "Tersalin");
				setTimeout(calm, 2000);
			} catch {
				// Not let at the clipboard: shown, so Ctrl+C takes it.
				prompting(button, text);
			}
		});
		return calm;
	};
	let notes = { open: 0, rejected: 0 };
	const calmStart = copies(copyStart, () => say("Copy prompt for AI", "Salin prompt untuk AI"), () => startWords(location.origin, project()));
	const calmNotes = copies(copyNotes, () => say(`Copy notes prompt (${notes.open + notes.rejected})`, `Salin prompt catatan (${notes.open + notes.rejected})`), () => notesWords(location.origin, project(), notes));

	function prompting(button, text) {
		const shown = make("textarea", { value: text, readOnly: true, rows: 3, ariaLabel: button.textContent });
		button.parentElement.after(shown);
		shown.select();
		shown.addEventListener("blur", () => shown.remove(), { once: true });
	}

	function look() {
		if (!isOpen) return;
		notes = waitingNotes(projectText());
		calmStart();
		calmNotes();
		copyNotes.hidden = !(notes.open + notes.rejected);
		read();
	}
	onBrief(look);
	// Who goes over to their agent has it kept before that reads it, and sees what it wrote on coming back.
	window.addEventListener("blur", () => keep());
	window.addEventListener("focus", look);
	window.addEventListener("pagehide", () => keep(true));

	return {
		box,
		/** Whether there can be one: only a server lets an agent in. */
		has: isShared,
		show(now) {
			const isNew = now && (!isOpen || here.of !== openId());
			if (isOpen && !now) keep();
			isOpen = now;
			box.hidden = !now;
			if (!isNew) return;
			draw();
			look();
		},
	};
}
