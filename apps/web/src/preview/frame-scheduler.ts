/**
 * How long a frame may draw while a newer one waits before it is given up, and how long it may draw at
 * all. A frame whose work never settles (a decode or a read that hangs) otherwise held the preview, and
 * every frame after it in the render queue, until a reload.
 */
export const PREVIEW_FRAME_SUPERSEDED_MS = 3_000;
export const PREVIEW_FRAME_LIMIT_MS = 15_000;

/**
 * Coalesces paused changes and draws playback ticks without a second running frame loop. Each frame gets
 * its own signal: a frame given up (see PREVIEW_FRAME_SUPERSEDED_MS) is aborted with it, so the render
 * queue lets the frames after it go (see frameSlot), and the next frame starts.
 */
export function createPreviewFrameScheduler({
	render,
	requestFrame,
	cancelFrame,
	shouldRetry,
	supersededMs = PREVIEW_FRAME_SUPERSEDED_MS,
	limitMs = PREVIEW_FRAME_LIMIT_MS,
}: {
	render: (signal: AbortSignal) => Promise<void> | void;
	requestFrame: (callback: () => void) => number;
	cancelFrame: (id: number) => void;
	shouldRetry?: (error: unknown) => boolean;
	supersededMs?: number;
	limitMs?: number;
}) {
	let frame: number | null = null;
	let rendering = false;
	let dirty = false;
	let disposed = false;
	let retried = false;
	/** The frame being drawn: when it started, its time limit, and how to give it up. */
	let drawing: { started: number; timer: ReturnType<typeof setTimeout>; superseded: boolean; giveUp: () => void } | null = null;

	function draw(): void {
		if (disposed) return;
		if (rendering) {
			dirty = true;
			watchSuperseded();
			return;
		}
		dirty = false;
		const controller = new AbortController();
		const task = render(controller.signal);
		if (!task) return;
		rendering = true;
		let finished = false;
		const finish = (retry = false) => {
			if (finished) return;
			finished = true;
			if (drawing) clearTimeout(drawing.timer);
			drawing = null;
			rendering = false;
			if (dirty) {
				queueFrame();
			} else if (retry && !retried) {
				retried = true;
				queueFrame();
			}
		};
		// Given up, it still settles some time later (after its own await): that changes nothing then.
		const giveUp = () => {
			controller.abort(new DOMException("Preview frame given up", "AbortError"));
			finish();
		};
		drawing = { started: performance.now(), timer: setTimeout(giveUp, limitMs), superseded: false, giveUp };
		void task.then(() => finish(), (error) => finish(shouldRetry?.(error)));
	}

	/** A newer frame waits: the one being drawn gets until PREVIEW_FRAME_SUPERSEDED_MS after it started. */
	function watchSuperseded(): void {
		if (!drawing || drawing.superseded) return;
		drawing.superseded = true;
		clearTimeout(drawing.timer);
		drawing.timer = setTimeout(drawing.giveUp, Math.max(0, supersededMs - (performance.now() - drawing.started)));
	}

	function queueFrame(): void {
		if (disposed || frame !== null) return;
		if (rendering) {
			dirty = true;
			watchSuperseded();
			return;
		}
		frame = requestFrame(() => {
			frame = null;
			draw();
		});
	}

	function clearFrame(): void {
		if (frame === null) return;
		cancelFrame(frame);
		frame = null;
	}

	return {
		request: () => {
			retried = false;
			queueFrame();
		},
		playbackTick: () => {
			retried = false;
			clearFrame();
			draw();
		},
		dispose: () => {
			disposed = true;
			clearFrame();
			drawing?.giveUp();
		},
	};
}

/**
 * The frame the preview shows, so a frame already on screen is not drawn again. A redraw asked for while
 * a frame is being drawn (new output settings, a font that loaded) wins over that frame: the frame was
 * started before the change, so it does not count as the current one when it lands.
 */
export function createPresentedFrame<Scene>() {
	let shown: { frame: number; scene: Scene; proxy: boolean } | null = null;
	let generation = 0;
	return {
		isShown: (frame: number, scene: Scene, proxy: boolean) =>
			shown !== null && shown.frame === frame && shown.scene === scene && shown.proxy === proxy,
		/** Call when a draw starts; pass the result to `presented` when it lands. */
		begin: () => generation,
		presented: (started: number, frame: number, scene: Scene, proxy: boolean) => {
			shown = started === generation ? { frame, scene, proxy } : null;
		},
		/** The frame on screen is out of date: the next draw draws it again. */
		invalidate: () => {
			generation++;
			shown = null;
		},
	};
}
