import { expect, spyOn, test } from "bun:test";
import { Path2D } from "@napi-rs/canvas";
import { buildDefaultMaskInstance, getMaskDefinition, registerDefaultMasks } from "@/masks";
import { CanvasRenderer } from "./canvas-renderer";
import { buildFrameDescriptor } from "./compositor/frame-descriptor";
import type { TextureCanvasDrawFn } from "./compositor/types";
import { BlurBackgroundNode } from "./nodes/blur-background-node";
import { GraphicNode } from "./nodes/graphic-node";
import { ImageNode } from "./nodes/image-node";
import { RootNode } from "./nodes/root-node";
import { TICKS_PER_SECOND } from "@/wasm";
import * as graphics from "./renderer-device";
import { resolveRenderTree } from "./resolve";

const visual = {
	timeOffset: 0, duration: 1, trimStart: 0, trimEnd: 0, opacity: 1,
	transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 },
};
const fps = { numerator: 30, denominator: 1 };

async function withSurfaces(run: (fixture: {
	allocations: { width: number; height: number }[];
	context: Parameters<TextureCanvasDrawFn>[0];
}) => Promise<void>) {
	const allocations: { width: number; height: number }[] = [];
	class TestImage {
		naturalWidth = 12_000;
		naturalHeight = 1000;
		width = this.naturalWidth;
		height = this.naturalHeight;
		onload?: () => void;
		set src(_url: string) { this.onload?.(); }
	}
	const context = {
		drawImage() {}, scale() {}, save() {}, restore() {}, translate() {}, rotate() {},
		fill() {}, stroke() {},
	} as unknown as Parameters<TextureCanvasDrawFn>[0];
	class TestCanvas {
		constructor(public width: number, public height: number) {
			allocations.push({ width, height });
		}
		getContext() { return context; }
	}
	const globals = { Image: TestImage, OffscreenCanvas: TestCanvas, Path2D, document: { createElement: () => ({}) } };
	const descriptors = Object.getOwnPropertyDescriptors(globalThis);
	const limits = spyOn(graphics, "getRendererLimits")
		.mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	try {
		for (const [name, value] of Object.entries(globals)) {
			Object.defineProperty(globalThis, name, { value, configurable: true });
		}
		await run({ allocations, context });
	} finally {
		limits.mockRestore();
		for (const name of Object.keys(globals)) {
			if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
			else Reflect.deleteProperty(globalThis, name);
		}
	}
}

test("large saved canvases fit the preview but full-size capture reports the device limit", () =>
	withSurfaces(async () => {
		const dimensions = { width: 7680, height: 4320, fps };
		const renderer = new CanvasRenderer(dimensions);
		expect({ width: renderer.outputWidth, height: renderer.outputHeight }).toEqual({ width: 4096, height: 2304 });
		expect(() => new CanvasRenderer({ ...dimensions, requireFullSize: true })).toThrow("4096 pixels per side");
	}));

test("an invalid saved canvas keeps preview available for repair", () =>
	withSurfaces(async () => {
		const dimensions = { width: 1e30, height: 1080, fps };
		const renderer = new CanvasRenderer(dimensions);
		expect({ width: renderer.outputWidth, height: renderer.outputHeight }).toEqual({ width: 1920, height: 1080 });
		expect(() => new CanvasRenderer({ ...dimensions, requireFullSize: true })).toThrow("positive whole numbers");
	}));

test("large foreground and blurred backdrop images share safe pixels and keep their aspect ratio", () =>
	withSurfaces(async ({ allocations }) => {
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps, exactFrames: true });
		const source = { mediaId: "panorama", url: "blob:surface-limits-panorama" };
		const image = new ImageNode({ ...visual, ...source });
		const blur = new BlurBackgroundNode({
			...visual, ...source, file: new File([], "panorama.jpg"), mediaType: "image", blurIntensity: 20,
		});
		const node = new RootNode({ duration: 1 }).add(blur).add(image);
		await resolveRenderTree({ node, renderer, time: 0 });
		const { frame, textures } = await buildFrameDescriptor({ node, renderer });
		expect(allocations).toEqual([{ width: 4096, height: 341 }]);
		expect(blur.resolved?.backdropSource.source).toBe(image.resolved?.source);
		expect(textures[1]).toMatchObject({ width: 4096, height: 341 });
		expect(frame.items[1]).toMatchObject({ transform: { width: 1920, height: 160 } });
	}));

test("zoomed icons, masks and strokes fit their backing surfaces without shrinking the layer", () =>
	withSurfaces(async ({ allocations, context }) => {
		registerDefaultMasks();
		const mask = buildDefaultMaskInstance({ maskType: "rectangle" });
		mask.params.strokeWidth = 5;
		const icon = new GraphicNode({
			...visual,
			definitionId: "icon",
			params: {},
			masks: [mask],
			transform: { ...visual.transform, scaleX: -8, scaleY: 8, rotate: 45 },
		});
		const renderer = new CanvasRenderer({ width: 3840, height: 2160, fps });
		const node = new RootNode({ duration: 1 }).add(icon);
		await resolveRenderTree({ node, renderer, time: 0 });
		const { frame, textures } = await buildFrameDescriptor({ node, renderer });
		for (const texture of textures) {
			if (texture.kind === "rendered") texture.draw(context);
		}
		expect(frame.items[0]).toMatchObject({
			transform: { width: 17_280, height: 17_280, rotationDegrees: 45, flipX: true },
		});
		// The outline is drawn straight into its own texture, of the clip's backing size, and placed with the
		// clip's transform (not a canvas-sized texture).
		expect(frame.items[1]).toMatchObject({
			textureId: expect.stringContaining(":mask-stroke"),
			transform: { width: 17_280, height: 17_280, rotationDegrees: 45, flipX: true },
		});
		expect(textures.find((texture) => texture.id.endsWith(":mask-stroke"))).toMatchObject({ width: 2160, height: 2160 });
		// So is the mask: the compositor places it with the clip's transform.
		expect(textures.find((texture) => texture.id.endsWith(":mask"))).toMatchObject({ width: 2160, height: 2160 });
		expect(frame.items[0]).toMatchObject({
			masks: [{ transform: { width: 17_280, height: 17_280, rotationDegrees: 45, flipX: true } }],
		});
		expect(allocations).toEqual([{ width: 4096, height: 4096 }]);
	}));

test("a masked clip's outline is not drawn again when the clip only moves or turns", () =>
	withSurfaces(async () => {
		registerDefaultMasks();
		const mask = buildDefaultMaskInstance({ maskType: "rectangle" });
		mask.params.strokeWidth = 8;
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps });
		const strokeHash = async (transform: typeof visual.transform) => {
			const icon = new GraphicNode({ ...visual, definitionId: "icon", params: {}, masks: [mask], transform });
			const node = new RootNode({ duration: 1 }).add(icon);
			await resolveRenderTree({ node, renderer, time: 0 });
			const { textures } = await buildFrameDescriptor({ node, renderer });
			const stroke = textures.find((texture) => texture.id.endsWith(":mask-stroke"));
			return stroke?.kind === "rendered" ? stroke.contentHash : undefined;
		};
		const still = await strokeHash(visual.transform);
		expect(still).toBeString();
		expect(await strokeHash({ ...visual.transform, position: { x: 300, y: -120 }, rotate: 30 })).toBe(still);
		expect(await strokeHash({ ...visual.transform, scaleX: 2, scaleY: 2 })).not.toBe(still);
	}));

test("a masked clip's mask is not drawn again when the clip only moves or turns", () =>
	withSurfaces(async () => {
		registerDefaultMasks();
		const mask = buildDefaultMaskInstance({ maskType: "ellipse" });
		mask.params.feather = 20;
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps });
		const maskHash = async (transform: typeof visual.transform) => {
			const icon = new GraphicNode({ ...visual, definitionId: "icon", params: {}, masks: [mask], transform });
			const node = new RootNode({ duration: 1 }).add(icon);
			await resolveRenderTree({ node, renderer, time: 0 });
			const { textures } = await buildFrameDescriptor({ node, renderer });
			const drawn = textures.find((texture) => texture.id.endsWith(":mask"));
			return drawn?.kind === "rendered" ? drawn.contentHash : undefined;
		};
		const still = await maskHash(visual.transform);
		expect(still).toBeString();
		expect(await maskHash({ ...visual.transform, position: { x: 300, y: -120 }, rotate: 30 })).toBe(still);
		expect(await maskHash({ ...visual.transform, scaleX: 2, scaleY: 2 })).not.toBe(still);
	}));

test("a mask with keyframes is drawn as it is at each time, and only again when it changes", () =>
	withSurfaces(async () => {
		registerDefaultMasks();
		const mask = buildDefaultMaskInstance({ maskType: "rectangle" });
		mask.params.strokeWidth = 4;
		const key = (id: string, time: number, value: number) => ({ id, time, value, segmentToNext: "linear", tangentMode: "flat" });
		const animations = { [`masks.${mask.id}.params.width`]: { keys: [key("a", 0, 0), key("b", TICKS_PER_SECOND / 2, 1)] } };
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps });
		const at = async (time: number) => {
			const icon = new GraphicNode({ ...visual, duration: TICKS_PER_SECOND, definitionId: "icon", params: {}, masks: [mask], animations: animations as never });
			const node = new RootNode({ duration: TICKS_PER_SECOND }).add(icon);
			await resolveRenderTree({ node, renderer, time });
			const { textures } = await buildFrameDescriptor({ node, renderer });
			const hash = (end: string) => {
				const texture = textures.find((candidate) => candidate.id.endsWith(end));
				return texture?.kind === "rendered" ? texture.contentHash : undefined;
			};
			return { body: hash(":mask"), outline: hash(":mask-stroke") };
		};
		const [closed, quarter, half, later] = [await at(0), await at(TICKS_PER_SECOND / 4), await at(TICKS_PER_SECOND / 2), await at((TICKS_PER_SECOND * 3) / 4)];
		expect(new Set([closed.body, quarter.body, half.body]).size).toBe(3);
		expect(later).toEqual(half);
		// A box closed to nothing has no outline left either.
		expect(closed.outline).toBeUndefined();
		expect(quarter.outline).toBeString();
	}));

test("bars opened by keyframes start from nothing, not from a line", () =>
	withSurfaces(async () => {
		registerDefaultMasks();
		const { body } = getMaskDefinition("cinematic-bars").renderer;
		if (body.kind !== "fillPath") throw new Error("Expected a path");
		const { params } = buildDefaultMaskInstance({ maskType: "cinematic-bars" });
		const heightAt = (height: number) => {
			const [, top, , bottom] = (body.buildPath({ resolvedParams: { ...params, height } as never, width: 400, height: 200 }) as Path2D).computeTightBounds();
			return bottom - top;
		};
		expect([heightAt(0), heightAt(0.004), heightAt(0.5)].map((height) => Math.round(height * 10) / 10)).toEqual([0, 0.8, 100]);
	}));

test("an enlarged icon keeps its full raster resolution when it fits the device", () =>
	withSurfaces(async ({ allocations }) => {
		const icon = new GraphicNode({
			...visual, definitionId: "icon", params: {},
			transform: { ...visual.transform, scaleX: 3, scaleY: 3 },
		});
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps });
		const node = new RootNode({ duration: 1 }).add(icon);
		await resolveRenderTree({ node, renderer, time: 0 });
		await buildFrameDescriptor({ node, renderer });
		expect(allocations).toEqual([{ width: 3240, height: 3240 }]);
	}));
