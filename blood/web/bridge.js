// The bridge to the wasm module. toolkit/host.js gets this instead of toolkit/window.js (see the
// import map in index.html). It opens the same window and keeps hold of the module, so the page can
// send news to the interface, read its report, and be told about every frame.
import { learnFonts, learnLetters } from "./letters.js";
import { EV } from "./toolkit/abi.js";
import { formatTrap } from "./toolkit/trap.js";
import { openWindow as openToolkitWindow } from "./toolkit/window.js";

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
	"wishes",
];
const BUFFER_BYTES = 256;
/** Keys that are held during another event, as the wire has them. */
export const CTRL = 1;
export const SHIFT = 2;
/** For the user, when the module broke down. */
const STOPPED =
	"The editor stopped. Reload the page to go on; changes since the last save are lost.";

let wasm = null;
let handle = 0n;
let buffer = 0;
/** Room for texts, which grows with them. */
let room = { at: 0, size: 0 };
let inner = null;
/** The module broke down and must not be called again. `over` when the host knows it too. */
let broken = false;
let over = false;
let hosted = null;
let lastPointer = 1;
let onlyWaking = false;
/** Ctrl and Shift during the last event of the pointer, as the wire has them. */
let withPointer = 0;
const events = [];
const listeners = new Set();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function openWindow(bytes, width, height, reduced) {
	inner = await openAndKeepModule(bytes, width, height, reduced);
	buffer = wasm.blood_alloc(BUFFER_BYTES, 16) >>> 0;
	learnFonts(readFonts(), tell);
	// New clips get ids that no other computer gives.
	tell({ kind: "ids", start: crypto.randomUUID().slice(0, 8) });
	if (broken) throw Error(STOPPED);
	return {
		get dead() {
			return over;
		},
		edit: (...args) => hosts(() => inner.edit(...args)),
		close() {
			const window = inner;
			inner = null;
			window.close();
		},
		step,
	};
}

/**
 * toolkit/window.js keeps the module to itself. It calls `instantiate` before its first `await`, so
 * the swap below is over before any other code can run.
 */
function openAndKeepModule(bytes, width, height, reduced) {
	const instantiate = WebAssembly.instantiate;
	WebAssembly.instantiate = async (...args) => {
		const { module, instance } = await instantiate.apply(WebAssembly, args);
		wasm = instance.exports;
		const open_surface = (...size) => {
			handle = wasm.open_surface(...size);
			return handle;
		};
		return { module, instance: { exports: { ...wasm, open_surface } } };
	};
	try {
		return openToolkitWindow(bytes, width, height, reduced);
	} finally {
		WebAssembly.instantiate = instantiate;
	}
}

function step(now, kind = 0, mods = 0, a = 0, b = 0) {
	// The host leaves these out.
	if (kind === EV.down || kind === EV.move || kind === EV.up)
		mods |= withPointer;
	const frame = hosts(() => {
		for (const event of events.splice(0)) inner.step(now, ...event);
		return onlyWaking ? inner.step(now) : inner.step(now, kind, mods, a, b);
	});
	onlyWaking = false;
	hosted = { frame, time: performance.now() };
	// After the host has painted: the frame's bytes are gone with the next call into the module.
	queueMicrotask(() => tellListeners(frame));
	return frame;
}

/** A call of the host's. When the module is broken it gets an error, which it shows, and stops. */
function hosts(call) {
	try {
		if (!broken) return call();
	} catch (error) {
		if (!inner.dead) throw error;
		console.error(error);
		broken = true;
	}
	over = true;
	throw Error(STOPPED);
}

/** A call the host knows nothing of. When the module breaks down, the answer is undefined. */
function guarded(call) {
	if (!ready()) return undefined;
	try {
		return call();
	} catch (error) {
		if (!inner.dead && !(error instanceof WebAssembly.RuntimeError))
			throw error;
		console.error(formatTrap(wasm, error));
		broken = true;
		// The host only shows errors of its own calls.
		setTimeout(poke);
		return undefined;
	}
}

/** A step the host knows nothing of. Who takes it has to draw it, if there is one: see quick.js. */
export function stepAlone(...event) {
	const frame = guarded(() => inner.step(performance.now(), ...event));
	if (frame) queueMicrotask(() => tellListeners(frame));
	return frame;
}

/** The last frame the host got, without its bytes, and when that was. */
export const hostFrame = () => hosted;

function tellListeners({ surfaces, runs }) {
	if (!ready()) return;
	if (learnLetters(runs.map((run) => run.text).join(""), tell))
		setTimeout(wake);
	const state = report();
	if (!state) return;
	for (const listener of listeners) listener({ surfaces, runs, state });
}

export const ready = () => !!inner && !inner.dead && !broken;

/** Calls `listener({ surfaces, runs, state })` after every frame. `state` is what `report` gives. */
export function onFrame(listener) {
	listeners.add(listener);
}

/** Sends one `News` (editor/news.blood) and draws the result. False when it made no sense. */
export function send(news) {
	const understood = tell(news);
	wake();
	return understood;
}

/** Sends one `News` without drawing. */
export function tell(news) {
	const data = encoder.encode(JSON.stringify(news));
	const understood = guarded(() => {
		const at = wasm.blood_alloc(data.length, 16) >>> 0;
		if (!at) throw Error("No room in the memory of the editor");
		new Uint8Array(wasm.memory.buffer, at, data.length).set(data);
		const answer = wasm.tell_surface(handle, at, data.length);
		wasm.blood_free(at, data.length);
		return answer === 1;
	});
	return understood ?? false;
}

/** Measures a text before the interface gets it, so that it is right in the first frame. */
export const learn = (text) => learnLetters(text, tell);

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
	return state;
}

/** What can be seen and heard at the playhead, see `Play` in editor/plays.blood. */
export function plays() {
	return JSON.parse(guarded(() => readText(wasm.plays_surface)) ?? "[]");
}

/** The files the interface waits for, see `Wish` in editor/clip_edits.blood. */
export function wishes() {
	return JSON.parse(guarded(() => readText(wasm.wishes_surface)) ?? "[]");
}

/** The text of the project's file, or nothing when the editor stopped. */
export function projectText() {
	return guarded(() => readText(wasm.project_surface, true)) ?? "";
}

/** Reads what `copy(handle, at, size)` writes. It answers its size, and writes nothing without room. */
function readText(copy, twice = false) {
	let size = copy(handle, room.at, twice ? 0 : room.size) >>> 0;
	if (size > room.size) {
		if (room.at) wasm.blood_free(room.at, room.size);
		const wanted = Math.max(size * 2, 4096);
		room = { at: wasm.blood_alloc(wanted, 16) >>> 0, size: wanted };
		if (!room.at) throw Error("No room in the memory of the editor");
		twice = true;
	}
	if (twice) size = copy(handle, room.at, room.size) >>> 0;
	return decoder.decode(new Uint8Array(wasm.memory.buffer, room.at, size));
}

/** The fonts of the theme, as pairs of a face and a size. */
function readFonts() {
	const read = () => wasm.fonts_surface(handle, buffer, BUFFER_BYTES / 4);
	const count = guarded(read) ?? 0;
	const numbers = new Float32Array(wasm.memory.buffer, buffer, count);
	return Array.from({ length: count / 2 }, (_, i) => ({
		face: numbers[i * 2],
		size: numbers[i * 2 + 1],
	}));
}

/** Adds an input event that the host does not pass on. */
export function inject(kind, mods, a, b) {
	events.push([kind, mods, a, b]);
	wake();
}

/**
 * Draws a new frame. The host has no "draw again", but a pointer move makes it take a step. The move
 * itself is thrown away.
 */
export function wake() {
	if (ready()) poke();
}

function poke() {
	onlyWaking = true;
	document.getElementById("surface").dispatchEvent(
		new PointerEvent("pointermove", {
			isPrimary: true,
			pointerId: lastPointer,
		}),
	);
	onlyWaking = false;
}

// Before the host gets them. During a drag it only listens to the pointer that started it.
for (const kind of ["pointerdown", "pointermove", "pointerup"])
	window.addEventListener(
		kind,
		(event) => {
			if (onlyWaking || !event.isPrimary) return;
			if (kind === "pointerdown") lastPointer = event.pointerId;
			withPointer =
				(event.ctrlKey || event.metaKey ? CTRL : 0) |
				(event.shiftKey ? SHIFT : 0);
		},
		true,
	);
