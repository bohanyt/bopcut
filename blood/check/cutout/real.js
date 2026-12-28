// Cuts made-up films out with the real models, as the editor's page does, and compares every picture of the mask with
// what was painted. `window.check` is for real.mjs.
import * as media from "mediabunny";
import { Cutouts } from "/web/cutout/cutout.js";
import { room, scenes } from "./scene.js";

const [W, H] = [640, 360];
const inkOf = (w, h) => new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });

async function kept(name, blob) {
	const answer = await fetch(`/scratch/out/${name}`, { method: "PUT", body: blob });
	if (!answer.ok) throw Error(`${name} was not kept`);
}

function painted(scene, t, w = W, h = H) {
	const ink = inkOf(w, h);
	ink.fillStyle = scenes[scene].behind ?? "#777";
	ink.fillRect(0, 0, w, h);
	if (!scenes[scene].behind) room(ink, w, h);
	scenes[scene].others?.(ink, w, h, t);
	scenes[scene].thing(ink, w, h, t);
	return ink.canvas;
}

/** The right mask: how much of each pixel the thing covers. */
function right(scene, t, w, h) {
	const ink = inkOf(w, h);
	scenes[scene].thing(ink, w, h, t);
	const { data } = ink.getImageData(0, 0, w, h);
	return Uint8Array.from({ length: w * h }, (_, i) => data[4 * i + 3]);
}

/** Writes a film with a picture at each of `times`, which are seconds of the scene; in the file they are `begin` later. */
async function film(name, scene, times, { begin = 0, turn = 0, last = 0.04 } = {}) {
	const target = new media.BufferTarget();
	const output = new media.Output({ format: name.endsWith(".mp4") ? new media.Mp4OutputFormat() : new media.WebMOutputFormat(), target });
	const source = new media.VideoSampleSource({ codec: "vp9", bitrate: 6e6, keyFrameInterval: 0.5 });
	output.addVideoTrack(source, { rotation: turn });
	await output.start();
	for (const [i, t] of times.entries()) {
		let canvas = painted(scene, t);
		if (turn) {
			// It lies on its side in the file, and the file says how it is turned.
			const ink = inkOf(H, W);
			ink.translate(H / 2, W / 2);
			ink.rotate((-turn * Math.PI) / 180);
			ink.drawImage(canvas, -W / 2, -H / 2);
			canvas = ink.canvas;
		}
		const sample = new media.VideoSample(canvas, { timestamp: begin + t, duration: (times[i + 1] ?? t + last) - t });
		await source.add(sample);
		sample.close();
	}
	await output.finalize();
	await kept(name, new Blob([target.buffer]));
}

/** The pictures of a video of SCRATCH: `[{ time, ink }]`. */
async function pictures(name) {
	const input = new media.Input({ formats: media.ALL_FORMATS, source: new media.UrlSource(`/scratch/out/${name}`) });
	const track = await input.getPrimaryVideoTrack();
	const out = [];
	for await (const sample of new media.VideoSampleSink(track).samples()) {
		const ink = inkOf(track.displayWidth, track.displayHeight);
		sample.draw(ink, 0, 0, track.displayWidth, track.displayHeight);
		out.push({ time: sample.timestamp, ink });
		sample.close();
	}
	input.dispose();
	return out;
}

/**
 * How well a mask fits: `same`, the share of the pixels in either that both have; `x` and `y`, how far its middle is
 * off, in pixels; `far`, how many wrong pixels are more than three from the right edge.
 */
function fit(mask, truth, w, h) {
	let [both, either, far] = [0, 0, 0];
	const sums = [[0, 0, 0], [0, 0, 0]];
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0; x < w; x++, i++) {
			const [a, b] = [mask[i] > 127, truth[i] > 127];
			if (a && b) both++;
			if (a || b) either++;
			for (const [n, v] of [mask[i], truth[i]].entries()) sums[n][0] += v, sums[n][1] += v * x, sums[n][2] += v * y;
			if (a !== b) {
				let isNear = false;
				for (let v = Math.max(0, y - 3); v <= Math.min(h - 1, y + 3) && !isNear; v++) for (let u = Math.max(0, x - 3); u <= Math.min(w - 1, x + 3) && !isNear; u++) isNear = truth[v * w + u] > 127 === a;
				if (!isNear) far++;
			}
		}
	const [mine, theirs] = sums;
	return { same: both / either, x: mine[1] / mine[0] - theirs[1] / theirs[0], y: mine[2] / mine[0] - theirs[2] / theirs[0], far };
}
const brightness = (ink) => {
	const { width, height } = ink.canvas;
	const { data } = ink.getImageData(0, 0, width, height);
	return Uint8Array.from({ length: width * height }, (_, i) => data[4 * i]);
};

/** Makes the picture `name`: what is seen of the thing on green, a few moments side by side. */
async function show(name, cells) {
	const ink = inkOf(W * Math.min(3, cells.length), H * Math.ceil(cells.length / 3));
	for (const [n, { canvas, mask }] of cells.entries()) {
		const one = inkOf(W, H);
		one.drawImage(canvas, 0, 0, W, H);
		const image = one.getImageData(0, 0, W, H);
		for (let i = 0; i < mask.length; i++) for (const [k, green] of [0, 190, 60].entries()) image.data[4 * i + k] = (image.data[4 * i + k] * mask[i] + green * (255 - mask[i])) / 255;
		ink.putImageData(image, W * (n % 3), H * Math.floor(n / 3));
	}
	await kept(name, await ink.canvas.convertToBlob());
}

let count = 0;
const cutouts = (device) =>
	new Cutouts({
		address: (name) => `/scratch/out/${name}`,
		keep: async (file, { name }) => {
			const own = `${++count}-${name}`;
			await kept(own, file);
			return own;
		},
		own: (name) => `/matte/p/${name}`,
		can: async () => null,
		device,
	});

const range = (n, fps) => Array.from({ length: n }, (_, i) => i / fps);
const films = {
	// As American television counts: no picture is at a round thousandth.
	"even.mp4": () => film("even.mp4", "one", range(24, 24000 / 1001)),
	// A recording of a screen: pictures come when something changes, some faster than 30 a second, and it begins at 5 s.
	"uneven.webm": () => film("uneven.webm", "one", [0, 0.02, 0.05, 0.1, 0.21, 0.23, 0.247, 0.3, 0.42, 0.5], { begin: 5, last: 0.08 }),
	"ball.mp4": () => film("ball.mp4", "ball", range(16, 30000 / 1001)),
	// The same recording of a screen as above, now with a ball.
	"jumps.webm": () => film("jumps.webm", "ball", [0, 0.02, 0.05, 0.1, 0.21, 0.23, 0.247, 0.3, 0.42, 0.5], { begin: 5, last: 0.08 }),
	"ball.png": async () => kept("ball.png", await painted("ball", 0.4, 1000, 562).convertToBlob()),
	"fast.mp4": () => film("fast.mp4", "one", range(20, 60), { last: 1 / 60 }),
	"turned.mp4": () => film("turned.mp4", "one", range(6, 12), { turn: 90, last: 1 / 12 }),
	"two.mp4": () => film("two.mp4", "two", range(18, 15)),
	"cup.mp4": () => film("cup.mp4", "cup", range(18, 15)),
	"still.png": async () => kept("still.png", await painted("one", 0.4, 1000, 562).convertToBlob()),
};

/** Cuts one out and measures it. `needs` as `cutout.make` says them, `begin` the second of the file at which the scene begins. */
async function measured(scene, needs, { begin = 0, device = "wasm", only = "" } = {}) {
	await films[needs.media]();
	const stages = {};
	const run = cutouts(device).begin(needs, { told: ({ stage, share = 1 }) => (stages[stage] = share) });
	let began = performance.now();
	const took = () => {
		const now = performance.now();
		const seconds = (now - began) / 1000;
		began = now;
		return Math.round(seconds * 10) / 10;
	};
	const seen = await run.look();
	const out = { look: { took: took(), alone: Math.round(seen.took * 10) / 10, drawn: seen.drawn }, stages };
	const image = await createImageBitmap(seen.picture);
	const ink = inkOf(image.width, image.height);
	ink.drawImage(image, 0, 0);
	const alpha = ink.getImageData(0, 0, image.width, image.height).data;
	const at = needs.kind === "image" ? 0.4 : (needs.what === "box" ? needs.at : needs.look) - begin;
	const truth = (t) => right(scene, t, image.width, image.height);
	const shown = needs.kind === "image" ? at : nearest(await timesOf(needs.media), at + begin) - begin;
	const mask = Uint8Array.from({ length: image.width * image.height }, (_, i) => alpha[4 * i + 3]);
	out.look.fit = fit(mask, truth(shown), image.width, image.height);
	await show(`${only || needs.media}-look.png`, [{ canvas: painted(scene, shown), mask: await small(mask, image.width, image.height) }]);
	if (only) return run.stop(), out;
	const made = await run.cut();
	Object.assign(out, { cut: took(), from: made.from, to: made.to, pictures: [] });
	if (needs.kind === "image") {
		const bitmap = await createImageBitmap(await (await fetch(`/scratch/out/${made.media}`)).blob());
		const own = inkOf(bitmap.width, bitmap.height);
		own.drawImage(bitmap, 0, 0);
		out.pictures.push({ size: [bitmap.width, bitmap.height], ...fit(brightness(own), right(scene, 0.4, bitmap.width, bitmap.height), bitmap.width, bitmap.height) });
		return out;
	}
	const [video, masks] = [await pictures(needs.media), await pictures(made.media)];
	const cells = [];
	for (const { time, ink: own } of masks) {
		const { width, height } = own.canvas;
		// Its own second in the film, by the clock of the film.
		const mine = video.reduce((a, b) => (Math.abs(b.time - made.from - time) < Math.abs(a.time - made.from - time) ? b : a));
		const values = brightness(own);
		const t = mine.time - begin;
		out.pictures.push({ time: mine.time, off: time + made.from - mine.time, size: [width, height], least: values.reduce((a, b) => Math.min(a, b)), most: values.reduce((a, b) => Math.max(a, b)), ...fit(values, right(scene, t, width, height), width, height) });
		if (cells.length < 9 && (masks.length <= 9 || out.pictures.length % Math.ceil(masks.length / 9) === 1)) cells.push({ canvas: mine.ink.canvas, mask: await small(values, width, height) });
	}
	out.film = video.filter(({ time }) => time >= made.from - 0.001 && time < made.to - 0.001).length;
	await show(`${needs.media}-cut.png`, cells);
	return out;
}
async function small(mask, w, h) {
	if (w === W && h === H) return mask;
	const ink = inkOf(w, h);
	ink.putImageData(new ImageData(Uint8ClampedArray.from({ length: 4 * w * h }, (_, i) => (i % 4 === 3 ? 255 : mask[i >> 2])), w, h), 0, 0);
	const less = inkOf(W, H);
	less.drawImage(ink.canvas, 0, 0, W, H);
	return brightness(less);
}
const timesOf = async (name) => (await pictures(name)).map(({ time }) => time);
const nearest = (times, at) => times.filter((time) => time <= at + 0.001).at(-1) ?? times[0];

window.check = { ready: true, measured };
