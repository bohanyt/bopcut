// What a block looks like: which of its models its state picks, and the faces of that model, turned as the state says.
// Follows the format of Minecraft's own files (blockstates and models), so a resource pack's blocks work too.
import type { Block } from "./building";
import type { Looks } from "./jar";
import { specialModel } from "./special";

export type Vec3 = [number, number, number];
export const SIDES = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] } as const;
export type Side = keyof typeof SIDES;
const SIDE_NAMES = Object.keys(SIDES) as Side[];
/** Pictures one over another, each in its own color or in one that the place gives it (grass, leaves). */
export type Layer = { picture: string; tint: number | null };
/** Four corners in blocks from the block's low corner, against the clock seen from outside; `uv` from the picture's top left. */
export type Face = { corners: Vec3[]; uv: [number, number][]; layers: Layer[]; side: Side; /** Not seen when the block on that side is whole. */ hidden: Side | null };

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const plain = (id: unknown) => String(id).replace(/^minecraft:/, "");
export type Model = { textures: Record<string, string>; elements: Raw[] | null };

export function modelOf(looks: Looks, id: string, depth = 0): Model {
	const raw = looks.json(`models/${id}`);
	if (!isRaw(raw) || depth > 20) return { textures: {}, elements: null };
	const parent = typeof raw.parent === "string" && !raw.parent.includes("builtin") ? modelOf(looks, plain(raw.parent), depth + 1) : { textures: {}, elements: null };
	const own = isRaw(raw.textures) ? Object.fromEntries(Object.entries(raw.textures).map(([key, value]) => [key, isRaw(value) ? String(value.sprite) : String(value)])) : {};
	return { textures: { ...parent.textures, ...own }, elements: Array.isArray(raw.elements) ? raw.elements.filter(isRaw) : parent.elements };
}

/** Blocks that got another name in a later version, either way. */
const ALIASES: Record<string, string> = { grass: "short_grass", short_grass: "grass", grass_path: "dirt_path", dirt_path: "grass_path", chain: "iron_chain", iron_chain: "chain", sign: "oak_sign", wall_sign: "oak_wall_sign" };
export function stateOf(looks: Looks, name: string): Raw | null {
	for (const each of [name, ALIASES[name]]) { const raw = each && looks.json(`blockstates/${each}`); if (isRaw(raw)) return raw; }
	return null;
}

type Pick = { model: string; x: number; y: number; uvlock: boolean };
/** The models of a block's state. Where a state has several, as grass that lies four ways, `chance` (0 to 1) picks. */
export function picksOf(state: Raw, { props }: Block, chance: number): Pick[] {
	const pick = (value: unknown): Pick[] => {
		const all = (Array.isArray(value) ? value : [value]).filter(isRaw), whole = all.reduce((sum, { weight = 1 }) => sum + Number(weight), 0);
		let left = chance * whole;
		const one = all.find(({ weight = 1 }) => (left -= Number(weight)) < 0) ?? all[0];
		return one ? [{ model: plain(one.model), x: Number(one.x ?? 0), y: Number(one.y ?? 0), uvlock: one.uvlock === true }] : [];
	};
	if (isRaw(state.variants)) {
		const wanted = Object.entries(state.variants).map(([key, value]) => ({ value, needs: key.split(",").filter(Boolean).map((each) => each.split("=")) }));
		return pick((wanted.find(({ needs }) => needs.every(([key, value]) => props[key] === value)) ?? wanted.find(({ needs }) => needs.every(([key, value]) => props[key] === undefined || props[key] === value)) ?? wanted[0])?.value);
	}
	const holds = (when: unknown): boolean => {
		if (!isRaw(when)) return true;
		if (Array.isArray(when.OR)) return when.OR.some(holds);
		if (Array.isArray(when.AND)) return when.AND.every(holds);
		return Object.entries(when).every(([key, value]) => String(value).split("|").includes(props[key] ?? "false"));
	};
	return Array.isArray(state.multipart) ? state.multipart.filter(isRaw).flatMap(({ when, apply }) => (holds(when) ? pick(apply) : [])) : [];
}

// A quarter turn about x and about y, as a blockstate turns its model.
const quarter = (value: number) => ((Math.round(value / 90) % 4) + 4) % 4;
const turn = (place: Vec3, x: number, y: number): Vec3 => {
	let [a, b, c] = place;
	for (let i = quarter(x); i > 0; i--) [a, b, c] = [a, c, -b];
	for (let i = quarter(y); i > 0; i--) [a, b, c] = [-c, b, a];
	return [a, b, c];
};
const sideOf = (way: Vec3): Side => SIDE_NAMES.reduce((best, side) => { const dot = (name: Side) => SIDES[name].reduce((sum: number, each, i) => sum + each * way[i], 0); return dot(side) > dot(best) + 1e-6 ? side : best; });

/** The corners of a box's side: top left, bottom left, bottom right, top right, seen from outside. */
const cornersOf = (side: Side, [x1, y1, z1]: Vec3, [x2, y2, z2]: Vec3): Vec3[] => ({
	north: [[x2, y2, z1], [x2, y1, z1], [x1, y1, z1], [x1, y2, z1]], south: [[x1, y2, z2], [x1, y1, z2], [x2, y1, z2], [x2, y2, z2]],
	west: [[x1, y2, z1], [x1, y1, z1], [x1, y1, z2], [x1, y2, z2]], east: [[x2, y2, z2], [x2, y1, z2], [x2, y1, z1], [x2, y2, z1]],
	up: [[x1, y2, z1], [x1, y2, z2], [x2, y2, z2], [x2, y2, z1]], down: [[x1, y1, z2], [x1, y1, z1], [x2, y1, z1], [x2, y1, z2]],
} as Record<Side, Vec3[]>)[side];
/** Where a place on a side lies in its picture when the model does not say (16ths). */
const pictureAt = (side: Side, [x, y, z]: Vec3): [number, number] => ({ down: [x, 16 - z], up: [x, z], north: [16 - x, 16 - y], south: [x, 16 - y], west: [z, 16 - y], east: [16 - z, 16 - y] } as Record<Side, [number, number]>)[side];

function spun(place: Vec3, rotation: unknown): Vec3 {
	if (!isRaw(rotation) || !Array.isArray(rotation.origin)) return place;
	const origin = rotation.origin.map(Number), axes = typeof rotation.axis === "string" ? [[rotation.axis, Number(rotation.angle ?? 0)] as const] : (["x", "y", "z"] as const).map((axis) => [axis, Number(rotation[axis] ?? 0)] as const);
	let own = place.map((each, i) => each - origin[i]) as Vec3;
	for (const [axis, angle] of axes) {
		const by = (angle * Math.PI) / 180, cos = Math.cos(by), sin = Math.sin(by), grown = rotation.rescale === true && cos ? 1 / cos : 1, [x, y, z] = own;
		if (angle) own = axis === "x" ? [x, (y * cos - z * sin) * grown, (y * sin + z * cos) * grown] : axis === "y" ? [(x * cos + z * sin) * grown, y, (-x * sin + z * cos) * grown] : [(x * cos - y * sin) * grown, (x * sin + y * cos) * grown, z];
	}
	return own.map((each, i) => each + origin[i]) as Vec3;
}

/** The faces of one model, turned. */
export function facesOf({ textures, elements }: Model, { x, y, uvlock }: Omit<Pick, "model">): Face[] {
	const named = (name: string) => { let found = name; for (let i = 0; found.startsWith("#") && i < 20; i++) found = textures[found.slice(1)] ?? ""; return plain(found); };
	const faces: Face[] = [], known = new Map<string, Face>(), about = (place: Vec3) => turn(place.map((each) => each - 8) as Vec3, x, y).map((each) => each + 8) as Vec3;
	for (const element of elements ?? []) {
		const [from, to] = [element.from, element.to].map((each) => (Array.isArray(each) ? each.map(Number) : [0, 0, 0]) as Vec3);
		if (!isRaw(element.faces)) continue;
		for (const [name, face] of Object.entries(element.faces)) {
			if (!(name in SIDES) || !isRaw(face)) continue;
			const side = name as Side, flat = cornersOf(side, from, to), picture = named(String(face.texture));
			if (!picture || picture === "missingno") continue;
			const at = flat.map((corner) => about(spun(corner, element.rotation))), edge = flat.map((corner) => spun(corner, element.rotation));
			const [a, b, d] = edge, way: Vec3 = [0, 1, 2].map((i) => { const [j, k] = [(i + 1) % 3, (i + 2) % 3]; return (b[j] - a[j]) * (d[k] - a[k]) - (b[k] - a[k]) * (d[j] - a[j]); }) as Vec3;
			const looksTo = sideOf(turn(way.some((each) => each) ? way : [...SIDES[side]], x, y));
			let uv: [number, number][];
			if (uvlock && !element.rotation) uv = at.map((corner) => pictureAt(looksTo, corner));
			else {
				const [u0, v0, u1, v1] = Array.isArray(face.uv) ? face.uv.map(Number) : [...pictureAt(side, flat[0]), ...pictureAt(side, flat[2])], four: [number, number][] = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
				uv = four.map((_, i) => four[(i + quarter(Number(face.rotation ?? 0))) % 4]);
			}
			const made: Face = {
				corners: at.map((corner) => corner.map((each) => each / 16) as Vec3), uv: uv.map(([u, v]) => [u / 16, v / 16]), side: looksTo,
				layers: [{ picture, tint: typeof face.tintindex === "number" ? face.tintindex : null }], hidden: typeof face.cullface === "string" ? sideOf(turn([...(SIDES[(face.cullface === "bottom" ? "down" : face.cullface === "top" ? "up" : face.cullface) as Side] ?? SIDES[side])], x, y)) : null,
			};
			// Two faces in the same place, as grass over the side of its dirt, are one picture over the other.
			const key = `${made.corners.map((corner) => corner.map((each) => each.toFixed(4)))} ${made.uv.map((each) => each.map((value) => value.toFixed(4)))}`, under = known.get(key);
			if (under) under.layers.push(...made.layers); else { known.set(key, made); faces.push(made); }
		}
	}
	return faces;
}

/** The faces of a block in its state; none for one whose shape is not known here (`null`). */
export function blockFaces(looks: Looks, block: Block, chance: number): Face[] | null {
	const special = specialModel(block);
	if (special) return special.flatMap(({ model, y }) => facesOf(model, { x: 0, y, uvlock: false }));
	const state = stateOf(looks, block.name), picks = state ? picksOf(state, block, chance) : [], models = picks.map((pick) => ({ pick, model: modelOf(looks, pick.model) }));
	if (!state || (models.length && models.every(({ model }) => !model.elements))) return null;
	return models.flatMap(({ pick, model }) => facesOf(model, pick));
}
