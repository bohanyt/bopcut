import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number) =>
	({ id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: { volume: 0 } }) as unknown as TimelineElement;
const scenes = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0, 2), video("B", 2, 2)] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (ops: unknown[]) =>
	computeAgentDraft({ scenes: scenes(), rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const clipA = (out: ReturnType<typeof run>) => out.scenes[0].tracks.main.elements[0];

describe("set fields", () => {
	test("a field set does not read fails the op and changes nothing", () => {
		const out = run([{ op: "set", match: { agentId: "A" }, duration: 1, sourceAudio: true }]);
		const { ok, error } = out.results[0];
		expect(ok).toBe(false);
		expect(error).toContain("set: unknown field sourceAudio (a clip's own sound changes only with replace, which takes it from its element: on with sourceAudio: true, else off); set takes ");
		expect(error).toEndWith("(A)");
		expect(clipA(out).duration).toBe(T(2));
	});

	test("the error names every unknown field and says where a param goes", () => {
		const out = run([{ op: "set", match: { agentId: "A" }, volume: -6, end: 1.5, trimStrat: 1 }]);
		const error = out.results[0].error as string;
		expect(error).toContain("unknown fields volume, end, trimStrat");
		expect(error).toContain("volume goes in params: params.volume");
		expect(error).toContain("send duration: end = start + duration");
		expect(error).toContain("set takes ");
		expect(error).toContain("trimStart");
	});

	test("text and effect settings point to where they go", () => {
		const error = run([{ op: "set", match: { agentId: "A" }, text: "hi", effectParams: { intensity: 60 } }]).results[0].error as string;
		expect(error).toContain("unknown fields text, effectParams");
		expect(error).toContain("send params.content, or caption.text for a caption");
		expect(error).toContain("an effect's settings go in params");
	});

	test("known fields still apply, also with force and onConflict, and other ops go on", () => {
		const out = run([
			{ op: "set", match: { agentId: "A" }, typo: 1 },
			{ op: "set", match: { agentId: "B" }, duration: 1, params: { volume: -6 }, force: true, onConflict: "refuse" },
		]);
		expect(out.results.map((result: { ok: boolean }) => result.ok)).toEqual([false, true]);
		const b = out.scenes[0].tracks.main.elements[1];
		expect(b.duration).toBe(T(1));
		expect(b.params.volume).toBe(-6);
	});
});
