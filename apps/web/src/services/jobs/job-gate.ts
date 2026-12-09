// Heavy background work on the server (FFmpeg encodes and scans for proxies, pauses, beats, loudness,
// export reviews, audio sent for words) takes a slot before it starts. There are as many slots as half
// the cores (BOPENCUT_JOB_SLOTS overrides it), and an export the server renders holds one while it runs,
// so the editor comes first. While free memory is low (under BOPENCUT_JOB_MIN_FREE_BYTES, by default
// the larger of 1 GiB and a tenth of the memory), a job starts only when nothing else runs. Waiting jobs
// start in order as others finish: nothing polls.
import { availableParallelism, freemem, totalmem } from "node:os";

const GIB = 1024 ** 3;

function count(value: string | undefined): number | undefined {
	const parsed = Number(value);
	return value?.trim() && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/** How many jobs may run at once: BOPENCUT_JOB_SLOTS, else half the cores, at least one. */
export function jobSlots(env: Record<string, string | undefined> = process.env, cores = availableParallelism()): number {
	return count(env.BOPENCUT_JOB_SLOTS) ?? Math.max(1, Math.floor(cores / 2));
}

/** Whether free memory is too low to start another job beside the ones running. */
export function memoryLow(free = freemem(), total = totalmem(), env: Record<string, string | undefined> = process.env): boolean {
	return free < (count(env.BOPENCUT_JOB_MIN_FREE_BYTES) ?? Math.max(GIB, total / 10));
}

type Waiter = { start: () => void };
const state = { running: 0, foreground: 0, queue: [] as Waiter[] };
// Swappable for tests.
let readMemoryLow = () => memoryLow();
let readSlots = () => jobSlots();

function canStart(): boolean {
	const busy = state.running + state.foreground;
	if (busy === 0) return true;
	return busy < readSlots() && !readMemoryLow();
}

function pump(): void {
	while (state.queue.length && canStart()) state.queue.shift()!.start();
}

/** Runs `run` once a slot is free; a job that is cancelled while it waits leaves the queue. */
export async function withJobSlot<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
	signal?.throwIfAborted();
	if (!state.queue.length && canStart()) state.running++;
	else {
		await new Promise<void>((resolve, reject) => {
			const waiter: Waiter = { start: () => {
				signal?.removeEventListener("abort", abort);
				state.running++;
				resolve();
			} };
			const abort = () => {
				const index = state.queue.indexOf(waiter);
				if (index >= 0) state.queue.splice(index, 1);
				reject(signal!.reason);
			};
			signal?.addEventListener("abort", abort, { once: true });
			state.queue.push(waiter);
		});
	}
	try {
		return await run();
	} finally {
		state.running--;
		pump();
	}
}

/** Marks work the person waits on (an export the server renders) until the returned function is called. */
export function enterForeground(): () => void {
	state.foreground++;
	let left = false;
	return () => {
		if (left) return;
		left = true;
		state.foreground--;
		pump();
	};
}

export function jobGateState() {
	return { running: state.running, foreground: state.foreground, waiting: state.queue.length };
}

/** For tests: replaces how slots and memory are read, and clears the counts. */
export function resetJobGate(options: { slots?: () => number; memoryLow?: () => boolean } = {}): void {
	readSlots = options.slots ?? (() => jobSlots());
	readMemoryLow = options.memoryLow ?? (() => memoryLow());
	state.running = 0;
	state.foreground = 0;
	state.queue.length = 0;
}
