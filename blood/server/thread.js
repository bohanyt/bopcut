// Work that takes long, in a thread of its own, so that the server goes on answering. The thread gets `data` as its
// workerData and posts one message: `{ why }` when it cannot, anything else is the answer. Before that it may post how far
// it is, as `{ share }`. When it gets a message itself,
// nobody waits any more: it should end what it started and close.

import { Worker } from "node:worker_threads";
import { Refusal } from "./refusal.js";

const cannot = (why) => new Refusal("call", why);

/**
 * The answer of the thread at `url`. `longest`: so many milliseconds are waited for it; `tooLong` and `fell` are what is
 * said when they are over, and when the thread itself broke (its reason comes after it). `told` hears `{ share }`.
 * When it is stopped or takes too long, this ends after the thread has: until then it holds the files it works on.
 */
export function inThread(url, data, { signal, longest = 600000, tooLong, fell, told }) {
	if (signal?.aborted) return Promise.reject(cannot("It was stopped."));
	return new Promise((done, fail) => {
		const worker = new Worker(url, { workerData: data });
		let isOver = false;
		const over = (run, waits = false) => {
			if (isOver) return;
			isOver = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", stopped);
			// A program it started may still run: the thread ends it and then itself.
			worker.postMessage("end");
			const last = setTimeout(() => worker.terminate(), 2000);
			worker.once("exit", () => {
				clearTimeout(last);
				if (waits) run();
			});
			if (!waits) run();
		};
		const stopped = () => over(() => fail(cannot("It was stopped.")), true);
		const timer = setTimeout(() => over(() => fail(cannot(tooLong)), true), longest);
		signal?.addEventListener("abort", stopped, { once: true });
		worker.on("message", ({ why, ...answer }) => (answer.share === undefined ? over(() => (why ? fail(cannot(why)) : done(answer))) : isOver || told?.(answer)));
		worker.on("error", (error) => over(() => fail(cannot(`${fell}: ${error.message}`))));
		worker.on("exit", () => over(() => fail(cannot(`${fell}: it ended without an answer.`))));
	});
}
