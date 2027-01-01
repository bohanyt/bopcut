// The corners of a mask of a shape of one's own: `[x, y, inX, inY, outX, outY]` each, in shares of the picture from its
// middle, with the handles of its curves counted from the corner.
import { turned } from "./box.js";

/** No shape has more. */
export const MOST = 200;
const STEPS = 24;

/** The corners as the panel tells them, "x y inX inY outX outY;…", after the place, size and turn of the mask. `size` is how large the picture is. */
export function cornersOf(side, { x = 0, y = 0, scale = 1, turn = 0, size = [1, 1] }) {
	const way = (a, b) => {
		const [right, down] = turned([a * scale * size[0], b * scale * size[1]], turn);
		return [right / size[0], down / size[1]];
	};
	return side.split(";").map((one) => {
		const [a, b, inX, inY, outX, outY] = one.trim().split(/\s+/).map(Number);
		const [left, top] = way(a, b);
		return [x + left, y + top, ...way(inX, inY), ...way(outX, outY)];
	});
}

/** The same the other way, for a mask that lies in the middle, as large as it is and not turned. */
export const written = (corners) => corners.map((one) => one.map((cell) => Number(cell.toFixed(4))).join(" ")).join(";");

/** The four points of the curve from a corner to the next. */
function curveOf(corners, i) {
	const [a, b] = [corners[i], corners[(i + 1) % corners.length]];
	return [[a[0], a[1]], [a[0] + a[4], a[1] + a[5]], [b[0] + b[2], b[1] + b[3]], [b[0], b[1]]];
}

/** What a path in SVG says of them. `on` turns a place of the picture into one of the drawing; `isOpen` for one that is still drawn. */
export function pathOf(corners, on, isOpen = false) {
	const said = (point) => on(...point).map((cell) => cell.toFixed(1)).join(" ");
	const ways = corners.slice(isOpen ? 1 : 0).map((_, i) => {
		const [, ...rest] = curveOf(corners, i);
		return `C${rest.map(said).join(" ")}`;
	});
	return `M${said(corners[0])}${ways.join("")}${isOpen ? "" : "Z"}`;
}

const between = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The four points of both halves of a curve that is cut at `t`. */
function halvesAt([a, b, c, d], t) {
	const [ab, bc, cd] = [between(a, b, t), between(b, c, t), between(c, d, t)];
	const [abc, bcd] = [between(ab, bc, t), between(bc, cd, t)];
	const middle = between(abc, bcd, t);
	return [[a, ab, abc, middle], [middle, bcd, cd, d]];
}

/** One corner more where the outline comes nearest to a place: `{ corners, at }`, `at` is its number. */
export function withCorner(corners, [x, y], size = [1, 1]) {
	let best = { far: Infinity };
	for (let i = 0; i < corners.length; i++)
		for (let step = 1; step < STEPS; step++) {
			const [, [point]] = halvesAt(curveOf(corners, i), step / STEPS);
			const far = Math.hypot((point[0] - x) * size[0], (point[1] - y) * size[1]);
			if (far < best.far) best = { far, i, t: step / STEPS };
		}
	const next = (best.i + 1) % corners.length;
	const [first, second] = halvesAt(curveOf(corners, best.i), best.t);
	const middle = first[3];
	const from = (a, b) => [a[0] - b[0], a[1] - b[1]];
	const out = corners.map((one) => [...one]);
	// On a straight line it is a sharp one, so that it makes an edge when it is dragged.
	if (![...corners[best.i].slice(4), ...corners[next].slice(2, 4)].some(Boolean)) {
		out.splice(best.i + 1, 0, [...middle, 0, 0, 0, 0]);
		return { corners: out, at: best.i + 1 };
	}
	out[best.i].splice(4, 2, ...from(first[1], first[0]));
	out[next].splice(2, 2, ...from(second[2], second[3]));
	out.splice(best.i + 1, 0, [...middle, ...from(first[2], middle), ...from(second[1], middle)]);
	return { corners: out, at: best.i + 1 };
}
