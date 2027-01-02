// A film in a canvas, with its sound: the few calls a page needs. README.md says how to use them.

import { Reader, Room } from "../frame/read.js";
import { isProgram, Plain } from "../player/plain.js";
import { Player } from "../player/player.js";
import { Ahead } from "./ahead.js";
import { breaks } from "./breaks.js";
import { Chase } from "./chase.js";
import { exportFilm } from "./export.js";
import { savedFrame } from "./frame.js";
import { exportGif } from "./gif.js";
import { leveled } from "./level.js";
import { lookThrough } from "./look.js";
import { Quality, Spares } from "./quality.js";
import { emptied, filled, framesAt, momentOf, tickOf } from "./rooms.js";
import { Slowest } from "./slowest.js";
import { Mix } from "./sound.js";
import { Sources } from "./sources.js";
import { openTarget } from "./target.js";
import { exportSound } from "./wav.js";

export { openFilm } from "./film.js";
export { QUALITIES } from "./quality.js";

/** What `export` can write: its setting `as`. */
export const FORMATS = ["mp4", "webm", "wav", "gif"];

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** Many sounds together can be louder than a file or a loudspeaker holds, and would break: a file stays this many decibels below. */
const CEILING = -0.3;
/** While it plays it looks this often for what begins soon. */
const LOOK = 0.1;
/** Of the time between two pictures of the screen so much goes into getting ready what comes, and so many milliseconds at least and at most. */
const SHARE = 0.4;
const [LEAST, MOST] = [1.5, 6];
/** So many milliseconds a picture stays when the one after it lacks a video. Then another picture of its file stands in for that. */
const HOLD = 700;
/** So many milliseconds after its last picture a film that stands still lets go of what that does not need. */
const REST = 1000;
/** A page that stops a film may say once more where, some pictures off: so many seconds count as the same place. */
const STOPPED = 0.2;
/** Milliseconds after a jump until the picture counts as standing still: a light copy gives way to the file then. */
const CALM = 200;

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
			emptied(film);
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
	/** `transparent`: nothing lies behind the clips, not the background of the project either. */
	constructor(device, film, { width, height, address, space, photoBytes, transparent = false }) {
		this.film = film;
		this.isClear = transparent;
		this.canvas = new OffscreenCanvas(width, height);
		this.isRead = canRead(device);
		this.context = this.canvas.getContext(this.isRead ? "webgpu" : "2d");
		if (this.isRead) this.context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: transparent ? "premultiplied" : "opaque" });
		this.sources = new Sources({ address, exact: true, space, photoBytes });
		this.sources.scale = width / film.width;
		this.player = new Player(device, { width, height, sources: this.sources, transparent });
		this.sources.player = this.player;
		this.sources.use(device);
		this.room = new Room(film.wasm);
		/** Without a card most frames are drawn on a 2D canvas, many times faster; `plainly` counts them. */
		this.plain = isProgram(device) ? new Plain(width, height, transparent) : null;
		this.plainly = 0;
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
		const ask = async () => {
			for (let round = 0; ; round++) {
				player.prepare(film.wasm.memory.buffer, room.at);
				spent("asking");
				if (!sources.waiting || round > 20) break;
				await sources.settled();
				spent("waiting");
			}
		};
		await ask();
		if (this.plain?.can(player.frame)) {
			this.plainly++;
			const canvas = this.plain.draw(player.frame);
			spent("drawing");
			return canvas;
		}
		const draw = () => {
			if (player.lost || !player.again(this.isRead ? this.context.getCurrentTexture() : undefined)) throw Error("The graphics card was lost.");
		};
		draw();
		if (await player.drawer.sure()) {
			// Who draws a space has its flat clips from before the card refused: they are asked for once more, too.
			await ask();
			draw();
		}
		spent("drawing");
		if (!this.isRead) {
			// The bytes are asked from the card and put on a canvas; what is see-through stands on black, as above.
			const { width, height, data } = await player.drawer.read();
			this.context.globalCompositeOperation = "source-over";
			this.context.putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, width * height * 4), width, height), 0, 0);
			if (!this.isClear) {
				this.context.globalCompositeOperation = "destination-over";
				this.context.fillRect(0, 0, width, height);
			}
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
	/** Gets ready what comes, and the clock of its next piece of work. */
	#ahead;
	#works = 0;
	/** What looks for slow pictures, when somebody asked for it. */
	#slowest = null;
	/** Since when the picture before a cut stays, for want of the video after it. */
	#heldFrom = null;
	#made;
	#seconds = 0;
	#playing = 0;
	#speed = 1;
	#runs = 0;
	/** It was stopped, and nobody has asked for another moment since. */
	#justStopped = false;
	#looked = -1;
	/** The time of the frame that the canvas has, in ticks. */
	#ticks = -1;
	#wants = 0;
	#rests = 0;
	#calms = 0;
	#stale = true;
	/** Draws a paused film when the card has time for it: see chase.js. */
	#chase = new Chase({ draw: () => this.#catchUp(), queue: () => this.#device.queue });
	/** Another moment was asked for, and its picture is not drawn yet. */
	#isMoved = false;
	/** It goes on moving: a picture was drawn since it stood last. */
	#goesOn = false;
	/** The second whose picture the canvas has, and whether that one is without its motion blur. */
	#shown = 0;
	#isBrief = false;
	/** How many videos of the picture on the canvas are not at its moment yet. */
	#behind = 0;
	#noted = 0;
	#isClosed = false;
	#quality;
	#spares = new Spares();
	/** The pixels there is room for; the canvas has a share of them. */
	#place;

	/** See README.md. */
	static async open(options) {
		return new Show(options, options.device ?? (await newDevice()));
	}

	constructor({ canvas, film, address, near, told, device, context, output, ear, space, photoBytes, quality = "full", weak = false }, card) {
		this.#canvas = canvas;
		this.#place = [canvas.width, canvas.height];
		this.#quality = new Quality(weak);
		this.#quality.name = quality;
		[canvas.width, canvas.height] = this.#wanted();
		this.#film = film;
		this.#made = film.made;
		this.#ownsDevice = !device;
		this.#address = address ?? (() => null);
		this.#space = space ?? null;
		this.#photoBytes = photoBytes;
		this.#told = told ?? (() => {});
		this.#context = canvas.getContext("webgpu");
		if (!this.#context) throw Error("This canvas was used for something else before: give a new one.");
		this.#sources = new Sources({ address: this.#address, changed: () => this.#again(), space: this.#space, photoBytes, near });
		this.#room = new Room(film.wasm);
		this.#sounds = soundsOf(film);
		this.#mix = new Mix({ address: this.#address, sounds: this.#sounds, context, output, ear });
		this.#use(card);
		this.#ahead = new Ahead({ film, sources: this.#sources, player: this.#player });
	}

	#use(device) {
		this.#device = device;
		this.#chase.anew();
		this.#context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
		const { width, height } = this.#canvas;
		if (this.#player) this.#player.rebuild(device);
		else this.#player = new Player(device, { width, height, sources: this.#sources, onLost: () => this.#lost(), onAgain: () => this.#again() });
		this.#sources.player = this.#player;
		this.#sources.use(device);
		this.#sources.scale = width / this.#film.width;
		// What was ready lay on the other card.
		this.#ahead?.anew();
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
		// The sound goes on while the page is held up: who asks before the next picture is not told of a time after the end.
		return this.#playing ? Math.min(this.#mix.time ?? this.#seconds, Math.max(this.#film.seconds, this.#seconds)) : this.#seconds;
	}

	get playing() {
		return this.#playing !== 0;
	}

	/** The second whose picture the canvas has: another one than `time` while a new picture is on its way. */
	get shown() {
		return this.#shown;
	}

	/** Whether the computer is too slow for the film and all that moves beside it: who shows it lets the rest move seldom. */
	get isBehind() {
		return this.#spares.isBehind;
	}

	/** Whether nothing the last picture asked for is on its way any more. What can't come at all, like a file that is gone, is not waited for. */
	get isSettled() {
		return !this.#sources.videos.late && !this.#sources.waiting;
	}

	/** What is not as it should be, in plain words: `{ name, problem }`. */
	get notes() {
		return [...this.#sources.notes, ...this.#mix.notes];
	}

	/** For the checks: what the last picture lacked, and what the drawer did. */
	get stats() {
		const { pictures, videos } = this.#sources;
		return { left: this.#player.left, ...this.#player.stats, late: this.#mix.late, standIns: this.#sources.stood, firsts: [...this.#sources.firsts, ...this.#player.drawer.firsts], photos: pictures.count, photoBytes: pictures.bytes, decoders: videos.stats.open, videoFiles: videos.files, soundFiles: this.#mix.files };
	}

	/** For who looks into a picture that does not come: what it still waits for, and what each decoder is at. */
	get waits() {
		const { pace } = this.#sources.videos;
		return { time: this.#seconds, shown: this.#shown, isStale: this.#stale, isBrief: this.#isBrief, pace, left: { ...this.#player.left }, behind: this.#behind, isWaiting: this.#sources.waiting, chase: this.#chase.state, videos: this.#sources.videos.state() };
	}

	/** Writes down the `most` slowest pictures while it plays, and what was made for each, in `measured`: see slowest.js. 0 ends it. */
	measure(most = 20) {
		this.#slowest = most > 0 ? new Slowest(most) : null;
		this.#ahead.longest = { ms: 0, what: "" };
	}

	get measured() {
		return this.#slowest;
	}

	resize(width, height) {
		this.#place = [width, height].map((side) => (Number.isFinite(side) ? Math.max(1, Math.round(side)) : 1));
		this.#fit();
		this.#draw(true);
	}

	/** How many of the pixels it draws: "full", "half", "quarter" or "automatic". Of the preview alone. */
	get quality() {
		return this.#quality.name;
	}

	set quality(name) {
		this.#quality.name = name;
		if (this.#fit()) this.#draw(true);
	}

	/** The share of the width and the height that is drawn now. */
	get share() {
		return this.#quality.share(this.playing);
	}

	#wanted() {
		this.#quality.pixels = this.#place[0] * this.#place[1];
		return this.#place.map((side) => Math.max(1, Math.round(side * this.share)));
	}

	/** Gives the canvas the size it should have now. True when that is another one. */
	#fit() {
		const [width, height] = this.#wanted();
		// The film may have another size than before.
		this.#sources.scale = width / this.#film.width;
		if (width === this.#canvas.width && height === this.#canvas.height) return false;
		[this.#canvas.width, this.#canvas.height] = [width, height];
		this.#player.resize(width, height);
		return true;
	}

	/** Shows the picture of a second. While it plays, it goes on from there. */
	at(seconds) {
		if (this.#goTo(seconds)) return;
		this.#draw();
		this.#calm();
	}

	/**
	 * The same for who says one moment after another, as a key that is held and a playhead that is pulled do. `time` is the
	 * newest at once; its picture comes when the one before is done, and of those in between none is begun.
	 */
	follow(seconds) {
		if (this.#goTo(seconds)) return;
		this.#isMoved = true;
		this.#chase.ask();
	}

	/** True when it plays, and goes on from there by itself. */
	#goTo(seconds) {
		// Where it was stopped, what stands in for a late video goes on until that is there. Anywhere else only the video shows.
		const isSame = tickOf(this.#film, seconds) === tickOf(this.#film, this.#seconds);
		if (!isSame && !(this.#justStopped && Math.abs(momentOf(seconds) - this.#seconds) < STOPPED)) this.#sources.standsIn = false;
		this.#justStopped = false;
		this.#seconds = momentOf(seconds);
		if (this.#playing) this.play(this.#seconds).catch(() => {});
		else this.#pace("jump");
		return this.playing;
	}

	/** Draws what was asked for last. */
	#catchUp() {
		if (this.#isClosed || this.playing) return null;
		const isMoving = this.#sources.videos.pace === "jump";
		// Where a whole picture is slow one on the way has no motion blur: that would be seen for a moment, and hold up the next one.
		// The first one is whole, for it can be the only one.
		this.#player.isBrief = isMoving && this.#goesOn && this.#chase.isSlow;
		let isDrawn = null;
		try {
			isDrawn = this.#draw(this.#stale);
		} finally {
			// After an error the picture before is still there: it is drawn once more when the playhead stands still.
			if (isDrawn === null) this.#stale = true;
			this.#player.isBrief = false;
			this.#goesOn = isMoving;
			if (isMoving && this.#isMoved) this.#calm();
			this.#isMoved = false;
		}
		return isDrawn ? (this.#isBrief ? "brief" : "whole") : null;
	}

	/**
	 * After a jump the picture is at rest once no other one follows. That time begins when it is drawn: where drawing
	 * takes longer than that, it would be over before the next jump could come.
	 */
	#calm() {
		clearTimeout(this.#calms);
		if (!this.#isClosed && this.#sources.videos.pace === "jump") this.#calms = setTimeout(() => this.#pace("still"), CALM);
	}

	/** How the picture moves, for the light copies of large videos. */
	#pace(name) {
		clearTimeout(this.#calms);
		const isOther = this.#sources.moves(name);
		if (name !== "jump") this.#goesOn = false;
		if (!this.#isClosed && name === "still" && (isOther || this.#isBrief || this.#stale)) this.#again();
	}

	/** Plays from a second on, else from where it stands, `speed` times as fast (1, 2 or 4). Resolves when the sound starts. */
	async play(seconds = this.time, speed = this.#speed) {
		const run = ++this.#runs;
		this.#chase.forget();
		this.#mix.stop();
		this.#speed = speed;
		this.#playing = run;
		this.#seconds = momentOf(seconds);
		this.#lookAnew();
		this.#sources.standsIn = this.#sources.videos.tidiesLater = true;
		this.#pace("play");
		this.#quality.begin();
		this.#spares.begin();
		this.#draw(this.#fit());
		this.#look(this.#seconds);
		let isHeard = false;
		this.#work(MOST, () => this.#playing === run && !isHeard);
		try {
			await this.#mix.play(this.#seconds, speed);
		} catch (e) {
			if (this.#playing === run) this.stop();
			throw e;
		}
		isHeard = true;
		if (this.#playing !== run) return;
		let last = 0;
		const step = (at) => {
			if (this.#playing !== run) return;
			const now = this.#mix.time ?? this.#seconds;
			const end = this.#film.seconds;
			this.#slowest?.begins(at, now);
			if (now >= end) {
				this.stop();
				this.#seconds = end;
				this.#told({ kind: "ended" });
				return;
			}
			this.#seconds = now;
			this.#spares.tick(at, this.#film.fps || 30);
			const isResized = this.#quality.tick(at, this.#film.fps || 30) && this.#fit();
			this.#draw(isResized);
			// Texts are painted for the size they are seen at.
			if (isResized) this.#ahead.anew();
			if (isResized || Math.abs(now - this.#looked) >= LOOK) this.#look(now);
			this.#work(Math.min(MOST, Math.max(LEAST, last ? (at - last) * SHARE : 0)));
			last = at;
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}

	/** Gets ready what comes soon, for so many milliseconds, once the picture of now is on its way. `goesOn`: again and again, until the sound begins and with it the pictures. */
	#work(ms, goesOn = null) {
		if (this.#works || !this.#ahead.isBusy(this.#seconds)) return;
		this.#works = setTimeout(() => {
			this.#works = 0;
			if (!this.#playing || this.#isClosed || this.#player.lost) return;
			const began = performance.now();
			this.#ahead.work(this.#seconds, began + ms, this.#speed);
			this.#slowest?.worked(performance.now() - began, this.#ahead.longest);
			if (goesOn?.()) this.#work(ms, goesOn);
		}, 0);
	}

	/** Stops at once, and answers the second it stopped at. */
	stop() {
		if (this.#playing) this.#seconds = this.time;
		if (this.#playing) this.#justStopped = true;
		if (this.#playing) this.#pace("still");
		this.#playing = 0;
		this.#sources.videos.tidiesLater = false;
		this.#slowest?.ends();
		clearTimeout(this.#works);
		this.#works = 0;
		this.#mix.stop();
		// What was drawn smaller to keep up is drawn whole now.
		if (this.#fit()) this.#draw(true);
		clearTimeout(this.#rests);
		if (!this.#isClosed) this.#rest();
		return this.#seconds;
	}

	/** The film changed: its picture and its sounds are asked for once more. */
	changed() {
		if (!this.#playing) this.#sources.standsIn = false;
		this.#draw(true);
		if (!this.#playing) return;
		this.#ahead.anew();
		this.#look(this.#seconds);
		this.#mix.changed();
	}

	/** The same where it can change many times in a row, as with a key that is held: only the last of it is drawn. */
	changedAgain() {
		if (this.#playing) return this.changed();
		this.#sources.standsIn = false;
		this.#again();
	}

	/** The open 3D scene is seen from there in place of through its camera, in this canvas only: see README.md. */
	lookFrom(camera) {
		if (this.#sources.threeD) this.#sources.threeD.view = camera;
		this.changed();
	}

	/** A file has other bytes now, or is back. */
	forget(name) {
		this.#sources.forget(name);
		this.#player.forgetLut(name);
		this.#mix.forget(name);
		this.changed();
	}

	/** The server made a light copy of a video, or took it away: see "Light copies" in README.md. */
	light(name) {
		this.#sources.videos.light(name);
		this.#again();
	}

	/** How large these texts stand in the picture that is shown now: see README.md. */
	textSizes(clips) {
		const out = {};
		for (const clip of clips) {
			const block = this.#sources.block(clip);
			if (block) out[clip] = block.slice(0, 2);
		}
		return out;
	}

	/** Where the middle of these texts is, from the place of their clip: see README.md. */
	textMiddles(clips) {
		const out = {};
		for (const clip of clips) {
			const block = this.#sources.block(clip);
			if (block) out[clip] = block.slice(2);
		}
		return out;
	}

	/** Somebody types in this text on the picture, or in none any more: see README.md. */
	typeIn(clip, words = null) {
		this.#sources.texts.typedIn = clip ? { clip, words } : null;
		this.#film.typedIn?.(clip ?? "");
		if (clip) this.#draw(true);
		else this.#again();
	}

	/** Where its letters stand in the picture that is shown now, or null: see README.md. */
	get written() {
		return this.#sources.texts.written;
	}

	/** A moment as the bytes of a PNG or a JPEG, with a name for the file: see README.md. */
	async save(options = {}) {
		return savedFrame(this, this.#film, options, this.#device.limits.maxTextureDimension2D);
	}

	/** The picture of a second as an ImageBitmap, everything in it exact. `notes`: a list that gets what could not be shown. */
	async still({ seconds = this.time, notes = null, ...how } = {}) {
		const stills = this.stills(how);
		try {
			return await stills.at(seconds, notes);
		} finally {
			stills.close();
		}
	}

	/**
	 * The same for several seconds of a film that stays as it is, one after the other: what the first one opened serves the
	 * others too, which is most of the work with 3D. After a failure it is of no use any more. The caller closes it, before the film.
	 */
	stills({ width = this.#film.width, height = this.#film.height, film = this.#film, transparent = false } = {}) {
		const exact = new Exact(this.#device, film, { width, height, transparent, address: this.#address, space: this.#space, photoBytes: this.#photoBytes });
		return {
			async at(seconds, notes = null) {
				const picture = await createImageBitmap(await exact.draw(seconds));
				notes?.push(...exact.sources.notes);
				return picture;
			},
			close: () => exact.close(),
		};
	}

	/** Writes the film, or its sound alone, as one of the `FORMATS`: see README.md. */
	async export({ as = "mp4", film = this.#film, from = 0, to = film.seconds, width = film.width, height = film.height, fps = film.fps, sound = true, loudness = null, ceiling = null, gently = false, signal = null, progress = null, ...rest } = {}) {
		if (!FORMATS.includes(as)) throw Error(`A film is exported as ${FORMATS.join(", ")}, not as "${as}".`);
		if (!(to > from)) throw Error("There is nothing to export: the film is empty there.");
		const seconds = to - from;
		const exact = as === "wav" ? null : new Exact(this.#device, film, { width, height, address: this.#address, space: this.#space, photoBytes: this.#photoBytes });
		const isHeard = as === "wav" || (sound && as !== "gif");
		// Plain frames lie in another kind of memory, and an encoder takes their colors another way: a film of both would
		// turn pale at one of them. They go over a canvas like that of the card, and all are the same.
		let even = null;
		const alike = (canvas) => {
			if (exact.isRead && canvas === exact.canvas) return canvas;
			even ??= new OffscreenCanvas(width, height).getContext("2d", { alpha: false });
			even.drawImage(canvas, 0, 0);
			return even.canvas;
		};
		const sounds = isHeard ? soundsOf(film) : null;
		const mix = isHeard ? new Mix({ address: this.#address, sounds }) : null;
		const notes = [];
		// The pictures and the sound are made beside each other: each has breaks of its own.
		const [drawing, mixing] = gently ? [breaks(), breaks()] : [];
		const sounding = async function* (pieces) {
			for await (const piece of pieces) {
				yield piece;
				await mixing?.();
			}
		};
		try {
			let heard = mix && { rate: mix.rate, render: (start, end, more) => sounding(mix.render(from + start, from + end, more)) };
			// Listening to all of it first is half the work of a sound, and little of that of a film.
			let done = 0;
			const share = as === "wav" ? 0.5 : 0.1;
			const isAsked = loudness !== null || ceiling !== null;
			if (heard) {
				try {
					heard = await leveled(heard, { seconds, loudness, ceiling: isAsked ? (ceiling ?? undefined) : CEILING, tells: isAsked, signal, notes, progress: (part) => progress?.((done = share) * part) });
				} catch (e) {
					// The file was not begun, but it is over for it all the same.
					await (await openTarget(rest)).giveUp(e);
					throw e;
				}
			}
			const settings = {
				...rest,
				width,
				height,
				fps,
				seconds,
				signal,
				progress: progress && ((part) => progress(done + (1 - done) * part)),
				// Of the canvas a VideoFrame is made on the card: nothing is copied out and in again.
				picture: async (at) => {
					await drawing?.();
					return new VideoFrame(alike(await exact.draw(from + at)), { timestamp: 0, alpha: "discard" });
				},
				mix: heard,
			};
			const made = await (as === "wav" ? exportSound(settings) : as === "gif" ? exportGif(settings) : exportFilm({ ...settings, as }));
			made.level = heard?.level ?? null;
			made.plainly = exact?.plainly ?? 0;
			made.times = { ...exact?.times, ...made.times, ...(gently && { breaks: (exact ? drawing : mixing).took }) };
			made.notes = [...[...made.notes, ...notes].map((problem) => ({ name: "", problem })), ...(exact?.sources.notes ?? []), ...(mix?.notes ?? [])];
			return made;
		} finally {
			exact?.close();
			mix?.close();
			sounds?.close();
		}
	}

	/** Looks through a file that `export` wrote with the same settings: see README.md. */
	async look({ file, as = "mp4", film = this.#film, from = 0, to = film.seconds, fps = film.fps, sound = true, whole = false, signal = null, progress = null } = {}) {
		if (!FORMATS.includes(as)) throw Error(`A film is exported as ${FORMATS.join(", ")}, not as "${as}".`);
		if (!(to > from)) throw Error("There is nothing to look at: the film is empty there.");
		// A card of its own: where the one of the export stopped drawing, this one still does.
		const device = as === "wav" ? null : await newDevice();
		const less = Math.min(1, 256 / Math.max(film.width, film.height));
		const size = { width: Math.max(1, Math.round(film.width * less)), height: Math.max(1, Math.round(film.height * less)) };
		const exact = device && new Exact(device, film, { ...size, address: this.#address, space: this.#space, photoBytes: this.#photoBytes });
		const isHeard = as === "wav" || (sound && as !== "gif");
		const sounds = isHeard ? soundsOf(film) : null;
		const mix = isHeard ? new Mix({ address: this.#address, sounds }) : null;
		try {
			return await lookThrough({
				file,
				as,
				from,
				seconds: to - from,
				fps,
				whole,
				signal,
				progress,
				drawn: (at) => exact.draw(from + at),
				mixed: mix && ((start, end, more) => mix.render(from + start, from + end, more)),
				isHeard: (start, end) => !!sounds && sounds(Math.floor((from + start) * SECOND), Math.ceil((from + end) * SECOND)).length > 0,
			});
		} finally {
			exact?.close();
			device?.destroy();
			mix?.close();
			sounds?.close();
		}
	}

	close() {
		this.#isClosed = true;
		this.stop();
		cancelAnimationFrame(this.#wants);
		this.#chase.close();
		clearTimeout(this.#calms);
		clearTimeout(this.#rests);
		this.#mix.close();
		this.#sounds.close();
		this.#sources.close();
		this.#player.close();
		this.#room.free();
		this.#ahead.close();
		this.#context.unconfigure();
		if (this.#ownsDevice) this.#device.destroy();
	}

	/** The same moment once more, with what has arrived: at the next picture of the screen, however much came. */
	#again() {
		this.#stale = true;
		if (this.#isClosed) return;
		if (!this.playing) return this.#chase.ask();
		if (!this.#wants)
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
			emptied(film);
			this.#ticks = -1;
			this.#lookAnew();
		}
		const ticks = tickOf(film, this.#seconds);
		this.#shown = this.#seconds;
		// The screen has more pictures than the film: for the same one nothing is asked.
		if (ticks === this.#ticks && !always && !this.#stale) return false;
		const began = this.#slowest ? performance.now() : 0;
		const isNew = filled(film, this.#room, framesAt(film, ticks));
		if (isNew === null) return false;
		this.#ticks = ticks;
		if (!isNew && !always && !this.#stale) return false;
		this.#player.prepare(film.wasm.memory.buffer, this.#room.at);
		// At a cut to a video that is not decoded yet the picture before it stays: a black one in between is a flash.
		if (!this.playing || !this.#sources.videos.late) this.#heldFrom = null;
		else {
			this.#heldFrom ??= performance.now();
			if (performance.now() - this.#heldFrom < HOLD) {
				this.#stale = true;
				return false;
			}
		}
		this.#stale = false;
		this.#isBrief = this.#player.isBrief;
		this.#behind = this.#sources.videos.behind;
		this.#player.again(this.#context.getCurrentTexture());
		this.#slowest?.drew(performance.now() - began, [...this.#sources.firsts, ...this.#player.drawer.firsts]);
		this.#told({ kind: "picture", seconds: this.#seconds });
		clearTimeout(this.#rests);
		if (!this.playing) this.#rest();
		const count = this.notes.length;
		if (count > this.#noted) this.#told({ kind: "note" });
		this.#noted = count;
		return true;
	}

	#rest() {
		this.#rests = setTimeout(() => {
			if (this.playing) return;
			// What was opened for later is not needed now.
			this.#ahead.anew();
			this.#ahead.letGo();
			this.#sources.cool();
			this.#mix.rest();
			if (this.#sources.rest()) this.#rest();
		}, REST);
	}

	/** Opens the files of the clips that come next. */
	#look(now) {
		this.#looked = now;
		this.#sources.videos.tidy();
		this.#ahead.look(now, this.#speed);
	}

	/** Clips stand elsewhere now, or it goes on from elsewhere: what comes is looked for afresh. */
	#lookAnew() {
		this.#looked = -1;
		this.#ahead.anew();
		this.#sources.cool();
	}
}
