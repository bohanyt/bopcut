// The text of a template under the pointer, to type in it on the picture: what is typed fills in its field.
import { readTemplateFields } from "@/templates/fields";
import type { ElementRef, SceneTracks, TextElement, TScene } from "@/timeline";
import { is3dScene } from "@/timeline/scene3d";
import type { Transform } from "@/rendering";
import { getShownElements, insideAt, outward, outwardWay, type ShownProject } from "./compound-bounds";
import { type ElementBounds, type ElementWithBounds, getVisibleElementsWithBounds } from "./element-bounds";
import { getHitElements, pointInRotatedRect } from "./hit-test";

/** Where a text inside a compound clip is. */
export type TextInside = {
	/** Where each clip it is in shows its whole canvas, on the canvas around it: the nearest first. */
	frames: readonly ElementBounds[];
	/** The moment of its own scene that shows. */
	time: number;
	tracks: SceneTracks;
};

export type TemplateText = { element: TextElement; sceneId: string; fieldId: string; inside: TextInside };

/** A press this far beside the letters still means them, in heights of their box: the plate under a name is larger than the name. */
const BESIDE = 0.5;

/**
 * Where a text inside compound clips shows on the open canvas: the point `middle` (from the middle of its own
 * canvas), and where a pixel to the right and one down of it go.
 */
export function placeInside(frames: TextInside["frames"], canvas: { width: number; height: number }, middle: { x: number; y: number }, { scaleX, scaleY, rotate }: Pick<Transform, "scaleX" | "scaleY" | "rotate">) {
	const [cos, sin] = [Math.cos((rotate * Math.PI) / 180), Math.sin((rotate * Math.PI) / 180)];
	// Turned and then scaled, as the canvas draws a text.
	const way = (x: number, y: number) => frames.reduce((along, frame) => outwardWay(along, frame, canvas), { x: x * scaleX, y: y * scaleY });
	return {
		middle: frames.reduce((at, frame) => outward(at, frame, canvas), { x: canvas.width / 2 + middle.x, y: canvas.height / 2 + middle.y }),
		right: way(cos, sin), down: way(-sin, cos),
	};
}

/** The field of the template that a text's words are; none for one that only the design sets, or that is animated. */
function fieldOf(scene: TScene, { id }: TextElement): string | undefined {
	return readTemplateFields(scene).find(({ field, kind, animated }) =>
		kind === "text" && !animated && field.set.some(({ element, param }) => element === id && param === "content"))?.field.id;
}

/** The text at a point of the open canvas that a template clip can be filled in with; null for anything else of the clip. */
export function templateTextAt({ clip, at, tracks, currentTime, ...project }: ShownProject & {
	clip: ElementRef; at: { x: number; y: number }; tracks: SceneTracks; currentTime: number;
}, inside: readonly string[] = []): TemplateText | null {
	const { canvasSize, mediaAssets } = project;
	const [host] = getVisibleElementsWithBounds({ tracks, currentTime, canvasSize, mediaAssets, onlyElements: [clip], includeCompound: true });
	if (host?.element.type !== "compound") return null;
	const content = insideAt({ element: host.element, frame: host.bounds, time: currentTime, ...project }, at, inside);
	if (!content || is3dScene(content.scene)) return null;
	const { scene, point } = content;
	const shown = getShownElements({ tracks: content.tracks, currentTime: content.currentTime, ...project }, [...inside, scene.id]);
	const asField = ({ element }: ElementWithBounds): TemplateText | null => {
		const fieldId = element.type === "text" ? fieldOf(scene, element) : undefined;
		return element.type === "text" && fieldId !== undefined
			? { element, sceneId: scene.id, fieldId, inside: { frames: [host.bounds], time: content.currentTime, tracks: content.tracks } } : null;
	};
	// From the top down to the first thing that is drawn at the point: what lies under that is not meant.
	let beside: TemplateText | null = null;
	for (const entry of [...shown].reverse()) {
		const field = asField(entry);
		const { cx, cy, width, height, rotation } = entry.bounds;
		if (getHitElements({ canvasX: point.x, canvasY: point.y, elementsWithBounds: [entry] }).length > 0) {
			if (field) return field;
			const deeper = entry.element.type === "compound"
				? templateTextAt({ clip: entry, at: point, tracks: content.tracks, currentTime: content.currentTime, ...project }, [...inside, scene.id]) : null;
			return deeper ? { ...deeper, inside: { ...deeper.inside, frames: [...deeper.inside.frames, host.bounds] } } : beside;
		}
		const more = Math.abs(height) * BESIDE * 2;
		if (field && pointInRotatedRect({ px: point.x, py: point.y, cx, cy, rotation, width: Math.abs(width) + more, height: Math.abs(height) + more })) beside ??= field;
	}
	return null;
}
