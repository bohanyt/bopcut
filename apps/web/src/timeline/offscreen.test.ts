import { describe, expect, test } from "bun:test";
import { boxInView, clipEdgeOutOfView, scrollToEdge, scrollToShow } from "./offscreen";

const view = { scrollLeft: 1000, scrollTop: 0, width: 800, height: 200 };
const content = { width: 5000, height: 600 };

describe("what is out of the timeline's view", () => {
	test("a box shows when any part of it is in view; the playhead only counts across", () => {
		expect(boxInView({ left: 900, right: 1100, top: 10, bottom: 50 }, view)).toBe(true);
		expect(boxInView({ left: 100, right: 300, top: 10, bottom: 50 }, view)).toBe(false);
		expect(boxInView({ left: 1200, right: 1300, top: 300, bottom: 350 }, view)).toBe(false);
		expect(boxInView({ left: 1200, right: 1300, top: 300, bottom: 350 }, view, { horizontalOnly: true })).toBe(true);
		expect(boxInView({ left: 1800, right: 1800, top: 0, bottom: 0 }, view, { horizontalOnly: true })).toBe(true);
		expect(boxInView({ left: 1801, right: 1801, top: 0, bottom: 0 }, view, { horizontalOnly: true })).toBe(false);
	});

	test("showing a clip centres it across and brings its track in down; an axis already in view stays", () => {
		expect(scrollToShow({ left: 3000, right: 3200, top: 20, bottom: 80 }, view, content)).toEqual({ left: 2700, top: 0 });
		expect(scrollToShow({ left: 1200, right: 1300, top: 400, bottom: 460 }, view, content)).toEqual({ left: 1000, top: 264 });
		expect(scrollToShow({ left: 1200, right: 1300, top: 400, bottom: 460 }, { ...view, scrollTop: 500 }, content)).toEqual({ left: 1000, top: 396 });
	});

	test("a clip longer than the view starts near the left; the scroll stays inside the content", () => {
		expect(scrollToShow({ left: 3000, right: 4500, top: 20, bottom: 80 }, view, content)).toEqual({ left: 2920, top: 0 });
		expect(scrollToShow({ left: 50, right: 100, top: 20, bottom: 80 }, view, content)).toEqual({ left: 0, top: 0 });
		expect(scrollToShow({ left: 4950, right: 5000, top: 20, bottom: 80 }, view, content)).toEqual({ left: 4200, top: 0 });
	});
});

describe("a selected clip's trim edges on a narrow timeline (#1168)", () => {
	test("a clip wider than the view whose start shows offers its end, then its start; both in view, nothing", () => {
		// The phone case: a 3 s clip from 0 to about 840 px in a view about 300 px wide.
		const phone = { scrollLeft: 0, scrollTop: 0, width: 300, height: 200 };
		const clip = { left: 0, right: 840, top: 20, bottom: 80 };
		expect(clipEdgeOutOfView(clip, phone)).toBe("end");
		const atEnd = scrollToEdge(clip, "end", phone, { width: 1200, height: 200 });
		expect(atEnd).toEqual({ left: 570, top: 0 });
		expect(clipEdgeOutOfView(clip, { ...phone, scrollLeft: atEnd.left })).toBe("start");
		expect(scrollToEdge(clip, "start", { ...phone, scrollLeft: atEnd.left }, { width: 1200, height: 200 })).toEqual({ left: 0, top: 0 });
		// Both edges out (the clip spans the view): the end first.
		expect(clipEdgeOutOfView(clip, { ...phone, scrollLeft: 200 })).toBe("end");
		expect(clipEdgeOutOfView({ left: 10, right: 290, top: 20, bottom: 80 }, phone)).toBeNull();
		expect(clipEdgeOutOfView({ left: 0, right: 300, top: 20, bottom: 80 }, phone)).toBeNull();
	});

	test("a clip that fits the view but is cut by its side is shown whole; one out of view across is left to Show selection", () => {
		expect(clipEdgeOutOfView({ left: 1700, right: 1900, top: 20, bottom: 80 }, view)).toBe("whole");
		expect(scrollToEdge({ left: 1700, right: 1900, top: 20, bottom: 80 }, "whole", view, content)).toEqual({ left: 1400, top: 0 });
		expect(clipEdgeOutOfView({ left: 900, right: 1100, top: 20, bottom: 80 }, view)).toBe("whole");
		expect(clipEdgeOutOfView({ left: 3000, right: 3200, top: 20, bottom: 80 }, view)).toBeNull();
	});

	test("the trim row scrolled up out of view, its keyframe lanes still showing, is shown whole", () => {
		// The clip's own row is 300–350; its lanes below it are in view, so Show selection is not offered.
		const row = { left: 1200, right: 1300, top: 300, bottom: 350 };
		const below = { ...view, scrollTop: 360 };
		expect(boxInView({ ...row, bottom: 600 }, below)).toBe(true);
		expect(clipEdgeOutOfView(row, below)).toBe("whole");
		expect(scrollToEdge(row, "whole", below, content)).toEqual({ left: 850, top: 296 });
	});

	test("the edge stays inside the content; the clip's row comes in down, clear of the buttons over the bottom", () => {
		expect(scrollToEdge({ left: 4000, right: 4990, top: 20, bottom: 80 }, "end", { ...view, scrollLeft: 3900 }, content)).toEqual({ left: 4200, top: 0 });
		expect(scrollToEdge({ left: 1500, right: 2600, top: 150, bottom: 260 }, "end", view, content)).toEqual({ left: 1880, top: 64 });
		// A row in view but low, where the buttons sit: it moves up above them.
		expect(scrollToEdge({ left: 1500, right: 2600, top: 130, bottom: 190 }, "end", view, content, { bottomInset: 52 })).toEqual({ left: 1880, top: 46 });
		expect(scrollToEdge({ left: 1500, right: 2600, top: 20, bottom: 80 }, "end", view, content, { bottomInset: 52 })).toEqual({ left: 1880, top: 0 });
	});
});

describe("the timeline offers the way back", () => {
	test("Show playhead and Show selection sit over the tracks; a restored view and a note jump reveal the playhead", async () => {
		const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text();
		expect(await read("./components/index.tsx")).toContain("<OffscreenJumps");
		const jumps = await read("./components/offscreen-jumps.tsx");
		expect(jumps).toContain('t("timeline.showPlayhead")');
		expect(jumps).toContain('"timeline.showSelection"');
		expect(jumps).toContain('"timeline.showClipEnd"');
		expect(jumps).toContain('"timeline.showClipStart"');
		expect(await read("./hooks/use-timeline-zoom.ts")).toContain("onScrollRestored: () => requestAnimationFrame(() => editor.playback.revealPlayhead())");
		expect(await read("./controllers/zoom-controller.ts")).toContain("this.config.onScrollRestored?.();");
		expect(await read("../project/playhead-memory.ts")).toContain("editor.playback.revealPlayhead();");
		expect(await read("./bookmarks/components/notes-list.tsx")).toContain("editor.playback.revealPlayhead();");
	});
});
