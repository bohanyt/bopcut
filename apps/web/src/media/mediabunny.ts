import {
	AudioSampleSink,
	type Input,
	IsobmffInputFormat,
	type InputVideoTrack,
} from "mediabunny";
import { EXPORT_SAMPLE_RATE as SAMPLE_RATE, mixTimelineAudio } from "@/media/audio-mixdown";
import type { SceneTracks, TScene } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import type { MediaFile } from "@/media/media-file";
import { TICKS_PER_SECOND } from "@/wasm";
import { drawFrame } from "./hdr-picture";
import { hdrTransfer } from "./hdr-tone";
import { renderThumbnailDataUrl } from "./thumbnail";
import { INCOMPLETE_TRACK, checkPacketTail, estimateFrameRate, getDecodableVideoTrack, withFirstSample, withFirstVideoFrame, withSoftwareRetry, withVideoInput } from "./video-probe";

export type VideoFileData = {
	duration: number;
	width: number;
	height: number;
	fps: number;
	hasAudio: boolean;
	/** How many audio tracks the file has (a recording can keep the mix, the microphone and the game apart). */
	audioTracks: number;
	audioUnavailable: boolean;
	/** HDR (PQ or HLG): the editor shows and exports it as 8-bit SDR, so colors can look different. */
	hdr: boolean;
	thumbnailUrl: string | null;
};

/** The audio track's length read from the file itself, NaN when it cannot be read. */
export function readAudioDuration({ file, signal }: { file: File; signal?: AbortSignal }): Promise<number> {
	return withVideoInput(file, signal, async (input) => {
		const track = await input.getPrimaryAudioTrack();
		return track ? await track.computeDuration() : Number.NaN;
	}).catch((error) => {
		if (signal?.aborted) throw error;
		return Number.NaN;
	});
}

/** A sound file this editor cannot read or decode (an AIFF, a codec the browser lacks, damaged data). */
export const UNDECODABLE_AUDIO = "This sound cannot be decoded here. Convert it to WAV, MP3, M4A or FLAC.";
const NO_AUDIO_TRACK = "No audio track found";

/**
 * Why a sound file cannot be used, or null. The preview and the export read sound with this reader, not
 * with the browser's player, so a file it cannot open or decode would play silent and then fail the
 * export: it is refused at import, in every browser.
 *
 * An MP4 or M4A cut short (a download or upload that stopped) keeps its index at the start, so it still
 * reports its full length while the end is missing. That family's packets are checked to the end, since
 * its index lists data the file must hold.
 */
export async function audioFileProblem({ file, signal }: { file: File; signal?: AbortSignal }): Promise<string | null> {
	try {
		return await withVideoInput(file, signal, async (input) => {
			const track = await input.getPrimaryAudioTrack();
			if (!track) return NO_AUDIO_TRACK;
			if (!await track.canDecode()) return UNDECODABLE_AUDIO;
			if ((await input.getFormat()) instanceof IsobmffInputFormat) await checkPacketTail(track, signal);
			// From where the preview and the export start reading (0, or a later first packet), so a damaged
			// pre-roll packet before 0, which they skip, does not refuse the file.
			const timestamp = Math.max(0, await track.getFirstTimestamp());
			signal?.throwIfAborted();
			// Some codecs consume priming packets before they emit a decoded sample.
			const decoded = await withFirstSample(new AudioSampleSink(track).samples(timestamp), signal, Boolean);
			return decoded ? null : UNDECODABLE_AUDIO;
		});
	} catch (error) {
		signal?.throwIfAborted();
		return error instanceof Error && error.message === INCOMPLETE_TRACK ? INCOMPLETE_TRACK : UNDECODABLE_AUDIO;
	}
}

export async function readVideoFile({
	file,
	signal,
}: {
	file: MediaFile;
	signal?: AbortSignal;
}): Promise<VideoFileData> {
	return withVideoInput(file, signal, async (input) => {
		const videoTrack = await getDecodableVideoTrack(input);
		signal?.throwIfAborted();
		const duration = await videoTrack.computeDuration();
		if (!Number.isFinite(duration) || duration <= 0) {
			throw new Error("The file does not have a finite video duration");
		}
		await checkPacketTail(videoTrack, signal);
		// Read side by side: none waits for another. Only the first frame uses the video decoder (a phone
		// may have just one); the frame rate comes from packet times and the sound check from the audio decoder.
		const [fps, transfer, thumbnailUrl, audio, audioTracks] = await allInOrder([
			estimateFrameRate(videoTrack, signal),
			// Color metadata only feeds a notice: a file without readable metadata imports as before.
			// The DOM type lists only SDR curves; Mediabunny also reports "pq" and "hlg".
			Promise.resolve().then(() => videoTrack.getColorSpace()).then(({ transfer }): string | null | undefined => transfer, () => null),
			firstFrameThumbnail(videoTrack, signal),
			readVideoAudio(input, signal),
			// Only counted: a file whose track list cannot be read is still imported, as one with a single track.
			input.getAudioTracks().then((tracks) => tracks.length, () => 0),
		]);
		const { displayWidth: width, displayHeight: height } = videoTrack;

		return {
			duration: Math.max(duration, audio.duration),
			width,
			height,
			fps,
			hasAudio: audio.duration > 0,
			audioTracks,
			audioUnavailable: audio.unavailable,
			hdr: hdrTransfer(transfer) !== null,
			thumbnailUrl,
		};
	});
}

/**
 * The values of `reads` once every one has ended, or the first failure in their order. Unlike Promise.all
 * it waits for the others before throwing, so none still decodes when the caller disposes the input.
 */
async function allInOrder<T extends readonly unknown[]>(reads: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
	const results = await Promise.allSettled(reads);
	const failed = results.find((result) => result.status === "rejected");
	if (failed) throw failed.reason;
	return results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as unknown as T;
}

function firstFrameThumbnail(track: InputVideoTrack, signal?: AbortSignal) {
	return withSoftwareRetry(track, signal, (decoded) => withFirstVideoFrame(decoded, signal, (frame) => {
		try {
			return renderThumbnailDataUrl({
				width: track.displayWidth, height: track.displayHeight,
				draw: ({ context, width, height }) => drawFrame(context, hdrTransfer(frame.colorSpace?.transfer), (drawn) => frame.draw(drawn, 0, 0, width, height)),
			});
		} catch {
			return null;
		}
	}));
}

export function readVideoThumbnail(file: MediaFile, signal: AbortSignal): Promise<string | null> {
	return withVideoInput(file, signal, async (input) =>
		firstFrameThumbnail(await getDecodableVideoTrack(input), signal),
	);
}

async function readVideoAudio(input: Input, signal?: AbortSignal) {
	const unavailable = { duration: 0, unavailable: true };
	try {
		signal?.throwIfAborted();
		const track = await input.getPrimaryAudioTrack();
		if (!track) return { duration: 0, unavailable: false };
		if (!await track.canDecode()) return unavailable;
		const duration = await track.computeDuration();
		if (!Number.isFinite(duration) || duration <= 0) return unavailable;
		await checkPacketTail(track, signal);
		const timestamp = await track.getFirstTimestamp();
		signal?.throwIfAborted();
		// Some codecs consume priming packets before they emit a decoded sample.
		const sample = await withFirstSample(new AudioSampleSink(track).samples(timestamp), signal, Boolean);
		return sample ? { duration, unavailable: false } : unavailable;
	} catch {
		signal?.throwIfAborted();
		return unavailable;
	}
}

const NUM_CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const EMPTY_TIMELINE_SILENT_DURATION_SECONDS = 0.1;
const MIN_SILENT_DURATION_SECONDS = 0.001;

export const extractTimelineAudio = async ({
	tracks,
	mediaAssets,
	totalDuration,
	onProgress,
	scenes,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	totalDuration: number;
	onProgress?: (progress: number) => void;
	scenes?: TScene[];
}): Promise<Blob> => {
	const duration = totalDuration === 0 ? EMPTY_TIMELINE_SILENT_DURATION_SECONDS : totalDuration / TICKS_PER_SECOND;
	const maxSamples = Math.ceil(Math.max(MIN_SILENT_DURATION_SECONDS, duration) * SAMPLE_RATE);
	if (maxSamples * NUM_CHANNELS * BYTES_PER_SAMPLE > 0xffffffff - 36) {
		throw new Error("Timeline audio exceeds the WAV size limit.");
	}

	if (totalDuration !== 0) onProgress?.(10);
	const parts: Blob[] = [];
	let samples = 0;
	for await (const block of mixTimelineAudio({ tracks, mediaAssets, duration: totalDuration, scenes })) {
		const left = block.getChannelData(0);
		const right = block.getChannelData(1);
		const pcm = new ArrayBuffer(block.length * NUM_CHANNELS * BYTES_PER_SAMPLE);
		const view = new DataView(pcm);
		for (let i = 0; i < block.length; i++) {
			writePcmSample(view, i * 4, left[i]);
			writePcmSample(view, i * 4 + 2, right[i]);
		}
		samples += block.length;
		parts.push(new Blob([pcm]));
	}

	if (!parts.length) {
		let remainingBytes = maxSamples * NUM_CHANNELS * BYTES_PER_SAMPLE;
		const silence = new Blob([new ArrayBuffer(Math.min(remainingBytes, SAMPLE_RATE * NUM_CHANNELS * BYTES_PER_SAMPLE))]);
		while (remainingBytes >= silence.size) {
			parts.push(silence);
			remainingBytes -= silence.size;
		}
		if (remainingBytes) parts.push(silence.slice(0, remainingBytes));
		samples = maxSamples;
	}
	if (totalDuration !== 0) onProgress?.(90);
	const blob = new Blob([createWavHeader(samples), ...parts], { type: "audio/wav" });
	if (totalDuration !== 0) onProgress?.(100);
	return blob;
};

function writePcmSample(view: DataView, offset: number, value: number): void {
	const sample = Math.max(-1, Math.min(1, value));
	view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
}

function createWavHeader(numSamples: number): ArrayBuffer {
	const dataSize = numSamples * NUM_CHANNELS * BYTES_PER_SAMPLE;
	const buffer = new ArrayBuffer(44);
	const view = new DataView(buffer);

	writeString({ view, offset: 0, str: "RIFF" });
	view.setUint32(4, 36 + dataSize, true);
	writeString({ view, offset: 8, str: "WAVE" });
	writeString({ view, offset: 12, str: "fmt " });
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, NUM_CHANNELS, true);
	view.setUint32(24, SAMPLE_RATE, true);
	view.setUint32(28, SAMPLE_RATE * NUM_CHANNELS * BYTES_PER_SAMPLE, true);
	view.setUint16(32, NUM_CHANNELS * BYTES_PER_SAMPLE, true);
	view.setUint16(34, BYTES_PER_SAMPLE * 8, true);
	writeString({ view, offset: 36, str: "data" });
	view.setUint32(40, dataSize, true);
	return buffer;
}

function writeString({
	view,
	offset,
	str,
}: {
	view: DataView;
	offset: number;
	str: string;
}): void {
	for (let i = 0; i < str.length; i++) {
		view.setUint8(offset + i, str.charCodeAt(i));
	}
}
