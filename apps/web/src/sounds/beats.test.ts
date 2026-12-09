import { describe, expect, test } from "bun:test";
import { analyzeMusic, BEAT_SAMPLE_RATE } from "./beats";

function noiseSource(seed: number) {
	return () => ((seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) * 2 - 1;
}

/** Drum-like hits every beat from `start`, every fourth one louder, over a little noise. */
function hits({ bpm, seconds, start }: { bpm: number; seconds: number; start: number }) {
	const samples = new Float32Array(Math.round(seconds * BEAT_SAMPLE_RATE));
	const noise = noiseSource(1);
	for (let i = 0; i < samples.length; i++) samples[i] = 0.01 * noise();
	for (let beat = 0; start + (beat * 60) / bpm < seconds; beat++) {
		const at = Math.round((start + (beat * 60) / bpm) * BEAT_SAMPLE_RATE);
		const loud = beat % 4 === 0 ? 1 : 0.6;
		for (let i = 0; i < 400 && at + i < samples.length; i++) samples[at + i] += loud * Math.exp(-i / 60) * (0.5 * noise() + Math.sin(i * 0.3));
	}
	return samples;
}

describe("beats", () => {
	for (const [bpm, start] of [[75, 0.3], [97, 0.4], [120, 0.25], [140, 0.1]]) {
		test(`${bpm} BPM: the tempo, beats within 15 ms of each hit, and the bar from the loud hit`, () => {
			const result = analyzeMusic(hits({ bpm, seconds: 30, start }));
			const period = 60 / bpm;
			expect(Math.abs(result.bpm! - bpm)).toBeLessThan(1);
			expect(result.beatStrength).toBeGreaterThan(0.5);
			const expected = Math.floor((30 - start) / period) + 1;
			expect(result.beats.length).toBeGreaterThanOrEqual(expected - 2);
			for (const beat of result.beats) {
				const nearest = start + Math.round((beat - start) / period) * period;
				expect(Math.abs(beat - nearest)).toBeLessThan(0.015);
			}
			// Downbeats are every fourth beat, on the loud hits.
			expect(result.downbeats.length).toBeGreaterThan(expected / 4 - 2);
			for (const downbeat of result.downbeats) expect((Math.round((downbeat - start) / period) % 4 + 4) % 4).toBe(0);
		});
	}

	test("noise and silence have no steady pulse: no tempo and no beats", () => {
		const noise = noiseSource(7);
		const hiss = analyzeMusic(new Float32Array(30 * BEAT_SAMPLE_RATE).map(() => 0.3 * noise()));
		expect([hiss.bpm, hiss.beats, hiss.downbeats]).toEqual([null, [], []]);
		expect(hiss.beatStrength).toBeLessThan(0.1);
		const silence = analyzeMusic(new Float32Array(10 * BEAT_SAMPLE_RATE));
		expect([silence.bpm, silence.beats, silence.duration]).toEqual([null, [], 10]);
		expect(silence.sections).toEqual([{ start: 0, end: 10, energy: 0.5, label: "mid" }]);
	});

	test("too short for a tempo: no beats", () => {
		expect(analyzeMusic(hits({ bpm: 120, seconds: 2, start: 0 })).bpm).toBeNull();
		expect(analyzeMusic(new Float32Array(0))).toEqual({ duration: 0, bpm: null, beatStrength: 0, beats: [], downbeats: [], sections: [] });
	});
});

describe("energy sections", () => {
	/** A beat with a bass note under it, at a level that follows `gain` over time. */
	function song({ seconds, gain }: { seconds: number; gain: (time: number) => number }) {
		const samples = new Float32Array(seconds * BEAT_SAMPLE_RATE);
		const noise = noiseSource(3);
		for (let i = 0; i < samples.length; i++) {
			const time = i / BEAT_SAMPLE_RATE;
			const hit = time % 0.5 < 0.05 ? Math.exp(-(time % 0.5) * 60) : 0;
			samples[i] = gain(time) * (0.3 * Math.sin(2 * Math.PI * 110 * time) + 0.7 * hit * noise());
		}
		return samples;
	}

	test("a quiet intro, a drop, a break, another drop and a fade out", () => {
		const gain = (time: number) => time < 8 ? 0.08 : time < 16 ? 0.08 + ((time - 8) / 8) * 0.6 : time < 32 ? 1 : time < 40 ? 0.1 : time < 48 ? 1 : Math.max(0.02, 1 - (time - 48) / 4);
		const { sections, bpm } = analyzeMusic(song({ seconds: 56, gain }));
		expect(Math.round(bpm!)).toBe(120);
		expect(sections.map(({ label }) => label)).toEqual(["intro", "drop", "break", "drop", "outro"]);
		// Boundaries near the changes (the rise from 8 s is steepest at its start), the sections back to back.
		const near = (value: number, target: number, within: number) => expect(Math.abs(value - target)).toBeLessThanOrEqual(within);
		near(sections[1].start, 8, 2);
		near(sections[2].start, 32, 1);
		near(sections[3].start, 40, 1);
		near(sections[4].start, 50, 2);
		expect(sections[0].start).toBe(0);
		expect(sections.at(-1)!.end).toBe(56);
		for (let i = 1; i < sections.length; i++) expect(sections[i].start).toBe(sections[i - 1].end);
		expect(sections[1].energy).toBeGreaterThan(0.8);
		expect(sections[2].energy).toBeLessThan(0.35);
	});

	test("a compressed song still splits where it gets 6 dB louder", () => {
		const { sections } = analyzeMusic(song({ seconds: 56, gain: (time) => (time < 16 || (time >= 32 && time < 48) ? 0.5 : 1) }));
		expect(sections.map(({ start, label }) => [start, label])).toEqual([[0, "mid"], [16, "drop"], [32, "mid"], [48, "drop"]]);
	});
});
