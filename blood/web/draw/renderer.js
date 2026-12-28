// Draws the frames of the interface. toolkit/host.js gets this instead of toolkit/render.js (see
// the import map in index.html).
//
// The toolkit draws text on two window-sized 2D canvases, every frame anew, and that was most of
// the cost of a frame. Here text and pictures are drawn by the graphics card, a frame that looks
// like the one before is skipped, and losing the graphics card costs a frame and not the edit.
import { wake } from "../bridge.js";
import { load as loadFile } from "../toolkit/render.js";
import { openCanvas } from "./canvas.js";
import { readFrame } from "./frame.js";
import { openGpu } from "./gpu.js";
import { levels } from "./levels.js";
import { LastFrame } from "./unchanged.js";
import { pictures } from "./pictures.js";

/** Lost this often within a minute, the graphics card is not tried again. */
const MOST_LOSSES = 3;

/** What the renderer did so far, for the checks. */
export const stats = {
	kind: "",
	drawn: 0,
	skipped: 0,
	losses: 0,
	pictures: 0,
	missing: 0,
	levels: 0,
};
let machine = null;
let drawAgain = () => {};
/** Draws a frame that did not come through the host, at the size of the last one. */
export const redraw = (frame) => drawAgain(frame);
/** For the checks: takes the graphics card away. */
export const loseGraphics = () => machine?.lose?.();

export const load = (path) =>
	loadFile(path === "surface.wasm" ? "editor.wasm" : path);

/**
 * What toolkit/render.js exports, with the same arguments. The second one would end the session when
 * the graphics card is lost, so it is not used.
 */
export async function renderer(_back, _fail, _overlay) {
	const last = new LastFrame();
	let turn = 0;
	let losses = [];
	let closed = false;

	async function open() {
		const mine = ++turn;
		machine = null;
		const lost = () => {
			if (closed || mine !== turn) return;
			const now = performance.now();
			losses = [...losses.filter((time) => now - time < 60_000), now];
			stats.losses++;
			open().then(wake);
		};
		const next =
			(losses.length < MOST_LOSSES && (await tryGpu(lost))) ||
			(await openCanvas(canvases(true)));
		if (closed || mine !== turn) return next.stop();
		next.start();
		last.forget();
		machine = next;
		stats.kind = next.kind;
	}

	/** Returns false: the host never has to draw a frame again by itself. */
	function draw(frame, width, height, scale) {
		if (!machine || !(width > 0 && height > 0)) return false;
		drawAgain = (next) => draw(next, width, height, scale);
		if (last.same(frame, width, height, scale, pictures.changes)) {
			stats.skipped++;
			return false;
		}
		const { base, overlay } = readFrame(frame);
		// Without this, the browser can keep showing a menu that closed as the window shrank.
		document.getElementById("overlay").style.visibility = overlay.length
			? ""
			: "hidden";
		const layers = [levels(base), overlay.length ? levels(overlay) : null];
		stats.missing = machine.draw(frame, layers, width, height, scale);
		stats.pictures = frame.imageCount;
		stats.levels = layers[0].length;
		stats.drawn++;
		return false;
	}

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
