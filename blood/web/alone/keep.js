// The page without a server keeps the person's work by itself: the open project with its files, in the files that belong
// to this page in the browser (store.js, in a worker). README.md says what is kept when, and what can still be lost.
// With a server none of this is loaded (main.js).
import { onFrame, onStartedAgain, projectBytes, projectText, report, send } from "../bridge.js";
import { media } from "../media.js";
import { keptBy, openProject } from "../projects.js";
import { say } from "../words.js";
import { copyLine, hideCard, showCard } from "./cards.js";

/** Milliseconds: a save waits until nothing changed for so long, and no longer than that after the first change. */
const QUIET = [500, 3000];
const MOST = [5000, 20_000];
/** To read the project takes time from the page. The waits are so many times as long, so that it is a fiftieth of it at most. */
const SHARE = [50, 200];
/** Before the id of a project, where the browser keeps what was not saved when the page went. */
const ASIDE = "editor.aside.";

// The worker ---------------------------------------------------------------------------------------

let worker = null;
const asked = new Map();
let asks = 0;

/** Asks the worker for something of the store. `tell(bytes)` hears how far a copy is. */
function ask(does, args, { tell, transfer = [] } = {}) {
	return new Promise((resolve, reject) => {
		const id = ++asks;
		asked.set(id, { resolve, reject, tell });
		worker.postMessage({ id, does, args }, transfer);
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
	/** `{ bytes, type, file }` of each file that came in here, by its id. `file` is there until its copy is whole. */
	files = new Map();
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
		const { bytes = null, type } = one.files.get(info.id) ?? {};
		return { id: info.id, name: info.name, what, seconds, width, height, silent, credit, font, role, sounds, bytes, type };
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
		const line = copyLine(name, file.size);
		try {
			if (!(await ask("take", [one.id]))) throw trouble("elsewhere");
			await ask("putFile", [one.id, id, file], { tell: line.tell });
			one.failed.delete(id);
			const known = one.files.get(id);
			if (known) known.file = null;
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
		actions: [[say("Try again", "Coba lagi"), again]],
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
		text: say(`The tab was closed before this was saved: ${namesOf(at.gone)}. Import it again.`, `Tab ditutup sebelum ini tersimpan: ${namesOf(at.gone)}. Impor lagi ya.`),
	});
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
	const before = at;
	const next = new Kept(id);
	Object.assign(next, { n: there.n, isBegun: true });
	const isSame = before.id === id;
	if (isSame) Object.assign(next, { copies: before.copies, failed: before.failed });
	const files = [];
	for (const { blob, bytes, type, ...facts } of there.files) {
		// Opened again in the same page, a file may still be on its way: this page has it.
		const had = isSame ? before.files.get(facts.id) : null;
		const file = blob ?? had?.file;
		if (!file) {
			next.gone.push({ ...facts, bytes, type });
			continue;
		}
		next.files.set(facts.id, had ?? { bytes, type, file: null });
		files.push({ ...facts, url: URL.createObjectURL(file) });
	}
	// What was changed while the store was read.
	if (!isLost && !(await rest())) return false;
	isOpening = true;
	at = next;
	if (!(await openProject(new TextDecoder().decode(there.text), files))) {
		at = before;
		if (!isSame) await ask("letGo", [id]);
		return false;
	}
	if (!isSame) leave(before);
	history.replaceState(null, "", `${location.pathname}?here=${id}`);
	hideCard("open");
	tellLost();
	isGone(next.gone);
	if (there.cut) send({ kind: "note", text: say("The last save was cut off. This is the one before it.", "Simpanan terakhir terputus. Ini yang sebelumnya.") });
	return true;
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
			await save(at);
			await at.copies;
		} while (at.since && !at.lost);
	},
	cost,
	open,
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
