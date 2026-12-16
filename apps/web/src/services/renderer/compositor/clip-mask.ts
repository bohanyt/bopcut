// What a clip's masks leave of it, and their outlines, as the compositor draws them: each is drawn on a
// texture of its own when it changes, and placed on the frame with the clip.
import type { ElementAnimations } from "@/animation/types";
import { getMaskDefinition } from "@/masks";
import { isMaskKeyed, maskAt } from "@/masks/at-time";
import { isCanvasLocked, maskInElementSpace } from "@/masks/canvas-lock";
import { drawnMasks } from "@/masks/modes";
import type { Mask } from "@/masks/types";
import type { ElementBounds } from "@/preview/element-bounds";
import { fitSurfaceSize, scaleQuad } from "../scale";
import type { PixelBounds } from "./text-bounds";
import type { FrameItemDescriptor, FrameSize, LayerMaskDescriptor, QuadTransformDescriptor, TextureCanvasDrawFn, TextureUploadDescriptor } from "./types";

/** The masks of a clip's layer, and the outlines of those that have one: layers of their own, over the clip. */
export type ClipMasks = { masks: LayerMaskDescriptor[]; outlines: Extract<FrameItemDescriptor, { type: "layer" }>[] };

/** A box of the canvas as the compositor places it on the output. */
export function boxQuad({ cx, cy, width, height, rotation }: ElementBounds, renderer: FrameSize): QuadTransformDescriptor {
	return scaleQuad({
		width: renderer.width, height: renderer.height, targetWidth: renderer.outputWidth, targetHeight: renderer.outputHeight,
		transform: { centerX: cx, centerY: cy, width: Math.abs(width), height: Math.abs(height), rotationDegrees: rotation, flipX: width < 0, flipY: height < 0 },
	});
}

export const areaQuad = ({ x, y, width, height }: PixelBounds): QuadTransformDescriptor => ({
	centerX: x + width / 2, centerY: y + height / 2, width, height, rotationDegrees: 0, flipX: false, flipY: false,
});

const wholeOutput = ({ outputWidth: width, outputHeight: height }: FrameSize): PixelBounds => ({ x: 0, y: 0, width, height });

/** The area with `by` pixels more on each side, within the output, or within the area itself where that reaches out of it. */
function grown({ x, y, width, height }: PixelBounds, by: number, renderer: FrameSize): PixelBounds {
	const [left, top] = [Math.max(Math.min(0, x), x - by), Math.max(Math.min(0, y), y - by)];
	const [right, bottom] = [Math.min(Math.max(renderer.outputWidth, x + width), x + width + by), Math.min(Math.max(renderer.outputHeight, y + height), y + height + by)];
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether a mask of the clip does not simply go with it: one with keyframes, or one that stays in its place on the canvas. */
export const hasMasksOfTheirOwn = (masks: Mask[] | undefined, animations: ElementAnimations | undefined): boolean =>
	drawnMasks(masks).some(({ mask }) => isMaskKeyed(mask, animations) || isCanvasLocked(mask));

/** Whether a mask of the clip is another shape at one time of it than at the other. */
export const masksChange = (masks: Mask[] | undefined, animations: ElementAnimations | undefined, from: number, to: number): boolean =>
	drawnMasks(masks).some(({ mask }) => isMaskKeyed(mask, animations) && maskParamsKey(maskAt(mask, animations, from).params) !== maskParamsKey(maskAt(mask, animations, to).params));

/** A texture something of a clip's box is drawn on: from the box's own pixels, at the canvas's size, to the texture's. */
type Surface = { width: number; height: number; transform: QuadTransformDescriptor; key: string; enter: TextureCanvasDrawFn };

/** One of the box's size, that the compositor places with the clip: moving or turning the clip does not draw it again. */
function boxSurface(frame: QuadTransformDescriptor, box: { width: number; height: number }, renderer: FrameSize): Surface {
	const { width, height } = fitSurfaceSize(Math.round(frame.width), Math.round(frame.height), renderer.outputWidth, renderer.outputHeight);
	const x = box.width > 0 ? width / box.width : renderer.renderScale;
	const y = box.height > 0 ? height / box.height : renderer.renderScale;
	return { width, height, transform: frame, key: `${width}x${height}:${x}x${y}`, enter: (ctx) => ctx.scale(x, y) };
}

/** One that covers `area` of the output, for a clip that reaches out of its box: the box is placed on it. */
function areaSurface(frame: QuadTransformDescriptor, box: { width: number; height: number }, renderer: FrameSize, area: PixelBounds): Surface {
	const { centerX, centerY, rotationDegrees, flipX, flipY } = frame;
	return {
		width: area.width, height: area.height, transform: areaQuad(area),
		key: `${area.x},${area.y},${area.width}x${area.height}:${JSON.stringify(frame)}`,
		enter: (ctx) => {
			ctx.translate(centerX - area.x, centerY - area.y);
			ctx.rotate((rotationDegrees * Math.PI) / 180);
			ctx.scale(renderer.renderScale * (flipX ? -1 : 1), renderer.renderScale * (flipY ? -1 : 1));
			ctx.translate(-box.width / 2, -box.height / 2);
		},
	};
}

/** How many times as large the box has to be, about its middle, to have all of `area` in it. */
function timesToCover({ centerX, centerY, width, height, rotationDegrees }: QuadTransformDescriptor, area: PixelBounds): number {
	const radians = (rotationDegrees * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	let times = 1;
	for (const x of [area.x - centerX, area.x + area.width - centerX]) {
		for (const y of [area.y - centerY, area.y + area.height - centerY]) {
			times = Math.max(times, Math.abs(x * cos + y * sin) / (width / 2), Math.abs(y * cos - x * sin) / (height / 2));
		}
	}
	return times;
}

/**
 * The mask for a box `times` as large about the same middle, where it looks the same. Only the masks that end
 * at the clip's box need that (a split, and a band from side to side), for a clip that reaches out of it.
 */
function reaching(mask: Mask, times: number, box: { width: number; height: number }): Mask | null {
	if (mask.type !== "split" && mask.type !== "cinematic-bars") return null;
	const { centerX, centerY } = mask.params;
	const moved = { centerX: centerX / times, centerY: centerY / times };
	if (mask.type === "split") return { ...mask, params: { ...mask.params, ...moved } };
	// A band that is turned or moved still reaches past both sides.
	const across = (2 * Math.hypot(box.width, box.height)) / box.width + 2 * Math.abs(moved.centerX);
	return { ...mask, params: { ...mask.params, ...moved, width: Math.max(mask.params.width / times, across), height: mask.params.height / times } };
}

type ClipOnOutput = {
	animations: ElementAnimations | undefined; localTime: number; renderer: FrameSize;
	frame: QuadTransformDescriptor; area?: PixelBounds; textures: Map<string, TextureUploadDescriptor>;
};

/**
 * The masks of a clip whose box is at `frame` on the output, at `localTime` of it, with their textures put in
 * `textures`. `area`: the part of the output the clip is drawn on, for one that reaches out of its box (the
 * letters and glow of a text); without it the clip ends at its box.
 */
export function clipMasks({ masks, path, ...clip }: ClipOnOutput & { masks: Mask[] | undefined; path: string }): ClipMasks {
	const result: ClipMasks = { masks: [], outlines: [] };
	if (clip.area && !(clip.frame.width > 0 && clip.frame.height > 0)) return result;
	for (const { mask, mode, index } of drawnMasks(masks)) drawMask({ ...clip, stored: mask, mode, id: index === 0 ? `${path}:mask` : `${path}:mask-${index}`, result });
	return result;
}

/** Adds one mask to `result`, and its outline if it has one. */
function drawMask({ stored, mode, id: textureId, animations, localTime, renderer, frame, area, textures, result }: ClipOnOutput & {
	stored: Mask; mode: LayerMaskDescriptor["mode"]; id: string; result: ClipMasks;
}): void {
	// A canvas-locked box stays where it is on the canvas, whatever this frame's element transform.
	const mask = maskInElementSpace({
		mask: maskAt(stored, animations, localTime),
		frame: { cx: frame.centerX, cy: frame.centerY, width: frame.width, height: frame.height, rotation: frame.rotationDegrees, flipX: frame.flipX, flipY: frame.flipY },
		canvas: { width: renderer.outputWidth, height: renderer.outputHeight },
	});
	const definition = getMaskDefinition(mask.type);

	const { body, stroke } = definition.renderer;
	const { params } = mask;
	const usesOpaqueFastPath = body.kind === "drawWithFeather" && params.feather === 0 && Boolean(body.opaqueFastPath);
	// drawWithFeather renderers encode feathering analytically in their canvas output
	// (e.g. split mask uses a linear gradient instead of JFA). The descriptor feather is
	// zeroed so the GPU compositor copies the mask texture as-is and does not run a second
	// JFA feather pass on top of an already-soft texture.
	const feather = body.kind === "drawWithFeather" ? 0 : params.feather * renderer.renderScale;
	const box = { width: frame.width / renderer.renderScale, height: frame.height / renderer.renderScale };

	// The edge of a mask's texture counts as the mask's own when it is feathered: further out than the feather it does not show.
	const over = area && grown(area, Math.ceil(feather) + 1, renderer);
	const surface = over ? areaSurface(frame, box, renderer, over) : boxSurface(frame, box, renderer);
	const times = over ? timesToCover(frame, over) : 1;
	const wide = over ? reaching(mask, times, box) : null;
	const resolvedParams = (wide ?? mask).params;
	const [width, height] = wide ? [box.width * times, box.height * times] : [box.width, box.height];
	const drawBody: TextureCanvasDrawFn = (ctx) => {
		surface.enter(ctx);
		if (wide) ctx.translate((box.width - width) / 2, (box.height - height) / 2);
		const rounded = { width: Math.round(width), height: Math.round(height) };
		if (body.kind === "drawOpaque") {
			body.drawOpaque({ resolvedParams, ctx, ...rounded });
		} else if (body.kind === "drawWithFeather" && !(usesOpaqueFastPath && body.opaqueFastPath)) {
			body.drawWithFeather({ resolvedParams, ctx, ...rounded, feather: params.feather });
		} else {
			const buildPath = body.kind === "fillPath" ? body.buildPath : body.opaqueFastPath!.buildPath;
			ctx.fillStyle = "white";
			ctx.fill(buildPath({ resolvedParams, width, height }));
		}
	};
	textures.set(textureId, {
		kind: "rendered", id: textureId, isMask: true, width: surface.width, height: surface.height, draw: drawBody,
		contentHash: `mask:${mask.type}:${maskParamsKey(params)}:${surface.key}:body=${body.kind}:fastPath=${usesOpaqueFastPath}`,
	});
	result.masks.push({ textureId, transform: surface.transform, feather, inverted: params.inverted, mode });

	// An outline keeps to the clip's box, also where the shape goes on past it: the line of a split on a text
	// with a glow would cross the whole picture. A box that keyframes closed has no outline either.
	const closed = "width" in params && (params.width <= 0 || params.height <= 0);
	if (!stroke || closed || !(params.strokeWidth > 0)) return;
	const line = area ? areaSurface(frame, box, renderer, wholeOutput(renderer)) : surface;
	const drawOutline: TextureCanvasDrawFn = (ctx) => {
		line.enter(ctx);
		if (stroke.kind === "renderStroke") {
			stroke.renderStroke({ resolvedParams: params, ctx, ...box });
			return;
		}
		ctx.strokeStyle = params.strokeColor;
		ctx.lineWidth = params.strokeWidth;
		ctx.stroke(stroke.buildStrokePath({ resolvedParams: params, ...box }));
	};
	const outlineId = `${textureId}-stroke`;
	textures.set(outlineId, {
		kind: "rendered", id: outlineId, width: line.width, height: line.height, draw: drawOutline,
		contentHash: `stroke:${mask.type}:${maskParamsKey(params)}:${line.key}:stroke=${stroke.kind}`,
	});
	result.outlines.push({ type: "layer", textureId: outlineId, transform: line.transform, opacity: 1, blendMode: "normal", effectPassGroups: [], masks: [] });
}

const pathIds = new WeakMap<object, number>();
let nextPathId = 0;

/**
 * Mask params as part of a texture's content hash, built every frame. A freeform path (often thousands
 * of points) stands in by an id per path array instead of being serialized each time: editing a path
 * makes a new array, so a changed path always gets a new id (and an equal path in a new array only
 * draws its texture once more).
 */
export function maskParamsKey(params: object): string {
	const { path, ...rest } = params as { path?: unknown };
	if (!Array.isArray(path)) return JSON.stringify(params);
	let id = pathIds.get(path);
	if (id === undefined) {
		id = ++nextPathId;
		pathIds.set(path, id);
	}
	return `${JSON.stringify(rest)}|path#${id}:${path.length}`;
}
