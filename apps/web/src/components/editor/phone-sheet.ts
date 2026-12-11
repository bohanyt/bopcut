/**
 * Whether a press or focus outside the phone's Aset/Properti sheet leaves it open. One in the preview
 * (`data-phone-preview`) does, so the preview stays live beside the sheet (play, move a caption, see a
 * change land); so does one in a menu or popover the preview opened, which shows outside it. A press
 * elsewhere closes it, except one that opens a menu (the project menu): that menu opens above the sheet.
 */
export function keepsPhoneSheetOpen(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest("[data-phone-preview], [data-radix-popper-content-wrapper]") !== null;
}
