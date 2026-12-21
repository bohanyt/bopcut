import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";
import {
	getTextVisualRect,
	measureTextBlock,
	setCanvasLetterSpacing,
} from "@/text/layout";
import { DEFAULTS } from "@/timeline/defaults";
import { mediaTimeFromSeconds } from "@/wasm";
import type { CreateTextElement } from "@/timeline";
import type { TextBackground } from "@/text/background";
import { buildTextFontString } from "@/text/primitives";
import type {
	TextAlign,
	TextDecoration,
	TextFontStyle,
	TextFontWeight,
} from "@/text/primitives";
import type { SubtitleCue, SubtitleStyleOverrides } from "./types";
import { type CaptionData, fittedCaption, makeCaption } from "@/text/caption";
import { applyTextPreset, type TextStylePreset } from "@/text/presets";
import { measureTextElement } from "@/text/measure-element";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { subtitleEdgeShare, textWidthShare } from "@/text/frame-room";
import type { TextElement } from "@/timeline";

/** The file's word times when they fit the clip, else even ones keeping the words' highlights (text/caption.ts fittedCaption). */
function captionData(caption: SubtitleCue): CaptionData {
	if (caption.words) return fittedCaption({ text: caption.text, duration: caption.duration, words: caption.words });
	return makeCaption(caption.text, caption.duration);
}

const SUBTITLE_FONT_SIZE = 5;

/**
 * The width subtitles wrap at once a preset is put on them: the preset's, within the frame. A preset with
 * no width (0, taken from a title that does not wrap) keeps the cue's own width, or the frame's.
 */
export function subtitleWrapWidth({ presetWidth, canvas, ownWidth }: { presetWidth: number; canvas: { width: number; height: number }; ownWidth?: number }): number {
	const frameWidth = canvas.width * textWidthShare(canvas);
	if (presetWidth > 0) return Math.min(presetWidth, frameWidth);
	return ownWidth !== undefined && ownWidth > 0 ? Math.min(ownWidth, frameWidth) : frameWidth;
}

// Only measureText is used, which does not depend on the canvas size: 4096×4096 cost 64 MB per import.
const MEASUREMENT_CANVAS_SIZE = 1;

export function createSubtitleMeasurementContext(): CanvasRenderingContext2D | null {
	const canvas = document.createElement("canvas");
	canvas.width = MEASUREMENT_CANVAS_SIZE;
	canvas.height = MEASUREMENT_CANVAS_SIZE;
	return canvas.getContext("2d");
}

function measureLineWidth({
	ctx,
	text,
}: {
	ctx: CanvasRenderingContext2D;
	text: string;
}): number {
	return ctx.measureText(text).width;
}

function wrapSubtitleText({
	ctx,
	text,
	maxWidth,
}: {
	ctx: CanvasRenderingContext2D;
	text: string;
	maxWidth: number;
}): string {
	const normalized = text.trim().replace(/\r\n/g, "\n");
	const paragraphs = normalized.split("\n");
	const wrappedParagraphs: string[] = [];

	for (const paragraph of paragraphs) {
		const trimmedParagraph = paragraph.trim();
		if (!trimmedParagraph) {
			wrappedParagraphs.push("");
			continue;
		}

		const words = trimmedParagraph.split(/\s+/);
		let currentLine = words[0] ?? "";
		const lines: string[] = [];

		for (let i = 1; i < words.length; i++) {
			const nextLine = `${currentLine} ${words[i]}`;
			if (measureLineWidth({ ctx, text: nextLine }) <= maxWidth) {
				currentLine = nextLine;
				continue;
			}

			lines.push(currentLine);
			currentLine = words[i];
		}

		lines.push(currentLine);
		wrappedParagraphs.push(lines.join("\n"));
	}

	return wrappedParagraphs.join("\n");
}

function measureWrappedTextBlock({
	ctx,
	content,
	canvasHeight,
	textAlign,
	background,
	fontSize,
	lineHeight,
}: {
	ctx: CanvasRenderingContext2D;
	content: string;
	canvasHeight: number;
	textAlign: TextAlign;
	background: TextBackground;
	fontSize: number;
	lineHeight: number;
}) {
	const scaledFontSize = fontSize * (canvasHeight / FONT_SIZE_SCALE_REFERENCE);
	const lineHeightPx = lineHeight * scaledFontSize;
	const lines = content.split("\n");
	const lineMetrics = lines.map((line) => ctx.measureText(line));

	const block = measureTextBlock({
		lineMetrics,
		lineHeightPx,
	});
	const visualRect = getTextVisualRect({
		textAlign,
		block,
		background,
		fontSizeRatio: fontSize / 15,
	});

	return {
		block,
		visualRect,
	};
}

function resolveSubtitleStyle({
	style,
}: {
	style: SubtitleStyleOverrides | undefined;
}): {
	fontFamily: string;
	fontSize: number;
	color: string;
	textAlign: TextAlign;
	fontWeight: TextFontWeight;
	fontStyle: TextFontStyle;
	textDecoration: TextDecoration;
	letterSpacing: number;
	lineHeight: number;
	background: TextBackground;
	placement: NonNullable<SubtitleStyleOverrides["placement"]>;
} {
	let fontSize = SUBTITLE_FONT_SIZE;
	if (style?.fontSizeRatioOfPlayHeight != null) {
		const fromRatio =
			style.fontSizeRatioOfPlayHeight * FONT_SIZE_SCALE_REFERENCE;
		if (Number.isFinite(fromRatio) && fromRatio > 0) {
			fontSize = fromRatio;
		}
	} else if (
		style?.fontSize != null &&
		Number.isFinite(style.fontSize) &&
		style.fontSize > 0
	) {
		fontSize = style.fontSize;
	}

	return {
		fontFamily: style?.fontFamily ?? "Arial",
		fontSize,
		color: style?.color ?? "#ffffff",
		textAlign: style?.textAlign ?? "center",
		fontWeight: style?.fontWeight ?? "bold",
		fontStyle: style?.fontStyle ?? "normal",
		textDecoration: style?.textDecoration ?? "none",
		letterSpacing: style?.letterSpacing ?? DEFAULTS.text.letterSpacing,
		lineHeight: style?.lineHeight ?? DEFAULTS.text.lineHeight,
		background: {
			...DEFAULTS.text.background,
			enabled: false,
			...(style?.background ?? {}),
		},
		placement: {
			verticalAlign: style?.placement?.verticalAlign ?? "bottom",
			marginLeftRatio: style?.placement?.marginLeftRatio,
			marginRightRatio: style?.placement?.marginRightRatio,
			marginVerticalRatio: style?.placement?.marginVerticalRatio,
		},
	};
}

function resolveTargetWidth({
	canvas,
	placement,
}: {
	canvas: { width: number; height: number };
	placement: ReturnType<typeof resolveSubtitleStyle>["placement"];
}): number {
	const leftRatio = placement.marginLeftRatio ?? 0;
	const rightRatio = placement.marginRightRatio ?? 0;
	const hasExplicitMargins = leftRatio > 0 || rightRatio > 0;
	if (!hasExplicitMargins) {
		return canvas.width * textWidthShare(canvas);
	}

	const availableWidth = canvas.width * (1 - leftRatio - rightRatio);
	return Math.max(0, availableWidth);
}

function resolvePositionX({
	canvasWidth,
	textAlign,
	placement,
	visualRect,
}: {
	canvasWidth: number;
	textAlign: TextAlign;
	placement: ReturnType<typeof resolveSubtitleStyle>["placement"];
	visualRect: { left: number; width: number };
}): number {
	const leftMargin = canvasWidth * (placement.marginLeftRatio ?? 0);
	const rightMargin = canvasWidth * (placement.marginRightRatio ?? 0);
	const canvasCenterX = canvasWidth / 2;

	if (textAlign === "left") {
		return leftMargin - visualRect.left - canvasCenterX;
	}

	if (textAlign === "right") {
		return (
			canvasWidth -
			rightMargin -
			(visualRect.left + visualRect.width) -
			canvasCenterX
		);
	}

	const availableWidth = canvasWidth - leftMargin - rightMargin;
	const targetCenterX = leftMargin + availableWidth / 2;
	return (
		targetCenterX - (visualRect.left + visualRect.width / 2) - canvasCenterX
	);
}

function resolvePositionY({
	canvas,
	placement,
	visualRect,
}: {
	canvas: { width: number; height: number };
	placement: ReturnType<typeof resolveSubtitleStyle>["placement"];
	visualRect: { top: number; height: number };
}): number {
	const canvasHeight = canvas.height;
	const margin =
		canvasHeight *
		(placement.marginVerticalRatio ?? subtitleEdgeShare(canvas, placement.verticalAlign === "top" ? "top" : "bottom"));
	const canvasCenterY = canvasHeight / 2;

	if (placement.verticalAlign === "top") {
		return margin - visualRect.top - canvasCenterY;
	}

	if (placement.verticalAlign === "middle") {
		const targetCenterY = canvasHeight / 2;
		return (
			targetCenterY - (visualRect.top + visualRect.height / 2) - canvasCenterY
		);
	}

	return (
		canvasHeight - margin - (visualRect.top + visualRect.height) - canvasCenterY
	);
}

/**
 * An imported or generated subtitle in a text preset's style (the default one, #6), placed again for
 * that style as the import places it: centred, its last line 5% above the frame's bottom (20% in a tall
 * frame). Its lines wrap inside 80% of the frame's width (75% in a tall one), or the preset's narrower line
 * width, and a cue still larger than that (a long word, many lines) is set smaller, as new text is.
 */
export function styleSubtitleTextElement({
	element,
	preset,
	canvasSize,
	ctx,
}: {
	element: CreateTextElement;
	preset: TextStylePreset;
	canvasSize: { width: number; height: number };
	ctx: CanvasRenderingContext2D | null;
}): CreateTextElement {
	const styled = applyTextPreset(element, preset);
	const frameWidth = canvasSize.width * textWidthShare(canvasSize);
	let params = { ...styled.params, "caption.maxWidth": subtitleWrapWidth({ presetWidth: Number(styled.params["caption.maxWidth"]), canvas: canvasSize }) };
	if (!ctx) return { ...styled, params };
	const measure = (values: typeof params) =>
		measureTextElement({ element: { ...styled, id: "", params: values } as TextElement, canvasHeight: canvasSize.height, localTime: 0, ctx });
	// The box adds the background's padding and the outline to the lines: they wrap narrower by that much,
	// so the cue keeps the preset's size.
	const wrapped = measure(params);
	if (wrapped.visualRect.width > frameWidth) {
		const extra = wrapped.visualRect.width - wrapped.block.maxWidth;
		params = { ...params, "caption.maxWidth": Math.max(1, Math.min(Number(params["caption.maxWidth"]), frameWidth - extra)) };
	}
	// What still does not fit (a word wider than the frame, more lines than it holds) is set smaller, as new text is.
	params = fitNewTextToCanvas({ element: { ...styled, params }, canvas: canvasSize }).params;
	const measured = measure(params);
	// The box the import places: whole lines and the background, as `replacedSubtitlePlacements` reads it.
	const rect = getTextVisualRect({
		textAlign: measured.textAlign,
		block: measured.block,
		background: measured.resolvedBackground,
		fontSizeRatio: measured.fontSizeRatio,
	});
	return {
		...styled,
		params: {
			...params,
			"transform.positionX": -(rect.left + rect.width / 2),
			"transform.positionY":
				canvasSize.height / 2 - canvasSize.height * subtitleEdgeShare(canvasSize, "bottom") - (rect.top + rect.height),
		},
	};
}

export function buildSubtitleTextElement({
	index,
	caption,
	canvasSize,
	ctx = createSubtitleMeasurementContext(),
}: {
	index: number;
	caption: SubtitleCue;
	canvasSize: { width: number; height: number };
	ctx?: CanvasRenderingContext2D | null;
}): CreateTextElement {
	const style = resolveSubtitleStyle({
		style: caption.style,
	});
	const scaledFontSize =
		style.fontSize * (canvasSize.height / FONT_SIZE_SCALE_REFERENCE);
	const fontString = buildTextFontString({
		fontFamily: style.fontFamily,
		fontWeight: style.fontWeight,
		fontStyle: style.fontStyle,
		scaledFontSize,
	});
	const maxWidth = resolveTargetWidth({
		canvas: canvasSize,
		placement: style.placement,
	});

	let content = caption.text;
	let positionX = 0;
	let positionY = 0;

	if (ctx) {
		ctx.save();
		try {
			ctx.font = fontString;
			setCanvasLetterSpacing({ ctx, letterSpacingPx: style.letterSpacing });
			content = wrapSubtitleText({
				ctx,
				text: caption.text,
				maxWidth,
			});
			const measurement = measureWrappedTextBlock({
				ctx,
				content,
				canvasHeight: canvasSize.height,
				textAlign: style.textAlign,
				background: style.background,
				fontSize: style.fontSize,
				lineHeight: style.lineHeight,
			});
			positionX = resolvePositionX({
				canvasWidth: canvasSize.width,
				textAlign: style.textAlign,
				placement: style.placement,
				visualRect: measurement.visualRect,
			});
			positionY = resolvePositionY({
				canvas: canvasSize,
				placement: style.placement,
				visualRect: measurement.visualRect,
			});
		} finally {
			ctx.restore();
		}
	}

	return {
		...DEFAULTS.text.element,
		name: `Caption ${index + 1}`,
		caption: captionData(caption),
		duration: mediaTimeFromSeconds({ seconds: caption.duration }),
		startTime: mediaTimeFromSeconds({ seconds: caption.startTime }),
		params: {
			...DEFAULTS.text.element.params,
			content: caption.text,
			"caption.maxWidth": maxWidth,
			"caption.noOrphan": true,
			fontSize: style.fontSize,
			fontFamily: style.fontFamily,
			color: style.color,
			textAlign: style.textAlign,
			fontWeight: style.fontWeight,
			fontStyle: style.fontStyle,
			textDecoration: style.textDecoration,
			letterSpacing: style.letterSpacing,
			lineHeight: style.lineHeight,
			"background.enabled": style.background.enabled,
			"background.color": style.background.color,
			"background.shape": style.background.shape ?? DEFAULTS.text.background.shape,
			"background.cornerRadius":
				style.background.cornerRadius ?? DEFAULTS.text.background.cornerRadius,
			"background.paddingX":
				style.background.paddingX ?? DEFAULTS.text.background.paddingX,
			"background.paddingY":
				style.background.paddingY ?? DEFAULTS.text.background.paddingY,
			"background.offsetX":
				style.background.offsetX ?? DEFAULTS.text.background.offsetX,
			"background.offsetY":
				style.background.offsetY ?? DEFAULTS.text.background.offsetY,
			"transform.positionX": positionX,
			"transform.positionY": positionY,
		},
	};
}
