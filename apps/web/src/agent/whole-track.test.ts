import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";
import { scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const draft = (ops: object[]) => computeAgentDraft({
	scenes: [scene("main", {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("talk", 0, 8)] },
		overlay: [
			{ id: "t-title", name: "Titles", type: "text", hidden: false, elements: [text("title", 0, 2)] },
			{ id: "t-cap", name: "Captions", type: "text", hidden: false, elements: [text("c1", 0, 1), text("c2", 1, 2), text("c3", 3, 1)] },
			{ id: "t-pics", name: "Pictures", type: "video", muted: true, hidden: false, elements: [] },
		],
		audio: [],
	} as never)],
	rootSceneId: "main", ops: ops as DraftOp[], canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	mediaFor: () => undefined,
});
const captions = (ops: object[]) => (draft(ops).scenes[0].tracks.overlay.find(({ name }) => name === "Captions")?.elements ?? []) as TimelineElement[];
const error = (op: object) => draft([op]).results[0].error;

test("one op moves every caption of a track, and leaves the rest and each caption's own time", () => {
	const op = { op: "set", match: { track: "Captions" }, params: { "transform.positionY": 420 } };
	expect(draft([op]).results[0]).toMatchObject({ ok: true, clips: 3 });
	const moved = captions([op]);
	expect(moved.map(({ params }) => params["transform.positionY"])).toEqual([420, 420, 420]);
	expect(moved.map(({ startTime }): number => startTime)).toEqual([0, t(1), t(3)]);
	const title = draft([op]).scenes[0].tracks.overlay[0].elements[0] as TimelineElement;
	expect(title.params["transform.positionY"]).not.toBe(420);
	expect(captions([{ op: "delete", match: { track: "Captions" } }])).toHaveLength(0);
});

test("what is each clip's own, and a track that is not there, are refused with what to do", () => {
	expect(error({ op: "set", match: { track: "Captions" }, start: 2 })).toContain("start is for one clip, not for a whole track");
	expect(error({ op: "set", match: { track: "Subtitles" }, params: { opacity: 0.5 } })).toBe('no track is named "Subtitles"; there are Titles, Captions, Pictures, Main');
	expect(error({ op: "delete", match: { track: "Pictures" } })).toContain("has no clips");
	expect(error({ op: "set", match: { track: "Captions", text: "x" }, params: { opacity: 0.5 } })).toContain("track goes alone");
});

test("if one clip cannot take it, none does", () => {
	// Only the first caption has the blur that is animated.
	const { results, scenes } = draft([
		{ op: "set", match: { id: "c1" }, effects: [{ type: "blur", params: { intensity: 10 } }] },
		{ op: "set", match: { track: "Captions" }, params: { opacity: 0.5 }, keyframes: [{ path: "effects.blur.params.intensity", time: 0, value: 5 }] },
	]);
	expect(results.map(({ ok }) => ok)).toEqual([true, false]);
	expect(results[1].error).toContain("the clip has no effect blur");
	expect((scenes[0].tracks.overlay[1].elements as TimelineElement[]).map(({ params }) => params.opacity)).not.toContain(0.5);
});
