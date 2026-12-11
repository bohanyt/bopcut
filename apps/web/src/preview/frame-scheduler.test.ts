import { expect, test } from "bun:test";
import { createPresentedFrame, createPreviewFrameScheduler } from "./frame-scheduler";

test("a paused recoverable failure retries once per invalidation", async () => {
	const clock = frameClock();
	const error = new Error("temporary surface failure");
	const failed = Promise.reject(error);
	void failed.catch(() => {});
	let renders = 0;
	const options = {
		...clock,
		render: () => { renders++; return failed; },
		shouldRetry: (failure: unknown) => failure === error,
	};
	const scheduler = createPreviewFrameScheduler(options);
	scheduler.request();
	clock.tick();
	await Promise.resolve();
	expect(clock.pending()).toBe(1);
	clock.tick();
	await Promise.resolve();
	expect(renders).toBe(2);
	expect(clock.pending()).toBe(0);
	scheduler.request();
	clock.tick();
	await Promise.resolve();
	expect(renders).toBe(3);
	expect(clock.pending()).toBe(1);
});

function frameClock() {
	const pending = new Map<number, () => void>();
	let id = 0;
	return {
		requestFrame: (callback: () => void) => {
			pending.set(++id, callback);
			return id;
		},
		cancelFrame: (id: number) => { pending.delete(id); },
		pending: () => pending.size,
		tick: () => {
			const callbacks = [...pending.values()];
			pending.clear();
			for (const callback of callbacks) callback();
		},
	};
}

test("paused invalidations coalesce and the frame clock goes idle", () => {
	const clock = frameClock();
	let renders = 0;
	const scheduler = createPreviewFrameScheduler({
		...clock,
		render: () => { renders++; },
	});
	expect(clock.pending()).toBe(0);
	scheduler.request();
	scheduler.request();
	expect(clock.pending()).toBe(1);
	clock.tick();
	expect(renders).toBe(1);
	expect(clock.pending()).toBe(0);
	scheduler.playbackTick();
	expect(renders).toBe(2);
	expect(clock.pending()).toBe(0);
});

test("updates during a render schedule one follow-up, and disposal prevents late work", async () => {
	const clock = frameClock();
	const draw = Promise.withResolvers<void>();
	let renders = 0;
	const scheduler = createPreviewFrameScheduler({
		...clock,
		render: () => {
			renders++;
			return renders === 1 ? draw.promise : undefined;
		},
	});
	scheduler.playbackTick();
	scheduler.playbackTick();
	scheduler.request();
	expect(renders).toBe(1);
	expect(clock.pending()).toBe(0);
	draw.resolve();
	await draw.promise;
	expect(clock.pending()).toBe(1);
	clock.tick();
	expect(renders).toBe(2);
	scheduler.request();
	scheduler.dispose();
	clock.tick();
	expect(renders).toBe(2);
	expect(clock.pending()).toBe(0);
});

test("output settings changed during a paused draw are drawn once an export that started meanwhile releases the renderer", async () => {
	// The preview's draw, as the editor wires it: a frame already on screen is skipped, nothing draws while
	// an export owns the renderer, and a draw uses the output scale it started with.
	const clock = frameClock();
	const shown = createPresentedFrame<string>();
	const scene = "scene";
	let scale = 1;
	let exporting = false;
	let gate = Promise.withResolvers<void>();
	const drawn: number[] = [];
	const render = () => {
		if (shown.isShown(0, scene, false) || exporting) return;
		const started = shown.begin();
		const drawingScale = scale;
		return gate.promise.then(() => {
			drawn.push(drawingScale);
			shown.presented(started, 0, scene, false);
		});
	};
	const scheduler = createPreviewFrameScheduler({ ...clock, render });
	const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

	scheduler.request();
	clock.tick();
	// A new preview quality while that draw is under way, then an export claims the renderer.
	scale = 2;
	shown.invalidate();
	scheduler.request();
	exporting = true;
	scheduler.request();
	gate.resolve();
	await settle();
	expect(drawn).toEqual([1]);
	clock.tick();
	await settle();
	expect(drawn).toEqual([1]);
	expect(clock.pending()).toBe(0);

	// The export releases the renderer: the frame is drawn at the new scale, and only once.
	exporting = false;
	gate = Promise.withResolvers<void>();
	gate.resolve();
	scheduler.request();
	clock.tick();
	await settle();
	expect(drawn).toEqual([1, 2]);
	scheduler.request();
	clock.tick();
	await settle();
	expect(drawn).toEqual([1, 2]);
});

test("a frame on screen is not drawn again until it is invalidated, and a draw that lands after an invalidation does not count", () => {
	const shown = createPresentedFrame<string>();
	expect(shown.isShown(3, "a", false)).toBe(false);
	shown.presented(shown.begin(), 3, "a", false);
	expect(shown.isShown(3, "a", false)).toBe(true);
	expect(shown.isShown(3, "a", true)).toBe(false);
	expect(shown.isShown(4, "a", false)).toBe(false);
	expect(shown.isShown(3, "b", false)).toBe(false);
	const started = shown.begin();
	shown.invalidate();
	expect(shown.isShown(3, "a", false)).toBe(false);
	shown.presented(started, 3, "a", false);
	expect(shown.isShown(3, "a", false)).toBe(false);
});

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** A preview whose frames never settle unless `settle` is called, as when a decode or a read hangs. */
function hangingPreview(options: { supersededMs?: number; limitMs?: number }) {
	const clock = frameClock();
	const frames: { signal: AbortSignal; settle: () => void }[] = [];
	const scheduler = createPreviewFrameScheduler({
		...clock,
		...options,
		render: (signal) => {
			const done = Promise.withResolvers<void>();
			frames.push({ signal, settle: done.resolve });
			return done.promise;
		},
	});
	return { clock, frames, scheduler };
}

test("a frame that never settles is given up after its time limit: its signal is aborted and it is drawn again, once (#1510)", async () => {
	const { clock, frames, scheduler } = hangingPreview({ limitMs: 150 });
	scheduler.request();
	clock.tick();
	expect(frames).toHaveLength(1);
	await wait(20);
	expect(frames[0].signal.aborted).toBe(false);
	await wait(200);
	expect(frames[0].signal.aborted).toBe(true);
	expect((frames[0].signal.reason as DOMException).name).toBe("AbortError");
	expect(clock.pending()).toBe(1);
	clock.tick();
	expect(frames).toHaveLength(2);
	expect(frames[1].signal.aborted).toBe(false);
	// That one hangs too: it is given up, and nothing draws until something new is asked for.
	await wait(220);
	expect(frames[1].signal.aborted).toBe(true);
	expect(clock.pending()).toBe(0);
	scheduler.request();
	clock.tick();
	expect(frames).toHaveLength(3);
	scheduler.dispose();
});

test("a newer frame gives up a hung one once it has drawn for the superseded time, then draws (#1510)", async () => {
	const { clock, frames, scheduler } = hangingPreview({ supersededMs: 40, limitMs: 10_000 });
	scheduler.request();
	clock.tick();
	scheduler.request();
	expect(clock.pending()).toBe(0);
	await wait(100);
	expect(frames[0].signal.aborted).toBe(true);
	expect(clock.pending()).toBe(1);
	clock.tick();
	expect(frames).toHaveLength(2);

	// Playback ticks come every display frame: they do not cut the frame being drawn short.
	scheduler.playbackTick();
	scheduler.playbackTick();
	expect(frames).toHaveLength(2);
	await wait(100);
	expect(frames[1].signal.aborted).toBe(false);
	frames[1].settle();
	await wait(0);
	expect(clock.pending()).toBe(1);
	scheduler.dispose();
});

test("a newer frame never gives the one being drawn longer than its time limit (#1510)", async () => {
	const { clock, frames, scheduler } = hangingPreview({ supersededMs: 10_000, limitMs: 60 });
	scheduler.request();
	clock.tick();
	scheduler.request();
	await wait(120);
	expect(frames[0].signal.aborted).toBe(true);
	scheduler.dispose();
});

test("a given-up frame that settles late leaves the frame drawing after it alone (#1510)", async () => {
	const { clock, frames, scheduler } = hangingPreview({ supersededMs: 30, limitMs: 10_000 });
	scheduler.request();
	clock.tick();
	scheduler.request();
	await wait(80);
	clock.tick();
	expect(frames).toHaveLength(2);
	frames[0].settle();
	await wait(0);
	// The second frame is still drawing: a request waits for it rather than starting a frame beside it.
	scheduler.request();
	expect(clock.pending()).toBe(0);
	frames[1].settle();
	await wait(0);
	expect(clock.pending()).toBe(1);
	scheduler.dispose();
});

test("a frame that settles in time keeps its signal, and disposal aborts the frame being drawn (#1510)", async () => {
	const { clock, frames, scheduler } = hangingPreview({ supersededMs: 20, limitMs: 40 });
	scheduler.request();
	clock.tick();
	frames[0].settle();
	await wait(80);
	expect(frames[0].signal.aborted).toBe(false);
	scheduler.request();
	clock.tick();
	expect(frames[1].signal.aborted).toBe(false);
	scheduler.dispose();
	expect(frames[1].signal.aborted).toBe(true);
});
