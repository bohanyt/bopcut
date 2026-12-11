import { useSyncExternalStore } from "react";
import { isPhoneLayout, PHONE_LAYOUT_QUERY } from "@/timeline/components/layout";

function subscribe(onChange: () => void): () => void {
	if (typeof window.matchMedia !== "function") {
		window.addEventListener("resize", onChange);
		return () => window.removeEventListener("resize", onChange);
	}
	const mql = window.matchMedia(PHONE_LAYOUT_QUERY);
	mql.addEventListener("change", onChange);
	return () => mql.removeEventListener("change", onChange);
}

/**
 * The editor's phone layout: a narrow window, or a phone held sideways (it follows a rotation). Read on the
 * first render already, so a phone does not mount the desktop layout (and its preview) first, then swap.
 */
export function useIsMobile(): boolean {
	return useSyncExternalStore(subscribe, isPhoneLayout, () => false);
}
