"use client";

import { useI18n } from "@/i18n/provider";
import { useCallback, useEffect, useRef } from "react";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { useEditor } from "@/editor/use-editor";
import type { TextElement } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import {
	getElementLocalTime,
} from "@/animation";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { buildTransformFromParams } from "@/rendering";
import { resolveTextLayout } from "@/text/primitives";
import { is3dText } from "@/text3d/params";
import {
	buildTextBackgroundFromElement,
	buildTextLayoutParamsFromElement,
} from "@/text/measure-element";

/**
 * The text typed on the canvas. A field with every character deleted still holds the browser's
 * empty line, which reads as one line break: that is no text.
 */
export function editedText(innerText: string): string {
	return innerText === "\n" ? "" : innerText;
}

/**
 * The text typed in the field. `innerText` returns text after CSS `text-transform`, and the field shows the clip's
 * case that way, so it is read with the case off: the typed letters stay as typed.
 */
export function typedFieldText(field: HTMLElement): string {
	const shownCase = field.style.textTransform;
	if (!shownCase || shownCase === "none") return editedText(field.innerText);
	field.style.textTransform = "none";
	try {
		return editedText(field.innerText);
	} finally {
		field.style.textTransform = shownCase;
	}
}

/** Where the field is in a 3D scene: its middle, and where a pixel to its right and one down go in the preview. */
export type TextPlace = { x: number; y: number; right: { x: number; y: number }; down: { x: number; y: number } };

export function TextEditOverlay({
	element,
	place,
	onPreview,
	onCommit,
	onCancel,
}: {
	element: TextElement;
	place?: TextPlace | null;
	onPreview: (text: string) => void;
	onCommit: () => void;
	onCancel: () => void;
}) {
	const { t } = useI18n();
	const canvasSize = useEditor((editor) => editor.project.getCanvasSize());
	const currentTime = useEditor((editor) =>
		element.animations ? editor.playback.getCurrentTime() : element.startTime,
	);
	const viewport = usePreviewViewport();
	const divRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const div = divRef.current;
		if (!div) return;
		div.focus();
		const range = document.createRange();
		range.selectNodeContents(div);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	}, []);

	const handleInput = useCallback(() => {
		const div = divRef.current;
		if (!div) return;
		onPreview(typedFieldText(div));
	}, [onPreview]);

	const handleKeyDown = useCallback(
		({ event }: { event: React.KeyboardEvent }) => {
			const { key } = event;
			if (key === "Escape") {
				event.preventDefault();
				onCancel();
				return;
			}
		},
		[onCancel],
	);

	if (!canvasSize) return null;

	const localTime = getElementLocalTime({
		timelineTime: currentTime,
		elementStartTime: element.startTime,
		elementDuration: element.duration,
	});
	const transform = resolveTransformAtTime({
		baseTransform: buildTransformFromParams({ params: element.params }),
		animations: element.animations,
		localTime,
	});

	const { x: posX, y: posY } = viewport.positionToOverlay({
		positionX: transform.position.x,
		positionY: transform.position.y,
	});

	const { x: displayScaleX } = viewport.getDisplayScale();
	// The field edits the typed text; CSS shows it in the clip's case, as the canvas draws it.
	const textParams = buildTextLayoutParamsFromElement({ element, asTyped: true });
	const textCase = element.params.textCase === "upper" ? "uppercase" : element.params.textCase === "lower" ? "lowercase" : undefined;
	const resolvedTextLayout = resolveTextLayout({
		text: textParams,
		canvasHeight: canvasSize.height,
	});

	const lineHeight = textParams.lineHeight ?? DEFAULTS.text.lineHeight;
	const canvasLetterSpacing = textParams.letterSpacing ?? 0;
	const lineHeightPx = resolvedTextLayout.lineHeightPx;

	const bg = buildTextBackgroundFromElement({ element });
	// Text in 3D has no background box and no underline.
	const solid = is3dText(element);
	const shouldShowBackground =
		!solid && bg.enabled && bg.color && bg.color !== "transparent";
	const fontSizeRatio = resolvedTextLayout.fontSizeRatio;
	const canvasPaddingX = shouldShowBackground
		? (bg.paddingX ?? DEFAULTS.text.background.paddingX) * fontSizeRatio
		: 0;
	const canvasPaddingY = shouldShowBackground
		? (bg.paddingY ?? DEFAULTS.text.background.paddingY) * fontSizeRatio
		: 0;

	return (
		<div
			className="absolute"
			style={{
				left: place?.x ?? posX,
				top: place?.y ?? posY,
				transform: place
					? `translate(-50%, -50%) matrix(${place.right.x}, ${place.right.y}, ${place.down.x}, ${place.down.y}, 0, 0)`
					: `translate(-50%, -50%) scale(${transform.scaleX * displayScaleX}, ${transform.scaleY * displayScaleX}) rotate(${transform.rotate}deg)`,
				transformOrigin: "center center",
			}}
		>
			<div
				ref={divRef}
				contentEditable
				suppressContentEditableWarning
				tabIndex={0}
				role="textbox"
				aria-label={t("text.edit")}
				className="cursor-text select-text outline-none whitespace-pre"
				style={{
					fontSize: resolvedTextLayout.scaledFontSize,
					fontFamily: textParams.fontFamily,
					fontWeight: textParams.fontWeight === "bold" ? "bold" : "normal",
					fontStyle: textParams.fontStyle === "italic" ? "italic" : "normal",
					textAlign: textParams.textAlign,
					letterSpacing: `${canvasLetterSpacing}px`,
					textTransform: textCase,
					lineHeight,
					color: "transparent",
					caretColor:
						typeof element.params.color === "string"
							? element.params.color
							: "#ffffff",
					backgroundColor: shouldShowBackground ? bg.color : "transparent",
					minHeight: lineHeightPx,
					textDecoration: (!solid && textParams.textDecoration) || "none",
					padding: shouldShowBackground
						? `${canvasPaddingY}px ${canvasPaddingX}px`
						: 0,
					minWidth: 1,
				}}
				onInput={handleInput}
				onBlur={onCommit}
				onKeyDown={(event) => handleKeyDown({ event })}
			>
				{textParams.content}
			</div>
		</div>
	);
}
