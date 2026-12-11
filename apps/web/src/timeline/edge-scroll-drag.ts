import { useSyncExternalStore } from "react";

/**
 * A drag that runs inside one clip (a keyframe) and scrolls the timeline at its edges: the timeline
 * reads its pointer from here, as it does for the drags it runs itself (clips, trims, bookmarks).
 */
type PointerX = () => number | null;

let current: PointerX | null = null;
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) listener();
}

/** The drag's pointer, from now until the returned function is called (calling it again does nothing). */
export function startEdgeScrollDrag(getPointerX: PointerX): () => void {
	current = getPointerX;
	notify();
	return () => {
		if (current !== getPointerX) return;
		current = null;
		notify();
	};
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** The pointer of the drag running inside a clip, or null when none runs. */
export function currentEdgeScrollDrag(): PointerX | null {
	return current;
}

export function useEdgeScrollDrag(): PointerX | null {
	return useSyncExternalStore(subscribe, currentEdgeScrollDrag, () => null);
}
