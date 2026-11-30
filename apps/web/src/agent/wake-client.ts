// When the editor reads the workspace for agent work (drafts, frame and export requests, change
// requests). With the server's wake stream open, it reads when woken, on focus, and every 15 s as a
// safety net (its reads also keep a render job it owns alive). Without the stream, or while it has
// work in flight or is not ready, it reads every 2 s as before.
export type WakeKind = "draft" | "frames" | "changes" | "export";

/** Reads while the stream is down or work is in flight. */
export const POLL_MS = 2000;
/** Reads while the stream is up and nothing is in flight: a missed wake waits at most this long. */
export const SAFETY_MS = 15_000;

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
	now?: () => number;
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
		read, projectId, onProjectChange, busy, now = Date.now,
		EventSourceImpl = typeof EventSource === "undefined" ? null : EventSource,
		setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
		target = typeof window === "undefined" ? undefined : window,
		doc = typeof document === "undefined" ? undefined : document,
	} = options;
	let source: EventSourceLike | null = null;
	let sourceProject: string | null = null;
	let timer: unknown;
	let stopped = false;
	let lastRead = -Infinity;

	const connected = () => source !== null && source.readyState === OPEN;
	const readNow = (kinds: WakeKind[] = KINDS) => {
		for (const kind of kinds) read[kind]();
		if (kinds === KINDS) lastRead = now();
	};
	/** Every 2 s: reads when the stream is down, work is in flight, or the safety read is due. */
	const tick = () => {
		if (!connected() || busy() || now() - lastRead >= SAFETY_MS) readNow();
		schedule();
	};
	const schedule = () => {
		clearTimer(timer);
		if (!stopped) timer = setTimer(tick, POLL_MS);
	};

	/** Opens the stream of the open project; false when it was open already. */
	const connect = () => {
		const id = projectId();
		if (id === sourceProject) return false;
		source?.close();
		source = null;
		sourceProject = id;
		if (!id || !EventSourceImpl) return true;
		const next = new EventSourceImpl(`/api/agent/wake?projectId=${encodeURIComponent(id)}`);
		source = next;
		// Anything written while the stream was down is read once it is up.
		next.onopen = () => readNow();
		next.addEventListener("wake", (event) => {
			let kind: unknown;
			try {
				kind = (JSON.parse(String(event.data)) as { kind?: unknown })?.kind;
			} catch {
				return;
			}
			if (typeof kind === "string" && (KINDS as string[]).includes(kind)) readNow([kind as WakeKind]);
		});
		return true;
	};

	const onFocus = () => readNow();
	const onVisible = () => { if (doc?.visibilityState === "visible") readNow(); };
	const offProject = onProjectChange(connect);
	target?.addEventListener("focus", onFocus);
	doc?.addEventListener("visibilitychange", onVisible);
	connect();
	schedule();
	return () => {
		stopped = true;
		clearTimer(timer);
		offProject();
		target?.removeEventListener("focus", onFocus);
		doc?.removeEventListener("visibilitychange", onVisible);
		source?.close();
		source = null;
	};
}
