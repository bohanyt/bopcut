import { describe, expect, test } from "bun:test";
import { boxInView, scrollToShow } from "./offscreen";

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

describe("the timeline offers the way back", () => {
	test("Show playhead and Show selection sit over the tracks; a restored view and a note jump reveal the playhead", async () => {
		const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text();
		expect(await read("./components/index.tsx")).toContain("<OffscreenJumps");
		const jumps = await read("./components/offscreen-jumps.tsx");
		expect(jumps).toContain('t("timeline.showPlayhead")');
		expect(jumps).toContain('t("timeline.showSelection")');
		expect(await read("./hooks/use-timeline-zoom.ts")).toContain("onScrollRestored: () => requestAnimationFrame(() => editor.playback.revealPlayhead())");
		expect(await read("./controllers/zoom-controller.ts")).toContain("this.config.onScrollRestored?.();");
		expect(await read("../project/playhead-memory.ts")).toContain("editor.playback.revealPlayhead();");
		expect(await read("./bookmarks/components/notes-list.tsx")).toContain("editor.playback.revealPlayhead();");
	});
});
