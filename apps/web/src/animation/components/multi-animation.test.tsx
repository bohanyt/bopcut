import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { isAnimatable, offeredPresets, presetUpdates, sharedPresets } = await import("./multi-animation");
const { readAnimationPresets } = await import("@/animation/presets");

const clip = (id: string, type: string, params: Record<string, unknown> = {}) =>
	({ id, type, name: id, startTime: 0, duration: 2 * 120_000, params }) as unknown as TimelineElement;

test("each side reads the preset all clips share, none when none has one, else mixed (#1450)", () => {
	const faded = clip("a", "text", { "animation.in": "fade", "animation.inDuration": 0.3 });
	const popped = clip("b", "text", { "animation.in": "pop", "animation.out": "fade" });
	expect(sharedPresets([faded, { ...faded, id: "c" } as TimelineElement])).toEqual({ in: "fade", out: "none" });
	expect(sharedPresets([faded, popped])).toEqual({ in: "mixed", out: "mixed" });
	expect(sharedPresets([clip("d", "video"), clip("e", "image")])).toEqual({ in: "none", out: "none" });
});

test("typewriter is offered only when every clip is text; sound and effect clips take no animation (#1450)", () => {
	expect(offeredPresets({ side: "in", elements: [clip("a", "text"), clip("b", "text")] })).toContain("typewriter");
	expect(offeredPresets({ side: "in", elements: [clip("a", "text"), clip("b", "video")] })).not.toContain("typewriter");
	expect(offeredPresets({ side: "out", elements: [clip("a", "video")] })[0]).toBe("none");
	expect(["video", "image", "text", "graphic", "compound", "audio", "effect"].filter((type) => isAnimatable(clip("x", type))))
		.toEqual(["video", "image", "text", "graphic", "compound"]);
});

test("a preset goes on every clip at its own length, keeping the other side and the rest of the params (#1450)", () => {
	const clips = [
		{ trackId: "t1", element: clip("a", "text", { content: "hi", "animation.out": "fade", "animation.outDuration": 0.4 }) },
		{ trackId: "t2", element: clip("b", "video", { volume: -3 }) },
	];
	const updates = presetUpdates({ clips, side: "in", type: "pop" });
	expect(updates.map(({ trackId, elementId }) => [trackId, elementId])).toEqual([["t1", "a"], ["t2", "b"]]);
	const after = updates.map(({ patch }, index) => ({ ...clips[index].element, params: patch.params }) as TimelineElement);
	expect(after.map((element) => readAnimationPresets(element).in?.type)).toEqual(["pop", "pop"]);
	expect(readAnimationPresets(after[0]).out).toEqual({ type: "fade", duration: 0.4 });
	expect(after[0].params).toMatchObject({ content: "hi" });
	expect(after[1].params).toMatchObject({ volume: -3 });
	// A clip that cannot take it is left out: typewriter is for text.
	expect(presetUpdates({ clips, side: "in", type: "typewriter" }).map(({ elementId }) => elementId)).toEqual(["a"]);
	// None takes each clip's preset off that side.
	const none = presetUpdates({ clips: [clips[0]], side: "out", type: "none" });
	expect(readAnimationPresets({ ...clips[0].element, params: none[0].patch.params } as TimelineElement).out).toBeNull();
});

test("with several clips selected, Properties offers their animation as one edit, leaving locked clips out (#1450)", async () => {
	const panel = (await Bun.file(new URL("../../components/editor/panels/properties/index.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(panel).toContain("<MultiAnimationSection refs={selectedElements} />");
	const section = (await Bun.file(new URL("./multi-animation.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(section).toContain(".filter(({ track, element }) => isAnimatable(element) && !isLockedElement(track, element))");
	expect(section).toContain("if (updates.length) editor.timeline.updateElements({ updates });");
	expect(section).toContain('<SelectValue placeholder={t("properties.animationMixed")} />');
});
