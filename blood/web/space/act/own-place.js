// A model that is a place: a hall, a street, a stage. Its named parts and empties are where people stand, its surface is
// the floor they stand on, and its walls are what a camera stays inside. Read from the file alone, without three.js.
import { glbJsonRange } from "./glb.js";
import { worldsOf } from "./figure.js";
import { partsOf } from "./named-parts.js";
import { trianglesOf } from "./surface.js";

/** How far before a part one stands. */
const BEFORE = 0.55;
/** How far a wall is looked for, and how far before it a camera stops. */
const REACH = 30;
const OFF_WALL = 0.3;
/** From how high over a level its floor is looked for, and over how high a step somebody walks. */
const OVER = 1.2;
const STEP = 0.6;
/** Under this somebody has no room for their head. */
const ROOF = 1.9;
/** A part is stood on when its top is no more than a step up and it is this wide; one that takes this share of all the ground is the place itself. */
const WIDE = 0.8;
const WHOLE = 0.7;
const MOST = 80;

const tidy = (value) => Math.round(value * 1000) / 1000;

/** The triangles of a surface, and where a straight way first meets one of them. */
export class Surface {
	#t;
	#bounds;

	constructor(triangles) {
		this.#t = triangles;
		this.#bounds = new Float32Array((triangles.length / 9) * 4);
		for (let i = 0, k = 0; i < triangles.length; i += 9, k += 4) {
			this.#bounds[k] = Math.min(triangles[i], triangles[i + 3], triangles[i + 6]);
			this.#bounds[k + 1] = Math.max(triangles[i], triangles[i + 3], triangles[i + 6]);
			this.#bounds[k + 2] = Math.min(triangles[i + 2], triangles[i + 5], triangles[i + 8]);
			this.#bounds[k + 3] = Math.max(triangles[i + 2], triangles[i + 5], triangles[i + 8]);
		}
	}

	/** The share of the way from `a` to `b` at which that is, or nothing. */
	meets(a, b) {
		const [t, bounds] = [this.#t, this.#bounds];
		const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
		const [left, right, back, front] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[2], b[2]), Math.max(a[2], b[2])];
		let nearest = Infinity;
		for (let i = 0, k = 0; i < t.length; i += 9, k += 4) {
			if (bounds[k] > right || bounds[k + 1] < left || bounds[k + 2] > front || bounds[k + 3] < back) continue;
			const [ux, uy, uz] = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]];
			const [vx, vy, vz] = [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]];
			const [px, py, pz] = [dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx];
			const size = ux * px + uy * py + uz * pz;
			if (Math.abs(size) < 1e-12) continue;
			const [sx, sy, sz] = [a[0] - t[i], a[1] - t[i + 1], a[2] - t[i + 2]];
			const u = (sx * px + sy * py + sz * pz) / size;
			if (u < 0 || u > 1) continue;
			const [qx, qy, qz] = [sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux];
			const v = (dx * qx + dy * qy + dz * qz) / size;
			if (v < 0 || u + v > 1) continue;
			const along = (vx * qx + vy * qy + vz * qz) / size;
			if (along > 0 && along <= 1 && along < nearest) nearest = along;
		}
		return nearest < Infinity ? nearest : undefined;
	}
}

/**
 * The place a file is. Its origin is the middle, with the floor there at height 0, and the viewer's side is +z. `grown`:
 * how large a unit of the file is in the scene, where a person is 1.9 tall. All that comes back is in the file's units.
 *
 * `spots`: by name `{ x, z, y, looks }`. A named part is one before it, on the side of the middle, or on it when it is low
 * and wide; `looks` is then its middle. A named empty that holds nothing is one where it is, on the floor under it.
 * `walls`: `{ side, back }`, how far a camera may go to either side and (below 0) back, or nothing in the open and for
 * what is closed to the front as well, as a tower: that is seen from outside. `roof`:
 * whether something is over the middle. `floorAt(x, z, level)`: how high the floor is for whoever comes from `level`.
 */
export function readPlace(glb, grown = 1) {
	const { from: start, to: end } = glbJsonRange(glb);
	const json = JSON.parse(new TextDecoder().decode(glb.subarray(start, end)));
	const triangles = trianglesOf(glb);
	const surface = triangles && new Surface(triangles);
	/** A length of a person's in the file's units. */
	const own = (length) => length / grown;
	const under = (x, z, level, over) => {
		const [from, to] = [level + over, level - own(3)];
		const share = surface?.meets([x, from, z], [x, to, z]);
		return share === undefined ? level : tidy(from + (to - from) * share);
	};
	const wallAt = (x, z) => {
		const share = surface?.meets([0, own(1), 0], [own(x), own(1), own(z)]);
		return share === undefined ? undefined : share * own(REACH);
	};
	const [left, right, back, front] = [wallAt(-REACH, 0), wallAt(REACH, 0), wallAt(0, -REACH), wallAt(0, REACH)];
	const isClosed = [left, right, back, front].every((each) => each !== undefined);
	const inside = (far) => tidy(Math.max(own(0.5), (far ?? own(REACH)) - own(OFF_WALL)));
	const walls = isClosed || [left, right, back].every((each) => each === undefined) ? undefined : { side: inside(Math.min(left ?? Infinity, right ?? Infinity, own(REACH))), back: -inside(back) };

	const boxes = partsOf(glb);
	const area = (({ from, to }) => (to[0] - from[0]) * (to[2] - from[2]))(boxOf(boxes));
	const spots = {};
	for (const [name, { from, to }] of boxes) {
		const [wide, deep] = [to[0] - from[0], to[2] - from[2]];
		if (Object.keys(spots).length >= MOST || (area > 0 && wide * deep >= WHOLE * area)) continue;
		const [x, z] = [(from[0] + to[0]) / 2, (from[2] + to[2]) / 2];
		const away = Math.hypot(x, z);
		const [dx, dz] = away < own(0.05) ? [0, 1] : [-x / away, -z / away];
		const out = Math.min(dx ? wide / 2 / Math.abs(dx) : Infinity, dz ? deep / 2 / Math.abs(dz) : Infinity) + own(BEFORE);
		const before = { x: x + dx * out, z: z + dz * out };
		const level = under(before.x, before.z, 0, own(OVER));
		// A table top or a roof is as thin as a stage, and lies too high.
		const isStoodOn = to[1] - level <= own(STEP) && wide >= own(WIDE) && deep >= own(WIDE);
		spots[name] = {
			...(isStoodOn ? { x: tidy(x), z: tidy(z), y: tidy(to[1]) } : { x: tidy(before.x), z: tidy(before.z), y: level }),
			looks: { x: tidy(x), y: tidy((from[1] + to[1]) / 2), z: tidy(z) },
		};
	}
	for (const [index, world] of worldsOf(json)) {
		const { name, mesh, children = [] } = json.nodes[index];
		if (!name || mesh !== undefined || children.length || boxes.has(name) || name in spots || Object.keys(spots).length >= MOST) continue;
		const [x, y, z] = [world[12], world[13], world[14]];
		spots[name] = { x: tidy(x), z: tidy(z), y: under(x, z, y, own(OVER)) };
	}
	return {
		spots,
		walls,
		roof: surface?.meets([0, own(ROOF), 0], [0, own(REACH), 0]) !== undefined,
		...(surface && { floorAt: (x, z, level, over = own(STEP) + 1e-3) => under(x, z, level, over) }),
	};
}

/** The box around all of these. */
function boxOf(boxes) {
	const all = [...boxes.values()];
	const least = (pick, side) => [0, 1, 2].map((i) => pick(...all.map((box) => box[side][i])));
	return all.length ? { from: least(Math.min, "from"), to: least(Math.max, "to") } : { from: [0, 0, 0], to: [0, 0, 0] };
}
