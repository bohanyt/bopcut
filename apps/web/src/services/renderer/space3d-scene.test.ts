import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { registerDefaultEffects } from "@/effects";
import { buildDefaultMaskInstance, registerDefaultMasks } from "@/masks";
import type { MediaAsset } from "@/media/types";
import * as modelCode from "@/model3d/graphics";
import type { SpaceCardObject, SpaceModelObject, SpaceScene } from "@/model3d/space";
import { CAMERA_3D_ID, START_CAMERA } from "@/space3d/camera";
import { GROUND_3D_ID, LIGHT_3D_ID, lightsOf } from "@/space3d/lights";
import { releaseSpacePictures } from "@/space3d/pictures";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { CanvasRenderer } from "./canvas-renderer";
import { buildFrameDescriptor } from "./compositor/frame-descriptor";
import { drawnLarger, largerFrame, transitionInto } from "./compositor/space3d";
import type { FrameItemDescriptor } from "./compositor/types";
import type { AnyBaseNode } from "./nodes/base-node";
import { CompoundNode } from "./nodes/compound-node";
import type { GraphicNode } from "./nodes/graphic-node";
import { Space3dNode, SpaceModelNode } from "./nodes/space3d-node";
import * as stickers from "./nodes/sticker-node";
import * as graphics from "./renderer-device";
import { resolveRenderTree } from "./resolve";
import { buildScene } from "./scene-builder";

registerDefaultEffects();
registerDefaultMasks();
const second = TICKS_PER_SECOND;
const canvasSize = { width: 1000, height: 500 };
const file = new File(["x"], "robot.glb");
const mediaAssets = [{ id: "robot", name: "robot.glb", type: "image", file, url: "blob:robot" }] as unknown as MediaAsset[];
const clip = (type: string, id: string, more: object = {}) =>
	({ id, type, name: id, startTime: 0, duration: 2 * second, trimStart: 0, trimEnd: 0, params: {}, ...more }) as unknown as TimelineElement;
const sticker = (id: string, params: object = {}, more: object = {}) => clip("sticker", id, { stickerId: id, params, ...more });
const model = (id: string, params: object = {}) => clip("image", id, { mediaId: "robot", params });
const camera = (id: string, params: object = {}, more: object = {}) => clip("graphic", id, { definitionId: CAMERA_3D_ID, params, ...more });
const light = (id: string, params: object = {}, more: object = {}) => clip("graphic", id, { definitionId: LIGHT_3D_ID, params, ...more });
const ground = (id: string, params: object = {}) => clip("graphic", id, { definitionId: GROUND_3D_ID, params });
const flash = clip("graphic", "flash", { agentId: "a~flash", definitionId: "rectangle", params: { fill: "#ffffff" } });
/** One element on each track, from the bottom one up. */
const tracksOf = (elements: TimelineElement[]) => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	overlay: [...elements].reverse().map((element) => ({ id: `t-${element.id}`, name: element.id, type: element.type === "effect" ? "effect" : "video", muted: false, hidden: false, elements: [element] })),
	audio: [],
}) as unknown as SceneTracks;
const build = (elements: TimelineElement[], space: "3d" | "flat" = "3d") =>
	buildScene({ canvasSize, tracks: tracksOf(elements), mediaAssets, duration: 2 * second, background: { type: "color", color: "#000000" }, ...(space === "3d" && { space }) });
const spaceIn = (root: ReturnType<typeof build>) => root.children.find((node): node is Space3dNode => node instanceof Space3dNode)!;
const renderer = () => new CanvasRenderer({ ...canvasSize, fps: { numerator: 30, denominator: 1 } });

let drawn: SpaceScene[] = [];
let loads = 0;
let restore: () => void = () => {};
beforeEach(() => {
	drawn = [];
	loads = 0;
	const tools = {
		preparedModel: async () => ({ name: "robot" }),
		spaceKey: (scene: SpaceScene) => JSON.stringify([scene.camera, scene.lights, scene.ground, scene.objects.map((object) => [object.place, object.opacity])]),
		drawSpace3d: (scene: SpaceScene) => { drawn.push(scene); },
	} as unknown as Awaited<ReturnType<typeof modelCode.loadModelTools>>;
	const spies = [
		spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 }),
		spyOn(stickers, "loadStickerSource").mockImplementation(async () => ({ source: {} as HTMLImageElement, width: 100, height: 100 })),
		spyOn(modelCode, "loadModelTools").mockImplementation(async () => { loads++; return tools; }),
		spyOn(modelCode, "loadedModelTools").mockImplementation(() => (loads ? tools : undefined)),
	];
	const context = new Proxy({}, { get: () => () => undefined });
	const globals = {
		// The renderer makes its output canvas when created, and a picture is copied once; these tests read what is drawn.
		document: { createElement: () => ({ width: 0, height: 0 }) },
		OffscreenCanvas: class { constructor(public width: number, public height: number) {} getContext() { return context; } },
		Path2D: class { rect() {} roundRect() {} },
	};
	const before = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
	restore = () => {
		for (const spy of spies) spy.mockRestore();
		for (const [key, descriptor] of before) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
		releaseSpacePictures();
	};
});
afterEach(() => restore());

async function draw(root: ReturnType<typeof build>, time = 0) {
	const output = renderer();
	await resolveRenderTree({ node: root, renderer: output, time });
	return (await buildFrameDescriptor({ node: root, renderer: output })).frame.items;
}

describe("building a 3D scene", () => {
	test("its clips go in one space, and a model is an object there", () => {
		const root = build([sticker("a"), model("m")]);
		expect(spaceIn(root).children.map((node) => node.constructor.name)).toEqual(["StickerNode", "SpaceModelNode"]);
		expect(root.children.filter((node) => node instanceof Space3dNode)).toHaveLength(1);
	});

	test("a flat scene stays flat, whatever place its clips have", () => {
		const root = build([sticker("a", { "transform.positionZ": 300, "transform.rotateY": 40 }), model("m")], "flat");
		expect(root.children.some((node) => node instanceof Space3dNode || node instanceof SpaceModelNode)).toBe(false);
	});

	test("a compound clip is a 3D scene when its own scene is one", () => {
		const nested = { id: "s", name: "s", isMain: false, kind: "compound", space: "3d", tracks: tracksOf([sticker("a")]), bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) } as unknown as TScene;
		const host = tracksOf([clip("compound", "c", { sceneId: "s", sourceDuration: 2 * second })]);
		const at = (space: TScene["space"]) => {
			const root = buildScene({ canvasSize, tracks: host, mediaAssets, duration: 2 * second, background: { type: "color", color: "#000000" }, scenes: [{ ...nested, space }] });
			return JSON.stringify(root, (key, value) => (key === "parent" ? undefined : value instanceof Space3dNode ? "a 3D scene" : value)).includes("a 3D scene");
		};
		expect([at("3d"), at(undefined)]).toEqual([true, false]);
	});
});

describe("drawing a 3D scene", () => {
	test("a card is drawn flat, with its place beside it", async () => {
		await draw(build([sticker("a", { "transform.positionX": 100, "transform.positionY": -50, "transform.positionZ": -200, "transform.rotate": 10, "transform.rotateY": 30, "transform.scaleX": 0.5, "transform.scaleY": 0.5 })]));
		const [card] = drawn[0].objects as SpaceCardObject[];
		expect(card.place).toEqual({ x: 100, y: -50, z: -200, rotate: 10, rotateX: 0, rotateY: 30, faceCamera: false });
		// A 100 × 100 sticker fills the canvas's height (500) at scale 1.
		expect(card.rect).toEqual({ x: 0, y: 0, width: 250, height: 250 });
		expect(drawn[0].canvas).toEqual(canvasSize);
	});

	test("a card larger than the canvas is drawn to fit, and has its size in the scene", async () => {
		const root = build([sticker("a", { "transform.scaleX": 4, "transform.scaleY": 4 })]);
		await draw(root);
		const resolved = (spaceIn(root).children[0] as InstanceType<typeof stickers.StickerNode>).resolved!;
		expect(resolved.place3d?.grow).toBe(4);
		expect(resolved.transform.scaleX).toBe(1);
		expect((drawn[0].objects[0] as SpaceCardObject).rect).toMatchObject({ width: 2000, height: 2000 });
	});

	test("the 3D code is loaded for a scene of flat cards only, and not for one with nothing to show", async () => {
		await draw(build([sticker("a", {}, { startTime: second, duration: second })]));
		expect([loads, drawn.length]).toEqual([0, 0]);
		await draw(build([sticker("a")]));
		expect([loads, drawn.length]).toEqual([1, 1]);
	});

	test("the same scene again is not drawn again", async () => {
		const root = build([sticker("a")]);
		await draw(root);
		await draw(root, second);
		expect(drawn).toHaveLength(1);
	});

	test("the topmost camera at that moment looks; without one it is the starting camera", async () => {
		const root = build([sticker("a"), camera("low", { cameraOrbit: 10 }), camera("high", { cameraOrbit: 90, "transform.positionX": 40, "transform.positionZ": 5 }, { startTime: second, duration: second })]);
		await draw(root);
		await draw(root, second);
		expect(drawn.map((scene) => scene.camera.orbit)).toEqual([(10 * Math.PI) / 180, Math.PI / 2]);
		expect(drawn[1].camera.target).toEqual({ x: 40, y: 0, z: 5 });
		// A camera is not an object of the scene.
		expect(drawn[1].objects).toHaveLength(1);
		await draw(build([sticker("a")]));
		expect(drawn[2].camera).toEqual(START_CAMERA);
	});

	test("looking around shows the open scene from there, and not the 3D scenes inside it", async () => {
		const view = { ...START_CAMERA, orbit: 1, target: { x: 30, y: 0, z: 0 } };
		const nested = { id: "s", name: "s", isMain: false, kind: "compound", space: "3d", tracks: tracksOf([sticker("b")]), bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) } as unknown as TScene;
		const params = { canvasSize, tracks: tracksOf([sticker("a"), camera("c", { cameraOrbit: 10 }), clip("compound", "n", { sceneId: "s", sourceDuration: 2 * second })]), mediaAssets, duration: 2 * second, background: { type: "color" as const, color: "#000000" }, space: "3d" as const, scenes: [nested] };
		const views: (Space3dNode["view"])[] = [];
		const look = (node: AnyBaseNode) => {
			if (node instanceof Space3dNode) views.push(node.view);
			for (const child of [...node.children, ...(node instanceof CompoundNode ? [node.params.content] : [])]) look(child);
		};
		look(buildScene({ ...params, view }));
		expect(views).toEqual([view, undefined]);
		await draw(buildScene({ ...params, tracks: tracksOf([sticker("a"), camera("c", { cameraOrbit: 10 })]), view }));
		expect(drawn[0].camera).toEqual(view);
		// A flat scene has no view to look from.
		expect(buildScene({ ...params, view, space: undefined }).children.some((node) => node instanceof Space3dNode)).toBe(false);
	});

	test("its lights are the light clips shown then, from the top one down, where their clips are", async () => {
		const root = build([
			sticker("a"), light("low", { lightKind: "point", "transform.positionX": -300, "transform.positionZ": 40, opacity: 0.5 }),
			light("high", { lightColor: "#ff0000", lightShadow: true, "transform.positionY": -200 }, { startTime: second, duration: second }), light("dim", { lightKind: "ambient", lightIntensity: 0.1 }),
		]);
		await draw(root);
		await draw(root, second);
		const [before, after] = drawn.map(({ lights }) => lights);
		expect(before.lights).toMatchObject([{ kind: "point", strength: 1, from: { x: -300, y: 0, z: 40 }, shadow: null }]);
		expect(after.lights).toMatchObject([{ kind: "directional", color: "#ff0000", from: { x: 0, y: -200, z: 0 }, shadow: { opacity: 0.5 } }, { kind: "point" }]);
		expect(after.ambient).toEqual([{ color: "#ffffff", strength: 0.1 }]);
		// A light is not an object of the scene.
		expect(drawn[1].objects).toHaveLength(1);
		await draw(build([sticker("a")]));
		expect(drawn[2]).toMatchObject({ lights: lightsOf([], null), ground: null });
	});

	test("a ground with a color is drawn in an empty scene too, and the topmost one counts", async () => {
		await draw(build([ground("a")]));
		expect(drawn).toHaveLength(0);
		await draw(build([ground("a"), ground("b", { groundShow: "color", "transform.positionY": 120 })]));
		expect(drawn[0]).toMatchObject({ objects: [], ground: { show: "color", at: { x: 0, y: 120, z: 0 } } });
	});

	test("a model casts a shadow and a flat clip does not, unless set, and shadows fall on both", async () => {
		const off = { "transform.castShadow": false, "transform.receiveShadow": false };
		await draw(build([sticker("a"), model("m"), sticker("b", { "transform.castShadow": true }), model("n", off)]));
		expect(drawn[0].objects.map(({ casts, receives }) => [casts, receives])).toEqual([[false, true], [true, true], [true, true], [false, false]]);
	});

	test("a model is given with its settings, not as a picture", async () => {
		await draw(build([model("m", { rotationY: 90, opacity: 0.5, "transform.scaleX": 2, "transform.scaleY": 2, "transform.positionZ": 60 })]), second / 2);
		const [object] = drawn[0].objects as SpaceModelObject[];
		expect(object).toMatchObject({ kind: "model", opacity: 0.5, seconds: 0.5, scale: { x: 2, y: 2 }, place: { z: 60 } });
		expect(object.state.rotation[1]).toBeCloseTo(Math.PI / 2, 9);
		expect(object.finish).toBeUndefined();
	});

	test("a model's mask is on its picture as its keyframes have it at each time", async () => {
		const mask = { ...buildDefaultMaskInstance({ maskType: "rectangle" }), id: "m" };
		const keys = [0, 1].map((at) => ({ id: `k${at}`, time: at * second, value: at, segmentToNext: "linear", tangentMode: "flat" }));
		const masked = { ...model("robot"), masks: [mask], animations: { "masks.m.params.centerX": { keys } } } as unknown as TimelineElement;
		const finishes: string[] = [];
		for (const time of [0, second / 2, second, 1.5 * second]) {
			await draw(build([masked]), time);
			finishes.push((drawn.at(-1)!.objects[0] as SpaceModelObject).finish!.key);
		}
		expect(new Set(finishes.slice(0, 3)).size).toBe(3);
		expect(finishes[3]).toBe(finishes[2]);
	});

	test("what works on the whole picture comes after it: an adjustment layer, a transition's flash", async () => {
		const root = build([flash, sticker("a"), clip("effect", "e", { effectType: "blur", params: { intensity: 40 } })]);
		const items = await draw(root);
		expect(drawn[0].objects).toHaveLength(1);
		expect((spaceIn(root).children[0] as GraphicNode).resolved?.place3d).toBeUndefined();
		const space = items.findIndex((item) => item.type === "layer" && item.textureId.endsWith(":space"));
		expect(space).toBeGreaterThan(-1);
		expect(items.length - space - 1).toBe(2);
	});
});

test("a transition between flat clips mixes their pictures at their own sizes, with the outlines of both masks", () => {
	const size = { width: 1000, height: 500, outputWidth: 1000, outputHeight: 500, renderScale: 1 };
	const quad = { centerX: 500, centerY: 250, width: 500, height: 500, rotationDegrees: 0, flipX: false, flipY: false };
	const layer = (textureId: string, more: object = {}) => ({ type: "layer", textureId, transform: quad, opacity: 1, blendMode: "normal", effectPassGroups: [], masks: [], ...more }) as FrameItemDescriptor;
	const items = [layer("b"), layer("b-outline")];
	// The clip before the cut is larger than the canvas: it was drawn to fit, at a quarter of its size.
	const part = [layer("a", { transform: { ...quad, centerX: 600 }, masks: ["m", "n"].map((textureId) => ({ textureId, feather: 0, inverted: false, mode: "add", transform: quad })) }), layer("a-outline")];
	const mixed = transitionInto({ items, part, times: 4, size, mix: { kind: "circle", params: [1, 0.3] }, progress: 0.5 });
	expect(mixed).toHaveLength(3);
	expect(mixed[0]).toMatchObject({
		type: "transition", kind: "circle", progress: 0.5, to: { textureId: "b", transform: quad },
		from: { textureId: "a", transform: { centerX: 900, centerY: 250, width: 2000, height: 2000 }, masks: [{ textureId: "m", transform: { width: 2000 } }, { textureId: "n", transform: { width: 2000 } }] },
	});
	expect(mixed.slice(1)).toMatchObject([{ textureId: "b-outline" }, { textureId: "a-outline", transform: { width: 2000 } }]);
	expect(items).toHaveLength(2);
});

describe("how large a text or shape is drawn", () => {
	test("in whole steps, the nearer the larger, up to four times", () => {
		expect([0, 0.5, 1, 1.2, 1.3, 3, 50].map(drawnLarger)).toEqual([1, 1, 1, 1, 2, 3, 4]);
	});

	test("within what the graphics device holds", () => {
		const frame = { width: 1920, height: 1080, outputWidth: 1920, outputHeight: 1080, renderScale: 1 };
		expect(largerFrame(frame, 2)).toEqual({ ...frame, outputWidth: 3840, outputHeight: 2160, renderScale: 2 });
		expect(largerFrame(frame, 4, 4096).outputWidth).toBe(3840);
		expect(largerFrame(frame, 1)).toBe(frame);
	});
});
