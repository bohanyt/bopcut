import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts, Path2D } from "@napi-rs/canvas";
import { registerDefaultEffects } from "@/effects";
import { buildDefaultMaskInstance, registerDefaultMasks } from "@/masks";
import type { Mask, MaskType } from "@/masks/types";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { CanvasRenderer } from "../canvas-renderer";
import { PROBE_SHARES, shutterTime } from "../motion-moments";
import { resolveRenderTree } from "../resolve";
import { buildScene } from "../scene-builder";
import * as modelCode from "@/model3d/graphics";
import * as pictures from "./compound-pictures";
import { buildFrameDescriptor } from "./frame-descriptor";
import type { FrameItemDescriptor, LayerMoment, QuadTransformDescriptor, TextureUploadDescriptor } from "./types";

registerDefaultMasks();
registerDefaultEffects();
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

const WIDTH = 400;
const HEIGHT = 200;
const second = TICKS_PER_SECOND;
const ticksPerFrame = second / 30;
// A font with letters: the first one installed can have pictures only.
const installed = new Set(GlobalFonts.families.map((font) => font.family));
const family = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans"].find((name) => installed.has(name)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";

/** Straight-line keyframes: `path: [value at the start, value at `end` seconds]`. */
const lines = (end: number, paths: Record<string, [number, number]>) =>
	Object.fromEntries(Object.entries(paths).map(([path, values]) => [path, { keys: values.map((value, at) => ({ id: `k${at}`, time: at * end * second, value, segmentToNext: "linear", tangentMode: "flat" })) }]));
const clip = (type: string, { params, ...more }: { params?: object } & Record<string, unknown> = {}) =>
	({ id: "clip", type, name: "clip", startTime: 0, duration: 2 * second, trimStart: 0, trimEnd: 0, params: { motionBlur: true, ...params }, ...more }) as unknown as TimelineElement;
const box = (more: Parameters<typeof clip>[1] = {}) => clip("graphic", { definitionId: "rectangle", ...more, params: { "transform.scaleX": 0.3, "transform.scaleY": 0.3, ...more.params } });
const title = (more: Parameters<typeof clip>[1] = {}) => clip("text", { ...more, params: { content: "HALO", fontFamily: family, fontSize: 20, ...more.params } });
const maskOf = (type: MaskType, params: object = {}): Mask => {
	const mask = buildDefaultMaskInstance({ maskType: type, elementSize: { width: 120, height: 60 } });
	return { ...mask, params: { ...mask.params, ...params } } as Mask;
};

type Options = { quick?: boolean; shutterAngle?: number; scenes?: TScene[]; under?: TimelineElement[] };
async function frameOf(element: TimelineElement, time = 0, { quick, shutterAngle, scenes = [], under = [] }: Options = {}) {
	const tracks = {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [{ id: "t", name: "t", type: "video", muted: false, hidden: false, elements: [element] }, { id: "u", name: "u", type: "video", muted: false, hidden: false, elements: under }], audio: [],
	} as unknown as SceneTracks;
	const root = buildScene({ canvasSize: { width: WIDTH, height: HEIGHT }, tracks, mediaAssets: [], duration: 2 * second, background: { type: "color", color: "#000000" }, scenes, shutterAngle });
	const renderer = new CanvasRenderer({ width: WIDTH, height: HEIGHT, fps: { numerator: 30, denominator: 1 } });
	let reduced = false;
	await resolveRenderTree({ node: root, renderer, time, quick, onReduced: () => { reduced = true; } });
	const { frame, textures } = await buildFrameDescriptor({ node: root, renderer });
	const layers = frame.items.filter((item): item is Extract<FrameItemDescriptor, { type: "layer" }> => item.type === "layer" && !item.textureId.endsWith(":color"));
	const texture = (id: string) => textures.find((entry) => entry.id === id);
	return { layers, textures, texture, reduced };
}
type Frame = Awaited<ReturnType<typeof frameOf>>;
/** The clip without motion blur. */
const sharp = (element: TimelineElement) => ({ ...element, params: { ...element.params, motionBlur: false } }) as TimelineElement;
/** The times the moments of a frame at `time` are at. */
const timesOf = (time: number, count: number, angle = 180) =>
	Array.from({ length: count }, (_, index) => shutterTime({ time, ticksPerFrame, angle, start: 0, end: 2 * second })((index + 0.5) / count));

const cornersOf = ({ centerX, centerY, width, height, rotationDegrees, flipX, flipY }: QuadTransformDescriptor) => {
	const radians = (rotationDegrees * Math.PI) / 180;
	return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
		const [dx, dy] = [(x * (flipX ? -1 : 1) * width) / 2, (y * (flipY ? -1 : 1) * height) / 2];
		return [centerX + dx * Math.cos(radians) - dy * Math.sin(radians), centerY + dx * Math.sin(radians) + dy * Math.cos(radians)];
	});
};
const apart = (a: QuadTransformDescriptor, b: QuadTransformDescriptor) => Math.max(...cornersOf(a).map(([x, y], corner) => Math.hypot(x - cornersOf(b)[corner][0], y - cornersOf(b)[corner][1])));

/** How much of each output pixel the layer covers, with its masks. */
function coverage(frame: Frame, layer: LayerMoment): Float32Array {
	const placed = (id: string, transform: QuadTransformDescriptor) => {
		const texture = frame.texture(id);
		if (!texture || texture.kind === "table" || texture.kind === "composited") throw new Error(`no picture ${id}`);
		let source: unknown;
		if (texture.kind === "external") source = texture.source;
		else {
			const own = createCanvas(texture.width, texture.height);
			texture.draw(own.getContext("2d") as never);
			source = own;
		}
		const canvas = createCanvas(WIDTH, HEIGHT);
		const ctx = canvas.getContext("2d");
		ctx.translate(transform.centerX, transform.centerY);
		ctx.rotate((transform.rotationDegrees * Math.PI) / 180);
		ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
		ctx.drawImage(source as never, -transform.width / 2, -transform.height / 2, transform.width, transform.height);
		const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT);
		return Float32Array.from({ length: WIDTH * HEIGHT }, (_, at) => data[at * 4 + 3] / 255);
	};
	const picture = placed(layer.textureId, layer.transform);
	const masks = layer.masks.map((mask) => placed(mask.textureId, mask.transform));
	return picture.map((value, at) => masks.reduce((left, mask) => left * mask[at], value * layer.opacity));
}
const differs = (a: Float32Array, b: Float32Array, by = 0.35) => {
	const seen = b.reduce((sum, value) => sum + (value > 0.5 ? 1 : 0), 0);
	return a.reduce((sum, value, at) => sum + (Math.abs(value - b[at]) > by ? 1 : 0), 0) / Math.max(1, seen);
};

describe("motion blur", () => {
	const flying = { "transform.positionX": [-260, 240], "transform.positionY": [-60, 60] } as Record<string, [number, number]>;

	test("a shape is drawn where it is at each moment its frame is open, turned and grown as then", async () => {
		const element = box({ animations: lines(0.2, { ...flying, "transform.rotate": [0, 160], "transform.scaleX": [0.2, 0.5], "transform.scaleY": [0.6, 0.1] }) });
		const time = 0.1 * second;
		const { layers: [layer], reduced } = await frameOf(element, time);
		// Half a frame at 30 per second: some 42 pixels across for its middle, a step of two pixels each.
		expect(layer.motion!.length).toBeGreaterThan(20);
		expect(layer.motion!.length).toBeLessThanOrEqual(64);
		expect(reduced).toBe(false);
		const times = timesOf(time, layer.motion!.length);
		for (const index of [0, 7, layer.motion!.length - 1]) {
			const { layers: [then] } = await frameOf(sharp(element), times[index]);
			expect(layer.motion![index].textureId).toBe(layer.textureId);
			expect(apart(layer.motion![index].transform, then.transform)).toBeLessThan(1e-3);
		}
	});

	test("a clip that stands still, or moves elsewhere in time, is drawn once, as without it", async () => {
		const still = box({});
		expect((await frameOf(still, second)).layers).toEqual((await frameOf(sharp(still), second)).layers);
		const moving = box({ animations: lines(0.2, flying) });
		expect((await frameOf(moving, second)).layers[0].motion).toBeUndefined();
		expect((await frameOf(moving, 0.1 * second)).layers[0].motion).toBeDefined();
		expect((await frameOf(sharp(moving), 0.1 * second)).layers[0].motion).toBeUndefined();
	});

	test("the shutter angle sets how long the trail is", async () => {
		const trail = async (shutterAngle?: number) => {
			const { layers: [{ motion }] } = await frameOf(box({ animations: lines(0.2, { "transform.positionX": [-200, 200] }) }), 0.1 * second, { shutterAngle });
			return motion!.at(-1)!.transform.centerX - motion![0].transform.centerX;
		};
		// 2000 pixels a second: 33 in half a frame, 67 in a whole one, less one step.
		expect(await trail()).toBeCloseTo((2000 / 60) * (1 - 1 / 17), 1);
		expect(await trail(360)).toBeCloseTo((2000 / 30) * (1 - 1 / 34), 1);
	});

	test("before its start and after its end a clip holds still", async () => {
		const element = box({ animations: lines(0.2, { "transform.positionX": [-200, 200] }) });
		const { layers: [layer] } = await frameOf(element, 0);
		const { layers: [start] } = await frameOf(sharp(element), 0);
		const places = layer.motion!.map(({ transform }) => transform.centerX);
		expect(places.slice(0, places.length / 2).every((x) => Math.abs(x - start.transform.centerX) < 1e-6)).toBe(true);
		expect(places.at(-1)).toBeGreaterThan(start.transform.centerX + 10);
	});

	test("a clip grown out of nothing is drawn once while its picture is too small for the rest", async () => {
		const element = box({ animations: lines(0.1, { "transform.scaleX": [0, 1], "transform.scaleY": [0, 1] }) });
		expect((await frameOf(element, 0)).layers[0].motion).toBeUndefined();
		expect((await frameOf(element, ticksPerFrame)).layers[0].motion).toBeDefined();
	});

	test("while playing fewer moments are drawn, and it says so when that is less than else", async () => {
		const count = async (animations: object, quick: boolean) => {
			const { layers: [{ motion }], reduced } = await frameOf(box({ animations }), 0.1 * second, { quick });
			return [motion?.length, reduced];
		};
		const fast = lines(0.2, { "transform.positionX": [-900, 900] });
		expect([await count(fast, false), await count(fast, true)]).toEqual([[64, false], [16, true]]);
		const slow = lines(0.2, { "transform.positionX": [-30, 30] });
		expect(await count(slow, true)).toEqual(await count(slow, false));
	});

	test("a text is drawn once, and looks as it does at each moment, also where it comes into the picture", async () => {
		const element = title({ animations: lines(0.2, { "transform.positionX": [-700, 250], "transform.rotate": [-20, 40], "transform.scaleX": [1, 2], "transform.scaleY": [1, 2] }) });
		for (const time of [0.1, 0.12, 0.14].map((at) => Math.round(at * second))) {
			const frame = await frameOf(element, time);
			const [layer] = frame.layers;
			expect(frame.textures.filter(({ id }) => id.endsWith(":text"))).toHaveLength(1);
			const times = timesOf(time, layer.motion!.length);
			for (const index of [0, layer.motion!.length >> 1, layer.motion!.length - 1]) {
				const then = await frameOf(sharp(element), times[index]);
				const drawn = then.layers.length > 0 ? coverage(then, then.layers[0]) : new Float32Array(WIDTH * HEIGHT);
				expect(differs(coverage(frame, layer.motion![index]), drawn)).toBeLessThan(0.12);
			}
		}
	});

	test("opacity and effects are those of each moment", async () => {
		const blur = { id: "b", type: "blur", enabled: true, params: { intensity: 10 } };
		const element = box({ effects: [blur], animations: lines(0.2, { ...flying, opacity: [0, 1], "effects.b.params.intensity": [0, 50] }) });
		const { layers: [layer] } = await frameOf(element, 0.1 * second);
		const opacities = layer.motion!.map(({ opacity }) => opacity);
		expect(opacities[0]).toBeLessThan(layer.opacity);
		expect(opacities.at(-1)).toBeGreaterThan(layer.opacity);
		const strength = ({ effectPassGroups }: LayerMoment) => JSON.stringify(effectPassGroups);
		expect(new Set(layer.motion!.map(strength)).size).toBeGreaterThan(1);
		expect(layer.motion!.length).toBeLessThanOrEqual(32);
	});

	const masked: [string, () => TimelineElement, boolean][] = [
		["a mask that goes with the clip", () => box({ masks: [maskOf("ellipse", { width: 0.5, height: 0.8, centerX: 0.1 })], animations: lines(0.2, { ...flying, "transform.rotate": [0, 90] }) }), true],
		["a mask that goes with a text", () => title({ params: { fontSize: 40 }, masks: [maskOf("rectangle", { width: 0.5, height: 1.2 })], animations: lines(0.2, { ...flying, "transform.rotate": [0, 60] }) }), true],
		["a mask locked to the canvas", () => box({ params: { "transform.scaleX": 1, "transform.scaleY": 1 }, masks: [maskOf("rectangle", { canvasLocked: true, width: 0.2, height: 0.5, centerX: 0, centerY: 0 })], animations: lines(0.2, { "transform.positionX": [-120, 120] }) }), true],
		["a turned mask locked to the canvas, on a clip that turns and is mirrored,", () => box({ params: { "transform.scaleX": -1, "transform.scaleY": 1 }, masks: [maskOf("ellipse", { canvasLocked: true, width: 0.3, height: 0.4, centerX: 0.1, centerY: -0.1, rotation: 30 })], animations: lines(0.2, { "transform.positionX": [-120, 120], "transform.rotate": [0, 50] }) }), true],
		["a mask locked to the canvas on a text", () => title({ params: { fontSize: 40 }, masks: [maskOf("rectangle", { canvasLocked: true, width: 0.2, height: 0.5, centerX: 0, centerY: 0 })], animations: lines(0.2, { "transform.positionX": [-60, 60] }) }), true],
		["a mask with keyframes on a clip that stands still", () => {
			const mask = maskOf("rectangle", { width: 1, height: 1 });
			return box({ params: { "transform.scaleX": 1, "transform.scaleY": 1 }, masks: [mask], animations: lines(0.2, { [`masks.${mask.id}.params.centerX`]: [-1, 1] }) });
		}, false],
	];
	for (const [name, make, shared] of masked) test(`${name} cuts each moment as it does then`, async () => {
		const element = make();
		const time = 0.1 * second;
		const frame = await frameOf(element, time);
		const { motion } = frame.layers[0];
		const times = timesOf(time, motion!.length);
		expect(new Set(motion!.map(({ masks }) => masks[0].textureId)).size === 1).toBe(shared);
		for (const index of [0, motion!.length - 1]) {
			const then = await frameOf(sharp(element), times[index]);
			const drawn = coverage(then, then.layers[0]);
			expect(drawn.some((value) => value > 0.5)).toBe(true);
			expect(differs(coverage(frame, motion![index]), drawn)).toBeLessThan(0.06);
		}
	});

	test("the outline of a mask goes with the clip and fades with it", async () => {
		const element = box({ masks: [maskOf("ellipse", { strokeWidth: 4 })], animations: lines(0.2, { ...flying, opacity: [0, 1] }) });
		const { layers: [picture, outline] } = await frameOf(element, 0.1 * second);
		expect(outline.motion!.map(({ opacity }) => opacity)).toEqual(picture.motion!.map(({ opacity }) => opacity));
		expect(outline.motion!.map(({ transform }) => transform.centerX)).toEqual(picture.motion!.map(({ transform }) => transform.centerX));
		expect(outline.motion!.every(({ masks, effectPassGroups }) => masks.length + effectPassGroups.length === 0)).toBe(true);
	});

	test("a mask locked to the canvas is drawn once and left there, next to one with keyframes, and so are their outlines", async () => {
		const locked: Mask = { ...maskOf("rectangle", { canvasLocked: true, width: 0.4, height: 0.5, centerX: 0, centerY: 0, strokeWidth: 4 }), mode: "add" };
		const keyed = maskOf("ellipse", { width: 1, height: 1, strokeWidth: 4 });
		const element = box({ params: { "transform.scaleX": 1, "transform.scaleY": 1 }, masks: [keyed, locked], animations: lines(0.2, { "transform.positionX": [-120, 120], [`masks.${keyed.id}.params.width`]: [0.2, 1] }) });
		const frame = await frameOf(element, 0.1 * second);
		const [picture, ...outlines] = frame.layers;
		expect(outlines).toHaveLength(2);
		const ids = (pick: (moment: LayerMoment) => { textureId: string; transform: QuadTransformDescriptor }, layer = picture) => new Set(layer.motion!.map((moment) => JSON.stringify([pick(moment).textureId, pick(moment).transform]))).size;
		const count = picture.motion!.length;
		expect(count).toBeGreaterThan(8);
		expect([ids(({ masks }) => masks[0]), ids(({ masks }) => masks[1])]).toEqual([count, 1]);
		expect([ids((moment) => moment, outlines[0]), ids((moment) => moment, outlines[1])]).toEqual([count, 1]);
		// The same line as without motion blur, where the mask is on the canvas.
		const plain = await frameOf(sharp(element), 0.1 * second);
		expect(differs(coverage(frame, outlines[1].motion![0]), coverage(plain, plain.layers[2]))).toBeLessThan(0.06);
	});

	test("an outline that keyframes take away is gone at those moments only", async () => {
		const [ringed, plain]: Mask[] = [maskOf("ellipse", { strokeWidth: 4 }), { ...maskOf("rectangle", { strokeWidth: 2 }), mode: "add" }];
		const element = box({ masks: [ringed, plain], animations: lines(0.2, { ...flying, [`masks.${ringed.id}.params.strokeWidth`]: [4, -4] }) });
		// The frame's own time is just before it is gone.
		const { layers: [, ring, other] } = await frameOf(element, 0.0999 * second);
		expect(ring.motion!.map(({ opacity }) => opacity > 0)).toEqual(ring.motion!.map((_, at) => at < ring.motion!.length / 2));
		expect(other.motion!.every(({ opacity, textureId }) => opacity > 0 && textureId === other.textureId)).toBe(true);
	});

	test("the blur of an animation preset counts as an effect: fewer moments, each with its own", async () => {
		const element = (preset: string) => title({ params: { "animation.in": preset, "animation.inDuration": 1 }, animations: lines(0.2, { "transform.positionX": [-900, 900] }) });
		const count = async (preset: string) => (await frameOf(element(preset), 0.1 * second)).layers[0].motion!.length;
		expect([await count("none"), await count("blur")]).toEqual([64, 32]);
	});

	test("a clip that stands still itself is blurred by what it is attached to", async () => {
		const holder = { ...sharp(box({ animations: lines(0.2, flying) })), id: "holder" } as TimelineElement;
		const rest = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 };
		const element = box({ params: { "transform.positionX": 40 }, attachedTo: { to: ["holder"], rest } });
		const time = 0.1 * second;
		const layerOf = async (clip: TimelineElement, at: number) => (await frameOf(clip, at, { under: [holder] })).layers.at(-1)!;
		const { motion } = await layerOf(element, time);
		expect(motion!.length).toBeGreaterThan(10);
		expect(apart(motion![0].transform, (await layerOf(sharp(element), timesOf(time, motion!.length)[0])).transform)).toBeLessThan(1e-3);
	});

	test("a compound clip and what is in it are blurred by themselves", async () => {
		const inner = { id: "s", name: "s", isMain: false, kind: "compound", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: {
			main: { id: "m", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [],
			overlay: [{ id: "i", name: "i", type: "video", muted: false, hidden: false, elements: [box({ animations: lines(0.2, flying) })] }],
		} } as unknown as TScene;
		let nested: FrameItemDescriptor[] = [];
		const spy = spyOn(pictures, "compoundPictureKey").mockImplementation((frame) => { nested = frame.items; return "key"; });
		const draw = spyOn(pictures, "compoundPicture").mockImplementation(() => {});
		try {
			const group = clip("compound", { sceneId: "s", sourceDuration: 2 * second, params: { motionBlur: false } });
			const { layers } = await frameOf(group, 0.1 * second, { scenes: [inner] });
			expect(layers[0].motion).toBeUndefined();
			expect(nested.map((item) => (item.type === "layer" ? (item.motion?.length ?? 0) > 1 : false))).toEqual([true]);
			const moving = clip("compound", { sceneId: "s", sourceDuration: 2 * second, animations: lines(0.2, flying) });
			expect((await frameOf(moving, 0.1 * second, { scenes: [inner] })).layers[0].motion!.length).toBeGreaterThan(1);
		} finally {
			spy.mockRestore();
			draw.mockRestore();
		}
	});

	test("a 3D text is averaged by the 3D code as it moves and turns, and its layer stays where it is", async () => {
		type Drawn = Parameters<Awaited<ReturnType<typeof modelCode.loadModelTools>>["renderText3d"]>[0];
		const drawn: Drawn[] = [];
		const tools = { renderText3d: (options: Drawn) => { drawn.push(options); return createCanvas(WIDTH, HEIGHT); } } as never;
		const spies = [spyOn(modelCode, "loadModelTools").mockResolvedValue(tools), spyOn(modelCode, "loadedModelTools").mockReturnValue(tools)];
		const solid = (animations: object) => title({ params: { "text3d.enabled": true }, animations: animations as never });
		try {
			const { layers: [layer] } = await frameOf(solid(lines(0.2, { ...flying, rotationY: [0, 90] })), 0.1 * second);
			expect(layer.motion).toBeUndefined();
			const { moments, transform } = drawn[0];
			expect(moments!.length).toBeGreaterThan(10);
			expect(moments!.length).toBeLessThanOrEqual(32);
			const middle = (value: (moment: NonNullable<typeof moments>[number]) => number) => moments!.reduce((sum, moment) => sum + value(moment), 0) / moments!.length;
			expect(middle((moment) => moment.transform.position.x)).toBeCloseTo(transform.position.x, 1);
			expect(middle((moment) => moment.state.rotation[1])).toBeCloseTo(drawn[0].state.rotation[1], 3);
			expect(moments![0].state.rotation[1]).toBeLessThan(moments!.at(-1)!.state.rotation[1]);
			// One that only turns is, too, and one that stands still is drawn once.
			await frameOf(solid(lines(0.2, { rotationY: [0, 90] })), 0.1 * second);
			await frameOf(solid({}), 0.1 * second);
			expect(drawn.slice(1).map(({ moments }) => (moments?.length ?? 0) > 1)).toEqual([true, false]);
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
	});

	test("a shake within one frame counts as movement", async () => {
		const { layers: [layer] } = await frameOf(box({ params: { "shake.intensity": 60, "shake.frequency": 30 } }), 0.5 * second);
		expect(layer.motion!.length).toBeGreaterThan(1);
		expect(PROBE_SHARES[0]).toBe(0);
		expect(PROBE_SHARES.at(-1)).toBe(1);
	});
});
