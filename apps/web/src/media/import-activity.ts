/**
 * Media files being read or converted for an import (see processing). While one is, closing the tab
 * asks first (see save-manager): a long conversion would be lost.
 */
let active = 0;
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) listener();
}

/** Marks a file as being imported; call the returned function once it is done (calling it again does nothing). */
export function beginMediaImport(): () => void {
	active++;
	notify();
	let ended = false;
	return () => {
		if (ended) return;
		ended = true;
		active--;
		notify();
	};
}

export function isMediaImportActive(): boolean {
	return active > 0;
}

/** Notified when an import of a file starts or ends. */
export function subscribeMediaImports(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
