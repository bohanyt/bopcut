// The page of the export checks: writes films of made-up pictures and sounds, and reads them again with the
// readers of `web/sources`. A picture carries the number of its frame as light and dark bars.

import { exportFilm, exportKinds } from "../../web/sources/export.js";
import { Mix } from "../../web/sources/sound.js";
import { Videos } from "../../web/sources/video.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const TICKS = 120000;
const RATE = 48000;
const BARS = 12;
const address = (kind, name) => `/scratch/${name.startsWith("out/") ? name : `media/${name}`}`;
const limited = (work, seconds = 90) => Promise.race([work, new Promise((_, fail) => setTimeout(() => fail(Error(`no answer after ${seconds} s`)), seconds * 1000))]);

/** The list the reader would answer for a stretch: [second of the timeline, gain, second of the file]. */
const listOf = (sounds) => (from, to) =>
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

/** Draws the frame `index`: its number as bars, on a colour that moves, so that the encoder has work. */
function painter(width, height) {
	const ink = new OffscreenCanvas(width, height).getContext("2d");
	return (seconds, index) => {
		ink.fillStyle = `hsl(${(index * 7) % 360} 60% 40%)`;
		ink.fillRect(0, 0, width, height);
		for (let i = 0; i < BARS; i++) {
			ink.fillStyle = (index >> i) & 1 ? "#fff" : "#000";
			ink.fillRect(Math.floor((i / BARS) * width), Math.floor(height * 0.25), Math.ceil(width / BARS), Math.floor(height * 0.5));
		}
		return ink.canvas;
	};
}

let eye = null;
function numberOf(source) {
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
async function framesOf(name, times) {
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
async function soundOf(name, seconds) {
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

/** A stream that remembers what happened to it, as a file of the person would. */
function fakeFile() {
	const state = { parts: [], size: 0, isClosed: false, isGivenUp: false };
	const stream = new WritableStream({
		write({ position, data }) {
			state.parts.push([position, data.slice()]);
			state.size = Math.max(state.size, position + data.byteLength);
		},
		close() {
			state.isClosed = true;
		},
		abort() {
			state.isGivenUp = true;
		},
	});
	const bytes = () => {
		const all = new Uint8Array(state.size);
		for (const [position, data] of state.parts) all.set(data, position);
		return all;
	};
	return { state, stream, bytes };
}

const kept = (name, bytes) => fetch(`/scratch/out/${name}`, { method: "PUT", body: bytes });

/**
 * Writes a film and says what came of it. `sound`: "tone" or "clicks". `stopAt` stops it at that frame,
 * `breakAt` lets the drawing of that frame fail. `to`: "memory", "stream" or "disk" (a file of the browser's own
 * folder for pages).
 */
report.film = (c) =>
	limited(
		(async () => {
			const { width, height, fps, seconds, name } = c;
			const paint = painter(width, height);
			const sounds = c.sound === "clicks" ? [{ clip: "c1", name: "clicks.wav", points: [[0, 1, 0], [seconds, 1, seconds]] }] : c.sound === "tone" ? [{ clip: "c1", name: "long.wav", points: [[0, 1, 0], [seconds, 1, seconds]] }] : null;
			const mix = sounds ? new Mix({ address, sounds: listOf(sounds), rate: RATE }) : null;
			const stop = new AbortController();
			const fake = c.to === "stream" ? fakeFile() : null;
			let handle = null;
			if (c.to === "disk") handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
			const shares = [];
			const began = performance.now();
			let made = null;
			let failure = null;
			try {
				made = await exportFilm({
					width,
					height,
					fps,
					seconds,
					mix,
					writable: fake?.stream,
					file: handle,
					signal: stop.signal,
					progress: (share) => shares.push(share),
					picture: (time, index) => {
						if (index === c.stopAt) stop.abort();
						if (index === c.breakAt) throw Error("the drawing broke");
						if (c.slow) return new Promise((done) => setTimeout(() => done(paint(time, index)), c.slow));
						return paint(time, index);
					},
				});
			} catch (e) {
				failure = `${e?.name ?? "Error"}: ${e?.message ?? e}`;
			}
			const out = { failure, ms: Math.round(performance.now() - began), isRising: shares.every((share, i) => i === 0 || share >= shares[i - 1]), lastShare: shares[shares.length - 1] ?? null, mixNotes: mix?.notes.map((n) => n.problem) ?? [] };
			mix?.close();
			if (fake) out.stream = { ...fake.state, parts: fake.state.parts.length };
			if (handle) out.disk = await diskOf(name);
			if (made) {
				const bytes = made.bytes ?? (fake ? fake.bytes() : new Uint8Array(await (await handle.getFile()).arrayBuffer()));
				out.made = { ...made, bytes: bytes.byteLength, isInMemory: !!made.bytes };
				await kept(name, bytes);
			}
			return out;
		})(),
		c.limit ?? 90,
	);

/** What the browser's folder for pages holds under a name: its size, or null when there is no such file. */
async function diskOf(name) {
	try {
		const handle = await (await navigator.storage.getDirectory()).getFileHandle(name);
		return { size: (await handle.getFile()).size };
	} catch {
		return null;
	}
}
report.disk = diskOf;

/** Reads a film that was kept: frames by time, and its sound. */
report.read = (c) => limited((async () => ({ frames: await framesOf(`out/${c.name}`, c.times), sound: c.sound ? await soundOf(`out/${c.name}`, c.seconds) : null }))(), 90);

report.kinds = (c) => exportKinds(c);

report.ready = true;
