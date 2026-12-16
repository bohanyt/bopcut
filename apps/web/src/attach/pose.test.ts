import { describe, expect, test } from "bun:test";
import { turned } from "@/space3d/sight";
import { placed, type Pose, POSE_KEYS, within } from "./pose";

const pose = (some: Partial<Pose> = {}): Pose => ({ x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1, ...some });
const close = (got: Pose, wanted: Pose) => { for (const key of POSE_KEYS) expect([key, +got[key].toFixed(6) + 0]).toEqual([key, +wanted[key].toFixed(6) + 0]); };

describe("a clip held by another", () => {
	test("goes, turns and grows with it on a flat canvas", () => {
		const own = pose({ x: 100, rotate: 10, scaleX: 2, scaleY: 3 });
		close(placed(pose({ x: 50, y: 20 }), own, false), { ...own, x: 150, y: 20 });
		// A quarter turn clockwise takes what is to the right of it below it.
		close(placed(pose({ rotate: 90 }), own, false), { ...own, x: 0, y: 100, rotate: 100 });
		close(placed(pose({ scaleX: 2, scaleY: 2 }), own, false), { ...own, x: 200, scaleX: 4, scaleY: 6 });
		// More than a whole turn stays so.
		expect(placed(pose({ rotate: 720 }), own, false).rotate).toBe(730);
	});

	test("a mirrored holder mirrors it: place, turn and picture", () => {
		close(placed(pose({ scaleX: -1 }), pose({ x: 100, rotate: 30 }), false), pose({ x: -100, rotate: -30, scaleX: -1 }));
		close(placed(pose({ scaleX: -1, scaleY: -1 }), pose({ x: 100, y: 10, rotate: 30 }), false), pose({ x: -100, y: -10, rotate: 30, scaleX: -1, scaleY: -1 }));
	});

	test("a holder made wider widens a level clip, and makes one on its side taller", () => {
		const wide = pose({ scaleX: 3 });
		close(placed(wide, pose({ x: 10, y: 10 }), false), pose({ x: 30, y: 10, scaleX: 3 }));
		close(placed(wide, pose({ rotate: 90 }), false), pose({ rotate: 90, scaleY: 3 }));
	});

	test("in a 3D scene it turns with it in every direction", () => {
		const holder = pose({ x: 5, y: -8, z: 40, rotate: 20, rotateX: 35, rotateY: -50, scaleX: 1.5, scaleY: 1.5 });
		const held = placed(holder, pose({ x: 100, y: 30, z: 12 }), true);
		// As the 3D code turns a point of the holder.
		const [x, y, z] = turned([150, 45, 18], holder);
		close(held, { ...holder, x: 5 + x, y: -8 + y, z: 40 + z });
		// Its own turn comes first.
		const both = placed(holder, pose({ rotate: 15, rotateX: -20, rotateY: 70 }), true);
		for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
			const direct = turned(turned(axis, { rotate: 15, rotateX: -20, rotateY: 70 }), holder);
			expect(turned(axis, both).map((value) => +value.toFixed(6) + 0)).toEqual(direct.map((value) => +value.toFixed(6) + 0));
		}
	});

	test("a flat canvas leaves depth and tilt alone", () => {
		const own = pose({ z: 7, rotateX: 12, rotateY: 3 });
		const { z, rotateX, rotateY } = placed(pose({ z: 100, rotateX: 40, rotateY: 40, rotate: 30 }), own, false);
		expect([z, rotateX, rotateY]).toEqual([7, 12, 3]);
	});

	test("where it stands in its holder, put back, is where it was", () => {
		let seed = 7;
		const some = (from: number, to: number) => { seed = (seed * 16807) % 2147483647; return from + ((to - from) * seed) / 2147483647; };
		const any = (even: boolean, tilt: boolean) => {
			const scaleX = some(0.2, 3) * (some(0, 1) < 0.3 ? -1 : 1);
			return pose({
				x: some(-900, 900), y: some(-900, 900), z: some(-300, 300), rotate: some(-170, 170), scaleX, scaleY: even ? Math.abs(scaleX) : some(0.2, 3),
				...(tilt && { rotateX: some(-80, 80), rotateY: some(-170, 170) }),
			});
		};
		for (let round = 0; round < 400; round++) {
			const space = round % 2 === 0;
			const tilt = space && round % 4 === 0;
			const [holder, there] = [any(round % 3 === 0, tilt), any(false, tilt)];
			const back = placed(holder, within(holder, there, space), space);
			// The same numbers, or other angles that turn it the same way.
			for (const key of ["x", "y", "z", "scaleX", "scaleY"] as const) expect(back[key]).toBeCloseTo(there[key], 6);
			for (const axis of [[1, 0, 0], [0, 1, 0]]) {
				const [was, now] = [there, back].map((angles) => turned(axis, space ? angles : { ...angles, rotateX: 0, rotateY: 0 }));
				now.forEach((value, i) => { expect(value).toBeCloseTo(was[i], 6); });
			}
		}
	});

	test("a holder shrunk to nothing gives no endless numbers", () => {
		const nothing = pose({ scaleX: 0, scaleY: 0 });
		expect(Object.values(within(nothing, pose({ x: 10 }), false)).every(Number.isFinite)).toBe(true);
		expect(placed(nothing, pose({ x: 10 }), false)).toMatchObject({ x: 0, scaleX: 0 });
	});
});
