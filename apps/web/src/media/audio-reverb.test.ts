import { describe, expect, test } from "bun:test";
import {
	DEFAULT_REVERB,
	REVERB_PROCESSOR,
	REV_PARAM_KEYS,
	REV_PRESETS,
	REV_PRESET_SETTINGS,
	REV_TYPES,
	createReverbKernel,
	matchingRevPreset,
	readReverb,
	reverbKernelValues,
	reverbTailSeconds,
	reverbWorkletSettings,
	reverbWorkletSource,
	writeReverb,
	type ReverbSettings,
} from "./audio-reverb";
import { AUDIO_FX, addAudioFx, readAudioChain, removeAudioFx, unusualOrder } from "./audio-chain";
import { createAudioEffectProcessor, designClipAudio, soundTailSeconds } from "./audio-effects";
import { isLiveAudioParam } from "./live-audio";

const sampleRate = 48000;
const on = (change: Partial<ReverbSettings> = {}): ReverbSettings => ({ ...DEFAULT_REVERB, on: true, ...change });

/** What the kernel makes of a sound (the same on both sides), left and right. */
function render(settings: ReverbSettings, signal: (i: number) => number, seconds: number) {
	const kernel = createReverbKernel(settings, sampleRate);
	const length = Math.round(seconds * sampleRate);
	const left = new Float64Array(length), right = new Float64Array(length), frame = new Float64Array(2);
	for (let i = 0; i < length; i++) {
		frame[0] = frame[1] = signal(i);
		kernel.run(frame);
		left[i] = frame[0];
		right[i] = frame[1];
	}
	return { left, right };
}
const impulse = (i: number) => (i === 0 ? 1 : 0);
const rms = (data: Float64Array, from = 0, to = data.length) => {
	let sum = 0;
	for (let i = from; i < to; i++) sum += data[i] ** 2;
	return Math.sqrt(sum / (to - from));
};
const db = (ratio: number) => 20 * Math.log10(ratio);
/** A noise that is the same on every run. */
function noise(length: number): Float64Array {
	let seed = 7;
	return Float64Array.from({ length }, () => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return 0.2 * (seed / 1073741824 - 1);
	});
}
/** The sound around one frequency (a band-pass). */
function band(data: Float64Array, frequency: number): Float64Array {
	const w = (2 * Math.PI * frequency) / sampleRate, alpha = Math.sin(w) / 2.8;
	const out = new Float64Array(data.length);
	let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
	for (let i = 0; i < data.length; i++) {
		const y = (alpha * (data[i] - x2) + 2 * Math.cos(w) * y1 - (1 - alpha) * y2) / (1 + alpha);
		[x2, x1, y2, y1] = [x1, data[i], y1, y];
		out[i] = y;
	}
	return out;
}
/** How long a sound takes to fall by 60 dB, from its fall between -5 and -35 dB (Schroeder's backward sum). */
function decayOf(data: Float64Array): number {
	const left = new Float64Array(data.length + 1);
	for (let i = data.length - 1; i >= 0; i--) left[i] = left[i + 1] + data[i] ** 2;
	const at = (level: number) => left.findIndex((value) => value <= left[0] * 10 ** (level / 10)) / sampleRate;
	return 2 * (at(-35) - at(-5));
}

describe("the sound", () => {
	test("it falls by 60 dB in the decay time, its highs sooner, and Tone sets how much sooner", () => {
		for (const settings of [on({ decay: 1.5 }), on({ type: "hall", decay: 3, size: 80 }), on({ type: "plate", decay: 2, size: 0 })]) {
			const { left } = render({ ...settings, mix: 100 }, impulse, settings.decay * 1.6);
			expect(decayOf(band(left, 250)) / settings.decay).toBeWithin(0.85, 1.12);
			expect(decayOf(band(left, 8000))).toBeLessThan(0.85 * settings.decay);
		}
		const highs = (tone: number) => decayOf(band(render(on({ decay: 1.5, tone, mix: 100 }), impulse, 2.4).left, 6000));
		expect(highs(-60)).toBeLessThan(0.7 * highs(0));
		expect(highs(80)).toBeGreaterThan(1.3 * highs(0));
	});

	test("alone it is about as loud as the sound itself, wide, and gone by the end of its tail", () => {
		const steady = noise(3 * sampleRate);
		for (const type of REV_TYPES) {
			for (const settings of [on({ type, mix: 100, decay: 0.6, size: 20 }), on({ type, mix: 100, decay: 3, size: 80 })]) {
				const { left, right } = render(settings, (i) => steady[i], 3);
				expect(Math.abs(db(rms(left, sampleRate) / rms(steady)))).toBeLessThan(4);
				let alike = 0;
				for (let i = sampleRate; i < left.length; i++) alike += left[i] * right[i];
				expect(Math.abs(alike / (rms(left, sampleRate) * rms(right, sampleRate) * (left.length - sampleRate)))).toBeLessThan(0.35);

				const tail = reverbTailSeconds(settings), stops = sampleRate / 2;
				const fading = render(settings, (i) => (i < stops ? steady[i] : 0), 0.5 + tail + 0.05).left;
				const end = stops + Math.round(tail * sampleRate);
				expect(db(rms(fading, end, end + 0.05 * sampleRate) / rms(fading, stops / 2, stops))).toBeLessThan(-50);
			}
		}
	});

	test("the pre-delay is a wait, and up to half of Mix the sound itself stays as it was", () => {
		const wait = Math.round(0.1 * sampleRate);
		const { left } = render(on({ mix: 100, preDelay: 100 }), impulse, 0.5);
		expect(rms(left, 1, wait)).toBeLessThan(1e-9);
		expect(rms(left, wait, wait + 2400)).toBeGreaterThan(1e-4);
		expect(render(on({ mix: 40, preDelay: 100 }), impulse, 0.01).left[0]).toBeCloseTo(1, 9);
		expect(render(on({ mix: 75, preDelay: 100 }), impulse, 0.01).left[0]).toBeCloseTo(0.5, 9);
		expect(render(on({ mix: 100, preDelay: 100 }), impulse, 0.01).left[0]).toBeCloseTo(0, 9);
	});

	test("a change while it plays does not click", () => {
		// A low, steady tone bends by 0.0003 a sample at most; a jump of any size bends by all of it.
		const tone = (i: number) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
		const first = on({ mix: 60, decay: 1.2 });
		const changes: Partial<ReverbSettings>[] = [{ type: "hall" }, { type: "plate", size: 0 }, { size: 100 }, { preDelay: 150 }, { decay: 10 }, { decay: 0.2 }, { mix: 10 }, { tone: 100 }];
		for (const change of changes) {
			const kernel = createReverbKernel(first, sampleRate);
			const frame = new Float64Array(2), out = new Float64Array(sampleRate);
			for (let i = 0; i < out.length; i++) {
				if (i === sampleRate / 2) kernel.set(...reverbKernelValues({ ...first, ...change }));
				frame[0] = frame[1] = tone(i);
				kernel.run(frame);
				out[i] = frame[0];
			}
			let sharpest = 0;
			for (let i = sampleRate / 2; i < out.length; i++) sharpest = Math.max(sharpest, Math.abs(out[i] - 2 * out[i - 1] + out[i - 2]));
			expect(sharpest).toBeLessThan(0.002);
		}
	});
});

describe("settings", () => {
	test("stored, read back, held to range; presets match", () => {
		const settings = on({ type: "hall", size: 70, decay: 2.3, preDelay: 35, tone: -20, mix: 40 });
		expect(readReverb(writeReverb(settings))).toEqual(settings);
		expect(writeReverb({ decay: 99, size: 12.4, mix: -5 })).toEqual({ revDecay: 10, revSize: 12, revMix: 0 });
		expect(writeReverb({ decay: 0.1 + 0.2 })).toEqual({ revDecay: 0.3 });
		expect(readReverb({ revType: "cave", revDecay: "long" })).toEqual(DEFAULT_REVERB);
		for (const preset of REV_PRESETS) expect(matchingRevPreset({ on: true, ...REV_PRESET_SETTINGS[preset] })).toBe(preset);
		expect(matchingRevPreset(on({ decay: 0.9 }))).toBeNull();
	});

	test("it goes before the limiter and after the rest, changes live, and goes to the export", () => {
		expect(AUDIO_FX.slice(-2)).toEqual(["rev", "limit"]);
		const added = addAudioFx({ audioChain: "gate,comp,fx,limit", compOn: true }, "rev");
		expect(added).toMatchObject({ audioChain: "gate,comp,fx,rev,limit", revOn: true, revMix: 25 });
		expect(readAudioChain({ ...added, ...removeAudioFx({ ...added }, "rev") })).not.toContain("rev");
		expect(unusualOrder(["rev", "gate"], {})).toEqual({ first: "gate", then: "rev" });
		expect(unusualOrder(["rev", "comp"], {})).toEqual({ first: "comp", then: "rev" });
		expect(unusualOrder(["limit", "rev"], {})).toEqual({ first: "rev", then: "limit" });
		expect(unusualOrder(["rev", "fx", "eq"], { audioEffect: "echo" })).toBeNull();
		for (const key of REV_PARAM_KEYS) expect(isLiveAudioParam(key)).toBe(true);

		expect(designClipAudio({ params: { revMix: 50 }, sampleRate })).toBeNull();
		expect(designClipAudio({ params: { revOn: true, revMix: 0 }, sampleRate })).toBeNull();
		const design = designClipAudio({ params: { revOn: true, revDecay: 2, revPreDelay: 50 }, sampleRate });
		expect(design?.reverb).toEqual(on({ decay: 2, preDelay: 50 }));
		expect(soundTailSeconds(design)).toBeCloseTo(2.2, 9);
		expect(soundTailSeconds(designClipAudio({ params: { audioEffect: "echo" }, sampleRate }))).toBe(0);
	});
});

/** Runs the worklet module's source with stand-ins for the AudioWorklet globals. */
class FakePort {
	onmessage: ((event: { data: unknown }) => void) | null = null;
	send(data: unknown) { this.onmessage?.({ data }); }
}
interface FakeProcessor {
	port: FakePort;
	process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
}
function loadWorklet(): { name: string; Processor: new (options?: unknown) => FakeProcessor } {
	const found: { name: string; Processor: new (options?: unknown) => FakeProcessor }[] = [];
	class AudioWorkletProcessor { port = new FakePort(); }
	new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", reverbWorkletSource())(
		AudioWorkletProcessor,
		(name: string, Processor: new (options?: unknown) => FakeProcessor) => found.push({ name, Processor }),
		sampleRate,
	);
	if (found.length !== 1) throw new Error("not registered");
	return found[0];
}

describe("preview", () => {
	const first = on({ type: "plate", decay: 0.4, size: 30, mix: 50 });
	const sound = noise(128 * 400);

	test("the worklet runs the export's chain, sample for sample, and rings on after the sound until it has faded", () => {
		const { name, Processor } = loadWorklet();
		expect(name).toBe(REVERB_PROCESSOR);
		const processor = new Processor({ processorOptions: { settings: reverbWorkletSettings(first) } });
		const exported = createAudioEffectProcessor({ design: designClipAudio({ params: writeReverb(first), sampleRate })!, sampleRate });
		const frame = new Float64Array(2);
		const plays = 200, rings = Math.ceil((reverbTailSeconds(first) * sampleRate) / 128);
		let off = 0, loudest = 0;
		for (let block = 0; block < plays + rings + 4; block++) {
			const outputs = [[new Float32Array(128), new Float32Array(128)]];
			const input = Float32Array.from(sound.subarray(block * 128, (block + 1) * 128));
			// A clip that is over gives its effects no channels at all.
			expect(processor.process([block < plays ? [input, input] : []], outputs)).toBe(true);
			if (block >= plays + rings) {
				expect(outputs[0][0].every((value) => value === 0)).toBe(true);
				continue;
			}
			for (let i = 0; i < 128; i++) {
				frame[0] = frame[1] = block < plays ? input[i] : 0;
				exported(frame);
				if (block < plays + rings - 1) off = Math.max(off, Math.abs(outputs[0][0][i] - frame[0]), Math.abs(outputs[0][1][i] - frame[1]));
				if (block === plays + 4) loudest = Math.max(loudest, Math.abs(frame[0]));
			}
		}
		expect(off).toBeLessThan(1e-6);
		expect(loudest).toBeGreaterThan(0.01);
	});

	test("what still rings after the sound fades without a step when it is turned off or made shorter", () => {
		for (const change of [{ on: false }, { mix: 0 }, { decay: 0.2 }]) {
			const { Processor } = loadWorklet();
			const long = { ...first, decay: 4, mix: 60 };
			const processor = new Processor({ processorOptions: { settings: reverbWorkletSettings(long) } });
			const heard: number[] = [];
			for (let block = 0; block < 900; block++) {
				if (block === 500) processor.port.send({ settings: reverbWorkletSettings({ ...long, ...change }) });
				const outputs = [[new Float32Array(128), new Float32Array(128)]];
				const tone = Float32Array.from({ length: 128 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 220 * (block * 128 + i)) / sampleRate));
				processor.process([block < 300 ? [tone, tone] : []], outputs);
				if (block >= 480) heard.push(...outputs[0][0]);
			}
			expect(Math.max(...heard.slice(0, 2000).map(Math.abs))).toBeGreaterThan(0.02);
			expect(Math.max(...heard.slice(-128).map(Math.abs))).toBeLessThan(0.001);
			let sharpest = 0;
			for (let i = 2; i < heard.length; i++) sharpest = Math.max(sharpest, Math.abs(heard[i] - 2 * heard[i - 1] + heard[i - 2]));
			expect(sharpest).toBeLessThan(0.001);
		}
	});

	test("a size dragged many times a second still leaves the reverb heard", () => {
		const kernel = createReverbKernel(on({ mix: 100, decay: 1 }), sampleRate);
		const frame = new Float64Array(2), steady = noise(sampleRate), out = new Float64Array(2 * sampleRate);
		for (let i = 0; i < out.length; i++) {
			if (i >= sampleRate && i % 800 === 0) kernel.set(...reverbKernelValues(on({ mix: 100, decay: 1, size: 50 + ((i / 800) % 40) })));
			frame[0] = frame[1] = steady[i % sampleRate];
			kernel.run(frame);
			out[i] = frame[0];
		}
		expect(rms(out, 1.2 * sampleRate) / rms(out, 0.5 * sampleRate, sampleRate)).toBeGreaterThan(0.5);
	});

	test("off it passes the sound through, a mono sound becomes wide, and it ends when told", () => {
		const { Processor } = loadWorklet();
		const processor = new Processor();
		const play = () => {
			const outputs = [[new Float32Array(128), new Float32Array(128)]];
			const going = processor.process([[Float32Array.from(sound.subarray(0, 128))]], outputs);
			return { going, left: outputs[0][0], right: outputs[0][1] };
		};
		expect(play().left).toEqual(Float32Array.from(sound.subarray(0, 128)));
		processor.port.send({ settings: reverbWorkletSettings(first) });
		for (let i = 0; i < 40; i++) play();
		const wet = play();
		expect(wet.left).not.toEqual(wet.right);
		// Turned off, it fades rather than stops, and is then gone.
		processor.port.send({ settings: reverbWorkletSettings({ ...first, on: false }) });
		expect(play().left).not.toEqual(Float32Array.from(sound.subarray(0, 128)));
		for (let i = 0; i < 40; i++) play();
		expect(play().left).toEqual(Float32Array.from(sound.subarray(0, 128)));
		processor.port.send({ stop: true });
		expect(play().going).toBe(false);
	});
});
