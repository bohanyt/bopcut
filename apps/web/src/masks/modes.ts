// What each mask of a clip does to what the masks before it leave of the clip.
import type { StaticMessageKey } from "@/i18n/translate";
import type { Mask, MaskMode } from "@/masks/types";

/**
 * `add` shows its shape as well, `subtract` cuts it out, `intersect` keeps only what lies in it too. The
 * first mask that counts leaves its shape (with `subtract` all but its shape). `none` is kept and not drawn.
 */
export const MASK_MODES: readonly MaskMode[] = ["add", "subtract", "intersect", "none"];

export const MASK_MODE_NAMES: Record<MaskMode, StaticMessageKey> = {
	add: "properties.maskMode.add", subtract: "properties.maskMode.subtract", intersect: "properties.maskMode.intersect", none: "properties.maskMode.none",
};

export const MASK_MODE_HINTS: Record<MaskMode, StaticMessageKey> = {
	add: "properties.maskModeHint.add", subtract: "properties.maskModeHint.subtract", intersect: "properties.maskModeHint.intersect", none: "properties.maskModeHint.none",
};

/**
 * The mode of a clip's mask at `index`. One stored without a mode is from when only a clip's first mask was
 * drawn: that one still shows its shape, and any further one is still not drawn.
 */
export const maskMode = (mask: Pick<Mask, "mode">, index: number): MaskMode => mask.mode ?? (index === 0 ? "add" : "none");

/** The masks with the one at `index` a place earlier (`by` -1) or later (1). Each keeps what it does, wherever it ends up. */
export function moveMask({ masks, index, by }: { masks: readonly Mask[]; index: number; by: -1 | 1 }): Mask[] {
	// One stored without a mode is read by its place, so it gets the mode it had there.
	const moved = masks.map((mask, at): Mask => (mask.mode ? mask : { ...mask, mode: maskMode(mask, at) }));
	if (!moved[index] || !moved[index + by]) return [...masks];
	[moved[index], moved[index + by]] = [moved[index + by], moved[index]];
	return moved;
}

/** The masks that cut a clip, in order, each with its mode and its place in the clip's list. */
export function drawnMasks(masks: readonly Mask[] | undefined): { mask: Mask; mode: Exclude<MaskMode, "none">; index: number }[] {
	return (masks ?? []).flatMap((mask, index) => {
		const mode = maskMode(mask, index);
		return mode === "none" ? [] : [{ mask, mode, index }];
	});
}
