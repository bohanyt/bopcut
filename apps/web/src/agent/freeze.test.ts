import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TimelineElement, TScene, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { freezePoint, freezeStill } = await import("./freeze");
const { computeAgentDraft } = await import("./draft");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const fps = { numerator: 30, denominator: 1 };
const video = (id: string, start: number, duration: number, extra: Partial<VideoElement> = {}) => ({
	id, agentId: id, type: "video", mediaId: `m-${id}`, name: id, startTime: T(start), duration: T(duration), trimStart: T(1), trimEnd: T(0),
	sourceDuration: T(duration + 1), params: { "transform.scaleX": 1, "transform.scaleY": 1, opacity: 1, volume: 0.8 }, ...extra,
}) as VideoElement;
const text = (id: string, start: number, duration: number) =>
	({ id, type: "text", name: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0), params: {} }) as unknown as TimelineElement;
const sceneWith = (main: TimelineElement[], overlay: TimelineElement[] = [], locked = false) => ({
	id: "root", name: "Main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main, ...(locked ? { locked: true } : {}) },
		overlay: [{ id: "t-text", name: "Labels", type: "text", hidden: false, elements: overlay }],
		audio: [],
	} as unknown as SceneTracks,
}) as unknown as TScene;

/** Runs a freeze draft with the frame "read" at `readAt` (seconds of the file), as the bridge does. */
const run = ({ scene, op, readAt, ripple = false }: { scene: TScene; op: Record<string, unknown>; readAt?: number; ripple?: boolean }) => {
	const freeze = { op: "freeze", ...op } as never;
	const still = freezeStill(freeze);
	if (readAt !== undefined) still.sourceSeconds = readAt;
	return computeAgentDraft({
		scenes: [scene], rootSceneId: "root", ops: [freeze], canvas: { width: 1920, height: 1080 }, fps, ripple,
		mediaFor: (element) => (element === still && readAt !== undefined ? { id: "m-still", type: "image", width: 1920, height: 1080 } : undefined),
	});
};
const timing = (elements: TimelineElement[]) => elements.map((e) => [e.agentId ?? e.id, e.type, s(e.startTime), s(e.duration), s(e.trimStart)]);

describe("the freeze op", () => {
	test("puts at on the nearest frame and finds the file's moment through trims and speed", () => {
		const clip = video("A", 2, 8, { retime: { rate: 2 } });
		// 4.01 s is on frame 120 (4 s): 2 s into the clip at double speed is 4 s of the file after its 1 s trim.
		const point = freezePoint({ op: { op: "freeze", match: { agentId: "A" }, at: 4.01, duration: 1.49 }, clip, fps });
		expect([s(point.at), s(point.duration), point.sourceSeconds]).toEqual([4, 1.5, 5]);
		expect(() => freezePoint({ op: { op: "freeze", match: { agentId: "A" }, at: 10 }, clip, fps })).toThrow("not inside the clip");
		expect(() => freezePoint({ op: { op: "freeze", match: { agentId: "A" }, at: 3, duration: 0 }, clip, fps })).toThrow("duration");
		expect(() => freezePoint({ op: { op: "freeze", match: { agentId: "A" }, at: 3, duration: 61 }, clip, fps })).toThrow("at most 60");
	});

	test("splits the clip, holds the frame, and plays the rest after it, each part with its own agentId", () => {
		const scene = sceneWith([video("A", 0, 10), video("B", 10, 2)], [text("label", 6, 1)]);
		const out = run({ scene, op: { match: { agentId: "A" }, at: 4, duration: 2 }, readAt: 5 });
		expect(out.results[0]).toMatchObject({ ok: true, at: 4, duration: 2, sourceTime: 5 });
		const tracks = out.scenes[0].tracks;
		expect(timing(tracks.main.elements)).toEqual([
			["A", "video", 0, 4, 1],
			["A~freeze", "image", 4, 2, 0],
			["A~after", "video", 6, 6, 5],
			["B", "video", 12, 2, 1],
		]);
		expect((tracks.main.elements[1] as { mediaId: string }).mediaId).toBe("m-still");
		expect((out.results[0] as { element: { agentId: string } }).element.agentId).toBe("A~freeze");
		expect((out.results[0] as { after: { agentId: string } }).after.agentId).toBe("A~after");
		// Without ripple editing the other tracks stay; with it, they make room too.
		expect(timing(tracks.overlay[0].elements)).toEqual([["label", "text", 6, 1, 0]]);
		const rippled = run({ scene, op: { match: { agentId: "A" }, at: 4, duration: 2 }, readAt: 5, ripple: true });
		expect(timing(rippled.scenes[0].tracks.overlay[0].elements)).toEqual([["label", "text", 8, 1, 0]]);
		// Frozen again, the clip's new still and part after are numbered: each can still be addressed (#1160).
		const again = run({ scene: out.scenes[0], op: { match: { agentId: "A" }, at: 2, duration: 1 }, readAt: 3 });
		expect(timing(again.scenes[0].tracks.main.elements).map(([id]) => id)).toEqual(["A", "A~freeze2", "A~after2", "A~freeze", "A~after", "B"]);
	});

	test("reports the cuts it makes inside a word, not the end the clip already had (#1161)", () => {
		const scene = sceneWith([video("A", 0, 10)]);
		const freeze = { op: "freeze", match: { agentId: "A" }, at: 4, duration: 2 } as never;
		const still = freezeStill(freeze);
		still.sourceSeconds = 5;
		// A plays its file from 1 s to 11 s: it ends inside "tail" before the freeze, which splits it inside "mid".
		const out = computeAgentDraft({
			scenes: [scene], rootSceneId: "root", ops: [freeze], canvas: { width: 1920, height: 1080 }, fps, ripple: false,
			mediaFor: (element) => (element === still ? { id: "m-still", type: "image", width: 1920, height: 1080 } : undefined),
			wordsOf: (id) => (id === "m-A" ? [{ text: "mid", start: 4.9, end: 5.2 }, { text: "tail", start: 10.9, end: 11.2 }] : undefined),
		});
		expect(out.results[0]).toMatchObject({ ok: true, cutWarnings: [
			{ elementId: "A", edge: "end", at: 5, word: { text: "mid" } },
			{ edge: "start", at: 5, word: { text: "mid" } },
		] });
		expect(out.results[0].cutWarnings).toHaveLength(2);
	});

	test("the part after a freeze one tick into the clip reports its new start (#1161)", () => {
		// A starts one tick before frame 1 and plays its file from 1 s, inside "w"; the freeze at frame 1 splits it there.
		const scene = sceneWith([video("A", 0, 10, { startTime: (T(1 / 30) - 1) as MediaTime })]);
		const freeze = { op: "freeze", match: { agentId: "A" }, at: 1 / 30, duration: 1 } as never;
		const still = freezeStill(freeze);
		still.sourceSeconds = 1 + 1 / TICKS_PER_SECOND;
		const out = computeAgentDraft({
			scenes: [scene], rootSceneId: "root", ops: [freeze], canvas: { width: 1920, height: 1080 }, fps, ripple: false,
			mediaFor: (element) => (element === still ? { id: "m-still", type: "image", width: 1920, height: 1080 } : undefined),
			wordsOf: (id) => (id === "m-A" ? [{ text: "w", start: 0.9, end: 1.2 }] : undefined),
		});
		expect(out.results[0]).toMatchObject({ ok: true });
		const warnings = (out.results[0].cutWarnings ?? []) as { elementId: string; edge: string }[];
		// Both cuts of the freeze are new, the second only a tick from where A started.
		expect(warnings.map(({ elementId, edge }) => [elementId === "A" ? "A" : "after", edge])).toEqual([["A", "end"], ["after", "start"]]);
	});

	test("refuses a frame read for another moment, an unread frame, a locked clip and a clip that is not video", () => {
		const scene = sceneWith([video("A", 0, 10)], [text("label", 6, 1)]);
		// The clip was trimmed while its frame was read: the frame is no longer the one at `at`.
		expect(run({ scene, op: { match: { agentId: "A" }, at: 4 }, readAt: 5.5 }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("changed while its frame was read") });
		expect(run({ scene, op: { match: { agentId: "A" }, at: 4 } }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("frame was not read") });
		expect(run({ scene: sceneWith([video("A", 0, 10)], [], true), op: { match: { agentId: "A" }, at: 4 }, readAt: 5 }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("locked") });
		expect(run({ scene, op: { match: { id: "label" }, at: 6.5 }, readAt: 0 }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("needs a video clip") });
	});

	test("the bridge reads the frame from the clip's own media and stages it like an asset", async () => {
		const bridge = await Bun.file(new URL("./bridge-drafts.ts", import.meta.url)).text();
		expect(bridge).toContain("readFrameImage({ file: source.file, time: point.sourceSeconds })");
		expect(bridge).toContain("stagedIds: staged");
	});
});
