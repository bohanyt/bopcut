// For tests: buildings and a game of made-up blocks, in the formats Minecraft keeps its own in.
import { deflateRawSync, gzipSync } from "node:zlib";
import { encodePng } from "@/model3d/png";

type Value = { int: number } | { short: number } | { bytes: Uint8Array } | { ints: number[] } | { string: string } | { longs: Uint32Array } | { list: Record<string, Value>[] } | { all: Record<string, Value> };

const bytesOf = (size: number, set: (view: DataView) => void) => { const bytes = new Uint8Array(size); set(new DataView(bytes.buffer)); return bytes; };
const short = (value: number) => bytesOf(2, (view) => view.setUint16(0, value)), int = (value: number) => bytesOf(4, (view) => view.setInt32(0, value));
const text = (value: string) => { const bytes = new TextEncoder().encode(value); return Buffer.concat([short(bytes.length), bytes]); };
const kindOf = (value: Value) => ("int" in value ? 3 : "short" in value ? 2 : "bytes" in value ? 7 : "ints" in value ? 9 : "string" in value ? 8 : "longs" in value ? 12 : "list" in value ? 9 : 10);
const written = (value: Value): Uint8Array => {
	if ("int" in value) return int(value.int);
	if ("short" in value) return short(value.short);
	if ("bytes" in value) return Buffer.concat([int(value.bytes.length), value.bytes]);
	if ("ints" in value) return Buffer.concat([new Uint8Array([3]), int(value.ints.length), ...value.ints.map(int)]);
	if ("string" in value) return text(value.string);
	if ("longs" in value) return Buffer.concat([int(value.longs.length / 2), ...Array.from(value.longs, (_, i) => bytesOf(4, (view) => view.setUint32(0, value.longs[i ^ 1])))]);
	if ("list" in value) return Buffer.concat([new Uint8Array([10]), int(value.list.length), ...value.list.map((all) => written({ all }))]);
	return Buffer.concat([...Object.entries(value.all).flatMap(([name, each]) => [new Uint8Array([kindOf(each)]), text(name), written(each)]), new Uint8Array([0])]);
};

const stateOf = (it: string): Record<string, Value> => {
	const [, id, props] = /^([^[]+)(?:\[(.*)\])?$/.exec(it)!;
	return { Name: { string: id }, ...(props && { Properties: { all: Object.fromEntries(props.split(",").map((each) => each.split("=")).map(([key, value]) => [key, { string: value }])) } }) };
};
const nbtFile = (all: Record<string, Value>, name = "") => gzipSync(Buffer.concat([new Uint8Array([10]), text(name), written({ all })]));

export type MadeRegion = { at?: [number, number, number]; /** Below 0: drawn towards the west, down or north. */ size: [number, number, number]; /** A block by its place in the region, such as `made:brick[lit=true]`; null for air. */ block: (x: number, y: number, z: number) => string | null; entities?: number };

/** A .litematic. */
export function madeLitematic(regions: Record<string, MadeRegion>, name = "Made up"): Uint8Array {
	const xyz = ([x, y, z]: number[]): Value => ({ all: { x: { int: x }, y: { int: y }, z: { int: z } } });
	const all = Object.fromEntries(Object.entries(regions).map(([key, { at = [0, 0, 0], size, block, entities = 0 }]) => {
		const [wide, high, deep] = size.map(Math.abs), palette = ["minecraft:air"], cells: number[] = [];
		for (let y = 0; y < high; y++) for (let z = 0; z < deep; z++) for (let x = 0; x < wide; x++) { const it = block(x, y, z) ?? palette[0]; if (!palette.includes(it)) palette.push(it); cells.push(palette.indexOf(it)); }
		const bits = Math.max(2, (palette.length - 1).toString(2).length), words = new Uint32Array(Math.ceil((cells.length * bits) / 64) * 2);
		cells.forEach((cell, i) => { for (let bit = 0; bit < bits; bit++) if ((cell >> bit) & 1) words[Math.floor((i * bits + bit) / 32)] |= 1 << ((i * bits + bit) % 32); });
		return [key, { all: { Position: xyz(at), Size: xyz(size), BlockStatePalette: { list: palette.map(stateOf) }, BlockStates: { longs: words }, Entities: { list: Array.from({ length: entities }, () => ({})) } } } satisfies Value];
	}));
	return nbtFile({ Metadata: { all: { Name: { string: name } } }, Regions: { all } });
}

type Made = Pick<MadeRegion, "size" | "block" | "entities">;
/** Every cell in the order the files have: east, then south, then up. */
const cellsIn = ({ size: [wide, high, deep], block }: Made) => Array.from({ length: wide * high * deep }, (_, i) => { const pos = [i % wide, Math.floor(i / (wide * deep)), Math.floor(i / wide) % deep]; return { pos, it: block(pos[0], pos[1], pos[2]) }; });

/** A .schem of WorldEdit, as version 2 or 3 of the format has it; 0: as before Minecraft 1.13, with numbers for blocks. `first`: the number the first block gets, so that some take two bytes. */
export function madeSchem(made: Made, { version = 3, first = 0, name = "Made up" } = {}): Uint8Array {
	const cells = cellsIn(made).map(({ it }) => it ?? "minecraft:air"), palette = [...new Set(cells)], numbers = cells.map((it) => palette.indexOf(it) + first);
	const Palette: Value = { all: Object.fromEntries(palette.map((it, i) => [it, { int: i + first }])) }, data: Value = { bytes: new Uint8Array(numbers.flatMap((it) => (it > 127 ? [(it & 127) | 128, it >> 7] : [it]))) };
	const all: Record<string, Value> = {
		Version: { int: version }, DataVersion: { int: 4000 }, Width: { short: made.size[0] }, Height: { short: made.size[1] }, Length: { short: made.size[2] }, Metadata: { all: { Name: { string: name } } },
		Entities: { list: Array.from({ length: made.entities ?? 0 }, () => ({})) }, ...(version < 3 ? { Palette, BlockData: data } : { Blocks: { all: { Palette, Data: data } } }),
	};
	if (!version) return nbtFile({ Width: all.Width, Height: all.Height, Length: all.Length, Materials: { string: "Alpha" }, Blocks: data, Data: data }, "Schematic");
	return version < 3 ? nbtFile(all, "Schematic") : nbtFile({ Schematic: { all } });
}

/** What a structure block saves: places without a block (null) are not in it. `looks`: more than one list of blocks, as a few of the game's own have. */
export function madeStructure(made: Made, looks = 1): Uint8Array {
	const cells = cellsIn(made).flatMap(({ pos, it }) => (it === null ? [] : [{ pos, it }])), palette = [...new Set(cells.map(({ it }) => it))], states = palette.map(stateOf);
	// A list of lists is written as they are.
	const lists = Buffer.concat([new Uint8Array([9]), int(looks), ...Array.from({ length: looks }, () => written({ list: states }))]);
	const body = Buffer.concat([
		written({ all: { DataVersion: { int: 4000 }, size: { ints: made.size }, blocks: { list: cells.map(({ pos, it }) => ({ pos: { ints: pos }, state: { int: palette.indexOf(it) } })) }, entities: { list: Array.from({ length: made.entities ?? 0 }, () => ({})) }, ...(looks === 1 && { palette: { list: states } }) } }).slice(0, -1),
		...(looks > 1 ? [new Uint8Array([9]), text("palettes"), lists] : []), new Uint8Array([0]),
	]);
	return gzipSync(Buffer.concat([new Uint8Array([10]), text(""), body]));
}

/** A picture of one color, or of what `at` says for each pixel (four bytes). */
export const madePicture = (at: (x: number, y: number) => number[], width = 4, height = width) => encodePng({ width, height, rgba: new Uint8Array(Array.from({ length: width * height }, (_, i) => at(i % width, Math.floor(i / width))).flat()) });

/** A zip with files under assets/minecraft, every other one packed; `padding` makes it as large as a real game's. */
export function madeJar(files: Record<string, Uint8Array | object>, padding = 0): Uint8Array {
	const all = [...Object.entries(files).map(([name, body]) => [`assets/minecraft/${name}`, body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body))] as const), ["padding", new Uint8Array(padding)] as const], parts: Uint8Array[] = [], list: Uint8Array[] = [];
	let at = 0;
	all.forEach(([name, body], i) => {
		const packed = i % 2 === 0 && name !== "padding", stored = packed ? deflateRawSync(body) : body, title = new TextEncoder().encode(name);
		const head = bytesOf(30, (view) => { view.setUint32(0, 0x04034b50, true); view.setUint16(8, packed ? 8 : 0, true); view.setUint32(18, stored.length, true); view.setUint32(22, body.length, true); view.setUint16(26, title.length, true); });
		list.push(bytesOf(46, (view) => { view.setUint32(0, 0x02014b50, true); view.setUint16(10, packed ? 8 : 0, true); view.setUint32(20, stored.length, true); view.setUint32(24, body.length, true); view.setUint16(28, title.length, true); view.setUint32(42, at, true); }), title);
		parts.push(head, title, stored);
		at += 30 + title.length + stored.length;
	});
	const size = list.reduce((sum, { length }) => sum + length, 0);
	return Buffer.concat([...parts, ...list, bytesOf(22, (view) => { view.setUint32(0, 0x06054b50, true); view.setUint16(10, all.length, true); view.setUint32(12, size, true); view.setUint32(16, at, true); })]);
}

const cube = (texture: string, more: object = {}) => ({ textures: { it: texture }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(["down", "up", "north", "south", "west", "east"].map((side) => [side, { texture: "#it", cullface: side, ...more }])) }] });

/** A small house on a field: a door to the south, a chest in its corner, a window to the west. Fifteen blocks each way, the field at 0, the floor at 1. */
export const madeHouse = (): Uint8Array => madeLitematic({ house: { size: [15, 6, 15], block: (x, y, z) => {
	const wall = (x === 3 || x === 11) && z >= 3 && z <= 9 || (z === 3 || z === 9) && x >= 3 && x <= 11, within = x >= 3 && x <= 11 && z >= 3 && z <= 9;
	if (y === 0) return "minecraft:brick";
	if (!within || y > 4) return null;
	if (y === 4) return "minecraft:brick";
	if (x === 7 && z === 9 && y < 3) return `minecraft:oak_door[facing=south,half=${y === 1 ? "lower" : "upper"}]`;
	if (x === 3 && z === 6 && y === 2) return "minecraft:gem_glass";
	if (x === 4 && z === 4 && y === 1) return "minecraft:chest[facing=south]";
	return wall ? "minecraft:brick" : null;
} } });

/** A game with a few blocks nobody has seen: brick, half (a slab), gem (see-through), moss (takes the place's green), lamp, stairs that turn. */
export const MADE_GAME: Record<string, Uint8Array | object> = {
	"blockstates/brick.json": { variants: { "": { model: "minecraft:block/brick" } } }, "models/block/brick.json": cube("minecraft:block/brick"), "textures/block/brick.png": madePicture((x) => [160 + x, 60, 40, 255]),
	"blockstates/half.json": { variants: { "type=bottom": { model: "block/half" }, "type=top": { model: "block/half", x: 180 } } },
	"models/block/half.json": { parent: "block/brick", elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { down: { texture: "#it", cullface: "down" }, up: { texture: "#it" }, north: { texture: "#it", cullface: "north" }, south: { texture: "#it", cullface: "south" }, west: { texture: "#it", cullface: "west" }, east: { texture: "#it", cullface: "east" } } }] },
	"blockstates/gem_glass.json": { variants: { "": { model: "block/gem_glass" } } }, "models/block/gem_glass.json": cube("block/gem_glass"), "textures/block/gem_glass.png": madePicture((x, y) => (x && y ? [90, 200, 220, 100] : [90, 200, 220, 255])),
	"blockstates/moss.json": { variants: { "": [{ model: "block/moss" }, { model: "block/moss", y: 90 }] } }, "models/block/moss.json": { ...cube("block/brick"), elements: [...cube("block/brick").elements, { ...cube("", { tintindex: 0, texture: "#over" }).elements[0] }], textures: { it: "block/brick", over: "block/over" } }, "textures/block/over.png": madePicture((_, y) => (y < 2 ? [200, 200, 200, 255] : [0, 0, 0, 0])),
	"blockstates/redstone_lamp.json": { variants: { "lit=true": { model: "block/lamp" }, "lit=false": { model: "block/brick" } } }, "models/block/lamp.json": cube("block/lamp"), "textures/block/lamp.png": madePicture((x) => (x < 2 ? [250, 220, 150, 255] : [60, 40, 20, 255])),
	"blockstates/post.json": { multipart: [{ apply: { model: "block/post" } }, { when: { east: "true" }, apply: { model: "block/arm", y: 90 } }, { when: { OR: [{ south: "true" }, { west: "low|tall" }] }, apply: { model: "block/arm", y: 180 } }] },
	"models/block/post.json": { textures: { it: "block/brick" }, elements: [{ from: [6, 0, 6], to: [10, 16, 10], faces: { up: { texture: "#it" } } }] }, "models/block/arm.json": { textures: { it: "block/brick" }, elements: [{ from: [7, 6, 0], to: [9, 9, 8], faces: { north: { texture: "#it", cullface: "north" } } }] },
	"textures/block/water_still.png": madePicture((_, y) => [150 + (y % 4), 150, 150, 180], 4, 16),
	"textures/entity/chest/normal.png": madePicture(() => [150, 100, 40, 255], 64),
};
