// The page without a server keeps the person's work by itself: the open project with its files, in the files that belong
// to this page in the browser (store.js, in a worker). README.md says what is kept when, and what can still be lost.
// With a server none of this is loaded (main.js).
import { newHost, onFrame, onStartedAgain, projectBytes, projectHost, projectText, report, send, shut, wake } from "../bridge.js";
import { media } from "../media.js";
import { addFiles, cannotOpen, fileNameOf, keptBy, openProject } from "../projects.js";
import { giving, saveAs } from "../save-as.js";
import { isUnlike } from "../unlike.js";
import { say, titleOf } from "../words.js";
import { ask, askToKeep, newId, trouble } from "./ask.js";
import { hideCard, showCard, workLine } from "./cards.js";
import { bringAllBack, bringBack, forgetAside, PATIENCE, putAside } from "./late.js";
import { forList, whereTheyAre, whyNoProject, whyNot } from "./says.js";
import { removedHere } from "./removed.js";
import { besideName } from "./store.js";

/** Milliseconds: a save waits until nothing changed for so long, and no longer than that after the first change. */
const QUIET = [500, 3000];
const MOST = [5000, 20_000];
/** To read the project takes time from the page. The waits are so many times as long, so that it is a fiftieth of it at most. */
const SHARE = [50, 200];
/** Where the browser keeps that the person was told where their work is. */
const TOLD = "editor.told-where";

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

let at = new Kept(newId());
/** What the page showed when it was looked at last. */
let seen = { opened: 0, revision: 0 };
/** The files of a project that only the first page has seen so far (front.js): they go on the timeline. */
let toPlace = [];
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
	askToKeep();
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
	// "Saved" in the header looks with a frame.
	wake();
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
			wake();
		}
	})();
	await one.saving;
}

// Files --------------------------------------------------------------------------------------------

/** Copies a file of this computer into the store, after those before it. */
function copy(one, { id, name, file }) {
	copying++;
	wake();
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
			wake();
		}
	});
}

/**
 * A file of this computer came into the open project: `opened` is what `media.add` takes. The same file as one that is
 * missing takes its place, so that the clips have it again, and so does one that was chosen for the missing one `id`.
 */
function took(opened, file, id) {
	const missing = at.gone.find((one) => one.id === id) ?? at.gone.find(({ name, bytes }) => name === file.name && (bytes === null || bytes === file.size));
	const taken = missing ? { ...opened, id: missing.id } : opened;
	if (missing) isGone(at.gone.filter((one) => one !== missing));
	at.files.set(taken.id, { bytes: file.size, type: file.type, file });
	copy(at, { id: taken.id, name: file.name, file });
	changed();
	tellWhere();
	return taken;
}

/** So much is compared at a time. */
const PIECE = 4 << 20;

/** The id of the file of the open project that is this one: the same name and the same bytes. */
async function same(file) {
	for (const [id, one] of at.files) {
		if (!one.file || one.file.size !== file.size || media.get(id)?.info.name !== file.name) continue;
		let isSame = true;
		for (let from = 0; isSame && from < file.size; from += PIECE) {
			const [a, b] = await Promise.all([one.file, file].map(async (blob) => new Uint8Array(await blob.slice(from, from + PIECE).arrayBuffer())));
			isSame = a.length === b.length && a.every((byte, i) => byte === b[i]);
		}
		if (isSame) return id;
	}
}

function isGone(files) {
	at.gone = files;
	// The card with them is that of every project (missing.js).
	media.gone = files.map(({ id, name, what, role }) => ({ id, name, kind: kindOf(what), ...(role && { for: role }) }));
	media.changes++;
}

const kindOf = (what) => (what === "sound" ? "audio" : what);
const factsOf = ({ what, seconds, width, height, bytes }) => ({ kind: kindOf(what), duration: what === "image" ? undefined : seconds, width, height, bytes: bytes ?? undefined });

/**
 * A file the person chose for the missing one `id`. One that is not surely the same is only taken with `over`: it fails
 * with what differs, as the server does (`may`, `was`, `unfit`).
 */
function gave(opened, file, id, over) {
	const was = factsOf(at.gone.find((one) => one.id === id) ?? {});
	const now = { ...factsOf({ ...opened, bytes: file.size }), name: file.name };
	const fits = !was.kind || now.kind === was.kind || (was.kind === "image" && now.kind === "model") || (was.kind === "audio" && now.kind === "video");
	const no = (more) => Object.assign(Error(say("This file does not fit", "File ini tidak cocok")), { was, ...more });
	if (!fits) throw no({ may: [], unfit: true });
	if (!over && (isUnlike(was, now) || (was.duration > 0 && !(Math.abs(now.duration - was.duration) <= 0.1)))) throw no({ may: [{ ...now, over: true }] });
	return took(opened, file, id);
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
	showCard("lost", {
		title: say("Not saved", "Belum tersimpan"),
		text: `${whyNot(error)} ${after}`,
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

// Opening ------------------------------------------------------------------------------------------

/** Lets go of a project once its copies are over. */
const leave = (one) => void (one.isBegun && one.copies.then(() => ask("letGo", [one.id])).catch(() => {}));

/**
 * Opens a project of this browser in place of the open one. Answers whether it did, and says why not. `isLost`: the
 * editor has not what the store has, so nothing of the open one is kept. `wait`: so many milliseconds for the page that has it.
 */
async function open(id, isLost = false, wait = 0) {
	isOpening = isLost;
	try {
		if (!(await openNow(id, isLost, wait))) return false;
	} finally {
		isOpening = false;
		seen = pick(report()) ?? seen;
	}
	const files = toPlace.splice(0);
	if (files.length) {
		const { newDrop, placeFile } = await import("../bin.js");
		const drop = newDrop();
		for (const one of files) await placeFile(one, 0, 0, drop);
	}
	return true;
}

async function openNow(id, isLost, wait) {
	const note = (text) => (showCard("open", { title: say("Can't open the project", "Proyek ini tidak bisa dibuka"), text }), false);
	if (!isLost && !(await rest())) return false;
	let there;
	try {
		if (!(await ask("take", [id, wait]))) return note(say("It is open in another tab. Go on there.", "Proyek ini terbuka di tab lain. Lanjutkan di sana."));
		if (id !== at.id) await bringBack(id);
		there = await ask("open", [id]);
	} catch (error) {
		await ask("letGo", [id]).catch(() => {});
		return note(say(`This browser can't read it: ${error.message}.`, `Browser ini tidak bisa membacanya: ${error.message}.`));
	}
	if (!there) {
		await ask("letGo", [id]).catch(() => {});
		return note(say("It is not in this browser any more.", "Proyek ini sudah tidak ada di browser ini."));
	}
	// It has files and nothing else yet. The empty project of a page that was just loaded is what they go into.
	if (!there.text.length && at.isBegun) return void location.assign(`${location.pathname}?here=${id}`);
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
	if (there.cut) send({ kind: "note", text: say("The last save was cut off. This is the one before it.", "Penyimpanan terakhir terputus. Ini yang sebelumnya.") });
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
	if (!text.length) {
		addFiles(list);
		tellWhere();
		// A font and a table of colors go on something, and have no place of their own.
		toPlace = list.filter(({ what }) => what !== "font" && what !== "lut").map(({ id }) => id);
	} else if (!(await openProject(new TextDecoder().decode(text), list))) {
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
		send({ kind: "note", text: cannotOpen(file.name, Error(whyNoProject(error))) });
		return false;
	} finally {
		line.end();
		isOpening = false;
		seen = pick(report()) ?? seen;
	}
}

/** Saves a project of this browser as a file with its media in it, which the installed version opens too. */
const saveFile = (id) => giving(makeFile(id));
async function makeFile(id = at.id) {
	const isOpen = id === at.id;
	if (isOpen) await save(at);
	const files = isOpen ? filesOf(at).map((one) => ({ ...one, blob: at.files.get(one.id)?.file ?? null })) : [];
	const line = workLine(say("Making the file", "Membuat filenya"), files.reduce((sum, { blob }) => sum + (blob?.size ?? 0), 0));
	try {
		// The page has the open one, also when the store has no room for it. A file that was moved since is in the store.
		const { blob, name, missing } = await ask("pack", [isOpen ? { text: projectBytes(), files, beside: at.beside } : id], { tell: line.tell }).catch((error) => {
			if (!isOpen || error.kind !== "gone") throw error;
			return ask("pack", [id], { tell: line.tell });
		});
		const file = `${fileNameOf(titleOf(name))}.bopcut`;
		saveAs(blob, file);
		send({ kind: "note", text: missing.length ? say(`Saved ${file} without ${missing.join(", ")}`, `${file} tersimpan tanpa ${missing.join(", ")}`) : say(`Saved ${file}`, `${file} tersimpan`) });
	} catch (error) {
		send({ kind: "note", text: say(`The file could not be made: ${error.message}`, `Filenya gagal dibuat: ${error.message}`) });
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

/** Throws a project away. When it is the open one, an empty page takes its place. Answers by what key it comes back (../removed.js). */
async function remove(id) {
	const isOpen = id === at.id;
	if (isOpen) {
		// What comes back is all of it, when there is room for that.
		await save(at);
		clearTimeout(timer);
		at.since = 0;
		await at.saving;
		await at.copies;
	}
	if (!(await ask("remove", [id]))) throw elsewhere();
	forgetAside(id);
	if (!isOpen) return `project/${id}`;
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
	}
	changed();
}

// The end of the page ------------------------------------------------------------------------------

/** The page goes. Answers false when what is not saved yet can't be kept for the next one (late.js). */
function keepLate() {
	// What was done since the last frame.
	const state = report();
	if (state) look({ state });
	if (!at.since && !at.saving) return true;
	const text = projectText();
	// Without an editor that answers, what was put aside before stays.
	return !at.lost && !!text && putAside(at.id, { n: at.n + (at.saving ? 1 : 0), text, files: filesOf(at) });
}

function hearTheEnd() {
	const hold = ({ type, buttons }) => (isHeld = type !== "pointercancel" && buttons > 0);
	for (const name of ["pointerdown", "pointerup", "pointercancel"]) addEventListener(name, hold, { capture: true, passive: true });
	document.addEventListener("visibilitychange", () => document.hidden && save(at));
	addEventListener("beforeunload", (event) => {
		// The browser asks the person: a file is on its way, or something could not be kept.
		if (!keepLate() || copying || at.failed.size) event.preventDefault();
		save(at);
	});
	// In the capture: the host of the interface (ui/host.js) ends the editor with the same event.
	addEventListener("pagehide", keepLate, { capture: true });
	// It came back as it was, and goes on from there.
	addEventListener("pageshow", ({ persisted }) => persisted && save(at));
}

// Starting -----------------------------------------------------------------------------------------

/** What the page asks of it (`keptBy` in projects.js). */
const keeper = {
	get id() {
		return at.id;
	},
	/** Whether something could not be kept. */
	get isLost() {
		return !!at.lost || at.failed.size > 0;
	},
	/** Whether something is being kept, or soon will be. */
	get isSaving() {
		return !!at.saving || copying > 0;
	},
	took,
	same,
	gave,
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
		return forList(await ask("list")).map((one) => ({ ...one, isOpen: one.id === at.id }));
	},
	/** Its small picture (project-picture.js). The step it shows is the number of the save. */
	picture: {
		settled: () => save(at),
		step: () => at.n,
		has: async () => (at.n ? ask("pictureOf", [at.id]) : null),
		keep: (n, body) => ask("putPicture", [at.id, n, body]),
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
	keptBy(keeper);
	removedHere();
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
		await bringAllBack();
		// `?lang=` is the address of a new project (overlays.js).
		const id = about.get("here") ?? (about.has("lang") ? null : (await ask("list", []))[0]?.id);
		// Who began already goes on with that.
		if (id && !at.since && !at.isBegun) await open(id, false, PATIENCE);
	} catch (error) {
		// Nothing is lost yet. The first change tries it, and says what is wrong.
		console.info(`This browser keeps no projects: ${error.message}`);
	}
	return keeper;
}
