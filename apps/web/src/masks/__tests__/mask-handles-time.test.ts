import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { SceneTracks } from "@/timeline";
import { video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
const { selectedClipHasMasks } = await import("@/masks/use-mask-handles");

test("mask handles follow the playhead only for a selected clip with masks", () => {
	const plain = video("plain", 0, 4);
	const masked = { ...video("masked", 4, 4), masks: [{ id: "m", type: "rectangle", params: {} }] };
	const tracks = { main: { id: "main", type: "video", elements: [plain, masked] }, overlay: [], audio: [] } as unknown as SceneTracks;
	expect(selectedClipHasMasks(tracks, null)).toBe(false);
	expect(selectedClipHasMasks(tracks, { trackId: "main", elementId: "plain" })).toBe(false);
	expect(selectedClipHasMasks(tracks, { trackId: "main", elementId: "masked" })).toBe(true);
	expect(selectedClipHasMasks(tracks, { trackId: "other", elementId: "masked" })).toBe(false);
	// The playhead subscription asks it first: a clip without masks does not render on every frame.
	const source = readFileSync(new URL("../use-mask-handles.ts", import.meta.url), "utf8");
	expect(source).toContain("useEditor((e) => selectedHasMasks ? e.playback.getCurrentTime() : null)");
});
