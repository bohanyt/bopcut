import type { VideoCheck, VideoCheckReply } from "./video-check";

/**
 * Looks through `file` in a worker, so the editor stays quick meanwhile. The file is read where it is, part by
 * part. `sound` is whether it was made with sound. Aborting `signal` stops the work at once.
 */
export function checkVideo(file: Blob, { sound, signal, onProgress }: {
	sound: boolean;
	signal: AbortSignal;
	onProgress?: (fraction: number) => void;
}): Promise<VideoCheck> {
	signal.throwIfAborted();
	const worker = new Worker(new URL("./video-check.worker.ts", import.meta.url), { type: "module" });
	let abort = () => {};
	return new Promise<VideoCheck>((resolve, reject) => {
		abort = () => reject(signal.reason);
		signal.addEventListener("abort", abort, { once: true });
		worker.onmessage = ({ data }: MessageEvent<VideoCheckReply>) => {
			if (data.type === "progress") onProgress?.(data.fraction);
			else if (data.type === "done") resolve(data.check);
			else reject(new Error(data.message));
		};
		worker.onerror = (event) => {
			event.preventDefault();
			reject(new Error(event.message || "The video check failed to start"));
		};
		worker.postMessage({ file, sound });
	}).finally(() => {
		signal.removeEventListener("abort", abort);
		worker.terminate();
	});
}
