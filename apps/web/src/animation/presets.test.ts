import { describe, expect, test } from "bun:test";
import { applyAnimationPresets, fitPresetSpans, presetLayerAt, readAnimationPresets, readPresetSettings } from "./presets";
import { getPresetDurationRange } from "./duration-control";
import { buildTextElement } from "@/timeline/element-utils";
import { splitElementAt } from "@/timeline/split";
import { applyElementUpdate } from "@/timeline/update-pipeline";
import { clipElementToRange } from "@/timeline/compound";
import type { TextElement, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const text = (seconds = 2, params: Record<string, unknown> = {}): TextElement =>
	({ ...buildTextElement({ raw: { duration: T(seconds), params: { content: "Hello world", ...params } as never }, startTime: T(0) }), id: "t" }) as TextElement;
const layer = (element: TimelineElement, seconds: number, canvasHeight = 1920) =>
	presetLayerAt(readPresetSettings(element.params), T(seconds), element.duration, canvasHeight);

describe("animation presets", () => {
	test("timeline spans use the rendered boundaries on a short clip", () => {
		const element = applyAnimationPresets(text(0.4), {
			in: { type: "typewriter", duration: 0.2 },
			out: { type: "fade", duration: 0.4 },
		});
		const settings = readPresetSettings(element.params);
		const { inTicks, outTicks } = fitPresetSpans(settings, element.duration);
		expect(inTicks / element.duration).toBeCloseTo(0.3);
		expect(outTicks / element.duration).toBeCloseTo(0.6);
		expect(presetLayerAt(settings, inTicks / 2, element.duration, 1080).typed).toBeCloseTo(0.5);
		expect(presetLayerAt(settings, inTicks, element.duration, 1080).typed).toBe(1);
		expect(presetLayerAt(settings, element.duration - outTicks, element.duration, 1080).opacity).toBe(1);
		expect(presetLayerAt(settings, element.duration - outTicks / 2, element.duration, 1080).opacity).toBeCloseTo(0.875);
	});

	test("timeline spans retain their lengths when there is room and vanish without room", () => {
		const settings = readPresetSettings(applyAnimationPresets(text(), { out: { type: "fade" } }).params);
		expect(fitPresetSpans(settings, T(2))).toEqual({ inTicks: 0, outTicks: T(0.3) });
		expect(fitPresetSpans(settings, T(1 / 24))).toEqual({ inTicks: 0, outTicks: 0 });
		expect(fitPresetSpans({}, T(2))).toEqual({ inTicks: 0, outTicks: 0 });
	});

	test("the slider range uses the clip length with a 10-second cap and a 0.05-second floor", () => {
		const duration = T(13 / 30);
		expect(getPresetDurationRange(duration)).toEqual({ min: 0.05, max: duration / TICKS_PER_SECOND });
		expect(getPresetDurationRange(T(15))).toEqual({ min: 0.05, max: 10 });
		expect(getPresetDurationRange(T(1 / 24))).toEqual({ min: 0.05, max: 0.05 });
	});

	test("are clip settings: each side is set, replaced or removed on its own, keyframes untouched", () => {
		const base = { ...text(2), animations: { opacity: { keys: [] } } } as unknown as TextElement;
		const both = applyAnimationPresets(base, { in: { type: "pop" }, out: { type: "fade", duration: 0.5 } });
		expect(readAnimationPresets(both)).toEqual({ in: { type: "pop", duration: 0.35 }, out: { type: "fade", duration: 0.5 } });
		expect(both.animations).toBe(base.animations);
		const replaced = applyAnimationPresets(both, { in: { type: "fade" } });
		expect(readAnimationPresets(replaced)).toEqual({ in: { type: "fade", duration: 0.3 }, out: { type: "fade", duration: 0.5 } });
		const removed = applyAnimationPresets(replaced, { out: { type: "none" } });
		expect(readAnimationPresets(removed)).toEqual({ in: { type: "fade", duration: 0.3 }, out: null });
		// Written as "none" (element updates merge params, so a removed key would come back).
		expect(removed.params["animation.out"]).toBe("none");
	});

	test("push in is shown from the first frame and grows to full size, easing out; at the clip's length it zooms through it (#1455)", () => {
		const element = applyAnimationPresets(text(2), { in: { type: "push" } });
		expect(readAnimationPresets(element).in).toEqual({ type: "push", duration: 1 });
		expect(layer(element, 0)).toMatchObject({ opacity: 1, scale: 0.92, blur: 0, offsetY: 0 });
		const scales = [0.25, 0.5, 0.75, 0.99].map((seconds) => layer(element, seconds).scale);
		expect(scales).toEqual([...scales].sort((a, b) => a - b));
		expect(scales[1]).toBeCloseTo(0.92 + 0.08 * Math.SQRT1_2, 6);
		// Easing out: the second half grows less than the first, but not much less (an even pace).
		expect(scales[3] - scales[1]).toBeLessThan(scales[1] - 0.92);
		expect(scales[3] - scales[1]).toBeGreaterThan((scales[1] - 0.92) / 3);
		expect(layer(element, 1).scale).toBe(1);
		// Set to the clip's length (shortened to leave its last tenth whole), it is still growing late in the clip.
		const whole = applyAnimationPresets(text(2), { in: { type: "push", duration: 2 } });
		expect(layer(whole, 1.7).scale).toBeLessThan(1);
		expect(layer(whole, 1.9).scale).toBe(1);
		// Typewriter is for text only; push in goes on any visual clip.
		expect(() => applyAnimationPresets({ ...text(2), type: "video" } as unknown as TimelineElement, { in: { type: "push" } })).not.toThrow();
	});

	test("bad requests are refused", () => {
		expect(() => applyAnimationPresets(text(), { in: { type: "spin" as never } })).toThrow("in animation must be one of");
		expect(() => applyAnimationPresets(text(), { out: { type: "fade", duration: 0 } })).toThrow("0.05 to 10 seconds");
		expect(() => applyAnimationPresets(text(), { out: { type: "fade", duration: 0.000001 } })).toThrow("0.05 to 10 seconds");
		const video = { ...text(), type: "video" } as unknown as TextElement;
		expect(() => applyAnimationPresets(video, { in: { type: "typewriter" } })).toThrow("typewriter is for text");
		// Compound clips take the blur presets too (their layer is blurred like any clip's).
		const compound = { ...text(), type: "compound" } as unknown as TextElement;
		expect(readAnimationPresets(applyAnimationPresets(compound, { out: { type: "dissolve" } })).out?.type).toBe("dissolve");
		// Unknown settings read as none.
		expect(readAnimationPresets(text(2, { "animation.in": "spin" }))).toEqual({ in: null, out: null });
	});

	test("fade in and out: from and to nothing, eased", () => {
		const el = applyAnimationPresets(text(2), { in: { type: "fade" }, out: { type: "fade", duration: 0.5 } });
		expect(layer(el, 0).opacity).toBe(0);
		expect(layer(el, 0.15).opacity).toBeGreaterThan(0.5); // eased out: most of the way at half time
		expect(layer(el, 0.3).opacity).toBe(1);
		expect(layer(el, 1).opacity).toBe(1);
		expect(layer(el, 1.5).opacity).toBe(1);
		expect(layer(el, 1.75).opacity).toBeGreaterThan(0.5); // eased in: slow at first
		expect(layer(el, 1.999).opacity).toBeLessThan(0.01);
	});

	test("pop grows past full size and settles; impact comes down from large; fall drops and tips; dissolve and blur blur", () => {
		const pop = applyAnimationPresets(text(2), { in: { type: "pop" } });
		expect(layer(pop, 0).scale).toBeCloseTo(0.5, 6);
		expect(layer(pop, 0.35 * 0.65).scale).toBeCloseTo(1.1, 6);
		expect(layer(pop, 0.35).scale).toBe(1);
		const impact = applyAnimationPresets(text(2), { in: { type: "impact" } });
		expect(layer(impact, 0).scale).toBeCloseTo(1.6, 6);
		expect(layer(impact, 0.25).scale).toBe(1);
		const fall = applyAnimationPresets(text(2), { out: { type: "fall" } });
		expect(layer(fall, 1.5).offsetY).toBe(0);
		expect(layer(fall, 1.9999, 1920).offsetY).toBeCloseTo(480, 0);
		expect(layer(fall, 1.9999).rotate).toBeCloseTo(8, 1);
		const blurry = applyAnimationPresets(text(2), { in: { type: "blur" }, out: { type: "dissolve" } });
		expect(layer(blurry, 0).blur).toBe(30);
		expect(layer(blurry, 1).blur).toBe(0);
		expect(layer(blurry, 1.9999).blur).toBeCloseTo(30, 0);
	});

	test("typewriter types the letters in over its length", () => {
		const el = applyAnimationPresets(text(3), { in: { type: "typewriter", duration: 2 } });
		expect(layer(el, 0).typed).toBe(0);
		expect(layer(el, 1).typed).toBeCloseTo(0.5, 6);
		expect(layer(el, 2).typed).toBe(1);
	});

	test("letters, words and scramble run over their length, for text only (#1703)", () => {
		const video = { ...text(), type: "video" } as unknown as TextElement;
		const lengths = { letters: 1, words: 0.8, scramble: 1, "write-on": 2 };
		for (const type of ["letters", "words", "scramble", "write-on"] as const) {
			expect(() => applyAnimationPresets(video, { in: { type } })).toThrow(`${type} is for text`);
			expect(readAnimationPresets(applyAnimationPresets(text(3), { in: { type } })).in).toEqual({ type, duration: lengths[type] });
		}
		expect(layer(applyAnimationPresets(text(3), { in: { type: "write-on" } }), 1).letters).toMatchObject({ kind: "write-on", progress: 0.5 });
		const el = applyAnimationPresets(text(3), { in: { type: "scramble", duration: 2 } });
		expect(layer(el, 0).letters).toEqual({ kind: "scramble", progress: 0, step: 0 });
		// The random letters change 20 times a second, counted from the clip's start.
		expect(layer(el, 1.01).letters).toEqual({ kind: "scramble", progress: expect.closeTo(0.505, 6), step: 20 });
		expect(layer(el, 2).letters).toBeNull();
		// Nothing else of the clip moves: the letters do it themselves.
		expect({ ...layer(el, 1), letters: null }).toEqual({ opacity: 1, scale: 1, offsetY: 0, rotate: 0, blur: 0, typed: 1, letters: null });
		expect(layer(applyAnimationPresets(text(3), { in: { type: "words" } }), 0.4).letters).toMatchObject({ kind: "words", progress: 0.5 });
	});

	test("the text presets also go out: typewriter deletes from the end, the others leave first letter first, for text only", () => {
		const video = { ...text(), type: "video" } as unknown as TextElement;
		const lengths = { typewriter: 0.6, letters: 0.8, words: 0.6, scramble: 0.8, "write-on": 1.5 };
		for (const type of ["typewriter", "letters", "words", "scramble", "write-on"] as const) {
			expect(() => applyAnimationPresets(video, { out: { type } })).toThrow(`${type} is for text`);
			expect(readAnimationPresets(applyAnimationPresets(text(3), { out: { type } })).out).toEqual({ type, duration: lengths[type] });
		}
		const typing = applyAnimationPresets(text(3), { out: { type: "typewriter", duration: 2 } });
		expect(layer(typing, 0.5).typed).toBe(1);
		expect(layer(typing, 2).typed).toBeCloseTo(0.5, 6);
		const el = applyAnimationPresets(text(3), { out: { type: "scramble", duration: 2 } });
		expect(layer(el, 0.5).letters).toBeNull();
		expect(layer(el, 2).letters).toEqual({ kind: "scramble", progress: expect.closeTo(0.5, 6), step: 40, leaving: true });
		// In and out on one clip: each runs on its own side.
		const both = applyAnimationPresets(text(3), { in: { type: "letters" }, out: { type: "write-on" } });
		expect(layer(both, 0.5).letters).toMatchObject({ kind: "letters", progress: 0.5 });
		expect(layer(both, 0.5).letters?.leaving).toBeUndefined();
		expect(layer(both, 1.5).letters).toBeNull();
		expect(layer(both, 2.25).letters).toMatchObject({ kind: "write-on", progress: 0.5, leaving: true });
	});

	test("letters and words also pop or blur, in and out, for text only", () => {
		const video = { ...text(), type: "video" } as unknown as TextElement;
		const lengths = { "letters-pop": [1, 0.8], "letters-blur": [1, 0.8], "words-pop": [0.8, 0.6], "words-blur": [0.8, 0.6] } as const;
		for (const [type, [inLength, outLength]] of Object.entries(lengths) as [keyof typeof lengths, readonly [number, number]][]) {
			expect(() => applyAnimationPresets(video, { in: { type } })).toThrow(`${type} is for text`);
			const el = applyAnimationPresets(text(3), { in: { type }, out: { type } });
			expect(readAnimationPresets(el)).toEqual({ in: { type, duration: inLength }, out: { type, duration: outLength } });
			const [kind, motion] = type.split("-") as ["letters" | "words", "pop" | "blur"];
			expect(layer(el, inLength / 2).letters).toEqual({ kind, motion, progress: expect.closeTo(0.5, 6), step: Math.floor((inLength / 2) * 20) });
			expect(layer(el, 3 - outLength / 2).letters).toMatchObject({ kind, motion, progress: expect.closeTo(0.5, 6), leaving: true });
		}
	});

	test("on a short clip both sides are shortened alike; a longer clip keeps the out preset at its end", () => {
		const short = applyAnimationPresets(text(0.4), { in: { type: "fade", duration: 0.3 }, out: { type: "fade", duration: 0.3 } });
		expect(layer(short, 0.1).opacity).toBeLessThan(1); // the in side runs to 0.2 s
		expect(layer(short, 0.2).opacity).toBe(1);
		expect(layer(short, 0.3).opacity).toBeLessThan(1);
		const el = applyAnimationPresets(text(2), { out: { type: "fade", duration: 0.5 } });
		const longer = { ...el, duration: T(5) };
		expect(layer(longer, 2).opacity).toBe(1);
		expect(layer(longer, 4.75).opacity).toBeLessThan(1);
	});

	test("a split keeps the in preset on the left part and the out preset on the right, like audio fades", () => {
		const el = applyAnimationPresets(text(2), { in: { type: "pop" }, out: { type: "fall" } });
		const parts = splitElementAt({ element: el, splitTime: T(1), rightId: "r" })!;
		expect(readAnimationPresets(parts.left)).toEqual({ in: { type: "pop", duration: 0.35 }, out: null });
		expect(readAnimationPresets(parts.right)).toEqual({ in: null, out: { type: "fall", duration: 0.5 } });
	});

	test("None through the editor's update (which merges params) removes the preset", () => {
		const el = applyAnimationPresets(text(2), { in: { type: "pop" }, out: { type: "fade" } });
		const none = applyAnimationPresets(el, { out: { type: "none" } });
		const updated = applyElementUpdate({ element: el, patch: { params: none.params }, context: { tracks: { main: { id: "m", elements: [] }, overlay: [], audio: [] } as never, trackId: "t" } });
		expect(readAnimationPresets(updated)).toEqual({ in: { type: "pop", duration: 0.35 }, out: null });
	});

	test("shortened to fit, an in preset is complete on the clip's last drawn frame", () => {
		const el = applyAnimationPresets(text(0.5), { in: { type: "typewriter" } });
		expect(layer(el, 0.5 - 1 / 30).typed).toBe(1);
		const both = applyAnimationPresets(text(0.3), { in: { type: "fade" }, out: { type: "fade" } });
		// A moment in the middle shows the clip whole.
		expect(layer(both, 0.135).opacity).toBe(1);
	});

	test("ungrouping a trimmed compound drops the preset of a side that was cut off", () => {
		const el = { ...applyAnimationPresets(text(2), { in: { type: "fade" }, out: { type: "fall" } }), startTime: T(0) } as TextElement;
		const cutStart = clipElementToRange({ element: el, rangeStart: T(0.5), rangeEnd: T(5) })!;
		expect(readAnimationPresets(cutStart)).toEqual({ in: null, out: { type: "fall", duration: 0.5 } });
		const cutEnd = clipElementToRange({ element: el, rangeStart: T(0), rangeEnd: T(1.5) })!;
		expect(readAnimationPresets(cutEnd)).toEqual({ in: { type: "fade", duration: 0.3 }, out: null });
		expect(clipElementToRange({ element: el, rangeStart: T(0), rangeEnd: T(5) })).toBe(el);
	});

	test("a three-frame clip at 24 fps still shows every letter on its last frame", () => {
		const el = applyAnimationPresets(text(3 / 24), { in: { type: "typewriter" } });
		expect(layer(el, 2 / 24).typed).toBe(1);
	});

	test("raw preset params are checked value by value; animations are for visual clips", async () => {
		const { checkPresetParams } = await import("./presets");
		const el = text(2);
		expect(() => checkPresetParams(el, { "animation.in": null as never })).toThrow("must be a preset name");
		expect(() => checkPresetParams(el, { "animation.in": "none", "animation.inDuration": 99 })).toThrow("0.05 to 10 seconds");
		expect(() => checkPresetParams({ ...el, type: "audio" } as never, { "animation.in": "fade" })).toThrow("visual clips");
		expect(() => checkPresetParams(el, { "animation.in": "none", "animation.inDuration": 0.5 })).not.toThrow();
		expect(() => checkPresetParams(el, { content: "x" })).not.toThrow();
	});
});

