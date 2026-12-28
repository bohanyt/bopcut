// Reads films again for the checks, with the readers of `web/sources`: which frame a picture is, by the light and
// dark bars it carries, and what a sound holds.

import { Mix } from "../../web/sources/sound.js";
import { Videos } from "../../web/sources/video.js";

export const TICKS = 120000;
export const RATE = 48000;
export const BARS = 12;
export const address = (kind, name) => `/scratch/${name.startsWith("out/") ? name : `media/${name}`}`;
export const limited = (work, seconds = 90) => Promise.race([work, new Promise((_, fail) => setTimeout(() => fail(Error(`no answer after ${seconds} s`)), seconds * 1000))]);

/** The list the reader would answer for a stretch: [second of the timeline, gain, second of the file]. */
export const listOf = (sounds) => (from, to) =>
	sounds
		.filter((s) => s.points[0][0] * TICKS < to && s.points[s.points.length - 1][0] * TICKS > from)
		.map((s) => ({
			clip: s.clip,
			source: "media",
			name: s.name,
			keepsPitch: false,
			within: [],
			settings: { all: () => ({}) },
			buses: [],
			points: { count: s.points.length, time: (i) => s.points[i][0] * TICKS, gain: (i) => s.points[i][1], media: (i) => s.points[i][2] * TICKS },
		}));

let eye = null;
export function numberOf(source) {
	const image = source.image;
	const width = image.displayWidth ?? image.width;
	const height = image.displayHeight ?? image.height;
	if (!eye || eye.canvas.width !== width || eye.canvas.height !== height) eye = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	eye.drawImage(image, 0, 0, width, height);
	const data = eye.getImageData(0, Math.floor(height / 2), width, 1).data;
	let n = 0;
	for (let i = 0; i < BARS; i++) if (data[Math.floor(((i + 0.5) / BARS) * width) * 4] > 128) n += 1 << i;
	return { n, width, height };
}

/** The frames of a file at these seconds, by the numbers they carry. */
export async function framesOf(name, times) {
	const videos = new Videos({ address, exact: true });
	const numbers = [];
	let size = null;
	for (const t of times) {
		let source = null;
		for (let round = 0; round < 4 && !source; round++) {
			videos.begin();
			source = videos.frame("a", name, Math.round(t * TICKS));
			if (!source) await videos.settled(8000);
		}
		const seen = source ? numberOf(source) : null;
		numbers.push(seen ? seen.n : null);
		size ??= seen ? [seen.width, seen.height] : null;
	}
	const info = await videos.describe(name);
	const notes = videos.notes.map((n) => n.problem);
	videos.close();
	return { numbers, size, info, notes };
}

/** The sound of a file, as the mix reads it: its level and where its clicks are. */
export async function soundOf(name, seconds) {
	const mix = new Mix({ address, sounds: listOf([{ clip: "c", name, points: [[0, 1, 0], [seconds, 1, seconds]] }]), rate: RATE });
	const info = await mix.describe("media", name);
	const left = new Float32Array(Math.round(seconds * RATE));
	let at = 0;
	for await (const piece of mix.render(0, seconds)) {
		left.set(piece.getChannelData(0), at);
		at += piece.length;
	}
	const [a, b] = [Math.round(0.5 * RATE), left.length - Math.round(0.25 * RATE)];
	let sum = 0;
	for (let i = a; i < b; i++) sum += left[i] * left[i];
	const clicks = [];
	let quiet = 400;
	for (let i = 0; i < left.length; i++) {
		if (Math.abs(left[i]) > 0.3) {
			if (quiet >= 400) clicks.push(i);
			quiet = 0;
		} else quiet++;
	}
	const notes = mix.notes.map((n) => n.problem);
	mix.close();
	return { info, rms: Math.sqrt(sum / Math.max(1, b - a)), clicks, notes };
}

/** Hands a file to the server of the checks: it is `out/<name>` from then on. */
export const kept = (name, bytes) => fetch(`/scratch/out/${name}`, { method: "PUT", body: bytes });
