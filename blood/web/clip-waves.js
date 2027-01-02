// The sound drawn on the clips of the timeline. The interface puts numbered pictures on a clip (editor/waves.blood) and says
// what is new among them before a frame is drawn; here is what each shows, made when it is drawn for the first time. One is
// as big as its place on the screen, so it is sharp at every zoom, and what looks the same again is not made again.
import { beforeDraw, openFilm } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { stats } from "./draw/renderer.js";
import { Reader, Room } from "./frame/read.js";
import { media, SECOND } from "./media.js";
import { heightOf, onWaves, waveOf } from "./waves.js";

/** `FIRST_WAVE` and `WAVE_W` in editor/waves.blood, and the points per second of every zoom step in editor/app.blood. */
const FIRST = 0x80000000;
const WIDE = 128;
const ZOOM = Float32Array.of(0.02, 0.025, 0.032, 0.04, 0.05, 0.059, 0.071, 0.084, 0.1, 0.119, 0.141, 0.168, 0.2, 0.25, 0.32, 0.4, 0.5, 0.59, 0.71, 0.84, 1, 1.19, 1.41, 1.68, 2, 2.51, 3.16, 3.98, 5, 5.95, 7.07, 8.41, 10, 11.89, 14.14, 16.82, 20, 23.78, 28.28, 33.64, 40, 47.57, 56.57, 67.27, 80, 95.14, 113.14, 134.54, 160, 190.27, 226.27, 269.09, 320, 380.55, 452.55, 538.17, 640, 761.09, 905.1, 1076.35, 1280, 1522.19, 1810.19, 2152.69, 2560);
/** What was not on the screen for so many frames can go when there are more than so many. */
const FRAMES = 200;
const MOST = 1500;
const MOST_OF_ONE = 200;

/** `{ first, count, clip }`, the lowest number first. */
let drawings = [];
/** The clips by all that their drawing shows. */
const clips = new Map();

class Clip {
	used = 0;
	#pictures = new Map();
	#wave = null;

	constructor(sound) {
		const { settings, points, start } = sound;
		Object.assign(this, { source: sound.source, name: sound.name, track: settings.get("sound.track", 0), high: settings.get("wave.high", 0), ink: settings.get("wave.ink", 0) });
		this.points = new Float64Array(points.count * 3);
		for (let i = 0; i < points.count; i++) {
			this.points[3 * i] = points.time(i) - start;
			this.points[3 * i + 1] = points.gain(i);
			this.points[3 * i + 2] = points.media(i) / SECOND;
		}
		this.long = sound.duration;
		/** How many pictures it has before those of each zoom step, and in all (`pictures_before` in editor/waves.blood). */
		this.before = [0];
		for (const pps of ZOOM) this.before.push(this.before.at(-1) + Math.floor((this.long * (pps / SECOND)) / WIDE) + 1);
		// The same clip in another project has another file.
		this.url = sound.source === "media" ? (media.get(sound.name)?.url ?? "") : "";
	}

	/** Everything the drawing depends on. */
	get key() {
		return [this.source, this.name, this.url, this.track, this.high, this.ink, this.long, this.points.join()].join("|");
	}

	/** Asked for when it is drawn: only then its file is heard. */
	get wave() {
		return (this.#wave ??= waveOf(this.source, this.name, this.track));
	}

	/** Its picture with the number `n`, counted over all steps of the zoom. */
	picture(n) {
		const scale = devicePixelRatio;
		let picture = this.#pictures.get(n);
		if (picture?.scale !== scale) {
			const zoom = this.before.findLastIndex((before) => before <= n);
			this.#pictures.set(n, (picture = new Picture(this, n - this.before[zoom], SECOND / ZOOM[zoom], scale)));
			if (this.#pictures.size > MOST_OF_ONE) for (const [n, one] of this.#pictures) if (one !== picture && stats.drawn - one.used > FRAMES) this.#pictures.delete(n);
		}
		picture.used = stats.drawn;
		return picture;
	}

	/** More of a sound is known. Answers whether a picture has to be made again. */
	learn(wave) {
		if (this.#wave !== wave) return false;
		let changed = false;
		for (const [index, { lacks }] of this.#pictures) if (lacks !== null && wave.reaches(lacks)) changed = this.#pictures.delete(index);
		return changed;
	}
}

let bytes = new Uint32Array(0);

/** One picture: `bytes()` for the graphics card, or `canvas` without one. */
class Picture {
	/** The first second of the file it lacks, or null. */
	lacks = null;
	used = 0;
	#canvas = null;

	/** The picture `index` of those where a point is `ticks` of the timeline wide. */
	constructor(clip, index, ticks, scale) {
		Object.assign(this, { clip, index, ticks, scale, width: Math.ceil(WIDE * scale - 0.01), height: Math.max(1, Math.round(clip.high * scale)) });
	}

	/** How high the sound stands in each column, in pixels. */
	#columns() {
		const { clip, index, ticks, scale, width, height } = this;
		const { points, long, wave } = clip;
		const out = new Float32Array(width);
		const step = ticks / scale;
		let p = 0;
		// Where the file is at a time of the clip, and how loud it plays there. The times only go up.
		let gain = 0;
		const look = (time) => {
			while (p + 6 < points.length && points[p + 3] <= time) p += 3;
			const span = points[p + 3] - points[p];
			const share = span > 0 ? Math.min(1, Math.max(0, (time - points[p]) / span)) : 0;
			gain = points[p + 1] + (points[p + 4] - points[p + 1]) * share;
			return points[p + 2] + (points[p + 5] - points[p + 2]) * share;
		};
		if (points.length < 6) return out;
		let from = look(index * WIDE * ticks);
		for (let x = 0; x < width; x++) {
			const time = index * WIDE * ticks + x * step;
			if (time >= long) break;
			const loud = gain;
			const to = look(time + step);
			const [low, high] = from < to ? [from, to] : [to, from];
			if (wave && !wave.reaches(high)) this.lacks = this.lacks === null ? high : Math.min(this.lacks, high);
			out[x] = Math.max(1, wave ? heightOf(wave.top(low, high) * loud) * height : 0);
			from = to;
		}
		return out;
	}

	/** The pixels, valid until the next ones are made. `isStraight`: the colours are not dimmed where a pixel is half covered. */
	bytes(isStraight = false) {
		const { width, height } = this;
		const { ink } = this.clip;
		const size = width * height;
		if (bytes.length < size) bytes = new Uint32Array(size * 2);
		bytes.fill(0, 0, size);
		const [r, g, b] = [ink >>> 16, (ink >>> 8) & 255, ink & 255];
		const pixel = (part) => {
			const share = isStraight ? 1 : part;
			return ((Math.round(part * 255) << 24) | (Math.round(b * share) << 16) | (Math.round(g * share) << 8) | Math.round(r * share)) >>> 0;
		};
		const full = pixel(1);
		this.#columns().forEach((tall, x) => {
			const whole = Math.floor(tall);
			for (let y = height - whole; y < height; y++) bytes[y * width + x] = full;
			if (whole < height && tall > whole) bytes[(height - whole - 1) * width + x] = pixel(tall - whole);
		});
		return new Uint8Array(bytes.buffer, 0, size * 4);
	}

	get canvas() {
		if (this.#canvas) return this.#canvas;
		const { width, height } = this;
		const image = new ImageData(width, height);
		image.data.set(this.bytes(true));
		this.#canvas = new OffscreenCanvas(width, height);
		this.#canvas.getContext("2d").putImageData(image, 0, 0);
		return this.#canvas;
	}
}

pictures.findWith((id) => {
	let [from, to] = [0, drawings.length];
	while (from < to) {
		const middle = (from + to) >> 1;
		if (drawings[middle].first <= id) from = middle + 1;
		else to = middle;
	}
	const drawing = drawings[from - 1];
	if (!drawing || id >= drawing.first + drawing.count) return undefined;
	drawing.used = drawing.clip.used = stats.drawn;
	return drawing.clip.picture(id - drawing.first);
}, FIRST);

onWaves((wave) => {
	let changed = false;
	for (const clip of clips.values()) changed = clip.learn(wave) || changed;
	if (changed) pictures.changes++;
});

let of = null;
let emptied = 0;
let room = null;
let reader = null;
beforeDraw(() => {
	const film = openFilm();
	if (!film) return;
	if (of !== film) {
		// A new window counts from the start.
		[of, room, reader, drawings] = [film, new Room(film.wasm), new Reader(), []];
	}
	if (emptied !== media.emptied) {
		emptied = media.emptied;
		clips.clear();
	}
	if (!room.fill((at, cells) => film.waves(at, cells))) return;
	const used = stats.drawn;
	const fresh = reader.read(film.wasm.memory.buffer, room.at).sounds.map((sound) => {
		const made = new Clip(sound);
		const { key } = made;
		const clip = clips.get(key) ?? made;
		clips.set(key, clip);
		clip.used = used;
		return { first: sound.settings.get("wave.first", 0), count: clip.before.at(-1), clip, used };
	});
	fresh.sort((a, b) => a.first - b.first);
	// Its numbers begin again.
	if (fresh.length && drawings.length && fresh[0].first < drawings.at(-1).first) drawings = [];
	drawings.push(...fresh);
	const isOld = (one) => used - one.used > FRAMES;
	if (drawings.length > MOST) drawings = drawings.filter((one) => !isOld(one));
	if (clips.size > MOST) for (const [key, clip] of clips) if (isOld(clip)) clips.delete(key);
});
