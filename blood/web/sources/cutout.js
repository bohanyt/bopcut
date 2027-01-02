// Pictures with their cutouts: what of a clip is kept, white on black, as a file of its own. A cutout of another
// moment would show the background for the blink of an eye, so a video and its cutout only change together: until both
// have the frame of a moment, the last two that belonged together stay. A clip that was whole stays whole until its
// first cutout is read, and one whose cutout is made anew keeps the last one. An export waits instead.

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** Seconds by which times of two files may differ and still be the same. */
const SAME = 0.002;
/** While it plays, a cutout this much late or early is better than a picture that stands still. */
const NEAR = 0.15;
/** A video this far behind is on its way to another place of its file: its cutout goes there at once. */
const FAR = 0.5;

/** The cutout among the effects of a layer of the reader, or nothing. */
export const cutoutOf = (read) => read.look?.effects.find((effect) => effect.kind === "cutout") ?? null;

export class Cutouts {
	/** What cannot be shown and why, in plain words: `{ name, problem }`. */
	notes = [];
	#videos;
	#pictures;
	#exact;
	/**
	 * What each clip showed last, by its name and how often it is in the picture: `{ source, mask }` that are kept,
	 * `{ still }` for a cutout that is one picture, `{ isWhole }`.
	 */
	#pairs = new Map();
	#counts = new Map();
	#pass = 0;

	constructor({ videos, pictures, exact }) {
		this.#videos = videos;
		this.#pictures = pictures;
		this.#exact = exact;
	}

	/** A frame of the timeline begins. What the last one did not show is let go of. */
	begin() {
		this.#pass++;
		this.#counts.clear();
		for (const [key, pair] of this.#pairs)
			if (pair.pass < this.#pass - 1) {
				if (pair.source) letGo(pair);
				this.#pairs.delete(key);
			}
	}

	/**
	 * The picture of a layer and its cutout, `{ source, mask }`, or nothing while they are not there. `source` is the
	 * layer's picture as it is now. Without a cutout that can be read, `mask` is null: the whole picture shows.
	 */
	pair(read, settings, source) {
		const name = settings.get("mask", null);
		const key = this.#key(read);
		if (!name) return this.#asWhole(key, source);
		const time = settings.get("time", null);
		if (time === null) {
			const mask = this.#pictures.source("media", name, null, this.#exact);
			if (!mask && this.#pictures.isBroken("media", name)) return this.#without(key, name, source);
			if (!mask) return this.#before(key, source);
			if (source && !this.#exact) this.#showed(key, { pass: this.#pass, still: { name, copy: null } });
			return source && { source, mask };
		}
		// How far the frame that shows began before the moment that is wanted.
		const early = typeof source?.from === "number" ? source.from - (read.time ?? 0) / SECOND : 0;
		const isBehind = !this.#exact && early < 0 && early > -FAR;
		const mask = this.#videos.frame(`${read.clip}|cutout`, name, Math.max(0, time + (isBehind ? early : 0)) * SECOND, true);
		if (!mask && this.#videos.isBroken(name)) return this.#without(key, name, source);
		if (this.#exact || typeof source?.from !== "number") return mask ? source && { source, mask } : this.#before(key, source);

		if (mask) {
			const late = early - (mask.from - time);
			// Until it is known when the next frame begins, only one that begins with the picture is surely its own.
			mask.isEndWanted = true;
			// Before a cutout begins its first picture is held.
			const isOne = (late >= -SAME || mask.isFirst) && (mask.to === null ? late <= SAME : early < mask.to - time - SAME);
			if (isOne || (this.#videos.pace === "play" && Math.abs(late) < NEAR)) {
				let pair = this.#pairs.get(key);
				if (!pair?.source) this.#showed(key, (pair = { pass: 0, source: newKept(), mask: newKept() }));
				keep(pair.source, source);
				keep(pair.mask, mask);
			}
		}
		return this.#before(key, source);
	}

	/** A layer without a cutout is shown: it stays like that until one that it gets is read. */
	whole(read) {
		if (!this.#exact) this.#asWhole(this.#key(read), read);
	}

	/** Not by the name of the cutout: where one ends and the next one begins, the last two stay as well. */
	#key(read) {
		const nth = this.#counts.get(read.clip) ?? 0;
		this.#counts.set(read.clip, nth + 1);
		return `${read.clip}|${nth}`;
	}

	#asWhole(key, source) {
		const last = this.#pairs.get(key);
		if (last?.isWhole) last.pass = this.#pass;
		else if (source && !this.#exact) this.#showed(key, { pass: this.#pass, isWhole: true });
		return source && { source, mask: null };
	}

	#showed(key, now) {
		const last = this.#pairs.get(key);
		if (last?.source) letGo(last);
		this.#pairs.set(key, now);
	}

	/** What a clip showed in the last picture, while its cutout is on its way. Nothing for one that was not in it. */
	#before(key, source) {
		const last = this.#pairs.get(key);
		if (!last) return null;
		last.pass = this.#pass;
		if (last.source) return last;
		if (last.isWhole) return source && { source, mask: null };
		const mask = last.still.copy ?? this.#pictures.source("media", last.still.name);
		return source && mask && { source, mask };
	}

	/** Opens the cutout of a clip that comes soon. */
	warm(read, settings, early) {
		const name = settings.get("mask", null);
		if (!name) return;
		const time = settings.get("time", null);
		if (time === null) this.#pictures.source("media", name, null);
		else this.#videos.warm(`${read.clip}|cutout`, name, time * SECOND - early);
	}

	/** A file has other bytes now. To be called before its picture is let go of: one that shows is copied. */
	forget(name) {
		this.notes = this.notes.filter((note) => note.name !== name);
		for (const { still } of this.#pairs.values()) if (still?.name === name) still.copy ??= copied(this.#pictures.source("media", name));
	}

	close() {
		for (const pair of this.#pairs.values()) if (pair.source) letGo(pair);
		this.#pairs.clear();
	}

	#without(key, name, source) {
		if (!this.notes.some((note) => note.name === name)) this.notes.push({ name, problem: "The cutout of a clip cannot be read, so its background shows." });
		return this.#asWhole(key, source);
	}
}

function newKept() {
	const kept = { image: null, slot: null, version: 0, of: null, was: -1 };
	kept.slot = kept;
	return kept;
}

/** A picture of its own that looks like the one a source has now. */
function copied(source) {
	const image = source?.image;
	const [width, height] = [image?.displayWidth ?? image?.width ?? 0, image?.displayHeight ?? image?.height ?? 0];
	if (!width || !height) return null;
	const canvas = new OffscreenCanvas(width, height);
	canvas.getContext("2d").drawImage(image, 0, 0);
	const copy = { image: canvas, slot: null, version: 1 };
	copy.slot = copy;
	return copy;
}

/** Keeps the picture a source has now. A decoded frame is closed by its decoder when the next one shows, so it is held by itself. */
function keep(kept, source) {
	if (kept.of === source.slot && kept.was === source.version) return;
	const old = kept.image;
	kept.image = isFrame(source.image) ? source.image.clone() : source.image;
	if (isFrame(old)) old.close();
	kept.of = source.slot;
	kept.was = source.version;
	kept.version++;
}

function letGo(pair) {
	for (const kept of [pair.source, pair.mask]) {
		if (isFrame(kept.image)) kept.image.close();
		kept.image = null;
		kept.of = null;
	}
}

const isFrame = (image) => typeof VideoFrame === "function" && image instanceof VideoFrame;
