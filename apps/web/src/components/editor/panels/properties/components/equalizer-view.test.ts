import { expect, test } from "bun:test";
import { EQ_PRESET_BANDS, readEq, writeEq } from "@/media/audio-eq";
import {
	bandOnly,
	dbToY,
	dragBand,
	formatDb,
	formatHz,
	hzToX,
	matchingPreset,
	nudgeBand,
	resetBand,
	spectrumPath,
	stepSlope,
	wheelNotches,
	wheelQ,
	xToHz,
} from "./equalizer-view";

test("the graph runs 20 Hz to 20 kHz on a log scale and +24 to -24 dB", () => {
	expect(hzToX(20)).toBe(0);
	expect(hzToX(20_000)).toBe(1);
	expect(hzToX(632.456)).toBeCloseTo(0.5, 4);
	expect(xToHz(hzToX(1234))).toBeCloseTo(1234, 6);
	expect(dbToY(24)).toBe(0);
	expect(dbToY(0)).toBe(0.5);
	expect(dbToY(-30)).toBe(1);
});

test("values read the way sound editors write them", () => {
	expect(formatHz(80.4)).toBe("80 Hz");
	expect(formatHz(1250)).toBe("1.25 kHz");
	expect(formatHz(12_340)).toBe("12.3 kHz");
	expect(formatDb(3.14)).toBe("+3.1 dB");
	expect(formatDb(-6)).toBe("−6.0 dB");
	expect(formatDb(0.01)).toBe("0.0 dB");
});

test("dragging a dot moves its frequency sideways and its gain up and down; Shift moves it a fifth as far", () => {
	const start = readEq({ eqMid2Hz: 1000, eqMid2Db: 0 }).bands.mid2;
	const moved = dragBand({ band: "mid2", start, dx: 100, dy: -50, width: 300, height: 200, fine: false });
	expect(moved.hz).toBeCloseTo(1000 * 10, 6);
	expect(moved.db).toBe(12);
	const fine = dragBand({ band: "mid2", start, dx: 100, dy: -50, width: 300, height: 200, fine: true });
	expect(fine.hz).toBeCloseTo(1000 * 10 ** 0.2, 6);
	expect(fine.db).toBe(2.4);
	expect(dragBand({ band: "mid2", start, dx: 9999, dy: 9999, width: 300, height: 200, fine: false })).toEqual({ hz: 20_000, db: -24 });
	// A cut has no gain, and dragging it turns it on.
	expect(dragBand({ band: "lowCut", start: readEq({}).bands.lowCut, dx: 0, dy: -80, width: 300, height: 200, fine: false })).toEqual({ on: true, hz: 80 });
});

test("keys nudge a dot: arrows sideways by a twelfth of an octave, up and down by half a dB (Shift 3)", () => {
	const mid = readEq({ eqMid1Hz: 400, eqMid1Db: 2 }).bands.mid1;
	expect(nudgeBand({ band: "mid1", state: mid, key: "ArrowRight", shift: false })?.hz).toBeCloseTo(400 * 2 ** (1 / 12), 6);
	expect(nudgeBand({ band: "mid1", state: mid, key: "ArrowLeft", shift: false })?.hz).toBeCloseTo(400 * 2 ** (-1 / 12), 6);
	expect(nudgeBand({ band: "mid1", state: mid, key: "ArrowUp", shift: false })).toEqual({ db: 2.5 });
	expect(nudgeBand({ band: "mid1", state: mid, key: "ArrowDown", shift: true })).toEqual({ db: -1 });
	const cut = readEq({ eqHighCut: true, eqHighCutSlope: 24 }).bands.highCut;
	expect(nudgeBand({ band: "highCut", state: cut, key: "ArrowUp", shift: false })).toEqual({ on: true, slope: 48 });
	expect(nudgeBand({ band: "highCut", state: { ...cut, slope: 48 }, key: "ArrowUp", shift: false })).toEqual({ on: true, slope: 48 });
	expect(nudgeBand({ band: "mid1", state: mid, key: "a", shift: false })).toBeNull();
});

test("the wheel narrows a bell going up and widens it going down, a notch at a time whatever the device", () => {
	expect(wheelNotches({ deltaY: -100, deltaMode: 0 })).toBe(1);
	expect(wheelNotches({ deltaY: 3, deltaMode: 1 })).toBe(-1);
	expect(wheelNotches({ deltaY: -1, deltaMode: 2 })).toBe(1);
	// A trackpad's small steps add up instead of each being a notch, and a big fling is held to 3.
	expect(wheelNotches({ deltaY: -4, deltaMode: 0 })).toBeCloseTo(0.04, 9);
	expect(wheelNotches({ deltaY: -2000, deltaMode: 0 })).toBe(3);
	expect(wheelQ(1, 1)).toBe(1.15);
	expect(wheelQ(1, -1)).toBe(0.87);
	expect(wheelQ(1, 0.04)).toBe(1.01);
	expect(wheelQ(18, 1)).toBe(18);
	expect(wheelQ(0.1, -1)).toBe(0.1);
	expect(stepSlope(12, 1.6)).toBe(24);
	expect(stepSlope(24, -5)).toBe(12);
});

test("a reset band is off or flat", () => {
	expect(resetBand("lowCut")).toEqual({ on: false });
	expect(resetBand("low")).toEqual({ db: 0 });
	expect(resetBand("mid3")).toEqual({ db: 0, q: 1 });
});

test("one band alone, for its own colour under the curve", () => {
	const settings = readEq({ eqLowCut: true, eqMid2Db: 4, eqBypass: true });
	const only = bandOnly(settings, "mid2");
	expect(only.bypass).toBe(false);
	expect(only.bands.lowCut.on).toBe(false);
	expect(only.bands.mid2.on).toBe(true);
});

test("the preset menu names the preset the settings sound like, whatever silent bands hold", () => {
	expect(matchingPreset(readEq({}))).toBe("flat");
	expect(matchingPreset(readEq(writeEq({ bands: EQ_PRESET_BANDS.telephone })))).toBe("telephone");
	// An off cut's frequency and a flat bell's width make no sound, so they do not matter.
	expect(matchingPreset(readEq({ ...writeEq({ bands: EQ_PRESET_BANDS.deMud }), eqHighCutHz: 9000, eqMid2Q: 4 }))).toBe("deMud");
	expect(matchingPreset(readEq({ ...writeEq({ bands: EQ_PRESET_BANDS.deMud }), eqMid1Db: -4 }))).toBeNull();
	// Bypassed, it still shows which preset is set.
	expect(matchingPreset(readEq({ ...writeEq({ bands: EQ_PRESET_BANDS.warm }), eqBypass: true }))).toBe("warm");
});

test("the spectrum is empty while silent and rises with a louder band", () => {
	const silent = new Float32Array(2048).fill(Number.NEGATIVE_INFINITY);
	expect(spectrumPath({ bins: silent, sampleRate: 48_000, fftSize: 4096, height: 400 })).toBe("");
	const bins = new Float32Array(2048).fill(-120);
	// About 1 kHz: bin 1000 / (48000 / 4096) = 85.
	for (let bin = 80; bin < 90; bin++) bins[bin] = -20;
	const path = spectrumPath({ bins, sampleRate: 48_000, fftSize: 4096, height: 400 });
	expect(path.startsWith("M0 400")).toBe(true);
	expect(path.endsWith("Z")).toBe(true);
	const points = [...path.matchAll(/L([\d.]+) ([\d.]+)/g)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
	const highest = points.reduce((best, point) => (point.y < best.y ? point : best));
	expect(hzToX(xToHz(highest.x / 1000))).toBeCloseTo(hzToX(1000), 1);
	expect(highest.y).toBeLessThan(150);
});
