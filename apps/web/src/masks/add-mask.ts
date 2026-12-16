// A new mask on a clip, after the ones it has: shown while the menu is open, and added when it is chosen.
import type { EditorCore } from "@/core";
import { buildDefaultMaskInstance } from "@/masks";
import type { Mask, MaskType } from "@/masks/types";
import type { MaskableElement } from "@/timeline";

type NewMask = { editor: EditorCore; element: MaskableElement; trackId: string; maskType: MaskType; elementSize?: { width: number; height: number } };

/** Shows the clip with the new mask, without an Undo step. Only a clip's first mask is stored without a mode. */
export function previewNewMask({ editor, element, trackId, maskType, elementSize }: NewMask): Mask {
	const masks = element.masks ?? [];
	const built = buildDefaultMaskInstance({ maskType, elementSize });
	const added: Mask = masks.length > 0 ? { ...built, mode: "add" } : built;
	editor.timeline.previewElements({
		updates: [{ trackId, elementId: element.id, updates: { masks: [...masks, added] } as Partial<MaskableElement> }],
	});
	return added;
}

/** Adds the mask as one Undo step and makes it the one being worked on. */
export function addMask(request: NewMask): void {
	const { editor, element } = request;
	const added = previewNewMask(request);
	// A locked clip takes no preview, and so no mask.
	const taken = editor.timeline.isPreviewActive();
	editor.timeline.commitPreview();
	if (taken) editor.selection.setActiveMask({ elementId: element.id, maskId: added.id });
}
