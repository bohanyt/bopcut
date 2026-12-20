import { expect, test } from "bun:test";
import { getTimelineZoomMin, steppedTimelineZoom } from "@/timeline/zoom-utils";
import { getTimelinePixelsPerSecond } from "@/timeline/pixel-utils";
import { TIMELINE_ZOOM_MAX } from "@/timeline/scale";
import { TICKS_PER_SECOND } from "@/wasm";

test("Shift+Z shows the whole timeline from any zoom, and = and - stop at the ends", () => {
	const containerWidth = 1200;
	for (const seconds of [3, 75, 3600]) {
		const minZoom = getTimelineZoomMin({ duration: seconds * TICKS_PER_SECOND, containerWidth });
		for (const zoomLevel of [minZoom, 1, 7.3, TIMELINE_ZOOM_MAX]) {
			const fit = steppedTimelineZoom({ zoomLevel, minZoom, step: "fit" });
			expect(fit).toBe(minZoom);
			expect(seconds * getTimelinePixelsPerSecond({ zoomLevel: fit })).toBeLessThanOrEqual(containerWidth);
		}
		expect(steppedTimelineZoom({ zoomLevel: minZoom, minZoom, step: "out" })).toBe(minZoom);
		expect(steppedTimelineZoom({ zoomLevel: TIMELINE_ZOOM_MAX, minZoom, step: "in" })).toBe(TIMELINE_ZOOM_MAX);
		expect(steppedTimelineZoom({ zoomLevel: 2, minZoom, step: "in" })).toBeGreaterThan(2);
	}
});
