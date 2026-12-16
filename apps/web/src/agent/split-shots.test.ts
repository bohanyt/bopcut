import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";
import type { TScene, VideoElement } from "@/timeline";
import * as sceneCutFrames from "@/timeline/scene-cut-frames";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("./draft");
const { shotsForDraft } = await import("./split-shots-prep");
const { applyDraft } = await import("./bridge");
const { storageService } = await import("@/services/storage/service");
const { sceneSignalBuilder } = await import("@/timeline/scene-cuts");
const { TICKS_PER_SECOND } = await import("@/wasm");
type ShotPlan = import("./split-shots-prep").ShotPlan;
type MediaTime = import("@/wasm").MediaTime;

const S = TICKS_PER_SECOND;
const at = (seconds: number) => (seconds * S) as MediaTime;
const FPS = { numerator: 30, denominator: 1 };
const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	EditorCore.reset();
});

/** A root timeline with the agent's 4 s video clip at 2 s. */
function scenes(): TScene[] {
	const list = fixture();
	getHost(list).tracks.main.elements = [{ ...video("stream", 2, 4), agentId: "stream" }];
	return list;
}
const clipOf = (list: TScene[]) => getHost(list).tracks.main.elements[0] as VideoElement;
const planFor = (clip: VideoElement, cuts: number[]): ShotPlan => ({
	cuts: cuts.map(at), found: cuts.length,
	read: { mediaId: clip.mediaId, startTime: clip.startTime, duration: clip.duration, trimStart: clip.trimStart, rate: 1 },
});
const run = (list: TScene[], op: Record<string, unknown>, shotsOf?: () => ShotPlan | string | undefined, more: Record<string, unknown>[] = []) => computeAgentDraft({
	scenes: list, rootSceneId: "main", ops: [...more, { op: "split-shots", ...op }] as never, mediaFor: () => undefined,
	canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false, shotsOf,
});

/** Three shots in `count` frames: the new ones start at frames 30 and 75. */
function threeShots(count: number) {
	const builder = sceneSignalBuilder();
	for (let i = 0; i < count; i++) {
		const level = i < 30 ? 40 : i < 75 ? 140 : 220;
		builder.add(Uint8Array.from({ length: 48 * 27 }, (_, pixel) => level + ((pixel * 7 + i) % 3)), 48, 27);
	}
	return builder.done();
}

describe("the split-shots op", () => {
	test("splits the clip at the cuts found, each part addressable, the later ones with agentIds of their own", () => {
		const list = scenes();
		const out = run(list, { match: { agentId: "stream" } }, () => planFor(clipOf(list), [3, 4.5]));
		expect(out.results[0]).toMatchObject({ ok: true, found: 2, cuts: [3, 4.5] });
		const parts = getHost(out.scenes).tracks.main.elements as VideoElement[];
		expect(parts.map(({ startTime, duration, agentId, name }) => [startTime / S, duration / S, agentId, name]))
			.toEqual([[2, 1, "stream", "stream"], [3, 1.5, "stream~shot2", "stream"], [4.5, 1.5, "stream~shot3", "stream"]]);
		expect(out.results[0].parts).toHaveLength(3);
	});

	test("no cuts found leaves the clip whole; otherwise it says why it cannot split", () => {
		const list = scenes();
		const none = run(list, { match: { agentId: "stream" } }, () => planFor(clipOf(list), []));
		expect(none.results[0]).toMatchObject({ ok: true, found: 0, cuts: [] });
		expect(getHost(none.scenes).tracks.main.elements).toHaveLength(1);
		expect(run(list, { match: { agentId: "stream" } }, () => "the clip's media is not loaded").results[0])
			.toMatchObject({ ok: false, error: "split-shots: the clip's media is not loaded" });
		// Not read before the draft ran: the clip was made by this draft.
		expect(run(list, { match: { agentId: "stream" } }).results[0].error).toContain("must be on the timeline before this draft");
		// An earlier op of the draft moved it: the cuts would land elsewhere.
		const moved = run(list, { match: { agentId: "stream" } }, () => planFor(clipOf(list), [3]), [{ op: "set", match: { agentId: "stream" }, start: 2.5 }]);
		expect(moved.results[1].error).toContain("the clip changed before this op");
		// Only a video clip.
		const withText = fixture();
		expect(run(withText, { match: { id: "title" } }, () => planFor(clipOf(scenes()), [3])).results[0].error).toBe("split-shots needs a video clip");
		// Not a transition part: its shots are its clip's.
		const withPart = scenes();
		getHost(withPart).tracks.main.elements = [{ ...clipOf(withPart), transitionOf: "earlier" }];
		expect(run(withPart, { match: { agentId: "stream" } }, () => planFor(clipOf(withPart), [3])).results[0].error).toContain("transition part");
	});
});

describe("finding the cuts before the draft", () => {
	const clip = clipOf(scenes());
	const read = async (times: number[]) => threeShots(times.length);
	test("the clip's frames give its cuts as timeline seconds; skip takes out a cut within a frame of a second", async () => {
		const asked: number[][] = [];
		const plan = await shotsForDraft({ op: {}, clip, fps: FPS, read: async (times) => { asked.push(times); return threeShots(times.length); } });
		expect(asked[0]).toHaveLength(120);
		expect(plan).toMatchObject({ cuts: [at(3), at(4.5)], found: 2 });
		expect(await shotsForDraft({ op: { skip: [3.02] }, clip, fps: FPS, read })).toMatchObject({ cuts: [at(4.5)], found: 2 });
		expect(await shotsForDraft({ op: { shortest: 1.2 }, clip, fps: FPS, read })).toMatchObject({ cuts: [at(4.5)], found: 1 });
	});

	test("settings out of range, a missing file or an unreadable one are reasons, not throws", async () => {
		expect(await shotsForDraft({ op: { sensitivity: 120 }, clip, fps: FPS, read })).toBe("sensitivity must be a number from 0 to 100");
		expect(await shotsForDraft({ op: { shortest: 0 }, clip, fps: FPS, read })).toBe("shortest must be seconds from 0.1 to 10");
		expect(await shotsForDraft({ op: { skip: "3" }, clip, fps: FPS, read })).toBe("skip must be a list of root timeline seconds");
		expect(await shotsForDraft({ op: {}, clip, fps: FPS, read: null })).toBe("the clip's media is not loaded");
		expect(await shotsForDraft({ op: {}, clip, fps: FPS, read: async () => { throw new Error("decoder closed"); } }))
			.toBe("the clip's frames could not be read: decoder closed");
	});
});

test("a split-shots draft reads the frames in the editor and splits the clip in one Undo step", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const list = scenes();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: list, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes: list, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "media-stream", name: "Stream", type: "video", width: 1920, height: 1080, file: new File(["v"], "v.mp4") }] });
	const reading = spyOn(sceneCutFrames, "readSceneSignal").mockImplementation((async ({ times }: { times: number[] }) => threeShots(times.length)) as never);
	const applied: any[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url) === "/api/agent/applied") applied.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as typeof fetch;
	(storageService as any).saveProject = async () => {};
	cleanups.push(() => { reading.mockRestore(); globalThis.fetch = realFetch; delete (storageService as any).saveProject; });

	await applyDraft({ schema: "opencut-agent-draft-1", rev: "shots", ops: [{ op: "split-shots", match: { agentId: "stream" } }] } as never);
	expect(applied.at(-1)).toMatchObject({ applied: true, results: [{ ok: true, found: 2, cuts: [3, 4.5] }] });
	expect(reading).toHaveBeenCalledTimes(1);
	const starts = () => editor.scenes.getActiveScene().tracks.main.elements.map(({ startTime }) => startTime / S);
	expect(starts()).toEqual([2, 3, 4.5]);
	editor.command.undo();
	expect(starts()).toEqual([2]);
});
