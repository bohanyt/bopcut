// The bridge to the wasm module. toolkit/host.js gets this instead of toolkit/window.js (see the
// import map in index.html). It opens the same window and keeps hold of the module, so the page can
// send news to the interface, read its report, and be told about every frame.
import { learnFonts, learnLetters } from "./letters.js";
import { openWindow as openToolkitWindow } from "./toolkit/window.js";

/** Words of `Editor.report` in editor/app.blood. */
const REPORT_WORDS = 9;
const BUFFER_BYTES = 256;

let wasm = null;
let handle = 0n;
let buffer = 0;
let inner = null;
let hosted = null;
let lastPointer = 1;
let onlyWaking = false;
const events = [];
const listeners = new Set();
const encoder = new TextEncoder();

export async function openWindow(bytes, width, height, reduced) {
	inner = await openAndKeepModule(bytes, width, height, reduced);
	buffer = wasm.blood_alloc(BUFFER_BYTES, 16) >>> 0;
	learnFonts(readFonts(), tell);
	return {
		get dead() {
			return inner.dead;
		},
		edit: (...args) => inner.edit(...args),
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
	for (const event of events.splice(0)) inner.step(now, ...event);
	const frame = onlyWaking
		? inner.step(now)
		: inner.step(now, kind, mods, a, b);
	onlyWaking = false;
	hosted = { frame, time: performance.now() };
	// After the host has painted: the frame's bytes are gone with the next call into the module.
	queueMicrotask(() => tellListeners(frame));
	return frame;
}

/** A step the host knows nothing of. Who takes it has to draw it: see quick.js. */
export function stepAlone(...event) {
	const frame = inner.step(performance.now(), ...event);
	queueMicrotask(() => tellListeners(frame));
	return frame;
}

/** The last frame the host got, without its bytes, and when that was. */
export const hostFrame = () => hosted;

function tellListeners({ surfaces, runs }) {
	if (!ready()) return;
	if (learnLetters(runs.map((run) => run.text).join(""), tell))
		setTimeout(wake);
	const state = report();
	for (const listener of listeners) listener({ surfaces, runs, state });
}

export const ready = () => !!inner && !inner.dead;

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
	if (!ready()) return false;
	const data = encoder.encode(JSON.stringify(news));
	const at = wasm.blood_alloc(data.length, 16) >>> 0;
	if (!at) throw Error("No room in the memory of the editor");
	new Uint8Array(wasm.memory.buffer, at, data.length).set(data);
	const understood = wasm.tell_surface(handle, at, data.length) === 1;
	wasm.blood_free(at, data.length);
	return understood;
}

/** Measures a text before the interface gets it, so that it is right in the first frame. */
export const learn = (text) => learnLetters(text, tell);

/** Reads `Editor.report`: what the page itself needs to know. Times are in milliseconds. */
export function report() {
	if (!ready() || !wasm.report_surface(handle, buffer, REPORT_WORDS))
		return null;
	const words = new Uint32Array(wasm.memory.buffer, buffer, REPORT_WORDS);
	const [playing, playhead, media, sourceTime, clips] = words;
	const [scroll, duration, selected, height] = words.subarray(5);
	return {
		playing: playing === 1,
		playhead,
		media,
		sourceTime,
		clips,
		scroll,
		duration,
		selected,
		height,
	};
}

/** The fonts of the theme, as pairs of a face and a size. */
function readFonts() {
	const count = wasm.fonts_surface(handle, buffer, BUFFER_BYTES / 4);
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
	const surface = document.getElementById("surface");
	if (!ready() || !surface) return;
	onlyWaking = true;
	surface.dispatchEvent(
		new PointerEvent("pointermove", {
			isPrimary: true,
			pointerId: lastPointer,
		}),
	);
	onlyWaking = false;
}

// During a drag the host only listens to the pointer that started it.
window.addEventListener(
	"pointerdown",
	(event) => {
		if (event.isPrimary) lastPointer = event.pointerId;
	},
	true,
);
