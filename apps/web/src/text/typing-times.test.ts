import { describe, expect, test } from "bun:test";
import type { TextElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { typedKeys, typingParts } from "./typing-times";

const text = (params: Record<string, unknown>, seconds = 4, animations?: unknown) =>
	({ id: "a", type: "text", name: "a", startTime: 0, duration: seconds * TICKS_PER_SECOND, trimStart: 0, trimEnd: 0, params, ...(animations ? { animations } : {}) }) as unknown as TextElement;
const letters = (words: string) => Array.from(words);
const rounded = (element: TextElement, words: string) => typedKeys(element, letters(words)).map(({ at, kind }) => [Number(at.toFixed(2)), kind]);

describe("the keys of a typed text", () => {
	test("each letter is a key at the moment the typewriter shows it, and a space is a key of its own kind", () => {
		expect(rounded(text({ "animation.in": "typewriter", "animation.inDuration": 1 }), "ab cd")).toEqual([
			[0.2, "letter"], [0.4, "letter"], [0.6, "space"], [0.8, "letter"], [1, "letter"],
		]);
	});

	test("deleted letters are keys too, up to the clip's end", () => {
		// The last letter goes as the preset starts, so the first one is gone when the clip ends.
		expect(rounded(text({ "animation.out": "typewriter", "animation.outDuration": 1 }), "abcd")).toEqual([
			[3, "back"], [3.25, "back"], [3.5, "back"], [3.75, "back"],
		]);
	});

	test("letters typed faster than a hand can make fewer keys, never two within 45 ms", () => {
		const keys = typedKeys(text({ "animation.in": "typewriter", "animation.inDuration": 1 }), letters("x".repeat(100)));
		expect(keys.length).toBeGreaterThan(15);
		expect(keys.length).toBeLessThan(24);
		expect(keys.slice(1).every(({ at }, i) => at - keys[i].at >= 0.045)).toBe(true);
	});

	test("keyframes of the typewriter setting are followed, and a text that is not typed has no keys", () => {
		const keyed = (value: number, seconds: number) => ({ id: `${seconds}`, time: seconds * TICKS_PER_SECOND, value, segmentToNext: "linear", tangentMode: "flat" });
		const element = text({ typewriter: 1 }, 6, { typewriter: { keys: [keyed(0, 1), keyed(0.5, 2), keyed(0.5, 5), keyed(1, 5.5)] } });
		const keys = typedKeys(element, letters("abcd"));
		expect(keys.map(({ at }) => Number(at.toFixed(2)))).toEqual([1.5, 2, 5.25, 5.5]);
		// Three seconds with no key in between: two sounds.
		expect(typingParts(keys).map((part) => part.length)).toEqual([2, 2]);
		expect(typedKeys(text({}), letters("abcd"))).toEqual([]);
		expect(typedKeys(text({ "animation.in": "letters" }), letters("abcd"))).toEqual([]);
		expect(typingParts([])).toEqual([]);
	});
});
