import { hasKeyframesForPath } from "@/animation/keyframe-query";
import { getTextVisualRect } from "@/text/layout";
import { measureTextElement } from "@/text/measure-element";
import type { TextElement } from "@/timeline";

/** How close, in frame pixels, two edges count as the same. */
const SAME_EDGE_PX = 1;
/** The most half-lines an imported subtitle can be off by (the lines it gained or lost). */
const MAX_HALF_LINES = 6;

type Placed = { element: TextElement; x: number; y: number; top: number; bottom: number; halfLine: number };

/**
 * Where a subtitle's text box is on the frame, at its start: its vertical position, the top and bottom
 * of its whole lines and background (without glyph overhangs, as the import placed it), and half a line.
 */
export function subtitleEdges({ element, canvasHeight, ctx }: {
	element: TextElement;
	canvasHeight: number;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}): { y: number; top: number; bottom: number; halfLine: number } {
	const measured = measureTextElement({ element, canvasHeight, localTime: 0, ctx });
	const rect = getTextVisualRect({
		textAlign: measured.textAlign,
		block: measured.block,
		background: measured.resolvedBackground,
		fontSizeRatio: measured.fontSizeRatio,
	});
	const scale = Math.abs(Number(element.params["transform.scaleY"] ?? 1)) || 1;
	const y = Number(element.params["transform.positionY"] ?? 0);
	return { y, top: y + scale * rect.top, bottom: y + scale * (rect.top + rect.height), halfLine: (scale * measured.lineHeightPx) / 2 };
}

/** The value most of `values` share (within SAME_EDGE_PX), and how many share it. */
function commonValue(values: number[]): { value: number; count: number } {
	const sorted = [...values].sort((a, b) => a - b);
	let best = { value: Number.NaN, count: 0 };
	for (let i = 0, j = 0; j < sorted.length; j++) {
		while (sorted[j] - sorted[i] > SAME_EDGE_PX) i++;
		if (j - i + 1 > best.count) best = { value: sorted[(i + j) >> 1], count: j - i + 1 };
	}
	return best;
}

/**
 * Where the imported subtitles of a track go, once each is placed for the lines it shows now.
 *
 * Subtitles placed before their font loaded were measured for one line more or fewer than they show:
 * bottom-aligned ones sit half a line too high or run half a line past the margin (top-aligned ones the
 * same at the top). The subtitles one import placed share one edge, the bottom (or the top) of their
 * text, and one horizontal position. A subtitle whose edge is a whole number of half-lines away from the
 * shared one, at the shared horizontal position, was placed for other lines: it moves to the shared edge.
 * One at any other position was moved by hand and stays, as does one with keyframed placement.
 */
export function replacedSubtitlePlacements({
	elements,
	canvasHeight,
	ctx,
}: {
	elements: TextElement[];
	canvasHeight: number;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}): { moves: Array<{ elementId: string; positionY: number }>; kept: number } {
	const animated = (element: TextElement) =>
		["transform.positionX", "transform.positionY", "transform.scaleY", "fontSize", "lineHeight"].some((propertyPath) =>
			hasKeyframesForPath({ animations: element.animations, propertyPath }),
		);
	const placed: Placed[] = [];
	let kept = 0;
	for (const element of elements) {
		if (!element.caption) continue;
		if (animated(element)) {
			kept++;
			continue;
		}
		placed.push({ element, x: Number(element.params["transform.positionX"] ?? 0), ...subtitleEdges({ element, canvasHeight, ctx }) });
	}
	if (!placed.length) return { moves: [], kept };

	// Bottom-aligned subtitles end in the lower half of the frame, top-aligned ones start in the upper half.
	const bottoms = commonValue(placed.flatMap(({ bottom }) => (bottom > 0 ? [bottom] : [])));
	const tops = commonValue(placed.flatMap(({ top }) => (top < 0 ? [top] : [])));
	const edge: "bottom" | "top" = tops.count > bottoms.count ? "top" : "bottom";
	const shared = edge === "bottom" ? bottoms : tops;
	const x = commonValue(placed.map((item) => item.x)).value;

	const moves: Array<{ elementId: string; positionY: number }> = [];
	for (const item of placed) {
		const off = item[edge] - shared.value;
		if (Math.abs(off) <= SAME_EDGE_PX) continue;
		const halfLines = Math.round(off / item.halfLine);
		const placedForOtherLines =
			shared.count > 0 &&
			Math.abs(item.x - x) <= SAME_EDGE_PX &&
			halfLines !== 0 &&
			Math.abs(halfLines) <= MAX_HALF_LINES &&
			Math.abs(off - halfLines * item.halfLine) <= SAME_EDGE_PX;
		if (placedForOtherLines) moves.push({ elementId: item.element.id, positionY: item.y - off });
		else kept++;
	}
	return { moves, kept };
}
