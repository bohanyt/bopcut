// 3D models as sources of the drawer: a clip whose file is a .glb or .gltf, on its own on the canvas. This file asks
// for the file and keeps the pictures; `draw.js` draws them, and it is loaded, with three.js, when the first model is
// asked for.
//
// A picture depends on the file, the settings and the clock of its clip and on nothing else: not on what was drawn
// before. The same moment is the same picture in a preview of that size and in an export.

import { animationClock, animationTime, modelOf, shownOf, sizeOf } from "./settings.js";

/** No side of a picture has more pixels than this. */
const MOST = 2048;
/** Pictures are drawn in steps of this size, so that a clip that grows slowly is not another size in each frame. */
const LADDER = 2 ** 0.25;
/** A graphics card that is lost this often is not asked again. */
const TRIES = 3;

export class Models {
	/** What could not be shown and why, in plain words: `{ name, problem }`. */
	notes = [];
	/** How many pictures were drawn. */
	drawn = 0;
	#address;
	#changed;
	#files = new Map();
	#of = new WeakMap();
	#waits = new Set();
	#painter = null;
	#starting = null;
	#lost = 0;
	#isClosed = false;

	/** `address(kind, name)` answers where a file is; `changed()` is called when a model has come. */
	constructor({ address, changed } = {}) {
		this.#address = address ?? (() => null);
		this.#changed = changed ?? (() => {});
	}

	/** Whether a layer of the reader is a 3D model. */
	static has(layer) {
		return layer.source === "image" && layer.settings.has("modelPlacement");
	}

	/**
	 * The picture of a layer that is a model: `{ image, slot, version, size }`, `size` in pixels of the frame. Nothing
	 * while its file is on its way. `scale`: pixels that are drawn for one pixel of the frame.
	 */
	source(layer, frame, scale = 1) {
		const file = this.#file(layer.name);
		if (!file.model || !this.#painter) return null;
		let entry = this.#of.get(layer);
		if (!entry) {
			entry = { key: "", canvas: null, source: { image: null, slot: null, version: 0, size: [0, 0] } };
			entry.source.slot = entry;
			this.#of.set(layer, entry);
		}
		const model = modelOf(layer.settings.all());
		const size = sizeOf(model.placement, frame);
		const look = layer.look;
		const seen = scale * Math.max(Math.abs(look?.scaleX ?? 1), Math.abs(look?.scaleY ?? 1), 0.05);
		const sharp = Math.min(LADDER ** Math.ceil(Math.log(seen) / Math.log(LADDER) - 1e-9), MOST / Math.max(...size));
		const [width, height] = size.map((side) => Math.max(1, Math.round(side * sharp)));
		const clock = animationClock(model, layer.seconds ?? 0);
		// Where its animations are, not the clock: one that is over shows the same from here on.
		const moments = shownOf(file.model.animations, model.animationName).map(({ length }) => animationTime(clock, length, model.loop));
		const key = JSON.stringify([file.nth, width, height, sharp, moments, model]);
		if (key === entry.key && entry.canvas) return entry.source;
		entry.canvas ??= new OffscreenCanvas(width, height);
		try {
			if (!this.#painter.draw(file.model, model, clock, { width, height, sharp, canvas: entry.canvas })) {
				// The card is gone: the file is asked for again at once, so that an export waits for it.
				this.#again();
				if (this.#lost < TRIES) this.#file(layer.name);
				return null;
			}
		} catch (e) {
			this.#note(layer.name, `This 3D model cannot be drawn: ${e?.message ?? e}.`);
			return null;
		}
		this.drawn++;
		entry.key = key;
		entry.source.image = entry.canvas;
		entry.source.version++;
		[entry.source.size[0], entry.source.size[1]] = size;
		return entry.source;
	}

	/** Has the file of a model that shows soon read. */
	warm(name) {
		this.#file(name);
	}

	/** The names of a model's animations, each once, and of its parts, as the file has them; null while it is not read. */
	names(name) {
		const { model } = this.#file(name);
		return model ? { animations: [...new Set(model.animations.map((a) => a.name))], parts: [...model.parts.keys()] } : null;
	}

	get waiting() {
		return this.#waits.size > 0;
	}

	async settled() {
		while (this.#waits.size) await Promise.all([...this.#waits]);
	}

	/** A file has other bytes, or is there now. */
	forget(name) {
		this.notes = this.notes.filter((n) => n.name !== name);
		const file = this.#files.get(name);
		if (!file) return;
		this.#files.delete(name);
		if (file.model) this.#painter?.release(file.model);
	}

	/** Lets go of the models and of the graphics card. */
	close() {
		this.#isClosed = true;
		this.#files.clear();
		this.#painter?.close();
		this.#painter = null;
	}

	#nth = 0;
	#file(name) {
		let file = this.#files.get(name);
		if (!file) {
			file = { nth: ++this.#nth, model: null };
			this.#files.set(name, file);
			const wait = this.#load(file, name).finally(() => this.#waits.delete(wait));
			this.#waits.add(wait);
		}
		return file;
	}

	async #load(file, name) {
		try {
			const [painter, bytes] = await Promise.all([this.#start(), this.#bytes(name)]);
			const model = await painter.read(bytes);
			// Another file has come in its place, the card was lost or all is closed.
			if (this.#files.get(name) !== file || this.#painter !== painter) painter.release(model);
			else file.model = model;
		} catch (e) {
			if (this.#files.get(name) === file) this.#note(name, `This 3D model cannot be shown: ${e?.message ?? e}.`);
		}
		if (!this.#isClosed) this.#changed();
	}

	async #bytes(name) {
		const address = await this.#address("media", name);
		if (!address) throw Error("it has no address");
		const response = await fetch(address);
		if (!response.ok) throw Error(`the server answers ${response.status}`);
		return response.arrayBuffer();
	}

	#start() {
		this.#starting ??= (async () => {
			const { Painter } = await import("./draw.js");
			if (this.#isClosed) throw Error("the film was closed");
			return (this.#painter = new Painter({ onLost: () => this.#again() }));
		})().catch((e) => {
			this.#starting = null;
			throw e;
		});
		return this.#starting;
	}

	/** The card was lost: what it held is gone, so the models are read anew. */
	#again() {
		this.#painter?.close();
		this.#painter = this.#starting = null;
		if (this.#isClosed) return;
		if (++this.#lost >= TRIES) {
			for (const [name, file] of this.#files) {
				file.model = null;
				this.#note(name, "This 3D model cannot be shown: the graphics card was lost too often.");
			}
			return;
		}
		this.#files.clear();
		this.#changed();
	}

	#note(name, problem) {
		if (!this.notes.some((n) => n.name === name && n.problem === problem)) this.notes.push({ name, problem });
	}
}
