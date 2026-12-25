import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { STICKER_INTRINSIC_SIZE_FALLBACK } from "@/stickers/intrinsic-size";
import { DEFAULT_GRAPHIC_SOURCE_SIZE } from "@/graphics";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { textBox } from "@/text/text-box";
import {
	getElementLocalTime,
} from "@/animation";
import { CONTROLLER_PART, isController } from "@/attach/controller";
import { carryTransform, elementsById, followOf } from "@/attach/follow";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { buildTransformFromParams, type Transform } from "@/rendering";
import { shownMediaSize } from "@/media/picture-box";
import { readPlace3d } from "@/space3d/place";
import { place3dAt } from "@/space3d/place-at-time";
import { isSceneClip } from "@/space3d/scene-roles";
import { isEmptyPicture } from "@/timeline/element-media";
import { partsHiddenWithTheirClip } from "@/timeline/transition-link";

function sharedTextContext() {
	try {
		return getTextMeasurementContext();
	} catch {
		return null;
	}
}

export interface ElementBounds {
	cx: number;
	cy: number;
	width: number;
	height: number;
	rotation: number;
}

export interface ElementWithBounds {
	trackId: string;
	elementId: string;
	element: TimelineElement;
	bounds: ElementBounds;
	/** How far the middle of its box is from the clip's place, before its size and turn; left out for none. */
	middle?: { x: number; y: number };
	/** Whether it shows something at a point at this moment, for a clip that is not its whole box. */
	draws?: (at: { x: number; y: number }) => boolean;
}

function getVisualElementBounds({
	canvasWidth,
	canvasHeight,
	sourceWidth,
	sourceHeight,
	transform,
}: {
	canvasWidth: number;
	canvasHeight: number;
	sourceWidth: number;
	sourceHeight: number;
	transform: {
		scaleX: number;
		scaleY: number;
		position: { x: number; y: number };
		rotate: number;
	};
}): ElementBounds {
	const containScale = Math.min(
		canvasWidth / sourceWidth,
		canvasHeight / sourceHeight,
	);
	const scaledWidth = sourceWidth * containScale * transform.scaleX;
	const scaledHeight = sourceHeight * containScale * transform.scaleY;
	const cx = canvasWidth / 2 + transform.position.x;
	const cy = canvasHeight / 2 + transform.position.y;

	return {
		cx,
		cy,
		width: scaledWidth,
		height: scaledHeight,
		rotation: transform.rotate,
	};
}

/** A clip's place, turn and size on the canvas at a moment of it, with what it is attached to. */
export function shownTransform({ element, localTime, tracks, space = false }: {
	element: TimelineElement; localTime: number; tracks: SceneTracks | undefined; space?: boolean;
}): Transform {
	const transform = resolveTransformAtTime({ baseTransform: buildTransformFromParams({ params: element.params }), animations: element.animations, localTime });
	if (!tracks || !element.attachedTo) return transform;
	return carryTransform({
		transform, place: space ? place3dAt(readPlace3d(element.params), element.animations, localTime) : undefined,
		follow: followOf(element, () => elementsById(tracks)), time: element.startTime + localTime,
	}).transform;
}

/**
 * Bounds policy: bounds reflect base content geometry (text glyphs + background,
 * sticker/image/video content area) and base transform. Post-effect spill (blur,
 * glow) and mask-clipped regions are intentionally excluded — handles manipulate
 * the canonical element geometry, not visual effect output.
 */
export function getElementBounds({
	element,
	canvasSize,
	mediaAsset,
	localTime,
	includeCompound,
	textContext,
	tracks,
	space,
}: {
	element: TimelineElement;
	canvasSize: { width: number; height: number };
	mediaAsset?: (Pick<MediaAsset, "width" | "height"> & { file?: { name: string } }) | null;
	localTime: number;
	includeCompound?: boolean;
	textContext?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	/** The tracks of its scene, for a clip attached to another: without them it is where its own settings put it. */
	tracks?: SceneTracks;
	/** In a 3D scene, where what it is attached to can also turn it to the side and back. */
	space?: boolean;
}): ElementBounds | null {
	if (element.type === "audio" || element.type === "effect") return null;
	if (("hidden" in element && element.hidden) || isEmptyPicture(element)) return null;
	// The camera, the lights and the ground of a 3D scene draw nothing where they are: a click goes to what is under them.
	if (isSceneClip(element)) return null;

	const { width: canvasWidth, height: canvasHeight } = canvasSize;
	const transform = shownTransform({ element, localTime, tracks, space });

	if (includeCompound && element.type === "compound") {
		return getVisualElementBounds({ canvasWidth, canvasHeight, sourceWidth: canvasWidth, sourceHeight: canvasHeight, transform });
	}
	if (element.type === "video" || element.type === "image") {
		const shown = shownMediaSize(element, mediaAsset);
		const sourceWidth = shown?.width ?? mediaAsset?.width ?? canvasWidth;
		const sourceHeight = shown?.height ?? mediaAsset?.height ?? canvasHeight;
		return getVisualElementBounds({
			canvasWidth,
			canvasHeight,
			sourceWidth,
			sourceHeight,
			transform,
		});
	}

	if (element.type === "sticker") {
		return getVisualElementBounds({
			canvasWidth,
			canvasHeight,
			sourceWidth: element.intrinsicWidth ?? STICKER_INTRINSIC_SIZE_FALLBACK,
			sourceHeight: element.intrinsicHeight ?? STICKER_INTRINSIC_SIZE_FALLBACK,
			transform,
		});
	}

	if (isController(element)) {
		// It shows nothing: a small square to take hold of.
		const side = Math.min(canvasWidth, canvasHeight) * CONTROLLER_PART;
		return { cx: canvasWidth / 2 + transform.position.x, cy: canvasHeight / 2 + transform.position.y, width: side * transform.scaleX, height: side * transform.scaleY, rotation: transform.rotate };
	}

	if (element.type === "graphic") {
		return getVisualElementBounds({
			canvasWidth,
			canvasHeight,
			sourceWidth: DEFAULT_GRAPHIC_SOURCE_SIZE,
			sourceHeight: DEFAULT_GRAPHIC_SOURCE_SIZE,
			transform,
		});
	}

	if (element.type === "text") {

		// The shared measuring context: bounds are read on every playback tick and drag move.
		const ctx = textContext ?? sharedTextContext();
		if (!ctx) return null;

		const measured = measureTextElement({
			element,
			canvasHeight,
			localTime,
			ctx,
		});

		return textBox({ text: measured, transform, canvas: canvasSize });
	}

	return null;
}

export const ROTATION_HANDLE_OFFSET = 24;

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Edge = "right" | "left" | "bottom";

export function getCornerPosition({
	bounds,
	corner,
}: {
	bounds: ElementBounds;
	corner: Corner;
}): { x: number; y: number } {
	const halfW = bounds.width / 2;
	const halfH = bounds.height / 2;
	const angleRad = (bounds.rotation * Math.PI) / 180;
	const cos = Math.cos(angleRad);
	const sin = Math.sin(angleRad);
	const localX =
		corner === "top-left" || corner === "bottom-left" ? -halfW : halfW;
	const localY =
		corner === "top-left" || corner === "top-right" ? -halfH : halfH;
	return {
		x: bounds.cx + (localX * cos - localY * sin),
		y: bounds.cy + (localX * sin + localY * cos),
	};
}

/**
 * Whether the box reaches past the canvas edge by more than `tolerance` pixels: some of it is not in the
 * video. A long title is point text that does not wrap, so this is how the editor notices it running off.
 */
export function boundsLeaveCanvas({
	bounds,
	canvasSize,
	tolerance = 1,
}: {
	bounds: ElementBounds;
	canvasSize: { width: number; height: number };
	tolerance?: number;
}): boolean {
	const corners: Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
	return corners.some((corner) => {
		const { x, y } = getCornerPosition({ bounds, corner });
		return x < -tolerance || y < -tolerance || x > canvasSize.width + tolerance || y > canvasSize.height + tolerance;
	});
}

export function getEdgeHandlePosition({
	bounds,
	edge,
}: {
	bounds: ElementBounds;
	edge: Edge;
}): { x: number; y: number } {
	const halfWidth = bounds.width / 2;
	const halfHeight = bounds.height / 2;
	const angleRad = (bounds.rotation * Math.PI) / 180;
	const cos = Math.cos(angleRad);
	const sin = Math.sin(angleRad);
	const localX = edge === "right" ? halfWidth : edge === "left" ? -halfWidth : 0;
	const localY = edge === "bottom" ? halfHeight : 0;
	return {
		x: bounds.cx + (localX * cos - localY * sin),
		y: bounds.cy + (localX * sin + localY * cos),
	};
}

/** Of a text drawn to one side of its place (aligned left or right): how far its box's middle is from there. */
function textMiddle(bounds: ElementBounds, { position, rotate, scaleX, scaleY }: Transform, canvas: { width: number; height: number }): Pick<ElementWithBounds, "middle"> {
	const [x, y] = [bounds.cx - canvas.width / 2 - position.x, bounds.cy - canvas.height / 2 - position.y];
	if (Math.hypot(x, y) < 0.01 || !scaleX || !scaleY) return {};
	const radians = (rotate * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	return { middle: { x: (x * cos + y * sin) / scaleX, y: (y * cos - x * sin) / scaleY } };
}

export function getVisibleElementsWithBounds({
	tracks,
	currentTime,
	canvasSize,
	mediaAssets,
	onlyElements,
	includeCompound,
	space,
}: {
	tracks: SceneTracks;
	currentTime: number;
	canvasSize: { width: number; height: number };
	mediaAssets: MediaAsset[];
	onlyElements?: readonly ElementRef[];
	includeCompound?: boolean;
	/** In a 3D scene (see getElementBounds). */
	space?: boolean;
}): ElementWithBounds[] {
	const mediaMap = onlyElements ? null : new Map(mediaAssets.map((m) => [m.id, m]));
	const orderedTracks = [
		...tracks.overlay.filter((track) => !("hidden" in track && track.hidden)),
		...(!tracks.main.hidden ? [tracks.main] : []),
	].reverse();
	// A transition part hidden with its clip is not drawn, so it cannot be clicked either.
	const hiddenParts = partsHiddenWithTheirClip(tracks);

	const result: ElementWithBounds[] = [];

	for (const track of orderedTracks) {
		const elementIds = onlyElements && new Set(
			onlyElements.filter((ref) => ref.trackId === track.id).map((ref) => ref.elementId),
		);
		if (elementIds?.size === 0) continue;
		const elements = track.elements
			.filter(
				(element) =>
					(!elementIds || elementIds.has(element.id)) &&
					!("hidden" in element && element.hidden) &&
					!hiddenParts.has(element.id),
			)
			.filter(
				(element) =>
					currentTime >= element.startTime &&
					currentTime < element.startTime + element.duration,
			)
			.slice()
			.sort((a, b) => {
				if (a.startTime !== b.startTime) return a.startTime - b.startTime;
				return a.id.localeCompare(b.id);
			});

		for (const element of elements) {
			const localTime = getElementLocalTime({
				timelineTime: currentTime,
				elementStartTime: element.startTime,
				elementDuration: element.duration,
			});
			const mediaAsset =
				element.type === "video" || element.type === "image"
					? mediaMap
						? mediaMap.get(element.mediaId)
						: mediaAssets.find((asset) => asset.id === element.mediaId)
					: undefined;
			const bounds = getElementBounds({
				element,
				canvasSize,
				mediaAsset,
				localTime,
				includeCompound,
				tracks,
				space,
			});
			if (bounds) {
				result.push({
					trackId: track.id,
					elementId: element.id,
					element,
					bounds,
					...(element.type === "text" && textMiddle(bounds, shownTransform({ element, localTime, tracks, space }), canvasSize)),
				});
			}
		}
	}

	return result;
}
