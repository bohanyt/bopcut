import { WAVEFORM_BUCKET_SIZE } from "./peaks";

/** What a streamed decode gives: the peaks of the whole source at its own sample rate. */
export interface StreamedPeaks {
	sampleRate: number;
	totalSamples: number;
	amplitudes: Float32Array<ArrayBuffer>;
}

/**
 * The stream worker's answer: the peaks, "none" for a file with no sound it can decode, or an error
 * (`unreadable` when the file itself could not be read, see MediaReadError).
 */
export type StreamPeaksReply =
	| ({ type: "done" } & StreamedPeaks)
	| { type: "none" }
	| { type: "error"; message: string; unreadable?: boolean };

/** The file a summary is made from could not be read: decoding it whole would read it the same way. */
export class UnreadableSource extends Error {}

const INITIAL_BUCKETS = 1 << 14;

/**
 * The peak of every WAVEFORM_BUCKET_SIZE frames of a source, built from decoded packets as they arrive,
 * so only one packet is held at a time however long the source is. A packet is placed by its start
 * frame (its timestamp), as playback places it; frames before 0 (encoder priming) are left out.
 */
export class PeakAccumulator {
	private peaks = new Float32Array(INITIAL_BUCKETS);
	private frames = 0;

	/** Adds `count` frames of each plane (one per channel) that start at `startFrame` of the source. */
	add(planes: readonly Float32Array[], count: number, startFrame: number): void {
		const end = startFrame + count;
		if (end <= 0 || count <= 0) return;
		this.ensure(Math.ceil(end / WAVEFORM_BUCKET_SIZE));
		const peaks = this.peaks;
		let i = Math.max(0, -startFrame);
		while (i < count) {
			const bucket = Math.floor((startFrame + i) / WAVEFORM_BUCKET_SIZE);
			const stop = Math.min(count, (bucket + 1) * WAVEFORM_BUCKET_SIZE - startFrame);
			let peak = peaks[bucket];
			for (const plane of planes) {
				for (let j = i; j < stop; j++) {
					const amplitude = Math.abs(plane[j]);
					if (amplitude > peak) peak = amplitude;
				}
			}
			peaks[bucket] = peak;
			i = stop;
		}
		if (end > this.frames) this.frames = end;
	}

	result(sampleRate: number): StreamedPeaks {
		const buckets = Math.max(1, Math.ceil(this.frames / WAVEFORM_BUCKET_SIZE));
		return { sampleRate, totalSamples: this.frames, amplitudes: this.peaks.slice(0, buckets) };
	}

	private ensure(buckets: number): void {
		if (buckets <= this.peaks.length) return;
		let size = this.peaks.length;
		while (size < buckets) size *= 2;
		const grown = new Float32Array(size);
		grown.set(this.peaks);
		this.peaks = grown;
	}
}
