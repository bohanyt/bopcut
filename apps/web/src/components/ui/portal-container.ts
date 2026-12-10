"use client";

import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => {
	document.addEventListener("fullscreenchange", onChange);
	return () => document.removeEventListener("fullscreenchange", onChange);
};

/** The element shown full screen, unless it is a video the browser plays full screen by itself. */
export function fullscreenHost(): HTMLElement | null {
	const element = typeof document === "undefined" ? null : document.fullscreenElement;
	return element && element.tagName !== "VIDEO" ? (element as HTMLElement) : null;
}

/**
 * Where a menu, picker, popover or dialog opens: inside the element shown full screen while there is
 * one (only it is on screen then, so anything opened in the page body would be open but unseen), else
 * the page body. One left open while full screen starts or ends moves there anew: React mounts it
 * again, so a value typed into it and not yet kept is lost.
 */
export function usePortalContainer(): HTMLElement | undefined {
	return useSyncExternalStore(subscribe, fullscreenHost, () => null) ?? undefined;
}
