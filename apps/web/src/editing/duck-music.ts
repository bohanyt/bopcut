// Lower music under speech: the clips that play under a music clip are each heard alone (as the mix
// hears them: muted ones stay silent), where they speak is found from their level (sounds/duck, as the
// agent's ducking finds it), and the music gets volume keyframes that lower it there. The keyframes
// replace the music's own volume keys, as one Undo step, and each one can be moved or deleted after.
import { toast } from "sonner";
import type { AnimationPath, ElementAnimations } from "@/animation/types";
import { upsertPathKeyframe } from "@/animation";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { EXPORT_SAMPLE_RATE, mixTimelineAudio } from "@/media/audio-mixdown";
import { hasNormalizableSound } from "@/media/clip-loudness";
import type { MediaAsset } from "@/media/types";
import { duckKeyframes, mergeSegments, type Segment, speechSegments, type VolumeKeyframe } from "@/sounds/duck";
import type { SceneTracks, TScene } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { lockedRefs } from "@/timeline/lock";
import type { ElementRef, TimelineElement, TimelineTrack } from "@/timeline/types";
import { dismissToast } from "@/utils/toast";
import { mediaTimeFromSeconds, mediaTimeToSeconds, TICKS_PER_SECOND } from "@/wasm";
import { useNormalizing } from "./normalize-loudness";

/** How far the music goes down while someone speaks (dB). */
export const DUCK_AMOUNT_DB = -12;
const FRAME_SECONDS = 0.02;
const VOLUME: AnimationPath = "volume";

/** Whether the clip can be lowered under speech: an audio clip (music, from Media or the library). */
export function canDuckMusic(element: TimelineElement): boolean {
	return element.type === "audio";
}

const allTracks = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const seconds = (time: number) => mediaTimeToSeconds({ time: time as never });

/**
 * The clips that can speak under the music: those that play sound and overlap it, other than the music
 * itself, other clips of the same file (a copy of the bed), sounds from the library (music and sound
 * effects), and media whose words were read and held none (Get words found no speech in it).
 */
export function speakingClips(tracks: SceneTracks, music: TimelineElement, mediaAssets: readonly MediaAsset[]): ElementRef[] {
	const from = music.startTime;
	const to = music.startTime + music.duration;
	const assets = new Map(mediaAssets.map((asset) => [asset.id, asset]));
	const musicMedia = "mediaId" in music ? music.mediaId : null;
	return allTracks(tracks).flatMap((track) => track.elements
		.filter((element) => element.id !== music.id && element.startTime < to && element.startTime + element.duration > from)
		.filter((element) => !(element.type === "audio" && element.sourceType === "library"))
		.filter((element) => {
			if (!("mediaId" in element)) return hasNormalizableSound(element, true);
			const asset = assets.get(element.mediaId);
			if (element.mediaId === musicMedia || (Array.isArray(asset?.words) && asset.words.length === 0)) return false;
			return hasNormalizableSound(element, asset?.hasAudio !== false);
		})
		.map((element) => ({ trackId: track.id, elementId: element.id })));
}

/** The tracks with only the clip on them, its track's mute and the clip's own as they are, without the track's effects. */
function onlyClip(tracks: SceneTracks, clip: ElementRef): SceneTracks {
	const keep = <T extends TimelineTrack>(track: T): T =>
		({ ...track, ...("audioFx" in track && { audioFx: undefined }), elements: track.id === clip.trackId ? track.elements.filter(({ id }) => id === clip.elementId) : [] }) as T;
	return { overlay: tracks.overlay.map(keep), main: keep(tracks.main), audio: tracks.audio.map(keep) };
}

/** RMS level (dBFS) per frame of a stereo stream, block by block, as `frameLevels` takes it from mono samples. */
function levelCollector(sampleRate: number) {
	const size = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
	const levels: number[] = [];
	let sum = 0;
	let count = 0;
	const push = () => {
		const rms = Math.sqrt(sum / Math.max(1, count));
		levels.push(rms > 0 ? 20 * Math.log10(rms) : -120);
		sum = 0;
		count = 0;
	};
	return {
		add(left: Float32Array, right: Float32Array) {
			for (let i = 0; i < left.length; i++) {
				const mono = (left[i] + right[i]) / 2;
				sum += mono * mono;
				if (++count === size) push();
			}
		},
		levels() {
			if (count > 0) push();
			return levels;
		},
	};
}

/**
 * Where the clips speak under the music, in seconds from the music's start, and the names of the clips
 * whose file could not be read (left out). Each clip is mixed alone over the part it shares with the
 * music, so a quiet voice finds its own threshold (down to -60 dBFS, as `speechSegments` sets it).
 */
export async function speechUnderMusic({ tracks, scenes, mediaAssets, music, voices, signal, onProgress }: {
	tracks: SceneTracks;
	scenes: TScene[];
	mediaAssets: MediaAsset[];
	music: TimelineElement;
	voices: readonly ElementRef[];
	signal?: AbortSignal;
	onProgress?: (done: number) => void;
}): Promise<{ segments: Segment[]; unreadable: string[] }> {
	const sampleRate = EXPORT_SAMPLE_RATE;
	const musicEnd = music.startTime + music.duration;
	const parts = voices.flatMap((ref) => {
		const element = allTracks(tracks).find(({ id }) => id === ref.trackId)?.elements.find(({ id }) => id === ref.elementId);
		if (!element) return [];
		const from = Math.max(music.startTime, element.startTime);
		const to = Math.min(musicEnd, element.startTime + element.duration);
		return to > from ? [{ ref, element, from, to }] : [];
	});
	const total = parts.reduce((sum, { from, to }) => sum + (to - from), 0);
	let done = 0;
	const found: Segment[] = [];
	const unreadable: string[] = [];
	for (const { ref, element, from, to } of parts) {
		// The mix leaves out a clip whose file is not in Media: it is not silent, it is unread.
		if ("mediaId" in element && !mediaAssets.some(({ id, file }) => id === element.mediaId && file)) {
			unreadable.push(element.name);
			done += to - from;
			continue;
		}
		const collector = levelCollector(sampleRate);
		let failed = false;
		const blocks = mixTimelineAudio({
			tracks: onlyClip(tracks, ref), scenes, mediaAssets, sampleRate, signal, rangeStart: from, duration: to,
			onMixed: (block) => collector.add(block.getChannelData(0), block.getChannelData(1)),
			onFailure: () => { failed = true; },
		});
		for await (const block of blocks) {
			signal?.throwIfAborted();
			done += (block.length / sampleRate) * TICKS_PER_SECOND;
			onProgress?.(total ? Math.min(1, done / total) : 1);
		}
		if (failed) {
			unreadable.push(element.name);
			continue;
		}
		const offset = seconds(from - music.startTime);
		const length = seconds(to - from);
		for (const segment of speechSegments(collector.levels(), { frameSeconds: FRAME_SECONDS })) {
			found.push({ start: segment.start + offset, end: Math.min(segment.end, length) + offset });
		}
	}
	return { segments: mergeSegments(found, 0), unreadable };
}

/** The music's animations with its volume keys replaced by `keyframes` (seconds from its start, dB). */
export function duckedAnimations(element: TimelineElement, keyframes: readonly VolumeKeyframe[]): ElementAnimations | undefined {
	const target = resolveAnimationTarget({ element, path: VOLUME });
	if (!target) return element.animations;
	const { [VOLUME]: _replaced, ...others } = element.animations ?? {};
	let animations: ElementAnimations | undefined = Object.keys(others).length ? others : undefined;
	for (const key of keyframes) {
		const time = mediaTimeFromSeconds({ seconds: Math.min(key.time, seconds(element.duration)) });
		animations = upsertPathKeyframe({
			animations, propertyPath: VOLUME, time, value: key.value, interpolation: "linear",
			channelLayout: target.channelLayout, coerceValue: target.coerceValue,
		});
	}
	return animations;
}

/** Lowers the music clip where the clips under it speak, as one Undo step. */
export async function lowerMusicUnderSpeech({ editor, clip }: { editor: EditorCore; clip: ElementRef }) {
	const t = getBrowserTranslator();
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks || useNormalizing.getState().running) return;
	const music = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (!music || !canDuckMusic(music)) return;
	if (lockedRefs(tracks, [clip]).length) {
		toast.info(t("loudness.locked", { names: music.name }));
		return;
	}
	const mediaAssets = editor.media.getAssets();
	const voices = speakingClips(tracks, music, mediaAssets);
	// The clips as they were heard, to tell whether one changed meanwhile.
	const heard = editor.timeline.getElementsWithTracks({ elements: voices }).map(({ element }) => element);
	if (!voices.length) {
		toast.info(t("duck.noClips", { name: music.name }));
		return;
	}

	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	let shown = "";
	const id = toast.loading((shown = t("duck.running", { percent: 0 })), {
		duration: Number.POSITIVE_INFINITY,
		action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	useNormalizing.setState({ running: true });
	try {
		const { segments, unreadable } = await speechUnderMusic({
			tracks, scenes: editor.scenes.getScenes(), mediaAssets, music, voices, signal,
			onProgress: (done) => {
				const text = t("duck.running", { percent: Math.floor(done * 100) });
				if (text !== shown) toast.loading((shown = text), { id });
			},
		});
		const unread = unreadable.length ? t("loudness.unreadable", { names: unreadable.join(", ") }) : undefined;
		const volume = (music.params as { volume?: unknown }).volume;
		const keyframes = duckKeyframes(segments, { duration: seconds(music.duration), baseDb: typeof volume === "number" ? volume : 0, amountDb: DUCK_AMOUNT_DB });
		if (!keyframes.length) {
			toast.info(t("duck.noSpeech", { name: music.name }), { id, description: unread, duration: unread ? 10_000 : 6000, action: undefined });
			return;
		}
		// The music and the clips heard must be as they were: speech found in a clip moved meanwhile is in the wrong place.
		const tracksNow = editor.scenes.getActiveSceneOrNull()?.tracks;
		const now = editor.timeline.getElementsWithTracks({ elements: [clip, ...voices] }).map(({ element }) => element);
		if (now[0] !== music || now.length !== heard.length + 1 || now.slice(1).some((element, index) => element !== heard[index]) || !tracksNow || lockedRefs(tracksNow, [clip]).length) {
			toast.warning(t("duck.changed", { name: music.name }), { id, duration: 10_000, action: undefined });
			return;
		}
		const hadKeys = !!music.animations?.[VOLUME];
		editor.timeline.updateElements({ updates: [{ ...clip, patch: { animations: duckedAnimations(music, keyframes) } as Partial<TimelineElement> }] });
		const description = [hadKeys && t("duck.replacedKeys"), unread].filter(Boolean).join("\n") || undefined;
		toast.success(t("duck.done", { name: music.name }), {
			id, description, duration: description ? 10_000 : 6000, action: undefined,
		});
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) dismissToast(id);
			else toast.info(t("duck.cancelled"), { id, duration: 4000, action: undefined });
			return;
		}
		toast.error(t("duck.failed"), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useNormalizing.setState({ running: false });
	}
}
