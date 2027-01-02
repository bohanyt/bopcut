// Still pictures, pictures that move by themselves (GIF, animated WebP and PNG, Lottie) and stickers, as sources of the
// drawer. A file is fetched once and kept by its address; while it is on its way the answer is nothing, and
// `changed` is called when it has come, so that the frame is drawn again.

import { LARGEST_SIDE, openLottie } from "./lottie.js";

/** No side of a picture is kept larger than this: larger ones are made smaller once. */
const MOST = 4096;
/** The frames of a moving picture are all kept while they are fewer bytes than this; else one at a time. */
const KEPT_BYTES = 192 * 1024 * 1024;
/** All pictures together are kept decoded up to this many bytes, when nothing else is said; then those go that were not seen for longest. */
const ALL_BYTES = 384 * 1024 * 1024;
/** What one Lottie animation is counted as. How much memory it has is not told. */
const LOTTIE_BYTES = 8 * 1024 * 1024;
/** An animation that grows is drawn again at steps of this. */
const LADDER = Math.SQRT2;
/** A frame that names no time of its own is shown this long, as browsers do. */
const USUAL = 0.1;
/** Kinds of file that can move. */
const CAN_MOVE = /^image\/(gif|webp|apng|png|avif)$/;

const TYPES = { gif: "image/gif", webp: "image/webp", png: "image/png", apng: "image/apng", avif: "image/avif", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml", bmp: "image/bmp" };

/** The kind of a file by its first bytes, for a server that does not say it. */
function typeOf(bytes, address) {
	const b = bytes;
	if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return TYPES.gif;
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e) return TYPES.png;
	if (b[0] === 0xff && b[1] === 0xd8) return TYPES.jpg;
	if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return TYPES.webp;
	if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return TYPES.avif;
	if (b[0] === 0x42 && b[1] === 0x4d) return TYPES.bmp;
	const head = new TextDecoder().decode(b.subarray(0, 256)).trimStart();
	if (head.startsWith("<svg") || head.startsWith("<?xml")) return TYPES.svg;
	return TYPES[String(address).split(/[?#]/)[0].split(".").pop().toLowerCase()] ?? "";
}

/** Its message is a whole line for the person. */
class Lacking extends Error {}

export class Pictures {
	/** What could not be shown and why, in plain words: `{ name, problem }`. */
	notes = [];
	#address;
	#changed;
	#of = new Map();
	#waits = new Set();
	#own = new WeakMap();
	#pass = 0;
	#most;
	/** Bytes of all pictures that are decoded. */
	bytes = 0;

	/**
	 * `address(kind, name)` answers where a file is: kind `media` for a file of the project, `sticker` for a
	 * sticker. `changed()` is called when a picture has arrived. `most`: how many bytes of them are kept decoded.
	 */
	constructor({ address, changed, most } = {}) {
		this.#most = most ?? ALL_BYTES;
		this.#address = address ?? (() => null);
		this.#changed = changed ?? (() => {});
	}

	/** A frame of the timeline begins. Too much is kept: what the last frames did not show is read again when it comes back. */
	begin() {
		this.#pass++;
		if (this.bytes <= this.#most) return;
		for (const [key, entry] of [...this.#of].sort((a, b) => a[1].pass - b[1].pass)) {
			if (this.bytes <= this.#most || this.#pass - entry.pass < 8) return;
			if (!entry.bytes) continue;
			this.#of.delete(key);
			this.#let(entry);
		}
	}

	/** How many pictures are known, on their way or decoded. */
	get count() {
		return this.#of.size;
	}

	/**
	 * The picture `name` of `kind`. `seconds` is the clock of one that moves by itself, or null: its first frame.
	 * Nothing while it is not there. `exact`: nothing also while the frame of that moment is not decoded. `layer` is the
	 * one that shows it and `scale` how many pixels a point of the frame has: an animation is drawn as large as that.
	 */
	source(kind, name, seconds = null, exact = false, layer = null, scale = 1) {
		const key = `${kind}:${name}`;
		let entry = this.#of.get(key);
		if (!entry) {
			entry = { key, name, state: "coming", still: null, moving: null, lottie: null, bytes: 0, pass: 0, isGone: false, source: { image: null, slot: null, version: 0 } };
			entry.source.slot = entry;
			this.#of.set(key, entry);
			this.#wait(this.#load(entry, kind, name));
		}
		entry.pass = this.#pass;
		if (entry.state === "still") return entry.source;
		if (entry.state === "moving") return this.#moving(entry, seconds ?? 0, exact);
		if (entry.state === "lottie") return this.#drawn(entry, seconds ?? 0, layer, scale);
		return null;
	}

	/**
	 * The first picture of a file that shows soon: read now when it is not here, and null while it is on its way. Nothing
	 * (undefined) when there is nothing to get ready: it cannot be shown, or each of its pictures is made when it shows.
	 */
	early(kind, name, seconds) {
		const entry = this.#of.get(`${kind}:${name}`);
		if (!entry) this.source(kind, name, seconds);
		if (!entry || entry.state === "coming") return null;
		entry.pass = this.#pass;
		if (entry.state === "still") return entry.source;
		if (entry.state !== "moving" || !entry.moving.keeps) return undefined;
		return { image: entry.moving.frames[0], slot: entry, version: 1 };
	}

	/** Whether a picture that was asked for cannot be shown. */
	isBroken(kind, name) {
		return this.#of.get(`${kind}:${name}`)?.state === "broken";
	}

	/** Whether a picture that was asked for is still on its way. */
	get waiting() {
		return this.#waits.size > 0;
	}

	/** A file has other bytes, or is there now: it is read again when it is asked for. */
	forget(name) {
		this.notes = this.notes.filter((n) => n.name !== name);
		for (const [key, entry] of this.#of)
			if (entry.name === name) {
				this.#of.delete(key);
				this.#let(entry);
			}
	}

	/** Resolves when nothing is on its way any more: every picture asked for is there or cannot come. */
	async settled() {
		while (this.#waits.size) await Promise.all([...this.#waits]);
	}

	#wait(promise) {
		const done = promise.finally(() => this.#waits.delete(done));
		this.#waits.add(done);
	}

	async #load(entry, kind, name) {
		try {
			let address = await this.#address(kind, name);
			// A sticker can be a file of the project, by its id or with a word before it.
			if (!address && kind === "sticker") address = (await this.#address("media", name)) ?? (await this.#address("media", name.slice(name.lastIndexOf(":") + 1)));
			if (!address && kind === "sticker") throw new Lacking(`The picture of the sticker "${name}" is not in this project, so its place stays empty. Add the picture to the files, or put an emoji there.`);
			if (!address) throw Error("it has no address");
			const response = await fetch(address);
			if (!response.ok) throw Error(`the server answers ${response.status}`);
			const bytes = new Uint8Array(await response.arrayBuffer());
			if (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) throw Error("it is a 3D model, and the list of files does not say so");
			if (entry.isGone) return;
			const type = typeOf(bytes, address) || response.headers.get("content-type") || "";
			const lottie = await openLottie(bytes);
			const blob = new Blob([bytes], { type });
			const moving = CAN_MOVE.test(type) ? await this.#opened(blob, type) : null;
			if (lottie) {
				entry.lottie = lottie;
				entry.state = "lottie";
			} else if (moving) {
				entry.moving = moving;
				entry.state = "moving";
			} else {
				if (entry.isGone) return;
				entry.still = await still(blob, type);
				entry.source.image = entry.still;
				entry.source.version = 1;
				entry.state = "still";
			}
		} catch (e) {
			if (entry.isGone) return;
			entry.state = "broken";
			this.notes.push({ name, problem: e instanceof Lacking ? e.message : `This picture cannot be shown: ${e?.message ?? e}.` });
		}
		// Closed or forgotten while it was on its way: nobody holds it any more.
		if (entry.isGone) return this.#let(entry);
		entry.bytes = entry.still ? entry.still.width * entry.still.height * 4 : (entry.moving?.bytes ?? (entry.lottie ? LOTTIE_BYTES : 0));
		this.bytes += entry.bytes;
		this.#changed();
	}

	/** An animation at a moment. Each layer has its own picture: two can show one file at two moments. */
	#drawn(entry, seconds, layer, scale) {
		const { lottie } = entry;
		const whose = layer ?? entry;
		let one = this.#own.get(whose);
		if (one?.of !== lottie) {
			one = { of: lottie, key: "", source: { image: null, slot: null, version: one?.source.version ?? 0, size: [1, 1] } };
			one.source.slot = one;
			this.#own.set(whose, one);
		}
		const [w, h] = [layer?.width ?? lottie.width, layer?.height ?? lottie.height];
		const shown = scale * Math.max(Math.abs(layer?.look?.scaleX ?? 1), Math.abs(layer?.look?.scaleY ?? 1), 0.05);
		const sharp = Math.min(LADDER ** Math.ceil(Math.log(shown) / Math.log(LADDER) - 1e-9), LARGEST_SIDE / w, LARGEST_SIDE / h);
		const [wide, high] = [Math.max(1, Math.round(w * sharp)), Math.max(1, Math.round(h * sharp))];
		const key = `${seconds}|${wide}|${high}|${w}|${h}`;
		if (one.key === key) return one.source;
		one.key = key;
		const image = (one.source.image ??= new OffscreenCanvas(wide, high));
		image.width = wide;
		image.height = high;
		image.getContext("2d").drawImage(lottie.draw(seconds, wide, high), 0, 0);
		one.source.version++;
		one.source.size[0] = w;
		one.source.size[1] = h;
		return one.source;
	}

	/** A moving picture, opened: the times of its frames, and the frames themselves when they are few. */
	async #opened(blob, type) {
		if (typeof ImageDecoder !== "function" || !(await ImageDecoder.isTypeSupported(type))) return null;
		const decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type });
		const frames = [];
		try {
			return await this.#frames(decoder, frames);
		} catch (e) {
			for (const frame of frames) frame?.close();
			decoder.close();
			throw e;
		}
	}

	async #frames(decoder, frames) {
		await decoder.tracks.ready;
		await decoder.completed;
		const track = decoder.tracks.selectedTrack;
		if (!track?.animated || !(track.frameCount > 1)) {
			decoder.close();
			return null;
		}
		const count = track.frameCount;
		const starts = new Float64Array(count + 1);
		let bytes = 0;
		let keeps = true;
		for (let i = 0; i < count; i++) {
			const { image } = await decoder.decode({ frameIndex: i });
			const seconds = image.duration > 0 ? image.duration / 1e6 : USUAL;
			starts[i + 1] = starts[i] + seconds;
			bytes += image.displayWidth * image.displayHeight * 4;
			if (keeps && bytes > KEPT_BYTES) {
				keeps = false;
				for (let k = 0; k < i; k++) {
					frames[k]?.close();
					frames[k] = null;
				}
			}
			if (!keeps) image.close();
			frames.push(keeps ? image : null);
		}
		if (keeps) decoder.close();
		return { count, starts, frames, keeps, decoder: keeps ? null : decoder, bytes: keeps ? bytes : bytes / count, shown: -1, asked: -1, one: null, bad: new Set() };
	}

	#moving(entry, seconds, exact) {
		const m = entry.moving;
		const whole = m.starts[m.count];
		// It goes round and round, as a moving picture does anywhere.
		let at = whole > 0 ? seconds % whole : 0;
		if (at < 0) at += whole;
		let [low, high] = [0, m.count - 1];
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (m.starts[middle] <= at) low = middle;
			else high = middle - 1;
		}
		if (m.keeps) {
			entry.source.image = m.frames[low];
			entry.source.version = low + 1;
			return entry.source;
		}
		if (m.shown !== low && m.asked !== low && !m.bad.has(low)) {
			m.asked = low;
			this.#wait(
				m.decoder
					.decode({ frameIndex: low })
					.then(({ image }) => {
						if (m.asked !== low || entry.isGone) return image.close();
						m.one?.close();
						m.one = image;
						m.shown = low;
						this.#changed();
					})
					.catch((e) => {
						if (entry.isGone) return;
						// Not asked for again: the picture before it stays.
						m.bad.add(low);
						if (m.asked === low) m.asked = -1;
						if (m.bad.size === 1) this.notes.push({ name: entry.name, problem: `This moving picture is damaged (${e?.message ?? e}). Where a picture is missing, the one before it stays.` });
						this.#changed();
					}),
			);
		}
		if (!m.one || (exact && m.shown !== low && !m.bad.has(low))) return null;
		entry.source.image = m.one;
		entry.source.version = m.shown + 1;
		return entry.source;
	}

	/** Lets go of all pictures. */
	close() {
		for (const entry of this.#of.values()) this.#let(entry);
		this.#of.clear();
	}

	#let(entry) {
		entry.isGone = true;
		this.bytes -= entry.bytes;
		entry.bytes = 0;
		entry.still?.close?.();
		if (entry.moving) {
			for (const frame of entry.moving.frames) frame?.close();
			entry.moving.one?.close();
			entry.moving.decoder?.close();
		}
		entry.lottie?.close();
	}
}

/** A still picture, upright as its file says, and no larger than the drawer keeps. */
async function still(blob, type) {
	let picture;
	// A drawing in SVG has no pixels of its own: an image of the page gives it enough of them.
	if (type === TYPES.svg && typeof Image === "function") picture = await drawn(blob);
	else picture = await createImageBitmap(blob, { imageOrientation: "from-image", premultiplyAlpha: "premultiply" });
	const most = Math.max(picture.width, picture.height);
	if (most <= MOST) return picture;
	const k = MOST / most;
	const smaller = await createImageBitmap(picture, { resizeWidth: Math.max(1, Math.round(picture.width * k)), resizeHeight: Math.max(1, Math.round(picture.height * k)), resizeQuality: "high" });
	picture.close?.();
	return smaller;
}

/** A drawing, drawn onto a canvas by an image of the page: at least 512 pixels on its longer side. */
async function drawn(blob) {
	const address = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = address;
		await image.decode();
		const width = image.naturalWidth || 512;
		const height = image.naturalHeight || 512;
		const k = Math.min(1, MOST / Math.max(width, height)) * (Math.max(width, height) < 512 ? 512 / Math.max(width, height) : 1);
		const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
		canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
		return canvas;
	} finally {
		URL.revokeObjectURL(address);
	}
}
