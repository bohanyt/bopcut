// The one long-lived stream an editor tab holds to the editor's server: its own wake stream, or the
// live-sync stream that carries the wake-ups. A browser keeps only six connections per server for all
// its tabs, so other features do not open streams of their own: the server sends them named events on
// this one, finding it by the project and the stream's tab id (see agent/wake-server.ts `tabChannel`).

import { isProjectMode, type ProjectMode } from "@/project/types";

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

/**
 * The named events other features send on the stream (the wake and sync clients forward these):
 * `project` says the open project was renamed or deleted elsewhere (see `ProjectStreamEvent`);
 * `release` asks the tab that edits the project to save and let another tab edit it (editing-client.ts);
 * `blender` brings a model saved in Blender, or a scene sent from it (editing/open-in-blender.ts);
 * `candidates` says the agent proposed footage or moments, to read again (candidates/waiting.ts);
 * `speech-key` says an agent needs a speech-to-text key to hear a recording (accounts/speech-key-dialog.tsx);
 * `words` says an agent got the words of a recording, to show them (recording/take-words.ts);
 * `hidden-export` says whether an export runs in the hidden browser (preview-use.ts).
 */
export const TAB_STREAM_EVENTS = ["proxies", "project", "release", "blender", "candidates", "words", "speech-key", "hidden-export"] as const;

/**
 * The open project changed on disk elsewhere (another tab or device, the project list, an agent):
 * deleted, or renamed, or given another mode (`mode`, null for none, in place of `modeWas`). A rename says the stored name it replaced (`was`: a tab renamed since keeps its
 * own), the stored revision it replaced and the one it wrote, and whether the name and mode are all that changed
 * (`nameOnly`), so a tab whose saves were based on the replaced copy goes on from the renamed one
 * instead of meeting a conflict.
 */
export type ProjectStreamEvent =
	| { deleted: true }
	| { name: string; was: string | null; revision: string; previous: string; nameOnly: boolean; mode?: ProjectMode | null; modeWas?: ProjectMode | null };

/** The `project` event's data, or null when it is not one. */
export function readProjectStreamEvent(data: unknown): ProjectStreamEvent | null {
	if (typeof data !== "object" || data === null) return null;
	const event = data as Record<string, unknown>;
	if (event.deleted === true) return { deleted: true };
	if (typeof event.name !== "string" || typeof event.revision !== "string" || typeof event.previous !== "string") return null;
	return {
		name: event.name,
		was: typeof event.was === "string" ? event.was : null,
		revision: event.revision,
		previous: event.previous,
		nameOnly: event.nameOnly === true,
		...("mode" in event && { mode: isProjectMode(event.mode) ? event.mode : null, modeWas: isProjectMode(event.modeWas) ? event.modeWas : null }),
	};
}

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
