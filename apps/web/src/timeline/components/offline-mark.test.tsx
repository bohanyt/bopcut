import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { TScene, TimelineElement } from "@/timeline";
import { createTranslator } from "@/i18n/translate";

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

test("a compound clip is offline when a clip inside it is, at any depth (#1432)", () => {
	const scene = (id: string, elements: Record<string, unknown>[]) =>
		({ id, tracks: { main: { elements: [] }, overlay: [{ elements }], audio: [] } }) as unknown as TScene;
	const scenes = [
		scene("outer", [{ type: "text", content: "hi" }, { type: "compound", sceneId: "inner" }]),
		scene("inner", [{ type: "video", mediaId: "m1" }]),
		// A compound that holds itself does not loop.
		scene("loop", [{ type: "compound", sceneId: "loop" }]),
	];
	const compound = (sceneId: string) => clip({ type: "compound", sceneId });
	expect(isMediaOffline({ element: compound("outer"), missing: [{ id: "m1" }], scenes })).toBe(true);
	expect(isMediaOffline({ element: compound("inner"), missing: [{ id: "m2" }], scenes })).toBe(false);
	expect(isMediaOffline({ element: compound("loop"), missing: [{ id: "m1" }], scenes })).toBe(false);
	expect(isMediaOffline({ element: compound("gone"), missing: [{ id: "m1" }], scenes })).toBe(false);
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
	// Dimmed with a hidden clip, a hidden track or a drop target.
	expect(wide).not.toContain("opacity-50");
	expect(renderToStaticMarkup(<OfflineMark width={120} height={40} dimmed />)).toContain("opacity-50");
	expect(createTranslator("id")("timeline.mediaOffline")).toBe("Media hilang");
	expect(createTranslator("id")("timeline.mediaOfflineHint")).toContain("Tautkan ulang media");
});

test("the timeline draws the mark on offline clips and says why in the clip's tooltip (#1432)", async () => {
	const source = (await Bun.file(new URL("./timeline-element.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("const offline = useMediaOffline(element);");
	// Asked again only when the media change (and the scenes, for a compound clip).
	expect(source).toContain("const stopMedia = media.subscribe(listener);");
	expect(source).toContain("const stopScenes = compound ? scenes.subscribe(listener) : undefined;");
	expect(source).toContain("{offline ? <OfflineMark width={elementWidth} height={baseTrackHeight} dimmed={isClipDimmed({ element: displayElement, track, isDropTarget })} /> : null}");
	expect(source).toContain('offline ? t("timeline.mediaOfflineHint") : undefined');
	expect(source).toContain("title={clipTitle}");
});
