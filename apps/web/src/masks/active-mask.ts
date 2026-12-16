// Which of a clip's masks a person is working on: the one open in the Masks tab, with its handles in the preview.
import { drawnMasks } from "@/masks/modes";
import type { Mask } from "@/masks/types";
import type { MaskRef } from "@/selection/editor-selection";

/**
 * The mask last worked on that the clip still has, so a mask that is removed (or whose adding is undone)
 * gives way to the one before it, and comes back with Undo. On a clip not worked on yet, the first one drawn.
 */
export function activeMaskOf<T extends Mask>({ elementId, masks, recent }: { elementId: string; masks: readonly T[]; recent: readonly MaskRef[] }): T | undefined {
	for (const ref of recent) {
		const mask = ref.elementId === elementId && masks.find(({ id }) => id === ref.maskId);
		if (mask) return mask;
	}
	return masks[drawnMasks(masks)[0]?.index ?? 0];
}
