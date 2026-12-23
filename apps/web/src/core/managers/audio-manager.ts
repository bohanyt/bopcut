import { getBrowserTranslator } from "@/i18n/browser";
import { toast } from "sonner";
import { chosenAudioTrack } from "@/media/audio-track";
import type { EditorCore } from "@/core";
import { clampRetimeRate } from "@/retime/rate";
import type { AudioClipSource, LibraryAudioRequest } from "@/media/audio";
import { createAudioContext, fetchLibraryAudioClip, gatherAudioClips, resolvePitchSourceEnd, wakeSoundCard } from "@/media/audio";
import { buildAudioGainAutomation, hasAnimatedVolume } from "@/timeline/audio-state";
import { createAudioMasteringChain } from "@/media/audio-mastering";
import { createMixMeter, type MixReading } from "@/media/mix-meter";
import { connectClipAudio, type ClipAudioChain, type CompressorReading, type DynamicsReading, type SaturationReading } from "@/media/clip-audio-chain";
import { readEq } from "@/media/audio-eq";
import { compressorWorkletSource, readCompressor } from "@/media/audio-compressor";
import { DYNAMICS_FX, dynamicsWorkletSource, readDynamics, type DynamicsFx } from "@/media/audio-dynamics";
import { readReverb, reverbWorkletSource } from "@/media/audio-reverb";
import { readSaturation, saturationWorkletSource } from "@/media/audio-saturation";
import { collectSoundSettings, type GatheredSound, playedElementId, scenesDifferOnlyLive, soundsTheSame, tracksDifferOnlyLive } from "@/media/live-audio";
import type { SceneTracks, TScene } from "@/timeline/types";
import type { TrackBus } from "@/media/track-sound";
import { createSpeedReader, needsSpeedReader } from "@/retime";
import { decodeAudioWindow, downmixToStereo, openAudioInput } from "@/media/audio-window";
import { canReadSoundInWorker, type PreviewSink, PreviewSoundReader } from "@/media/preview-sound";
import { TICKS_PER_SECOND } from "@/wasm";
import { mediaSource } from "@/media/media-file";
import {
	ALL_FORMATS,
	AudioBufferSink,
	Input,
	type WrappedAudioBuffer,
} from "mediabunny";

/** How long before its start a clip's sound is opened. */
const LOOKAHEAD_SECONDS = 4;
/** How much sound waits at the sound card: a page busy for less than this is not heard. */
const STREAM_AHEAD_SECONDS = 3;
/** Sound that comes this much too late is not caught up with part by part: reading goes on at the playhead. */
const LATE_SECONDS = 0.5;
/** How far before the playhead reading goes on after that: more each time it is late again, up to the last. */
const SKIP_AHEAD_SECONDS = [0.25, 0.5, 1, 2] as const;
const BACKGROUND_STREAM_BATCH_SECONDS = 0.25;
/** How long the playhead waits for a sleeping sound card and the first files; after that the picture goes ahead. */
const SOUND_WAIT_SECONDS = 1.5;

/**
 * Where a decoded buffer of a clip plays on the audio clock, when the timeline runs `speed` times
 * as fast as the clock (the shuttle; 1 normally): a faster timeline plays the sound faster (and
 * higher). `rate` is the clip's own speed; times in seconds, `offset` and `duration` in the buffer.
 * Null when nothing of the buffer is left to play.
 */
export function placeBuffer({ anchor, speed, now, clipStart, clipDuration, bufferLocalTime, bufferSeconds, rate }: {
	anchor: { timelineTime: number; clockTime: number };
	speed: number;
	now: number;
	clipStart: number;
	clipDuration: number;
	bufferLocalTime: number;
	bufferSeconds: number;
	rate: number;
}): { startTimestamp: number; startLocalTime: number; offset: number; duration: number; playbackRate: number } | null {
	const clipTimestamp = anchor.clockTime + (clipStart - anchor.timelineTime) / speed;
	const startLocalTime = Math.max(0, bufferLocalTime, (now - clipTimestamp) * speed);
	const endLocalTime = Math.min(clipDuration, bufferLocalTime + bufferSeconds / rate);
	if (startLocalTime >= endLocalTime) return null;
	return {
		startTimestamp: Math.max(now, clipTimestamp + startLocalTime / speed),
		startLocalTime,
		offset: (startLocalTime - bufferLocalTime) * rate,
		duration: (endLocalTime - startLocalTime) * rate,
		playbackRate: rate * speed,
	};
}

/**
 * Registers the compressor's processor (media/audio-compressor), the saturation's
 * (media/audio-saturation) and the gate's, de-esser's and limiter's (media/audio-dynamics) on the context, from the same code the export runs. False where the
 * browser has no AudioWorklet: the clip then plays without them.
 */
async function loadWorkletModule(context: AudioContext): Promise<boolean> {
	if (!context.audioWorklet || typeof AudioWorkletNode === "undefined") return false;
	const url = URL.createObjectURL(new Blob([compressorWorkletSource(), saturationWorkletSource(), reverbWorkletSource(), dynamicsWorkletSource()], { type: "text/javascript" }));
	try {
		await context.audioWorklet.addModule(url);
		return true;
	} catch (error) {
		console.warn("Compressor, saturation, reverb, gate, de-esser and limiter preview unavailable", error);
		return false;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export class AudioManager {
	private audioContext: AudioContext | null = null;
	private masterGain: GainNode | null = null;
	/** Every sound together, before the preview's volume (`masterGain`), so the meter reads what an export gets. */
	private mixBus: GainNode | null = null;
	private mixMeter: ReturnType<typeof createMixMeter> | null = null;
	/** `speed`: how many timeline seconds pass per second of the audio clock (the shuttle's speed). */
	private playbackAnchor: { timelineTime: number; clockTime: number; speed: number } | null = null;
	private nextScheduleTime = Infinity;
	private backgroundWake: { source: ConstantSourceNode; deadline: number } | null = null;
	private clips: AudioClipSource[] = [];
	/** What the playing sound was gathered from; null until it is, when nothing plays, and when a part of it failed: the next change then tries it again. */
	private gathered: GatheredSound | null = null;
	private sinks = new Map<string, Promise<PreviewSink | null>>();
	/** The open files behind the sinks, by the same key: in the worker, or on the page where that cannot be. */
	private inputs = new Map<string, { dispose: () => void }>();
	private reader = canReadSoundInWorker() ? new PreviewSoundReader() : null;
	private activeClipIds = new Set<string>();
	private clipIterators = new Map<
		string,
		AsyncGenerator<WrappedAudioBuffer, void, unknown>
	>();
	private streamWaiters = new Set<{ resumeAt: number; resolve: () => void }>();
	private queuedSources = new Map<AudioBufferSourceNode, GainNode>();
	/**
	 * Each playing clip's sound after its volume (its chain of effects), by clip id, with the clip
	 * settings its equalizer last followed. The effects of a whole track are here too, by their bus's id
	 * (media/track-sound), with what keeps them hearing silence between clips.
	 */
	private clipChains = new Map<string, { chain: ClipAudioChain; heard: unknown; silence?: ConstantSourceNode }>();
	/** Clips (by their own id) heard without their effects, to compare; preview only, never saved. */
	private bypassedClips = new Set<string>();
	/** Whether the context has the worklet module (compressor, gate, de-esser, limiter); loaded once with the context. */
	private workletModule: Promise<boolean> | null = null;
	private hasWorklets = false;
	private pitchRead = Promise.resolve();
	private playbackSession: AbortController | null = null;
	private cardAwake: Promise<void> | null = null;
	/** Lets a playhead go that waits for the sound too long; null when it does not wait. */
	private holdLimit: ReturnType<typeof setTimeout> | null = null;
	private lastIsPlaying = false;
	private lastSpeed = 1;
	private lastVolume = 1;
	private unsubscribers: Array<() => void> = [];
	private heardTracks: SceneTracks | null = null;
	private heardScenes: readonly TScene[] | null = null;

	constructor(private editor: EditorCore) {
		this.lastVolume = this.editor.playback.getOutputVolume();

		this.unsubscribers.push(
			this.editor.playback.subscribe(this.handlePlaybackChange),
			this.editor.timeline.subscribe(this.handleTimelineChange),
			this.editor.media.subscribe(this.handleMediaChange),
			this.editor.playback.onSeek(this.handleSeek),
			this.editor.playback.onUpdate(this.handlePlaybackUpdate),
		);
	}

	dispose(): void {
		this.stopPlayback({ suspend: false });
		for (const unsub of this.unsubscribers) {
			unsub();
		}
		this.unsubscribers = [];
		this.disposeSinks();
		this.reader?.dispose();
		if (this.audioContext) {
			void this.audioContext.close().catch((error) => {
				console.warn("Failed to close preview audio:", error);
			});
			this.audioContext = null;
			this.workletModule = null;
			this.hasWorklets = false;
			this.masterGain = this.mixBus = this.mixMeter = null;
		}
	}

	/** Playing forwards: backwards (the shuttle's J) plays the picture only. */
	private isPlayingForwards(): boolean {
		return this.editor.playback.getIsPlaying() && this.editor.playback.getRate() > 0;
	}

	private handlePlaybackChange = (): void => {
		const isPlaying = this.isPlayingForwards();
		const speed = this.editor.playback.getRate();
		const volume = this.editor.playback.getOutputVolume();

		if (volume !== this.lastVolume) {
			this.lastVolume = volume;
			this.updateGain();
		}

		// A new shuttle speed schedules the sound again at that speed.
		if (isPlaying !== this.lastIsPlaying || (isPlaying && speed !== this.lastSpeed)) {
			this.lastIsPlaying = isPlaying;
			this.lastSpeed = speed;
			if (isPlaying) {
				void this.startPlayback();
			} else {
				this.stopPlayback();
			}
		}
	};

	private handleSeek = (): void => {
		if (this.isPlayingForwards() && !this.editor.playback.getIsScrubbing()) {
			void this.startPlayback();
		} else {
			this.stopPlayback();
		}
	};

	/**
	 * Playback reads the saved scene tracks, not the preview overlay. A preview change (a drag in
	 * progress) leaves them as they are, so the sound has nothing to restart for; only the settings it
	 * can change while it plays (the equalizer's) follow the drag. A saved change to only those, or one
	 * after which the timeline sounds the same (a title, a cut in a compound clip), keeps the sound
	 * playing too.
	 */
	private handleTimelineChange = (): void => {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks ?? null;
		const scenes = this.editor.scenes.getScenes();
		if (tracks !== null && tracks === this.heardTracks && scenes === this.heardScenes) {
			this.followLiveSettings();
			return;
		}
		const onlyLive = tracks !== null && this.heardTracks !== null && this.heardScenes !== null
			&& tracksDifferOnlyLive(this.heardTracks, tracks) && scenesDifferOnlyLive(this.heardScenes, scenes);
		this.heardTracks = tracks;
		this.heardScenes = scenes;
		if (onlyLive || this.stillSoundsTheSame()) {
			this.followLiveSettings();
			return;
		}
		this.restartSound();
	};

	/**
	 * The settings of every clip, and of every track's effects, as preview has them now, by its own id: the
	 * saved scenes (a compound's clips as stored in its scene), with the active one's change in progress.
	 */
	private liveSettings(): Map<string, Record<string, unknown>> {
		const settings = new Map<string, Record<string, unknown>>();
		for (const scene of this.editor.scenes.getScenes()) collectSoundSettings(scene.tracks, settings);
		const preview = this.editor.timeline.getPreviewTracks();
		if (preview) collectSoundSettings(preview, settings);
		return settings;
	}

	/**
	 * Gives the playing clips' equalizers, compressors, saturation, gates, de-essers and limiters their live settings. The clips playback holds keep theirs: a
	 * compound's clip there carries the compound's volume, and nothing else of it changed.
	 */
	private followLiveSettings(): void {
		if (this.clipChains.size === 0) return;
		const settings = this.liveSettings();
		for (const [clipId, entry] of this.clipChains) this.followSettings(entry, settings.get(playedElementId(clipId)));
	}

	private followSettings(entry: { chain: ClipAudioChain; heard: unknown }, params: Record<string, unknown> | undefined): void {
		if (!params || params === entry.heard) return;
		entry.heard = params;
		entry.chain.setEq(readEq(params));
		entry.chain.setCompressor(readCompressor(params));
		entry.chain.setSaturation(readSaturation(params));
		entry.chain.setReverb(readReverb(params));
		for (const fx of DYNAMICS_FX) entry.chain.setDynamics(fx, readDynamics(fx, params));
	}

	/** The whole mix just now, for the meter (built on its first look); null before anything played. `now` in ms. */
	mixReading(now: number): MixReading | null {
		if (!this.mixBus) return null;
		this.mixMeter ??= createMixMeter(this.mixBus);
		return this.mixMeter.read(now);
	}

	/** What the clip's compressor did just now, for its meter; null when it is not playing or not on. */
	clipCompressorReading(elementId: string): CompressorReading | null {
		return this.chainOf(elementId)?.compressorReading() ?? null;
	}

	/** The loudest in and out of the clip's saturation just now, for its meter; null when it is not playing or not on. */
	clipSaturationReading(elementId: string): SaturationReading | null {
		return this.chainOf(elementId)?.saturationReading() ?? null;
	}

	/** What the clip's gate, de-esser or limiter did just now, for its meter; null when it is not playing or not on. */
	clipDynamicsReading(elementId: string, fx: DynamicsFx): DynamicsReading | null {
		return this.chainOf(elementId)?.dynamicsReading(fx) ?? null;
	}

	/**
	 * Hears a clip (or, by its trackSoundId, a whole track) without its effects (true) or with them again, at once while
	 * it plays: a comparison in preview only, which the export and the saved project never see.
	 */
	setClipEffectsBypassed(elementId: string, bypassed: boolean): void {
		if (bypassed) this.bypassedClips.add(elementId);
		else this.bypassedClips.delete(elementId);
		for (const [clipId, entry] of this.clipChains) {
			if (playedElementId(clipId) === elementId) entry.chain.setBypass(bypassed);
		}
	}

	/**
	 * Whether preview can play compressors (gates, de-essers, limiters) here: AudioWorklet needs a
	 * secure page (https or localhost).
	 */
	canPreviewCompressor(): boolean {
		return typeof window !== "undefined" && window.isSecureContext !== false && typeof AudioWorkletNode !== "undefined";
	}

	/** The playing chain of a clip, also when it plays inside a compound (`<compound id>/<clip id>`). */
	private chainOf(elementId: string): ClipAudioChain | null {
		const direct = this.clipChains.get(elementId);
		if (direct) return direct.chain;
		for (const [clipId, entry] of this.clipChains) if (playedElementId(clipId) === elementId) return entry.chain;
		return null;
	}

	/**
	 * What the clip with this id sounds like right now, after its equalizer and effect, while it plays;
	 * null when it is not playing.
	 */
	clipAnalyser(elementId: string): AnalyserNode | null {
		return this.chainOf(elementId)?.analyser() ?? null;
	}

	/** The sound of the timeline as it is saved now. */
	private gatherSound(tracks: SceneTracks): GatheredSound {
		return gatherAudioClips({ tracks, mediaAssets: this.editor.media.getAssets(), scenes: this.editor.scenes.getScenes() });
	}

	/** Whether what plays now is still the timeline's sound, after a change to it. */
	private stillSoundsTheSame(): boolean {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!this.gathered || !scene) return false;
		const now = this.gatherSound(scene.tracks);
		if (!soundsTheSame(this.gathered, now)) return false;
		this.gathered = now;
		return true;
	}

	/**
	 * Another file imported, or words or a picture found for one, changes the media list but none of the
	 * files that play: the sound goes on. Only the files it does not use are opened again when they play.
	 */
	private handleMediaChange = (): void => {
		if (this.stillSoundsTheSame()) {
			const heard = new Set(this.clips.map(({ sourceKey }) => sourceKey));
			for (const sourceKey of [...this.inputs.keys()]) if (!heard.has(sourceKey)) this.disposeSink(sourceKey);
			return;
		}
		this.restartSound();
	};

	private restartSound(): void {
		this.disposeSinks();

		if (this.isPlayingForwards() && !this.editor.playback.getIsScrubbing()) {
			void this.startPlayback();
		}
	}

	private handlePlaybackUpdate = (): void => {
		if (!this.playbackAnchor) return;

		const time = this.editor.playback.getPlaybackTime();
		for (const waiter of this.streamWaiters) {
			if (time >= waiter.resumeAt) {
				this.streamWaiters.delete(waiter);
				waiter.resolve();
			}
		}
		if (time >= this.nextScheduleTime) this.scheduleUpcomingClips(time);
		this.queueBackgroundWake();
	};

	private handleVisibilityChange = (): void => {
		if (document.hidden) this.handlePlaybackUpdate();
		else this.cancelBackgroundWake();
	};

	private queueBackgroundWake(): void {
		const context = this.audioContext;
		const anchor = this.playbackAnchor;
		if (!context || !anchor || typeof document === "undefined" || !document.hidden) return;

		const timelineEnd = this.editor.timeline.getTotalDuration() / TICKS_PER_SECOND;
		if (this.editor.playback.getPlaybackTime() >= timelineEnd) {
			this.editor.playback.finishAtTimelineEnd();
			return;
		}

		let deadline = Math.min(timelineEnd, this.nextScheduleTime);
		for (const waiter of this.streamWaiters) {
			const batch = Math.ceil(waiter.resumeAt / BACKGROUND_STREAM_BATCH_SECONDS);
			deadline = Math.min(deadline, batch * BACKGROUND_STREAM_BATCH_SECONDS);
		}
		if (this.backgroundWake?.deadline === deadline) return;
		this.cancelBackgroundWake();

		// Hidden tabs stop receiving animation frames. Wake at the next audio deadline on the
		// same clock as the sources, so background playback can keep its bounded lookahead.
		const source = context.createConstantSource();
		source.offset.value = 0;
		source.connect(context.destination);
		this.backgroundWake = { source, deadline };
		source.addEventListener("ended", () => {
			if (this.backgroundWake?.source !== source) return;
			this.backgroundWake = null;
			source.disconnect();
			this.handlePlaybackUpdate();
		}, { once: true });
		source.start();
		source.stop(Math.max(context.currentTime, anchor.clockTime + (deadline - anchor.timelineTime) / anchor.speed));
	}

	private cancelBackgroundWake(): void {
		if (!this.backgroundWake) return;
		const { source } = this.backgroundWake;
		this.backgroundWake = null;
		source.stop();
		source.disconnect();
	}

	private ensureAudioContext(): AudioContext | null {
		if (this.audioContext) return this.audioContext;
		if (typeof window === "undefined") return null;

		this.audioContext = createAudioContext();
		const { input } = createAudioMasteringChain({
			audioContext: this.audioContext,
			destination: this.audioContext.destination,
		});
		this.masterGain = input;
		this.masterGain.gain.value = this.lastVolume;
		const context = this.audioContext;
		this.mixBus = context.createGain();
		this.mixBus.connect(this.masterGain);
		this.workletModule = loadWorkletModule(context).then((loaded) => {
			if (this.audioContext === context) this.hasWorklets = loaded;
			return loaded;
		});
		return this.audioContext;
	}

	private updateGain(): void {
		if (!this.masterGain) return;
		this.masterGain.gain.value = this.lastVolume;
	}

	private async startPlayback(): Promise<void> {
		this.stopPlayback({ suspend: false });
		const scene = this.editor.scenes.getActiveSceneOrNull();
		// The sound is built from these: a notification that leaves them as they are changes nothing.
		this.heardTracks = scene?.tracks ?? null;
		this.heardScenes = this.editor.scenes.getScenes();
		if (!scene || this.editor.timeline.getTotalDuration() <= 0 || this.editor.playback.getIsScrubbing()) {
			this.suspendAudioContext();
			return;
		}

		const session = new AbortController();
		this.playbackSession = session;
		const { signal } = session;
		try {
			// A change to the timeline or the media while this waits starts the sound again.
			const gathered = this.gatherSound(scene.tracks);
			const opened = this.openAtPlayhead(gathered.clips);
			const waits = this.holdPlayhead(gathered);
			if (!this.audioContext) await (this.cardAwake ??= wakeSoundCard());
			if (signal.aborted) return;
			const audioContext = this.ensureAudioContext();
			if (!audioContext) return;

			// Resume even if a pending suspend has not changed the reported state yet.
			await Promise.all([audioContext.resume(), this.workletModule, waits ? opened : undefined]);
			if (signal.aborted) return;

			this.gathered = gathered;
			const { clips, library } = gathered;
			this.clips = clips.filter((clip) => !clip.muted);
			// A muted library sound is not fetched; the others join when they arrive.
			const pending = library.filter((request) => !request.muted);
			if (this.clips.length === 0 && pending.length === 0) {
				this.stopPlayback();
				return;
			}

			this.releasePlayhead();
			// Transfer the current unrounded playhead to the audio clock after startup.
			this.playbackAnchor = {
				...this.editor.playback.setPlaybackClock(() => audioContext.currentTime),
				speed: this.editor.playback.getRate() > 0 ? this.editor.playback.getRate() : 1,
			};
			if (typeof document !== "undefined") {
				document.addEventListener("visibilitychange", this.handleVisibilityChange, { signal });
			}
			this.scheduleUpcomingClips(this.playbackAnchor.timelineTime);
			this.queueBackgroundWake();
			for (const request of pending) void this.addLibraryClip({ request, signal });
		} catch (error) {
			if (signal.aborted) return;
			console.warn("Failed to start preview audio:", error);
			this.stopPlayback();
		}
	}

	/** Opens the files heard first while the sound card starts, so a slow computer does not do one after the other. */
	private openAtPlayhead(clips: AudioClipSource[]): Promise<unknown> {
		const now = this.editor.playback.getPlaybackTime();
		return Promise.allSettled(clips
			.filter((clip) => !clip.muted && clip.startTime <= now && clip.startTime + clip.duration > now && !needsSpeedReader(clip.timelineElement))
			.map((clip) => this.getAudioSink({ clip })));
	}

	/**
	 * A sound card left alone for some seconds sleeps, and takes up to a second to wake. The playhead waits for
	 * it when something is heard right away, or the first word would pass unheard.
	 */
	private holdPlayhead({ clips, library }: { clips: AudioClipSource[]; library: LibraryAudioRequest[] }): boolean {
		if (this.audioContext?.state === "running" || this.lastVolume === 0) return false;
		const now = this.editor.playback.getPlaybackTime();
		const isHeard = (muted: boolean, start: number, duration: number) => !muted && start < now + SOUND_WAIT_SECONDS && start + duration > now;
		const heard = clips.some((clip) => isHeard(clip.muted, clip.startTime, clip.duration)) ||
			library.some(({ muted, element }) => isHeard(muted, element.startTime / TICKS_PER_SECOND, element.duration / TICKS_PER_SECOND));
		if (!heard || !this.editor.playback.holdForSound()) return false;
		this.holdLimit = setTimeout(() => this.releasePlayhead(), SOUND_WAIT_SECONDS * 1000);
		return true;
	}

	private releasePlayhead(): void {
		if (this.holdLimit === null) return;
		clearTimeout(this.holdLimit);
		this.holdLimit = null;
		this.editor.playback.setPlaybackClock();
	}

	/** A slow library fetch delays only its own sound, which starts at the playhead's place on the audio clock. */
	private async addLibraryClip({ request, signal }: { request: LibraryAudioRequest; signal: AbortSignal }): Promise<void> {
		const clip = await fetchLibraryAudioClip({ ...request, signal });
		if (signal.aborted) return;
		if (!clip) {
			this.gathered = null;
			return;
		}
		this.clips.push(clip);
		this.scheduleUpcomingClips(this.editor.playback.getPlaybackTime());
		this.queueBackgroundWake();
	}

	private scheduleUpcomingClips(currentTime: number): void {
		const signal = this.playbackSession?.signal;
		if (!signal) return;
		this.nextScheduleTime = Infinity;

		for (const clip of this.clips) {
			if (this.activeClipIds.has(clip.id)) continue;
			if (clip.startTime + clip.duration <= currentTime) continue;
			const deadline = clip.startTime - LOOKAHEAD_SECONDS * (this.playbackAnchor?.speed ?? 1);
			if (deadline > currentTime) {
				this.nextScheduleTime = Math.min(this.nextScheduleTime, deadline);
				continue;
			}

			this.activeClipIds.add(clip.id);
			const task = needsSpeedReader(clip.timelineElement)
				? this.runSpeedIterator({ clip, signal })
				: this.runClipIterator({ clip, signal });
			void task.catch((error) => {
				if (signal.aborted) return;
				this.gathered = null;
				console.warn("Failed to play clip audio:", error);
				toast.warning(getBrowserTranslator()("media.playAudioFailed", { name: clip.timelineElement.name }), {
					id: `preview-audio:${clip.sourceKey}`,
				});
			});
		}
	}

	private stopPlayback({ suspend = true } = {}): void {
		const hadSession = this.playbackSession !== null;
		this.playbackSession?.abort();
		this.playbackSession = null;
		this.cancelBackgroundWake();
		this.releasePlayhead();
		if (this.playbackAnchor) {
			this.editor.playback.setPlaybackClock();
			this.playbackAnchor = null;
		}

		for (const waiter of this.streamWaiters) waiter.resolve();
		this.streamWaiters.clear();
		for (const iterator of this.clipIterators.values()) {
			void iterator.return().catch(() => {});
		}
		this.clipIterators.clear();
		this.activeClipIds.clear();
		this.clips = [];
		this.gathered = null;

		for (const [source, gain] of this.queuedSources) {
			source.stop();
			source.disconnect();
			gain.disconnect();
		}
		this.queuedSources.clear();
		for (const { chain, silence } of this.clipChains.values()) {
			silence?.stop();
			silence?.disconnect();
			chain.dispose();
		}
		this.clipChains.clear();
		if (suspend && hadSession) this.suspendAudioContext();
	}

	private suspendAudioContext(): void {
		void this.audioContext?.suspend().catch((error) => {
			console.warn("Failed to suspend preview audio:", error);
		});
	}

	private async runClipIterator({
		clip,
		signal,
	}: {
		clip: AudioClipSource;
		signal: AbortSignal;
	}): Promise<void> {
		const sink = await this.getAudioSink({ clip });
		if (!sink || signal.aborted) return;

		const rate = clampRetimeRate({ rate: clip.retime?.rate ?? 1 });
		for (let skips = 0, late = true; late; skips++) {
			const localStart = this.localReadStart(clip, skips);
			if (localStart >= clip.duration) return;
			late = false;
			const iterator = sink.buffers(clip.trimStart + localStart * rate, clip.trimStart + clip.duration * rate, signal);
			this.clipIterators.set(clip.id, iterator);
			try {
				for await (const { buffer, timestamp } of iterator) {
					if (signal.aborted) return;

					const bufferLocalTime = (timestamp - clip.trimStart) / rate;
					if (bufferLocalTime >= clip.duration) return;
					late = this.isTooLate(clip, bufferLocalTime + buffer.duration / rate);
					if (late) break;
					await this.waitForStream(clip.startTime + bufferLocalTime - STREAM_AHEAD_SECONDS * (this.playbackAnchor?.speed ?? 1));
					if (signal.aborted) return;
					this.scheduleBuffer({ clip, buffer, bufferLocalTime, rate });
				}
			} finally {
				if (this.clipIterators.get(clip.id) === iterator) this.clipIterators.delete(clip.id);
			}
		}
	}

	/** Where in the clip reading starts: at the playhead, and further on each time it came too late (`skips`). */
	private localReadStart(clip: AudioClipSource, skips = 0): number {
		const ahead = skips === 0 ? 0 : SKIP_AHEAD_SECONDS[Math.min(skips, SKIP_AHEAD_SECONDS.length) - 1] * (this.playbackAnchor?.speed ?? 1);
		return Math.max(0, this.editor.playback.getPlaybackTime() + ahead - clip.startTime);
	}

	/** Whether sound that ends at `localEnd` in the clip is long past, on a computer too busy to keep up. */
	private isTooLate(clip: AudioClipSource, localEnd: number): boolean {
		return clip.startTime + localEnd < this.editor.playback.getPlaybackTime() - LATE_SECONDS * (this.playbackAnchor?.speed ?? 1);
	}

	/** A clip on a speed ramp, or with its pitch kept or shifted: its sound is made at its speed as the export makes it. */
	private async runSpeedIterator({ clip, signal }: {
		clip: AudioClipSource;
		signal: AbortSignal;
	}): Promise<void> {
		const audioContext = this.audioContext;
		if (!audioContext || signal.aborted) return;
		const { sampleRate } = audioContext;
		const endFrame = Math.ceil(clip.duration * sampleRate);
		if (Math.ceil(this.localReadStart(clip) * sampleRate) >= endFrame) return;

		const input = openAudioInput(clip.file);
		try {
			for (let skips = 0, late = true; late; skips++) {
				const firstFrame = Math.ceil(this.localReadStart(clip, skips) * sampleRate);
				late = false;
				const read = createSpeedReader({
					clip: clip.timelineElement,
					readWindow: (start, end) => decodeAudioWindow({ input, start, end, signal, track: clip.audioTrack }),
					...resolvePitchSourceEnd(clip.timelineElement),
					firstFrame, endFrame, sampleRate, signal,
				});
				for (let frame = firstFrame; frame < endFrame && !late; frame += sampleRate) {
					const localTime = frame / sampleRate;
					await this.waitForStream(clip.startTime + localTime - STREAM_AHEAD_SECONDS * (this.playbackAnchor?.speed ?? 1));
					if (signal.aborted) return;
					const pending = this.pitchRead.then(() => {
						signal.throwIfAborted();
						return read(Math.min(sampleRate, endFrame - frame));
					});
					this.pitchRead = pending.then(() => {}, () => {});
					const buffer = await pending;
					if (signal.aborted) return;
					this.scheduleBuffer({ clip, buffer, bufferLocalTime: localTime, rate: 1 });
					late = this.isTooLate(clip, localTime + buffer.duration);
				}
			}
		} finally {
			input.dispose();
		}
	}

	private async waitForStream(resumeAt: number): Promise<void> {
		if (resumeAt <= this.editor.playback.getPlaybackTime()) return;
		await new Promise<void>((resolve) => {
			this.streamWaiters.add({ resumeAt, resolve });
			this.queueBackgroundWake();
		});
	}

	private scheduleBuffer({
		clip,
		buffer,
		bufferLocalTime,
		rate,
	}: {
		clip: AudioClipSource;
		buffer: AudioBuffer;
		bufferLocalTime: number;
		rate: number;
	}): void {
		const audioContext = this.audioContext;
		const anchor = this.playbackAnchor;
		if (!audioContext || !anchor) return;

		const placed = placeBuffer({
			anchor, speed: anchor.speed, now: audioContext.currentTime, clipStart: clip.startTime, clipDuration: clip.duration,
			bufferLocalTime, bufferSeconds: buffer.duration, rate,
		});
		if (!placed) return;
		const { startTimestamp, startLocalTime, offset, duration, playbackRate } = placed;
		const endLocalTime = startLocalTime + duration / rate;

		const node = audioContext.createBufferSource();
		node.buffer = downmixToStereo(buffer);
		node.playbackRate.value = playbackRate;
		const clipGain = audioContext.createGain();
		clipGain.gain.value = clip.volume;
		if (hasAnimatedVolume({ element: clip.timelineElement })) {
			const [first, ...rest] = buildAudioGainAutomation({
				element: clip.timelineElement,
				fromLocalTime: startLocalTime,
				toLocalTime: endLocalTime,
			});
			clipGain.gain.setValueAtTime(first.gain, startTimestamp);
			for (const { localTime, gain } of rest) {
				clipGain.gain.linearRampToValueAtTime(gain, startTimestamp + (localTime - startLocalTime) / anchor.speed);
			}
		}

		node.connect(clipGain);
		const clipEnd = startTimestamp + (clip.duration - startLocalTime) / anchor.speed;
		clipGain.connect(this.clipChainInput({ clip, clipEnd }) ?? this.mixBus ?? audioContext.destination);
		node.start(startTimestamp, offset, duration);
		this.queuedSources.set(node, clipGain);
		node.addEventListener("ended", () => {
			if (!this.queuedSources.delete(node)) return;
			node.disconnect();
			clipGain.disconnect();
		}, { once: true });
	}

	/**
	 * The input of the clip's sound chain (its equalizer and audio effect), built on its first buffer;
	 * the effect's tail is silenced at the clip's end (`clipEnd`, in context time), or once its reverb has faded, as the
	 * export cuts it there. Every clip has one, so an equalizer turned on while it plays is heard at once.
	 */
	private clipChainInput({ clip, clipEnd }: { clip: AudioClipSource; clipEnd: number }): AudioNode | null {
		const audioContext = this.audioContext;
		if (!audioContext) return null;
		const existing = this.clipChains.get(clip.id);
		if (existing) return existing.chain.input;
		const chain = connectClipAudio({
			context: audioContext,
			params: clip.timelineElement.params,
			destination: this.trackInput(audioContext, clip.buses),
			worklets: this.hasWorklets,
		});
		chain.end(clipEnd);
		if (this.bypassedClips.has(playedElementId(clip.id))) chain.setBypass(true);
		const entry = { chain, heard: clip.timelineElement.params as unknown };
		// An equalizer saved or being dragged since playback began is heard from the clip's start.
		this.followSettings(entry, this.liveSettings().get(playedElementId(clip.id)));
		this.clipChains.set(clip.id, entry);
		return chain.input;
	}

	/**
	 * Where a clip's sound goes after its own effects: into those of its track, built once for all its clips, then
	 * on through those of the track its compound clip is on, and into the mix. They sound on between clips and
	 * past the last one, as in the export.
	 */
	private trackInput(context: AudioContext, buses: readonly TrackBus[] = []): AudioNode {
		return buses.reduceRight<AudioNode>((destination, { id, params }) => {
			const existing = this.clipChains.get(id);
			if (existing) return existing.chain.input;
			const chain = connectClipAudio({ context, params, destination, worklets: this.hasWorklets });
			if (this.bypassedClips.has(playedElementId(id))) chain.setBypass(true);
			// With no clip playing, a worklet gets no input and stands still; silence lets a release or a gate go on.
			const silence = context.createConstantSource();
			silence.offset.value = 0;
			silence.connect(chain.input);
			silence.start();
			const entry = { chain, heard: params as unknown, silence };
			this.followSettings(entry, this.liveSettings().get(playedElementId(id)));
			this.clipChains.set(id, entry);
			return chain.input;
		}, this.mixBus ?? context.destination);
	}

	private disposeSinks(): void {
		for (const input of this.inputs.values()) {
			input.dispose();
		}
		this.inputs.clear();
		this.sinks.clear();
	}

	private disposeSink(sourceKey: string): void {
		this.inputs.get(sourceKey)?.dispose();
		this.inputs.delete(sourceKey);
		this.sinks.delete(sourceKey);
	}

	private getAudioSink({ clip }: { clip: AudioClipSource }): Promise<PreviewSink | null> {
		const existing = this.sinks.get(clip.sourceKey);
		if (existing) return existing;

		const pending = this.openWorkerSink(clip) ?? this.openPageSink(clip);
		this.sinks.set(clip.sourceKey, pending);
		return pending;
	}

	/** The clip's sound decoded in the worker; null where there is none. A file it cannot decode is decoded on the page. */
	private openWorkerSink(clip: AudioClipSource): Promise<PreviewSink | null> | null {
		const { sourceKey } = clip;
		const sound = this.reader?.open(clip.file, clip.audioTrack);
		if (!sound) return null;
		this.inputs.set(sourceKey, sound);
		return sound.opened.then((result) => {
			if (this.inputs.get(sourceKey) !== sound) return null;
			if (result === "opened") return sound;
			if (result === "failed") {
				sound.dispose();
				return this.openPageSink(clip);
			}
			this.disposeSink(sourceKey);
			return null;
		});
	}

	private openPageSink(clip: AudioClipSource): Promise<PreviewSink | null> {
		const input = new Input({
			source: mediaSource(clip.file),
			formats: ALL_FORMATS,
		});
		this.inputs.set(clip.sourceKey, input);
		return this.openAudioSink({ input, sourceKey: clip.sourceKey, track: clip.audioTrack ?? 0 });
	}

	private async openAudioSink({
		input,
		sourceKey,
		track: index,
	}: {
		input: Input;
		sourceKey: string;
		track: number;
	}): Promise<PreviewSink | null> {
		try {
			const track = await chosenAudioTrack(input, index);
			if (this.inputs.get(sourceKey) !== input) return null;
			if (track) return new AudioBufferSink(track);
		} catch (error) {
			if (this.inputs.get(sourceKey) !== input) return null;
			console.warn("Failed to initialize audio sink:", error);
		}

		input.dispose();
		this.inputs.delete(sourceKey);
		this.sinks.delete(sourceKey);
		return null;
	}

}
