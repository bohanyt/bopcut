import { expect, test } from "bun:test";
import type { ParamDefinition } from "@/params";
import { getElementParams, text3dParams } from "@/params/registry";
import { PLACE_3D_PARAMS } from "@/space3d/place";
import { PART_CHANNELS, partParamDefinition } from "@/model3d/parts";
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import { resolveGraphicParamsAtTime } from "@/animation/graphic-param-channel";
import { registerDefaultEffects, effectsRegistry } from "@/effects";
import { buildDefaultMaskInstance, registerDefaultMasks } from "@/masks";
import { maskAt } from "@/masks/at-time";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import type { TimelineElement } from "@/timeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { limitsOf, withinLimits } from "./limits";
import { resolveAnimationPathValueAtTime } from "./resolve";
import { bakeRule } from "./rule-edits";
import type { ElementAnimations, PropertyRule, ScalarAnimationKey } from "./types";

const at = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const WILD: PropertyRule = { kind: "wiggle", amount: 1000, perSecond: 4, seed: 3 };
const seen = (valueAt: (time: number) => number, seconds = 5) => {
	const values = Array.from({ length: seconds * 30 }, (_, frame) => valueAt(at(frame / 30)));
	return [Math.min(...values), Math.max(...values)];
};

test("the limits of a clip's own settings are those of their definitions", () => {
	const all = (["video", "image", "text", "graphic", "sticker", "audio", "effect"] as const).flatMap((type) => getElementParams({ element: { type, params: {}, definitionId: "rectangle" } as unknown as TimelineElement }) as ParamDefinition[]);
	const checked = new Set<string>();
	for (const param of [...all, ...text3dParams, ...PLACE_3D_PARAMS, ...PART_CHANNELS.map((channel) => partParamDefinition("Lid", channel))]) {
		if (param.type !== "number" || param.keyframable === false) continue;
		const { key, min, max, minMagnitude } = param;
		// A turn goes on past a whole one, and a place can be anywhere.
		const anywhere = /rotat|orbit|roll/i.test(key) || (min <= -100_000 && minMagnitude === undefined);
		expect([key, limitsOf(key)]).toEqual([key, anywhere ? undefined : minMagnitude !== undefined ? { minMagnitude } : { min, ...(max !== undefined && { max }) }]);
		checked.add(key);
	}
	expect(checked.size).toBeGreaterThan(50);
});

test("what a rule adds stops at the limits, a size keeps its side, and keys past a limit stay as they are", () => {
	const read = (propertyPath: string, value: number, rule = WILD) => seen((localTime) => resolveAnimationPathValueAtTime({ animations: { [propertyPath]: { keys: [], rule } }, propertyPath, localTime, fallbackValue: value }));
	expect(read("opacity", 1)).toEqual([0, 1]);
	expect(read("volume", 0)).toEqual([-60, 20]);
	expect(read("transform.scaleX", 1)[0]).toBe(0.01);
	expect(read("transform.scaleX", -1)[1]).toBe(-0.01);
	expect(read("transform.rotate", 0)[1]).toBeGreaterThan(500);
	expect(read("transform.positionX", 0)[1]).toBeGreaterThan(500);
	expect(withinLimits(5, 3, { min: 0, max: 2 })).toBe(3);
	expect(withinLimits(-5, 0, { minMagnitude: 0.01 })).toBe(0);
	// A spring past fully visible does not go there either.
	const keys = [0, 1].map((value): ScalarAnimationKey => ({ id: `${value}`, time: at(value), value, segmentToNext: "linear", tangentMode: "flat" }));
	const spring: ElementAnimations = { opacity: { keys, rule: { kind: "spring", past: 0.5, settle: 1 } } };
	const [low, high] = seen((localTime) => resolveAnimationPathValueAtTime({ animations: spring, propertyPath: "opacity", localTime: localTime + at(1), fallbackValue: 1 }), 1);
	expect(high).toBe(1);
	expect(low).toBeLessThan(0.9);
});

test("so do settings of effects, graphics and masks, by their definitions", () => {
	registerDefaultEffects();
	const { params: definitions } = effectsRegistry.get("blur");
	const intensity = definitions.find(({ key }) => key === "intensity") as Extract<ParamDefinition, { type: "number" }>;
	expect(seen((localTime) => resolveEffectParamsAtTime({ effectId: "e", params: { intensity: intensity.min }, definitions, animations: { "effects.e.params.intensity": { keys: [], rule: WILD } }, localTime }).intensity as number)).toEqual([intensity.min, intensity.max!]);
	expect(seen((localTime) => resolveGraphicParamsAtTime({ params: { intensity: 0 }, definitions, animations: { "params.intensity": { keys: [], rule: WILD } }, localTime }).intensity as number)).toEqual([intensity.min, intensity.max!]);
	registerDefaultMasks();
	const mask = { ...buildDefaultMaskInstance({ maskType: "rectangle", elementSize: { width: 100, height: 100 } }), id: "m" };
	expect(seen((localTime) => (maskAt(mask, { "masks.m.params.width": { keys: [], rule: WILD } }, localTime).params as { width: number }).width)[0]).toBe(0);
	// As keyframes it stays there too.
	const element = { id: "c", type: "image", params: { opacity: 0.9 }, effects: [{ id: "e", type: "blur", params: { intensity: 10 }, enabled: true }] } as unknown as TimelineElement;
	for (const [propertyPath, value] of [["opacity", 0.9], ["effects.e.params.intensity", 10]] as const) {
		const { limits } = resolveAnimationTarget({ element, path: propertyPath })!;
		const animations: ElementAnimations = { [propertyPath]: { keys: [], rule: { ...WILD, amount: 30, perSecond: 1 } } };
		const baked = bakeRule({ animations, propertyPath, value, limits, duration: at(5) });
		const valueOf = (from: ElementAnimations | undefined) => (localTime: number) => resolveAnimationPathValueAtTime({ animations: from, propertyPath, localTime, fallbackValue: value, limits });
		const [least, most] = seen(valueOf(animations));
		for (let frame = 0; frame < 150; frame++) expect(Math.abs(valueOf(baked)(at(frame / 30)) - valueOf(animations)(at(frame / 30)))).toBeLessThanOrEqual((most - least) * 0.002);
		expect((baked![propertyPath] as { keys: unknown[] }).keys.length).toBeLessThan(80);
	}
});
