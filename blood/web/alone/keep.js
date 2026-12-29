// The page without a server keeps the person's work by itself: the open project with its files, in the files that belong
// to this page in the browser (store.js, in a worker). README.md says what is kept when, and what can still be lost.
// With a server none of this is loaded (main.js).
import { newHost, onFrame, onStartedAgain, projectBytes, projectHost, projectText, report, send, shut, wake } from "../bridge.js";
import { media } from "../media.js";
import { cannotOpen, fileNameOf, keptBy, openProject } from "../projects.js";
import { saveAs } from "../save-as.js";
import { say } from "../words.js";
import { hideCard, showCard, workLine } from "./cards.js";
import { besideName } from "./store.js";

/** Milliseconds: a save waits until nothing changed for so long, and no longer than that after the first change. */
const QUIET = [500, 3000];
const MOST = [5000, 20_000];
/** To read the project takes time from the page. The waits are so many times as long, so that it is a fiftieth of it at most. */
const SHARE = [50, 200];
/** Before the id of a project, where the browser keeps what was not saved when the page went. */
const ASIDE = "editor.aside.";
/** Where the browser keeps that the person was told where their work is. */
const TOLD = "editor.told-where";

// The worker ---------------------------------------------------------------------------------------

let worker = null;
const asked = new Map();
let asks = 0;

/** Asks the worker for something of the store. `tell(bytes)` hears how far a copy is. */
function ask(what, args, { tell, transfer = [] } = {}) {
	return new Promise((resolve, reject) => {
		const id = ++asks;
		asked.set(id, { resolve, reject, tell });
		worker.postMessage({ id, what, args }, transfer);
	});
}

const trouble = (kind, why = "") => Object.assign(Error(why || kind), { kind });

function startWorker() {
	worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
	worker.onmessage = ({ data: { id, ok, value, kind, why, bytes } }) => {
		const one = asked.get(id);
		if (bytes !== undefined) return one?.tell?.(bytes);
		asked.delete(id);
		if (ok) one?.resolve(value);
		else one?.reject(trouble(kind, why));
	};
	worker.onerror = (event) => {
		event.preventDefault();
		for (const { reject } of asked.values()) reject(trouble("trouble", event.message ?? ""));
		asked.clear();
	};
}

// The open project ---------------------------------------------------------------------------------

/** A project as this page knows it. */
class Kept {
	/** The number of its last save. */
	n = 0;
	/** When the first change came that is not saved, or 0. */
	since = 0;
	/** A promise while it is being saved. */
	saving = null;
	/** Whether the store has it, or will. */
	isBegun = false;
	/** Why it can't be saved, as the store says it. */
	lost = null;
	/** `{ bytes, type, file, more }` of each file, by its id: `file` is a Blob of it, `more` what a project file said of it. */
	files = new Map();
	/** What came with a project file and is no use here, `[{ path, blob }]`. */
	beside = [];
	/** What was known of files that are not here, as `save` told it. */
	gone = [];
	/** Files that found no room, `{ id, name, file }`, by their id. */
	failed = new Map();
	/** Its copies, one after another. */
	copies = Promise.resolve();

	constructor(id) {
		this.id = id;
	}
}

const newId = () => `here-${crypto.randomUUID().slice(0, 13)}`;
let at = new Kept(newId());
/** What the page showed when it was looked at last. */
let seen = { opened: 0, revision: 0 };
/** While a project of the store is being opened, what the page shows is not to be kept. */
let isOpening = false;
let isHeld = false;
let timer = 0;
/** How many files are on their way into the store, of any project. */
let copying = 0;
/** For the checks and the waits: how long the last look at the project took, in milliseconds, and how many saves there were. */
const cost = { read: 0, saves: 0 };

const within = ([least, most], value) => Math.min(most, Math.max(least, value));

/** Something of the open project is different. */
function changed() {
	const now = performance.now();
	at.since ||= now;
	begin(at);
	soon(Math.min(within(QUIET, cost.read * SHARE[0]), at.since + within(MOST, cost.read * SHARE[1]) - now));
}

function soon(wait) {
	clearTimeout(timer);
	timer = setTimeout(() => {
		// A drag is one change, and it is not over yet.
		if (isHeld) soon(QUIET[0]);
		else save(at);
	}, Math.max(0, wait));
}

/** The first change makes it a project of this browser: the address names it from now on, so that a reload finds it. */
function begin(one) {
	if (one.isBegun) return;
	one.isBegun = true;
	history.replaceState(null, "", `${location.pathname}?here=${one.id}`);
	// Without this the browser may clear it away by itself when the disk gets full. Some ask the person.
	navigator.storage?.persist?.().catch(() => {});
}

/** What the store is told of the files of the open project. */
const filesOf = (one) => [
	...media.all().map(({ info, what, seconds, width, height, silent, credit, font, role, sounds }) => {
		const { bytes = null, type, more } = one.files.get(info.id) ?? {};
		return { id: info.id, name: info.name, what, seconds, width, height, silent, credit, font, role, sounds, bytes, type, more };
	}),
	...one.gone,
];

/** Saves the open project, when something changed since it was saved last. Resolves when that is over, also when it failed. */
async function save(one) {
	while (one.saving) await one.saving;
	if (!one.since || one !== at) return;
	clearTimeout(timer);
	const began = performance.now();
	const text = projectBytes();
	// The editor starts again after a trap: a frame comes when it is there.
	if (!text) return;
	cost.read = performance.now() - began;
	cost.saves++;
	const since = one.since;
	one.since = 0;
	const files = filesOf(one);
	one.saving = (async () => {
		try {
			if (!(await ask("take", [one.id]))) throw trouble("elsewhere");
			one.n = await ask("save", [one.id, { text, files }], { transfer: [text.buffer] });
			one.lost = null;
			forgetAside(one.id);
		} catch (error) {
			one.lost = error;
			one.since ||= since;
		} finally {
			one.saving = null;
			if (one === at) tellLost();
		}
	})();
	await one.saving;
}

// Files --------------------------------------------------------------------------------------------

/** Copies a file of this computer into the store, after those before it. */
function copy(one, { id, name, file }) {
	copying++;
	one.copies = one.copies.then(async () => {
		const line = workLine(say(`Keeping ${name}`, `Menyimpan ${name}`), file.size);
		try {
			if (!(await ask("take", [one.id]))) throw trouble("elsewhere");
			await ask("putFile", [one.id, id, file], { tell: line.tell });
			one.failed.delete(id);
		} catch (error) {
			one.failed.set(id, { id, name, file, error });
		} finally {
			line.end();
			copying--;
			if (one === at) tellLost();
		}
	});
}

/**
 * A file of this computer came into the open project: `opened` is what `media.add` takes. The same file as one that is
 * missing takes its place, so that the clips have it again.
 */
function took(opened, file) {
	const missing = at.gone.find(({ name, bytes }) => name === file.name && (bytes === null || bytes === file.size));
	const taken = missing ? { ...opened, id: missing.id } : opened;
	if (missing) isGone(at.gone.filter((one) => one !== missing));
	at.files.set(taken.id, { bytes: file.size, type: file.type, file });
	copy(at, { id: taken.id, name: file.name, file });
	changed();
	tellWhere();
	return taken;
}

function isGone(files) {
	at.gone = files;
	media.gone = files.map(({ id, name }) => ({ id, name }));
	media.changes++;
	tellGone();
}

// Words --------------------------------------------------------------------------------------------

const namesOf = (files) => files.map(({ name }) => name).join(", ");

/** Says what is not kept and why, or takes that away again. */
function tellLost() {
	const failed = [...at.failed.values()];
	const error = at.lost ?? failed[0]?.error;
	if (!error) return hideCard("lost");
	hideCard("where");
	const what = at.lost ? say("your work", "kerjaanmu") : namesOf(failed);
	const after = say(`When you close this tab, ${what} ${!at.lost && failed.length > 1 ? "are" : "is"} gone.`, `Kalau tab ini ditutup, ${what} hilang.`);
	const why = {
		full: say("This browser has no room left.", "Tempat di browser ini sudah penuh."),
		refused: say("This browser keeps nothing here, as in a private window.", "Browser ini tidak menyimpan apa pun di sini, seperti di jendela privat."),
		elsewhere: say("This project is open in another tab.", "Proyek ini terbuka di tab lain."),
	}[error.kind];
	showCard("lost", {
		title: say("Not saved", "Belum tersimpan"),
		text: `${why ?? say(`This browser could not save it: ${error.message}.`, `Browser ini gagal menyimpannya: ${error.message}.`)} ${after}`,
		actions: [[say("Save as a file", "Simpan jadi file"), () => saveFile()], [say("Try again", "Coba lagi"), again]],
	});
}

/** Tries once more what found no room. */
async function again() {
	const failed = [...at.failed.values()];
	at.failed.clear();
	for (const one of failed) copy(at, one);
	at.since ||= performance.now();
	await save(at);
}

function tellGone() {
	if (!at.gone.length) return hideCard("gone");
	showCard("gone", {
		title: say("Files are missing", "Ada file yang hilang"),
		text: say(`Not in this browser: ${namesOf(at.gone)}. Import it again.`, `Tidak ada di browser ini: ${namesOf(at.gone)}. Impor lagi ya.`),
	});
}

/** Once in this browser, with the first file that comes in: where the work is, and what takes it away. */
function tellWhere() {
	try {
		if (localStorage.getItem(TOLD)) return;
		localStorage.setItem(TOLD, "1");
	} catch {
		// It is told each time then.
	}
	// One that was closed counts as shown.
	hideCard("where");
	showCard("where", {
		title: say("Saved in this browser only", "Tersimpan di browser ini saja"),
		text: say("It is on this device and nowhere else. Clearing the browser's data, or closing a private window, deletes it.", "Adanya di perangkat ini, tidak di tempat lain. Kalau data browser dihapus atau jendela privat ditutup, ikut hilang."),
		actions: [[say("Save as a file", "Simpan jadi file"), () => saveFile()]],
		isAlert: false,
	});
}

/** The same beside the list of the projects. */
async function whereTheyAre() {
	const isLasting = await navigator.storage?.persisted?.().catch(() => false);
	const only = say("Your projects are only in this browser, on this device. Clearing the browser's data deletes them.", "Proyekmu cuma ada di browser ini, di perangkat ini. Kalau data browser dihapus, proyeknya ikut terhapus.");
	// The browser did not promise to keep them.
	return isLasting ? only : `${only} ${say("It may also delete them when the disk is full.", "Browser juga bisa menghapusnya kalau disk penuh.")}`;
}

// Opening ------------------------------------------------------------------------------------------

/** Lets go of a project once its copies are over. */
const leave = (one) => void (one.isBegun && one.copies.then(() => ask("letGo", [one.id])).catch(() => {}));

/**
 * Opens a project of this browser in place of the open one. Answers whether it did, and says why not. `isLost`: the
 * editor has not what the store has, so nothing of the open one is kept.
 */
async function open(id, isLost = false) {
	isOpening = isLost;
	try {
		return await openNow(id, isLost);
	} finally {
		isOpening = false;
		seen = pick(report()) ?? seen;
	}
}

async function openNow(id, isLost) {
	const note = (text) => (showCard("open", { title: say("Can't open the project", "Proyek ini tidak bisa dibuka"), text }), false);
	if (!isLost && !(await rest())) return false;
	let there;
	try {
		if (!(await ask("take", [id]))) return note(say("It is open in another tab. Go on there.", "Proyek ini terbuka di tab lain. Lanjutkan di sana."));
		there = await ask("open", [id]);
	} catch (error) {
		await ask("letGo", [id]).catch(() => {});
		return note(say(`This browser can't read it: ${error.message}.`, `Browser ini tidak bisa membacanya: ${error.message}.`));
	}
	if (!there) {
		await ask("letGo", [id]).catch(() => {});
		return note(say("It is not in this browser any more.", "Proyek ini sudah tidak ada di browser ini."));
	}
	const next = new Kept(id);
	Object.assign(next, { n: there.n, isBegun: true });
	const before = at;
	if (before.id === id) {
		Object.assign(next, { copies: before.copies, failed: before.failed });
		// A file may still be on its way, and this page has it.
		for (const one of there.files) one.blob ??= before.files.get(one.id)?.file ?? null;
	}
	// What was changed while the store was read.
	if (!isLost && !(await rest())) return false;
	if (!(await show(next, there))) {
		if (before.id !== id) await ask("letGo", [id]);
		return false;
	}
	history.replaceState(null, "", `${location.pathname}?here=${id}`);
	if (there.cut) send({ kind: "note", text: say("The last save was cut off. This is the one before it.", "Simpanan terakhir terputus. Ini yang sebelumnya.") });
	return true;
}

/** Shows a project, `{ text, files, beside }` with a `blob` of each file, in place of the open one. Answers whether the editor opens it. */
async function show(next, { text, files, beside }) {
	const before = at;
	const list = [];
	for (const { blob, bytes, type, more, ...facts } of files) {
		if (blob) {
			next.files.set(facts.id, { bytes, type, more, file: blob });
			list.push({ ...facts, url: URL.createObjectURL(blob) });
		} else next.gone.push({ ...facts, bytes, type, more });
	}
	next.beside = beside;
	isOpening = true;
	at = next;
	if (!(await openProject(new TextDecoder().decode(text), list))) {
		at = before;
		for (const { url } of list) URL.revokeObjectURL(url);
		return false;
	}
	if (before.id !== next.id) leave(before);
	hideCard("open");
	tellLost();
	isGone(next.gone);
	return true;
}

/** Why a project file can't be opened, by what `unpack` says. */
const reasonOf = ({ kind, message }) =>
	message === "cut"
		? say("it ends too early, so it was not copied or downloaded whole", "file-nya terpotong, jadi belum tersalin atau terunduh utuh")
		: ({
				damage: say("it is no project file, or it is damaged", "ini bukan file proyek, atau file-nya rusak"),
				before: say("an older version made it. Open it in the installed version", "ini dari versi lama. Buka di versi yang dipasang"),
				newer: say("a newer version made it", "ini dari versi yang lebih baru"),
			}[kind] ?? message);

/** Opens a project file with its media in it (`.bopcut`), as a new project of this browser. */
async function openFile(file) {
	if (!(await rest())) return false;
	const line = workLine(say(`Opening ${file.name}`, `Membuka ${file.name}`), file.size);
	try {
		const got = await ask("unpack", [file], { tell: line.tell });
		if (!(await rest())) return false;
		const next = new Kept(newId());
		if (!(await show(next, got))) return false;
		for (const { id, name, blob } of got.files) if (blob) copy(next, { id, name, file: blob });
		for (const { path, blob } of got.beside) next.copies = next.copies.then(() => ask("putFile", [next.id, besideName(path), blob, "beside"])).catch(() => {});
		changed();
		tellWhere();
		return true;
	} catch (error) {
		send({ kind: "note", text: cannotOpen(file.name, Error(reasonOf(error))) });
		return false;
	} finally {
		line.end();
		isOpening = false;
		seen = pick(report()) ?? seen;
	}
}

/** Saves a project of this browser as a file with its media in it, which the installed version opens too. */
async function saveFile(id = at.id) {
	const isOpen = id === at.id;
	if (isOpen) await save(at);
	const files = isOpen ? filesOf(at).map((one) => ({ ...one, blob: at.files.get(one.id)?.file ?? null })) : [];
	const line = workLine(say("Making the file", "Membuat file-nya"), files.reduce((sum, { blob }) => sum + (blob?.size ?? 0), 0));
	try {
		// The page has the open one, also when the store has no room for it. A file that was moved since is in the store.
		const { blob, name, missing } = await ask("pack", [isOpen ? { text: projectBytes(), files, beside: at.beside } : id], { tell: line.tell }).catch((error) => {
			if (!isOpen || error.kind !== "gone") throw error;
			return ask("pack", [id], { tell: line.tell });
		});
		const file = `${fileNameOf(name)}.bopcut`;
		saveAs(blob, file);
		send({ kind: "note", text: missing.length ? say(`Saved ${file} without ${missing.join(", ")}`, `${file} tersimpan tanpa ${missing.join(", ")}`) : say(`Saved ${file}`, `${file} tersimpan`) });
	} catch (error) {
		send({ kind: "note", text: say(`The file could not be made: ${error.message}`, `File-nya gagal dibuat: ${error.message}`) });
	} finally {
		line.end();
	}
}

const elsewhere = () => Error(say("It is open in another tab.", "Proyek ini terbuka di tab lain."));

/** Gives a project another name, also one that is not open. */
async function rename(id, name) {
	const step = ["Rename", [{ do: "setName", name, auto: false }], "forced"];
	if (id === at.id) {
		projectHost().run(...step);
		wake();
		at.since ||= performance.now();
		return save(at);
	}
	if (!(await ask("take", [id]))) throw elsewhere();
	try {
		const there = await ask("open", [id]);
		if (!there) throw Error(say("It is not in this browser any more.", "Proyek ini sudah tidak ada di browser ini."));
		const host = await newHost();
		try {
			for (const { ok, why } of [host.open(there.text, { as: "alone" }), host.run(...step)]) if (!ok) throw Error(why);
			await ask("save", [id, { text: host.save({ length: true }).text, files: there.files.map(({ blob: _, ...one }) => one) }]);
		} finally {
			shut(host.module?.window);
		}
	} finally {
		await ask("letGo", [id]);
	}
}

/** Deletes a project for good. When it is the open one, an empty page takes its place. */
async function remove(id) {
	const isOpen = id === at.id;
	if (isOpen) {
		clearTimeout(timer);
		at.since = 0;
		await at.saving;
		await at.copies;
	}
	if (!(await ask("remove", [id]))) throw elsewhere();
	forgetAside(id);
	if (!isOpen) return;
	at = new Kept(newId());
	location.replace(`${location.pathname}?lang=${document.documentElement.lang}`);
}

const pick = (state) => state && { opened: state.opened, revision: state.revision };

/** Before another project takes the place of the open one. False when this one could not be saved: it stays then. */
async function rest() {
	if (isOpening) return true;
	await save(at);
	// What came while it was being saved.
	if (at.since && !at.lost) await save(at);
	const isKept = !at.since && !at.failed.size;
	if (!isKept) send({ kind: "note", text: say("This project is not saved yet, so it stays open.", "Proyek ini belum tersimpan, jadi tetap dibuka.") });
	return isKept;
}

/** After every frame. */
function look({ state }) {
	if (isOpening) return;
	const isOther = state.opened !== seen.opened;
	if (!isOther && state.revision === seen.revision) return;
	seen = pick(state);
	if (isOther) {
		// A project file was opened in place of it: a new project of this browser.
		leave(at);
		at = new Kept(newId());
		hideCard("lost");
		hideCard("gone");
	}
	changed();
}

// The end of the page ------------------------------------------------------------------------------

function forgetAside(id) {
	try {
		localStorage.removeItem(ASIDE + id);
	} catch {
		// Nothing was kept there then.
	}
}

/**
 * The page goes, and the worker with it: what is not saved yet goes where the browser writes at once. The next page
 * puts it into the store (`rescue`). Answers false when it is too large for that.
 */
function putAside() {
	if (!at.since && !at.saving) return true;
	if (at.lost) return false;
	try {
		localStorage.setItem(ASIDE + at.id, JSON.stringify({ n: at.n + (at.saving ? 1 : 0), text: projectText(), files: filesOf(at) }));
		return true;
	} catch {
		return false;
	}
}

/** Puts what pages set aside in their last moment into the store. */
async function rescue() {
	const all = [];
	try {
		all.push(...Object.keys(localStorage).filter((key) => key.startsWith(ASIDE)));
	} catch {
		return;
	}
	for (const key of all) {
		try {
			const { n, text, files } = JSON.parse(localStorage.getItem(key));
			await ask("rescue", [key.slice(ASIDE.length), { n, text: new TextEncoder().encode(text), files }]);
			localStorage.removeItem(key);
		} catch (error) {
			// It stays there for the next time.
			console.info(`What was set aside is not saved yet: ${error.message}`);
		}
	}
}

function hearTheEnd() {
	const hold = ({ type, buttons }) => (isHeld = type !== "pointercancel" && buttons > 0);
	for (const name of ["pointerdown", "pointerup", "pointercancel"]) addEventListener(name, hold, { capture: true, passive: true });
	document.addEventListener("visibilitychange", () => document.hidden && save(at));
	addEventListener("beforeunload", (event) => {
		// The browser asks the person: a file is on its way, or something could not be kept.
		if (!putAside() || copying || at.failed.size) event.preventDefault();
		save(at);
	});
	addEventListener("pagehide", putAside);
	// It came back as it was, and goes on from there.
	addEventListener("pageshow", ({ persisted }) => persisted && save(at));
}

// Starting -----------------------------------------------------------------------------------------

/** What the page asks of it (`keptBy` in projects.js). */
const keeper = {
	get id() {
		return at.id;
	},
	took,
	rest,
	/** The key and the command for saving: it is saved already, and that is what one wants to hear. */
	async save() {
		at.since ||= performance.now();
		begin(at);
		await save(at);
		if (!at.lost) send({ kind: "note", text: say("Saved in this browser", "Tersimpan di browser ini") });
	},
	/** For the checks: resolves when everything is on the disk or was refused. */
	async settled() {
		do {
			// The first look at a new project comes with a frame.
			await save(at);
			await at.copies;
		} while (at.since && !at.lost);
	},
	cost,
	/** The projects of this browser, for a list, as the server answers its own. */
	async list() {
		await save(at);
		return (await ask("list", [])).map((one) => ({ ...one, name: one.name && one.name !== "Untitled" ? one.name : say("Untitled", "Tanpa judul"), isOpen: one.id === at.id }));
	},
	open,
	openFile,
	saveFile,
	rename,
	remove,
	words: whereTheyAre,
};

/** Keeps this page's work from now on, and opens the project the address names, or else the one of last time. */
export async function keepHere() {
	seen = pick(report()) ?? seen;
	startWorker();
	keptBy(keeper);
	onFrame(look);
	hearTheEnd();
	onStartedAgain(({ lost }) => {
		// The editor went back to how the project was when it was opened: the store has what came after.
		if (!lost || !at.n) return;
		at.since = 0;
		open(at.id, true);
	});
	const about = new URLSearchParams(location.search);
	try {
		await rescue();
		// `?lang=` is the address of a new project (overlays.js).
		const id = about.get("here") ?? (about.has("lang") ? null : (await ask("list", []))[0]?.id);
		// Who began already goes on with that.
		if (id && !at.since && !at.isBegun) await open(id);
	} catch (error) {
		// Nothing is lost yet. The first change tries it, and says what is wrong.
		console.info(`This browser keeps no projects: ${error.message}`);
	}
	return keeper;
}
