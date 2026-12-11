import { describe, expect, test } from "bun:test";
import { getMaskDefinition, registerDefaultMasks } from "@/masks";
import { computeBoxMaskParamUpdate } from "@/masks/builtin/box-like";
import { maskInElementSpace } from "@/masks/canvas-lock";
import { canvasToFrame, elementFrame, frameRotationToCanvas, frameToCanvas, handleToCanvas, overlayToCanvas, uprightBounds } from "@/masks/element-frame";
import type { Mask, MaskRectOverlay, RectangleMaskParams } from "@/masks/types";
import type { ElementBounds } from "@/preview/element-bounds";

// The editor registers its masks when it starts; this file uses them without one.
registerDefaultMasks();

const canvas = { width: 1920, height: 1080 };
const turnedFlipped: ElementBounds = { cx: 900, cy: 500, width: -800, height: 450, rotation: 37 };
const rect = (params: Partial<RectangleMaskParams>) =>
	({ centerX: 0, centerY: 0, width: 0.3, height: 0.2, rotation: 0, scale: 1, feather: 0, ...params }) as RectangleMaskParams;
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
	expect(a.x).toBeCloseTo(b.x, 6);
	expect(a.y).toBeCloseTo(b.y, 6);
};
const body = (overlays: ReturnType<ReturnType<typeof getMaskDefinition>["interaction"]["getInteraction"]>["overlays"]) =>
	overlays.find((overlay): overlay is MaskRectOverlay => overlay.type === "rect")!;

describe("box mask handles in the clip's own frame", () => {
	test("an upright clip is left exactly as it was", () => {
		const frame = elementFrame({ cx: 960, cy: 540, width: 1920, height: 1080, rotation: 0 });
		expect(frame.upright).toBe(true);
		close(frameToCanvas(frame, { x: 100, y: 200 }), { x: 100, y: 200 });
		const handle = { id: { kind: "position" as const }, x: 10, y: 20, cursor: "move", kind: "point" as const };
		expect(handleToCanvas(frame, handle)).toEqual(handle);
		expect(frameRotationToCanvas(frame, 25)).toBe(25);
	});

	test("canvas and frame points map back and forth on a turned, flipped clip", () => {
		const frame = elementFrame(turnedFlipped);
		expect(frame.upright).toBe(false);
		for (const point of [{ x: 0, y: 0 }, { x: 1234.5, y: 77 }, { x: 900, y: 500 }]) close(canvasToFrame(frame, frameToCanvas(frame, point)), point);
	});

	test("the handles sit where the renderer draws the mask: a canvas-locked box stays on its canvas spot", () => {
		const frame = elementFrame(turnedFlipped);
		// A box locked to the canvas a little right of and above the canvas centre, turned 20° on the canvas.
		const locked = { id: "m", type: "rectangle", params: { ...rect({ centerX: 0.1, centerY: -0.05, rotation: 20 }), canvasLocked: true } } as unknown as Mask;
		const element = maskInElementSpace({ mask: locked, frame: turnedFlipped, canvas });
		const { overlays } = getMaskDefinition("rectangle").interaction.getInteraction({
			params: element.params, bounds: uprightBounds(turnedFlipped), displayScale: 1, scaleX: 1, scaleY: 1,
		});
		const shown = overlayToCanvas(frame, body(overlays)) as MaskRectOverlay;
		close(shown.center, { x: canvas.width / 2 + 0.1 * canvas.width, y: canvas.height / 2 - 0.05 * canvas.height });
		// A rectangle turned by r or r + 180° looks the same: compare on a half turn.
		expect(((shown.rotation - 20) % 180 + 180) % 180).toBeCloseTo(0, 6);
	});

	test("dragging the box moves it with the pointer, whatever the clip's turn and flip", () => {
		for (const bounds of [turnedFlipped, { cx: 960, cy: 540, width: 600, height: -400, rotation: 90 }, { cx: 960, cy: 540, width: -600, height: -400, rotation: -15 }]) {
			const frame = elementFrame(bounds);
			const upright = uprightBounds(bounds);
			const start = rect({ centerX: 0.1, centerY: 0.2 });
			const where = (params: RectangleMaskParams) => {
				const { overlays } = getMaskDefinition("rectangle").interaction.getInteraction({ params, bounds: upright, displayScale: 1, scaleX: 1, scaleY: 1 });
				return (overlayToCanvas(frame, body(overlays)) as MaskRectOverlay).center;
			};
			const from = where(start);
			// The pointer moves 30 px right and 12 px down on the canvas.
			const a = canvasToFrame(frame, from);
			const b = canvasToFrame(frame, { x: from.x + 30, y: from.y + 12 });
			const moved = { ...start, ...computeBoxMaskParamUpdate({
				handleId: { kind: "position" }, startParams: start, deltaX: b.x - a.x, deltaY: b.y - a.y,
				startCanvasX: a.x, startCanvasY: a.y, bounds: upright, canvasSize: canvas,
			}) } as RectangleMaskParams;
			close(where(moved), { x: from.x + 30, y: from.y + 12 });
		}
	});

	test("the hook maps box masks through the frame and leaves its snapping out on turned clips", async () => {
		const hook = await Bun.file(new URL("../use-mask-handles.ts", import.meta.url)).text();
		expect(hook).toContain("handleToCanvas(frame, handle)");
		expect(hook).toContain("canvasToFrame(frame, pos)");
		expect(hook).toContain("isShiftHeldRef.current || frame");
	});
});
