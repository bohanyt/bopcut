// How far two pictures, or two sounds, are apart for a person.
//
// Pictures are looked at in half their size. A point counts as another one when no point near it (REACH points around, so
// 4 of 1080 in width) in the other picture comes within SHADE of it, in any of its colours: an edge that is a pixel off or
// drawn softer is none, a line that is 5 pixels off, another size, colour, break or moment is. Both ways, so that what is
// missing counts as what is too much.

import { execFileSync } from "node:child_process";

const REACH = 2;
const SHADE = 28;
const [W, H] = [540, 960];

const raw = (args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...args, "-"], { maxBuffer: 1 << 30 });
/** The points of a picture file, or of the moment `at` of a film. */
export const pointsOf = (file, at = null) => raw(["-i", file, "-vf", `${at === null ? "" : `select='gte(t,${at - 0.001})',`}scale=${W}:${H}:flags=area,format=rgb24`, "-frames:v", "1", "-f", "rawvideo"]);

/** `share`: the part of all points that are another one; `box` where they are, in points of the film; `mean` of 255 over all. */
export function apart(a, b) {
	const other = new Uint8Array(W * H);
	/** Whether what `one` has at a point is nowhere near it in `two`, in one of its colours. */
	const isGone = (one, two, x, y) => {
		for (let c = 0; c < 3; c++) {
			const is = one[(y * W + x) * 3 + c];
			let [least, most] = [255, 0];
			for (let v = Math.max(0, y - REACH); v <= Math.min(H - 1, y + REACH); v++)
				for (let u = Math.max(0, x - REACH); u <= Math.min(W - 1, x + REACH); u++) {
					const near = two[(v * W + u) * 3 + c];
					if (near < least) least = near;
					if (near > most) most = near;
				}
			if (is < least - SHADE || is > most + SHADE) return true;
		}
		return false;
	};
	let sum = 0;
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; x++) {
			let far = 0;
			for (let i = (y * W + x) * 3, end = i + 3; i < end; i++) {
				const by = Math.abs(a[i] - b[i]);
				sum += by;
				if (by > far) far = by;
			}
			if (far > SHADE && (isGone(a, b, x, y) || isGone(b, a, x, y))) other[y * W + x] = 1;
		}
	let count = 0;
	const box = [W, H, 0, 0];
	for (let i = 0; i < W * H; i++)
		if (other[i]) {
			const [x, y] = [i % W, Math.floor(i / W)];
			count++;
			[box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)];
		}
	return { share: count / (W * H), box: count ? box.map((v) => v * 2) : null, mean: sum / (W * H * 3) };
}

// Sounds: how loud each twentieth of a second is, on each side.

const RATE = 48000;
const PART = RATE / 20;
/** The samples of a sound, both sides in turn. */
export function samplesOf(file) {
	const bytes = raw(["-i", file, "-ac", "2", "-ar", String(RATE), "-f", "f32le"]);
	return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}
const loudness = (samples, from, side) => {
	let sum = 0;
	for (let i = from; i < from + PART; i++) sum += (samples[i * 2 + side] ?? 0) ** 2;
	return 10 * Math.log10(sum / PART + 1e-7);
};
/**
 * Between two seconds: `most` the largest and `mean` the mean difference in dB of a twentieth of a second, the ends of
 * the stretch left out; `late` how many milliseconds the second one comes later; `level` by how many dB it is louder.
 */
export function heardApart(a, b, from, to) {
	const [one, two] = [Math.round(from * RATE), Math.round(to * RATE)];
	let [most, at, sum, count] = [0, 0, 0, 0];
	let level = 0;
	for (let i = one; i + PART <= two; i += PART)
		for (const side of [0, 1]) {
			const [x, y] = [loudness(a, i, side), loudness(b, i, side)];
			if (Math.max(x, y) < -60) continue;
			const by = Math.abs(x - y);
			if (by > most) [most, at] = [by, (i - one) / RATE];
			sum += by;
			level += y - x;
			count++;
		}
	// The shift at which the two are most alike, looked for 40 ms to each side.
	let [best, late] = [-Infinity, 0];
	for (let shift = -1920; shift <= 1920; shift += 8) {
		let like = 0;
		for (let i = Math.max(one, 1920); i < two - 1920; i += 7) like += (a[i * 2] ?? 0) * (b[(i + shift) * 2] ?? 0);
		if (like > best * (1 + 1e-6)) [best, late] = [like, shift / 48];
	}
	return { most, at, mean: count ? sum / count : 0, late: count && best > 0 ? late : 0, level: count ? level / count : 0 };
}
