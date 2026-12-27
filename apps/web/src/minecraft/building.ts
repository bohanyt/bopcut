// A building made of blocks, as Minecraft and its mods save one: which block stands where. Litematica's .litematic,
// WorldEdit's .schem and the game's own structure block (.nbt) are told apart by what is in them, not by their name.
// One unit is a block: x runs east, y up and z south.
import { isNbt, type Nbt, type NbtValue, readNbt } from "./nbt";

/** `name` without "minecraft:"; `key` tells two states of a block apart. */
export type Block = { name: string; props: Record<string, string>; key: string };
export type Building = {
	size: [number, number, number]; /** How many blocks stand in it (no air). */ count: number;
	at: (x: number, y: number, z: number) => Block | null;
	each: (visit: (block: Block, x: number, y: number, z: number) => void) => void;
};

/** Cells of the box around it, air too: about a village. */
const MAX_CELLS = 64_000_000;
const AIR = new Set(["air", "cave_air", "void_air", "structure_void"]);

export function blockOf(name: string, props: Record<string, string> = {}): Block {
	const plain = name.replace(/^minecraft:/, "");
	return { name: plain, props, key: `${plain}[${Object.keys(props).sort().map((key) => `${key}=${props[key]}`).join(",")}]` };
}

/** Blocks by their number in a list, cell by cell: east first, then south, then up. 0 is air. */
export function buildingOf(size: [number, number, number], cells: Uint32Array, blocks: readonly (Block | null)[]): Building {
	const [wide, high, deep] = size;
	const at = (x: number, y: number, z: number) => (x < 0 || y < 0 || z < 0 || x >= wide || y >= high || z >= deep ? null : blocks[cells[(y * deep + z) * wide + x]]);
	let count = 0;
	for (const cell of cells) if (blocks[cell]) count++;
	return { size, count, at, each: (visit) => { for (let y = 0, i = 0; y < high; y++) for (let z = 0; z < deep; z++) for (let x = 0; x < wide; x++, i++) { const block = blocks[cells[i]]; if (block) visit(block, x, y, z); } } };
}

const numbers = (value: NbtValue | undefined) => (value !== undefined && isNbt(value) ? (["x", "y", "z"].map((axis) => value[axis]) as unknown[]) : []).filter((each): each is number => typeof each === "number" && Number.isInteger(each));

export type ReadBuilding = Building & { name: string; /** How many mobs are in it, which are left out. */ mobs: number };
const DAMAGED = "This building is damaged: its blocks do not fill it.";
const props = (value: NbtValue | undefined) => (value !== undefined && isNbt(value) ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, String(each)])) : {});
const many = (value: NbtValue | undefined) => (Array.isArray(value) ? value.length : 0);

/** The blocks that come up in a building, by number; the same block has one number, air is 0. */
function blockList() {
	const blocks: (Block | null)[] = [null], known = new Map<string, number>();
	return { blocks, numberOf: (block: Block) => {
		if (AIR.has(block.name)) return 0;
		if (!known.has(block.key)) { known.set(block.key, blocks.length); blocks.push(block); }
		return known.get(block.key)!;
	} };
}
/** Each entry of a list of block states (`{Name, Properties}`) as a number. */
const statesOf = (list: NbtValue | undefined, numberOf: (block: Block) => number) => (Array.isArray(list) ? list : []).map((state) =>
	numberOf(isNbt(state) && typeof state.Name === "string" ? blockOf(state.Name, props(state.Properties)) : blockOf("air")));

/** Room for a box of this size, or why there is none. */
function cellsOf(size: readonly number[]): Uint32Array {
	if (size.length !== 3 || size.some((each) => !Number.isInteger(each) || each < 1)) throw new Error("This building is damaged: it has no size.");
	if (size[0] * size[1] * size[2] > MAX_CELLS) throw new Error(`This building is too large: ${size.join(" × ")} blocks. Save a smaller part of it.`);
	return new Uint32Array(size[0] * size[1] * size[2]);
}

/** The blocks of a building file, or why it cannot be read. */
export function readBuilding(file: Uint8Array): ReadBuilding {
	let root: Nbt;
	try { root = readNbt(file); } catch (error) { throw new Error(`This is no building from Minecraft: ${(error as Error).message}.`); }
	if (root.Regions !== undefined && isNbt(root.Regions)) return readLitematic(root, root.Regions);
	// From version 3 on, all of a .schem lies one compound deeper.
	const schematic = root.Schematic !== undefined && isNbt(root.Schematic) ? root.Schematic : root;
	if (schematic.Width !== undefined) return readSchem(schematic);
	if (Array.isArray(root.size) && Array.isArray(root.blocks)) return readStructure(root);
	throw new Error("This is no building from Minecraft: it holds no blocks.");
}

/** WorldEdit's .schem (the Sponge format, versions 1 to 3): blocks are written `minecraft:oak_door[half=lower]` and numbered in the file. */
function readSchem(root: Nbt): ReadBuilding {
	const inside = root.Blocks !== undefined && isNbt(root.Blocks) ? root.Blocks : undefined, palette = inside?.Palette ?? root.Palette, data = inside?.Data ?? root.BlockData;
	if (palette === undefined && root.Blocks instanceof Uint8Array) throw new Error("This building is from before Minecraft 1.13, whose blocks were only numbers. Load it with WorldEdit in a newer Minecraft and save it again.");
	// Sides are written as 16 bits without a sign.
	const size = [root.Width, root.Height, root.Length].map((side) => (typeof side === "number" ? side & 0xffff : 0)) as [number, number, number];
	// Each block takes a byte at least: a small file cannot ask for room it does not fill.
	if (palette === undefined || !isNbt(palette) || !(data instanceof Uint8Array) || data.length < size[0] * size[1] * size[2]) throw new Error(DAMAGED);
	const cells = cellsOf(size), { blocks, numberOf } = blockList(), numbers = new Map<number, number>();
	for (const [state, number] of Object.entries(palette)) {
		const [, name, rest] = /^([^[]+)(?:\[(.*)\])?$/.exec(state) ?? [];
		if (!name || typeof number !== "number") throw new Error(DAMAGED);
		numbers.set(number, numberOf(blockOf(name, rest ? Object.fromEntries(rest.split(",").map((each) => { const at = each.indexOf("="); return [each.slice(0, at).trim(), each.slice(at + 1).trim()]; })) : {})));
	}
	let at = 0;
	for (let i = 0; i < cells.length; i++) {
		// Seven bits to a byte, the low ones first; the eighth says that more follow.
		let number = 0, shift = 0, byte: number;
		do {
			if (at >= data.length || shift > 28) throw new Error(DAMAGED);
			byte = data[at++];
			number |= (byte & 127) << shift;
			shift += 7;
		} while (byte & 128);
		const block = numbers.get(number);
		if (block === undefined) throw new Error(DAMAGED);
		cells[i] = block;
	}
	const about = root.Metadata !== undefined && isNbt(root.Metadata) ? root.Metadata : {};
	return { ...buildingOf(size, cells, blocks), name: typeof about.Name === "string" ? about.Name : "", mobs: many(root.Entities) };
}

/** What a structure block saves (.nbt): the blocks one by one with their places. A place without one is left as it is in the game: air here. */
function readStructure(root: Nbt): ReadBuilding {
	const size = (root.size as NbtValue[]).filter((each): each is number => typeof each === "number") as [number, number, number], cells = cellsOf(size);
	// A few of the game's own have several looks (a ship in many woods): the first.
	const palette = root.palette ?? (Array.isArray(root.palettes) ? root.palettes[0] : undefined);
	const { blocks, numberOf } = blockList(), numbers = statesOf(palette, numberOf);
	for (const each of root.blocks as NbtValue[]) {
		const pos = isNbt(each) && Array.isArray(each.pos) ? (each.pos as unknown[]) : [], number = isNbt(each) && typeof each.state === "number" ? numbers[each.state] : undefined;
		if (number === undefined || pos.length !== 3 || pos.some((side, i) => !Number.isInteger(side) || (side as number) < 0 || (side as number) >= size[i])) throw new Error(DAMAGED);
		const [x, y, z] = pos as number[];
		cells[(y * size[2] + z) * size[0] + x] = number;
	}
	return { ...buildingOf(size, cells, blocks), name: "", mobs: many(root.entities) };
}

/** Litematica's .litematic: all its regions put together. */
function readLitematic(root: Nbt, all: Nbt): ReadBuilding {
	const regions = Object.values(all).filter(isNbt), from = [Infinity, Infinity, Infinity], to = [-Infinity, -Infinity, -Infinity];
	if (!regions.length) throw new Error("This is no building from Minecraft: it has no regions.");
	const parts = regions.map((region) => {
		const size = numbers(region.Size), place = numbers(region.Position);
		if (size.length !== 3 || place.length !== 3 || size.some((each) => !each)) throw new Error("This building is damaged: a region has no size.");
		// A region that was drawn towards the west, down or north has a negative size, from the corner it was begun at.
		const low = place.map((each, i) => each + (size[i] < 0 ? size[i] + 1 : 0)), wide = size.map(Math.abs);
		low.forEach((each, i) => { from[i] = Math.min(from[i], each); to[i] = Math.max(to[i], each + wide[i]); });
		return { region, low, wide };
	});
	const size = to.map((each, i) => each - from[i]) as [number, number, number];
	const cells = cellsOf(size), { blocks, numberOf } = blockList();
	for (const { region, low, wide: [wide, high, deep] } of parts) {
		const palette = statesOf(region.BlockStatePalette, numberOf);
		const packed = region.BlockStates, bits = Math.max(2, (palette.length - 1).toString(2).length), mask = 2 ** bits - 1, full = wide * high * deep;
		if (!palette.length || !(packed instanceof Uint32Array) || packed.length * 32 < full * bits) throw new Error(DAMAGED);
		for (let i = 0; i < full; i++) {
			// Numbers lie one after another, also over the end of a word.
			const bit = i * bits, word = Math.floor(bit / 32), shift = bit % 32;
			let value = packed[word] >>> shift;
			if (shift + bits > 32) value |= packed[word + 1] << (32 - shift);
			const block = palette[value & mask];
			if (!block) continue;
			const x = low[0] - from[0] + (i % wide), y = low[1] - from[1] + Math.floor(i / (wide * deep)), z = low[2] - from[2] + (Math.floor(i / wide) % deep);
			cells[(y * size[2] + z) * size[0] + x] = block;
		}
	}
	const about = root.Metadata !== undefined && isNbt(root.Metadata) ? root.Metadata : {};
	return { ...buildingOf(size, cells, blocks), name: typeof about.Name === "string" ? about.Name : "", mobs: regions.reduce((sum, { Entities }) => sum + many(Entities), 0) };
}
