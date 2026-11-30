import { expect, test } from "bun:test";

test("a clip with keyframes has a visible, focusable button for its lanes, 32 px on touch, that never drags the clip", async () => {
	const source = (await Bun.file(new URL("../components/timeline-element.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("{elementKeyframes.length > 0 && elementWidth >= KEYFRAME_TOGGLE_MIN_WIDTH_PX ? (");
	expect(source).toContain("aria-expanded={isExpanded}");
	expect(source).toContain('aria-label={t(isExpanded ? "timeline.collapseKeyframes" : "timeline.expandKeyframes")}');
	expect(source).toContain("pointer-coarse:size-8");
	expect(source).toContain("onPointerDown={(event) => event.stopPropagation()}");
	expect(source).toContain("onMouseDown={(event) => event.stopPropagation()}");
	expect(source).toContain("toggleElementExpanded(element.id);\n\t\t\t\t\t}}");
});
