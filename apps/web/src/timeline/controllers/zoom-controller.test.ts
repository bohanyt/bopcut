import { expect, test } from "bun:test";
import { getTimelineZoomFit, getTimelineZoomMin } from "@/timeline/zoom-utils";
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

test("showing the whole timeline goes to its start, from any zoom and place", () => {
	const minZoom = fit(600), whole = getTimelineZoomFit({ minZoom });
	const tracks = { scrollLeft: 0, scrollWidth: 50_000, clientWidth: 1200 }, ruler = { scrollLeft: 0 };
	const saved: { zoomLevel: number; scrollLeft: number }[] = [];
	const configRef = { current: {
		minZoom, getTracksScrollEl: () => tracks, getRulerScrollEl: () => ruler, getCurrentPlayheadTime: () => 400 * TICKS_PER_SECOND,
		setTimelineViewState: (state: { zoomLevel: number; scrollLeft: number }) => { saved.push(state); },
	} as unknown as ZoomConfig };
	const controller = new ZoomController({ configRef, initialZoom: minZoom });
	controller.subscribe(() => controller.applyZoomLayout(controller.zoomLevel));
	for (const from of [minZoom, whole * 2, 5]) {
		controller.setZoomLevel(from);
		tracks.scrollLeft = ruler.scrollLeft = 900;
		controller.fit();
		expect(controller.zoomLevel).toBe(whole);
		expect([tracks.scrollLeft, ruler.scrollLeft]).toEqual([0, 0]);
		expect(saved.at(-1)).toMatchObject({ zoomLevel: whole, scrollLeft: 0 });
	}
	// Already at that zoom, scrolled away.
	tracks.scrollLeft = 300;
	controller.fit();
	expect(tracks.scrollLeft).toBe(0);
	// Zooming in afterwards keeps the playhead where it is, as before.
	controller.setZoomLevel(whole * 8);
	expect(tracks.scrollLeft).toBeGreaterThan(0);
});

test("showing the whole of an empty timeline does not keep that zoom for the first clip", () => {
	const { controller, lasts } = timeline(0);
	controller.fit();
	expect(lasts(150)).toBe(fit(150));
});
