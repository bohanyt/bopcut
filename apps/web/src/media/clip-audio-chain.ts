// A clip's sound in preview after its volume, in its chain's order (media/audio-chain): its equalizer,
// as BiquadFilterNodes that follow a change while the sound plays, its compressor, saturation, gate,
// de-esser, limiter and reverb (AudioWorklets running the export's own code) and its audio effect, into the mix. The export
// runs the same filters, processors and effect sample by sample (designClipAudio in media/audio-effects).

import { connectAudioEffect, designAudioEffect, readAudioEffect } from "./audio-effects";
import { eqIsActive, eqNodeSettings, readEq, type EqFilter, type EqSettings } from "./audio-eq";
import { COMPRESSOR_PROCESSOR, compressorIsActive, readCompressor, resolveCompressor, type CompressorSettings } from "./audio-compressor";
import { insertRecommended, readAudioChain, type AudioFx } from "./audio-chain";
import { DYNAMICS_FX, DYNAMICS_SPECS, dynamicsWorkletSettings, readDynamics, type DynamicsFx, type DynamicsSettings } from "./audio-dynamics";
import { REVERB_PROCESSOR, readReverb, reverbTailSeconds, reverbWorkletSettings, type ReverbSettings } from "./audio-reverb";
import { SATURATION_PROCESSOR, readSaturation, saturationWorkletSettings, type SaturationSettings } from "./audio-saturation";

/** How fast a changed band moves to its new setting while the sound plays (a time constant, in seconds). */
const GLIDE_SECONDS = 0.012;
/** How fast "hear without effects" crossfades (a time constant, in seconds), so the switch does not click. */
const BYPASS_FADE_SECONDS = 0.005;
/** The meter stops this long after it was last read (ms), so a closed section costs nothing. */
const METER_IDLE_MS = 500;

/** What the compressor did in the last ~1/30 s: its deepest reduction and the loudest input (both dB). */
export interface CompressorReading {
	reduction: number;
	level: number;
}
/**
 * The same for a gate, de-esser or limiter: its deepest reduction and the loudest it heard (both dB);
 * the de-esser hears the sound above its frequency.
 */
export type DynamicsReading = CompressorReading;
/** What the saturation heard and gave out in the last ~1/30 s: the loudest in and out (both dB). */
export interface SaturationReading {
	input: number;
	output: number;
}

export interface ClipAudioChain {
	/** Where the clip's sound goes in, after its volume. */
	input: AudioNode;
	/** Changes the equalizer while the sound plays. */
	setEq: (settings: EqSettings) => void;
	/** Changes the compressor while the sound plays. */
	setCompressor: (settings: CompressorSettings) => void;
	/** The compressor's latest reading while it plays; null before its first one or without a compressor. */
	compressorReading: () => CompressorReading | null;
	/** Changes the gate, de-esser or limiter while the sound plays. */
	setDynamics: (fx: DynamicsFx, settings: DynamicsSettings) => void;
	/** Its latest reading while it plays; null before its first one or while it is not on. */
	dynamicsReading: (fx: DynamicsFx) => DynamicsReading | null;
	/** Changes the saturation while the sound plays. */
	setSaturation: (settings: SaturationSettings) => void;
	/** Its latest reading while it plays; null before its first one or without saturation. */
	saturationReading: () => SaturationReading | null;
	/** Changes the reverb while the sound plays. */
	setReverb: (settings: ReverbSettings) => void;
	/** Hears the clip after its equalizer and effect, for a spectrum; made the first time it is asked for. */
	analyser: () => AnalyserNode;
	/** Lets the sound past its effects (true) or back through them: to compare, in preview only. */
	setBypass: (bypass: boolean) => void;
	/** Silences the effects' tail at the clip's end (`time` in context time), as the export cuts it there: with a reverb once that has faded. */
	end: (time: number) => void;
	dispose: () => void;
}

function applyFilter({ node, filter, glideFrom }: { node: BiquadFilterNode; filter: EqFilter; glideFrom: number | null }): void {
	// A new kind of filter jumps to its settings; the same kind glides there, so a drag does not crackle.
	const glide = glideFrom !== null && node.type === filter.type;
	if (node.type !== filter.type) node.type = filter.type;
	const set = (param: AudioParam, value: number) => {
		if (!glide) {
			param.cancelScheduledValues(0);
			param.value = value;
			return;
		}
		param.cancelScheduledValues(glideFrom);
		param.setTargetAtTime(value, glideFrom, GLIDE_SECONDS);
	};
	set(node.frequency, filter.frequency);
	set(node.Q, filter.Q);
	set(node.gain, filter.gain);
}

/** A part of the chain that runs in an AudioWorklet, with the meter it sends while asked. */
interface WorkletPart {
	node: AudioWorkletNode;
	/** The settings it has, as sent. */
	sent: string;
	/** Its latest meter message: a CompressorReading, or a SaturationReading from the saturation. */
	reading: unknown;
	askedAt: number;
	metering: boolean;
}

function createWorkletPart(context: BaseAudioContext, processor: string, settings: unknown): WorkletPart {
	const node = new AudioWorkletNode(context, processor, {
		numberOfInputs: 1,
		numberOfOutputs: 1,
		outputChannelCount: [2],
		channelCount: 2,
		channelCountMode: "explicit",
		channelInterpretation: "speakers",
		// From its first sample, as the export.
		processorOptions: { settings },
	});
	const part: WorkletPart = { node, sent: JSON.stringify(settings), reading: null, askedAt: 0, metering: false };
	node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
		part.reading = data;
		if (part.metering && performance.now() - part.askedAt > METER_IDLE_MS) {
			part.metering = false;
			node.port.postMessage({ meter: false });
		}
	};
	return part;
}

/** Its latest reading, asking for the meter if it is not running. */
function readingOf<T>(part: WorkletPart | null | undefined): T | null {
	if (!part) return null;
	part.askedAt = performance.now();
	if (!part.metering) {
		part.metering = true;
		part.node.port.postMessage({ meter: true });
	}
	return (part.reading ?? null) as T | null;
}

function sendSettings(part: WorkletPart, settings: unknown, key: string): void {
	if (key === part.sent) return;
	part.sent = key;
	part.node.port.postMessage({ settings });
}

function stopWorklet(part: WorkletPart): void {
	part.node.port.postMessage({ stop: true });
	part.node.port.onmessage = null;
}

export function connectClipAudio({ context, params, destination, worklets = false }: {
	context: BaseAudioContext;
	params: Record<string, unknown>;
	destination: AudioNode;
	/** Whether the context has the worklet module (compressor, saturation, reverb, gate, de-esser, limiter; AudioManager loads it). */
	worklets?: boolean;
}): ClipAudioChain {
	const input = context.createGain();
	const output = context.createGain();
	output.connect(destination);
	// The order is the clip's when its sound started; a change to it starts the sound again.
	const order = readAudioChain(params);
	const effect = readAudioEffect({ params });
	// The effect's own nodes stay linked; `effectOut` is where it hands on to the next part of the chain.
	const effectOut = effect ? context.createGain() : null;
	const effectChain = effect && effectOut
		? connectAudioEffect({ context, design: designAudioEffect({ ...effect, sampleRate: context.sampleRate }), destination: effectOut })
		: null;
	let bypassed = false;
	let wired = false;
	// Made the first time it is bypassed: the dry sound beside the effects, and the effects' level.
	let dry: GainNode | null = null;
	let wet: GainNode | null = null;
	// Made when the equalizer first does something, so a clip without one has no filters.
	let filters: BiquadFilterNode[] | null = null;
	let applied: EqFilter[] = [];
	let analyser: AnalyserNode | null = null;
	// Made when the compressor (saturation, gate, de-esser, limiter) is first on, like the filters.
	let compressor: WorkletPart | null = null;
	let saturation: WorkletPart | null = null;
	let reverb: WorkletPart | null = null;
	let tail = 0, endsAt: number | null = null;
	const dynamics: Partial<Record<DynamicsFx, WorkletPart>> = {};

	/**
	 * input → the parts in the chain's order → output, after a part joins (one the clip's order leaves
	 * out goes in its recommended place). Once compared, the parts end in `wet` and the input also
	 * feeds `dry`, both into the output.
	 */
	const patch = () => {
		const parts: { fx: AudioFx; nodes: AudioNode[]; out: AudioNode }[] = [];
		if (filters) parts.push({ fx: "eq", nodes: filters, out: filters[filters.length - 1] });
		if (compressor) parts.push({ fx: "comp", nodes: [compressor.node], out: compressor.node });
		if (saturation) parts.push({ fx: "sat", nodes: [saturation.node], out: saturation.node });
		for (const fx of DYNAMICS_FX) {
			const part = dynamics[fx];
			if (part) parts.push({ fx, nodes: [part.node], out: part.node });
		}
		if (reverb) parts.push({ fx: "rev", nodes: [reverb.node], out: reverb.node });
		if (effectChain && effectOut) parts.push({ fx: "fx", nodes: [effectChain.input], out: effectOut });
		let sequence = order;
		for (const part of parts) if (!sequence.includes(part.fx)) sequence = insertRecommended(sequence, part.fx);
		// The first wiring has nothing to undo.
		if (wired) {
			input.disconnect();
			for (const part of parts) {
				part.out.disconnect();
				if (part.fx === "eq") for (const node of part.nodes) node.disconnect();
			}
		}
		wired = true;
		let last: AudioNode = input;
		for (const fx of sequence) {
			const part = parts.find((candidate) => candidate.fx === fx);
			if (!part) continue;
			// The equalizer's filters in series; the other parts are linked inside already.
			for (const node of part.fx === "eq" ? part.nodes : part.nodes.slice(0, 1)) {
				last.connect(node);
				last = node;
			}
			last = part.out;
		}
		last.connect(wet ?? output);
		if (dry) input.connect(dry);
	};
	patch();

	/** `glide`: while the sound plays; the clip's first setting is there from its first sample. */
	const update = (settings: EqSettings, glide: boolean) => {
		const next = eqNodeSettings(settings);
		if (!filters) {
			if (!eqIsActive(settings)) return;
			// Turned on while playing, each filter starts flat at its band's frequency and glides to its setting.
			const start = glide ? eqNodeSettings({ ...settings, bypass: true }) : next;
			filters = start.map((filter) => {
				const node = context.createBiquadFilter();
				applyFilter({ node, filter, glideFrom: null });
				return node;
			});
			applied = start;
			patch();
		}
		const now = context.currentTime;
		next.forEach((filter, index) => {
			const old = applied[index];
			if (old && old.type === filter.type && old.frequency === filter.frequency && old.Q === filter.Q && old.gain === filter.gain) return;
			applyFilter({ node: filters![index], filter, glideFrom: glide ? now : null });
		});
		applied = next;
	};
	update(readEq(params), false);

	const setCompressor = (chosen: CompressorSettings) => {
		// The processor gets auto make-up as its gain, worked out here.
		const settings = resolveCompressor(chosen);
		const key = JSON.stringify(settings);
		if (compressor) {
			sendSettings(compressor, settings, key);
			return;
		}
		if (!worklets || !compressorIsActive(settings)) return;
		compressor = createWorkletPart(context, COMPRESSOR_PROCESSOR, settings);
		patch();
	};
	setCompressor(readCompressor(params));

	const setDynamics = (fx: DynamicsFx, chosen: DynamicsSettings) => {
		const settings = dynamicsWorkletSettings(fx, chosen);
		const key = JSON.stringify(settings);
		const existing = dynamics[fx];
		if (existing) {
			sendSettings(existing, settings, key);
			return;
		}
		if (!worklets || !settings.active) return;
		dynamics[fx] = createWorkletPart(context, DYNAMICS_SPECS[fx].processor, settings);
		patch();
	};
	for (const fx of DYNAMICS_FX) setDynamics(fx, readDynamics(fx, params));

	const setSaturation = (chosen: SaturationSettings) => {
		const settings = saturationWorkletSettings(chosen);
		const key = JSON.stringify(settings);
		if (saturation) {
			sendSettings(saturation, settings, key);
			return;
		}
		if (!worklets || !settings.active) return;
		saturation = createWorkletPart(context, SATURATION_PROCESSOR, settings);
		patch();
	};
	setSaturation(readSaturation(params));

	/** The whole chain goes silent there, so an echo's repeats stop whichever part comes after it. */
	const silenceAt = (end: number) => output.gain.setValueAtTime(0, Math.max(end + tail, context.currentTime));
	const setReverb = (chosen: ReverbSettings) => {
		const settings = reverbWorkletSettings(chosen);
		if (reverb) sendSettings(reverb, settings, JSON.stringify(settings));
		else if (worklets && settings.active) {
			reverb = createWorkletPart(context, REVERB_PROCESSOR, settings);
			patch();
		}
		const rings = reverb ? reverbTailSeconds(chosen) : 0;
		if (rings === tail) return;
		tail = rings;
		if (endsAt === null) return;
		output.gain.cancelScheduledValues(context.currentTime);
		// One that would have faded by now fades at once, without a click.
		if (endsAt + tail > context.currentTime) silenceAt(endsAt);
		else output.gain.setTargetAtTime(0, context.currentTime, GLIDE_SECONDS);
	};
	setReverb(readReverb(params));

	return {
		input,
		setEq: (settings) => update(settings, true),
		setCompressor,
		// A crossfade between the effects and the dry sound. The effects keep hearing the clip, so
		// switching back has no stale echo or level from before.
		setBypass: (bypass) => {
			if (bypass === bypassed) return;
			bypassed = bypass;
			if (!dry || !wet) {
				dry = context.createGain();
				dry.gain.value = 0;
				dry.connect(output);
				wet = context.createGain();
				wet.connect(output);
				patch();
			}
			const now = context.currentTime;
			dry.gain.cancelScheduledValues(now);
			wet.gain.cancelScheduledValues(now);
			dry.gain.setTargetAtTime(bypass ? 1 : 0, now, BYPASS_FADE_SECONDS);
			wet.gain.setTargetAtTime(bypass ? 0 : 1, now, BYPASS_FADE_SECONDS);
		},
		compressorReading: () => readingOf<CompressorReading>(compressor),
		setDynamics,
		dynamicsReading: (fx) => readingOf<DynamicsReading>(dynamics[fx]),
		setSaturation,
		saturationReading: () => readingOf<SaturationReading>(saturation),
		setReverb,
		analyser: () => {
			if (!analyser) {
				analyser = context.createAnalyser();
				analyser.fftSize = 4096;
				analyser.smoothingTimeConstant = 0.75;
				output.connect(analyser);
			}
			return analyser;
		},
		end: (time) => {
			endsAt = time;
			silenceAt(time);
		},
		dispose: () => {
			effectChain?.dispose();
			const workletParts = [...(compressor ? [compressor] : []), ...(saturation ? [saturation] : []), ...(reverb ? [reverb] : []), ...DYNAMICS_FX.flatMap((fx) => dynamics[fx] ?? [])];
			for (const part of workletParts) stopWorklet(part);
			for (const node of [input, output, ...(effectOut ? [effectOut] : []), ...(dry ? [dry] : []), ...(wet ? [wet] : []), ...(filters ?? []), ...workletParts.map((part) => part.node), ...(analyser ? [analyser] : [])]) node.disconnect();
		},
	};
}
