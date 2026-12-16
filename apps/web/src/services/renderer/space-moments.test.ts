import { expect, test } from "bun:test";
import { model3dState } from "@/model3d/state";
import type { ParamValues } from "@/params";
import { type Pose, poseTravel } from "./space-moments";

const pose = (params: ParamValues, clock = 0): Pose => ({ state: model3dState(params), clock });

test("a pose goes as far as its outside turns, there and back", () => {
	expect(poseTravel([pose({}), pose({ rotationY: 90 })], 100)).toBeCloseTo(50 * Math.PI, 6);
	expect(poseTravel([0, 45, 0].map((rotationY) => pose({ rotationY })), 100)).toBeCloseTo(50 * Math.PI, 6);
	expect(poseTravel([pose({}), pose({ cameraOrbit: 90 })], 100)).toBeCloseTo(50 * Math.PI, 6);
});

test("the same pose, in whatever object, goes nowhere", () => {
	expect(poseTravel([pose({ rotationY: 5, "part.Arm.rotationX": 3 }), pose({ rotationY: 5, "part.Arm.rotationX": 3 })], 100)).toBe(0);
	expect(poseTravel([pose({})], 100)).toBe(0);
});

test("one that changes otherwise (its animation, a part, its zoom) counts as going some way", () => {
	for (const then of [pose({}, 0.1), pose({ "part.Arm.rotationX": 3 }), pose({ cameraDistance: 5 })]) expect(poseTravel([pose({}), then], 100)).toBe(32);
	// A new color or light smears nothing.
	for (const then of [pose({ flatTint: "#ff0000" }), pose({ lightColor: "#ff0000", lightIntensity: 4 })]) expect(poseTravel([pose({}), then], 100)).toBe(0);
	// And as its turn, where that is farther.
	expect(poseTravel([pose({}), pose({ rotationY: 180 }, 0.1)], 100)).toBeCloseTo(100 * Math.PI, 6);
});
