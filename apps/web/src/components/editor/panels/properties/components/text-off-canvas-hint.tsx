"use client";

import { getElementLocalTime } from "@/animation";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { boundsLeaveCanvas, getElementBounds } from "@/preview/element-bounds";
import type { TextElement } from "@/timeline";

/**
 * One line under a text's content when part of it is outside the canvas. A title is point text and does not
 * wrap, so a long one runs off the edge; only a caption (a text with word timings) wraps at its maximum line
 * width. The layout itself is left as it is.
 */
export function TextOffCanvasHint({ element }: { element: TextElement }) {
	const { t } = useI18n();
	// Bounds change over time only through keyframes; a still text needs no playhead updates.
	const animated = Object.values(element.animations ?? {}).some(Boolean);
	const localTime = useEditor((editor) =>
		animated
			? getElementLocalTime({
					timelineTime: editor.playback.getCurrentTime(),
					elementStartTime: element.startTime,
					elementDuration: element.duration,
				})
			: 0,
	);
	const canvasSize = useEditor((editor) => editor.project.getActiveOrNull()?.settings.canvasSize ?? null);
	if (!canvasSize) return null;
	const bounds = getElementBounds({ element, canvasSize, localTime });
	if (!bounds || !boundsLeaveCanvas({ bounds, canvasSize })) return null;
	return (
		<p role="status" className="px-4 pb-2 text-xs text-amber-600 dark:text-amber-400">
			{t(element.caption ? "properties.captionOffCanvas" : "properties.textOffCanvas")}
		</p>
	);
}
