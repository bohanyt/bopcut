// Frames are drawn one at a time (the WASM compositor and its textures are shared). A frame that is
// aborted unwinds at its next check and lets the next one go; one whose work never settles (a decode
// that hangs, the case the export stall guard is for) would hold every later frame, the preview
// included, until a reload. After this long aborted, it stops holding them.
export const HUNG_FRAME_MS = 5_000;

/**
 * Settles when `task` does, or once `signal` has been aborted for `hungMs` (whichever comes first): what
 * the next frame waits for. Cleans up after itself, so a long export adds nothing per frame.
 */
export function frameSlot(task: Promise<unknown>, signal: AbortSignal, hungMs = HUNG_FRAME_MS): Promise<void> {
	return new Promise<void>((resolve) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const hung = () => { timer = setTimeout(resolve, hungMs); };
		const done = () => {
			signal.removeEventListener("abort", hung);
			clearTimeout(timer);
			resolve();
		};
		signal.addEventListener("abort", hung, { once: true });
		if (signal.aborted) hung();
		task.then(done, done);
	});
}
