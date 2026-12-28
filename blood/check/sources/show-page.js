// The page of the `show` checks: opens real projects through the module of `reel` and uses the calls a page has.

import { openFilm, Show } from "../../web/sources/show.js";
import { address, framesOf, kept, limited, soundOf } from "./readers.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const BARS = 12;
const canvas = document.getElementById("film");
let eye = null;
/** The number the video in a picture carries, and how bright the place of the text is: the lower fifth, the middle half. */
function seen(image) {
	const { width, height } = image;
	if (!eye || eye.canvas.width !== width || eye.canvas.height !== height) eye = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	eye.clearRect(0, 0, width, height);
	eye.drawImage(image, 0, 0);
	const row = eye.getImageData(0, Math.floor(height * 0.3), width, 1).data;
	let n = 0;
	for (let i = 0; i < BARS; i++) if (row[Math.floor(((i + 0.5) / BARS) * width) * 4] > 128) n += 1 << i;
	const low = eye.getImageData(Math.floor(width * 0.25), Math.floor(height * 0.8), Math.floor(width * 0.5), Math.floor(height * 0.2)).data;
	let green = 0;
	for (let i = 0; i < low.length; i += 4) if (low[i + 1] > 150 && low[i] < 100 && low[i + 2] < 100) green++;
	return { n, green };
}

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}

let show = null;
let film = null;
let listen = () => {};
const told = [];
const next = (kind, seconds = 10) =>
	new Promise((done, fail) => {
		const timer = setTimeout(() => fail(Error(`never told of "${kind}"`)), seconds * 1000);
		const before = listen;
		listen = (one) => {
			before(one);
			if (one.kind !== kind) return;
			clearTimeout(timer);
			listen = before;
			done(one);
		};
	});

report.open = ({ text, files }) =>
	limited(
		(async () => {
			film = openFilm(await module(), text, { files });
			show = await Show.open({ canvas, film, address, told: (one) => (told.push(one.kind), listen(one)) });
			return { width: film.width, height: film.height, fps: film.fps, seconds: film.seconds };
		})(),
	);

/** Exact pictures of these seconds. */
report.stills = (times, more = {}) =>
	limited(
		(async () => {
			const out = [];
			for (const seconds of times) {
				const image = await show.still({ seconds, ...more });
				out.push({ ...seen(image), width: image.width });
				image.close();
			}
			return { pictures: out, notes: show.notes };
		})(),
	);

/** What the canvas shows after `at`, once the video had time to come: the last picture that was told of. */
report.at = (times) =>
	limited(
		(async () => {
			const out = [];
			for (const seconds of times) {
				let last = null;
				listen = () => (last = seen(canvas));
				show.at(seconds);
				const until = performance.now() + 400;
				while (performance.now() < until) await new Promise((done) => setTimeout(done, 20));
				out.push(last);
			}
			listen = () => {};
			return out;
		})(),
	);

/** Plays from one second to the end or to another: what each picture showed, when. `edit` changes the project in the middle. */
report.play = ({ from, to = null, edit = null, editAt = 0 }) =>
	limited(
		(async () => {
			const pictures = [];
			let left = 0;
			listen = (one) => {
				if (one.kind !== "picture" || !show.playing) return;
				if (show.stats.left.sources) left++;
				pictures.push([one.seconds, show.time, seen(canvas)]);
			};
			const began = performance.now();
			const ended = to === null ? next("ended", 30) : null;
			await show.play(from);
			const started = performance.now() - began;
			let edited = !edit;
			if (ended) await ended;
			else
				while (show.time < to) {
					await new Promise((done) => setTimeout(done, 10));
					if (!edited && show.time >= editAt) {
						edited = true;
						film.open(edit);
						show.changed();
					}
				}
			const stoppedAt = show.stop();
			listen = () => {};
			return { pictures, left, started: Math.round(started), stoppedAt, late: show.stats.late, playing: show.playing, notes: show.notes };
		})(),
	);

/** Another text of the project, shown at once. */
report.edit = (text) => {
	film.open(text);
	show.changed();
};

/** Writes the film with the call of a page, while the preview is moved about, and reads it again. */
report.export = ({ name, times, seconds, ...more }) =>
	limited(
		(async () => {
			const shares = [];
			const began = performance.now();
			let moves = 0;
			const timer = setInterval(() => show.at((moves++ % 20) / 10), 60);
			const made = await show.export({ progress: (share) => shares.push(share), ...more }).finally(() => clearInterval(timer));
			const ms = Math.round(performance.now() - began);
			await kept(name, made.bytes);
			const frames = await framesOf(`out/${name}`, times);
			const sound = seconds ? await soundOf(`out/${name}`, seconds) : null;
			return { made: { ...made, bytes: made.bytes.byteLength }, ms, moves, last: shares.at(-1), frames, rms: sound?.rms, heard: sound?.info };
		})(),
	);

/** An export that is stopped: how it ends, and that the preview still draws. */
report.stopped = () =>
	limited(
		(async () => {
			const stop = new AbortController();
			let failure = null;
			await show.export({ signal: stop.signal, progress: (share) => share > 0.2 && stop.abort() }).catch((e) => (failure = e.name));
			const one = next("picture");
			show.resize(320, 180);
			await one;
			const small = seen(canvas);
			show.resize(640, 360);
			return { failure, small };
		})(),
	);

/** The card is taken away: the next picture comes from another one. */
report.lose = () =>
	limited(
		(async () => {
			const ask = GPUAdapter.prototype.requestDevice;
			let device = null;
			GPUAdapter.prototype.requestDevice = async function (...args) {
				return (device = await ask.apply(this, args));
			};
			const other = document.createElement("canvas");
			[other.width, other.height] = [320, 180];
			const pictures = [];
			const second = await Show.open({ canvas: other, film: openFilm(await module(), report.text, { files: report.files }), address, told: (one) => one.kind === "picture" && pictures.push(seen(other)) });
			second.at(0.5);
			await new Promise((done) => setTimeout(done, 600));
			const before = pictures.at(-1);
			pictures.length = 0;
			device.destroy();
			await new Promise((done) => setTimeout(done, 1500));
			const after = pictures.at(-1);
			second.close();
			GPUAdapter.prototype.requestDevice = ask;
			return { before, after };
		})(),
	);

report.close = () => {
	show.close();
	film.close();
	return wasm.memory.buffer.byteLength;
};

report.ready = true;
