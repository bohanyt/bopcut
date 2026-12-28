// Made-up test pictures, as numbers. The same functions run in the page and in Node, so the picture a check
// draws and the file the editor before this one is given are equal byte for byte.
//
// Every picture is { width, height, data }: straight (not premultiplied) RGBA, 8 bits a part.

export const WIDTH = 540;
export const HEIGHT = 960;

function make(width, height, at) {
	const data = new Uint8ClampedArray(width * height * 4);
	const out = [0, 0, 0, 1];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			at(x, y, out);
			const i = (y * width + x) * 4;
			data[i] = Math.round(out[0] * 255);
			data[i + 1] = Math.round(out[1] * 255);
			data[i + 2] = Math.round(out[2] * 255);
			data[i + 3] = Math.round(out[3] * 255);
		}
	}
	return { width, height, data };
}

/** A whole number made of two, well mixed: the same on every computer. */
export function mixed(a, b) {
	let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1)) >>> 0;
	h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
	h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
	return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** How much of the pixel at x, y lies inside a shape, from 16 points in it. */
function covered(inside, x, y) {
	let n = 0;
	for (let j = 0; j < 4; j++)
		for (let i = 0; i < 4; i++)
			if (inside(x + (i + 0.5) / 4, y + (j + 0.5) / 4)) n++;
	return n / 16;
}

const smooth = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** Blocks that spell two letters, for edges with corners. */
function letters(x, y) {
	// A grid of 7 by 5 cells for each letter, 30 pixels a cell.
	const F = ["11111", "10000", "10000", "11110", "10000", "10000", "10000"];
	const G = ["01111", "10000", "10000", "10111", "10001", "10001", "01110"];
	const cell = 30;
	const col = Math.floor(x / cell);
	const row = Math.floor(y / cell);
	if (row < 0 || row > 6) return false;
	if (col >= 0 && col < 5) return F[row][col] === "1";
	if (col >= 7 && col < 12) return G[row][col - 7] === "1";
	return false;
}

const MAKERS = {
	/** Under a blend: red goes with x, green with y, blue against x. Opaque. */
	under: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			c[0] = x / (WIDTH - 1);
			c[1] = y / (HEIGHT - 1);
			c[2] = 1 - x / (WIDTH - 1);
			c[3] = 1;
		}),
	/** Over a blend: red goes with y, green with x, so each pair of values is there once. Opaque. */
	over: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			c[0] = y / (HEIGHT - 1);
			c[1] = x / (WIDTH - 1);
			c[2] = (((x >> 4) + (y >> 4)) % 9) / 8;
			c[3] = 1;
		}),
	/** The same with an opacity that goes from 0 at the left to 1 at the right in steps of 60 pixels. */
	"over-soft": () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			c[0] = y / (HEIGHT - 1);
			c[1] = ((x % 60) / 59) * 0.8 + 0.1;
			c[2] = (((x >> 4) + (y >> 4)) % 9) / 8;
			c[3] = Math.floor(x / 60) / 8;
		}),
	/** 729 flat patches of 20 by 35 pixels: every colour with parts of 0, 1/8 … 1. The rest is grey. */
	chart: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			const n = Math.floor(x / 20) + 27 * Math.floor(y / 35);
			if (n >= 729) {
				c[0] = c[1] = c[2] = 0.5;
			} else {
				c[0] = (n % 9) / 8;
				c[1] = (Math.floor(n / 9) % 9) / 8;
				c[2] = Math.floor(n / 81) / 8;
			}
			c[3] = 1;
		}),
	/** A grey ramp along x in the upper half, 256 levels in bars of 2 pixels; three colour ramps below. */
	ramp: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			const v = Math.min(255, Math.floor((x - 14) / 2)) / 255;
			const level = x < 14 ? 0 : v;
			const band = Math.floor(y / 240);
			c[0] = band === 0 || band === 1 ? level : 0;
			c[1] = band === 0 || band === 2 ? level : 0;
			c[2] = band === 0 || band === 3 ? level : 0;
			c[3] = 1;
		}),
	/** What is kept of a picture four times as large: a disc with a soft edge, and thin lines beside it. White stays. */
	kept: () =>
		make(WIDTH / 4, HEIGHT / 4, (x, y, c) => {
			const far = Math.hypot(x - 70, y - 110);
			c[0] = c[1] = c[2] = y > 190 ? (Math.floor(x / 6) % 2) * 0.7 : 1 - smooth(40, 56, far);
			c[3] = 1;
		}),
	/** Edges to read a blur from: one upright, one level, one disc. Black and white, opaque. */
	step: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			let v;
			if (y < 320) v = x >= 270 ? 1 : 0;
			else if (y < 640) v = y >= 480 ? 1 : 0;
			else v = covered((px, py) => (px - 270) ** 2 + (py - 800) ** 2 < 90 * 90, x, y);
			c[0] = c[1] = c[2] = v;
			c[3] = 1;
		}),
	/** Shapes on nothing: a soft disc, a hard square, two letters of blocks. */
	shapes: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			const disc = 1 - smooth(60, 110, Math.hypot(x + 0.5 - 150, y + 0.5 - 170));
			const square = covered((px, py) => Math.abs(px - 390.3) < 70 && Math.abs(py - 170.6) < 70, x, y);
			const text = covered((px, py) => letters(px - 90, py - 380), x, y);
			const ring = covered((px, py) => {
				const d = Math.hypot(px - 270, py - 780);
				return d < 110 && d > 70;
			}, x, y);
			const a = Math.max(disc, square, text, ring);
			if (a === 0) {
				c[0] = c[1] = c[2] = c[3] = 0;
				return;
			}
			if (disc >= square && disc >= text && disc >= ring) {
				c[0] = 0.95;
				c[1] = 0.35;
				c[2] = 0.2;
			} else if (square >= text && square >= ring) {
				c[0] = 0.2;
				c[1] = 0.6 + 0.4 * ((x - 320) / 140);
				c[2] = 0.9;
			} else if (text >= ring) {
				c[0] = 1;
				c[1] = 0.9;
				c[2] = 0.3;
			} else {
				c[0] = 0.4;
				c[1] = 0.9;
				c[2] = 0.5;
			}
			c[3] = a;
		}),
	/** A picture with slow colours, waves of several widths, small squares and bright spots. Opaque. */
	scene: () => scene(0),
	/** Another one, for the second side of a transition. */
	"scene-2": () => scene(1),
	/** A small picture with a frame, a mark in one corner and round see-through corners: for places and turns. */
	card: () =>
		make(200, 120, (x, y, c) => {
			const a = covered((px, py) => {
				const dx = Math.max(0, Math.abs(px - 100) - 80);
				const dy = Math.max(0, Math.abs(py - 60) - 40);
				return dx * dx + dy * dy < 400;
			}, x, y);
			const frame = x < 8 || y < 8 || x >= 192 || y >= 112;
			const mark = x >= 20 && x < 60 && y >= 20 && y < 44;
			c[0] = frame ? 1 : mark ? 0.1 : x / 199;
			c[1] = frame ? 1 : mark ? 0.9 : y / 119;
			c[2] = frame ? 1 : mark ? 0.2 : 0.6;
			c[3] = a;
		}),
	/** Shapes before a screen of one green, with soft edges and a little of the green on them. Opaque. */
	screen: () =>
		make(WIDTH, HEIGHT, (x, y, c) => {
			const g = [0, 177 / 255, 64 / 255];
			const disc = 1 - smooth(120, 150, Math.hypot(x + 0.5 - 270, y + 0.5 - 300));
			const bar = covered((px, py) => Math.abs(px - 270) < 180 && Math.abs(py - 700) < 90, x, y);
			const tone = [0.85, 0.55 + 0.2 * Math.sin(y / 40), 0.45];
			const stripe = [x / (WIDTH - 1), 0.3, 1 - x / (WIDTH - 1)];
			const shade = 0.9 + 0.1 * Math.sin(x / 23) * Math.sin(y / 31);
			for (let i = 0; i < 3; i++) {
				let v = g[i] * shade;
				v = v + (stripe[i] - v) * bar;
				v = v + (tone[i] - v) * disc;
				c[i] = v;
			}
			c[3] = 1;
		}),
};

function scene(which) {
	return make(WIDTH, HEIGHT, (x, y, c) => {
		const u = x / WIDTH;
		const v = y / HEIGHT;
		const turn = which ? 2.1 : 0;
		let r = 0.5 + 0.35 * Math.sin(3.1 * u + 1.7 * v + turn);
		let g = 0.5 + 0.35 * Math.sin(2.3 * v - 1.1 * u + 1 + turn);
		let b = 0.5 + 0.35 * Math.cos(4.2 * u * v + 0.5 + turn);
		// Waves that get finer to the right, in a band.
		if (v > 0.3 && v < 0.42) {
			const w = 0.5 + 0.5 * Math.sin((which ? 50 : 30) * u * u * 6.283);
			r = g = b = w;
		}
		// Small squares of two sizes.
		if (v > 0.55 && v < 0.7) {
			const size = u < 0.5 ? 12 : 4;
			const on = (Math.floor(x / size) + Math.floor(y / size)) % 2 === 0;
			const tint = mixed(Math.floor(x / 48) + which * 7, Math.floor(y / 48));
			r = on ? 0.9 : 0.15 + 0.3 * tint;
			g = on ? 0.85 - 0.5 * tint : 0.2;
			b = on ? 0.3 + 0.6 * tint : 0.25;
		}
		// Bright spots, for what only bright parts get.
		for (let k = 0; k < 5; k++) {
			const cx = 60 + 105 * k;
			const cy = (which ? 130 : 820) + 30 * Math.sin(k * 1.3);
			const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
			const spot = 1 - smooth(14, 22, d);
			r += (1 - r) * spot;
			g += (1 - g) * spot;
			b += ((k % 2 ? 1 : 0.6) - b) * spot;
		}
		c[0] = Math.min(1, Math.max(0, r));
		c[1] = Math.min(1, Math.max(0, g));
		c[2] = Math.min(1, Math.max(0, b));
		c[3] = 1;
	});
}

export const NAMES = Object.keys(MAKERS);

const made = new Map();

/** The picture of that name. Made once. */
export function picture(name) {
	if (!made.has(name)) {
		const maker = MAKERS[name];
		if (!maker) throw new Error(`no picture named ${name}`);
		made.set(name, maker());
	}
	return made.get(name);
}

/** A 3D colour table of `size` steps a side that turns colours in a way one can work out by hand, as `.cube` text. */
export function cubeText(size) {
	const lines = [`TITLE "made up"`, `LUT_3D_SIZE ${size}`];
	for (let b = 0; b < size; b++)
		for (let g = 0; g < size; g++)
			for (let r = 0; r < size; r++) {
				const c = cubeColor(r / (size - 1), g / (size - 1), b / (size - 1));
				lines.push(c.map((v) => v.toFixed(6)).join(" "));
			}
	return `${lines.join("\n")}\n`;
}

/** What that table makes of a colour at one of its own points. */
export function cubeColor(r, g, b) {
	return [r * r * 0.9 + 0.05 * b, 0.1 + 0.8 * Math.sqrt(g), 0.5 * b + 0.5 * r * g];
}
