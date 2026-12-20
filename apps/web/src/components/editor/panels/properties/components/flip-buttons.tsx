"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { FlipHorizontalIcon } from "@hugeicons/core-free-icons";
import { withoutCarried } from "@/attach/follow";
import { Button } from "@/components/ui/button";
import { flipUpdates, type FlipAxis } from "@/editing/flip";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TimelineElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";

/**
 * Two buttons under Scale: mirror the clip left to right, or top to bottom. With several clips selected, all of them
 * (those it is selected with, locked ones left out), as one Undo step. A clip that follows another one selected goes
 * along with it, so only the one it follows is mirrored.
 */
export function FlipButtons({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();

	const flip = (axis: FlipAxis) => {
		const selected = editor.selection.getSelectedElements();
		const refs = selected.some(({ elementId }) => elementId === element.id) ? selected : [{ trackId, elementId: element.id }];
		const { tracks } = editor.scenes.getActiveScene();
		const free = new Set(withoutCarried(refs, tracks).map(({ elementId }) => elementId));
		const clips = editor.timeline.getElementsWithTracks({ elements: [...refs] })
			.filter(({ track, element: clip }) => free.has(clip.id) && !isLockedElement(track, clip))
			.map(({ track, element: clip }) => ({ trackId: track.id, element: clip }));
		const updates = flipUpdates(clips, axis);
		if (updates.length) editor.timeline.updateElements({ updates });
	};

	return (
		<div role="group" aria-label={t("properties.flip")} className="flex items-center gap-1">
			<Button type="button" variant="ghost" size="icon" title={t("properties.flipHorizontal")} aria-label={t("properties.flipHorizontal")} onClick={() => flip("x")}>
				<HugeiconsIcon icon={FlipHorizontalIcon} />
			</Button>
			<Button type="button" variant="ghost" size="icon" title={t("properties.flipVertical")} aria-label={t("properties.flipVertical")} onClick={() => flip("y")}>
				<HugeiconsIcon icon={FlipHorizontalIcon} className="rotate-90" />
			</Button>
		</div>
	);
}
