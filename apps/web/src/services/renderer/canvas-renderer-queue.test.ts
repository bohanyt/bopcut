import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { CanvasRenderer } from "./canvas-renderer";
import { frameLimits, frameTookTooLong, HUNG_FRAME_MS } from "./render-queue";
import { rendererDevice } from "./renderer-device";

type Frame = { time: number };
const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
/** Per frame time: what its drawing waits for. */
const drawing = new Map<number, Promise<void>>();
const started: number[] = [];
let ready: ReturnType<typeof spyOn>;
let draw: ReturnType<typeof spyOn>;

beforeAll(() => {
	ready = spyOn(rendererDevice, "requireReady").mockReturnValue(new AbortController().signal);
	draw = spyOn(CanvasRenderer.prototype as unknown as { renderFrame: (frame: Frame) => Promise<void> }, "renderFrame")
		.mockImplementation(async ({ time }: Frame) => {
			started.push(time);
			await drawing.get(time);
		});
	Object.defineProperty(globalThis, "document", {
		configurable: true, writable: true,
		value: { createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }) },
	});
});
afterAll(() => {
	draw.mockRestore();
	ready.mockRestore();
	if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
	else Reflect.deleteProperty(globalThis, "document");
});

const fps = { numerator: 30, denominator: 1 };
const renderer = () => new CanvasRenderer({ width: 64, height: 36, fps });
const frame = (target: CanvasRenderer, time: number, signal?: AbortSignal) =>
	target.renderToCanvas({ node: {} as never, time, targetCanvas: {} as never, signal });
const settled = async (promise: Promise<unknown>, ms: number) =>
	Promise.race([promise.then(() => true, () => true), new Promise((resolve) => setTimeout(() => resolve(false), ms))]);

// The order of frames only; the next test covers what a hung frame does when it finishes late.
test("frames of every renderer are drawn one at a time", async () => {
	started.length = 0;
	const first = Promise.withResolvers<void>();
	drawing.set(1, first.promise);
	const one = frame(renderer(), 1);
	const two = frame(renderer(), 2);
	try {
		expect(await settled(two, 30)).toBe(false);
		expect(started).toEqual([1]);
	} finally {
		first.resolve();
	}
	await Promise.all([one, two]);
	expect(started).toEqual([1, 2]);
});

test("a hung frame told to stop lets the next one draw, and its late cleanup leaves that frame's videos", async () => {
	started.length = 0;
	const hung = Promise.withResolvers<void>();
	const next = Promise.withResolvers<void>();
	drawing.set(10, hung.promise);
	drawing.set(11, next.promise);
	const target = renderer();
	const clear = spyOn(target.videoCache, "clear");
	const finish = spyOn(target.videoCache, "finishFrame");
	const stop = new AbortController();
	const stuck = frame(target, 10, stop.signal);
	const following = frame(target, 11);
	try {
		await settled(stuck, 10);
		stop.abort();
		// The caller hears of the abort at once; the next frame waits for the hung one to count as hung.
		expect(await settled(stuck, 30)).toBe(true);
		expect(started).toEqual([10]);
		for (let waited = 0; started.length < 2 && waited < HUNG_FRAME_MS + 2000; waited += 20) await Bun.sleep(20);
		expect(started).toEqual([10, 11]);
		// The hung frame finishes while the next one draws: it leaves the video cache to that frame.
		hung.resolve();
		await Bun.sleep(10);
		expect(clear).not.toHaveBeenCalled();
		next.resolve();
		await following;
		expect(finish).toHaveBeenCalledTimes(1);
		expect(clear).not.toHaveBeenCalled();
	} finally {
		hung.resolve();
		next.resolve();
		await following.catch(() => {});
	}
}, HUNG_FRAME_MS + 5000);

test("a frame no caller can abort (a snapshot) that never finishes fails after the limit, and the next frame draws", async () => {
	started.length = 0;
	const limit = frameLimits.unwatchedMs;
	frameLimits.unwatchedMs = 40;
	const next = Promise.withResolvers<void>();
	// Behind a frame that takes a while (a preview frame, which its caller can abort): the snapshot's clock
	// runs from its own turn.
	const before = Promise.withResolvers<void>();
	drawing.set(19, before.promise);
	drawing.set(20, new Promise<void>(() => {}));
	drawing.set(21, next.promise);
	try {
		const slow = frame(renderer(), 19, new AbortController().signal);
		const stuck = frame(renderer(), 20).then(() => null, (error: unknown) => error);
		const following = frame(renderer(), 21);
		await Bun.sleep(80);
		expect(started).toEqual([19]);
		before.resolve();
		await slow;
		expect(await stuck).toEqual(new Error(frameTookTooLong(40)));
		expect(started).toEqual([19, 20]);
		for (let waited = 0; started.length < 3 && waited < HUNG_FRAME_MS + 2000; waited += 20) await Bun.sleep(20);
		expect(started).toEqual([19, 20, 21]);
		next.resolve();
		await following;
	} finally {
		frameLimits.unwatchedMs = limit;
	}
}, HUNG_FRAME_MS + 5000);
