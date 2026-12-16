// Where a clip dragged in a 3D scene catches: the middle of the scene, per direction, and the ground.
import type { Axis } from "./drags";
import { AXES } from "./drags";
import { along, project, type Sight, type Vec } from "./sight";

const NAMES = ["x", "y", "z"] as const satisfies readonly Axis[];
/** The direction a caught one's line is drawn along: the one it is easiest seen against. */
const LINE = { x: AXES.y, y: AXES.x, z: AXES.x } as const;

export type SnapLine3d = readonly [Vec, Vec];

/**
 * A moved place, caught where it is within `pixels` of the picture of the scene's middle or of standing on
 * the ground, and the lines that show it. Only directions it moved in catch. `below`: how far its lowest
 * point is under its place.
 */
export function snapPlace({ sight, from, to, pixels, ground, below = 0 }: {
	sight: Sight; from: Vec; to: Vec; pixels: number; ground?: number; below?: number;
}): { place: Vec; lines: SnapLine3d[] } {
	const near = project(sight, to)?.near;
	if (!near) return { place: to, lines: [] };
	const place = [...to];
	const caught: { axis: Axis; at?: number }[] = [];
	for (const [i, axis] of NAMES.entries()) {
		if (Math.abs(to[i] - from[i]) < 1e-6) continue;
		const spots: { value: number; at?: number }[] = [{ value: 0 }];
		if (axis === "y" && ground !== undefined) spots.push({ value: ground - below, at: ground });
		const [best] = spots.sort((one, other) => Math.abs(one.value - to[i]) - Math.abs(other.value - to[i]));
		if (Math.abs(best.value - to[i]) * near > pixels) continue;
		place[i] = best.value;
		caught.push({ axis, at: best.at });
	}
	const half = sight.canvas.height / 2;
	return {
		place,
		lines: caught.map(({ axis, at }) => {
			const middle = at === undefined ? place : [place[0], at, place[2]];
			return [along(middle, LINE[axis], -half), along(middle, LINE[axis], half)] as const;
		}),
	};
}
