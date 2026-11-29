import { describe, expect, mock, test } from "bun:test";
import type { Bookmark, SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { noteOutdatedReasons } = await import("./outdated");
const { snapshotNotes } = await import("@/agent/notes");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const clip = (id: string, start: number, duration: number, mediaId?: string) =>
	({ id, type: mediaId ? "audio" : "text", name: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0), params: {}, ...(mediaId && { mediaId, sourceType: "upload" }) }) as unknown as TimelineElement;
const tracks = (elements: TimelineElement[]): SceneTracks => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	overlay: [],
	audio: [{ id: "voice", name: "Voice", type: "audio", muted: false, elements }],
}) as unknown as SceneTracks;
const NOTE_TIME = "2026-11-28T13:27:00.000Z";
const note = (extra: Partial<Bookmark> = {}): Bookmark => ({ id: "n1", time: T(10), duration: T(2), note: "This part is unclear", author: "user", createdAt: NOTE_TIME, ...extra }) as Bookmark;
const mediaTimes: Record<string, number> = { "old-voice": Date.parse("2026-11-27T10:00:00Z"), "new-take": Date.parse("2026-11-29T07:30:00Z") };
const mediaTime = (id: string) => mediaTimes[id];

describe("notes that may be outdated", () => {
	test("a note on unchanged clips is not marked", () => {
		expect(noteOutdatedReasons({ bookmark: note({ elementIds: ["voice-1"] }), tracks: tracks([clip("voice-1", 9, 4, "old-voice")]), mediaTime })).toEqual([]);
	});

	test("the clip it points to is gone", () => {
		expect(noteOutdatedReasons({ bookmark: note({ elementIds: ["voice-1"] }), tracks: tracks([clip("other", 9, 4, "old-voice")]), mediaTime })).toEqual(["elementsGone"]);
	});

	test("a recording made after the note now plays under it", () => {
		expect(noteOutdatedReasons({ bookmark: note(), tracks: tracks([clip("take", 8, 5, "new-take")]), mediaTime })).toEqual(["newerMedia"]);
		// Media without a known time is not guessed at.
		expect(noteOutdatedReasons({ bookmark: note(), tracks: tracks([clip("take", 8, 5, "unknown")]), mediaTime })).toEqual([]);
	});

	test("nothing plays where the note is any more", () => {
		expect(noteOutdatedReasons({ bookmark: note(), tracks: tracks([clip("later", 20, 2, "old-voice")]), mediaTime })).toEqual(["emptySpan"]);
	});

	test("resolved notes and bookmarks without text are never marked", () => {
		expect(noteOutdatedReasons({ bookmark: note({ resolved: true, elementIds: ["gone"] }), tracks: tracks([]), mediaTime })).toEqual([]);
		expect(noteOutdatedReasons({ bookmark: note({ note: "  " }), tracks: tracks([]), mediaTime })).toEqual([]);
	});

	test("agents see the reasons in the snapshot", () => {
		const scene = {
			id: "root", name: "root", isMain: true, createdAt: new Date(0), updatedAt: new Date(0),
			tracks: tracks([clip("take", 8, 5, "new-take")]),
			bookmarks: [note(), note({ id: "n2", time: T(8.5), duration: T(1), note: "Fresh note", createdAt: "2026-11-29T09:00:00Z" })],
		} as unknown as TScene;
		const media = [{ id: "new-take", file: { lastModified: mediaTimes["new-take"] } }] as never;
		const notes = snapshotNotes(scene, [scene], { width: 1920, height: 1080 }, media);
		expect(notes.map((entry) => [entry.id, "outdated" in entry ? entry.outdated : undefined])).toEqual([["n1", ["newerMedia"]], ["n2", undefined]]);
	});

	test("the ruler shows them faded with the reason", async () => {
		const source = await Bun.file(new URL("./components/bookmarks.tsx", import.meta.url)).text();
		expect(source).toContain("data-outdated={outdated || undefined}");
		expect(source).toContain('t("bookmark.outdated")');
	});
});
