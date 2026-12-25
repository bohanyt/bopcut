import { describe, expect, mock, test } from "bun:test";
import { upsertPathKeyframe } from "@/animation/keyframes";
import { setRule } from "@/animation/rule-edits";
import { buildMaskParamPath, isMaskParamPath, parseMaskParamPath } from "@/animation/mask-param-channel";
import type { ElementAnimations } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import type { VideoElement } from "@/timeline";
import { video } from "@/timeline/__tests__/compound-fixtures";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { FreeformPathMask, Mask, RectangleMask } from "../types";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { buildDefaultMaskInstance, registerDefaultMasks } = await import("@/masks");
const { isMaskKeyed, keysOfMasks, maskAt, maskKeyParams, maskPatch, masksAt } = await import("../at-time");
const { freeformLocalPointToCanvas } = await import("../freeform/path");
const { resolveAnimationTarget } = await import("@/timeline/animation-targets");
const { getElementExpandedRows, rowLabel } = await import("@/timeline/components/expanded-layout");
const { createTranslator } = await import("@/i18n/translate");
registerDefaultMasks();

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const bounds = { cx: 960, cy: 540, width: 1600, height: 900, rotation: 0 };
const box = (params: object = {}): RectangleMask => {
	const mask = buildDefaultMaskInstance({ maskType: "rectangle" }) as RectangleMask;
	return { ...mask, id: "m", params: { ...mask.params, ...params } };
};
const keys = (paramKey: string, values: [number, number][], animations?: ElementAnimations, maskId = "m") =>
	values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
		animations: all, propertyPath: buildMaskParamPath({ maskId, paramKey }), time: T(seconds), value,
		channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear",
	}), animations)!;

describe("a mask over time", () => {
	test("the path of a setting names the mask and the setting", () => {
		expect(parseMaskParamPath({ propertyPath: "masks.a-1.params.centerX" })).toEqual({ maskId: "a-1", paramKey: "centerX" });
		for (const path of ["masks.a-1", "masks..params.centerX", "masks.a.params.", "effects.a.params.centerX", "opacity"]) expect(isMaskParamPath(path)).toBe(false);
	});

	test("a setting with keyframes has its value at the moment, the others theirs", () => {
		const mask = box({ centerY: 0.2 });
		const animations = keys("width", [[0, 0], [2, 1]], keys("centerX", [[0, -0.5], [2, 0.5]]));
		expect(maskAt(mask, animations, T(0)).params).toMatchObject({ centerX: -0.5, width: 0, centerY: 0.2 });
		expect(maskAt(mask, animations, T(1)).params).toMatchObject({ centerX: 0, width: 0.5, centerY: 0.2 });
		expect(maskAt(mask, animations, T(5)).params).toMatchObject({ centerX: 0.5, width: 1 });
	});

	test("without keyframes of its own, the mask and the list come back as they are", () => {
		const mask = box();
		const other = keys("centerX", [[0, 1]], undefined, "other");
		expect(maskAt(mask, other, 0)).toBe(mask);
		expect(isMaskKeyed(mask, other)).toBe(false);
		const list = [mask];
		expect(masksAt(list, other, 0)).toBe(list);
		expect(masksAt(list, keys("centerX", [[0, 1]]), 0)?.[0].params).toMatchObject({ centerX: 1 });
	});

	test("the keyframes of a mask that is gone are taken out, and no others", () => {
		const animations = { ...keys("centerX", [[0, 1]]), ...keys("centerX", [[0, 1]], undefined, "b"), opacity: undefined };
		expect(Object.keys(keysOfMasks(animations, [{ id: "b" }])!)).toEqual(["masks.b.params.centerX", "opacity"]);
		expect(keysOfMasks(animations, [{ id: "b" }, { id: "m" }])).toBe(animations);
	});
});

describe("changing a mask", () => {
	const change = (mask: Mask, animations: ElementAnimations | undefined, seconds: number, to: object) => {
		const now = maskAt(mask, animations, T(seconds));
		return maskPatch({ masks: [mask], animations, maskId: mask.id, from: now.params, to: { ...now.params, ...to }, localTime: T(seconds), bounds });
	};

	test("writes the mask where it has no keyframes", () => {
		const patch = change(box(), undefined, 1, { centerX: 0.25, feather: 10 });
		expect(patch.masks?.[0].params).toMatchObject({ centerX: 0.25, feather: 10 });
		expect(patch).not.toHaveProperty("animations");
	});

	test("writes a keyframe there for a setting that has some, and the rest on the mask", () => {
		const mask = box({ centerX: 0.9 });
		const animations = keys("centerX", [[0, 0], [2, 1]]);
		const patch = change(mask, animations, 1, { centerX: 0.123456, centerY: 0.3 });
		// The stored position stays: the keyframes draw it.
		expect(patch.masks?.[0].params).toMatchObject({ centerX: 0.9, centerY: 0.3 });
		const at = (seconds: number) => maskAt(mask, patch.animations, T(seconds)).params.centerX;
		expect([at(0), at(2)]).toEqual([0, 1]);
		// Where the handle was let go, not on a whole percent.
		expect(at(1)).toBeCloseTo(0.12346, 5);
		expect(change(mask, animations, 1, {})).toEqual({});
	});

	test("a mask that wiggles goes where it is put: its own place changes, without a keyframe", () => {
		const mask = box({ centerX: 0.1 });
		const path = buildMaskParamPath({ maskId: "m", paramKey: "centerX" });
		const animations = setRule({ animations: undefined, propertyPath: path, rule: { kind: "wiggle", amount: 0.3, perSecond: 2, seed: 3 } });
		const moment = [0.3, 0.7, 1.1, 1.9].find((seconds) => Math.abs(maskAt(mask, animations, T(seconds)).params.centerX - 0.1) > 0.03)!;
		const patch = change(mask, animations, moment, { centerX: 0.25 });
		expect(patch).not.toHaveProperty("animations");
		expect(maskAt(patch.masks![0] as RectangleMask, animations, T(moment)).params.centerX).toBeCloseTo(0.25, 5);
		// With keyframes as well, the new one is where the mask was put, less what the wiggle adds there.
		const both = setRule({ animations: keys("centerX", [[0, 0], [2, 0.2]]), propertyPath: path, rule: { kind: "wiggle", amount: 0.3, perSecond: 2, seed: 3 } });
		const keyed = change(mask, both, moment, { centerX: 0.25 });
		expect(keyed).not.toHaveProperty("masks");
		expect(maskAt(mask, keyed.animations, T(moment)).params.centerX).toBeCloseTo(0.25, 4);
	});

	test("a turn goes on past the top instead of back round", () => {
		const mask = box();
		const patch = change(mask, keys("rotation", [[0, 0], [1, 350]]), 1, { rotation: 10 });
		expect(maskAt(mask, patch.animations, T(1)).params.rotation).toBe(370);
	});

	test("a freeform shape that gets a point while its position has keyframes stays where it is at the others", () => {
		const point = (id: string, x: number, y: number) => ({ id, x, y, inX: 0, inY: 0, outX: 0, outY: 0 });
		const mask = buildDefaultMaskInstance({ maskType: "freeform" }) as FreeformPathMask;
		const path = [point("a", -0.1, -0.1), point("b", 0.1, -0.1), point("c", 0, 0.1)];
		const shape = { ...mask, id: "m", params: { ...mask.params, path, closed: true, rotation: 30, scale: 1.5, centerX: 0, centerY: 0.1 } } as FreeformPathMask;
		const animations = keys("centerX", [[0, -0.2], [2, 0.2]]);
		const now = maskAt(shape, animations, T(1)).params;
		// What adding a point far right gives: another middle, and the points about it.
		const moved = { centerX: now.centerX + 0.05, centerY: now.centerY - 0.02 };
		const spot = freeformLocalPointToCanvas({ point: path[0], centerX: now.centerX, centerY: now.centerY, rotation: 30, scale: 1.5, bounds });
		const patch = maskPatch({
			masks: [shape], animations, maskId: "m", from: now, localTime: T(1), bounds,
			to: { ...now, ...moved, path: [...path, point("d", 0.4, 0)] },
		});
		expect(patch).not.toHaveProperty("animations");
		const after = patch.masks![0].params as FreeformPathMask["params"];
		expect(after).toMatchObject({ centerX: 0, centerY: 0.1 });
		// The same place on the canvas as about the other middle.
		const shown = freeformLocalPointToCanvas({ point: after.path[0], centerX: now.centerX, centerY: now.centerY, rotation: 30, scale: 1.5, bounds });
		const asked = freeformLocalPointToCanvas({ point: path[0], ...moved, rotation: 30, scale: 1.5, bounds });
		expect(shown.x).toBeCloseTo(asked.x, 6);
		expect(shown.y).toBeCloseTo(asked.y, 6);
		expect(Math.hypot(asked.x - spot.x, asked.y - spot.y)).toBeGreaterThan(50);
	});
});

describe("the settings of a mask as keyframe targets", () => {
	const clip = { ...video("clip", 0, 4), masks: [box()] } as VideoElement;
	const target = (paramKey: string) => resolveAnimationTarget({ element: clip, path: buildMaskParamPath({ maskId: "m", paramKey }) });

	test("take the values the mask stores, not those its fields show", () => {
		expect(target("centerX")!.coerceValue({ value: 0.123 })).toBeCloseTo(0.123, 9);
		// Two clips to the side: far enough for a box larger than the clip to leave it.
		expect(target("centerX")!.coerceValue({ value: 7 })).toBe(2);
		expect(target("width")!.coerceValue({ value: 0 })).toBe(0);
		expect(target("width")!.coerceValue({ value: 3 })).toBe(3);
		expect(target("rotation")!.coerceValue({ value: 720 })).toBe(720);
		expect(target("feather")!.getBaseValue()).toBe(0);
		expect((target("feather")!.setBaseValue({ value: 12 }) as VideoElement).masks?.[0].params.feather).toBe(12);
	});

	test("only numbers and colors, and only of a mask the clip has", () => {
		expect(target("strokeColor")).not.toBeNull();
		for (const key of ["inverted", "strokeAlign", "canvasLocked", "radius"]) expect(target(key)).toBeNull();
		expect(resolveAnimationTarget({ element: clip, path: "masks.gone.params.centerX" })).toBeNull();
		expect(maskKeyParams("text").map(({ key }) => key)).toEqual(["centerX", "centerY", "fontSize", "rotation", "scale", "feather", "strokeWidth", "strokeColor"]);
	});

	test("have a lane in the timeline, named with the mask's shape", () => {
		const element = { ...clip, animations: keys("width", [[0, 0.2], [1, 1]], keys("centerX", [[0, 0]])) };
		const t = createTranslator("en");
		expect(getElementExpandedRows({ element }).map((row) => rowLabel(row, t))).toEqual(["Rectangle · X", "Rectangle · Width"]);
	});
});

test("a face is followed behind the window as it is at that moment", async () => {
	const { followFrame } = await import("@/reframe/follow-trace");
	const clip = { ...video("clip", 0, 4), masks: [box({ canvasLocked: true, centerX: 0, centerY: 0.25, width: 1, height: 0.5 })], animations: keys("height", [[0, 0.5], [2, 0.3]]) } as VideoElement;
	const frame = (seconds: number) => followFrame({ element: clip, media: { width: 1920, height: 1080 }, canvas: { width: 1000, height: 2000 }, localTime: T(seconds) }).window;
	expect(frame(0)).toEqual({ cx: 500, cy: 1500, width: 1000, height: 1000 });
	expect(frame(2).height).toBeCloseTo(600, 6);
});

test("a face is followed behind the window wherever it is among the clip's masks", async () => {
	const { behindWindow } = await import("@/reframe/follow-trace");
	const window = box({ canvasLocked: true });
	const other: RectangleMask = { ...box(), id: "other", mode: "add" };
	const clip = (masks: Mask[]) => ({ ...video("v", 0, 4), masks }) as VideoElement;
	expect(behindWindow(clip([other, { ...window, mode: "intersect" }]))).toBe(true);
	expect(behindWindow(clip([window, other]))).toBe(true);
	// Off, or a hole: the clip is not seen through it.
	for (const mode of ["none", "subtract"] as const) expect(behindWindow(clip([{ ...window, mode }, other]))).toBe(false);
	expect(behindWindow(clip([other]))).toBe(false);
});

test("a mask without a shape yet cuts nothing, and only masks of the same shape are numbered", async () => {
	const { drawnMasks, maskNumber } = await import("../modes");
	const { activeMaskOf } = await import("../active-mask");
	const open = { ...buildDefaultMaskInstance({ maskType: "freeform" }), id: "open" } as Mask;
	const one = box(), two: Mask = { ...box(), id: "two", mode: "add" };
	const masks: Mask[] = [open, { ...one, mode: "add" }, two];
	expect(drawnMasks(masks).map(({ index }) => index)).toEqual([1, 2]);
	expect(activeMaskOf({ elementId: "v", masks, recent: [] })?.id).toBe("m");
	expect(masks.map((mask) => maskNumber(masks, mask))).toEqual([undefined, 1, 2]);
	const element = { ...video("v", 0, 4), masks, animations: keys("width", [[0, 1]], keys("width", [[0, 1]]), "two") } as VideoElement;
	const t = createTranslator("en");
	expect(getElementExpandedRows({ element }).map((row) => rowLabel(row, t))).toEqual(["Rectangle 1 · Width", "Rectangle 2 · Width"]);
});
