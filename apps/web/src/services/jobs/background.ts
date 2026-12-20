import type { ChildProcess } from "node:child_process";
import { availableParallelism, setPriority } from "node:os";
import { jobSlots } from "./job-gate";

/**
 * Makes a tool that was just started give way to the editor: below normal on Windows, nice 10 elsewhere. It
 * still gets all the time nobody else wants. What the tool starts itself gets the same.
 */
export function inBackground<T extends ChildProcess>(child: T): T {
	if (child.pid !== undefined) {
		try {
			setPriority(child.pid, 10);
		} catch {
			// It ended already, or may not be changed: it runs as it is.
		}
	}
	return child;
}

/** FFmpeg options (before its input) that keep a job to its share of the cores: by itself it takes all of them. */
export function ffmpegShare(cores = availableParallelism(), slots = jobSlots()): string[] {
	const threads = String(Math.max(2, Math.floor(cores / slots)));
	return ["-threads", threads, "-filter_threads", threads];
}
