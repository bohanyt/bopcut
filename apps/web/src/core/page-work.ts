/**
 * Work the page does that is lost when it closes: a file read, converted or saved for Media (see
 * processing and media-manager), an export an agent asked for (see bridge-export). While any runs,
 * closing the tab asks first (see save-manager).
 */
let active = 0;
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) listener();
}

/** Marks work as running; call the returned function once it ends (calling it again does nothing). */
export function beginPageWork(): () => void {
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

export function isPageWorkActive(): boolean {
	return active > 0;
}

/** Notified when such work starts or ends. */
export function subscribePageWork(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
