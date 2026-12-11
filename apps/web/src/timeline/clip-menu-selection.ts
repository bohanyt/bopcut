import type { ElementRef } from "@/timeline/types";

interface MenuSelection {
	getSelectedElements(): ElementRef[];
	setSelectedElements(args: { elements: ElementRef[] }): void;
}

/**
 * A clip's menu acts on the selected clips. A right click selects the clip under it before its menu opens
 * (`element-interaction-controller`), but a finger's long press opens the menu on a clip that is not selected,
 * so Split, Copy or Delete would act on the clips selected before. Opening the menu selects its clip the same
 * way: alone, unless it is already part of the selection, which then stays as it is. Keyframes or mask points
 * selected on it are let go, so the menu's actions act on the clips (setting the same clips wakes no listener).
 */
export function selectClipForMenu(selection: MenuSelection, ref: ElementRef): void {
	const selected = selection.getSelectedElements();
	if (selected.some((item) => item.trackId === ref.trackId && item.elementId === ref.elementId)) {
		selection.setSelectedElements({ elements: selected });
		return;
	}
	selection.setSelectedElements({ elements: [ref] });
}

/**
 * A clip menu's `onOpenChange`: opening selects the clip (`selectClipForMenu`), unless a keyframe mark opened it.
 * That menu acts on the keyframe selection, which selecting the clip would clear.
 */
export function selectClipOnMenuOpen({
	open,
	forKeyframes,
	selection,
	ref,
}: {
	open: boolean;
	forKeyframes: boolean;
	selection: MenuSelection;
	ref: ElementRef;
}): void {
	if (open && !forKeyframes) selectClipForMenu(selection, ref);
}
