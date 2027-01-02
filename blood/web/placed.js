// Where the picture of a clip stands in the film at the playhead, for what is drawn over the preview (over.js).
// Places in the picture of the clip are shares, from its top left.
import { openFilm, report } from "./bridge.js";
import { Reader, Room } from "./frame/read.js";
import { zoomNow } from "./gpu/effects.js";
import { media } from "./media.js";

/** How far a line along the bottom has run, for one that is none (picture/defaults.blood). */
const NOT_RUNNING = -1_000_000;

let film = null;
let room = null;
let reader = null;
let seen = "";
let places = new Map();

/**
 * `{ at(x, y), of(left, top), name, time, size, texts }`, or null when the clip is not in the picture: `at` answers where a place of
 * the clip's picture is, as shares of the preview, and `of` the other way round. `from(left, top)` is `of` for what is seen there,
 * with the zooms that the picture went through; what lies on the box of the clip, as a crop, goes through none. `name` is its file, `time` in ticks, `size` in pixels of the film.
 */
export function placeOf(clip) {
	fresh();
	return places.get(clip) ?? null;
}

/** What the clip shows, as the reader of frames says it: "video", "text" and so on. */
export function kindOf(clip) {
	fresh();
	return places.get(clip)?.kind ?? null;
}

/** Whether it stands in 3D by itself: a model, or a text with a depth. */
export function isDeep(clip) {
	fresh();
	return !!places.get(clip)?.isDeep;
}

/** Whether it lies in the frame as a flat text that stays there: no letters in 3D, and no line that runs along the bottom. */
export function isStill(clip) {
	fresh();
	return !!places.get(clip)?.isStill;
}

/** The clips whose picture is at a place of the film, in its pixels from the middle; the highest first. */
export function clipsAt([x, y], textSizes) {
	fresh();
	const all = [...places].reverse();
	const texts = textSizes(all.filter(([, one]) => one.kind === "text").map(([id]) => id));
	return all.filter(([id, one]) => one.kind !== "other" && one.has(x, y, texts[id])).map(([id]) => id);
}

/** What is known of their places is asked anew: the picture is another one without a change of the project. */
export const forgetPlaces = () => void (seen = "");

function fresh() {
	const { opened, revision, path, seen: playhead } = report() ?? {};
	const now = [opened, revision, path, playhead, media.changes].join("/");
	if (now !== seen) {
		seen = now;
		places = new Map();
		look(playhead);
	}
}

function look(playhead) {
	const open = openFilm();
	if (!open) return;
	if (open !== film) {
		// The memory of a window that is gone went with it.
		film = open;
		room = new Room(film.wasm);
		reader = new Reader();
	}
	// The preview has a room of its own, and asks anew after this one.
	film.again();
	const filled = room.fill((at, cells) => film.frame(playhead, at, cells));
	film.again();
	if (filled === null) return;
	const frame = reader.read(film.wasm.memory.buffer, room.at);
	for (const { layer, from, to, effect } of frame.items) {
		for (const one of [layer, from, to]) if (one) places.set(one.clip, placed(one, frame));
		// A layer that zooms takes along all that is under it.
		if (effect?.kind === "zoom") for (const one of places.values()) one.closer.push(closerOf(effect));
	}
}

/** The point of the preview that a zoom goes to, in shares, and how many times larger it makes things now. */
function closerOf({ settings, seconds }) {
	const times = zoomNow({ amount: settings.get("amount", 100), ease: settings.get("ease", 0) }, seconds);
	return { x: settings.get("centerX", 50) / 100, y: settings.get("centerY", 50) / 100, times };
}

function placed({ name, time, width, height, look, source, settings, frame: within }, frame) {
	const file = media.get(name);
	const wide = (width ?? file?.width ?? frame.width) * look.scaleX;
	const high = (height ?? file?.height ?? frame.height) * look.scaleY;
	const [cos, sin] = [Math.cos((look.turn * Math.PI) / 180), Math.sin((look.turn * Math.PI) / 180)];
	const [middleX, middleY] = [frame.width / 2 + look.x, frame.height / 2 + look.y];
	const [frameWide, frameHigh] = [frame.width, frame.height];
	const [scaleX, scaleY] = [Math.abs(look.scaleX), Math.abs(look.scaleY)];
	const [lookX, lookY] = [look.x, look.y];
	/** The texts in a compound clip, and where in its picture each has its place. */
	const texts = (within?.items ?? []).flatMap(({ layer: one }) => (one?.source === "text" ? [{ says: String(one.settings.get("content", "")), at: [0.5 + one.look.x / within.width, 0.5 + one.look.y / within.height] }] : []));
	// In a scene with depth the frame of a zoom is around the clip.
	const closer = frame.isSpace ? [] : look.effects.filter((effect) => effect.kind === "zoom").map(closerOf);
	return {
		name,
		time,
		closer,
		texts,
		kind: source,
		isDeep: file?.what === "model" || (source === "text" && settings.get("text3d.enabled", false) === true),
		isStill: source === "text" && settings.get("text3d.enabled", false) !== true && !(settings.get("ticker.at", -Infinity) > NOT_RUNNING),
		size: [Math.abs(wide), Math.abs(high)],
		has(x, y, size) {
			const [dx, dy] = [x - lookX, y - lookY];
			const [right, down] = [dx * cos + dy * sin, dy * cos - dx * sin];
			// The place of a text can be at one of its sides.
			const [w, h, x0, y0] = size ? [size[0] * scaleX, size[1] * scaleY, size[2] * look.scaleX, size[3] * look.scaleY] : [Math.abs(wide), Math.abs(high), 0, 0];
			return Math.abs(right - x0) <= w / 2 && Math.abs(down - y0) <= h / 2;
		},
		at(x, y) {
			const [right, down] = [(x - 0.5) * wide, (y - 0.5) * high];
			return [(middleX + right * cos - down * sin) / frameWide, (middleY + right * sin + down * cos) / frameHigh];
		},
		of(left, top) {
			const [right, down] = [left * frameWide - middleX, top * frameHigh - middleY];
			return [(right * cos + down * sin) / wide + 0.5, (down * cos - right * sin) / high + 0.5];
		},
		from(left, top) {
			for (const { x, y, times } of [...closer].reverse()) [left, top] = [x + (left - x) / times, y + (top - y) / times];
			return this.of(left, top);
		},
	};
}
