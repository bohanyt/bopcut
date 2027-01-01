// What an AI changed in the open project, clip by clip: a list under the button of the header that counts them. A press
// on one shows it, and each is kept or undone there. What is different from before the first of those changes the
// package review says (`review.changes`), and it takes one clip back (`review.back`); which clips an AI had its hands on,
// the steps of the AI say. Edits that ask the person by a note are in the other list (waiting.js) until they are answered.
import { onMade, projectBytes, send, wake } from "./bridge.js";
import { held } from "./hands.js";
import { onStep, sharedSeat } from "./projects.js";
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

/** The project before the first change that nobody answered, its seat, and the steps of an AI since the last look. */
let base = null;
let rows = [];
/** What the person kept, by clip: as it was then. Another change of the same clip is one to look at again. */
const kept = new Map();
let timer = 0;

const keyOf = ({ scene, clip }) => `${scene}\n${clip}`;
const insides = ({ how, fields }) => JSON.stringify([how, fields]);

function forget() {
	base = null;
	kept.clear();
	rows = [];
}

function look() {
	clearTimeout(timer);
	timer = 0;
	const had = rows.length;
	if (base && base.seat !== sharedSeat()) forget();
	if (base) {
		const answer = base.seat.message("review.changes", {}, base.text);
		if (answer.ok) {
			const all = answer.got.changes;
			for (const row of all) if (base.all || base.steps.some((text) => text.includes(`"${row.clip}"`))) base.theirs.add(keyOf(row));
			base.all = false;
			base.steps = [];
			const theirs = all.filter((row) => base.theirs.has(keyOf(row)));
			rows = theirs.filter((row) => !row.asked && kept.get(keyOf(row)) !== insides(row));
			// Nothing is left to answer: the next change begins from here.
			if (!rows.length && !theirs.some(({ asked }) => asked === "waits")) forget();
		} else {
			console.info(`What the AI changed is not known: ${answer.why}`);
			forget();
		}
	}
	if (rows.length || had) for (const listener of heard) listener();
}
const lookSoon = () => {
	if (!base) return;
	clearTimeout(timer);
	timer = setTimeout(look, QUIET);
};

const begin = (text, all) => (base = { seat: sharedSeat(), text, steps: [], theirs: base?.seat === sharedSeat() ? base.theirs : new Set(), all });
onStep(({ writer, body }) => {
	if (!writer?.startsWith("agent")) return lookSoon();
	if (base?.seat !== sharedSeat()) forget();
	if (!base) begin(projectBytes(), false);
	base.steps.push(new TextDecoder().decode(body));
	lookSoon();
});
onMade(lookSoon);

/** What an AI did since the version with this text is one to go through, too. Answers how many clips. */
export function changedSince(text) {
	begin(new TextEncoder().encode(text), true);
	look();
	return rows.length;
}

/** The button of the header, when there is something to look at. */
export function changesSign() {
	const count = base?.seat === sharedSeat() ? rows.length : 0;
	if (!count) return [];
	const says = say(count === 1 ? "1 change by the AI" : `${count} changes by the AI`, `${count} perubahan dari AI`);
	return [{ kind: "button", key: "changes", label: held().phone ? `AI ${count}` : say(count === 1 ? "1 AI change" : `${count} AI changes`, `${count} perubahan AI`), says, side: "", on: true }];
}

/** Answers `{ open(), close(), look() }`. */
export function changesCard(surface) {
	const title = make("h2");
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const list = make("ul");
	const all = make("button", { type: "button", className: "go" });
	const card = make("section", { id: "changes", hidden: true }, title, close, list, make("div", { className: "buttons" }, all));
	document.body.append(card);
	let shown = "";

	const shut = () => {
		if (card.hidden) return;
		const had = card.contains(document.activeElement);
		card.hidden = true;
		if (had) surface.focus({ preventScroll: true });
	};

	function keep(some) {
		for (const row of some) kept.set(keyOf(row), insides(row));
		look();
	}
	function undo({ scene, clip }) {
		const answer = base.seat.message("review.back", { scene, clip, person: true }, base.text);
		wake();
		if (!answer.ok) return note(/locked/i.test(answer.why) ? say("Unlock this clip or its track first", "Buka dulu kunci klip atau treknya") : say("This clip can't go back now", "Klip ini belum bisa dikembalikan"));
		look();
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
		const made = make("li", {}, see, ...words.map((textContent) => make("p", { textContent })), make("div", { className: "buttons" }, answer(say("Undo", "Batalkan"), () => undo(row)), answer(say("Keep", "Pakai"), () => keep([row]), true)));
		made.dataset.clip = clip;
		return made;
	}

	function draw() {
		const now = JSON.stringify([document.documentElement.lang, rows]);
		if (now === shown) return;
		shown = now;
		title.textContent = say("What the AI changed", "Yang diubah AI");
		card.ariaLabel = title.textContent;
		close.ariaLabel = say("Close", "Tutup");
		all.textContent = say("Keep all", "Pakai semua");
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
			draw();
			card.hidden = false;
			stand();
			list.querySelector("button")?.focus({ preventScroll: true });
		},
	};
}
