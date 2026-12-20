import { useCallback, useEffect, useRef } from "react";
import { create } from "zustand";
import { useCommittedRef } from "@/hooks/use-committed-ref";

/**
 * Whether a press or focus outside the phone's Aset/Properti sheet leaves it open. One in the preview
 * (`data-phone-preview`) does, so the preview stays live beside the sheet (play, move a caption, see a
 * change land); so does one in a menu or popover the preview opened, which shows outside it. Elsewhere
 * (the header) the sheet closes: at once, or for a header menu that opens above it, when that menu closes.
 * A dialog that asks about what the sheet is doing (`data-keeps-phone-sheet`) leaves it open under it.
 * A press on something that went away with it (the layer over the preview that a clip is picked on) leaves
 * it open too: where that was is not known any more.
 */
export function keepsPhoneSheetOpen(target: EventTarget | null): boolean {
	return target instanceof Element && (!target.isConnected || target.closest("[data-phone-preview], [data-radix-popper-content-wrapper], [data-keeps-phone-sheet]") !== null);
}

/** Marks the history entry an open sheet added (same address as the editor), for a reload on it. */
const SHEET_ENTRY = "bopcutSheet";
const LAYERS = "[data-radix-popper-content-wrapper], [role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']";

/**
 * The sheet's entry this page added, by its address, until a traversal (Back, Forward) leaves it. Kept
 * here rather than read from the entry: the router rewrites an entry's state on a refresh.
 */
let pushed: { href: string } | null = null;
/** A Back taking the sheet's entry off, until its popstate arrives (half a second at most). */
let pendingBack: Promise<boolean> | null = null;
let watchingTraversals = false;

function pushSheetEntry(): void {
	window.history.pushState({ [SHEET_ENTRY]: true }, "");
	pushed = { href: window.location.href };
	if (watchingTraversals) return;
	watchingTraversals = true;
	// Added before any sheet's own handler, so that one runs after it and can put the entry back.
	window.addEventListener("popstate", () => { pushed = null; });
}

/** Whether the current entry is the sheet's that this page added (not one the router has since moved off). */
function onPushedEntry(): boolean {
	if (pushed && pushed.href !== window.location.href) pushed = null;
	return pushed !== null;
}

/** One Back that takes the sheet's entry off. Settles on its popstate (true) or after half a second (false); a second call shares it. */
function takeSheetEntryOff(): Promise<boolean> {
	pendingBack ??= new Promise<boolean>((resolve) => {
		const done = (arrived: boolean) => {
			window.removeEventListener("popstate", onPop);
			clearTimeout(timer);
			pendingBack = null;
			resolve(arrived);
		};
		const onPop = () => done(true);
		const timer = setTimeout(() => done(false), 500);
		window.addEventListener("popstate", onPop);
		window.history.back();
	});
	return pendingBack;
}

/**
 * The open menus, popovers and dialogs shown above the sheet, that Escape closes (they show in portals).
 * A layer opened before the sheet does not count, nor one marked `data-keeps-on-escape` (a dialog that
 * only its own buttons close, such as Editing elsewhere): Back would never get past it.
 */
export function layersAboveSheet(sheet: Element | null, root: ParentNode = document): Element[] {
	return [...root.querySelectorAll(LAYERS)].filter((layer) =>
		layer !== sheet && !layer.contains(sheet) && !layer.closest("[data-keeps-on-escape]") &&
		(!sheet || (sheet.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0));
}

/**
 * The phone's Back gesture closes what is open on top instead of leaving the editor. Opening the sheet
 * adds a history entry at the same address (the router keeps its own state on it). Back takes it off:
 * a menu or dialog open above the sheet closes first (as Escape would; the sheet keeps its entry), then
 * the sheet. Returns how the sheet's own controls close it: through its entry, so Back afterwards leaves
 * the editor as before; a second tap while that Back is on its way does nothing more.
 *
 * A sheet that goes away without closing (the layout changed, the editor's project went missing) leaves
 * its entry: until the phone layout shows again on it, Back lands on the same editor once. leaveSheetEntry
 * takes it off before the editor is left for another page.
 */
export function useBackClosesSheet({ open, close, sheetRef }: {
	open: boolean;
	close: () => void;
	sheetRef: { current: Element | null };
}): () => void {
	const closeRef = useCommittedRef(close);
	const checked = useRef(false);
	// The phone layout shows on an entry of a sheet that is not open. Once per mount, also when the effect runs twice.
	useEffect(() => {
		if (checked.current || open) return;
		checked.current = true;
		// The layout came back: the entry goes, so Back does not seem to do nothing once.
		if (onPushedEntry()) void takeSheetEntryOff();
		// The page was reloaded on it: going back would load the editor again (that entry is the old page's),
		// so it stays, unmarked.
		else if ((window.history.state as Record<string, unknown> | null)?.[SHEET_ENTRY] === true) {
			const state = { ...(window.history.state as Record<string, unknown>) };
			delete state[SHEET_ENTRY];
			window.history.replaceState(state, "");
		}
	}, [open]);
	useEffect(() => {
		if (!open) return;
		checked.current = true;
		pushSheetEntry();
		const onPop = () => {
			// A Back of the sheet's own (its controls, leaving the editor) closes it whatever is open.
			if (!pendingBack && layersAboveSheet(sheetRef.current).length > 0) {
				document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				pushSheetEntry();
				return;
			}
			closeRef.current();
		};
		window.addEventListener("popstate", onPop);
		return () => window.removeEventListener("popstate", onPop);
	}, [open, closeRef, sheetRef]);
	return useCallback(() => {
		if (!onPushedEntry()) return closeRef.current();
		// Its popstate closes the sheet; if none comes, it closes anyway.
		void takeSheetEntryOff().then((arrived) => { if (!arrived) closeRef.current(); });
	}, [closeRef]);
}

/**
 * Before the editor is left for another page with the sheet open: its entry goes first, so Back from
 * that page lands on the editor once, not twice. Settles at once without one.
 */
export async function leaveSheetEntry(): Promise<void> {
	if (onPushedEntry()) await takeSheetEntryOff();
}

export type PhoneSheet = "assets" | "properties";

/**
 * The phone layout's sheet: the panel it shows, or null when closed. A store, so a tool outside the
 * sheet (a quick tool on the timeline's strip) can open the panel it leads to.
 */
export const usePhoneSheet = create<{ sheet: PhoneSheet | null; setSheet: (sheet: PhoneSheet | null) => void }>()((set) => ({
	sheet: null,
	setSheet: (sheet) => set({ sheet }),
}));
