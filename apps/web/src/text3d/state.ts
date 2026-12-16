// What text in 3D shows at a moment: the settings of a 3D model, and its letters where the flat text has them.
import type { ElementAnimations } from "@/animation/types";
import { modelParamsAt } from "@/model3d/params-at-time";
import { model3dState, type Letters3d, type Model3dState } from "@/model3d/state";
import { formatLinearRgba, parseColorToLinearRgba, type ParamValues } from "@/params";
import { text3dParams } from "@/params/registry";
import { unitsPerPixel } from "@/space3d/units";
import { textLetters } from "@/text/draw-styled";
import type { TextCanvasContext } from "@/text/layout";
import type { MeasuredTextElement } from "@/text/measure-element";
import { letterShape } from "./shapes";

const share = (value: unknown, most = Infinity) => (typeof value === "number" && Number.isFinite(value) ? Math.min(most, Math.max(0, value)) / 100 : 0);
/** A color as hex, without its opacity: letters are solid. */
function solid(value: unknown, fallback: string): string {
	if (typeof value !== "string") return fallback;
	if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) return value.slice(0, 7);
	const color = parseColorToLinearRgba({ color: value });
	return color ? formatLinearRgba({ color: { ...color, a: 1 } }) : fallback;
}

export function text3dState({ params, animations, localTime, layout, color, canvasHeight, ctx }: {
	params: ParamValues; animations?: ElementAnimations; localTime: number;
	/** The text as laid out at this moment, and its color. */
	layout: MeasuredTextElement; color: string;
	canvasHeight: number;
	/** A canvas to measure with; left as it was. */
	ctx: TextCanvasContext;
}): Model3dState & { letters: Letters3d } {
	const now = modelParamsAt({ params, animations, localTime, definitions: text3dParams });
	const size = layout.scaledFontSize;
	const { letters, words } = textLetters(ctx, layout);
	ctx.save();
	const shapeOf = (text: string) => letterShape(ctx, {
		font: layout.fontString, text, kerning: layout.kerning,
		// Only a piece of several letters has a gap between them.
		spacing: text.length > 2 ? layout.letterSpacing / size : 0,
	});
	const placed = letters.map(({ text, x, y, width, word, real, entry }) => {
		const shape = shapeOf(text);
		let [start, narrow] = [x, 1];
		if (real !== undefined) {
			// The shape's font is still set: a random letter is as wide as that, in the place of the real one.
			const own = (ctx.measureText(text).width / measuredSize(ctx.font)) * size;
			narrow = own > width && own > 0 ? width / own : 1;
			start = x + (width - own * narrow) / 2;
		}
		return { shape, x: start, y, middle: x + width / 2, word, ...(narrow !== 1 && { narrow }), grow: entry.grow, drop: entry.drop * size };
	});
	ctx.restore();
	return {
		...model3dState({ ...now, modelPlacement: "file" }),
		letters: {
			letters: placed,
			words: words.map(({ left, right, y, entry }) => ({ x: (left + right) / 2, y, grow: entry.grow, drop: entry.drop * size })),
			size,
			depth: share(now["text3d.depth"]) * size,
			edge: share(now["text3d.edge"], 50),
			round: now["text3d.edgeShape"] !== "straight",
			front: solid(color, "#ffffff"),
			side: solid(now["text3d.sideColor"], "#8f96a8"),
			shine: share(now["text3d.shine"], 100),
			metal: share(now["text3d.metal"], 100),
			unit: unitsPerPixel(canvasHeight),
		},
	};
}

const measuredSize = (font: string): number => Number(/([\d.]+)px/.exec(font)?.[1]) || 1;
