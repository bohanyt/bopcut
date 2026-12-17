// Compound clips on a flat canvas, taken by what they show instead of by their whole frame: the box around it,
// and whether something of it is drawn at a point.
import { getElementLocalTime } from "@/animation";
import { isController } from "@/attach/controller";
import { subscribeFontLoads } from "@/fonts/google-fonts";
import type { MediaAsset } from "@/media/types";
import { tracksShownBy } from "@/multicam/angles";
import { sceneModels } from "@/space3d/scene-models";
import { objectsAt, sceneCameraAt, sceneObjects } from "@/space3d/scene-objects";
import type { CompoundElement, ElementRef, SceneTracks, TimelineElement, TScene } from "@/timeline";
import { is3dScene } from "@/timeline/scene3d";
import { partsHiddenWithTheirClip } from "@/timeline/transition-link";
import { type Corner, type ElementBounds, type ElementWithBounds, getCornerPosition, getElementBounds, getVisibleElementsWithBounds } from "./element-bounds";
import { getHitElements } from "./hit-test";

type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type ShownProject = { canvasSize: Size; mediaAssets: MediaAsset[]; scenes: readonly TScene[] };
/** The sides of a box on a canvas. */
type Box = { left: number; top: number; right: number; bottom: number };

const CORNERS: Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

/** A point of a compound clip's own canvas, on the canvas the clip is on. `frame` is where that shows all of it. */
export function outward({ x, y }: Point, frame: ElementBounds, canvas: Size): Point {
	const radians = (frame.rotation * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	const [dx, dy] = [(x - canvas.width / 2) * (frame.width / canvas.width), (y - canvas.height / 2) * (frame.height / canvas.height)];
	return { x: frame.cx + dx * cos - dy * sin, y: frame.cy + dx * sin + dy * cos };
}

/** The same for a direction and how far it goes. */
export function outwardWay({ x, y }: Point, frame: ElementBounds, canvas: Size): Point {
	const [from, to] = [outward({ x: 0, y: 0 }, frame, canvas), outward({ x, y }, frame, canvas)];
	return { x: to.x - from.x, y: to.y - from.y };
}

/** The other way round: null for a clip with no size. */
function inward({ x, y }: Point, frame: ElementBounds, canvas: Size): Point | null {
	if (!frame.width || !frame.height) return null;
	const radians = (frame.rotation * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	const [dx, dy] = [x - frame.cx, y - frame.cy];
	return {
		x: canvas.width / 2 + (dx * cos + dy * sin) * (canvas.width / frame.width),
		y: canvas.height / 2 + (dy * cos - dx * sin) * (canvas.height / frame.height),
	};
}

const boxOf = ({ left, top, right, bottom }: Box, frame: ElementBounds, canvas: Size): ElementBounds => {
	const { x, y } = outward({ x: (left + right) / 2, y: (top + bottom) / 2 }, frame, canvas);
	return {
		cx: x, cy: y, rotation: frame.rotation,
		width: (right - left) * (frame.width / canvas.width), height: (bottom - top) * (frame.height / canvas.height),
	};
};

/** The scene a compound clip shows; none inside itself. */
const sceneOf = ({ sceneId }: CompoundElement, scenes: readonly TScene[], inside: readonly string[]) =>
	(inside.includes(sceneId) ? undefined : scenes.find(({ id }) => id === sceneId));

const boxes = new WeakMap<SceneTracks, { key: readonly unknown[]; box: Box | null }>();
let fontLoads = 0;
subscribeFontLoads(() => { fontLoads++; });

/**
 * The box around all a compound clip shows from its start to its end, on its own canvas; null when that is
 * nothing. Each clip inside counts where it is halfway, when what brings it in and out does not move it: the
 * box stays the same while the clip plays.
 */
function contentBox(element: CompoundElement, project: ShownProject, inside: readonly string[]): Box | null {
	const { canvasSize: canvas, mediaAssets, scenes } = project;
	const scene = sceneOf(element, scenes, inside);
	if (!scene) return null;
	const all: Box = { left: 0, top: 0, right: canvas.width, bottom: canvas.height };
	if (is3dScene(scene)) return all;
	const tracks = tracksShownBy(scene, element);
	const [from, to] = [element.trimStart, element.trimStart + element.duration];
	const key = [from, to, canvas.width, canvas.height, mediaAssets, scenes, fontLoads];
	const known = boxes.get(tracks);
	if (known?.key.every((value, i) => value === key[i])) return known.box;

	const hiddenParts = partsHiddenWithTheirClip(tracks);
	let box: Box | null = null;
	const covers = () => box !== null && box.left <= 0 && box.top <= 0 && box.right >= canvas.width && box.bottom >= canvas.height;
	for (const track of [tracks.main, ...tracks.overlay]) {
		if (("hidden" in track && track.hidden) || covers()) continue;
		for (const clip of track.elements as readonly TimelineElement[]) {
			const [start, end] = [Math.max(from, clip.startTime), Math.min(to, clip.startTime + clip.duration)];
			if (start >= end || isController(clip) || hiddenParts.has(clip.id)) continue;
			const bounds = getElementBounds({
				element: clip, canvasSize: canvas, tracks, includeCompound: true,
				mediaAsset: "mediaId" in clip ? mediaAssets.find(({ id }) => id === clip.mediaId) : undefined,
				localTime: getElementLocalTime({ timelineTime: Math.round((start + end) / 2), elementStartTime: clip.startTime, elementDuration: clip.duration }),
			});
			const shown = bounds && (clip.type === "compound" ? compoundBounds({ element: clip, frame: bounds, ...project }, [...inside, scene.id]) : bounds);
			if (!shown) continue;
			const corners = CORNERS.map((corner) => getCornerPosition({ bounds: shown, corner }));
			const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
			const around: Box = box ?? { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
			box = {
				left: Math.min(around.left, ...xs), top: Math.min(around.top, ...ys),
				right: Math.max(around.right, ...xs), bottom: Math.max(around.bottom, ...ys),
			};
			if (covers()) break;
		}
	}
	if (box) {
		// What runs out of its canvas is cut off.
		const { left, top, right, bottom }: Box = box;
		box = { left: Math.max(0, left), top: Math.max(0, top), right: Math.min(canvas.width, right), bottom: Math.min(canvas.height, bottom) };
		if (box.left >= box.right || box.top >= box.bottom) box = null;
	}
	boxes.set(tracks, { key, box });
	return box;
}

/** The box around what a compound clip shows; null when it shows nothing. `frame` is where its whole canvas is. */
export function compoundBounds({ element, frame, ...project }: ShownProject & { element: CompoundElement; frame: ElementBounds }, inside: readonly string[] = []): ElementBounds | null {
	const box = contentBox(element, project, inside);
	return box && boxOf(box, frame, project.canvasSize);
}

/** The scene a compound clip shows at a moment, and where a point of the canvas it is on is in there; null where it shows none. */
export function insideAt({ element, frame, time, ...project }: ShownProject & { element: CompoundElement; frame: ElementBounds; time: number }, at: Point, inside: readonly string[] = []) {
	const { canvasSize: canvas, scenes } = project;
	const scene = sceneOf(element, scenes, inside);
	const point = scene && inward(at, frame, canvas);
	if (!scene || !point || point.x < 0 || point.y < 0 || point.x > canvas.width || point.y > canvas.height) return null;
	return { scene, point, tracks: tracksShownBy(scene, element), currentTime: time - element.startTime + element.trimStart };
}

/** Whether a compound clip draws something at a point of the canvas it is on. */
function drawsAt(clip: Parameters<typeof insideAt>[0], at: Point, inside: readonly string[]): boolean {
	const { element: _, frame: _frame, time: _time, ...project } = clip;
	const { canvasSize: canvas, mediaAssets } = project;
	const content = insideAt(clip, at, inside);
	if (!content) return false;
	const { scene, point, tracks, currentTime } = content;
	if (is3dScene(scene)) {
		const sight = { canvas, camera: sceneCameraAt(tracks, currentTime) };
		const models = sceneModels(mediaAssets, canvas, currentTime);
		return objectsAt(sight, sceneObjects({ tracks, sight, ...models }), point, models.hitModel).length > 0;
	}
	const shown = getShownElements({ tracks, currentTime, ...project }, [...inside, scene.id]).filter(({ element: clip }) => !isController(clip));
	return getHitElements({ canvasX: point.x, canvasY: point.y, elementsWithBounds: shown }).length > 0;
}

/** The clips of a flat canvas at a moment, from the bottom up, with compound clips by what they show. */
export function getShownElements({ tracks, currentTime, onlyElements, ...project }: ShownProject & {
	tracks: SceneTracks; currentTime: number; onlyElements?: readonly ElementRef[];
}, inside: readonly string[] = []): ElementWithBounds[] {
	const { canvasSize, mediaAssets } = project;
	return getVisibleElementsWithBounds({ tracks, currentTime, canvasSize, mediaAssets, onlyElements, includeCompound: true }).flatMap((entry) => {
		const { element, bounds: frame } = entry;
		if (element.type !== "compound") return [entry];
		const box = contentBox(element, project, inside);
		if (!box) return [];
		return [{
			...entry, bounds: boxOf(box, frame, canvasSize),
			middle: { x: (box.left + box.right - canvasSize.width) / 2, y: (box.top + box.bottom - canvasSize.height) / 2 },
			draws: (at: Point) => drawsAt({ element, frame, time: currentTime, ...project }, at, inside),
		}];
	});
}
