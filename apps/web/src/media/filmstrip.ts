// The filmstrip of a video clip on the timeline: small pictures of the recording, each from its own moment. A tile
// stands for a stretch of the recording and takes any picture from within it, so a picture read once serves every
// clip of that recording and the other zooms too. Kept in memory only, and drawn from there while the timeline moves.

/** A piece of a recording (seconds in it), up to but without `to`. */
export interface Stretch {
	from: number;
	to: number;
}

/** What the recording shows from `from` to `to`. `image` is null where it could not be read. */
export interface StripPicture extends Stretch {
	image: ImageBitmap | null;
}

/** A frame that ends this close to where a stretch begins is the one before it (times are rounded). */
export const HAIR = 0.002;
/** Several screens full of clips. A picture is some 30 KB. */
const MOST_PICTURES = 1500;
/** How far a tile looks for a picture to show until its own is there, in its own lengths. */
const REACH = 3;

/**
 * The roundest moment of a stretch: a multiple of 8 s before one of 4 s, and so on down to small parts of a second.
 * A wider stretch around it picks the same one more often than not, so the next zoom finds it read already.
 */
export function roundMoment({ from, to }: Stretch): number {
	if (from <= 0 || !(to > from)) return Math.max(0, from);
	for (let step = 2 ** Math.ceil(Math.log2(to)); ; step /= 2) {
		const moment = Math.ceil(from / step) * step;
		if (moment < to) return moment;
	}
}

/** The index of the first picture that begins at `time` or later. */
function firstFrom(strip: StripPicture[], time: number): number {
	let low = 0;
	let high = strip.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (strip[middle].from < time) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** The pictures read so far, by the file they are of; the ones not drawn for longest make room for new ones. */
export class Filmstrips {
	private readonly strips = new WeakMap<object, StripPicture[]>();
	/** Every picture with the strip it is in, the one used longest ago first. */
	private readonly kept = new Map<StripPicture, StripPicture[]>();
	private readonly watchers = new Map<object, Set<() => void>>();

	constructor(private readonly most = MOST_PICTURES) {}

	/** The picture of a stretch: one that begins within it, else the one the recording still shows there. */
	find(file: object, { from, to }: Stretch): StripPicture | undefined {
		const strip = this.strips.get(file);
		if (!strip) return;
		const first = firstFrom(strip, from);
		const before = strip[first - 1];
		let found = before && before.to > from + HAIR ? before : undefined;
		for (let at = first; at < strip.length && strip[at].from < to; at++) {
			found = strip[at];
			if (found.image) break;
		}
		return found && this.use(found, strip);
	}

	/** What to show for a stretch until its own picture is there: the closest one near it. */
	near(file: object, { from, to }: Stretch): ImageBitmap | null {
		const strip = this.strips.get(file);
		if (!strip) return null;
		const reach = (to - from) * REACH;
		const first = firstFrom(strip, from);
		let best: StripPicture | undefined;
		for (let at = first; at < strip.length && strip[at].from <= to + reach; at++) {
			if (!strip[at].image) continue;
			best = strip[at];
			break;
		}
		for (let at = first - 1; at >= 0 && strip[at].from >= from - reach; at--) {
			if (!strip[at].image) continue;
			if (!best || from - strip[at].from < best.from - from) best = strip[at];
			break;
		}
		return best ? this.use(best, strip).image : null;
	}

	add(file: object, picture: StripPicture): void {
		let strip = this.strips.get(file);
		if (!strip) this.strips.set(file, strip = []);
		const at = firstFrom(strip, picture.from);
		if (strip[at]?.from === picture.from) this.drop(strip[at], strip);
		strip.splice(at, 0, picture);
		this.kept.set(picture, strip);
		for (const [oldest, from] of this.kept) {
			if (this.kept.size <= this.most) break;
			this.drop(oldest, from);
		}
		for (const watcher of this.watchers.get(file) ?? []) watcher();
	}

	/** Calls `watcher` whenever a picture of the file was added. */
	watch(file: object, watcher: () => void): () => void {
		const watchers = this.watchers.get(file) ?? new Set();
		watchers.add(watcher);
		this.watchers.set(file, watchers);
		return () => {
			watchers.delete(watcher);
			if (!watchers.size && this.watchers.get(file) === watchers) this.watchers.delete(file);
		};
	}

	private use(picture: StripPicture, strip: StripPicture[]): StripPicture {
		this.kept.delete(picture);
		this.kept.set(picture, strip);
		return picture;
	}

	private drop(picture: StripPicture, strip: StripPicture[]): void {
		this.kept.delete(picture);
		strip.splice(strip.indexOf(picture), 1);
		picture.image?.close();
	}
}
