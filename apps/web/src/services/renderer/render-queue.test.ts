import { expect, test } from "bun:test";
import { frameSlot } from "./render-queue";

const settled = async (promise: Promise<unknown>, ms: number) =>
	Promise.race([promise.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), ms))]);

test("the next frame waits for this one, also after an abort, until the abort has lasted long enough", async () => {
	const work = Promise.withResolvers<void>();
	const stop = new AbortController();
	const slot = frameSlot(work.promise, stop.signal, 40);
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
