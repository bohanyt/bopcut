import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { rechunkTargets } = await import("./rechunk-captions-menu");

const text = (id: string, extra: Record<string, unknown> = {}) =>
	({ id, type: "text", startTime: 0, duration: 1, params: {}, caption: { words: [], approximate: false }, ...extra }) as unknown as TimelineElement;

test("words per caption changes the selected captions of the track, or all of them, never locked ones (#1453)", () => {
	const track = { id: "subs", elements: [text("a"), text("b"), text("c"), text("locked", { locked: true }), text("title", { caption: undefined })] };
	const ids = (selected: { trackId: string; elementId: string }[], element = track.elements[0]) =>
		rechunkTargets({ element, track, selected }).map(({ id }) => id);
	// One caption clicked: every caption of the track (not a plain text, not a locked one).
	expect(ids([{ trackId: "subs", elementId: "a" }])).toEqual(["a", "b", "c"]);
	// Several selected, the clicked one among them: those.
	expect(ids([{ trackId: "subs", elementId: "a" }, { trackId: "subs", elementId: "b" }, { trackId: "other", elementId: "c" }])).toEqual(["a", "b"]);
	// Clicked outside the selection: the whole track again.
	expect(ids([{ trackId: "subs", elementId: "b" }, { trackId: "subs", elementId: "c" }])).toEqual(["a", "b", "c"]);
	// A locked track offers none.
	expect(rechunkTargets({ element: track.elements[0], track: { ...track, locked: true }, selected: [] })).toEqual([]);
});

test("the new captions replace the old ones as one Undo step, selected, and a failure changes nothing (#1453)", async () => {
	const source = (await Bun.file(new URL("./rechunk-captions-menu.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("new TracksSnapshotCommand({\n\t\t\t\tbefore, after, ripples: false,\n\t\t\t\tselectedElements: result.added.map(({ id }) => ({ trackId: track.id, elementId: id })),");
	expect(source).toContain('rechunk(count).catch(() => toast.error(t("captions.rechunkFailed")));');
	// Done by a person: an agent caption marks the change as the human's, and transition parts follow.
	expect(source).toContain("human: !editor.command.isAgent,");
	expect(source).toContain("const { tracks: after, ...result } = rechunkTrack({");
	expect(source).toContain("WORDS_PER_CAPTION_CHOICES.map((count) => (");
});
