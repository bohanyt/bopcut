import { expect, mock, test } from "bun:test";
import type { AgentElement, PendingKeyframe } from "@/agent/elements";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { buildAgentElement } = await import("./elements");

const canvas = { width: 1920, height: 1080 };
// A Lottie imports as a picture with a length (media/processing.ts).
const lottie = { id: "m", type: "image" as const, width: 512, height: 512, duration: 2 };
const build = (e: Partial<AgentElement>, media: object = lottie) => {
	const keyframes: PendingKeyframe[] = [];
	return buildAgentElement({ e: { name: "Confetti", start: 3, asset: "a", ...e } as AgentElement, media: media as never, trackId: "t", canvas, keyframes, attachments: [], rules: [], motions: [] });
};

test("a Lottie clip is as long as its animation and starts trimStart into it", () => {
	expect(build({}).duration).toBe(2 * TICKS_PER_SECOND);
	const trimmed = build({ trimStart: 0.5 });
	expect(trimmed.trimStart).toBe(0.5 * TICKS_PER_SECOND);
	expect(trimmed.duration).toBe(1.5 * TICKS_PER_SECOND);
	// Longer than the animation: it loops, so nothing caps the clip.
	const long = build({ duration: 6, trimStart: 0.5 });
	expect([long.duration, long.trimStart, long.sourceDuration]).toEqual([6 * TICKS_PER_SECOND, 0.5 * TICKS_PER_SECOND, undefined]);
});

test("a still picture keeps its default length and no trim", () => {
	const still = build({ trimStart: 1 }, { id: "p", type: "image", width: 800, height: 600 });
	expect([still.duration, still.trimStart]).toEqual([5 * TICKS_PER_SECOND, 0]);
});
