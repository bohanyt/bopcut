export function getPlatformSpecialKey(): string {
	return isAppleDevice() ? "⌘" : "Ctrl";
}

export function getPlatformAlternateKey(): string {
	return isAppleDevice() ? "⌥" : "Alt";
}

export function isAppleDevice(): boolean {
	return /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform);
}

/** A touch screen as its main pointer (a phone or tablet), now. */
export function isCoarsePointer(): boolean {
	return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}
