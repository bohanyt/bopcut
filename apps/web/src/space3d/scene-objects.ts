// What stands in the open 3D scene at a moment, for the preview: where each clip is, its outline in the
// picture, and which one is under the pointer.
import { modelSourceSeconds } from "@/model3d/animation-time";
import { resolveGraphicParamsAtTime } from "@/animation";
import { modelParamsAt } from "@/model3d/params-at-time";
import type { ModelFrame } from "@/model3d/space-pick";
import type { ParamValues } from "@/params";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import type { MediaAsset } from "@/media/types";
import { buildTransformFromParams } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { viewAt } from "@/timeline/scene3d";
import { CAMERA_3D_ID, type SceneCamera, sceneCamera } from "./camera";
import { GROUND_3D_ID, LIGHT_3D_ID, LIGHT_3D_PARAMS, sceneLight } from "./lights";
import { type Place3d, readPlace3d } from "./place";
import { place3dAt } from "./place-at-time";
import { along, type Axes, axesOf, depthOf, dot, lengthOf, meets, minus, type Point, project, rayAt, type Sight, type Vec } from "./sight";
import { fittedModelScale, unitsPerPixel } from "./units";

const RADIANS = Math.PI / 180;

export type SceneObject = ElementRef & {
	element: TimelineElement;
	/** A card is any flat clip. A camera's place is the point it looks at; of the ground only its height counts. */
	kind: "card" | "model" | "camera" | "light" | "ground";
	/** Its clip's place. */
	at: Vec;
	/** The point it turns and grows about, for its handles: its place, but a model placed as in its file has its own. As far as this moves, its place does. */
	pivot: Vec;
	axes: Axes;
	/** The numbers behind it, at this moment. */
	place: Place3d & { rotate: number };
	scale: { x: number; y: number };
	/** The numbers that make it larger about its pivot, all by the same share; none for a camera, a light or the ground. */
	sizes: { path: string; value: number }[];
	/** A model's own turn about x, y and z (degrees), and where those pointed before it (y up). */
	rotation?: Vec;
	turnsAbout?: readonly Vec[];
	/** A card's corners from its top left one around, or a model's box; none for the others. */
	corners: readonly Vec[];
};

/** A direction in the scene, turned as a card is: as CSS turns an element, its own turn first. */
export function turned([x, y, z]: Vec, { rotate, rotateX, rotateY }: { rotate: number; rotateX: number; rotateY: number }): Vec {
	const [sz, cz, sx, cx, sy, cy] = [rotate, rotateX, rotateY].flatMap((degrees) => [Math.sin(degrees * RADIANS), Math.cos(degrees * RADIANS)]);
	const [across, downward] = [x * cz - y * sz, x * sz + y * cz];
	const [tipped, deep] = [downward * cx - z * sx, z * cx + downward * sx];
	return [across * cy + deep * sy, tipped, deep * cy - across * sy];
}

function cardAxes({ rotate, rotateX, rotateY, faceCamera }: SceneObject["place"], camera: SceneCamera): Axes {
	if (!faceCamera) {
		const turn = { rotate, rotateX, rotateY };
		return { right: turned([1, 0, 0], turn), down: turned([0, 1, 0], turn), toward: turned([0, 0, 1], turn) };
	}
	const { right, down, toward } = axesOf(camera);
	const [sin, cos] = [Math.sin(rotate * RADIANS), Math.cos(rotate * RADIANS)];
	return { right: right.map((value, i) => value * cos + down[i] * sin), down: down.map((value, i) => value * cos - right[i] * sin), toward };
}

/** The camera a 3D scene is seen with at a moment: that of its topmost camera clip, or the starting one. */
export function sceneCameraAt(tracks: SceneTracks, time: number): SceneCamera {
	const view = viewAt({ tracks }, time);
	const at = (key: string) => Number(view[key] ?? 0);
	return sceneCamera(view, { position: { x: at("transform.positionX"), y: at("transform.positionY") }, rotate: 0 }, at("transform.positionZ"));
}

/** One camera clip's view at a moment, whether or not the scene is seen with it then. */
export const cameraOf = (element: TimelineElement, time: number): SceneCamera =>
	sceneCameraAt({ overlay: [{ id: "", name: "", type: "graphic", hidden: false, elements: [element] }] } as unknown as SceneTracks, time);

/** A light clip's settings at a moment; null for anything else. */
export function lightOf({ element, kind, at: [x, y, z] }: SceneObject, time: number): ReturnType<typeof sceneLight> | null {
	if (kind !== "light" || element.type !== "graphic") return null;
	const { params, animations, startTime } = element;
	return sceneLight(resolveGraphicParamsAtTime({ params, definitions: LIGHT_3D_PARAMS, animations, localTime: time - startTime }), { x, y, z }, 1);
}

const KINDS: Readonly<Record<string, SceneObject["kind"]>> = { [CAMERA_3D_ID]: "camera", [LIGHT_3D_ID]: "light", [GROUND_3D_ID]: "ground" };

/** A model as long as its file is not read: what one fitted to the frame fits in. */
const UNREAD: ModelFrame = { corners: [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z]))), origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };

/** The clips shown at a moment, from the bottom track up. */
export function sceneObjects({ tracks, time, sight, mediaAssets, isModel, modelFrame }: {
	tracks: SceneTracks; time: number; sight: Sight; mediaAssets: MediaAsset[];
	isModel: (mediaId: string) => boolean;
	/** Where a model is around its clip's place with these settings (see modelFrame); undefined while it is not read. */
	modelFrame?: (mediaId: string, params: ParamValues, seconds: number) => ModelFrame | undefined;
}): SceneObject[] {
	const { camera, canvas } = sight;
	const flat = new Map(getVisibleElementsWithBounds({ tracks, currentTime: time, canvasSize: canvas, mediaAssets, includeCompound: true }).map(({ elementId, bounds }) => [elementId, bounds]));
	return [tracks.main, ...[...tracks.overlay].reverse()].flatMap((track) => ("hidden" in track && track.hidden ? [] : (track.elements as TimelineElement[]).flatMap((element): SceneObject[] => {
		if (element.type === "audio" || element.type === "effect" || ("hidden" in element && element.hidden)) return [];
		if (time < element.startTime || time >= element.startTime + element.duration) return [];
		const kind = element.type === "graphic" ? (KINDS[element.definitionId] ?? "card") : element.type === "image" && isModel(element.mediaId) ? "model" : "card";
		const bounds = flat.get(element.id);
		if (!bounds && kind === "card") return [];
		const { params, animations } = element;
		const localTime = time - element.startTime;
		const { position, rotate, scaleX, scaleY } = resolveTransformAtTime({ baseTransform: buildTransformFromParams({ params }), animations, localTime });
		const place = { ...place3dAt(readPlace3d(params), animations, localTime), rotate };
		const at = [position.x, position.y, place.z];
		const axes = cardAxes(kind === "card" ? place : { ...place, rotateX: 0, rotateY: 0, faceCamera: false }, camera);
		const corner = (x: number, y: number, z = 0) => along(along(along(at, axes.right, x), axes.down, y), axes.toward, z);
		const object: SceneObject = { trackId: track.id, elementId: element.id, element, kind, at, pivot: at, axes, place, scale: { x: scaleX, y: scaleY }, sizes: [], corners: [] };
		if (kind === "card" || kind === "model") object.sizes = [{ path: "transform.scaleX", value: scaleX }, { path: "transform.scaleY", value: scaleY }];
		if (kind === "card" && bounds) {
			// The flat canvas turns the middle of its picture about its position: text is not in the middle of its own.
			const [dx, dy] = [bounds.cx - canvas.width / 2 - position.x, bounds.cy - canvas.height / 2 - position.y];
			const [sin, cos] = [Math.sin(rotate * RADIANS), Math.cos(rotate * RADIANS)];
			const [x, y, w, h] = [dx * cos + dy * sin, dy * cos - dx * sin, bounds.width / 2, bounds.height / 2];
			object.corners = [corner(x - w, y - h), corner(x + w, y - h), corner(x + w, y + h), corner(x - w, y + h)];
		}
		if (kind === "model" && element.type === "image") {
			const now = modelParamsAt({ params, animations, localTime });
			const size = (now.modelPlacement === "file" ? 1 : fittedModelScale(canvas)) / unitsPerPixel(canvas.height);
			const own = modelFrame?.(element.mediaId, now, modelSourceSeconds(localTime, element.trimStart)) ?? UNREAD;
			const there = ([x, y, z]: Vec) => corner(x * scaleX * size, -y * scaleY * size, z * Math.sqrt(Math.abs(scaleX * scaleY)) * size);
			object.rotation = ["rotationX", "rotationY", "rotationZ"].map((key) => Number(now[key] ?? 0));
			object.turnsAbout = own.axes;
			object.pivot = there(own.origin);
			// Its clip's scale makes it larger about the clip's place, which may be far from it.
			if (now.modelPlacement === "file") object.sizes = [{ path: "modelScale", value: Number(now.modelScale ?? 1) }];
			object.corners = own.corners.map(there);
		}
		return [object];
	})));
}

/** What is nearer than this (in the 3D code's units) is taken as behind the camera. */
const NEAR = 0.01;

/** The shape around points of the scene in the picture, clockwise; what is behind the camera is cut off. Empty when all of it is. */
export function outlineOf(sight: Sight, corners: readonly Vec[]): Point[] {
	const depths = corners.map((corner) => depthOf(sight, corner) - NEAR);
	const shown: Vec[] = [];
	for (const [i, corner] of corners.entries()) {
		if (depths[i] >= 0) shown.push(corner);
		for (let j = 0; j < i; j++) {
			if (depths[i] >= 0 === depths[j] >= 0) continue;
			shown.push(along(corner, minus(corners[j], corner), depths[i] / (depths[i] - depths[j])));
		}
	}
	const points = shown.flatMap((corner) => { const { x, y } = project(sight, corner) ?? {}; return x === undefined || y === undefined ? [] : [{ x, y }]; })
		.sort((one, other) => one.x - other.x || one.y - other.y);
	if (points.length < 3) return points;
	const half = (from: Point[]) => {
		const hull: Point[] = [];
		for (const point of from) {
			while (hull.length > 1 && side(hull[hull.length - 2], hull[hull.length - 1], point) <= 0) hull.pop();
			hull.push(point);
		}
		return hull.slice(0, -1);
	};
	return [...half(points), ...half(points.reverse())];
}
/** Positive when `point` is to the right of the way from one point to the other, as seen in the picture. */
const side = (from: Point, to: Point, point: Point): number => (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
const inside = (outline: readonly Point[], point: Point): boolean =>
	outline.length > 2 && outline.every((from, i) => side(from, outline[(i + 1) % outline.length], point) >= 0);

/**
 * The flat clips and models under a point of the picture, the nearest first. `hitModel` says how far along
 * the line its surface is met (null: the line goes past it); without it a model is hit anywhere in its box.
 */
export function objectsAt(sight: Sight, objects: readonly SceneObject[], point: Point, hitModel?: (object: SceneObject, ray: { from: Vec; toward: Vec }) => number | null | undefined): SceneObject[] {
	const ray = rayAt(sight, point);
	return objects.flatMap((object, order) => {
		if (object.kind === "card") {
			const [corner, right, , down] = object.corners;
			const far = meets(ray, corner, object.axes.toward);
			if (far === null) return [];
			const from = minus(along(ray.from, ray.toward, far), corner);
			const on = (end: Vec) => { const edge = minus(end, corner); const share = dot(from, edge) / (lengthOf(edge) ** 2 || 1); return share >= 0 && share <= 1; };
			return on(right) && on(down) ? [{ object, far, order }] : [];
		}
		if (object.kind !== "model" || !inside(outlineOf(sight, object.corners), point)) return [];
		const far = hitModel?.(object, ray);
		if (far === null) return [];
		return [{ object, far: far ?? lengthOf(minus(object.at, ray.from)), order }];
	}).sort((one, other) => one.far - other.far || other.order - one.order).map(({ object }) => object);
}

