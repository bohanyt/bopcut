import { describe, expect, mock, test } from "bun:test";
import type { TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { fieldsMapOf } = await import("./stale");
const { computeRippleAdjustments } = await import("@/ripple");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const clip = (type: string, id: string, start: number, extra: Record<string, unknown> = {}) =>
	({ id, agentId: id, type, name: id, startTime: T(start), duration: T(1), trimStart: 0, trimEnd: 0, params: {}, ...extra });

/** Pictures on Main at 0, 1, 2 s, titles above them, a sound under them. */
function timeline(): TScene[] {
	return [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [0, 1, 2].map((s) => clip("image", `pic${s}`, s, { mediaId: "m" })) },
		overlay: [{ id: "t-text", name: "Titles", type: "text", hidden: false, elements: [0, 1, 2].map((s) => clip("text", `title${s}`, s, { content: "x" })) }],
		audio: [{ id: "t-sound", name: "Sound", type: "audio", muted: false, elements: [clip("audio", "sound", 0, { sourceType: "upload", mediaId: "m" })] }],
	} }] as unknown as TScene[];
}

const run = (scenes: TScene[], ops: unknown[], ripple: boolean) => computeAgentDraft({
	scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 },
	fps: { numerator: 30, denominator: 1 }, ripple, base: fieldsMapOf(scenes),
});
const tracksOf = (scenes: TScene[]) => scenes[0].tracks;
const starts = (elements: { startTime: number }[]) => elements.map((element) => element.startTime / TICKS_PER_SECOND);

describe("a draft keeps the tracks it did not change", () => {
	for (const ripple of [false, true]) {
		test(`a param change keeps the other tracks' clip lists as they were (ripple ${ripple ? "on" : "off"}) and changes nothing it was given`, () => {
			const before = timeline();
			const copy = JSON.stringify(before);
			const out = run(before, [{ op: "set", match: { agentId: "pic1" }, params: { opacity: 0.5 } }, { op: "set", match: { agentId: "pic2" }, params: { opacity: 0.25 } }], ripple);
			expect(out.results.map((result: { ok: boolean }) => result.ok)).toEqual([true, true]);
			const after = tracksOf(out.scenes);
			// The same arrays, so the ripple diff, the stale check and the editor skip them.
			expect(after.overlay[0].elements).toBe(tracksOf(before).overlay[0].elements);
			expect(after.audio[0].elements).toBe(tracksOf(before).audio[0].elements);
			expect(after.main.elements).not.toBe(tracksOf(before).main.elements);
			expect(after.main.elements.map((element) => (element.params as Record<string, unknown>).opacity)).toEqual([undefined, 0.5, 0.25]);
			expect(starts(after.main.elements)).toEqual([0, 1, 2]);
			expect(JSON.stringify(before)).toBe(copy);
		});
	}

	test("with ripple on, a delete still closes its gap on its own track only", () => {
		const before = timeline();
		const out = run(before, [{ op: "delete", match: { agentId: "pic0" } }], true);
		const after = tracksOf(out.scenes);
		expect(starts(after.main.elements)).toEqual([0, 1]);
		expect(after.overlay[0].elements).toBe(tracksOf(before).overlay[0].elements);
	});

	test("the ripple diff frees nothing when the clips keep their places, and still frees a shortened clip's tail", () => {
		const before = tracksOf(timeline());
		const restyled = { ...before, main: { ...before.main, elements: before.main.elements.map((element) => ({ ...element, params: { opacity: 0.5 } })) } };
		expect(computeRippleAdjustments({ beforeTracks: before, afterTracks: restyled })).toEqual([]);
		const shorter = { ...before, main: { ...before.main, elements: before.main.elements.map((element, index) => (index === 0 ? { ...element, duration: T(0.5) } : element)) } };
		expect(computeRippleAdjustments({ beforeTracks: before, afterTracks: shorter })).toHaveLength(1);
	});
});
