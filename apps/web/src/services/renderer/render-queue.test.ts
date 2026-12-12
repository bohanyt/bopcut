import { expect, test } from "bun:test";
import { createFrameQueue, frameDeadline, frameLimits, frameSlot, HUNG_FRAME_MS } from "./render-queue";
import { EXPORT_STALL_MS } from "@/export/stall";

const settled = async (promise: Promise<unknown>, ms: number) =>
	Promise.race([promise.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), ms))]);

test("the next frame waits for this one, also after an abort, until the abort has lasted long enough", async () => {
	const work = Promise.withResolvers<void>();
	const stop = new AbortController();
	const slot = frameSlot(work.promise, stop.signal, { hungMs: 40 });
	expect(await settled(slot, 20)).toBe(false);
	// Aborted: an ordinary frame unwinds at its next check, and the next one still waits for it.
	stop.abort();
	expect(await settled(slot, 10)).toBe(false);
	// It never unwinds (a decode that hangs): the queue moves on.
	expect(await settled(slot, 80)).toBe(true);
});

test("a frame that settles, or fails, frees the slot at once and leaves nothing behind", async () => {
	const stop = new AbortController();
	const signal = stop.signal;
	let listeners = 0;
	const add = signal.addEventListener.bind(signal);
	const remove = signal.removeEventListener.bind(signal);
	signal.addEventListener = ((...args: Parameters<typeof add>) => { listeners++; add(...args); }) as typeof add;
	signal.removeEventListener = ((...args: Parameters<typeof remove>) => { listeners--; remove(...args); }) as typeof remove;
	expect(await settled(frameSlot(Promise.resolve(), signal), 20)).toBe(true);
	expect(await settled(frameSlot(Promise.reject(new Error("lost")), signal), 20)).toBe(true);
	expect(listeners).toBe(0);
});

test("an aborted frame that unwinds frees the slot at once, not after the hung time", async () => {
	const work = Promise.withResolvers<void>();
	const stop = new AbortController();
	const slot = frameSlot(work.promise, stop.signal, { hungMs: 10_000 });
	stop.abort();
	work.resolve();
	expect(await settled(slot, 20)).toBe(true);
});

test("a frame aborted while it waits its turn starts no clock: the frame ahead keeps the queue", async () => {
	const queue = createFrameQueue({ hungMs: 30 });
	const ahead = Promise.withResolvers<void>();
	const order: string[] = [];
	const never = new AbortController().signal;
	const first = queue(async () => { order.push("first"); await ahead.promise; order.push("first done"); }, never);
	const stop = new AbortController();
	const second = queue(async () => { order.push("second"); stop.signal.throwIfAborted(); }, stop.signal);
	const third = queue(async () => { order.push("third"); }, never);
	stop.abort();
	// Well past the hung time: the healthy frame ahead still runs alone.
	expect(await settled(third, 90)).toBe(false);
	expect(order).toEqual(["first"]);
	ahead.resolve();
	await first;
	await second.catch(() => {});
	await third;
	expect(order).toEqual(["first", "first done", "second", "third"]);
});

test("a running frame that hangs aborted lets the next frame draw after the hung time", async () => {
	const queue = createFrameQueue({ hungMs: 30 });
	const stop = new AbortController();
	void queue(() => new Promise<void>(() => {}), stop.signal);
	const next = queue(async () => "drawn", new AbortController().signal);
	expect(await settled(next, 20)).toBe(false);
	stop.abort();
	expect(await settled(next, 90)).toBe(true);
});

test("a frame no caller can abort that hangs stops holding the queue: its clock runs from its turn, not its wait", async () => {
	const enqueue = createFrameQueue({ hungMs: 10 });
	// The frame before it takes a while: that wait is not the snapshot's.
	const before = Promise.withResolvers<void>();
	void enqueue(() => before.promise, new AbortController().signal);
	const snapshot = frameDeadline(undefined, 40);
	const hung = enqueue(async () => {
		snapshot.start();
		await new Promise<never>(() => {});
	}, snapshot.signal);
	hung.catch(() => {});
	await new Promise((resolve) => setTimeout(resolve, 60));
	expect(snapshot.signal.aborted).toBe(false);
	before.resolve();
	const after = enqueue(async () => "drawn", new AbortController().signal);
	expect(await settled(after, 20)).toBe(false);
	// 40 ms drawing, then 10 ms aborted: the next frame draws.
	expect(await settled(after, 120)).toBe(true);
	expect(snapshot.signal.aborted).toBe(true);
	expect(String(snapshot.signal.reason)).toContain("did not finish drawing");
});

test("a hung snapshot frame lets go early enough that an export frame queued behind it can still draw in its step", () => {
	// The export frame's step runs from when it was queued, at the latest when the hung frame's turn began.
	const lettingGo = frameLimits.unwatchedMs + HUNG_FRAME_MS;
	expect(EXPORT_STALL_MS - lettingGo).toBeGreaterThanOrEqual(HUNG_FRAME_MS);
});

test("a frame that finishes in time stops its clock; one a caller can abort keeps that caller's signal", async () => {
	const snapshot = frameDeadline(undefined, 20);
	snapshot.start();
	snapshot.stop();
	await new Promise((resolve) => setTimeout(resolve, 40));
	expect(snapshot.signal.aborted).toBe(false);
	const caller = new AbortController();
	expect(frameDeadline(caller.signal).signal).toBe(caller.signal);
});
