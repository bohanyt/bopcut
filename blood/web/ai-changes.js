// What an AI changed in the open project, clip by clip: a list under the button of the header that counts them. A press
// on one shows it, and each is kept or undone there. What is different from before the first of those changes the
// package review says (`review.changes`), and it takes one clip back (`review.back`); which clips an AI had its hands on,
// and what the person did to them, the steps say (change-list.js). Edits that ask the person by a note are in the other
// list (waiting.js) until they are answered. The list stays when the page loads again.
import { onFrame, onMade, projectBytes, send, wake } from "./bridge.js";
import { ChangeList, keyOfRow } from "./change-list.js";
import { held } from "./hands.js";
import { onStep, openId, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

/** Ticks a second. */
const SECOND = 120000;
/** An AI sends many steps one after another: looked at once, when none came for so long, in milliseconds. */
const QUIET = 400;
/** So many rows, and so many lines in one. */
const ROWS = 60;
const LINES = 4;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const note = (text) => send({ kind: "note", text });
const clock = (ticks) => {
	const whole = Math.floor(ticks / SECOND);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const KINDS = {
	video: () => say("Video", "Video"),
	image: () => say("Picture", "Gambar"),
	text: () => say("Text", "Teks"),
	audio: () => say("Sound", "Suara"),
	sticker: () => say("Sticker", "Stiker"),
	effect: () => say("Effect", "Efek"),
	compound: () => say("Compound", "Gabungan"),
};
/** What a setting is called, by its name in the file. The first that fits. */
const NAMES = [
	[/^start$/, () => say("Start", "Mulai")],
	[/^length$/, () => say("Length", "Durasi")],
	[/^from$/, () => say("Plays from", "Diputar dari")],
	[/^track$/, () => say("Track", "Trek")],
	[/^(content|words)$/, () => say("Text", "Teks")],
	[/^name$/, () => say("Name", "Nama")],
	[/^media$/, () => say("File", "File")],
	[/^speed$/, () => say("Speed", "Kecepatan")],
	[/^volume$/, () => say("Volume", "Volume")],
	[/^(muted|own sound)$/, () => say("Sound", "Suara")],
	[/^hidden$/, () => say("Hidden", "Disembunyikan")],
	[/^locked$/, () => say("Locked", "Dikunci")],
	[/^effects/, () => say("Effects", "Efek")],
	[/^masks/, () => say("Mask", "Mask")],
	[/^opacity$/, () => say("Opacity", "Opasitas")],
	[/^transform\.position/, () => say("Position", "Posisi")],
	[/^(transform\.scale|width$|height$)/, () => say("Size", "Ukuran")],
	[/^transform\.rotate/, () => say("Rotation", "Putaran")],
	[/^animation\./, () => say("Animation", "Animasi")],
	[/^transition/, () => say("Transition", "Transisi")],
	[/^fade/, () => say("Fade", "Fade")],
	[/^(color|fill|stroke|shadow|box|glow)/, () => say("Color and edges", "Warna dan tepi")],
	[/^(font|text|lineHeight|letterSpacing)/, () => say("Text style", "Gaya teks")],
];
const nameOf = (field) => {
	if (field.startsWith("keys of ")) return say(`Keyframes of ${nameOf(field.slice(8)).toLowerCase()}`, `Keyframe ${nameOf(field.slice(8)).toLowerCase()}`);
	return NAMES.find(([is]) => is.test(field))?.[1]() ?? say("Other settings", "Pengaturan lain");
};

const VALUES = { none: () => "–", on: () => say("on", "nyala"), off: () => say("off", "mati"), "a ramp": () => say("a ramp", "berubah-ubah"), main: () => say("main", "utama") };
function valueOf(field, value) {
	if (Object.hasOwn(VALUES, value)) return VALUES[value]();
	const number = Number(value);
	if (!value || Number.isNaN(number)) return value;
	if (/^transform\.scale|^opacity$/.test(field)) return `${Math.round(number * 100)}%`;
	if (/^(start|length|from)$/.test(field)) return `${Math.round(number * 100) / 100} s`;
	if (field === "speed") return `${Math.round(number * 100) / 100}×`;
	return String(Math.round(number * 100) / 100);
}

/** What is different on a clip, a line for each thing that has a name: `Text: "WAIT" → "LOOK"`. */
export function linesOf(fields) {
	const all = new Map();
	for (const { name, from, to } of fields) {
		const is = nameOf(name);
		if (!all.has(is)) all.set(is, new Set());
		all.get(is).add(from === to ? "" : `${valueOf(name, from)} → ${valueOf(name, to)}`);
	}
	return [...all].map(([name, values]) => (values.size === 1 && !values.has("") ? `${name}: ${[...values][0]}` : name));
}

const heard = new Set();
/** Calls `listener()` when there are more of them, or fewer. */
export const onChanges = (listener) => void heard.add(listener);

/** The list of the open project, with its seat and its id. */
let open = { seat: null, id: "", list: new ChangeList() };
let rows = [];
let timer = 0;

/** Where the browser keeps the list of a project while the page loads again. */
const keptAt = (id) => `editor.ai-changes.${id}`;
function keepList() {
	if (!open.id) return;
	try {
		sessionStorage.removeItem(keptAt(open.id));
		if (open.list.size) sessionStorage.setItem(keptAt(open.id), open.list.written());
	} catch {
		// No storage, or too little: the next page begins without a list.
	}
}
function listOf(id) {
	try {
		return ChangeList.read(sessionStorage.getItem(keptAt(id)));
	} catch {
		return new ChangeList();
	}
}

/** The list of the project that is open now. */
function listNow() {
	const seat = sharedSeat();
	if (seat !== open.seat) {
		keepList();
		const id = seat ? openId() : "";
		open = { seat, id, list: id ? listOf(id) : new ChangeList(), isSeen: false };
		forget();
		known.clear();
		rows = [];
		lookSoon();
	}
	return open.list;
}
onFrame(listNow);
window.addEventListener("pagehide", keepList);

function changesOf(text) {
	const answer = open.seat.message("review.changes", {}, text);
	if (answer.ok) return answer.got.changes;
	console.info(`What the AI changed is not known: ${answer.why}`);
	return null;
}

function look() {
	clearTimeout(timer);
	timer = 0;
	const had = rows.length;
	const list = listNow();
	// What was done while this page was gone.
	if (list.size && !open.isSeen) list.seen(projectBytes());
	open.isSeen = true;
	rows = list.size ? list.rows(changesOf) : [];
	if (rows.length || had) for (const listener of heard) listener();
}
function lookSoon() {
	if (!open.list.size && !rows.length) return;
	clearTimeout(timer);
	timer = setTimeout(look, QUIET);
}

/** The project as it is, without what is in the person's hand: a clip goes back to where they let go of it. */
const settledBytes = () => open.seat.host.save({ settled: true }).text?.slice() ?? projectBytes();

/** What the list was before clips went back, and after it, by the id of that step: undo has those clips again, and the list
 * too. Of what an AI did and the person took back with undo it is the one for redo. */
const listsOf = new Map();
/** What the person kept since, by key: it is not asked about again when a list is there again. */
const keptSince = new Set();
function forget() {
	listsOf.clear();
	keptSince.clear();
}
/** The steps of this page that the list knows: each comes when it is made, or from the server, or both. */
const known = new Set();
const idOf = ({ writer, seq }) => `${writer}#${seq}`;
const isNew = (step) => !known.has(idOf(step)) && !!known.add(idOf(step));
/** A step of somebody who is no AI. */
function byPerson(step) {
	if (!isNew(step)) return;
	// Undo took back what an AI did: redo has its changes again, and they are to be answered as before.
	if (/^agent[-#]/.test(step.undo ?? "")) {
		listsOf.set(step.undo, { before: "", after: open.list.written() });
		return open.list.undone(step);
	}
	const lists = listsOf.get(step.undo ?? step.redo);
	if (lists) {
		if (step.undo) lists.after = open.list.written();
		open.list = ChangeList.read(step.undo ? lists.before : lists.after);
		open.list.answered([...keptSince], true);
	} else if (open.list.size) open.list.person(step);
}
/** Does what has clips go back, and remembers the list for its undo. `answered` takes them off. */
function goesBack(does, answered) {
	const before = open.list.written();
	const answer = does();
	if (!answer.ok) return answer;
	const steps = (answer.send ?? []).map(stepIn);
	for (const step of steps) {
		isNew(step);
		listsOf.set(idOf(step), { before, after: before });
		open.list.also(step);
	}
	answered();
	look();
	return answer;
}

const stepIn = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
onStep(({ writer, body }) => {
	const list = listNow();
	if (writer?.startsWith("agent")) {
		// What it does now is not in those lists.
		forget();
		list.agent(stepIn(body), settledBytes);
	}
	else if (list.size || listsOf.size) byPerson(stepIn(body));
	lookSoon();
});
// What the person does here is known before the server has it.
onMade(({ send: steps }) => {
	const list = listNow();
	if (list.size || listsOf.size) for (const step of steps ?? []) byPerson(stepIn(step));
	lookSoon();
});

/** What an AI did since the version with this text is one to go through, too. Answers how many clips. */
export function changedSince(text) {
	listNow().since(new TextEncoder().encode(text), changesOf, projectBytes());
	look();
	return rows.length;
}

/** The button of the header, when there is something to look at. */
export function changesSign() {
	const count = open.seat === sharedSeat() ? rows.length : 0;
	if (!count) return [];
	const label = say(count === 1 ? "1 AI change" : `${count} AI changes`, `${count} perubahan AI`);
	return [{ kind: "button", key: "changes", ...(held().phone ? { label: `AI ${count}`, says: label } : { label }), side: "", on: true }];
}

/** Answers `{ open(), close(), look() }`. */
export function changesCard(surface) {
	const title = make("h2");
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const list = make("ul");
	const none = make("button", { type: "button" });
	const all = make("button", { type: "button", className: "go" });
	const card = make("section", { id: "changes", hidden: true }, title, close, list, make("div", { className: "buttons" }, none, all));
	document.body.append(card);
	let shown = "";
	/** The clip whose Undo asks first, by its key. */
	let asks = "";

	const shut = () => {
		if (card.hidden) return;
		const had = card.contains(document.activeElement);
		card.hidden = true;
		if (had) surface.focus({ preventScroll: true });
	};

	function keep(some) {
		open.list.answered(some.map(keyOfRow), true);
		for (const row of some) keptSince.add(keyOfRow(row));
		look();
	}
	function undo(row) {
		const { scene, clip } = row;
		const answer = goesBack(() => open.seat.message("review.back", { scene, clip, person: true }, open.list.before(row)), () => open.list.answered([keyOfRow(row)]));
		wake();
		if (!answer.ok) note(/locked/i.test(answer.why) ? say("Unlock this clip or its track first", "Buka dulu kunci klip atau treknya") : say("This clip can't go back now", "Klip ini belum bisa dikembalikan"));
	}
	/** The film without what the AI did, in one step. What the person changed too stays as it is, and is asked about here. */
	function undoAll() {
		const back = rows.filter((row) => !row.mine);
		const [fields, text] = open.list.all(rows);
		const answer = goesBack(() => open.seat.message("review.back_all", { ...fields, person: true }, text), () => open.list.answered(back.map(keyOfRow)));
		wake();
		if (!answer.ok) note(say("They can't go back all at once. Undo them one by one", "Belum bisa dikembalikan sekaligus. Batalkan satu per satu"));
	}
	/** Asks in the row of this clip, or in none. The keys go along. */
	function ask(row) {
		const key = keyOfRow(row);
		asks = asks === key ? "" : key;
		draw();
		for (const one of list.children) if (one.dataset.clip === row.clip) one.querySelector(".buttons button")?.focus({ preventScroll: true });
	}

	function line(row) {
		const { scene, clip, how, kind, name, from, to, fields } = row;
		const called = name || (KINDS[kind] ?? (() => say("Graphic", "Grafik")))();
		const see = make("button", { type: "button", className: "part", ariaLabel: `${say("Show", "Lihat")}: ${called}, ${clock(from)}` }, sign("play"), make("span", { className: "label", textContent: called }), make("span", { className: "side", textContent: clock(from) }));
		see.addEventListener("click", () => {
			// From a little before it, and not all of a long one.
			send({ kind: "playParts", scene, parts: [Math.max(0, from - SECOND / 2), how === "gone" ? from + SECOND / 2 : Math.min(to, from + 5 * SECOND)] });
			if (how !== "gone") send({ kind: "pickIn", clips: [clip], more: false });
		});
		const answer = (label, does, isMain = false) => {
			const button = make("button", { type: "button", textContent: label, ariaLabel: `${label}: ${called}`, className: isMain ? "go" : "" });
			button.addEventListener("click", does);
			return button;
		};
		const what = linesOf(fields);
		const words = how === "new" ? [say("New", "Baru")] : how === "gone" ? [say("Deleted", "Dihapus")] : what.slice(0, LINES);
		if (what.length > LINES) words.push(say(`and ${what.length - LINES} more`, `dan ${what.length - LINES} lagi`));
		const buttons =
			asks === keyOfRow(row)
				? [answer(say("Leave it", "Biarkan"), () => ask(row)), answer(say("Undo both", "Batalkan keduanya"), () => undo(row), true)]
				: [answer(say("Undo", "Batalkan"), () => (row.mine ? ask(row) : undo(row))), answer(say("Keep", "Pakai"), () => keep([row]), true)];
		if (asks === keyOfRow(row)) words.push(say("You changed it too. Your change goes as well.", "Kamu juga mengubahnya. Perubahanmu ikut hilang."));
		const made = make("li", {}, see, ...words.map((textContent) => make("p", { textContent })), make("div", { className: "buttons" }, ...buttons));
		made.dataset.clip = clip;
		return made;
	}

	function draw() {
		if (!rows.some((row) => row.mine && keyOfRow(row) === asks)) asks = "";
		const now = JSON.stringify([document.documentElement.lang, rows, asks]);
		if (now === shown) return;
		shown = now;
		title.textContent = say("What the AI changed", "Yang diubah AI");
		card.ariaLabel = title.textContent;
		close.ariaLabel = say("Close", "Tutup");
		all.textContent = say("Keep all", "Pakai semua");
		none.textContent = say("Undo all", "Batalkan semua");
		none.hidden = rows.every((row) => row.mine);
		// The answer to one leaves the keys at the one that is in its place then.
		const at = [...list.children].findIndex((one) => one.contains(document.activeElement));
		const top = list.scrollTop;
		list.replaceChildren(...rows.slice(0, ROWS).map(line));
		if (rows.length > ROWS) list.append(make("li", {}, make("p", { textContent: say(`and ${rows.length - ROWS} more`, `dan ${rows.length - ROWS} lagi`) })));
		list.scrollTop = top;
		if (at >= 0) list.children[Math.min(at, list.children.length - 1)]?.querySelector("button")?.focus({ preventScroll: true });
	}

	/** Under its button. */
	function stand() {
		const box = document.querySelector('#head [data-key="changes"]')?.getBoundingClientRect();
		if (!box) return;
		card.style.top = `${box.bottom + 6}px`;
		card.style.right = `${Math.max(12, Math.min(innerWidth - box.right, innerWidth - card.offsetWidth - 12))}px`;
	}

	onChanges(() => {
		if (card.hidden) return;
		if (!rows.length) return shut();
		draw();
		stand();
	});
	all.addEventListener("click", () => keep(rows));
	none.addEventListener("click", undoAll);
	close.addEventListener("click", shut);
	card.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		event.stopPropagation();
		shut();
	});
	window.addEventListener("resize", () => card.hidden || requestAnimationFrame(stand));

	return {
		look: lookSoon,
		close: shut,
		open() {
			if (!card.hidden) return shut();
			if (timer) look();
			if (!rows.length) return;
			asks = "";
			draw();
			card.hidden = false;
			stand();
			list.querySelector("button")?.focus({ preventScroll: true });
		},
	};
}
