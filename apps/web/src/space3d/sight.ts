// Looking into a 3D scene: where its camera sees a point, and the line under a point of its picture.
// A point of the scene is [x, y, z] in canvas pixels from its middle (y down, z toward the viewer). A
// point of the picture is in canvas pixels from its top left corner, as elsewhere in the preview.
import { nearness, type SceneCamera, viewDepth } from "./camera";
import { unitsPerPixel } from "./units";

export type Vec = readonly number[];
export type Point = { readonly x: number; readonly y: number };
export type Sight = { camera: SceneCamera; canvas: { width: number; height: number } };
/** Which way something faces: its right, its bottom, and its front; each one long. */
export type Axes = { right: Vec; down: Vec; toward: Vec };

export const dot = (one: Vec, other: Vec): number => one.reduce((sum, value, i) => sum + value * other[i], 0);
/** `from`, and `times` as far along a direction. */
export const along = (from: Vec, way: Vec, times: number): Vec => from.map((value, i) => value + way[i] * times);
export const minus = (one: Vec, other: Vec): Vec => along(one, other, -1);
export const lengthOf = (way: Vec): number => Math.hypot(...way);
export const unit = (way: Vec): Vec => way.map((value) => value / (lengthOf(way) || 1));
export const cross = ([a, b, c]: Vec, [x, y, z]: Vec): Vec => [b * z - c * y, c * x - a * z, a * y - b * x];
export const targetOf = ({ target: { x, y, z } }: SceneCamera): Vec => [x, y, z];

/** Which way the camera's picture goes in the scene: its right, its bottom, and from what it looks at to the camera. */
export function axesOf({ orbit, elevation, roll }: SceneCamera): Axes {
	const [so, co, se, ce, sr, cr] = [Math.sin(orbit), Math.cos(orbit), Math.sin(elevation), Math.cos(elevation), Math.sin(roll), Math.cos(roll)];
	// Without its roll; y up in the first part of each line, so y is turned around.
	const right = [co, 0, -so];
	const up = [-so * se, -ce, -co * se];
	return {
		right: right.map((value, i) => value * cr + up[i] * sr),
		down: right.map((value, i) => value * sr - up[i] * cr),
		toward: [so * ce, -se, co * ce],
	};
}

/** A direction in the scene, turned as a card is: as CSS turns an element, its own turn first. */
export function turned([x, y, z]: Vec, { rotate, rotateX, rotateY }: { rotate: number; rotateX: number; rotateY: number }): Vec {
	const [sz, cz, sx, cx, sy, cy] = [rotate, rotateX, rotateY].flatMap((degrees) => [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]);
	const [across, downward] = [x * cz - y * sz, x * sz + y * cz];
	const [tipped, deep] = [downward * cx - z * sx, z * cx + downward * sx];
	return [across * cy + deep * sy, tipped, deep * cy - across * sy];
}

/** Where the camera is. */
export const eyeOf = ({ camera, canvas }: Sight): Vec => along(targetOf(camera), axesOf(camera).toward, camera.distance / unitsPerPixel(canvas.height));

/** How far in front of the camera a point is, in the 3D code's units. */
export const depthOf = ({ camera, canvas }: Sight, [x, y, z]: Vec): number => viewDepth(camera, { x, y, z }, unitsPerPixel(canvas.height));

/** Where a point of the scene is in the picture, and how large a pixel is there; null behind the camera. */
export function project(sight: Sight, point: Vec): (Point & { near: number }) | null {
	const { camera, canvas } = sight;
	const near = nearness(camera, depthOf(sight, point));
	if (!(near > 0)) return null;
	const { right, down } = axesOf(camera);
	const from = minus(point, targetOf(camera));
	return { x: canvas.width / 2 + dot(from, right) * near, y: canvas.height / 2 + dot(from, down) * near, near };
}

/** The line from the camera through a point of its picture. */
export function rayAt(sight: Sight, { x, y }: Point): { from: Vec; toward: Vec } {
	const { camera, canvas } = sight;
	const { right, down } = axesOf(camera);
	const near = nearness(camera, camera.distance);
	const seen = along(along(targetOf(camera), right, (x - canvas.width / 2) / near), down, (y - canvas.height / 2) / near);
	const from = eyeOf(sight);
	return { from, toward: unit(minus(seen, from)) };
}

/** How far along a line it meets the plane through `point` that faces `front`; null if it does not, or only behind its start. */
export function meets({ from, toward }: { from: Vec; toward: Vec }, point: Vec, front: Vec): number | null {
	const facing = dot(toward, front);
	if (Math.abs(facing) < 1e-6) return null;
	const far = dot(minus(point, from), front) / facing;
	return far > 0 ? far : null;
}
