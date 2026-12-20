// Per-clip audio effects (muffled, echo, radio, robot): one design, run by the export mixdown sample by
// sample (createAudioEffectProcessor) and by preview as Web Audio nodes (connectAudioEffect). Both
// use the same filter coefficients and structure, so a clip sounds the same in preview and export.
// An effect works on the clip's sound after its volume, with its equalizer (media/audio-eq),
// compressor (media/audio-compressor), saturation (media/audio-saturation), gate, de-esser and limiter
// (media/audio-dynamics) and reverb (media/audio-reverb) in the clip's chain order (media/audio-chain), and ends with
// the clip. Only a reverb lets it ring on past its end (soundTailSeconds), with the repeats of an echo it has as well.

import { designEqFilters, readEq } from "./audio-eq";
import { compressorIsActive, compressorKernel, readCompressor, setKernel, type CompressorSettings } from "./audio-compressor";
import { AUDIO_FX, characterOf, readAudioChain, type AudioFx, type CharacterEffect } from "./audio-chain";
import {
	DYNAMICS_FX,
	createDynamicsKernel,
	dynamicsIsActive,
	isDynamicsFx,
	readDynamics,
	type DynamicsFx,
	type DynamicsKernel,
	type DynamicsSettings,
} from "./audio-dynamics";
import { createReverbKernel, readReverb, reverbIsActive, reverbTailSeconds, type ReverbSettings } from "./audio-reverb";
import { createSaturationKernel, readSaturation, saturationIsActive, type SaturationSettings } from "./audio-saturation";

/** Echo repeats stop once they are this quiet (-60 dB). */
const ECHO_FLOOR = 0.001;
const MAX_ECHO_REPEATS = 24;

/** A second-order filter, normalized so a0 is 1. */
export interface Biquad {
	b: [number, number, number];
	a: [number, number];
}

export interface AudioEffectDesign {
	/** The order its parts run in (the clip's chain); the recommended order when not given. */
	order?: readonly AudioFx[];
	/** The clip's equalizer: filters in series. */
	eq?: Biquad[];
	/** The clip's compressor (on). */
	compressor?: CompressorSettings;
	/** The clip's saturation (on). */
	saturation?: SaturationSettings;
	/** The clip's reverb (on). */
	reverb?: ReverbSettings;
	/** The clip's gate, de-esser and limiter, each only when it works. */
	dynamics?: Partial<Record<DynamicsFx, DynamicsSettings>>;
	/** The effect's filters in series. */
	filters: Biquad[];
	/**
	 * Soft clipping after the filters: tanh(drive * x) / drive, input held to -1..1. A quiet sound
	 * keeps its level and only the peaks are rounded off, so choosing the effect does not make the clip louder.
	 */
	drive?: number;
	/** A ring modulator after that: the sound times `dry` plus `depth` times a wave of `frequency` Hz. */
	ring?: { frequency: number; dry: number; depth: number };
	/**
	 * A repeating echo: `wet` of a copy `delaySeconds` later, each repeat `feedback` times the last, for
	 * `repeats` repeats (until they are 60 dB down). A fixed number, not a feedback loop: Web Audio adds a
	 * render quantum to each trip around a loop, which would put preview's repeats later than export's.
	 */
	echo?: { delaySeconds: number; feedback: number; wet: number; repeats: number };
}

function biquad({ kind, frequency, sampleRate }: { kind: "lowpass" | "highpass"; frequency: number; sampleRate: number }): Biquad {
	// Butterworth (Q = 1/sqrt 2) from the Audio EQ Cookbook.
	const w0 = (2 * Math.PI * Math.min(frequency, sampleRate * 0.45)) / sampleRate;
	const cos = Math.cos(w0);
	const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
	const a0 = 1 + alpha;
	const b = kind === "lowpass" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
	return { b: [b[0] / a0, b[1] / a0, b[2] / a0], a: [(-2 * cos) / a0, (1 - alpha) / a0] };
}

/** The clip's effect and its amount (0 to 1), or null when it has none. */
export function readAudioEffect({ params }: { params: Record<string, unknown> }): { type: CharacterEffect; amount: number } | null {
	const type = characterOf(params);
	if (!type) return null;
	// Switched off in the clip's chain: it keeps its settings but does nothing.
	if (params.audioEffectOff === true) return null;
	const raw = Number(params.audioEffectAmount ?? 50);
	return { type, amount: Number.isFinite(raw) ? Math.max(0, Math.min(1, raw / 100)) : 0.5 };
}

/** The repeats until they are 60 dB down. */
const echoOf = (echo: { delaySeconds: number; feedback: number; wet: number }): AudioEffectDesign["echo"] =>
	({ ...echo, repeats: Math.min(MAX_ECHO_REPEATS, Math.ceil(Math.log(ECHO_FLOOR / echo.wet) / Math.log(echo.feedback)) + 1) });

export function designAudioEffect({ type, amount, sampleRate }: { type: CharacterEffect; amount: number; sampleRate: number }): AudioEffectDesign {
	if (type === "muffled") {
		// As if through a wall: everything above 2 kHz (amount 0) down to 250 Hz (amount 1) fades out.
		const frequency = 2000 * 0.125 ** amount;
		const lowpass = biquad({ kind: "lowpass", frequency, sampleRate });
		return { filters: [lowpass, lowpass] };
	}
	if (type === "echo") {
		return { filters: [], echo: echoOf({ delaySeconds: 0.22, feedback: 0.2 + 0.5 * amount, wet: 0.25 + 0.5 * amount }) };
	}
	if (type === "robot") {
		// A machine: a ring modulator takes the melody out of the voice, and repeats too close together to hear
		// apart give it the ring of a metal tube. What they change in loudness (for a sound with many pitches) is undone.
		const wave = 0.35 + 0.65 * amount;
		const feedback = 0.45 + 0.25 * amount;
		const wet = 0.5 + 0.3 * amount;
		const level = 1 / Math.sqrt(((1 - wave) ** 2 + wave ** 2 / 2) * (1 + wet ** 2 / (1 - feedback ** 2)));
		return { filters: [], ring: { frequency: 45, dry: level * (1 - wave), depth: level * wave }, echo: echoOf({ delaySeconds: 0.011, feedback, wet }) };
	}
	// A radio or phone: only the band between the highpass and the lowpass, a little distorted.
	const highpass = biquad({ kind: "highpass", frequency: 300 + 500 * amount, sampleRate });
	const lowpass = biquad({ kind: "lowpass", frequency: 3400 - 1400 * amount, sampleRate });
	return { filters: [highpass, highpass, lowpass, lowpass], drive: 1 + 3 * amount };
}

/**
 * Everything on a clip's sound after its volume, for the export: its equalizer, compressor, saturation,
 * gate, de-esser, limiter, effect and reverb, in its chain's order. Null when it has none of them.
 */
export function designClipAudio({ params, sampleRate }: { params: Record<string, unknown>; sampleRate: number }): AudioEffectDesign | null {
	const eq = designEqFilters(readEq(params), sampleRate);
	const compressor = readCompressor(params);
	const effect = readAudioEffect({ params });
	const dynamics: Partial<Record<DynamicsFx, DynamicsSettings>> = {};
	for (const fx of DYNAMICS_FX) {
		const settings = readDynamics(fx, params);
		if (dynamicsIsActive(fx, settings)) dynamics[fx] = settings;
	}
	const hasDynamics = Object.keys(dynamics).length > 0;
	const saturation = readSaturation(params);
	const reverb = readReverb(params);
	if (!effect && eq.length === 0 && !compressorIsActive(compressor) && !saturationIsActive(saturation) && !hasDynamics && !reverbIsActive(reverb)) return null;
	return {
		order: readAudioChain(params),
		...(effect ? designAudioEffect({ ...effect, sampleRate }) : { filters: [] }),
		...(eq.length > 0 && { eq }),
		...(compressorIsActive(compressor) && { compressor }),
		...(saturationIsActive(saturation) && { saturation }),
		...(hasDynamics && { dynamics }),
		...(reverbIsActive(reverb) && { reverb }),
	};
}

/** How long a clip sounds on after its end: while its reverb fades. */
export const soundTailSeconds = (design: AudioEffectDesign | null): number => (design?.reverb ? reverbTailSeconds(design.reverb) : 0);

/** Direct form I state per filter and channel: x1, x2, y1, y2. */
function filterStates(filters: readonly Biquad[]): Float64Array[][] {
	return filters.map(() => [new Float64Array(4), new Float64Array(4)]);
}

function runFilters(filters: readonly Biquad[], states: Float64Array[][], channel: number, input: number): number {
	let x = input;
	for (let index = 0; index < filters.length; index++) {
		const { b, a } = filters[index];
		const s = states[index][channel];
		const y = b[0] * x + b[1] * s[0] + b[2] * s[1] - a[0] * s[2] - a[1] * s[3];
		s[1] = s[0]; s[0] = x; s[3] = s[2]; s[2] = y;
		x = y;
	}
	return x;
}

function shape({ x, drive }: { x: number; drive: number }): number {
	return Math.tanh(drive * Math.max(-1, Math.min(1, x))) / drive;
}

/** The effect for the export mixdown: processes one stereo sample in place, in time order. */
export function createAudioEffectProcessor({ design, sampleRate }: { design: AudioEffectDesign; sampleRate: number }): (stereo: Float64Array) => void {
	const eq = design.eq ?? [];
	const eqStates = filterStates(eq);
	const states = filterStates(design.filters);
	const compressor = design.compressor && compressorIsActive(design.compressor) ? compressorKernel(sampleRate) : null;
	if (compressor && design.compressor) setKernel(compressor, design.compressor);
	const echo = design.echo;
	const delay = echo ? Math.max(1, Math.round(echo.delaySeconds * sampleRate)) : 0;
	// The last `repeats * delay` samples (after the filters) of each channel; the next one goes at `position`.
	const span = echo ? echo.repeats * delay : 0;
	const lines = echo ? [new Float64Array(span), new Float64Array(span)] : [];
	const tapGains = echo ? Array.from({ length: echo.repeats }, (_, k) => echo.wet * echo.feedback ** k) : [];
	let position = 0;
	const ring = design.ring;
	const ringStep = ring ? (2 * Math.PI * ring.frequency) / sampleRate : 0;
	let ringAt = 0;
	const runEq = (stereo: Float64Array) => {
		stereo[0] = runFilters(eq, eqStates, 0, stereo[0]);
		stereo[1] = runFilters(eq, eqStates, 1, stereo[1]);
	};
	const runCompressor = (stereo: Float64Array) => {
		// One gain for both channels, from the louder one, then its style's colour.
		const gain = compressor!.gain(stereo[0], stereo[1]);
		stereo[0] = compressor!.color(stereo[0] * gain);
		stereo[1] = compressor!.color(stereo[1] * gain);
	};
	const runEffect = (stereo: Float64Array) => {
		const turn = ring ? ring.dry + ring.depth * Math.sin(ringAt) : 1;
		ringAt = (ringAt + ringStep) % (2 * Math.PI);
		for (let channel = 0; channel < 2; channel++) {
			let x = runFilters(design.filters, states, channel, stereo[channel]);
			if (design.drive !== undefined) x = shape({ x, drive: design.drive });
			x *= turn;
			if (echo) {
				const line = lines[channel];
				let echoes = 0;
				// Repeat k is the sample k + 1 delays ago; the oldest sits where this one goes.
				for (let k = 0; k < tapGains.length; k++) {
					echoes += tapGains[k] * line[(position - (k + 1) * delay + span) % span];
				}
				line[position] = x;
				x += echoes;
			}
			stereo[channel] = x;
		}
		if (echo) position = (position + 1) % span;
	};
	const hasEffect = design.filters.length > 0 || design.drive !== undefined || ring !== undefined || echo !== undefined;
	const kernels: Partial<Record<DynamicsFx, DynamicsKernel>> = {};
	for (const fx of DYNAMICS_FX) {
		const settings = design.dynamics?.[fx];
		if (settings && dynamicsIsActive(fx, settings)) kernels[fx] = createDynamicsKernel(fx, settings, sampleRate);
	}
	const saturation = design.saturation && saturationIsActive(design.saturation) ? createSaturationKernel(design.saturation, sampleRate) : null;
	const reverb = design.reverb && reverbIsActive(design.reverb) ? createReverbKernel(design.reverb, sampleRate) : null;
	// The parts this clip has, in its chain's order (a design without one: the recommended order).
	const order = [...(design.order ?? []), ...AUDIO_FX.filter((fx) => !design.order?.includes(fx))];
	const stages = order.flatMap((fx): ((stereo: Float64Array) => void)[] => {
		if (isDynamicsFx(fx)) {
			const kernel = kernels[fx];
			return kernel ? [(stereo) => kernel.run(stereo)] : [];
		}
		if (fx === "eq") return eq.length > 0 ? [runEq] : [];
		if (fx === "comp") return compressor ? [runCompressor] : [];
		if (fx === "sat") return saturation ? [(stereo) => saturation.run(stereo)] : [];
		if (fx === "rev") return reverb ? [(stereo) => reverb.run(stereo)] : [];
		return hasEffect ? [runEffect] : [];
	});
	return (stereo) => {
		for (let index = 0; index < stages.length; index++) stages[index](stereo);
	};
}

const CURVE_POINTS = 4096;

/**
 * The effect for preview: nodes from `input` to `destination`. `end(time)` silences it at the clip's
 * end, as the export does; `dispose()` disconnects it.
 */
export function connectAudioEffect({ context, design, destination }: { context: BaseAudioContext; design: AudioEffectDesign; destination: AudioNode }): {
	input: AudioNode; end: (time: number) => void; dispose: () => void;
} {
	const input = context.createGain();
	const output = context.createGain();
	const nodes: AudioNode[] = [input, output];
	let last: AudioNode = input;
	for (const { b, a } of design.filters) {
		const filter = context.createIIRFilter([b[0], b[1], b[2]], [1, a[0], a[1]]);
		last.connect(filter);
		nodes.push(filter);
		last = filter;
	}
	if (design.drive !== undefined) {
		const shaper = context.createWaveShaper();
		const curve = new Float32Array(CURVE_POINTS);
		for (let i = 0; i < CURVE_POINTS; i++) curve[i] = shape({ x: (i / (CURVE_POINTS - 1)) * 2 - 1, drive: design.drive });
		shaper.curve = curve;
		last.connect(shaper);
		nodes.push(shaper);
		last = shaper;
	}
	let wave: OscillatorNode | null = null;
	if (design.ring) {
		const ring = context.createGain();
		ring.gain.value = design.ring.dry;
		const depth = context.createGain();
		depth.gain.value = design.ring.depth;
		wave = context.createOscillator();
		wave.frequency.value = design.ring.frequency;
		wave.connect(depth);
		depth.connect(ring.gain);
		wave.start();
		last.connect(ring);
		nodes.push(wave, depth, ring);
		last = ring;
	}
	last.connect(output);
	if (design.echo) {
		const { delaySeconds, feedback, wet, repeats } = design.echo;
		// Whole samples, as the export counts them.
		const seconds = Math.max(1, Math.round(delaySeconds * context.sampleRate)) / context.sampleRate;
		// A chain of delays, each feeding the next `feedback` times quieter; each repeat adds `wet` of it.
		let previous: AudioNode = last;
		for (let k = 0; k < repeats; k++) {
			const delay = context.createDelay(seconds + 0.01);
			delay.delayTime.value = seconds;
			if (k === 0) {
				previous.connect(delay);
			} else {
				const quieter = context.createGain();
				quieter.gain.value = feedback;
				previous.connect(quieter);
				quieter.connect(delay);
				nodes.push(quieter);
			}
			const mix = context.createGain();
			mix.gain.value = wet;
			delay.connect(mix);
			mix.connect(output);
			nodes.push(delay, mix);
			previous = delay;
		}
	}
	output.connect(destination);
	return {
		input,
		end: (time) => output.gain.setValueAtTime(0, Math.max(time, context.currentTime)),
		dispose: () => {
			wave?.stop();
			for (const node of nodes) node.disconnect();
		},
	};
}
