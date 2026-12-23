import { expect, mock, test } from "bun:test";
import { audio, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { guideText } = await import("./guide");

/** A small picture over a video: a cat at 0.35 of its size. */
const icon = (more = {}) => ({
	id: "cat", agentId: "cat", type: "graphic", name: "cat", definitionId: "rectangle", startTime: t(1), duration: t(2), trimStart: t(0), trimEnd: t(0),
	params: { "transform.scaleX": 0.35, "transform.scaleY": 0.35, "transform.positionX": 200 }, ...more,
});
const run = (ops: DraftOp[], picture = icon()) => computeAgentDraft({
	scenes: [scene("main", {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [{ ...video("talk", 0, 6), agentId: "talk" }] },
		overlay: [{ id: "t-pic", name: "Pictures", type: "graphic", hidden: false, elements: [picture] }],
		audio: [{ id: "t-a", name: "Voice", type: "audio", muted: false, elements: [audio("vo", 0, 6)] }],
	} as never)],
	ops, rootSceneId: "main", ripple: false, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, mediaFor: () => undefined,
} as never);
const keys = (path: string, ...values: number[]) => values.map((value, i) => ({ path, time: i * 0.4, value, easing: "ease-in-out" as const }));
const both = (...values: number[]) => [...keys("transform.scaleX", ...values), ...keys("transform.scaleY", ...values)];
const set = (keyframes: ReturnType<typeof keys>, agentId = "cat") => [{ op: "set", match: { agentId }, keyframes }] as DraftOp[];

test("a small picture whose size keyframes blow it up is said so, with the path that keeps its size (L029)", () => {
	const { results } = run(set(both(0, 1, 1, 0)));
	expect(results[0]).toMatchObject({ ok: true, warnings: ["cat was at size 0.35, and these keyframes take it to 1: 2.86 times as large as it was. " +
		"If that is not meant, use the path scale, which counts from the clip's own size: 1 leaves it as it was."] });
	// The same in one op with the clip itself.
	const added = run([{ op: "add", track: { name: "More" }, element: { agent_id: "sun", name: "Sun", graphic: { definitionId: "rectangle", params: {} }, start: 0, duration: 2,
		params: { "transform.scaleX": 0.3, "transform.scaleY": 0.3 }, keyframes: both(0, 1) } } as never]);
	expect(added.results[0]).toMatchObject({ ok: true, warnings: [expect.stringContaining("sun was at size 0.3")] });
	// A video made larger to fill the frame, shrunk by keys that count from 1.
	const filled = icon({ params: { "transform.scaleX": 3.16, "transform.scaleY": 3.16 } });
	expect(run(set(both(1, 1.15)), filled).results[0].warnings?.[0]).toContain("2.75 times as small");
});

test("sizes that are meant, or counted from the clip's own, bring no warning", () => {
	for (const keyframes of [keys("scale", 0, 1, 1.2), keys("scale", 1, 3), both(0, 0.35), both(0.35, 0.8), both(0, 0.4), keys("transform.positionX", 0, 200)]) {
		expect(run(set(keyframes)).results[0]).not.toHaveProperty("warnings");
	}
	expect(run(set(both(1, 1.6), "talk")).results[0]).not.toHaveProperty("warnings");
	// Keyed before: what is in its settings is not the size it shows.
	const [first] = run(set(both(0, 1))).scenes;
	const keyed = [...first.tracks.overlay[0].elements][0];
	expect(run(set(both(1, 1.1)), keyed as never).results[0]).not.toHaveProperty("warnings");
});

test("the guide's keyframes example runs, and the picture keeps its size", async () => {
	const example = /: (\{"op":"set".*\})$/m.exec(await guideText("keyframes"))![1];
	const { results, scenes } = run([JSON.parse(example)]);
	expect(results[0]).toMatchObject({ ok: true });
	expect(results[0]).not.toHaveProperty("warnings");
	expect(JSON.stringify(scenes[0].tracks.overlay[0].elements[0].animations)).toContain("0.35");
});
