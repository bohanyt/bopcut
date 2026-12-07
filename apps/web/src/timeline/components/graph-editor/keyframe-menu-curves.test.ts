import { expect, test } from "bun:test";
import type { ScalarAnimationKey, SelectedKeyframeRef } from "@/animation/types";
import { updateScalarKeyframeCurve } from "@/animation";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import { BUILTIN_PRESETS } from "./easing-presets";
import { buildKeyframeCurveUpdates, getSharedKeyframeCurve } from "./session";

const CUBIC_OUT = BUILTIN_PRESETS.find((preset) => preset.id === "cubic-out")!.value;
const EASE_IN = BUILTIN_PRESETS.find((preset) => preset.id === "ease-in")!.value;

const key = ({ id, time, value, segmentToNext = "linear" }: { id: string; time: number; value: number; segmentToNext?: ScalarAnimationKey["segmentToNext"] }): ScalarAnimationKey => ({
	id,
	time: t(time),
	value,
	segmentToNext,
	tangentMode: "auto",
});

function opacityClip(keys: ScalarAnimationKey[]) {
	const scenes = fixture();
	const clip = video("a", 0, 5);
	clip.animations = { opacity: { keys } };
	getHost(scenes).tracks.main.elements = [clip];
	return { scenes, tracks: () => scenes.find((scene) => scene.id === "main")!.tracks };
}

const ref = (keyframeId: string): SelectedKeyframeRef => ({ trackId: "t-main", elementId: "a", propertyPath: "opacity", keyframeId });

/** The clip's animations after the updates, as the editor would write them. */
function applied({ tracks, updates }: { tracks: ReturnType<ReturnType<typeof opacityClip>["tracks"]>; updates: ReturnType<typeof buildKeyframeCurveUpdates> }) {
	let animations = tracks.main.elements[0].animations;
	for (const update of updates) {
		animations = updateScalarKeyframeCurve({ animations, propertyPath: update.propertyPath, componentKey: update.componentKey, keyframeId: update.keyframeId, patch: update.patch }) ?? animations;
	}
	tracks.main.elements[0].animations = animations;
}

test("a keyframe's curve shapes the motion to the next keyframe and reads back as the preset", () => {
	const { tracks } = opacityClip([key({ id: "k0", time: 0, value: 0 }), key({ id: "k1", time: 1, value: 1 }), key({ id: "k2", time: 2, value: 0 })]);
	const updates = buildKeyframeCurveUpdates({ tracks: tracks(), keyframes: [ref("k0")], cubicBezier: CUBIC_OUT });
	expect(updates.map((update) => update.keyframeId)).toEqual(["k0", "k1"]);
	expect(updates[0].patch.segmentToNext).toBe("bezier");
	applied({ tracks: tracks(), updates });
	getSharedKeyframeCurve({ tracks: tracks(), keyframes: [ref("k0")] })!.forEach((value, index) => expect(value).toBeCloseTo(CUBIC_OUT[index], 3));
	// The segment after it keeps its straight line.
	expect(getSharedKeyframeCurve({ tracks: tracks(), keyframes: [ref("k1")] })).toEqual([0, 0, 1, 1]);
});

test("the last keyframe shapes the motion into it, and with the keyframe before it that motion is shaped once", () => {
	const { tracks } = opacityClip([key({ id: "k0", time: 0, value: 0 }), key({ id: "k1", time: 1, value: 1 })]);
	const last = buildKeyframeCurveUpdates({ tracks: tracks(), keyframes: [ref("k1")], cubicBezier: EASE_IN });
	expect(last.map((update) => update.keyframeId)).toEqual(["k0", "k1"]);
	const both = buildKeyframeCurveUpdates({ tracks: tracks(), keyframes: [ref("k0"), ref("k1")], cubicBezier: EASE_IN });
	expect(both).toHaveLength(2);
});

test("a held value becomes a curve, and stacked keyframes or a lone keyframe leave nothing to shape", () => {
	const held = opacityClip([key({ id: "k0", time: 0, value: 0, segmentToNext: "step" }), key({ id: "k1", time: 1, value: 1 })]);
	const updates = buildKeyframeCurveUpdates({ tracks: held.tracks(), keyframes: [ref("k0")], cubicBezier: CUBIC_OUT });
	expect(updates[0].patch.segmentToNext).toBe("bezier");
	expect(getSharedKeyframeCurve({ tracks: held.tracks(), keyframes: [ref("k0")] })).toBeNull();

	const stacked = opacityClip([key({ id: "k0", time: 0, value: 0 }), key({ id: "k1", time: 0, value: 1 })]);
	expect(buildKeyframeCurveUpdates({ tracks: stacked.tracks(), keyframes: [ref("k0")], cubicBezier: CUBIC_OUT })).toEqual([]);
	const lone = opacityClip([key({ id: "k0", time: 0, value: 0 })]);
	expect(buildKeyframeCurveUpdates({ tracks: lone.tracks(), keyframes: [ref("k0")], cubicBezier: CUBIC_OUT })).toEqual([]);
});

test("keyframes whose motions have different curves share none, so the menu marks none", () => {
	const { tracks } = opacityClip([key({ id: "k0", time: 0, value: 0 }), key({ id: "k1", time: 1, value: 1 }), key({ id: "k2", time: 2, value: 0 })]);
	applied({ tracks: tracks(), updates: buildKeyframeCurveUpdates({ tracks: tracks(), keyframes: [ref("k0")], cubicBezier: CUBIC_OUT }) });
	expect(getSharedKeyframeCurve({ tracks: tracks(), keyframes: [ref("k0"), ref("k1")] })).toBeNull();
	applied({ tracks: tracks(), updates: buildKeyframeCurveUpdates({ tracks: tracks(), keyframes: [ref("k0"), ref("k1")], cubicBezier: CUBIC_OUT }) });
	getSharedKeyframeCurve({ tracks: tracks(), keyframes: [ref("k0"), ref("k1")] })!.forEach((value, index) => expect(value).toBeCloseTo(CUBIC_OUT[index], 3));
});
