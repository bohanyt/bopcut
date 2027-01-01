// Masks: the numbers the mask shader reads, the shapes that are lines of points, and the shapes that are drawn
// first (a text, a free line) and then measured into a distance.

import { colorInto } from "./color.js";
import { field } from "./effects.js";
import { COLOR, E, FLOAT } from "./passes.js";

/** The most masks one layer can have, and the most of them that are drawn shapes. */
export const MOST_MASKS = 15;
export const MOST_DRAWN = 3;

const KINDS = { rectangle: 0, ellipse: 1, diamond: 2, star: 3, heart: 4, split: 5, "cinematic-bars": 6 };
const MODES = { add: 0, subtract: 1, intersect: 2 };
const ALIGN = { inside: -1, center: 0, outside: 1 };

/**
 * Pixels, where the short side has 1,080, for each step of `feather` and of `strokeWidth`: the width of the
 * soft edge from nothing to all, and the width of the line.
 */
export const FEATHER = 2;
export const LINE = 2;

/** A star of five points in a box from -1 to 1: its points touch the box's circle, and the dents lie at `dent` of that. */
function star(dent) {
	const out = [];
	for (let i = 0; i < 10; i++) {
		const turn = (i * Math.PI) / 5 - Math.PI / 2;
		const far = i % 2 ? dent : 1;
		out.push([Math.cos(turn) * far, Math.sin(turn) * far]);
	}
	return out;
}

/**
 * The right half of a heart in a box from -1 to 1, from its notch over the top and down to its tip. Measured:
 * these points lie within a pixel of the heart the editor before this one drew 244 pixels wide.
 */
const HEART_HALF = [
	[0, -0.4757], [0.1266, -0.5642], [0.2639, -0.6441], [0.4059, -0.7031], [0.5108, -0.724], [0.5633, -0.724], [0.6142, -0.7135],
	[0.6574, -0.6927], [0.6806, -0.6753], [0.7145, -0.6337], [0.733, -0.592], [0.75, -0.4809], [0.7407, -0.3698], [0.7068, -0.2344],
	[0.6389, -0.0677], [0.5524, 0.092], [0.4352, 0.2656], [0.3364, 0.3906], [0.1759, 0.5642], [0, 0.7257],
];

/** Measured: the dents of the star lie at 0.45 of its points. */
export const STAR = star(0.45);
export const HEART = [...HEART_HALF, ...HEART_HALF.slice(1, -1).reverse().map(([x, y]) => [-x, y])];

const points = [...STAR, ...HEART];
export const MASK_WGSL = /* wgsl */ `
const STAR_AT = 0;
const STAR_N = ${STAR.length};
const HEART_AT = ${STAR.length};
const HEART_N = ${HEART.length};
const SHAPES = array<vec2f, ${points.length}>(${points.map(([x, y]) => `vec2f(${x.toFixed(6)}, ${y.toFixed(6)})`).join(", ")});
`;

const stroke = new Float32Array(4);
const found = new Array(MOST_MASKS).fill(null);

/**
 * Writes the numbers of a layer's masks for the pass that follows, and answers how many it wrote. `width` and
 * `height` are the picture the pass draws, `layerWidth` and `layerHeight` the layer inside it, all in the same
 * pixels; `unit` is how many of them one "px" is. `drawn` gets the pictures of drawn shapes, in the order of B,
 * C and D. `lies` says how the layer lies in the picture when it is not upright in the middle of it: `x`, `y`, `turn`
 * in degrees, and how many of its pixels one of the picture is, `across` and `down`, below 0 where it is mirrored.
 */
export function setMasks(stage, masks, width, height, layerWidth, layerHeight, unit, shapes, drawn, lies = null) {
	let n = 0;
	let pictures = 0;
	drawn[0] = drawn[1] = drawn[2] = null;
	// Drawn shapes first: making one takes passes of its own, which must not fall between these numbers.
	for (let i = 0; i < masks.length && i < MOST_MASKS; i++) {
		found[i] = KINDS[masks[i].kind] === undefined && pictures < MOST_DRAWN ? shapes.of(masks[i], layerWidth, layerHeight, unit) : null;
		if (found[i]) pictures++;
	}
	pictures = 0;
	for (let i = 0; i < masks.length && i < MOST_MASKS; i++) {
		const m = masks[i];
		const s = m.settings;
		let kind = KINDS[m.kind];
		// Bars reach across the whole layer. `scale` only counts for the shapes without a width: a text, a free shape.
		let halfWidth = ((m.kind === "cinematic-bars" ? 1 : (s.width ?? 1)) * layerWidth) / 2;
		let halfHeight = ((s.height ?? 1) * layerHeight) / 2;
		if (kind === undefined) {
			const shape = found[i];
			if (!shape) continue;
			kind = 7 + pictures;
			drawn[pictures++] = shape.entry;
			halfWidth = shape.width / 2;
			halfHeight = shape.height / 2;
		}
		const turn = ((s.rotation ?? 0) * Math.PI) / 180;
		const at = 4 + 4 * n;
		stage.set(at, (s.centerX ?? 0) * layerWidth, (s.centerY ?? 0) * layerHeight, halfWidth, halfHeight);
		stage.set(at + 1, Math.cos(turn), Math.sin(turn), (s.feather ?? 0) * FEATHER * unit, kind);
		stage.set(at + 2, MODES[m.mode] ?? 0, s.inverted ? 1 : 0, (s.strokeWidth ?? 0) * LINE * unit, ALIGN[s.strokeAlign] ?? 0);
		colorInto(stroke, s.strokeColor);
		stage.set(at + 3, stroke[0] * stroke[3], stroke[1] * stroke[3], stroke[2] * stroke[3], stroke[3]);
		n++;
	}
	stage.set(0, width, height, n);
	stage.set(1, layerWidth, layerHeight);
	const by = ((lies?.turn ?? 0) * Math.PI) / 180;
	stage.set(2, Math.cos(by), Math.sin(by), lies?.across ?? 1, lies?.down ?? 1);
	stage.set(3, lies?.x ?? width / 2, lies?.y ?? height / 2, lies ? 1 : 0);
	return n;
}

/**
 * The drawn shapes: each is drawn once with the page's own canvas, measured into a distance, and kept until
 * no frame has asked for it for a while.
 */
export class Shapes {
	constructor(stage) {
		this.stage = stage;
		this.kept = new Map();
		/** Another number when letters may look different: a font came. */
		this.fonts = 0;
	}

	#key(m, layerWidth, layerHeight, unit) {
		const s = m.settings;
		return `${m.kind}|${m.kind === "text" ? this.fonts : 0}|${s.content ?? ""}|${s.fontFamily ?? ""}|${s.fontWeight ?? ""}|${s.fontStyle ?? ""}|${s.fontSize ?? ""}|${JSON.stringify(s.path ?? "")}|${s.scale ?? 1}|${Math.round(layerWidth)}|${Math.round(layerHeight)}|${unit}`;
	}

	/** The same as `of` when it is there already: undefined when it would have to be made. */
	find(m, layerWidth, layerHeight, unit) {
		return DRAWN[m.kind] ? this.kept.get(this.#key(m, layerWidth, layerHeight, unit)) : null;
	}

	/** The picture of a mask's shape with its size in pixels of the layer, or nothing for a kind nobody draws. */
	of(m, layerWidth, layerHeight, unit) {
		const draw = DRAWN[m.kind];
		if (!draw) return null;
		const s = m.settings;
		const key = this.#key(m, layerWidth, layerHeight, unit);
		let found = this.kept.get(key);
		if (!found) {
			found = this.make(draw, s, layerWidth, layerHeight, unit);
			this.kept.set(key, found);
			this.stage.firsts?.push(`shape of a ${m.kind}`);
			// Each place of a corner that is dragged is a shape of its own: those of a moment ago go when they are many.
			let whole = 0;
			for (const one of this.kept.values()) whole += one ? one.width * one.height : 0;
			if (whole > MOST_KEPT) this.trim(2);
		}
		if (found) found.stamp = this.stage.frame;
		return found;
	}

	make(draw, s, layerWidth, layerHeight, unit) {
		const canvas = draw(s, layerWidth, layerHeight, unit);
		if (!canvas) return null;
		const stage = this.stage;
		// A picture of its own, not one of the store: it is filled at once, before the passes of this frame run.
		const shape = stage.make(canvas.width, canvas.height, COLOR, false);
		stage.device.queue.copyExternalImageToTexture({ source: canvas }, { texture: shape.texture, premultipliedAlpha: true }, [canvas.width, canvas.height]);
		const far = field(stage, shape, Math.max(canvas.width, canvas.height));
		const entry = stage.make(canvas.width, canvas.height, FLOAT, false);
		stage.pass(E.spread, entry, far, shape);
		stage.give(far);
		stage.dropAfter(shape);
		return { entry, width: canvas.width, height: canvas.height, stamp: stage.frame };
	}

	/** Lets go of shapes no frame has asked for in `age` frames. */
	trim(age = 300) {
		for (const [key, shape] of this.kept) {
			if (shape && this.stage.frame - shape.stamp > age) {
				this.stage.forget(shape.entry.id);
				shape.entry.texture.destroy();
				this.kept.delete(key);
			}
		}
	}

	close() {
		for (const shape of this.kept.values()) shape?.entry.texture.destroy();
		this.kept.clear();
	}
}

/** How many steps of a text mask's `fontSize` make the layer's height. */
export const TEXT_STEPS = 90;

/** No drawn shape gets a larger picture: a graphics card has to take it. */
const WIDEST = 8192;

/** So many pixels of drawn shapes stay from frame to frame: about eight of a large picture. */
const MOST_KEPT = 2 ** 24;

/** Room around a drawn shape, so that its distance is known past its own edge. */
const ROOM = 4;

const DRAWN = {
	/** A text: one step of `fontSize` is a ninetieth of the layer's height (measured). */
	text(s, layerWidth, layerHeight) {
		const size = Math.max(1, ((s.fontSize ?? 15) / TEXT_STEPS) * layerHeight * (s.scale ?? 1));
		// The CSS shorthand: style and weight where they are not the plain ones, the size, the family and a fallback.
		const words = [`${size}px`, `${JSON.stringify(String(s.fontFamily ?? "Arial"))}, sans-serif`];
		if (s.fontWeight === "bold") words.unshift("bold");
		if (s.fontStyle === "italic") words.unshift("italic");
		const font = words.join(" ");
		const lines = String(s.content ?? "").split("\n");
		const probe = new OffscreenCanvas(1, 1).getContext("2d");
		probe.font = font;
		const wide = Math.max(1, ...lines.map((line) => probe.measureText(line).width));
		const high = size * 1.2;
		const canvas = new OffscreenCanvas(Math.ceil(wide) + 2 * ROOM, Math.ceil(high * lines.length) + 2 * ROOM);
		const c = canvas.getContext("2d");
		c.font = font;
		c.textAlign = "center";
		c.textBaseline = "middle";
		c.fillStyle = "#fff";
		lines.forEach((line, i) => c.fillText(line, canvas.width / 2, ROOM + high * (i + 0.5)));
		return canvas;
	},
	/** A closed line through points, each a share of the layer from its middle: [[x, y], …] or an SVG path. */
	freeform(s, layerWidth, layerHeight) {
		const scale = s.scale ?? 1;
		const path = s.path;
		const cells = Array.isArray(path) ? path.map((p) => (Array.isArray(p) ? p : [p.x, p.y, p.inX, p.inY, p.outX, p.outY]).map((cell) => Number(cell) || 0)) : [];
		// It can reach out of the picture, and a curve lies within its handles.
		const reach = (k) => Math.max(0.5, ...cells.flatMap((p) => [p[k], p[k] + (p[k + 2] ?? 0), p[k] + (p[k + 4] ?? 0)]).map(Math.abs));
		const [wide, high] = [layerWidth * reach(0), layerHeight * reach(1)].map((half) => Math.min(WIDEST, Math.ceil(2 * half * scale) + 2 * ROOM));
		const canvas = new OffscreenCanvas(wide, high);
		const c = canvas.getContext("2d");
		c.fillStyle = "#fff";
		c.translate(canvas.width / 2, canvas.height / 2);
		c.scale(layerWidth * scale, layerHeight * scale);
		if (typeof path === "string") c.fill(new Path2D(path));
		else if (cells.length > 2) {
			c.beginPath();
			c.moveTo(cells[0][0], cells[0][1]);
			cells.forEach(([x, y, , , outX = 0, outY = 0], i) => {
				const [toX, toY, inX = 0, inY = 0] = cells[(i + 1) % cells.length];
				c.bezierCurveTo(x + outX, y + outY, toX + inX, toY + inY, toX, toY);
			});
			c.closePath();
			c.fill();
		} else return null;
		return canvas;
	},
};
