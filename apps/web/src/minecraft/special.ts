// Blocks that Minecraft draws by code and not from a model file (chests, beds, signs, banners), as models of the same
// kind, with the game's own pictures. Written from how they look: sizes in 16ths of a block.
import type { Block } from "./building";
import type { Model, Side } from "./shapes";

const WAYS: Record<string, number> = { north: 0, east: 90, south: 180, west: 270 };
type Box = [number, number, number];
type Faces = Record<string, { uv?: number[]; rotation?: number; texture: string }>;

/** The sides of a box whose picture is unfolded at (u, v) on a sheet 64 wide, upside down as chests have it. */
function unfolded([u, v]: [number, number], [w, h, d]: Box): Faces {
	const face = (...uv: number[]) => ({ uv: uv.map((each) => each / 4), texture: "#sheet" });
	return {
		north: face(u + d + w, v + d + h, u + d, v + d), south: face(u + 2 * d + 2 * w, v + d + h, u + 2 * d + w, v + d), west: face(u + d, v + d + h, u, v + d),
		east: face(u + 2 * d + w, v + d + h, u + d + w, v + d), up: face(u + d + w, v + d, u + d + 2 * w, v), down: face(u + d, v, u + d + w, v + d),
	} satisfies Record<Side, unknown>;
}
const box = (from: Box, to: Box, faces: Faces) => ({ from, to, faces });
const all = (texture: string, sides: readonly Side[] = ["north", "south", "west", "east", "up", "down"]): Faces => Object.fromEntries(sides.map((side) => [side, { texture }]));

function chest({ name, props }: Block): Model {
	const kind = name === "ender_chest" ? "ender" : name === "trapped_chest" ? "trapped" : name === "chest" ? "normal" : name.replace(/^waxed_/, "").replace(/_chest$/, "").replace(/^(exposed|weathered|oxidized)_(.*)$/, "$2_$1");
	const half = props.type === "left" || props.type === "right" ? props.type : null, [x, wide] = half === "left" ? [0, 15] : half === "right" ? [1, 15] : [1, 14], [lock, small] = half === "left" ? [0, 1] : half === "right" ? [15, 1] : [7, 2];
	return { textures: { sheet: `entity/chest/${kind}${half ? `_${half}` : ""}` }, elements: [
		box([x, 0, 1], [x + wide, 10, 15], unfolded([0, 19], [wide, 10, 14])), box([x, 9, 1], [x + wide, 14, 15], unfolded([0, 0], [wide, 5, 14])), box([lock, 7, 15], [lock + small, 11, 16], unfolded([0, 0], [small, 4, 1])),
	] };
}

function bed({ name, props }: Block): Model {
	const head = props.part === "head", v = head ? 0 : 22, sheet = (uv: number[], rotation = 0) => ({ uv: uv.map((each) => each / 4), rotation, texture: "#sheet" }), z = head ? 0 : 13;
	return { textures: { sheet: `entity/bed/${name.replace(/_bed$/, "")}`, wood: "block/oak_planks" }, elements: [
		box([0, 3, 0], [16, 9, 16], {
			up: sheet([6, v + 6, 22, v + 22]), down: sheet([28, v + 6, 44, v + 22]), west: sheet([0, v + 6, 6, v + 22], 270), east: sheet([22, v + 6, 28, v + 22], 90),
			...(head ? { north: sheet([22, v + 6, 6, v]) } : { south: sheet([22, v + 6, 38, v]) }),
		}),
		...[0, 13].map((x) => box([x, 0, z], [x + 3, 3, z + 3], all("#wood"))),
	] };
}

const woodOf = (name: string) => name.replace(/_(wall_)?(hanging_)?sign$/, "").replace(/^(sign|wall)$/, "oak");
function sign({ name }: Block): Model {
	const wood = `block/${woodOf(name)}_planks`, wall = name.includes("wall"), hanging = name.includes("hanging"), textures = { wood, post: wood };
	if (hanging) return { textures, elements: [box([1, 0, 7], [15, 10, 9], all("#wood")), ...(wall ? [box([0, 14, 6], [16, 16, 10], all("#wood"))] : [box([3, 10, 7.6], [4, 16, 8.4], all("#post")), box([12, 10, 7.6], [13, 16, 8.4], all("#post"))])] };
	return { textures, elements: wall ? [box([0, 4.5, 14.6], [16, 12.5, 16], all("#wood"))] : [box([0, 9.3, 7.3], [16, 17.3, 8.7], all("#wood")), box([7.3, 0, 7.3], [8.7, 9.3, 8.7], all("#post"))] };
}

function banner({ name }: Block): Model {
	const wall = name.endsWith("_wall_banner"), textures = { cloth: `block/${name.replace(/_(wall_)?banner$/, "")}_wool`, wood: "block/oak_planks" };
	const cloth = (from: Box, to: Box) => box(from, to, Object.fromEntries((["north", "south", "west", "east", "up", "down"] as const).map((side) => [side, { uv: [1, 0, 15, 16], texture: "#cloth" }])));
	return { textures, elements: wall ? [cloth([1.3, -11.5, 14], [14.7, 13.5, 14.6]), box([1.3, 13.5, 14], [14.7, 14.8, 15.3], all("#wood"))]
		: [box([7.3, 0, 7.3], [8.7, 28, 8.7], all("#wood")), box([1.3, 28, 7.3], [14.7, 29.3, 8.7], all("#wood")), cloth([1.3, 3, 6.7], [14.7, 28.3, 7.3])] };
}

/** The models of a block that has none of its own in the game's files, or null. */
export function specialModel(block: Block): { model: Model; y: number }[] | null {
	const { name, props } = block, way = WAYS[props.facing ?? "north"] ?? 0;
	if (/(^|_)chest$/.test(name)) return [{ model: chest(block), y: (way + 180) % 360 }];
	if (name.endsWith("_bed")) return [{ model: bed(block), y: way }];
	// A post stands in one of 16 ways; the nearest of four is near enough for a sign seen in a scene.
	const posted = (Math.round(Number(props.rotation ?? 0) / 4) % 4) * 90;
	if (/(^|_)sign$/.test(name)) return [{ model: sign(block), y: props.facing ? way : (posted + 180) % 360 }];
	if (name.endsWith("_banner")) return [{ model: banner(block), y: props.facing ? way : (posted + 180) % 360 }];
	return null;
}
