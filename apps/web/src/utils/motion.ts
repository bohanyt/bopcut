/** Whether things may move by themselves: not when the person asked for less motion. */
export const motionAllowed = () => typeof window === "undefined" || !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Focus from the keyboard, not from a click. */
export function focusVisible(element: Element): boolean {
	try {
		return element.matches(":focus-visible");
	} catch {
		return false;
	}
}
