import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts, Path2D } from "@napi-rs/canvas";
import * as googleFonts from "@/fonts/google-fonts";
import { buildDefaultMaskInstance, registerDefaultMasks } from "@/masks";
import type { Mask, MaskType } from "@/masks/types";
import { getElementBounds } from "@/preview/element-bounds";
import { START_CAMERA } from "@/space3d/camera";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { CanvasRenderer } from "../canvas-renderer";
import { TextNode } from "../nodes/text-node";
import { resolveRenderTree } from "../resolve";
import { buildScene } from "../scene-builder";
import { areaQuad, boxQuad, clipMasks } from "./clip-mask";
import * as pictures from "./compound-pictures";
import { buildFrameDescriptor } from "./frame-descriptor";
import { textInScene } from "./space3d";
import type { FrameItemDescriptor, FrameSize, QuadTransformDescriptor, TextureUploadDescriptor } from "./types";

registerDefaultMasks();
const globals = { Path2D, OffscreenCanvas: Canvas, document: { createElement: () => createCanvas(1, 1) } };
const before = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
});
afterAll(() => {
	for (const [name, descriptor] of before) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else Reflect.deleteProperty(globalThis, name);
	}
});

const output: FrameSize = { width: 400, height: 200, outputWidth: 400, outputHeight: 200, renderScale: 1 };
const whole = { x: 0, y: 0, width: 400, height: 200 };
const quad = (centerX: number, centerY: number, width: number, height: number, rotationDegrees = 0, flipX = false, flipY = false): QuadTransformDescriptor =>
	({ centerX, centerY, width, height, rotationDegrees, flipX, flipY });
const maskOf = (type: MaskType, params: object = {}): Mask => {
	const mask = buildDefaultMaskInstance({ maskType: type, elementSize: { width: 120, height: 60 } });
	return { ...mask, params: { ...mask.params, ...params } } as Mask;
};

/** How much of each output pixel a texture placed with `transform` covers, as the compositor places it. */
function placed(texture: TextureUploadDescriptor | undefined, transform: QuadTransformDescriptor): (x: number, y: number) => number {
	if (texture?.kind !== "rendered") throw new Error("not drawn");
	const own = createCanvas(texture.width, texture.height);
	texture.draw(own.getContext("2d") as never);
	const canvas = createCanvas(400, 200);
	const ctx = canvas.getContext("2d");
	ctx.translate(transform.centerX, transform.centerY);
	ctx.rotate((transform.rotationDegrees * Math.PI) / 180);
	ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
	ctx.drawImage(own, -transform.width / 2, -transform.height / 2, transform.width, transform.height);
	const { data } = ctx.getImageData(0, 0, 400, 200);
	return (x, y) => data[(y * 400 + x) * 4 + 3];
}

function drawnMask(mask: Mask, frame: QuadTransformDescriptor, area?: typeof whole) {
	const textures = new Map<string, TextureUploadDescriptor>();
	const { masks: [layer], outlines: [outline] } = clipMasks({ masks: [mask], animations: undefined, localTime: 0, renderer: output, path: "p", frame, textures, ...(area && { area }) });
	return {
		layer, outline, textures,
		covers: placed(textures.get(layer.textureId), layer.transform),
		...(outline && { line: placed(textures.get(outline.textureId), outline.transform) }),
	};
}

describe("a mask on a clip that reaches out of its box", () => {
	const frames: [string, QuadTransformDescriptor][] = [
		["as it is", quad(200, 100, 120, 60)],
		["moved and turned", quad(230, 90, 120, 60, 25)],
		["turned and mirrored", quad(180, 110, 120, 60, -40, true)],
	];
	const masks: [string, Mask][] = [
		["a rectangle", maskOf("rectangle", { centerX: 0.2, width: 0.5, height: 0.6, rotation: 15 })],
		["an ellipse", maskOf("ellipse", { centerY: -0.1 })],
		["a split", maskOf("split", { centerX: 0.1, rotation: 30 })],
		["a soft split", maskOf("split", { centerX: 0.1, rotation: 30, feather: 20 })],
		["a band", maskOf("cinematic-bars", { centerY: 0.1, height: 0.3 })],
		["a text", maskOf("text", { content: "HO", fontSize: 60, fontFamily: GlobalFonts.families[0]?.family ?? "sans-serif" })],
	];
	for (const [where, frame] of frames) {
		for (const [name, mask] of masks) test(`${name} is in the box where it is on any other clip, ${where}`, () => {
			const [box, wide] = [drawnMask(mask, frame), drawnMask(mask, frame, whole)];
			expect(wide.layer.transform).toEqual(quad(200, 100, 400, 200));
			const radians = (frame.rotationDegrees * Math.PI) / 180;
			let [apart, seen] = [0, 0];
			for (let y = 0; y < 200; y += 2) {
				for (let x = 0; x < 400; x += 2) {
					const [dx, dy] = [x + 0.5 - frame.centerX, y + 0.5 - frame.centerY];
					const inside = Math.abs(dx * Math.cos(radians) + dy * Math.sin(radians)) < 58 && Math.abs(dy * Math.cos(radians) - dx * Math.sin(radians)) < 28;
					if (!inside) continue;
					seen++;
					if (Math.abs(box.covers(x, y) - wide.covers(x, y)) > 90) apart++;
				}
			}
			expect(seen).toBeGreaterThan(1000);
			// Only along edges, where the one is drawn turned and the other drawn and then turned. Letters have the most of them.
			expect(apart / seen).toBeLessThan(name === "a text" ? 0.03 : 0.01);
		});
	}

	test("a split and a band go on past the box, a shape does not", () => {
		const frame = quad(200, 100, 120, 60);
		const split = drawnMask(maskOf("split"), frame, whole);
		expect([split.covers(390, 10), split.covers(390, 190), split.covers(210, 5), split.covers(10, 100)]).toEqual([255, 255, 255, 0]);
		const band = drawnMask(maskOf("cinematic-bars", { height: 0.5, rotation: 45, centerX: 0.4 }), frame, whole);
		// Along the band, through its middle at (248, 100).
		expect([band.covers(340, 192), band.covers(152, 4), band.covers(248, 160)]).toEqual([255, 255, 0]);
		const box = drawnMask(maskOf("rectangle", { width: 1, height: 1 }), frame, whole);
		expect([box.covers(142, 100), box.covers(138, 100), box.covers(200, 128), box.covers(200, 132)]).toEqual([255, 0, 255, 0]);
	});

	test("its texture is as large as what it is over, with room for a feather, and not past the output", () => {
		const at = (mask: Mask, area: typeof whole) => drawnMask(mask, quad(200, 100, 120, 60), area).layer.transform;
		const area = { x: 130, y: 60, width: 140, height: 80 };
		expect(at(maskOf("rectangle"), area)).toEqual(areaQuad({ x: 129, y: 59, width: 142, height: 82 }));
		expect(at(maskOf("rectangle", { feather: 30 }), area)).toEqual(areaQuad({ x: 99, y: 29, width: 202, height: 142 }));
		expect(at(maskOf("rectangle", { feather: 100 }), area)).toEqual(areaQuad({ x: 29, y: 0, width: 342, height: 200 }));
	});

	test("an outline is drawn around the mask, also out of the box", () => {
		const { line, outline } = drawnMask(maskOf("rectangle", { width: 1.2, height: 1.2, strokeWidth: 6 }), quad(200, 100, 120, 60), { x: 130, y: 60, width: 140, height: 80 });
		expect(outline!.transform).toEqual(quad(200, 100, 400, 200));
		expect([line!(128, 100), line!(272, 100), line!(200, 100), line!(140, 100)]).toEqual([255, 255, 0, 0]);
	});

	test("a band closed by keyframes covers nothing", () => {
		const band = drawnMask(maskOf("cinematic-bars", { height: 0 }), quad(200, 100, 120, 60), whole);
		expect([band.covers(200, 100), band.covers(200, 99), band.covers(10, 100)]).toEqual([0, 0, 0]);
	});
});

const second = TICKS_PER_SECOND;
const clip = (type: string, id: string, more: object) =>
	({ id, type, name: id, startTime: 0, duration: 2 * second, trimStart: 0, trimEnd: 0, params: {}, ...more }) as unknown as TimelineElement;
const tracksOf = (element: TimelineElement) => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	overlay: [{ id: "t", name: "t", type: "video", muted: false, hidden: false, elements: [element] }], audio: [],
}) as unknown as SceneTracks;
async function frameOf(element: TimelineElement, time = 0, scenes: TScene[] = []) {
	const root = buildScene({ canvasSize: { width: 400, height: 200 }, tracks: tracksOf(element), mediaAssets: [], duration: 2 * second, background: { type: "color", color: "#000000" }, scenes });
	const renderer = new CanvasRenderer({ width: 400, height: 200, fps: { numerator: 30, denominator: 1 } });
	await resolveRenderTree({ node: root, renderer, time });
	const { frame, textures } = await buildFrameDescriptor({ node: root, renderer });
	const layers = frame.items.filter((item): item is Extract<FrameItemDescriptor, { type: "layer" }> => item.type === "layer");
	const hash = (end: string) => textures.flatMap((texture) => (texture.id.endsWith(end) && texture.kind === "rendered" ? [texture.contentHash] : []))[0];
	return { layers: layers.filter(({ textureId }) => !textureId.endsWith(":color")), hash };
}
const wipe = (mask: Mask) => ({
	[`masks.${mask.id}.params.centerX`]: { keys: [0, 1].map((at) => ({ id: `k${at}`, time: at * second, value: 1.5 - at * 1.5, segmentToNext: "linear", tangentMode: "flat" })) },
});

describe("clips that take masks", () => {
	const family = GlobalFonts.families[0]?.family ?? "sans-serif";
	const title = (more: object) => clip("text", "title", { params: { content: "HALO", fontFamily: family, fontSize: 20, opacity: 0.5 }, ...more });

	test("a text is cut by its mask with its outline, and a mask that moves does not draw the text again", async () => {
		const mask = maskOf("rectangle", { strokeWidth: 4, width: 1, height: 1 });
		const at = (time: number) => frameOf(title({ masks: [mask], animations: wipe(mask) }), time);
		const [start, half, end] = [await at(0), await at(second / 2), await at(second)];
		const [text, outline] = end.layers;
		expect(end.layers).toHaveLength(2);
		expect(text.masks).toMatchObject([{ feather: 0, inverted: false, mode: "add" }]);
		// Around the letters: a little more than the text's own picture.
		expect(text.masks[0].transform.width).toBe(Math.min(400, text.transform.width + 2));
		expect([outline.opacity, outline.transform.width]).toEqual([text.opacity, 400]);
		expect(new Set([start, half, end].map(({ hash }) => hash(":mask"))).size).toBe(3);
		expect(new Set([start, half, end].map(({ hash }) => hash(":text"))).size).toBe(1);
		expect((await frameOf(title({ masks: [mask] }))).hash(":text")).toBe((await frameOf(title({}))).hash(":text"));
	});

	test("the box of a text in a 3D scene is the flat one where the scene starts, and follows its place and turn", async () => {
		const boxOf = async (params: object) => {
			const element = title({ params: { content: "HALO", fontFamily: family, fontSize: 20, textAlign: "left", ...params } });
			const canvasSize = { width: 400, height: 200 };
			const root = buildScene({ canvasSize, tracks: tracksOf(element), mediaAssets: [], duration: 2 * second, background: { type: "color", color: "#000000" }, space: "3d" });
			await resolveRenderTree({ node: root, renderer: new CanvasRenderer({ ...canvasSize, fps: { numerator: 30, denominator: 1 } }), time: 0 });
			const node = root.children.flatMap(({ children }) => children).find((child): child is TextNode => child instanceof TextNode)!;
			const flat = boxQuad(getElementBounds({ element, canvasSize, localTime: 0, textContext: createCanvas(8, 8).getContext("2d") as never })!, output);
			return { box: textInScene(node, START_CAMERA, output)!, flat };
		};
		const same = ({ box, flat }: Awaited<ReturnType<typeof boxOf>>, times = 1) => {
			for (const key of ["centerX", "centerY", "width", "height", "rotationDegrees"] as const) expect(box[key]).toBeCloseTo(key === "width" || key === "height" ? flat[key] * times : flat[key], 3);
		};
		same(await boxOf({}));
		same(await boxOf({ "transform.positionX": 60, "transform.positionY": -30, "transform.rotate": 25, "transform.scaleX": 1.5, "transform.scaleY": 1.5 }));
		// Larger than the canvas: it is drawn smaller and made larger in the scene.
		same(await boxOf({ "transform.scaleX": 6, "transform.scaleY": 6 }));
		// Nearer, in the middle of the picture, it is as much larger as the camera shows it.
		const [near, far] = [await boxOf({ "transform.positionZ": 100 }), await boxOf({})];
		expect(near.box.width).toBeGreaterThan(far.box.width * 1.1);
		expect(near.box.width / far.box.width).toBeCloseTo(near.box.height / far.box.height, 6);
	});

	test("several masks reach the compositor in order, each with what it does and its own outline", async () => {
		const off = maskOf("star", { strokeWidth: 4 });
		// A shape whose points are still being set cuts nothing yet.
		const open = maskOf("freeform");
		const [large, hole] = [maskOf("rectangle", { feather: 4 }), maskOf("ellipse", { strokeWidth: 4, inverted: true })];
		const masks = [{ ...off, mode: "none" }, large, open, hole].map((mask, index) => ({ ...mask, ...(index > 0 && { mode: index === 1 ? "add" : "subtract" }) })) as Mask[];
		const { layers: [text, ...outlines], hash } = await frameOf(title({ masks }));
		expect(text.masks.map(({ textureId, mode, feather, inverted }) => [textureId.split(":").pop(), mode, feather, inverted])).toEqual([["mask-1", "add", 4, false], ["mask-3", "subtract", 0, true]]);
		expect(outlines.map(({ textureId, opacity }) => [textureId.split(":").pop(), opacity])).toEqual([["mask-3-stroke", 0.5]]);
		// A mask that goes does not draw the others again: they keep their shape, though not their place.
		const without = await frameOf(title({ masks: [large, masks[3]] }));
		expect([without.hash(":mask"), without.hash(":mask-1")]).toEqual([hash(":mask-1"), hash(":mask-3")]);
	});

	test("a compound clip is cut as a picture is, with its outline", async () => {
		const inner = { id: "s", name: "s", isMain: false, kind: "compound", tracks: tracksOf(title({})), bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) } as unknown as TScene;
		const spy = spyOn(pictures, "compoundPicture").mockImplementation(() => {});
		const mask = maskOf("ellipse", { strokeWidth: 4, feather: 10 });
		const group = clip("compound", "group", { sceneId: "s", sourceDuration: 2 * second, params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5, "transform.positionX": 40 }, masks: [mask] });
		const { layers } = await frameOf(group, 0, [inner]).finally(() => spy.mockRestore());
		expect(layers).toHaveLength(2);
		expect(layers[0].masks[0]).toMatchObject({ feather: 10, transform: { centerX: 240, centerY: 100, width: 200, height: 100 } });
		expect(layers[1].transform).toEqual(layers[0].transform);
	});
});

test("words cut out of a clip are drawn again once their font has loaded, other shapes are not", () => {
	const keyOf = (type: MaskType) => {
		const { layer, textures } = drawnMask(maskOf(type), quad(200, 100, 120, 60));
		return (textures.get(layer.textureId) as { contentHash: string }).contentHash;
	};
	const [words, shape] = [keyOf("text"), keyOf("ellipse")];
	expect(keyOf("text")).toBe(words);
	const loaded = spyOn(googleFonts, "fontLoadCount").mockReturnValue(googleFonts.fontLoadCount() + 1);
	try {
		expect(keyOf("text")).not.toBe(words);
		expect(keyOf("ellipse")).toBe(shape);
	} finally {
		loaded.mockRestore();
	}
});
