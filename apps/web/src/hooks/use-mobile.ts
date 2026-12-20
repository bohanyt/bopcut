import { useSyncExternalStore } from "react";
import { isPhoneLayout, PHONE_LAYOUT_QUERY } from "@/timeline/components/layout";

const subscribeTo = (query: string) => (onChange: () => void): (() => void) => {
	if (typeof window.matchMedia !== "function") {
		window.addEventListener("resize", onChange);
		return () => window.removeEventListener("resize", onChange);
	}
	const mql = window.matchMedia(query);
	mql.addEventListener("change", onChange);
	return () => mql.removeEventListener("change", onChange);
};
const subscribe = subscribeTo(PHONE_LAYOUT_QUERY);

/**
 * The editor's phone layout: a narrow window, or a phone held sideways (it follows a rotation). Read on the
 * first render already, so a phone does not mount the desktop layout (and its preview) first, then swap.
 */
export function useIsMobile(): boolean {
	return useSyncExternalStore(subscribe, isPhoneLayout, () => false);
}

const NARROW = 640;
const subscribeNarrow = subscribeTo(`(width < ${NARROW}px)`);
const isNarrow = () => window.innerWidth < NARROW;

/** A window as narrow as a phone held upright: nothing of some size fits beside a control in it. */
export function useIsNarrow(): boolean {
	return useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
}
