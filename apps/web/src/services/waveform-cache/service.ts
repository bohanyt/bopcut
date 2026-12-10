"use client";

import { createAudioContext } from "@/media/audio";
import { yieldAudioTask } from "@/media/audio-window";
import type { SourceWaveformSummary } from "@/media/waveform-summary";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { mediaFileVersion } from "@/services/storage/media-file-version";
import { mediaFileHandle, wholeMediaFile, type MediaFile } from "@/media/media-file";
import { waitWithAbort } from "@/utils/abort";
import { waveformPeaks, WAVEFORM_BUCKET_SIZE } from "./peaks";
import { serverWaveforms, type SharedWaveforms, type WaveformPeaks } from "./shared-summary";
import { UnreadableSource, type StreamedPeaks, type StreamPeaksReply } from "./stream-peaks";

interface GetSourceWaveformSummaryArgs {
	sourceKey: string;
	audioBuffer?: AudioBuffer;
	sourceFile?: MediaFile;
	audioUrl?: string;
	/** The audio track of `sourceFile` to draw (see audioTrackOf); `sourceKey` must name it too. */
	audioTrack?: number;
}

type Entry = {
	controller: AbortController;
	promise: Promise<SourceWaveformSummary>;
	version?: string;
	bytes?: number;
};

/** A summary kept in this browser; `shared` once the server has it too (see SharedWaveforms). */
type PersistedSummary = SourceWaveformSummary & { shared?: boolean };

const LIMIT_BYTES = 8 * 1024 * 1024;
const LIMIT_ENTRIES = 64;
/** Downloaded sounds read or waiting to be decoded at once: their whole bodies are in memory. */
const DOWNLOAD_LIMIT = 3;

/**
 * Reads a file's peaks without holding its decoded sound; null when it cannot (the file is then decoded
 * whole). Fails with UnreadableSource when the file itself cannot be read.
 */
export type StreamPeaks = (file: MediaFile, signal: AbortSignal, track?: number) => Promise<StreamedPeaks | null>;

/**
 * Decodes a file packet by packet in a worker (`stream-peaks.worker.ts`). Null for a file with no sound
 * the browser can decode there.
 */
export function streamPeaksInWorker(file: MediaFile, signal: AbortSignal, track = 0): Promise<StreamedPeaks | null> {
	signal.throwIfAborted();
	const worker = new Worker(new URL("./stream-peaks.worker.ts", import.meta.url), { type: "module" });
	let abort = () => {};
	return new Promise<StreamedPeaks | null>((resolve, reject) => {
		abort = () => reject(signal.reason);
		signal.addEventListener("abort", abort, { once: true });
		worker.onmessage = ({ data }: MessageEvent<StreamPeaksReply>) => {
			if (data.type === "done") resolve({ sampleRate: data.sampleRate, totalSamples: data.totalSamples, amplitudes: data.amplitudes });
			else if (data.type === "none") resolve(null);
			else reject(data.unreadable ? new UnreadableSource(data.message) : new Error(data.message));
		};
		worker.onerror = (event) => {
			event.preventDefault();
			reject(new Error(event.message || "The waveform worker failed"));
		};
		worker.postMessage({ file: mediaFileHandle(file), track });
	}).finally(() => {
		signal.removeEventListener("abort", abort);
		worker.terminate();
	});
}

/** Streaming needs a worker and WebCodecs to decode in it. */
const defaultStreamPeaks: StreamPeaks | null =
	typeof Worker !== "undefined" && typeof AudioDecoder !== "undefined" ? streamPeaksInWorker : null;

function sourceFileVersion(file: MediaFile): string {
	return JSON.stringify([file.name, file.size, file.lastModified, mediaFileVersion(file)]);
}

export class WaveformCache {
	private summaries = new Map<string, Entry>();
	private queue: Promise<unknown> = Promise.resolve();
	private downloads = new Set<Promise<unknown>>();
	private persisted = new IndexedDBAdapter<PersistedSummary>({
		dbName: "bopencut-waveform-cache",
		storeName: "summaries",
		keepOpen: true,
	});
	private streamPeaks: StreamPeaks | null;
	private shared: SharedWaveforms | null;

	constructor({ streamPeaks = defaultStreamPeaks, shared = serverWaveforms }: {
		streamPeaks?: StreamPeaks | null;
		shared?: SharedWaveforms | null;
	} = {}) {
		this.streamPeaks = streamPeaks;
		this.shared = shared;
	}

	getSourceSummary(args: GetSourceWaveformSummaryArgs): Promise<SourceWaveformSummary> {
		const { sourceKey } = args;
		const version = args.sourceFile ? sourceFileVersion(args.sourceFile) : args.audioUrl;
		const existing = this.summaries.get(sourceKey);
		if (existing && existing.version === version) {
			this.summaries.delete(sourceKey);
			this.summaries.set(sourceKey, existing);
			return existing.promise;
		}

		existing?.controller.abort();
		const controller = new AbortController();
		const { signal } = controller;
		const download = !args.audioBuffer && !args.sourceFile && args.audioUrl
			? this.download(args.audioUrl, signal)
			: Promise.resolve(undefined);
		const promise = download
			.then((remote) => {
				// A body keeps its download slot until it is decoded or dropped, so bodies cannot pile up
				// behind a slow decode. A cancelled one is dropped at once, even while an earlier decode
				// it waits for cannot be interrupted.
				let remoteData = remote?.data;
				const drop = () => {
					remoteData = undefined;
					remote?.release();
				};
				if (remote) signal.addEventListener("abort", drop, { once: true });
				if (signal.aborted) drop();
				signal.throwIfAborted();
				const work = this.queue
					.then(() => yieldAudioTask(signal))
					.then(() => this.buildSummary(args, version, signal, remoteData));
				this.queue = work.catch(() => undefined);
				if (!remote) return work;
				return work.finally(() => {
					signal.removeEventListener("abort", drop);
					drop();
				});
			})
			.then((summary) => {
				controller.signal.throwIfAborted();
				if (this.summaries.get(sourceKey) === entry) {
					entry.bytes = summary.amplitudes.byteLength;
					this.trim();
				}
				return summary;
			})
			.catch((error) => {
				if (this.summaries.get(sourceKey) === entry) this.summaries.delete(sourceKey);
				throw error;
			});
		const entry: Entry = { controller, promise, version };
		this.summaries.delete(sourceKey);
		this.summaries.set(sourceKey, entry);
		return promise;
	}

	/** The summary of `sourceKey` if it is cached or being built; never starts reading or decoding. */
	peekSourceSummary(sourceKey: string): Promise<SourceWaveformSummary> | undefined {
		return this.summaries.get(sourceKey)?.promise;
	}

	/** Reads `url` in one of the download slots; `release` frees the slot once the body is no longer needed. */
	private async download(url: string, signal: AbortSignal): Promise<{ data: ArrayBuffer; release: () => void }> {
		while (this.downloads.size >= DOWNLOAD_LIMIT) {
			await waitWithAbort(Promise.race(this.downloads), signal);
		}
		signal.throwIfAborted();
		const slot = Promise.withResolvers<void>();
		this.downloads.add(slot.promise);
		const release = () => {
			this.downloads.delete(slot.promise);
			slot.resolve();
		};
		try {
			const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
			const response = await fetch(url, { signal: deadline });
			if (!response.ok) throw new Error(`Failed to fetch waveform source: ${response.status}`);
			return { data: await response.arrayBuffer(), release };
		} catch (error) {
			release();
			throw error;
		}
	}

	clearSource({ sourceKey }: { sourceKey: string }): void {
		this.summaries.get(sourceKey)?.controller.abort();
		this.summaries.delete(sourceKey);
	}

	clearAll(): void {
		for (const { controller } of this.summaries.values()) controller.abort();
		this.summaries.clear();
		// decodeAudioData cannot be interrupted. A new project starts its own queue while
		// the previous context finishes and discards its result.
		this.queue = Promise.resolve();
	}

	private trim(): void {
		const completed = [...this.summaries].filter(([, entry]) => entry.bytes !== undefined);
		let bytes = completed.reduce((sum, [, entry]) => sum + (entry.bytes ?? 0), 0);
		let count = completed.length;
		for (const [key, entry] of completed) {
			const size = entry.bytes ?? 0;
			if (size > LIMIT_BYTES || count > LIMIT_ENTRIES || bytes > LIMIT_BYTES) {
				this.summaries.delete(key);
				bytes -= size;
				count--;
			}
		}
	}

	private async buildSummary({
		sourceKey,
		audioBuffer,
		sourceFile,
		audioTrack = 0,
	}: GetSourceWaveformSummaryArgs, version: string | undefined, signal: AbortSignal, remoteData?: ArrayBuffer): Promise<SourceWaveformSummary> {
		if (audioBuffer) return summarizeAudio(sourceKey, audioBuffer, signal);
		if (sourceFile) {
			const summary = await this.fileSummary(sourceKey, sourceFile, version, signal, audioTrack);
			if (summary) return summary;
		}
		// A whole-file decode hears only the file's first track: another one is drawn by streaming or not at all.
		if (audioTrack > 0) throw new Error(`Audio track ${audioTrack + 1} of ${sourceKey} cannot be read here`);
		// Keep decodeAudioData's original sample rate. A different output device can select a
		// different rate, so the persisted summary must include it in the cache key.
		const audioContext = createAudioContext();
		try {
			const key = sourceFile && sourceKey.startsWith("media:") && JSON.stringify([
				1, sourceKey, version, audioContext.sampleRate,
			]);
			if (key) {
				const cached = await this.persisted.get(key).catch(() => null);
				signal.throwIfAborted();
				if (cached) return cached;
			}

			const data = sourceFile ? await (await wholeMediaFile(sourceFile, signal)).arrayBuffer() : remoteData;
			if (!data) throw new Error(`No waveform source available for ${sourceKey}`);
			signal.throwIfAborted();
			// Web Audio decodes off the main thread and takes ownership of the input bytes.
			audioBuffer = await audioContext.decodeAudioData(data);
			signal.throwIfAborted();
			const summary = await summarizeAudio(sourceKey, audioBuffer, signal);
			signal.throwIfAborted();
			if (key) void this.persisted.set({ key, value: summary }).catch(() => undefined);
			return summary;
		} finally {
			await audioContext.close().catch(() => undefined);
		}
	}

	/**
	 * The summary of a file at the file's own sample rate, with packets placed by their timestamps, as
	 * playback reads them: kept in this browser, saved on the server by another one, or read from the
	 * file packet by packet (and then saved on the server). Null when none is saved and the file cannot
	 * be streamed.
	 */
	private async fileSummary(sourceKey: string, file: MediaFile, version: string | undefined, signal: AbortSignal, track: number): Promise<SourceWaveformSummary | null> {
		// Kept apart from whole-file decodes (key 1), whose rate is the audio device's.
		const key = sourceKey.startsWith("media:") && JSON.stringify([2, sourceKey, version]);
		const keep = (summary: SourceWaveformSummary, shared: boolean) => {
			if (key) void this.persisted.set({ key, value: { ...summary, shared } }).catch(() => undefined);
		};
		const share = (summary: SourceWaveformSummary) => {
			void this.shared?.share(file, track, summary).then((done) => {
				if (done) keep(summary, true);
			});
		};
		if (key) {
			const cached = await this.persisted.get(key).catch(() => null);
			signal.throwIfAborted();
			if (cached) {
				// Kept before summaries were saved on the server, or while it could not take one.
				if (!cached.shared) share(cached);
				return cached;
			}
		}
		const saved: WaveformPeaks | null = await this.shared?.read(file, track, signal) ?? null;
		signal.throwIfAborted();
		if (saved) {
			const summary = { ...saved, sourceKey };
			keep(summary, true);
			return summary;
		}
		if (!this.streamPeaks) return null;
		let streamed: StreamedPeaks | null = null;
		try {
			streamed = await this.streamPeaks?.(file, signal, track) ?? null;
		} catch (error) {
			// A file the stream cannot decode is decoded whole instead; one that cannot be read is not
			// read whole (all of a saved video, into memory) to fail again.
			if (error instanceof UnreadableSource) throw error;
		}
		signal.throwIfAborted();
		if (!streamed) return null;
		const summary: SourceWaveformSummary = { sourceKey, bucketSize: WAVEFORM_BUCKET_SIZE, ...streamed };
		keep(summary, false);
		share(summary);
		return summary;
	}
}

async function summarizeAudio(sourceKey: string, buffer: AudioBuffer, signal: AbortSignal): Promise<SourceWaveformSummary> {
	const { length, sampleRate, numberOfChannels } = buffer;
	const amplitudes = new Float32Array(Math.max(1, Math.ceil(length / WAVEFORM_BUCKET_SIZE)));
	// Cap the total number of samples copied per main-thread batch, including multichannel sources.
	const bucketsPerBatch = Math.max(1, Math.floor(1024 / numberOfChannels));
	const samplesPerBatch = bucketsPerBatch * WAVEFORM_BUCKET_SIZE;
	let worker: Worker | undefined;
	try {
		if (typeof Worker !== "undefined") {
			try {
				worker = new Worker(new URL("./peaks.worker.ts", import.meta.url));
			} catch {
				// Browsers that disallow workers can still build a summary in cooperative batches.
			}
		}
		for (let start = 0; start < length; start += samplesPerBatch) {
			await yieldAudioTask(signal);
			const size = Math.min(length - start, samplesPerBatch);
			const read = () => Array.from({ length: numberOfChannels }, (_, channel) => {
				const samples = new Float32Array(size);
				buffer.copyFromChannel(samples, channel, start);
				return samples;
			});
			let peaks: Float32Array | undefined;
			if (worker) {
				try {
					peaks = await workerPeaks(worker, read(), size, signal);
				} catch {
					signal.throwIfAborted();
					worker.terminate();
					worker = undefined;
				}
			}
			peaks ??= waveformPeaks(read(), size);
			amplitudes.set(peaks, start / WAVEFORM_BUCKET_SIZE);
		}
		return { sourceKey, sampleRate, totalSamples: length, bucketSize: WAVEFORM_BUCKET_SIZE, amplitudes };
	} finally {
		worker?.terminate();
	}
}

function workerPeaks(worker: Worker, channels: Float32Array<ArrayBuffer>[], length: number, signal: AbortSignal) {
	let abort: () => void;
	return new Promise<Float32Array>((resolve, reject) => {
		abort = () => reject(signal.reason);
		signal.addEventListener("abort", abort, { once: true });
		worker.onmessage = ({ data }: MessageEvent<Float32Array>) => resolve(data);
		worker.onerror = (error) => reject(error);
		worker.postMessage({ channels, length }, channels.map(({ buffer }) => buffer));
	}).finally(() => {
		signal.removeEventListener("abort", abort);
		worker.onmessage = null;
		worker.onerror = null;
	});
}

export const waveformCache = new WaveformCache();
