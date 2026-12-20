import { describe, expect, test } from "bun:test";
import type { TimelineElement } from "@/timeline";
import { mixShaderParams, readMixCurve, readMixSettings, writeMixCurve } from "@/timeline/transition-types";
import { mixTransitionItems } from "./compositor/transition-items";
import type { FrameItemDescriptor } from "./compositor/types";
import { easeAlong, transitionMixOf, transitionProgress } from "./transition-mix";

const layer = (textureId: string, opacity = 1): FrameItemDescriptor => ({
	type: "layer", textureId, opacity, blendMode: "normal", effectPassGroups: [], masks: [],
	transform: { centerX: 0, centerY: 0, width: 10, height: 10, rotationDegrees: 0, flipX: false, flipY: false },
});

describe("mixed transition settings", () => {
	test("settings a part lacks, or has wrong, are the defaults", () => {
		expect(readMixSettings("wipe", undefined)).toEqual({ direction: "left", feather: 20 });
		expect(readMixSettings("wipe", { "transition.direction": "down", "transition.feather": 400 })).toEqual({ direction: "down", feather: 20 });
		expect(readMixSettings("glitch", { "transition.direction": "up" })).toEqual({});
		expect(readMixSettings("burn", { "transition.color": "red" })).toEqual({ color: "#ff8000" });
	});

	test("the shader numbers follow transitions.rs: direction of travel, softness and strength from 0 to 1", () => {
		expect(mixShaderParams("wipe", { direction: "left", feather: 20 })).toEqual([-1, 0, 0.2]);
		expect(mixShaderParams("wipe", { direction: "down", feather: 0 })).toEqual([0, 1, 0]);
		expect(mixShaderParams("circle", { direction: "close", feather: 30 })).toEqual([0, 0.3]);
		expect(mixShaderParams("circle", { direction: "open", feather: 100 })).toEqual([1, 1]);
		expect(mixShaderParams("cross-zoom", { intensity: 40 })).toEqual([0.4]);
		expect(mixShaderParams("warp", { direction: "up", feather: 10 })).toEqual([0, -1, 0.1]);
		expect(mixShaderParams("pixelize", { size: 50 })).toEqual([0.5]);
		expect(mixShaderParams("ripple", { intensity: 25 })).toEqual([0.25]);
		expect(mixShaderParams("burn", { color: "#FF0033" })).toEqual([1, 0, 0.2]);
		for (const kind of ["glitch", "film-burn", "cube"] as const) expect(mixShaderParams(kind, {})).toEqual([]);
	});

	test("a curve reads back as written; anything else is even", () => {
		expect(readMixCurve(writeMixCurve([0.42, 0, 0.58, 1]))).toEqual([0.42, 0, 0.58, 1]);
		expect(writeMixCurve(null)).toBe("linear");
		expect(readMixCurve("linear")).toBeNull();
		expect(readMixCurve("0.1,oops")).toBeNull();
		expect(readMixCurve(3)).toBeNull();
	});
});

describe("mixed transitions in the renderer", () => {
	test("a mixed part knows what it mixes into; other elements mix nothing", () => {
		const part = { id: "p", agentId: "B~circle", transitionOf: "B", startTime: 100, duration: 50, params: { "transition.direction": "close", "transition.curve": "linear" } } as unknown as TimelineElement;
		expect(transitionMixOf(part)).toEqual({ kind: "circle", params: [0, 0.3], into: "B", curve: null, start: 100, duration: 50 });
		expect(transitionMixOf({ ...part, agentId: "B~crossfade" } as TimelineElement)).toBeUndefined();
		expect(transitionMixOf({ ...part, transitionOf: undefined } as TimelineElement)).toBeUndefined();
	});

	test("progress is 0 on the first frame and 1 on the last, shaped by the curve", () => {
		const frame = 10;
		const at = (time: number, curve: [number, number, number, number] | null = null) => transitionProgress({ time, start: 100, duration: 50, frameTicks: frame, curve });
		expect(at(100)).toBe(0);
		expect(at(140)).toBe(1);
		expect(at(120)).toBe(0.5);
		expect(at(90)).toBe(0);
		expect(at(120, [0.42, 0, 0.58, 1])).toBeCloseTo(0.5, 5);
		expect(at(110, [0.42, 0, 0.58, 1])).toBeLessThan(0.25);
		expect(easeAlong([0, 0, 1, 1], 0.3)).toBeCloseTo(0.3, 4);
	});

	test("the part and the clip after the cut become one transition item where the clip was drawn", () => {
		const items = [layer("bg"), layer("clip-b"), layer("between"), layer("part"), layer("stroke")];
		mixTransitionItems({ items, start: 3, into: 1, kind: "wipe", params: [-1, 0, 0.2], progress: 0.25 });
		expect(items.map((item) => item.type === "layer" ? item.textureId : item.type)).toEqual(["bg", "transition", "between", "stroke"]);
		const { type: _type, ...from } = layer("part") as Extract<FrameItemDescriptor, { type: "layer" }>;
		expect(items[1]).toMatchObject({ type: "transition", kind: "wipe", progress: 0.25, params: [-1, 0, 0.2], from, to: { textureId: "clip-b" } });
		expect("type" in (items[1] as { to: object }).to).toBe(false);
	});

	test("with nothing drawn for the clip after the cut, the part fades out as a crossfade", () => {
		const items = [layer("bg"), layer("part", 0.8)];
		mixTransitionItems({ items, start: 1, into: undefined, kind: "circle", params: [], progress: 0.25 });
		expect(items[1]).toMatchObject({ type: "layer", textureId: "part" });
		expect((items[1] as { opacity: number }).opacity).toBeCloseTo(0.6, 9);
	});
});
