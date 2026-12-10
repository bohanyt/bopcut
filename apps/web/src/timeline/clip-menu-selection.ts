import type { ElementRef } from "@/timeline/types";

interface MenuSelection {
	getSelectedElements(): ElementRef[];
	setSelectedElements(args: { elements: ElementRef[] }): void;
}

/**
 * A clip's menu acts on the selected clips. A right click selects the clip under it before its menu opens
 * (`element-interaction-controller`), but a finger's long press opens the menu on a clip that is not selected,
 * so Split, Copy or Delete would act on the clips selected before. Opening the menu selects its clip the same
 * way: alone, unless it is already part of the selection, which then stays as it is.
 */
export function selectClipForMenu(selection: MenuSelection, ref: ElementRef): void {
	const selected = selection.getSelectedElements();
	if (selected.some((item) => item.trackId === ref.trackId && item.elementId === ref.elementId)) return;
	selection.setSelectedElements({ elements: [ref] });
}
