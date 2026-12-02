import { afterEach, describe, expect, test } from "bun:test";
import { KEYFRAME_LANE_HEIGHT_PX, PHONE_LAYOUT_QUERY, PHONE_TRACK_LABELS_COLUMN_WIDTH_PX, TIMELINE_TRACK_GAP_PX, TIMELINE_TRACK_HEIGHTS_PX, TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX, trackLabelsColumnWidth } from "./layout";
import { getCumulativeHeightBefore, getExpandedTrackHeight, getTrackHeight, resetTrackPointerQuery, TOUCH_TRACK_HEIGHTS_PX } from "./track-layout";

const had = Object.getOwnPropertyDescriptor(globalThis, "window");
function withWindow(value: Record<string, unknown>) {
	Object.defineProperty(globalThis, "window", { configurable: true, value });
	resetTrackPointerQuery();
}
afterEach(() => {
	if (had) Object.defineProperty(globalThis, "window", had);
	else Reflect.deleteProperty(globalThis, "window");
	resetTrackPointerQuery();
});

describe("the timeline on a touch screen and a phone", () => {
	test("rows grow to a finger's size with a coarse pointer, and the layout's sums follow", () => {
		const query = { matches: true };
		withWindow({ matchMedia: (media: string) => (media === "(pointer: coarse)" ? query : { matches: false }) });
		expect(getTrackHeight({ type: "text" })).toBe(TOUCH_TRACK_HEIGHTS_PX.text);
		expect(TOUCH_TRACK_HEIGHTS_PX.text).toBeGreaterThanOrEqual(40);
		expect(getExpandedTrackHeight({ type: "graphic", expandedLaneCount: 2 })).toBe(TOUCH_TRACK_HEIGHTS_PX.graphic + 2 * KEYFRAME_LANE_HEIGHT_PX);
		expect(getCumulativeHeightBefore({ tracks: [{ type: "text" }, { type: "video" }, { type: "audio" }], trackIndex: 2 }))
			.toBe(TOUCH_TRACK_HEIGHTS_PX.text + TOUCH_TRACK_HEIGHTS_PX.video + 2 * TIMELINE_TRACK_GAP_PX);
		// The query follows a change (a tablet's keyboard and trackpad attached).
		query.matches = false;
		expect(getTrackHeight({ type: "text" })).toBe(TIMELINE_TRACK_HEIGHTS_PX.text);
	});

	test("a mouse, or no window at all, keeps the thin rows", () => {
		Reflect.deleteProperty(globalThis, "window");
		resetTrackPointerQuery();
		expect(getTrackHeight({ type: "effect" })).toBe(TIMELINE_TRACK_HEIGHTS_PX.effect);
		withWindow({ matchMedia: () => ({ matches: false }) });
		expect(getTrackHeight({ type: "audio" })).toBe(TIMELINE_TRACK_HEIGHTS_PX.audio);
	});

	test("the track labels column is narrower on a phone", () => {
		withWindow({ innerWidth: 412 });
		expect(trackLabelsColumnWidth()).toBe(PHONE_TRACK_LABELS_COLUMN_WIDTH_PX);
		withWindow({ innerWidth: 1280 });
		expect(trackLabelsColumnWidth()).toBe(TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX);
	});

	test("a phone held sideways keeps the phone layout: a short touch screen counts, not only a narrow one", () => {
		expect(PHONE_LAYOUT_QUERY).toBe("(max-width: 767px), (pointer: coarse) and (max-height: 499px)");
		withWindow({ innerWidth: 915, matchMedia: (media: string) => ({ matches: media === PHONE_LAYOUT_QUERY }) });
		expect(trackLabelsColumnWidth()).toBe(PHONE_TRACK_LABELS_COLUMN_WIDTH_PX);
		withWindow({ innerWidth: 500, matchMedia: () => ({ matches: false }) });
		expect(trackLabelsColumnWidth()).toBe(TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX);
	});
});
