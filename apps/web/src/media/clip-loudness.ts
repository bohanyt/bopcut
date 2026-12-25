// Normalize loudness: a clip's volume set so the clip, as it is heard (its volume, fades and audio
// effects, and for a compound clip everything inside it), measures a loudness target. The clip is mixed
// alone, as an export mixes it, and measured with the export's loudness meter (BS.1770). Its volume comes
// before its effects, so a compressor, gate, de-esser or limiter changes how much a dB of volume adds:
// such a clip is measured again at the new volume and corrected, as an export corrects its gain.
import { isLeafChannelData } from "@/animation/channel-data";
import { isScalarChannel } from "@/animation/interpolation";
import { audioFxActive, readAudioChain } from "@/media/audio-chain";
import { EXPORT_SAMPLE_RATE, mixFrames, mixTimelineAudio } from "@/media/audio-mixdown";
import { createLoudnessMeter } from "@/media/loudness-meter";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TScene } from "@/timeline";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import type { ElementRef, TimelineElement, TimelineTrack } from "@/timeline/types";

/** The loudness a clip is brought to (LUFS): speech as podcasts and Apple Music play it, music as YouTube and TikTok do. */
export const NORMALIZE_TARGETS = { voice: -16, music: -14 } as const;
export type NormalizeTarget = keyof typeof NORMALIZE_TARGETS;

/** How close (LU) a measured clip must come to the target before its volume stops being corrected. */
export const NORMALIZE_TOLERANCE = 0.3;
/** Measurements after the first, for a clip whose effects depend on its level. */
const CHECK_PASSES = 2;
/**
 * The loudness a dB of volume adds, as measured, is taken within these: a compressor or limiter that
 * holds the clip would otherwise call for a jump that only crushes it (it is then short of the target).
 */
const MIN_SLOPE = 0.4;
const MAX_SLOPE = 1.5;

/** A clip whose volume this sets: one with sound of its own, or a compound clip (its volume moves all it holds). */
export function hasNormalizableSound(element: TimelineElement, hasAudio: boolean): boolean {
	if (element.type === "audio" || element.type === "compound") return true;
	return element.type === "video" && element.isSourceAudioEnabled !== false && hasAudio;
}

/** Whether a dB of volume can add more or less than a dB of loudness: a level-dependent effect, or a compound's inner clips. */
export function levelDependent(element: TimelineElement): boolean {
	if (element.type === "compound") return true;
	if (element.type !== "audio" && element.type !== "video") return false;
	const params = element.params as Record<string, unknown>;
	// The radio voice saturates (louder input, less added); muffled, echo, robot and reverb only add up.
	return readAudioChain(params).some((fx) => fx !== "eq" && fx !== "rev" && (fx !== "fx" || params.audioEffect === "radio") && audioFxActive(fx, params));
}

/** The clip's volume keys, when its volume is keyframed. */
function volumeKeys(element: TimelineElement) {
	const data = element.animations?.volume;
	return data && isLeafChannelData(data) && isScalarChannel(data) && data.keys.length > 0 ? data : null;
}

const volumeOf = (element: TimelineElement) => {
	const value = (element.params as { volume?: unknown }).volume;
	return typeof value === "number" ? value : 0;
};

/**
 * How far (dB) the clip's volume can move up and down within the volume range: the same for its volume
 * and every volume key, so a keyframed volume keeps its shape.
 */
export function volumeRoom(element: TimelineElement): { down: number; up: number } {
	// A keyframed volume plays its keys; the plain volume is not heard then.
	const values = volumeKeys(element)?.keys.map(({ value }) => value) ?? [volumeOf(element)];
	return { down: VOLUME_DB_MIN - Math.min(...values), up: VOLUME_DB_MAX - Math.max(...values) };
}

const roundVolume = (value: number) => Math.round(Math.max(VOLUME_DB_MIN, Math.min(VOLUME_DB_MAX, value)) * 100) / 100;

/** The change that moves a clip's volume, and each of its volume keys, by `shift` dB. */
export function volumeShiftPatch(element: TimelineElement, shift: number): Partial<TimelineElement> {
	const patch = { params: { volume: roundVolume(volumeOf(element) + shift) } } as Partial<TimelineElement>;
	const keyed = volumeKeys(element);
	if (keyed) {
		patch.animations = {
			...element.animations,
			volume: { ...keyed, keys: keyed.keys.map((key) => ({ ...key, value: roundVolume(key.value + shift) })) },
		};
	}
	return patch;
}

/**
 * The tracks with only the clip on them, heard: its track and the clip unmuted and shown, every other
 * clip gone, and without the track's effects, which hear all its clips together. Null when the clip is not there.
 */
export function clipAlone(tracks: SceneTracks, clip: ElementRef, shift = 0): SceneTracks | null {
	let found = false;
	const keep = <T extends TimelineTrack>(track: T): T => {
		if (track.id !== clip.trackId) return { ...track, elements: [] };
		const element = track.elements.find(({ id }) => id === clip.elementId);
		if (!element) return { ...track, elements: [] };
		found = true;
		// As the timeline applies a change: its params go over the clip's.
		const patch = shift ? volumeShiftPatch(element, shift) : {};
		const heard = { ...element, ...patch, params: { ...element.params, ...patch.params, muted: false }, ...("hidden" in element && { hidden: false }) } as TimelineElement;
		return { ...track, ...("muted" in track && { muted: false }), ...("hidden" in track && { hidden: false }), ...("audioFx" in track && { audioFx: undefined }), elements: [heard] } as T;
	};
	const alone = { overlay: tracks.overlay.map(keep), main: keep(tracks.main), audio: tracks.audio.map(keep) };
	return found ? alone : null;
}

/** A clip's level as heard: integrated loudness (LUFS) and sample peak (dBFS); -Infinity for silence. */
export type ClipLevel = { loudness: number; peak: number };

/** Mixes the clip alone, with its volume moved by `shift` dB, and measures it. Null when the clip is not there. */
export async function measureClipLevel({ tracks, scenes, mediaAssets, clip, shift = 0, signal, onProgress }: {
	tracks: SceneTracks;
	scenes: TScene[];
	mediaAssets: MediaAsset[];
	clip: ElementRef;
	shift?: number;
	signal?: AbortSignal;
	/** The share of the clip measured so far. */
	onProgress?: (done: number) => void;
}): Promise<ClipLevel | null> {
	const alone = clipAlone(tracks, clip, shift);
	const element = alone && ([...alone.overlay, alone.main, ...alone.audio] as TimelineTrack[]).flatMap(({ elements }): TimelineElement[] => elements)[0];
	if (!alone || !element) return null;
	// The mix leaves out a clip whose file is not in Media; it is not silent.
	if ("mediaId" in element && !mediaAssets.some(({ id, file }) => id === element.mediaId && file)) {
		throw new ClipUnreadable(element.name);
	}
	const sampleRate = EXPORT_SAMPLE_RATE;
	const meter = createLoudnessMeter(sampleRate);
	const frames = mixFrames({ duration: element.duration, sampleRate });
	let read = 0;
	let peak = 0;
	let missing: string | null = null;
	const blocks = mixTimelineAudio({
		tracks: alone, scenes, mediaAssets, sampleRate, signal,
		rangeStart: element.startTime, duration: element.startTime + element.duration,
		onFailure: (failure) => { missing ??= failure.name; },
		onMixed: (block) => {
			const left = block.getChannelData(0);
			const right = block.getChannelData(1);
			meter.add([left, right]);
			for (let i = 0; i < block.length; i++) {
				const loudest = Math.max(Math.abs(left[i]), Math.abs(right[i]));
				if (loudest > peak) peak = loudest;
			}
		},
	});
	for await (const block of blocks) {
		signal?.throwIfAborted();
		read += block.length;
		onProgress?.(frames ? Math.min(1, read / frames) : 1);
	}
	if (missing !== null) throw new ClipUnreadable(missing);
	return { loudness: meter.integrated(), peak: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
}

/** A file the clip plays could not be read: it is not measured. */
export class ClipUnreadable extends Error {
	constructor(readonly file: string) {
		super(`Could not read ${file}`);
	}
}

/** What normalizing a clip found: its level before, the volume change, and the level it reaches. */
export type NormalizeResult = {
	before: ClipLevel;
	/** dB added to the clip's volume (and its volume keys). */
	shift: number;
	/** Its level at the new volume (measured, or worked out from the last measurement). */
	after: ClipLevel;
	/** The clip stays short of the target: the volume range, or its own effects (a limiter), stop it. */
	limited: boolean;
};

/**
 * The volume change that brings a clip to `target` LUFS. `measure` mixes the clip with its volume moved
 * by a number of dB; a level-dependent clip is measured again at the new volume and corrected by what a
 * dB was seen to add, at most twice. Null for a silent clip.
 */
export async function findNormalizeShift({ measure, target, room, checks }: {
	measure: (shift: number) => Promise<ClipLevel | null>;
	target: number;
	room: { down: number; up: number };
	/** Measure again after the change (a level-dependent clip). */
	checks: boolean;
}): Promise<NormalizeResult | null> {
	const before = await measure(0);
	if (!before || !Number.isFinite(before.loudness)) return null;
	const fit = (wanted: number) => Math.max(room.down, Math.min(room.up, wanted));
	let shift = fit(target - before.loudness);
	let measured = before;
	let measuredAt = 0;
	// How much loudness a dB of volume adds, from the last two measurements (a secant step).
	let slope = 1;
	for (let pass = 0; checks && pass < CHECK_PASSES && shift !== measuredAt; pass++) {
		const level = await measure(shift);
		if (!level || !Number.isFinite(level.loudness)) break;
		const seen = (level.loudness - measured.loudness) / (shift - measuredAt);
		slope = Math.max(MIN_SLOPE, Math.min(MAX_SLOPE, Number.isFinite(seen) ? seen : 1));
		measured = level;
		measuredAt = shift;
		const missing = target - level.loudness;
		if (Math.abs(missing) <= NORMALIZE_TOLERANCE) break;
		shift = fit(shift + missing / slope);
	}
	// The last change is not measured: it is worked out with the slope last seen.
	const rest = (shift - measuredAt) * slope;
	shift = Math.round(shift * 100) / 100;
	const after = { loudness: measured.loudness + rest, peak: measured.peak + rest };
	return { before, shift, after, limited: Math.abs(target - after.loudness) > NORMALIZE_TOLERANCE };
}
