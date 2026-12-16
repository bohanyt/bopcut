import { describe, expect, test } from "bun:test";
import { model3dState } from "./state";

describe("model3dState", () => {
	test("converts degrees and preserves deterministic camera and light", () => {
		const params = { rotationX: 90, rotationY: 360, rotationZ: -180, cameraDistance: 4, cameraFov: 60, lightX: -2 };
		const first = model3dState(params);
		expect(first.rotation[0]).toBeCloseTo(Math.PI / 2);
		expect(first.rotation[1]).toBeCloseTo(2 * Math.PI);
		expect(first.rotation[2]).toBeCloseTo(-Math.PI);
		expect(first.distance).toBe(4);
		expect(first.fov).toBe(60);
		expect(first.light[0]).toBe(-2);
		expect(model3dState(params)).toEqual(first);
	});
	test("uses safe defaults and clamps invalid camera values", () => {
		const result = model3dState({ cameraFov: 200, cameraDistance: -1, modelScale: 0, rotationX: NaN });
		expect(result.fov).toBe(150);
		expect(result.distance).toBe(0.1);
		expect(result.scale).toBe(0.01);
		expect(result.rotation[0]).toBe(0);
	});
	test("the camera: orbit, elevation and roll in radians around a look-at point; elevation stops at 89 degrees", () => {
		expect(model3dState({}).camera).toEqual({ orbit: 0, elevation: 0, roll: 0, target: [0, 0, 0] });
		const camera = model3dState({ cameraOrbit: 90, cameraElevation: 120, cameraRoll: -45, cameraTargetX: 1, cameraTargetZ: -2, cameraTargetY: NaN }).camera;
		expect(camera.orbit).toBeCloseTo(Math.PI / 2);
		expect(camera.elevation).toBeCloseTo((89 * Math.PI) / 180);
		expect(camera.roll).toBeCloseTo(-Math.PI / 4);
		expect(camera.target).toEqual([1, 0, -2]);
	});
});
