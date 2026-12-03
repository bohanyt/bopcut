// The one long-lived stream an editor tab holds to the editor's server: its own wake stream, or the
// live-sync stream that carries the wake-ups. A browser keeps only six connections per server for all
// its tabs, so other features do not open streams of their own: the server sends them named events on
// this one, finding it by the project and the stream's tab id (see agent/wake-server.ts `tabChannel`).

/** The stream that is open now: the project it is for and the tab id the server knows it by. */
export type TabStream = { projectId: string; tab: string };

let current: TabStream | null = null;
const streamListeners = new Set<(stream: TabStream | null) => void>();
const messageListeners = new Set<(projectId: string, event: string, data: unknown) => void>();

/** The tab's stream that is open now, or null. */
export const currentTabStream = (): TabStream | null => current;

/**
 * A stream opened (again). Every open is told, also for the same tab id: after a reconnect the server
 * knows the stream anew, so what rode on the old one is set up again.
 */
export function tabStreamOpened(stream: TabStream): void {
	current = { ...stream };
	for (const listener of [...streamListeners]) listener(current);
}

/** A stream closed or broke: only the one that is open now counts (another may have taken over). */
export function tabStreamClosed(stream: TabStream): void {
	if (current?.projectId !== stream.projectId || current.tab !== stream.tab) return;
	current = null;
	for (const listener of [...streamListeners]) listener(null);
}

/** A named event that came on the stream of `projectId`. */
export function tabStreamMessage(projectId: string, event: string, data: unknown): void {
	for (const listener of [...messageListeners]) listener(projectId, event, data);
}

/** Calls `listener` when the tab's stream opens (also again) or closes; returns the unsubscribe. */
export function onTabStream(listener: (stream: TabStream | null) => void): () => void {
	streamListeners.add(listener);
	return () => streamListeners.delete(listener);
}

/** Calls `listener` for each named event on the tab's stream; returns the unsubscribe. */
export function onTabStreamMessage(listener: (projectId: string, event: string, data: unknown) => void): () => void {
	messageListeners.add(listener);
	return () => messageListeners.delete(listener);
}

/** The named events other features send on the stream (the wake and sync clients forward these). */
export const TAB_STREAM_EVENTS = ["proxies"] as const;

/** Forwards the stream's named events of `TAB_STREAM_EVENTS` for `projectId`. */
export function forwardTabStreamEvents(
	source: { addEventListener(type: string, listener: (event: { data?: unknown }) => void): void },
	projectId: string,
): void {
	for (const name of TAB_STREAM_EVENTS) {
		source.addEventListener(name, (event) => {
			if (typeof event.data !== "string") return;
			let data: unknown;
			try {
				data = JSON.parse(event.data);
			} catch {
				return; // A malformed event is left out.
			}
			tabStreamMessage(projectId, name, data);
		});
	}
}

/** A new id for a tab's stream. */
export const newStreamTab = (): string => globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 24);
