import { describe, expect, mock, test } from "bun:test";
import type { AgentElement } from "@/agent/elements";
import type { PendingKeyframe } from "@/agent/elements";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { buildAgentElement } = await import("./elements");
const { buildAgentCompound } = await import("./compound-content");

const canvas = { width: 1920, height: 1080 };
const half = { "transform.scaleX": 0.5, "transform.scaleY": 0.5 };
const zoom = [{ path: "scale", time: 1, value: 2 }];

/** The values a bundle's `scale: 2` keyframe stores on each axis. */
function stored(keyframes: PendingKeyframe[]) {
	return ["transform.scaleX", "transform.scaleY"].map((path) => keyframes.find((key) => key.propertyPath === path)?.value);
}

describe("a bundle's scale keyframe is a multiple of the element's own scale, as for a draft set", () => {
	const cases: Array<[string, AgentElement]> = [
		["title", { name: "Title", start: 0, duration: 3, text: "Halo", params: half, keyframes: zoom } as AgentElement],
		["caption", { name: "Caption", start: 0, duration: 3, caption: { text: "Halo semua" }, params: half, keyframes: zoom } as AgentElement],
		["graphic", { name: "Box", start: 0, duration: 3, graphic: { definitionId: "rectangle", params: {} }, params: half, keyframes: zoom } as AgentElement],
	];
	for (const [kind, e] of cases) {
		test(kind, () => {
			const keyframes: PendingKeyframe[] = [];
			buildAgentElement({ e, trackId: "t", canvas, keyframes, attachments: [], rules: [], motions: [] });
			expect(stored(keyframes)).toEqual([1, 1]);
		});
	}

	test("a clip with its own scale in params", () => {
		const keyframes: PendingKeyframe[] = [];
		const media = { id: "m", type: "video" as const, width: 1920, height: 1080, duration: 10 };
		buildAgentElement({ e: { name: "clip", start: 0, duration: 2, asset: "a", params: half, keyframes: zoom } as AgentElement, media: media as never, trackId: "t", canvas, keyframes, attachments: [], rules: [], motions: [] });
		expect(stored(keyframes)).toEqual([1, 1]);
	});

	test("a compound clip", () => {
		const ctx = { canvas, keyframes: [] as PendingKeyframe[], mediaFor: () => undefined, existing: [], created: [], attachments: [], rules: [], motions: [] };
		buildAgentCompound({ e: { name: "Group", start: 0, duration: 2, compound: { overlay: [{ name: "Titles", type: "text", elements: [{ name: "Inner", start: 0, duration: 2, text: "Halo" }] }] }, params: half, keyframes: zoom } as unknown as AgentElement, hostSceneId: "main", ctx });
		const host = ctx.keyframes.filter((key) => key.sceneId === "main");
		expect(stored(host)).toEqual([1, 1]);
	});

	test("other paths keep their value", () => {
		const keyframes: PendingKeyframe[] = [];
		buildAgentElement({ e: { name: "Title", start: 0, duration: 3, text: "Halo", params: half, keyframes: [{ path: "opacity", time: 1, value: 0.4 }] } as AgentElement, trackId: "t", canvas, keyframes, attachments: [], rules: [], motions: [] });
		expect(keyframes.map((key) => [key.propertyPath, key.value])).toEqual([["opacity", 0.4]]);
	});
});

test("an adjustment layer's keyframes name its settings", async () => {
	(await import("@/effects")).registerDefaultEffects();
	const keyframes: PendingKeyframe[] = [];
	const e = { name: "Warm", start: 0, duration: 2, effect: "color-adjust", effectParams: { temperature: 30 }, keyframes: [{ path: "temperature", time: 0, value: 0 }, { path: "temperature", time: 2, value: 60 }] } as AgentElement;
	buildAgentElement({ e, trackId: "t", canvas, keyframes, attachments: [], rules: [], motions: [] });
	expect(keyframes.map((key) => [key.propertyPath, key.time, key.value])).toEqual([["params.temperature", 0, 0], ["params.temperature", 2, 60]]);
});
