// Work in a thread of its own: who stops it hears so when the thread is gone, and with it the files it held.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inThread } from "../thread.js";

const busy = new URL(`data:text/javascript,${encodeURIComponent(`
import { parentPort, workerData } from "node:worker_threads";
const steps = new Int32Array(workerData);
parentPort.postMessage({ share: 0 });
for (const end = Date.now() + 20000; Date.now() < end; ) Atomics.add(steps, 0, 1);
`)}`);

for (const [name, wish, says] of [
	["stopped", (end) => ({ told: () => end.abort() }), /It was stopped/],
	["that takes too long", () => ({ longest: 1500 }), /Too long/],
])
	test(`a thread ${name} is over when that is said, also in the middle of its work`, { timeout: 20000 }, async () => {
		const memory = new SharedArrayBuffer(4);
		const steps = new Int32Array(memory);
		const end = new AbortController();
		await assert.rejects(inThread(busy, memory, { signal: end.signal, tooLong: "Too long.", fell: "It broke", ...wish(end) }), says);
		const then = Atomics.load(steps, 0);
		assert.ok(then > 0);
		await new Promise((done) => setTimeout(done, 100));
		assert.equal(Atomics.load(steps, 0), then);
	});
