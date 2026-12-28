// Places a blocky character can stand in (a yard, a house front, a room, a studio, a street, a stage), and the sky
// above them, built by code from boxes with small drawn textures. One unit is a block (a character is two high). The
// floor is at 0 and the camera looks from +z, so nothing tall stands in front of the middle.
import { type ColorName, COLORS, readColor } from "./colors";
import { GlbWriter, emptyGeometry } from "./glb-writer";
import { encodePng } from "./png";
import type { Rgb } from "./skin-face";

const TILE = 16;
type Draw = (x: number, y: number, random: () => number) => Rgb;
const rgb = (color: string) => readColor(color)!;
const times = (color: Rgb, share: number) => color.map((value) => Math.max(0, Math.min(255, value * share))) as Rgb;
/** One color with a grain: each pixel a little lighter or darker. */
const grain = (color: string, amount = 0.12): Draw => (_x, _y, random) => times(rgb(color), 1 - amount / 2 + amount * random());
const planks = (color: string): Draw => (x, y, random) => {
	const board = y >> 2, seam = y % 4 === 3 || x === (board % 2 ? 4 : 12);
	return times(rgb(color), seam ? 0.68 : 0.93 + (board % 3) * 0.04 + 0.06 * random());
};
const bricks = (color: string, mortar: string, height = 4, width = 8): Draw => (x, y, random) => {
	const row = Math.floor(y / height), shifted = (x + (row % 2 ? width / 2 : 0)) % width;
	return y % height === height - 1 || shifted === width - 1 ? times(rgb(mortar), 0.95 + 0.1 * random()) : times(rgb(color), 0.88 + ((row * 5 + Math.floor((x + (row % 2 ? width / 2 : 0)) / width) * 3) % 4) * 0.05 + 0.06 * random());
};

const TILES = {
	grass: grain("#6aa04a", 0.22),
	grassSide: (x, y, random) => (y < 3 + ((x * 5) % 3) ? times(rgb("#6aa04a"), 0.9 + 0.2 * random()) : times(rgb("#85603f"), 0.88 + 0.2 * random())),
	path: bricks("#8b8f96", "#6d7178", 8, 8),
	stone: bricks("#9a9ca3", "#74767d", 5, 10),
	brick: bricks("#a4503d", "#c9b9a6"),
	planks: planks("#a9793f"), darkPlanks: planks("#5d3d23"), palePlanks: planks("#c9a878"), roof: planks("#7c3b31"),
	log: (x, _y, random) => times(rgb("#6a4a2b"), (x % 4 === 0 ? 0.74 : 0.96) + 0.08 * random()),
	logTop: (x, y, random) => times(rgb("#b08a55"), (Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) | 0) % 2 ? 0.8 + 0.06 * random() : 1),
	leaves: (_x, _y, random) => times(rgb("#3f7d35"), 0.7 + 0.5 * random()),
	blossom: (_x, _y, random) => times(rgb("#c8563f"), 0.72 + 0.45 * random()),
	plaster: grain("#d9c7a3", 0.08), blueWall: grain("#7fa0bb", 0.06), darkWall: grain("#34343f", 0.1), concrete: grain("#b4b2ac", 0.1),
	window: (x, y) => (x < 1 || y < 1 || x > 14 || y > 14 || x === 7 || x === 8 || y === 7 || y === 8 ? rgb("#6b4a2c") : rgb("#ffeaa0")),
	pane: (x, y) => (x < 1 || y < 1 || x > 14 || y > 14 ? rgb("#e8e2d4") : times(rgb("#a9d8f2"), (x + y) % 11 < 3 ? 1.08 : 0.97)),
	door: (x, y, random) => (x < 1 || x > 14 ? rgb("#4d321c") : x > 11 && y === 8 ? rgb("#d8b04a") : times(rgb("#7c5230"), y % 8 === 0 ? 0.75 : 0.95 + 0.07 * random())),
	asphalt: grain("#4c4e55", 0.16), marking: grain("#e8e4d6", 0.06), sidewalk: bricks("#b3b1aa", "#98968f", 16, 16),
	foam: (x, y) => times(rgb("#2c2c36"), 0.8 + 0.35 * ((x % 4) / 3) * (y % 8 < 4 ? 1 : 0.7)),
	screen: (x, y) => (y < 3 ? rgb("#e8edf5") : x < 5 ? rgb("#2d5d9b") : (y % 4 === 0 && x > 5 && x < 14 ? rgb("#cfe4ff") : rgb("#3f7fc9"))),
	poster: (x, y) => (x < 1 || y < 1 || x > 14 || y > 14 ? rgb("#f0ece0") : (x - 8) ** 2 + (y - 8) ** 2 < 17 ? rgb("#e8bf3c") : rgb("#c23b35")),
	books: (x, y, random) => (y % 8 === 7 ? rgb("#6b4327") : times([rgb("#a4503d"), rgb("#3568b8"), rgb("#4f9447"), rgb("#e8bf3c")][((x >> 1) + (y >> 3) * 3) % 4], 0.85 + 0.2 * random())),
	...(Object.fromEntries(Object.keys(COLORS).map((name) => [name, grain(COLORS[name as ColorName], 0.06)])) as Record<ColorName, Draw>),
} satisfies Record<string, Draw>;
type Tile = keyof typeof TILES;
const TILE_NAMES = Object.keys(TILES) as Tile[];
const ATLAS_COLUMNS = 8;

/** The same picture every time: a random row per tile from its place in the list. */
function atlas(): { png: Uint8Array; width: number; height: number } {
	const width = ATLAS_COLUMNS * TILE, height = Math.ceil(TILE_NAMES.length / ATLAS_COLUMNS) * TILE, rgba = new Uint8Array(width * height * 4);
	TILE_NAMES.forEach((name, index) => {
		let seed = 1 + index * 7919;
		const random = () => { seed = (seed * 48_271) % 2_147_483_647; return seed / 2_147_483_647; };
		for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
			const at = (Math.floor(index / ATLAS_COLUMNS) * TILE + y) * width + (index % ATLAS_COLUMNS) * TILE + x;
			rgba.set([...(TILES[name] as Draw)(x, y, random).map(Math.round), 255], at * 4);
		}
	});
	return { png: encodePng({ width, height, rgba }), width, height };
}

type Point = [number, number, number];
type Skin = Tile | { top?: Tile; side: Tile; front?: Tile };

class Blocks {
	readonly geometry = emptyGeometry();
	private readonly size = { width: ATLAS_COLUMNS * TILE, height: Math.ceil(TILE_NAMES.length / ATLAS_COLUMNS) * TILE };

	/** A box from its low to its high corner. Its faces are cut at whole blocks, so a texture repeats; `whole` stretches one tile over each side. */
	box(low: Point, high: Point, skin: Skin, { whole = false }: { whole?: boolean } = {}): this {
		const tile = (face: "top" | "front" | "side"): Tile => (typeof skin === "string" ? skin : face === "side" ? skin.side : skin[face] ?? skin.side);
		const [x0, y0, z0] = low, [x1, y1, z1] = high;
		// Each face: its corner, the directions of its picture's right and down, and its size along them.
		this.face([x0, y1, z1], [1, 0, 0], [0, -1, 0], x1 - x0, y1 - y0, [0, 0, 1], tile("front"), whole);
		this.face([x1, y1, z0], [-1, 0, 0], [0, -1, 0], x1 - x0, y1 - y0, [0, 0, -1], tile("side"), whole);
		this.face([x0, y1, z0], [0, 0, 1], [0, -1, 0], z1 - z0, y1 - y0, [-1, 0, 0], tile("side"), whole);
		this.face([x1, y1, z1], [0, 0, -1], [0, -1, 0], z1 - z0, y1 - y0, [1, 0, 0], tile("side"), whole);
		this.face([x0, y1, z0], [1, 0, 0], [0, 0, 1], x1 - x0, z1 - z0, [0, 1, 0], tile("top"), whole);
		if (y0 > 0) this.face([x0, y0, z1], [1, 0, 0], [0, 0, -1], x1 - x0, z1 - z0, [0, -1, 0], tile("top"), whole);
		return this;
	}

	private face(from: Point, right: Point, down: Point, width: number, height: number, normal: Point, tile: Tile, whole: boolean): void {
		const index = TILE_NAMES.indexOf(tile), left = (index % ATLAS_COLUMNS) * TILE, top = Math.floor(index / ATLAS_COLUMNS) * TILE;
		const { pos, normal: normals, uv, idx } = this.geometry;
		const steps = (length: number) => (whole ? [0, length] : [...Array.from({ length: Math.ceil(length - 1e-6) }, (_, i) => i), length]);
		const columns = steps(width), rows = steps(height), edge = 0.03;
		for (let row = 0; row + 1 < rows.length; row++) for (let column = 0; column + 1 < columns.length; column++) {
			const base = pos.length / 3, [a, b] = [columns[column], columns[column + 1]], [c, d] = [rows[row], rows[row + 1]];
			const share = (length: number) => (whole ? 1 : length) * TILE - edge;
			for (const [u, v, s, t] of [[a, d, edge, share(d - c)], [b, d, share(b - a), share(d - c)], [b, c, share(b - a), edge], [a, c, edge, edge]]) {
				pos.push(...from.map((value, i) => value + right[i] * u + down[i] * v));
				normals.push(...normal);
				uv.push((left + s) / this.size.width, (top + t) / this.size.height);
			}
			idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
		}
	}
}

const tree = (b: Blocks, x: number, z: number, height: number, leaves: Tile = "leaves") => b
	.box([x, 0, z], [x + 1, height, z + 1], { side: "log", top: "logTop" })
	.box([x - 2, height - 1, z - 2], [x + 3, height + 1, z + 3], leaves)
	.box([x - 1, height + 1, z - 1], [x + 2, height + 2, z + 2], leaves);
const flowers = (b: Blocks, places: readonly [number, number, Tile][]) => {
	for (const [x, z, color] of places) b.box([x, 0, z], [x + 0.08, 0.35, z + 0.08], "green").box([x - 0.08, 0.35, z - 0.08], [x + 0.16, 0.55, z + 0.16], color);
};
const field = (b: Blocks) => b.box([-24, -1, -24], [24, 0, 12], { top: "grass", side: "grassSide" });
const hills = (b: Blocks) => b.box([-24, 0, -24], [-9, 1, -14], { top: "grass", side: "grassSide" }).box([-20, 1, -24], [-12, 2, -17], { top: "grass", side: "grassSide" })
	.box([8, 0, -24], [24, 1, -15], { top: "grass", side: "grassSide" }).box([13, 1, -24], [24, 3, -18], { top: "grass", side: "grassSide" });

type Spots = Record<string, { x: number; z: number; /** How high its floor is. */ y?: number; sit?: boolean; /** Which way one looks there alone, in degrees; 0 is the camera. */ turned?: number; /** The thing it is beside, for whoever looks or points at it. */ looks?: { x: number; y: number; z: number }; /** All of what it is beside, for a shot of it: two corners, and which way its front looks. */ shows?: readonly [readonly [number, number, number], readonly [number, number, number], (readonly [number, number, number])?] }>;
/** `walls`: how far to the sides, and back, a camera can stand, and from where on it is open to the sides too. */
export type Setting = { what: string; light: string; walls?: { side: number; back: number; open?: number }; /** How high what stands there rises over the people, in units (the shot far shows all of it). */ rises?: number; /** Of a model of one's own: its named parts, which can go and come. */ parts?: readonly string[]; spots: Spots };
type Place = Setting & { build: (b: Blocks) => void };
const OUT: Spots = { "off-left": { x: -5, z: 0 }, "off-right": { x: 5, z: 0 } };
/** Where people stand in a place that is open all round. */
export const OPEN: Spots = { left: { x: -0.95, z: 0 }, middle: { x: 0, z: 0 }, right: { x: 0.95, z: 0 }, "back-left": { x: -1.3, z: -1.7 }, back: { x: 0, z: -1.9 }, "back-right": { x: 1.3, z: -1.7 }, front: { x: 0, z: 1.4 }, ...OUT };

export const PLACES = {
	yard: {
		what: "grass, trees and flowers", light: "day", spots: OPEN,
		build: (b) => {
			field(b);
			hills(b);
			b.box([-1, -0.98, -24], [1, 0.02, 12], "path");
			tree(b, -6, -6, 4);
			tree(b, 5, -7, 5, "blossom");
			tree(b, -10, -11, 5);
			tree(b, 9, -12, 4);
			tree(b, 1, -15, 5);
			for (const side of [-1, 1]) for (let x = 2; x < 9; x++) b.box([side * x - 0.1, 0, -4.1], [side * x + 0.1, 1, -3.9], "log").box([Math.min(side * x, side * (x + 1)), 0.55, -4.05], [Math.max(side * x, side * (x + 1)), 0.75, -3.95], "planks");
			flowers(b, [[-2.4, -1.5, "red"], [-3.1, -2.6, "yellow"], [2.3, -2.2, "white"], [3.4, -1.2, "red"], [-4, 0.4, "white"], [4.2, -3, "yellow"]]);
		},
	},
	house: {
		what: "in front of a small wooden house", light: "day", walls: { side: 30, back: -1.3 },
		spots: { ...OPEN, "back-left": { x: -1.6, z: -0.9 }, back: { x: 0, z: -1 }, "back-right": { x: 1.6, z: -0.9 }, door: { x: 0, z: -1.6, shows: [[-0.8, 0, -2.45], [0.8, 2.4, -2.25]] } },
		build: (b) => {
			field(b);
			hills(b);
			b.box([-1.5, -0.98, -3], [1.5, 0.02, 12], "path");
			b.box([-4, 0, -7], [4, 1, -2.4], "stone").box([-4, 1, -7], [4, 3.4, -2.4], "plaster");
			for (const x of [-4.2, 3.8]) b.box([x, 0, -2.6], [x + 0.4, 3.4, -2.2], { side: "log", top: "logTop" });
			b.box([-0.6, 0, -2.45], [0.6, 2.2, -2.3], "door", { whole: true }).box([-0.8, 2.2, -2.45], [0.8, 2.4, -2.25], "log");
			for (const x of [-2.9, 1.7]) b.box([x, 1.2, -2.45], [x + 1.2, 2.4, -2.3], "window", { whole: true });
			for (let step = 0; step < 4; step++) b.box([-4.6, 3.4 + step * 0.6, -7.4 + step], [4.6, 4 + step * 0.6, -1.6 - step], "roof");
			b.box([2, 5, -5.6], [2.8, 6.8, -4.8], "brick");
			tree(b, -8, -5, 4);
			tree(b, 7, -4, 4, "blossom");
			flowers(b, [[-2, -1.8, "red"], [-2.6, -1.9, "yellow"], [-3.2, -1.7, "white"], [2, -1.8, "yellow"], [2.6, -1.9, "red"], [3.2, -1.8, "white"]]);
		},
	},
	room: {
		what: "a bedroom with a desk, a bed, a window and a door", light: "room", walls: { side: 2.7, back: -2.6 },
		spots: { left: { x: -0.9, z: 0.1 }, middle: { x: 0, z: 0.2 }, right: { x: 0.9, z: 0.1 }, desk: { x: -1.7, z: -1.1, shows: [[-2.9, 0, -2.95], [-1.1, 1.8, -2]] }, bed: { x: 1.75, z: -0.9, sit: true, shows: [[1.4, 0, -2.6], [2.95, 0.66, 0.2]] }, door: { x: 0.45, z: -2, shows: [[0, 0, -3], [0.95, 2.1, -2.9]] }, front: { x: 0, z: 1.4 }, "off-left": { x: -5, z: 1.5 }, "off-right": { x: 5, z: 1.5 } },
		build: (b) => {
			b.box([-3, -1, -3], [3, 0, 7], "palePlanks").box([-3.3, 0, -3.3], [3.3, 8, -3], "blueWall").box([-3.3, 0, -3], [-3, 8, 3], "blueWall").box([3, 0, -3], [3.3, 8, 3], "blueWall");
			b.box([-3, 0, -3], [3, 0.2, -2.94], "white").box([-1.4, 0, -1.2], [1.4, 0.03, 1.6], "maroon");
			b.box([0, 0, -3], [0.95, 2.1, -2.9], "door", { whole: true }).box([1.5, 1.2, -3], [2.7, 2.4, -2.92], "pane", { whole: true });
			b.box([-0.95, 1.5, -3], [-0.25, 2.5, -2.94], "poster", { whole: true }).box([-2.9, 2.2, -3], [-1.4, 2.3, -2.6], "planks").box([-2.7, 2.3, -2.95], [-1.7, 2.8, -2.65], "books", { whole: true });
			b.box([-2.9, 0.95, -2.95], [-1.1, 1.05, -2], "planks");
			for (const x of [-2.85, -1.25]) b.box([x, 0, -2.9], [x + 0.1, 0.95, -2.1], "darkPlanks");
			b.box([-2.35, 1.2, -2.75], [-1.45, 1.8, -2.66], { side: "black", front: "screen" }, { whole: true }).box([-1.95, 1.05, -2.75], [-1.85, 1.2, -2.65], "black").box([-2.3, 1.05, -2.45], [-1.5, 1.09, -2.2], "grey");
			b.box([1.4, 0, -2.6], [2.95, 0.3, 0.2], "planks").box([1.45, 0.3, -2.55], [2.9, 0.5, 0.15], "white").box([1.42, 0.32, -1.7], [2.93, 0.54, 0.18], "red").box([1.7, 0.5, -2.45], [2.65, 0.66, -1.95], "sky");
		},
	},
	studio: {
		what: "a podcast studio: two seats at a table with microphones", light: "studio", walls: { side: 4.7, back: -2.5 },
		spots: { "seat-left": { x: -1.25, z: -0.2, sit: true, shows: [[-1.77, 0, -0.55], [-0.9, 1.15, 0.2]] }, "seat-right": { x: 1.25, z: -0.2, sit: true, shows: [[0.9, 0, -0.55], [1.77, 1.15, 0.2]] }, left: { x: -0.95, z: 1 }, middle: { x: 0, z: 1.1 }, right: { x: 0.95, z: 1 }, back: { x: 0, z: -1.6 }, "off-left": { x: -5, z: 1 }, "off-right": { x: 5, z: 1 } },
		build: (b) => {
			b.box([-5, -1, -3], [5, 0, 8], "darkPlanks").box([-5.3, 0, -3.3], [5.3, 8, -3], "darkWall").box([-5.3, 0, -3], [-5, 8, 4], "darkWall").box([5, 0, -3], [5.3, 8, 4], "darkWall");
			for (const x of [-3, -2, 1, 2]) for (const y of [1.2, 2.3]) b.box([x + 0.05, y, -3], [x + 0.95, y + 0.95, -2.88], "foam", { whole: true });
			b.box([-0.75, 1.5, -3], [0.75, 2.9, -2.9], "poster", { whole: true });
			b.box([-4.6, 0, -2.9], [-3.4, 2.4, -2.3], { side: "darkPlanks", front: "books" }).box([3.4, 0, -2.9], [4.6, 2.4, -2.3], { side: "darkPlanks", front: "books" });
			b.box([-3.2, 3.5, -2.98], [3.2, 3.58, -2.9], "pink").box([-3.2, 1.02, -2.98], [3.2, 1.1, -2.9], "sky").box([-2.2, 0, -1.6], [2.2, 0.02, 1.4], "navy");
			b.box([-0.55, 0.62, -0.75], [0.55, 0.72, 0.55], "planks").box([-0.12, 0, -0.2], [0.12, 0.62, 0.05], "black");
			for (const side of [-1, 1]) {
				const x = side * 1.25, back = side * 1.62;
				b.box([x - 0.35, 0, -0.55], [x + 0.35, 0.3, 0.2], "maroon").box([Math.min(back, back + side * 0.15), 0, -0.55], [Math.max(back, back + side * 0.15), 1.15, 0.2], "maroon");
				b.box([side * 0.42 - 0.03, 0.72, -0.05], [side * 0.42 + 0.03, 1.12, 0.01], "black").box([side * 0.42 - 0.09, 1.1, -0.11], [side * 0.42 + 0.09, 1.32, 0.07], "grey");
			}
		},
	},
	street: {
		what: "a street with houses", light: "day", walls: { side: 30, back: -2.6 }, spots: OPEN,
		build: (b) => {
			b.box([-24, -1, 0.9], [24, -0.12, 12], "asphalt").box([-24, -1, -3], [24, 0, 0.9], { top: "sidewalk", side: "concrete" }).box([-24, -1, -24], [24, -0.02, -3], { top: "grass", side: "grassSide" });
			for (let x = -22; x < 24; x += 4) b.box([x, -0.12, 4.2], [x + 2, -0.1, 4.5], "marking");
			const houses: [number, number, number, Tile][] = [[-13, 6, 5, "plaster"], [-6.5, 5.5, 7, "brick"], [-0.5, 6, 5, "blueWall"], [6, 5, 8, "concrete"], [11.5, 7, 6, "brick"]];
			for (const [x, width, height, wall] of houses) {
				b.box([x, 0, -8], [x + width, height, -3.2], wall).box([x - 0.2, height, -8.2], [x + width + 0.2, height + 0.4, -3], "roof");
				b.box([x + 0.6, 0, -3.25], [x + 1.7, 2.1, -3.1], "door", { whole: true });
				for (let y = 1; y < height - 1; y += 2) for (let at = x + (y === 1 ? 2.4 : 0.7); at < x + width - 1; at += 1.9) b.box([at, y, -3.25], [at + 1, y + 1.1, -3.12], "window", { whole: true });
			}
			for (const x of [-4, 3.6]) b.box([x, 0, -0.4], [x + 0.14, 3.4, -0.26], "black").box([x - 0.15, 3.4, -0.55], [x + 0.3, 3.75, -0.1], "yellow");
		},
	},
	stage: {
		what: "a plain backdrop, for a joke or a close-up", light: "studio", walls: { side: 30, back: -5.5 }, spots: OPEN,
		build: (b) => { b.box([-14, -1, -6], [14, 0, 10], "teal").box([-14, 0, -6.3], [14, 12, -6], "teal"); },
	},
} satisfies Record<string, Place>;
export type PlaceName = keyof typeof PLACES;
export const PLACE_NAMES = Object.keys(PLACES) as PlaceName[];
export const placeOf = (name: PlaceName): Place => PLACES[name];

const picture = (file: GlbWriter, png: Uint8Array, filter: number) => ({
	samplers: [{ magFilter: filter, minFilter: filter, wrapS: 33071, wrapT: 33071 }], textures: [{ source: 0, sampler: 0 }], images: [{ bufferView: file.view(png), mimeType: "image/png" }],
});

export function buildPlace(name: PlaceName): Uint8Array {
	const blocks = new Blocks(), file = new GlbWriter();
	PLACES[name].build(blocks);
	const meshes = [{ name: "Place", primitives: [file.primitive(blocks.geometry, 0)] }];
	return file.finish({
		asset: { version: "2.0", generator: "bopcut blocky place" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Place", mesh: 0 }], meshes,
		materials: [{ name: "Blocks", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 } }], ...picture(file, atlas().png, 9728),
	});
}

/** From the top of the sky down to the horizon. */
const SKIES = {
	day: { colors: ["#3f7fd6", "#7fb6ee", "#d3ebfb"], clouds: "#ffffff" },
	sunset: { colors: ["#3a3f86", "#c9667d", "#ffc27d"], clouds: "#ffd3b0" },
	night: { colors: ["#070b1e", "#101a3d", "#26345f"], clouds: null },
} as const satisfies Record<string, { colors: [string, string, string]; clouds: string | null }>;
export type SkyName = keyof typeof SKIES;
export const SKY_NAMES = Object.keys(SKIES) as SkyName[];

/** A box around everything with the sky's colors, and flat clouds or stars. No light changes it. */
export function buildSky(name: SkyName): Uint8Array {
	const { colors, clouds } = SKIES[name], far = 60, high = 46, low = -10, file = new GlbWriter(), geometry = emptyGeometry();
	const [top, middle, horizon] = colors.map(rgb), rgba = new Uint8Array(64 * 4 * 4);
	const mix = (a: Rgb, b: Rgb, share: number) => a.map((value, i) => Math.round(value + (b[i] - value) * share)) as Rgb;
	// Column 0: the gradient, column 1: clouds and stars.
	for (let y = 0; y < 64; y++) for (let x = 0; x < 4; x++) rgba.set([...(x > 1 ? rgb(clouds ?? "#ffffff") : y < 32 ? mix(top, middle, y / 32) : mix(middle, horizon, (y - 32) / 31)), 255], (y * 4 + x) * 4);
	const quad = (corners: Point[], uvs: [number, number][]) => {
		const base = geometry.pos.length / 3;
		corners.forEach((corner, i) => { geometry.pos.push(...corner); geometry.normal.push(0, 1, 0); geometry.uv.push(...uvs[i]); });
		geometry.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
	};
	const sides: [number, number, number, number][] = [[-far, -far, far, -far], [far, -far, far, far], [far, far, -far, far], [-far, far, -far, -far]];
	for (const [ax, az, bx, bz] of sides) quad([[ax, low, az], [bx, low, bz], [bx, high, bz], [ax, high, az]], [[0.25, 0.99], [0.25, 0.99], [0.25, 0.01], [0.25, 0.01]]);
	quad([[-far, high, -far], [far, high, -far], [far, high, far], [-far, high, far]], [[0.25, 0.01], [0.25, 0.01], [0.25, 0.01], [0.25, 0.01]]);
	const plain: [number, number][] = [[0.75, 0.5], [0.75, 0.5], [0.75, 0.5], [0.75, 0.5]];
	let seed = 11;
	const random = () => { seed = (seed * 48_271) % 2_147_483_647; return seed / 2_147_483_647; };
	for (let i = 0; i < (clouds ? 16 : 130); i++) {
		const x = -52 + 104 * random(), z = -56 + 0.5 * i % 1;
		if (clouds) {
			const y = 13 + 14 * random(), w = 5 + 8 * random(), h = 1 + 1.6 * random();
			for (const [dx, dy, share] of [[0, 0, 1], [w * 0.18, h, 0.6]]) quad([[x + dx, y + dy, z], [x + dx + w * share, y + dy, z], [x + dx + w * share, y + dy + h, z], [x + dx, y + dy + h, z]], plain);
		} else {
			const y = 4 + 36 * random(), size = 0.12 + 0.2 * random();
			quad([[x, y, z], [x + size, y, z], [x + size, y + size, z], [x, y + size, z]], plain);
		}
	}
	if (name === "night") quad([[14, 22, -55], [18, 22, -55], [18, 26, -55], [14, 26, -55]], plain);
	const meshes = [{ name: "Sky", primitives: [file.primitive(geometry, 0)] }];
	return file.finish({
		asset: { version: "2.0", generator: "bopcut blocky sky" }, extensionsUsed: ["KHR_materials_unlit"], scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Sky", mesh: 0 }], meshes,
		materials: [{ name: "Sky", doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } }],
		...picture(file, encodePng({ width: 4, height: 64, rgba }), 9729),
	});
}
