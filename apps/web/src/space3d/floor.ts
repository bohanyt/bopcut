// What a model in a 3D scene stands on, so that a drag of it goes along the floor and not through it.
import { AXES } from "./drags";
import type { SceneObject } from "./scene-objects";
import type { Vec } from "./sight";

/** A foot this share of the model's height over the floor, or into it, still stands on it: files are never exact. */
const LOOSE = 0.05;
/** As much for a low one, in canvas pixels. */
const LEAST = 4;

/**
 * The middle under a model that stands on the ground, or on the surface of another model; null for one in
 * the air and for anything else. `others`: what does not move along with it.
 */
export function footOf({ kind, corners }: SceneObject, others: readonly SceneObject[], hitModel?: (object: SceneObject, ray: { from: Vec; toward: Vec }) => number | null | undefined): Vec | null {
	if (kind !== "model" || !corners.length) return null;
	const [x, y, z] = rangesOf(corners);
	const foot = [(x[0] + x[1]) / 2, y[1], (z[0] + z[1]) / 2];
	const loose = Math.max((y[1] - y[0]) * LOOSE, LEAST);
	const isUnder = (other: SceneObject): boolean => {
		if (other.kind === "ground") return Math.abs(other.at[1] - foot[1]) <= loose;
		if (other.kind !== "model" || !other.corners.length) return false;
		const around = rangesOf(other.corners);
		if (foot.some((value, i) => value < around[i][0] - loose || value > around[i][1] + loose)) return false;
		// Down from just over the foot, and as far again under it.
		const far = hitModel?.(other, { from: [foot[0], foot[1] - loose, foot[2]], toward: AXES.y });
		return far !== null && far !== undefined && far <= 2 * loose;
	};
	return others.some(isUnder) ? foot : null;
}

/** From where to where a box goes, along x, y and z. */
const rangesOf = (corners: readonly Vec[]): [number, number][] =>
	[0, 1, 2].map((i) => { const values = corners.map((corner) => corner[i]); return [Math.min(...values), Math.max(...values)]; });
