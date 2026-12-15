// The editor's side of live sync. While a project is open and the server syncs (BOPENCUT_LIVE_SYNC=1),
// the tab listens to the project's events and applies other tabs' timeline changes as they come, and
// its own saves go out "based on" the last event it applied, so the server merges them with changes
// it has not seen yet. Changes it makes itself come back as its own events and are only counted. When
// the stored timeline has to be read again, this tab's unsaved changes go back on top of it.
import { applyOps, decodeSyncJson, diffScenes, isSyncedOp, mergeNoteLists, sameValue, type TimelineOp } from "./ops";
import { setSyncSaveHook } from "./save-hook";
import { forwardTabStreamEvents, tabStreamClosed, tabStreamOpened } from "@/agent/tab-stream";
import type { Bookmark, TScene } from "@/timeline/types";

/** What the sync client needs from the editor. */
export type SyncEditor = {
	getScenes(): TScene[];
	/** Puts the timeline in place without an Undo step and without logging it as this person's edit. */
	setScenes(scenes: TScene[]): void;
	/** While a clip is dragged or trimmed, other tabs' changes wait. */
	isBusy(): boolean;
	/** This tab has changes that are not saved yet. */
	hasUnsaved(): boolean;
	/** Reads the stored timeline (after a reset, or when a change of this tab was refused); null when it cannot be read or the project is no longer open. */
	readStored(): Promise<TScene[] | null>;
	/**
	 * Puts the stored timeline read again in place of this tab's, or `kept` when that differs from it:
	 * the stored timeline with this tab's unsaved changes back on top, as this tab's edit (saved as usual).
	 * Undo starts over, as its steps refer to the timeline replaced.
	 */
	showReloaded(stored: TScene[], kept: TScene[]): void;
	/** Another tab renamed the project: shows the stored `name`, unless this tab's name is no longer `was`. */
	followName?(name: string, was: unknown): void;
	/** Another tab changed the project's settings: shows the stored ones, unless this tab's are no longer `was`. */
	followSettings?(settings: Record<string, unknown>, was: unknown): void;
	/** A note this tab changed was changed by another writer at the same time: theirs, stored first, shows. */
	notesOverridden?(): void;
};

type SyncEvent = { seq: number; tab?: string; ops?: TimelineOp[]; reset?: true };
type Refused = { index: number; reason: string; current?: unknown; op: TimelineOp };

type EventSourceLike = { onmessage: ((event: { data: string }) => void) | null; addEventListener(type: string, listener: (event: { data?: string }) => void): void; close(): void };

export type SyncSession = {
	projectId: string;
	tab: string;
	/** The last event whose changes this tab has. */
	seq: number;
	stop(): void;
};

const newTab = () => globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 24);

/** The session of the project this tab syncs (one at a time). */
let current: SyncSession | null = null;
/** The last event whose changes this tab has for the project, or null while it does not sync it. */
export const syncSeqOf = (projectId: string) => (current?.projectId === projectId ? current.seq : null);

/** Projects whose live-sync stream is open in this tab (it also carries the tab's wake-ups). */
const openStreams = new Set<string>();
/** Whether this tab's live-sync stream for the project is open now. */
export const isSyncStreamOpen = (projectId: string) => openStreams.has(projectId);

/**
 * Starts syncing the open project, or does nothing when the server does not sync. The returned
 * session stops it; only one project syncs at a time.
 */
export async function startProjectSync(projectId: string, editor: SyncEditor, {
	fetchImpl = fetch,
	openEvents = (url: string) => new EventSource(url) as unknown as EventSourceLike,
	retryMs = 200,
}: { fetchImpl?: typeof fetch; openEvents?: (url: string) => EventSourceLike; retryMs?: number } = {}): Promise<SyncSession | null> {
	const head = await fetchImpl(`/api/sync/${encodeURIComponent(projectId)}/head`, { cache: "no-store" })
		.then((response) => (response.ok ? response.json() : null), () => null) as { seq?: number; enabled?: boolean } | null;
	if (!head?.enabled || typeof head.seq !== "number") {
		// No live sync for this project: the tab holds its own wake-up stream instead (agent/wake-client.ts).
		if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId, open: false, synced: false } }));
		return null;
	}

	let stopped = false;
	let reloading: Promise<void> | null = null;
	const pending: SyncEvent[] = [];
	const session: SyncSession = { projectId, tab: newTab(), seq: head.seq, stop: () => {} };
	current = session;
	/**
	 * The stored timeline after event `seq`, as this tab took it in: every event goes on it, also the ones
	 * the editor already has (its own, or those a save's answer brought), so the difference to the editor's
	 * timeline is what this tab changed and the server does not have yet. Null when the stored timeline
	 * could not be read again.
	 */
	let known: { seq: number; scenes: TScene[] } | null = { seq: head.seq, scenes: editor.getScenes() };

	const reload = () => {
		reloading ??= (async () => {
			try {
				// The head first: an event committed between the two reads is then applied again after the
				// timeline (a no-op where the timeline has it), never skipped.
				const latest = await fetchImpl(`/api/sync/${encodeURIComponent(projectId)}/head`, { cache: "no-store" })
					.then((response) => response.json())
					.catch(() => null) as { seq?: number } | null;
				const stored = await editor.readStored();
				if (stored && !stopped) {
					// This tab's unsaved changes, counted now (edits made during the read count too), back on top
					// of the stored timeline where they still apply; a value changed there as well keeps the stored one.
					const mine = known && editor.hasUnsaved() ? diffScenes(known.scenes, editor.getScenes()).filter(isSyncedOp) : [];
					editor.showReloaded(stored, mine.length ? applyOps(stored, mine, { notes: "keep-current" }).scenes : stored);
				}
				if (typeof latest?.seq === "number") session.seq = latest.seq;
				known = stored ? { seq: session.seq, scenes: stored } : null;
			} finally {
				reloading = null;
				// Events that came while it read wait for no further event.
				drain();
			}
		})();
		return reloading;
	};

	/** Applies waiting events in order; while a gesture runs, tries again a moment later. */
	const drain = () => {
		if (stopped || reloading) return;
		if (pending.length && editor.isBusy()) {
			setTimeout(drain, retryMs);
			return;
		}
		while (pending.length) {
			const event = pending.shift()!;
			// A reset leaves it as it was: this tab's unsaved changes are counted from it once the timeline is read again.
			if (known && event.seq > known.seq && !event.reset) {
				const next = event.ops?.length ? applyOps(known.scenes, event.ops, { notes: "take-op" }) : null;
				// The stored timeline takes every event as it was accepted: one that does not fit shows this copy
				// is not it (the editor's timeline was older than the number it started from). A reload then
				// shows the stored timeline as it is rather than count a difference from a wrong copy.
				known = next?.conflicts.length ? null : { seq: event.seq, scenes: next?.scenes ?? known.scenes };
			}
			if (event.seq <= session.seq) continue;
			if (event.reset) {
				pending.length = 0;
				void reload();
				return;
			}
			if (event.tab !== session.tab && event.ops?.length) {
				// A change this tab also made, and has not saved yet, keeps this tab's value; its save then
				// decides, so both tabs end the same. Notes merge note by note: this tab's unsaved Keep stays
				// next to another writer's reply, as the server merges them.
				const scenes = editor.getScenes();
				const { scenes: next, notesLost } = applyOps(scenes, event.ops, { notes: "take-op" });
				if (next !== scenes) editor.setScenes(next);
				if (notesLost) editor.notesOverridden?.();
			}
			session.seq = event.seq;
		}
	};

	const source = openEvents(`/api/sync/${encodeURIComponent(projectId)}/events?after=${session.seq}&tab=${session.tab}`);
	source.onmessage = (message) => {
		try {
			pending.push(decodeSyncJson<SyncEvent>(message.data));
		} catch {
			return;
		}
		drain();
	};
	source.addEventListener("reload", () => void reload());
	forwardTabStreamEvents(source, projectId);
	// Wake-ups for agent work ride on this stream (see agent/wake-client.ts), so the tab holds one stream.
	const announce = (open: boolean) => {
		if (open) openStreams.add(projectId);
		else openStreams.delete(projectId);
		// Other features' events for this tab come on it too (agent/tab-stream.ts).
		if (open) tabStreamOpened({ projectId, tab: session.tab });
		else tabStreamClosed({ projectId, tab: session.tab });
		if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId, open } }));
	};
	source.addEventListener("open", () => announce(true));
	source.addEventListener("error", () => announce(false));
	source.addEventListener("tabs", (event) => {
		if (typeof window === "undefined" || !event.data) return;
		try {
			window.dispatchEvent(new CustomEvent("bopcut:tabs", { detail: { projectId, count: (JSON.parse(event.data) as { count?: unknown }).count } }));
		} catch {
			// A malformed event is left out.
		}
	});
	source.addEventListener("wake", (event) => {
		if (typeof window === "undefined" || !event.data) return;
		try {
			window.dispatchEvent(new CustomEvent("bopcut:wake", { detail: { projectId, kind: (JSON.parse(event.data) as { kind?: unknown }).kind } }));
		} catch {
			// A malformed event is left out.
		}
	});
	// An AI app working on this project (MCP): the editor's indicator shows it at once.
	source.addEventListener("presence", (event) => {
		if (typeof window === "undefined" || !event.data) return;
		try {
			window.dispatchEvent(new CustomEvent("bopcut:ai-presence", { detail: { projectId, activity: JSON.parse(event.data) } }));
		} catch {
			// A malformed event is left out.
		}
	});

	setSyncSaveHook({
		headers: (id) => (id === projectId && !stopped ? { "x-sync-base": String(session.seq), "x-sync-tab": session.tab } : null),
		saved: (id, body) => {
			if (id !== projectId || stopped) return;
			let answer: { sync?: { seq?: number; refused?: Refused[]; missed?: SyncEvent[]; notes?: { sceneId: string; sent: unknown; stored: unknown }[]; notesLost?: number; project?: { name?: unknown; was?: unknown; settings?: unknown; settingsWas?: unknown } } } | null = null;
			try {
				answer = decodeSyncJson(body);
			} catch {
				return;
			}
			const sync = answer?.sync;
			if (!sync || typeof sync.seq !== "number") return;
			// Events this tab already applied while the save was on its way (drain): its later changes sit on them.
			const seen = session.seq;
			if (typeof sync.project?.name === "string") editor.followName?.(sync.project.name, sync.project.was);
			const settings = sync.project?.settings;
			if (settings && typeof settings === "object" && !Array.isArray(settings)) editor.followSettings?.(settings as Record<string, unknown>, sync.project?.settingsWas);
			// Other tabs' changes this save was merged with, then the fields someone changed first (their
			// value shows again). A refused change of anything else reads the timeline again.
			const ops: TimelineOp[] = (sync.missed ?? []).filter((event) => event.seq > session.seq && event.ops).flatMap((event) => event.ops!);
			const scenes = editor.getScenes();
			let next = applyOps(scenes, ops).scenes;
			let notesLost = (sync.notesLost ?? 0) > 0;
			const corrections: TimelineOp[] = [];
			// A refused notes list comes back in `notes` below, with this tab's later changes on top.
			const refusedNotes = ({ op, reason }: { op: TimelineOp; reason: string }) => op.op === "scene.set" && op.field === "bookmarks" && !reason.startsWith("no such");
			if ((sync.refused ?? []).some(refusedNotes)) notesLost = true;
			for (const refusal of sync.refused ?? []) {
				const { op, current, reason } = refusal;
				if (refusedNotes(refusal)) continue;
				if ((op.op === "element.set" || op.op === "track.set" || op.op === "scene.set") && !reason.startsWith("no such")) corrections.push({ ...op, from: op.to, to: current });
				else {
					// Read again, the tab shows the stored notes: a change of its own among them is gone.
					if (notesLost) editor.notesOverridden?.();
					session.seq = Math.max(session.seq, sync.seq);
					return void reload();
				}
			}
			// A field this tab changed again since this save keeps its new value; its own save decides it.
			next = applyOps(next, corrections).scenes;
			// Scenes whose stored notes are not the ones this save carried (merged, changed by another writer,
			// or refused): the stored list, with what this tab changed since the save on top, so the tab holds
			// what the server holds and its next save neither removes nor reverts anything. A missed notes
			// change applied above is in the stored list too, and one skipped above (this tab changed the
			// list since) is merged here.
			// The base is what the save sent, with the other writers' notes changes this tab had already taken
			// in meanwhile (as drain took them), so a change made on top of one of those is not taken for a
			// conflict with it.
			const taken = (sync.missed ?? []).filter((event) => event.seq <= seen && event.ops).flatMap((event) => event.ops!);
			for (const { sceneId, sent, stored } of sync.notes ?? []) {
				const index = next.findIndex((scene) => scene.id === sceneId);
				if (index < 0 || !Array.isArray(stored)) continue;
				const local = next[index].bookmarks;
				let base: unknown = sent;
				for (const op of taken) {
					if (op.op === "scene.set" && op.field === "bookmarks" && op.sceneId === sceneId) base = mergeNoteLists({ base: op.from, mine: base, theirs: op.to })?.notes ?? op.to;
				}
				const merged = mergeNoteLists({ base, mine: local, theirs: stored });
				if (merged ? merged.lost > 0 : !sameValue(local, base)) notesLost = true;
				const notes = (merged?.notes ?? stored) as Bookmark[];
				if (!sameValue(local, notes)) next = next.with(index, { ...next[index], bookmarks: notes });
			}
			if (next !== scenes) editor.setScenes(next);
			if (notesLost) editor.notesOverridden?.();
			session.seq = Math.max(session.seq, sync.seq);
		},
		reload: (id) => {
			if (id === projectId && !stopped) void reload();
		},
		reloading: (id) => id === projectId && !stopped && reloading !== null,
	});

	session.stop = () => {
		if (stopped) return;
		stopped = true;
		if (current === session) current = null;
		source.close();
		announce(false);
		setSyncSaveHook(null);
	};
	return session;
}
