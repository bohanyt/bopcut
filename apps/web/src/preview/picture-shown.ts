// Tells what draws beside the preview (the angles of a multicam clip) that the picture is on screen while the
// timeline plays. Drawing then, and not on a timer of its own, leaves the picture its time.
const listeners = new Set<() => void>();

/** Calls `listener` after each frame of the picture that playback shows. Returns how to stop. */
export function onPictureShown(listener: () => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

export function pictureShown(): void {
	for (const listener of listeners) listener();
}
