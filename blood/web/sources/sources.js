// What the player asks for: the picture of each layer, from the painters and readers of this folder.
//
//   const sources = new Sources({ address, changed });
//   const player = new Player(device, { width, height, sources });
//   sources.scale = width / frame.width;       // so that texts are painted for the size they are seen at
//
// With `exact` a layer has no picture until the very frame is there: ask, `await settled()`, ask again.

import { cutoutOf, Cutouts } from "./cutout.js";
import { isProgram } from "../player/plain.js";
import { Emoji } from "./emoji.js";
import { Graphics } from "./graphics.js";
import { Pictures } from "./pictures.js";
import { Soon } from "./soon.js";
import { Texts } from "./text.js";
import { Videos } from "./video.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;

/** Whether a layer is a 3D model, or a text with a thickness: those are drawn by who draws 3D. */
const isSolid = (read) => (read.source === "image" && read.settings.has("modelPlacement")) || (read.source === "text" && read.settings.get("text3d.enabled", false) === true);

/** Whether what is kept of a clip is another picture at each moment. */
const isCutInTime = (read) => (cutoutOf(read)?.settings.get("time", null) ?? null) !== null;

export class Sources {
	/** Pixels that are drawn for one pixel of the frame. */
	scale = 1;
	/** Whether another picture of its file shows in place of a video that is late: only `show.js` says so, while it plays. */
	standsIn = false;
	/** How many did in the last picture. */
	stood = 0;
	#near;
	#address;
	#changed;
	#exact;
	/** Goes up when something has arrived. */
	#arrived = 0;
	/** The same without frames of videos and what 3D waits for: what is painted once goes by it. */
	#stills = 0;
	#luts = new Map();
	#blocks = new Map();
	#waits = new Set();
	#notes = [];
	/** The card is a program, which is slow to take a picture from elsewhere. */
	#isQuick = false;
	/** What had to be made for the last picture in the middle of it, in words: for who looks for slow pictures. */
	firsts = [];

	/** The player that draws with these: who shows them sets it. For the flat clips of a 3D space. */
	player = null;

	/**
	 * `address(kind, name)` answers where a file is: `media` or `sticker`. `changed()` is called when something has
	 * arrived and the same frame looks different now. `space(given)` makes who draws 3D: see README.md. `photoBytes`:
	 * how many bytes of pictures are kept decoded. `near(name, seconds)` answers the nearest small picture of a video
	 * that somebody has already, `{ image, seconds }`, or nothing.
	 */
	constructor({ address, changed, exact = false, space = null, photoBytes, near = null } = {}) {
		this.#address = address ?? (() => null);
		this.#changed = () => {
			this.#arrived++;
			changed?.();
		};
		this.#exact = exact;
		this.#near = near;
		const more = { address: this.#address, changed: this.#changed };
		const still = { address: this.#address, changed: () => this.#stillCame() };
		this.texts = new Texts(still);
		this.graphics = new Graphics(still);
		this.emoji = new Emoji();
		this.pictures = new Pictures({ ...still, most: photoBytes });
		this.videos = new Videos({ ...more, exact, small: (source, most, keep) => this.player?.small(source, most, keep) ?? null });
		this.cutouts = new Cutouts({ videos: this.videos, pictures: this.pictures, exact });
		/** The sources of a frame that shows soon. */
		this.soon = new Soon(this, isSolid);
		const flat = (read, frame, scale, keep) => this.player?.flat(read, frame, scale, keep) ?? null;
		const standing = (read, frame) => this.texts.standing(read, frame);
		this.threeD = space?.({ ...more, exact, flat, standing, soon: this.soon, arrived: (isStill) => (isStill ? this.#stills : this.#arrived) }) ?? null;
		for (const one of [this.texts, this.graphics, this.emoji, this.videos, this.threeD]) if (one) one.firsts = this.firsts;
		// The player calls these by themselves.
		for (const name of ["begin", "layer", "cutout", "plate", "picture", "lut", "space", "hasLetters"]) this[name] = this[name].bind(this);
	}

	#stillCame() {
		this.#stills++;
		this.#changed();
	}

	get #painters() {
		return [this.texts, this.graphics, this.emoji];
	}

	begin() {
		// All of a picture that stands still is painted with the other pen. Before that one was drawn it may have moved on.
		for (const painter of this.#painters) if (!painter.isQuick) painter.hasQuick = false;
		this.#blocks.clear();
		this.firsts.length = 0;
		this.stood = 0;
		this.texts.begin();
		this.videos.begin();
		this.pictures.begin();
		this.cutouts.begin();
		this.threeD?.begin?.();
	}

	/** The device to draw 3D with: at the start, and another one after that was lost. */
	use(device) {
		this.videos.anew();
		this.#isQuick = this.videos.readsBytes = !this.#exact && isProgram(device);
		this.threeD?.use(device);
		this.moves(this.videos.pace);
	}

	/**
	 * How the picture moves from now on: "still", "jump" while the pointer is dragged along the timeline, or "play". Without a graphics
	 * card what moves comes to it the quickest way, and what stands still as in an export. True when the same moment
	 * looks otherwise now.
	 */
	moves(name) {
		const isOther = this.videos.hasLight || this.videos.hasBytes || this.#painters.some((painter) => painter.hasQuick);
		this.videos.pace = name;
		for (const painter of this.#painters) painter.isQuick = this.#isQuick && name !== "still";
		if (this.threeD) this.threeD.isQuick = this.#isQuick && name !== "still";
		return isOther;
	}

	/** The picture of a frame whose layers stand in one 3D space; `layer` is the compound clip it is, or null. */
	space(frame, layer) {
		if (this.threeD) {
			const drawn = this.threeD.space(frame, layer, this.scale);
			if (!layer && !this.#exact) this.#measure(frame);
			return drawn;
		}
		this.#note("3D", "3D scenes are not drawn yet.");
		return null;
	}

	/** A text of the open space that shows the same as before was not painted for this picture: it has its size all the same. */
	#measure(frame) {
		for (const { layer, from, to } of frame.items)
			for (const read of [layer, from, to]) {
				if (read?.source !== "text" || this.#blocks.has(read.clip)) continue;
				const block = isSolid(read) ? this.texts.standing(read, frame)?.block : this.texts.block(read, frame);
				if (block) this.#blocks.set(read.clip, block);
			}
	}

	/** How often something has come so far. */
	get arrivals() {
		return this.#arrived;
	}

	/** How often letters may have got another font: the shapes of masks go by it. */
	get fontsCame() {
		return this.texts.fontsCame;
	}

	/** Whether the fonts of its masks are here. The drawer sets their letters by itself, once: not before that. */
	hasLetters(read) {
		const written = (read.look?.masks ?? []).filter((mask) => mask.kind === "text");
		return !written.map((mask) => mask.settings.all()).filter((settings) => !this.texts.has(settings, settings.content ?? "", true)).length;
	}

	/** The picture of a layer of the reader that stands in `frame`. */
	layer(read, frame) {
		if (!this.hasLetters(read)) return null;
		if (this.threeD && isSolid(read)) {
			const stood = read.source === "text" ? this.texts.standing(read, frame) : null;
			if (stood) this.#blocks.set(read.clip, stood.block);
			return this.threeD.layer(read, frame, this.scale);
		}
		switch (read.source) {
			case "text": {
				const source = this.texts.source(read, frame, this.scale);
				if (source) this.#blocks.set(read.clip, source.block);
				return source;
			}
			case "video":
				return this.#whole(read, this.#frame(read.clip, read, read.width !== null, isCutInTime(read)));
			case "image":
				return this.#whole(read, this.pictures.source("media", read.name, read.seconds, this.#exact, read, this.scale));
			case "sticker":
				return this.emoji.draws(read.name) ? this.emoji.source(read, this.scale) : this.pictures.source("sticker", read.name, read.seconds, this.#exact, read, this.scale);
			case "graphic":
				return this.graphics.source(read, frame, this.scale);
			default:
				this.#note(read.name ?? read.source, `Clips of the kind "${read.name ?? read.source}" are not drawn yet.`);
				return null;
		}
	}

	/**
	 * The frame of a video. While the film plays and it is late, the picture of the file that is nearest to its time shows
	 * in its place, of those that are here. Not where that would not do: a cutout that goes with the time (`isCut`)
	 * would cut another picture, and one nobody has said the size of (`hasSize`) would stand as small as it is.
	 */
	#frame(clip, { name, time }, hasSize = true, isCut = false) {
		const ticks = time ?? 0;
		const { late } = this.videos;
		const frame = this.videos.frame(clip, name, ticks, isCut);
		if (frame || this.#exact || !this.standsIn || !hasSize || isCut || this.videos.late === late) return frame;
		const shown = this.videos.nearest(name, ticks);
		const small = this.#near?.(name, ticks / SECOND) ?? null;
		const off = (one) => (one ? Math.abs(one.seconds - ticks / SECOND) : Infinity);
		const source = off(small) < off(shown) ? { image: small.image, version: 0 } : (shown?.source ?? null);
		if (source) this.stood++;
		return source;
	}

	/** A picture that shows without a cutout is told to them: it stays when the clip gets one. */
	#whole(read, source) {
		if (source && !cutoutOf(read)) this.cutouts.whole(read);
		return source;
	}

	/** The picture of a layer, as `layer` answered it, and what is kept of it: see cutout.js. */
	cutout(read, settings, source) {
		return this.cutouts.pair(read, settings, source);
	}

	/** The still picture of what is behind a box: null while it is on its way, false when it cannot be read. */
	plate(name) {
		return this.pictures.source("media", name, null, this.#exact) ?? (this.pictures.isBroken("media", name) ? false : null);
	}

	/** How large a text of the last frame stands and where its middle is from the place of its clip, `[width, height, x, y]` before its own scale, or nothing when it is not in it. */
	block(clip) {
		return this.#blocks.get(clip) ?? null;
	}

	/** A picture of a blurred background. */
	picture(read) {
		if (read.kind === "video") return this.#frame("background", read);
		return this.pictures.source("media", read.name, null, this.#exact);
	}

	/** The text of a colour table, by the file an effect names, or nothing while it is on its way. */
	lut(name) {
		const kept = this.#luts.get(name);
		if (kept !== undefined) return kept;
		this.#luts.set(name, null);
		const wait = (async () => {
			try {
				const address = await this.#address("media", name);
				if (!address) throw Error("it has no address");
				const response = await fetch(address);
				if (!response.ok) throw Error(`the server answers ${response.status}`);
				this.#luts.set(name, await response.text());
				this.#stillCame();
			} catch (e) {
				this.#note(name, `This colour table cannot be read: ${e?.message ?? e}.`);
			}
		})().finally(() => this.#waits.delete(wait));
		this.#waits.add(wait);
		return null;
	}

	/** The film stands still: true while more is open than its picture needs. */
	rest() {
		return this.videos.rest();
	}

	/** What was opened for later may be needed at another place of its file now. */
	cool() {
		this.videos.cool();
	}

	/** Lets go of what was made ready before `time`, by the clock of the page, and never shown. */
	letGoSoon(time) {
		for (const one of [this.texts, this.graphics, this.emoji, this.threeD]) one?.letGoSoon?.(time);
	}

	/**
	 * Opens what a frame of a moment ahead shows, so that a cut does not wait for its video. `early` are the ticks
	 * its clips may already have run by then. `isFar`: that is a while, and only what 3D needs is opened.
	 */
	warm(frame, early = 0, isFar = false) {
		const layer = (read) => {
			if (!read) return;
			if (isSolid(read) || (read.source === "scene" && read.frame?.isSpace)) this.threeD?.warm?.(read, early);
			if (isSolid(read)) return;
			if (isFar) return read.frame && this.warm(read.frame, early, true);
			const cut = cutoutOf(read);
			if (cut) this.cutouts.warm(read, cut.settings, early);
			for (const { kind, settings } of read.look?.effects ?? []) if (kind === "erase" && settings.get("fill", "") === "behind") this.plate(settings.get("plate", ""));
			if (read.source === "video") this.videos.warm(read.clip, read.name, (read.time ?? 0) - early);
			else if (read.source === "image") this.pictures.source("media", read.name, read.seconds);
			else if (read.source === "sticker" && !this.emoji.draws(read.name)) this.pictures.source("sticker", read.name, read.seconds);
			else if (read.source === "scene" && read.frame) this.warm(read.frame, early);
		};
		for (const item of frame.items) {
			if (item.kind === "layer") layer(item.layer);
			else if (item.kind === "transition") {
				layer(item.from);
				layer(item.to);
			}
		}
	}

	/** Whether something the last frame asked for is still on its way. Of a video only with `exact`. */
	get waiting() {
		return this.#waits.size > 0 || [this.texts, this.graphics, this.pictures, this.videos, this.threeD].some((one) => one?.waiting);
	}

	/** Resolves when nothing is on its way any more: it is there, or cannot come and `notes` says why. */
	async settled() {
		await Promise.all([...this.#waits, this.texts.settled(), this.graphics.settled(), this.pictures.settled(), this.videos.settled(), this.threeD?.settled()]);
	}

	/** What cannot be shown and why, in plain words: `{ name, problem }`. */
	get notes() {
		return [...this.#notes, ...this.texts.notes, ...this.graphics.notes, ...this.emoji.notes, ...this.pictures.notes, ...this.videos.notes, ...this.cutouts.notes, ...(this.threeD?.notes ?? [])];
	}

	#note(name, problem) {
		if (!this.#notes.some((n) => n.name === name && n.problem === problem)) this.#notes.push({ name, problem });
	}

	/** A file has other bytes, or is there now. */
	forget(name) {
		this.cutouts.forget(name);
		this.pictures.forget(name);
		this.videos.forget(name);
		this.threeD?.forget?.(name);
		this.#luts.delete(name);
		this.#notes = this.#notes.filter((n) => n.name !== name);
	}

	close() {
		this.texts.close();
		this.cutouts.close();
		this.pictures.close();
		this.videos.close();
		this.threeD?.close();
	}
}
