import { expect, test } from "bun:test";
import {
	addAudioFx,
	audioFxOn,
	audioFxOnPatch,
	insertRecommended,
	moveInChain,
	readAudioChain,
	recommendedChain,
	removeAudioFx,
	unusualOrder,
	writeAudioChain,
} from "./audio-chain";
import { compressorKernel, readCompressor, setKernel } from "./audio-compressor";
import { createAudioEffectProcessor, designClipAudio, readAudioEffect } from "./audio-effects";
import { designEqFilters, readEq } from "./audio-eq";
import { getElementParam } from "@/params/registry";
import { changedAttributes } from "@/clipboard/paste-attributes";
import { audio } from "@/timeline/__tests__/compound-fixtures";

const sampleRate = 48_000;

test("a clip from before the chain lists the effects it has settings for, in the recommended order", () => {
	expect(readAudioChain({})).toEqual([]);
	expect(readAudioChain({ volume: 1, audioEffect: "none" })).toEqual([]);
	// Switched off still counts: its settings are there to switch back on.
	expect(readAudioChain({ compOn: false, compRatio: 8, eqBypass: true, eqMid2Db: 4 })).toEqual(["eq", "comp"]);
	expect(readAudioChain({ audioEffect: "echo", compOn: true })).toEqual(["comp", "fx"]);
});

test("a stored chain keeps its order; an effect at work that it leaves out takes its recommended place", () => {
	expect(readAudioChain({ audioChain: "comp,eq", compOn: true, eqMid2Db: 3 })).toEqual(["comp", "eq"]);
	// Added and still flat or off: it stays listed.
	expect(readAudioChain({ audioChain: "eq" })).toEqual(["eq"]);
	expect(readAudioChain({ audioChain: "" })).toEqual([]);
	// Unknown names and repeats are dropped.
	expect(readAudioChain({ audioChain: " fx , reverb, fx" , audioEffect: "radio" })).toEqual(["fx"]);
	// An agent set the equalizer without the chain: it goes before the compressor.
	expect(readAudioChain({ audioChain: "comp", compOn: true, eqLowCut: true })).toEqual(["eq", "comp"]);
	expect(readAudioChain({ audioChain: "fx", audioEffect: "echo", compOn: true })).toEqual(["comp", "fx"]);
});

test("adding puts an effect where it usually goes; moving and the usual order", () => {
	expect(insertRecommended(["fx"], "eq")).toEqual(["eq", "fx"]);
	expect(insertRecommended(["eq", "fx"], "comp")).toEqual(["eq", "comp", "fx"]);
	expect(insertRecommended(["fx", "eq"], "comp")).toEqual(["fx", "eq", "comp"]);
	expect(insertRecommended(["eq"], "eq")).toEqual(["eq"]);
	expect(moveInChain(["eq", "comp", "fx"], 2, 0)).toEqual(["fx", "eq", "comp"]);
	expect(moveInChain(["eq", "comp"], 0, 5)).toEqual(["eq", "comp"]);
	expect(recommendedChain(["fx", "comp", "eq"])).toEqual(["eq", "comp", "fx"]);
	expect(writeAudioChain(["comp", "eq"])).toEqual({ audioChain: "comp,eq" });
});

test("only an order that changes the sound a lot gets a note", () => {
	expect(unusualOrder(["eq", "comp", "fx"], { audioEffect: "echo" })).toBeNull();
	expect(unusualOrder(["comp", "eq"], {})).toEqual({ first: "eq", then: "comp" });
	// An echo before the compressor makes its repeats as loud as the voice; muffled there is fine.
	expect(unusualOrder(["fx", "comp"], { audioEffect: "echo" })).toEqual({ first: "comp", then: "fx" });
	expect(unusualOrder(["fx", "comp"], { audioEffect: "muffled" })).toBeNull();
});

test("added, an effect starts ready; removed, it does nothing and does not come back", () => {
	const withComp = addAudioFx({}, "comp");
	expect(withComp).toMatchObject({ compOn: true, compRatio: 4, audioChain: "comp" });
	const withEq = addAudioFx(withComp, "eq");
	expect(withEq.audioChain).toBe("eq,comp");
	const withEcho = addAudioFx(withEq, "fx", "radio");
	expect(withEcho).toMatchObject({ audioEffect: "radio", audioEffectAmount: 50, audioChain: "eq,comp,fx" });

	const removed = { ...withEcho, ...removeAudioFx(withEcho, "comp") };
	expect(removed.audioChain).toBe("eq,fx");
	expect(readAudioChain(removed)).toEqual(["eq", "fx"]);
	expect(readCompressor(removed).on).toBe(false);
	const noEffect = { ...removed, ...removeAudioFx(removed, "fx") };
	expect(readAudioEffect({ params: noEffect })).toBeNull();
	expect(readAudioChain(noEffect)).toEqual(["eq"]);
});

test("each effect switches off on its own and keeps its settings", () => {
	const params = { audioEffect: "echo", audioEffectAmount: 70, ...audioFxOnPatch("fx", false) };
	expect(audioFxOn("fx", params)).toBe(false);
	expect(readAudioEffect({ params })).toBeNull();
	expect(readAudioChain(params)).toEqual(["fx"]);
	expect(designClipAudio({ params, sampleRate })).toBeNull();
	expect(audioFxOn("eq", { ...audioFxOnPatch("eq", false) })).toBe(false);
	expect(audioFxOn("comp", { ...audioFxOnPatch("comp", true) })).toBe(true);
});

test("the export runs the compressor first when the chain says so", () => {
	const settings = { eqMid2Db: 12, eqMid2Hz: 300, compOn: true, compThreshold: -30, compRatio: 8, compAttack: 1, compRelease: 50 };
	const run = (params: Record<string, unknown>) => {
		const design = designClipAudio({ params, sampleRate })!;
		const process = createAudioEffectProcessor({ design, sampleRate });
		const out: number[] = [];
		const stereo = new Float64Array(2);
		for (let i = 0; i < 4800; i++) {
			const x = 0.5 * Math.sin((2 * Math.PI * 300 * i) / sampleRate);
			stereo[0] = x;
			stereo[1] = x;
			process(stereo);
			out.push(stereo[0]);
		}
		return out;
	};
	const compFirst = run({ ...settings, audioChain: "comp,eq" });
	// By hand: the kernel on the dry sound, then the equalizer.
	const eq = designEqFilters(readEq(settings), sampleRate);
	const states = eq.map(() => [0, 0, 0, 0]);
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, readCompressor(settings));
	for (let i = 0; i < 4800; i++) {
		const x = 0.5 * Math.sin((2 * Math.PI * 300 * i) / sampleRate);
		let y = x * kernel.gain(x, x);
		eq.forEach(({ b, a }, index) => {
			const s = states[index];
			const out = b[0] * y + b[1] * s[0] + b[2] * s[1] - a[0] * s[2] - a[1] * s[3];
			s[1] = s[0]; s[0] = y; s[3] = s[2]; s[2] = out;
			y = out;
		});
		expect(compFirst[i]).toBeCloseTo(y, 12);
	}
	// The other way round sounds different: the boost is squeezed instead of added after.
	const eqFirst = run({ ...settings, audioChain: "eq,comp" });
	const peak = (samples: number[]) => Math.max(...samples.slice(2400).map(Math.abs));
	expect(peak(compFirst)).toBeGreaterThan(peak(eqFirst) * 1.5);
});

test("an echo ahead of the compressor goes through it in the export", () => {
	const echo = { audioEffect: "echo", audioEffectAmount: 60 };
	const squeeze = { compOn: true, compThreshold: -30, compRatio: 6, compAttack: 2, compRelease: 40 };
	const design = designClipAudio({ params: { ...echo, ...squeeze, audioChain: "fx,comp" }, sampleRate })!;
	expect(design.order).toEqual(["fx", "comp"]);
	const process = createAudioEffectProcessor({ design, sampleRate });
	// By hand: the echo alone, then the kernel on what it gives.
	const echoOnly = createAudioEffectProcessor({ design: designClipAudio({ params: echo, sampleRate })!, sampleRate });
	const kernel = compressorKernel(sampleRate);
	setKernel(kernel, readCompressor(squeeze));
	const stereo = new Float64Array(2);
	const alone = new Float64Array(2);
	for (let i = 0; i < 24_000; i++) {
		// A short burst, then its repeats.
		const x = i < 2400 ? 0.7 * Math.sin((2 * Math.PI * 220 * i) / sampleRate) : 0;
		alone[0] = x;
		alone[1] = x;
		echoOnly(alone);
		const expected = alone[0] * kernel.gain(alone[0], alone[1]);
		stereo[0] = x;
		stereo[1] = x;
		process(stereo);
		expect(stereo[0]).toBeCloseTo(expected, 12);
	}
});

test("the chain's settings belong to clips with sound, so paste attributes carries them", () => {
	const clip = audio("voice", 0, 4, 0);
	expect(getElementParam({ element: clip, key: "audioChain" })?.type).toBe("text");
	expect(getElementParam({ element: clip, key: "audioEffectOff" })?.type).toBe("boolean");
	clip.params = { ...clip.params, audioChain: "comp,eq", audioEffectOff: true };
	expect(changedAttributes(clip)).toMatchObject({ audioChain: "comp,eq", audioEffectOff: true });
});
