// Wakes open editor tabs when an agent leaves them work, instead of each tab reading the workspace
// every 2 s. A tab holds one event stream per project (`/api/agent/wake`); the server sends `wake` when a
// request file changes in the workspace (agents may write them themselves: watched) or when it starts
// a render job for that project. An open stream also says the project is open in a tab (presence).
// Kept once per server process (route handlers can load their own copy of a module).
import { type FSWatcher, watch } from "node:fs";
import path from "node:path";
import { isForeignOrigin, isOnThisMachine } from "./origin";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { liveSyncEnabled } from "@/sync/op-log-server";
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
type Tab = {
	projectId: string; wake(kind: WakeKind): void; tabs?(count: number, editor: string | null): void; id?: string; send?(event: string, data: unknown): void;
	/** What the tab is for one-editor-per-project (see `takeEditing`); without it the tab takes no part. */
	mode?: TabMode;
};
/**
 * `editor`: a person's tab that edits, or would if no other tab does. `viewer`: a person's tab that
 * found the project being edited elsewhere (it stays so until it is loaded again). `agent`: the hidden
 * editor that applies drafts while no tab is open; it neither holds a project nor is held off.
 */
export type TabMode = "editor" | "viewer" | "agent";
/** How long **Edit here** waits for the editing tab to save and let go. */
const RELEASE_WAIT_MS = 8000;
/**
 * How long a tab that asked who edits its project counts as opening it: it asks at once, and opens its
 * stream only a few seconds later (it first waits to see whether live sync gives it one).
 */
export const OPENING_MS = 10_000;
type WakeState = {
	tabs: Set<Tab>;
	/** What runs when a tab's stream goes away, for what rides on it (see `tabChannel`). */
	closing?: Map<Tab, Set<() => void>>;
	watcher: FSWatcher | null;
	watched: string | null;
	pending: Set<WakeKind>;
	timer: ReturnType<typeof setTimeout> | null;
	/** The tab that edits each project: its stream id. It keeps the project while its stream reconnects. */
	editors?: Map<string, string>;
	/** What waits for the editing tab of a project to say it saved and let go. */
	releases?: Map<string, Set<(tab: string, saved: boolean) => void>>;
	/** When a tab last said it is opening each project, until its stream opens. */
	opening?: Map<string, number>;
	/** An export runs in the hidden browser. */
	hiddenExport?: boolean;
	/** When a preview on this computer last said it draws, during one. */
	previewAt?: number;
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
	// From here its stream says whether the project is open.
	if (tab.mode !== "agent") state.opening?.delete(tab.projectId);
	// The first person's tab edits the project; a later one finds it taken (and says so to the person).
	if (tab.mode === "editor" && tab.id) {
		const editors = (state.editors ??= new Map());
		const editor = editors.get(tab.projectId);
		if (!editor || editor === tab.id || !hasEditorStream({ projectId: tab.projectId, editor })) editors.set(tab.projectId, tab.id);
	}
	startWatching(workspace);
	announceTabs(tab.projectId);
	if (state.hiddenExport && tab.mode !== "agent") tab.send?.("hidden-export", true);
	return () => {
		if (!state.tabs.delete(tab)) return;
		const closing = state.closing?.get(tab);
		state.closing?.delete(tab);
		for (const listener of closing ?? []) listener();
		// The editing tab keeps the project while its stream reconnects; with no tab left, nobody has it.
		if (![...state.tabs].some((other) => other.projectId === tab.projectId)) state.editors?.delete(tab.projectId);
		announceTabs(tab.projectId);
		if (!state.tabs.size) stopWatching();
	};
}

/** The stream id a tab passes (`tab=`): letters, digits, `_` and `-`. */
export const STREAM_TAB = /^[\w-]{1,64}$/;
const PROJECT_ID = /^[\w-]{1,128}$/;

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

/** Tells every person's tab that an export in the hidden browser started or ended: their previews then say when they draw. */
export function hiddenExport(on: boolean): void {
	if (!!state.hiddenExport === on) return;
	state.hiddenExport = on;
	state.previewAt = undefined;
	for (const tab of state.tabs) if (tab.mode !== "agent") tab.send?.("hidden-export", on);
}

/** A preview that said it draws counts as drawing for this long (it says so every 2.5 s). */
const PREVIEW_MS = 4000;

/** POST preview-use: the preview of a tab draws. One on another device uses that device's graphics. */
export function handlePreviewUse(req: Request): Response {
	if (isOnThisMachine(req)) state.previewAt = Date.now();
	return new Response(null, { status: 204 });
}

/** Whether someone uses a preview on this computer now: an export in the hidden browser then pauses between frames. */
export const previewInUse = (now = Date.now()): boolean => now - (state.previewAt ?? Number.NEGATIVE_INFINITY) < PREVIEW_MS;

/** The open tab that can change the project: the one that edits it, else (with live sync, where every tab edits) the newest. */
function tabThatEdits(projectId: string): Tab | undefined {
	const editor = state.editors?.get(projectId);
	let chosen: Tab | undefined;
	for (const tab of state.tabs) {
		if (tab.projectId !== projectId || !tab.send || tab.mode === "viewer" || tab.mode === "agent") continue;
		chosen = tab;
		if (tab.id && tab.id === editor) break;
	}
	return chosen;
}

/** Sends a named event to one tab of the project that can change it. False when no such tab is open. */
export function tellOneTab({ projectId, event, data }: { projectId: string; event: string; data: unknown }): boolean {
	const tab = tabThatEdits(projectId);
	tab?.send?.(event, data);
	return !!tab;
}

/** The project a tab edits now (with several, the one whose tab opened last), or null. */
export function editedProject(): string | null {
	return [...state.tabs].findLast(({ projectId }) => tabThatEdits(projectId))?.projectId ?? null;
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

/** Tells every tab of the project how many tabs have it open (itself included) and which one edits it. */
function announceTabs(projectId: string) {
	const tabs = [...state.tabs].filter((tab) => tab.projectId === projectId);
	const editor = state.editors?.get(projectId) ?? null;
	for (const tab of tabs) tab.tabs?.(tabs.length, editor);
}

/** Whether the tab that edits the project holds a stream now. */
function hasEditorStream({ projectId, editor }: { projectId: string; editor: string }): boolean {
	for (const tab of state.tabs) if (tab.projectId === projectId && tab.id === editor && tab.mode === "editor") return true;
	return false;
}

/** The stream id of the tab that edits the project and holds its stream now, or null. */
export function editingTab(projectId: string): string | null {
	const editor = state.editors?.get(projectId);
	return editor && hasEditorStream({ projectId, editor }) ? editor : null;
}

/**
 * Whether a person's tab has the project open to edit, or is opening it. Drafts are then for that tab,
 * not for a hidden editor. With live sync every tab edits and hears the others, so it makes no difference there.
 */
export function isPersonsTabOpen(projectId: string): boolean {
	if (liveSyncEnabled()) return false;
	for (const tab of state.tabs) if (tab.projectId === projectId && tab.mode === "editor") return true;
	return isTabOpening(projectId);
}

/** Whether any tab, a hidden editor of an agent too, has the project open now or is opening it. */
export function isProjectOpen(projectId: string): boolean {
	return [...state.tabs].some((tab) => tab.projectId === projectId) || isTabOpening(projectId);
}

/**
 * What a tab that has the project (again) hears about a hidden editor: `agentWorking` while that one
 * finishes a draft (the tab asks `again`, and that answer may take longer), else the `revision` of the saved project. The tab reads the
 * project again when that is not the one it has, as a draft was applied without it.
 */
export type HandOver = (projectId: string, again: boolean) => Promise<{ agentWorking?: true; revision?: string }>;

/** The editing requests of a tab: who edits a project (GET), **Edit here** and its answer (POST). */
export async function handleEditing(req: Request, { handOver }: { handOver?: HandOver } = {}): Promise<Response> {
	if (isForeignOrigin(req) || req.headers.get("sec-fetch-site") === "cross-site") return Response.json(null, { status: 403 });
	const headers = { "Cache-Control": "no-store" };
	if (req.method === "GET") {
		const params = new URL(req.url).searchParams;
		const projectId = params.get("projectId");
		if (!projectId || !PROJECT_ID.test(projectId)) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
		const now = Date.now();
		const opening = (state.opening ??= new Map());
		for (const [id, at] of opening) if (now - at >= OPENING_MS) opening.delete(id);
		// A tab that asks again as its stream came back is open, not opening.
		if (![...state.tabs].some((tab) => tab.projectId === projectId && tab.mode !== "agent" && tab.mode !== "viewer")) opening.set(projectId, now);
		const left = handOver && !liveSyncEnabled() ? await handOver(projectId, params.get("again") === "1").catch((error) => {
			console.error("[agent] Could not hand the project over to its tab:", error);
			return {};
		}) : {};
		return Response.json({ editor: editingTab(projectId), ...left }, { headers });
	}
	// Three short fields.
	const read = await readJsonLimited(req, 64 * 1024);
	const body: unknown = read === TOO_LARGE ? null : read;
	const { action, projectId, tab, force, saved } = (body && typeof body === "object" ? body : {}) as { action?: unknown; projectId?: unknown; tab?: unknown; force?: unknown; saved?: unknown };
	if (typeof projectId !== "string" || !PROJECT_ID.test(projectId) || typeof tab !== "string" || !STREAM_TAB.test(tab)) {
		return Response.json({ error: "Pass a valid projectId and tab" }, { status: 400 });
	}
	if (action === "take") return Response.json(await takeEditing({ projectId, tab, force: force === true }), { headers });
	if (action === "released") {
		editingReleased({ projectId, tab, saved: saved !== false });
		return Response.json({ ok: true }, { headers });
	}
	return Response.json({ error: "Pass action take or released" }, { status: 400 });
}

/**
 * **Edit here**: the tab that edits the project is asked to save and let go (`release` on its stream),
 * and once it has (or its stream is gone, or it did not answer in time) nobody edits the project. The
 * tab that asked then loads the saved project again and, as the next editor's stream to open, edits it.
 * `released` is false when the editing tab did not answer: its last edits may not be on disk. `unsaved`: it
 * answered that it has edits it cannot save, and goes on editing; `force` takes the project all the same.
 */
export async function takeEditing({ projectId, tab, force = false, waitMs = RELEASE_WAIT_MS }: { projectId: string; tab: string; force?: boolean; waitMs?: number }): Promise<{ released: boolean; unsaved?: true }> {
	const editors = (state.editors ??= new Map());
	const editor = editors.get(projectId);
	if (!editor || editor === tab) return { released: true };
	let released = true, unsaved = false;
	const channel = hasEditorStream({ projectId, editor }) ? tabChannel(editor, projectId) : null;
	if (channel) {
		released = await new Promise<boolean>((resolve) => {
			const releases = (state.releases ??= new Map());
			let waiting = releases.get(projectId);
			if (!waiting) releases.set(projectId, (waiting = new Set()));
			const list = waiting;
			let offClose = () => {};
			const done = (value: boolean) => {
				clearTimeout(timer);
				offClose();
				list.delete(onReleased);
				resolve(value);
			};
			const onReleased = (from: string, saved: boolean) => {
				if (from !== editor) return;
				unsaved = !saved;
				done(saved);
			};
			list.add(onReleased);
			const timer = setTimeout(() => done(false), waitMs);
			// A tab that was closed meanwhile saved as it left.
			offClose = channel.onClose(() => done(true));
			channel.send("release", force ? { force } : {});
		});
	}
	if (unsaved && !force) return { released: false, unsaved };
	if (editors.get(projectId) === editor) editors.delete(projectId);
	announceTabs(projectId);
	return { released };
}

/** The editing tab saved and let go, or could not save and did not (its answer to `release`). */
export function editingReleased({ projectId, tab, saved = true }: { projectId: string; tab: string; saved?: boolean }): void {
	for (const listener of [...(state.releases?.get(projectId) ?? [])]) listener(tab, saved);
}

/** Whether a tab of the project holds its wake stream open. */
export function hasWakeStream(projectId: string): boolean {
	// A tab that only shows "being edited elsewhere" does no agent work: it does not count as open.
	for (const tab of state.tabs) if (tab.projectId === projectId && tab.mode !== "viewer") return true;
	return false;
}

/**
 * Whether a tab has just opened the project and will open its stream in a moment. Agent work sent now is
 * for that tab: applied without it, the tab would keep showing the timeline from before.
 */
export const isTabOpening = (projectId: string, now = Date.now()): boolean =>
	now - (state.opening?.get(projectId) ?? -Infinity) < OPENING_MS;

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
	if (!PROJECT_ID.test(projectId)) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const tabId = params.get("tab") ?? undefined;
	if (tabId !== undefined && !STREAM_TAB.test(tabId)) return Response.json({ error: "Pass a valid tab" }, { status: 400 });
	const as = params.get("as");
	// With live sync every tab edits: a tab whose live-sync stream is down for a moment holds this
	// stream meanwhile, and must not be held off by another one.
	const mode: TabMode | undefined = !liveSyncEnabled() && (as === "editor" || as === "viewer" || as === "agent") ? as : undefined;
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
				mode,
				wake: (kind) => send(streamEvent("wake", { kind })),
				// Only a person's tab hears who edits: an older page and the hidden editor take no part.
				tabs: (count, editor) => send(streamEvent("tabs", mode === "editor" || mode === "viewer" ? { count, editor } : { count })),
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
	state.editors?.clear();
	state.releases?.clear();
	state.opening?.clear();
	state.hiddenExport = false;
	state.previewAt = undefined;
}
