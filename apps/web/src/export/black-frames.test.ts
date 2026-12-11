import { describe, expect, mock, test } from "bun:test";
import { fixture, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { CompoundElement } from "@/timeline/types";
import { BLACK_LEVEL, UnexpectedBlackFrames, isBlackFrame, sampleEvery, watchBlackRuns } from "./black-frames";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
const { pictureSpans } = await import("@/services/renderer/scene-builder");

const sorted = (spans: Array<[number, number]>) => [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const pixels = (...values: number[]) => Uint8ClampedArray.from(values.flatMap((value) => [value, value, value, 255]));

describe("black frames", () => {
	test("a frame is black when no pixel of its small copy is lit", () => {
		expect(isBlackFrame(pixels(0, 0, BLACK_LEVEL))).toBe(true);
		expect(isBlackFrame(pixels(0, 0, BLACK_LEVEL + 1))).toBe(false);
		// One lit channel is enough (a dark red title on black).
		expect(isBlackFrame(Uint8ClampedArray.from([0, 0, 0, 255, 40, 0, 0, 255]))).toBe(false);
		expect(isBlackFrame(new Uint8ClampedArray())).toBe(false);
	});

	test("a run stops the export only when black lasts where a picture should show", () => {
		const watch = watchBlackRuns(3);
		expect(watch(0, false, true)).toBeNull();
		// Black where nothing should show (a gap, a fade over nothing) never counts.
		expect(watch(1, true, false)).toBeNull();
		expect(watch(5, true, false)).toBeNull();
		expect(watch(11.33, true, true)).toBeNull();
		expect(watch(13, true, true)).toBeNull();
		expect(watch(14.33, true, true)).toEqual({ from: 11.33, to: 14.33 });
		// A lit frame ends the run.
		const again = watchBlackRuns(3);
		again(1, true, true);
		again(3, false, true);
		expect(again(4.5, true, true)).toBeNull();
		expect(again(7.5, true, true)).toEqual({ from: 4.5, to: 7.5 });
		// Once the device was seen to still draw, the run starts over and the next one must last twice as long.
		again.reset();
		expect(again(8, true, true)).toBeNull();
		expect(again(13.5, true, true)).toBeNull();
		expect(again(14, true, true)).toEqual({ from: 8, to: 14 });
		again.reset();
		expect(again(14.5, true, true)).toBeNull();
		expect(again(26.5, true, true)).toEqual({ from: 14.5, to: 26.5 });
		// At most `maxSeconds` apart.
		for (let n = 0; n < 5; n++) again.reset();
		expect(again(27, true, true)).toBeNull();
		expect(again(57, true, true)).toEqual({ from: 27, to: 57 });
		// A lit frame brings the wait back to the first.
		again.reset();
		again(58, false, true);
		expect(again(59, true, true)).toBeNull();
		expect(again(62, true, true)).toEqual({ from: 59, to: 62 });
		expect(new UnexpectedBlackFrames(11.33).message).toContain("black from 11.33 s");
		expect([sampleEvery(30), sampleEvery(24), sampleEvery(1)]).toEqual([15, 12, 1]);
	});

	test("a picture should show where a video, image, sticker or text clip is on a visible track", () => {
		const [main] = fixture();
		// Video 0–10 s on the main track, text 2–5 s; the rectangle (a shape) is left out.
		expect(sorted(pictureSpans({ tracks: main.tracks, scenes: [main], duration: t(10) }))).toEqual([[t(0), t(10)], [t(2), t(5)]]);
		// A hidden track shows nothing.
		const hidden = { ...main.tracks, main: { ...main.tracks.main, hidden: true } };
		expect(pictureSpans({ tracks: hidden, scenes: [main], duration: t(10) })).toEqual([[t(2), t(5)]]);
	});

	test("a compound's clips count in root time", () => {
		const inner = scene("inner", {
			overlay: [],
			main: { id: "i-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("clip", 0, 4)] },
			audio: [],
		});
		// The compound starts at 3 s and skips its first second: the clip shows from 3 s to 6 s.
		const compound = { id: "c", type: "compound", name: "c", sceneId: "inner", startTime: t(3), duration: t(5), trimStart: t(1), trimEnd: t(0), params: {} } as unknown as CompoundElement;
		const root = scene("main", {
			overlay: [],
			main: { id: "m", name: "Main", type: "video", muted: false, hidden: false, elements: [compound as never] },
			audio: [],
		});
		expect(pictureSpans({ tracks: root.tracks, scenes: [root, inner], duration: t(10) })).toEqual([[t(3), t(6)]]);
	});
});
