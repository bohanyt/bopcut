/** Stop awaiting work whose underlying API may not support cancellation. */
export function waitWithAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return work;

	const stopped = Promise.withResolvers<never>();
	const abort = () => stopped.reject(signal.reason);
	signal.addEventListener("abort", abort, { once: true });
	if (signal.aborted) abort();
	return Promise.race([stopped.promise, work]).finally(() => {
		signal.removeEventListener("abort", abort);
	});
}

/** Waits for `work` at most `ms` milliseconds; the work itself goes on after that. */
export function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		work.then(() => {}, () => {}),
		new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }),
	]).finally(() => clearTimeout(timer));
}
