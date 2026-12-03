import { expect, mock, spyOn, test } from "bun:test";
import type { ElementAnimations } from "@/animation/types";
import { upsertPathKeyframe } from "@/animation";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { buildDefaultParamValues } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { resolveAnimationTarget } = await import("@/timeline/animation-targets");
const { getElementExpandedRows } = await import("@/timeline/components/expanded-layout");
const { CanvasRenderer } = await import("./canvas-renderer");
const { EffectLayerNode } = await import("./nodes/effect-layer-node");
const { RootNode } = await import("./nodes/root-node");
const graphics = await import("./renderer-device");
const { resolveRenderTree } = await import("./resolve");

registerDefaultEffects();

const second = TICKS_PER_SECOND;

/** A Blur adjustment layer from 1 s to 3 s whose intensity goes from 0 to 40 over its span. */
function rampedBlur(): TimelineElement {
	const layer = {
		id: "fx", type: "effect", name: "Blur", effectType: "blur", startTime: second, duration: 2 * second, trimStart: 0, trimEnd: 0,
		params: buildDefaultParamValues(effectsRegistry.get("blur").params),
	} as unknown as TimelineElement;
	const target = resolveAnimationTarget({ element: layer, path: "params.intensity" });
	if (!target) throw new Error("an adjustment layer's intensity cannot be animated");
	let animations: ElementAnimations | undefined;
	for (const [time, value] of [[0, 0], [2 * second, 40]]) {
		animations = upsertPathKeyframe({
			animations, propertyPath: "params.intensity", time: time as MediaTime, value, interpolation: "linear",
			channelLayout: target.channelLayout, coerceValue: target.coerceValue,
		});
	}
	return { ...layer, animations } as TimelineElement;
}

test("an adjustment layer's keyframed setting is read at the playhead", async () => {
	const element = rampedBlur() as TimelineElement & { effectType: string; params: Record<string, number> };
	const layer = new EffectLayerNode({
		effectType: element.effectType, effectParams: element.params, animations: element.animations,
		timeOffset: element.startTime, duration: element.duration,
	});
	const limits = spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	const doc = globalThis.document;
	Object.defineProperty(globalThis, "document", { value: { createElement: () => ({ width: 0, height: 0 }) }, configurable: true });
	try {
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 } });
		const root = new RootNode({ duration: 10 * second }).add(layer);
		// At its first keyframe the blur is 0: nothing to draw.
		await resolveRenderTree({ node: root, renderer, time: second });
		expect(layer.resolved).toBeNull();
		// Halfway, intensity 20: sigma 20 / 5 = 4 texels across a 1920-wide frame.
		await resolveRenderTree({ node: root, renderer, time: 2 * second });
		expect(layer.resolved?.passes[0]?.uniforms.u_sigma).toBeCloseTo(4, 5);
	} finally {
		limits.mockRestore();
		if (doc) Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
		else Reflect.deleteProperty(globalThis, "document");
	}
});

test("an adjustment layer's keyframe lane is named like its setting", () => {
	const rows = getElementExpandedRows({ element: rampedBlur() });
	expect(rows.map(({ propertyPath, labelKey }) => [propertyPath, labelKey])).toEqual([["params.intensity", "params.intensity"]]);
});

test("a setting the effect does not have cannot be animated", () => {
	const layer = rampedBlur();
	expect(resolveAnimationTarget({ element: layer, path: "params.saturation" })).toBeNull();
	expect(resolveAnimationTarget({ element: { ...layer, effectType: "color-adjust" } as TimelineElement, path: "params.saturation" })).not.toBeNull();
});
