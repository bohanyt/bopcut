import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "@/i18n/translate";
import { LocaleProvider } from "@/i18n/provider";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { ResizeHandle, transitionPartLabel } = await import("./timeline-element");

const part = (over: Partial<TimelineElement>) => ({ id: "part", type: "video", name: "clip", ...over }) as TimelineElement;

test("a transition part is named after its transition, not after the clip it copies", () => {
	const en = createTranslator("en");
	const id = createTranslator("id");
	expect(transitionPartLabel({ element: part({ transitionOf: "b", agentId: "b~crossfade" }), t: en })).toBe("Transition · Crossfade");
	expect(transitionPartLabel({ element: part({ transitionOf: "b", agentId: "b~slide-left" }), t: en })).toBe("Transition · Slide left");
	expect(transitionPartLabel({ element: part({ transitionOf: "b", agentId: "b~dip" }), t: id })).toBe(`Transisi · ${id("transitionMenu.dip")}`);
	// A part whose agentId does not say its kind still reads as a transition.
	expect(transitionPartLabel({ element: part({ transitionOf: "b" }), t: en })).toBe("Transition");
	expect(transitionPartLabel({ element: part({ transitionOf: "b" }), t: id })).toBe("Transisi");
});

const handle = ({ locked }: { locked?: boolean }) => renderToStaticMarkup(
	<LocaleProvider initialLocale="en">
		<ResizeHandle side="left" element={part({})} height={44} locked={locked} onResizeStart={() => {}} />
	</LocaleProvider>,
);

test("a selected clip's trim handles show a grip you can see, inside the same hit area", () => {
	const html = handle({});
	const button = html.match(/<button[^>]*>/)?.[0] ?? "";
	expect(button).toContain('aria-label="Left resize handle"');
	// The hit area stays as wide as before: 8 px, 20 px for a finger.
	expect(button).toMatch(/class="[^"]*\bw-2\b[^"]*\bpointer-coarse:w-5\b/);
	const grip = html.match(/<span[^>]*data-trim-grip[^>]*>/)?.[0] ?? "";
	expect(grip).toContain('aria-hidden="true"');
	expect(grip).toContain("bg-white");
	expect(grip).toContain("pointer-events-none");
});

test("a locked clip shows no grip, since it refuses the trim; its edge still answers a drag with why", () => {
	const html = handle({ locked: true });
	expect(html).toContain('aria-label="Left resize handle"');
	expect(html).not.toContain("data-trim-grip");
});
