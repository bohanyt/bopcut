import { expect, test } from "bun:test";
import { waveformPeaks, WAVEFORM_BUCKET_SIZE } from "./peaks";
import { PeakAccumulator } from "./stream-peaks";

/** A deterministic two-channel signal with spikes, silence, a NaN and an over-full sample. */
function signal(length: number): Float32Array[] {
	const left = new Float32Array(length);
	const right = new Float32Array(length);
	let seed = 7;
	const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
	for (let i = 0; i < length; i++) {
		left[i] = (next() - 0.5) * (i % 5000 < 2500 ? 1 : 0.01);
		right[i] = (next() - 0.5) * 0.3;
	}
	left[129] = Number.NaN;
	right[length - 1] = -1.4;
	return [left, right];
}

test("packets of any size, in order or not, give the peaks of the whole decode", () => {
	// Longer than the first allocation (2^14 buckets), so the peaks grow while packets arrive.
	const length = (1 << 14) * WAVEFORM_BUCKET_SIZE + 3_001;
	const channels = signal(length);
	const whole = waveformPeaks(channels, length);
	const packets: [number, number][] = [];
	for (let start = 0, size = 1; start < length; start += size, size = (size * 7 + 333) % 4_099 + 1) {
		packets.push([start, Math.min(size, length - start)]);
	}
	for (const order of [packets, [...packets].reverse()]) {
		const peaks = new PeakAccumulator();
		for (const [start, size] of order) peaks.add(channels.map((plane) => plane.subarray(start, start + size)), size, start);
		const result = peaks.result(48_000);
		expect(result.totalSamples).toBe(length);
		expect(result.sampleRate).toBe(48_000);
		expect(result.amplitudes).toEqual(whole);
	}
});

test("frames before the start (encoder priming) are left out, and a packet is placed by its start frame", () => {
	const peaks = new PeakAccumulator();
	// 1024 frames from -1000: only the last 24 count, from frame 0.
	const priming = new Float32Array(1024).fill(0.9);
	priming.fill(0.2, 1000);
	peaks.add([priming], 1024, -1000);
	// A packet wholly before the start adds nothing.
	peaks.add([new Float32Array(16).fill(1)], 16, -40);
	const late = new Float32Array(10).fill(0.5);
	peaks.add([late], 10, 3 * WAVEFORM_BUCKET_SIZE + 5);
	const { amplitudes, totalSamples } = peaks.result(44_100);
	expect(totalSamples).toBe(3 * WAVEFORM_BUCKET_SIZE + 15);
	expect([...amplitudes].map((value) => Math.round(value * 100) / 100)).toEqual([0.2, 0, 0, 0.5]);
	expect(new PeakAccumulator().result(48_000)).toMatchObject({ totalSamples: 0, amplitudes: new Float32Array(1) });
});
