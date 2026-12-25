import type {
	AudioElement,
	VideoElement,
	LibraryAudioElement,
	RetimeConfig,
	SceneTracks,
	TScene,
} from "@/timeline";
import { trackBuses, type TrackBus } from "@/media/track-sound";
import { expandCompoundAudioTracks, isCompoundElement } from "@/timeline/compound";
import { audioTrackKey, audioTrackOf } from "@/media/audio-track";
import type { MediaAsset } from "@/media/types";
import type { MediaFile } from "@/media/media-file";
import type { AudioCapableElement } from "@/timeline/audio-state";
import {
	isElementSilent,
	resolveEffectiveAudioGain,
} from "@/timeline/audio-state";
import { doesElementHaveEnabledAudio, isSourceAudioEnabled } from "@/timeline/audio-separation";
import { canElementHaveAudio, hasMediaId } from "@/timeline/element-utils";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { mediaSupportsAudio } from "@/media/media-utils";
import { clipSpeed } from "@/retime/curve";
import { TICKS_PER_SECOND } from "@/wasm";
import {
	computeRmsBuckets,
	type SampleBucket,
} from "@/media/waveform-summary";

export function createAudioContext({
	sampleRate,
}: {
	sampleRate?: number;
} = {}): AudioContext {
	const AudioContextConstructor =
		window.AudioContext ||
		(window as typeof window & { webkitAudioContext?: typeof AudioContext })
			.webkitAudioContext;

	return new AudioContextConstructor(sampleRate ? { sampleRate } : undefined);
}

/** One second of silence (8-bit WAV, 8 kHz). */
const SILENCE = `data:audio/wav;base64,UklGRmAfAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YTwfAACA${"gICA".repeat(2665)}`;
const WAKE_LIMIT_MS = 3000;

/**
 * Wakes a sleeping sound card without holding up the page. A context opened on a sleeping card blocks the page
 * until the card answers (0.7 s on a laptop); a media element waits for it in the background. Resolves once
 * its silence plays, and a context opened during that second opens at once. Where the browser refuses to
 * play it, the context wakes the card itself.
 */
export async function wakeSoundCard(): Promise<void> {
	if (typeof Audio === "undefined") return;
	let limit: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([
		new Audio(SILENCE).play().catch(() => {}),
		new Promise((resolve) => { limit = setTimeout(resolve, WAKE_LIMIT_MS); }),
	]);
	clearTimeout(limit);
}

export interface DecodedAudio {
	samples: Float32Array;
	sampleRate: number;
}

export async function decodeAudioBuffer({
	arrayBuffer,
	sampleRate,
}: {
	arrayBuffer: ArrayBuffer;
	sampleRate?: number;
}): Promise<AudioBuffer> {
	const audioContext = createAudioContext({ sampleRate });
	try {
		return await audioContext.decodeAudioData(arrayBuffer);
	} finally {
		await audioContext.close().catch((error) => {
			console.warn("Failed to close audio context:", error);
		});
	}
}

export async function decodeAudioToFloat32({
	audioBlob,
	sampleRate,
}: {
	audioBlob: Blob;
	sampleRate?: number;
}): Promise<DecodedAudio> {
	const arrayBuffer = await audioBlob.arrayBuffer();
	const audioBuffer = await decodeAudioBuffer({ arrayBuffer, sampleRate });

	// mix down to mono
	const numChannels = audioBuffer.numberOfChannels;
	const length = audioBuffer.length;
	const samples = new Float32Array(length);

	for (let i = 0; i < length; i++) {
		let sum = 0;
		for (let channel = 0; channel < numChannels; channel++) {
			sum += audioBuffer.getChannelData(channel)[i];
		}
		samples[i] = sum / numChannels;
	}

	return { samples, sampleRate: audioBuffer.sampleRate };
}

export interface AudibleElementCandidate<T = MediaAsset> {
	element: AudioElement | VideoElement;
	mediaAsset: T | null;
	/** The tracks with effects its sound goes through, the innermost first. */
	buses?: TrackBus[];
}

export function collectAudibleCandidates<T extends Pick<MediaAsset, "id" | "type" | "hasAudio">>({
	tracks: sceneTracks,
	mediaAssets,
	scenes = [],
	rangeStart = 0,
	duration = Infinity,
	includeMissingVideo = false,
	silentMissingVideoIds,
}: {
	tracks: SceneTracks;
	mediaAssets: T[];
	/** All project scenes; needed to mix the audio inside compound clips. */
	scenes?: TScene[];
	rangeStart?: number;
	duration?: number;
	/** Include enabled video audio even when its file is absent, for export preflight. */
	includeMissingVideo?: boolean;
	silentMissingVideoIds?: ReadonlySet<string>;
}): AudibleElementCandidate<T>[] {
	const tracks = expandCompoundAudioTracks({ tracks: sceneTracks, scenes });
	const allTracks = [...tracks.overlay, tracks.main, ...tracks.audio];
	const mediaMap = new Map(mediaAssets.map((a) => [a.id, a]));
	const candidates: AudibleElementCandidate<T>[] = [];

	for (const track of allTracks) {
		if (isTrackSilent(track)) continue;
		const buses = trackBuses(track);

		for (const element of track.elements) {
			if (!canElementHaveAudio(element)) continue;
			if (element.duration <= 0 || element.startTime >= duration || element.startTime + element.duration <= rangeStart) continue;

			const mediaAsset = hasMediaId(element)
				? (mediaMap.get(element.mediaId) ?? null)
				: null;
			const enabled = element.type === "video" && mediaAsset?.type !== "video" && includeMissingVideo
				? !silentMissingVideoIds?.has(element.mediaId) && isSourceAudioEnabled({ element })
				: doesElementHaveEnabledAudio({ element, mediaAsset });
			if (!enabled) continue;

			candidates.push({ element, mediaAsset, ...(buses.length > 0 && { buses }) });
		}
	}

	return candidates;
}

export function timelineHasAudio({
	tracks,
	mediaAssets,
	scenes,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	scenes?: TScene[];
}): boolean {
	return collectAudibleCandidates({ tracks, mediaAssets, scenes }).some(
		({ element }) => !isElementSilent({ element }),
	);
}

/**
 * Whether a clip with sound sits on the timeline, heard or not: muted, on a muted or hidden track, a
 * video whose own sound is off, or inside a compound clip that is any of these. Where
 * {@link timelineHasAudio} is false, this tells a timeline with nothing to hear from one whose sound
 * is there but switched off. A compound clip counts its whole content, also the part trimmed away.
 */
export function timelineHasSoundSource({
	tracks,
	mediaAssets,
	scenes = [],
}: {
	tracks: SceneTracks;
	mediaAssets: Pick<MediaAsset, "id" | "hasAudio">[];
	scenes?: TScene[];
}): boolean {
	const mediaMap = new Map(mediaAssets.map((asset) => [asset.id, asset]));
	const open = new Set<string>();
	const hasSound = (sceneTracks: SceneTracks): boolean =>
		[...sceneTracks.overlay, sceneTracks.main, ...sceneTracks.audio].some((track) => track.elements.some((element) => {
			if (element.duration <= 0) return false;
			if (isCompoundElement(element)) {
				const nested = scenes.find((scene) => scene.id === element.sceneId);
				// A compound inside itself is a broken project; its sound is counted once.
				if (!nested || open.has(nested.id)) return false;
				open.add(nested.id);
				try {
					return hasSound(nested.tracks);
				} finally {
					open.delete(nested.id);
				}
			}
			if (!canElementHaveAudio(element)) return false;
			if (element.type === "audio") return true;
			const mediaAsset = hasMediaId(element) ? mediaMap.get(element.mediaId) : undefined;
			return mediaAsset !== undefined && mediaAsset.hasAudio !== false;
		}));
	return hasSound(tracks);
}

/**
 * How far a clip's stored source cut may sit from `trimStart + duration * rate` and still be its cut.
 * Each split, crop or trim of a retimed clip rounds the source by up to half a tick, so many of them
 * drift the two apart by several ticks (more than one native sample). A stale record (a duration
 * edit that took the timeline length for the source length) is off by `duration * (rate - 1)`,
 * far more than this.
 */
const STORED_CUT_DRIFT = TICKS_PER_SECOND / 1000;

export function resolvePitchSourceEnd(element: AudioCapableElement): {
	sourceEnd: number;
	boundSourceEnd?: boolean;
} {
	const sourceSpan = clipSpeed(element).sourceAt(element.duration);
	const projectedEnd = (element.trimStart + sourceSpan) / TICKS_PER_SECOND;
	if (element.sourceDuration !== undefined) {
		const storedEnd = element.sourceDuration - element.trimEnd;
		const storedSpan = storedEnd - element.trimStart;
		const tolerance = STORED_CUT_DRIFT;
		if (sourceSpan - storedSpan > tolerance) {
			// A short stored span can come from valid edits or stale duration metadata.
			// Keep the original trailing reads until the timeline can distinguish them.
			return { sourceEnd: projectedEnd, boundSourceEnd: false };
		}
		if (storedSpan > 0 && storedSpan <= sourceSpan + tolerance) {
			return { sourceEnd: storedEnd / TICKS_PER_SECOND };
		}
	}
	return { sourceEnd: projectedEnd };
}

interface AudioMixSource {
	timelineElement: AudioCapableElement;
	file: MediaFile;
	startTime: number;
	duration: number;
	trimStart: number;
	trimEnd: number;
	volume: number;
	retime?: RetimeConfig;
	/** The file's audio track that is heard, when it is not the first (see audioTrackOf). */
	audioTrack?: number;
}

export interface AudioClipSource {
	timelineElement: AudioCapableElement;
	id: string;
	/** One per file and audio track: clips of the same track share a decoder. */
	sourceKey: string;
	file: MediaFile;
	startTime: number;
	duration: number;
	trimStart: number;
	trimEnd: number;
	volume: number;
	muted: boolean;
	retime?: RetimeConfig;
	audioTrack?: number;
	/** The tracks with effects it goes through, the innermost first. */
	buses?: TrackBus[];
}

async function fetchLibraryAudioSource({
	element,
	volume,
	signal,
}: {
	element: LibraryAudioElement;
	volume: number;
	signal?: AbortSignal;
}): Promise<AudioMixSource | null> {
	try {
		const response = await fetch(element.sourceUrl, { signal });
		if (!response.ok) {
			throw new Error(`Library audio fetch failed: ${response.status}`);
		}

		const blob = await response.blob();
		const file = new File([blob], `${element.name}.mp3`, {
			type: "audio/mpeg",
		});

		return {
			timelineElement: element,
			file,
			startTime: element.startTime / TICKS_PER_SECOND,
			duration: element.duration / TICKS_PER_SECOND,
			trimStart: element.trimStart / TICKS_PER_SECOND,
			trimEnd: element.trimEnd / TICKS_PER_SECOND,
			volume,
			retime: element.retime,
		};
	} catch (error) {
		if (!signal?.aborted) console.warn("Failed to fetch library audio:", error);
		return null;
	}
}

/** A library sound still to fetch, with what its clip needs once it arrives. */
export interface LibraryAudioRequest {
	element: LibraryAudioElement;
	muted: boolean;
	volume: number;
	buses?: TrackBus[];
}

export async function fetchLibraryAudioClip({
	element,
	muted,
	volume,
	buses,
	signal,
}: LibraryAudioRequest & { signal?: AbortSignal }): Promise<AudioClipSource | null> {
	const source = await fetchLibraryAudioSource({ element, volume, signal });
	return source && { ...source, id: element.id, sourceKey: element.id, muted, ...(buses && { buses }) };
}

function collectMediaAudioSource({
	element,
	mediaAsset,
	volume,
}: {
	element: AudioCapableElement;
	mediaAsset: MediaAsset;
	volume: number;
}): AudioMixSource {
	return {
		timelineElement: element,
		file: mediaAsset.file,
		startTime: element.startTime / TICKS_PER_SECOND,
		duration: element.duration / TICKS_PER_SECOND,
		trimStart: element.trimStart / TICKS_PER_SECOND,
		trimEnd: element.trimEnd / TICKS_PER_SECOND,
		volume,
		retime: element.retime,
		...(audioTrackOf(mediaAsset) > 0 && { audioTrack: audioTrackOf(mediaAsset) }),
	};
}

function collectMediaAudioClip({
	element,
	mediaAsset,
	muted,
	volume,
}: {
	element: AudioCapableElement;
	mediaAsset: MediaAsset;
	muted: boolean;
	volume: number;
}): AudioClipSource {
	return {
		...collectMediaAudioSource({ element, mediaAsset, volume }),
		id: element.id,
		sourceKey: audioTrackKey(mediaAsset.id, audioTrackOf(mediaAsset)),
		muted,
	};
}

export async function collectAudioClips({
	tracks,
	mediaAssets,
	scenes = [],
	signal,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	scenes?: TScene[];
	signal?: AbortSignal;
}): Promise<AudioClipSource[]> {
	const { clips, library } = gatherAudioClips({ tracks, mediaAssets, scenes });
	const fetched = await Promise.all(library.map((request) => fetchLibraryAudioClip({ ...request, signal })));
	for (const clip of fetched) {
		if (clip) clips.push(clip);
	}
	return clips;
}

/** The clips whose audio is already here, and the library sounds that still have to be fetched. */
export function gatherAudioClips({
	tracks: sceneTracks,
	mediaAssets,
	scenes = [],
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	scenes?: TScene[];
}): { clips: AudioClipSource[]; library: LibraryAudioRequest[] } {
	const tracks = expandCompoundAudioTracks({ tracks: sceneTracks, scenes });
	const orderedTracks = [...tracks.overlay, tracks.main, ...tracks.audio];
	const clips: AudioClipSource[] = [];
	const mediaMap = new Map<string, MediaAsset>(
		mediaAssets.map((asset) => [asset.id, asset]),
	);
	const library: LibraryAudioRequest[] = [];

	for (const track of orderedTracks) {
		const isTrackMuted = isTrackSilent(track);
		const path = trackBuses(track);
		const through = path.length > 0 && { buses: path };

		for (const element of track.elements) {
			if (!canElementHaveAudio(element)) continue;

			const mediaAsset = hasMediaId(element)
				? (mediaMap.get(element.mediaId) ?? null)
				: null;
			if (!doesElementHaveEnabledAudio({ element, mediaAsset })) continue;

			const muted = isTrackMuted || isElementSilent({ element });
			const volume = resolveEffectiveAudioGain({
				element,
				trackMuted: isTrackMuted,
				localTime: 0,
			});

			if (element.type === "audio") {
				if (element.sourceType === "upload") {
					const mediaAsset = mediaMap.get(element.mediaId);
					if (!mediaAsset) continue;

					clips.push({ ...collectMediaAudioClip({ element, mediaAsset, muted, volume }), ...through });
				} else {
					library.push({ element, muted, volume, ...through });
				}
				continue;
			}

			if (element.type === "video") {
				if (mediaAsset && mediaSupportsAudio({ media: mediaAsset })) {
					clips.push({ ...collectMediaAudioClip({ element, mediaAsset, muted, volume }), ...through });
				}
			}
		}
	}

	return { clips, library };
}

function collectPeakRange({
	buffer,
	count,
	startSample,
	endSample,
}: {
	buffer: AudioBuffer;
	count: number;
	startSample: number;
	endSample: number;
}): Float32Array {
	const channels = buffer.numberOfChannels;
	const peaks = new Float32Array(count);

	for (let c = 0; c < channels; c++) {
		const data = buffer.getChannelData(c);
		for (let i = 0; i < count; i++) {
			const { bucketStart: start, bucketEnd: end } = getSampleBucketRange({
				startSample,
				endSample,
				bucketIndex: i,
				bucketCount: count,
			});
			for (let j = start; j < end; j++) {
				const abs = Math.abs(data[j]);
				if (abs > peaks[i]) peaks[i] = abs;
			}
		}
	}

	return peaks;
}

export function extractPeakRange({
	buffer,
	count,
	startSample,
	endSample,
}: {
	buffer: AudioBuffer;
	count: number;
	startSample: number;
	endSample: number;
}): number[] {
	return Array.from(
		collectPeakRange({
			buffer,
			count,
			startSample,
			endSample,
		}),
	);
}

export function getSampleBucketRange({
	startSample,
	endSample,
	bucketIndex,
	bucketCount,
}: {
	startSample: number;
	endSample: number;
	bucketIndex: number;
	bucketCount: number;
}): {
	bucketStart: number;
	bucketEnd: number;
} {
	const rangeLength = Math.max(0, endSample - startSample);
	const bucketStart =
		startSample + Math.floor((bucketIndex * rangeLength) / bucketCount);
	const bucketEnd =
		startSample + Math.floor(((bucketIndex + 1) * rangeLength) / bucketCount);
	return {
		bucketStart,
		bucketEnd: Math.max(bucketStart, bucketEnd),
	};
}

export function extractRmsBuckets({
	buffer,
	buckets,
}: {
	buffer: AudioBuffer;
	buckets: SampleBucket[];
}): number[] {
	return computeRmsBuckets({ buffer, buckets });
}

/**
 * Computes per-bucket waveform amplitude using the maximum RMS over a short
 * analysis window inside each bucket.
 *
 * A naive mean-RMS over a whole bucket averages silence together with nearby
 * sound, which smears transitions (e.g. the onset of speech) across the
 * bucket and makes the waveform respond late. Taking the max over fixed
 * short windows (~20 ms) preserves the smooth, non-jittery RMS character
 * while making transitions land where they actually happen in the audio.
 *
 * Channels are combined per-window before taking the max, so the measure
 * reflects total energy regardless of stereo layout.
 */
export function extractRmsRange({
	buffer,
	count,
	startSample,
	endSample,
}: {
	buffer: AudioBuffer;
	count: number;
	startSample: number;
	endSample: number;
}): number[] {
	return extractRmsBuckets({
		buffer,
		buckets: Array.from({ length: count }, (_, bucketIndex) =>
			getSampleBucketRange({
				startSample,
				endSample,
				bucketIndex,
				bucketCount: count,
			}),
		),
	});
}
