import { expect, mock, test } from "bun:test";
import { audio, scene, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const add = (...elements: Record<string, unknown>[]) => computeAgentDraft({
	scenes: [scene("main", {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [{ ...video("talk", 0, 6), agentId: "talk" }] },
		overlay: [],
		audio: [{ id: "t-a", name: "Voice", type: "audio", muted: false, elements: [audio("vo", 0, 6)] }],
	} as never)],
	ops: elements.map((element, i) => ({ op: "add", track: { name: `T${i}`, type: "text" }, element: { name: "Hook", start: 0, duration: 3, ...element } })) as unknown as DraftOp[],
	rootSceneId: "main", ripple: false, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, mediaFor: () => undefined,
} as never).results as { ok?: boolean; warnings?: string[] }[];

test("a title added with only words, a size and a color is told of once, with the op that gives it a design (L031)", () => {
	const plain = { text: "my cat runs my printer", params: { fontSize: 5, color: "#ffffff" } };
	const [first, second] = add({ agent_id: "hook", ...plain }, { agent_id: "end", ...plain });
	expect(first).toMatchObject({ ok: true, warnings: [expect.stringMatching(/^hook is in the plain default font\. .*"template":"slab-hook".*fontFamily "Montserrat"/)] });
	expect(second.ok).toBe(true);
	expect(second.warnings).toBeUndefined();
});

test("a text whose looks were chosen, also when they are plain on purpose, and a caption say nothing", () => {
	for (const params of [{ fontFamily: "Arial" }, { fontWeight: "bold" }, { "background.enabled": true }, { "stroke.inner.width": 0.1 }]) {
		expect(add({ agent_id: "hook", text: "Hello", params })[0]).toMatchObject({ ok: true });
		expect(add({ agent_id: "hook", text: "Hello", params })[0].warnings).toBeUndefined();
	}
	const caption = add({ agent_id: "said", text: "Hello", captionOf: "talk" })[0];
	expect(caption).toMatchObject({ ok: true });
	expect(caption.warnings).toBeUndefined();
});
