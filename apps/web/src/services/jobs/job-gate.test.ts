import { afterEach, expect, test } from "bun:test";
import { enterForeground, jobGateState, jobSlots, memoryLow, resetJobGate, withJobSlot } from "./job-gate";

afterEach(() => resetJobGate());

/** A job that runs until `finish` is called; `started` says whether it began. */
function job(signal?: AbortSignal) {
	let finish!: () => void;
	const done = new Promise<void>((resolve) => { finish = resolve; });
	const entry = { started: false, finish: () => finish(), result: undefined as Promise<string> | undefined };
	entry.result = withJobSlot(signal, async () => {
		entry.started = true;
		await done;
		return "ok";
	});
	return entry;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("no more jobs run at once than there are slots; the next one starts, in order, when one finishes", async () => {
	resetJobGate({ slots: () => 2, memoryLow: () => false });
	const [a, b, c, d] = [job(), job(), job(), job()];
	await settle();
	expect([a, b, c, d].map((entry) => entry.started)).toEqual([true, true, false, false]);
	expect(jobGateState()).toEqual({ running: 2, foreground: 0, waiting: 2 });
	b.finish();
	expect(await b.result).toBe("ok");
	await settle();
	expect([c, d].map((entry) => entry.started)).toEqual([true, false]);
	a.finish();
	c.finish();
	await settle();
	expect(d.started).toBe(true);
	d.finish();
	await d.result;
	expect(jobGateState()).toEqual({ running: 0, foreground: 0, waiting: 0 });
});

test("with little free memory a job starts only when nothing else runs", async () => {
	let low = true;
	resetJobGate({ slots: () => 4, memoryLow: () => low });
	const [a, b] = [job(), job()];
	await settle();
	expect([a.started, b.started]).toEqual([true, false]);
	a.finish();
	await settle();
	expect(b.started).toBe(true);
	// With memory back, a new job joins the running one.
	low = false;
	const c = job();
	await settle();
	expect(c.started).toBe(true);
	b.finish();
	c.finish();
	await Promise.all([b.result, c.result]);
});

test("an export the server renders holds a slot: background work waits for it", async () => {
	resetJobGate({ slots: () => 1, memoryLow: () => false });
	const leave = enterForeground();
	const a = job();
	await settle();
	expect(a.started).toBe(false);
	expect(jobGateState()).toEqual({ running: 0, foreground: 1, waiting: 1 });
	leave();
	leave();
	await settle();
	expect(a.started).toBe(true);
	expect(jobGateState().foreground).toBe(0);
	a.finish();
	await a.result;
});

test("a job cancelled while it waits leaves the queue and never runs", async () => {
	resetJobGate({ slots: () => 1, memoryLow: () => false });
	const a = job();
	const stop = new AbortController();
	const b = job(stop.signal);
	const c = job();
	stop.abort(new Error("cancelled"));
	await expect(b.result!).rejects.toThrow("cancelled");
	expect(jobGateState().waiting).toBe(1);
	a.finish();
	await settle();
	expect([b.started, c.started]).toEqual([false, true]);
	c.finish();
	await c.result;
	await expect(withJobSlot(stop.signal, async () => "never")).rejects.toThrow("cancelled");
});

test("slots are half the cores unless BOPENCUT_JOB_SLOTS says; memory is low under a tenth of it, at least 1 GiB", () => {
	expect(jobSlots({}, 16)).toBe(8);
	expect(jobSlots({}, 1)).toBe(1);
	expect(jobSlots({ BOPENCUT_JOB_SLOTS: "3" }, 16)).toBe(3);
	expect(jobSlots({ BOPENCUT_JOB_SLOTS: "zero" }, 16)).toBe(8);
	const GiB = 1024 ** 3;
	expect(memoryLow(1.5 * GiB, 16 * GiB, {})).toBe(true);
	expect(memoryLow(2 * GiB, 16 * GiB, {})).toBe(false);
	expect(memoryLow(0.9 * GiB, 4 * GiB, {})).toBe(true);
	expect(memoryLow(0.9 * GiB, 4 * GiB, { BOPENCUT_JOB_MIN_FREE_BYTES: String(512 * 1024 ** 2) })).toBe(false);
});
