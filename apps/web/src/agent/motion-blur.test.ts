import { expect, mock, test } from "bun:test";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { buildSceneSnapshot } = await import("./snapshot");
const { buildScene } = await import("@/services/renderer/scene-builder");
const { TextNode } = await import("@/services/renderer/nodes/text-node");

const canvas = { width: 1920, height: 1080 };
const empty: TScene[] = [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], op: object) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: [op] as never, mediaFor: () => undefined, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false });
const title = (scenes: TScene[]) => scenes[0].tracks.overlay[0].elements[0] as TimelineElement & { params: Record<string, unknown> };
const keyframes = [{ path: "transform.positionX", time: 0, value: -1500 }, { path: "transform.positionX", time: 0.2, value: 0 }];
const add = { op: "add", track: { name: "Text", type: "text" }, element: { agent_id: "title", name: "Title", text: "Hello", start: 0, duration: 2, params: { motionBlur: true }, keyframes } };

test("a draft turns motion blur on and off, and the snapshot says so", () => {
	const { scenes, results } = run(empty, add);
	expect(results[0].error).toBeUndefined();
	expect(title(scenes).params.motionBlur).toBe(true);
	expect(JSON.stringify(buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() }))).toContain('"motionBlur":true');
	const off = run(scenes, { op: "set", match: { agentId: "title" }, params: { motionBlur: false } });
	expect([off.results[0].error, title(off.scenes).params.motionBlur]).toEqual([undefined, false]);
	const keyed = run(scenes, { op: "set", match: { agentId: "title" }, keyframes: [{ path: "motionBlur", time: 0, value: 1 }] });
	expect(keyed.results[0].error).toContain("motionBlur");
});

test("a clip with it is drawn with the project's shutter", () => {
	const { scenes } = run(empty, add);
	const root = buildScene({ tracks: scenes[0].tracks, mediaAssets: [], duration: (2 * TICKS_PER_SECOND) as MediaTime, canvasSize: canvas, background: { type: "color", color: "#000000" }, shutterAngle: 90, scenes });
	const texts = root.children.filter((node) => node instanceof TextNode);
	expect(texts.map((node) => (node.params as { shutterAngle?: number }).shutterAngle)).toEqual([90]);
});
