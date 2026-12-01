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
	caption?: { maxWidth: number; noOrphan: boolean; wordSpacing: number };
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
	wordRuns?: {
		text: string;
		index: number;
		x: number;
		y: number;
		width: number;
	}[];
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
	if (text.caption) {
		const tokens = captionTokens(text.content);
		const extraSpace = text.caption.wordSpacing * resolvedLayout.scaledFontSize;
		// Each distinct word is measured once per layout (wrapping and placing both need it): long captions
		// repeat words, and every keystroke lays them out again. Not kept across layouts, since a font that
		// finishes loading changes the widths.
		const widthOf = new Map<string, number>();
		const measure = (word: string) => {
			let width = widthOf.get(word);
			if (width === undefined) {
				width = ctx.measureText(word).width;
				widthOf.set(word, width);
			}
			return width;
		};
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
		const gap = measure(" ") + extraSpace;
		wrapped.forEach((line, row) => {
			const widths = line.map((index) => measure(tokens[index]));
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
			line.forEach((index, column) => {
				wordRuns!.push({
					text: tokens[index],
					index,
					x,
					y: (row - (wrapped.length - 1) / 2) * resolvedLayout.lineHeightPx,
					width: widths[column],
				});
				x += widths[column] + gap;
			});
		});
	}
	const lineMetrics = lines.map((line) => ctx.measureText(line));
	ctx.restore();

	const block = measureTextBlock({
		lineMetrics,
		lineHeightPx: resolvedLayout.lineHeightPx,
	});
	if (lineWidths) block.maxWidth = Math.max(0, ...lineWidths);

	return {
		...resolvedLayout,
		lines,
		lineMetrics,
		block,
		wordRuns,
	};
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

	const filled = !!backgroundColor && backgroundColor !== "transparent";
	// The border is in canvas pixels, scaled with the text like the padding.
	const borderWidth = Math.max(0, background?.borderWidth ?? 0) * layout.fontSizeRatio;
	if (
		background?.enabled &&
		(filled || borderWidth > 0) &&
		layout.lines.length > 0
	) {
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
			const p =
				clamp({
					value: background.cornerRadius,
					min: CORNER_RADIUS_MIN,
					max: CORNER_RADIUS_MAX,
				}) / 100;
			const radius =
				(Math.min(backgroundRect.width, backgroundRect.height) / 2) * p;
			if (filled) {
				ctx.fillStyle = backgroundColor;
				ctx.beginPath();
				ctx.roundRect(
					backgroundRect.left,
					backgroundRect.top,
					backgroundRect.width,
					backgroundRect.height,
					radius,
				);
				ctx.fill();
			}
			if (borderWidth > 0) {
				// Inside the box's edge, so the border never grows the box or its bounds.
				const width = Math.min(borderWidth, backgroundRect.width / 2, backgroundRect.height / 2);
				ctx.strokeStyle = background.borderColor ?? "#ffffff";
				ctx.lineWidth = width;
				ctx.beginPath();
				ctx.roundRect(
					backgroundRect.left + width / 2,
					backgroundRect.top + width / 2,
					Math.max(0, backgroundRect.width - width),
					Math.max(0, backgroundRect.height - width),
					Math.max(0, radius - width / 2),
				);
				ctx.stroke();
			}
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
