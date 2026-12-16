// Plain text kept inside a width: it wraps between words, and what still does not fit gets smaller. Worked
// out while drawing, as only then the letters can be measured; the typed text and the font size stay as they are.
import type { ParamDefinition, ParamValues } from "@/params";
import { captionTokens, wrapCaptionWords } from "./caption";
import { setCanvasLetterSpacing, type TextCanvasContext } from "./layout";
import { resolveTextLayout, type TextLayoutParams } from "./primitives";

/** The smallest a text gets, as a share of its font size. */
const SMALLEST = 0.5;
const STEP = 0.02;

/** `width`: the most it may take in canvas pixels, its box's padding included. `lines`: the most lines (0: any number). */
export type TextFit = { width: number; lines: number; grow: "both" | "up" | "down" };

export const textFitParams: ParamDefinition[] = [
	{
		key: "fit.width",
		labelKey: "params.fitWidth",
		type: "number",
		default: 0,
		min: 0,
		max: 100_000,
		step: 1,
		keyframable: false,
		// As with a caption's line width: typing goes further, for a bigger frame.
		slider: { max: 2000 },
	},
	{
		key: "fit.lines",
		labelKey: "params.fitLines",
		type: "number",
		default: 0,
		min: 0,
		max: 8,
		step: 1,
		keyframable: false,
		slider: {},
		dependencies: [{ param: "fit.width", notEquals: 0 }],
	},
	{
		key: "fit.grow",
		labelKey: "params.fitGrow",
		type: "select",
		default: "both",
		keyframable: false,
		options: [
			{ value: "both", labelKey: "params.fitGrowBoth" },
			{ value: "up", labelKey: "params.fitGrowUp" },
			{ value: "down", labelKey: "params.fitGrowDown" },
		],
		dependencies: [{ param: "fit.width", notEquals: 0 }],
	},
];
export const TEXT_FIT_KEYS = textFitParams.map(({ key }) => key);

/** What a text is kept inside; undefined for one that is as wide as it is typed. */
export function readTextFit(params: ParamValues): TextFit | undefined {
	const width = Number(params["fit.width"] ?? 0);
	if (!(width > 0)) return undefined;
	const grow = params["fit.grow"];
	return { width, lines: Math.max(0, Math.round(Number(params["fit.lines"]) || 0)), grow: grow === "up" || grow === "down" ? grow : "both" };
}

export type FittedText = { lines: string[]; /** Its size, as a share of the font size. */ share: number };

/** The text in lines that stay inside `fit`, as large as it can be. `paddingX`: its box's, in canvas pixels at full size. */
export function fitText({ text, fit, paddingX, canvasHeight, ctx }: {
	text: TextLayoutParams; fit: TextFit; paddingX: number; canvasHeight: number; ctx: TextCanvasContext;
}): FittedText {
	const layout = resolveTextLayout({ text, canvasHeight });
	ctx.save();
	ctx.font = layout.fontString;
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing, kerning: layout.kerning });
	const widths = new Map<string, number>();
	const measure = (piece: string): number => {
		const known = widths.get(piece) ?? ctx.measureText(piece).width;
		widths.set(piece, known);
		return known;
	};
	const typed = text.content.split(/\r?\n/u);
	/** Its lines when a line has `room` at full size. One that fits stays as it was typed, its spaces too. */
	const linesIn = (room: number): string[] => typed.flatMap((line) => {
		if (measure(line) <= room) return [line];
		const words = captionTokens(line);
		return wrapCaptionWords(line, Math.max(1, room), true, measure).map((row) => row.map((index) => words[index]).join(" "));
	});
	// Lines the person made stay: they are not what makes it too long.
	const most = fit.lines > 0 ? Math.max(fit.lines, typed.length) : Number.POSITIVE_INFINITY;
	/** How much a line has at full size when the text, its padding too, is drawn at `share`. */
	const roomAt = (share: number) => fit.width / share - 2 * paddingX;
	try {
		for (let step = 0; 1 - step * STEP > SMALLEST - STEP / 2; step++) {
			const share = 1 - step * STEP;
			const lines = linesIn(roomAt(share));
			if (lines.length <= most && lines.every((line) => measure(line) <= roomAt(share))) return { lines, share };
		}
		// Too long even then: nothing is cut off, so its lines get as wide as they must.
		let room = roomAt(SMALLEST);
		let lines = linesIn(room);
		const widest = Math.max(...typed.map(measure));
		while (lines.length > most && room < widest) {
			room = Math.max(1, room * 1.05);
			lines = linesIn(room);
		}
		return { lines, share: SMALLEST };
	} finally {
		ctx.restore();
	}
}

const fitted = new WeakMap<ParamValues, { key: string; result: FittedText }>();

/** The same, worked out again only when something about it changed: a playing text asks on every picture. */
export function fittedText({ params, ...given }: Parameters<typeof fitText>[0] & { params: ParamValues }): FittedText {
	const { text, fit, paddingX, canvasHeight, ctx } = given;
	ctx.save();
	ctx.font = resolveTextLayout({ text, canvasHeight }).fontString;
	// Its width too: that changes when its font has loaded.
	const key = [ctx.font, ctx.measureText(text.content).width, text.content, text.letterSpacing, text.kerning, fit.width, fit.lines, paddingX].join("|");
	ctx.restore();
	const known = fitted.get(params);
	if (known?.key === key) return known.result;
	const result = fitText(given);
	fitted.set(params, { key, result });
	return result;
}
