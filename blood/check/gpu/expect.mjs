// What a case has to look like, worked out here in plain JavaScript numbers from the definitions in
// web/gpu/README.md, without the drawer and without a graphics card. `expected` answers nothing for a case
// whose look is not a matter of arithmetic (grain, a worn film) or is only compared with the old editor.
//
// Colours are sRGB values multiplied by their opacity, as 64-bit floats from 0 to 1; a picture is
// { width, height, d } with four numbers a pixel.

import { curve, curvePoints, cubeLookup, readCube } from "../../web/gpu/color.js";
import { cubeText, picture } from "./pictures.mjs";

const sources = new Map();
function source(name) {
	if (!sources.has(name)) {
		const p = picture(name);
		const d = new Float64Array(p.data.length);
		for (let i = 0; i < d.length; i += 4) {
			const a = p.data[i + 3] / 255;
			// As the card gets it: 8 bits a part, already multiplied.
			d[i] = Math.round((p.data[i] * p.data[i + 3]) / 255) / 255;
			d[i + 1] = Math.round((p.data[i + 1] * p.data[i + 3]) / 255) / 255;
			d[i + 2] = Math.round((p.data[i + 2] * p.data[i + 3]) / 255) / 255;
			d[i + 3] = a;
		}
		sources.set(name, { width: p.width, height: p.height, d });
	}
	return sources.get(name);
}

/** The picture of a layer's source: a made-up picture by name, a part of one, or one colour. */
function sourceOf(l, canvas) {
	const s = l.source;
	if (typeof s === "string") return source(s);
	if (s.color) return { width: 1, height: 1, d: Float64Array.from([s.color[0] * s.color[3], s.color[1] * s.color[3], s.color[2] * s.color[3], s.color[3]]) };
	if (s.frame) return drawn(s.frame);
	const whole = source(s.name);
	if (!s.crop) return whole;
	void canvas;
	return cutOut(whole, s.crop);
}

function cutOut(whole, crop) {
	const [x, y, w, h] = [crop[0] * whole.width, crop[1] * whole.height, crop[2] * whole.width, crop[3] * whole.height].map(Math.round);
	const part = blank(w, h);
	for (let j = 0; j < h; j++) part.d.set(whole.d.subarray(((y + j) * whole.width + x) * 4, ((y + j) * whole.width + x + w) * 4), j * w * 4);
	return part;
}

const blank = (width, height) => ({ width, height, d: new Float64Array(width * height * 4) });
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
	const t = clamp01((x - a) / (b - a));
	return t * t * (3 - 2 * t);
};

/** The colour of `p` at a place between its pixels, x and y counted in pixels from its corner. */
function between(p, x, y, out) {
	const fx = Math.min(p.width - 1, Math.max(0, x - 0.5));
	const fy = Math.min(p.height - 1, Math.max(0, y - 0.5));
	const x0 = Math.floor(fx);
	const y0 = Math.floor(fy);
	const x1 = Math.min(p.width - 1, x0 + 1);
	const y1 = Math.min(p.height - 1, y0 + 1);
	const tx = fx - x0;
	const ty = fy - y0;
	for (let c = 0; c < 4; c++) {
		const a = p.d[(y0 * p.width + x0) * 4 + c] * (1 - tx) + p.d[(y0 * p.width + x1) * 4 + c] * tx;
		const b = p.d[(y1 * p.width + x0) * 4 + c] * (1 - tx) + p.d[(y1 * p.width + x1) * 4 + c] * tx;
		out[c] = a * (1 - ty) + b * ty;
	}
	return out;
}

// The blend modes, as "Compositing and Blending Level 1" of the W3C writes them, one function a mode.
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const sat = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
function clipColor(c) {
	const l = lum(c);
	const n = Math.min(c[0], c[1], c[2]);
	const x = Math.max(c[0], c[1], c[2]);
	let out = c;
	if (n < 0) out = out.map((v) => l + ((v - l) * l) / (l - n));
	if (x > 1) out = out.map((v) => l + ((v - l) * (1 - l)) / (x - l));
	return out;
}
const setLum = (c, l) => {
	const d = l - lum(c);
	return clipColor([c[0] + d, c[1] + d, c[2] + d]);
};
function setSat(c, s) {
	const order = [0, 1, 2].sort((a, b) => c[a] - c[b]);
	const [lo, mid, hi] = order;
	const out = [0, 0, 0];
	if (c[hi] > c[lo]) {
		out[mid] = ((c[mid] - c[lo]) * s) / (c[hi] - c[lo]);
		out[hi] = s;
	}
	return out;
}
const each = (f) => (b, s) => [f(b[0], s[0]), f(b[1], s[1]), f(b[2], s[2])];
const multiply = (b, s) => b * s;
const screen = (b, s) => b + s - b * s;
const hardLight = (b, s) => (s <= 0.5 ? multiply(b, 2 * s) : screen(b, 2 * s - 1));
const MIX = {
	normal: (b, s) => s,
	multiply: each(multiply),
	screen: each(screen),
	overlay: each((b, s) => hardLight(s, b)),
	darken: each(Math.min),
	lighten: each(Math.max),
	"color-dodge": each((b, s) => (b === 0 ? 0 : s === 1 ? 1 : Math.min(1, b / (1 - s)))),
	"color-burn": each((b, s) => (b === 1 ? 1 : s === 0 ? 0 : 1 - Math.min(1, (1 - b) / s))),
	"hard-light": each(hardLight),
	// Two colours added up to white, mixed in by the opacity as with the others.
	"plus-lighter": each((b, s) => Math.min(1, b + s)),
	"soft-light": each((b, s) => {
		if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
		const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
		return b + (2 * s - 1) * (d - b);
	}),
	difference: each((b, s) => Math.abs(b - s)),
	exclusion: each((b, s) => b + s - 2 * b * s),
	hue: (b, s) => setLum(setSat(s, sat(b)), lum(b)),
	saturation: (b, s) => setLum(setSat(b, sat(s)), lum(b)),
	color: (b, s) => setLum(s, lum(b)),
	luminosity: (b, s) => setLum(b, lum(s)),
};

/** Puts the colour `s` on the pixel at `i` of `d`, both multiplied by their opacity. */
function composite(d, i, s, mode) {
	const ab = d[i + 3];
	const as = s[3];
	// Only for adding up the moments of a motion blur.
	if (mode === "sum") {
		for (let c = 0; c < 4; c++) d[i + c] = Math.min(1, d[i + c] + s[c]);
		return;
	}
	if (mode === "normal" || !MIX[mode]) {
		for (let c = 0; c < 4; c++) d[i + c] = s[c] + d[i + c] * (1 - as);
		return;
	}
	const cb = ab > 0 ? [d[i] / ab, d[i + 1] / ab, d[i + 2] / ab] : [0, 0, 0];
	const cs = as > 0 ? [s[0] / as, s[1] / as, s[2] / as] : [0, 0, 0];
	const mixed = MIX[mode](cb, cs);
	for (let c = 0; c < 3; c++) d[i + c] = s[c] * (1 - ab) + d[i + c] * (1 - as) + as * ab * clamp01(mixed[c]);
	d[i + 3] = as + ab - as * ab;
}

/**
 * A picture on the canvas at a place: for each pixel sixteen points, each taken back into the picture. A
 * point outside it counts as nothing, so an edge that crosses a pixel covers its share of it: to a sixteenth
 * for a turned layer, exactly for one that is not.
 */
function place(canvas, p, size, k, blend) {
	const w = size[0] * Math.abs(k.scaleX);
	const h = size[1] * Math.abs(k.scaleY);
	const cx = canvas.width / 2 + k.x;
	const cy = canvas.height / 2 + k.y;
	const turn = (k.turn * Math.PI) / 180;
	const cos = Math.cos(turn);
	const sin = Math.sin(turn);
	// A picture as large as it is drawn, on whole pixels, keeps its own.
	const left = cx - w / 2;
	const top = cy - h / 2;
	const whole = k.turn === 0 && w === p.width && h === p.height && Number.isInteger(left) && Number.isInteger(top);
	const far = Math.hypot(w, h) / 2 + 2;
	const s = [0, 0, 0, 0];
	const one = [0, 0, 0, 0];
	for (let y = 0; y < canvas.height; y++) {
		for (let x = 0; x < canvas.width; x++) {
			const i = (y * canvas.width + x) * 4;
			if (whole) {
				if (x < left || y < top || x >= left + w || y >= top + h) continue;
				const across = k.scaleX < 0 ? w - 1 - (x - left) : x - left;
				const from = ((k.scaleY < 0 ? h - 1 - (y - top) : y - top) * w + across) * 4;
				for (let c = 0; c < 4; c++) s[c] = p.d[from + c] * k.opacity;
				composite(canvas.d, i, s, blend);
				continue;
			}
			if (Math.abs(x + 0.5 - cx) > far || Math.abs(y + 0.5 - cy) > far) continue;
			s[0] = s[1] = s[2] = s[3] = 0;
			let hit = 0;
			for (let j = 0; j < 4; j++)
				for (let n = 0; n < 4; n++) {
					const dx = x + (n + 0.5) / 4 - cx;
					const dy = y + (j + 0.5) / 4 - cy;
					let lx = (dx * cos + dy * sin) / w + 0.5;
					let ly = (dy * cos - dx * sin) / h + 0.5;
					if (lx < 0 || lx > 1 || ly < 0 || ly > 1) continue;
					if (k.scaleX < 0) lx = 1 - lx;
					if (k.scaleY < 0) ly = 1 - ly;
					between(p, lx * p.width, ly * p.height, one);
					for (let c = 0; c < 4; c++) s[c] += one[c];
					hit++;
				}
			if (!hit) continue;
			// A layer that is not turned covers an exact share of a pixel at its edge; sixteen points only say quarters.
			let share = hit / 16;
			if (k.turn === 0) {
				const across = Math.min(x + 1, cx + w / 2) - Math.max(x, cx - w / 2);
				const down = Math.min(y + 1, cy + h / 2) - Math.max(y, cy - h / 2);
				share = clamp01(across) * clamp01(down);
			}
			for (let c = 0; c < 4; c++) s[c] = (s[c] / hit) * share * k.opacity;
			composite(canvas.d, i, s, blend);
		}
	}
}

/** What an effect makes of a picture as large as its layer, or nothing when this file does not work it out. */
const EFFECT = {};
/** What a layer's masks leave of it: the share of each pixel, or nothing. */
let coverOf = () => null;
/** What a transition makes of two pictures, or nothing. */
const MIXES = {};

export function define(effects, cover, mixes) {
	Object.assign(EFFECT, effects);
	if (cover) coverOf = cover;
	Object.assign(MIXES, mixes);
}

/** The effects that go by the frame, or reach past the layer's edge, and those that go by the picture of the file. */
const BY_FRAME = ["blur", "glow", "zoom", "vignette", "old-film", "rgb-split", "pixelate", "mirror"];
const BY_FILE = ["erase", "cutout", "steady"];

/** A layer with its effects and masks by the look `k`, put on the canvas. Says whether this file can work it out. */
function putOn(canvas, l, k, blend) {
	const is = { framed: false };
	const p = own(l, canvas, k, is);
	if (!p) return false;
	if (is.framed) place(canvas, p, [p.width, p.height], { ...k, x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1 }, blend);
	else place(canvas, p, l.size, k, blend);
	return true;
}

/**
 * A layer alone by the look `k`, after its effects and masks: a picture as large as the layer is on the canvas, or,
 * when `is.framed` is set, one of the whole canvas with the layer in its place. Its opacity is left out.
 */
function own(l, canvas, k = l.looks[0], is = {}) {
	let p;
	if (l.source.crop && k.effects[0]?.kind === "steady") {
		// The whole picture is moved, and then its part is taken: what comes in lay outside of it.
		const [, , cw, ch] = l.source.crop;
		const whole = { ...l, source: { ...l.source, crop: undefined }, size: [l.size[0] / cw, l.size[1] / ch], looks: [{ ...k, effects: [k.effects[0]], masks: [] }] };
		p = cutOut(own(whole, canvas, whole.looks[0]), l.source.crop);
		k = { ...k, effects: k.effects.slice(1) };
	} else p = sourceOf(l, canvas);
	if (!p || (!k.effects.length && !k.masks.length)) return p;
	// Effects work on the layer as large as it is on the canvas.
	const w = Math.round(l.size[0] * Math.abs(k.scaleX));
	const h = Math.round(l.size[1] * Math.abs(k.scaleY));
	const fills = !k.x && !k.y && !k.turn && k.scaleX > 0 && k.scaleY > 0 && w === canvas.width && h === canvas.height;
	const last = k.effects.findLastIndex((e) => BY_FILE.includes(e.kind));
	const framed = fills ? -1 : k.effects.findIndex((e, i) => i > last && BY_FRAME.includes(e.kind));
	const layOn = () => {
		const frame = blank(canvas.width, canvas.height);
		place(frame, p, l.size, { ...k, opacity: 1 }, "normal");
		p = frame;
		is.framed = true;
	};
	if (framed === 0) layOn();
	else if (w !== p.width || h !== p.height) {
		const scaled = blank(w, h);
		const one = [0, 0, 0, 0];
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				between(p, ((x + 0.5) / w) * p.width, ((y + 0.5) / h) * p.height, one);
				scaled.d.set(one, (y * w + x) * 4);
			}
		p = scaled;
	}
	const unit = Math.min(canvas.width, canvas.height) / 1080;
	// An effect counted in px shrinks with its layer: a blur by the root of the share of the canvas the layer fills, the
	// others with its shorter side. A text has no size of its own.
	const isText = l.kind === "text";
	const scale = isText ? 1 : Math.sqrt((w * h) / (canvas.width * canvas.height));
	const px = isText ? unit : Math.min(w, h) / 1080;
	for (const [i, e] of k.effects.entries()) {
		if (i === framed && !is.framed) layOn();
		const f = EFFECT[e.kind];
		p = f ? f(p, e.settings, e.kind === "blur" || e.kind === "green-screen" ? unit : px, e.seconds, scale, l.source.crop ?? [0, 0, 1, 1]) : null;
		if (!p) return null;
	}
	if (k.masks.length) {
		p = coverOf(p, k.masks, 1, is.framed ? { ...k, width: w, height: h } : null);
		if (!p) return null;
	}
	return p;
}

function drawn(frame) {
	const canvas = blank(frame.width, frame.height);
	const back = frame.background;
	if (typeof back === "string") gradient(canvas, back);
	else if (back?.pictures) {
		for (let i = 3; i < canvas.d.length; i += 4) canvas.d[i] = 1;
		for (const name of back.pictures) {
			const p = source(name);
			const scale = Math.max(canvas.width / p.width, canvas.height / p.height);
			place(canvas, p, [p.width * scale, p.height * scale], { x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1 }, "normal");
		}
		canvas.d.set(EFFECT.blur(canvas, { intensity: back.intensity }, Math.min(canvas.width, canvas.height) / 1080, 0, 1).d);
	} else if (back) for (let i = 0; i < canvas.d.length; i += 4) for (let c = 0; c < 4; c++) canvas.d[i + c] = back[c] * (c < 3 ? back[3] : 1);
	for (const item of frame.items) {
		if (item.layer) {
			const l = item.layer;
			if (l.looks.length === 1) {
				if (!putOn(canvas, l, l.looks[0], l.blend)) return null;
			} else {
				// Motion blur: the layer alone at each moment, added up in equal shares, then put on as one picture.
				const sum = blank(canvas.width, canvas.height);
				const n = l.looks.length - 1;
				for (const k of l.looks.slice(1)) if (!putOn(sum, l, { ...k, opacity: k.opacity / n }, "sum")) return null;
				const s = [0, 0, 0, 0];
				for (let i = 0; i < canvas.d.length; i += 4) {
					for (let c = 0; c < 4; c++) s[c] = sum.d[i + c];
					composite(canvas.d, i, s, l.blend);
				}
			}
		} else if (item.adjust) {
			const f = EFFECT[item.adjust.kind];
			const out = f ? f(canvas, item.adjust.settings, Math.min(canvas.width, canvas.height) / 1080, item.adjust.seconds, 1) : null;
			if (!out) return null;
			canvas.d.set(out.d);
		} else if (item.transition) {
			const t = item.transition;
			const f = MIXES[t.kind];
			if (!f) return null;
			const sides = [t.from, t.to].map((l) => {
				const side = blank(frame.width, frame.height);
				putOn(side, l, l.looks[0], "normal");
				return side;
			});
			const mixed = f(sides[0], sides[1], t.share, t.numbers);
			const s = [0, 0, 0, 0];
			for (let i = 0; i < canvas.d.length; i += 4) {
				for (let c = 0; c < 4; c++) s[c] = mixed.d[i + c];
				composite(canvas.d, i, s, "normal");
			}
		}
	}
	return canvas;
}

/**
 * A CSS gradient of opaque colours, as "CSS Images Level 3" defines it. The line of a linear one goes through the
 * middle, as long as the box is wide along its angle, 0 degrees pointing up and turning clockwise. A round one has
 * the farthest corner on its ellipse: half axes of the distances to the farthest sides times the root of 2.
 */
function gradient(canvas, css) {
	const inner = css.slice(css.indexOf("(") + 1, css.lastIndexOf(")")).split(",").map((s) => s.trim());
	const head = inner.shift();
	const angle = (parseFloat(head) * Math.PI) / 180;
	const [cx, cy] = (/at (\S+)% (\S+)%/.exec(head) ?? [0, 50, 50]).slice(1).map((share, i) => (share / 100) * [canvas.width, canvas.height][i]);
	const far = [Math.max(cx, canvas.width - cx) * Math.SQRT2, Math.max(cy, canvas.height - cy) * Math.SQRT2];
	const stops = inner.map((s) => {
		const [hex, at] = s.split(/\s+/);
		return { at: parseFloat(at) / 100, c: [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) };
	});
	const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
	const length = Math.abs(canvas.width * sin) + Math.abs(canvas.height * cos);
	for (let y = 0; y < canvas.height; y++)
		for (let x = 0; x < canvas.width; x++) {
			const t = css.startsWith("radial") ? Math.hypot((x + 0.5 - cx) / far[0], (y + 0.5 - cy) / far[1]) : ((x + 0.5 - canvas.width / 2) * sin - (y + 0.5 - canvas.height / 2) * cos) / length + 0.5;
			let n = 1;
			while (n < stops.length - 1 && stops[n].at < t) n++;
			const [a, b] = [stops[n - 1], stops[n]];
			const u = clamp01((t - a.at) / (b.at - a.at));
			const i = (y * canvas.width + x) * 4;
			for (let c = 0; c < 3; c++) canvas.d[i + c] = a.c[c] + (b.c[c] - a.c[c]) * u;
			canvas.d[i + 3] = 1;
		}
}

/** The picture a case has to give, as 8 bits a part and not multiplied, or nothing. */
export function expected(c) {
	if (c.noisy) return null;
	const out = drawn(c.frame);
	if (!out) return null;
	const data = new Uint8ClampedArray(out.d.length);
	for (let i = 0; i < data.length; i += 4) {
		const a = out.d[i + 3];
		// The card holds the multiplied colour in 8 bits, and the reader divides that.
		const a8 = Math.round(a * 255);
		for (let ch = 0; ch < 3; ch++) {
			const m8 = Math.round(clamp01(out.d[i + ch]) * 255);
			data[i + ch] = a8 > 0 && a8 < 255 ? Math.min(255, Math.round((m8 * 255) / a8)) : m8;
		}
		data[i + 3] = a8;
	}
	return { width: out.width, height: out.height, data };
}

export { blank, between, clamp01, smoothstep, curve, curvePoints, cubeLookup, readCube, cubeText };

// ---- Effects, masks and transitions, each from its definition in web/gpu/README.md ----

import { BLUR_SIGMA, KEY_BASE, KEY_BEGIN, KEY_EDGE, KEY_END, KEY_LEAN, KEY_LEAN_MOST, KEY_LEFT, KEY_RAMP, KEY_WEDGE } from "../../web/gpu/effects.js";
import { HEART, STAR } from "../../web/gpu/masks.js";

/** What a bell curve spreads when it is read at whole pixels only: the mean of the squared distance. */
function spreadOf(s) {
	let [weights, spread] = [1, 0];
	for (let i = 1; i <= 6; i++) {
		const w = 2 * Math.exp((-0.5 * i * i) / (s * s));
		weights += w;
		spread += w * i * i;
	}
	return spread / weights;
}

/**
 * A bell curve along one line, cut off at three sigmas. Past the picture its edge goes on. Below 1.2 pixels the
 * curve is one that spreads as much as `wanted` says when it is read at whole pixels: found by false position.
 */
function bellLine(p, wanted, across) {
	let sigma = wanted;
	if (wanted < 1.2) {
		let [a, b] = [wanted, 1.3];
		let [fa, fb] = [spreadOf(a) - wanted * wanted, spreadOf(b) - wanted * wanted];
		for (let i = 0; i < 60 && Math.abs(b - a) > 1e-7; i++) {
			const m = fa * fb < 0 && i % 2 ? b - (fb * (b - a)) / (fb - fa) : (a + b) / 2;
			const fm = spreadOf(m) - wanted * wanted;
			if (fa * fm <= 0) [b, fb] = [m, fm];
			else [a, fa] = [m, fm];
		}
		sigma = (a + b) / 2;
	}
	const reach = Math.ceil(sigma * 3);
	const weights = [];
	let sum = 0;
	for (let i = -reach; i <= reach; i++) {
		weights.push(Math.exp((-0.5 * i * i) / (sigma * sigma)));
		sum += weights[weights.length - 1];
	}
	const out = blank(p.width, p.height);
	const n = across ? p.width : p.height;
	const lines = across ? p.height : p.width;
	const step = across ? 4 : p.width * 4;
	for (let line = 0; line < lines; line++) {
		const first = across ? line * p.width * 4 : line * 4;
		for (let i = 0; i < n; i++) {
			for (let c = 0; c < 4; c++) {
				let v = 0;
				for (let k = -reach; k <= reach; k++) v += weights[k + reach] * p.d[first + Math.min(n - 1, Math.max(0, i + k)) * step + c];
				out.d[first + i * step + c] = v / sum;
			}
		}
	}
	return out;
}

export const blurredBy = (p, sigma) => (sigma < 0.01 ? p : bellLine(bellLine(p, sigma, true), sigma, false));

define({
	blur: (p, s, unit, seconds, scale) => blurredBy(p, s.intensity * BLUR_SIGMA * unit * scale),
});

function insidePoints(points, x, y, hw, hh) {
	let is = false;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const [ax, ay] = [points[j][0] * hw, points[j][1] * hh];
		const [bx, by] = [points[i][0] * hw, points[i][1] * hh];
		if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) is = !is;
	}
	return is;
}

/** How far a point is from a closed line through points, below 0 inside. */
function farFromPoints(points, x, y, hw, hh) {
	let best = Infinity;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const [ax, ay] = [points[j][0] * hw, points[j][1] * hh];
		const [ex, ey] = [points[i][0] * hw - ax, points[i][1] * hh - ay];
		const t = clamp01(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1));
		best = Math.min(best, Math.hypot(x - ax - ex * t, y - ay - ey * t));
	}
	return insidePoints(points, x, y, hw, hh) ? -best : best;
}

/** How far a point is from an ellipse, below 0 inside: the nearest point of the ellipse, found by halving. */
function farFromEllipse(x, y, a, b) {
	const [px, py] = [Math.abs(x), Math.abs(y)];
	// The nearest point is at an angle between 0 and a quarter turn where the line to it stands on the ellipse.
	let [lo, hi] = [0, Math.PI / 2];
	for (let i = 0; i < 40; i++) {
		const t = (lo + hi) / 2;
		const slope = (a * Math.cos(t) - px) * -a * Math.sin(t) + (b * Math.sin(t) - py) * b * Math.cos(t);
		if (slope < 0) lo = t;
		else hi = t;
	}
	const far = Math.hypot(a * Math.cos(lo) - px, b * Math.sin(lo) - py);
	return (px / a) ** 2 + (py / b) ** 2 <= 1 ? -far : far;
}

const DIAMOND = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const INSIDE = {
	rectangle: (x, y, hw, hh) => Math.abs(x) <= hw && Math.abs(y) <= hh,
	ellipse: (x, y, hw, hh) => (x / hw) ** 2 + (y / hh) ** 2 <= 1,
	diamond: (x, y, hw, hh) => Math.abs(x) / hw + Math.abs(y) / hh <= 1,
	star: (x, y, hw, hh) => insidePoints(STAR, x, y, hw, hh),
	heart: (x, y, hw, hh) => insidePoints(HEART, x, y, hw, hh),
	split: (x) => x >= 0,
	"cinematic-bars": (x, y, hw, hh) => Math.abs(x) <= hw && Math.abs(y) <= hh,
};
const box = (x, y, hw, hh) => {
	const [qx, qy] = [Math.abs(x) - hw, Math.abs(y) - hh];
	return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
};
const FAR = {
	rectangle: box,
	ellipse: farFromEllipse,
	diamond: (x, y, hw, hh) => farFromPoints(DIAMOND, x, y, hw, hh),
	star: (x, y, hw, hh) => farFromPoints(STAR, x, y, hw, hh),
	heart: (x, y, hw, hh) => farFromPoints(HEART, x, y, hw, hh),
	split: (x) => -x,
	// Bars: a box as wide as the layer, whose end is an edge only where it lies inside the layer.
	"cinematic-bars": (x, y, hw, hh, inLayer) => (inLayer(x < 0 ? -hw : hw, Math.min(hh, Math.max(-hh, y))) ? box(x, y, hw, hh) : Math.abs(y) - hh),
};
/**
 * How far a point is from a closed line through points when a line is drawn along it: the corners are pointed.
 * Where the nearest place is a corner, the two sides through it count as endless straight lines: outside, the
 * further one; inside, the nearer one. Elsewhere it is the plain distance.
 */
function farFromCorners(points, x, y, hw, hh) {
	const at = points.map(([px, py]) => [px * hw, py * hh]);
	const n = at.length;
	let turn = 0;
	for (let i = 0; i < n; i++) turn += at[i][0] * at[(i + 1) % n][1] - at[i][1] * at[(i + 1) % n][0];
	const isIn = insidePoints(points, x, y, hw, hh);
	let [best, corner] = [Infinity, -1];
	for (let i = 0; i < n; i++) {
		const [a, b] = [at[i], at[(i + 1) % n]];
		const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
		const t = ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1);
		const far = Math.hypot(x - a[0] - ex * clamp01(t), y - a[1] - ey * clamp01(t));
		if (far < best) [best, corner] = [far, t <= 0 ? i : t >= 1 ? (i + 1) % n : -1];
	}
	const plain = isIn ? -best : best;
	if (corner < 0) return plain;
	// Above 0 on the outer side of the line from `from` to `to`.
	const off = (from, to) => {
		const [ex, ey] = [to[0] - from[0], to[1] - from[1]];
		return ((turn > 0 ? -1 : 1) * (ex * (y - from[1]) - ey * (x - from[0]))) / Math.hypot(ex, ey);
	};
	const [one, two] = [off(at[(corner + n - 1) % n], at[corner]), off(at[corner], at[(corner + 1) % n])];
	if (!isIn && one >= 0 && two >= 0) return Math.max(one, two);
	if (isIn && one <= 0 && two <= 0) return Math.min(one, two);
	return plain;
}
/** The distance a line along a shape is drawn by. */
const LINE_FAR = {
	rectangle: (x, y, hw, hh) => Math.max(Math.abs(x) - hw, Math.abs(y) - hh),
	star: (x, y, hw, hh) => farFromCorners(STAR, x, y, hw, hh),
	heart: (x, y, hw, hh) => farFromCorners(HEART, x, y, hw, hh),
};
const ALIGN = { inside: -1, center: 0, outside: 1 };

/**
 * What a layer's masks leave of it. A hard edge without a line is counted from sixteen points a pixel. A soft
 * edge or a line is worked out from the distance to the shape at the middle of the pixel: the soft edge is
 * a pixel of the frame wide for each step, half on each side of the shape's edge, and rises as "smoothstep" does (a split
 * in a straight line); a line is a pixel wide for each step.
 */
define({}, (p, masks, unit, lies) => {
	if (masks.some((m) => !INSIDE[m.kind])) return null;
	const out = blank(p.width, p.height);
	const plain = masks.every((m) => !(m.settings.feather > 0) && !(m.settings.strokeWidth > 0));
	const line = [0, 0, 0, 0];
	// The layer's size, and a place of the picture as one from the layer's middle: `lies` says how it lies in it.
	const { width, height } = lies ?? p;
	const back = ((lies?.turn ?? 0) * Math.PI) / 180;
	const fromMiddle = (px, py) => {
		const [dx, dy] = [px - p.width / 2 - (lies?.x ?? 0), py - p.height / 2 - (lies?.y ?? 0)];
		return [(dx * Math.cos(back) + dy * Math.sin(back)) * (lies?.scaleX < 0 ? -1 : 1), (dy * Math.cos(back) - dx * Math.sin(back)) * (lies?.scaleY < 0 ? -1 : 1)];
	};
	/** How much of a pixel around a place lies on the layer: past it no shape goes on. */
	const onLayer = (px, py) => {
		if (!lies) return 1;
		const [dx, dy] = fromMiddle(px, py);
		return clamp01(0.5 - Math.max(Math.abs(dx) - width / 2, Math.abs(dy) - height / 2));
	};
	for (let y = 0; y < p.height; y++)
		for (let x = 0; x < p.width; x++) {
			const there = onLayer(x + 0.5, y + 0.5);
			let keep = 1;
			line[0] = line[1] = line[2] = line[3] = 0;
			masks.forEach((m, at) => {
				const s = m.settings;
				const hw = ((m.kind === "cinematic-bars" ? 1 : (s.width ?? 1)) * width) / 2;
				const hh = ((s.height ?? 1) * height) / 2;
				const soft = (s.feather ?? 0) * unit;
				const turn = ((s.rotation ?? 0) * Math.PI) / 180;
				const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
				const local = (px, py) => {
					const [fromX, fromY] = fromMiddle(px, py);
					const dx = fromX - s.centerX * width;
					const dy = fromY - s.centerY * height;
					return [dx * cos + dy * sin, dy * cos - dx * sin];
				};
				// Whether a point of the mask's own space lies inside the layer, half a pixel off its border.
				const inLayer = (mx, my) =>
					Math.abs(mx * cos - my * sin + s.centerX * width) < width / 2 - 0.5 && Math.abs(mx * sin + my * cos + s.centerY * height) < height / 2 - 0.5;
				let cover;
				if (plain) {
					let n = 0;
					for (let j = 0; j < 4; j++)
						for (let i = 0; i < 4; i++) {
							const [lx, ly] = local(x + (i + 0.5) / 4, y + (j + 0.5) / 4);
							if (INSIDE[m.kind](lx, ly, hw, hh)) n++;
						}
					cover = n / 16;
				} else {
					const [lx, ly] = local(x + 0.5, y + 0.5);
					const d = FAR[m.kind](lx, ly, hw, hh, inLayer);
					if (!(soft > 0)) cover = clamp01(0.5 - d);
					else if (m.kind === "split") cover = clamp01(0.5 - d / soft);
					else cover = 1 - smoothstep(-soft / 2, soft / 2, d);
					const wide = (s.strokeWidth ?? 0) * unit;
					if (wide > 0) {
						const along = LINE_FAR[m.kind] ? LINE_FAR[m.kind](lx, ly, hw, hh) : d;
						const stroke = there * clamp01(wide / 2 + 0.5 - Math.abs(along - ((ALIGN[s.strokeAlign] ?? 0) * wide) / 2));
						const c = [1, 3, 5].map((i) => parseInt(s.strokeColor.slice(i, i + 2), 16) / 255);
						for (let k = 0; k < 3; k++) line[k] = c[k] * stroke + line[k] * (1 - stroke);
						line[3] = stroke + line[3] * (1 - stroke);
					}
				}
				cover *= there;
				if (s.inverted) cover = 1 - cover;
				if (at === 0) keep = m.mode === "subtract" ? 1 - cover : cover;
				else if (m.mode === "subtract") keep *= 1 - cover;
				else if (m.mode === "intersect") keep *= cover;
				else keep = keep + cover - keep * cover;
			});
			const i = (y * p.width + x) * 4;
			for (let c = 0; c < 4; c++) out.d[i + c] = line[c] + p.d[i + c] * keep * (1 - line[3]);
		}
	return out;
});

/** `f` on each colour of a picture, not multiplied by its opacity while `f` sees it. */
function eachColor(p, f) {
	const out = blank(p.width, p.height);
	for (let i = 0; i < p.d.length; i += 4) {
		const a = p.d[i + 3];
		if (a <= 0) continue;
		const c = f([p.d[i] / a, p.d[i + 1] / a, p.d[i + 2] / a]);
		for (let k = 0; k < 3; k++) out.d[i + k] = clamp01(c[k]) * a;
		out.d[i + 3] = a;
	}
	return out;
}

const table = readCube(cubeText(17));

define({
	// Each colour through its own curve, then through the one of all three.
	curves: (p, s) => {
		const all = curve(curvePoints(s.master));
		const own = [s.red, s.green, s.blue].map((text) => curve(curvePoints(text)));
		return eachColor(p, (c) => c.map((v, k) => all(clamp01(own[k](clamp01(v))))));
	},
	// The colour between the eight nearest points of the table, mixed with the picture by the strength.
	lut: (p, s) =>
		eachColor(p, (c) => {
			const to = cubeLookup(table, c[0], c[1], c[2]);
			return c.map((v, k) => v + (to[k] - v) * (s.strength / 100));
		}),
});

// ---- The other effects ----

const LUMA = [0.2126, 0.7152, 0.0722];
const luma = (c) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** A new picture of the size of `p`: `f` fills in the four numbers of each pixel. */
function eachPixel(p, f) {
	const out = blank(p.width, p.height);
	const o = [0, 0, 0, 0];
	for (let y = 0; y < p.height; y++)
		for (let x = 0; x < p.width; x++) {
			f(x, y, o, (y * p.width + x) * 4);
			out.d.set(o, (y * p.width + x) * 4);
		}
	return out;
}
/** The colour of a picture at a share of its width and height. */
const at = (p, u, v, o) => between(p, u * p.width, v * p.height, o);
/** A place past a picture's edge, as the place in its mirror image. */
const mirrored = (u) => 1 - Math.abs(1 - (Math.abs(u) - 2 * Math.floor(Math.abs(u) / 2)));

define({
	// Brightness doubles the light for each step of 100, temperature and tint move red, blue and green by a fifth
	// at most; then contrast around the middle grey, then saturation around the luma.
	"color-adjust": (p, s) =>
		eachColor(p, (c) => {
			const gain = 2 ** (s.brightness / 100);
			const v = [c[0] * gain * (1 + 0.002 * s.temperature), c[1] * gain * (1 - 0.002 * s.tint), c[2] * gain * (1 - 0.002 * s.temperature)].map((x) => (x - 0.5) * (1 + s.contrast / 100) + 0.5);
			const y = luma(v);
			return v.map((x) => y + (x - y) * (1 + s.saturation / 100));
		}),
	"black-white": (p, s) =>
		eachColor(p, (c) => {
			const y = (luma(c) - 0.5) * (1 + s.contrast / 100) + 0.5;
			return c.map((v) => v + (y - v) * (s.intensity / 100));
		}),
	vignette: (p, s) => {
		const from = 0.5 - 0.45 * (s.size / 100);
		return eachPixel(p, (x, y, o, i) => {
			const keep = 1 - smoothstep(from, from + 0.45, Math.hypot((x + 0.5) / p.width - 0.5, (y + 0.5) / p.height - 0.5)) * (s.intensity / 100);
			for (let c = 0; c < 3; c++) o[c] = p.d[i + c] * keep;
			o[3] = p.d[i + 3];
		});
	},
	// What of an old film is no chance: faded colours, and edges the lamp lights less.
	"old-film": (p, s) => {
		if (s.wear > 0) return null;
		const k = s.intensity / 100;
		return eachPixel(p, (x, y, o, i) => {
			const a = p.d[i + 3];
			o[3] = a;
			o[0] = o[1] = o[2] = 0;
			if (a <= 0) return;
			const c = [p.d[i] / a, p.d[i + 1] / a, p.d[i + 2] / a];
			const l = luma(c);
			const warm = [0.07 + 0.95 * l, 0.055 + 0.83 * l, 0.035 + 0.64 * l];
			const lit = 1 - 0.35 * k * smoothstep(0.6, 1.5, Math.hypot(((x + 0.5) / p.width) * 2 - 1, ((y + 0.5) / p.height) * 2 - 1));
			for (let n = 0; n < 3; n++) o[n] = clamp01((c[n] + (warm[n] - c[n]) * 0.85 * k) * lit) * a;
		});
	},
	// What is brighter than the threshold, blurred, laid on as "screen" does.
	glow: (p, s, unit) => {
		const th = s.threshold / 100;
		const lit = eachPixel(p, (x, y, o, i) => {
			const a = p.d[i + 3];
			const over = a > 0 ? clamp01((luma([p.d[i] / a, p.d[i + 1] / a, p.d[i + 2] / a]) - th) / Math.max(1 - th, 1e-4)) : 0;
			for (let c = 0; c < 4; c++) o[c] = p.d[i + c] * over;
		});
		const soft = blurredBy(lit, s.radius * unit);
		return eachPixel(p, (x, y, o, i) => {
			for (let c = 0; c < 4; c++) {
				const b = Math.min(1, soft.d[i + c] * (s.intensity / 50));
				o[c] = p.d[i + c] + b - p.d[i + c] * b;
			}
		});
	},
	// The picture plus its difference from itself blurred.
	sharpen: (p, s, unit) => {
		const soft = blurredBy(p, s.radius * unit);
		return eachPixel(p, (x, y, o, i) => {
			const a = p.d[i + 3];
			const b = Math.max(soft.d[i + 3], 1e-4);
			for (let c = 0; c < 3; c++) {
				const v = a > 0 ? p.d[i + c] / a : 0;
				o[c] = clamp01(v + (v - soft.d[i + c] / b) * (s.intensity / 50)) * a;
			}
			o[3] = a;
		});
	},
	// Blocks from the middle of the picture, each in the mean colour of what it covers.
	pixelate: (p, s, unit) => {
		if (!(s.size > 1)) return p;
		const block = s.size * unit;
		// The mean along one line: of each stretch, by the share of each pixel that lies in it.
		const means = (q, across) => {
			const n = across ? q.width : q.height;
			const out = blank(q.width, q.height);
			const step = across ? 4 : q.width * 4;
			for (let line = 0; line < (across ? q.height : q.width); line++) {
				const first = across ? line * q.width * 4 : line * 4;
				for (let b = Math.floor(-n / 2 / block); b * block < n / 2; b++) {
					const lo = Math.max(0, n / 2 + b * block);
					const hi = Math.min(n, n / 2 + (b + 1) * block);
					const sum = [0, 0, 0, 0];
					for (let i = Math.floor(lo); i < hi; i++) {
						const share = Math.min(hi, i + 1) - Math.max(lo, i);
						for (let c = 0; c < 4; c++) sum[c] += q.d[first + i * step + c] * share;
					}
					for (let i = Math.floor(lo); i < hi; i++) if (i + 0.5 >= lo && i + 0.5 < hi) for (let c = 0; c < 4; c++) out.d[first + i * step + c] = sum[c] / (hi - lo);
				}
			}
			return out;
		};
		return means(means(p, true), false);
	},
	mirror: (p, s) => {
		const k = s.position / 100;
		return eachPixel(p, (x, y, o) => {
			let u = (x + 0.5) / p.width;
			let v = (y + 0.5) / p.height;
			if ((s.side === "left" || s.side === "quarter") && u > k) u = 2 * k - u;
			if (s.side === "right" && u < k) u = 2 * k - u;
			if ((s.side === "top" || s.side === "quarter") && v > k) v = 2 * k - v;
			if (s.side === "bottom" && v < k) v = 2 * k - v;
			at(p, mirrored(u), mirrored(v), o);
		});
	},
	// Turned and made larger about the middle of the whole picture, then moved; sixteen pixels by the Catmull-Rom curve.
	steady: (p, { x: ax = 0, y: down = 0, turn = 0, scale: larger = 1 }) => {
		const by = (turn * Math.PI) / 180;
		const [cos, sin] = [Math.cos(by) / larger, Math.sin(by) / larger];
		const weights = (t) => [t * (-0.5 + t * (1 - 0.5 * t)), 1 + t * t * (1.5 * t - 2.5), t * (0.5 + t * (2 - 1.5 * t)), t * t * (0.5 * t - 0.5)];
		return eachPixel(p, (x, y, o) => {
			const [dx, dy] = [x + 0.5 - p.width / 2 - ax * p.width, y + 0.5 - p.height / 2 - down * p.height];
			const [u, v] = [p.width / 2 + dx * cos + dy * sin, p.height / 2 + dy * cos - dx * sin];
			const cover = clamp01(Math.min(u, p.width - u) * larger + 0.5) * clamp01(Math.min(v, p.height - v) * larger + 0.5);
			const [i, j] = [Math.floor(u - 0.5), Math.floor(v - 0.5)];
			const [across, along] = [weights(u - 0.5 - i), weights(v - 0.5 - j)];
			o.fill(0);
			for (let b = 0; b < 4; b++)
				for (let a = 0; a < 4; a++) {
					const [c, r] = [Math.max(0, Math.min(p.width - 1, i - 1 + a)), Math.max(0, Math.min(p.height - 1, j - 1 + b))];
					for (let k = 0; k < 4; k++) o[k] += across[a] * along[b] * p.d[(r * p.width + c) * 4 + k];
				}
			o[3] = clamp01(o[3]);
			for (let k = 0; k < 3; k++) o[k] = Math.max(0, Math.min(o[3], o[k]));
			for (let k = 0; k < 4; k++) o[k] *= cover;
		});
	},
	// What is kept lies over the whole picture of the file, of which `part` shows.
	cutout: (p, s, unit, seconds, scale, part) => {
		const kept = source(s.mask);
		const one = [0, 0, 0, 0];
		return eachPixel(p, (x, y, o, i) => {
			between(kept, (part[0] + ((x + 0.5) / p.width) * part[2]) * kept.width, (part[1] + ((y + 0.5) / p.height) * part[3]) * kept.height, one);
			const share = 0.2126 * one[0] + 0.7152 * one[1] + 0.0722 * one[2];
			for (let c = 0; c < 4; c++) o[c] = p.d[i + c] * share;
		});
	},
	// A box, in shares of the whole picture of the file, is filled from what lies around it, or with its own means.
	erase: (p, s, unit, seconds, scale, part) => {
		const side = (at, whole, from, share, n) => Math.round(((at + whole / 2 - from) / share) * n);
		const [left, right] = [-s.width, s.width].map((w) => side(s.x, w, part[0], part[2], p.width));
		const [top, bottom] = [-s.height, s.height].map((h) => side(s.y, h, part[1], part[3], p.height));
		const isIn = (x, y) => x >= left && x < right && y >= top && y < bottom;
		if (s.plate) {
			const [behind, one] = [source(s.plate), [0, 0, 0, 0]];
			return eachPixel(p, (x, y, o, i) => {
				o.splice(0, 4, ...p.d.subarray(i, i + 4));
				if (!isIn(x, y)) return;
				between(behind, (part[0] + ((x + 0.5) / p.width) * part[2]) * behind.width, (part[1] + ((y + 0.5) / p.height) * part[3]) * behind.height, one);
				for (let c = 0; c < 3 && one[3] > 0; c++) o[c] = (one[c] / one[3]) * o[3];
			});
		}
		if (s.fill === "around" || s.fill === "behind")
			return eachPixel(p, (x, y, o, i) => {
				o.splice(0, 4, ...p.d.subarray(i, i + 4));
				if (!isIn(x, y)) return;
				const sum = [0, 0, 0, 0];
				for (const [u, v] of [[left - 2, y], [right + 1, y], [x, top - 2], [x, bottom + 1]]) {
					if (u < 0 || v < 0 || u >= p.width || v >= p.height) continue;
					const near = 1 / Math.hypot(u - x, v - y);
					for (let c = 0; c < 4; c++) sum[c] += near * p.d[(v * p.width + u) * 4 + c];
				}
				for (let c = 0; c < 3 && sum[3] > 0; c++) o[c] = (sum[c] / sum[3]) * o[3];
			});
		// The box by itself; what lies outside of the picture is nothing, and counts for nothing in a mean.
		const box = eachPixel(blank(right - left, bottom - top), (x, y, o) => {
			const is = x + left >= 0 && y + top >= 0 && x + left < p.width && y + top < p.height;
			const from = ((y + top) * p.width + x + left) * 4;
			o.splice(0, 4, ...(is ? p.d.subarray(from, from + 4) : [0, 0, 0, 0]));
		});
		const quarter = Math.min(box.width, box.height) / 4;
		let fill;
		if (s.fill === "pixelate") fill = EFFECT.pixelate(box, { size: quarter }, 1);
		else {
			// Room of nothing around it, so that the curve finds nothing there.
			const room = Math.ceil(quarter * 3) + 1;
			const wide = blank(box.width + 2 * room, box.height + 2 * room);
			for (let y = 0; y < box.height; y++) wide.d.set(box.d.subarray(y * box.width * 4, (y + 1) * box.width * 4), ((y + room) * wide.width + room) * 4);
			const soft = blurredBy(wide, quarter);
			fill = eachPixel(box, (x, y, o) => {
				const from = ((y + room) * wide.width + x + room) * 4;
				o.splice(0, 4, ...soft.d.subarray(from, from + 4));
			});
		}
		return eachPixel(p, (x, y, o, i) => {
			o.splice(0, 4, ...p.d.subarray(i, i + 4));
			const from = ((y - top) * box.width + x - left) * 4;
			if (isIn(x, y) && fill.d[from + 3] > 0) for (let c = 0; c < 3; c++) o[c] = (fill.d[from + c] / fill.d[from + 3]) * o[3];
		});
	},
	// Red from one side, blue from the other, green from here.
	"rgb-split": (p, s, unit) => {
		const turn = (s.angle * Math.PI) / 180;
		const dx = Math.cos(turn) * s.distance * unit;
		const dy = Math.sin(turn) * s.distance * unit;
		const r = [0, 0, 0, 0];
		const b = [0, 0, 0, 0];
		return eachPixel(p, (x, y, o, i) => {
			between(p, x + 0.5 - dx, y + 0.5 - dy, r);
			between(p, x + 0.5 + dx, y + 0.5 + dy, b);
			o[0] = r[0];
			o[1] = p.d[i + 1];
			o[2] = b[2];
			o[3] = Math.max(p.d[i + 3], r[3], b[3]);
		});
	},
	// A part of the picture around a point, over all of it. It gets there slowly at both ends, in `ease` seconds.
	zoom: (p, s, unit, seconds) => {
		const most = Math.max(s.amount, 100) / 100;
		const t = s.ease > 0 && seconds !== undefined && seconds !== null ? clamp01(seconds / s.ease) : 1;
		const times = 1 + (most - 1) * t * t * (3 - 2 * t);
		if (times <= 1) return p;
		const cx = (s.centerX / 100) * (1 - 1 / times);
		const cy = (s.centerY / 100) * (1 - 1 / times);
		return eachPixel(p, (x, y, o) => between(p, (cx + (x + 0.5) / p.width / times) * p.width, (cy + (y + 0.5) / p.height / times) * p.height, o));
	},
});

// ---- Transitions: A goes, B comes ----

import { MEASURED } from "../../web/gpu/transitions.js";

function mixOf(a, f) {
	const out = blank(a.width, a.height);
	const o = [0, 0, 0, 0];
	for (let y = 0; y < a.height; y++)
		for (let x = 0; x < a.width; x++) {
			f((x + 0.5) / a.width, (y + 0.5) / a.height, o);
			out.d.set(o, (y * a.width + x) * 4);
		}
	return out;
}
const lerp = (a, b, k, o) => {
	for (let c = 0; c < 4; c++) o[c] = a[c] + (b[c] - a[c]) * k;
};
const A4 = [0, 0, 0, 0];
const B4 = [0, 0, 0, 0];

/** One point of the turning box: see the README. */
function boxAt(a, b, u, v, share, o) {
	const tall = a.height / a.width;
	const turn = smoothstep(0, 1, share) * (Math.PI / 2);
	const front = MEASURED.cubeFar * Math.max(1, tall);
	const swing = Math.sin(share * Math.PI);
	const zoom = front / (1 + MEASURED.cubeBack * swing);
	const sx = (u - 0.5) / zoom;
	const sy = ((v - 0.5) * tall) / zoom;
	o[0] = o[1] = o[2] = o[3] = 0;
	for (let side = 0; side < 2; side++) {
		const a0 = turn - Math.PI / 4 + ((side - 1) * Math.PI) / 2;
		const cx = Math.SQRT1_2 * Math.sin(a0);
		const cz = -Math.SQRT1_2 * Math.cos(a0);
		const rx = Math.SQRT1_2 * Math.cos(a0) - cx;
		const rz = Math.SQRT1_2 * Math.sin(a0) - cz;
		// The side that faces away is behind the other.
		if ((cx + rx / 2) * -cx + (cz + rz / 2) * (-(front + 0.5) - cz) <= 0) continue;
		const along = (sx * (front + 0.5 + cz) - cx) / (rx - sx * rz);
		if (!(along >= 0 && along <= 1)) continue;
		let up = (sy * (front + 0.5 + cz + along * rz)) / tall + 0.5;
		if (up < 0) continue;
		let glint = 1;
		if (up > 1) {
			const under = up - 1 - MEASURED.cubeFloor;
			if (under < 0) continue;
			up = 1 - under;
			if (under > 1) continue;
			glint = MEASURED.cubeGlint * (1 - under) ** 2 * Math.min(6 * swing, 1);
		}
		at(side ? a : b, along, up, o);
		const shade = 0.5 + 0.5 * (side ? Math.cos(turn) : Math.sin(turn));
		for (let c = 0; c < 3; c++) o[c] *= shade * glint;
		o[3] *= glint;
		return;
	}
}

define({}, null, {
	fade: (a, b, share) => mixOf(a, (u, v, o) => lerp(at(a, u, v, A4), at(b, u, v, B4), share, o)),
	// An edge that travels the way the first two numbers say, as soft as the third.
	wipe: (a, b, share, n) =>
		mixOf(a, (u, v, o) => {
			const soft = Math.max(n[2], 1e-5);
			const edge = share * (1 + soft);
			lerp(at(b, u, v, B4), at(a, u, v, A4), smoothstep(edge - soft, edge, (u - 0.5) * n[0] + (v - 0.5) * n[1] + 0.5), o);
		}),
	// A circle around the middle that reaches the corners: it opens on what comes or closes on what goes.
	circle: (a, b, share, n) =>
		mixOf(a, (u, v, o) => {
			const far = Math.hypot((u - 0.5) * a.width, (v - 0.5) * a.height) / (0.5 * Math.hypot(a.width, a.height));
			const soft = Math.max(n[1], 1e-5);
			at(a, u, v, A4);
			at(b, u, v, B4);
			if (n[0] > 0.5) {
				const edge = share * (1 + soft);
				lerp(B4, A4, smoothstep(edge - soft, edge, far), o);
			} else {
				const edge = (1 - share) * (1 + soft);
				lerp(A4, B4, smoothstep(edge - soft, edge, far), o);
			}
		}),
	// A smear towards a point that travels from the left quarter to the right one, heaviest in its middle.
	"cross-zoom": (a, b, share, n) => {
		const reach = n[0] * Math.sin(share * Math.PI) ** 2;
		const k = share < 0.5 ? 0.5 * 2 ** (20 * share - 10) : 1 - 0.5 * 2 ** (10 - 20 * share);
		const taps = reach > 0 ? 96 : 1;
		return mixOf(a, (u, v, o) => {
			o[0] = o[1] = o[2] = o[3] = 0;
			let weight = 0;
			for (let i = 0; i < taps; i++) {
				const t = (i + 0.5) / taps;
				const w = taps === 1 ? 1 : 4 * (t - t * t);
				const uu = u + (0.25 + 0.5 * share - u) * reach * t;
				const vv = v + (0.5 - v) * reach * t;
				at(a, uu, vv, A4);
				at(b, uu, vv, B4);
				for (let c = 0; c < 4; c++) o[c] += (A4[c] + (B4[c] - A4[c]) * k) * w;
				weight += w;
			}
			for (let c = 0; c < 4; c++) o[c] /= weight;
		});
	},
	// The whole picture jumps, each colour its own share of the way, less and less.
	glitch: (a, b, share) => {
		const [across, down] = [1200, 3500].map((pace) => ((Math.floor(share * pace) / 64) % 1) - 0.5).map((beat) => beat * 0.3 * (1 - share) * smoothstep(0, 0.05, share));
		const part = [0, 0, 0, 0];
		return mixOf(a, (u, v, o) => {
			[0.2, 0.3, 0.5].forEach((way, k) => {
				lerp(at(a, u + across * way, v + down * way, A4), at(b, u + across * way, v + down * way, B4), share, part);
				o[k] = part[k];
				if (k === 1) o[3] = part[3];
			});
		});
	},
	// Blocks from the middle, largest half-way, in fifty steps of size.
	pixelize: (a, b, share, n) => {
		const block = n[0] * 0.2 * (Math.ceil(Math.min(share, 1 - share) * 50 - 1e-4) / 50) * Math.min(a.width, a.height);
		const middle = (v, size) => (block > 1 ? ((Math.floor((v * size - size / 2) / block) + 0.5) * block + size / 2) / size : v);
		return mixOf(a, (u, v, o) => lerp(at(a, middle(u, a.width), middle(v, a.height), A4), at(b, middle(u, b.width), middle(v, b.height), B4), share, o));
	},
	// Rings push the picture that goes; the one that comes fades in still.
	ripple: (a, b, share, n) =>
		mixOf(a, (u, v, o) => {
			const far = Math.hypot((u - 0.5) * a.width, (v - 0.5) * a.height) / Math.min(a.width, a.height);
			const push = (Math.sin(share * (MEASURED.rippleRings * far - MEASURED.rippleSpeed)) + 0.5) * n[0] * MEASURED.ripplePush * smoothstep(0, 0.2, share);
			lerp(at(a, mirrored(u + (u - 0.5) * push), mirrored(v + (v - 0.5) * push), A4), at(b, u, v, B4), smoothstep(0.2, 1, share), o);
		}),
	// A wipe that draws each picture smaller towards the middle, by as much as it is not there.
	warp: (a, b, share, n) =>
		mixOf(a, (u, v, o) => {
			const soft = Math.max(n[2], 1e-5);
			const edge = share * (1 + soft);
			const t = smoothstep(edge - soft, edge, (u - 0.5) * n[0] + (v - 0.5) * n[1] + 0.5);
			lerp(at(b, 0.5 + (u - 0.5) * (1 - t), 0.5 + (v - 0.5) * (1 - t), B4), at(a, 0.5 + (u - 0.5) * t, 0.5 + (v - 0.5) * t, A4), t, o);
		}),
	// The turning box, from sixteen points a pixel.
	cube: (a, b, share) =>
		mixOf(a, (u, v, o) => {
			const sum = [0, 0, 0, 0];
			for (let j = 0; j < 4; j++)
				for (let i = 0; i < 4; i++) {
					boxAt(a, b, u + ((i + 0.5) / 4 - 0.5) / a.width, v + ((j + 0.5) / 4 - 0.5) / a.height, share, A4);
					for (let c = 0; c < 4; c++) sum[c] += A4[c] / 16;
				}
			for (let c = 0; c < 4; c++) o[c] = sum[c];
		}),
});

// ---- The key ----

const hex = (text) => [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255);
/** Luma and the two colour differences of Rec. 709. */
const ycc = (c) => {
	const y = luma(c);
	return [y, (c[2] - y) / 1.8556, (c[0] - y) / 1.5748];
};

define({
	// What is far enough from the screen's colour stays: see the README for how far a colour is.
	"green-screen": (p, s, unit) => {
		const screen = hex(s.color);
		const k = ycc(screen);
		const n = Math.max(k[1] * k[1] + k[2] * k[2], 1e-6);
		/** A colour's chroma along the screen's and across it, and its luma. */
		const parts = (c) => {
			const q = ycc(c);
			return [(q[1] * k[1] + q[2] * k[2]) / n, (q[2] * k[1] - q[1] * k[2]) / n, q[0]];
		};
		const cut = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
		const near = [0, 0, 0, 0];
		const tap = [0, 0, 0, 0];
		const begin = KEY_BASE + s.similarity / KEY_BEGIN;
		const ramp = Math.max((s.softness / KEY_RAMP) * (KEY_END - begin), 1e-4);
		return eachPixel(p, (x, y, o, i) => {
			const a = p.d[i + 3];
			o[0] = o[1] = o[2] = o[3] = 0;
			if (a <= 0) return;
			// What stays is judged on the softened picture: the mean of four places half a step away.
			near.fill(0);
			for (const [dx, dy] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) {
				between(p, x + 0.5 + dx * unit, y + 0.5 + dy * unit, tap);
				for (let ch = 0; ch < 4; ch++) near[ch] += tap[ch] / 4;
			}
			const soft = near[3] > 0 ? parts([near[0] / near[3], near[1] / near[3], near[2] / near[3]]) : parts([0, 0, 0]);
			const far = 1 - soft[0] + Math.sqrt(n) * (soft[2] - k[0]) + Math.abs(soft[1]) / 2;
			const stays = clamp01((far - begin) / ramp);
			if (s.showMask) {
				o[0] = o[1] = o[2] = stays * a;
				o[3] = a;
				return;
			}
			// The screen's part of the pixel is taken out; with spill, as much as the colour leans to the screen's.
			const c = [p.d[i] / a, p.d[i + 1] / a, p.d[i + 2] / a];
			const [along, across] = parts(c);
			const leans = Math.max(along + KEY_LEAN * cut(-across, 0, KEY_LEAN_MOST), 0) * cut((along - Math.abs(across) / KEY_WEDGE) / KEY_EDGE, 0, 1);
			const out = cut(1 - stays + (leans - (1 - stays)) * (s.spill / 100), 0, 1);
			const gain = stays / Math.max(1 - out, Math.min(stays, KEY_LEFT), 1e-6);
			for (let ch = 0; ch < 3; ch++) o[ch] = cut(gain * (c[ch] - out * screen[ch]), 0, stays) * a;
			o[3] = a * stays;
		});
	},
});
