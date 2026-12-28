// A film in a canvas, with its sound: the few calls a page needs. README.md says how to use them.

import { Reader, Room } from "../frame/read.js";
import { Player } from "../player/player.js";
import { exportFilm } from "./export.js";
import { Mix } from "./sound.js";
import { Sources } from "./sources.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** While it plays, the clips that begin within so many seconds are opened; it looks for them this often. */
const SOON = 0.8;
const LOOK = 0.1;

/** The room of a film that was filled last: another one has to ask for a copy of its own. */
const lastRoom = new WeakMap();

/** Fills `room` from the film. True when it holds something new, false when what it had, null without a scene. */
function filled(film, room, ask) {
	const last = lastRoom.get(film) ?? {};
	const kind = ask.kind;
	if (last[kind] !== room) film.again?.();
	lastRoom.set(film, { ...last, [kind]: room });
	return room.fill(ask);
}
const framesAt = (film, ticks) => Object.assign((at, cells) => film.frame(ticks, at, cells), { kind: "frame" });

/** The sounds of a film, as `Mix` asks for them: a function of its own reader and room. */
function soundsOf(film) {
	const room = new Room(film.wasm);
	let reader = null;
	let made;
	let list = [];
	const sounds = (from, to) => {
		if (!reader || made !== film.made) {
			reader = new Reader();
			made = film.made;
			lastRoom.delete(film);
		}
		const ask = Object.assign((at, cells) => film.sounds(from, to, at, cells), { kind: "sounds" });
		if (filled(film, room, ask)) list = reader.read(film.wasm.memory.buffer, room.at).sounds;
		// The memory may have grown and moved since the list was read.
		else if (room.at) list = reader.read(film.wasm.memory.buffer, room.at).sounds;
		return list;
	};
	sounds.close = () => room.free();
	return sounds;
}

async function newDevice() {
	if (!navigator.gpu) throw Error("This browser cannot draw films: it has no WebGPU.");
	const adapter = (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })) ?? (await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
	if (!adapter) throw Error("This browser finds no graphics card for WebGPU.");
	return adapter.requestDevice();
}

const reads = new WeakMap();
/**
 * Whether what is drawn on a canvas by this device can be taken from it: an image of it, a frame for an encoder.
 * With some cards, software ones among them, that is an empty picture without any error, so it is tried once.
 */
function canRead(device) {
	if (!reads.has(device)) {
		const canvas = new OffscreenCanvas(8, 8);
		const context = canvas.getContext("webgpu");
		context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
		const encoder = device.createCommandEncoder();
		encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue: { r: 0, g: 1, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }] }).end();
		device.queue.submit([encoder.finish()]);
		const ink = new OffscreenCanvas(8, 8).getContext("2d");
		ink.drawImage(canvas, 0, 0);
		reads.set(device, ink.getImageData(4, 4, 1, 1).data[1] > 250);
		context.unconfigure();
	}
	return reads.get(device);
}

/**
 * Draws moments of a film exactly, into a canvas of its own: each waits until every frame of a video, every font
 * and every picture is there. For a still picture and for an export.
 */
class Exact {
	constructor(device, film, { width, height, address, space, photoBytes }) {
		this.film = film;
		this.canvas = new OffscreenCanvas(width, height);
		this.isRead = canRead(device);
		this.context = this.canvas.getContext(this.isRead ? "webgpu" : "2d");
		if (this.isRead) this.context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
		this.sources = new Sources({ address, exact: true, space, photoBytes });
		this.sources.scale = width / film.width;
		this.player = new Player(device, { width, height, sources: this.sources });
		this.sources.player = this.player;
		this.sources.use(device);
		this.room = new Room(film.wasm);
		/** Milliseconds spent so far: on the frame of the module, on waiting for its sources, on drawing, on reading it back. */
		this.times = { asking: 0, waiting: 0, drawing: 0, reading: 0 };
	}

	async draw(seconds) {
		const { film, room, player, sources, times } = this;
		let at = performance.now();
		const spent = (what) => {
			const now = performance.now();
			times[what] += now - at;
			at = now;
		};
		if (filled(film, room, framesAt(film, tickOf(film, seconds))) === null) throw Error("The film has no such scene.");
		// What a picture needs is known when it is asked for; a video can want a second round, a text its font.
		for (let round = 0; ; round++) {
			player.prepare(film.wasm.memory.buffer, room.at);
			spent("asking");
			if (!sources.waiting || round > 20) break;
			await sources.settled();
			spent("waiting");
		}
		const draw = () => {
			if (player.lost || !player.again(this.isRead ? this.context.getCurrentTexture() : undefined)) throw Error("The graphics card was lost.");
		};
		draw();
		if (await player.drawer.sure()) {
			// Who draws a space has its flat clips from before the card refused: they are asked for once more, too.
			player.prepare(film.wasm.memory.buffer, room.at);
			draw();
		}
		spent("drawing");
		if (!this.isRead) {
			// The bytes are asked from the card and put on a canvas; what is see-through stands on black, as above.
			const { width, height, data } = await player.drawer.read();
			this.context.globalCompositeOperation = "source-over";
			this.context.putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, width * height * 4), width, height), 0, 0);
			this.context.globalCompositeOperation = "destination-over";
			this.context.fillRect(0, 0, width, height);
			spent("reading");
		}
		return this.canvas;
	}

	close() {
		this.player.close();
		this.sources.close();
		this.room.free();
	}
}

/** A second that can be shown: what is no number, or before the start, is the start. */
const momentOf = (seconds) => (Number.isFinite(seconds) ? Math.max(0, seconds) : 0);

/** The time of the film's frame that shows at a second, in ticks: an export and the preview show the same ones. */
function tickOf(film, seconds) {
	const fps = film.fps || 30;
	return Math.round((Math.floor(momentOf(seconds) * fps + 1e-4) * SECOND) / fps);
}

export class Show {
	#canvas;
	#context;
	#film;
	#device;
	#ownsDevice;
	#address;
	#space;
	#photoBytes;
	#told;
	#player;
	#sources;
	#mix;
	#sounds;
	#room;
	#ahead;
	#aheadReader = new Reader();
	#made;
	#seconds = 0;
	#playing = 0;
	#runs = 0;
	#looked = -1;
	#wants = 0;
	#stale = true;
	#noted = 0;
	#isClosed = false;
	#exported = [];

	/** See README.md. */
	static async open(options) {
		return new Show(options, options.device ?? (await newDevice()));
	}

	constructor({ canvas, film, address, told, device, context, output, space, photoBytes }, card) {
		this.#canvas = canvas;
		this.#film = film;
		this.#made = film.made;
		this.#ownsDevice = !device;
		this.#address = address ?? (() => null);
		this.#space = space ?? null;
		this.#photoBytes = photoBytes;
		this.#told = told ?? (() => {});
		this.#context = canvas.getContext("webgpu");
		if (!this.#context) throw Error("This canvas was used for something else before: give a new one.");
		this.#sources = new Sources({ address: this.#address, changed: () => this.#again(), space: this.#space, photoBytes });
		this.#room = new Room(film.wasm);
		this.#ahead = new Room(film.wasm);
		this.#sounds = soundsOf(film);
		this.#mix = new Mix({ address: this.#address, sounds: this.#sounds, context, output });
		this.#use(card);
	}

	#use(device) {
		this.#device = device;
		this.#context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
		const { width, height } = this.#canvas;
		if (this.#player) this.#player.rebuild(device);
		else this.#player = new Player(device, { width, height, sources: this.#sources, onLost: () => this.#lost(), onAgain: () => this.#again() });
		this.#sources.player = this.#player;
		this.#sources.use(device);
		this.#sources.scale = width / this.#film.width;
	}

	/**
	 * The card went away: with the driver, or because the computer slept. Another device goes on. One of the page's
	 * own is not replaced: the page is told, and hands over its next one with `use`.
	 */
	async #lost() {
		if (this.#isClosed) return;
		if (!this.#ownsDevice) return this.#told({ kind: "lost" });
		for (let i = 0; i < 6 && !this.#isClosed; i++) {
			await new Promise((done) => setTimeout(done, 300 * i));
			try {
				const device = await newDevice();
				if (this.#isClosed) return device.destroy();
				this.#use(device);
				return this.#again();
			} catch {
				// asked again
			}
		}
		if (!this.#isClosed) this.#told({ kind: "lost" });
	}

	/** Goes on with another device of the page, after the one it gave was lost. */
	use(device) {
		if (this.#ownsDevice && !this.#player.lost) this.#device.destroy();
		this.#ownsDevice = false;
		this.#use(device);
		this.#again();
	}

	/** The second that is seen and heard now. */
	get time() {
		return this.#playing ? (this.#mix.time ?? this.#seconds) : this.#seconds;
	}

	get playing() {
		return this.#playing !== 0;
	}

	/** What is not as it should be, in plain words: `{ name, problem }`. */
	get notes() {
		return [...this.#sources.notes, ...this.#mix.notes];
	}

	/** For the checks: what the last picture lacked, and what the drawer did. */
	get stats() {
		const { pictures, videos } = this.#sources;
		return { left: this.#player.left, ...this.#player.stats, late: this.#mix.late, photos: pictures.count, photoBytes: pictures.bytes, decoders: videos.stats.open, videoFiles: videos.files, soundFiles: this.#mix.files };
	}

	resize(width, height) {
		[this.#canvas.width, this.#canvas.height] = [width, height].map((side) => (Number.isFinite(side) ? Math.max(1, Math.round(side)) : 1));
		this.#player.resize(this.#canvas.width, this.#canvas.height);
		this.#sources.scale = this.#canvas.width / this.#film.width;
		this.#draw(true);
	}

	/** Shows the picture of a second. While it plays, it goes on from there. */
	at(seconds) {
		this.#seconds = momentOf(seconds);
		if (this.#playing) this.play(this.#seconds).catch(() => {});
		else this.#draw();
	}

	/** Plays from a second on, else from where it stands. Resolves when the sound starts. */
	async play(seconds = this.time) {
		const run = ++this.#runs;
		this.#mix.stop();
		this.#playing = run;
		this.#seconds = momentOf(seconds);
		this.#looked = -1;
		this.#draw();
		this.#look(this.#seconds);
		try {
			await this.#mix.play(this.#seconds);
		} catch (e) {
			if (this.#playing === run) this.stop();
			throw e;
		}
		if (this.#playing !== run) return;
		const step = () => {
			if (this.#playing !== run) return;
			const now = this.#mix.time ?? this.#seconds;
			const end = this.#film.seconds;
			if (now >= end) {
				this.stop();
				this.#seconds = end;
				this.#told({ kind: "ended" });
				return;
			}
			this.#seconds = now;
			this.#draw();
			if (Math.abs(now - this.#looked) >= LOOK) this.#look(now);
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}

	/** Stops at once, and answers the second it stopped at. */
	stop() {
		if (this.#playing) this.#seconds = this.time;
		this.#playing = 0;
		this.#mix.stop();
		return this.#seconds;
	}

	/** The film changed: its picture and its sounds are asked for once more. */
	changed() {
		this.#draw(true);
		if (this.#playing) this.#mix.changed();
	}

	/** A file has other bytes now, or is back. */
	forget(name) {
		this.#sources.forget(name);
		this.#player.forgetLut(name);
		this.#mix.forget(name);
		this.changed();
	}

	/** How large these texts stand in the picture that is shown now: see README.md. */
	textSizes(clips) {
		const out = {};
		for (const clip of clips) {
			const block = this.#sources.block(clip);
			if (block) out[clip] = [...block];
		}
		return out;
	}

	/** The picture of a second as an ImageBitmap, everything in it exact. */
	async still({ seconds = this.time, width = this.#film.width, height = this.#film.height, film = this.#film } = {}) {
		const exact = new Exact(this.#device, film, { width, height, address: this.#address, space: this.#space, photoBytes: this.#photoBytes });
		try {
			return await createImageBitmap(await exact.draw(seconds));
		} finally {
			exact.close();
		}
	}

	/** Writes the film as an MP4: see README.md. */
	async export({ film = this.#film, from = 0, to = film.seconds, width = film.width, height = film.height, fps = film.fps, sound = true, ...rest } = {}) {
		if (!(to > from)) throw Error("There is nothing to export: the film is empty there.");
		const exact = new Exact(this.#device, film, { width, height, address: this.#address, space: this.#space, photoBytes: this.#photoBytes });
		const sounds = sound ? soundsOf(film) : null;
		const mix = sound ? new Mix({ address: this.#address, sounds }) : null;
		try {
			const made = await exportFilm({
				...rest,
				width,
				height,
				fps,
				seconds: to - from,
				// Of the canvas a VideoFrame is made on the card: nothing is copied out and in again.
				picture: async (seconds) => new VideoFrame(await exact.draw(from + seconds), { timestamp: 0, alpha: "discard" }),
				mix: mix && { rate: mix.rate, render: (start, end, more) => mix.render(from + start, from + end, more) },
			});
			made.times = { ...exact.times, ...made.times };
			made.notes = [...made.notes.map((problem) => ({ name: "", problem })), ...exact.sources.notes, ...(mix?.notes ?? [])];
			return made;
		} finally {
			exact.close();
			mix?.close();
			sounds?.close();
		}
	}

	close() {
		this.stop();
		this.#isClosed = true;
		cancelAnimationFrame(this.#wants);
		this.#mix.close();
		this.#sounds.close();
		this.#sources.close();
		this.#player.close();
		this.#room.free();
		this.#ahead.free();
		this.#context.unconfigure();
		if (this.#ownsDevice) this.#device.destroy();
	}

	/** The same moment once more, with what has arrived: at the next picture of the screen, however much came. */
	#again() {
		this.#stale = true;
		if (!this.#wants && !this.#isClosed)
			this.#wants = requestAnimationFrame(() => {
				this.#wants = 0;
				if (this.#stale) this.#draw(true);
			});
	}

	/** Draws the moment. False when the canvas has it already, or there is nothing to draw with. */
	#draw(always = false) {
		if (this.#isClosed || this.#player.lost) return false;
		const film = this.#film;
		if (film.made !== this.#made) {
			this.#made = film.made;
			this.#player.fresh();
			this.#aheadReader = new Reader();
			lastRoom.delete(film);
		}
		const isNew = filled(film, this.#room, framesAt(film, tickOf(film, this.#seconds)));
		if (isNew === null || (!isNew && !always && !this.#stale)) return false;
		this.#stale = false;
		this.#player.show(film.wasm.memory.buffer, this.#room.at, this.#context.getCurrentTexture());
		this.#told({ kind: "picture", seconds: this.#seconds });
		const count = this.notes.length;
		if (count > this.#noted) this.#told({ kind: "note" });
		this.#noted = count;
		return true;
	}

	/** Opens the files of the clips that come next. */
	#look(now) {
		this.#looked = now;
		const film = this.#film;
		const at = now + SOON;
		if (at >= film.seconds) return;
		if (filled(film, this.#ahead, framesAt(film, tickOf(film, at)))) this.#sources.warm(this.#aheadReader.read(film.wasm.memory.buffer, this.#ahead.at), 2 * LOOK * SECOND);
	}
}

/**
 * A film from the text of a project, through the module of `reel/core.blood`. `files` is the list `media_core`
 * takes: `{ id, width, height, moves, model, silent }`. `scene` is its id; else the main one.
 */
export function openFilm(wasm, text, { scene = null, files = [] } = {}) {
	const encoder = new TextEncoder();
	/** Hands bytes to the module for one call. */
	const handed = (bytes, call) => {
		const at = wasm.blood_alloc(Math.max(1, bytes.length), 16) >>> 0;
		if (!at) throw Error("The module has no memory left.");
		new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
		try {
			return call(at, bytes.length);
		} finally {
			wasm.blood_free(at, Math.max(1, bytes.length));
		}
	};
	let handle = 0n;
	let sceneAt = 0;
	let sceneSize = 0;
	const drop = () => {
		if (handle) wasm.close_core(handle);
		if (sceneAt) wasm.blood_free(sceneAt, sceneSize);
		handle = 0n;
		sceneAt = 0;
	};
	const film = {
		wasm,
		/** Another number whenever the module counts from the start again. */
		made: 0,
		width: 0,
		height: 0,
		fps: 30,
		seconds: 0,
		/** Another text of the project, or another of its scenes. */
		open(text, wanted = scene) {
			const project = JSON.parse(text);
			const shown = project.scenes.find((one) => (wanted ? one.id === wanted : one.isMain)) ?? (wanted ? null : project.scenes[0]);
			if (!shown) throw Error("The project has no such scene.");
			const next = handed(encoder.encode(text), wasm.open_core);
			if (!next) throw Error("This project cannot be read.");
			drop();
			handle = next;
			scene = wanted;
			const id = encoder.encode(shown.id);
			sceneSize = id.length;
			sceneAt = wasm.blood_alloc(sceneSize, 16) >>> 0;
			new Uint8Array(wasm.memory.buffer, sceneAt, sceneSize).set(id);
			film.made++;
			const { canvasSize, fps } = project.settings;
			[film.width, film.height] = [canvasSize.width, canvasSize.height];
			film.fps = typeof fps === "number" ? fps : fps.numerator / fps.denominator;
			const { overlay = [], main, audio = [] } = shown.tracks;
			let end = 0;
			for (const track of [...overlay, main, ...audio]) for (const clip of track?.elements ?? []) end = Math.max(end, clip.startTime + clip.duration);
			film.seconds = end / SECOND;
			film.files(files);
		},
		/** The files of the project, after one came or changed. */
		files(list) {
			files = list;
			if (!handed(encoder.encode(JSON.stringify(list)), (at, size) => wasm.media_core(handle, at, size))) throw Error("The list of files cannot be read.");
		},
		frame: (ticks, at, cells) => wasm.frame_core(handle, sceneAt, sceneSize, ticks, at, cells),
		sounds: (from, to, at, cells) => wasm.sounds_core(handle, sceneAt, sceneSize, from, to, at, cells),
		again: () => wasm.again_core?.(handle),
		close: drop,
	};
	film.open(text);
	return film;
}
