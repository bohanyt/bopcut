// Where the picture of a clip stands in the film at the playhead, for what is drawn over the preview (over.js).
// Places in the picture of the clip are shares, from its top left.
import { openFilm, report } from "./bridge.js";
import { Reader, Room } from "./frame/read.js";
import { media } from "./media.js";

let film = null;
let room = null;
let reader = null;
let seen = "";
let places = new Map();

/**
 * `{ at(x, y), of(left, top), name, time }`, or null when the clip is not in the picture: `at` answers where a place of
 * the clip's picture is, as shares of the preview, and `of` the other way round. `name` is its file, `time` in ticks.
 */
export function placeOf(clip) {
	const { opened, revision, path, playhead } = report() ?? {};
	const now = [opened, revision, path, playhead, media.changes].join("/");
	if (now !== seen) {
		seen = now;
		places = new Map();
		look(playhead);
	}
	return places.get(clip) ?? null;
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
	for (const { layer, from, to } of frame.items)
		for (const one of [layer, from, to]) if (one) places.set(one.clip, placed(one, frame));
}

function placed({ name, time, width, height, look }, frame) {
	const file = media.get(name);
	const wide = (width ?? file?.width ?? frame.width) * look.scaleX;
	const high = (height ?? file?.height ?? frame.height) * look.scaleY;
	const [cos, sin] = [Math.cos((look.turn * Math.PI) / 180), Math.sin((look.turn * Math.PI) / 180)];
	const [middleX, middleY] = [frame.width / 2 + look.x, frame.height / 2 + look.y];
	const [frameWide, frameHigh] = [frame.width, frame.height];
	return {
		name,
		time,
		at(x, y) {
			const [right, down] = [(x - 0.5) * wide, (y - 0.5) * high];
			return [(middleX + right * cos - down * sin) / frameWide, (middleY + right * sin + down * cos) / frameHigh];
		},
		of(left, top) {
			const [right, down] = [left * frameWide - middleX, top * frameHigh - middleY];
			return [(right * cos + down * sin) / wide + 0.5, (down * cos - right * sin) / high + 0.5];
		},
	};
}
