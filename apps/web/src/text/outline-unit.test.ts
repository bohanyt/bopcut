import { expect, test } from "bun:test";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { getChannel, setChannel } from "@/animation/keyframes";
import type { ElementAnimations } from "@/animation/types";
import { mediaTime } from "@/wasm";
import { outlineIn, outlineUnit } from "./outline-unit";

const [em, px] = ["stroke.outer.width", "stroke.outer.widthPx"];
const keyed = (propertyPath: string, values: number[], animations?: ElementAnimations) => setChannel({ animations, propertyPath, channel: {
	keys: values.map((value, index) => ({ id: `k${index}`, time: mediaTime({ ticks: index * 1000 }), value, segmentToNext: "linear" as const, tangentMode: "flat" as const })),
} });
const at = (animations: ElementAnimations | undefined, propertyPath: string, ticks: number) =>
	resolveAnimationPathValueAtTime({ animations, propertyPath, localTime: mediaTime({ ticks }), fallbackValue: -1 });

test("a ring is in the unit it is drawn in: pixels when they are set or have keyframes", () => {
	expect(outlineUnit({ params: {} }, "outer")).toBeNull();
	expect(outlineUnit({ params: { [em]: 0, [px]: 0 } }, "outer")).toBeNull();
	expect(outlineUnit({ params: { [em]: 0.1 } }, "outer")).toBe("em");
	expect(outlineUnit({ params: { [em]: 0.1 } }, "inner")).toBeNull();
	expect(outlineUnit({ params: { [em]: 0.1, [px]: 4 } }, "outer")).toBe("px");
	expect(outlineUnit({ params: { [em]: 0.1 }, animations: keyed(px, [0, 4]) }, "outer")).toBe("px");
	expect(outlineUnit({ params: {}, animations: keyed(em, [0, 0.1]) }, "outer")).toBe("em");
});

test("switching keeps the width as it looks, and leaves nothing in the other unit", () => {
	const params = { [em]: 0.08, "stroke.inner.width": 0.03, fontSize: 10 };
	const inPixels = outlineIn({ params }, "outer", "px", 120);
	expect(inPixels).toEqual({ params: { ...params, [em]: 0, [px]: 9.6 }, animations: undefined });
	expect(outlineIn(inPixels, "outer", "em", 120).params).toEqual({ ...params, [px]: 0 });
	// In that unit already, or without a width or a size: nothing changes.
	for (const [held, unit, size] of [[{ [em]: 0.08 }, "em", 120], [{ [em]: 0 }, "px", 120], [{ [em]: 0.08 }, "px", 0]] as const) {
		expect(outlineIn({ params: held }, "outer", unit, size)).toEqual({ params: held, animations: undefined });
	}
	// No wider than the setting goes.
	expect(outlineIn({ params: { [px]: 900 } }, "outer", "em", 100).params).toEqual({ [em]: 2, [px]: 0 });
});

test("its keyframes go with it, and those the other unit had, which were not drawn, go away", () => {
	const inPixels = outlineIn({ params: { [em]: 0.05 }, animations: keyed(em, [0.1, 0.2]) }, "outer", "px", 50);
	expect(inPixels.params).toEqual({ [em]: 0, [px]: 2.5 });
	expect([0, 500, 1000].map((ticks) => at(inPixels.animations, px, ticks))).toEqual([5, 7.5, 10]);
	expect(getChannel({ animations: inPixels.animations, propertyPath: em })).toBeUndefined();
	// A still width in pixels hid the keyframes in em.
	const still = outlineIn({ params: { [px]: 5 }, animations: keyed(em, [0.1, 0.2], keyed("opacity", [0, 1])) }, "outer", "em", 50);
	expect(still.params).toEqual({ [em]: 0.1, [px]: 0 });
	expect(Object.keys(still.animations!)).toEqual(["opacity"]);
});
