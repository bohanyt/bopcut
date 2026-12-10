import { isRemoteMediaFile, type MediaFile } from "@/media/media-file";
import type { SourceWaveformSummary } from "@/media/waveform-summary";
import { whenMediaFileSaved } from "@/services/storage/media-file-version";

/** A waveform summary without the key it is drawn under. */
export type WaveformPeaks = Omit<SourceWaveformSummary, "sourceKey">;

/**
 * Waveform summaries saved next to the media on the server, so another browser or device draws a saved
 * video's sound without reading the whole video: its sound is spread across the file.
 */
export interface SharedWaveforms {
	/** The summary saved for an audio track of `file` as it is now; null when none is, or the server cannot be asked. */
	read(file: MediaFile, track: number, signal: AbortSignal): Promise<WaveformPeaks | null>;
	/**
	 * Saves a summary made from an audio track of `file`, once the file itself is saved. True when the
	 * server has it now or will never take it (the file changed); false when it may take it later.
	 */
	share(file: MediaFile, track: number, peaks: WaveformPeaks): Promise<boolean>;
}

const waveformUrl = (fileUrl: string, track: number) => `${fileUrl}/waveform/${track}`;

function shapeOf(headers: Headers) {
	const sampleRate = Number(headers.get("X-Waveform-Sample-Rate"));
	const totalSamples = Number(headers.get("X-Waveform-Total-Samples"));
	const bucketSize = Number(headers.get("X-Waveform-Bucket-Size"));
	const valid = Number.isInteger(sampleRate) && sampleRate > 0 && Number.isSafeInteger(totalSamples) && totalSamples >= 0 &&
		Number.isInteger(bucketSize) && bucketSize > 0;
	return valid ? { sampleRate, totalSamples, bucketSize, bytes: 4 * Math.max(1, Math.ceil(totalSamples / bucketSize)) } : null;
}

export const serverWaveforms: SharedWaveforms = {
	async read(file, track, signal) {
		// A file in this browser is read faster from itself than asked for.
		if (!isRemoteMediaFile(file) || !file.revision) return null;
		try {
			const response = await fetch(waveformUrl(file.url, track), {
				headers: { "X-Media-Revision": file.revision },
				cache: "no-store",
				signal,
			});
			const shape = response.ok ? shapeOf(response.headers) : null;
			if (!shape) {
				await response.body?.cancel().catch(() => {});
				return null;
			}
			const data = await response.arrayBuffer();
			if (data.byteLength !== shape.bytes) return null;
			const { sampleRate, totalSamples, bucketSize } = shape;
			return { sampleRate, totalSamples, bucketSize, amplitudes: new Float32Array(data) };
		} catch {
			signal.throwIfAborted();
			// The summary is then made from the file, as without a server.
			return null;
		}
	},

	share(file, track, { sampleRate, totalSamples, bucketSize, amplitudes }) {
		return new Promise((resolve) => whenMediaFileSaved(file, ({ url, revision }) => {
			fetch(waveformUrl(url, track), {
				method: "PUT",
				headers: {
					"Content-Type": "application/octet-stream",
					"X-Media-Revision": revision,
					"X-Waveform-Sample-Rate": String(sampleRate),
					"X-Waveform-Total-Samples": String(totalSamples),
					"X-Waveform-Bucket-Size": String(bucketSize),
				},
				body: amplitudes as Float32Array<ArrayBuffer>,
			}).then(
				(response) => {
					void response.body?.cancel().catch(() => {});
					resolve(response.status < 500);
				},
				() => resolve(false),
			);
		}));
	},
};
