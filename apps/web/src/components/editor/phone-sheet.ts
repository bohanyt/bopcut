/**
 * Whether a press or focus outside the phone's Aset/Properti sheet leaves it open. One in the preview
 * (`data-phone-preview`) does, so the preview stays live beside the sheet (play, move a caption, see a
 * change land); so does one in a menu or popover the preview opened, which shows outside it. Elsewhere
 * (the header) the sheet closes: at once, or for a header menu that opens above it, when that menu closes.
 */
export function keepsPhoneSheetOpen(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest("[data-phone-preview], [data-radix-popper-content-wrapper]") !== null;
}
