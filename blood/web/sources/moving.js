// Paints the graphics that move by themselves: the hit effects, which play once over their clip, and the marks
// drawn by hand, which draw themselves on and then stay. How they look is worked out here from what
// docs/agent/models.md says of each; every number is of our own choosing. A moment always looks the same: what
// is random comes from the seed, never from the clock.
//
//   MOVING[kind] = { rest, step(s, seconds, duration), reach(s, w, h), paint(ink, s, w, h, seconds, duration) }
//
// `rest` are its settings and what they are when nobody set them; `step` is a number that changes when the
// picture does; `reach` is how far it goes past its box; `paint` draws it in a box of w by h.

import { wave } from "./wave.js";

const TAU = 2 * Math.PI;
/** What wobbles changes so many times a second, as drawings on paper do. */
const STEPS = 12;
/** The two sides of a hand-drawn arrow's head stand this far off its line. */
const HEAD = (30 * Math.PI) / 180;

const clamp = (x, low = 0, high = 1) => (x < low ? low : x > high ? high : x);
const number = (x, rest = 0) => (Number.isFinite(Number(x)) ? Number(x) : rest);
/** From 0 to 1 while x goes from a to b, soft at both ends. */
const soft = (a, b, x) => {
	const t = clamp((x - a) / (b - a));
	return t * t * (3 - 2 * t);
};
/** Quick at first, then slower. */
const out = (x, power = 3) => 1 - (1 - clamp(x)) ** power;
const shareOf = (seconds, duration) => (duration > 0 ? clamp((seconds ?? 0) / duration) : 0);

/** A number from 0 to 1 that belongs to three whole numbers. */
function chance(seed, i, k = 0) {
	let x = Math.imul(Math.round(seed) + 1, 73856093) ^ Math.imul(i + 1, 19349663) ^ Math.imul(k + 1, 83492791);
	x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
	x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
	return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
}
const between = (low, high, share) => low + (high - low) * share;

function polygon(ink, points) {
	ink.beginPath();
	points.forEach(([x, y], i) => (i ? ink.lineTo(x, y) : ink.moveTo(x, y)));
	ink.closePath();
	ink.fill();
}
function disc(ink, x, y, r) {
	if (!(r > 0)) return;
	ink.beginPath();
	ink.arc(x, y, r, 0, TAU);
	ink.fill();
}
/** Clouds in two tones: the shade of all of them, and on it the light parts, a little to the upper left. */
function clouds(ink, s, list) {
	ink.fillStyle = s.accent;
	for (const [x, y, r] of list) disc(ink, x, y, r);
	ink.fillStyle = s.color;
	for (const [x, y, r] of list) disc(ink, x - 0.11 * r, y - 0.15 * r, 0.8 * r);
}

function burst(ink, s, w, h, seconds, duration) {
	const share = shareOf(seconds, duration);
	const step = Math.floor(seconds * STEPS + 1e-6);
	const count = Math.round(clamp(number(s.count, 14), 4, 40));
	const seed = number(s.seed);
	const grow = between(0.4, 1, out(share / 0.3));
	ink.globalAlpha = (1 - soft(0.5, 1, share)) * (step % 2 ? 0.82 : 1);
	const turn = chance(seed, step, 9) * TAU;
	/** A star whose spikes are of other lengths each step. */
	const star = (size, inner, k) => {
		const points = [];
		for (let i = 0; i < count * 2; i++) {
			const a = turn + (i / (count * 2)) * TAU;
			const r = i % 2 ? inner * between(0.85, 1.1, chance(seed, i, step * 7 + 40)) : between(0.62, 1, chance(seed, i, step * 7 + 41)) * size;
			points.push([w / 2 + (Math.cos(a) * r * grow * w * k) / 2, h / 2 + (Math.sin(a) * r * grow * h * k) / 2]);
		}
		polygon(ink, points);
	};
	ink.fillStyle = s.accent;
	star(0.86, 0.42, 1);
	// Streaks that fly out between the spikes.
	const far = between(0.45, 0.9, out(share));
	for (let i = 0; i < count; i++) {
		const a = turn + ((i + chance(seed, i, step + 300)) / count) * TAU;
		const [from, to] = [far * between(0.7, 0.95, chance(seed, i, 301)), Math.min(1, far * 1.12)];
		const wide = between(0.006, 0.018, chance(seed, i, 302));
		const at = (r, side) => [w / 2 + ((Math.cos(a) * r - Math.sin(a) * side) * w) / 2, h / 2 + ((Math.sin(a) * r + Math.cos(a) * side) * h) / 2];
		polygon(ink, [at(from, -wide), at(to * 0.98, 0), at(from, wide)]);
	}
	ink.fillStyle = s.color;
	star(0.86, 0.42, 0.66);
}

function speed(ink, s, w, h, seconds) {
	const step = Math.floor((seconds ?? 0) * STEPS + 1e-6);
	const count = Math.round(clamp(number(s.count, 60), 8, 200));
	const seed = number(s.seed);
	ink.fillStyle = s.color;
	ink.beginPath();
	if (s.kind === "straight") {
		const a = (number(s.angle) * Math.PI) / 180;
		const [ax, ay] = [Math.cos(a), Math.sin(a)];
		// The box seen along the lines and across them.
		const along = Math.abs(ax) * w + Math.abs(ay) * h;
		const across = Math.abs(ay) * w + Math.abs(ax) * h;
		for (let i = 0; i < count; i++) {
			const side = ((i + chance(seed, i, step * 5)) / count - 0.5) * across;
			const middle = between(-0.6, 0.6, chance(seed, i, step * 5 + 1)) * along;
			const half = between(0.12, 0.45, chance(seed, i, step * 5 + 2)) * along;
			const thick = Math.max(0.6, (across / count) * between(0.06, 0.32, chance(seed, i, step * 5 + 3)));
			const at = (l, d) => [w / 2 + ax * l - ay * d, h / 2 + ay * l + ax * d];
			ink.moveTo(...at(middle - half, side));
			ink.lineTo(...at(middle, side - thick));
			ink.lineTo(...at(middle + half, side));
			ink.lineTo(...at(middle, side + thick));
			ink.closePath();
		}
	} else {
		const clear = clamp(number(s.opening, 45), 0, 90) / 100;
		for (let i = 0; i < count; i++) {
			const a = ((i + chance(seed, i, step * 5)) / count) * TAU;
			const wide = (TAU / count) * between(0.08, 0.42, chance(seed, i, step * 5 + 1));
			const tip = clear + (1 - clear) * 0.7 * chance(seed, i, step * 5 + 2) ** 1.5;
			// Past the corners of the box, so that no wedge ends inside it.
			const at = (angle, r) => [w / 2 + (Math.cos(angle) * r * w) / 2, h / 2 + (Math.sin(angle) * r * h) / 2];
			ink.moveTo(...at(a, tip));
			ink.lineTo(...at(a - wide, 1.6));
			ink.lineTo(...at(a + wide, 1.6));
			ink.closePath();
		}
	}
	ink.fill();
}

function sparkles(ink, s, w, h, seconds, duration) {
	const share = shareOf(seconds, duration);
	const count = Math.round(clamp(number(s.count, 8), 1, 40));
	const seed = number(s.seed);
	const short = Math.min(w, h);
	const largest = short * between(0.2, 0.1, clamp((count - 1) / 24));
	const star = (x, y, r) => {
		ink.beginPath();
		ink.moveTo(x, y - r);
		for (let i = 1; i <= 4; i++) {
			const a = -Math.PI / 2 + (i * TAU) / 4;
			const between = a - TAU / 8;
			ink.quadraticCurveTo(x + Math.cos(between) * r * 0.12, y + Math.sin(between) * r * 0.12, x + Math.cos(a) * r, y + Math.sin(a) * r);
		}
		ink.fill();
	};
	for (let i = 0; i < count; i++) {
		// One after another: each has its own while, the first begins at once, the last ends with the clip.
		const life = between(0.3, 0.5, chance(seed, i, 1));
		const from = count === 1 ? (1 - life) / 2 : (1 - life) * ((i + chance(seed, i, 2) * 0.6) / (count - 0.4));
		const u = (share - from) / life;
		if (u <= 0 || u >= 1) continue;
		const r = largest * between(0.45, 1, chance(seed, i, 3)) * Math.sin(Math.PI * out(u, 1.6));
		const [x, y] = [between(largest, w - largest, chance(seed, i, 4)), between(largest, h - largest, chance(seed, i, 5))];
		ink.fillStyle = s.accent;
		star(x, y, r);
		ink.fillStyle = s.color;
		star(x, y, r * 0.68);
	}
}

function slash(ink, s, w, h, seconds, duration) {
	const share = shareOf(seconds, duration);
	const [head, tail] = [out(share / 0.45), soft(0.25, 1, share)];
	if (head - tail < 1e-3) return;
	const r = 0.36 * Math.min(w, h);
	const span = (160 * Math.PI) / 180;
	ink.translate(w / 2, h / 2);
	ink.rotate((number(s.angle, -30) * Math.PI) / 180);
	ink.translate(0, r * 0.62);
	/** The crescent between the tail and the head: thickest nearer the head, sharp at both ends. */
	const crescent = (thick, inset) => {
		const [outer, inner] = [[], []];
		for (let i = 0; i <= 48; i++) {
			const u = i / 48;
			const a = -Math.PI / 2 - span / 2 + span * between(tail, head, u);
			const wide = Math.sin(Math.PI * u ** 1.5) * (head - tail) ** 0.5;
			const edge = r * (1 - inset * wide);
			outer.push([Math.cos(a) * edge, Math.sin(a) * edge]);
			inner.unshift([Math.cos(a) * (edge - r * thick * wide), Math.sin(a) * (edge - r * thick * wide)]);
		}
		polygon(ink, [...outer, ...inner]);
	};
	ink.fillStyle = s.accent;
	crescent(0.42, 0);
	ink.fillStyle = s.color;
	crescent(0.22, 0.05);
}

function puff(ink, s, w, h, seconds, duration) {
	const share = shareOf(seconds, duration);
	const step = Math.floor((seconds ?? 0) * STEPS + 1e-6);
	const count = Math.round(clamp(number(s.count, 9), 3, 30));
	const seed = number(s.seed);
	const short = Math.min(w, h);
	const list = [];
	for (let i = 0; i < count; i++) {
		const a = ((i + 0.8 * chance(seed, i, 1)) / count) * TAU;
		const far = between(0.35, 1, chance(seed, i, 2)) * out(share / 0.6);
		const gone = soft(between(0.2, 0.4, chance(seed, i, 3)), between(0.8, 1, chance(seed, i, 4)), share);
		const r = short * between(0.1, 0.17, chance(seed, i, 5)) * out(share / 0.12 + 0.35) * (1 - gone) * between(0.95, 1.05, chance(seed, i, step + 50));
		list.push([w / 2 + Math.cos(a) * far * w * 0.31, h * 0.56 + Math.sin(a) * far * h * 0.24 - share * h * 0.14, r]);
	}
	clouds(ink, s, list);
}

function ring(ink, s, w, h, seconds, duration) {
	const share = shareOf(seconds, duration);
	const step = Math.floor((seconds ?? 0) * STEPS + 1e-6);
	const count = Math.round(clamp(number(s.count, 18), 6, 48));
	const seed = number(s.seed);
	const base = Math.min(w * 0.085, h * 0.26);
	// Seen from the side: flat, as wide as the box leaves room for its clouds.
	const rx = (w / 2 - 1.15 * base) * between(0.12, 1, out(share, 2.6));
	const ry = Math.min(rx * 0.24, h / 2 - 1.25 * base);
	const list = [];
	for (let i = 0; i < count; i++) {
		const a = ((i + 0.5 * chance(seed, i, 1)) / count) * TAU;
		const far = between(0.86, 1, chance(seed, i, 2));
		const r = base * between(0.65, 1, chance(seed, i, 3)) * (1 - 0.75 * soft(0.15, 1, share)) * between(0.94, 1.06, chance(seed, i, step + 50));
		list.push([w / 2 + Math.cos(a) * rx * far, h / 2 + Math.sin(a) * ry * far, r]);
	}
	// The nearer ones lie over the farther ones.
	list.sort((a, b) => a[1] - b[1]);
	ink.globalAlpha = 1 - soft(0.55, 1, share);
	clouds(ink, s, list);
}

function splash(ink, s, w, h, seconds, duration) {
	const share = shareOf(seconds, duration);
	const count = Math.round(clamp(number(s.count, 14), 4, 40));
	const seed = number(s.seed);
	const short = Math.min(w, h);
	ink.translate(w / 2, h / 2);
	ink.rotate((number(s.angle) * Math.PI) / 180);
	const base = short * 0.24;
	// The crown: tongues of water that rise together, the ones at the sides leaning out.
	const up = Math.sin(Math.PI * clamp(share / 0.6)) ** 0.8;
	const tongues = Math.max(3, Math.round(count / 2));
	if (share < 0.6 && up > 0) {
		ink.fillStyle = s.color;
		for (let i = 0; i < tongues; i++) {
			const side = tongues === 1 ? 0 : (i / (tongues - 1)) * 2 - 1;
			const tall = short * between(0.2, 0.4, chance(seed, i, 1)) * up * (1 - 0.35 * Math.abs(side));
			const [x, wide] = [side * short * 0.16, short * 0.045];
			const [tx, ty] = [x + side * tall * 0.75, base - tall];
			ink.beginPath();
			ink.moveTo(x - wide, base);
			ink.quadraticCurveTo(x - wide * 0.4 + side * tall * 0.2, base - tall * 0.5, tx, ty);
			ink.quadraticCurveTo(x + wide * 0.4 + side * tall * 0.2, base - tall * 0.5, x + wide, base);
			ink.quadraticCurveTo(x, base + wide, x - wide, base);
			ink.fill();
		}
	}
	for (let i = 0; i < count; i++) {
		const side = ((i + chance(seed, i, 2)) / count) * 2 - 1;
		const life = between(0.7, 1, chance(seed, i, 3));
		const u = share / life;
		if (u <= 0 || u >= 1) continue;
		// Thrown up and falling back: a parabola whose top is at half its life.
		const top = short * between(0.36, 0.66, chance(seed, i, 4)) * (1 - 0.3 * Math.abs(side));
		const wide = side * short * 0.36;
		const [x, y] = [wide * u, base - top * 4 * u * (1 - u)];
		const [vx, vy] = [wide, -top * 4 * (1 - 2 * u)];
		const r = short * between(0.016, 0.034, chance(seed, i, 5)) * (1 - soft(0.8, 1, u));
		const long = r * between(1.6, 2.6, clamp(Math.hypot(vx, vy) / (short * 2.6)));
		ink.save();
		ink.translate(x, y);
		ink.rotate(Math.atan2(vy, vx));
		// A drop: round in front, a point behind.
		ink.fillStyle = s.color;
		ink.beginPath();
		ink.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
		ink.quadraticCurveTo(-long * 0.5, r * 0.7, -long, 0);
		ink.quadraticCurveTo(-long * 0.5, -r * 0.7, 0, -r);
		ink.fill();
		ink.fillStyle = s.accent;
		disc(ink, r * 0.2, -r * 0.3, r * 0.32);
		ink.restore();
	}
}

/** The size of a mark's box, for how far its hand strays. */
const sizeOf = (w, h) => Math.min(Math.hypot(w, h), 1200);
const strays = (s, w, h) => clamp(number(s.roughness, 1), 0, 3) * (1 + 0.0045 * sizeOf(w, h));
const passesOf = (s) => Math.round(clamp(number(s.passes, 2), 1, 3));
/** Past a corner or a start, as a share of the line: a careful hand (no roughness) stops where it should. */
const past = (s) => 0.03 * Math.min(1.5, clamp(number(s.roughness, 1), 0, 3));

/** A smooth number from -1 to 1 along a line. */
function sway(seed, k, x) {
	const i = Math.floor(x);
	const t = x - i;
	const [a, b] = [chance(seed, i + 7, k), chance(seed, i + 8, k)];
	return (a + (b - a) * t * t * (3 - 2 * t)) * 2 - 1;
}
/** A line through `points` as an unsteady hand draws it. `k` tells one line of a mark from another. */
function wobbled(points, s, w, h, k) {
	const by = strays(s, w, h);
	if (!(by > 0)) return points;
	const seed = number(s.seed);
	const period = Math.max(18, sizeOf(w, h) * 0.16);
	const drawn = [];
	let far = 0;
	const add = (x, y) => drawn.push([x + by * sway(seed, k * 2, far / period), y + by * sway(seed, k * 2 + 1, far / period)]);
	add(...points[0]);
	for (let i = 1; i < points.length; i++) {
		const [a, b] = [points[i - 1], points[i]];
		const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const parts = Math.max(1, Math.ceil(long / (period / 8)));
		const before = far;
		for (let j = 1; j <= parts; j++) {
			far = before + (long * j) / parts;
			add(a[0] + ((b[0] - a[0]) * j) / parts, a[1] + ((b[1] - a[1]) * j) / parts);
		}
	}
	return drawn;
}
/** A line from a to b that goes on past its end by a share of its length. */
const reaching = (a, b, more) => [a, [b[0] + (b[0] - a[0]) * more, b[1] + (b[1] - a[1]) * more]];

/** The lines of each mark, in the order they are drawn. */
const LINES = {
	"hand-circle": (s, w, h) => {
		// From the top left round and round, without lifting the pen; a hand that is not steady goes a bit further.
		const turns = passesOf(s) + 2 * past(s);
		const loose = strays(s, w, h);
		const points = [];
		const n = Math.ceil(turns * 72);
		for (let i = 0; i <= n; i++) {
			const u = (i / n) * turns;
			const a = -0.75 * Math.PI + u * TAU;
			const other = loose * sway(number(s.seed), 90, u * 0.8);
			points.push([w / 2 + Math.cos(a) * (w / 2 + other), h / 2 + Math.sin(a) * (h / 2 + other)]);
		}
		return [points];
	},
	"hand-underline": (s, w, h) => [[[0, h / 2], [w, h / 2]]],
	"hand-box": (s, w, h) => [reaching([0, 0], [w, 0], past(s)), reaching([w, 0], [w, h], past(s)), reaching([w, h], [0, h], past(s)), reaching([0, h], [0, 0], past(s))],
	"hand-arrow": (s, w, h) => {
		const bow = clamp(number(s.bend, 0.3), -1, 1) * h;
		const shaft = [];
		let long = 0;
		for (let i = 0; i <= 32; i++) {
			const t = i / 32;
			shaft.push([w * t, h / 2 - 2 * t * (1 - t) * bow]);
			if (i) long += Math.hypot(shaft[i][0] - shaft[i - 1][0], shaft[i][1] - shaft[i - 1][1]);
		}
		const way = Math.atan2(bow, w);
		const head = (clamp(number(s.headSize, 16), 4, 40) / 100) * long;
		const side = (sign) => [w - Math.cos(way + sign * HEAD) * head, h / 2 - Math.sin(way + sign * HEAD) * head];
		return [shaft, [side(1), [w, h / 2], side(-1)]];
	},
	"hand-brackets": (s, w, h) => {
		const arm = Math.min(w * 0.22, h * 0.22);
		const lines = [];
		if (s.sides !== "right") lines.push([[arm, 0], [0, 0], [0, h], [arm, h]]);
		if (s.sides !== "left") lines.push([[w - arm, 0], [w, 0], [w, h], [w - arm, h]]);
		return lines;
	},
};

/** How much of a mark is there: it draws itself on, and stops where `drawProgress` holds it. */
function drawnShare(s, seconds, duration) {
	const lasts = Math.min(clamp(number(s.drawTime, 0.8), 0, 10), duration > 0 ? duration : Infinity);
	const share = seconds === null || seconds === undefined || !(lasts > 0) ? 1 : clamp(seconds / lasts);
	return Math.min(share, clamp(number(s.drawProgress, 1)));
}

function mark(kind) {
	return (ink, s, w, h, seconds, duration) => {
		const wide = clamp(number(s.strokeWidth, 6), 0, 64);
		const share = drawnShare(s, seconds, duration);
		if (!(wide > 0) || !(share > 0)) return;
		const strokes = [];
		// A loop goes round by itself; every other line is traced once more, a little beside the first.
		const again = kind === "hand-circle" ? 1 : passesOf(s);
		LINES[kind](s, w, h).forEach((line, i) => {
			for (let pass = 0; pass < again; pass++) strokes.push(wobbled(line, s, w, h, i * 3 + pass));
		});
		let left = 0;
		for (const stroke of strokes) for (let i = 1; i < stroke.length; i++) left += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1]);
		left *= share;
		ink.beginPath();
		for (const stroke of strokes) {
			if (!(left > 0)) break;
			ink.moveTo(...stroke[0]);
			for (let i = 1; i < stroke.length && left > 0; i++) {
				const [a, b] = [stroke[i - 1], stroke[i]];
				const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
				const part = long > left ? left / long : 1;
				ink.lineTo(a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part);
				left -= long;
			}
		}
		// All in one: where a see-through line crosses itself it does not get darker.
		ink.strokeStyle = s.color;
		ink.lineWidth = wide;
		ink.lineCap = "round";
		ink.lineJoin = "round";
		ink.stroke();
	};
}

const HIT = { color: "#ffffff", accent: "#ffcc00", count: 14, seed: 1 };
const SMOKE = { color: "#f4f4f6", accent: "#9ea3b5", count: 9, seed: 1 };
const HAND = { color: "#ff3b30", strokeWidth: 6, roughness: 1, passes: 2, drawTime: 0.8, drawProgress: 1, seed: 1 };

const always = (s, seconds) => seconds ?? 0;
const stepped = (s, seconds) => Math.floor((seconds ?? 0) * STEPS + 1e-6);
const hit = (rest, paint, step = always) => ({ rest, paint, step, reach: () => 0 });
const hand = (kind, rest = {}) => ({
	rest: { ...HAND, ...rest },
	paint: mark(kind),
	step: drawnShare,
	reach: (s, w, h) => {
		const bow = kind === "hand-arrow" ? (clamp(number(s.headSize, 16), 4, 40) / 100) * 1.2 * Math.hypot(w, h) : 0;
		return Math.ceil(clamp(number(s.strokeWidth, 6), 0, 64) / 2 + 2 * strays(s, w, h) + (kind === "hand-box" ? past(s) * Math.max(w, h) : 0) + bow) + 2;
	},
});

export const MOVING = {
	"hit-burst": hit(HIT, burst),
	"speed-lines": hit({ color: "#ffffff", count: 60, kind: "focus", angle: 0, opening: 45, seed: 1 }, speed, stepped),
	sparkles: hit({ ...HIT, count: 8 }, sparkles),
	slash: hit({ color: "#ffffff", accent: "#ffcc00", angle: -30 }, slash),
	"smoke-puff": hit(SMOKE, puff),
	"smoke-ring": hit({ ...SMOKE, count: 18 }, ring),
	splash: hit({ color: "#4fc3f7", accent: "#ffffff", count: 14, angle: 0, seed: 1 }, splash),
	"hand-circle": hand("hand-circle"),
	"hand-underline": hand("hand-underline"),
	"hand-box": hand("hand-box"),
	"hand-arrow": hand("hand-arrow", { bend: 0.3, headSize: 16 }),
	"hand-brackets": hand("hand-brackets", { sides: "both" }),
	wave,
};
