// Draws the frames of the interface for ui/host.js.
//
// Text and pictures are drawn by the graphics card, a frame that looks like the one before is
// skipped, and losing the graphics card costs a frame and not the edit. Without a graphics card
// only the places that changed are drawn (canvas.js).
import { wake } from "../bridge.js";
import { onLetters } from "../letters/letters.js";
import { load as loadFile } from "../ui/render.js";
import { openCanvas } from "./canvas.js";
import { readFrame } from "./frame.js";
import { openGpu } from "./gpu.js";
import { levels } from "./levels.js";
import { LastFrame } from "./unchanged.js";
import { pictures } from "./pictures.js";

/** Lost this often, the graphics card is not tried again: the page stays on Canvas 2D. */
const MOST_LOSSES = 2;

/** What the renderer did so far, for the checks. */
export const stats = {
	kind: "",
	drawn: 0,
	skipped: 0,
	losses: 0,
	pictures: 0,
	missing: 0,
	levels: 0,
	/** Frames of which only the places that changed were drawn, and how much of the canvas the last frame was. */
	partly: 0,
	share: 1,
	/** The places the last frame was drawn in, in pixels, or null for all of the canvas. */
	places: null,
};
let machine = null;
let drawAgain = () => {};
/**
 * Draws a frame that did not come through the host, at the size of the last one. `whole` when
 * it is known that most of it changed.
 */
export const redraw = (frame, whole = false) => drawAgain(frame, whole);
/** For the checks: takes the graphics card away. */
export const loseGraphics = () => machine?.lose?.();
let wholeNext = () => {};
/** For the checks: draws the last frame again, all of it. */
export function drawWhole() {
	wholeNext();
	wake();
}
onLetters(drawWhole);

/** The module lies beside these files, and on a website not beside the page. */
export const load = (path) =>
	loadFile(path === "surface.wasm" ? new URL("../editor.wasm", import.meta.url).href : path);

/** `[kind, draw, stop]` for the host. The canvases are found by their ids, as they get replaced. */
export async function renderer() {
	const last = new LastFrame();
	let turn = 0;
	let losses = 0;
	let closed = false;

	async function open() {
		const mine = ++turn;
		machine = null;
		const lost = () => {
			if (closed || mine !== turn) return;
			losses++;
			stats.losses++;
			open().then(wake);
		};
		const next =
			(losses < MOST_LOSSES && (await tryGpu(lost))) ||
			openCanvas(canvases(true), drawWhole);
		if (closed || mine !== turn) return next.stop();
		next.start();
		last.forget();
		machine = next;
		stats.kind = next.kind;
	}

	/** Returns false: the host never has to draw a frame again by itself. */
	function draw(frame, width, height, scale, whole = false) {
		if (!machine || !(width > 0 && height > 0)) return false;
		drawAgain = (next, whole) => draw(next, width, height, scale, whole);
		// While the module starts again the host shows its last frame once more, whose bytes may be gone with the memory they
		// were in: what is on the screen stays.
		if (frame.count && !frame.quads.length) return false;
		if (last.same(frame, width, height, scale, pictures.changes)) {
			stats.skipped++;
			return false;
		}
		const { base, overlay } = readFrame(frame);
		// Without this, the browser can keep showing a menu that closed as the window shrank.
		document.getElementById("overlay").style.visibility = overlay.length
			? ""
			: "hidden";
		const lists = [base, overlay.length ? overlay : null];
		if (machine.takesItems) {
			const made = machine.draw(frame, lists, width, height, scale, whole);
			stats.missing = made.missing;
			stats.levels = made.levels;
			stats.share = made.share;
			stats.places = made.places;
			if (made.share < 1) stats.partly++;
		} else {
			const layers = lists.map((items) => items && levels(items));
			stats.missing = machine.draw(frame, layers, width, height, scale);
			stats.levels = layers[0].length;
		}
		stats.pictures = frame.imageCount;
		stats.drawn++;
		return false;
	}
	wholeNext = () => {
		last.forget();
		machine?.forget?.();
	};

	await open();
	return [
		stats.kind,
		draw,
		() => {
			closed = true;
			machine?.stop();
			machine = null;
		},
	];
}

async function tryGpu(lost) {
	try {
		return await openGpu(canvases(false), lost);
	} catch (error) {
		console.info("Drawing without WebGPU:", error.message);
		return null;
	}
}

/**
 * The canvas of the window and the one of its menus and dialogs. A canvas that WebGPU had can't be
 * used for anything else, so Canvas 2D starts with fresh ones.
 */
function canvases(fresh) {
	return ["back", "overlay"].map((id) => {
		const canvas = document.getElementById(id);
		if (!fresh) return canvas;
		const copy = canvas.cloneNode();
		copy.setAttribute("aria-hidden", "true");
		canvas.replaceWith(copy);
		return copy;
	});
}
