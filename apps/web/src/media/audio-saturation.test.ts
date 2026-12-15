import { describe, expect, test } from "bun:test";
import {
	DEFAULT_SATURATION,
	SATURATION_LATENCY,
	SATURATION_PROCESSOR,
	SAT_PARAM_KEYS,
	SAT_PRESETS,
	SAT_PRESET_SETTINGS,
	SAT_STYLES,
	createSaturationKernel,
	matchingSatPreset,
	readSaturation,
	saturationTransfer,
	saturationWorkletSettings,
	saturationWorkletSource,
	writeSaturation,
	type SaturationSettings,
} from "./audio-saturation";
import { AUDIO_FX, addAudioFx, readAudioChain, unusualOrder } from "./audio-chain";
import { createAudioEffectProcessor, designClipAudio } from "./audio-effects";
import { isLiveAudioParam } from "./live-audio";

const sampleRate = 48000;
const on = (change: Partial<SaturationSettings>): SaturationSettings => ({ ...DEFAULT_SATURATION, on: true, ...change });

/** The kernel's output for a mono signal fed to both channels (left channel back). */
function render(settings: SaturationSettings, signal: (i: number) => number, length: number): Float64Array {
	const kernel = createSaturationKernel(settings, sampleRate);
	const frame = new Float64Array(2);
	const out = new Float64Array(length);
	for (let i = 0; i < length; i++) {
		frame[0] = signal(i);
		frame[1] = frame[0];
		kernel.run(frame);
		out[i] = frame[0];
	}
	return out;
}

const sine = (frequency: number, amplitude: number) => (i: number) => amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);

/** The level of `frequency` in the last `span` samples (Hann window), as an amplitude. */
function amplitudeAt(signal: Float64Array, frequency: number, span = 4800): number {
	let re = 0;
	let im = 0;
	let windowSum = 0;
	const start = signal.length - span;
	for (let i = 0; i < span; i++) {
		const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / span);
		const angle = (2 * Math.PI * frequency * i) / sampleRate;
		re += signal[start + i] * w * Math.cos(angle);
		im -= signal[start + i] * w * Math.sin(angle);
		windowSum += w;
	}
	return (2 * Math.hypot(re, im)) / windowSum;
}

const db = (ratio: number) => 20 * Math.log10(ratio);

describe("the sound", () => {
	test("Tape at 0 dB drive and full mix leaves a -20 dBFS sine within 0.1 dB", () => {
		const amplitude = 0.1;
		const out = render(on({ style: "tape", drive: 0, mix: 100, tone: 0, output: 0 }), sine(1000, amplitude), 9600);
		expect(Math.abs(db(amplitudeAt(out, 1000) / amplitude))).toBeLessThan(0.1);
	});

	test("the oversampling keeps the top of the band: a quiet 18 or 20 kHz sine within 0.25 dB", () => {
		for (const style of SAT_STYLES) {
			for (const frequency of [18000, 20000]) {
				const out = render(on({ style, drive: 0 }), sine(frequency, 0.01), 9600);
				// Tube's slope at silence is 0.7, so it is measured against its own level at 1 kHz.
				const reference = style === "tube" ? amplitudeAt(render(on({ style, drive: 0 }), sine(1000, 0.01), 9600), 1000) : 0.01;
				expect(Math.abs(db(amplitudeAt(out, frequency) / reference))).toBeLessThan(0.25);
			}
		}
	});

	test("a 10 kHz sine keeps whatever folds back at least 60 dB under it, in every style and drive", () => {
		for (const style of ["tape", "tube", "hard"] as const) {
			for (const drive of [0, 12, 24]) {
				const out = render(on({ style, drive, mix: 100 }), sine(10000, 0.5), 9600);
				const fundamental = amplitudeAt(out, 10000);
				// Every harmonic of 10 kHz folds onto a multiple of 2 kHz; 20 kHz is a real one.
				for (let frequency = 2000; frequency < 24000; frequency += 2000) {
					if (frequency === 10000 || frequency === 20000) continue;
					expect(db(amplitudeAt(out, frequency) / fundamental)).toBeLessThan(-60);
				}
			}
		}
	});

	test("the dry and saturated sound line up: an impulse comes out SATURATION_LATENCY late, and half and half keeps a quiet sound's level", () => {
		expect(SATURATION_LATENCY).toBe(37);
		const impulse = render(on({ style: "hard", drive: 0, mix: 100 }), (i) => (i === 0 ? 0.01 : 0), 80);
		const peak = impulse.reduce((best, x, i) => (Math.abs(x) > Math.abs(impulse[best]) ? i : best), 0);
		expect(peak).toBe(SATURATION_LATENCY);
		// The curve's averaging sits 1/16 sample later still: too little to colour the blend.
		for (const frequency of [1000, 5000, 10000, 15000]) {
			const out = render(on({ style: "hard", drive: 0, mix: 50 }), sine(frequency, 0.01), 9600);
			expect(Math.abs(db(amplitudeAt(out, frequency) / 0.01))).toBeLessThan(0.05);
		}
	});

	test("Tube adds even harmonics and Tape only odd ones, and neither leaves an offset", () => {
		const tube = render(on({ style: "tube", drive: 12 }), sine(500, 0.5), 48000);
		const tape = render(on({ style: "tape", drive: 12 }), sine(500, 0.5), 48000);
		expect(db(amplitudeAt(tube, 1000) / amplitudeAt(tube, 500))).toBeGreaterThan(-30);
		expect(db(amplitudeAt(tape, 1000) / amplitudeAt(tape, 500))).toBeLessThan(-80);
		expect(db(amplitudeAt(tape, 1500) / amplitudeAt(tape, 500))).toBeGreaterThan(-30);
		const mean = (signal: Float64Array) => signal.slice(-4800).reduce((sum, x) => sum + x, 0) / 4800;
		expect(Math.abs(mean(tube))).toBeLessThan(0.002);
	});

	test("Tone makes what the curve adds brighter or darker, and leaves a quiet sound and the low end as they are", () => {
		for (const tone of [-100, 100]) {
			const quiet = render(on({ style: "tape", drive: 0, tone }), sine(5000, 0.01), 9600);
			expect(Math.abs(db(amplitudeAt(quiet, 5000) / 0.01))).toBeLessThan(0.05);
		}
		// A low note's harmonics above the shelf, against the note itself.
		const harmonics = (tone: number) => {
			const out = render(on({ style: "hard", drive: 12, tone }), sine(200, 0.3), 24000);
			let high = 0;
			for (let h = 21; h * 200 < 12000; h += 2) high += amplitudeAt(out, h * 200) ** 2;
			return { note: amplitudeAt(out, 200), high: Math.sqrt(high) };
		};
		const dark = harmonics(-100);
		const plain = harmonics(0);
		const bright = harmonics(100);
		expect(db(bright.high / plain.high)).toBeGreaterThan(6);
		expect(db(dark.high / plain.high)).toBeLessThan(-6);
		expect(Math.abs(db(bright.note / plain.note))).toBeLessThan(0.5);
		expect(Math.abs(db(dark.note / plain.note))).toBeLessThan(0.5);
	});

	test("Drive pushes harder, Mix blends back to the dry sound and Output sets the level", () => {
		const level = (change: Partial<SaturationSettings>) => amplitudeAt(render(on(change), sine(1000, 0.05), 9600), 1000);
		// Quiet, the curve is straight: drive is gain.
		expect(db(level({ drive: 12 }) / level({ drive: 0 }))).toBeCloseTo(12, 0);
		expect(db(level({ drive: 12, mix: 0 }) / 0.05)).toBeCloseTo(0, 1);
		expect(db(level({ drive: 0, output: -6 }) / level({ drive: 0 }))).toBeCloseTo(-6, 1);
		// The drawn curve says the same.
		expect(saturationTransfer(on({ drive: 0, mix: 0, output: 0 }), 0.3)).toBeCloseTo(0.3, 6);
		expect(saturationTransfer(on({ style: "hard", drive: 24, mix: 100 }), 0.9)).toBeCloseTo(1, 6);
	});

	test("a style or drive change while it plays glides instead of clicking", () => {
		const kernel = createSaturationKernel(on({ style: "tape", drive: 6 }), sampleRate);
		const frame = new Float64Array(2);
		const signal = sine(100, 0.4);
		let previous = 0;
		let steadiest = 0;
		let largest = 0;
		for (let i = 0; i < 24000; i++) {
			if (i === 12000) kernel.set(2, 24, 0, 100, -6);
			frame[0] = signal(i);
			frame[1] = frame[0];
			kernel.run(frame);
			const jump = Math.abs(frame[0] - previous);
			previous = frame[0];
			if (i > 2000 && i < 12000) steadiest = Math.max(steadiest, jump);
			if (i >= 12000 && i < 12000 + 2400) largest = Math.max(largest, jump);
		}
		// A 100 Hz sine moves a little each sample; a click would be a jump many times that.
		expect(largest).toBeLessThan(4 * steadiest);
	});
	test("a second style change during a crossfade waits for it instead of jumping, then takes effect", () => {
		const kernel = createSaturationKernel(on({ style: "tube", drive: 18 }), sampleRate);
		const frame = new Float64Array(2);
		const signal = sine(100, 0.4);
		const out = new Float64Array(36000);
		let previous = 0;
		let steadiest = 0;
		let largest = 0;
		for (let i = 0; i < out.length; i++) {
			if (i === 12000) kernel.set(2, 18, 0, 100, 0);
			if (i === 12200) kernel.set(0, 18, 0, 100, 0);
			frame[0] = signal(i);
			frame[1] = frame[0];
			kernel.run(frame);
			out[i] = frame[0];
			const jump = Math.abs(frame[0] - previous);
			previous = frame[0];
			if (i > 2000 && i < 12000) steadiest = Math.max(steadiest, jump);
			if (i >= 12000 && i < 12000 + 2400) largest = Math.max(largest, jump);
		}
		expect(largest).toBeLessThan(4 * steadiest);
		// Tape at the end: no even harmonics, as Tube would leave.
		expect(db(amplitudeAt(out, 200) / amplitudeAt(out, 100))).toBeLessThan(-60);
	});
});

describe("settings", () => {
	test("stored, read back, held to range; presets match", () => {
		const settings = on({ style: "tube", drive: 7.3, tone: -40, mix: 65, output: -3.5 });
		expect(readSaturation(writeSaturation(settings))).toEqual(settings);
		expect(writeSaturation({ drive: 99, tone: 12.4, mix: -5 })).toEqual({ satDrive: 24, satTone: 12, satMix: 0 });
		expect(readSaturation({ satStyle: "fuzz" }).style).toBe("tape");
		for (const preset of SAT_PRESETS) expect(matchingSatPreset({ on: true, ...SAT_PRESET_SETTINGS[preset] })).toBe(preset);
		expect(matchingSatPreset(on({ drive: 5.5 }))).toBeNull();
	});

	test("it joins the chain after the compressor, changes live, and goes to the export", () => {
		expect(AUDIO_FX.indexOf("sat")).toBe(AUDIO_FX.indexOf("comp") + 1);
		const added = addAudioFx({ audioChain: "eq,comp,limit" }, "sat");
		expect(added.audioChain).toBe("eq,comp,sat,limit");
		expect(readAudioChain({ satOn: true })).toEqual(["sat"]);
		expect(unusualOrder(["limit", "sat"], {})).toEqual({ first: "sat", then: "limit" });
		for (const key of SAT_PARAM_KEYS) expect(isLiveAudioParam(key)).toBe(true);
		expect(designClipAudio({ params: { satDrive: 12 }, sampleRate })).toBeNull();
		expect(designClipAudio({ params: { satOn: true }, sampleRate })?.saturation).toEqual(on({}));
	});
});

/** Runs the worklet module's source with stand-ins for the AudioWorklet globals. */
class FakePort {
	onmessage: ((event: { data: unknown }) => void) | null = null;
	sent: unknown[] = [];
	postMessage(data: unknown) { this.sent.push(data); }
	send(data: unknown) { this.onmessage?.({ data }); }
}
interface FakeProcessor {
	port: FakePort;
	process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
}
function loadWorklet(): { name: string; Processor: new (options?: unknown) => FakeProcessor } {
	const found: { name: string; Processor: new (options?: unknown) => FakeProcessor }[] = [];
	class AudioWorkletProcessor { port = new FakePort(); }
	new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", saturationWorkletSource())(
		AudioWorkletProcessor,
		(name: string, Processor: new (options?: unknown) => FakeProcessor) => found.push({ name, Processor }),
		sampleRate,
	);
	if (found.length !== 1) throw new Error("not registered");
	return found[0];
}

describe("preview", () => {
	test("the worklet runs the export's chain, sample for sample, through a settings change", () => {
		const { name, Processor } = loadWorklet();
		expect(name).toBe(SATURATION_PROCESSOR);
		const first = on({ style: "tube", drive: 14, tone: 30, mix: 80, output: -4 });
		const processor = new Processor({ processorOptions: { settings: saturationWorkletSettings(first) } });
		const design = designClipAudio({ params: writeSaturation(first), sampleRate });
		const exported = createAudioEffectProcessor({ design: design!, sampleRate });
		const kernel = createSaturationKernel(first, sampleRate);
		const stereo = new Float64Array(2);
		const copy = new Float64Array(2);
		let error = 0;
		let power = 0;
		for (let block = 0; block < 60; block++) {
			if (block === 30) {
				processor.port.send({ settings: saturationWorkletSettings(on({ style: "hard", drive: 20, tone: -50, mix: 100, output: -10 })) });
				kernel.set(2, 20, -50, 100, -10);
			}
			const left = Float32Array.from({ length: 128 }, (_, i) => 0.6 * Math.sin((block * 128 + i) / 7));
			const right = Float32Array.from({ length: 128 }, (_, i) => 0.3 * Math.cos((block * 128 + i) / 11));
			const outputs = [[new Float32Array(128), new Float32Array(128)]];
			expect(processor.process([[left, right]], outputs)).toBe(true);
			for (let i = 0; i < 128; i++) {
				stereo[0] = left[i];
				stereo[1] = right[i];
				copy.set(stereo);
				kernel.run(stereo);
				// The export runs the same kernel in its chain: the same numbers.
				if (block < 30) {
					exported(copy);
					expect(copy[0]).toBe(stereo[0]);
					expect(copy[1]).toBe(stereo[1]);
				}
				error += (outputs[0][0][i] - stereo[0]) ** 2 + (outputs[0][1][i] - stereo[1]) ** 2;
				power += stereo[0] ** 2 + stereo[1] ** 2;
			}
		}
		// Float32 blocks against the export's doubles: far under -60 dB.
		expect(10 * Math.log10(error / power)).toBeLessThan(-100);
	});

	test("the worklet passes the sound through when off, meters on request, and ends when told", () => {
		const { Processor } = loadWorklet();
		const processor = new Processor();
		const block = () => [[Float32Array.from({ length: 128 }, () => 0.5), Float32Array.from({ length: 128 }, () => 0.5)]];
		const outputs = [[new Float32Array(128), new Float32Array(128)]];
		processor.process(block(), outputs);
		expect(outputs[0][0][5]).toBeCloseTo(0.5, 6);
		processor.port.send({ settings: saturationWorkletSettings(on({ drive: 12 })) });
		processor.port.send({ meter: true });
		for (let i = 0; i < 20; i++) processor.process(block(), outputs);
		const reading = processor.port.sent.at(-1) as { input: number; output: number };
		expect(reading.input).toBeCloseTo(db(0.5), 3);
		expect(reading.output).toBeGreaterThan(reading.input);
		processor.port.send({ stop: true });
		expect(processor.process(block(), outputs)).toBe(false);
	});
});
