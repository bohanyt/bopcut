import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ParamDefinition, ParamValues } from "@/params";
import type { TextElement } from "@/timeline";

export const textStyleParams: ParamDefinition[] = [
	...["inner", "outer"].flatMap((layer): ParamDefinition[] => [
		{
			key: `stroke.${layer}.color`,
			labelKey: layer === "inner" ? "text.innerStrokeColor" : "text.outerStrokeColor",
			type: "color",
			default: "#000000",
		},
		{
			key: `stroke.${layer}.width`,
			labelKey: layer === "inner" ? "text.innerStrokeWidth" : "text.outerStrokeWidth",
			type: "number",
			default: 0,
			min: 0,
			max: 2,
			step: 0.01,
			slider: { max: 0.5, curve: "quadratic" },
		},
		{
			key: `stroke.${layer}.widthPx`,
			labelKey: layer === "inner" ? "text.innerStrokePixels" : "text.outerStrokePixels",
			type: "number",
			default: 0,
			min: 0,
			max: 1000,
			step: 0.1,
			slider: { max: 50, curve: "quadratic" },
		},
	]),
	{
		key: "shadow.color",
		labelKey: "text.shadowColor",
		type: "color",
		default: "#000000",
	},
	{
		key: "shadow.offsetX",
		labelKey: "text.shadowX",
		type: "number",
		default: 0,
		min: -10000,
		max: 10000,
		step: 1,
		slider: { min: -100, max: 100, detent: 0 },
	},
	{
		key: "shadow.offsetY",
		labelKey: "text.shadowY",
		type: "number",
		default: 0,
		min: -10000,
		max: 10000,
		step: 1,
		slider: { min: -100, max: 100, detent: 0 },
	},
	{
		key: "shadow.blur",
		labelKey: "text.shadowBlur",
		type: "number",
		default: 0,
		min: 0,
		max: 1000,
		step: 1,
		slider: { max: 50, curve: "quadratic" },
	},
	{
		key: "shadow.opacity",
		labelKey: "text.shadowOpacity",
		type: "number",
		default: 0,
		min: 0,
		max: 1,
		step: 0.01,
		unit: "percent",
		slider: {},
	},
	{
		key: "caption.maxWidth",
		labelKey: "text.lineWidth",
		type: "number",
		default: 0,
		min: 0,
		max: 100000,
		step: 1,
		// Up to a wide frame's width; typing goes further, for a bigger frame.
		slider: { max: 2000 },
	},
	{
		key: "caption.noOrphan",
		labelKey: "text.noOrphan",
		type: "boolean",
		default: true,
		keyframable: false,
	},
	{
		key: "caption.wordSpacing",
		labelKey: "text.wordSpacing",
		type: "number",
		default: 0,
		min: 0,
		max: 5,
		step: 0.01,
		slider: { max: 2 },
	},
	{
		key: "caption.highlightColor",
		labelKey: "text.emphasisColor",
		type: "color",
		default: "#ffff00",
	},
	{
		key: "caption.highlightScale",
		labelKey: "text.emphasisScale",
		type: "number",
		default: 1,
		min: 1,
		max: 3,
		step: 0.01,
		slider: { max: 2, detent: 1 },
	},
	{
		key: "caption.activeColor",
		labelKey: "text.activeColor",
		type: "color",
		default: "#ffff00",
		dependencies: [{ param: "caption.activeEnabled", equals: true }],
	},
	{
		key: "caption.activeEnabled",
		labelKey: "text.highlightActive",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "caption.activeScale",
		labelKey: "text.activeScale",
		type: "number",
		default: 1,
		min: 1,
		max: 3,
		step: 0.01,
		slider: { max: 2, detent: 1 },
		dependencies: [{ param: "caption.activeEnabled", equals: true }],
	},
	{
		key: "caption.reveal",
		labelKey: "text.reveal",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "caption.revealFade",
		labelKey: "text.revealFade",
		type: "number",
		default: 0.12,
		min: 0,
		max: 2,
		step: 0.01,
		slider: { max: 0.5 },
		dependencies: [{ param: "caption.reveal", equals: true }],
	},
	{
		key: "caption.revealPop",
		labelKey: "text.revealPop",
		type: "number",
		default: 1,
		min: 0.2,
		max: 3,
		step: 0.01,
		slider: { min: 0.5, max: 2, detent: 1 },
		dependencies: [{ param: "caption.reveal", equals: true }],
	},
];

export interface ResolvedTextStyle {
	strokes: { color: string; width: number }[];
	shadow: {
		color: string;
		offsetX: number;
		offsetY: number;
		blur: number;
		opacity: number;
	};
	highlightColor: string;
	activeColor: string;
	activeEnabled: boolean;
	activeScale: number;
	/** Words stay hidden until spoken, then fade (and optionally pop) in over `revealFade` seconds and stay. */
	reveal: boolean;
	revealFade: number;
	revealPop: number;
}

export function textNumber(
	element: TextElement,
	key: string,
	fallback: number,
	localTime: number,
): number {
	const value = resolveAnimationPathValueAtTime({
		animations: element.animations,
		propertyPath: key,
		localTime,
		fallbackValue:
			typeof element.params[key] === "number" ? element.params[key] : fallback,
	});
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** How many times the text's size a caption's emphasized words are. */
export const emphasisScale = (element: TextElement, localTime: number): number =>
	Math.min(3, Math.max(1, textNumber(element, "caption.highlightScale", 1, localTime)));

export function strokeWidthInPixels(
	em: number,
	px: number,
	fontSizePx: number,
	animatedPx = false,
): number {
	return Math.max(0, px > 0 || animatedPx ? px : em * fontSizePx);
}

export function resolveTextStyle(
	element: TextElement,
	fontSizePx: number,
	localTime: number,
): ResolvedTextStyle {
	const number = (key: string, fallback = 0) =>
		textNumber(element, key, fallback, localTime);
	const color = (key: string, fallback: string): string =>
		resolveAnimationPathValueAtTime({
			animations: element.animations,
			propertyPath: key,
			localTime,
			fallbackValue:
				typeof element.params[key] === "string"
					? element.params[key]
					: fallback,
		});
	return {
		strokes: ["outer", "inner"].map((layer) => ({
			color: color(`stroke.${layer}.color`, "#000000"),
			width: strokeWidthInPixels(
				number(`stroke.${layer}.width`),
				number(`stroke.${layer}.widthPx`),
				fontSizePx,
				!!element.animations?.[`stroke.${layer}.widthPx`],
			),
		})),
		shadow: {
			color: color("shadow.color", "#000000"),
			offsetX: number("shadow.offsetX"),
			offsetY: number("shadow.offsetY"),
			blur: Math.max(0, number("shadow.blur")),
			opacity: Math.min(1, Math.max(0, number("shadow.opacity"))),
		},
		highlightColor: color("caption.highlightColor", "#ffff00"),
		activeColor: color("caption.activeColor", "#ffff00"),
		activeEnabled: element.params["caption.activeEnabled"] === true,
		activeScale: Math.min(3, Math.max(1, number("caption.activeScale", 1))),
		reveal: element.params["caption.reveal"] === true,
		revealFade: Math.max(0, number("caption.revealFade", 0.12)),
		revealPop: Math.min(3, Math.max(0.2, number("caption.revealPop", 1))),
	};
}

/**
 * How far each word has appeared at `time` (0 hidden, 1 fully shown) when words reveal as they are spoken.
 * A word starts appearing at its start and is complete `fade` seconds later; without reveal, all are 1.
 * Words that end by `from` (the clip's trimStart) were trimmed off and stay hidden.
 */
export function wordRevealProgress(
	words: readonly { start: number; end: number }[],
	time: number,
	style: Pick<ResolvedTextStyle, "reveal" | "revealFade">,
	from = 0,
): number[] {
	if (!style.reveal) return words.map(() => 1);
	return words.map((word) => {
		if (time < word.start || word.end <= from) return 0;
		if (style.revealFade <= 0) return 1;
		return Math.min(1, (time - word.start) / style.revealFade);
	});
}

/** Words a trim cut off: outside the clip's window [from, to) of untrimmed seconds, they never play. */
export function wordsCutByTrim(
	words: readonly { start: number; end: number }[],
	from: number,
	to: number,
): boolean[] {
	return words.map((word) => word.end <= from || word.start >= to);
}

export const TEXT_STYLE_KEYS = [
	"fontFamily",
	"fontSize",
	"color",
	"textAlign",
	"fontWeight",
	"fontStyle",
	"textDecoration",
	"textCase",
	"letterSpacing",
	"lineHeight",
	"background.enabled",
	"background.color",
	"background.shape",
	"background.cornerRadius",
	"background.paddingX",
	"background.paddingY",
	"background.offsetX",
	"background.offsetY",
	"background.borderColor",
	"background.borderWidth",
	...textStyleParams.map((param) => param.key),
];

/** Only typography and caption appearance belong to presets, never text, timing, or placement. */
export function pickTextStyle(params: ParamValues): ParamValues {
	return Object.fromEntries(
		Object.entries(params).filter(([key]) => TEXT_STYLE_KEYS.includes(key)),
	);
}
