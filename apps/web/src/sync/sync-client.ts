// The editor's side of live sync. While a project is open and the server syncs (BOPENCUT_LIVE_SYNC=1),
// the tab listens to the project's events and applies other tabs' timeline changes as they come, and
// its own saves go out "based on" the last event it applied, so the server merges them with changes
// it has not seen yet. Changes it makes itself come back as its own events and are only counted.
import { applyOps, decodeSyncJson, type TimelineOp } from "./ops";
import { setSyncSaveHook } from "./save-hook";
import type { TScene } from "@/timeline/types";

/** What the sync client needs from the editor. */
export type SyncEditor = {
	getScenes(): TScene[];
	/** Puts the timeline in place without an Undo step and without logging it as this person's edit. */
	setScenes(scenes: TScene[]): void;
	/** While a clip is dragged or trimmed, other tabs' changes wait. */
	isBusy(): boolean;
	/** Reads the stored timeline again (after a reset, or when a change of this tab was refused). */
	reload(): Promise<void>;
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
	if (!head?.enabled || typeof head.seq !== "number") return null;

	let stopped = false;
	let reloading: Promise<void> | null = null;
	const pending: SyncEvent[] = [];
	const session: SyncSession = { projectId, tab: newTab(), seq: head.seq, stop: () => {} };

	const reload = () => {
		reloading ??= (async () => {
			try {
				await editor.reload();
				const latest = await fetchImpl(`/api/sync/${encodeURIComponent(projectId)}/head`, { cache: "no-store" }).then((response) => response.json(), () => null) as { seq?: number } | null;
				if (typeof latest?.seq === "number") session.seq = latest.seq;
			} finally {
				reloading = null;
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
			if (event.seq <= session.seq) continue;
			if (event.reset) {
				pending.length = 0;
				void reload();
				return;
			}
			if (event.tab !== session.tab && event.ops?.length) {
				// A change this tab also made, and has not saved yet, keeps this tab's value; its save then
				// decides, so both tabs end the same.
				const scenes = editor.getScenes();
				const next = applyOps(scenes, event.ops).scenes;
				if (next !== scenes) editor.setScenes(next);
			}
			session.seq = event.seq;
		}
	};

	const source = openEvents(`/api/sync/${encodeURIComponent(projectId)}/events?after=${session.seq}`);
	source.onmessage = (message) => {
		try {
			pending.push(decodeSyncJson<SyncEvent>(message.data));
		} catch {
			return;
		}
		drain();
	};
	source.addEventListener("reload", () => void reload());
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
			let answer: { sync?: { seq?: number; refused?: Refused[]; missed?: SyncEvent[] } } | null = null;
			try {
				answer = decodeSyncJson(body);
			} catch {
				return;
			}
			const sync = answer?.sync;
			if (!sync || typeof sync.seq !== "number") return;
			// Other tabs' changes this save was merged with, then the fields someone changed first (their
			// value shows again). A refused change of anything else reads the timeline again.
			const ops: TimelineOp[] = (sync.missed ?? []).filter((event) => event.seq > session.seq && event.ops).flatMap((event) => event.ops!);
			const scenes = editor.getScenes();
			let next = applyOps(scenes, ops).scenes;
			const corrections: TimelineOp[] = [];
			for (const { op, current, reason } of sync.refused ?? []) {
				if ((op.op === "element.set" || op.op === "track.set" || op.op === "scene.set") && !reason.startsWith("no such")) corrections.push({ ...op, from: op.to, to: current });
				else {
					session.seq = Math.max(session.seq, sync.seq);
					return void reload();
				}
			}
			next = applyOps(next, corrections, { check: false }).scenes;
			if (next !== scenes) editor.setScenes(next);
			session.seq = Math.max(session.seq, sync.seq);
		},
		reload: (id) => {
			if (id === projectId && !stopped) void reload();
		},
	});

	session.stop = () => {
		if (stopped) return;
		stopped = true;
		source.close();
		setSyncSaveHook(null);
	};
	return session;
}
