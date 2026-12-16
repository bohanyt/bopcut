import { expect, test } from "bun:test";
import { clipSpeed } from "@/retime/curve";
import { playedSource, type RampClip } from "@/retime/ramp";
import type { SpeedPoint } from "@/timeline/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";
import { dragPoint, nudgePoint, playheadSource, pointAt, playedPoints, pointsInView, rampFocus, rampPath, rateToY, secondsIntoClip, timeToX, viewOn, xToTime, zoomView } from "./speed-ramp-view";

const s = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const point = (seconds: number, rate: number, easing?: SpeedPoint["easing"]): SpeedPoint => ({ time: s(seconds), rate, ...(easing && { easing }) });
const view = { from: s(2), to: s(12) };

test("each doubling of speed is as high, and the graph's edges hold what is beyond them", () => {
	expect(rateToY(5)).toBe(0);
	expect(rateToY(0.1)).toBeCloseTo(1, 9);
	expect(rateToY(0.01)).toBe(1);
	expect(rateToY(0.5) - rateToY(1)).toBeCloseTo(rateToY(1) - rateToY(2), 9);
	expect(timeToX(view, s(7))).toBe(0.5);
	expect(timeToX(view, s(0))).toBe(0);
	expect(xToTime(view, 0.25)).toBe(s(4.5));
	expect(xToTime(view, 2)).toBe(s(12));
});

test("points a split left outside the clip are not shown, and the others keep their place", () => {
	const points = [point(0, 1), point(3, 0.5), point(12.01, 1), point(20, 1)];
	expect(playedPoints(points, view).map(({ index }) => index)).toEqual([1, 2]);
	expect(pointsInView(points, view, view).map(({ index }) => index)).toEqual([1, 2]);
	expect(pointsInView(points, view, { from: s(4), to: s(12) }).map(({ index }) => index)).toEqual([2]);
	expect(pointsInView(points, view, { from: s(4), to: s(8) })).toEqual([]);
	// The curve still follows the ones outside: nothing breaks when none is in view.
	const clip: RampClip = { trimStart: s(5), duration: s(1), retime: { rate: 1, points: [point(0, 1), point(20, 4)] } };
	const path = rampPath({ clip, view: playedSource(clip), height: 100 });
	expect(path).not.toContain("NaN");
	expect(path.startsWith("M0.0 ")).toBe(true);
});

test("the graph opens on a short ramp in a long clip, and zooms around a moment within the clip", () => {
	const minute = { from: 0, to: s(60) };
	// The flat ends of the clip are not part of what changes.
	const points = [point(0, 1), point(30, 1), point(30.5, 0.3), point(31, 1), point(60, 1)];
	expect(rampFocus(points, minute)).toEqual({ from: s(29.5), to: s(31.5) });
	expect(rampFocus([point(0, 1), point(60, 1)], minute)).toBeNull();
	expect(rampFocus([point(10, 1), point(40, 2)], minute)).toBeNull();
	expect(rampFocus([point(59.5, 1), point(60, 0.3)], minute)).toEqual({ from: s(59), to: s(60) });
	const closer = zoomView({ view: minute, played: minute, center: s(5), factor: 2 })!;
	expect(closer).toEqual({ from: 0, to: s(30) });
	expect(zoomView({ view: closer, played: minute, center: s(20), factor: 2 })).toEqual({ from: s(12.5), to: s(27.5) });
	expect(zoomView({ view: closer, played: minute, center: s(5), factor: 0.5 })).toBeNull();
	// The clip's end moved a little, then a trim took the view away.
	expect(viewOn({ from: s(55), to: s(60) }, { from: 0, to: s(59.9) })).toEqual({ from: s(55), to: s(59.9) });
	expect(viewOn({ from: s(55), to: s(60) }, { from: 0, to: s(20) })).toEqual({ from: 0, to: s(20) });
	expect(zoomView({ view: { from: 0, to: s(0.3) }, played: minute, center: 0, factor: 2 })).toEqual({ from: 0, to: s(0.25) });
});

test("a held speed ends in a step", () => {
	const clip: RampClip = { trimStart: 0, duration: 0, retime: { rate: 1, points: [point(0, 1, "hold"), point(5, 2)] } };
	clip.duration = clipSpeed(clip).clipAt(s(10));
	const path = rampPath({ clip, view: { from: 0, to: s(10) }, height: 100 });
	const [one, two] = [1, 2].map((rate) => (rateToY(rate) * 100).toFixed(1));
	expect(path).toContain(`L500.0 ${one} L500.0`);
	expect(path.endsWith(`L1000.0 ${two}`)).toBe(true);
});

test("the playhead's moment of the media follows the ramp, and is none off the clip", () => {
	const clip = { startTime: s(1), trimStart: s(3), duration: s(4), retime: { rate: 0.5 } };
	expect(playheadSource(clip, s(3))).toBe(s(4));
	expect(playheadSource(clip, s(0.5))).toBeNull();
	expect(playheadSource(clip, s(5.1))).toBeNull();
	expect(secondsIntoClip(clip, s(4))).toBeCloseTo(2, 9);
	expect(pointAt([point(1, 1), point(4, 1)], s(4.02))).toBe(1);
	expect(pointAt([point(1, 1)], s(2))).toBeNull();
});

test("a drag moves the moment and the speed, settles on 1x, the ends and the playhead, and Shift goes finely", () => {
	const drag = (dx: number, dy: number, extra: Partial<Parameters<typeof dragPoint>[0]> = {}) =>
		dragPoint({ start: point(7, 1), dx, dy, width: 200, height: 100, view, fine: false, ...extra });
	expect(drag(20, 0)).toEqual({ time: s(8), rate: 1 });
	expect(drag(0, 50).rate).toBeCloseTo(0.14, 2);
	expect(drag(0, -500).rate).toBe(5);
	expect(drag(0, 500).rate).toBe(0.1);
	expect(drag(0, 4).rate).toBe(1);
	expect(drag(-97, 0).time).toBe(s(2));
	expect(drag(999, 0).time).toBe(s(12));
	expect(drag(18, 0, { playhead: s(8) }).time).toBe(s(8));
	expect(drag(20, 4, { fine: true })).toEqual({ time: s(7.2), rate: 0.97 });
	// A typed speed below the graph stays through a sideways drag.
	expect(drag(20, 0, { start: point(7, 0.04) })).toEqual({ time: s(8), rate: 0.04 });
});

test("keys move a point; Shift+left and right and other keys stay the editor's", () => {
	const nudge = (key: string, shift = false, from = point(7, 1)) => nudgePoint({ point: from, key, shift, view });
	expect(nudge("ArrowRight")).toEqual({ time: s(7.1) });
	expect(nudge("ArrowLeft", false, point(2, 1))).toEqual({ time: s(2) });
	expect(nudge("ArrowUp")).toEqual({ rate: 1.05 });
	expect(nudge("ArrowDown", true)).toEqual({ rate: 0.75 });
	expect(nudge("ArrowDown", false, point(7, 0.02))).toEqual({ rate: 0.01 });
	expect(nudge("ArrowUp", false, point(7, 5))).toEqual({ rate: 5 });
	expect(nudge("ArrowRight", true)).toBeNull();
	expect(nudge("Home")).toBeNull();
});
