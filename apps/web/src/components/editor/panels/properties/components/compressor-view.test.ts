import { expect, test } from "bun:test";
import { COMP_PRESET_SETTINGS, DEFAULT_COMPRESSOR, type CompressorSettings } from "@/media/audio-compressor";
import {
	dragRatio,
	dragThreshold,
	formatRatio,
	levelToX,
	levelToY,
	matchingCompPreset,
	meterFall,
	nudgeCompressor,
	ratioDotDb,
	resetDot,
	stepRatio,
	transferCurve,
	wheelKnee,
} from "./compressor-view";

const on = (change: Partial<CompressorSettings> = {}): CompressorSettings => ({ ...DEFAULT_COMPRESSOR, on: true, ...change });

test("both axes run from −60 dB at the bottom left to 0 dB at the top right", () => {
	expect(levelToX(-60)).toBe(0);
	expect(levelToX(0)).toBe(1);
	expect(levelToX(-90)).toBe(0);
	expect(levelToY(0)).toBe(0);
	expect(levelToY(-60)).toBe(1);
	expect(levelToY(-30)).toBe(0.5);
	// Make-up gain can lift the curve over the top: it is drawn there, clipped by the graph.
	expect(levelToY(6)).toBeLessThan(0);
});

test("the threshold dot follows the pointer sideways; Shift moves it a fifth as far", () => {
	expect(dragThreshold({ start: -18, dx: 50, width: 300, fine: false })).toBe(-8);
	expect(dragThreshold({ start: -18, dx: 50, width: 300, fine: true })).toBe(-16);
	expect(dragThreshold({ start: -18, dx: 400, width: 300, fine: false })).toBe(0);
	expect(dragThreshold({ start: -18, dx: -400, width: 300, fine: false })).toBe(-60);
});

test("dragging the ratio dot down doubles the ratio every 15% of the graph, whatever the threshold", () => {
	expect(dragRatio({ start: 2, dy: 45, height: 300, fine: false })).toBe(4);
	expect(dragRatio({ start: 4, dy: -45, height: 300, fine: false })).toBe(2);
	expect(dragRatio({ start: 4, dy: 45, height: 300, fine: true })).toBe(4.6);
	expect(dragRatio({ start: 4, dy: 0, height: 300, fine: false })).toBe(4);
	// A short drag is a small change, even next to 0 dB or at 20:1.
	expect(dragRatio({ start: 4, dy: 12, height: 300, fine: false })).toBe(4.8);
	expect(dragRatio({ start: 20, dy: -12, height: 300, fine: false })).toBe(16.6);
	expect(dragRatio({ start: 4, dy: -1000, height: 300, fine: false })).toBe(1);
	expect(dragRatio({ start: 4, dy: 1000, height: 300, fine: false })).toBe(100);
});

test("ratio keys step through the usual ratios, from between two as well", () => {
	expect(stepRatio(4, 1)).toBe(6);
	expect(stepRatio(4, -1)).toBe(3);
	expect(stepRatio(5, 1)).toBe(6);
	expect(stepRatio(5, -1)).toBe(4);
	expect(stepRatio(5.5, -1)).toBe(4);
	expect(stepRatio(20, 1)).toBe(100);
	expect(stepRatio(100, 1)).toBe(100);
	expect(stepRatio(1, -1)).toBe(1);
	// No whole step yet (a trackpad's small turn): the ratio stays as it is.
	expect(stepRatio(3.3, 0)).toBe(3.3);
});

test("keys on a dot: arrows move the threshold, Up and Down change the ratio as the dot moves", () => {
	const settings = on({ threshold: -18, ratio: 4 });
	expect(nudgeCompressor({ dot: "threshold", settings, key: "ArrowRight", shift: false })).toEqual({ on: true, threshold: -17 });
	expect(nudgeCompressor({ dot: "threshold", settings, key: "ArrowLeft", shift: true })).toEqual({ on: true, threshold: -21 });
	expect(nudgeCompressor({ dot: "ratio", settings, key: "ArrowUp", shift: false })).toEqual({ on: true, ratio: 3 });
	expect(nudgeCompressor({ dot: "ratio", settings, key: "ArrowDown", shift: false })).toEqual({ on: true, ratio: 6 });
	expect(nudgeCompressor({ dot: "ratio", settings, key: "ArrowLeft", shift: false })).toBeNull();
	expect(nudgeCompressor({ dot: "threshold", settings, key: "Delete", shift: false })).toBeNull();
});

test("the wheel softens the knee 2 dB a notch; a double-click puts a dot back", () => {
	expect(wheelKnee(6, 1)).toBe(8);
	expect(wheelKnee(6, -5)).toBe(0);
	expect(wheelKnee(20, 3)).toBe(24);
	expect(resetDot("threshold")).toEqual({ threshold: DEFAULT_COMPRESSOR.threshold });
	expect(resetDot("ratio")).toEqual({ ratio: DEFAULT_COMPRESSOR.ratio });
});

test("a preset is named only while every setting is still its", () => {
	const podcast = on(COMP_PRESET_SETTINGS.podcastVoice);
	expect(matchingCompPreset(podcast)).toBe("podcastVoice");
	expect(matchingCompPreset({ ...podcast, attack: 6 })).toBeNull();
	expect(formatRatio(4)).toBe("4:1");
	expect(formatRatio(2.5)).toBe("2.5:1");
	expect(formatRatio(100)).toBe("∞:1");
});

test("the curve starts on the 1:1 line and ends at the ratio dot", () => {
	const settings = on({ threshold: -20, ratio: 4, makeup: 3 });
	const curve = transferCurve(settings, 60);
	expect(curve).toHaveLength(61);
	expect(curve[0][0]).toBe(0);
	expect(curve[0][1]).toBeCloseTo(levelToY(-60 + 3));
	expect(curve[60][1]).toBeCloseTo(levelToY(ratioDotDb(settings)));
});

test("a meter jumps up at once and falls back 24 dB a second", () => {
	expect(meterFall({ shown: -30, reading: -10, ms: 16 })).toBe(-10);
	expect(meterFall({ shown: -10, reading: -40, ms: 500 })).toBe(-22);
	expect(meterFall({ shown: -10, reading: -12, ms: 500 })).toBe(-12);
});
