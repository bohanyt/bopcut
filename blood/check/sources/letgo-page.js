// The page of the checks for what goes wrong between two calls: something is stopped, closed, changed or broken
// while something else is on its way. What was decoded is counted, so that nothing stays behind.

import { exportFilm } from "../../web/sources/export.js";
import { Pictures } from "../../web/sources/pictures.js";
import { openFilm, Show } from "../../web/sources/show.js";
import { Mix } from "../../web/sources/sound.js";
import { Videos } from "../../web/sources/video.js";
import { address, limited, listOf, numberOf, RATE, TICKS } from "./readers.js";

const report = { ready: false };
window.check = report;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// Everything decoded and every request is counted from here on.
const bitmaps = [];
const decoded = [];
const decoders = [];
const fetched = [];
const real = { createImageBitmap: window.createImageBitmap.bind(window), ImageDecoder: window.ImageDecoder, fetch: window.fetch.bind(window) };
window.createImageBitmap = async (...args) => {
	const made = await real.createImageBitmap(...args);
	bitmaps.push(made);
	return made;
};
/** Which frame of a moving picture cannot be decoded, for the checks of damaged ones. */
let damaged = null;
window.ImageDecoder = class extends real.ImageDecoder {
	constructor(...args) {
		super(...args);
		this.isLetGo = false;
		decoders.push(this);
	}
	async decode(what) {
		if (what?.frameIndex === damaged) throw new DOMException("made to fail", "EncodingError");
		const out = await super.decode(what);
		decoded.push(out.image);
		return out;
	}
	close() {
		this.isLetGo = true;
		super.close();
	}
};
window.fetch = (what, init) => {
	fetched.push(String(what?.url ?? what));
	return real.fetch(what, init);
};
const asks = (name) => fetched.filter((one) => one.includes(name)).length;
/** What is still held of the things counted. A bitmap that is closed has no width, a frame no format. */
const held = () => ({ bitmaps: bitmaps.filter((one) => one.width > 0).length, frames: decoded.filter((one) => one.format !== null).length, decoders: decoders.filter((one) => !one.isLetGo).length });
const clean = () => {
	for (const list of [bitmaps, decoded, decoders]) list.length = 0;
	damaged = null;
};
/** An address that is known only when `open` is called. */
function gate() {
	let open;
	const wait = new Promise((done) => (open = done));
	return { address: async (...args) => (await wait, address(...args)), open };
}

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(real.fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}
const film = async ({ text, files }) => openFilm(await module(), text, { files });
const canvasOf = () => Object.assign(document.createElement("canvas"), { width: 320, height: 180 });

const cases = {
	/** The browser's own player, asked for the place it stands at already: what it shows, and how often it was waited for. */
	async plain() {
		const videos = new Videos({ address, exact: true, without: true });
		const out = [];
		for (const seconds of [0, 0, 1, 5, 5.5, 0]) {
			let [source, waits] = [null, 0];
			for (;;) {
				videos.begin();
				source = videos.frame("a", "steady.mp4", seconds * TICKS);
				if (source || waits === 5) break;
				waits++;
				// One that never answers is given up after this long, with a note. A slow computer has the time to load.
				await videos.settled(35000);
			}
			out.push([seconds, source ? numberOf(source).n : null, waits]);
		}
		const notes = videos.notes.map((n) => n.problem);
		videos.close();
		return { out, notes };
	},

	/** An export that is stopped, and one whose picture fails: whether the mix still works when they are over. */
	async exports() {
		const out = [];
		for (const how of ["stopped", "broken"]) {
			let isBusy = false;
			const mix = {
				rate: RATE,
				async *render() {
					isBusy = true;
					try {
						for (let i = 0; i < 20; i++) {
							await pause(300);
							yield new AudioBuffer({ numberOfChannels: 2, length: RATE / 2, sampleRate: RATE });
						}
					} finally {
						isBusy = false;
					}
				},
			};
			const stop = new AbortController();
			const canvas = new OffscreenCanvas(320, 180);
			canvas.getContext("2d").fillRect(0, 0, 320, 180);
			let failure = null;
			await exportFilm({
				width: 320,
				height: 180,
				seconds: 10,
				mix,
				signal: stop.signal,
				picture: async (_, index) => {
					await pause(10);
					if (index === 5 && how === "stopped") stop.abort();
					if (index === 5 && how === "broken") throw Error("the drawing broke");
					return canvas;
				},
			}).catch((e) => (failure = e.name));
			out.push({ how, failure, isBusy });
			await pause(700);
		}
		return out;
	},

	/** Played and closed in one breath; played twice in one breath. */
	async plays() {
		const asked = [];
		const list = listOf([{ clip: "c1", name: "tone.wav", points: [[0, 1, 0], [4, 1, 4]] }]);
		const sounds = (from, to) => (asked.push(from / TICKS), list(from, to));
		const closed = new Mix({ address, sounds });
		closed.play(0).catch(() => {});
		closed.close();
		await pause(900);
		const afterClose = asked.length;
		asked.length = 0;
		const twice = new Mix({ address, sounds });
		twice.play(0).catch(() => {});
		await twice.play(2);
		await pause(200);
		const fromFirst = asked.filter((at) => at < 1).length;
		const isPlaying = twice.playing;
		twice.close();
		return { afterClose, fromFirst, fromSecond: asked.length - fromFirst, isPlaying };
	},

	/** The project changes while a piece of sound is being made ready: before the first is there, and while one is late. */
	async changes() {
		const first = gate();
		let pitch = 3;
		const asked = [];
		const mixOf = (name, start, where) => {
			const list = () => listOf([{ clip: "c1", name: "tone.wav", points: [[0, 1, 0], [4, 1, 4]] }, { clip: "c2", name, points: [[start, 1, 0], [start + 3, 1, 3]], settings: { pitch } }]);
			return new Mix({ address: (kind, one) => (one === name ? where : address)(kind, one), sounds: (from, to) => (asked.push([from / TICKS, to / TICKS, pitch]), list()(from, to)) });
		};
		const early = mixOf("clicks.wav", 0, first.address);
		const playing = early.play(0);
		while (!asked.length) await pause(10);
		await pause(300);
		pitch = 7;
		early.changed();
		first.open();
		await playing;
		// The piece at the start has to be made of what the project is now.
		const again = asked.filter(([from, , now]) => from === 0 && now === 7).length;
		early.close();

		const second = gate();
		asked.length = 0;
		pitch = 3;
		const late = mixOf("clicks.wav", 1, second.address);
		await late.play(0);
		while (late.time < 1.6) await pause(20);
		pitch = 7;
		asked.length = 0;
		late.changed();
		second.open();
		await pause(500);
		// The points of the whole clip are asked for once more: they were those of the old pitch.
		const whole = asked.filter(([from, to]) => from === 1 && to === 4).length;
		late.close();
		return { again, whole };
	},

	/** A moving picture with a frame that cannot be decoded. */
	async damagedPicture() {
		clean();
		damaged = 4;
		const pictures = new Pictures({ address });
		pictures.source("media", "moving.gif", 0, true);
		await pictures.settled();
		const left = held();
		const notes = pictures.notes.map((n) => n.problem);
		pictures.close();
		clean();
		return { left, notes };
	},

	/** Closed, or told to forget, while a picture is on its way. */
	async closedPicture() {
		const out = [];
		for (const how of ["close", "forget"])
			for (const name of ["still.png", "moving.gif"]) {
				clean();
				const pictures = new Pictures({ address });
				pictures.source("media", name, 0);
				if (how === "close") pictures.close();
				else pictures.forget(name);
				await pause(500);
				out.push({ how, name, left: held(), notes: pictures.notes.length });
				if (how === "forget") pictures.close();
			}
		clean();
		return out;
	},

	/** A moving picture too large to keep all of it: a frame that fails, and closing it while one is decoded. */
	async largePicture() {
		clean();
		const sides = ["displayWidth", "displayHeight"].map((side) => [side, Object.getOwnPropertyDescriptor(VideoFrame.prototype, side)]);
		const opened = async () => {
			for (const [side] of sides) Object.defineProperty(VideoFrame.prototype, side, { configurable: true, get: () => 20000 });
			const pictures = new Pictures({ address });
			pictures.source("media", "moving.gif", 0, true);
			await pictures.settled();
			for (const [side, was] of sides) Object.defineProperty(VideoFrame.prototype, side, was);
			return pictures;
		};
		const pictures = await opened();
		const before = decoded.length;
		damaged = 3;
		let rounds = 0;
		for (; rounds < 8; rounds++) {
			pictures.source("media", "moving.gif", 0.35, true);
			if (!pictures.waiting) break;
			await pictures.settled();
		}
		const notes = pictures.notes.map((n) => n.problem);
		damaged = null;
		pictures.source("media", "moving.gif", 0.1, true);
		pictures.close();
		await pause(300);
		const left = held();
		clean();
		return { rounds, notes, left, frames: decoded.length - before };
	},

	/** Closed, or told to forget, before it is known where a file is. */
	async closedFiles() {
		const out = {};
		for (const how of ["close", "forget"]) {
			for (const [kind, name] of [["video", "steady.mp4"], ["sound", "tone.wav"]]) {
				const { address: later, open } = gate();
				const one = kind === "video" ? new Videos({ address: later }) : new Mix({ address: later });
				if (kind === "video") one.frame("a", name, 0);
				else one.describe("media", name).catch(() => {});
				await pause(20);
				if (how === "close") one.close();
				else one.forget(name);
				const before = asks(name);
				open();
				await pause(400);
				out[`${kind} ${how}`] = asks(name) - before;
				if (how === "forget") one.close();
			}
		}
		return out;
	},

	/** A colour table with other bytes: it has to be asked for again. */
	async table(project) {
		const show = await Show.open({ canvas: canvasOf(), film: await film(project), address });
		show.at(0.5);
		await pause(500);
		const once = asks("look.cube");
		show.forget("look.cube");
		await pause(500);
		const twice = asks("look.cube");
		show.close();
		return { once, twice };
	},

	/** Moments that are no numbers. */
	async numbers(project) {
		const show = await Show.open({ canvas: canvasOf(), film: await film(project), address });
		const out = [];
		for (const seconds of [NaN, Infinity, -3, undefined]) {
			show.at(seconds);
			out.push(show.time);
		}
		show.at(0.5);
		await show.play(NaN);
		await pause(300);
		out.push(show.time);
		show.stop();
		show.resize(NaN, 0);
		show.close();
		return out.map((time) => (Number.isFinite(time) ? time : String(time)));
	},

	/** The card of the page itself is lost: the page is told, and hands over another one. */
	async card(project) {
		const adapter = async () => (await navigator.gpu.requestAdapter()) ?? navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
		const own = await (await adapter()).requestDevice();
		const ask = GPUAdapter.prototype.requestDevice;
		let asked = 0;
		const told = [];
		const show = await Show.open({ canvas: canvasOf(), film: await film(project), address, device: own, told: (one) => told.push(one.kind) });
		show.at(0.5);
		await pause(400);
		GPUAdapter.prototype.requestDevice = function (...args) {
			asked++;
			return ask.apply(this, args);
		};
		own.destroy();
		await pause(900);
		GPUAdapter.prototype.requestDevice = ask;
		const lost = told.filter((kind) => kind === "lost").length;
		told.length = 0;
		const other = await (await adapter()).requestDevice();
		show.use?.(other);
		await pause(300);
		const pictures = told.filter((kind) => kind === "picture").length;
		let gone = false;
		other.lost.then(() => (gone = true));
		show.close();
		await pause(100);
		other.destroy();
		return { asked, lost, pictures, isLeftToThePage: !gone };
	},

	/** An export that cannot even begin, into a new file. */
	async beginning() {
		const did = [];
		const file = {
			getFile: async () => ({ size: 0 }),
			createWritable: async () => new WritableStream({ close: () => void did.push("closed"), abort: () => void did.push("given up") }),
			remove: async () => void did.push("taken away"),
		};
		let failure = null;
		await exportFilm({ width: 320, height: 180, seconds: 1, file, bitrate: -5, picture: () => new OffscreenCanvas(320, 180) }).catch((e) => (failure = String(e.message)));
		return { did, failure };
	},
};

report.run = (name, what) => limited(cases[name](what), 60);
report.ready = true;
