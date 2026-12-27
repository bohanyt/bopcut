import { BaseNode } from "./base-node";
import type { Follow } from "@/attach/follow";
import type { TextElement } from "@/timeline";
import type { EffectPass } from "@/effects/types";
import type { DrawnEffect, ResolvedPlace3d, SpaceMoment } from "./visual-node";
import type { ClipMoment } from "../motion-moments";
import type { Place3d } from "@/space3d/place";
import type { Model3dState } from "@/model3d/state";
import type { BlendMode, Transform } from "@/rendering";
import { drawStyledText } from "@/text/draw-styled";
import type { MeasuredTextElement } from "@/text/measure-element";

export type TextNodeParams = Omit<TextElement, "effects"> & {
	effects?: DrawnEffect[];
	transform: Transform;
	opacity: number;
	blendMode?: BlendMode;
	canvasCenter: { x: number; y: number };
	canvasHeight: number;
	textBaseline?: CanvasTextBaseline;
	/** As for a visual node: set in a 3D scene only. */
	place3d?: Place3d;
	follow?: Follow;
	shutterAngle?: number;
};

export interface ResolvedTextNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	textColor: string;
	backgroundColor: string;
	effectPasses: EffectPass[][];
	measuredText: MeasuredTextElement;
	moments?: ClipMoment[];
	place3d?: ResolvedPlace3d;
	atShare?: (share: number) => SpaceMoment | null;
	/** The letters and the look of text in 3D (text3d/); unset for flat text. */
	solid?: Model3dState;
}

export class TextNode extends BaseNode<TextNodeParams, ResolvedTextNodeState> {
	/** The picture of text in 3D drawn last, and what it was drawn from: the same again is not drawn again. */
	drawn: { key: string; canvas: OffscreenCanvas; version: number } | null = null;
}

export function renderTextToContext({
	node,
	ctx,
}: {
	node: TextNode;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}): void {
	const resolved = node.resolved;
	if (!resolved) {
		return;
	}

	const x = resolved.transform.position.x + node.params.canvasCenter.x;
	const y = resolved.transform.position.y + node.params.canvasCenter.y;
	const baseline = node.params.textBaseline ?? "middle";

	ctx.save();
	ctx.translate(x, y);
	// Its own way round, as a picture: scaled first, then turned (the canvas takes the last one first).
	if (resolved.transform.rotate) {
		ctx.rotate((resolved.transform.rotate * Math.PI) / 180);
	}
	ctx.scale(resolved.transform.scaleX, resolved.transform.scaleY);

	drawStyledText({
		ctx,
		layout: resolved.measuredText,
		textColor: resolved.textColor,
		backgroundColor: resolved.backgroundColor,
		textBaseline: baseline,
	});

	ctx.restore();
}
