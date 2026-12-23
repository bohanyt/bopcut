import { expect, test } from "bun:test";
import { isNarrowPreview, STACKED_TOOLBAR_WIDTH } from "./toolbar-layout";

test("a narrow preview gets the wrapping toolbar, a wide one keeps three columns", async () => {
	// Measured preview widths: a 760 px window (359 px), 1024 px (491 px), 1600 px (779 px). Not measured yet: 0.
	expect([359, 491, 779, 0].map((width) => isNarrowPreview(width))).toEqual([true, true, false, false]);
	// Premiere Pro's and Filmora's controls are in two rows and fit in the 1024 px window's preview.
	expect([359, 491, 0].map((width) => isNarrowPreview(width, STACKED_TOOLBAR_WIDTH))).toEqual([true, false, false]);
	const preview = await Bun.file(new URL("./components/index.tsx", import.meta.url)).text();
	expect(preview).toContain("compact={fitRenderToViewport || isNarrowPreview(viewportSize.width)}");
	const toolbar = await Bun.file(new URL("./components/toolbar.tsx", import.meta.url)).text();
	expect(toolbar).toContain('"ml-auto justify-self-end flex flex-wrap items-center justify-end gap-2.5"');
});

test("on touch screens the preview toolbar's controls are at least 32 px; a mouse keeps the compact look", async () => {
	const toolbar = await Bun.file(new URL("./components/toolbar.tsx", import.meta.url)).text();
	const area = await Bun.file(new URL("./components/bookmark-area.tsx", import.meta.url)).text();
	expect(toolbar).toContain('export const TOUCH_TARGET = "pointer-coarse:size-9";');
	// In every style: fullscreen, play/pause, the buttons beside it, the More menu and the angles of a multicam clip, the hand tool, and both menus.
	expect(toolbar.match(/className=\{TOUCH_TARGET\}/g)).toHaveLength(5);
	expect(toolbar).toContain("className={cn(TOUCH_TARGET, handTool && \"text-primary\")}");
	expect(toolbar.match(/TOUCH_SELECT/g)).toHaveLength(3);
	expect(area).toContain('className="pointer-coarse:size-9"');
});
