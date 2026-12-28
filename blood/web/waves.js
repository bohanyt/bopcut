// How loud a file is as it goes on, for the drawing of its sound (trimmer.js). A file is heard once, a few seconds of it at a
// time, and what is known so far can be drawn already.
import { media } from "./media.js";
import { soundOfFile } from "./needs.js";
import { each } from "./sound/measure.js";

/** So many tops a second. */
const TOPS = 50;

/** By the file's id: `{ tops, count, whole, error }`, see `waveOf`. */
const waves = new Map();
let emptied = 0;

/**
 * The tops of a file's sound: `count` of them so far, `TOPS` a second, from 0 to 255. `told` is called when there are more.
 * `signal` stops the listening; the next call begins again. Null for a file without sound.
 */
export function waveOf(id, { told, signal }) {
	if (emptied !== media.emptied) {
		emptied = media.emptied;
		waves.clear();
	}
	const file = media.get(id);
	if (!file?.url || file.silent || !["video", "sound"].includes(file.what)) return null;
	const known = waves.get(id);
	if (known) return known;
	const wave = { tops: new Uint8Array(Math.ceil(file.seconds * TOPS) + 1), count: 0, whole: false, error: "" };
	waves.set(id, wave);
	soundOfFile("media", id, (pieces, { rate }) => hear(wave, pieces, rate, told), { signal }).then(
		() => {
			wave.whole = true;
			told();
		},
		(error) => {
			if (signal.aborted) {
				waves.delete(id);
				// It may be open again by now.
				return told();
			}
			wave.error = error.message;
			console.info(`No drawing of the sound of ${file.info.name}: ${error.message}`);
		},
	);
	return wave;
}

async function hear(wave, pieces, rate, told) {
	let top = 0;
	let left = 0;
	for await (const { left: one, right: other, rate: its } of each(pieces, rate)) {
		const long = its / TOPS;
		for (let i = 0; i < one.length; i++) {
			top = Math.max(top, Math.abs(one[i]), Math.abs(other[i]));
			if (++left < long) continue;
			left -= long;
			if (wave.count < wave.tops.length) wave.tops[wave.count++] = Math.min(255, Math.round(top * 255));
			top = 0;
		}
		told();
	}
}

/**
 * Draws what is known between two seconds over the width of the canvas: around the line `middle`, as high as `high` to each
 * side at most, or only upward from it.
 */
export function drawWave(ink, wave, [from, to], { middle, high, upward = false }) {
	const wide = ink.canvas.width;
	ink.beginPath();
	for (let x = 0; x < wide; x++) {
		const first = Math.floor((from + (x / wide) * (to - from)) * TOPS);
		const last = Math.max(first + 1, Math.ceil((from + ((x + 1) / wide) * (to - from)) * TOPS));
		if (first >= wave.count) break;
		let top = 0;
		for (let i = first; i < last && i < wave.count; i++) top = Math.max(top, wave.tops[i]);
		// Soft sounds can be seen too.
		const tall = Math.max(0.5, (top / 255) ** 0.65 * high);
		ink.rect(x, middle - tall, 1, upward ? tall : 2 * tall);
	}
	ink.fill();
}
