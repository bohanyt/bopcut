// What a scene has at a moment, for whoever works something out about it: its frames, and the files of its models,
// each read once. No page and no graphics card.

import { Reader, Room } from "../frame/read.js";
import { dispose, prepare } from "./model.js";
import { parse, shapesOnly } from "./parse.js";
import { unitsPerPixel } from "./scene.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;

/** `film` is one scene (`openFilm`), `bytes(name)` gives the bytes of a file of the project. `free` ends it. */
export class Look {
	#film;
	#bytes;
	#files = new Map();
	#reader = new Reader();
	#room;

	constructor({ film, bytes }) {
		this.#film = film;
		this.#bytes = bytes;
		this.#room = new Room(film.wasm);
	}

	/** The frame at a second. The next one is written over it. */
	frame(second) {
		const ticks = Math.round(second * SECOND);
		// The film may be the one of the preview: each of the two asks anew after the other.
		this.#film.again?.();
		const filled = this.#room.fill(Object.assign((at, cells) => this.#film.frame(ticks, at, cells), { kind: "frame" }));
		this.#film.again?.();
		if (filled === null) throw Error("The project has no such scene.");
		return this.#reader.read(this.#film.wasm.memory.buffer, this.#room.at);
	}

	/** A pixel of the scene in units. */
	get unit() {
		return unitsPerPixel(this.#film.height);
	}

	/** The model of a file, made ready, with its bytes. */
	async file(name) {
		if (!this.#files.has(name)) {
			const all = await this.#bytes(name);
			const bytes = ArrayBuffer.isView(all) ? new Uint8Array(all.buffer, all.byteOffset, all.byteLength) : new Uint8Array(all);
			const { root, animations, isNode } = await parse(shapesOnly(bytes));
			this.#files.set(name, { bytes, model: prepare(root, animations, isNode) });
		}
		return this.#files.get(name);
	}

	free() {
		this.#room.free();
		for (const { model } of this.#files.values()) dispose(model);
	}
}
