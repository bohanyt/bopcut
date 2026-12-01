import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { LoadedMedia } from "./elements";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { replacementOf } = await import("./replace-media-op");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const clip = (id: string, extra: Partial<VideoElement> = {}) => ({
	id, agentId: id, type: "video", mediaId: "old", name: id, startTime: T(0), duration: T(4), trimStart: T(1), trimEnd: T(5), sourceDuration: T(10),
	params: { opacity: 0.7 }, ...extra,
}) as unknown as VideoElement;
const tracks = (main: TimelineElement[], overlay: TimelineElement[] = []) => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
	overlay: overlay.length ? [{ id: "over", name: "Over", type: "video", muted: false, hidden: false, elements: overlay }] : [],
	audio: [],
}) as unknown as SceneTracks;
const scene = (id: string, t: SceneTracks): TScene => ({ id, name: id, isMain: id === "root", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: t }) as TScene;
const compound = { id: "K", agentId: "K", type: "compound", sceneId: "inner", name: "K", startTime: T(5), duration: T(4), trimStart: T(0), trimEnd: T(0), params: {} } as unknown as TimelineElement;
const project = (innerClip = clip("B", { startTime: T(0) })) => [scene("root", tracks([clip("A")], [compound])), scene("inner", tracks([innerClip]))];
const run = (list: TScene[], op: Record<string, unknown>, loaded?: LoadedMedia) =>
	computeAgentDraft({
		scenes: list, rootSceneId: "root", ops: [op as never], canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		mediaFor: (e) => (op.op === "replace-media" && e === replacementOf(op as never) ? loaded : undefined),
	});
const all = (list: TScene[]) => list.flatMap((sc) => [sc.tracks.main, ...sc.tracks.overlay].flatMap((track) => track.elements as VideoElement[]));
const byId = (list: TScene[], id: string) => all(list).find((element) => element.id === id)!;

describe("the replace-media draft op", () => {
	test("mediaId: every clip showing the file, compound content too, keeps its place, trim and settings", () => {
		const op = { op: "replace-media", mediaId: "old", asset: { path: "renders/v2.mp4", type: "video", name: "v2" } };
		const { scenes, results } = run(project(), op, { id: "new", type: "video", duration: 12 });
		expect(results[0]).toMatchObject({ ok: true, mediaId: "new", from: "old", fits: ["kept", "kept"] });
		for (const id of ["A", "B"]) {
			const element = byId(scenes, id);
			expect(element.mediaId).toBe("new");
			expect([s(element.startTime), s(element.duration), s(element.trimStart), s(element.trimEnd)]).toEqual([0, 4, 1, 7]);
			expect(element.params).toEqual({ opacity: 0.7 });
		}
		expect((results[0] as { elements: unknown[] }).elements).toHaveLength(2);
	});

	test("match: only that clip; a shorter file shortens it and says so", () => {
		const op = { op: "replace-media", match: { agentId: "B" }, toMediaId: "short" };
		const { scenes, results } = run(project(), op, { id: "short", type: "video", duration: 2 });
		expect(results[0]).toMatchObject({ ok: true, fits: ["shortened"] });
		expect(byId(scenes, "A").mediaId).toBe("old");
		expect(byId(scenes, "B").mediaId).toBe("short");
		expect(s(byId(scenes, "B").duration)).toBe(2);
	});

	test("a locked clip showing the file fails the op and nothing changes", () => {
		const list = project(clip("B", { locked: true }));
		const { scenes, results } = run(list, { op: "replace-media", mediaId: "old", toMediaId: "new" }, { id: "new", type: "video", duration: 12 });
		expect(results[0]).toMatchObject({ ok: false });
		expect(String(results[0].error)).toContain("locked: 1 clip showing this file is locked");
		expect([byId(scenes, "A").mediaId, byId(scenes, "B").mediaId]).toEqual(["old", "old"]);
	});

	test("refuses a wrong kind of file, a missing target and an unclear op", () => {
		const image = run(project(), { op: "replace-media", mediaId: "old", toMediaId: "pic" }, { id: "pic", type: "image" });
		expect(String(image.results[0].error)).toContain("a video clip needs a video file, not an image");
		const none = run(project(), { op: "replace-media", mediaId: "nobody", toMediaId: "new" }, { id: "new", type: "video", duration: 5 });
		expect(String(none.results[0].error)).toContain("no clip shows media nobody");
		const both = run(project(), { op: "replace-media", mediaId: "old", match: { agentId: "A" }, toMediaId: "new" }, { id: "new", type: "video", duration: 5 });
		expect(String(both.results[0].error)).toContain("needs mediaId (every clip showing that file) or match (one clip), not both");
		expect(() => replacementOf({ op: "replace-media", mediaId: "old" } as never)).toThrow("needs asset (a new file) or toMediaId");
	});
});
