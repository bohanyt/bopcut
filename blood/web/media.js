// The files of the open project: where each one is, and how the interface knows it (`Media` in
// editor/media.blood).
import { wakeSoon } from "./bridge.js";
import { filmOf, nearestOf } from "./film.js";
import { PICTURE } from "./open-file.js";

/**
 * Where the film finds a file (sources/README.md). A sound of the library has its address for a name. While the list
 * of the server's files is on its way, the answer waits for it.
 */
export function addressOf(kind, name) {
	if (kind === "light") return files.get(name)?.light ? lightOf(files.get(name).url) : null;
	if (kind !== "media") return kind === "sound" ? name : null;
	const now = () => files.get(name)?.url ?? null;
	if (lent.has(name)) return lent.get(name);
	return now() ?? media.coming?.then(now) ?? null;
}

/** The address of the small copy of a file that is at `url`. */
export const lightOf = (url) => `${url}${url.includes("?") ? "&" : "?"}light=1`;

/** The small picture of a video that is nearest to a second of it, of those the timeline has shown (sources/README.md, "A video that is late"). */
export function nearestTo(name, seconds) {
	const file = files.get(name);
	return file?.what === "video" ? nearestOf(file.film, seconds) : null;
}

/** Ticks of the timeline in a second. */
export const SECOND = 120_000;
/** A film strip has one small picture for every second of its file. */
const PICTURES = 1;
/** Pictures that can move by themselves: they are asked for the moment they are shown at. A PNG hardly ever does, and stands still. */
const MOVES = /\.(gif|webp|lottie)$/i;
/** And a 3D model this long. */
const MODEL = 5;

const files = new Map();
/** Addresses of pictures a film needs that are no files of the project (tried.js). */
export const lent = new Map();

let changes = 0;
/** The shorter side of most recordings, in pixels. */
const FULL = 1080;
/**
 * The frame of a film that begins with this file. A small copy stands for the large one that comes after it. What moves by
 * itself is laid over a film, as a drawing is: it gives none.
 */
function framed({ what, name, width, height, light }) {
	if (!(width > 0 && height > 0) || (what === "image" && (MOVES.test(name) || /\.svg$/i.test(name)))) return {};
	const by = light ? Math.max(1, FULL / Math.min(width, height)) : 1;
	return { width: Math.round(width * by), height: Math.round(height * by) };
}

export const media = {
	/** Goes up with every new file, and whoever shows the files is asked to look: a page at rest draws no frames. */
	get changes() {
		return changes;
	},
	set changes(count) {
		changes = count;
		wakeSoon();
	},
	/** Goes up when the files of another project come. */
	emptied: 0,
	/** Files of the project that are not where they were, as `{ id, name }`. */
	gone: [],
	/** The fonts of the packs and the fetched ones, for every project: `{ id, family, weight, italic, stamp, url }`. They are no files of it. */
	shelf: [],
	/** A promise while the list of the files is on its way. */
	coming: null,
	/** `{ info, what, url?, paint?, film, width?, height?, silent? }` of a file. */
	get: (id) => files.get(id),
	all: () => [...files.values()],
	/**
	 * Adds a file, and answers its `info` for the interface. `what` is "video", "image", "sound", "lut" (a table of colors), "model" (3D) or "font".
	 * It is at `url`, or is made up: then `paint(ink, width, height, seconds)` draws it. The `width` and
	 * `height` of its picture are as it is seen, and `silent` is a video without sound. `credit`: who made it, for the description.
	 * `words`: how many words the server knows of what is said in it, `unheard`: whether nobody listened to some of it yet. `light`: whether it has a small copy. `font`: what the file
	 * of a font says of itself, `{ family, weight, italic }`. `role`: what a file is for that is no material of the person, as "mask".
	 * `original`: whether the server knows the file of the person that it was made of, as the browser can't play that one.
	 * `sounds`: how many audio tracks it has, where the server counted them.
	 */
	add({ id, name, what, seconds, url, paint, width, height, fps, silent, credit, words, unheard, light, original, font, role, sounds }) {
		const length = what === "image" ? seconds || PICTURE : what === "model" ? MODEL : Math.max(seconds || 0, 0.001);
		const count = what === "image" || what === "model" ? 1 : what === "video" ? Math.max(1, Math.round(length * PICTURES)) : 0;
		const file = { what, url, paint, seconds: length, width, height, silent, credit, words, unheard, light, original, font, role, sounds };
		file.film = filmOf(file, count);
		file.info = {
			id,
			name,
			len: Math.round(length * SECOND),
			first: file.film.first,
			count,
			sound: !!url && !silent && (what === "video" || what === "sound"),
			wide: width > height,
			...framed({ what, name, width, height, light }),
			...(fps > 0 && { fps }),
		};
		// Another file may take the place of one that is here.
		files.get(id)?.film.close();
		files.set(id, file);
		media.changes++;
		return file.info;
	},
	/** How many pictures a second it has, where nobody knew when it came. */
	rated(id, fps) {
		const file = files.get(id);
		if (file) file.info = { ...file.info, fps };
	},
	rename(id, name) {
		const file = files.get(id);
		file.info = { ...file.info, name };
		media.changes++;
		return file.info;
	},
	/** Somebody listened to it, its words went, or its small copy came or went. */
	learn(id, { words, unheard }, light) {
		const file = files.get(id);
		if (file.words === words && file.unheard === unheard && file.light === light) return;
		Object.assign(file, { words, unheard, light });
		media.changes++;
	},
	/** A file that is no longer in the project. */
	remove(id) {
		files.get(id)?.film.close();
		files.delete(id);
		media.changes++;
	},
	/** The files stand as in `ids`: one that came back where it was before. Those that are not in it are the last. */
	inOrder(ids) {
		const were = [...files.keys()];
		const order = [...new Set([...ids.filter((id) => files.has(id)), ...were])];
		if (order.every((id, i) => id === were[i])) return;
		for (const id of order) {
			const file = files.get(id);
			files.delete(id);
			files.set(id, file);
		}
		media.changes++;
	},
	/** What the film has to know of every file (`openFilm` in bridge.js). */
	facts: () => [...files].map(([id, { what, width, height, silent, info }]) => ({ id, width, height, silent, moves: what === "image" && MOVES.test(info.name), model: what === "model" })),
	/** Forgets all files, before another project opens. */
	clear() {
		for (const { url, film } of files.values()) {
			film.close();
			// Not at once: what is being read of it at this moment would fail, with an error in the page.
			if (url?.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 1000);
		}
		files.clear();
		media.emptied++;
		media.gone = [];
		media.changes++;
	},
};
