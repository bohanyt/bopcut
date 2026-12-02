/** Coalesces paused changes and draws playback ticks without a second running frame loop. */
export function createPreviewFrameScheduler({
	render,
	requestFrame,
	cancelFrame,
	shouldRetry,
}: {
	render: () => Promise<void> | void;
	requestFrame: (callback: () => void) => number;
	cancelFrame: (id: number) => void;
	shouldRetry?: (error: unknown) => boolean;
}) {
	let frame: number | null = null;
	let rendering = false;
	let dirty = false;
	let disposed = false;
	let retried = false;

	function draw(): void {
		if (disposed) return;
		if (rendering) {
			dirty = true;
			return;
		}
		dirty = false;
		const task = render();
		if (!task) return;
		rendering = true;
		const finish = (retry = false) => {
			rendering = false;
			if (dirty) {
				queueFrame();
			} else if (retry && !retried) {
				retried = true;
				queueFrame();
			}
		};
		void task.then(() => finish(), (error) => finish(shouldRetry?.(error)));
	}

	function queueFrame(): void {
		if (disposed || frame !== null) return;
		if (rendering) {
			dirty = true;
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
