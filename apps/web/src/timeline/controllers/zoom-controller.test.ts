import { expect, test } from "bun:test";
import { getTimelineZoomMin } from "@/timeline/zoom-utils";
import { TICKS_PER_SECOND } from "@/wasm";
import { ZoomController, type ZoomConfig } from "./zoom-controller";

const fit = (seconds: number) => getTimelineZoomMin({ duration: seconds * TICKS_PER_SECOND, containerWidth: 1200 });

/** The zoom of a timeline of `seconds`, as its hook drives the controller. */
function timeline(seconds: number, initialZoom?: number) {
	const configRef = { current: { minZoom: fit(seconds), getTracksScrollEl: () => null } as unknown as ZoomConfig };
	const controller = new ZoomController({ configRef, initialZoom });
	const lasts = (length: number) => {
		configRef.current = { ...configRef.current, minZoom: fit(length) };
		controller.reconcileInitialAndMinZoom({ minZoom: fit(length), initialZoom, isEmpty: length === 0 });
		return controller.zoomLevel;
	};
	lasts(seconds);
	return { controller, lasts };
}

test("the first clip on an empty timeline is shown whole, and later ones leave the zoom", () => {
	const { lasts } = timeline(0);
	expect(lasts(150)).toBe(fit(150));
	expect(lasts(600)).toBe(fit(150));
	expect(lasts(20)).toBe(fit(20));
	// Saved while it was empty: a zoom that fits nothing.
	expect(timeline(0, fit(0)).lasts(150)).toBe(fit(150));
});

test("a zoom the person chose, or that a project with clips was saved with, stays", () => {
	const { controller, lasts } = timeline(0);
	controller.setZoomLevel(fit(0) * 2);
	expect(lasts(150)).toBe(fit(0) * 2);
	controller.setZoomLevel(fit(150));
	lasts(0);
	expect(lasts(90)).toBe(fit(90));
	expect(timeline(150, fit(10)).lasts(300)).toBe(fit(10));
});
