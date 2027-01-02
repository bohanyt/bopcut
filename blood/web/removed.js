// What was thrown away and how it comes back, in the editor and on the first page: a line that offers it right after
// (`offerBack`), and the list of all that still can (`removedList`), in the window "Storage" and on the first page. The
// server keeps it (server/removed.js), or this browser on its own (alone/removed.js).
import { DAYS } from "./removed-lists.js";
import { refusedFor } from "./refusals.js";
import { say, sizeOf } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const DAY = 86_400_000;
/** The line stays so long, in milliseconds, and longer while somebody is at it. */
const STAYS = 10_000;

const ask = async (rest, body) => {
	const response = await fetch(new URL(`../projects${rest}`, import.meta.url), { cache: "no-store", ...(body && { method: "POST", body: JSON.stringify(body) }) });
	const answer = await response.json();
	if (!answer.ok) throw refusedFor(answer.why);
	return answer;
};
/** Who keeps it: `{ list(), back(key), backAll(keys), end(keys) }`, `backAll` for files of Media. */
let keeper = {
	list: async () => (await ask("?removed=1")).removed,
	back: (key) => ask("", { back: key }),
	backAll: async (keys) => (await ask("", { back: keys })).back,
	end: async (keys) => (await ask("", { end: keys })).bytes,
};
/** A browser on its own keeps it itself. */
export const keepsRemoved = (one) => void (keeper = one);

/**
 * Who else keeps some of it: `{ starts, isHere(), list(), back(key), end(keys) }` for the keys that start so. Styles and curves of a
 * project that no server has are in this browser (wants.js), and so are takes of a voice that are in no project (recording.js).
 */
const others = [];
export const alsoKeeps = (one) => void others.push({ isHere: () => true, list: async () => [], end: async () => {}, ...one });
const keeperOf = (key) => others.find(({ starts, isHere }) => key.startsWith(starts) && isHere()) ?? keeper;

/** `listener(what)` hears that something came back, as `back` answers it. */
const listeners = new Set();
export const onBack = (listener) => void listeners.add(listener);

async function putBack(keys) {
	const tell = (what) => listeners.forEach((one) => one(what));
	// Files of Media that went together come back together, each to its place.
	const files = keys.filter((key) => key.startsWith("file/"));
	if (files.length) (await keeper.backAll(files)).forEach(tell);
	for (const key of keys) if (!files.includes(key)) tell(await keeperOf(key).back(key));
}

/** What is there to be put back, what went last first. */
export const removedNow = async () => (await Promise.all([keeper, ...others].map((one) => one.list()))).flat().sort((a, b) => b.at - a.at);

/** Takes these away for good. Answers how many bytes that made free. */
async function endAll(keys) {
	let bytes = 0;
	for (const one of new Set(keys.map(keeperOf))) bytes += (await one.end(keys.filter((key) => keeperOf(key) === one))) ?? 0;
	return bytes;
}

/** "Film deleted. Kept for 30 days." For several files or projects `name` is how many. */
export const goneLine = (name) => `${say(`${name} deleted.`, `${name} dihapus.`)} ${keptLine()}`;
export const keptLine = () => say(`Kept for ${DAYS} days.`, `Disimpan ${DAYS} hari.`);

function looks() {
	const href = new URL("./removed.css", import.meta.url).href;
	if (!document.querySelector(`link[href="${href}"]`)) document.head.append(make("link", { rel: "stylesheet", href }));
}

/** The line that is there now: `{ line, take, isLast, timer }`. */
let now = null;
function shut() {
	if (!now) return;
	clearTimeout(now.timer);
	now.line.remove();
	now = null;
}

/** A window that is open makes all beside it dead: the line stands in it, and beside it again once it is shut. */
function stand() {
	const room = [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.body;
	if (now && now.line.parentNode !== room) room.append(now.line);
}
document.addEventListener("toggle", ({ target }) => target.localName === "dialog" && stand(), true);

/** What says whether something else was done since: the editor has the number of its last step. */
let stepNow = () => 0;
export const stepsFrom = (one) => void (stepNow = one);

/**
 * Says what went, and offers it back: with its button, or with Ctrl+Z as long as nothing else was done. `after()` is
 * called when it is back. `back()` does it, where it is not done by `keys`.
 */
export function offerBack(text, keys, { after = () => {} } = {}) {
	looks();
	shut();
	const words = make("span", { textContent: text });
	const undo = make("button", { type: "button", textContent: say("Undo", "Urungkan") });
	const line = make("div", { id: "gone-line" }, words, undo);
	line.setAttribute("role", "status");
	// It lies beside the window it stands in: a press on it is none beside that, which would shut the window.
	for (const what of ["pointerdown", "mousedown", "click"]) line.addEventListener(what, (event) => event.stopPropagation());
	const step = stepNow();
	const take = async () => {
		undo.disabled = true;
		try {
			await putBack(keys);
			if (now?.line === line) shut();
			await after();
		} catch (error) {
			words.textContent = error.message;
			undo.remove();
		}
	};
	undo.addEventListener("click", take);
	const wait = () => {
		clearTimeout(now?.timer);
		if (now?.line === line) now.timer = setTimeout(() => (line.matches(":hover, :focus-within") ? wait() : shut()), STAYS);
	};
	now = { line, take, isLast: () => step === stepNow(), timer: 0 };
	stand();
	wait();
}
window.addEventListener(
	"keydown",
	(event) => {
		if (!now || event.key.toLowerCase() !== "z" || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey) || event.repeat) return;
		if (event.target.matches?.("textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range], [type=button])")) return;
		if (!now.isLast() || !now.line.querySelector("button")) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		now.take();
	},
	true,
);

const KINDS = {
	project: () => say("Project", "Proyek"),
	file: () => "File",
	template: () => "Template",
	style: () => say("Text style", "Gaya teks"),
	take: () => say("Voice take", "Take suara"),
	curve: () => say("Curve", "Kurva"),
	pose: () => say("Pose", "Pose"),
	lights: () => say("Lights", "Cahaya"),
	rule: () => say("Rule for the AI", "Aturan untuk AI"),
};
const daysLeft = (until) => {
	const days = Math.max(1, Math.ceil((until - Date.now()) / DAY));
	return days === 1 ? say("1 day left", "sisa 1 hari") : say(`${days} days left`, `sisa ${days} hari`);
};

/**
 * All of it as `{ element, show() }`: a heading, which begins with `headed` and says how much room it takes, a button that clears it, and a row for each. `show()` looks anew and
 * answers how many there are. `changed(bytes)` is called after something came back (no bytes) or went for good, `fails(error)` when that did not work.
 */
export function removedList({ headed = say("Recently deleted", "Baru dihapus"), changed = () => {}, fails = () => {} } = {}) {
	looks();
	const heading = make("h3", { className: "quiet" });
	const clear = make("button", { type: "button" });
	const list = make("ul");
	const element = make("section", { className: "removed", hidden: true }, make("header", {}, heading, clear), list);
	let keys = [];
	let isSure = false;
	const draw = () => {
		clear.textContent = isSure ? say("Delete for good", "Hapus selamanya") : say("Clear", "Kosongkan");
		clear.classList.toggle("bad", isSure);
	};
	const does = async (work) => {
		element.inert = true;
		try {
			const bytes = await work();
			// What the line offers is done, or can't be done any more.
			shut();
			await show();
			changed(bytes);
		} catch (error) {
			// Some of it may have worked.
			await show().catch(() => {});
			fails(error);
		} finally {
			element.inert = false;
		}
	};
	clear.addEventListener("click", () => {
		if (isSure) {
			does(() => endAll(keys));
			isSure = false;
		} else isSure = true;
		draw();
	});
	clear.addEventListener("blur", () => {
		isSure = false;
		draw();
	});
	const row = ({ key, what, name, until, bytes }) => {
		const back = make("button", { type: "button", textContent: say("Put back", "Kembalikan") });
		const called = what === "curve" ? KINDS.curve() : name;
		back.ariaLabel = `${back.textContent}: ${called}`;
		back.addEventListener("click", () => does(() => putBack([key]).then(() => undefined)));
		const facts = [...(what === "curve" ? [] : [KINDS[what]?.() ?? ""]), ...(bytes ? [sizeOf(bytes)] : []), daysLeft(until)];
		return make("li", {}, make("span", { className: "what" }, make("span", { className: "name", textContent: called, title: called }), make("span", { className: "facts", textContent: facts.join(" · ") })), back);
	};
	async function show() {
		const all = await removedNow();
		keys = all.map(({ key }) => key);
		// So much is still on the disk.
		const held = all.reduce((sum, { bytes }) => sum + bytes, 0);
		heading.textContent = [headed, ...(held ? [sizeOf(held)] : []), say(`kept for ${DAYS} days`, `disimpan ${DAYS} hari`)].filter(Boolean).join(" · ");
		draw();
		list.replaceChildren(...all.map(row));
		element.hidden = !all.length;
		return all.length;
	}
	return { element, show };
}
