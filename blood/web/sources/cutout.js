// Pictures with their cutouts: what of a clip is kept, white on black, as a file of its own. A cutout of another
// moment would show the background for the blink of an eye, so a video and its cutout only change together: until both
// have the frame of a moment, the last two that belonged together stay. A clip that was whole stays whole until its
// first cutout is read, and one whose cutout is made anew keeps the last one. An export waits instead.

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** Seconds by which times of two files may differ and still be the same. */
const SAME = 0.002;
/** A video this far behind is on its way to another place of its file: its cutout goes there at once. */
const FAR = 0.5;
/** So many seconds of the video a picture waits for its cutout while it plays: one that is not there by then is damaged, or never comes. */
const PATIENCE = 1;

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
	/**
	 * While it plays: the picture of a clip whose cutout is not there yet, `{ kept, from, to, name, shift }`. The video goes on
	 * meanwhile, and a cutout that always came for a picture of before would never go with one: so this one is waited for.
	 */
	#early = new Map();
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
		for (const [key, one] of this.#early) if (one.pass < this.#pass - 1) this.#drop(key);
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
		// How far the clock of the cutout is ahead of that of the video.
		const shift = time - (read.time ?? 0) / SECOND;
		const hasTime = typeof source?.from === "number";
		// How far the frame that shows began before the moment that is wanted.
		const early = hasTime ? source.from + shift - time : 0;
		const isBehind = !this.#exact && early < 0 && early > -FAR;
		const waits = this.#waiting(key, name, shift, hasTime ? source.from : null);
		const mask = this.#videos.frame(`${read.clip}|cutout`, name, Math.max(0, waits ? waits.from + shift : time + (isBehind ? early : 0)) * SECOND, true);
		if (!mask && this.#videos.isBroken(name)) return this.#without(key, name, source);
		if (this.#exact || !hasTime) return mask ? source && { source, mask } : this.#before(key, source);

		if (mask) {
			// Until it is known when the next frame begins, only one that begins with the picture is surely its own.
			mask.isEndWanted = true;
			// And only a picture that lasts until a cutout begins has the first picture of it.
			if (source.from + shift < mask.from - SAME) source.isEndWanted = true;
		}
		if (waits && mask && isOne(waits, mask, shift, time)) {
			this.#keep(key, waits.kept, mask);
			// The video may show it still: then it is the same picture, and not sent once more.
			Object.assign(this.#pairs.get(key).source, { of: waits.of, was: waits.was });
			this.#drop(key);
		} else if (!waits || (mask && mask.from > waits.from + shift + SAME)) {
			// What was waited for is over when the cutout is further already.
			this.#drop(key);
			if (mask && isOne(source, mask, shift, time)) this.#keep(key, source, mask);
			else if (isBehindOf(mask, source.from + shift) && this.#videos.pace === "play" && early > -FAR && source.from + shift >= -SAME) this.#wait(key, name, shift, source);
		}
		return this.#before(key, source);
	}

	/** The picture that waits for its cutout, as long as that can still come. */
	#waiting(key, name, shift, from) {
		const one = this.#early.get(key);
		if (!one) return null;
		const isOver = one.name !== name || Math.abs(one.shift - shift) > SAME || this.#videos.pace !== "play" || (from !== null && (from < one.from - SAME || from > one.from + PATIENCE));
		if (isOver) {
			this.#drop(key);
			return null;
		}
		one.pass = this.#pass;
		return one;
	}

	#wait(key, name, shift, source) {
		const kept = newKept();
		// A canvas shows the next picture of the video soon.
		if (isFrame(source.image)) keep(kept, source);
		else kept.image = copied(source)?.image ?? null;
		if (kept.image) this.#early.set(key, { pass: this.#pass, kept, of: source.slot, was: source.version, from: source.from, to: source.to ?? null, name, shift });
	}

	#drop(key) {
		const one = this.#early.get(key);
		if (one && isFrame(one.kept.image)) one.kept.image.close();
		this.#early.delete(key);
	}

	#keep(key, source, mask) {
		let pair = this.#pairs.get(key);
		if (!pair?.source) this.#showed(key, (pair = { pass: 0, source: newKept(), mask: newKept() }));
		keep(pair.source, source);
		keep(pair.mask, mask);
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
		for (const key of [...this.#early.keys()]) this.#drop(key);
	}

	#without(key, name, source) {
		if (!this.notes.some((note) => note.name === name)) this.notes.push({ name, problem: "The cutout of a clip cannot be read, so its background shows." });
		return this.#asWhole(key, source);
	}
}

/** Whether the cutout has come only to a moment before this one of its clock, or is not there at all. */
const isBehindOf = (mask, at) => !mask || mask.from <= at + SAME;

/**
 * Whether a picture, `{ from, to }` by the clock of the video, and a frame of the cutout are of one moment. `time` is the one
 * that is wanted, by the clock of the cutout.
 */
function isOne(picture, mask, shift, time) {
	const at = picture.from + shift;
	const late = at - mask.from;
	if (mask.to === null ? late > SAME : at >= mask.to - SAME) return false;
	if (late >= -SAME) return true;
	// Before a cutout begins its first picture is held. Not for a picture that is only late: that one was the last of another cutout.
	return !!mask.isFirst && (time <= mask.from + SAME || (typeof picture.to === "number" && picture.to + shift > mask.from + SAME));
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
