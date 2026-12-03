import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { readClipTransition, setClipTransition, withoutClipTransition } = await import("./clip-transition");
const { upsertAgentKeyframe } = await import("./compound-content");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number) =>
	({ id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {} }) as unknown as TimelineElement;
const scenesWith = (main: TimelineElement[]): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const canvas = { width: 1080, height: 1920 };
const fps = { numerator: 30, denominator: 1 };
const set = (scenes: TScene[], type: "flash" | "dip" | "crossfade" | "slide-left", duration = 0.5, easing: "linear" | "ease-in-out" = "linear") =>
	setClipTransition({ scenes, sceneId: "main", elementId: "B", type, duration, easing, canvas, fps });
const tracksOf = (result: ReturnType<typeof set>) => {
	if ("error" in result) throw new Error(result.error);
	return result.tracks;
};
const withTracks = (tracks: SceneTracks): TScene[] => [{ ...scenesWith([])[0], tracks }];
const positionKeys = (element: TimelineElement | undefined) =>
	((element?.animations?.["transform.positionX"] as { keys?: { time: number; value: number }[] } | undefined)?.keys ?? []).map((k) => [k.time / TICKS_PER_SECOND, k.value]);

describe("transitions from the editor", () => {
	test("adds a transition into a clip, and reads its kind and length back", () => {
		const tracks = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash", 0.3));
		expect(tracks.overlay).toHaveLength(1);
		expect(tracks.overlay[0].elements[0]).toMatchObject({ transitionOf: "B" });
		const transition = readClipTransition({ tracks, elementId: "B" });
		expect(transition?.type).toBe("flash");
		expect(transition?.duration).toBeCloseTo(0.3, 5);
		expect(readClipTransition({ tracks, elementId: "A" })).toBeNull();
	});

	test("choosing another kind or length replaces the transition, and its emptied track goes", () => {
		const flashed = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash"));
		const tracks = tracksOf(set(withTracks(flashed), "crossfade", 1));
		expect(tracks.overlay).toHaveLength(1);
		expect(tracks.overlay[0].name).toBe("Transitions");
		expect(tracks.overlay[0].elements).toHaveLength(1);
		expect(readClipTransition({ tracks, elementId: "B" })).toMatchObject({ type: "crossfade", duration: 1 });
	});

	test("replacing a slide-left takes the slide-in off the clip, and removing it leaves the clip as it was", () => {
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left"));
		expect(positionKeys(slid.main.elements[1])).toEqual([[0, 1080], [0.5, 0]]);
		const flashed = tracksOf(set(withTracks(slid), "flash"));
		expect(positionKeys(flashed.main.elements[1])).toEqual([]);
		const removed = withoutClipTransition({ tracks: slid, elementId: "B", canvasWidth: canvas.width });
		expect(removed.overlay).toEqual([]);
		expect(positionKeys(removed.main.elements[1])).toEqual([]);
		expect(withoutClipTransition({ tracks: removed, elementId: "B", canvasWidth: canvas.width })).toBe(removed);
	});

	test("a position key the person added after the slide stays", () => {
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left"));
		const moved = upsertAgentKeyframe(slid.main.elements[1], { propertyPath: "transform.positionX", time: 1.5, value: 200 });
		const tracks = { ...slid, main: { ...slid.main, elements: [slid.main.elements[0], moved] } } as SceneTracks;
		const removed = withoutClipTransition({ tracks, elementId: "B", canvasWidth: canvas.width });
		expect(positionKeys(removed.main.elements[1])).toEqual([[1.5, 200]]);
	});

	test("an easing shapes the fade", () => {
		const tracks = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade", 0.5, "ease-in-out"));
		const keys = (tracks.overlay[0].elements[0].animations?.opacity as { keys: { segmentToNext: string }[] }).keys;
		expect(keys[0].segmentToNext).toBe("bezier");
		const even = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade"));
		expect((even.overlay[0].elements[0].animations?.opacity as { keys: { segmentToNext: string }[] }).keys[0].segmentToNext).toBe("linear");
	});

	test("a crossfade into the first clip fails with the op's reason", () => {
		const result = setClipTransition({ scenes: scenesWith([video("B", 0, 2)]), sceneId: "main", elementId: "B", type: "crossfade", duration: 0.5, easing: "linear", canvas, fps });
		expect(result).toMatchObject({ error: expect.stringContaining("no clip ends where this one starts") });
	});
});
