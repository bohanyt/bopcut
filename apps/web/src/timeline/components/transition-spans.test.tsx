import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorCore } from "@/core";
import { LocaleProvider } from "@/i18n/provider";
import type { TransitionSpan } from "@/timeline/transition-link";
import { TICKS_PER_SECOND } from "@/wasm";
import { TransitionSpans } from "./transition-spans";

const span = (over: Partial<TransitionSpan>): TransitionSpan => ({
	clipId: "clip",
	trackId: "track",
	type: "crossfade",
	cut: 2 * TICKS_PER_SECOND,
	start: 2 * TICKS_PER_SECOND,
	end: 3 * TICKS_PER_SECOND,
	duration: TICKS_PER_SECOND,
	easing: "linear",
	...over,
} as TransitionSpan);

// Rendering reaches for the editor: leave none behind for other tests.
afterEach(() => EditorCore.reset());

const render = ({ spans, editable = true }: { spans: TransitionSpan[]; editable?: boolean }) =>
	renderToStaticMarkup(<LocaleProvider initialLocale="en"><TransitionSpans spans={spans} zoomLevel={1} editable={editable} pickable={new Set(spans.map(({ clipId }) => clipId))} /></LocaleProvider>);

test("the length handles of a transition keep a finger's drag from scrolling the timeline", () => {
	const html = render({ spans: [span({})] });
	const handles = html.match(/<div[^>]*data-transition-handle="[^"]*"[^>]*>/g) ?? [];
	expect(handles).toHaveLength(1);
	expect(handles[0]).toContain("touch-none");
	expect(handles[0]).toContain("pointer-coarse:w-3");

	const flash = render({ spans: [span({ type: "flash", start: 1.5 * TICKS_PER_SECOND, end: 2.5 * TICKS_PER_SECOND })] });
	const both = flash.match(/<div[^>]*data-transition-handle="[^"]*"[^>]*>/g) ?? [];
	expect(both).toHaveLength(2);
	expect(both.every((handle) => handle.includes("touch-none"))).toBe(true);

	expect(render({ spans: [span({})], editable: false })).not.toContain("data-transition-handle");
});

test("a block shows its kind's icon from 28 px wide, and its name from 56 px", () => {
	// 50 px a second at zoom 1.
	const at = (seconds: number) => render({ spans: [span({ end: (2 + seconds) * TICKS_PER_SECOND, duration: seconds * TICKS_PER_SECOND })] });
	expect(at(1.2)).toContain('data-transition-label="name"');
	expect(at(1.2)).toContain(">Crossfade</span>");
	expect(at(0.8)).toContain('data-transition-label="icon"');
	expect(at(0.8)).not.toContain(">Crossfade</span>");
	expect(at(0.4)).not.toContain("data-transition-label");
});
