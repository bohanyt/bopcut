// A place of one's own: a model file whose named parts and empties are where people stand and what a camera shows,
// and whose surface is the floor they stand on and the walls a camera stays inside.
import { OPEN, type Setting } from "@/model3d/blocky-place";
import { glbJsonRange } from "@/model3d/bones";
import { partsOf } from "@/model3d/named-parts";
import { type Gltf, type Vec3, worldsOf } from "@/model3d/own-character";
import { trianglesOf } from "@/model3d/surface";
import { meets, solidOf } from "./sight";

export type OwnPlace = {
	setting: Setting;
	/** Its surface where the scene has it, for the camera and for whoever walks. */
	triangles: Float32Array | null;
	/** The spots that are a part of the model, and those that are an empty of it. */
	parts: string[]; empties: string[];
};

/** How far before a part somebody stands; how far a wall is looked for; from how high over a level its floor is looked for; the most spots. */
const BEFORE = 0.55, REACH = 30, OVER = 1.2, MOST = 80;
/** A part whose top is at most this high over the floor before it, and this wide, is stood on, as a stage or a carpet; one that takes this share of the whole is the place itself. */
const LOW = 0.6, WIDE = 0.8, WHOLE = 0.7;
/** So far before where a surface was roughly found it is looked for again. */
const NEAR = 0.2;
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The model as it stands in the scene: its origin is the middle of the place, with the floor there at height 0, and the
 * viewer's side is +z. A part is a spot before it (on it when it is low and wide), an empty is a spot where it is.
 * The usual spots (left, middle, right, back, front and so on) are there too where the model names none of its own.
 */
export function readOwnPlace(glb: Uint8Array, name = "your model"): OwnPlace {
	const { from: start, to: end } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(start, end))) as Gltf, worlds = worldsOf(json), nodes = json.nodes ?? [];
	const triangles = trianglesOf(glb), solids = triangles ? [solidOf(triangles)] : [], boxes = partsOf(glb), [all] = solids;
	/** Where a straight way first meets the model, to a thousandth: found roughly over the whole way, then again over its last stretch. */
	const hitAt = (from: Vec3, to: Vec3): Vec3 | undefined => {
		const rough = meets(solids, from, to);
		if (!rough) return undefined;
		const far = Math.hypot(rough[0] - from[0], rough[1] - from[1], rough[2] - from[2]), share = Math.min(1, NEAR / (far || 1));
		return meets(solids, [rough[0] + (from[0] - rough[0]) * share, rough[1] + (from[1] - rough[1]) * share, rough[2] + (from[2] - rough[2]) * share], rough) ?? rough;
	};
	/** The floor under a place: the first surface under a little over head height. */
	const floorAt = (x: number, z: number, level = 0) => round(hitAt([x, level + OVER, z], [x, level - 3, z])?.[1] ?? level);
	const wallAt = (x: number, z: number) => { const hit = hitAt([0, 1, 0], [x, 1, z]); return hit ? Math.hypot(hit[0], hit[2]) : undefined; };
	const [left, right, back] = [wallAt(-REACH, 0), wallAt(REACH, 0), wallAt(0, -REACH)], side = Math.min(left ?? REACH, right ?? REACH);
	const walls = left === undefined && right === undefined && back === undefined ? undefined : { side: round(Math.max(0.5, side - 0.3)), back: -round(Math.max(0.5, (back ?? REACH) - 0.3)) };
	const spots: Setting["spots"] = {}, parts: string[] = [], empties: string[] = [];
	const area = all ? (all.to[0] - all.from[0]) * (all.to[2] - all.from[2]) : 0;
	for (const [part, { from, to }] of boxes) {
		const [wide, deep] = [to[0] - from[0], to[2] - from[2]], [x, z] = [(from[0] + to[0]) / 2, (from[2] + to[2]) / 2];
		if (parts.length >= MOST || (area > 0 && wide * deep >= WHOLE * area)) continue;
		// Before it, on the side of the middle of the place.
		const away = Math.hypot(x, z), [dx, dz] = away < 0.05 ? [0, 1] : [-x / away, -z / away], out = Math.min(dx ? wide / 2 / Math.abs(dx) : Infinity, dz ? deep / 2 / Math.abs(dz) : Infinity) + BEFORE;
		// Stood on when its top is a step up from the floor before it: a table top or a ceiling is as thin, and lies too high.
		const on = to[1] - floorAt(x + dx * out, z + dz * out) <= LOW && wide >= WIDE && deep >= WIDE, [sx, sz] = on ? [x, z] : [x + dx * out, z + dz * out];
		spots[part] = { x: round(sx), z: round(sz), y: on ? round(to[1]) : floorAt(sx, sz), looks: { x: round(x), y: round((from[1] + to[1]) / 2), z: round(z) }, shows: [[round(from[0]), round(from[1]), round(from[2])], [round(to[0]), round(to[1]), round(to[2])], [round(dx), 0, round(dz)]] };
		parts.push(part);
	}
	for (const [index, world] of worlds) {
		const { name: empty, mesh } = nodes[index];
		if (!empty || mesh !== undefined || boxes.has(empty) || empty in spots || empties.length + parts.length >= MOST) continue;
		// A node that only holds the others together is no spot.
		if ((nodes[index].children ?? []).length) continue;
		const [x, y, z] = [world[12], world[13], world[14]];
		spots[empty] = { x: round(x), z: round(z), y: floorAt(x, z, y) };
		empties.push(empty);
	}
	for (const [usual, { x, z }] of Object.entries(OPEN)) {
		if (usual in spots || (walls && !usual.startsWith("off-") && (Math.abs(x) >= walls.side || z <= walls.back))) continue;
		spots[usual] = { x, z, y: usual.startsWith("off-") ? floorAt(0, 0) : floorAt(x, z) };
	}
	for (const spot of Object.values(spots)) if (!spot.y) delete spot.y;
	const roof = meets(solids, [0, 1.9, 0], [0, REACH, 0]), top = all ? all.to[1] : 0;
	return {
		setting: { what: `${name}${parts.length + empties.length ? `, with ${[...parts, ...empties].slice(0, 12).join(", ")}` : ""}`, light: roof ? "room" : "day", ...(walls && { walls }), ...(!roof && top > 4 && { rises: round(top) }), parts: [...boxes.keys()], spots },
		triangles, parts, empties,
	};
}
