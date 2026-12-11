import { useEffect } from "react";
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

/**
 * The phone's Back gesture closes the open sheet instead of leaving the editor. Opening it adds a
 * history entry at the same address (the router keeps its own state on it), which Back takes off; the
 * sheet then closes. Closed by its own controls, the sheet takes its entry off again, unless the editor
 * was left for another page meanwhile (that entry is not the sheet's).
 */
export function useBackClosesSheet(open: boolean, close: () => void): void {
	const closeRef = useCommittedRef(close);
	useEffect(() => {
		if (!open) return;
		window.history.pushState({ [SHEET_ENTRY]: true }, "");
		let popped = false;
		const onPop = () => {
			popped = true;
			closeRef.current();
		};
		window.addEventListener("popstate", onPop);
		return () => {
			window.removeEventListener("popstate", onPop);
			if (!popped && (window.history.state as Record<string, unknown> | null)?.[SHEET_ENTRY] === true) window.history.back();
		};
	}, [open, closeRef]);
}
