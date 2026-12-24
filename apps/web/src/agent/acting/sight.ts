// What stands between the camera and what a shot is of: the triangles of the place and of the things in it, so that a
// camera does not look at the side of a machine or at a lamp post.
import type { Vec3 } from "@/model3d/own-character";
import { type Placed, turned } from "./rig";

/** Something that stands in a scene, in its units: its triangles, nine numbers each, and the space they take. */
export type Solid = { name?: string; from: Vec3; to: Vec3; triangles: Float32Array };

/** The triangles of a file where the scene has them. */
export function solidOf(triangles: Float32Array, name?: string, { place, turn }: Partial<Placed> = {}, scale = 1): Solid {
	const out = new Float32Array(triangles.length), from: Vec3 = [Infinity, Infinity, Infinity], to: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < triangles.length; i += 3) {
		const own: Vec3 = [triangles[i] * scale, triangles[i + 1] * scale, triangles[i + 2] * scale], at = turn ? turned(turn, own) : own;
		for (const axis of [0, 1, 2]) { const value = at[axis] + (place?.[axis] ?? 0); out[i + axis] = value; from[axis] = Math.min(from[axis], value); to[axis] = Math.max(to[axis], value); }
	}
	return { ...(name && { name }), from, to, triangles: out };
}

/** Where the straight way from one place to another first meets these. */
export function meets(solids: readonly Solid[], from: Vec3, to: Vec3): Vec3 | undefined {
	const at = (share: number) => from.map((value, i) => value + (to[i] - value) * share) as Vec3;
	if (!between(solids, from, to)) return undefined;
	let [clear, through] = [0, 1];
	for (let step = 0; step < 9; step++) { const half = (clear + through) / 2; if (between(solids, from, at(half))) through = half; else clear = half; }
	return at(through);
}

/** The first of these that the straight way from one place to another goes through. */
export function between(solids: readonly Solid[], a: Vec3, b: Vec3): Solid | undefined {
	const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
	return solids.find(({ from, to, triangles: t }) => {
		let [near, far] = [0, 1];
		for (const axis of [0, 1, 2]) {
			const way = b[axis] - a[axis], [one, two] = [(from[axis] - a[axis]) / (way || 1e-9), (to[axis] - a[axis]) / (way || 1e-9)];
			near = Math.max(near, Math.min(one, two)); far = Math.min(far, Math.max(one, two));
		}
		if (near > far) return false;
		for (let i = 0; i < t.length; i += 9) {
			const [ux, uy, uz, vx, vy, vz] = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2], t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]];
			const [px, py, pz] = [dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx], size = ux * px + uy * py + uz * pz;
			if (Math.abs(size) < 1e-12) continue;
			const [sx, sy, sz] = [a[0] - t[i], a[1] - t[i + 1], a[2] - t[i + 2]], u = (sx * px + sy * py + sz * pz) / size;
			if (u < 0 || u > 1) continue;
			const [qx, qy, qz] = [sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux], v = (dx * qx + dy * qy + dz * qz) / size, along = (vx * qx + vy * qy + vz * qz) / size;
			if (v >= 0 && u + v <= 1 && along > 0 && along < 1) return true;
		}
		return false;
	});
}
