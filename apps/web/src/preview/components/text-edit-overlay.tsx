"use client";

import { useI18n } from "@/i18n/provider";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { useEditor } from "@/editor/use-editor";
import type { TextElement } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import {
	getElementLocalTime,
} from "@/animation";
import { shownTransform } from "@/preview/element-bounds";
import { placeInside, type TextInside } from "@/preview/template-text";
import { readTextFit } from "@/text/fit";
import { textNumber } from "@/text/style";
import { is3dText } from "@/text3d/params";
import {
	buildTextBackgroundFromElement,
	buildTextLayoutParamsFromElement,
	getTextMeasurementContext,
	measureTextElement,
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

/** Where the field is in a 3D scene or inside a compound clip: its middle, and where a pixel to its right and one down go in the preview. */
export type TextPlace = { x: number; y: number; right: { x: number; y: number }; down: { x: number; y: number } };

export function TextEditOverlay({
	element,
	place: placeGiven,
	inside,
	onPreview,
	onCommit,
}: {
	element: TextElement;
	place?: TextPlace | null;
	/** It is a text inside a compound clip. */
	inside?: TextInside;
	onPreview: (text: string) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const canvasSize = useEditor((editor) => editor.project.getCanvasSize());
	const currentTime = useEditor((editor) =>
		inside ? inside.time : element.animations || element.attachedTo ? editor.playback.getCurrentTime() : element.startTime,
	);
	const tracks = useEditor((editor) => (inside ? inside.tracks : element.attachedTo ? editor.scenes.getActiveScene().tracks : undefined));
	const viewport = usePreviewViewport();
	const divRef = useRef<HTMLDivElement>(null);
	// `element` is the text as it was before typing.
	const [content, setContent] = useState(element.params.content);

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
		const typed = typedFieldText(div);
		setContent(typed);
		onPreview(typed);
	}, [onPreview]);

	const handleKeyDown = useCallback(
		({ event }: { event: React.KeyboardEvent }) => {
			// In an input method's window, Escape is that window's.
			if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
			event.preventDefault();
			// As in other editors, Escape ends the typing and keeps what was typed; Undo takes it back.
			onCommit();
		},
		[onCommit],
	);

	if (!canvasSize) return null;

	const localTime = getElementLocalTime({
		timelineTime: currentTime,
		elementStartTime: element.startTime,
		elementDuration: element.duration,
	});
	const transform = shownTransform({ element, localTime, tracks });

	const { x: displayScaleX, y: displayScaleY } = viewport.getDisplayScale();
	// The field edits the typed text; CSS shows it in the clip's case, as the canvas draws it.
	const textParams = buildTextLayoutParamsFromElement({ element, asTyped: true });
	const textCase = element.params.textCase === "upper" ? "uppercase" : element.params.textCase === "lower" ? "lowercase" : undefined;
	const shown: TextElement = { ...element, params: { ...element.params, content } };
	const measured = measureTextElement({ element: shown, canvasHeight: canvasSize.height, localTime, ctx: getTextMeasurementContext() });
	// The field is over the drawn text, which its alignment puts to one side of its place.
	const { maxWidth, offsetY = 0 } = measured.block;
	// One kept inside a width wraps where the drawn one does: a caption at its own limit, a fitted text at the width it got.
	const captionWidth = element.caption ? textNumber(element, "caption.maxWidth", 0, localTime) : 0;
	const wrapWidth = captionWidth > 0 ? captionWidth : !element.caption && readTextFit(element.params) ? maxWidth : undefined;
	const fieldWidth = wrapWidth ?? maxWidth;
	const toSide = { left: fieldWidth / 2, center: 0, right: -fieldWidth / 2 }[measured.textAlign];
	// Turned and then scaled, as the canvas draws a text.
	const angle = (transform.rotate * Math.PI) / 180;
	const position = {
		x: transform.position.x + (toSide * Math.cos(angle) - offsetY * Math.sin(angle)) * transform.scaleX,
		y: transform.position.y + (toSide * Math.sin(angle) + offsetY * Math.cos(angle)) * transform.scaleY,
	};
	const { x: posX, y: posY } = viewport.positionToOverlay({ positionX: position.x, positionY: position.y });

	/** Through the clips it is in, each with a place, size and turn of its own. */
	const through = (frames: TextInside["frames"]): TextPlace => {
		const { middle, right, down } = placeInside(frames, canvasSize, position, transform);
		const shown = (way: { x: number; y: number }) => ({ x: way.x * displayScaleX, y: way.y * displayScaleY });
		return { ...viewport.canvasToOverlay({ canvasX: middle.x, canvasY: middle.y }), right: shown(right), down: shown(down) };
	};
	const place = inside ? through(inside.frames) : placeGiven;

	const lineHeight = textParams.lineHeight ?? DEFAULTS.text.lineHeight;
	const { lineHeightPx, fontSizeRatio } = measured;

	const bg = buildTextBackgroundFromElement({ element });
	// Text in 3D has no background box and no underline.
	const solid = is3dText(element);
	const hasBackground =
		!solid && bg.enabled && bg.color && bg.color !== "transparent";
	const canvasPaddingX = hasBackground
		? (bg.paddingX ?? DEFAULTS.text.background.paddingX) * fontSizeRatio
		: 0;
	const canvasPaddingY = hasBackground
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
				className="cursor-text select-text outline-none"
				style={{
					whiteSpace: wrapWidth === undefined ? "pre" : "pre-wrap",
					// As a caption leaves no word alone on its last line (the browser's way of it, which is nearly the same).
					textWrapStyle: element.caption && element.params["caption.noOrphan"] !== false ? "pretty" : undefined,
					wordSpacing: element.caption ? `${textNumber(element, "caption.wordSpacing", 0, localTime)}em` : undefined,
					wordBreak: "keep-all",
					// A word wider than the limit keeps its line: in a field, the browser would break it.
					overflowWrap: "normal",
					width: wrapWidth === undefined ? "max-content" : wrapWidth + 2 * canvasPaddingX + 1,
					fontSize: measured.scaledFontSize,
					fontFamily: textParams.fontFamily,
					fontWeight: textParams.fontWeight === "bold" ? "bold" : "normal",
					fontStyle: textParams.fontStyle === "italic" ? "italic" : "normal",
					textAlign: textParams.textAlign,
					letterSpacing: `${measured.letterSpacing}px`,
					textTransform: textCase,
					lineHeight,
					// The canvas draws the text and its background as they are typed: the field over it shows neither.
					color: "transparent",
					caretColor:
						typeof element.params.color === "string"
							? element.params.color
							: "#ffffff",
					minHeight: lineHeightPx,
					textDecoration: (!solid && textParams.textDecoration) || "none",
					padding: hasBackground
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
