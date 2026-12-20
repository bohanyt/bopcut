import { expect, test } from "bun:test";
import type { CharacterEffect } from "./audio-chain";
import { connectAudioEffect, createAudioEffectProcessor, designAudioEffect, readAudioEffect } from "./audio-effects";

const sampleRate = 48_000;

/** RMS of the effect's output for a sine, over its second half (after the filters settle), over the input's. */
function response({
	type,
	amount,
	frequency,
	level = 0.25,
}: {
	type: CharacterEffect;
	amount: number;
	frequency: number;
	level?: number;
}): number {
	const process = createAudioEffectProcessor({ design: designAudioEffect({ type, amount, sampleRate }), sampleRate });
	const stereo = new Float64Array(2);
	const length = sampleRate / 4;
	let input = 0;
	let output = 0;
	for (let i = 0; i < length; i++) {
		const x = level * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
		stereo[0] = x;
		stereo[1] = x;
		process(stereo);
		if (i < length / 2) continue;
		input += x * x;
		output += stereo[0] * stereo[0];
	}
	return Math.sqrt(output / input);
}

test("a clip without an effect, or with an unknown one, has none", () => {
	expect(readAudioEffect({ params: {} })).toBeNull();
	expect(readAudioEffect({ params: { audioEffect: "none", audioEffectAmount: 80 } })).toBeNull();
	expect(readAudioEffect({ params: { audioEffect: "alien" } })).toBeNull();
	expect(readAudioEffect({ params: { audioEffect: "echo" } })).toEqual({ type: "echo", amount: 0.5 });
	expect(readAudioEffect({ params: { audioEffect: "radio", audioEffectAmount: 250 } })).toEqual({ type: "radio", amount: 1 });
});

test("muffled keeps the low voice and takes away the highs, more with a larger amount", () => {
	expect(response({ type: "muffled", amount: 0.5, frequency: 100 })).toBeGreaterThan(0.95);
	expect(response({ type: "muffled", amount: 0.5, frequency: 4000 })).toBeLessThan(0.01);
	expect(response({ type: "muffled", amount: 1, frequency: 1000 })).toBeLessThan(response({ type: "muffled", amount: 0, frequency: 1000 }));
});

test("radio keeps the middle of the voice and takes away its lows and highs", () => {
	expect(response({ type: "radio", amount: 0.5, frequency: 1500 })).toBeGreaterThan(0.8);
	expect(response({ type: "radio", amount: 0.5, frequency: 60 })).toBeLessThan(0.05);
	expect(response({ type: "radio", amount: 0.5, frequency: 12_000 })).toBeLessThan(0.05);
});

test("radio does not make a quiet voice louder, and rounds off loud peaks more with a larger amount", () => {
	for (const amount of [0, 0.5, 1]) {
		expect(response({ type: "radio", amount, frequency: 1500, level: 0.02 })).toBeLessThanOrEqual(1);
	}
	const loud = (amount: number) => response({ type: "radio", amount, frequency: 1500, level: 0.9 });
	expect(loud(1)).toBeLessThan(loud(0.5));
	expect(loud(0.5)).toBeLessThan(loud(0));
	expect(loud(0)).toBeLessThan(1);
});

test("echo repeats a sound after its delay, each repeat quieter by the feedback", () => {
	const design = designAudioEffect({ type: "echo", amount: 0.5, sampleRate });
	const process = createAudioEffectProcessor({ design, sampleRate });
	const { delaySeconds, wet, feedback } = design.echo!;
	const delay = Math.round(delaySeconds * sampleRate);
	const left: number[] = [];
	const stereo = new Float64Array(2);
	for (let i = 0; i < 3 * delay + 1; i++) {
		stereo[0] = i === 0 ? 1 : 0;
		stereo[1] = stereo[0];
		process(stereo);
		left.push(stereo[0]);
	}
	expect(left[0]).toBe(1);
	expect(left[delay]).toBeCloseTo(wet, 12);
	expect(left[2 * delay]).toBeCloseTo(wet * feedback, 12);
	expect(left[3 * delay]).toBeCloseTo(wet * feedback ** 2, 12);
	expect(left.filter((value, i) => value !== 0 && i % delay !== 0)).toEqual([]);
});

test("robot takes the pitch out of the voice, more with a larger amount", () => {
	const { ring } = designAudioEffect({ type: "robot", amount: 0.5, sampleRate });
	/** How much of `frequency` is left of a 440 Hz tone. */
	const part = (amount: number, frequency: number) => {
		const process = createAudioEffectProcessor({ design: designAudioEffect({ type: "robot", amount, sampleRate }), sampleRate });
		const stereo = new Float64Array(2);
		let cos = 0, sin = 0;
		// The first second fills its repeats, the next is measured.
		for (let i = 0; i < 2 * sampleRate; i++) {
			stereo[0] = stereo[1] = Math.sin((2 * Math.PI * 440 * i) / sampleRate);
			process(stereo);
			if (i < sampleRate) continue;
			cos += stereo[0] * Math.cos((2 * Math.PI * frequency * i) / sampleRate);
			sin += stereo[0] * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
		}
		return (2 * Math.hypot(cos, sin)) / sampleRate;
	};
	expect(part(0, 440)).toBeGreaterThan(part(0.5, 440));
	expect(part(0.5, 440)).toBeGreaterThan(part(1, 440));
	expect(part(1, 440)).toBeCloseTo(0, 6);
	// It comes out beside the tone instead.
	for (const side of [440 - ring!.frequency, 440 + ring!.frequency]) expect(part(1, side)).toBeGreaterThan(0.2);
});

test("robot keeps the loudness of a sound with many pitches at any amount", () => {
	for (const amount of [0, 0.25, 0.5, 0.75, 1]) {
		const process = createAudioEffectProcessor({ design: designAudioEffect({ type: "robot", amount, sampleRate }), sampleRate });
		const stereo = new Float64Array(2);
		let seed = 1, input = 0, output = 0;
		for (let i = 0; i < 2 * sampleRate; i++) {
			seed = (seed * 48_271) % 2_147_483_647;
			const x = 0.3 * (seed / 1_073_741_824 - 1);
			stereo[0] = stereo[1] = x;
			process(stereo);
			input += x * x;
			output += stereo[0] ** 2;
		}
		expect(Math.abs(10 * Math.log10(output / input))).toBeLessThan(0.5);
	}
});

test("the robot's wave runs while its clip is connected and stops with it", () => {
	const calls: string[] = [];
	const node = () => ({ gain: { value: 1 }, delayTime: { value: 0 }, connect: () => {}, disconnect: () => {} });
	const context = {
		sampleRate,
		currentTime: 0,
		createGain: node,
		createDelay: node,
		createOscillator: () => ({ ...node(), frequency: { value: 0 }, start: () => calls.push("start"), stop: () => calls.push("stop") }),
	} as unknown as BaseAudioContext;
	const effect = connectAudioEffect({ context, design: designAudioEffect({ type: "robot", amount: 0.5, sampleRate }), destination: node() as never });
	expect(calls).toEqual(["start"]);
	effect.dispose();
	expect(calls).toEqual(["start", "stop"]);
});
