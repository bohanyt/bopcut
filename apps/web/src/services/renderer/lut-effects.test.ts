import { expect, mock, spyOn, test } from "bun:test";
import { Path2D } from "@napi-rs/canvas";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { registerDefaultEffects } = await import("@/effects");
const { registerDefaultGraphics } = await import("@/graphics");
const { CanvasRenderer } = await import("./canvas-renderer");
const { buildFrameDescriptor } = await import("./compositor/frame-descriptor");
const graphics = await import("./renderer-device");
const { resolveRenderTree } = await import("./resolve");
const { buildScene, collectVisibleLuts } = await import("./scene-builder");

registerDefaultEffects();
registerDefaultGraphics();

const T = (seconds: number) => seconds * TICKS_PER_SECOND;
const lut = (id: string, text = `LUT_3D_SIZE 2\n${"0.5 0.5 0.5\n".repeat(8)}`) => ({ id, name: `${id}.cube`, type: "lut", file: new File([text], `${id}.cube`) }) as MediaAsset;
const effect = (type: string, params: Record<string, unknown>, enabled = true) => ({ id: `${type}-${JSON.stringify(params)}`, type, params, enabled });
const shape = (id: string, effects: unknown[], extra: Record<string, unknown> = {}) => ({
	id, type: "graphic", name: id, definitionId: "rectangle", startTime: 0, duration: T(4), trimStart: 0, trimEnd: 0, params: {}, effects, ...extra,
}) as unknown as TimelineElement;
const layer = (params: Record<string, unknown>) => ({
	id: "layer", type: "effect", name: "Look layer", effectType: "lut", startTime: 0, duration: T(4), trimStart: 0, trimEnd: 0, params,
}) as unknown as TimelineElement;
const sceneOf = (elements: TimelineElement[], id = "main"): TScene => ({
	id, name: id, isMain: id === "main", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: {
		main: { id: `${id}-main`, name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: elements.map((element, index) => ({ id: `${id}-${index}`, name: element.name, type: element.type === "effect" ? "effect" : "graphic", hidden: false, elements: [element] })),
		audio: [],
	} as unknown as SceneTracks,
}) as TScene;

/** The first frame of `elements` (the first on top), as the compositor gets it. */
async function frameOf(elements: TimelineElement[], mediaAssets: MediaAsset[]) {
	class TestCanvas {
		constructor(public width: number, public height: number) {}
		getContext() { return new Proxy({}, { get: () => () => {} }); }
	}
	const globals = { OffscreenCanvas: TestCanvas, Path2D, document: { createElement: () => ({}) } };
	const before = Object.getOwnPropertyDescriptors(globalThis) as Record<string, PropertyDescriptor>;
	const limits = spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	const failed: string[] = [];
	try {
		for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
		const scene = sceneOf(elements);
		const canvasSize = { width: 1920, height: 1080 };
		const node = buildScene({ tracks: scene.tracks, mediaAssets, duration: T(4), canvasSize, background: { type: "color", color: "#000000" }, scenes: [scene] });
		const renderer = new CanvasRenderer({ ...canvasSize, fps: { numerator: 30, denominator: 1 }, onMediaFailure: (mediaId) => failed.push(mediaId) });
		await resolveRenderTree({ node, renderer, time: 0 });
		const { frame, textures } = await buildFrameDescriptor({ node, renderer });
		return { items: JSON.parse(JSON.stringify(frame.items)) as Record<string, unknown>[], tables: textures.filter((texture) => texture.kind === "table"), failed };
	} finally {
		limits.mockRestore();
		for (const name of Object.keys(globals)) {
			if (before[name]) Object.defineProperty(globalThis, name, before[name]);
			else Reflect.deleteProperty(globalThis, name);
		}
	}
}
const shaders = (items: unknown) => [...JSON.stringify(items).matchAll(/"shader":"(lut-[13]d)"/g)].map(([, shader]) => shader);

test("a clip and an adjustment layer with one LUT send its colors once, and their passes name them", async () => {
	const { items, tables } = await frameOf([
		layer({ mediaId: "look", strength: 50 }),
		shape("box", [effect("lut", { mediaId: "look", strength: 60 }), effect("curves", { master: "0/0 0.5/0.6 1/1" })]),
	], [lut("look")]);
	expect(tables).toHaveLength(2);
	const [cube, curves] = ["lut-3d", "lut-1d"].map((shader) => tables.find(({ table }) => (shader === "lut-3d" ? table.depth === 2 : table.depth === 1)));
	expect(cube?.id).toStartWith("effect-table:lut:");
	expect(curves?.id).toStartWith("effect-table:curves:");
	const text = JSON.stringify(items);
	expect(text.split(`"table":"${cube?.id}"`)).toHaveLength(4); // the clip's, and the layer's under both its names
	expect(text.split(`"table":"${curves?.id}"`)).toHaveLength(2);
	expect(shaders(items)).toContain("lut-3d");
	// The colors themselves stay out of the frame.
	expect(text).not.toContain("values");
});

test("a LUT that is off, not chosen, or gone from the project draws the clip without it", async () => {
	const { tables, items } = await frameOf([
		shape("a", [effect("lut", { mediaId: "look", strength: 100 }, false)]),
		shape("b", [effect("lut", { mediaId: "", strength: 100 })]),
		shape("c", [effect("lut", { mediaId: "gone", strength: 100 })]),
	], [lut("look")]);
	expect(tables).toEqual([]);
	expect(shaders(items)).toEqual([]);
});

test("a LUT file damaged since it was imported is reported, and the picture is drawn without it", async () => {
	const { tables, failed } = await frameOf([shape("a", [effect("lut", { mediaId: "look", strength: 100 })])], [lut("look", "broken")]);
	expect(tables).toEqual([]);
	expect(failed).toEqual(["look"]);
});

test("the LUTs an export shows: on clips, layers and inside compounds, not those off, hidden or past its end", () => {
	const inner = sceneOf([shape("inside", [effect("lut", { mediaId: "deep", strength: 100 })])], "inner");
	const main = sceneOf([
		layer({ mediaId: "look", strength: 50 }),
		shape("box", [effect("lut", { mediaId: "box-look", strength: 60 }), effect("lut", { mediaId: "off", strength: 60 }, false)]),
		shape("hidden", [effect("lut", { mediaId: "hidden", strength: 60 })], { hidden: true }),
		shape("late", [effect("lut", { mediaId: "late", strength: 60 })], { startTime: T(5) }),
		{ id: "box-2", type: "compound", name: "Compound", sceneId: "inner", startTime: 0, duration: T(2), trimStart: 0, trimEnd: 0, params: {} } as unknown as TimelineElement,
	]);
	const luts = collectVisibleLuts({ tracks: main.tracks, scenes: [main, inner], duration: T(4) });
	expect(luts.map(({ mediaId, name }) => [mediaId, name]).sort()).toEqual([["box-look", "box"], ["deep", "inside"], ["look", "Look layer"]]);
});
