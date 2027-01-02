// A stage on which nothing is drawn: it writes down what a frame asks of the real one that is not there yet. So a frame
// that shows soon is got ready piece by piece, before it is drawn (web/sources/ahead.js).

import { Shapes } from "./masks.js";
import { COLOR, PLAIN } from "./passes.js";

export class Dry {
	isDry = true;
	/** Pipelines, by their keys. */
	pipelines = new Set();
	/** Sources whose picture is not on the card. */
	pictures = [];
	/** `[css, width, height]` of each gradient. */
	gradients = [];
	/** Masks whose shape is drawn first, with what `Shapes.of` takes. */
	shapes = [];
	/** `[width, height, format]` of each picture to draw into, beyond those that are free. */
	rooms = [];
	device = { queue: { copyExternalImageToTexture() {}, writeTexture() {} } };
	#stage;
	#left = new Map();

	constructor(stage) {
		this.#stage = stage;
		this.frame = stage.frame;
	}

	set() {}
	clear() {}
	dropAfter() {}

	make(width, height, format) {
		return { width, height, format };
	}

	take(width, height, format = COLOR) {
		const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
		const key = (w * 16384 + h) * 4 + format;
		const left = this.#left.get(key) ?? this.#stage.free.get(key)?.length ?? 0;
		if (left === 0) this.rooms.push([w, h, format]);
		this.#left.set(key, Math.max(0, left - 1));
		return { width: w, height: h, format, room: key };
	}

	give(entry) {
		if (entry?.room !== undefined) this.#left.set(entry.room, (this.#left.get(entry.room) ?? 0) + 1);
	}

	foreign({ width, height }) {
		return { width, height, format: COLOR };
	}

	pass(index, target, a, b, c, d, blend = PLAIN) {
		const key = (index * 4 + target.format) * 4 + blend;
		if (!this.#stage.pipelines.has(key) && !this.#stage.refused.has(key)) this.pipelines.add(key);
	}

	to(index, width, height, a, b, c, d, format = COLOR) {
		const out = this.take(width, height, format);
		this.pass(index, out);
		return out;
	}

	copyOf({ width, height, format }) {
		return this.take(width, height, format);
	}
}

/** The shapes of masks for a stage without drawing: those that are there, and else what it takes to make one. */
export class DryShapes {
	#dry;
	#shapes;

	constructor(dry, shapes) {
		this.#dry = dry;
		this.#shapes = shapes;
	}

	of(...asked) {
		const kept = this.#shapes.find(...asked);
		if (kept !== undefined) return kept;
		this.#dry.shapes.push(asked);
		return new Shapes(this.#dry).of(...asked);
	}
}
