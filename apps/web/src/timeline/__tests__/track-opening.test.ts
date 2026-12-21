import { describe, expect, test } from "bun:test";
import type { TimelineTrack } from "@/timeline";
import { openingScrollTop } from "@/timeline/hooks/use-initial-track-scroll";
import { hasOnlyPictures } from "@/timeline/track-capabilities";

describe("where a timeline too tall for its view opens", () => {
	test("with Main in the middle, as far as there is something to scroll to", () => {
		const main = { top: 600, height: 60 };
		expect(openingScrollTop({ content: 1200, view: 300, main })).toBe(480);
		// Little below Main: the bottom, as there is nothing to see under it.
		expect(openingScrollTop({ content: 700, view: 300, main })).toBe(400);
		expect(openingScrollTop({ content: 1200, view: 300, main: { top: 40, height: 60 } })).toBe(0);
		// Main shows from the top: nothing above it is scrolled away.
		expect(openingScrollTop({ content: 1200, view: 500, main: { top: 400, height: 60 } })).toBe(0);
		expect(openingScrollTop({ content: 1200, view: 459, main: { top: 400, height: 60 } })).toBeGreaterThan(0);
		// All of it fits.
		expect(openingScrollTop({ content: 300, view: 300, main })).toBe(0);
	});
});

describe("a track of pictures and 3D models only", () => {
	const track = (type: TimelineTrack["type"], ...types: string[]) => ({ type, elements: types.map((each) => ({ type: each })) }) as unknown as TimelineTrack;
	test("has nothing to mute", () => {
		expect(hasOnlyPictures(track("video", "image", "image"))).toBe(true);
		expect(hasOnlyPictures(track("video", "image", "video"))).toBe(false);
		expect(hasOnlyPictures(track("video", "compound"))).toBe(false);
		expect(hasOnlyPictures(track("audio", "audio"))).toBe(false);
		// Empty: a video put there may be heard.
		expect(hasOnlyPictures(track("video"))).toBe(false);
	});
});
