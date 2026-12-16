// When the editor reads the workspace for agent work (drafts, frame and export requests, change
// requests). With the server's wake stream open, it reads when woken, on focus, and every 15 s as a
// safety net (its reads also keep a render job it owns alive). Without the stream, or while it has
// work in flight or is not ready, it reads every 2 s as before. Work that came while the editor could
// not take it (a save under way, a drag) is read again on the first tick after that.
import { forwardTabStreamEvents, newStreamTab, tabStreamClosed, tabStreamOpened } from "./tab-stream";

export type WakeKind = "draft" | "frames" | "changes" | "export";

/** Reads while the stream is down or work is in flight. */
export const POLL_MS = 2000;
/** Reads while the stream is up and nothing is in flight: a missed wake waits at most this long. */
export const SAFETY_MS = 15_000;
/** How long a newly open project waits for its live-sync stream before holding a wake stream of its own. */
export const SYNC_GRACE_MS = 2500;

type EventSourceLike = {
	onopen: ((event: Event) => void) | null;
	onerror: ((event: Event) => void) | null;
	readyState: number;
	addEventListener(type: string, listener: (event: MessageEvent) => void): void;
	close(): void;
};

export type WakeOptions = {
	/** One read of each kind of work. */
	read: Record<WakeKind, () => void>;
	/** The open project, or null. */
	projectId: () => string | null;
	/** Calls `listener` when the open project may have changed; returns the unsubscribe. */
	onProjectChange: (listener: () => void) => () => void;
	/**
	 * True while the editor should keep reading every 2 s (not ready, or work in flight). Asked on the
	 * 2 s tick, when the reads the last tick started have long finished.
	 */
	busy: () => boolean;
	/**
	 * True while a read would leave the work where it is: `busy`, or the person is dragging. What the tab
	 * was woken for then is read again on the first 2 s tick after it, not at the safety read.
	 */
	held?: () => boolean;
	/**
	 * How many tabs have the open project open, this one included (sent by the server as it changes),
	 * and the stream id of the tab that edits it: null when none does, undefined when the stream does
	 * not say (live sync, where every tab edits).
	 */
	onTabs?: (count: number, editor?: string | null) => void;
	/**
	 * What this tab is to the server for one editor per project (`as=` on the stream): the stream is
	 * opened again when it changes.
	 */
	mode?: { get(): "editor" | "viewer" | "agent"; subscribe(listener: () => void): () => void };
	/** Whether the project's live-sync stream is open now (it may have opened before this started). */
	syncOpen?: (projectId: string) => boolean;
	now?: () => number;
	/** The id the server knows this tab's stream by (other features' events ride on it: tab-stream.ts). */
	streamTab?: string;
	EventSourceImpl?: (new (url: string) => EventSourceLike) | null;
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (timer: unknown) => void;
	target?: Pick<Window, "addEventListener" | "removeEventListener">;
	doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
};

const KINDS: WakeKind[] = ["draft", "frames", "changes", "export"];
const OPEN = 1;

/** Starts reading for agent work; returns the stop. */
export function startAgentWake(options: WakeOptions): () => void {
	const {
		read, projectId, onProjectChange, busy, held = busy, syncOpen, onTabs, mode, now = Date.now, streamTab = newStreamTab(),
		EventSourceImpl = typeof EventSource === "undefined" ? null : EventSource,
		setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
		target = typeof window === "undefined" ? undefined : window,
		doc = typeof document === "undefined" ? undefined : document,
	} = options;
	let source: EventSourceLike | null = null;
	let sourceProject: string | null = null;
	let sourceMode: string | null = null;
	/** The project whose live-sync stream is open: it carries the wake-ups, and no own stream is needed. */
	let syncProject: string | null = null;
	/** Projects whose live sync is known to be off (no stream will carry their wake-ups). */
	const unsynced = new Set<string>();
	/** The project whose grace for a live-sync stream is running, and its timer. */
	let grace: { id: string; timer: unknown } | null = null;
	let timer: unknown;
	let stopped = false;
	let lastRead = -Infinity;
	/** A wake-up (or a stream that came up) was read while the work was held. */
	let waiting = false;

	/** Closes the own stream; what rode on it hears that it is gone. */
	const closeSource = () => {
		if (source && sourceProject) tabStreamClosed({ projectId: sourceProject, tab: streamTab });
		source?.close();
		source = null;
	};
	const viaSync = () => syncProject !== null && syncProject === projectId();
	const connected = () => viaSync() || (source !== null && source.readyState === OPEN);
	const readNow = (kinds: WakeKind[] = KINDS) => {
		for (const kind of kinds) read[kind]();
		if (kinds === KINDS) lastRead = now();
	};
	/** A read because something may have come, which is read again if it is held now. */
	const readWoken = (kinds?: WakeKind[]) => {
		if (held()) waiting = true;
		readNow(kinds);
	};
	/** Every 2 s: reads when no stream is up, work is in flight or was held, or the safety read is due. */
	const tick = () => {
		const free = waiting && !held();
		if (free) waiting = false;
		if (free || !connected() || busy() || now() - lastRead >= SAFETY_MS) readNow();
		schedule();
	};
	const schedule = () => {
		clearTimer(timer);
		if (!stopped) timer = setTimer(tick, POLL_MS);
	};
	const tabsFor = ({ count, editor }: { count: unknown; editor?: unknown }) => {
		if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return;
		onTabs?.(count, typeof editor === "string" || editor === null ? editor : undefined);
	};
	let tabsProject: string | null = null;
	const wakeFor = (kind: unknown) => {
		if (typeof kind === "string" && (KINDS as string[]).includes(kind)) readWoken([kind as WakeKind]);
	};

	/**
	 * Holds the project's own wake stream, unless its live-sync stream carries the wake-ups: a browser
	 * keeps six connections per server for all its tabs, so a tab holds one long-lived stream, not two.
	 */
	const connect = () => {
		const id = projectId();
		// Another project: only this tab is known to have it open until the server says otherwise.
		if (id !== tabsProject) {
			tabsProject = id;
			onTabs?.(1);
		}
		if (id && syncOpen?.(id)) syncProject = id;
		const want = id && !viaSync() && EventSourceImpl ? id : null;
		const as = mode?.get() ?? null;
		if (want === sourceProject && (!want || as === sourceMode)) return;
		// A project just opened: its live-sync stream, if it syncs, comes in a moment and carries the
		// wake-ups. Until then (or once it is known not to sync) the 2 s reads go on.
		if (want && !unsynced.has(want)) {
			if (grace?.id !== want) {
				if (grace) clearTimer(grace.timer);
				grace = { id: want, timer: setTimer(() => { unsynced.add(want); grace = null; connect(); }, SYNC_GRACE_MS) };
			}
			closeSource();
			sourceProject = null;
			return;
		}
		closeSource();
		sourceProject = want;
		sourceMode = as;
		if (!want || !EventSourceImpl) return;
		const next = new EventSourceImpl(`/api/agent/wake?projectId=${encodeURIComponent(want)}&tab=${streamTab}${as ? `&as=${as}` : ""}`);
		source = next;
		const stream = { projectId: want, tab: streamTab };
		// Anything written while the stream was down is read once it is up.
		next.onopen = () => {
			readWoken();
			if (source === next) tabStreamOpened(stream);
		};
		// It reconnects on its own; until then nothing rides on it.
		next.onerror = () => {
			if (source === next && next.readyState !== OPEN) tabStreamClosed(stream);
		};
		forwardTabStreamEvents(next, want);
		next.addEventListener("wake", (event) => {
			try {
				wakeFor((JSON.parse(String(event.data)) as { kind?: unknown })?.kind);
			} catch {
				// A malformed event is left out.
			}
		});
		next.addEventListener("tabs", (event) => {
			try {
				const data = JSON.parse(String(event.data)) as { count?: unknown; editor?: unknown } | null;
				tabsFor({ count: data?.count, editor: data?.editor });
			} catch {
				// A malformed event is left out.
			}
		});
	};

	/** The live-sync stream opened or closed (sync/sync-client.ts). */
	const onSyncStream = (event: Event) => {
		const detail = (event as CustomEvent<{ projectId?: unknown; open?: unknown; synced?: unknown }>).detail;
		if (typeof detail?.projectId !== "string") return;
		if (grace?.id === detail.projectId) {
			clearTimer(grace.timer);
			grace = null;
		}
		if (detail.open === true) {
			syncProject = detail.projectId;
			unsynced.delete(detail.projectId);
		} else {
			if (syncProject === detail.projectId) syncProject = null;
			// Only the server's "no live sync" means no stream will come; a stream that stopped or broke
			// may come back (a new session, a reconnect), so the grace starts again.
			if (detail.synced === false) unsynced.add(detail.projectId);
		}
		connect();
		if (detail.open === true && viaSync()) readWoken();
	};
	/** The tab count that came on the live-sync stream. */
	const onSyncTabs = (event: Event) => {
		const detail = (event as CustomEvent<{ projectId?: unknown; count?: unknown }>).detail;
		if (detail?.projectId === projectId()) tabsFor({ count: detail.count });
	};
	/** A wake-up that came on the live-sync stream. */
	const onSyncWake = (event: Event) => {
		const detail = (event as CustomEvent<{ projectId?: unknown; kind?: unknown }>).detail;
		if (detail?.projectId === projectId()) wakeFor(detail.kind);
	};

	const onFocus = () => readNow();
	const onVisible = () => { if (doc?.visibilityState === "visible") readNow(); };
	const offProject = onProjectChange(connect);
	const offMode = mode?.subscribe(connect);
	target?.addEventListener("focus", onFocus);
	target?.addEventListener("bopcut:sync-stream", onSyncStream);
	target?.addEventListener("bopcut:wake", onSyncWake);
	target?.addEventListener("bopcut:tabs", onSyncTabs);
	doc?.addEventListener("visibilitychange", onVisible);
	connect();
	schedule();
	return () => {
		stopped = true;
		clearTimer(timer);
		if (grace) clearTimer(grace.timer);
		offProject();
		offMode?.();
		target?.removeEventListener("focus", onFocus);
		target?.removeEventListener("bopcut:sync-stream", onSyncStream);
		target?.removeEventListener("bopcut:wake", onSyncWake);
		target?.removeEventListener("bopcut:tabs", onSyncTabs);
		doc?.removeEventListener("visibilitychange", onVisible);
		closeSource();
	};
}
