import { expect, test } from "bun:test";
import { getKeyframeAtTime, setSegmentEasing, upsertPathKeyframe } from "@/animation";
import type { ElementAnimations, NormalizedCubicBezier, SelectedKeyframeRef } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { outgoingEasing, planPasteEasing } from "./paste-easing";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const EASE_OUT: NormalizedCubicBezier = [0, 0, 0.2, 1];

/** A clip with keyframes: `keys` maps a path to [seconds, value] pairs. */
function clip(id: string, keys: Record<string, [number, number][]>): TimelineElement {
	const element = {
		id, type: "video", name: id, mediaId: "m", startTime: 0, duration: T(4), trimStart: 0, trimEnd: 0,
		params: { "transform.positionX": 0, "transform.positionY": 0 },
	} as unknown as TimelineElement;
	let animations: ElementAnimations | undefined;
	for (const [path, pairs] of Object.entries(keys)) {
		const target = resolveAnimationTarget({ element, path });
		if (!target) throw new Error(`no target for ${path}`);
		for (const [seconds, value] of pairs) {
			animations = upsertPathKeyframe({
				animations, propertyPath: path, time: T(seconds), value, interpolation: "linear",
				channelLayout: target.channelLayout, coerceValue: target.coerceValue,
			});
		}
	}
	return { ...element, animations } as TimelineElement;
}
const keyId = (element: TimelineElement, path: string, seconds: number) =>
	getKeyframeAtTime({ animations: element.animations, propertyPath: path, time: T(seconds) })?.id ?? "missing";
const ref = (element: TimelineElement, path: string, seconds: number): SelectedKeyframeRef =>
	({ trackId: "t", elementId: element.id, propertyPath: path as SelectedKeyframeRef["propertyPath"], keyframeId: keyId(element, path, seconds) });
const close = (curve: unknown) => (Array.isArray(curve) ? curve.map((n: number) => Math.round(n * 1000) / 1000) : curve);

test("a keyframe's easing is the curve to its next keyframe, straight, or none for the last one", () => {
	let source = clip("source", { "transform.positionX": [[0, 0], [1, 100], [2, 100], [3, 50]] });
	source = { ...source, animations: setSegmentEasing({ animations: source.animations, propertyPath: "transform.positionX", time: T(0), curve: EASE_OUT }) };
	const easing = (seconds: number) => outgoingEasing({ element: source, propertyPath: "transform.positionX", keyframeId: keyId(source, "transform.positionX", seconds) });
	expect(close(easing(0))).toEqual(EASE_OUT);
	expect(easing(1)).toBe("linear");
	expect(easing(3)).toBeUndefined();
});

test("pasting an easing curve changes only the curves of the selected keyframes' next segments, across clips", () => {
	const a = clip("a", { "transform.positionX": [[0, 0], [2, 10], [4, 30]], "transform.positionY": [[0, 5], [1, 5]] });
	const b = clip("b", { "transform.positionX": [[1, 40], [3, 0]] });
	const elements = new Map([[a.id, a], [b.id, b]]);
	const plan = planPasteEasing({
		easing: EASE_OUT,
		keyframes: [
			ref(a, "transform.positionX", 0),
			ref(a, "transform.positionX", 4), // the last keyframe: nothing to ease
			ref(a, "transform.positionY", 0), // the value does not change: nothing to ease
			ref(b, "transform.positionX", 1),
		],
		getElement: ({ elementId }) => elements.get(elementId),
	});
	expect([plan.pasted, plan.skipped]).toEqual([2, 2]);
	expect(plan.updates.map(({ elementId }) => elementId)).toEqual(["a", "b"]);
	const after = (element: TimelineElement) => ({ ...element, animations: plan.updates.find(({ elementId }) => elementId === element.id)?.patch.animations });
	const easingOf = (element: TimelineElement, path: string, seconds: number) =>
		close(outgoingEasing({ element: after(element), propertyPath: path as SelectedKeyframeRef["propertyPath"], keyframeId: keyId(element, path, seconds) }));
	expect(easingOf(a, "transform.positionX", 0)).toEqual(EASE_OUT);
	expect(easingOf(a, "transform.positionX", 2)).toBe("linear");
	expect(easingOf(b, "transform.positionX", 1)).toEqual(EASE_OUT);
	// Values and times stay.
	const values = (element: TimelineElement) => [0, 1, 2, 3, 4].map((s) => getKeyframeAtTime({ animations: after(element).animations, propertyPath: "transform.positionX", time: T(s) })?.value ?? null);
	expect(values(a)).toEqual([0, null, 10, null, 30]);
	expect(values(b)).toEqual([null, 40, null, 0, null]);
});

test("pasting a held or straight easing turns the segment and drops its curve", () => {
	let a = clip("a", { "transform.positionX": [[0, 0], [2, 10]] });
	a = { ...a, animations: setSegmentEasing({ animations: a.animations, propertyPath: "transform.positionX", time: T(0), curve: EASE_OUT }) };
	for (const kind of ["step", "linear"] as const) {
		const plan = planPasteEasing({ easing: kind, keyframes: [ref(a, "transform.positionX", 0)], getElement: () => a });
		expect(plan.pasted).toBe(1);
		const after = { ...a, animations: plan.updates[0].patch.animations };
		expect(outgoingEasing({ element: after, propertyPath: "transform.positionX", keyframeId: keyId(a, "transform.positionX", 0) })).toBe(kind);
	}
});
