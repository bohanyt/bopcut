// Boxes in the picture: of a clip, for the handles (handles.js), and in the picture of a clip (over.js).

/** The handle for turning stands this far above the box. When it would be out of the preview by no more than twice that, it stays inside. */
export const ABOVE = 24;
const INSIDE = [10, 16];
const CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

/** A step from the middle, turned by degrees. */
export const turned = ([x, y], degrees) => {
	const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
	return [x * cos - y * sin, x * sin + y * cos];
};

/** The parts of the place an answer has: `{ clip, x, y, width, height, turn }` of what shows, in pixels of the frame from its middle. */
export function boxesOf(answer, frame) {
	const list = answer ? (JSON.parse(answer).got?.placed ?? []) : [];
	return list.flatMap(({ clip, turn, width, height, box }) => {
		if (!box) return [];
		const [left, top, right, bottom] = box.map((share, i) => (share - 0.5) * frame[i % 2]);
		const [wide, high] = [right - left, bottom - top];
		// `box` is around the turned picture without what was cut off, `width` and `height` are of the whole one.
		const [cos, sin] = turned([1, 0], turn).map(Math.abs);
		const isWhole = Math.abs(width * cos + height * sin - wide) < 1 && Math.abs(width * sin + height * cos - high) < 1;
		const across = cos * cos - sin * sin;
		const cut = !isWhole && Math.abs(across) > 0.05;
		return [{
			clip,
			turn,
			x: (left + right) / 2,
			y: (top + bottom) / 2,
			width: cut ? (wide * cos - high * sin) / across : width,
			height: cut ? (high * cos - wide * sin) / across : height,
		}];
	});
}

/** The handle for turning stays within reach when it is a little out of the preview. */
export function held([x, y], [width, height], touch) {
	const out = Math.max(-x, x - width, -y, y - height);
	if (out <= 0 || out > 2 * ABOVE) return [x, y];
	const room = INSIDE[touch ? 1 : 0];
	return [Math.min(width - room, Math.max(room, x)), Math.min(height - room, Math.max(room, y))];
}

/** Whether a place of the frame is in a box. */
export function isIn([x, y], box) {
	const [dx, dy] = turned([x - box.x, y - box.y], -box.turn);
	return Math.abs(dx) <= box.width / 2 && Math.abs(dy) <= box.height / 2;
}

/** The pointer over a handle that goes this way. */
export const cursorOf = (right, down, turn) => CURSORS[((Math.round(((Math.atan2(down, right) * 180) / Math.PI + turn) / 45) % 4) + 4) % 4];

const cut = (value, low, high) => Math.min(high, Math.max(low, value));
/** No box in a picture is smaller, as a share of it. */
export const LEAST = 0.01;
/** One that may lie outside goes no further than this many times the picture. */
const FAR = 4;

/**
 * A box in a picture after its sides `[right, down]` (-1, 0 or 1) were pulled by a way, or all of it without sides. The
 * box is `[left, top, width, height]` in shares of the picture, and `size` is how large that is. `turn` is around the
 * middle of the box: the side across stays where it is seen. Only a `loose` box may lie outside of the picture.
 */
export function pulled(box, sides, [dx, dy], { size = [1, 1], turn = 0, loose = false } = {}) {
	const [x, y, w, h] = box;
	const [low, high] = loose ? [-FAR, 1 + FAR] : [0, 1];
	if (!sides) return [cut(x + dx, low, high - w), cut(y + dy, low, high - h), w, h];
	const [right, down] = sides;
	const [wayX, wayY] = turned([dx * size[0], dy * size[1]], -turn).map((way, i) => way / size[i]);
	let [from, to, top, foot] = [x, x + w, y, y + h];
	if (right < 0) from = cut(from + wayX, low, to - LEAST);
	if (right > 0) to = cut(to + wayX, from + LEAST, high);
	if (down < 0) top = cut(top + wayY, low, foot - LEAST);
	if (down > 0) foot = cut(foot + wayY, top + LEAST, high);
	const [wide, tall] = [to - from, foot - top];
	if (!turn) return [from, top, wide, tall];
	const [stepX, stepY] = turned([((from + to) / 2 - x - w / 2) * size[0], ((top + foot) / 2 - y - h / 2) * size[1]], turn);
	return [x + w / 2 + stepX / size[0] - wide / 2, y + h / 2 + stepY / size[1] - tall / 2, wide, tall];
}

/** A place of a box, from -1 to 1 across and down it, as shares of the picture. */
export function inBox([x, y, w, h], [right, down], { size = [1, 1], turn = 0 } = {}) {
	const [dx, dy] = turned([(right * w * size[0]) / 2, (down * h * size[1]) / 2], turn);
	return [x + w / 2 + dx / size[0], y + h / 2 + dy / size[1]];
}
