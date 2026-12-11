import { useCallback, useEffect, useRef } from "react";
import { useCommittedRef } from "@/hooks/use-committed-ref";

/**
 * Whether a press or focus outside the phone's Aset/Properti sheet leaves it open. One in the preview
 * (`data-phone-preview`) does, so the preview stays live beside the sheet (play, move a caption, see a
 * change land); so does one in a menu or popover the preview opened, which shows outside it. Elsewhere
 * (the header) the sheet closes: at once, or for a header menu that opens above it, when that menu closes.
 */
export function keepsPhoneSheetOpen(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest("[data-phone-preview], [data-radix-popper-content-wrapper]") !== null;
}

/** Marks the history entry an open sheet added (same address as the editor). */
const SHEET_ENTRY = "bopcutSheet";
const isSheetEntry = () => typeof window !== "undefined" && (window.history.state as Record<string, unknown> | null)?.[SHEET_ENTRY] === true;
/** The sheet's entry is being taken off on purpose (its own controls, leaving the editor): Back's checks are skipped. */
let leaving = false;

/** An open menu, popover or dialog other than the sheet (they show in portals): Back closes the topmost of them first. */
function layerAboveSheet(sheet: Element | null): boolean {
	return [...document.querySelectorAll("[data-radix-popper-content-wrapper], [role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']")]
		.some((layer) => layer !== sheet && !layer.contains(sheet));
}

/**
 * The phone's Back gesture closes what is open on top instead of leaving the editor. Opening the sheet
 * adds a history entry at the same address (the router keeps its own state on it). Back takes it off:
 * a menu or dialog open above the sheet closes first (as Escape would; the sheet keeps its entry), then
 * the sheet. Returns how the sheet's own controls close it: through its entry, so Back afterwards leaves
 * the editor as before. A sheet that goes away without closing (the layout changed, the editor was left)
 * leaves its entry; it is taken off when the sheet's layout shows again (see below), and leaveSheetEntry
 * takes it off before the editor is left.
 */
export function useBackClosesSheet({ open, close, sheetRef }: {
	open: boolean;
	close: () => void;
	sheetRef: { current: Element | null };
}): () => void {
	const closeRef = useCommittedRef(close);
	const checked = useRef(false);
	// An entry of a sheet that is not open (the page was reloaded on it, or the phone layout came back):
	// Back would seem to do nothing once, so it goes. Once per mount, also when the effect runs twice.
	useEffect(() => {
		if (checked.current) return;
		checked.current = true;
		if (!open && isSheetEntry()) window.history.back();
	}, [open]);
	useEffect(() => {
		if (!open) return;
		window.history.pushState({ [SHEET_ENTRY]: true }, "");
		const onPop = () => {
			if (!leaving && layerAboveSheet(sheetRef.current)) {
				document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				window.history.pushState({ [SHEET_ENTRY]: true }, "");
				return;
			}
			leaving = false;
			closeRef.current();
		};
		window.addEventListener("popstate", onPop);
		return () => window.removeEventListener("popstate", onPop);
	}, [open, closeRef, sheetRef]);
	return useCallback(() => {
		if (!isSheetEntry()) return closeRef.current();
		// Its popstate closes the sheet.
		leaving = true;
		window.history.back();
	}, [closeRef]);
}

/**
 * Before the editor is left for another page with the sheet open: its entry goes first, so Back from
 * that page does not land on the same editor again. Settles at once without one.
 */
export function leaveSheetEntry(): Promise<void> {
	if (!isSheetEntry()) return Promise.resolve();
	return new Promise((resolve) => {
		const done = () => {
			window.removeEventListener("popstate", done);
			clearTimeout(timer);
			leaving = false;
			resolve();
		};
		const timer = setTimeout(done, 500);
		window.addEventListener("popstate", done);
		leaving = true;
		window.history.back();
	});
}
