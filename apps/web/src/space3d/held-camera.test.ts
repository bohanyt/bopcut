import { expect, test } from "bun:test";
import { heldCamera, type SceneCamera, START_CAMERA } from "./camera";
import { eyeOf, project, targetOf } from "./sight";
import { unitsPerPixel } from "./units";

const canvas = { width: 1920, height: 1080 }, unit = unitsPerPixel(canvas.height);
const still = { turn: 0, up: 0, roll: 0, near: 0 };
const cameras: SceneCamera[] = [
	START_CAMERA,
	{ ...START_CAMERA, orbit: 0.7, elevation: 0.3, distance: 5, target: { x: 200, y: -80, z: 150 } },
	{ ...START_CAMERA, orbit: -2.4, elevation: -0.5, roll: 0.2, distance: 2, fov: 70, target: { x: -400, y: 300, z: -90 } },
];

test("a camera that is not held is the camera it was", () => {
	for (const camera of cameras) expect(heldCamera(camera, still, unit)).toBe(camera);
});

test("held, a camera turns where it stands: its place stays and what it looked at goes the other way in the picture", () => {
	for (const camera of cameras) {
		const eye = eyeOf({ camera, canvas }), ahead = targetOf(camera);
		for (const held of [{ ...still, turn: 1.5 }, { ...still, up: -2 }, { ...still, roll: 4 }, { turn: -0.8, up: 0.6, roll: -1.2, near: 0 }]) {
			const turned = heldCamera(camera, held, unit);
			eyeOf({ camera: turned, canvas }).forEach((value, axis) => expect(value).toBeCloseTo(eye[axis], 6));
			expect(turned.distance).toBe(camera.distance);
		}
		// What was in the middle of the picture: to the left when the camera turns right, down when it turns up, by what its lens
		// makes of the angle. Also from above or below: it turns about its own axes, not about the room's, which would roll the picture.
		const lens = canvas.height / 2 / Math.tan((camera.fov * Math.PI) / 360), flat = { ...camera, roll: 0 };
		const right = project({ camera: heldCamera(flat, { ...still, turn: 1 }, unit), canvas }, ahead)!, up = project({ camera: heldCamera(flat, { ...still, up: 1 }, unit), canvas }, ahead)!;
		expect(right.x - canvas.width / 2).toBeCloseTo(-lens * Math.tan(Math.PI / 180), 3);
		expect(right.y - canvas.height / 2).toBeCloseTo(0, 3);
		expect(up.y - canvas.height / 2).toBeCloseTo(lens * Math.tan(Math.PI / 180), 3);
		expect(up.x - canvas.width / 2).toBeCloseTo(0, 3);
	}
});

test("nearer is along the line it looks, and its roll turns the picture the other way", () => {
	const [, camera] = cameras, sight = { camera, canvas }, ahead = targetOf(camera);
	const near = heldCamera(camera, { ...still, near: 0.1 }, unit);
	expect(near.distance).toBeCloseTo(5 * Math.exp(-0.1), 9);
	for (const axis of ["x", "y", "z"] as const) expect(near.target[axis]).toBeCloseTo(camera.target[axis], 9);
	[near.orbit - camera.orbit, near.elevation - camera.elevation, near.roll - camera.roll].forEach((off) => expect(off).toBeCloseTo(0, 9));
	// What stands to the right of the middle is seen larger from nearer: further out.
	const beside = [ahead[0] + 300 * Math.cos(camera.orbit), ahead[1], ahead[2] - 300 * Math.sin(camera.orbit)];
	expect(project({ camera: near, canvas }, beside)!.x - 960).toBeGreaterThan((project(sight, beside)!.x - 960) * 1.05);
	// The camera rolls clockwise: what is to the right of the middle goes up in the picture.
	const rolled = heldCamera(camera, { ...still, roll: 5 }, unit), was = project(sight, beside)!, is = project({ camera: rolled, canvas }, beside)!;
	expect(rolled.roll).toBeCloseTo(camera.roll - (5 * Math.PI) / 180, 9);
	expect(is.y).toBeLessThan(was.y - 10);
	expect(Math.hypot(is.x - 960, is.y - 540)).toBeCloseTo(Math.hypot(was.x - 960, was.y - 540), 6);
});

test("from nearly straight above it still turns where it stands, and is never kept as straight up or down", () => {
	const above = { ...START_CAMERA, elevation: (88.5 * Math.PI) / 180 }, eye = eyeOf({ camera: above, canvas });
	for (const up of [-3, -1.2, 2]) {
		const held = heldCamera(above, { ...still, up }, unit);
		expect(Math.abs(held.elevation)).toBeLessThanOrEqual((89.9 * Math.PI) / 180 + 1e-12);
		// Over the top it looks back down the other side: the same place, and what it looked at is that far off the middle.
		eyeOf({ camera: held, canvas }).forEach((value, axis) => expect(value).toBeCloseTo(eye[axis], 3));
		const seen = project({ camera: held, canvas }, targetOf(above))!, lens = canvas.height / 2 / Math.tan((above.fov * Math.PI) / 360);
		expect(Math.hypot(seen.x - 960, seen.y - 540)).toBeCloseTo(lens * Math.tan((Math.abs(up) * Math.PI) / 180), 0);
	}
});
