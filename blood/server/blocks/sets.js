// Places for blocky characters, built from boxes with small drawn pictures: no file is needed and nobody has to build
// one. A unit is a block, and a character is two high. The floor is at 0, people stand around the middle and the viewer is
// at +z, so nothing tall stands before them. What one goes to, looks at or shows has a name: "room.Desk".

import { emptyGeometry, GlbWriter } from "./glb.js";
import { encodePng } from "./png.js";
import { COLORS, colorOf } from "./skin.js";

const SIDE = 16;
const share = (color, by) => color.map((value) => Math.max(0, Math.min(255, Math.round(value * by))));
/** One color, a little uneven. */
const rough = (color, much = 0.1) => (_x, _y, chance) => share(colorOf(color), 1 - much / 2 + much * chance);
const boards = (color) => (x, y, chance) => {
	const board = y >> 2;
	const gap = y % 4 === 3 || x === (board % 2 ? 5 : 13);
	return share(colorOf(color), gap ? 0.66 : 0.92 + (board % 3) * 0.04 + 0.06 * chance);
};
const stones = (color, between, wide, high) => (x, y, chance) => {
	const row = Math.floor(y / high);
	const at = x + (row % 2 ? wide / 2 : 0);
	const isGap = y % high === high - 1 || at % wide === wide - 1;
	return isGap ? share(colorOf(between), 0.96 + 0.08 * chance) : share(colorOf(color), 0.88 + ((row * 3 + Math.floor(at / wide) * 5) % 4) * 0.05 + 0.05 * chance);
};
const isEdge = (x, y) => x === 0 || y === 0 || x === 15 || y === 15;
/** What is drawn on a block: the color of a square, from its column, its row and a number from 0 to 1 that is its own. */
const PICTURES = {
	grass: rough("#68a048", 0.22),
	turf: (x, y, chance) => (y < 3 + ((x * 7) % 3) ? share(colorOf("#68a048"), 0.9 + 0.2 * chance) : share(colorOf("#82603f"), 0.88 + 0.2 * chance)),
	paving: stones("#898d94", "#6b6f76", 8, 8),
	stone: stones("#989aa1", "#72747b", 8, 4),
	brick: stones("#a24e3b", "#c6b6a3", 8, 4),
	wood: boards("#a7773d"),
	"dark wood": boards("#5b3b22"),
	"pale wood": boards("#c6a575"),
	tiles: boards("#7a3a30"),
	log: (x, _y, chance) => share(colorOf("#68482a"), (x % 4 ? 0.96 : 0.74) + 0.08 * chance),
	rings: (x, y, chance) => share(colorOf("#ae8853"), Math.floor(Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5))) % 2 ? 0.8 + 0.06 * chance : 1),
	leaves: rough("#3d7b34", 0.55),
	blossom: rough("#c6543d", 0.5),
	plaster: rough("#d7c5a1", 0.08),
	"blue wall": rough("#7d9eb9", 0.06),
	"dark wall": rough("#33333e", 0.1),
	concrete: rough("#b2b0aa", 0.1),
	asphalt: rough("#4b4d54", 0.16),
	sidewalk: stones("#b1afa8", "#96948d", 16, 16),
	window: (x, y) => colorOf(isEdge(x, y) || x === 7 || x === 8 || y === 7 || y === 8 ? "#69482b" : "#ffe89e"),
	pane: (x, y) => (isEdge(x, y) ? colorOf("#e6e0d2") : share(colorOf("#a7d6f0"), (x + y) % 11 < 3 ? 1.07 : 0.97)),
	door: (x, y, chance) => (x === 0 || x === 15 ? colorOf("#4b301b") : x > 11 && y === 8 ? colorOf("#d6ae48") : share(colorOf("#7a502f"), y % 8 ? 0.95 + 0.07 * chance : 0.75)),
	foam: (x, y) => share(colorOf("#2b2b35"), 0.8 + (0.35 * (x % 4) * (y % 8 < 4 ? 1 : 0.7)) / 3),
	screen: (x, y) => colorOf(y < 3 ? "#e6ebf3" : x < 5 ? "#2c5b99" : x > 5 && x < 14 && y % 4 === 0 ? "#cde2ff" : "#3e7dc7"),
	poster: (x, y) => colorOf(isEdge(x, y) ? "#eeeade" : Math.hypot(x - 7.5, y - 7.5) < 4.2 ? "#e6bd3a" : "#c03934"),
	books: (x, y, chance) => (y % 8 === 7 ? colorOf("#694226") : share(colorOf(["#a24e3b", "#3465b4", "#4d9145", "#e6bd3a"][((x >> 1) + (y >> 3) * 3) % 4]), 0.85 + 0.2 * chance)),
	...Object.fromEntries(Object.keys(COLORS).map((name) => [name, rough(name, 0.06)])),
};

/** The same picture every time it is drawn. */
function drawn(name) {
	const rgba = new Uint8Array(SIDE * SIDE * 4);
	let seed = 1;
	for (const letter of name) seed = (seed * 131 + letter.codePointAt(0)) % 2147483647;
	for (let y = 0; y < SIDE; y++)
		for (let x = 0; x < SIDE; x++) {
			seed = (seed * 48271) % 2147483647;
			rgba.set([...PICTURES[name](x, y, seed / 2147483647), 255], (y * SIDE + x) * 4);
		}
	return encodePng({ width: SIDE, height: SIDE, rgba });
}

/** A set while it is built: its parts by name, each with the shapes of every picture on it. */
class Set3D {
	parts = new Map();
	#part = "";

	/** What follows belongs to a part with this name, and without one to the place itself. */
	part(name = "") {
		this.#part = name;
		return this;
	}

	/** A box from `[x, y, z]` to `[x, y, z]`. `on`: a picture, or one each for `top`, `front` and the other sides. A picture fills a block, or with `whole` all of a side. */
	box([x0, y0, z0], [x1, y1, z1], on, whole = false) {
		const of = typeof on === "string" ? { side: on } : on;
		const [wide, high, deep] = [x1 - x0, y1 - y0, z1 - z0];
		this.#face(of.front ?? of.side, [x0, y1, z1], [1, 0, 0], [0, -1, 0], wide, high, whole);
		this.#face(of.side, [x1, y1, z0], [-1, 0, 0], [0, -1, 0], wide, high, whole);
		this.#face(of.side, [x0, y1, z0], [0, 0, 1], [0, -1, 0], deep, high, whole);
		this.#face(of.side, [x1, y1, z1], [0, 0, -1], [0, -1, 0], deep, high, whole);
		this.#face(of.top ?? of.side, [x0, y1, z0], [1, 0, 0], [0, 0, 1], wide, deep, whole);
		// Nobody sees the underside of the ground.
		if (y0 > 0) this.#face(of.top ?? of.side, [x0, y0, z1], [1, 0, 0], [0, 0, -1], wide, deep, whole);
		return this;
	}

	/** A face from its upper left corner, with the ways its picture goes right and down. */
	#face(picture, [x, y, z], right, down, wide, high, whole) {
		const pictures = this.parts.get(this.#part) ?? new Map();
		this.parts.set(this.#part, pictures);
		const { pos, normal, uv, idx } = pictures.get(picture) ?? pictures.set(picture, emptyGeometry()).get(picture);
		const first = pos.length / 3;
		const looks = [down[1] * right[2] - down[2] * right[1], down[2] * right[0] - down[0] * right[2], down[0] * right[1] - down[1] * right[0]];
		for (const [across, along] of [[0, high], [wide, high], [wide, 0], [0, 0]]) {
			pos.push(...[x, y, z].map((value, i) => value + right[i] * across + down[i] * along));
			normal.push(...looks);
			uv.push(whole ? across / wide : across, whole ? along / high : along);
		}
		idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
	}

	/** Something on both sides of the middle: `make(x0, x1)` with the left and right end of what is `from` to `to` away from it. */
	both(from, to, make) {
		make(-to, -from);
		make(from, to);
		return this;
	}

	tree(x, z, high, leaves = "leaves") {
		return this.box([x, 0, z], [x + 1, high, z + 1], { side: "log", top: "rings" })
			.box([x - 2, high - 1, z - 2], [x + 3, high + 1, z + 3], leaves)
			.box([x - 1, high + 1, z - 1], [x + 2, high + 2, z + 2], leaves);
	}

	flowers(...all) {
		for (const [x, z, color] of all) this.box([x, 0, z], [x + 0.08, 0.35, z + 0.08], "green").box([x - 0.08, 0.35, z - 0.08], [x + 0.16, 0.55, z + 0.16], color);
		return this;
	}

	/** Grass out to where the sky begins, and some hills far back. */
	country() {
		const ground = { side: "turf", top: "grass" };
		this.box([-54, -1, -54], [54, 0, 30], ground);
		for (const [x0, x1, z0, z1, from, to] of [[-30, -10, -28, -15, 0, 1], [-24, -13, -28, -19, 1, 2.5], [9, 30, -28, -16, 0, 1], [14, 30, -28, -20, 1, 3], [-6, 6, -34, -26, 0, 1.5]]) this.box([x0, from, z0], [x1, to, z1], ground);
		return this;
	}
}

const SETS = {
	yard: {
		what: "grass, trees, a fence and flowers",
		isOutside: true,
		build(set) {
			set.country().box([-1, 0, -26], [1, 0.02, 30], "paving");
			set.tree(-6, -6, 4).tree(-10, -11, 5).tree(9, -12, 4).tree(1, -15, 5).part("Tree").tree(5, -7, 5, "blossom");
			set.part("Fence").both(2, 9, (x0, x1) => {
				for (let x = x0; x <= x1; x++) set.box([x - 0.1, 0, -4.1], [x + 0.1, 1, -3.9], "log");
				set.box([x0, 0.55, -4.05], [x1, 0.75, -3.95], "wood");
			});
			set.part("Flowers").flowers([-2.4, -1.5, "red"], [-3.1, -2.6, "yellow"], [2.3, -2.2, "white"], [3.4, -1.2, "red"], [-4, 0.4, "white"], [4.2, -3, "yellow"]);
		},
	},
	house: {
		what: "before a small wooden house with a door",
		isOutside: true,
		build(set) {
			set.country().box([-1.5, 0, -2.3], [1.5, 0.02, 30], "paving");
			set.part("House").box([-4, 0, -7], [4, 1, -2.4], "stone").box([-4, 1, -7], [4, 3.4, -2.4], "plaster");
			set.both(3.8, 4.2, (x0, x1) => set.box([x0, 0, -2.6], [x1, 3.4, -2.2], { side: "log", top: "rings" }));
			set.box([-0.8, 2.2, -2.45], [0.8, 2.4, -2.25], "log").box([2, 5, -5.6], [2.8, 6.8, -4.8], "brick");
			for (let step = 0; step < 4; step++) set.box([-4.6, 3.4 + step * 0.6, -7.4 + step], [4.6, 4 + step * 0.6, -1.6 - step], "tiles");
			set.part("Window").box([-2.9, 1.2, -2.45], [-1.7, 2.4, -2.3], "window", true).part("House").box([1.7, 1.2, -2.45], [2.9, 2.4, -2.3], "window", true);
			set.part("Door").box([-0.6, 0, -2.45], [0.6, 2.2, -2.3], "door", true);
			set.part().tree(-8, -5, 4).tree(7, -4, 4, "blossom");
			set.flowers([-2, -1.8, "red"], [-2.6, -1.9, "yellow"], [-3.2, -1.7, "white"], [2, -1.8, "yellow"], [2.6, -1.9, "red"], [3.2, -1.8, "white"]);
		},
	},
	room: {
		what: "a bedroom with a desk, a bed, a window and a door",
		build(set) {
			set.box([-3, -1, -3], [3, 0, 7], "pale wood").box([-3.3, 0, -3.3], [3.3, 8, -3], "blue wall");
			set.both(3, 3.3, (x0, x1) => set.box([x0, 0, -3], [x1, 8, 3], "blue wall")).box([-3, 0, -3], [3, 0.2, -2.94], "white").box([-1.4, 0, -1.2], [1.4, 0.03, 1.6], "maroon");
			set.part("Shelf").box([-2.9, 2.2, -3], [-1.4, 2.3, -2.6], "wood").box([-2.7, 2.3, -2.95], [-1.7, 2.8, -2.65], "books", true);
			set.part("Poster").box([-0.95, 1.5, -3], [-0.25, 2.5, -2.94], "poster", true);
			set.part("Door").box([0, 0, -3], [0.95, 2.1, -2.9], "door", true);
			set.part("Window").box([1.5, 1.2, -3], [2.7, 2.4, -2.92], "pane", true);
			set.part("Desk").box([-2.9, 0.95, -2.95], [-1.1, 1.05, -2], "wood");
			for (const x of [-2.85, -1.25]) set.box([x, 0, -2.9], [x + 0.1, 0.95, -2.1], "dark wood");
			set.box([-2.35, 1.2, -2.75], [-1.45, 1.8, -2.66], { side: "black", front: "screen" }, true).box([-1.95, 1.05, -2.75], [-1.85, 1.2, -2.65], "black").box([-2.3, 1.05, -2.45], [-1.5, 1.09, -2.2], "grey");
			set.part("Bed").box([1.4, 0, -2.6], [2.95, 0.3, 0.2], "wood").box([1.45, 0.3, -2.55], [2.9, 0.5, 0.15], "white").box([1.42, 0.32, -1.7], [2.93, 0.54, 0.18], "red").box([1.7, 0.5, -2.45], [2.65, 0.66, -1.95], "sky");
		},
	},
	studio: {
		what: "a podcast studio: two seats at a table with microphones",
		build(set) {
			set.box([-5, -1, -3], [5, 0, 8], "dark wood").box([-5.3, 0, -3.3], [5.3, 8, -3], "dark wall").both(5, 5.3, (x0, x1) => set.box([x0, 0, -3], [x1, 8, 4], "dark wall"));
			for (const x of [-3, -2, 1, 2]) for (const y of [1.2, 2.3]) set.box([x + 0.05, y, -3], [x + 0.95, y + 0.95, -2.88], "foam", true);
			// Two strips of light on the wall, and a carpet.
			set.box([-3.2, 3.5, -2.98], [3.2, 3.58, -2.9], "pink").box([-3.2, 1.02, -2.98], [3.2, 1.1, -2.9], "sky").box([-2.2, 0, -1.6], [2.2, 0.02, 1.4], "navy");
			set.part("Poster").box([-0.75, 1.5, -3], [0.75, 2.9, -2.9], "poster", true);
			set.part("Shelves").both(3.4, 4.6, (x0, x1) => set.box([x0, 0, -2.9], [x1, 2.4, -2.3], { side: "dark wood", front: "books" }));
			set.part("Table").box([-0.55, 0.62, -0.75], [0.55, 0.72, 0.55], "wood").box([-0.12, 0, -0.2], [0.12, 0.62, 0.05], "black");
			// Nothing stands beside the middle as high as a face: a camera would stop there, as at a wall.
			set.both(0.39, 0.45, (x0, x1) => set.box([x0, 0.72, 0.03], [x1, 1.12, 0.09], "black").box([x0 - 0.06, 1.1, -0.03], [x1 + 0.06, 1.32, 0.15], "grey"));
			set.part().both(0.9, 1.6, (x0, x1) => set.box([x0, 0, -0.55], [x1, 0.3, 0.2], "maroon")).both(1.62, 1.77, (x0, x1) => set.box([x0, 0, -0.55], [x1, 0.95, 0.2], "maroon"));
		},
	},
	street: {
		what: "a street with houses and lamps",
		isOutside: true,
		build(set) {
			set.box([-54, -1, 0.9], [54, -0.12, 30], "asphalt").box([-54, -1, -3], [54, 0, 0.9], { side: "concrete", top: "sidewalk" }).box([-54, -1, -54], [54, -0.02, -3], { side: "turf", top: "grass" });
			for (let x = -26; x < 26; x += 4) set.box([x, -0.12, 4.2], [x + 2, -0.1, 4.5], "white");
			for (const [x, wide, high, wall] of [[-20, 6, 6, "brick"], [-13, 6, 5, "plaster"], [-6.5, 5.5, 7, "brick"], [-0.5, 6, 5, "blue wall"], [6, 5, 8, "concrete"], [11.5, 7, 6, "brick"]]) {
				set.part().box([x, 0, -8], [x + wide, high, -3.2], wall).box([x - 0.2, high, -8.2], [x + wide + 0.2, high + 0.4, -3], "tiles");
				set.part(x === -0.5 ? "Door" : "").box([x + 0.6, 0, -3.25], [x + 1.7, 2.1, -3.1], "door", true).part();
				for (let y = 1; y < high - 1; y += 2) for (let at = x + (y === 1 ? 2.4 : 0.7); at < x + wide - 1; at += 1.9) set.box([at, y, -3.25], [at + 1, y + 1.1, -3.12], "window", true);
			}
			for (const [name, x] of [["", -4], ["Lamp", 3.6]]) set.part(name).box([x, 0, -0.4], [x + 0.14, 3.4, -0.26], "black").box([x - 0.15, 3.4, -0.55], [x + 0.3, 3.75, -0.1], "yellow");
		},
	},
	stage: {
		what: "a plain backdrop in one color, for a joke or a close-up",
		build: (set, color) => set.box([-14, -1, -6], [14, 0, 10], color).box([-14, 0, -6.3], [14, 12, -6], color),
	},
};
export const SET_NAMES = Object.keys(SETS);

/** From high up down to the horizon, and the color of the clouds. */
const SKIES = {
	day: { colors: ["#3e7dd4", "#7db4ec", "#d1e9f9"], clouds: "#ffffff" },
	sunset: { colors: ["#383d84", "#c7647b", "#ffc07b"], clouds: "#ffd1ae" },
	night: { colors: ["#060a1d", "#0f193b", "#25335d"] },
};
export const SKY_NAMES = Object.keys(SKIES);

/** The sky as a box around everything, seen from inside: no light changes it and it casts no shadow. */
function sky(name) {
	const { colors, clouds } = SKIES[name];
	const [high, middle, low] = colors.map((color) => colorOf(color));
	const mix = (a, b, by) => a.map((value, i) => Math.round(value + (b[i] - value) * by));
	// Its left half goes from the top to the horizon, its right half is a cloud or a star.
	const rgba = new Uint8Array(4 * 64 * 4);
	for (let y = 0; y < 64; y++) for (let x = 0; x < 4; x++) rgba.set([...(x > 1 ? colorOf(clouds ?? "#ffffff") : y < 32 ? mix(high, middle, y / 32) : mix(middle, low, (y - 32) / 31)), 255], (y * 4 + x) * 4);
	const out = emptyGeometry();
	const quad = (corners, uvs) => {
		const first = out.pos.length / 3;
		for (const [i, corner] of corners.entries()) {
			out.pos.push(...corner);
			out.normal.push(0, 1, 0);
			out.uv.push(...uvs[i]);
		}
		out.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
	};
	const [far, top, floor] = [60, 46, -10];
	const [up, down] = [[0.25, 0.01], [0.25, 0.99]];
	const round = [[-far, -far], [far, -far], [far, far], [-far, far]];
	for (const [i, [ax, az]] of round.entries()) {
		const [bx, bz] = round[(i + 1) % 4];
		quad([[ax, floor, az], [bx, floor, bz], [bx, top, bz], [ax, top, az]], [down, down, up, up]);
	}
	quad([[-far, top, -far], [far, top, -far], [far, top, far], [-far, top, far]], [up, up, up, up]);
	let seed = 11;
	const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
	/** A flat one before the back of the sky. */
	const patch = (x, y, wide, tall, nth) => quad([[x, y, nth / 40 - 57], [x + wide, y, nth / 40 - 57], [x + wide, y + tall, nth / 40 - 57], [x, y + tall, nth / 40 - 57]], Array(4).fill([0.75, 0.5]));
	for (let i = 0; i < (clouds ? 16 : 130); i++) {
		const x = -52 + 104 * chance();
		if (clouds) {
			const [y, wide, tall] = [12 + 15 * chance(), 5 + 8 * chance(), 1 + 1.6 * chance()];
			patch(x, y, wide, tall, i);
			patch(x + wide * 0.18, y + tall, wide * 0.6, tall, i);
		} else {
			const wide = 0.12 + 0.2 * chance();
			patch(x, 4 + 36 * chance(), wide, wide, i / 8);
		}
	}
	// The moon.
	if (!clouds) patch(14, 22, 4, 4, 18);
	return { png: encodePng({ width: 4, height: 64, rgba }), geometry: out };
}

/** What is wrong with a wish for a set, or null. */
export function faultOfSet({ set, sky: over, color }) {
	if (!SET_NAMES.includes(set)) return `"set" is one of: ${SET_NAMES.map((name) => `${name} (${SETS[name].what})`).join(", ")}. For a building of your own send "media".`;
	if (over !== undefined && !SETS[set].isOutside) return `There is no sky over "${set}". It is for ${SET_NAMES.filter((name) => SETS[name].isOutside).join(", ")}.`;
	if (over !== undefined && !SKY_NAMES.includes(over)) return `"sky" is one of: ${SKY_NAMES.join(", ")}.`;
	if (color !== undefined && set !== "stage") return '"color" is for the set "stage".';
	if (color !== undefined && !Object.hasOwn(COLORS, color)) return `"color" is one of: ${Object.keys(COLORS).join(", ")}.`;
	return null;
}

/** A set as a model. It has no `faultOfSet`. */
export function setOf({ set, sky: over = "day", color = "teal" }) {
	const built = new Set3D();
	SETS[set].build(built, color);
	const file = new GlbWriter();
	const [materials, textures, images, meshes, known] = [[], [], [], [], new Map()];
	const material = (png, sampler, more) => {
		images.push({ bufferView: file.view(png), mimeType: "image/png" });
		textures.push({ source: images.length - 1, sampler });
		return materials.push({ pbrMetallicRoughness: { baseColorTexture: { index: textures.length - 1 }, metallicFactor: 0, roughnessFactor: 1 }, ...more }) - 1;
	};
	const nodes = [];
	for (const [name, pictures] of built.parts) {
		const primitives = [...pictures].map(([picture, geometry]) => {
			if (!known.has(picture)) known.set(picture, material(drawn(picture), 0, { name: picture }));
			return file.primitive(geometry, known.get(picture));
		});
		nodes.push({ ...(name && { name }), mesh: meshes.push({ primitives }) - 1 });
	}
	if (SETS[set].isOutside) {
		const { png, geometry } = sky(over);
		const primitives = [file.primitive(geometry, material(png, 1, { name: "Sky", alphaMode: "BLEND", extensions: { KHR_materials_unlit: {} } }))];
		nodes.push({ name: "Sky", mesh: meshes.push({ primitives }) - 1 });
	}
	return file.finish({
		asset: { version: "2.0", generator: "bopcut set" },
		...(SETS[set].isOutside && { extensionsUsed: ["KHR_materials_unlit"] }),
		scene: 0,
		scenes: [{ nodes: [nodes.length] }],
		nodes: [...nodes, { name: "Set", children: nodes.map((_, i) => i) }],
		meshes,
		materials,
		textures,
		images,
		// Crisp from near and calm from afar; the sky goes smoothly from one color to the next.
		samplers: [{ magFilter: 9728, minFilter: 9987, wrapS: 10497, wrapT: 10497 }, { magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }],
	});
}
