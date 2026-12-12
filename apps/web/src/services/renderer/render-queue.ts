import { EXPORT_STALL_MS } from "@/export/stall";

// Frames are drawn one at a time (the WASM compositor and its textures are shared). A frame that is
// aborted unwinds at its next check and lets the next one go; one whose work never settles (a decode
// that hangs, the case the export stall guard is for) would hold every later frame, the preview
// included, until a reload. After it has run this long aborted, it stops holding them: the next frame
// then draws while the hung one still waits (it throws at its next check, after its own await).
export const HUNG_FRAME_MS = 5_000;

/**
 * How long a frame no caller can abort (a snapshot: a saved or copied frame, the agent's frames, a
 * compound's thumbnails) may draw before it is taken as hung, so it does not hold every later frame, the
 * preview included, for good. An export's frame queued behind it times its step from when it was
 * queued (EXPORT_STALL_MS): the hung frame lets go `HUNG_FRAME_MS` after this, and the export's frame
 * still has as long again to draw before its step runs out. Tests shorten it.
 */
export const frameLimits = { unwatchedMs: EXPORT_STALL_MS - 2 * HUNG_FRAME_MS };

/** What a frame no caller can abort fails with once it has drawn too long. */
export const frameTookTooLong = (ms: number) => `The frame did not finish drawing in ${Math.round(ms / 1000)} s`;

/**
 * The signal a frame runs with: the caller's, or for a frame without one, a deadline whose clock runs
 * from `start` (the frame's turn) to `stop`, so the wait in the queue does not count.
 */
export function frameDeadline(signal: AbortSignal | undefined, ms = frameLimits.unwatchedMs) {
	if (signal) return { signal, start: () => {}, stop: () => {} };
	const deadline = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		signal: deadline.signal,
		start: () => {
			timer = setTimeout(() => deadline.abort(new Error(frameTookTooLong(ms))), ms);
		},
		stop: () => clearTimeout(timer),
	};
}

/**
 * Settles when `task` does, or once the frame is running (`running`) and `signal` has been aborted for
 * `hungMs` (whichever comes first): what the next frame waits for. A frame still waiting its turn holds
 * nothing, so its abort starts no clock. Cleans up after itself, so a long export adds nothing per frame.
 */
export function frameSlot(
	task: Promise<unknown>,
	signal: AbortSignal,
	{ running = Promise.resolve(), hungMs = HUNG_FRAME_MS }: { running?: Promise<void>; hungMs?: number } = {},
): Promise<void> {
	return new Promise<void>((resolve) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let settled = false;
		const hung = () => {
			void running.then(() => {
				if (!settled) timer = setTimeout(resolve, hungMs);
			});
		};
		const done = () => {
			settled = true;
			signal.removeEventListener("abort", hung);
			clearTimeout(timer);
			resolve();
		};
		signal.addEventListener("abort", hung, { once: true });
		if (signal.aborted) hung();
		task.then(done, done);
	});
}

/**
 * A queue of frames drawn one at a time: each runs once the one before it settles, or has hung aborted
 * (see frameSlot). `frame` is the whole frame, cleanup included.
 */
export function createFrameQueue({ hungMs = HUNG_FRAME_MS }: { hungMs?: number } = {}) {
	let last: Promise<void> = Promise.resolve();
	return function enqueue<T>(frame: () => Promise<T>, signal: AbortSignal): Promise<T> {
		let started = () => {};
		const running = new Promise<void>((resolve) => { started = resolve; });
		const task = last.then(() => {
			started();
			return frame();
		});
		last = frameSlot(task, signal, { running, hungMs });
		return task;
	};
}
