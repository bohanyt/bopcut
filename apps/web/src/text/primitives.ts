import type { TextCanvasContext, TextBlockMeasurement } from "@/text/layout";
import { DEFAULTS } from "@/timeline/defaults";
import { clamp } from "@/utils/math";
import { GENERIC_FONT_FAMILIES } from "@/fonts/system-fonts";
import { CORNER_RADIUS_MAX, CORNER_RADIUS_MIN } from "./background";
import {
	drawTextDecoration,
	getTextBackgroundRect,
	measureTextBlock,
	setCanvasLetterSpacing,
} from "./layout";
import { FONT_SIZE_SCALE_REFERENCE } from "./typography";
import { captionTokens, wrapCaptionWords } from "./caption";
import { captionVisualOrder, isRtlWord } from "./caption-bidi";

export type TextAlign = "left" | "center" | "right";
export type TextFontWeight = "normal" | "bold";
export type TextFontStyle = "normal" | "italic";
export type TextDecoration = "none" | "underline" | "line-through";

export interface TextLayoutParams {
	content: string;
	fontSize: number;
	fontFamily: string;
	fontWeight: TextFontWeight;
	fontStyle: TextFontStyle;
	textAlign: TextAlign;
	textDecoration?: TextDecoration;
	letterSpacing?: number;
	/** False: no kerning pairs (fixed spacing). */
	kerning?: boolean;
	lineHeight?: number;
	caption?: {
		maxWidth: number;
		noOrphan: boolean;
		wordSpacing: number;
		/** Words (by their place in the text) drawn this many times the text's size, with the room they need. */
		emphasis?: { words: readonly number[]; scale: number };
	};
}

export interface ResolvedTextLayout {
	scaledFontSize: number;
	fontString: string;
	letterSpacing: number;
	kerning: boolean;
	lineHeightPx: number;
	fontSizeRatio: number;
	textAlign: TextAlign;
	textDecoration: TextDecoration;
}

export interface MeasuredTextLayout extends ResolvedTextLayout {
	lines: string[];
	lineMetrics: TextMetrics[];
	block: TextBlockMeasurement;
	/** A caption's lines when a word is bigger than the rest (its line is as much taller); else they are one line height apart. */
	lineBoxes?: LineBox[];
	wordRuns?: {
		text: string;
		index: number;
		/** The line it is on. */
		row: number;
		x: number;
		y: number;
		/** At the text's own size, as `x` is: a bigger word grows from there about its middle. */
		width: number;
		/** An emphasized word that is bigger than the rest: how many times the text's size. */
		scale?: number;
		/** The word's metrics, measured with this layout's font (its glyph extent bounds the text). */
		metrics?: TextMetrics;
		/** A right-to-left word: drawn right to left, so its punctuation lands on the reading end. */
		rtl?: boolean;
	}[];
}

/** A line's middle, from the text's place, and its height. */
export interface LineBox {
	y: number;
	height: number;
}

export function lineBoxOf(layout: MeasuredTextLayout, line: number): LineBox {
	return layout.lineBoxes?.[line] ?? { y: line * layout.lineHeightPx - layout.block.visualCenterOffset, height: layout.lineHeightPx };
}

/**
 * A wrapped caption line's metrics from its words', so the line is not measured again: the width as
 * the words are placed, the glyph extent of the words together and the font's own extent.
 */
function captionLineMetrics(words: { metrics: TextMetrics; scale: number }[], width: number): TextMetrics {
	const { metrics: first, scale: firstScale } = words[0];
	const { metrics: last, scale: lastScale } = words[words.length - 1];
	return {
		width,
		actualBoundingBoxAscent: Math.max(...words.map(({ metrics, scale }) => metrics.actualBoundingBoxAscent * scale)),
		actualBoundingBoxDescent: Math.max(...words.map(({ metrics, scale }) => metrics.actualBoundingBoxDescent * scale)),
		actualBoundingBoxLeft: first.actualBoundingBoxLeft * firstScale,
		actualBoundingBoxRight: width + (last.actualBoundingBoxRight - last.width) * lastScale,
		fontBoundingBoxAscent: first.fontBoundingBoxAscent,
		fontBoundingBoxDescent: first.fontBoundingBoxDescent,
		alphabeticBaseline: first.alphabeticBaseline,
		hangingBaseline: first.hangingBaseline,
		ideographicBaseline: first.ideographicBaseline,
		emHeightAscent: first.emHeightAscent,
		emHeightDescent: first.emHeightDescent,
	} as TextMetrics;
}

export interface ResolvedTextBackgroundLike {
	enabled: boolean;
	color: string;
	paddingX: number;
	paddingY: number;
	offsetX: number;
	offsetY: number;
	cornerRadius: number;
	borderColor?: string;
	borderWidth?: number;
}

function quoteFontFamily({
	fontFamily,
}: {
	fontFamily: string;
}): string {
	return `"${fontFamily.replace(/"/g, '\\"')}"`;
}

export function buildTextFontString({
	fontFamily,
	fontWeight,
	fontStyle,
	scaledFontSize,
}: {
	fontFamily: string;
	fontWeight: TextFontWeight;
	fontStyle: TextFontStyle;
	scaledFontSize: number;
}): string {
	const generic = fontFamily.toLowerCase();
	const primary = GENERIC_FONT_FAMILIES.has(generic) ? generic : quoteFontFamily({ fontFamily });
	const families = primary === "sans-serif" ? primary : `${primary}, sans-serif`;
	return `${fontStyle} ${fontWeight} ${scaledFontSize}px ${families}`;
}

export function resolveTextLayout({
	text,
	canvasHeight,
}: {
	text: TextLayoutParams;
	canvasHeight: number;
}): ResolvedTextLayout {
	const scaledFontSize =
		text.fontSize * (canvasHeight / FONT_SIZE_SCALE_REFERENCE);
	const fontWeight = text.fontWeight === "bold" ? "bold" : "normal";
	const fontStyle = text.fontStyle === "italic" ? "italic" : "normal";
	const letterSpacing = text.letterSpacing ?? DEFAULTS.text.letterSpacing;
	const lineHeightPx =
		scaledFontSize * (text.lineHeight ?? DEFAULTS.text.lineHeight);
	const fontSizeRatio = text.fontSize / 15;

	return {
		scaledFontSize,
		fontString: buildTextFontString({
			fontFamily: text.fontFamily,
			fontWeight,
			fontStyle,
			scaledFontSize,
		}),
		letterSpacing,
		kerning: text.kerning !== false,
		lineHeightPx,
		fontSizeRatio,
		textAlign: text.textAlign,
		textDecoration: text.textDecoration ?? "none",
	};
}

export function measureTextLayout({
	text,
	canvasHeight,
	ctx,
}: {
	text: TextLayoutParams;
	canvasHeight: number;
	ctx: TextCanvasContext;
}): MeasuredTextLayout {
	const resolvedLayout = resolveTextLayout({ text, canvasHeight });
	let lines = text.content.split("\n");

	ctx.save();
	ctx.font = resolvedLayout.fontString;
	ctx.textBaseline = "middle";
	ctx.textAlign = "left";
	setCanvasLetterSpacing({
		ctx,
		letterSpacingPx: resolvedLayout.letterSpacing,
		kerning: resolvedLayout.kerning,
	});
	let wordRuns: MeasuredTextLayout["wordRuns"];
	let lineWidths: number[] | undefined;
	// A wrapped caption's line metrics, from its words (null for an empty line, which is measured).
	let captionLines: (TextMetrics | null)[] | undefined;
	let lineBoxes: LineBox[] | undefined;
	if (text.caption) {
		const tokens = captionTokens(text.content);
		const extraSpace = text.caption.wordSpacing * resolvedLayout.scaledFontSize;
		// Each distinct word is measured once per layout: wrapping, placing, the line metrics and the
		// text's bounds all use it. Long captions repeat words, and every keystroke lays them out again.
		// Not kept across layouts, since a font that finishes loading changes the widths.
		const metricsOf = new Map<string, TextMetrics>();
		const metricsFor = (word: string) => {
			let metrics = metricsOf.get(word);
			if (metrics === undefined) {
				metrics = ctx.measureText(word);
				metricsOf.set(word, metrics);
			}
			return metrics;
		};
		const emphasis = text.caption.emphasis;
		const bigger = new Set(emphasis && emphasis.scale !== 1 ? emphasis.words : []);
		const scaleOf = (index: number) => (emphasis && bigger.has(index) ? emphasis.scale : 1);
		const measure = (word: string, index = -1) => metricsFor(word).width * scaleOf(index);
		const wrapped = wrapCaptionWords(
			text.content,
			text.caption.maxWidth,
			text.caption.noOrphan,
			measure,
			extraSpace,
		);
		lines = wrapped.map((line) => line.map((index) => tokens[index]).join(" "));
		wordRuns = [];
		lineWidths = [];
		captionLines = [];
		const gap = measure(" ") + extraSpace;
		// Words are placed left to right in reading order resolved for right-to-left text; the runs stay
		// in spoken order (timing, highlights and the typewriter read them that way).
		const placed = captionVisualOrder(text.content, tokens, wrapped);
		if (bigger.size > 0) {
			const heights = wrapped.map((line) => resolvedLayout.lineHeightPx * Math.max(1, ...line.map(scaleOf)));
			let top = -heights.reduce((sum, height) => sum + height, 0) / 2;
			lineBoxes = heights.map((height) => {
				top += height;
				return { y: top - height / 2, height };
			});
		}
		wrapped.forEach((line, row) => {
			const widths = line.map((index) => measure(tokens[index], index));
			const width =
				widths.reduce((sum, value) => sum + value, 0) +
				Math.max(0, line.length - 1) * gap;
			lineWidths!.push(width);
			let x =
				text.textAlign === "left"
					? 0
					: text.textAlign === "right"
						? -width
						: -width / 2;
			captionLines!.push(line.length ? captionLineMetrics(line.map((index) => ({ metrics: metricsFor(tokens[index]), scale: scaleOf(index) })), width) : null);
			const xOf = new Map<number, number>();
			for (const index of placed[row]) {
				xOf.set(index, x);
				x += measure(tokens[index], index) + gap;
			}
			line.forEach((index, column) => {
				const metrics = metricsFor(tokens[index]);
				const scale = scaleOf(index);
				wordRuns!.push({
					text: tokens[index],
					index,
					row,
					x: xOf.get(index)! + (widths[column] - metrics.width) / 2,
					y: lineBoxes?.[row].y ?? (row - (wrapped.length - 1) / 2) * resolvedLayout.lineHeightPx,
					width: metrics.width,
					metrics,
					...(scale !== 1 && { scale }),
					...(isRtlWord(tokens[index]) && { rtl: true }),
				});
			});
		});
	}
	const lineMetrics = lines.map((line, index) => captionLines?.[index] ?? ctx.measureText(line));
	ctx.restore();

	const block = measureTextBlock({
		lineMetrics,
		lineHeightPx: resolvedLayout.lineHeightPx,
	});
	if (lineWidths) block.maxWidth = Math.max(0, ...lineWidths);
	if (lineBoxes) {
		block.height = lineBoxes.reduce((sum, { height }) => sum + height, 0);
		block.visualCenterOffset = -(lineBoxes[0]?.y ?? 0);
	}

	return {
		...resolvedLayout,
		lines,
		lineMetrics,
		block,
		lineBoxes,
		wordRuns,
	};
}

export interface TextBox {
	left: number;
	top: number;
	width: number;
	height: number;
	/** How far the box has appeared (1 = fully; a box comes in with its word). */
	alpha?: number;
}

/**
 * Text background boxes: the fill, then a border inside each box's edge. Fully shown boxes are filled
 * as one shape, so where boxes overlap a see-through color is not laid on twice.
 */
export function drawTextBoxes({
	ctx,
	boxes,
	background,
	backgroundColor,
	fontSizeRatio,
}: {
	ctx: TextCanvasContext;
	boxes: TextBox[];
	background: ResolvedTextBackgroundLike;
	backgroundColor?: string;
	fontSizeRatio: number;
}): void {
	const filled = !!backgroundColor && backgroundColor !== "transparent";
	// The border is in canvas pixels, scaled with the text like the padding.
	const borderWidth = Math.max(0, background.borderWidth ?? 0) * fontSizeRatio;
	if (!filled && borderWidth <= 0) return;
	const share =
		clamp({
			value: background.cornerRadius,
			min: CORNER_RADIUS_MIN,
			max: CORNER_RADIUS_MAX,
		}) / 100;
	const radiusOf = (box: TextBox) => (Math.min(box.width, box.height) / 2) * share;
	const shown = boxes.filter((box) => box.width > 0 && box.height > 0 && (box.alpha ?? 1) > 0);
	const groups = [
		shown.filter((box) => (box.alpha ?? 1) >= 1),
		...shown.filter((box) => (box.alpha ?? 1) < 1).map((box) => [box]),
	];
	// The layer's own opacity is already in globalAlpha.
	const opacity = ctx.globalAlpha;
	ctx.save();
	for (const group of groups) {
		if (group.length === 0) continue;
		ctx.globalAlpha = opacity * Math.min(1, group[0].alpha ?? 1);
		if (filled) {
			ctx.fillStyle = backgroundColor;
			ctx.beginPath();
			for (const box of group) ctx.roundRect(box.left, box.top, box.width, box.height, radiusOf(box));
			ctx.fill();
		}
	}
	if (borderWidth > 0) {
		ctx.strokeStyle = background.borderColor ?? "#ffffff";
		for (const group of groups) {
			for (const box of group) {
				ctx.globalAlpha = opacity * Math.min(1, box.alpha ?? 1);
				// Inside the box's edge, so the border never grows the box or its bounds.
				const width = Math.min(borderWidth, box.width / 2, box.height / 2);
				ctx.lineWidth = width;
				ctx.beginPath();
				ctx.roundRect(
					box.left + width / 2,
					box.top + width / 2,
					Math.max(0, box.width - width),
					Math.max(0, box.height - width),
					Math.max(0, radiusOf(box) - width / 2),
				);
				ctx.stroke();
			}
		}
	}
	ctx.restore();
}

export function drawMeasuredTextLayout({
	ctx,
	layout,
	textColor,
	background,
	backgroundColor,
	textBaseline = "middle",
	drawText = true,
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	textColor: string;
	background?: ResolvedTextBackgroundLike | null;
	backgroundColor?: string;
	textBaseline?: CanvasTextBaseline;
	drawText?: boolean;
}): void {
	ctx.font = layout.fontString;
	ctx.textAlign = layout.textAlign;
	ctx.textBaseline = textBaseline;
	ctx.fillStyle = textColor;
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing, kerning: layout.kerning });

	if (background?.enabled && layout.lines.length > 0) {
		const filled = !!backgroundColor && backgroundColor !== "transparent";
		const backgroundRect = getTextBackgroundRect({
			textAlign: layout.textAlign,
			block: layout.block,
			background: {
				...background,
				color: filled ? backgroundColor : "transparent",
			},
			fontSizeRatio: layout.fontSizeRatio,
		});
		if (backgroundRect) {
			drawTextBoxes({
				ctx,
				boxes: [backgroundRect],
				background,
				backgroundColor,
				fontSizeRatio: layout.fontSizeRatio,
			});
			ctx.fillStyle = textColor;
		}
	}

	if (!drawText) return;
	for (let index = 0; index < layout.lines.length; index++) {
		const lineY = index * layout.lineHeightPx - layout.block.visualCenterOffset;
		ctx.fillText(layout.lines[index], 0, lineY);
		drawTextDecoration({
			ctx,
			textDecoration: layout.textDecoration,
			lineWidth: layout.lineMetrics[index].width,
			lineY,
			metrics: layout.lineMetrics[index],
			scaledFontSize: layout.scaledFontSize,
			textAlign: layout.textAlign,
		});
	}
}

export function strokeMeasuredTextLayout({
	ctx,
	layout,
	strokeColor,
	strokeWidth,
	textBaseline = "middle",
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	strokeColor: string;
	strokeWidth: number;
	textBaseline?: CanvasTextBaseline;
}): void {
	ctx.font = layout.fontString;
	ctx.textAlign = layout.textAlign;
	ctx.textBaseline = textBaseline;
	ctx.strokeStyle = strokeColor;
	ctx.lineWidth = strokeWidth;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing, kerning: layout.kerning });

	for (let index = 0; index < layout.lines.length; index++) {
		const lineY = index * layout.lineHeightPx - layout.block.visualCenterOffset;
		ctx.strokeText(layout.lines[index], 0, lineY);
	}
}
