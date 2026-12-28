// The pictures the interface can show with `v.image`, by their number.
const sources = new Map();
/** `{ from, ask }`, the highest numbers first. */
const finders = [];

export const pictures = {
	/** Goes up with every new picture, so that a frame that waited for one is drawn again. */
	changes: 0,
	/** Gives picture `id` its pixels: a small canvas or bitmap, at most 128 by 72. */
	set(id, source) {
		sources.set(id, source);
		pictures.changes++;
	},
	remove: (id) => sources.delete(id),
	has: (id) => sources.has(id),
	/**
	 * What to draw for `id`: a canvas, a bitmap, or a picture that has `bytes()` for the graphics card and a `canvas`.
	 * Without pixels of its own, that is what `findWith` was given answers.
	 */
	get: (id) => sources.get(id) ?? finders.find(({ from }) => id >= from)?.ask(id),
	/** Sets who is asked for a picture with a number from `from` on that isn't here: `ask(id)` answers another one, or nothing. */
	findWith(ask, from = 0) {
		finders.push({ from, ask });
		finders.sort((a, b) => b.from - a.from);
	},
};
