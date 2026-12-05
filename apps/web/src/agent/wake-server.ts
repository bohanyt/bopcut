// Wakes open editor tabs when an agent leaves them work, instead of each tab reading the workspace
// every 2 s. A tab holds one event stream per project (`/api/agent/wake`); the server sends `wake` when a
// request file changes in the workspace (agents may write them themselves: watched) or when it starts
// a render job for that project. An open stream also says the project is open in a tab (presence).
// Kept once per server process (route handlers can load their own copy of a module).
import { type FSWatcher, watch } from "node:fs";
import path from "node:path";
import { isForeignOrigin } from "./origin";
import { isDeletedProject } from "@/services/storage/server/project-delete";

export type WakeKind = "draft" | "frames" | "changes" | "export";

/** The workspace files that hold work for the editor, by what they wake. */
const REQUEST_FILES: Record<string, WakeKind> = {
	"draft.json": "draft",
	"frames-request.json": "frames",
	"changes-request.json": "changes",
	"export-request.json": "export",
};
/** File events come in bursts (a write, then a rename): one wake per kind after a short pause. */
const SETTLE_MS = 60;
const PING_MS = 15_000;

/**
 * A tab's open stream. With `id` and `send`, other features send the tab named events on it (see
 * `tabChannel`), so the tab needs no second stream.
 */
type Tab = { projectId: string; wake(kind: WakeKind): void; tabs?(count: number): void; id?: string; send?(event: string, data: unknown): void };
type WakeState = {
	tabs: Set<Tab>;
	/** What runs when a tab's stream goes away, for what rides on it (see `tabChannel`). */
	closing?: Map<Tab, Set<() => void>>;
	watcher: FSWatcher | null;
	watched: string | null;
	pending: Set<WakeKind>;
	timer: ReturnType<typeof setTimeout> | null;
};

const state: WakeState = ((globalThis as { __bopcutWake?: WakeState }).__bopcutWake ??= {
	tabs: new Set(), watcher: null, watched: null, pending: new Set(), timer: null,
});

/** Wakes the tabs of `projectId` (all tabs without one) to read that kind of request now. */
export function wakeTabs(kind: WakeKind, projectId?: string): void {
	for (const tab of state.tabs) if (!projectId || tab.projectId === projectId) tab.wake(kind);
}

/**
 * Adds a tab that hears wakes: its own wake stream, or the live-sync stream it already holds (one
 * long-lived connection per tab: a browser keeps only six per server). Returns the removal.
 */
export function addWakeTab(workspace: string, tab: Tab): () => void {
	state.tabs.add(tab);
	startWatching(workspace);
	announceTabs(tab.projectId);
	return () => {
		if (!state.tabs.delete(tab)) return;
		const closing = state.closing?.get(tab);
		state.closing?.delete(tab);
		for (const listener of closing ?? []) listener();
		announceTabs(tab.projectId);
		if (!state.tabs.size) stopWatching();
	};
}

/** The stream id a tab passes (`tab=`): letters, digits, `_` and `-`. */
export const STREAM_TAB = /^[\w-]{1,64}$/;

/** Sends one tab named events on the stream it already holds, and says when that stream goes away. */
export type TabChannel = {
	send(event: string, data: unknown): void;
	/** Runs `listener` once the stream is gone (at once if it already is); returns the removal. */
	onClose(listener: () => void): () => void;
};

/**
 * The open stream (wake or live sync) of the tab that knows it as `id`, for `projectId`, or null when
 * that tab holds none. One long-lived connection per tab: a feature that pushes to the tab sends on it.
 */
export function tabChannel(id: string, projectId: string): TabChannel | null {
	let found: Tab | undefined;
	// The newest: a stream that reconnects can be known again before the old one's end is seen.
	for (const tab of state.tabs) if (tab.id === id && tab.projectId === projectId && tab.send) found = tab;
	if (!found) return null;
	const tab = found;
	return {
		send: (event, data) => {
			if (state.tabs.has(tab)) tab.send?.(event, data);
		},
		onClose: (listener) => {
			if (!state.tabs.has(tab)) {
				listener();
				return () => {};
			}
			const closing = (state.closing ??= new Map());
			let listeners = closing.get(tab);
			if (!listeners) closing.set(tab, (listeners = new Set()));
			const once = () => listener();
			listeners.add(once);
			return () => {
				listeners.delete(once);
			};
		},
	};
}

/** Sends every open tab of the project a named event on the stream it holds (a rename or delete made elsewhere). */
export function tellProjectTabs(projectId: string, event: string, data: unknown): void {
	for (const tab of state.tabs) if (tab.projectId === projectId) tab.send?.(event, data);
}

/**
 * A tab whose stream (re)connects for a project deleted meanwhile hears it then: a delete made while it
 * was loading the project or while the server was away reached no stream.
 */
export function tellIfDeleted(projectId: string, send: (text: string) => void): void {
	void isDeletedProject(projectId).then((deleted) => {
		if (deleted) send(streamEvent("project", { deleted: true }));
	}, () => {});
}

/** One named event as a stream sends it. */
export const streamEvent = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Tells every tab of the project how many tabs have it open (itself included): who else has it open. */
function announceTabs(projectId: string) {
	const tabs = [...state.tabs].filter((tab) => tab.projectId === projectId);
	for (const tab of tabs) tab.tabs?.(tabs.length);
}

/** Whether a tab of the project holds its wake stream open. */
export function hasWakeStream(projectId: string): boolean {
	for (const tab of state.tabs) if (tab.projectId === projectId) return true;
	return false;
}

/** A file in the workspace changed: a request file wakes the tabs, once per kind after a short pause. Exported for tests. */
export function workspaceFileChanged(name: string | null) {
	const kind = name ? REQUEST_FILES[path.basename(name)] : undefined;
	if (!kind) return;
	state.pending.add(kind);
	state.timer ??= setTimeout(() => {
		state.timer = null;
		const kinds = [...state.pending];
		state.pending.clear();
		// A request file does not say its project without reading it: every tab reads, each for its own.
		for (const each of kinds) wakeTabs(each);
	}, SETTLE_MS);
}

function startWatching(workspace: string) {
	if (state.watcher && state.watched === workspace) return;
	stopWatching();
	try {
		state.watcher = watch(workspace, (_event, name) => workspaceFileChanged(name ? String(name) : null));
		state.watched = workspace;
		// A watch that breaks (the folder was removed) leaves the tabs' slower safety reads.
		state.watcher.on("error", () => stopWatching());
	} catch {
		// No workspace folder yet: the next stream tries again; the tabs' safety reads cover the time between.
		state.watcher = null;
		state.watched = null;
	}
}

function stopWatching() {
	state.watcher?.close();
	state.watcher = null;
	state.watched = null;
}

/** `GET /api/agent/wake?projectId=…`: the event stream of one editor tab. */
export function handleWake(req: Request, workspace: string, { pingMs = PING_MS }: { pingMs?: number } = {}): Response {
	if (isForeignOrigin(req) || req.headers.get("sec-fetch-site") === "cross-site") return Response.json(null, { status: 403 });
	const params = new URL(req.url).searchParams;
	const projectId = params.get("projectId") ?? "";
	if (!/^[\w-]{1,128}$/.test(projectId)) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const tabId = params.get("tab") ?? undefined;
	if (tabId !== undefined && !STREAM_TAB.test(tabId)) return Response.json({ error: "Pass a valid tab" }, { status: 400 });
	const encoder = new TextEncoder();
	let remove: (() => void) | undefined;
	let ping: ReturnType<typeof setInterval> | undefined;
	let closed = false;
	let output: ReadableStreamDefaultController<Uint8Array> | undefined;
	const stop = () => {
		if (closed) return;
		closed = true;
		clearInterval(ping);
		remove?.();
		try { output?.close(); } catch { /* already closed */ }
	};
	const send = (text: string) => {
		if (closed) return;
		try {
			output?.enqueue(encoder.encode(text));
		} catch {
			stop();
		}
	};
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			output = controller;
			remove = addWakeTab(workspace, {
				projectId,
				id: tabId,
				wake: (kind) => send(streamEvent("wake", { kind })),
				tabs: (count) => send(streamEvent("tabs", { count })),
				send: (event, data) => send(streamEvent(event, data)),
			});
			// A dropped stream comes back on its own after a few seconds.
			send("retry: 3000\n\n");
			ping = setInterval(() => send(": ping\n\n"), pingMs);
			req.signal.addEventListener("abort", stop, { once: true });
			if (req.signal.aborted) stop();
			tellIfDeleted(projectId, send);
		},
		cancel: stop,
	});
	return new Response(stream, {
		headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" },
	});
}

/** For tests: forget every tab and stop watching. */
export function resetWake(): void {
	stopWatching();
	if (state.timer) clearTimeout(state.timer);
	state.timer = null;
	state.pending.clear();
	state.tabs.clear();
	state.closing?.clear();
}
