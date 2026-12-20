import { expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { ClipMediaAsset } from "@/media/types";
import { addModel, clipParams, FRONT, moved, sightParams, turned, turnedBy, zoomed } from "./model-view";

const near = (value: unknown) => expect.closeTo(value as number, 5);

test("a drag turns the model with the pointer, never over its top; the picture moves with it, and stays in reach", () => {
	expect(turned(FRONT, 100, 50, 200)).toEqual({ ...FRONT, orbit: -90, elevation: 45 });
	expect(turnedBy(FRONT, 15)).toEqual(turned(FRONT, 15, 0, 180));
	expect(turned(FRONT, 0, 400, 200).elevation).toBe(89);
	expect(turned(FRONT, 0, -400, 200).elevation).toBe(-89);

	// The picture is 2.9 units high from here: dragged right by its height, the view looks that far to the left.
	const height = 2 * 3.5 * Math.tan(Math.PI / 8);
	const wide = { width: 400, height: 200 };
	expect(moved(FRONT, 100, 0, wide).target).toEqual([near(-height / 2), near(0), near(0)] as never);
	expect(moved(FRONT, 0, 100, wide).target).toEqual([near(0), near(height / 2), near(0)] as never);
	// Seen from its right side, to the left is away from the front.
	expect(moved({ ...FRONT, orbit: 90 }, 100, 0, wide).target).toEqual([near(0), near(0), near(height / 2)] as never);
	// One half as wide as it is high sees twice as much from top to bottom.
	expect(moved(FRONT, 0, 50, { width: 100, height: 200 }).target).toEqual([near(0), near(height / 2), near(0)] as never);
	expect(Math.hypot(...moved(FRONT, 5000, 900, wide).target)).toBeCloseTo(2);

	expect(zoomed(FRONT, 2).distance).toBe(7);
	expect([zoomed(FRONT, 0.01).distance, zoomed(FRONT, 99).distance]).toEqual([1, 12]);
});

test("the light goes round with the view, and a narrow picture still shows the whole width", () => {
	expect(sightParams(FRONT, 16 / 9)).toMatchObject({ cameraOrbit: 0, cameraDistance: 3.5, cameraFov: near(45), lightX: 3, lightZ: 5 });
	expect(sightParams({ ...FRONT, orbit: 180 }, 2)).toMatchObject({ lightX: near(-3), lightZ: near(-5) });
	expect(sightParams({ ...FRONT, orbit: 90 }, 2)).toMatchObject({ lightX: near(5), lightZ: near(-3) });
	const half = (degrees: unknown) => Math.tan((Number(degrees) * Math.PI) / 360);
	expect(half(sightParams(FRONT, 0.5).cameraFov)).toBeCloseTo(half(45) * 2);
});

test("a clip gets the side and the animation seen, and nothing that a new clip has anyway", () => {
	const seen = { sight: FRONT, animation: "", isAnimated: false, isIn3dScene: false };
	expect(clipParams(seen)).toEqual({});
	expect(clipParams({ ...seen, sight: { ...FRONT, distance: 2, target: [1, 0, 0] } })).toEqual({});
	expect(clipParams({ ...seen, sight: { ...FRONT, orbit: -450.2, elevation: 20.4 }, animation: "Walk", isAnimated: true })).toEqual({
		cameraOrbit: -90, cameraElevation: 20, lightX: -5, lightZ: 3, modelAnimationName: "Walk", modelAnimationLoop: "loop",
	});
	// A whole turn is the front again.
	expect(clipParams({ ...seen, sight: { ...FRONT, orbit: 720.1 }, isAnimated: true })).toEqual({ modelAnimationLoop: "loop" });
	// A 3D scene has its own camera and lights: the model is turned.
	expect(clipParams({ ...seen, sight: { ...FRONT, orbit: 30, elevation: -10 }, isIn3dScene: true })).toEqual({ rotationY: -30, rotationX: -10 });
});

test("the model is added at the playhead as the + adds it, with those settings", () => {
	const inserted: { element: Record<string, unknown>; placement: unknown }[] = [];
	const editor = {
		timeline: { insertElement: (args: never) => inserted.push(args) },
		playback: { getCurrentTime: () => 8000 },
	} as unknown as EditorCore;
	addModel(editor, { id: "robot", type: "image", name: "Robot" } as ClipMediaAsset, { cameraOrbit: 40 });
	expect(inserted).toHaveLength(1);
	expect(inserted[0]).toMatchObject({ placement: { mode: "auto" }, element: { type: "image", mediaId: "robot", name: "Robot", startTime: 8000, params: { cameraOrbit: 40 } } });
});
