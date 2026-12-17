import { describe, expect, test } from "bun:test";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { createAudioGainResolver, dBToLinear, resolveEffectiveAudioGain, withCompoundVolume, type AudioCapableElement } from "../audio-state";

const t = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
const clip = (params: Record<string, unknown>, animations?: unknown, seconds = 4): AudioCapableElement =>
	({
		id: "a", type: "audio", name: "sound", sourceType: "upload", mediaId: "m",
		startTime: 0 as MediaTime, duration: t(seconds) as MediaTime, trimStart: 0 as MediaTime, trimEnd: 0 as MediaTime,
		sourceDuration: t(seconds) as MediaTime,
		params: { volume: 0, muted: false, ...params },
		...(animations ? { animations } : {}),
	}) as unknown as AudioCapableElement;

const key = (seconds: number, value: number, segmentToNext = "linear", extra: Record<string, unknown> = {}) =>
	({ id: `k${seconds}`, time: t(seconds), value, segmentToNext, tangentMode: "auto", ...extra });

// Every sample of the first 2 s at 8 kHz, plus odd times, before and after the clip.
const times = [...Array.from({ length: 16000 }, (_, i) => i / 8000), -0.5, 1 / 3, 2.71828, 3.999999, 4, 5];

const cases: [string, AudioCapableElement, boolean?][] = [
	["no keys", clip({ volume: -3 })],
	["fades only", clip({ volume: -6, fadeIn: 0.5, fadeOut: 1 })],
	["linear keys, stored out of order", clip({}, { volume: { keys: [key(3, -20), key(0.25, 0), key(1, -60), key(1.5, 6)] } })],
	["step and stacked keys", clip({}, { volume: { keys: [key(0.5, -10, "step"), key(1, -30), key(1, -5), key(2, 0)] } })],
	["bezier keys with fades", clip({ fadeIn: 0.1, fadeOut: 0.3 }, { volume: { keys: [key(0, -40, "bezier"), key(0.8, 0, "bezier"), key(1.6, -12)] } })],
	["linear extrapolation", clip({}, { volume: { keys: [key(1, -10), key(2, -20)], extrapolation: { before: "linear", after: "linear" } } })],
	["sixteen keys", clip({}, { volume: { keys: Array.from({ length: 16 }, (_, i) => key(i * 0.125, i % 2 ? -18 : 0)) } })],
	["a wiggle without keys", clip({ volume: -8 }, { volume: { keys: [], rule: { kind: "wiggle", amount: 6, perSecond: 3, seed: 2 } } })],
	["a sway that meets the loudest there is", clip({ volume: 18 }, { volume: { keys: [], rule: { kind: "sway", amount: 12, seconds: 1 } } })],
	["keys that loop", clip({}, { volume: { keys: [key(0, -20), key(0.5, 0)], rule: { kind: "loop", mode: "repeat" } } })],
	["an empty channel", clip({ volume: -4 }, { volume: { keys: [] } })],
	["a muted clip", clip({ muted: true }, { volume: { keys: [key(0, 0), key(1, -10)] } })],
	["a muted track", clip({}, { volume: { keys: [key(0, 0), key(1, -10)] } }), true],
];

describe("prepared audio gain", () => {
	for (const [name, element, trackMuted = false] of cases) {
		test(`reads the same gain at every time: ${name}`, () => {
			const gainAt = createAudioGainResolver({ element, trackMuted });
			for (const localTime of times) {
				expect(gainAt(localTime)).toBe(resolveEffectiveAudioGain({ element, trackMuted, localTime }));
			}
		});
	}

	test("a sway stops at the loudest a clip can be before the compound clip around it turns it down", () => {
		const loud = clip({ volume: 18 }, { volume: { keys: [], rule: { kind: "sway", amount: 12, seconds: 1 } } });
		const inside = withCompoundVolume(loud, { offsetTicks: 0, base: -5, channel: { keys: [] } });
		expect(createAudioGainResolver({ element: inside })(0.25)).toBeCloseTo(dBToLinear(15), 9);
		expect(createAudioGainResolver({ element: inside })(0.75)).toBeCloseTo(dBToLinear(1), 9);
	});

	test("a gain read many times does not copy or sort the keys again", () => {
		const keys = Array.from({ length: 16 }, (_, i) => key(i * 0.125, i % 2 ? -18 : 0));
		let copies = 0;
		const watched = new Proxy(keys, { get: (target, property, receiver) => {
			if (property === Symbol.iterator) copies++;
			return Reflect.get(target, property, receiver);
		} });
		const element = clip({}, { volume: { keys: watched } });
		const gainAt = createAudioGainResolver({ element });
		for (let i = 0; i < 1000; i++) gainAt(i / 500);
		expect(copies).toBe(1);
		for (let i = 0; i < 10; i++) resolveEffectiveAudioGain({ element, localTime: i / 5 });
		expect(copies).toBe(11);
	});
});
