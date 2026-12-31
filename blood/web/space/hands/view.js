// Looking into a 3D scene: where its camera sees a place, the line under a point of its picture, and a view of one's
// own that goes around, across and nearer. No page and no three.js.
//
// A place of the scene is `[x, y, z]` in pixels of the canvas from its middle, y down and z toward the viewer. A point
// of the picture is `{ x, y }` in the same pixels from its top left. A sight is `{ camera, canvas }`, its camera as in
// ../scene.js.
import { CANVAS_UNITS, depthOf as farOf, nearness, unitsPerPixel } from "../scene.js";

const DEGREES = 180 / Math.PI;
const STEEPEST = 89 / DEGREES;
/** How near and how far a camera goes by hand, in units. */
const [NEAREST, FARTHEST] = [0.1, 200];

export const clamp = (value, least, most) => Math.max(least, Math.min(most, value));
export const dot = (one, other) => one.reduce((sum, value, i) => sum + value * other[i], 0);
/** `from`, and `times` as far along a way. */
export const along = (from, way, times) => from.map((value, i) => value + way[i] * times);
export const minus = (one, other) => along(one, other, -1);
export const lengthOf = (way) => Math.hypot(...way);
export const unit = (way) => way.map((value) => value / (lengthOf(way) || 1));
export const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
export const targetOf = ({ target: { x, y, z } }) => [x, y, z];

/** Which way the picture of a camera goes in the scene: its right, its bottom, and from what it looks at to the camera. */
export function axesOf({ orbit, elevation, roll }) {
	const [so, co, se, ce, sr, cr] = [Math.sin(orbit), Math.cos(orbit), Math.sin(elevation), Math.cos(elevation), Math.sin(roll), Math.cos(roll)];
	const right = [co, 0, -so];
	const up = [-so * se, -ce, -co * se];
	return { right: right.map((value, i) => value * cr + up[i] * sr), down: right.map((value, i) => value * sr - up[i] * cr), toward: [so * ce, -se, co * ce] };
}

/** A way of the scene turned as a flat clip is: its own turn first, then about x, then about y. Degrees. */
export function turned([x, y, z], { turn = 0, turnX = 0, turnY = 0 }) {
	const [sz, cz, sx, cx, sy, cy] = [turn, turnX, turnY].flatMap((degrees) => [Math.sin(degrees / DEGREES), Math.cos(degrees / DEGREES)]);
	const [across, downward] = [x * cz - y * sz, x * sz + y * cz];
	const [tipped, deep] = [downward * cx - z * sx, z * cx + downward * sx];
	return [across * cy + deep * sy, tipped, deep * cy - across * sy];
}

export const eyeOf = ({ camera, canvas }) => along(targetOf(camera), axesOf(camera).toward, camera.distance / unitsPerPixel(canvas.height));

/** How far in front of the camera a place is, in units. */
export const depthOf = ({ camera, canvas }, [x, y, z]) => farOf(camera, { x, y, z }, unitsPerPixel(canvas.height));

/** Where a place is in the picture, with `near`: how large a pixel of the scene is there. Null behind the camera. */
export function project(sight, place) {
	const { camera, canvas } = sight;
	const near = nearness(camera, depthOf(sight, place));
	if (!(near > 0)) return null;
	const { right, down } = axesOf(camera);
	const from = minus(place, targetOf(camera));
	return { x: canvas.width / 2 + dot(from, right) * near, y: canvas.height / 2 + dot(from, down) * near, near };
}

/** The line from the camera through a point of its picture: `{ from, toward }`. */
export function rayAt(sight, { x, y }) {
	const { camera, canvas } = sight;
	const { right, down } = axesOf(camera);
	const near = nearness(camera, camera.distance);
	const seen = along(along(targetOf(camera), right, (x - canvas.width / 2) / near), down, (y - canvas.height / 2) / near);
	const from = eyeOf(sight);
	return { from, toward: unit(minus(seen, from)) };
}

/** How far along a line it meets the plane through `place` that faces `front`; null when it doesn't, or behind its start. */
export function meets({ from, toward }, place, front) {
	const facing = dot(toward, front);
	if (Math.abs(facing) < 1e-6) return null;
	const far = dot(minus(place, from), front) / facing;
	return far > 0 ? far : null;
}

const lookingAt = (camera, [x, y, z]) => ({ ...camera, target: { x, y, z } });

/** Goes around what the view looks at. A drag over the height of the picture is half a turn, and the scene goes along with the pointer. */
export function orbited(camera, across, down, height) {
	const turn = Math.PI / Math.max(1, height);
	const [sin, cos] = [Math.sin(camera.roll), Math.cos(camera.roll)];
	const [x, y] = [across * cos - down * sin, across * sin + down * cos];
	return { ...camera, orbit: camera.orbit - x * turn, elevation: clamp(camera.elevation + y * turn, -STEEPEST, STEEPEST) };
}

/** Moves the view so that what was at one point of the picture is at another. */
export function panned({ camera, canvas }, from, to) {
	const target = targetOf(camera);
	const { toward } = axesOf(camera);
	const spot = (point) => {
		const ray = rayAt({ camera, canvas }, point);
		return along(ray.from, ray.toward, dot(minus(target, ray.from), toward) / dot(ray.toward, toward));
	};
	return lookingAt(camera, along(target, minus(spot(from), spot(to)), 1));
}

/** Nearer, below 1, or further away. What is at `from` in the picture is at `to` then. */
export function zoomedAt({ camera, canvas }, times, from, to = from) {
	const nearer = { ...camera, distance: clamp(camera.distance * times, NEAREST, FARTHEST) };
	const by = camera.distance / nearer.distance;
	const after = (middle, value) => middle + (value - middle) * by;
	return panned({ camera: nearer, canvas }, { x: after(canvas.width / 2, from.x), y: after(canvas.height / 2, from.y) }, to);
}

/** The same direction, in the turn another angle is in: keyframes between them don't spin. Degrees. */
export const nearestTurn = (degrees, to) => degrees + Math.round((to - degrees) / 360) * 360;

/** The camera from where it is, looking at another place. */
export function aimedAt({ camera, canvas }, target) {
	const from = minus(eyeOf({ camera, canvas }), target);
	const far = lengthOf(from);
	if (far < 1) return camera;
	const orbit = Math.hypot(from[0], from[2]) < 1e-6 ? camera.orbit : Math.atan2(from[0], from[2]);
	return {
		...lookingAt(camera, target),
		orbit: nearestTurn(orbit * DEGREES, camera.orbit * DEGREES) / DEGREES,
		elevation: clamp(Math.asin(clamp(-from[1] / far, -1, 1)), -STEEPEST, STEEPEST),
		distance: clamp(far * unitsPerPixel(canvas.height), NEAREST, FARTHEST),
	};
}

/** From the same side, as near as it can be with all of these places in the picture. */
export function framed({ camera, canvas }, places) {
	if (!places.length) return camera;
	const middle = [0, 1, 2].map((i) => (Math.min(...places.map((place) => place[i])) + Math.max(...places.map((place) => place[i]))) / 2);
	const radius = Math.max(...places.map((place) => lengthOf(minus(place, middle))), 1);
	const half = Math.tan(camera.fov / 2 / DEGREES) * Math.min(1, canvas.width / canvas.height);
	return { ...lookingAt(camera, middle), distance: clamp(((radius * unitsPerPixel(canvas.height)) / Math.sin(Math.atan(half))) * 1.1, NEAREST, FARTHEST) };
}

/** A camera as something to see in the scene: `eye`, where it is, and the corners of the picture it takes at what it looks at. */
export function cameraShape({ camera, canvas }) {
	const eye = eyeOf({ camera, canvas });
	const { toward } = axesOf(camera);
	const corner = (x, y) => {
		const ray = rayAt({ camera, canvas }, { x: x * canvas.width, y: y * canvas.height });
		return along(ray.from, ray.toward, dot(minus(targetOf(camera), ray.from), toward) / dot(ray.toward, toward));
	};
	return { eye, corners: [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)] };
}

/** The numbers of a camera's clip for this view, `turn` being the clip's own, which rolls the picture too. */
export function viewNumbers({ orbit, elevation, roll, distance, fov, target }, turn = 0) {
	const rounded = (value) => Math.round(value * 100) / 100 + 0;
	return {
		set: { cameraOrbit: rounded(orbit * DEGREES), cameraElevation: rounded(elevation * DEGREES), cameraRoll: rounded(roll * DEGREES - turn), cameraDistance: Math.round(distance * 1000) / 1000, cameraFov: rounded(fov) },
		to: { x: rounded(target.x), y: rounded(target.y), z: rounded(target.z) },
	};
}

/** The height of the picture in units, for who sizes something in it. */
export const pictureUnits = CANVAS_UNITS;
