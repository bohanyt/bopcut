import { expect, test } from "bun:test";
import {
	DYNAMICS_FX,
	DYNAMICS_PARAM_KEYS,
	DYNAMICS_SPECS,
	createDynamicsKernel,
	defaultDynamics,
	deesserKernel,
	dynamicsIsActive,
	dynamicsKernelValues,
	dynamicsWorkletSettings,
	dynamicsWorkletSource,
	gateKernel,
	limiterKernel,
	matchingDynamicsPreset,
	readDynamics,
	writeDynamics,
	type DynamicsFx,
	type DynamicsKernel,
	type DynamicsSettings,
} from "./audio-dynamics";
import { createAudioEffectProcessor, designClipAudio } from "./audio-effects";
import { isLiveAudioParam } from "./live-audio";
import { getElementParam } from "@/params/registry";
import { changedAttributes } from "@/clipboard/paste-attributes";
import { audio, text } from "@/timeline/__tests__/compound-fixtures";

const sampleRate = 48_000;
const db = (gain: number) => 20 * Math.log10(gain);
const on = (fx: DynamicsFx, values: Record<string, number> = {}): DynamicsSettings => ({ on: true, values: { ...defaultDynamics(fx).values, ...values } });
const kernelOf = (fx: DynamicsFx, values: Record<string, number> = {}) => createDynamicsKernel(fx, on(fx, values), sampleRate);
const sine = (frequency: number, amplitude: number) => (i: number) => amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);

/** Runs `count` frames of `signal` (the same on both channels) and returns the left channel out. */
function run(kernel: DynamicsKernel, signal: (i: number) => number, count: number, from = 0): Float64Array {
	const out = new Float64Array(count);
	const frame = new Float64Array(2);
	for (let i = 0; i < count; i++) {
		frame[0] = signal(from + i);
		frame[1] = frame[0];
		kernel.run(frame);
		out[i] = frame[0];
	}
	return out;
}
const peakOf = (samples: Float64Array) => samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
const rmsOf = (samples: Float64Array) => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);

test("a clip without settings has each one off at its usual settings; stored values are held to their ranges", () => {
	for (const fx of DYNAMICS_FX) {
		expect(readDynamics(fx, {})).toEqual(defaultDynamics(fx));
		expect(dynamicsIsActive(fx, readDynamics(fx, {}))).toBe(false);
	}
	expect(readDynamics("gate", { gateOn: true, gateThreshold: -200, gateHold: "80", gateReduction: 6 })).toEqual({
		on: true,
		values: { threshold: -80, reduction: 0, attack: 1, hold: 80, release: 150 },
	});
	expect(readDynamics("deess", { deessFrequency: 20_000 }).values.frequency).toBe(10_000);
	expect(readDynamics("limit", { limitCeiling: 3 }).values.ceiling).toBe(0);
});

test("a change is stored rounded to its step, with no float noise", () => {
	expect(writeDynamics("gate", { on: true, values: { threshold: -40.04, attack: 0.30000000000000004, hold: 61.6 } })).toEqual({
		gateOn: true, gateThreshold: -40, gateAttack: 0.3, gateHold: 62,
	});
	expect(writeDynamics("deess", { values: { frequency: 6234 } })).toEqual({ deessFrequency: 6230 });
	expect(writeDynamics("limit", { on: false })).toEqual({ limitOn: false });
});

test("every preset is in range, comes back as stored, and is recognised", () => {
	for (const fx of DYNAMICS_FX) {
		for (const [name, values] of Object.entries(DYNAMICS_SPECS[fx].presets)) {
			const stored = readDynamics(fx, writeDynamics(fx, { on: true, values }));
			expect(stored.values).toEqual(values);
			expect(matchingDynamicsPreset(fx, stored)).toBe(name);
		}
	}
	expect(matchingDynamicsPreset("limit", on("limit", { ceiling: -2 }))).toBeNull();
});

test("on, each changes the sound unless set to do nothing: a gate that turns down by 0 dB, a de-esser with no reduction", () => {
	expect(dynamicsIsActive("gate", on("gate", { reduction: 0 }))).toBe(false);
	expect(dynamicsIsActive("gate", on("gate"))).toBe(true);
	expect(dynamicsIsActive("deess", on("deess", { amount: 0 }))).toBe(false);
	expect(dynamicsIsActive("deess", on("deess"))).toBe(true);
	expect(dynamicsIsActive("limit", on("limit", { ceiling: 0 }))).toBe(true);
	expect(dynamicsIsActive("limit", { ...on("limit"), on: false })).toBe(false);
	expect(dynamicsWorkletSettings("gate", on("gate", { reduction: 0 }))).toEqual({ active: false, values: [-45, 0, 1, 60, 150] });
});

test("the gate turns the room down by its reduction, starting closed, and leaves a word untouched", () => {
	const kernel = kernelOf("gate", { threshold: -45, reduction: -24, attack: 1, hold: 60, release: 150 });
	// Room noise at -54 dB: down 24 dB from the first sample.
	const room = run(kernel, sine(200, 0.002), sampleRate / 10);
	expect(db(kernel.gain())).toBeCloseTo(-24, 6);
	expect(Math.abs(room[100])).toBeCloseTo(Math.abs(sine(200, 0.002)(100)) * 10 ** (-24 / 20), 9);
	// A word at -12 dB: open within a few attack times, then exactly as it was.
	const word = run(kernel, sine(200, 0.25), sampleRate / 10, sampleRate / 10);
	expect(kernel.gain()).toBe(1);
	expect(word[word.length - 1]).toBe(sine(200, 0.25)(sampleRate / 10 + word.length - 1));
	const opened = word.findIndex((_, i) => i > 0 && Math.abs(word[i] - sine(200, 0.25)(sampleRate / 10 + i)) === 0);
	expect(opened / sampleRate).toBeLessThan(0.02);
});

test("after a word the gate holds open, then closes over its release", () => {
	const kernel = kernelOf("gate", { threshold: -40, reduction: -30, attack: 0, hold: 100, release: 50 });
	run(kernel, sine(300, 0.3), sampleRate / 5);
	expect(kernel.gain()).toBe(1);
	// Silence: still open through the hold (plus the ear's few ms of letting go)...
	run(kernel, () => 0, (sampleRate * 90) / 1000);
	expect(kernel.gain()).toBe(1);
	// ...then about 63% of the way down one release later, and all the way after many.
	run(kernel, () => 0, (sampleRate * 40) / 1000);
	run(kernel, () => 0, (sampleRate * 50) / 1000);
	const floor = 10 ** (-30 / 20);
	expect(kernel.gain()).toBeLessThan(1 - 0.5 * (1 - floor));
	run(kernel, () => 0, sampleRate);
	expect(db(kernel.gain())).toBeCloseTo(-30, 3);
});

test("the de-esser leaves sound under its threshold untouched", () => {
	const kernel = kernelOf("deess", { frequency: 6000, threshold: -20, amount: 12 });
	const signal = (i: number) => sine(220, 0.4)(i) + sine(7000, 0.02)(i);
	const out = run(kernel, signal, sampleRate / 10);
	for (let i = 0; i < out.length; i += 97) expect(out[i]).toBe(signal(i));
	expect(kernel.gain()).toBe(1);
});

test("the de-esser turns a sharp S down by at most its amount, and a voice's low notes not at all", () => {
	const s = kernelOf("deess", { frequency: 6000, threshold: -30, amount: 6 });
	const hiss = run(s, sine(9000, 0.3), sampleRate / 5);
	// Settled on the steady tone: down by the most it may (6 dB), give or take the split's slope.
	const settled = rmsOf(hiss.subarray(hiss.length / 2)) / rmsOf(Float64Array.from({ length: hiss.length / 2 }, (_, i) => sine(9000, 0.3)(i)));
	expect(db(settled)).toBeLessThan(-5);
	expect(db(settled)).toBeGreaterThan(-8.5);
	expect(db(s.gain())).toBeCloseTo(-6, 1);

	const voice = kernelOf("deess", { frequency: 6000, threshold: -30, amount: 6 });
	const low = run(voice, sine(500, 0.3), sampleRate / 5);
	expect(voice.gain()).toBe(1);
	expect(low[low.length - 1]).toBe(sine(500, 0.3)(low.length - 1));
});

test("the de-esser never makes the sound louder, whatever it hears", () => {
	const kernel = kernelOf("deess", { frequency: 5000, threshold: -40, amount: 24 });
	let seed = 7;
	const noise = () => {
		seed = (seed * 16807) % 2147483647;
		return (seed / 2147483647 - 0.5) * 0.8;
	};
	const input = Float64Array.from({ length: sampleRate / 2 }, noise);
	const out = run(kernel, (i) => input[i], input.length);
	expect(rmsOf(out)).toBeLessThan(rmsOf(input));
	expect(db(kernel.gain())).toBeLessThan(-1);
});

test("the limiter lets nothing over its ceiling, from the first sample over it", () => {
	const kernel = kernelOf("limit", { ceiling: -6, release: 50 });
	const ceiling = 10 ** (-6 / 20);
	const out = run(kernel, (i) => sine(110, 0.9)(i) + sine(3100, 0.1)(i), sampleRate / 2);
	expect(peakOf(out)).toBeLessThanOrEqual(ceiling + 1e-12);
	expect(peakOf(out)).toBeGreaterThan(ceiling - 1e-9);
});

test("the limiter leaves sound under its ceiling untouched and lets go over its release", () => {
	const kernel = kernelOf("limit", { ceiling: -1, release: 100 });
	const quiet = run(kernel, sine(440, 0.5), 1000);
	expect(quiet[123]).toBe(sine(440, 0.5)(123));
	// One loud sample, then quiet: about 63% of the way back after one release time.
	run(kernel, () => 1.78, 1);
	const after = kernel.gain();
	expect(after).toBeCloseTo(10 ** (-1 / 20) / 1.78, 9);
	run(kernel, () => 0.01, (sampleRate * 100) / 1000);
	expect(kernel.gain()).toBeCloseTo(1 - (1 - after) * Math.exp(-1), 3);
	run(kernel, () => 0.01, 2 * sampleRate);
	expect(kernel.gain()).toBe(1);
});

test("the limiter holds even an absurd sample under its ceiling, and silences a broken one without ducking", () => {
	const kernel = kernelOf("limit", { ceiling: -1, release: 50 });
	const ceiling = 10 ** (-1 / 20);
	const frame = new Float64Array([2e6, -1e7]);
	kernel.run(frame);
	expect(Math.max(Math.abs(frame[0]), Math.abs(frame[1]))).toBeLessThanOrEqual(ceiling * (1 + 1e-12));
	run(kernel, () => 0.01, 2 * sampleRate);
	// Just over the ceiling is still turned down.
	const close = new Float64Array([ceiling * (1 + 1e-6), 0]);
	kernel.run(close);
	expect(close[0]).toBeLessThanOrEqual(ceiling * (1 + 1e-12));
	run(kernel, () => 0.01, 2 * sampleRate);
	const broken = new Float64Array([Number.NaN, Number.POSITIVE_INFINITY]);
	kernel.run(broken);
	expect([...broken]).toEqual([0, 0]);
	expect(kernel.gain()).toBe(1);
});

test("a broken sample does not leave any of them stuck", () => {
	for (const fx of DYNAMICS_FX) {
		const kernel = kernelOf(fx, fx === "deess" ? { threshold: -60, amount: 24 } : {});
		run(kernel, () => Number.NaN, 1);
		run(kernel, () => Number.POSITIVE_INFINITY, 1);
		const out = run(kernel, sine(440, 0.3), sampleRate);
		expect(Number.isFinite(out[out.length - 1])).toBe(true);
		expect(Math.abs(out[out.length - 1])).toBeLessThan(0.31);
	}
	const gate = kernelOf("gate");
	run(gate, () => Number.NaN, 1);
	run(gate, () => 0, 2 * sampleRate);
	expect(db(gate.gain())).toBeCloseTo(-24, 3);
});

test("the export runs them in the clip's chain order", () => {
	const params = {
		compOn: true, compThreshold: -40, compRatio: 1, compMakeup: 12,
		limitOn: true, limitCeiling: -6,
	};
	const loudest = (chain: string) => {
		const design = designClipAudio({ params: { ...params, audioChain: chain }, sampleRate });
		if (!design) throw new Error("no design");
		const process = createAudioEffectProcessor({ design, sampleRate });
		let most = 0;
		const stereo = new Float64Array(2);
		for (let i = 0; i < sampleRate / 10; i++) {
			stereo[0] = sine(440, 0.4)(i);
			stereo[1] = stereo[0];
			process(stereo);
			most = Math.max(most, Math.abs(stereo[0]));
		}
		return most;
	};
	// The limiter last holds the make-up gain under its ceiling; first, it lets the quiet tone by and the gain lifts it past.
	expect(loudest("comp,limit")).toBeLessThanOrEqual(10 ** (-6 / 20) + 1e-12);
	expect(db(loudest("limit,comp"))).toBeCloseTo(db(0.4) + 12, 1);
});

test("one that is off or does nothing adds no work to the export", () => {
	expect(designClipAudio({ params: { gateOn: true, gateReduction: 0, deessOn: false, limitOn: false }, sampleRate })).toBeNull();
	const design = designClipAudio({ params: { gateOn: true, limitOn: false }, sampleRate });
	expect(Object.keys(design?.dynamics ?? {})).toEqual(["gate"]);
});

test("their settings belong to clips with sound, follow a drag live in preview, and paste attributes carries them", () => {
	const clip = { ...audio("voice", 0, 2), params: { volume: 0, gateOn: true, deessAmount: 8, limitCeiling: -2 } };
	expect(getElementParam({ element: clip, key: "deessAmount" })?.type).toBe("number");
	expect(getElementParam({ element: text("title", 0, 1), key: "gateOn" })).toBeNull();
	expect(changedAttributes(clip)).toEqual({ gateOn: true, deessAmount: 8, limitCeiling: -2 });
	for (const key of DYNAMICS_PARAM_KEYS) expect(isLiveAudioParam(key)).toBe(true);
	expect(dynamicsKernelValues("deess", on("deess"))).toEqual([6000, -30, 6]);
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
function loadWorklets(): Map<string, new (options?: unknown) => FakeProcessor> {
	const found = new Map<string, new (options?: unknown) => FakeProcessor>();
	class AudioWorkletProcessor { port = new FakePort(); }
	new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", dynamicsWorkletSource())(
		AudioWorkletProcessor,
		(name: string, Processor: new (options?: unknown) => FakeProcessor) => found.set(name, Processor),
		sampleRate,
	);
	return found;
}

test("the preview worklets run the export's kernels, sample for sample", () => {
	const processors = loadWorklets();
	expect([...processors.keys()]).toEqual(DYNAMICS_FX.map((fx) => DYNAMICS_SPECS[fx].processor));
	const choices: Record<DynamicsFx, DynamicsSettings> = {
		gate: on("gate", { threshold: -20, reduction: -30, attack: 2, hold: 10, release: 40 }),
		deess: on("deess", { frequency: 5000, threshold: -40, amount: 10 }),
		limit: on("limit", { ceiling: -9, release: 30 }),
	};
	for (const fx of DYNAMICS_FX) {
		const Processor = processors.get(DYNAMICS_SPECS[fx].processor)!;
		const processor = new Processor({ processorOptions: { settings: dynamicsWorkletSettings(fx, choices[fx]) } });
		const kernel = createDynamicsKernel(fx, choices[fx], sampleRate);
		const frame = new Float64Array(2);
		for (let block = 0; block < 40; block++) {
			// Loud and quiet stretches, low and high notes, so each one works.
			const level = block % 10 < 5 ? 0.8 : 0.01;
			const left = Float32Array.from({ length: 128 }, (_, i) => level * Math.sin((block * 128 + i) / 1.3));
			const right = Float32Array.from({ length: 128 }, (_, i) => level * 0.5 * Math.cos((block * 128 + i) / 7));
			const outputs = [[new Float32Array(128), new Float32Array(128)]];
			expect(processor.process([[left, right]], outputs)).toBe(true);
			for (let i = 0; i < 128; i++) {
				frame[0] = left[i];
				frame[1] = right[i];
				kernel.run(frame);
				expect(outputs[0][0][i]).toBeCloseTo(frame[0], 6);
				expect(outputs[0][1][i]).toBeCloseTo(frame[1], 6);
			}
		}
	}
});

test("a worklet passes the sound through when off, meters on request, and ends when told", () => {
	const Processor = loadWorklets().get(DYNAMICS_SPECS.limit.processor)!;
	const processor = new Processor();
	const block = () => [[Float32Array.from({ length: 128 }, () => 0.9), Float32Array.from({ length: 128 }, () => 0.9)]];
	const outputs = [[new Float32Array(128), new Float32Array(128)]];
	processor.process(block(), outputs);
	expect(outputs[0][0][5]).toBeCloseTo(0.9, 6);
	processor.port.send({ settings: dynamicsWorkletSettings("limit", on("limit", { ceiling: -6 })) });
	processor.port.send({ meter: true });
	for (let i = 0; i < 20; i++) processor.process(block(), outputs);
	expect(outputs[0][0][5]).toBeCloseTo(10 ** (-6 / 20), 5);
	const reading = processor.port.sent.at(-1) as { reduction: number; level: number };
	expect(reading.level).toBeCloseTo(db(0.9), 3);
	expect(reading.reduction).toBeCloseTo(-6 - db(0.9), 3);
	const count = processor.port.sent.length;
	processor.port.send({ meter: false });
	for (let i = 0; i < 20; i++) processor.process(block(), outputs);
	expect(processor.port.sent.length).toBe(count);
	// Set to do nothing while playing, it lets the sound through at once, as the export does.
	processor.port.send({ settings: dynamicsWorkletSettings("limit", { ...on("limit"), on: false }) });
	processor.process(block(), outputs);
	expect(outputs[0][0][0]).toBeCloseTo(0.9, 6);
	processor.port.send({ stop: true });
	expect(processor.process(block(), outputs)).toBe(false);
});

test("the kernels' source is self-contained, so preview can build its worklets from it", () => {
	for (const kernel of [gateKernel, deesserKernel, limiterKernel]) {
		const rebuilt = new Function(`return (${kernel.toString()});`)() as typeof kernel;
		const copy = rebuilt(sampleRate);
		copy.set([-20, -10, 1]);
		expect(() => copy.run(new Float64Array([0.5, -0.5]))).not.toThrow();
	}
});
