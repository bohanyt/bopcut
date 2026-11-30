import { expect, test } from "bun:test";
import { isNarrowPreview } from "./toolbar-layout";

test("a narrow preview gets the wrapping toolbar, a wide one keeps three columns", async () => {
	// Measured preview widths: a 760 px window (359 px), 1024 px (491 px), 1600 px (779 px). Not measured yet: 0.
	expect([359, 491, 779, 0].map(isNarrowPreview)).toEqual([true, true, false, false]);
	const preview = await Bun.file(new URL("./components/index.tsx", import.meta.url)).text();
	expect(preview).toContain("compact={fitRenderToViewport || isNarrowPreview(viewportSize.width)}");
	const toolbar = await Bun.file(new URL("./components/toolbar.tsx", import.meta.url)).text();
	expect(toolbar).toContain('"ml-auto justify-self-end flex flex-wrap items-center justify-end gap-2.5"');
});
