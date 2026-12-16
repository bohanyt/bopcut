// How a running video conversion is getting on, for the import's toast, and a section fetched from a link,
// for the Add from link dialog. The page names its job with an id (CONVERT_ID_HEADER, FETCH_ID_HEADER) and
// listens on `GET /api/agent/video-convert?progress=<id>` or `GET /api/agent/retrieve?progress=<id>`, an
// event stream: the server sends each change as it happens, nothing polls.

import { secondsLeftAtPace } from "@/utils/time-left";

export const CONVERT_ID_HEADER = "X-Bopencut-Convert-Id";
export const FETCH_ID_HEADER = "X-Bopencut-Fetch-Id";

export type ConvertProgress =
	/** Behind another conversion: they run one at a time. */
	| { stage: "waiting" }
	/** Encoding: the share of the video written (null before FFmpeg reports), and the seconds still needed. */
	| { stage: "converting"; fraction: number | null; secondsLeft: number | null };

/**
 * Fetching a section of an online video: the share of it written (null before FFmpeg reports a time), the
 * seconds still needed, and the bytes written so far (null before FFmpeg reports them).
 */
export type FetchProgress = { stage: "fetching"; fraction: number | null; secondsLeft: number | null; bytes: number | null };

export type JobProgress = ConvertProgress | FetchProgress;

type Entry = {
	state: JobProgress | null;
	listeners: Set<(event: { state: JobProgress } | { done: true }) => void>;
	active: boolean;
};

const entries = new Map<string, Entry>();
const VALID_ID = /^[\w-]{8,64}$/;
/** Changes closer together than this are sent as one (the last). */
const REPORT_EVERY_MS = 500;

function entryOf(id: string): Entry {
	let entry = entries.get(id);
	if (!entry) {
		entry = { state: null, listeners: new Set(), active: false };
		entries.set(id, entry);
	}
	return entry;
}

function forgetIfUnused(id: string, entry: Entry): void {
	if (!entry.active && entry.listeners.size === 0 && entries.get(id) === entry) entries.delete(id);
}

/** Reports one job's progress to whoever listens; a request without a valid id reports to no one. */
export function progressReporter(id: string | null, now: () => number = Date.now): { report(state: JobProgress): void; finish(): void } {
	if (!id || !VALID_ID.test(id)) return { report() {}, finish() {} };
	const entry = entryOf(id);
	entry.active = true;
	let sentAt = -Infinity;
	let pending: ReturnType<typeof setTimeout> | undefined;
	const send = () => {
		pending = undefined;
		sentAt = now();
		const state = entry.state;
		if (state) for (const listener of entry.listeners) listener({ state });
	};
	return {
		report(state) {
			const changedStage = entry.state?.stage !== state.stage;
			entry.state = state;
			if (changedStage || now() - sentAt >= REPORT_EVERY_MS) {
				clearTimeout(pending);
				send();
			} else {
				pending ??= setTimeout(send, REPORT_EVERY_MS - (now() - sentAt));
			}
		},
		finish() {
			// A change still held back is sent first: the last state comes before done.
			if (pending) {
				clearTimeout(pending);
				send();
			}
			entry.active = false;
			for (const listener of entry.listeners) listener({ done: true });
			forgetIfUnused(id, entry);
		},
	};
}

/**
 * Turns FFmpeg's `-progress` output (key=value lines, a block per report) into progress: `onSeconds` gets
 * the seconds of output written, at each report. `onReport` is called as each report ends, also the ones
 * before the first frame is written, whose time is N/A, with the bytes written (null when N/A). Feed it the
 * output as it comes, in any pieces; lines that are not progress (a tool's messages) are passed over.
 */
export function ffmpegProgressReader(onSeconds: (seconds: number) => void, onReport?: (report: { bytes: number | null }) => void): (text: string) => void {
	let rest = "";
	let bytes: number | null = null;
	return (text) => {
		const lines = (rest + text).split(/\r?\n/);
		rest = lines.pop() ?? "";
		for (const line of lines) {
			// out_time_ms is microseconds too, in every FFmpeg that prints it.
			const time = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
			const size = /^total_size=(\d+)$/.exec(line.trim());
			if (time) onSeconds(Number(time[1]) / 1e6);
			else if (size) bytes = Number(size[1]);
			else if (line.trim().startsWith("progress=")) {
				onReport?.({ bytes });
				bytes = null;
			}
		}
	};
}

/** A line of FFmpeg's `-progress` output (`key=value`; `bitrate= 883.3kbits/s` has a space), not a message. */
export const isProgressLine = (line: string) => /^\s*[\w.]+=\s*\S*\s*$/.test(line);

/**
 * The seconds a conversion still needs at the pace it kept since it started: null until it has run 2 s
 * and written 2%, and from 99% on (the file is being finished).
 */
export function secondsLeft({ elapsedMs, fraction }: { elapsedMs: number; fraction: number }): number | null {
	return secondsLeftAtPace({ elapsedMs, done: fraction, fraction });
}

/** `GET /api/agent/video-convert?progress=<id>` or `/api/agent/retrieve?progress=<id>`: the job's progress events, then `done`. */
export function handleConvertProgress(request: Request, { pingMs = 15_000 }: { pingMs?: number } = {}): Response {
	const id = new URL(request.url).searchParams.get("progress") ?? "";
	if (!VALID_ID.test(id)) return Response.json({ error: "progress needs a job id" }, { status: 400 });
	const entry = entryOf(id);
	const encoder = new TextEncoder();
	let output: ReadableStreamDefaultController<Uint8Array> | undefined;
	let ping: ReturnType<typeof setInterval> | undefined;
	let closed = false;
	const listener: Parameters<Entry["listeners"]["add"]>[0] = (event) => {
		if ("done" in event) {
			send("event: done\ndata: {}\n\n");
			stop();
		} else send(`event: progress\ndata: ${JSON.stringify(event.state)}\n\n`);
	};
	const stop = () => {
		if (closed) return;
		closed = true;
		clearInterval(ping);
		entry.listeners.delete(listener);
		forgetIfUnused(id, entry);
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
			entry.listeners.add(listener);
			if (entry.state) listener({ state: entry.state });
			ping = setInterval(() => send(": ping\n\n"), pingMs);
			request.signal.addEventListener("abort", stop, { once: true });
			if (request.signal.aborted) stop();
		},
		cancel: stop,
	});
	return new Response(stream, {
		headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" },
	});
}

/** For tests: how many conversions are known (running or listened to). */
export function progressEntries(): number {
	return entries.size;
}
