import { presetLayerAt, readPresetSettings, type LetterReveal, type PresetLayer } from "@/animation/presets";
import {
	CORNER_RADIUS_MIN,
	TEXT_BACKGROUND_SHAPES,
	type TextBackgroundShape,
} from "@/text/background";
import { DEFAULTS } from "@/timeline/defaults";
import type { TextElement } from "@/timeline";
import type { TextBackground } from "@/text/background";
import { resolveNumberAtTime } from "@/animation/values";
import { emphasisScale, resolveTextStyle, textNumber, wordRevealProgress, wordsCutByTrim, type ResolvedTextStyle } from "./style";
import { activeWordIndex } from "./caption";
import { TICKS_PER_SECOND } from "@/wasm";
import { getTextVisualRect, setCanvasLetterSpacing, type TextCanvasContext } from "./layout";
import { fittedText, readTextFit, type TextFit } from "./fit";
import {
	measureTextLayout,
	resolveTextLayout,
	type MeasuredTextLayout,
	type TextAlign,
	type TextDecoration,
	type TextFontStyle,
	type TextFontWeight,
	type TextLayoutParams,
} from "./primitives";

export interface ResolvedTextBackground extends TextBackground {
	paddingX: number;
	paddingY: number;
	offsetX: number;
	offsetY: number;
	cornerRadius: number;
}

export interface MeasuredTextElement extends MeasuredTextLayout {
	resolvedBackground: ResolvedTextBackground;
	visualRect: { left: number; top: number; width: number; height: number };
	style: ResolvedTextStyle;
	activeWord: number;
	emphasisWords: number[];
	/** Per caption word, how far it has appeared (1 = shown); all 1 unless the style reveals words. */
	wordReveal: number[];
	/** Per caption word, whether a trim cut it off, so it never appears in this clip (words reveal only). */
	wordCut?: boolean[];
	/** Share of the characters shown, in reading order (1 = all; the typewriter animation). */
	typed: number;
	/** A cursor after the last letter typed (the `typewriterCaret` param), while the text is typed. */
	caret?: true;
	/** The letters, words, scramble or write-on preset while it runs. */
	letters?: LetterReveal;
}

let textMeasurementContext:
	| CanvasRenderingContext2D
	| OffscreenCanvasRenderingContext2D
	| null = null;

export function getTextMeasurementContext():
	| CanvasRenderingContext2D
	| OffscreenCanvasRenderingContext2D {
	if (textMeasurementContext) {
		return textMeasurementContext;
	}

	if (typeof OffscreenCanvas !== "undefined") {
		const canvas = new OffscreenCanvas(1, 1);
		const context = canvas.getContext("2d");
		if (context) {
			textMeasurementContext = context;
			return context;
		}
	}

	if (typeof document !== "undefined") {
		const canvas = document.createElement("canvas");
		const context = canvas.getContext("2d");
		if (context) {
			textMeasurementContext = context;
			return context;
		}
	}

	throw new Error("Failed to create text measurement context");
}

/** Forgets the measuring context, so the next measure makes one from the canvas there is now (tests swap it). */
export function resetTextMeasurementContext(): void {
	textMeasurementContext = null;
}

export function measureTextElement({
	element,
	canvasHeight,
	localTime,
	ctx,
	presetTyped,
	presetLetters,
}: {
	element: TextElement;
	canvasHeight: number;
	localTime: number;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	/** The typewriter preset's share at this moment, when the caller has it (else read from the element). */
	presetTyped?: number;
	/** The letters, words, scramble or write-on preset at this moment (null: none), when the caller has it. */
	presetLetters?: LetterReveal | null;
}): MeasuredTextElement {
	const text = buildTextLayoutParamsFromElement({ element });
	text.fontSize = Math.max(
		1,
		textNumber(element, "fontSize", text.fontSize, localTime),
	);
	text.letterSpacing = textNumber(
		element,
		"letterSpacing",
		text.letterSpacing ?? 0,
		localTime,
	);
	text.lineHeight = Math.max(
		0.1,
		textNumber(element, "lineHeight", text.lineHeight ?? 1, localTime),
	);
	const emphasisWords = element.caption?.words.flatMap((word, index) => (word.highlight ? [index] : [])) ?? [];
	if (element.caption)
		text.caption = {
			maxWidth: textNumber(element, "caption.maxWidth", 0, localTime),
			noOrphan: element.params["caption.noOrphan"] !== false,
			wordSpacing: textNumber(element, "caption.wordSpacing", 0, localTime),
			emphasis: { words: emphasisWords, scale: emphasisScale(element, localTime) },
		};
	const bg = buildTextBackgroundFromElement({ element });
	const resolvedBackground: ResolvedTextBackground = {
		...bg,
		paddingX: resolveNumberAtTime({
			baseValue: bg.paddingX ?? DEFAULTS.text.background.paddingX,
			animations: element.animations,
			propertyPath: "background.paddingX",
			localTime,
		}),
		paddingY: resolveNumberAtTime({
			baseValue: bg.paddingY ?? DEFAULTS.text.background.paddingY,
			animations: element.animations,
			propertyPath: "background.paddingY",
			localTime,
		}),
		offsetX: resolveNumberAtTime({
			baseValue: bg.offsetX ?? DEFAULTS.text.background.offsetX,
			animations: element.animations,
			propertyPath: "background.offsetX",
			localTime,
		}),
		offsetY: resolveNumberAtTime({
			baseValue: bg.offsetY ?? DEFAULTS.text.background.offsetY,
			animations: element.animations,
			propertyPath: "background.offsetY",
			localTime,
		}),
		cornerRadius: resolveNumberAtTime({
			baseValue: bg.cornerRadius ?? CORNER_RADIUS_MIN,
			animations: element.animations,
			propertyPath: "background.cornerRadius",
			localTime,
		}),
		borderWidth: resolveNumberAtTime({
			baseValue: bg.borderWidth ?? 0,
			animations: element.animations,
			propertyPath: "background.borderWidth",
			localTime,
		}),
	};

	const fit = element.caption ? undefined : readTextFit(element.params);
	const measuredLayout = fit
		? measureFittedText({ element, text, fit, background: resolvedBackground, canvasHeight, ctx })
		: measureTextLayout({ text, canvasHeight, ctx });

	const baseRect = getTextVisualRect({
		textAlign: text.textAlign,
		block: measuredLayout.block,
		background: resolvedBackground,
		fontSizeRatio: measuredLayout.fontSizeRatio,
	});
	const style = resolveTextStyle(
		element,
		measuredLayout.scaledFontSize,
		localTime,
	);
	const radius = Math.max(0, ...style.strokes.map((stroke) => stroke.width));
	// Include actual glyph overhangs and every potential active-word bump without moving the box during playback.
	let left = baseRect.left;
	let top = baseRect.top;
	let right = left + baseRect.width;
	let bottom = top + baseRect.height;
	const wordBoxes =
		resolvedBackground.enabled && resolvedBackground.shape === "word";
	if (element.caption || radius > 0 || style.shadow.opacity > 0) {
		ctx.save();
		ctx.font = measuredLayout.fontString;
		ctx.textBaseline = "middle";
		ctx.textAlign = "left";
		setCanvasLetterSpacing({
			ctx,
			letterSpacingPx: measuredLayout.letterSpacing,
			kerning: measuredLayout.kerning,
		});
		const runs: { text: string; x: number; y: number; width: number; scale?: number; metrics?: TextMetrics }[] =
			measuredLayout.wordRuns ??
			measuredLayout.lines.map((text, index) => ({
				text,
				x:
					measuredLayout.textAlign === "left"
						? 0
						: -measuredLayout.lineMetrics[index].width /
							(measuredLayout.textAlign === "center" ? 2 : 1),
				y:
					index * measuredLayout.lineHeightPx -
					measuredLayout.block.visualCenterOffset,
				width: measuredLayout.lineMetrics[index].width,
			}));
		for (const run of runs) {
			// A caption word was measured by the layout, with the same font settings.
			const metric = run.metrics ?? ctx.measureText(run.text);
			// The largest a word can draw: its own size (an emphasized word's), times the active word's, times
			// the pop of an appearing word.
			const bump =
				(run.scale ?? 1) *
				(element.caption && style.activeEnabled ? Math.max(1, style.activeScale) : 1) *
				(element.caption && style.reveal ? Math.max(1, style.revealPop) : 1);
			const center = run.x + run.width / 2;
			left = Math.min(
				left,
				center +
					(-metric.actualBoundingBoxLeft - run.width / 2 - radius) * bump -
					2,
			);
			right = Math.max(
				right,
				center +
					(metric.actualBoundingBoxRight - run.width / 2 + radius) * bump +
					2,
			);
			top = Math.min(
				top,
				run.y - (metric.actualBoundingBoxAscent + radius) * bump - 2,
			);
			bottom = Math.max(
				bottom,
				run.y + (metric.actualBoundingBoxDescent + radius) * bump + 2,
			);
			if (wordBoxes && bump > 1) {
				// A word's own box grows with the word.
				const padX = resolvedBackground.paddingX * measuredLayout.fontSizeRatio;
				const padY = resolvedBackground.paddingY * measuredLayout.fontSizeRatio;
				const halfHeight = measuredLayout.lineHeightPx / 2 + padY;
				left = Math.min(left, center - (run.width / 2 + padX) * bump + resolvedBackground.offsetX);
				right = Math.max(right, center + (run.width / 2 + padX) * bump + resolvedBackground.offsetX);
				top = Math.min(top, run.y - halfHeight * bump + resolvedBackground.offsetY);
				bottom = Math.max(bottom, run.y + halfHeight * bump + resolvedBackground.offsetY);
			}
		}
		ctx.restore();
	}
	const shadow = style.shadow;
	const blur = shadow.opacity > 0 ? shadow.blur * 3 : 0;
	const leftPad =
		blur + (shadow.opacity > 0 ? Math.max(0, -shadow.offsetX) : 0);
	const topPad = blur + (shadow.opacity > 0 ? Math.max(0, -shadow.offsetY) : 0);
	const visualRect = {
		left: left - leftPad,
		top: top - topPad,
		width:
			right -
			left +
			leftPad +
			blur +
			(shadow.opacity > 0 ? Math.max(0, shadow.offsetX) : 0),
		height:
			bottom -
			top +
			topPad +
			blur +
			(shadow.opacity > 0 ? Math.max(0, shadow.offsetY) : 0),
	};

	// The presets at this moment, worked out once when the caller did not give them.
	let layer: PresetLayer | undefined;
	const presetLayer = () => (layer ??= presetLayerAt(readPresetSettings(element.params), localTime, element.duration, canvasHeight));
	const letters = presetLetters === undefined ? presetLayer().letters : presetLetters;
	// The typewriter param (keyframable) and the typewriter animation preset, whichever shows less.
	const typed = Math.min(1, Math.max(0, textNumber(element, "typewriter", 1, localTime)), presetTyped ?? presetLayer().typed);

	return {
		...measuredLayout,
		resolvedBackground,
		visualRect,
		style,
		activeWord: element.caption
			? activeWordIndex(
					element.caption.words,
					(localTime + element.trimStart) / TICKS_PER_SECOND,
				)
			: -1,
		emphasisWords,
		wordReveal: element.caption
			? wordRevealProgress(
					element.caption.words,
					(localTime + element.trimStart) / TICKS_PER_SECOND,
					style,
					element.trimStart / TICKS_PER_SECOND,
				)
			: [],
		...(element.caption && style.reveal && {
			wordCut: wordsCutByTrim(
				element.caption.words,
				element.trimStart / TICKS_PER_SECOND,
				(element.trimStart + element.duration) / TICKS_PER_SECOND,
			),
		}),
		typed,
		...(typed < 1 && element.params.typewriterCaret === true && { caret: true as const }),
		...(letters && letters.progress < 1 && { letters }),
	};
}

/** The layout of a text that is kept inside a width (`fit`): in its lines, at its size, and grown to its side. */
function measureFittedText({ element, text, fit, background, canvasHeight, ctx }: {
	element: TextElement; text: TextLayoutParams; fit: TextFit; background: ResolvedTextBackground; canvasHeight: number; ctx: TextCanvasContext;
}): MeasuredTextLayout {
	const full = resolveTextLayout({ text, canvasHeight });
	const padding = (side: number) => (background.enabled ? side * full.fontSizeRatio : 0);
	const { lines, share } = fittedText({ params: element.params, text, fit, paddingX: padding(background.paddingX), canvasHeight, ctx });
	const layout = measureTextLayout({
		text: { ...text, content: lines.join("\n"), fontSize: text.fontSize * share, letterSpacing: (text.letterSpacing ?? 0) * share },
		canvasHeight, ctx,
	});
	if (fit.grow === "both") return layout;
	// The other edge stays where one line at full size has it.
	const paddingY = padding(background.paddingY);
	const taller = layout.block.height / 2 + paddingY * share - (full.lineHeightPx / 2 + paddingY);
	const offsetY = fit.grow === "up" ? -taller : taller;
	return { ...layout, block: { ...layout.block, offsetY, visualCenterOffset: layout.block.visualCenterOffset - offsetY } };
}

/** The text as shown: the typed text in the case the element asks for (`textCase`). */
export function shownTextContent({ content, textCase }: { content: string; textCase: unknown }): string {
	// Not the locale forms: the machine's language must not change a project's look (a Turkish machine dots the I).
	if (textCase === "upper") return content.toUpperCase();
	if (textCase === "lower") return content.toLowerCase();
	return content;
}

export function buildTextLayoutParamsFromElement({
	element,
	asTyped = false,
}: {
	element: TextElement;
	/** The text as typed, not in its shown case: for the field that edits it. */
	asTyped?: boolean;
}): TextLayoutParams {
	const typed = readStringParam({
		params: element.params,
		key: "content",
		fallback: "Default text",
	});
	return {
		// Measuring, drawing, word reveal and export all read this, so they agree on the case.
		content: asTyped ? typed : shownTextContent({ content: typed, textCase: element.params.textCase }),
		fontSize: readNumberParam({
			params: element.params,
			key: "fontSize",
			fallback: 15,
		}),
		fontFamily: readStringParam({
			params: element.params,
			key: "fontFamily",
			fallback: "Arial",
		}),
		fontWeight: readFontWeight({
			value: element.params.fontWeight,
			fallback: "normal",
		}),
		fontStyle: readFontStyle({
			value: element.params.fontStyle,
			fallback: "normal",
		}),
		textAlign: readTextAlign({
			value: element.params.textAlign,
			fallback: "center",
		}),
		textDecoration: readTextDecoration({
			value: element.params.textDecoration,
			fallback: "none",
		}),
		letterSpacing: readNumberParam({
			params: element.params,
			key: "letterSpacing",
			fallback: DEFAULTS.text.letterSpacing,
		}),
		kerning: element.params.fontKerning !== "none",
		lineHeight: readNumberParam({
			params: element.params,
			key: "lineHeight",
			fallback: DEFAULTS.text.lineHeight,
		}),
	};
}

/** A known box shape, or one box around the whole text. */
export function textBackgroundShape(value: unknown): TextBackgroundShape {
	return TEXT_BACKGROUND_SHAPES.includes(value as TextBackgroundShape)
		? (value as TextBackgroundShape)
		: "block";
}

export function buildTextBackgroundFromElement({
	element,
}: {
	element: TextElement;
}): TextBackground {
	return {
		enabled: readBooleanParam({
			params: element.params,
			key: "background.enabled",
			fallback: DEFAULTS.text.background.enabled,
		}),
		color: readStringParam({
			params: element.params,
			key: "background.color",
			fallback: DEFAULTS.text.background.color,
		}),
		shape: textBackgroundShape(element.params["background.shape"]),
		cornerRadius: readNumberParam({
			params: element.params,
			key: "background.cornerRadius",
			fallback: DEFAULTS.text.background.cornerRadius,
		}),
		paddingX: readNumberParam({
			params: element.params,
			key: "background.paddingX",
			fallback: DEFAULTS.text.background.paddingX,
		}),
		paddingY: readNumberParam({
			params: element.params,
			key: "background.paddingY",
			fallback: DEFAULTS.text.background.paddingY,
		}),
		offsetX: readNumberParam({
			params: element.params,
			key: "background.offsetX",
			fallback: DEFAULTS.text.background.offsetX,
		}),
		offsetY: readNumberParam({
			params: element.params,
			key: "background.offsetY",
			fallback: DEFAULTS.text.background.offsetY,
		}),
		borderColor: readStringParam({
			params: element.params,
			key: "background.borderColor",
			fallback: DEFAULTS.text.background.borderColor,
		}),
		borderWidth: readNumberParam({
			params: element.params,
			key: "background.borderWidth",
			fallback: DEFAULTS.text.background.borderWidth,
		}),
	};
}

function readStringParam({
	params,
	key,
	fallback,
}: {
	params: TextElement["params"];
	key: string;
	fallback: string;
}): string {
	const value = params[key];
	return typeof value === "string" ? value : fallback;
}

function readNumberParam({
	params,
	key,
	fallback,
}: {
	params: TextElement["params"];
	key: string;
	fallback: number;
}): number {
	const value = params[key];
	return typeof value === "number" ? value : fallback;
}

function readBooleanParam({
	params,
	key,
	fallback,
}: {
	params: TextElement["params"];
	key: string;
	fallback: boolean;
}): boolean {
	const value = params[key];
	return typeof value === "boolean" ? value : fallback;
}

function readTextAlign({
	value,
	fallback,
}: {
	value: unknown;
	fallback: TextAlign;
}): TextAlign {
	return value === "left" || value === "center" || value === "right"
		? value
		: fallback;
}

function readFontWeight({
	value,
	fallback,
}: {
	value: unknown;
	fallback: TextFontWeight;
}): TextFontWeight {
	return value === "bold" || value === "normal" ? value : fallback;
}

function readFontStyle({
	value,
	fallback,
}: {
	value: unknown;
	fallback: TextFontStyle;
}): TextFontStyle {
	return value === "italic" || value === "normal" ? value : fallback;
}

function readTextDecoration({
	value,
	fallback,
}: {
	value: unknown;
	fallback: TextDecoration;
}): TextDecoration {
	return value === "none" || value === "underline" || value === "line-through"
		? value
		: fallback;
}
