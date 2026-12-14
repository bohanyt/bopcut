import { expect, test } from "bun:test";
import { createAudioEffectProcessor, designAudioEffect, designClipAudio } from "./audio-effects";
import {
	EQ_PRESET_BANDS,
	EQ_PRESETS,
	EQ_STAGE_COUNT,
	biquadGainDb,
	designEqFilters,
	eqBiquad,
	eqCurveDb,
	eqIsActive,
	eqNodeSettings,
	eqStages,
	readEq,
	writeEq,
	writeEqBand,
} from "./audio-eq";
import { getElementParam } from "@/params/registry";
import { changedAttributes } from "@/clipboard/paste-attributes";
import { audio, text } from "@/timeline/__tests__/compound-fixtures";

const sampleRate = 48_000;

const at = (params: Record<string, unknown>, frequency: number) => eqCurveDb(readEq(params), [frequency], sampleRate)[0];

/** The clip's sound (equalizer and effect) on a sine: output RMS over input RMS in dB, after it settles. */
function measuredDb(params: Record<string, unknown>, frequency: number): number {
	const design = designClipAudio({ params, sampleRate });
	if (!design) return 0;
	const process = createAudioEffectProcessor({ design, sampleRate });
	const stereo = new Float64Array(2);
	const length = sampleRate / 2;
	let input = 0;
	let output = 0;
	for (let i = 0; i < length; i++) {
		const x = 0.1 * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
		stereo[0] = x;
		stereo[1] = x;
		process(stereo);
		if (i < length / 2) continue;
		input += x * x;
		output += stereo[0] * stereo[0];
	}
	return 10 * Math.log10(output / input);
}

test("a clip without equalizer settings, or with it bypassed, has no filters", () => {
	expect(eqIsActive(readEq({}))).toBe(false);
	expect(designClipAudio({ params: {}, sampleRate })).toBeNull();
	expect(designClipAudio({ params: { eqMid2Db: 6, eqBypass: true }, sampleRate })).toBeNull();
	expect(designClipAudio({ params: { eqMid2Db: 0, eqLowCut: false }, sampleRate })).toBeNull();
	expect(designEqFilters(readEq({ eqMid2Db: 6 }), sampleRate)).toHaveLength(1);
});

test("stored values are held to their ranges, and a slope snaps to 12, 24 or 48 dB per octave", () => {
	const eq = readEq({ eqMid1Db: 99, eqMid1Hz: 5, eqMid1Q: 0, eqHighCutHz: "40000", eqLowCutSlope: 30, eqHighCutSlope: "48", eqLowDb: "loud" });
	expect(eq.bands.mid1).toMatchObject({ on: true, db: 24, hz: 20, q: 0.1 });
	expect(eq.bands.highCut.hz).toBe(20_000);
	expect(eq.bands.lowCut.slope).toBe(24);
	expect(eq.bands.highCut.slope).toBe(48);
	expect(eq.bands.low).toMatchObject({ on: false, db: 0 });
});

test("a bell lifts its own frequency by its gain and leaves the far ones alone", () => {
	expect(at({ eqMid2Hz: 1000, eqMid2Db: 6 }, 1000)).toBeCloseTo(6, 6);
	expect(at({ eqMid2Hz: 1000, eqMid2Db: -9 }, 1000)).toBeCloseTo(-9, 6);
	expect(Math.abs(at({ eqMid2Hz: 1000, eqMid2Db: 6 }, 60))).toBeLessThan(0.2);
	// A narrower bell (higher Q) reaches less far.
	expect(at({ eqMid2Hz: 1000, eqMid2Db: 6, eqMid2Q: 4 }, 1500)).toBeLessThan(at({ eqMid2Hz: 1000, eqMid2Db: 6, eqMid2Q: 0.5 }, 1500));
});

test("a shelf lifts everything past its frequency, half of it at the frequency", () => {
	expect(at({ eqLowHz: 200, eqLowDb: 8 }, 25)).toBeCloseTo(8, 1);
	expect(at({ eqLowHz: 200, eqLowDb: 8 }, 200)).toBeCloseTo(4, 6);
	expect(Math.abs(at({ eqLowHz: 200, eqLowDb: 8 }, 5000))).toBeLessThan(0.1);
	expect(at({ eqHighHz: 4000, eqHighDb: -12 }, 18_000)).toBeLessThan(-10);
	expect(Math.abs(at({ eqHighHz: 4000, eqHighDb: -12 }, 100))).toBeLessThan(0.1);
});

test("a cut is 3 dB down at its frequency and falls 12, 24 or 48 dB per octave past it", () => {
	for (const slope of [12, 24, 48]) {
		const low = { eqLowCut: true, eqLowCutHz: 200, eqLowCutSlope: slope };
		expect(at(low, 200)).toBeCloseTo(-3.01, 1);
		expect(at(low, 50)).toBeCloseTo(-slope * 2, 0);
		expect(Math.abs(at(low, 5000))).toBeLessThan(0.05);
		const high = { eqHighCut: true, eqHighCutHz: 2000, eqHighCutSlope: String(slope) };
		expect(at(high, 2000)).toBeCloseTo(-3.01, 1);
		expect(at(high, 8000)).toBeLessThan(-slope * 2 + 1);
		expect(Math.abs(at(high, 100))).toBeLessThan(0.05);
	}
	// A cut that is off does nothing.
	expect(at({ eqLowCutHz: 200, eqLowCutSlope: 48 }, 50)).toBe(0);
});

test("the export changes the sound by what the curve shows", () => {
	const params = { eqLowCut: true, eqLowCutHz: 120, eqLowCutSlope: 24, eqMid2Hz: 1000, eqMid2Db: 6, eqHighHz: 6000, eqHighDb: -6 };
	for (const frequency of [60, 300, 1000, 3000, 12_000]) {
		expect(measuredDb(params, frequency)).toBeCloseTo(at(params, frequency), 1);
	}
});

test("the equalizer goes before the effect, which keeps its own filters and soft clipping", () => {
	const radio = designAudioEffect({ type: "radio", amount: 0.5, sampleRate });
	const design = designClipAudio({ params: { eqMid2Db: 4, audioEffect: "radio", audioEffectAmount: 50 }, sampleRate });
	expect(design?.filters).toHaveLength(1 + radio.filters.length);
	expect(design?.filters.slice(1)).toEqual(radio.filters);
	expect(design?.drive).toBe(radio.drive);
	expect(designClipAudio({ params: { audioEffect: "echo" }, sampleRate })?.echo).toBeDefined();
});

test("filters follow the browser's edges: past half the sample rate a low pass passes and a high pass is silent", () => {
	expect(eqBiquad({ type: "lowpass", frequency: 30_000, Q: 0, gain: 0 }, sampleRate)).toEqual({ b: [1, 0, 0], a: [0, 0] });
	expect(eqBiquad({ type: "highpass", frequency: 30_000, Q: 0, gain: 0 }, sampleRate).b).toEqual([0, 0, 0]);
	expect(eqBiquad({ type: "peaking", frequency: 30_000, Q: 1, gain: 9 }, sampleRate)).toEqual({ b: [1, 0, 0], a: [0, 0] });
	const whole = eqBiquad({ type: "lowshelf", frequency: 30_000, Q: 1, gain: 6 }, sampleRate);
	expect(biquadGainDb(whole, 1000, sampleRate)).toBeCloseTo(6, 6);
});

test("preview keeps a filter per stage; one that is off passes the sound exactly", () => {
	const flat = eqNodeSettings(readEq({ eqMid1Hz: 500, eqLowCutSlope: 48 }));
	expect(flat).toHaveLength(EQ_STAGE_COUNT);
	expect(eqStages(readEq({}))).toHaveLength(EQ_STAGE_COUNT);
	for (const node of flat) {
		for (const frequency of [30, 500, 5000, 19_000]) {
			expect(Math.abs(biquadGainDb(eqBiquad(node, sampleRate), frequency, sampleRate))).toBeLessThan(1e-9);
		}
	}
	// An off band sits at its own frequency, so turning it up only moves its gain.
	expect(flat[5]).toMatchObject({ type: "peaking", frequency: 500, gain: 0 });
	const on = eqNodeSettings(readEq({ eqLowCut: true, eqLowCutSlope: 24 }));
	expect(on.slice(0, 4).map((node) => node.type)).toEqual(["highpass", "highpass", "peaking", "peaking"]);
});

test("a preset or flat writes every band, so nothing of the old settings stays", () => {
	const flat = writeEq({ bands: EQ_PRESET_BANDS.flat });
	expect(flat).toMatchObject({ eqBypass: false, eqLowCut: false, eqMid1Db: 0, eqHighCutSlope: "12", eqMid3Q: 1 });
	expect(eqIsActive(readEq({ eqMid1Db: 5, eqHighCut: true, ...flat }))).toBe(false);
	for (const preset of EQ_PRESETS) {
		const settings = readEq(writeEq({ bands: EQ_PRESET_BANDS[preset] }));
		expect(eqIsActive(settings)).toBe(preset !== "flat");
		for (const [band, state] of Object.entries(EQ_PRESET_BANDS[preset])) {
			expect(settings.bands[band as keyof typeof settings.bands]).toMatchObject(state);
		}
	}
	expect(writeEqBand("mid2", { hz: 1234.6, db: 3.14159, q: 1.23456 })).toEqual({ eqMid2Hz: 1235, eqMid2Db: 3.1, eqMid2Q: 1.23 });
	expect(writeEqBand("low", { on: true, q: 3, slope: 24 })).toEqual({});
});

test("equalizer settings belong to clips with sound, so paste attributes carries them", () => {
	const clip = { ...audio("voice", 0, 2), params: { volume: 0, eqMid2Db: 3, eqMid2Hz: 1000, eqLowCut: true } };
	expect(getElementParam({ element: clip, key: "eqMid2Db" })?.type).toBe("number");
	expect(getElementParam({ element: text("title", 0, 1), key: "eqMid2Db" })).toBeNull();
	expect(changedAttributes(clip)).toEqual({ eqMid2Db: 3, eqLowCut: true });
});
