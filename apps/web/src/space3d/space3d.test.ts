import { afterEach, describe, expect, test } from "bun:test";
import { PerspectiveCamera, Vector3 } from "three";
import { orbitCamera } from "@/model3d/render";
import { nearness, type SceneCamera, sceneCamera, START_CAMERA, viewDepth } from "./camera";
import { keptPicture, nextPictures, releaseSpacePictures } from "./pictures";
import { readPlace3d } from "./place";
import { place3dAt } from "./place-at-time";
import { fittedModelScale, unitsPerPixel } from "./units";

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const canvas = { width: 1080, height: 1920 };
const unit = unitsPerPixel(canvas.height);

/** The camera as the scene is drawn with it (model3d/space.ts). */
function drawnWith(camera: SceneCamera): PerspectiveCamera {
	const { target } = camera;
	return orbitCamera({ ...camera, target: [target.x * unit, -target.y * unit, target.z * unit] }, canvas.width / canvas.height);
}

/** Where a point of the scene (canvas pixels) is on the canvas, seen by `camera`. */
function seen(camera: SceneCamera, x: number, y: number, z = 0): [number, number] {
	const at = new Vector3(x * unit, -y * unit, z * unit).project(drawnWith(camera));
	return [(at.x * canvas.width) / 2, (-at.y * canvas.height) / 2];
}

describe("the camera of a 3D scene", () => {
	test("at the start it sees each canvas pixel where it is", () => {
		for (const [x, y] of [[0, 0], [540, 960], [-540, 960], [200, -300]]) {
			const [sx, sy] = seen(START_CAMERA, x, y);
			expect(sx).toBeCloseTo(x, 6);
			expect(sy).toBeCloseTo(y, 6);
		}
	});

	test("nearer is larger, and by as much as `nearness` says", () => {
		const depth = viewDepth(START_CAMERA, { x: 0, y: 0, z: 400 }, unit);
		const [x] = seen(START_CAMERA, 100, 0, 400);
		expect(x).toBeGreaterThan(100);
		expect(x / 100).toBeCloseTo(nearness(START_CAMERA, depth), 6);
		expect(nearness(START_CAMERA, viewDepth(START_CAMERA, { x: 0, y: 0, z: 0 }, unit))).toBeCloseTo(1, 9);
		expect(nearness(START_CAMERA, -1)).toBe(0);
	});

	test("a clip's settings turn it around the point it looks at, its own position", () => {
		const camera = sceneCamera({ cameraOrbit: 90, cameraElevation: 30, cameraDistance: 6, cameraFov: 60 }, { position: { x: 100, y: -50 }, rotate: 10 }, 200);
		expect(camera).toEqual({ orbit: radians(90), elevation: radians(30), roll: radians(10), distance: 6, fov: 60, target: { x: 100, y: -50, z: 200 } });
		const [x, y] = seen(camera, 100, -50, 200);
		expect(x).toBeCloseTo(0, 6);
		expect(y).toBeCloseTo(0, 6);
		// How deep a point is, is measured from the same camera.
		const view = new Vector3(40 * unit, -70 * unit, -300 * unit).applyMatrix4(drawnWith(camera).matrixWorldInverse);
		expect(viewDepth(camera, { x: 40, y: 70, z: -300 }, unit)).toBeCloseTo(-view.z, 6);
	});

	test("its look, each part from 0 to 1, is there only when it adds something to the picture", () => {
		const still = { position: { x: 0, y: 0 }, rotate: 0 };
		expect(sceneCamera({ cameraBlur: 0, cameraGlow: 0, cameraCorners: 0 }, still, 0)).toEqual(START_CAMERA);
		expect(sceneCamera({ cameraBlur: 40 }, still, 0).look).toEqual({ blur: 0.4, glow: 0, corners: 0 });
		expect(sceneCamera({ cameraBlur: 900, cameraGlow: -5, cameraCorners: "x" }, still, 0).look).toEqual({ blur: 1, glow: 0, corners: 0 });
	});

	test("its tone and exposure are there only when set, and within their range", () => {
		const tone = (params: Parameters<typeof sceneCamera>[0]) => sceneCamera(params, { position: { x: 0, y: 0 }, rotate: 0 }, 0).tone;
		expect([tone({}), tone({ cameraTone: "none", cameraExposure: 0 }), tone({ cameraTone: "sepia" })]).toEqual([undefined, undefined, undefined]);
		expect(tone({ cameraTone: "film", cameraExposure: 0.5 })).toEqual({ kind: "film", exposure: 0.5 });
		expect(tone({ cameraExposure: 40 })).toEqual({ kind: "none", exposure: 5 });
	});

	test("settings a clip lacks or has wrong are the starting ones, and none leaves its range", () => {
		const still = { position: { x: 0, y: 0 }, rotate: 0 };
		expect(sceneCamera({}, still, 0)).toEqual(START_CAMERA);
		expect(sceneCamera({ cameraOrbit: "x", cameraFov: Number.NaN }, still, 0)).toEqual(START_CAMERA);
		expect(sceneCamera({ cameraElevation: 200, cameraDistance: -1, cameraFov: 400 }, still, 0)).toMatchObject({ elevation: radians(89), distance: 0.1, fov: 150 });
	});

	test("a model fitted to the frame is as large in the scene as on its own", () => {
		expect(fittedModelScale({ width: 1920, height: 1080 })).toBe(1);
		expect(fittedModelScale({ width: 1080, height: 1920 })).toBeCloseTo(0.5625, 9);
	});
});

describe("a clip's place in a 3D scene", () => {
	test("is in the plane of the canvas until set", () => {
		expect(readPlace3d({})).toEqual({ z: 0, rotateX: 0, rotateY: 0, faceCamera: false });
		expect(readPlace3d({ "transform.positionZ": 120, "transform.rotateX": 10, "transform.rotateY": "40", "transform.faceCamera": true }))
			.toEqual({ z: 120, rotateX: 10, rotateY: 0, faceCamera: true });
	});

	test("follows its keyframes", () => {
		const key = (id: string, time: number, value: number) => ({ id, time, value, segmentToNext: "linear", tangentMode: "flat" });
		const animations = { "transform.positionZ": { keys: [key("a", 0, 0), key("b", 100, 50)] } } as never;
		const place = { z: 7, rotateX: 1, rotateY: 2, faceCamera: false };
		expect(place3dAt(place, animations, 50)).toEqual({ ...place, z: 25 });
		expect(place3dAt(place, undefined, 50)).toBe(place);
	});
});

describe("pictures kept for a 3D scene", () => {
	afterEach(releaseSpacePictures);
	const canvasOf = (name: string) => ({ name }) as unknown as OffscreenCanvas;

	test("one is drawn again only when it changed, and may use the canvas before it", () => {
		const before: unknown[] = [];
		const draw = (name: string) => (last: { canvas: OffscreenCanvas } | undefined) => { before.push(last?.canvas); return { canvas: canvasOf(name) }; };
		const first = keptPicture("a", "1", draw("one"));
		expect(keptPicture("a", "1", draw("two"))).toBe(first);
		const second = keptPicture("a", "2", draw("two"));
		expect(second.version).not.toBe(first.version);
		expect(before).toEqual([undefined, first.canvas]);
	});

	test("one that could not be drawn is not taken for drawn", () => {
		keptPicture("a", "1", () => ({ canvas: canvasOf("one") }));
		expect(() => keptPicture("a", "2", () => { throw new Error("lost"); })).toThrow("lost");
		let drawn = 0;
		keptPicture("a", "1", () => { drawn++; return { canvas: canvasOf("again") }; });
		expect(drawn).toBe(1);
	});

	test("one no scene shows any more is let go", () => {
		const draws = { a: 0, b: 0 };
		const show = (id: "a" | "b") => keptPicture(id, "1", () => { draws[id]++; return { canvas: canvasOf(id) }; });
		show("a");
		show("b");
		for (let frame = 0; frame < 20; frame++) { nextPictures(); show("a"); }
		show("b");
		expect(draws).toEqual({ a: 1, b: 2 });
	});
});
