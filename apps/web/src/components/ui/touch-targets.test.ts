import { expect, test } from "bun:test";
import { buttonVariants } from "./button";

const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text();

test("on touch screens the shared controls reach 36 px or take touches around them; a mouse keeps the compact look", async () => {
	// Buttons: small and icon buttons grow; text buttons (icons, links) keep their size and get an invisible hit area.
	expect(buttonVariants({ size: "sm" })).toContain("pointer-coarse:h-9");
	expect(buttonVariants({ size: "icon" })).toContain("pointer-coarse:size-9");
	const text = buttonVariants({ variant: "text", size: "text" });
	expect(text).toContain("pointer-coarse:after:-inset-2.5");
	expect(text).not.toMatch(/pointer-coarse:(?:p|m|size|h|w)-/);
	// The desktop sizes are unchanged.
	expect(buttonVariants({ size: "sm" })).toContain("h-7 ");
	expect(buttonVariants({ size: "icon" })).toContain("size-7 ");
	expect(await read("./tabs.tsx")).toContain("h-6.5 pointer-coarse:h-9");
	expect(await read("./number-field.tsx")).toContain("h-7 pointer-coarse:h-9");
	expect(await read("./switch.tsx")).toContain("pointer-coarse:after:-inset-2");
	expect(await read("./checkbox.tsx")).toContain("pointer-coarse:after:-inset-2.5");
	expect(await read("./radio-group.tsx")).toContain("pointer-coarse:after:-inset-2.5");
	expect(await read("./split-button.tsx")).toContain("h-7 pointer-coarse:h-9");
	// The arrow beside the timeline's Split is narrow with a mouse, full width on touch.
	expect(await Bun.file(new URL("../../timeline/components/timeline-toolbar.tsx", import.meta.url)).text()).toContain("w-6 pointer-coarse:w-9");
	// The containers that hold them make room, and a text button placed absolute stays absolute.
	expect(await read("../../timeline/components/timeline-toolbar.tsx")).toContain("h-10 pointer-coarse:h-12");
	expect(await read("../../timeline/bookmarks/components/bookmarks.tsx")).toContain("absolute pointer-coarse:absolute");
	expect(await read("../../text/components/caption-properties.tsx")).toContain("h-7 pointer-coarse:h-9 min-w-40");
});
