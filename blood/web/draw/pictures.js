// The pictures the interface can show with `v.image`, by their number.
const sources = new Map();
let find = () => undefined;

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
	/** What to draw for `id`. Without pixels of its own, that is what `findWith` was given answers. */
	get: (id) => sources.get(id) ?? find(id),
	/** Sets who is asked for a picture that isn't here: `ask(id)` answers another one, or nothing. */
	findWith(ask) {
		find = ask;
	},
};
