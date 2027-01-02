// The page of the long film: how long a film of an hour takes to open, to jump about in, to play, to change and to write,
// beside one of a minute that is as full.

import { decodedOf, held } from "./counts.js";
import { Room } from "../../web/frame/read.js";
import { openFilm, Show } from "../../web/sources/show.js";
import { Videos } from "../../web/sources/video.js";
import { address as fileAt, BARS, limited, numberOf, TICKS } from "./readers.js";

const report = { ready: false };
window.check = report;
/** Which files have a light copy, and how often one was asked for. */
const light = { files: new Map(), asked: 0 };
const address = (kind, name) => {
	if (kind !== "light") return fileAt(kind, name);
	light.asked++;
	return light.files.has(name) ? fileAt("media", light.files.get(name)) : null;
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}
report.now = () => ({ ...held(), moduleMB: wasm ? wasm.memory.buffer.byteLength / 1e6 : 0 });

// The canvas is read by copying its texture, right after it was drawn.
let device = null;
const { configure } = GPUCanvasContext.prototype;
GPUCanvasContext.prototype.configure = function (settings) {
	device = settings.device;
	return configure.call(this, { ...settings, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
};
const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
/** The number the video carries and how many green points of a caption there are, in what the canvas shows now. */
async function seen() {
	const texture = canvas.getContext("webgpu").getCurrentTexture();
	const { width, height, format } = texture;
	const row = Math.ceil((width * 4) / 256) * 256;
	const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
	device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const data = new Uint8Array(buffer.getMappedRange());
	let n = 0;
	for (let i = 0; i < BARS; i++) if (data[Math.floor(height * 0.3) * row + Math.floor(((i + 0.5) / BARS) * width) * 4] > 128) n += 1 << i;
	const [red, blue] = format.startsWith("bgra") ? [2, 0] : [0, 2];
	let green = 0;
	for (let y = Math.floor(height * 0.75); y < height; y++) for (let x = 0; x < width; x++) if (data[y * row + x * 4 + 1] > 150 && data[y * row + x * 4 + red] < 110 && data[y * row + x * 4 + blue] < 110) green++;
	// Light copies are made with a red mark in the lower left corner.
	const corner = Math.floor(height * 0.95) * row + Math.floor(width * 0.02) * 4;
	const isLight = data[corner + red] > 150 && data[corner + 1] < 110 && data[corner + blue] < 110;
	buffer.destroy();
	return { n, green, isLight };
}

let show = null;
let film = null;
let written = null;
let listen = () => {};

/** Goes to a second and waits for the right picture: the frame `n` with a caption, or without. Milliseconds, or what it showed in the end. */
async function goTo({ seconds, n, words }) {
	const began = performance.now();
	let [right, last, took] = [false, null, 0];
	const looks = [];
	const all = [];
	listen = ({ kind }) => {
		if (kind !== "picture") return;
		const at = performance.now() - began;
		looks.push(
			seen().then((one) => {
				last = one;
				all.push([Math.round(at), one.n, one.isLight ? "light" : "file", one.green > 60]);
				if (right || one.n !== n || one.green > 60 !== words) return;
				[right, took] = [true, at];
			}),
		);
	};
	const before = performance.now();
	show.at(seconds);
	const held = performance.now() - before;
	while (!right && performance.now() - began < 10000) await pause(5);
	listen = () => {};
	await Promise.all(looks);
	return { seconds, right, ms: took, held, pictures: looks.length, last, all: took > 1000 || !right ? all : [] };
}

report.open = ({ text, files, first }) =>
	limited(
		(async () => {
			await module();
			const began = performance.now();
			film = openFilm(wasm, text, { files });
			const read = performance.now() - began;
			show = await Show.open({ canvas, film, address, told: (one) => listen(one) });
			const opened = performance.now() - began;
			const picture = await goTo(first);
			return { read, opened, picture, seconds: film.seconds, textMB: text.length / 1e6 };
		})(),
	);

report.jumps = (places) =>
	limited(
		(async () => {
			const out = [];
			for (const one of places) out.push(await goTo(one));
			return out;
		})(),
		300,
	);

/** Plays for so many seconds: pictures a second, and how long the page was held up at most. */
report.play = ({ from, seconds }) =>
	limited(
		(async () => {
			let pictures = 0;
			await show.play(from);
			listen = ({ kind }) => kind === "picture" && pictures++;
			const began = performance.now();
			let [last, worst] = [began, 0];
			while (performance.now() - began < seconds * 1000) {
				await pause(5);
				const now = performance.now();
				[worst, last] = [Math.max(worst, now - last), now];
			}
			const { late } = show.stats;
			const reached = show.stop() - from;
			listen = () => {};
			return { pictures: pictures / seconds, worst, late, reached };
		})(),
		120,
	);

/** What the module alone takes for a frame, and for a second of sound, at these seconds: the mean in milliseconds. */
report.module = (times) => {
	const room = new Room(film.wasm);
	const began = performance.now();
	for (const seconds of times) room.fill((at, cells) => film.frame(Math.round(seconds * TICKS), at, cells));
	const frames = performance.now();
	for (const seconds of times) room.fill((at, cells) => film.sounds(Math.round(seconds * TICKS), Math.round((seconds + 1) * TICKS), at, cells));
	const sounds = performance.now();
	film.again();
	return { frame: (frames - began) / times.length, sound: (sounds - frames) / times.length };
};

/** The project has another text, as after an edit: until the picture of it is there. */
report.edit = ({ text, there }) =>
	limited(
		(async () => {
			const began = performance.now();
			film.open(text);
			const read = performance.now() - began;
			show.changed();
			const picture = await goTo(there);
			return { read, picture };
		})(),
	);

/** Another text of the project while the picture stands: the numbers of all pictures from then on, until it is `n` and none came for a while. */
report.change = ({ text, n }) =>
	limited(
		(async () => {
			const looks = [];
			let [came, last] = [performance.now(), null];
			const began = came;
			listen = ({ kind }) => {
				if (kind !== "picture") return;
				came = performance.now();
				looks.push(seen().then((one) => (last = one)));
			};
			film.open(text);
			show.changed();
			while (performance.now() - came < 500 || (last?.n !== n && performance.now() - began < 15000)) await pause(20);
			listen = () => {};
			return (await Promise.all(looks)).map((one) => one.n);
		})(),
	);

report.write = ({ from, to }) =>
	limited(
		(async () => {
			const began = performance.now();
			let first = 0;
			const made = await show.export({ from, to, progress: (share) => share > 0 && (first ||= performance.now() - began) });
			written = made.bytes;
			return { ms: performance.now() - began, first, frames: made.frames, times: made.times, size: made.size, notes: made.notes };
		})(),
		400,
	);

/** Looks through the file that was written last. */
report.look = ({ from, to }) =>
	limited(
		(async () => {
			let [last, worst] = [performance.now(), 0];
			const timer = setInterval(() => {
				const now = performance.now();
				[worst, last] = [Math.max(worst, now - last), now];
			}, 1);
			try {
				return { ...(await show.look({ file: written, from, to })), worst };
			} finally {
				clearInterval(timer);
				written = null;
			}
		})(),
		200,
	);

/** Another file has a light copy now, or none of them has. */
report.light = (files) => {
	light.files = new Map(files);
	for (const [name] of files) show?.light(name);
};
/** Goes to a second and stays: what the pictures showed until it was the file itself, and how long that took. */
report.calm = ({ seconds, n }) =>
	limited(
		(async () => {
			const began = performance.now();
			const looks = [];
			listen = ({ kind }) => {
				const ms = performance.now() - began;
				if (kind === "picture") looks.push(seen().then((one) => ({ ms, right: one.n === n, isLight: one.isLight })));
			};
			show.at(seconds);
			for (let still = 0, many = 0; still < 1200 && performance.now() - began < 15000; still += 50) {
				await pause(50);
				if (looks.length !== many) [many, still] = [looks.length, 0];
			}
			listen = () => {};
			const all = await Promise.all(looks);
			return { small: all.find((one) => one.right && one.isLight)?.ms ?? null, own: all.find((one) => one.right && !one.isLight)?.ms ?? null, last: all.at(-1) ?? null };
		})(),
	);
/**
 * Drags along the timeline, to another second every 40 ms: what the memory holds at most, and what the pictures were.
 * `file` are those of the file itself, `large` how many of its frames were decoded meanwhile. With `slow`, each step
 * takes so many milliseconds to draw, as on a slow computer.
 */
report.drag = ({ places, slow = 0 }) =>
	limited(
		(async () => {
			const looks = [];
			let [step, isStep] = [0, false];
			listen = ({ kind }) => {
				if (kind !== "picture") return;
				const now = step;
				looks.push(seen().then((one) => ({ ...one, step: now })));
				for (const until = performance.now() + (isStep ? slow : 0); performance.now() < until; );
			};
			let [frameMB, decoders] = [0, 0];
			// What was on its way before is not of the drag.
			let before = -1;
			while (before !== decodedOf(3840)) {
				before = decodedOf(3840);
				await pause(500);
			}
			const began = performance.now();
			for (const seconds of places) {
				step++;
				isStep = true;
				show.at(seconds);
				isStep = false;
				await pause(40);
				const now = held();
				[frameMB, decoders] = [Math.max(frameMB, now.frameMB), Math.max(decoders, now.decoders)];
			}
			listen = () => {};
			const [large, seconds] = [decodedOf(3840) - before, (performance.now() - began) / 1000];
			const all = await Promise.all(looks);
			// A picture without a number is one before the first frame of a clip is there.
			const file = all.filter((one) => !one.isLight && one.n).map((one) => `${one.n} at step ${one.step}`);
			return { file, large, seconds, frameMB, decoders, pictures: new Set(all.map((one) => one.n)).size, light: all.filter((one) => one.isLight).length, all: all.length };
		})(),
	);
/** Plays, and looks at every fifth picture: which ones were of the light copy. */
report.playLight = ({ from, seconds }) =>
	limited(
		(async () => {
			const looks = [];
			let count = 0;
			let [frameMB, decoders] = [0, 0];
			await show.play(from);
			listen = ({ kind }) => {
				if (kind !== "picture") return;
				if (count++ % 5 === 0) looks.push(seen());
				const now = held();
				[frameMB, decoders] = [Math.max(frameMB, now.frameMB), Math.max(decoders, now.decoders)];
			};
			await pause(seconds * 1000);
			const at = show.stop();
			listen = () => {};
			const all = await Promise.all(looks);
			return { pictures: count / seconds, looks: all.map((one) => one.isLight), frameMB, decoders, at };
		})(),
	);
/** What an exact picture shows, and whether a light copy was asked for on the way. */
report.exact = ({ seconds }) =>
	limited(
		(async () => {
			const before = light.asked;
			const picture = await show.still({ seconds, width: 640, height: 360 });
			const pen = new OffscreenCanvas(640, 360).getContext("2d");
			pen.drawImage(picture, 0, 0);
			const [red, green] = pen.getImageData(12, 342, 1, 1).data;
			await show.export({ from: seconds, to: seconds + 0.2, width: 640, height: 360 });
			return { isLight: red > 150 && green < 110, asked: light.asked - before };
		})(),
	);

/** What a file and its light copy show at the same times of the file, each looked up for itself. */
report.late = ({ file, copy, times }) =>
	limited(
		(async () => {
			const videos = new Videos({ address: (kind) => fileAt("media", kind === "light" ? copy : file) });
			const frame = async (seconds, width) => {
				for (let i = 0; i < 400; i++) {
					videos.begin();
					const source = videos.frame("a", file, Math.round(seconds * TICKS));
					const reader = videos.state().find((one) => one.key.endsWith("|light") === width < 3840);
					if (source && reader?.exactFor === seconds && (source.image.displayWidth ?? source.image.width) === width) return numberOf(source);
					await pause(10);
				}
				return { n: null };
			};
			const out = [];
			try {
				videos.pace = "still";
				await frame(times[0], 3840);
				for (const seconds of times) {
					videos.pace = "play";
					const light = await frame(seconds, 1280);
					videos.pace = "still";
					out.push({ light, own: await frame(seconds, 3840) });
				}
			} finally {
				videos.close();
			}
			return out;
		})(),
	);
/** What exact pictures of these seconds show: the numbers they carry. */
report.stills = (times) =>
	limited(
		(async () => {
			const out = [];
			for (const seconds of times) {
				const image = await show.still({ seconds, width: 640, height: 360 });
				out.push(numberOf({ image }).n);
				image.close();
			}
			return out;
		})(),
	);
/** Plays, and reads the number of each picture: `[second, number]`. */
report.numbers = ({ from, seconds }) =>
	limited(
		(async () => {
			const looks = [];
			const gaps = [];
			const told = () => (show.waits?.videos ?? []).map((r) => `${r.key.split("|").slice(0, 3).map((w) => w.replace(/\.(webm|mp4)$/, "")).join("/")} want ${Math.round(r.want * 30 * 10) / 10} shows ${r.shown === null ? "-" : Math.round(r.shown * 30)} has ${r.have.map((h) => Math.round(h * 30)).join(",")}${r.isSeeking ? " seeks" : ""}${r.isDecoding ? "" : " idle"}`).join("; ");
			let began = 0;
			listen = ({ kind, seconds: at }) => {
				if (kind !== "picture") return;
				const ms = performance.now() - began;
				const state = told();
				looks.push(seen().then(({ n }) => ({ at, n, ms, state, read: performance.now() - began - ms })));
			};
			await show.play(from);
			began = performance.now();
			let [last, isOn] = [began, true];
			const tick = () => {
				const now = performance.now();
				gaps.push(now - last);
				last = now;
				if (isOn) setTimeout(tick, 0);
			};
			tick();
			await pause(seconds * 1000);
			isOn = false;
			show.stop();
			listen = () => {};
			return { all: await Promise.all(looks), gaps };
		})(),
	);
report.asked = () => light.asked;
report.notes = () => show.notes;

report.end = async () => {
	show.close();
	film.close();
	await pause(500);
	return report.now();
};

report.ready = true;
