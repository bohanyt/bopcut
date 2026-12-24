// A building made of blocks as one 3D model: only the faces that can be seen, each block's own shape and picture, soft
// shadows in the corners as the game has them, and what glows. One unit is a block, as for the blocky characters. The
// ground is at 0 and the middle of the building at x 0 and z 0.
import { emptyGeometry, type Geometry, GlbWriter, linearColor } from "@/model3d/glb-writer";
import { encodePng } from "@/model3d/png";
import type { SkinPicture } from "@/model3d/skin-face";
import { type Area, FAR, onStage, setOf, turnOfArea } from "./areas";
import { type Block, blockOf, type Building } from "./building";
import { glowOf } from "./glow";
import type { Looks } from "./jar";
import { blockFaces, type Face, type Layer, type Side, SIDES, type Vec3 } from "./shapes";

/** So many faces a browser still shows easily. */
export const MAX_FACES = 400_000;
/** Lamps that are put in the model: each one makes every picture of the scene slower. */
const MAX_LAMPS = 12, STAGE_LAMPS = 6;
/** How light a corner is with three, two, one or no blocks around it. */
const CORNER = [0.42, 0.62, 0.8, 1];

const GRASS = "#91bd59", FOLIAGE = "#77ab2f", WATER = "#3f76e4";
const LEAVES: Record<string, string> = { spruce_leaves: "#619961", birch_leaves: "#80a755", mangrove_leaves: "#92c648", lily_pad: "#208030", vine: FOLIAGE, attached_melon_stem: "#e0c71c", attached_pumpkin_stem: "#e0c71c", redstone_wire: "#c81e10", water_cauldron: WATER };
const tintOf = ({ name, props }: Block) => LEAVES[name] ?? (name.endsWith("_leaves") ? FOLIAGE : /(melon|pumpkin)_stem$/.test(name) ? ["#00ff00", "#20f704", "#40ef08", "#60e70c", "#80df10", "#a0d714", "#c0cf18", "#e0c71c"][Number(props.age ?? 7)] ?? GRASS : GRASS);

type Kind = "solid" | "holes" | "clear";
type Tile = { png: Uint8Array; glow: Uint8Array | null; kind: Kind };
const hexOf = (color: string) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));

/** One picture of the layers over each other, each in its color. Of a moving picture, its first. */
function painted(looks: Looks, layers: readonly Layer[], tint: string): { size: number; rgba: Uint8Array } | null {
	const all = layers.flatMap((layer) => { const picture = looks.picture(layer.picture); return picture ? [{ picture, color: layer.tint === null ? null : hexOf(tint) }] : []; });
	if (!all.length) return null;
	const size = Math.max(...all.map(({ picture }) => picture.width)), rgba = new Uint8Array(size * size * 4);
	for (const { picture: { width, height, rgba: from }, color } of all) {
		const high = Math.min(width, height);
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
			const at = (y * size + x) * 4, source = (Math.floor((y * high) / size) * width + Math.floor((x * width) / size)) * 4, over = from[source + 3] / 255, under = rgba[at + 3] / 255, whole = over + under * (1 - over);
			if (!whole) continue;
			for (let i = 0; i < 3; i++) rgba[at + i] = Math.round(((from[source + i] * (color ? color[i] / 255 : 1)) * over + rgba[at + i] * under * (1 - over)) / whole);
			rgba[at + 3] = Math.round(whole * 255);
		}
	}
	return { size, rgba };
}

function tileOf(looks: Looks, layers: readonly Layer[], tint: string, glows: boolean): Tile | null {
	const picture = painted(looks, layers, tint);
	if (!picture) return null;
	const { size, rgba } = picture, clear = Array.from({ length: size * size }, (_, i) => rgba[i * 4 + 3]);
	const kind: Kind = clear.every((alpha) => alpha > 250) ? "solid" : clear.filter((alpha) => alpha > 12 && alpha < 243).length > size ? "clear" : "holes";
	let glow: Uint8Array | null = null;
	if (glows) {
		// Its bright part shines: the flame of a torch and not its stick.
		const light = Array.from({ length: size * size }, (_, i) => (rgba[i * 4 + 3] ? Math.max(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) : 0)), least = Math.max(...light) * 0.72, bright = new Uint8Array(rgba.length);
		for (let i = 0; i < light.length; i++) bright.set(light[i] >= least ? [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], 255] : [0, 0, 0, 255], i * 4);
		glow = encodePng({ width: size, height: size, rgba: bright });
	}
	return { png: encodePng({ width: size, height: size, rgba }), glow, kind };
}

/** A fluid's box: lower on top where the same does not stand above it. */
function fluidFaces(picture: string, tint: number | null, high: number): Face[] {
	const faces = blockFaces({ name: "", picture: () => null, json: (file) => (file.startsWith("models/") ? { textures: { it: picture }, elements: [{ from: [0, 0, 0], to: [16, high, 16], faces: Object.fromEntries(Object.keys(SIDES).map((side) => [side, { texture: "#it", ...(side !== "up" || high === 16 ? { cullface: side } : {}), ...(tint !== null && { tintindex: tint }) }])) }] } : { variants: { "": { model: "fluid" } } }) }, { name: "fluid", props: {}, key: "" }, 0);
	return faces ?? [];
}
const WET = new Set(["water", "bubble_column", "kelp", "kelp_plant", "seagrass", "tall_seagrass"]);
const isWet = (block: Block | null) => !!block && (WET.has(block.name) || block.props.waterlogged === "true");

/** The same number for the same place every time, 0 to 1. */
const chanceAt = (x: number, y: number, z: number) => { let n = (x * 3_129_871) ^ (z * 116_129_781) ^ y; n = Math.imul(n, n * 42_317_861 + n * 11); return ((n >>> 16) & 0xffff) / 0x10000; };

export type Lamp = { at: Vec3; color: string; level: number };
export type BuildingModel = { glb: Uint8Array; faces: number; lamps: number; /** Blocks whose looks are not known, with how many there are. */ left: Record<string, number>; /** On the stage of an area: what one cannot see through, nine numbers a triangle, by the part of the building it is in. */ solids: Float32Array[] };
/** How large the parts are that what one cannot see through is given in, and how far from the stage it matters. */
const PART = 6, NEAR = 14;

/** The model of a building; with an area, as the set around its stage. */
export function buildingGlb(whole: Building, looks: Looks, area?: Area): BuildingModel {
	const building = area ? setOf(whole, area) : whole;
	const [wide, , deep] = building.size, left: Record<string, number> = {}, middle: Vec3 = [wide / 2, 0, deep / 2];
	const tiles = new Map<string, { tile: Tile | null; geometry: Geometry; shade: number[] }>(), tileKey = (layers: readonly Layer[], tint: string, glows: boolean) => `${layers.map(({ picture, tint: own }) => `${picture}${own === null ? "" : tint}`).join("+")}${glows ? "*" : ""}`;
	const tile = (layers: readonly Layer[], tint: string, glows: boolean) => {
		const key = tileKey(layers, tint, glows);
		let found = tiles.get(key);
		if (!found) { found = { tile: tileOf(looks, layers, tint, glows), geometry: emptyGeometry(), shade: [] }; tiles.set(key, found); }
		return found;
	};
	// A block's looks are worked out once for each way it lies.
	type Shape = { faces: Face[] | null; whole: Set<Side>; full: boolean };
	const shapes = new Map<string, Shape[]>(), WAYS = 4;
	const shapeOf = (block: Block, x: number, y: number, z: number): Shape => {
		let all = shapes.get(block.key);
		if (!all) {
			const tint = tintOf(block), glows = !!glowOf(block);
			all = Array.from({ length: WAYS }, (_, i): Shape => {
				const faces = block.name === "water" || block.name === "bubble_column" || block.name === "lava" ? [] : blockFaces(looks, block, (i + 0.5) / WAYS), whole = new Set<Side>();
				for (const { corners, layers, side } of faces ?? []) {
					const axis = SIDES[side].findIndex((each) => each), edge = SIDES[side][axis] > 0 ? 1 : 0;
					if (corners.every((corner) => corner.every((each, j) => (j === axis ? Math.abs(each - edge) < 1e-4 : each < 1e-4 || each > 1 - 1e-4))) && tile(layers, tint, glows).tile?.kind === "solid") whole.add(side);
				}
				return { faces, whole, full: whole.size === 6 };
			});
			shapes.set(block.key, all);
		}
		return all[Math.floor(chanceAt(x, y, z) * WAYS)];
	};
	const OTHER: Record<Side, Side> = { up: "down", down: "up", north: "south", south: "north", west: "east", east: "west" };
	const covers = (x: number, y: number, z: number, side: Side) => { const [a, b, c] = SIDES[side], next = building.at(x + a, y + b, z + c); return !!next && shapeOf(next, x + a, y + b, z + c).whole.has(OTHER[side]); };
	const full = (x: number, y: number, z: number) => { const block = building.at(x, y, z); return !!block && !glowOf(block) && shapeOf(block, x, y, z).full; };
	let faces = 0;
	const parts = new Map<string, number[]>(), staged = area && ((corner: Vec3) => onStage(area, corner));
	const put = ({ corners, uv, layers, side }: Face, x: number, y: number, z: number, tint: string, glows: boolean) => {
		const { tile: found, geometry: { pos, normal, uv: uvs, idx }, shade } = tile(layers, tint, glows);
		if (!found) return;
		if (++faces > MAX_FACES) throw new Error(`This building has more than ${MAX_FACES} faces to show. Save a smaller part of it.`);
		const axis = SIDES[side].findIndex((each) => each), [u, v] = [(axis + 1) % 3, (axis + 2) % 3], edge = SIDES[side][axis] > 0 ? 1 : 0, out = corners.every((corner) => Math.abs(corner[axis] - edge) < 1e-3) ? SIDES[side] : [0, 0, 0];
		const taken = (a: number, b: number) => { const at = [x + out[0], y + out[1], z + out[2]]; at[u] += a; at[v] += b; return full(at[0], at[1], at[2]); };
		// How dark each corner of the block's side is, and between them what lies between.
		const dark = glows ? null : [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => { const one = taken(a, 0), two = taken(0, b); return CORNER[one && two ? 0 : 3 - Number(one) - Number(two) - Number(taken(a, b))]; });
		const light = corners.map((corner) => { if (!dark) return 1; const [s, t] = [u, v].map((i) => Math.min(1, Math.max(0, corner[i]))); return dark[0] * (1 - s) * (1 - t) + dark[1] * s * (1 - t) + dark[2] * (1 - s) * t + dark[3] * s * t; });
		const [a, b, , d] = corners, one = b.map((each, i) => each - a[i]), two = d.map((each, i) => each - a[i]), way = [one[1] * two[2] - one[2] * two[1], one[2] * two[0] - one[0] * two[2], one[0] * two[1] - one[1] * two[0]], long = Math.hypot(...way) || 1, base = pos.length / 3;
		corners.forEach((corner, i) => {
			pos.push(corner[0] + x - middle[0], corner[1] + y, corner[2] + z - middle[2]);
			normal.push(...way.map((each) => each / long));
			uvs.push(...uv[i]);
			shade.push(Math.round(light[i] * 255));
		});
		if (staged && found.kind !== "clear") {
			const at = corners.map((corner) => staged([corner[0] + x, corner[1] + y, corner[2] + z]));
			if (at[0].every((each) => Math.abs(each) < NEAR)) { const key = at[0].map((each) => Math.floor(each / PART)).join(), part = parts.get(key) ?? []; part.push(...at[0], ...at[1], ...at[2], ...at[0], ...at[2], ...at[3]); parts.set(key, part); }
		}
		// Cut from its darker corner to the other, so the shadow in a corner is round.
		idx.push(...(light[0] + light[2] >= light[1] + light[3] ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0]).map((each) => base + each));
	};
	const lamps: Lamp[] = [], fluid = { water: [fluidFaces("block/water_still", 0, 14.2), fluidFaces("block/water_still", 0, 16)], lava: [fluidFaces("block/lava_still", null, 14.2), fluidFaces("block/lava_still", null, 16)] };
	building.each((block, x, y, z) => {
		const shape = shapeOf(block, x, y, z), glow = glowOf(block), tint = tintOf(block);
		if (!shape.faces) left[block.name] = (left[block.name] ?? 0) + 1;
		if (glow && glow.level >= 5) lamps.push({ at: [x + 0.5 - middle[0], y + 0.6, z + 0.5 - middle[2]], color: glow.color, level: glow.level });
		for (const face of shape.faces ?? []) {
			if (face.hidden) {
				if (covers(x, y, z, face.hidden)) continue;
				const [a, b, c] = SIDES[face.hidden], next = building.at(x + a, y + b, z + c);
				// Panes of glass beside each other are one pane.
				if (next?.name === block.name && /glass|ice$|slime|honey|portal|bars$/.test(block.name)) continue;
			}
			put(face, x, y, z, tint, !!glow);
		}
		const kind = isWet(block) ? "water" : block.name === "lava" ? "lava" : null;
		if (kind) {
			const same = (next: Block | null) => (kind === "water" ? isWet(next) : next?.name === "lava"), under = same(building.at(x, y + 1, z));
			for (const face of fluid[kind][under ? 1 : 0]) { const [a, b, c] = SIDES[face.side]; if (!same(building.at(x + a, y + b, z + c)) && !((face.hidden || under) && covers(x, y, z, face.side))) put(face, x, y, z, WATER, kind === "lava"); }
		}
	});
	if (!faces) throw new Error("Nothing of this building can be shown.");
	if (area && area.ground.y <= area.at[1]) spread(area, building, (layers, tint) => tile(layers, tint, false), looks);
	const shown = [...tiles.values()].filter(({ tile: found, geometry }) => found && geometry.idx.length) as { tile: Tile; geometry: Geometry; shade: number[] }[];
	if (!area) return write(shown, brightest(lamps), { faces, left, solids: [] });
	// Of many lamps, those near the stage.
	const near = lamps.map((lamp) => ({ lamp, far: Math.hypot(...onStage(area, [lamp.at[0] + middle[0], lamp.at[1], lamp.at[2] + middle[2]])) })).filter(({ far }) => far < 24).map(({ lamp, far }) => ({ ...lamp, level: lamp.level / (1 + (far / 9) ** 2) }));
	const lit = brightest(near, STAGE_LAMPS), strong = new Map(lamps.map(({ color, level }) => [color, level]));
	return write(shown, lit.map((lamp) => ({ ...lamp, level: strong.get(lamp.color) ?? lamp.level })), { faces, left, solids: [...parts.values()].map((part) => Float32Array.from(part)) }, { translation: onStage(area, middle), turned: turnOfArea(area) });
}

/** The ground around the building, out to where the sky begins. */
function spread(area: Area, { size: [wide, , deep] }: Building, tile: (layers: readonly Layer[], tint: string) => { tile: Tile | null; geometry: Geometry; shade: number[] }, looks: Looks): void {
	const { y } = area.ground, [grass] = ["grass_block", "dirt"].filter((name) => looks.json(`blockstates/${name}`)), block = area.ground.block ?? (grass ? blockOf(grass, { snowy: "false" }) : null);
	const top = block && blockFaces(looks, block, 0)?.find(({ side }) => side === "up"), { tile: found, geometry, shade } = top ? tile(top.layers, tintOf(block)) : { tile: null, geometry: emptyGeometry(), shade: [] };
	if (!found) return;
	const [x1, z1] = [area.at[0] - FAR, area.at[2] - FAR].map(Math.floor), [x2, z2] = [area.at[0] + FAR, area.at[2] + FAR].map(Math.ceil);
	const [west, east, north, south] = [Math.max(x1, 0), Math.min(x2, wide), Math.max(z1, 0), Math.min(z2, deep)];
	for (const [fromX, fromZ, toX, toZ] of [[x1, z1, x2, north], [x1, south, x2, z2], [x1, north, west, south], [east, north, x2, south]]) {
		if (toX <= fromX || toZ <= fromZ) continue;
		const base = geometry.pos.length / 3;
		for (const [x, z] of [[fromX, fromZ], [fromX, toZ], [toX, toZ], [toX, fromZ]]) { geometry.pos.push(x - wide / 2, y, z - deep / 2); geometry.normal.push(0, 1, 0); geometry.uv.push(x, z); shade.push(255); }
		geometry.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
	}
}

/** The lamps that light the most, those near each other as one. */
export function brightest(lamps: readonly Lamp[], most = MAX_LAMPS): Lamp[] {
	let near = 2.5, groups: (Lamp & { many: number })[];
	do {
		groups = [];
		for (const lamp of lamps) {
			const group = groups.find(({ at, color }) => color === lamp.color && Math.hypot(...at.map((each, i) => each - lamp.at[i])) < near);
			if (!group) { groups.push({ ...lamp, many: 1 }); continue; }
			group.at = group.at.map((each, i) => (each * group.many + lamp.at[i]) / (group.many + 1)) as Vec3;
			group.level = Math.max(group.level, lamp.level);
			group.many++;
		}
		near *= 1.6;
	} while (groups.length > most && near < 200);
	return groups.sort((a, b) => b.level * Math.sqrt(b.many) - a.level * Math.sqrt(a.many)).slice(0, most).map(({ many, level, ...lamp }) => ({ ...lamp, level: Math.min(30, level * Math.sqrt(many)) }));
}

/** Light of a lamp of the game's strongest kind (candela). */
const STRONGEST = 22;
function write(parts: readonly { tile: Tile; geometry: Geometry; shade: number[] }[], lamps: readonly Lamp[], told: Pick<BuildingModel, "faces" | "left" | "solids">, stage?: { translation: Vec3; turned: number }): BuildingModel {
	const file = new GlbWriter(), images: object[] = [], textures: object[] = [], materials: object[] = [], primitives: object[] = [];
	const texture = (png: Uint8Array) => { images.push({ bufferView: file.view(png), mimeType: "image/png" }); textures.push({ source: images.length - 1, sampler: 0 }); return { index: textures.length - 1 }; };
	for (const { tile, geometry, shade } of parts) {
		materials.push({
			pbrMetallicRoughness: { baseColorTexture: texture(tile.png), metallicFactor: 0, roughnessFactor: 0.9 }, ...(tile.kind === "holes" ? { alphaMode: "MASK", alphaCutoff: 0.5, doubleSided: true } : tile.kind === "clear" ? { alphaMode: "BLEND" } : {}),
			...(tile.glow && { emissiveTexture: texture(tile.glow), emissiveFactor: [1, 1, 1], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2.5 } } }),
		});
		primitives.push(file.primitive(geometry, materials.length - 1, undefined, shade));
	}
	const glows = parts.some(({ tile }) => tile.glow), nodes: object[] = [{ name: "Building", mesh: 0, ...(stage && { translation: stage.translation, rotation: [0, Math.sin((stage.turned * Math.PI) / 360), 0, Math.cos((stage.turned * Math.PI) / 360)] }), ...(lamps.length && { children: lamps.map((_, i) => i + 1) }) }, ...lamps.map(({ at }, i) => ({ name: `Lamp ${i + 1}`, translation: at, extensions: { KHR_lights_punctual: { light: i } } }))];
	const glb = file.finish({
		asset: { version: "2.0", generator: "bopcut building" }, scene: 0, scenes: [{ nodes: [0] }], nodes, meshes: [{ name: "Building", primitives }], materials, textures, images,
		// Crisp from near and calm from afar, as in the game.
		samplers: [{ magFilter: 9728, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
		...((lamps.length || glows) && { extensionsUsed: [...(lamps.length ? ["KHR_lights_punctual"] : []), ...(glows ? ["KHR_materials_emissive_strength"] : [])] }),
		...(lamps.length && { extensions: { KHR_lights_punctual: { lights: lamps.map(({ color, level }) => ({ type: "point", color: linearColor(hexOf(color)), intensity: (STRONGEST * level) / 15, range: level + 2, extras: { perBlock: true } })) } } }),
	});
	return { glb, lamps: lamps.length, ...told };
}
