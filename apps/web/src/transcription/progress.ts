import {
	DEFAULT_CHUNK_LENGTH_SECONDS,
	DEFAULT_STRIDE_SECONDS,
	DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
} from "./audio";

/**
 * How many windows the speech model hears `samples` in: windows of `chunkSeconds` that overlap by
 * `strideSeconds` on each side, the walk transformers.js takes for chunked Whisper.
 */
export function transcriptionChunkCount({
	samples,
	sampleRate = DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
	chunkSeconds = DEFAULT_CHUNK_LENGTH_SECONDS,
	strideSeconds = DEFAULT_STRIDE_SECONDS,
}: {
	samples: number;
	sampleRate?: number;
	chunkSeconds?: number;
	strideSeconds?: number;
}): number {
	const window = sampleRate * chunkSeconds;
	const jump = window - 2 * sampleRate * strideSeconds;
	if (samples <= window || jump <= 0) return 1;
	return 1 + Math.ceil((samples - window) / jump);
}

/**
 * A generation streamer that counts the windows heard: the model calls `end` once per window.
 * `onProgress` gets the whole percent done each time it changes.
 */
export function chunkProgressStreamer({ total, onProgress }: { total: number; onProgress: (percent: number) => void }) {
	let done = 0;
	let reported = -1;
	return {
		put() {},
		end() {
			done++;
			const percent = Math.min(100, Math.floor((done / Math.max(1, total)) * 100));
			if (percent === reported) return;
			reported = percent;
			onProgress(percent);
		},
	};
}
