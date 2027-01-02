// The bridge to the wasm module. ui/host.js opens its window here, so the page can send news to
// the interface, read its report, and be told about every frame.
//
// The project is in the same module, behind the host of host/host.js: every change of it is a call
// that host keeps. When the module traps, the host starts a new window and plays its calls into it,
// and the page goes on there: see `startAgain`.
import { keepMade } from "./calls.js";
import { cutTexts } from "./draw/cut.js";
import { held } from "./hands.js";
import { Host } from "./host/host.js";
import { compile, Module, readTrap, Trap } from "./host/module.js";
import { refusedFor } from "./refusals.js";
import { EV } from "./ui/abi.js";
import { openWindow as openInner } from "./ui/window.js";
import { onLetters, useLetters } from "./letters/letters.js";
import { forgetWidths, learnWidths } from "./widths.js";
import { speaksIndonesian } from "./words.js";

/** The numbers of `Editor.report` in editor/app.blood, in their order. */
const REPORT = [
	"playing",
	"playhead",
	"length",
	"scroll",
	"down",
	"clips",
	"rows",
	"selected",
	"path",
	"revision",
	"saves",
	"opened",
	"chrome",
	"width",
	"height",
	"fps",
	"cut",
	"pace",
	"seen",
	"box",
];
const BUFFER_BYTES = 256;
/** Ticks of the timeline in a second. */
const TICKS = 120_000;
/** Keys that are held during another event, as the wire has them. */
export const CTRL = 1;
export const SHIFT = 2;
export const ALT = 4;
/** The exports the host of the project calls, in place of those of a module without a window. */
const NAMES = { call: "call_surface", answer: "answer_surface" };
/** For the user, when the module broke down and no new one starts. */
const STOPPED =
	"The editor stopped. Reload the page to go on; changes since the last save are lost.";
/** When the module broke down on something the person did. Otherwise the host's own line is shown. */
const LEFT_OUT =
	"The editor started again. What you did last may be missing; nothing else is lost.";
/** The place is read at most this often, in milliseconds: it is for after a trap only. */
const PLACE_EVERY = 200;

let compiled = null;
let size = { width: 0, height: 0, reduced: false };
/** The host of the project, and the window of its module. */
let host = null;
let wasm = null;
let handle = 0n;
let buffer = 0;
/** Room for texts, which grows with them. */
let room = { at: 0, size: 0 };
let inner = null;
/** A promise while a new window starts after a trap. Nothing is called meanwhile. */
let starting = null;
/** No window starts any more. `over` when the toolkit's host knows it too. */
let broken = false;
let over = false;
let hosted = null;
/** Where the person is, as the news that brings a new window there, and when that was read. */
let place = "";
let placedAt = 0;
let placeTimer = null;
/** The host's own step: draws a frame and moves its controls and the focus. */
let hostStep = null;
/** Ctrl and Shift during the last event of the pointer, as the wire has them. */
let withPointer = 0;
let waking = false;
/** How many projects were opened in place of the one the page started with. */
let projects = -1;
/** Something the person did was under way when the module trapped. */
let leftOut = false;
/** What the open project was opened from when it is edited alone, for a journal that does not play. */
let lastOpened = null;
const listeners = new Set();
const onSent = new Set();
const onAgain = new Set();
/** What the last window counted, see `counts` in editor/news.blood. */
let counted = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** Where the browser keeps the person's settings (`Kept` in shell/settings.blood), and what it has. */
const SETTINGS = "editor.settings";
let settings =
	stored(SETTINGS) ??
	(speaksIndonesian() ? JSON.stringify({ style: "", lang: "id", upper: 0, bin: 0, settings: 0, given: [], taken: [] }) : null);
/** Whether the computer has a light theme. It can change with the hour. */
const daylight = matchMedia("(prefers-color-scheme: light)");
daylight.addEventListener("change", () => send({ kind: "outside", light: daylight.matches }));
/** How sharp the preview is (sources/quality.js). */
const QUALITY = "editor.quality";
let quality = stored(QUALITY) ?? "automatic";
export const keptQuality = () => quality;

function stored(name) {
	try {
		return localStorage.getItem(name);
	} catch {
		// No storage: the settings last as long as the page.
		return null;
	}
}

function store(name, text) {
	try {
		localStorage.setItem(name, text);
	} catch {
		// See `stored`.
	}
}

export function keepQuality(name) {
	quality = name;
	store(QUALITY, name);
}

/** Keeps the person's settings for the next window and the next visit. */
export function keepSettings(text) {
	if (text === settings) return;
	settings = text;
	store(SETTINGS, text);
	useLetters(styleKept());
}

/** The key of the editor style: what is kept has it. */
function styleKept() {
	try {
		return JSON.parse(settings).style;
	} catch {
		return "";
	}
}
onLetters(forgetWidths);

export async function openWindow(bytes, width, height, reduced) {
	[compiled] = await Promise.all([compile(bytes), useLetters(styleKept())]);
	size = { width, height, reduced };
	const first = await newHost();
	use(first);
	// The project every window starts with becomes the start of the journal.
	lastOpened = { text: projectText(), options: { as: "alone" } };
	const opened = first.open(lastOpened.text, lastOpened.options);
	if (!opened.ok) throw refusedFor(opened.why);
	tell({ kind: "note", text: "" });
	return {
		get dead() {
			return over;
		},
		edit(...args) {
			if (starting) return false;
			if (broken) return stop();
			try {
				const done = inner.edit(...args);
				keep();
				return done;
			} catch (error) {
				if (!isTrap(error)) throw error;
				startAgain(error, true);
				return broken ? stop() : false;
			}
		},
		close() {
			const window = inner;
			inner = null;
			window.close();
		},
		step,
	};
}

/**
 * A host of a project on a new window of the module. The host's calls go to that window; when it
 * traps, the host asks for another one here.
 */
export async function newHost() {
	const start = async () => {
		const made = size;
		const window = await openInner(
			compiled.module,
			size.width,
			size.height,
			size.reduced,
		);
		// The window ran them already.
		const { __wasm_call_ctors, ...exports } = window.exports;
		const call_surface = (...words) => {
			const length = exports.call_surface(...words);
			// A step of another writer: there is something new to draw.
			if (window === inner) wakeSoon();
			return length;
		};
		const module = new Module(
			{ exports: { ...exports, call_surface } },
			{ handle: window.handle, names: NAMES },
		);
		module.window = window;
		module.size = made;
		return module;
	};
	const made = new Host(compiled, {
		start,
		onTell: (line, head) => told(made, line, head),
	});
	await made.ready;
	return made;
}

/**
 * Goes on with another host, and the window of its module. The window before is closed. `alone`:
 * what the project was opened from, when no server has it.
 */
export function use(next, alone = null) {
	const before = inner;
	host = next;
	lastOpened = alone;
	starting = null;
	projects += 1;
	adopt();
	shut(before);
	wake();
}

/** Closes a window that is not used any more. */
export function shut(window) {
	try {
		if (window && !window.dead) window.close();
	} catch {
		// Its module trapped before.
	}
}

/** Whether an error says that the module trapped. */
const isTrap = (error) =>
	inner?.dead ||
	error instanceof Trap ||
	error instanceof WebAssembly.RuntimeError;

function adopt() {
	inner = host.module.window;
	wasm = inner.exports;
	handle = inner.handle;
	buffer = wasm.blood_alloc(BUFFER_BYTES, 16) >>> 0;
	room = { at: 0, size: 0 };
	forgetWidths();
	// The page goes by these numbers, so a new window counts on from the one before.
	if (counted) tell({ kind: "counts", ...counted });
	// Before the settings: with them it takes on its looks.
	if (held().fingers) tell({ kind: "hands", ...held() });
	// New clips get ids that no other computer gives.
	tell({ kind: "ids", start: crypto.randomUUID().slice(0, 8) });
	// The editor style, the language, the sizes of the places and the keys.
	if (daylight.matches) tell({ kind: "outside", light: true });
	if (settings) tell({ kind: "settings", text: settings });
	tell({ kind: "quality", name: quality });
	// The window of the browser may have changed while this one was made and its project was on its way.
	if (host.module.size !== size) inner.step(performance.now(), EV.resize, 0, Math.round(size.width * 16), Math.round(size.height * 16));
}

/** The host of the open project. */
export const projectHost = () => host;

/** Calls `listener(answer)` for every answer to a call the editor made itself, as the host gives its own, with the `name` of the call. */
export function onMade(listener) {
	onSent.add(listener);
}

/** Calls `listener({ lost })` when a new window took the place of one that trapped. */
export function onStartedAgain(listener) {
	onAgain.add(listener);
}

/** The host tells how the page asks it for a step. */
export function hostedBy(send) {
	hostStep = send;
}

function stop() {
	over = true;
	throw Error(STOPPED);
}

function step(now, kind = 0, mods = 0, a = 0, b = 0) {
	if (kind === EV.resize) size = { ...size, width: a / 16, height: b / 16 };
	// While a new window starts, the last frame stays.
	if (starting && hosted) return hosted.frame;
	if (broken || starting) return stop();
	// The host leaves these out.
	if (kind === EV.down || kind === EV.move || kind === EV.up)
		mods |= withPointer;
	let frame;
	try {
		if (kind > EV.move && kind !== EV.scroll) catchUp();
		frame = whole(inner.step(now, kind, mods, a, b), now);
		keep();
		frame = lookFirst(frame, now);
	} catch (error) {
		if (!isTrap(error)) throw error;
		startAgain(error, kind !== 0 && kind !== EV.resize);
		if (broken || !hosted) return stop();
		return hosted.frame;
	}
	hosted = { frame, time: performance.now() };
	// After the host has painted: the frame's bytes are gone with the next call into the module.
	queueMicrotask(() => tellListeners(frame));
	return frame;
}

/** Lets everybody fetch what the frame needs (`beforeDraw`). */
function lookFirst(frame, now) {
	for (const look of lookers) look();
	// The memory of the module may have grown and moved, and the frame went with the old one.
	return frame.count && !frame.quads.length ? whole(inner.step(now), now) : frame;
}

/**
 * The frame with every text as wide as it really is. A text the interface only guessed the width
 * of is measured and laid out again before anyone sees the guess; those of the canvas are cut to
 * their boxes.
 */
function whole(frame, now) {
	if (learnWidths(frame.runs, tellNow)) {
		frame = inner.step(now);
		if (learnWidths(frame.runs, tellNow)) setTimeout(wake);
	}
	cutTexts(frame.runs);
	return frame;
}

/**
 * Takes the calls the editor made itself into the host's journal, and tells who sends steps on.
 * Now and then it also reads where the person is.
 */
function keep() {
	let length = wasm.made_surface(handle, room.at, room.size) >>> 0;
	if (length > room.size) {
		grow(length);
		length = wasm.made_surface(handle, room.at, room.size) >>> 0;
	}
	if (length) {
		const bytes = new Uint8Array(wasm.memory.buffer, room.at, length).slice();
		for (const answer of keepMade(host, bytes))
			for (const listener of onSent) listener(answer);
	}
	// Read again once things are quiet: the last look has to be a fresh one.
	if (performance.now() - placedAt < PLACE_EVERY) {
		placeTimer ??= setTimeout(() => {
			placeTimer = null;
			guarded(readPlace);
		}, PLACE_EVERY);
		return;
	}
	readPlace();
}

function readPlace() {
	placedAt = performance.now();
	place = readText(wasm.back_surface);
}

function grow(length) {
	if (room.at) wasm.blood_free(room.at, room.size);
	const wanted = Math.max(length * 2, 4096);
	room = { at: wasm.blood_alloc(wanted, 16) >>> 0, size: wanted };
	if (!room.at) throw Error("No room in the memory of the editor");
}

/**
 * The module trapped outside a call of the project's host. The host starts a new window and plays
 * its journal into it; `told` goes on from there. `acted`: something the person did was under way,
 * and what it had changed so far is not in the journal.
 */
function startAgain(error, acted) {
	if (starting || broken) return;
	console.error(error);
	leftOut = acted;
	const trap =
		error instanceof Trap ? error : new Trap(readTrap(wasm), error);
	host.recover(trap);
	if (!starting) broken = true;
}

/** The host says that a module trapped. It is starting a new one, or can't. */
function told(from, line, head) {
	// A host that is not used yet: who opens a project with it hears the answer.
	if (from !== host) return;
	console.warn(line, head.message ?? "");
	const playing = host.ready;
	if (!playing && !host.broken) return;
	starting = (playing ?? Promise.resolve(head))
		.then((failed) => (failed || from.broken ? fromStart(from) : false))
		.then((lost) => {
			if (from === host) comeBack(lost, lost ? LOST : leftOut ? LEFT_OUT : line);
		})
		.catch((error) => {
			console.error(error);
			if (from !== host) return;
			starting = null;
			broken = true;
			setTimeout(() => hostStep?.());
		});
}

const LOST = "The editor could not go on and opened the project again.";

/**
 * A new module for a host whose journal does not play. A project that is edited alone opens as it
 * was opened; one of a server is loaded again by who listens there (`onStartedAgain`).
 */
async function fromStart(from) {
	await from.restart();
	if (from === host && lastOpened) from.open(lastOpened.text, lastOpened.options);
	return true;
}

/** The new window is there, with the project as the journal has it. */
function comeBack(lost, line) {
	// Read from the window that trapped. The new one is at the start of the project.
	const was = place;
	starting = null;
	leftOut = false;
	adopt();
	for (const listener of onAgain) listener({ lost });
	if (was && !lost) tell(JSON.parse(was));
	send({ kind: "note", text: line });
}

/**
 * Opens the text of a project in place of the open one, in a module of its own: a file that can't
 * be opened, or makes the module fail, leaves the open project as it is. Answers the host's answer.
 */
export async function openText(text) {
	const next = await newHost();
	const options = { as: "alone" };
	let opened;
	try {
		opened = next.open(text, options);
	} catch (error) {
		opened = { ok: false, kind: "damage", why: error.message };
	}
	if (opened.ok) use(next, { text, options });
	else shut(next.module?.window);
	return opened;
}

/** A call the host knows nothing of. When the module breaks down, the answer is undefined. */
function guarded(call, acted = false) {
	if (!ready()) return undefined;
	try {
		return call();
	} catch (error) {
		if (!isTrap(error)) throw error;
		startAgain(error, acted);
		// The host only shows errors of its own calls.
		if (broken) setTimeout(() => hostStep?.());
		return undefined;
	}
}

/** A step the host knows nothing of. Who takes it has to draw it, if there is one: see quick.js. */
export function stepAlone(...event) {
	const now = performance.now();
	const frame = guarded(() => {
		const drawn = whole(inner.step(now, ...event), now);
		keep();
		return lookFirst(drawn, now);
	}, true);
	if (frame) queueMicrotask(() => tellListeners(frame));
	return frame;
}

/** The last frame the host got, without its bytes, and when that was. */
export const hostFrame = () => hosted;

function tellListeners({ surfaces, runs }) {
	if (!ready()) return;
	const state = report();
	if (!state) return;
	for (const listener of listeners) listener({ surfaces, runs, state });
}

export const ready = () => !!inner && !inner.dead && !broken && !starting;

/** Calls `listener({ surfaces, runs, state })` after every frame. `state` is what `report` gives. */
export function onFrame(listener) {
	listeners.add(listener);
}

/** Calls `look()` after every step, before its frame is drawn: what that needs from the module can be fetched there. */
export function beforeDraw(look) {
	lookers.add(look);
}
const lookers = new Set();

let playedNow = () => null;
/**
 * On a slow computer the film tells seldom where it is. `now()` answers the place in ticks while the interface is behind, or
 * null: it is told before anything a person does, which goes by it.
 */
export function playsAt(now) {
	playedNow = now;
}

function catchUp() {
	const at = playedNow();
	if (at !== null) tellNow({ kind: "playedTo", at });
}

/** Sends one `News` (editor/news.blood) and draws the result. False when it made no sense. */
export function send(news) {
	const understood = tell(news);
	wake();
	return understood;
}

/** Sends one `News` without drawing. */
export function tell(news) {
	const understood = guarded(() => {
		if (news.kind !== "playedTo") catchUp();
		const answer = tellNow(news);
		keep();
		return answer;
	}, true);
	return understood ?? false;
}

/** Sends one `News` in the middle of another call. */
const tellNow = (news) => tellTo(wasm, handle, news);

/** `own` are the exports of a window, `id` its handle. */
function tellTo(own, id, news) {
	const data = encoder.encode(JSON.stringify(news));
	const at = own.blood_alloc(data.length, 16) >>> 0;
	if (!at) throw Error("No room in the memory of the editor");
	new Uint8Array(own.memory.buffer, at, data.length).set(data);
	const answer = own.tell_surface(id, at, data.length);
	own.blood_free(at, data.length);
	return answer === 1;
}

/** Reads `Editor.report`: what the page itself needs to know. Times are in ticks. */
export function report() {
	const done = guarded(() =>
		wasm.report_surface(handle, buffer, REPORT.length),
	);
	if (!done) return null;
	const words = new Float64Array(wasm.memory.buffer, buffer, REPORT.length);
	const state = {};
	REPORT.forEach((name, i) => {
		state[name] = words[i];
	});
	state.playing = state.playing === 1;
	counted = { saves: state.saves, laid: state.chrome };
	// Every project has a window of its own, which only counts itself.
	state.opened = projects;
	return state;
}

/** Where the person is, as the news `Back` has it: the open scene, the playhead, the selected clips. */
export const where = () => JSON.parse(guarded(() => readText(wasm.back_surface)) || "{}");

/** The clips that were copied last, as another window of the editor can bring them in. */
export const copied = () => guarded(() => readText(wasm.copied_surface)) || "";

/** What can be seen and heard at the playhead, see `Play` in editor/plays.blood. */
export function plays() {
	return JSON.parse(guarded(() => readText(wasm.plays_surface)) ?? "[]");
}

/** What compound clips and shapes show on the timeline, as text (editor/insides.blood). Nothing when it is what it was. */
export const insides = () => guarded(() => readText(wasm.insides_surface)) ?? "";

/** What a film answers when it has nothing to show: no such scene (reel/README.md). */
const NO_SCENE = 0xffffffff;
let filmed = null;

/**
 * The open scene as a film for sources/show.js. Every window of the module has one of its own, and one whose
 * window is gone shows nothing more. Null while there is no window.
 */
export function openFilm() {
	if (!ready()) return filmed;
	if (filmed?.window === inner) return filmed;
	const [window, own, id] = [inner, wasm, handle];
	filmed = filmIn(
		window,
		own,
		id,
		(call) => (window === inner ? (guarded(call) ?? NO_SCENE) : NO_SCENE),
		(name) => (window === inner ? (report()?.[name] ?? 0) : 0),
	);
	return filmed;
}

/**
 * The open scene of the project as it is now, as a film that never changes: a window of its own with a copy of the
 * project. `list` is what the project does not know of its files. The caller closes it. For an export `text` is the
 * project it was asked for, and `scene` the one the person sees: the project can have another one open.
 */
export async function frozenFilm(list, { text = projectText(), scene = "" } = {}) {
	const film = await trialFilm(text, list);
	if (scene) film.tell({ kind: "openCut", scene });
	return film;
}

/**
 * The film of a project in a window of its own. `tell` gives that window news, `now` reads a number of its report
 * and `text` its project.
 */
export async function trialFilm(text, list) {
	const alone = await newHost();
	const { window } = alone.module;
	const opened = alone.open(text, { as: "alone" });
	if (!opened.ok) {
		shut(window);
		throw refusedFor(opened.why);
	}
	const { exports: own, handle: id } = window;
	const at = own.blood_alloc(BUFFER_BYTES, 16) >>> 0;
	const read = (name) => {
		own.report_surface(id, at, REPORT.length);
		return new Float64Array(own.memory.buffer, at, REPORT.length)[REPORT.indexOf(name)];
	};
	const film = filmIn(window, own, id, (call) => call(), read);
	film.files(list);
	return Object.assign(film, {
		now: read,
		tell: (news) => tellTo(own, id, news),
		text() {
			const length = own.project_surface(id, 0, 0) >>> 0;
			const place = own.blood_alloc(length, 16) >>> 0;
			own.project_surface(id, place, length);
			const words = decoder.decode(new Uint8Array(own.memory.buffer, place, length));
			own.blood_free(place, length);
			return words;
		},
		close: () => shut(window),
	});
}

/** `ask` calls the module, `now` reads a number of its report. */
function filmIn(window, own, id, ask, now) {
	return {
		window,
		wasm: own,
		// The module never counts anew while its window is there.
		made: 0,
		get width() {
			return now("width");
		},
		get height() {
			return now("height");
		},
		get fps() {
			return now("fps");
		},
		get seconds() {
			return now("length") / TICKS;
		},
		frame: (ticks, at, cells) => ask(() => own.frame_surface(id, ticks, at, cells)),
		sounds: (from, to, at, cells) => ask(() => own.sounds_surface(id, from, to, at, cells)),
		/** The drawings of sound on the timeline that are new, as sounds (editor/waves.blood). */
		waves: (at, cells) => ask(() => own.waves_surface(id, at, cells)),
		again: () => ask(() => own.again_surface(id)),
		/** This text of the open scene is shown whole while somebody types in it on the picture; "" for none. */
		typedIn(clip) {
			const data = encoder.encode(clip);
			ask(() => {
				const at = own.blood_alloc(data.length || 1, 16) >>> 0;
				if (!at) throw Error("No room in the memory of the editor");
				new Uint8Array(own.memory.buffer, at, data.length).set(data);
				own.typed_in_surface(id, at, data.length);
				own.blood_free(at, data.length || 1);
			});
		},
		/** What the project does not know of its files, see `FileFacts` in editor/film.blood. */
		files(list) {
			const data = encoder.encode(JSON.stringify(list));
			ask(() => {
				const at = own.blood_alloc(data.length, 16) >>> 0;
				if (!at) throw Error("No room in the memory of the editor");
				new Uint8Array(own.memory.buffer, at, data.length).set(data);
				const understood = own.facts_surface(id, at, data.length);
				own.blood_free(at, data.length);
				if (!understood) console.warn("The list of files made no sense to the editor");
			});
		},
	};
}

/** The text of the project's file, or nothing when the editor stopped. */
export function projectText() {
	return guarded(() => readText(wasm.project_surface, true)) ?? "";
}

/** The same as bytes of their own, for who hands them on. Null when the editor stopped. */
export const projectBytes = () => guarded(() => readBytes(wasm.project_surface, true).slice()) ?? null;

/** Reads what `copy(handle, at, size)` writes. It answers its size, and writes nothing without room. */
const readText = (copy, twice) => decoder.decode(readBytes(copy, twice));
function readBytes(copy, twice = false) {
	let length = copy(handle, room.at, twice ? 0 : room.size) >>> 0;
	if (length > room.size) {
		grow(length);
		twice = true;
	}
	if (twice) length = copy(handle, room.at, room.size) >>> 0;
	return new Uint8Array(wasm.memory.buffer, room.at, length);
}

/** An input event that the host does not listen for. It takes the same way as one it does. */
export function inject(kind, mods, a, b) {
	if (ready()) hostStep?.(kind, mods, a, b);
}

/** Asks the host for a new frame. */
export function wake() {
	if (ready()) hostStep?.();
}

/** Asks for one new frame after whatever is going on now. */
export function wakeSoon() {
	if (waking) return;
	waking = true;
	queueMicrotask(() => {
		waking = false;
		wake();
	});
}

/** What the page lays out itself, see `Laid` in editor/parts.blood. Null when that is nothing. */
export function chrome() {
	const text = guarded(() => readText(wasm.chrome_surface));
	return text ? JSON.parse(text) : null;
}

// Before the host gets them: it does not look at Ctrl, Shift and Alt.
for (const kind of ["pointerdown", "pointermove", "pointerup"])
	window.addEventListener(
		kind,
		(event) => {
			if (!event.isPrimary) return;
			withPointer =
				(event.ctrlKey || event.metaKey ? CTRL : 0) |
				(event.shiftKey ? SHIFT : 0) |
				(event.altKey ? ALT : 0);
		},
		true,
	);
