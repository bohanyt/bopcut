// The pictures the interface can show with `v.image`, by their number.
const sources = new Map();

export const pictures = {
	/** Goes up with every new picture, so that a frame that waited for one is drawn again. */
	changes: 0,
	/** Gives picture `id` its pixels: a small canvas or bitmap, at most 128 by 72. */
	set(id, source) {
		sources.set(id, source);
		pictures.changes++;
	},
	get: (id) => sources.get(id),
};
