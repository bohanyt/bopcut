import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { OfflineMark, isMediaOffline } = await import("./timeline-element");

const clip = (extra: Record<string, unknown>) => ({ id: "c", name: "c", startTime: 0, duration: 1, ...extra }) as unknown as TimelineElement;

test("a clip is offline when its media file is among the ones that could not be read (#1432)", () => {
	const video = clip({ type: "video", mediaId: "m1" });
	expect(isMediaOffline({ element: video, missing: [] })).toBe(false);
	expect(isMediaOffline({ element: video, missing: [{ id: "m2" }] })).toBe(false);
	expect(isMediaOffline({ element: video, missing: [{ id: "m2" }, { id: "m1" }] })).toBe(true);
	expect(isMediaOffline({ element: clip({ type: "audio", mediaId: "m1" }), missing: [{ id: "m1" }] })).toBe(true);
	// Clips without a media file never are.
	expect(isMediaOffline({ element: clip({ type: "text", content: "m1" }), missing: [{ id: "m1" }] })).toBe(false);
});

test("an offline clip is striped and named, takes no pointer, and drops its label when narrow (#1432)", () => {
	const wide = renderToStaticMarkup(<OfflineMark width={120} height={40} />);
	expect(wide).toContain('role="img"');
	expect(wide).toContain('aria-label="Media offline"');
	expect(wide).toContain("pointer-events-none");
	expect(wide).toContain("repeating-linear-gradient");
	expect(wide).toContain(">Media offline</span>");
	const narrow = renderToStaticMarkup(<OfflineMark width={30} height={40} />);
	expect(narrow).toContain('aria-label="Media offline"');
	expect(narrow).not.toContain("</span>");
});

test("the timeline draws the mark on offline clips and says why in the clip's tooltip (#1432)", async () => {
	const source = (await Bun.file(new URL("./timeline-element.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("const offline = useEditor((e) => isMediaOffline({ element, missing: e.media.getMissingMedia() }));");
	expect(source).toContain("{offline ? <OfflineMark width={elementWidth} height={baseTrackHeight} /> : null}");
	expect(source).toContain('offline ? t("timeline.mediaOfflineHint") : undefined');
	expect(source).toContain("title={clipTitle}");
});
