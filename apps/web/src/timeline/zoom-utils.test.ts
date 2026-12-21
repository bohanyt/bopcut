import { expect, test } from "bun:test";
import { getTimelineZoomFit, getTimelineZoomMin, steppedTimelineZoom } from "@/timeline/zoom-utils";
import { getTimelinePixelsPerSecond } from "@/timeline/pixel-utils";
import { TIMELINE_ZOOM_MAX } from "@/timeline/scale";
import { TICKS_PER_SECOND } from "@/wasm";

test("Shift+Z fills most of the timeline with all of it, and = and - stop at the ends", () => {
	const containerWidth = 1200;
	for (const seconds of [3, 75, 3600]) {
		const minZoom = getTimelineZoomMin({ duration: seconds * TICKS_PER_SECOND, containerWidth });
		const width = seconds * getTimelinePixelsPerSecond({ zoomLevel: getTimelineZoomFit({ minZoom }) });
		expect(width / containerWidth).toBeCloseTo(0.85, 6);
		expect(steppedTimelineZoom({ zoomLevel: minZoom, minZoom, step: "out" })).toBe(minZoom);
		expect(steppedTimelineZoom({ zoomLevel: TIMELINE_ZOOM_MAX, minZoom, step: "in" })).toBe(TIMELINE_ZOOM_MAX);
		expect(steppedTimelineZoom({ zoomLevel: 2, minZoom, step: "in" })).toBeGreaterThan(2);
	}
	// An edit too short to fill it is shown as large as the timeline goes.
	expect(getTimelineZoomFit({ minZoom: TIMELINE_ZOOM_MAX })).toBe(TIMELINE_ZOOM_MAX);
});
