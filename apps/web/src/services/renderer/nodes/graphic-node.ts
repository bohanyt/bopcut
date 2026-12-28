import { createCanvasSurface } from "../canvas-utils";
import {
	DEFAULT_GRAPHIC_SOURCE_SIZE,
	getGraphicDefinition,
	registerDefaultGraphics,
} from "@/graphics";
import type { ParamValues } from "@/params";
import type { ScenePicture } from "@/space3d/scene-picture";
import {
	VisualNode,
	type ResolvedVisualNodeState,
	type VisualNodeParams,
} from "./visual-node";

export interface GraphicNodeParams extends VisualNodeParams {
	definitionId: string;
	params: ParamValues;
	/** The picture its settings name (the 360° photo of a 3D scene's light, the mask of a wet ground), read before the frame that needs it. */
	picture?: ScenePicture;
}

export interface ResolvedGraphicNodeState extends ResolvedVisualNodeState {
	resolvedParams: ParamValues;
	/** The clip's length in ticks (an animated graphic is drawn from `localTime` within it). */
	duration: number;
}

export class GraphicNode extends VisualNode<
	GraphicNodeParams,
	ResolvedGraphicNodeState
> {
	private cachedKey: string | null = null;
	private cachedSource: OffscreenCanvas | null = null;
	private cachedSvg: unknown = undefined;
	/** Counts the drawings: an animated graphic draws each moment into the same surface. */
	sourceVersion = 0;

	constructor(params: GraphicNodeParams) {
		super(params);
		registerDefaultGraphics();
	}

	getSource({
		resolvedParams,
		width = DEFAULT_GRAPHIC_SOURCE_SIZE,
		height = DEFAULT_GRAPHIC_SOURCE_SIZE,
		logicalWidth = width,
		logicalHeight = height,
		time,
	}: {
		resolvedParams: ParamValues;
		width?: number;
		height?: number;
		logicalWidth?: number;
		logicalHeight?: number;
		/** Seconds from the clip's start and its length: used by an animated graphic only. */
		time?: { seconds: number; duration: number };
	}): OffscreenCanvas {
		const definition = getGraphicDefinition({
			definitionId: this.params.definitionId,
		});
		// An icon's SVG text can be kilobytes: it is compared as it is, not copied into the key on every frame.
		const { svg, ...keyedParams } = resolvedParams;
		const playing = definition.animated && time ? time : undefined;
		const cacheKey = JSON.stringify({
			definitionId: this.params.definitionId,
			params: keyedParams,
			width,
			height,
			logicalWidth,
			logicalHeight,
			...(playing && { time: playing }),
		});
		if (this.cachedSource && this.cachedKey === cacheKey && this.cachedSvg === svg) {
			return this.cachedSource;
		}

		// An animated graphic changes on every frame: it is drawn again into the surface it has.
		const kept = playing && this.cachedSource?.width === width && this.cachedSource.height === height ? this.cachedSource : null;
		const keptContext = kept?.getContext("2d") ?? null;
		const { canvas, context } = kept && keptContext ? { canvas: kept, context: keptContext } : createCanvasSurface({ width, height });
		if (kept) {
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, width, height);
		}
		context.scale(width / logicalWidth, height / logicalHeight);
		definition.render({
			ctx: context,
			params: resolvedParams,
			width: logicalWidth,
			height: logicalHeight,
			...(playing && { time: playing }),
		});

		this.cachedKey = cacheKey;
		this.cachedSvg = svg;
		this.cachedSource = canvas;
		this.sourceVersion++;
		return canvas;
	}
}
