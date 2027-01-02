// The one player: it reads a frame where `reel` wrote it, and the drawer draws it. The preview and the export
// are this same code. The preview hands it the texture of the page's canvas and a smaller size; the export hands
// it the texture of a canvas of its own, or asks for the bytes.
//
//   const player = new Player(device, { width, height, sources });
//   const isNew = room.fill((at, cells) => wasm.frame_core(handle, scene, length, ticks, at, cells));
//   if (isNew) player.show(wasm.memory.buffer, room.at, context.getCurrentTexture());
//
// What a frame names and the player cannot draw by itself comes through `sources`: see `Join`.

import { Reader } from "../frame/read.js";
import { Drawer } from "../gpu/drawer.js";
import { Join } from "./join.js";

/** Takes the motion blur out of a frame of the reader. The next picture is read anew, with it. */
function still(frame) {
	for (const { layer, from, to } of frame.items)
		for (const one of [layer, from, to]) {
			if (!one) continue;
			one.motion.length = 0;
			if (one.frame) still(one.frame);
		}
	return frame;
}

/** A layer as it is. */
const WHOLE = { x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] };

export class Player {
	#reader = new Reader();
	#join;
	#frame = null;
	/** The joining of frames that show soon: nothing of it is drawn. */
	#soon = null;
	/** What is read now is only on the way to another picture: it gets no motion blur. */
	isBrief = false;
	#luts = new Set();
	#lutOf;
	#sources;

	/**
	 * `width` and `height` are the pixels to draw: the frame's own for an export, fewer for a preview.
	 * `sources` are those of `Join`; its `lut(mediaId)` answers the text of a `.cube` file, or nothing while it
	 * is not there yet (`setLut` gives it later). `onLost` is told when the device is gone: `rebuild` goes on.
	 * With `transparent` the film stands on nothing: its background is left out.
	 * `onAgain` is told when the picture drawn last has to be drawn once more: see `Drawer`.
	 */
	constructor(device, { width, height, sources = {}, transparent = false, onLost, onAgain } = {}) {
		this.drawer = new Drawer(device, { width, height, onLost, onAgain });
		this.#lutOf = sources.lut;
		this.#sources = sources;
		this.#join = new Join({ ...sources, lut: (id) => this.#lut(id) }, transparent);
	}

	#lut(id) {
		if (this.#luts.has(id)) return;
		const text = this.#lutOf?.(id);
		if (text === null || text === undefined) return;
		this.setLut(id, text);
	}

	/** The `.cube` text of a colour table, by the media an effect names. */
	setLut(id, text) {
		this.drawer.setLut(id, text);
		this.#luts.add(id);
	}

	/** A colour table has other bytes: it is asked for again. The old one stays in use until the new one is there. */
	forgetLut(id) {
		this.#luts.delete(id);
	}

	#read(memory, at) {
		const read = this.#reader.read(memory, at);
		return this.isBrief ? still(read) : read;
	}

	#begins() {
		this.drawer.firsts.length = 0;
		this.drawer.fonts = this.#sources.fontsCame ?? 0;
	}

	/**
	 * Reads the frame that begins at byte `at` of `memory` and draws it: into `target`, a texture such as a
	 * canvas's current one, or without one onto the card, for `bytes`. False when the device is lost.
	 */
	show(memory, at = 0, target) {
		this.#begins();
		this.#frame = this.#join.frame(this.#read(memory, at));
		return this.drawer.draw(this.#frame, target);
	}

	/**
	 * Reads the frame at `at` of `memory` and asks the sources for its pictures, without drawing: an export does so
	 * until all of them are there, and draws with `again`. Answers what nobody could give, as `left`.
	 */
	prepare(memory, at = 0) {
		this.#begins();
		this.#frame = this.#join.frame(this.#read(memory, at));
		return this.left;
	}

	/**
	 * A frame of another reader, which shows soon, as the drawer would get it, for its `lacks`. `sources` are those of
	 * web/sources/soon.js. The frame that shows now is not touched.
	 */
	soon(read, sources) {
		this.#soon ??= new Join({ ...sources, lut: (id) => this.#lut(id) });
		return this.#soon.frame(read);
	}

	/** One layer of such a frame, which stands in `within`. */
	soonOne(read, within) {
		return this.#soon?.one(read, within) ?? null;
	}

	/** What fills the room is another one than before, such as a project opened anew: its texts are read afresh. */
	fresh() {
		this.#reader = new Reader();
		this.#frame = null;
		this.#soon = null;
	}

	/**
	 * The frame read last, drawn again: after `resize`, or when a source has a new picture and the frame is the same.
	 * It must not be called after the memory it was read from has changed.
	 */
	again(target) {
		return this.#frame ? this.drawer.draw(this.#frame, target) : false;
	}

	/**
	 * The picture of one layer of the reader, upright and with its effects and masks: see `flat` of the drawer. For
	 * who draws a 3D space and is asked for it between two pictures; `within` is the frame the layer stands in.
	 */
	flat(read, within, scale, keep) {
		const layer = this.#join.one(read, within);
		return layer ? this.drawer.flat(layer, within.width, within.height, scale, keep) : null;
	}

	/**
	 * A small copy of what a source shows, `most` pixels on its longer side, that stays on the card: a source again, with
	 * a texture for the caller. Hand it in as `keep` the next time and its texture is used again. To be called between
	 * two pictures, for a source that was drawn: then it costs one small pass.
	 */
	small({ image, slot, version }, most, keep = null) {
		const [width, height] = [image.displayWidth ?? image.videoWidth ?? image.width, image.displayHeight ?? image.videoHeight ?? image.height];
		if (!(width > 0 && height > 0)) return null;
		const share = Math.min(1, most / Math.max(width, height));
		const size = [width, height].map((side) => Math.max(1, Math.round(side * share)));
		return this.drawer.flat({ source: { image, slot, version }, size, kind: undefined, looks: [WHOLE] }, ...size, 1, keep);
	}

	/** The frame at `at` of `memory` as `{ width, height, data }`: RGBA of 8 bits, not multiplied by the opacity. */
	async bytes(memory, at = 0) {
		if (!this.show(memory, at)) return null;
		return this.drawer.read();
	}

	/** The frame read last, as the drawer takes it: for who draws it another way. It holds as long as that of `again`. */
	get frame() {
		return this.#frame;
	}

	/** What the last frame named and nobody could give: `{ sources, spaces }`. */
	get left() {
		return this.#join.left;
	}

	/** Passes and new pictures of the last frame, what the drawer holds, and how many objects the joining has made. */
	get stats() {
		return { ...this.drawer.stats, joined: this.#join.made };
	}

	get lost() {
		return this.drawer.lost;
	}

	resize(width, height) {
		this.drawer.resize(width, height);
	}

	/** After the device was lost: goes on with a new one. Colour tables are kept. */
	rebuild(device) {
		this.drawer.rebuild(device);
	}

	close() {
		this.drawer.close();
	}
}
