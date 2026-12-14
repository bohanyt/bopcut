import { expect, test } from "bun:test";
import {
	COMP_PARAM_KEYS,
	COMP_PRESET_SETTINGS,
	COMP_PRESETS,
	COMPRESSOR_PROCESSOR,
	DEFAULT_COMPRESSOR,
	compressorCurveDb,
	compressorIsActive,
	compressorKernel,
	compressorMakeupDb,
	compressorWorkletSource,
	resolveCompressor,
	readCompressor,
	setKernel,
	writeCompressor,
	type CompressorSettings,
} from "./audio-compressor";
import { createAudioEffectProcessor, designClipAudio } from "./audio-effects";
import { designEqFilters, readEq } from "./audio-eq";
import { isLiveAudioParam } from "./live-audio";
import { getElementParam } from "@/params/registry";
import { changedAttributes } from "@/clipboard/paste-attributes";
import { audio, text } from "@/timeline/__tests__/compound-fixtures";

const sampleRate = 48_000;
const on = (change: Partial<CompressorSettings> = {}): CompressorSettings => ({ ...DEFAULT_COMPRESSOR, on: true, ...change });
const db = (gain: number) => 20 * Math.log10(gain);

test("a clip without settings has the compressor off at its usual settings; stored values are held to their ranges", () => {
	expect(readCompressor({})).toEqual(DEFAULT_COMPRESSOR);
	expect(compressorIsActive(readCompressor({}))).toBe(false);
	expect(readCompressor({ compOn: true, compThreshold: -90, compRatio: 0.5, compRelease: "250", compMakeup: 40 }))
		.toMatchObject({ on: true, threshold: -60, ratio: 1, release: 250, makeup: 24 });
	// On at 1:1 with no make-up gain, it changes nothing.
	expect(compressorIsActive(on({ ratio: 1 }))).toBe(false);
	expect(compressorIsActive(on({ ratio: 1, makeup: 3 }))).toBe(true);
});

test("a change is stored rounded to its step, with no float noise", () => {
	expect(writeCompressor({ on: true, threshold: -18.26, ratio: 3.04, release: 99.6, attack: 0.3 }))
		.toEqual({ compOn: true, compThreshold: -18.3, compRatio: 3, compRelease: 100, compAttack: 0.3 });
	expect(Object.keys(writeCompressor(on())).every((key) => COMP_PARAM_KEYS.has(key))).toBe(true);
});

test("every preset is in range and comes back as stored", () => {
	for (const preset of COMP_PRESETS) {
		const settings = { on: true, ...COMP_PRESET_SETTINGS[preset] };
		expect(readCompressor(writeCompressor(settings))).toEqual(settings);
	}
});

test("the curve: as it is below the threshold, `ratio` times less rise above it, a smooth knee between", () => {
	const settings = on({ threshold: -20, ratio: 4, knee: 10, makeup: 0 });
	expect(compressorCurveDb(settings, -40)).toBeCloseTo(-40);
	expect(compressorCurveDb(settings, 0)).toBeCloseTo(-20 + 20 / 4);
	// The knee meets both straight parts at its edges, with no step.
	expect(compressorCurveDb(settings, -25)).toBeCloseTo(-25);
	expect(compressorCurveDb(settings, -15)).toBeCloseTo(-20 + 5 / 4);
	// Inside the knee it bends below the 1:1 line but stays above the full ratio.
	const mid = compressorCurveDb(settings, -20);
	expect(mid).toBeLessThan(-20);
	expect(mid).toBeGreaterThan(-20 - 1e-9 - 10);
	// Make-up gain lifts the whole curve; off, the curve is the 1:1 line.
	expect(compressorCurveDb({ ...settings, makeup: 6 }, -40)).toBeCloseTo(-34);
	expect(compressorCurveDb({ ...settings, on: false }, -3)).toBe(-3);
});

test("on a steady loud sound the kernel settles on the curve's gain", () => {
	const settings = on({ threshold: -18, ratio: 4, attack: 1, release: 50, knee: 0, makeup: 2 });
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, settings);
	const level = 0.5;
	let gain = 1;
	for (let i = 0; i < sampleRate / 10; i++) gain = kernel.gain(level, -level);
	expect(db(level * gain)).toBeCloseTo(compressorCurveDb(settings, db(level)), 3);
	expect(kernel.reduction()).toBeCloseTo((1 / 4 - 1) * (db(level) + 18), 3);
});

test("attack and release are time constants: about 63% of the way there after one", () => {
	const settings = on({ threshold: -30, ratio: 10, attack: 10, release: 100, knee: 0, makeup: 0 });
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, settings);
	const target = (1 / 10 - 1) * (db(0.5) + 30);
	for (let i = 0; i < 0.01 * sampleRate; i++) kernel.gain(0.5, 0.5);
	expect(kernel.reduction() / target).toBeCloseTo(1 - Math.exp(-1), 2);
	for (let i = 0; i < 0.2 * sampleRate; i++) kernel.gain(0.5, 0.5);
	const held = kernel.reduction();
	for (let i = 0; i < 0.1 * sampleRate; i++) kernel.gain(0, 0);
	expect(kernel.reduction() / held).toBeCloseTo(Math.exp(-1), 2);
});

test("both channels get one gain, from the louder one", () => {
	const settings = on({ threshold: -20, ratio: 8, attack: 0, knee: 0 });
	const left = compressorKernel(sampleRate);
	const right = compressorKernel(sampleRate);
	setKernel(left, settings);
	setKernel(right, settings);
	expect(left.gain(0.9, 0.01)).toBe(right.gain(0.01, -0.9));
});

test("the export runs the equalizer, then the compressor, then the effect", () => {
	const params = { eqMid2Db: 9, eqMid2Hz: 300, compOn: true, compThreshold: -24, compRatio: 6, compAttack: 2, compRelease: 80, compMakeup: 4 };
	const design = designClipAudio({ params, sampleRate });
	expect(design?.compressor).toEqual(readCompressor(params));
	const run = createAudioEffectProcessor({ design: design!, sampleRate });
	// By hand: the same equalizer, then the same kernel.
	const eq = designEqFilters(readEq(params), sampleRate);
	const states = eq.map(() => [0, 0, 0, 0]);
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, readCompressor(params));
	const stereo = new Float64Array(2);
	for (let i = 0; i < 4800; i++) {
		const x = 0.6 * Math.sin((2 * Math.PI * 300 * i) / sampleRate);
		let y = x;
		eq.forEach(({ b, a }, index) => {
			const s = states[index];
			const out = b[0] * y + b[1] * s[0] + b[2] * s[1] - a[0] * s[2] - a[1] * s[3];
			s[1] = s[0]; s[0] = y; s[3] = s[2]; s[2] = out;
			y = out;
		});
		const expected = y * kernel.gain(y, y);
		stereo[0] = x;
		stereo[1] = x;
		run(stereo);
		expect(stereo[0]).toBeCloseTo(expected, 12);
		expect(stereo[1]).toBeCloseTo(expected, 12);
	}
});

test("a compressor that is off or does nothing adds no work to the export", () => {
	expect(designClipAudio({ params: { compThreshold: -30, compRatio: 8 }, sampleRate })).toBeNull();
	expect(designClipAudio({ params: { compOn: true, compRatio: 1 }, sampleRate })).toBeNull();
	expect(designClipAudio({ params: { compOn: true }, sampleRate })?.compressor).toMatchObject({ on: true, ratio: 4 });
});

test("compressor settings belong to clips with sound, so paste attributes carries them", () => {
	const clip = { ...audio("voice", 0, 2), params: { volume: 0, compOn: true, compRatio: 6 } };
	expect(getElementParam({ element: clip, key: "compRatio" })?.type).toBe("number");
	expect(getElementParam({ element: text("title", 0, 1), key: "compRatio" })).toBeNull();
	expect(changedAttributes(clip)).toEqual({ compOn: true, compRatio: 6 });
});

test("compressor settings follow a drag live in preview, like the equalizer's", () => {
	for (const key of COMP_PARAM_KEYS) expect(isLiveAudioParam(key)).toBe(true);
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
	new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", compressorWorkletSource())(
		AudioWorkletProcessor,
		(name: string, Processor: new (options?: unknown) => FakeProcessor) => found.push({ name, Processor }),
		sampleRate,
	);
	if (found.length !== 1) throw new Error("not registered");
	return found[0];
}

test("the preview worklet runs the export's kernel, sample for sample", () => {
	const { name, Processor } = loadWorklet();
	expect(name).toBe(COMPRESSOR_PROCESSOR);
	const settings = on({ threshold: -26, ratio: 5, attack: 3, release: 120, knee: 4, makeup: 6 });
	const processor = new Processor({ processorOptions: { settings } });
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, settings);
	for (let block = 0; block < 40; block++) {
		const left = Float32Array.from({ length: 128 }, (_, i) => 0.8 * Math.sin((block * 128 + i) / 9));
		const right = Float32Array.from({ length: 128 }, (_, i) => 0.3 * Math.cos((block * 128 + i) / 13));
		const outputs = [[new Float32Array(128), new Float32Array(128)]];
		expect(processor.process([[left, right]], outputs)).toBe(true);
		for (let i = 0; i < 128; i++) {
			const gain = kernel.gain(left[i], right[i]);
			expect(outputs[0][0][i]).toBeCloseTo(left[i] * gain, 6);
			expect(outputs[0][1][i]).toBeCloseTo(right[i] * gain, 6);
		}
	}
});

test("the worklet passes the sound through when off, meters on request, and ends when told", () => {
	const { Processor } = loadWorklet();
	const processor = new Processor();
	const block = () => [[Float32Array.from({ length: 128 }, () => 0.9), Float32Array.from({ length: 128 }, () => 0.9)]];
	const outputs = [[new Float32Array(128), new Float32Array(128)]];
	processor.process(block(), outputs);
	expect(outputs[0][0][5]).toBeCloseTo(0.9, 6);
	processor.port.send({ settings: on({ threshold: -20, ratio: 10, attack: 0, knee: 0 }) });
	processor.port.send({ meter: true });
	for (let i = 0; i < 20; i++) processor.process(block(), outputs);
	expect(outputs[0][0][5]).toBeLessThan(0.9 * 0.2);
	const reading = processor.port.sent.at(-1) as { reduction: number; level: number };
	expect(reading.level).toBeCloseTo(db(0.9), 3);
	expect(reading.reduction).toBeCloseTo((1 / 10 - 1) * (db(0.9) + 20), 3);
	const count = processor.port.sent.length;
	processor.port.send({ meter: false });
	for (let i = 0; i < 20; i++) processor.process(block(), outputs);
	expect(processor.port.sent.length).toBe(count);
	processor.port.send({ stop: true });
	expect(processor.process(block(), outputs)).toBe(false);
});

test("a broken sample does not leave the compressor stuck at no sound", () => {
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, on({ threshold: -20, ratio: 4, attack: 1, release: 20, knee: 0 }));
	kernel.gain(Number.POSITIVE_INFINITY, 0);
	let gain = 0;
	for (let i = 0; i < sampleRate; i++) gain = kernel.gain(0.01, 0.01);
	expect(gain).toBeCloseTo(1, 6);
});

test("set to do nothing while playing, the worklet lets the sound through at once, as the export does", () => {
	const { Processor } = loadWorklet();
	const processor = new Processor({ processorOptions: { settings: on({ threshold: -30, ratio: 8, attack: 0, release: 500, knee: 0 }) } });
	const block = () => [[Float32Array.from({ length: 128 }, () => 0.5), Float32Array.from({ length: 128 }, () => 0.5)]];
	const outputs = [[new Float32Array(128), new Float32Array(128)]];
	processor.process(block(), outputs);
	expect(outputs[0][0][127]).toBeLessThan(0.1);
	processor.port.send({ settings: on({ threshold: -30, ratio: 1, makeup: 0 }) });
	processor.process(block(), outputs);
	expect(outputs[0][0][0]).toBe(0.5);
});

test("the issue's check: a 0 dBFS tone, threshold -20 dB, 4:1, settles at -15 dBFS before make-up", () => {
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, on({ threshold: -20, ratio: 4, attack: 5, release: 50, makeup: 0 }));
	for (let i = 0; i < sampleRate / 2; i++) kernel.gain(1, 1);
	expect(db(kernel.gain(1, 1))).toBeCloseTo(-15, 2);
});

test("the highest ratio is ∞: nothing over the threshold gets through", () => {
	const settings = on({ threshold: -20, ratio: 100, knee: 0, makeup: 0 });
	expect(compressorCurveDb(settings, -5)).toBeCloseTo(-20);
	expect(compressorCurveDb(settings, 0)).toBeCloseTo(-20);
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, { ...settings, attack: 0 });
	let gain = 1;
	for (let i = 0; i < 100; i++) gain = kernel.gain(0.9, 0.9);
	expect(db(0.9 * gain)).toBeCloseTo(-20, 6);
});

test("auto make-up brings a 0 dBFS sound back to 0 dBFS and replaces the make-up setting", () => {
	const settings = on({ threshold: -20, ratio: 4, knee: 6, makeup: 3, autoMakeup: true });
	expect(compressorMakeupDb(settings)).toBeCloseTo(15);
	expect(compressorCurveDb(settings, 0)).toBeCloseTo(0);
	expect(resolveCompressor(settings)).toEqual({ ...settings, makeup: compressorMakeupDb(settings), autoMakeup: false });
	expect(resolveCompressor(on({ makeup: 2 }))).toEqual(on({ makeup: 2 }));
	// Held to the make-up range: a deep setting does not get +60 dB.
	expect(compressorMakeupDb(on({ threshold: -60, ratio: 100, autoMakeup: true }))).toBe(24);
	// At 1:1 there is nothing to make up: it does nothing.
	expect(compressorIsActive(on({ ratio: 1, makeup: 4, autoMakeup: true }))).toBe(false);
	expect(writeCompressor({ autoMakeup: true })).toEqual({ compAutoMakeup: true });
	expect(readCompressor({ compAutoMakeup: true }).autoMakeup).toBe(true);
	// The export runs it with the gain it chose.
	const design = designClipAudio({ params: { compOn: true, compThreshold: -20, compRatio: 4, compKnee: 0, compAttack: 0, compAutoMakeup: true }, sampleRate });
	const run = createAudioEffectProcessor({ design: design!, sampleRate });
	const stereo = new Float64Array(2);
	for (let i = 0; i < 200; i++) {
		stereo[0] = 1;
		stereo[1] = 1;
		run(stereo);
	}
	expect(stereo[0]).toBeCloseTo(1, 6);
});

test("a setting changed while the sound plays glides there, without a jump in gain", () => {
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, on({ threshold: -40, ratio: 8, attack: 0, release: 0, knee: 0, makeup: 0 }));
	const level = 0.5;
	let last = db(kernel.gain(level, level));
	for (let i = 0; i < 100; i++) last = db(kernel.gain(level, level));
	// Threshold up 40 dB and make-up up 12 dB at once: with no attack or release, only the glide smooths it.
	setKernel(kernel, on({ threshold: 0, ratio: 8, attack: 0, release: 0, knee: 0, makeup: 12 }));
	let biggest = 0;
	for (let i = 0; i < sampleRate / 5; i++) {
		const now = db(kernel.gain(level, level));
		biggest = Math.max(biggest, Math.abs(now - last));
		last = now;
	}
	// About 10 ms to get there: the first step is 1/480 of the 47 dB change.
	expect(biggest).toBeLessThan(0.15);
	expect(last).toBeCloseTo(12, 3);
});

test("the worklet glides a change the same way, sample for sample", () => {
	const { Processor } = loadWorklet();
	const first = on({ threshold: -30, ratio: 4, attack: 2, release: 60, knee: 2, makeup: 0 });
	const next = on({ threshold: -12, ratio: 100, attack: 2, release: 60, knee: 8, makeup: 6 });
	const processor = new Processor({ processorOptions: { settings: first } });
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, first);
	for (let block = 0; block < 60; block++) {
		if (block === 20) {
			processor.port.send({ settings: next });
			setKernel(kernel, next);
		}
		const left = Float32Array.from({ length: 128 }, (_, i) => 0.7 * Math.sin((block * 128 + i) / 7));
		const outputs = [[new Float32Array(128), new Float32Array(128)]];
		processor.process([[left, left]], outputs);
		for (let i = 0; i < 128; i++) expect(outputs[0][0][i]).toBeCloseTo(left[i] * kernel.gain(left[i], left[i]), 6);
	}
});
