// Frames are drawn one at a time (the WASM compositor and its textures are shared). A frame that is
// aborted unwinds at its next check and lets the next one go; one whose work never settles (a decode
// that hangs, the case the export stall guard is for) would hold every later frame, the preview
// included, until a reload. After it has run this long aborted, it stops holding them: the next frame
// then draws while the hung one still waits (it throws at its next check, after its own await).
export const HUNG_FRAME_MS = 5_000;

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
