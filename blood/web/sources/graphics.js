// Paints the graphics of a frame: rectangle, ellipse, polygon, star, line, arrow, path and icon here, and those
// that move by themselves with moving.js. Each is painted on a 2D canvas when its settings change, at the size it has on the screen, and
// kept until then, as texts are. README.md says what each setting does and what is taken for granted.

import { gradientFor } from "../gpu/gradient.js";
import { Early } from "./early.js";
import { MOVING } from "./moving.js";
import { canvasFor, penOf, Signature } from "./text.js";

const MOST = 4096;
const LADDER = Math.SQRT2;
/** A graphic the frame gives no size is this many pixels wide and high. */
const USUAL = 200;
/** A size is painted in steps of this share: a shape that slowly grows is not painted anew for each frame. */
const STEP = 0.01;
/** A side is painted at least this share of its size without a scale. */
const LEAST = 0.002;
/** How many points an outline has while it changes into another shape. */
const POINTS = 256;
/** Each side of an arrow's head stands this far off its line, in degrees. */
const HEAD_ANGLE = 28;
/**
 * A shape of the editor before this one is drawn in a square box of so many, line, corners and all, and the box is stretched to
 * the size it is seen in. Its lines stay inside of it, and an open one begins and ends this far inside. Measured from its pictures.
 */
const BOX = 512;
const INSET = 0.02;
/** A sharp corner of a line reaches at most this many half widths out; a sharper one is cut flat. */
const SHARPEST = 4;

const CLOSED = { rectangle: 1, ellipse: 1, polygon: 1, star: 1 };
const OPEN = { line: 1, arrow: 1, path: 1 };
/** What each kind reads, by the names of `picture/defaults.blood`. */
const SETTINGS = {
	rectangle: ["fill", "stroke", "strokeWidth", "strokeAlign", "cornerRadius", "morphTo", "morph", "ofBox"],
	ellipse: ["fill", "stroke", "strokeWidth", "strokeAlign", "morphTo", "morph", "ofBox"],
	polygon: ["fill", "stroke", "strokeWidth", "strokeAlign", "sides", "cornerRadius", "morphTo", "morph", "ofBox"],
	star: ["fill", "stroke", "strokeWidth", "strokeAlign", "points", "depth", "morphTo", "morph", "ofBox"],
	line: ["stroke", "strokeWidth", "lineCap", "lineJoin", "dash", "drawProgress", "ofBox"],
	arrow: ["stroke", "strokeWidth", "lineCap", "lineJoin", "dash", "drawProgress", "headSize", "headStyle", "ofBox"],
	path: ["stroke", "strokeWidth", "lineCap", "lineJoin", "dash", "drawProgress", "d", "viewBox", "ofBox"],
	icon: ["color", "iconName", "svg"],
};
for (const kind in MOVING) SETTINGS[kind] = Object.keys(MOVING[kind].rest);
const REST = { fill: "#ffffff", stroke: "#000000", strokeWidth: 0, strokeAlign: "center", cornerRadius: 0, morphTo: "none", morph: 1, sides: 5, points: 5, depth: 45, lineCap: "round", lineJoin: "round", dash: 0, drawProgress: 1, headSize: 16, headStyle: "open", d: "M 2 50 L 98 50", viewBox: "", color: "#ffffff", iconName: "", svg: "", ofBox: false };
const LINE_REST = { stroke: "#ffffff", strokeWidth: 4 };

/** The settings of a layer, each what it is without one. */
function read(layer, kind, names, into) {
	for (const name of names) {
		const rest = MOVING[kind] ? MOVING[kind].rest[name] : OPEN[kind] && name in LINE_REST ? LINE_REST[name] : REST[name];
		const value = layer.settings.get(name, rest);
		into[name] = value === null || value === undefined ? rest : value;
	}
}

const clamp = (x, low, high) => (x < low ? low : x > high ? high : x);

/** The next step to a scale, 1 for 1. What is left of it, at most half a percent, the drawer stretches. */
const stepped = (scale) => Math.exp(Math.round(Math.log(Math.max(Math.abs(scale ?? 1), LEAST)) / STEP) * STEP);

/** The corners of a shape with `n` of them on the ellipse of the box, the first at the top; a star goes in and out. */
function corners(n, w, h, inner = 1) {
	const out = [];
	const count = inner === 1 ? n : n * 2;
	for (let i = 0; i < count; i++) {
		const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
		const r = inner !== 1 && i % 2 === 1 ? inner : 1;
		out.push([w / 2 + (Math.cos(a) * r * w) / 2, h / 2 + (Math.sin(a) * r * h) / 2]);
	}
	return out;
}

/** A closed line through `points`, each corner rounded by `radius`: for each corner its short straight pieces. */
function rounded(points, radius) {
	if (!(radius > 0)) return points.map((p) => [[p[0], p[1]]]);
	const all = [];
	const n = points.length;
	for (let i = 0; i < n; i++) {
		const out = [];
		all.push(out);
		const [p, before, after] = [points[i], points[(i + n - 1) % n], points[(i + 1) % n]];
		const [ax, ay, bx, by] = [before[0] - p[0], before[1] - p[1], after[0] - p[0], after[1] - p[1]];
		const [la, lb] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
		// The corner is cut where a circle of that radius touches both sides, at most half of each side away.
		const half = Math.acos(clamp((ax * bx + ay * by) / (la * lb || 1), -1, 1)) / 2;
		const cut = Math.min(radius / Math.tan(half || 1e-6), la / 2, lb / 2);
		if (Math.PI / 2 - half < 1e-6 || !(cut > 0)) {
			out.push([p[0], p[1]]);
			continue;
		}
		const [sx, sy, ex, ey] = [p[0] + (ax / la) * cut, p[1] + (ay / la) * cut, p[0] + (bx / lb) * cut, p[1] + (by / lb) * cut];
		const r = cut * Math.tan(half);
		const [mx, my] = [ax / la + bx / lb, ay / la + by / lb];
		const lm = Math.hypot(mx, my) || 1;
		const far = Math.hypot(cut, r);
		const [cx, cy] = [p[0] + (mx / lm) * far, p[1] + (my / lm) * far];
		let from = Math.atan2(sy - cy, sx - cx);
		let to = Math.atan2(ey - cy, ex - cx);
		while (to - from > Math.PI) to -= 2 * Math.PI;
		while (to - from < -Math.PI) to += 2 * Math.PI;
		const steps = 12;
		for (let k = 0; k <= steps; k++) {
			const a = from + ((to - from) * k) / steps;
			out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
		}
	}
	return all;
}

/** The outline of a closed shape in a box of w by h, clockwise from the top, as straight pieces. */
function outline(kind, s, w, h) {
	if (kind === "ellipse") {
		const out = [];
		for (let i = 0; i < 192; i++) {
			const a = -Math.PI / 2 + (i * 2 * Math.PI) / 192;
			out.push([w / 2 + (Math.cos(a) * w) / 2, h / 2 + (Math.sin(a) * h) / 2]);
		}
		return out;
	}
	const radius = (clamp(s.cornerRadius, 0, 50) / 100) * Math.min(w, h);
	if (kind === "rectangle") {
		// From the middle of the top, as the other shapes: so one changes into another without turning.
		const [first, ...rest] = rounded([[0, 0], [w, 0], [w, h], [0, h]], radius);
		return [[w / 2, 0], ...rest.flat(), ...first];
	}
	if (kind === "triangle") return corners(3, w, h);
	if (kind === "diamond") return corners(4, w, h);
	if (kind === "pentagon") return corners(5, w, h);
	if (kind === "hexagon") return corners(6, w, h);
	if (kind === "star") return corners(clamp(Math.round(s.points), 3, 12), w, h, s.ofBox === true ? clamp(s.depth, 1, 99) / 100 : 1 - clamp(s.depth, 1, 99) / 100);
	const sides = clamp(Math.round(s.sides), 3, 12);
	return rounded(corners(sides, w, h), s.ofBox === true ? radius * Math.sin(Math.PI / sides) : radius).flat();
}

/** How far a closed line is from the middle of its box in the direction `angle`. */
function farAt(points, w, h, angle) {
	const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
	let most = 0;
	for (let i = 0; i < points.length; i++) {
		const [a, b] = [points[i], points[(i + 1) % points.length]];
		const [ax, ay, ex, ey] = [a[0] - w / 2, a[1] - h / 2, b[0] - a[0], b[1] - a[1]];
		const over = dx * ey - dy * ex;
		if (Math.abs(over) < 1e-9) continue;
		const along = (ax * dy - ay * dx) / over;
		if (along < -1e-6 || along > 1 + 1e-6) continue;
		most = Math.max(most, (ax * ey - ay * ex) / over);
	}
	return most;
}

/** One outline on its way to another: in each direction from the middle so far between the two. */
function between(from, to, w, h, share) {
	const way = ([x, y]) => Math.atan2(y - h / 2, x - w / 2);
	const ways = [...from.map(way), ...to.map(way), ...Array.from({ length: POINTS }, (_, i) => (i / POINTS - 0.5) * 2 * Math.PI)].sort((a, b) => a - b);
	return ways.map((angle) => {
		const far = farAt(from, w, h, angle) * (1 - share) + farAt(to, w, h, angle) * share;
		return [w / 2 + Math.cos(angle) * far, h / 2 + Math.sin(angle) * far];
	});
}

/** The outline of a plain shape by its name, without settings: as `outline`. */
export const silhouette = (kind, w, h) => outline(kind, { ...REST, sides: 5 }, w, h);

/** `count` points on a closed line, the same way apart along it, the first where it begins. */
function spread(points, count) {
	const n = points.length;
	const lengths = [0];
	for (let i = 0; i < n; i++) {
		const [a, b] = [points[i], points[(i + 1) % n]];
		lengths.push(lengths[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
	}
	const whole = lengths[n];
	const out = [];
	let at = 0;
	for (let k = 0; k < count; k++) {
		const want = (whole * k) / count;
		while (at < n - 1 && lengths[at + 1] < want) at++;
		const [a, b] = [points[at], points[(at + 1) % n]];
		const share = (want - lengths[at]) / (lengths[at + 1] - lengths[at] || 1);
		out.push([a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]);
	}
	return out;
}

/** The numbers of an SVG path, command by command, as straight pieces: `[[[x, y], …], …]`, one list for each stroke. */
export function flattened(d) {
	const tokens = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
	const strokes = [];
	let now = null;
	let [x, y, sx, sy, px, py] = [0, 0, 0, 0, 0, 0];
	let last = "";
	let i = 0;
	let command = "";
	const next = () => Number(tokens[i++]);
	const curve = (x1, y1, x2, y2, x3, y3) => {
		const [x0, y0] = [x, y];
		for (let k = 1; k <= 64; k++) {
			const t = k / 64;
			const u = 1 - t;
			now.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
		}
		[x, y] = [x3, y3];
	};
	const begin = () => {
		if (!now) {
			now = [[x, y]];
			strokes.push(now);
		}
	};
	while (i < tokens.length) {
		if (/[a-zA-Z]/.test(tokens[i])) command = tokens[i++];
		else if (command === "") break;
		else if (command === "M") command = "L";
		else if (command === "m") command = "l";
		const rel = command === command.toLowerCase();
		const [ox, oy] = rel ? [x, y] : [0, 0];
		const c = command.toUpperCase();
		if (c === "Z") {
			if (now) now.push([sx, sy]);
			[x, y] = [sx, sy];
			now = null;
		} else if (c === "M") {
			[x, y] = [ox + next(), oy + next()];
			[sx, sy] = [x, y];
			now = null;
			begin();
		} else if (c === "L" || c === "H" || c === "V") {
			begin();
			if (c === "L") [x, y] = [ox + next(), oy + next()];
			else if (c === "H") x = ox + next();
			else y = oy + next();
			now.push([x, y]);
		} else if (c === "C") {
			begin();
			const [x1, y1, x2, y2, x3, y3] = [ox + next(), oy + next(), ox + next(), oy + next(), ox + next(), oy + next()];
			curve(x1, y1, x2, y2, x3, y3);
			[px, py] = [x2, y2];
		} else if (c === "S") {
			begin();
			const [x1, y1] = last === "C" || last === "S" ? [2 * x - px, 2 * y - py] : [x, y];
			const [x2, y2, x3, y3] = [ox + next(), oy + next(), ox + next(), oy + next()];
			curve(x1, y1, x2, y2, x3, y3);
			[px, py] = [x2, y2];
		} else if (c === "Q" || c === "T") {
			begin();
			const [qx, qy] = c === "Q" ? [ox + next(), oy + next()] : last === "Q" || last === "T" ? [2 * x - px, 2 * y - py] : [x, y];
			const [x3, y3] = [ox + next(), oy + next()];
			const [x0, y0] = [x, y];
			curve(x0 + ((qx - x0) * 2) / 3, y0 + ((qy - y0) * 2) / 3, x3 + ((qx - x3) * 2) / 3, y3 + ((qy - y3) * 2) / 3, x3, y3);
			[px, py] = [qx, qy];
		} else if (c === "A") {
			begin();
			let [rx, ry] = [Math.abs(next()), Math.abs(next())];
			const turn = (next() * Math.PI) / 180;
			const [large, sweep] = [next() !== 0, next() !== 0];
			const [x3, y3] = [ox + next(), oy + next()];
			arc(now, x, y, rx, ry, turn, large, sweep, x3, y3);
			[x, y] = [x3, y3];
		} else break;
		last = c;
	}
	return strokes.filter((s) => s.length > 0);
}

/** An arc of an ellipse as SVG names it, from one point to another, as straight pieces. */
function arc(into, x0, y0, rx, ry, turn, large, sweep, x1, y1) {
	if (!(rx > 0) || !(ry > 0) || (x0 === x1 && y0 === y1)) {
		into.push([x1, y1]);
		return;
	}
	const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
	const [dx, dy] = [(x0 - x1) / 2, (y0 - y1) / 2];
	const [ux, uy] = [cos * dx + sin * dy, -sin * dx + cos * dy];
	const grow = Math.sqrt((ux * ux) / (rx * rx) + (uy * uy) / (ry * ry));
	if (grow > 1) {
		rx *= grow;
		ry *= grow;
	}
	const top = rx * rx * ry * ry - rx * rx * uy * uy - ry * ry * ux * ux;
	const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top) / (rx * rx * uy * uy + ry * ry * ux * ux || 1));
	const [cxu, cyu] = [(k * rx * uy) / ry, (-k * ry * ux) / rx];
	const [cx, cy] = [cos * cxu - sin * cyu + (x0 + x1) / 2, sin * cxu + cos * cyu + (y0 + y1) / 2];
	const from = Math.atan2((uy - cyu) / ry, (ux - cxu) / rx);
	let span = Math.atan2((-uy - cyu) / ry, (-ux - cxu) / rx) - from;
	if (sweep && span < 0) span += 2 * Math.PI;
	if (!sweep && span > 0) span -= 2 * Math.PI;
	const steps = Math.max(4, Math.ceil(Math.abs(span) / (Math.PI / 24)));
	for (let s = 1; s <= steps; s++) {
		const a = from + (span * s) / steps;
		const [ex, ey] = [Math.cos(a) * rx, Math.sin(a) * ry];
		into.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
	}
}

function newEntry() {
	const entry = { a: -1, b: -1, canvas: null, clip: null, values: {}, source: { image: null, slot: null, version: 0, size: [1, 1] } };
	entry.source.slot = entry;
	return entry;
}

export class Graphics {
	/** How many graphics were painted so far. */
	painted = 0;
	/** Whether it is painted with the quick pen: see `penOf` in text.js. */
	isQuick = false;
	/** Whether something was, since a picture that stands still was drawn. */
	hasQuick = false;
	/** What was painted for a clip for the first time, in words, since somebody emptied the list. */
	firsts = [];
	/** What could not be drawn and why, in plain words: `{ name, problem }`. Each kind is named once. */
	notes = [];
	#of = new WeakMap();
	#early = new Early();
	#sign = new Signature();
	#icons = new Map();
	#seen = 0;
	#changed;
	#named = new Set();
	#waits = new Set();

	/** Whether the picture of an icon is still on its way. */
	get waiting() {
		return this.#waits.size > 0;
	}

	/** Resolves when no icon is on its way any more. */
	async settled() {
		while (this.#waits.size) await Promise.all([...this.#waits]);
	}

	/** `changed()` is called when the picture of an icon has arrived. */
	constructor({ changed } = {}) {
		this.#changed = changed ?? (() => {});
	}

	/** Whether this kind of graphic is one of those painted here. */
	draws(kind) {
		return kind in SETTINGS;
	}

	/**
	 * The picture of a graphic layer of the reader, as a source of the drawer: `{ image, slot, version, size }`,
	 * `size` in pixels of the frame before the clip's scale. It is larger than the layer where a line reaches out of the
	 * shape. Lines are as thick as their setting says, in pixels of the frame, however the clip is scaled.
	 * Nothing for a kind that is not painted here.
	 */
	source(layer, frame, scale = 1) {
		return this.#source(layer, frame, scale, false, true);
	}

	/**
	 * The same for one that shows soon: painted once, it waits until `source` is asked for it. Where it would have to be
	 * painted and `may` is false the answer is undefined.
	 */
	early(layer, frame, scale, may) {
		return this.#source(layer, frame, scale, true, may);
	}

	/** Lets go of what was painted early before `time`, by the clock of the page, and never shown. */
	letGoSoon(time) {
		this.#early.letGo(time);
	}

	#source(layer, frame, scale, isEarly, may) {
		const kind = layer.name;
		const names = SETTINGS[kind];
		if (!names) {
			if (!this.#named.has(kind)) {
				this.#named.add(kind);
				this.notes.push({ name: kind, problem: `Graphics of the kind "${kind}" are not drawn yet.` });
			}
			return null;
		}
		let entry = isEarly ? newEntry() : this.#of.get(layer);
		if (!entry) this.#of.set(layer, (entry = newEntry()));
		const look = layer.look;
		// A shape is painted in the box it is seen in: a wide one has lines as thick at its sides as above, and round
		// corners. An icon is a picture, and is stretched as one.
		const own = kind === "icon" ? 1 : 0;
		const sx = own || stepped(look?.scaleX);
		const sy = own || stepped(look?.scaleY);
		const shown = own ? scale * Math.max(Math.abs(look?.scaleX ?? 1), Math.abs(look?.scaleY ?? 1), 0.05) : scale;
		const sharp = LADDER ** Math.ceil(Math.log(shown) / Math.log(LADDER) - 1e-9);
		const w = (layer.width ?? USUAL) * sx;
		const h = (layer.height ?? USUAL) * sy;
		const sign = this.#sign;
		sign.begin();
		sign.value(kind);
		for (const name of names) sign.value(layer.settings.get(name, null));
		sign.number(w);
		sign.number(h);
		sign.number(sharp);
		sign.number(this.#seen);
		sign.number(this.isQuick ? 1 : 0);
		// What moves by itself is painted anew when its moment looks different, and not for every frame.
		const moving = MOVING[kind];
		const s = entry.values;
		if (moving) {
			read(layer, kind, names, s);
			sign.number(moving.step(s, layer.seconds, layer.duration));
		}
		if (sign.a === entry.a && sign.b === entry.b && entry.canvas) return entry.source;
		const key = `${sign.a} ${sign.b}`;
		if (isEarly) {
			const found = this.#early.find(key);
			if (found) return found.source;
			if (!may) return undefined;
			const spare = this.#early.spare();
			if (spare) entry = spare;
			this.#early.put(key, entry);
		} else {
			const ready = this.#early.take(key, entry);
			if (ready) {
				this.#of.set(layer, ready);
				return ready.source;
			}
			if (entry.clip !== layer.clip) this.firsts.push(`graphic ${layer.clip}`);
		}
		entry.clip = layer.clip;
		entry.a = sign.a;
		entry.b = sign.b;
		if (!moving) read(layer, kind, names, s);
		this.#paint(entry, kind, s, w, h, sharp, layer, sx, sy);
		return entry.source;
	}

	#paint(entry, kind, s, w, h, sharp, layer, sx, sy) {
		const moving = MOVING[kind];
		const isOfBox = !moving && s.ofBox === true;
		const wide = Math.max(0, Number(s.strokeWidth) || 0);
		const head = kind === "arrow" ? (clamp(s.headSize, 1, 48) / 100) * (isOfBox ? BOX : w) : 0;
		// How far a line can reach out of the box: its width, a sharp corner, the head of an arrow.
		const reach = isOfBox ? 0 : moving ? moving.reach(s, w, h) : kind === "icon" ? 0 : Math.ceil((CLOSED[kind] ? (s.strokeAlign === "inside" ? 0 : s.strokeAlign === "outside" ? wide * SHARPEST : (wide / 2) * SHARPEST) : wide * (s.lineJoin === "miter" ? SHARPEST : 1) + head * Math.sin((HEAD_ANGLE * Math.PI) / 180)) + 2);
		const [fullW, fullH] = [w + 2 * reach, h + 2 * reach];
		const [seenW, seenH] = [fullW / sx, fullH / sy];
		const q = Math.min(sharp, MOST / fullW, MOST / fullH);
		const [cw, ch] = [Math.max(1, Math.ceil(fullW * q)), Math.max(1, Math.ceil(fullH * q))];
		this.hasQuick ||= this.isQuick;
		const canvas = canvasFor(entry, this.isQuick, cw, ch);
		if (canvas.width !== cw || canvas.height !== ch) {
			canvas.width = cw;
			canvas.height = ch;
		}
		const ink = penOf(canvas, this.isQuick);
		ink.setTransform(1, 0, 0, 1, 0, 0);
		ink.clearRect(0, 0, cw, ch);
		// Pixels of the frame, from the top left of the layer's box.
		ink.setTransform(cw / fullW, 0, 0, ch / fullH, (reach * cw) / fullW, (reach * ch) / fullH);
		ink.miterLimit = isOfBox ? 10 : SHARPEST;
		if (isOfBox) {
			ink.scale(w / BOX, h / BOX);
			[w, h, sx, sy] = [BOX, BOX, 1, 1];
		}
		const paintOf = (css) => {
			if (typeof css !== "string" || !css.includes("gradient(")) return css;
			const picture = gradientFor(css, w, h, MOST);
			if (!picture) return "#ffffff";
			const pattern = ink.createPattern(picture.canvas, "no-repeat");
			pattern.setTransform(new DOMMatrix([picture.across, 0, 0, picture.down, 0, 0]));
			return pattern;
		};
		if (moving) {
			ink.save();
			moving.paint(ink, s, w, h, layer.seconds ?? 0, layer.duration ?? 0);
			ink.restore();
		} else if (CLOSED[kind]) this.#closed(ink, kind, s, w, h, wide, paintOf);
		else if (kind === "icon") this.#icon(ink, s, w, h);
		else this.#open(ink, kind, s, w, h, wide, head, paintOf, sx, sy);
		entry.source.image = canvas;
		entry.source.version++;
		// The drawer brings in the scale once more.
		entry.source.size[0] = seenW;
		entry.source.size[1] = seenH;
		this.painted++;
	}

	#closed(ink, kind, s, w, h, wide, paintOf) {
		// Its line keeps inside of the box: the shape is so much smaller.
		const inset = s.ofBox === true ? Math.min(wide * ({ inside: 0, outside: 1 }[s.strokeAlign] ?? 0.5), w / 2 - 1) : 0;
		if (inset > 0) {
			ink.translate(inset, inset);
			[w, h] = [w - 2 * inset, h - 2 * inset];
		}
		let points = outline(kind, s, w, h);
		const to = String(s.morphTo);
		const share = clamp(Number(s.morph), 0, 1);
		if (to !== "none" && to !== kind && share > 0) {
			const target = outline(to, { ...REST, cornerRadius: 0, ofBox: s.ofBox }, w, h);
			if (share >= 1) points = target;
			else if (s.ofBox === true) points = between(points, target, w, h, share);
			else {
				const [from, goal] = [spread(points, POINTS), spread(target, POINTS)];
				points = from.map((p, i) => [p[0] + (goal[i][0] - p[0]) * share, p[1] + (goal[i][1] - p[1]) * share]);
			}
		}
		const path = new Path2D();
		points.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
		path.closePath();
		ink.fillStyle = paintOf(s.fill);
		ink.fill(path);
		if (!(wide > 0)) return;
		ink.strokeStyle = paintOf(s.stroke);
		ink.lineJoin = "miter";
		ink.save();
		if (s.strokeAlign === "inside" || s.strokeAlign === "outside") {
			// The line lies on one side of the edge: twice as wide, and only that side of it is kept.
			const keep = new Path2D();
			if (s.strokeAlign === "outside") keep.rect(-SHARPEST * wide - 8, -SHARPEST * wide - 8, w + 2 * SHARPEST * wide + 16, h + 2 * SHARPEST * wide + 16);
			keep.addPath(path);
			ink.clip(keep, "evenodd");
			ink.lineWidth = 2 * wide;
		} else ink.lineWidth = wide;
		ink.stroke(path);
		ink.restore();
	}

	#open(ink, kind, s, w, h, wide, head, paintOf, sx, sy) {
		if (!(wide > 0)) return;
		const share = clamp(Number(s.drawProgress), 0, 1);
		if (!(share > 0)) return;
		let strokes;
		if (kind === "path") {
			strokes = flattened(s.d);
			// Its own box, or the room its points take, is laid into the layer's box: whole, and in its shape. A scale
			// then stretches the way it goes, but not its line.
			const [bw, bh] = [w / sx, h / sy];
			let box = String(s.viewBox).trim().split(/[\s,]+/).map(Number);
			if (box.length !== 4 || box.some((n) => !Number.isFinite(n)) || !(box[2] > 0) || !(box[3] > 0)) {
				let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
				for (const stroke of strokes)
					for (const [x, y] of stroke) {
						x0 = Math.min(x0, x);
						y0 = Math.min(y0, y);
						x1 = Math.max(x1, x);
						y1 = Math.max(y1, y);
					}
				box = [x0, y0, x1 - x0, y1 - y0];
			}
			const k = Math.min(box[2] > 0 ? bw / box[2] : Infinity, box[3] > 0 ? bh / box[3] : Infinity);
			if (s.ofBox === true) {
				// The older editor stretches it over all of the box.
				const [kx, ky] = [box[2] > 0 ? bw / box[2] : 1, box[3] > 0 ? bh / box[3] : 1];
				strokes = strokes.map((stroke) => stroke.map(([x, y]) => [(x - box[0]) * kx, (y - box[1]) * ky]));
				[box, sx, sy] = [[0, 0, bw, bh], 1, 1];
			}
			const scale = s.ofBox === true ? 1 : Number.isFinite(k) ? k : 1;
			const [dx, dy] = [(bw - box[2] * scale) / 2 - box[0] * scale, (bh - box[3] * scale) / 2 - box[1] * scale];
			strokes = strokes.map((stroke) => stroke.map(([x, y]) => [(x * scale + dx) * sx, (y * scale + dy) * sy]));
		} else {
			const inset = s.ofBox === true ? w * INSET : 0;
			strokes = [[[inset, h / 2], [w - inset, h / 2]]];
		}

		let whole = 0;
		for (const stroke of strokes) for (let i = 1; i < stroke.length; i++) whole += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1]);
		// Only so much of its length is drawn; where it ends now is where an arrow's head stands.
		// The head of the older editor's arrow comes after its line, in the time of a line as long as what the pen does there
		// (measured). An open one: one side, back to the tip, the other side. A filled one: a side, and the way across.
		const side = kind === "arrow" && s.ofBox === true ? head * Math.hypot(1, 0.5) : 0;
		const isOpen = s.headStyle === "open";
		const after = side > 0 ? (isOpen ? 3 * side : side + head) : 0;
		let left = (whole + after) * share;
		const rest = left - whole;
		const path = new Path2D();
		let tip = null;
		for (const stroke of strokes) {
			if (!(left > 0)) break;
			path.moveTo(stroke[0][0], stroke[0][1]);
			if (stroke.length === 1) path.lineTo(stroke[0][0], stroke[0][1]);
			for (let i = 1; i < stroke.length && left > 0; i++) {
				const [a, b] = [stroke[i - 1], stroke[i]];
				const piece = Math.hypot(b[0] - a[0], b[1] - a[1]);
				const part = piece > left ? left / (piece || 1) : 1;
				const end = [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
				path.lineTo(end[0], end[1]);
				if (piece > 0) tip = { at: end, way: Math.atan2(b[1] - a[1], b[0] - a[0]) };
				left -= piece;
			}
		}
		ink.strokeStyle = paintOf(s.stroke);
		ink.lineWidth = wide;
		ink.lineCap = ["butt", "round", "square"].includes(s.lineCap) ? s.lineCap : "round";
		ink.lineJoin = ["miter", "round", "bevel"].includes(s.lineJoin) ? s.lineJoin : "round";
		const dash = Number(s.dash) || 0;
		ink.setLineDash(dash > 0 ? [dash, dash] : []);
		ink.stroke(path);
		ink.setLineDash([]);
		if (kind !== "arrow" || !tip || !(head > 0)) return;
		if (side > 0) {
			if (!(rest > 0)) return;
			const [x, y] = tip.at;
			const shares = isOpen ? [Math.min(1, rest / side), clamp(rest / side - 2, 0, 1)] : [rest / after, rest / after];
			const [up, down] = shares.map((part, i) => [x - head * part, y + ((i ? 1 : -1) * head * part) / 2]);
			const both = new Path2D();
			both.moveTo(up[0], up[1]);
			both.lineTo(x, y);
			if (shares[1] > 0) both.lineTo(down[0], down[1]);
			if (!isOpen) {
				both.closePath();
				ink.fillStyle = ink.strokeStyle;
				ink.fill(both);
			}
			ink.stroke(both);
			return;
		}
		const spreadBy = (HEAD_ANGLE * Math.PI) / 180;
		const end = (sign) => [tip.at[0] - Math.cos(tip.way + sign * spreadBy) * head, tip.at[1] - Math.sin(tip.way + sign * spreadBy) * head];
		const [one, other] = [end(1), end(-1)];
		const point = new Path2D();
		point.moveTo(one[0], one[1]);
		point.lineTo(tip.at[0], tip.at[1]);
		point.lineTo(other[0], other[1]);
		if (s.headStyle === "open") ink.stroke(point);
		else {
			point.closePath();
			ink.fillStyle = ink.strokeStyle;
			ink.fill(point);
			ink.stroke(point);
		}
	}

	/** An icon is a drawing in SVG that takes one colour: the browser draws it, into the layer's box. */
	#icon(ink, s, w, h) {
		const svg = String(s.svg ?? "");
		if (!svg.includes("<svg")) return;
		const key = `${s.color}|${svg}`;
		let icon = this.#icons.get(key);
		if (!icon) {
			icon = { picture: null };
			if (this.#icons.size > 300) this.#icons.clear();
			this.#icons.set(key, icon);
			let text = svg.replaceAll("currentColor", String(s.color));
			if (!/\sxmlns=/.test(text)) text = text.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
			if (!/<svg[^>]*\swidth=/.test(text)) text = text.replace("<svg", '<svg width="512" height="512"');
			const blob = new Blob([text], { type: "image/svg+xml" });
			let done;
			const wait = new Promise((resolve) => (done = resolve));
			this.#waits.add(wait);
			const over = () => {
				this.#waits.delete(wait);
				done();
			};
			const arrived = (picture) => {
				over();
				icon.picture = picture;
				this.#seen++;
				this.#changed();
			};
			const failed = () => {
				over();
				if (this.#named.has(key)) return;
				this.#named.add(key);
				this.notes.push({ name: String(s.iconName || "icon"), problem: "This icon cannot be drawn here: the browser does not read its drawing." });
			};
			if (typeof Image === "function") {
				const image = new Image();
				const address = URL.createObjectURL(blob);
				image.onload = () => {
					URL.revokeObjectURL(address);
					arrived(image);
				};
				image.onerror = () => {
					URL.revokeObjectURL(address);
					failed();
				};
				image.src = address;
			} else createImageBitmap(blob).then(arrived, failed);
		}
		if (!icon.picture) return;
		// Whole and in its shape, in the middle of the box.
		const [iw, ih] = [icon.picture.naturalWidth || icon.picture.width || 1, icon.picture.naturalHeight || icon.picture.height || 1];
		const k = Math.min(w / iw, h / ih);
		ink.drawImage(icon.picture, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
	}
}
