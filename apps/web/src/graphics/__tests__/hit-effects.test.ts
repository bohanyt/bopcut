import { describe, expect, spyOn, test } from "bun:test";
import { Canvas, createCanvas, Path2D } from "@napi-rs/canvas";
import { buildDefaultParamValues } from "@/params/registry";
import type { ParamValues } from "@/params";
import { TICKS_PER_SECOND } from "@/wasm";
import { getGraphicDefinition } from "..";
import { HIT_STEPS_PER_SECOND, hitEffectGraphicDefinitions } from "../definitions/hit-effects";
import type { GraphicDefinition } from "../types";

/** The alpha channel of `definition` drawn at `seconds` of a one-second clip (no time: a still). */
function draw(definition: GraphicDefinition, seconds: number | null, params: ParamValues = {}): Uint8ClampedArray {
	const canvas = createCanvas(128, 128);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	definition.render({
		ctx,
		params: { ...buildDefaultParamValues(definition.params), ...params },
		width: 128,
		height: 128,
		...(seconds === null ? {} : { time: { seconds, duration: 1 } }),
	});
	const pixels = ctx.getImageData(0, 0, 128, 128).data;
	return pixels.filter((_, index) => index % 4 === 3);
}
const inked = (alpha: Uint8ClampedArray) => alpha.reduce((count, value) => count + (value > 20 ? 1 : 0), 0);
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.every((value, index) => value === b[index]);

describe("hit effects (#1707)", () => {
	test("each is a graphic that plays over its clip, drawn the same for the same moment", () => {
		for (const definition of hitEffectGraphicDefinitions) {
			expect(getGraphicDefinition({ definitionId: definition.id })).toBe(definition);
			expect(definition.animated).toBeDefined();
			// A still (its picture in the shapes list) shows the effect.
			expect(inked(draw(definition, null))).toBeGreaterThan(0);
			const middle = draw(definition, 0.45);
			expect(inked(middle)).toBeGreaterThan(0);
			expect(same(draw(definition, 0.45), middle)).toBe(true);
			// Another variation draws something else.
			if (definition.params.some(({ key }) => key === "seed")) expect(same(draw(definition, 0.45, { seed: 7 }), middle)).toBe(false);
		}
	});

	test("the burst and the speed lines change 12 times a second; the burst and the slash are gone at the end", () => {
		const [burst, speedLines, sparkles, slash] = hitEffectGraphicDefinitions;
		const step = 1 / HIT_STEPS_PER_SECOND;
		// Within one step the lines stay; the next step draws new ones.
		const at = 5.5 * step;
		expect(same(draw(speedLines, at), draw(speedLines, at + step * 0.3))).toBe(true);
		expect(same(draw(speedLines, at), draw(speedLines, at + step))).toBe(false);
		expect(same(draw(burst, at), draw(burst, at + step))).toBe(false);
		expect(inked(draw(burst, 0))).toBe(0);
		expect(inked(draw(burst, 1))).toBe(0);
		expect(inked(draw(slash, 0.999))).toBe(0);
		expect(inked(draw(sparkles, 0))).toBe(0);
		// A single sparkle shows in its picture (the middle of the clip).
		expect(inked(draw(sparkles, null, { count: 1 }))).toBeGreaterThan(0);
		// Straight speed lines go along their angle: turned a quarter, the picture turns too.
		const across = draw(speedLines, 0.45, { kind: "straight", angle: 0 });
		const down = draw(speedLines, 0.45, { kind: "straight", angle: 90 });
		const rows = (alpha: Uint8ClampedArray) => Array.from({ length: 128 }, (_, y) => alpha.slice(y * 128, y * 128 + 128).some((value) => value > 20));
		const columns = (alpha: Uint8ClampedArray) => Array.from({ length: 128 }, (_, x) => Array.from({ length: 128 }, (_, y) => alpha[y * 128 + x]).some((value) => value > 20));
		// Lines across leave whole empty rows between them; lines down leave empty columns.
		expect(rows(across).filter((filled) => !filled).length).toBeGreaterThan(columns(across).filter((filled) => !filled).length);
		expect(columns(down).filter((filled) => !filled).length).toBeGreaterThan(rows(down).filter((filled) => !filled).length);
	});

	test("in the renderer an animated graphic is drawn again into the same surface for each moment; a shape is drawn once", async () => {
		const { CanvasRenderer } = await import("@/services/renderer/canvas-renderer");
		const { buildFrameDescriptor } = await import("@/services/renderer/compositor/frame-descriptor");
		const { GraphicNode } = await import("@/services/renderer/nodes/graphic-node");
		const { RootNode } = await import("@/services/renderer/nodes/root-node");
		const { resolveRenderTree } = await import("@/services/renderer/resolve");
		const device = await import("@/services/renderer/renderer-device");
		const allocations: number[] = [];
		class CountedCanvas extends Canvas {
			constructor(width: number, height: number) {
				super(width, height);
				allocations.push(width);
			}
		}
		const globals = { OffscreenCanvas: CountedCanvas, Path2D, document: { createElement: () => ({}) } };
		const descriptors = Object.getOwnPropertyDescriptors(globalThis);
		const limits = spyOn(device, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
		try {
			for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true });
			const renderer = new CanvasRenderer({ width: 640, height: 360, fps: { numerator: 30, denominator: 1 } });
			const textureAt = async (definitionId: string, seconds: number) => {
				const graphic = nodes[definitionId];
				const node = new RootNode({ duration: TICKS_PER_SECOND }).add(graphic);
				await resolveRenderTree({ node, renderer, time: Math.round(seconds * TICKS_PER_SECOND) });
				const { textures } = await buildFrameDescriptor({ node, renderer });
				const texture = textures.find((candidate) => candidate.id.endsWith(":source"));
				if (texture?.kind !== "external") throw new Error("Expected the graphic's texture");
				return { source: texture.source, version: texture.version };
			};
			const visual = {
				timeOffset: 0, duration: TICKS_PER_SECOND, trimStart: 0, trimEnd: 0, opacity: 1,
				transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 },
			};
			const nodes: Record<string, InstanceType<typeof GraphicNode>> = {
				"hit-burst": new GraphicNode({ ...visual, definitionId: "hit-burst", params: {} }),
				star: new GraphicNode({ ...visual, definitionId: "star", params: {} }),
			};
			const early = await textureAt("hit-burst", 0.2);
			const late = await textureAt("hit-burst", 0.5);
			expect(late.source).toBe(early.source);
			expect(late.version).not.toBe(early.version);
			const burstAllocations = allocations.length;
			expect(burstAllocations).toBe(1);
			const shape = await textureAt("star", 0.2);
			const later = await textureAt("star", 0.5);
			expect(later).toEqual(shape);
			expect(allocations.length).toBe(burstAllocations + 1);
		} finally {
			limits.mockRestore();
			for (const name of Object.keys(globals)) {
				if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
				else Reflect.deleteProperty(globalThis, name);
			}
		}
	});

	test("smoke, the dust ring and the splash grow out of the middle and are gone at the end", () => {
		const [, , , , puff, ring, splash] = hitEffectGraphicDefinitions;
		const spread = (alpha: Uint8ClampedArray) => {
			let left = 128;
			let right = 0;
			let top = 128;
			let bottom = 0;
			for (let y = 0; y < 128; y++)
				for (let x = 0; x < 128; x++)
					if (alpha[y * 128 + x] > 20) {
						left = Math.min(left, x);
						right = Math.max(right, x);
						top = Math.min(top, y);
						bottom = Math.max(bottom, y);
					}
			return { width: right - left, top, bottom };
		};
		for (const definition of [puff, ring, splash]) {
			expect(inked(draw(definition, 0))).toBe(0);
			expect(inked(draw(definition, 0.999))).toBeLessThan(inked(draw(definition, 0.3)) * 0.05);
			// Early on it is small; then it spreads out.
			expect(spread(draw(definition, 0.5)).width).toBeGreaterThan(spread(draw(definition, 0.05)).width);
		}
		// The ring is wide and flat.
		const flat = spread(draw(ring, 0.5));
		expect(flat.width).toBeGreaterThan((flat.bottom - flat.top) * 2);
		// The puff drifts up as it goes.
		expect(spread(draw(puff, 0.7)).top).toBeLessThan(spread(draw(puff, 0.1)).top);
		// The splash goes up from below the middle; turned upside down, it goes down from above it.
		const up = spread(draw(splash, 0.4));
		const down = spread(draw(splash, 0.4, { angle: 180 }));
		expect(up.bottom).toBeGreaterThan(64);
		expect(down.top).toBeLessThan(64);
		expect(Math.abs(up.bottom - (127 - down.top))).toBeLessThanOrEqual(2);
	});
});
