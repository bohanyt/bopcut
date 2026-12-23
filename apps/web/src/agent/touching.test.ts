import { expect, mock, test } from "bun:test";
import type { TimelineElement, TScene } from "@/timeline";
import { fixture, rect, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { framed, touching } = await import("./touching");

const fps = { numerator: 30, denominator: 1 };
const project = (): TScene[] => [scene("main", { ...fixture()[0].tracks, overlay: [], main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: [] }, audio: [] } as never)];
const box = (agent_id: string, start: number, duration: number) => ({ op: "add", track: { name: "Boxes" }, element: { agent_id, name: agent_id, graphic: { definitionId: "rectangle" }, start, duration } });
const run = (...ops: unknown[]) => {
	const { results, scenes } = computeAgentDraft({ scenes: project(), rootSceneId: "main", ops: ops as DraftOp[], canvas: { width: 1920, height: 1080 }, fps, ripple: false, mediaFor: () => undefined });
	return { results: results as { ok: boolean; error?: string }[], clips: (scenes[0].tracks.overlay[0]?.elements ?? []).map(({ agentId, startTime, duration }) => [agentId, startTime, startTime + duration]) };
};

test("clips planned back to back in rounded seconds touch, whichever is added first", () => {
	// 35.766667 + 5.4667 is 41.233367: past the next line's 41.233333 by a thirtieth of a millisecond.
	const forward = run(box("a", 35.766667, 5.4667), box("b", 41.233333, 2));
	expect(forward.results.map(({ ok }) => ok)).toEqual([true, true]);
	expect(forward.clips[0][2]).toBe(forward.clips[1][1]);
	const backward = run(box("b", 41.233333, 2), box("a", 35.766667, 5.4667));
	expect(backward.results.map(({ ok }) => ok)).toEqual([true, true]);
	const [b, a] = backward.clips;
	expect(a[2]).toBe(b[1]);
});

test("an overlap of a frame is refused, and the error says with what and where", () => {
	const { results, clips } = run(box("a", 1, 2), box("b", 2.966, 2));
	expect(results[1]).toMatchObject({ ok: false, error: "the added clip would overlap a (1 to 3 s) on Boxes" });
	expect(clips).toHaveLength(1);
});

test("footage made shorter keeps its place in the recording; a clip that overlaps nothing stays as it is", () => {
	const next = rect("next", 4, 1), clip = { ...video("v", 2, 2), duration: t(2) + 40, trimStart: t(1), trimEnd: t(7) - 40, sourceDuration: t(10) } as TimelineElement;
	expect(touching(clip, [next], fps)).toMatchObject({ startTime: t(2), duration: t(2), trimStart: t(1), trimEnd: t(7) });
	expect(touching(rect("free", 0, 1), [next], fps)).toEqual(rect("free", 0, 1));
	const alone = rect("free", 0, 1);
	expect(touching(alone, [next], fps)).toBe(alone);
});

test("rounded seconds stand for a frame: a clip that follows a shot on another track starts and ends with it, without a flash (L022)", () => {
	const frame = 4000;
	// Frame 539 is at 17.966666… s, so 17.9667 would miss it; 18.9334 and 0.9667 end on frame 568.
	const { clips } = run(box("a", 17.9667, 0.9667));
	expect(clips).toEqual([["a", 539 * frame, 568 * frame]]);
	const shot = { ...rect("shot", 0, 1), startTime: 540 * frame, duration: 28 * frame } as TimelineElement;
	const [scenes] = [project()];
	(scenes[0].tracks.main.elements as TimelineElement[]).push({ ...video("v", 0, 3), agentId: "v" } as never);
	const set = computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "v" }, duration: 1.9667 }] as DraftOp[], canvas: { width: 1920, height: 1080 }, fps, ripple: false, mediaFor: () => undefined });
	expect(set.scenes[0].tracks.main.elements[0].duration).toBe(59 * frame as never);
	// On a frame already, or meant to be between two: left alone.
	expect(framed(shot, fps)).toBe(shot);
	const between = { ...shot, startTime: 540 * frame + 400 } as TimelineElement;
	expect(framed(between, fps)).toBe(between);
});

test("footage put on its frames keeps what is left of the recording right", () => {
	const clip = { ...video("v", 0, 2), startTime: t(1) + 4, duration: t(2) - 8, trimStart: t(1), trimEnd: t(7) + 8, sourceDuration: t(10) } as TimelineElement;
	expect(framed(clip, fps)).toMatchObject({ startTime: t(1), duration: t(2), trimStart: t(1), trimEnd: t(7) });
});
