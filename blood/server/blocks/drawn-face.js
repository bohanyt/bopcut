// The face stickers that are always there, drawn here: eyes, pupils, brows, mouths and more, for a character of any kind
// (stickers.js lays them on its head). The server has no canvas, so this paints them itself: each shape is a line of
// points, and how far a pixel is from it says whether the pixel is in it, on its edge or outside.

import { encodePng } from "./png.js";

const INK = [42, 27, 45];
const WHITE = [255, 250, 240];
const INSIDE = [91, 31, 51];
const TONGUE = [240, 122, 114];
const IRIS = [90, 52, 36];
const WATER = [124, 200, 245];
const RED = [210, 65, 63];

/** How wide a picture is, in pixels. */
const WIDE = 256;
/** Pieces a curve is made of. */
const PIECES = 14;

/**
 * The points of a line: the first is where it starts, `[x, y]` goes straight on, and `[bx, by, x, y]` bends toward b on
 * its way. In hundredths of the distance between the eyes, from the middle of the picture, y down.
 */
function line(...steps) {
	const out = [];
	for (const step of steps) {
		if (step.length === 2) out.push(step);
		else {
			const [ax, ay] = out.at(-1);
			const [bx, by, cx, cy] = step;
			for (let i = 1; i <= PIECES; i++) {
				const t = i / PIECES;
				const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
				out.push([a * ax + b * bx + c * cx, a * ay + b * by + c * cy]);
			}
		}
	}
	return out;
}
const oval = (x, y, wide, high) => Array.from({ length: 48 }, (_, i) => (i / 24) * Math.PI).map((angle) => [x + wide * Math.cos(angle), y + high * Math.sin(angle)]);
const ring = (points) => [...points, points[0]];

const filled = (points, color) => ({ points, fill: color });
const drawn = (points, wide, color = INK) => ({ points, line: color, wide });
/** A shape with a line around it. */
const outlined = (points, fill, wide = 5, color = INK) => [filled(points, fill), drawn(ring(points), wide, color)];

const BALL = oval(0, 0, 27, 29);
/** An eye under a lid that goes from `outer` to `inner`, as high as these are: the right eye, its outer corner to the left. */
function lidded(outer, inner) {
	const slope = (inner - outer) / 120;
	const at = (x) => (outer + inner) / 2 + slope * x;
	// What the lid covers of the ball goes up to it.
	const ball = BALL.map(([x, y]) => [x, Math.max(y, Math.min(at(x), 28))]);
	return [...outlined(ball, WHITE), drawn(line([-31, at(-31)], [31, at(31)]), 10)];
}
/** An open mouth: dark inside, with teeth above and a tongue below. */
const gape = (edge, teeth, tongue) => [filled(edge, INSIDE), ...(teeth ? [filled(teeth, WHITE)] : []), ...(tongue ? [filled(tongue, TONGUE)] : []), drawn(ring(edge), 5)];
const lip = (...steps) => [drawn(line(...steps), 6, INSIDE)];

const eye = (look, paints, pupil) => ({ slot: "eye", look, size: [0.84, 0.96], paints, ...(pupil !== undefined && { pupil }) });
const mouth = (look, paints) => ({ slot: "mouth", look, size: [0.9, 0.6], paints });
const extra = (look, size, shift, paints) => ({ slot: "extra", look, size, shift, paints });
const drop = (x, y, grows) => line([x, y - 17 * grows], [x + 14 * grows, y + 3 * grows, x + 9 * grows, y + 11 * grows], [x, y + 20 * grows, x - 9 * grows, y + 11 * grows], [x - 14 * grows, y + 3 * grows, x, y - 17 * grows]);

/** Everything there is. `size`, `shift` and `pupil` are as in a pack of somebody's own (stickers.js). */
const DRAWINGS = [
	eye("open", [...outlined(BALL, WHITE), drawn(line([-29, -9], [-21, -31, 2, -31], [23, -30, 28, -11]), 8)]),
	eye("wide", outlined(oval(0, 0, 31, 35), WHITE), [0, 0, 0.72]),
	eye("angry", lidded(-28, 4), [0, -0.08, 0.84]),
	eye("sad", lidded(4, -28), [0, -0.08, 0.84]),
	eye("sleepy", lidded(-3, -3), [0, -0.12, 0.8]),
	eye("closed", [drawn(line([-30, -2], [0, 20, 30, -2]), 9)], false),
	eye("happy", [drawn(line([-30, 10], [0, -28, 30, 10]), 9)], false),
	eye("squeezed", [drawn(line([-23, -18], [21, 0], [-23, 18]), 9)], false),
	{ slot: "pupil", look: "open", size: [0.34, 0.4], paints: [filled(oval(0, 0, 15, 18), IRIS), filled(oval(0, 0, 11, 14), INK), filled(oval(-5, -8, 5, 6), WHITE), filled(oval(6, 9, 3, 3), WHITE)] },
	{ slot: "brow", look: "neutral", size: [0.72, 0.28], shift: [0, 0.1], paints: [filled(line([-28, 5], [-5, -10, 27, -2], [30, 2, 24, 6], [-3, 0, -28, 5]), INK)] },
	mouth("smile", lip([-24, -5], [0, 17, 24, -5])),
	mouth("flat", lip([-18, 0], [18, 0])),
	mouth("sad", lip([-22, 8], [0, -13, 22, 8])),
	mouth("worried", lip([-26, 3], [-17, -9, -8, 2], [1, 12, 9, 1], [17, -9, 26, 3])),
	mouth("smug", lip([-20, 4], [5, 10, 24, -8])),
	mouth("talk", gape(line([-17, -9], [0, -14, 17, -9], [15, 15, 0, 16], [-15, 15, -17, -9]), line([-13, -9], [0, -13, 13, -9], [11, -4], [-11, -4]), line([-10, 9], [0, 3, 10, 9], [6, 14, 0, 14], [-6, 14, -10, 9]))),
	mouth("open", gape(line([-21, -17], [0, -26, 21, -17], [24, 22, 0, 25], [-24, 22, -21, -17]), line([-16, -17], [0, -24, 16, -17], [15, -10], [-15, -10]), line([-15, 14], [0, 3, 15, 14], [9, 22, 0, 22], [-9, 22, -15, 14]))),
	mouth("o", gape(oval(0, 0, 10, 13))),
	mouth("grin", [...outlined(line([-31, -11], [0, -3, 31, -11], [24, 16, 0, 17], [-24, 16, -31, -11]), WHITE), drawn(line([-27, 3], [0, 9, 27, 3]), 2)]),
	mouth("laugh", gape(line([-31, -15], [0, -8, 31, -15], [27, 24, 0, 25], [-27, 24, -31, -15]), line([-27, -13], [0, -7, 27, -13], [25, -5], [0, 0, -25, -5]), line([-17, 15], [0, 4, 17, 15], [10, 22, 0, 22], [-10, 22, -17, 15]))),
	mouth("angry", outlined(line([-26, 10], [0, -22, 26, 10], [0, 2, -26, 10]), WHITE, 6)),
	mouth("shout", gape(line([-24, -20], [0, -27, 24, -20], [31, 18], [0, 29, -31, 18]), line([-20, -19], [0, -25, 20, -19], [21, -10], [-21, -10]), line([-19, 16], [0, 2, 19, 16], [0, 23, -19, 16]))),
	extra("blush", [2.2, 0.5], [0, -0.42], [-78, 78].flatMap((x) => [-12, 0, 12].map((by) => drawn(line([x + by - 3, 7], [x + by + 3, -7]), 5, RED)))),
	extra("tears", [1.7, 0.9], [0, -0.6], [-52, 52].flatMap((x) => outlined(line([x - 7, -38], [x - 10, 10, x - 9, 28], [x, 40, x + 9, 28], [x + 10, 10, x + 7, -38]), WATER, 3, WHITE))),
	extra("sweat", [0.3, 0.42], [0.95, 0.42], outlined(drop(0, 0, 1), WATER, 3, WHITE)),
];

/** How far a place is from a line of points, less than 0 within it when it closes. `flat`: its points one after another. */
function from(flat, x, y, closes) {
	let near = Infinity;
	let isIn = false;
	for (let i = 0; i + 3 < flat.length; i += 2) {
		const ax = flat[i];
		const ay = flat[i + 1];
		const dx = flat[i + 2] - ax;
		const dy = flat[i + 3] - ay;
		const px = x - ax;
		const py = y - ay;
		if (closes && py < 0 !== py < dy && px < (py * dx) / dy) isIn = !isIn;
		const long = dx * dx + dy * dy;
		const along = long ? (px * dx + py * dy) / long : 0;
		const t = along < 0 ? 0 : along > 1 ? 1 : along;
		const ex = px - t * dx;
		const ey = py - t * dy;
		const far = ex * ex + ey * ey;
		if (far < near) near = far;
	}
	return isIn ? -Math.sqrt(near) : Math.sqrt(near);
}

/** One drawing as a PNG, see-through around it. */
function painted({ size: [wide, high], paints }) {
	const [width, height] = [WIDE, Math.round((WIDE * high) / wide)];
	const scale = WIDE / (wide * 100);
	const rgba = new Uint8Array(width * height * 4);
	for (const { points, fill, line: color = fill, wide: pen = 0 } of paints) {
		const reach = pen / 2 + 1 / scale;
		const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
		const range = (all, middle, most) => [Math.max(0, Math.floor((Math.min(...all) - reach) * scale + middle)), Math.min(most - 1, Math.ceil((Math.max(...all) + reach) * scale + middle))];
		const [x0, x1] = range(xs, width / 2, width);
		const [y0, y1] = range(ys, height / 2, height);
		// A line that is filled closes by itself.
		const edge = Float64Array.from((fill ? ring(points) : points).flat());
		for (let y = y0; y <= y1; y++)
			for (let x = x0; x <= x1; x++) {
				const over = pen / 2 - from(edge, (x + 0.5 - width / 2) / scale, (y + 0.5 - height / 2) / scale, !!fill);
				const share = Math.min(1, Math.max(0, over * scale + 0.5));
				if (!share) continue;
				const at = (y * width + x) * 4;
				const under = rgba[at + 3] / 255;
				const all = share + under * (1 - share);
				for (let i = 0; i < 3; i++) rgba[at + i] = Math.round((color[i] * share + rgba[at + i] * under * (1 - share)) / all);
				rgba[at + 3] = Math.round(all * 255);
			}
	}
	// What is see-through keeps the color beside it: otherwise an edge drawn smaller gets a dark rim.
	bleed(rgba, width, height);
	return encodePng({ width, height, rgba });
}

function bleed(rgba, width, height) {
	let edge = [];
	const known = new Uint8Array(width * height);
	for (let i = 0; i < known.length; i++)
		if (rgba[i * 4 + 3]) {
			known[i] = 1;
			edge.push(i);
		}
	while (edge.length) {
		const next = [];
		for (const i of edge) {
			const x = i % width;
			for (const [to, isThere] of [[i - 1, x > 0], [i + 1, x < width - 1], [i - width, i >= width], [i + width, i < known.length - width]]) {
				if (!isThere || known[to]) continue;
				known[to] = 1;
				rgba.copyWithin(to * 4, i * 4, i * 4 + 3);
				next.push(to);
			}
		}
		edge = next;
	}
}

let all;
/** The pack "basic": drawn once, when it is first asked for. */
export const drawnFace = () => (all ??= { stickers: DRAWINGS.map(({ paints, ...sticker }) => ({ ...sticker, png: painted({ ...sticker, paints }) })) });
