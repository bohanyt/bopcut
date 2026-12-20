import { expect, test } from "bun:test";
import type { SceneTracks } from "@/timeline";
import { cutTimes, markerTimes, stepToPoint } from "@/timeline/edit-points";
import { type MediaTime, roundFrameTime, TICKS_PER_SECOND } from "@/wasm";

const NTSC = { numerator: 30000, denominator: 1001 };
const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const clip = (id: string, start: number, duration: number) =>
	({ id, type: "video", name: id, mediaId: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0), params: {} }) as never;

/** 20 clips back to back on Main, of lengths that are not whole frames at 29.97 fps, and a title over two of them. */
function timeline(): SceneTracks {
	let at = 0;
	const main = Array.from({ length: 20 }, (_, index) => {
		const length = 0.7 + index * 0.113;
		const made = clip(`m${index}`, at, length);
		at += length;
		return made;
	});
	return {
		overlay: [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [clip("title", 1.234, 2.5)] }],
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
		audio: [],
	} as never;
}

function walk(points: readonly MediaTime[], from: MediaTime, direction: 1 | -1): MediaTime[] {
	const stops: MediaTime[] = [];
	for (let time: MediaTime | undefined = from; ; ) {
		time = stepToPoint({ points, time, direction });
		if (time === undefined) return stops;
		stops.push(time);
	}
}

test("at 29.97 fps Down stops on every cut, always on a whole frame, and Up comes back through the same ones", () => {
	const tracks = timeline();
	const points = cutTimes({ tracks, fps: NTSC });
	const edges = [...tracks.overlay, tracks.main].flatMap((track) => track.elements.flatMap((element) =>
		[element.startTime, (element.startTime + element.duration) as MediaTime])).map((time) => roundFrameTime({ time, fps: NTSC }));

	const down = walk(points, 0 as MediaTime, 1);
	// The 20 ends on Main (its clips are back to back from 0) and the title's two edges.
	expect(down).toHaveLength(22);
	for (const stop of down) expect(roundFrameTime({ time: stop, fps: NTSC })).toBe(stop);
	expect(new Set([0, ...down])).toEqual(new Set(edges));
	expect(down.every((stop, index) => index === 0 || stop > down[index - 1])).toBe(true);

	const up = walk(points, down[down.length - 1], -1);
	expect(up).toEqual([...down.slice(0, -1)].reverse().concat([0 as MediaTime]));
});

test("from between frames, the next cut is still the next one, never the one just passed", () => {
	const points = cutTimes({ tracks: timeline(), fps: NTSC });
	const second = points[2];
	expect(stepToPoint({ points, time: (second + 1) as MediaTime, direction: -1 })).toBe(second);
	expect(stepToPoint({ points, time: (second - 1) as MediaTime, direction: 1 })).toBe(second);
	expect(stepToPoint({ points, time: second, direction: 1 })).toBe(points[3]);
	expect(stepToPoint({ points, time: points[points.length - 1], direction: 1 })).toBeUndefined();
});

test("markers are visited in time order, on whole frames, whatever order they were added in", () => {
	const points = markerTimes({ bookmarks: [{ time: T(4.5) }, { time: T(1.01) }, { time: T(4.5) }], fps: NTSC });
	expect(points).toEqual([roundFrameTime({ time: T(1.01), fps: NTSC }), roundFrameTime({ time: T(4.5), fps: NTSC })]);
	expect(stepToPoint({ points, time: 0 as MediaTime, direction: 1 })).toBe(points[0]);
	expect(stepToPoint({ points, time: T(10), direction: -1 })).toBe(points[1]);
});
