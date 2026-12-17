import { expect, test } from "bun:test";
import type { NumberParamDefinition } from "@/params";
import type { ElementAnimations } from "@/animation/types";
import { endsElsewhere, firstRule, startAmount } from "./rule-settings";

test("a movement starts small enough to keep: a share of the frame, of the picture, of a size or of the setting's slider", () => {
	const param = (rest: object = {}) => ({ key: "k", labelKey: "params.rotate", type: "number", default: 0, min: 0, step: 1, ...rest }) as NumberParamDefinition;
	const start = (path: string, value: number, definition = param()) => startAmount({ path, param: definition, value, frameHeight: 1000 });
	const percent = param({ min: -200, max: 200, displayMultiplier: 100 });
	expect(start("transform.positionY", 300)).toBe(20);
	expect(start("transform.rotate", 0)).toBe(2);
	expect(start("transform.scaleX", -2, param({ step: 0.01 }))).toBe(0.08);
	// Percents of the picture the mask is on.
	expect(start("masks.m.params.centerX", 0.1, percent)).toBe(0.02);
	expect(start("masks.m.params.width", 0.5, percent)).toBe(0.02);
	expect(start("fontSize", 15, param({ step: 0.1, slider: { max: 150 } }))).toBe(0.6);
	expect(start("effects.e.params.intensity", 20, param({ max: 500, slider: { max: 100 } }))).toBe(10);
	expect(start("effects.e.params.intensity", 0, param({ step: 0.5 }))).toBe(0.5);
});

test("a color that ends as another goes back and forth, whichever part of it changes", () => {
	const part = (...values: number[]) => ({ keys: values.map((value, index) => ({ id: `${index}`, time: index * 1000, value, segmentToNext: "linear", tangentMode: "flat" })) });
	const loop = (animations: object) => firstRule("loop", { amount: 0, elsewhere: endsElsewhere(animations as ElementAnimations, "color") });
	expect(loop({ color: { r: part(1, 1), g: part(0, 1), b: part(0, 0), a: part(1, 1) } })).toEqual({ kind: "loop", mode: "mirror" });
	expect(loop({ color: { r: part(1, 0, 1), g: part(0, 0, 0), b: part(0, 0, 0), a: part(1, 1, 1) } })).toEqual({ kind: "loop", mode: "repeat" });
});
