// Looking around in a 3D scene without changing its camera: a view of one's own that goes around, across and
// nearer, and what it takes to give a camera clip that view.
import type { SceneCamera } from "./camera";
import { along, dot, axesOf, eyeOf, lengthOf, minus, type Point, rayAt, type Sight, targetOf, type Vec } from "./sight";
import { unitsPerPixel } from "./units";

const DEGREES = 180 / Math.PI;
const STEEPEST = 89 / DEGREES;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const withTarget = (camera: SceneCamera, [x, y, z]: Vec): SceneCamera => ({ ...camera, target: { x, y, z } });

/** Goes around what the view looks at; a drag over the height of the picture is half a turn, and the scene goes with the pointer. */
export function orbited(camera: SceneCamera, across: number, down: number, height: number): SceneCamera {
	const turn = Math.PI / Math.max(1, height);
	// Rolled, the picture's directions are not the scene's.
	const [sin, cos] = [Math.sin(camera.roll), Math.cos(camera.roll)];
	const [x, y] = [across * cos - down * sin, across * sin + down * cos];
	return { ...camera, orbit: camera.orbit - x * turn, elevation: clamp(camera.elevation + y * turn, -STEEPEST, STEEPEST) };
}

/** Moves the view so that what was at one point of the picture is at another. */
export function panned({ camera, canvas }: Sight, from: Point, to: Point): SceneCamera {
	const target = targetOf(camera);
	const { toward } = axesOf(camera);
	const spot = (point: Point) => {
		const ray = rayAt({ camera, canvas }, point);
		return along(ray.from, ray.toward, dot(minus(target, ray.from), toward) / dot(ray.toward, toward));
	};
	return withTarget(camera, along(target, minus(spot(from), spot(to)), 1));
}

/** Nearer (below 1) or further away, as a share of how far it is. */
export const zoomed = (camera: SceneCamera, times: number): SceneCamera => ({ ...camera, distance: clamp(camera.distance * times, 0.1, 200) });

/** Nearer or further away with a spot of the picture staying under the pointer, also when the pointer moves with it (two fingers). */
export function zoomedAt({ camera, canvas }: Sight, times: number, from: Point, to: Point = from): SceneCamera {
	const nearer = zoomed(camera, times);
	const by = camera.distance / nearer.distance;
	const after = (middle: number, value: number) => middle + (value - middle) * by;
	return panned({ camera: nearer, canvas }, { x: after(canvas.width / 2, from.x), y: after(canvas.height / 2, from.y) }, to);
}

/** The camera from the same place, looking at another point. */
export function aimedAt({ camera, canvas }: Sight, target: Vec): SceneCamera {
	const from = minus(eyeOf({ camera, canvas }), target);
	const far = lengthOf(from);
	if (far < 1) return camera;
	const orbit = Math.hypot(from[0], from[2]) < 1e-6 ? camera.orbit : Math.atan2(from[0], from[2]);
	return {
		...withTarget(camera, target),
		orbit: nearestTurn(orbit * DEGREES, camera.orbit * DEGREES) / DEGREES,
		elevation: clamp(Math.asin(clamp(-from[1] / far, -1, 1)), -STEEPEST, STEEPEST),
		distance: clamp(far * unitsPerPixel(canvas.height), 0.1, 200),
	};
}

/** The same direction as an angle (degrees), in the turn another one is in: so keyframes between them do not spin. */
export const nearestTurn = (degrees: number, to: number): number => degrees + Math.round((to - degrees) / 360) * 360;

/** The same angle, as near as it can be with all of these points in the picture. */
export function framed({ camera, canvas }: Sight, points: readonly Vec[]): SceneCamera {
	if (points.length === 0) return camera;
	const middle = [0, 1, 2].map((i) => (Math.min(...points.map((point) => point[i])) + Math.max(...points.map((point) => point[i]))) / 2);
	const radius = Math.max(...points.map((point) => lengthOf(minus(point, middle))), 1);
	// Half of what the view sees to its nearer sides.
	const half = Math.tan((camera.fov / 2) / DEGREES) * Math.min(1, canvas.width / canvas.height);
	const distance = ((radius * unitsPerPixel(canvas.height)) / Math.sin(Math.atan(half))) * 1.1;
	return { ...withTarget(camera, middle), distance: clamp(distance, 0.1, 200) };
}

/** The view as the numbers of a camera clip, by the paths their keyframes have; `rotate` is the clip's own turn, which rolls the picture too. */
export function viewValues({ orbit, elevation, roll, distance, fov, target }: SceneCamera, rotate = 0): Record<string, number> {
	const rounded = (value: number) => Math.round(value * 100) / 100 + 0;
	return {
		"params.cameraOrbit": rounded(orbit * DEGREES), "params.cameraElevation": rounded(elevation * DEGREES), "params.cameraRoll": rounded(roll * DEGREES - rotate),
		"params.cameraDistance": Math.round(distance * 1000) / 1000, "params.cameraFov": rounded(fov),
		"transform.positionX": rounded(target.x), "transform.positionY": rounded(target.y), "transform.positionZ": rounded(target.z),
	};
}

/** A camera as something to see in the scene: where it is, and the corners of the picture it takes, at what it looks at (from the top left one around). */
export function cameraShape({ camera, canvas }: Sight): { eye: Vec; corners: Vec[] } {
	const eye = eyeOf({ camera, canvas });
	const { toward } = axesOf(camera);
	const corner = (x: number, y: number) => {
		const ray = rayAt({ camera, canvas }, { x: x * canvas.width, y: y * canvas.height });
		return along(ray.from, ray.toward, dot(minus(targetOf(camera), ray.from), toward) / dot(ray.toward, toward));
	};
	return { eye, corners: [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)] };
}
