import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { setRule } from "@/animation/rule-edits";
import type { PropertyRule } from "@/animation/types";
import { valueCurveOf } from "@/animation/value-curve";
import { buildDefaultEffectInstance, registerDefaultEffects } from "@/effects";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { TICKS_PER_SECOND } from "@/wasm";
import { LaneCurve } from "./lane-curve";

const S = TICKS_PER_SECOND;
const path = "transform.positionX";
const clip = (seconds: number[], rule?: PropertyRule) => ({
	id: "c", type: "image", name: "c", mediaId: "m", startTime: 0, duration: 10 * S, trimStart: 0, trimEnd: 0, params: { [path]: 5 },
	animations: { [path]: { keys: seconds.map((time, index) => ({ id: `k${index}`, time: time * S, value: index * 50, segmentToNext: "linear", tangentMode: "flat" })), ...(rule && { rule }) } },
}) as unknown as TimelineElement;
const drawn = (element: TimelineElement, { width = 1000, dragged = [] as string[], by = 0 } = {}) => {
	const html = renderToStaticMarkup(<LaneCurve element={element} path={path} width={width} dragged={new Set(dragged)} by={by * S} />);
	return { html, line: / d="([^"]*)"/.exec(html)?.[1], rounds: [...html.matchAll(/left:([\d.]+)%/g)].map(([, share]) => Number(share)) };
};

test("a lane shows the movement of a property that moves by itself, and where a loop begins again", () => {
	const loop = clip([0, 2], { kind: "loop", mode: "repeat" });
	expect(drawn(loop).rounds).toEqual([20, 40, 60, 80]);
	expect(drawn(loop).html).toContain('aria-hidden="true"');
	// No room between them: only the line.
	expect(drawn(loop, { width: 40 }).rounds).toEqual([]);
	expect(drawn(loop, { width: 40 }).line).toBe(drawn(loop).line!);
	const sway = drawn(clip([], { kind: "sway", amount: 20, seconds: 2 }));
	expect([sway.rounds, sway.line?.startsWith("M0.0 50.0L")]).toEqual([[], true]);
	// Keyframes alone are their marks, as before.
	expect(drawn(clip([0, 2])).html).toBe("");
});

test("a keyframe that is dragged takes the line and the rounds along, and stops at the clip's ends", () => {
	const loop = clip([0, 2], { kind: "loop", mode: "repeat" });
	expect(drawn(loop, { dragged: ["k1"], by: 3 }).rounds).toEqual([50]);
	expect(drawn(loop, { dragged: ["k1"], by: 3 }).line).toBe(drawn(clip([0, 5], { kind: "loop", mode: "repeat" })).line!);
	expect(drawn(loop, { dragged: ["k1"], by: 30 }).rounds).toEqual([]);
	expect(drawn(loop, { dragged: ["other"], by: 3 }).rounds).toEqual([20, 40, 60, 80]);
});

test("an effect's setting is drawn as far as it goes on the frame, and the panel takes the same curve", () => {
	registerDefaultEffects();
	const glow = buildDefaultEffectInstance({ effectType: "glow", id: "e", params: { intensity: 10 } });
	const intensity = "effects.e.params.intensity";
	const animations = setRule({ animations: undefined, propertyPath: intensity, rule: { kind: "sway", amount: 30, seconds: 2 } });
	const element = { ...clip([]), effects: [glow], animations } as unknown as TimelineElement;
	renderToStaticMarkup(<LaneCurve element={element} path={intensity} width={1000} dragged={new Set()} by={0} />);
	const limits = resolveAnimationTarget({ element, path: intensity })?.limits;
	const curve = valueCurveOf({ animations, propertyPath: intensity, value: 10, limits, duration: element.duration });
	expect([curve?.low, curve?.high].map((value) => Math.round(value ?? -1))).toEqual([0, 40]);
});
