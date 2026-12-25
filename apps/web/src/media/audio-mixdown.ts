import type { Input } from "mediabunny";
import { collectAudibleCandidates, resolvePitchSourceEnd } from "@/media/audio";
import { audioTrackKey, audioTrackOf } from "@/media/audio-track";
import { createStereoSampler, resamplePadding } from "@/media/audio-resample";
import { createBlockMastering } from "@/media/audio-mastering";
import { createAudioEffectProcessor, designClipAudio, soundTailSeconds, type AudioEffectDesign } from "@/media/audio-effects";
import { createAudioCheckpoint, decodeAudioWindow, openAudioInput, sliceAudioWindow, STEREO_CHANNELS, yieldAudioTask, type DecodedAudioWindow } from "@/media/audio-window";
import { mediaSupportsAudio } from "@/media/media-utils";
import type { TrackBus } from "@/media/track-sound";
import type { MediaAsset, MediaLoadFailure } from "@/media/types";
import type { MediaFile } from "@/media/media-file";
import { createSpeedReader, clampRetimeRate, MAX_RETIME_RATE, needsSpeedReader } from "@/retime";
import type { AudioCapableElement } from "@/timeline/audio-state";
import { createAudioGainResolver, hasAnimatedVolume, isElementSilent, resolveEffectiveAudioGain } from "@/timeline/audio-state";
import type { SceneTracks, TScene } from "@/timeline";
import { waitWithAbort } from "@/utils/abort";
import { TICKS_PER_SECOND } from "@/wasm";

export const EXPORT_SAMPLE_RATE = 44_100;
const BLOCK_SECONDS = 5;
const MAX_WINDOW_SECONDS = BLOCK_SECONDS * MAX_RETIME_RATE;
/** Inputs kept open for sources the current block does not mix (those of the block always stay open). */
const MAX_OPEN_INPUTS = 4;
const MAX_CACHED_BYTES = 32 * 2 ** 20;
const MAX_CACHED_WINDOWS = 128;

interface MixClip {
	element: AudioCapableElement;
	/** Output samples [start, end): each edge is the sample nearest its time, so touching clips share a cut's sample. */
	start: number;
	end: number;
	/** Where it stops sounding: later than its end while its reverb fades. */
	silent: number;
	/** The exact start, which places the source's samples (a split keeps its phase). */
	startSeconds: number;
	duration: number;
	trim: number;
	/** The clip's one speed. */
	rate: number;
	/** A ramp, or a kept pitch: its sound comes from a speed reader, already at its speed. */
	stretched: boolean;
	gain: number;
	animated: boolean;
	/** The clip's gain at a time from its start, with its volume keys prepared once. */
	gainAt: (localTime: number) => number;
	/** The clip's chain of effects: made when it starts and let go when it has faded, as some hold a second of sound. */
	sound: AudioEffectDesign | null;
	/** Changes one stereo sample in place, called in time order across blocks. */
	effect?: (stereo: Float64Array) => void;
	/** The effects of its track, or of a track its compound clip is on; none: right into the mix. */
	bus: MixBus | null;
}

/** The effects of a whole track (media/track-sound): the block's sound of its clips, added up, goes through them. */
interface MixBus {
	run: (stereo: Float64Array) => void;
	/** Where it goes on to; none: the mix. */
	into: MixBus | null;
	/** How many it goes on through: the inner ones run first. */
	depth: number;
	/** Output samples after its last sound until nothing rings on and its levels have settled. It then waits as it is. */
	settle: number;
	/** Output samples since its last sound. */
	quiet: number;
	/** The sound of the block. */
	sound?: AudioBuffer;
}

/** Longer than any release of a compressor or gate. */
const SETTLE_SECONDS = 5;

interface MixSource {
	failure: Omit<MediaLoadFailure, "error">;
	file?: MediaFile | Blob;
	buffer?: AudioBuffer;
	sourceUrl?: string;
	requiresAudio: boolean;
	/** The file's audio track that is heard (see audioTrackOf). */
	track: number;
}

interface WindowRequest {
	start: number;
	end: number;
	clips: MixClip[];
}

function addClipWindow(requests: WindowRequest[], clip: MixClip, start: number, end: number, sampleRate: number): void {
	const clipStart = clip.trim;
	const clipEnd = clipStart + clip.duration * clip.rate;
	const useWholeClip = clipEnd - clipStart <= MAX_WINDOW_SECONDS;
	const padding = resamplePadding(sampleRate, clip.rate);
	requests.push({
		start: (useWholeClip ? clipStart : clipStart + Math.max(0, start) * clip.rate) - padding,
		end: (useWholeClip ? clipEnd : clipStart + end * clip.rate) + padding,
		clips: [clip],
	});
}

function mergeWindows(requests: WindowRequest[], sampleRate: number): WindowRequest[] {
	const maxWindow = MAX_WINDOW_SECONDS + 2 * resamplePadding(sampleRate, MAX_RETIME_RATE);
	requests.sort((a, b) => a.start - b.start);
	const windows: WindowRequest[] = [];
	for (const request of requests) {
		const previous = windows.at(-1);
		if (previous && request.start <= previous.end &&
			request.end - previous.start <= maxWindow) {
			previous.end = Math.max(previous.end, request.end);
			previous.clips.push(...request.clips);
		} else {
			windows.push(request);
		}
	}
	return windows;
}

function bufferSize(buffer: AudioBuffer): number {
	return buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
}

class AudioBufferCache<K, V extends DecodedAudioWindow> {
	private entries = new Map<K, V>();
	private bytes = 0;

	constructor(private budget: number) {}

	find(matches: (key: K, value: V) => boolean): V | undefined {
		for (const [key, value] of this.entries) {
			if (!matches(key, value)) continue;
			this.entries.delete(key);
			this.entries.set(key, value);
			return value;
		}
	}

	add(key: K, value: V): void {
		const bytes = bufferSize(value.buffer);
		if (bytes > this.budget) return;
		for (const [oldKey, oldValue] of this.entries) {
			if (this.bytes + bytes <= this.budget && this.entries.size < MAX_CACHED_WINDOWS) break;
			this.entries.delete(oldKey);
			this.bytes -= bufferSize(oldValue.buffer);
		}
		this.entries.set(key, value);
		this.bytes += bytes;
	}
}

/** How many sample frames a mix of `duration` (timeline ticks) has. */
export function mixFrames({ duration, sampleRate = EXPORT_SAMPLE_RATE }: { duration: number; sampleRate?: number }): number {
	return Math.ceil(duration / TICKS_PER_SECOND * sampleRate);
}

export async function* mixTimelineAudio({
	tracks, mediaAssets, duration, scenes, rangeStart = 0, sampleRate = EXPORT_SAMPLE_RATE, gain = 1, ceiling, onMixed, onFailure, signal,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	duration: number;
	/** First timeline tick to emit. Duration remains the exclusive end tick. */
	rangeStart?: number;
	scenes?: TScene[];
	sampleRate?: number;
	/** A gain (linear) on the whole mix, before the peak limiter: an export's loudness target. */
	gain?: number;
	/** The peak limiter's ceiling (linear; default just under full scale). */
	ceiling?: number;
	/** Each block of the mix before the gain and the limiter (silent blocks too), to measure it. */
	onMixed?: (block: AudioBuffer) => void;
	onFailure?: (failure: MediaLoadFailure) => void;
	signal?: AbortSignal;
}): AsyncGenerator<AudioBuffer, void, unknown> {
	const sources = new Map<string, MixSource>();
	const clips: Array<MixClip & { source: MixSource }> = [];
	const buses = new Map<string, MixBus | null>();
	/** The first of them that does something, with those after it. */
	const busOf = (path: readonly TrackBus[] = []) => path.reduceRight<MixBus | null>((into, { id, params }) => {
		let bus = buses.get(id);
		if (bus === undefined) {
			const design = designClipAudio({ params, sampleRate });
			const echo = design?.echo ? design.echo.repeats * design.echo.delaySeconds : 0;
			bus = design && {
				run: createAudioEffectProcessor({ design, sampleRate }), into, depth: into ? into.depth + 1 : 0,
				settle: (soundTailSeconds(design) + echo + SETTLE_SECONDS) * sampleRate, quiet: Infinity,
			};
			buses.set(id, bus);
		}
		return bus ?? into;
	}, null);
	for (const { element, mediaAsset, buses: path } of collectAudibleCandidates({ tracks, mediaAssets, scenes, rangeStart, duration })) {
		if (isElementSilent({ element })) continue;
		const library = element.type === "audio" && element.sourceType === "library" ? element : null;
		const asset = mediaAsset?.file && mediaSupportsAudio({ media: mediaAsset }) ? mediaAsset : null;
		if (!library && !asset) continue;
		const id = library ? `library:${library.sourceUrl}` : asset && audioTrackKey(asset.id, audioTrackOf(asset));
		if (!id) continue;
		let source = sources.get(id);
		if (!source) {
			source = {
				file: library ? undefined : asset?.file,
				sourceUrl: library?.sourceUrl,
				buffer: library?.buffer,
				requiresAudio: false,
				track: library ? 0 : audioTrackOf(asset),
				failure: library ? { id, name: library.name, sourceUrl: library.sourceUrl }
					: { id, name: asset?.name ?? element.name, unreadable: true },
			};
			sources.set(id, source);
		}
		source.buffer ??= library?.buffer;
		source.requiresAudio ||= element.type === "audio" || mediaAsset?.hasAudio === true;
		const rate = clampRetimeRate({ rate: element.retime?.rate ?? 1 });
		const sound = designClipAudio({ params: element.params, sampleRate });
		const startSeconds = element.startTime / TICKS_PER_SECOND;
		const seconds = element.duration / TICKS_PER_SECOND;
		const end = Math.round((startSeconds + seconds) * sampleRate);
		clips.push({
			source, element, rate,
			// A floored start and a ceiled length made both clips at a fractional cut add into one sample (a click).
			start: Math.round(startSeconds * sampleRate),
			end, silent: end + Math.round(soundTailSeconds(sound) * sampleRate),
			startSeconds, duration: seconds, trim: element.trimStart / TICKS_PER_SECOND,
			stretched: needsSpeedReader(element),
			gain: resolveEffectiveAudioGain({ element, localTime: 0 }),
			animated: hasAnimatedVolume({ element }),
			gainAt: createAudioGainResolver({ element }),
			sound,
			bus: busOf(path),
		});
	}
	if (!clips.length) return;
	clips.sort((a, b) => a.start - b.start);

	const inputs = new Map<MixSource, Input>();
	const unavailable = new Set<MixSource>();
	const decoded = new AudioBufferCache<WindowRequest, DecodedAudioWindow & { source: MixSource }>(MAX_CACHED_BYTES);
	const speedReaders = new Map<MixClip, ReturnType<typeof createSpeedReader>>();
	// Closing an input the block still mixes would reopen it (and rebuild its seek index) on every block
	// when more sources than MAX_OPEN_INPUTS overlap; only inputs the block does not use are closed.
	let blockSources = new Set<MixSource>();
	const closeIdleInputs = (limit: number) => {
		for (const [source, input] of inputs) {
			if (inputs.size <= limit) return;
			if (blockSources.has(source)) continue;
			input.dispose();
			inputs.delete(source);
		}
	};

	const getInput = async (source: MixSource) => {
		const existing = inputs.get(source);
		if (existing) {
			inputs.delete(source);
			inputs.set(source, existing);
			return existing;
		}

		let file = source.file;
		if (!file) {
			if (!source.sourceUrl) throw new Error("No audio source available");
			const response = await waitWithAbort(fetch(source.sourceUrl, { signal }), signal);
			if (!response.ok) throw new Error(`Library audio fetch failed: ${response.status}`);
			file = await waitWithAbort(response.blob(), signal);
		}
		closeIdleInputs(MAX_OPEN_INPUTS - 1);
		const input = openAudioInput(file);
		inputs.set(source, input);
		return input;
	};

	const report = (failure: Omit<MediaLoadFailure, "error">, error: unknown) => {
		signal?.throwIfAborted();
		const message = error instanceof Error ? error.message : String(error);
		if (!onFailure) throw new Error(`Could not decode audio for "${failure.name}": ${message}`, { cause: error });
		onFailure({ ...failure, error: message });
	};

	const decode = async (source: MixSource, request: WindowRequest) => {
		const pause = checkpoint();
		if (pause) await pause;
		if (unavailable.has(source)) return null;
		const cached = decoded.find((key, value) =>
			value.source === source && key.start <= request.start && key.end >= request.end,
		);
		if (cached) return cached;

		try {
			const window = source.buffer ? sliceAudioWindow(source.buffer, request.start, request.end)
				: await decodeAudioWindow({
					input: await getInput(source), start: request.start, end: request.end,
					requiresAudio: source.requiresAudio, signal, track: source.track,
				});
			if (window) decoded.add(request, { ...window, source });
			else unavailable.add(source);
			return window;
		} catch (error) {
			unavailable.add(source);
			inputs.get(source)?.dispose();
			inputs.delete(source);
			report(source.failure, error);
			return null;
		}
	};

	const length = mixFrames({ duration, sampleRate });
	const master = createBlockMastering(sampleRate, ceiling);
	const checkpoint = createAudioCheckpoint(signal);
	let nextClip = 0;
	let active: typeof clips = [];
	let silentBlock: AudioBuffer | undefined;
	try {
		for (let start = Math.floor(rangeStart / TICKS_PER_SECOND * sampleRate); start < length; start += BLOCK_SECONDS * sampleRate) {
			signal?.throwIfAborted();
			const end = Math.min(length, start + BLOCK_SECONDS * sampleRate);
			active = active.filter((clip) => {
				if (clip.end <= start) speedReaders.delete(clip);
				if (clip.silent > start) return true;
				clip.effect = undefined;
				return false;
			});
			while (nextClip < clips.length && clips[nextClip].start < end) {
				const clip = clips[nextClip++];
				if (clip.silent <= start) continue;
				if (clip.sound) clip.effect = createAudioEffectProcessor({ design: clip.sound, sampleRate });
				active.push(clip);
			}
			// Those that only ring on need their source no more.
			const playing = active.filter((clip) => clip.end > start);
			blockSources = new Set(playing.map((clip) => clip.source));
			closeIdleInputs(MAX_OPEN_INPUTS);

			// The tracks' effects that get sound in this block, and those that still ring on.
			const allBuses = [...buses.values()].filter((bus) => bus !== null);
			const sounding = new Set<MixBus>();
			const addAll = (from: MixBus | null) => { for (let bus = from; bus; bus = bus.into) sounding.add(bus); };
			for (const clip of active) addAll(clip.bus);
			for (const bus of allBuses) if (bus.quiet < bus.settle) addAll(bus.into);
			const running = allBuses.filter((bus) => sounding.has(bus) || bus.quiet < bus.settle).sort((a, b) => b.depth - a.depth);
			for (const bus of running) {
				if (bus.sound?.length === end - start) for (let channel = 0; channel < STEREO_CHANNELS; channel++) bus.sound.getChannelData(channel).fill(0);
				else bus.sound = new AudioBuffer({ numberOfChannels: STEREO_CHANNELS, length: end - start, sampleRate });
			}

			if (!active.length && !running.length) {
				master.advanceSilence(end - start);
				if (silentBlock?.length !== end - start) {
					silentBlock = new AudioBuffer({ numberOfChannels: STEREO_CHANNELS, length: end - start, sampleRate });
				}
				onMixed?.(silentBlock);
				await yieldAudioTask(signal);
				yield silentBlock;
				continue;
			}
			const output = new AudioBuffer({ numberOfChannels: STEREO_CHANNELS, length: end - start, sampleRate });
			const requests = new Map<MixSource, WindowRequest[]>();
			for (const clip of playing) {
				if (unavailable.has(clip.source)) continue;
				if (clip.stretched) continue;
				let windows = requests.get(clip.source);
				if (!windows) requests.set(clip.source, windows = []);
				// Block boundaries are in output samples; the decode window remains in source seconds.
				addClipWindow(windows, clip, (start - clip.start) / sampleRate,
					(Math.min(end, clip.end) - clip.start) / sampleRate, sampleRate);
			}

			// One decoder runs at a time. Each decoded window is mixed before opening the next.
			for (const [source, windows] of requests) {
				for (const request of mergeWindows(windows, sampleRate)) {
					const window = await decode(source, request);
					if (!window) break;
					for (const clip of request.clips) {
						await mixClip({ clip, window, output: clip.bus?.sound ?? output, start, end, checkpoint });
					}
				}
			}

			for (const clip of playing) {
				if (!clip.stretched || unavailable.has(clip.source)) continue;
				const from = Math.max(clip.start, start);
				let read = speedReaders.get(clip);
				if (!read) {
					read = createSpeedReader({
						clip: clip.element,
						readWindow: (sourceStart, sourceEnd) => decode(clip.source, {
							start: sourceStart, end: sourceEnd, clips: [],
						}),
						...resolvePitchSourceEnd(clip.element),
						firstFrame: from - clip.start, endFrame: clip.end - clip.start, sampleRate, signal,
					});
					speedReaders.set(clip, read);
				}
				const buffer = await read(Math.min(clip.end, end) - from);
				const window = { buffer, start: 0 };
				await mixClip({ clip, window, output: clip.bus?.sound ?? output, start, end, checkpoint });
			}
			for (const clip of active) await mixTail({ clip, output: clip.bus?.sound ?? output, start, end, checkpoint });
			for (const bus of running) {
				await mixBus({ bus, output: bus.into?.sound ?? output, checkpoint });
				bus.quiet = sounding.has(bus) ? 0 : bus.quiet + end - start;
			}

			onMixed?.(output);
			if (gain !== 1) {
				for (let channel = 0; channel < output.numberOfChannels; channel++) {
					const data = output.getChannelData(channel);
					for (let i = 0; i < data.length; i++) data[i] *= gain;
				}
			}
			await master.process(output, signal);
			await yieldAudioTask(signal);
			yield output;
		}
	} finally {
		for (const input of inputs.values()) input.dispose();
	}
}

/** The block's sound of a track through its effects, added to where it goes on to. */
async function mixBus({ bus, output, checkpoint }: { bus: MixBus; output: AudioBuffer; checkpoint: ReturnType<typeof createAudioCheckpoint> }): Promise<void> {
	if (!bus.sound) return;
	const [inLeft, inRight, left, right] = [bus.sound, output].flatMap((buffer) => [buffer.getChannelData(0), buffer.getChannelData(1)]);
	const stereo = new Float64Array(2);
	for (let block = 0; block < inLeft.length; block += 4096) {
		const pause = checkpoint();
		if (pause) await pause;
		for (let index = block; index < Math.min(block + 4096, inLeft.length); index++) {
			stereo[0] = inLeft[index];
			stereo[1] = inRight[index];
			bus.run(stereo);
			left[index] += stereo[0];
			right[index] += stereo[1];
		}
	}
}

/** What a clip's reverb still sounds like after its end. */
async function mixTail({ clip, output, start, end, checkpoint }: { clip: MixClip; output: AudioBuffer; start: number; end: number; checkpoint: ReturnType<typeof createAudioCheckpoint> }): Promise<void> {
	const from = Math.max(start, clip.end), to = Math.min(end, clip.silent);
	if (from >= to || !clip.effect) return;
	const left = output.getChannelData(0), right = output.getChannelData(1);
	const stereo = new Float64Array(2);
	for (let block = from; block < to; block += 4096) {
		const pause = checkpoint();
		if (pause) await pause;
		for (let index = block; index < Math.min(block + 4096, to); index++) {
			stereo[0] = stereo[1] = 0;
			clip.effect(stereo);
			left[index - start] += stereo[0];
			right[index - start] += stereo[1];
		}
	}
}

async function mixClip({
	clip, window, output, start, end, checkpoint,
}: {
	clip: MixClip;
	window: DecodedAudioWindow;
	output: AudioBuffer;
	start: number;
	end: number;
	checkpoint: ReturnType<typeof createAudioCheckpoint>;
}): Promise<void> {
	const { buffer } = window;
	const { stretched } = clip;
	const outputLeft = output.getChannelData(0);
	const outputRight = output.getChannelData(1);
	const from = Math.max(start, clip.start);
	const to = Math.min(end, clip.end);
	const rate = stretched ? 1 : clip.rate;
	const { sampleRate: nativeRate } = buffer;
	const { sourceEnd } = resolvePitchSourceEnd(clip.element);
	const sample = createStereoSampler(buffer, rate * nativeRate / output.sampleRate, stretched ? undefined : {
		end: Math.ceil(sourceEnd * nativeRate - 1e-7) - Math.round(window.start * nativeRate),
	});
	const stereo = new Float64Array(2);
	const trim = (stretched ? 0 : clip.trim) - window.start;
	for (let block = from; block < to; block += 4096) {
		const pause = checkpoint();
		if (pause) await pause;
		for (let index = block; index < Math.min(block + 4096, to); index++) {
			const time = Math.max(0, index / output.sampleRate - clip.startSeconds);
			const position = stretched ? index - from : (trim + time * rate) * buffer.sampleRate;
			sample(position, stereo);
			const gain = clip.animated ? clip.gainAt(time) : clip.gain;
			const offset = index - start;
			stereo[0] *= gain;
			stereo[1] *= gain;
			clip.effect?.(stereo);
			outputLeft[offset] += stereo[0];
			outputRight[offset] += stereo[1];
		}
	}
}
