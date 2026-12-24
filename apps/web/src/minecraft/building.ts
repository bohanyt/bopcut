// A building made of blocks, as a Litematica file (.litematic) keeps it: which block stands where. One unit is a block:
// x runs east, y up and z south.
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

/** The blocks of a .litematic, all its regions put together, or why it cannot be read. `mobs`: how many are in it, which are left out. */
export function readLitematic(file: Uint8Array): Building & { name: string; mobs: number } {
	let root: Nbt;
	try { root = readNbt(file); } catch (error) { throw new Error(`This is no building from Litematica: ${(error as Error).message}.`); }
	const regions = root.Regions !== undefined && isNbt(root.Regions) ? Object.values(root.Regions).filter(isNbt) : [], from = [Infinity, Infinity, Infinity], to = [-Infinity, -Infinity, -Infinity];
	if (!regions.length) throw new Error("This is no building from Litematica: it has no regions.");
	const parts = regions.map((region) => {
		const size = numbers(region.Size), place = numbers(region.Position);
		if (size.length !== 3 || place.length !== 3 || size.some((each) => !each)) throw new Error("This building is damaged: a region has no size.");
		// A region that was drawn towards the west, down or north has a negative size, from the corner it was begun at.
		const low = place.map((each, i) => each + (size[i] < 0 ? size[i] + 1 : 0)), wide = size.map(Math.abs);
		low.forEach((each, i) => { from[i] = Math.min(from[i], each); to[i] = Math.max(to[i], each + wide[i]); });
		return { region, low, wide };
	});
	const size = to.map((each, i) => each - from[i]) as [number, number, number];
	if (size[0] * size[1] * size[2] > MAX_CELLS) throw new Error(`This building is too large: ${size.join(" × ")} blocks. Save a smaller part of it.`);
	const cells = new Uint32Array(size[0] * size[1] * size[2]), blocks: (Block | null)[] = [null], known = new Map<string, number>();
	for (const { region, low, wide: [wide, high, deep] } of parts) {
		const palette = (Array.isArray(region.BlockStatePalette) ? region.BlockStatePalette : []).map((state) => {
			const name = isNbt(state) && typeof state.Name === "string" ? state.Name : "air", props = isNbt(state) && state.Properties !== undefined && isNbt(state.Properties) ? Object.fromEntries(Object.entries(state.Properties).map(([key, value]) => [key, String(value)])) : {};
			const block = blockOf(name, props);
			if (AIR.has(block.name)) return 0;
			if (!known.has(block.key)) { known.set(block.key, blocks.length); blocks.push(block); }
			return known.get(block.key)!;
		});
		const packed = region.BlockStates, bits = Math.max(2, (palette.length - 1).toString(2).length), mask = 2 ** bits - 1, many = wide * high * deep;
		if (!palette.length || !(packed instanceof Uint32Array) || packed.length * 32 < many * bits) throw new Error("This building is damaged: its blocks do not fill it.");
		for (let i = 0; i < many; i++) {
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
	return { ...buildingOf(size, cells, blocks), name: typeof about.Name === "string" ? about.Name : "", mobs: regions.reduce((sum, { Entities }) => sum + (Array.isArray(Entities) ? Entities.length : 0), 0) };
}
