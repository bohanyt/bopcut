import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { EditorCore } from "@/core";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { buildAgentCompound, applyAgentKeyframes, type BuildContext } from "@/agent/compound-content";
import type { AgentElement } from "@/agent/elements";
import { attachAgentClips } from "@/agent/attach";
import { applyAgentRules } from "@/agent/rules";
import { getRule } from "@/animation/rule-edits";
import type { ParamValues } from "@/params";
import { getElementBounds, type ElementBounds } from "@/preview/element-bounds";
import { getTextMeasurementContext, resetTextMeasurementContext } from "@/text/measure-element";
import type { TextElement, TimelineElement, TScene } from "@/timeline";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { Frame } from "./definition";
import { fitClip, fitToFrame } from "./fit-frame";
import { clipList } from "./tracks";

const installed = new Set(GlobalFonts.families.map(({ family }) => family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";
const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
const measureWith = (canvas: unknown) => {
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: canvas });
	resetTextMeasurementContext();
};
/** A canvas whose letters are all as wide, in every font: the fonts of the designs are not on this computer, and what stands in for them differs. */
function EvenLetters(width: number, height: number) {
	const canvas = createCanvas(width, height), context = canvas.getContext("2d");
	context.measureText = ((text: string) => {
		const size = Number(/([\d.]+)px/.exec(context.font)?.[1] ?? 10), wide = [...text].length * (size * 0.45 + (Number.parseFloat(context.letterSpacing) || 0));
		return { width: wide, actualBoundingBoxLeft: 0, actualBoundingBoxRight: wide, actualBoundingBoxAscent: size * 0.75, actualBoundingBoxDescent: size * 0.2, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.25 };
	}) as never;
	canvas.getContext = (() => context) as never;
	return canvas;
}
beforeEach(() => measureWith(Canvas));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
	resetTextMeasurementContext();
});
afterEach(() => EditorCore.reset());

const WIDE = { width: 1920, height: 1080 }, TALL = { width: 1080, height: 1920 }, LARGE = { width: 3840, height: 2160 }, SMALL_TALL = { width: 540, height: 960 };

/** A template of these clips, the first on top, made for `frame`. */
function made(elements: Partial<AgentElement>[], frame: Frame = WIDE): TScene {
	const context: BuildContext = { canvas: frame, keyframes: [], mediaFor: () => undefined, existing: [], created: [], attachments: [], rules: [], motions: [] };
	const compound = { overlay: elements.map((element, index) => ({ name: `layer ${index}`, type: element.text !== undefined ? "text" as const : "graphic" as const, elements: [{ name: element.agent_id ?? `clip ${index}`, start: 0, duration: 2, ...element }] })) };
	buildAgentCompound({ e: { name: "design", start: 0, duration: 2, compound }, hostSceneId: "", ctx: context });
	let scenes = applyAgentKeyframes({ scenes: context.created, keyframes: context.keyframes, defaultSceneId: "", strict: true });
	scenes = attachAgentClips(scenes, context.attachments);
	return { ...scenes[0], template: { name: "design", frame, in: 0 as never, out: 0 as never, fields: [] } };
}
const clip = (scene: TScene, name: string | number) => (typeof name === "number" ? clipList(scene.tracks)[name] : clipList(scene.tracks).find((element) => element.name === name)!);
const boundsOf = (scene: TScene, name: string | number, at = 0.5): ElementBounds => {
	const element = clip(scene, name);
	return getElementBounds({ element, canvasSize: scene.template!.frame, localTime: element.duration * at, textContext: getTextMeasurementContext(), tracks: scene.tracks })!;
};
const box = (scene: TScene, name: string | number) => {
	const { cx, cy, width, height } = boundsOf(scene, name);
	const frame = scene.template!.frame;
	return { left: cx - width / 2, right: frame.width - (cx + width / 2), top: cy - height / 2, bottom: frame.height - (cy + height / 2), width, height };
};

describe("each setting of a text is as large in another frame", () => {
	const boxed = { "background.enabled": true, "background.paddingX": 10, "background.paddingY": 6 };
	const settings: Record<string, ParamValues> = {
		fontSize: { fontSize: 5.5 },
		letterSpacing: { letterSpacing: 8 },
		"background.paddingX": { ...boxed, "background.paddingX": 60 },
		"background.paddingY": { ...boxed, "background.paddingY": 60 },
		"background.offsetX": { ...boxed, "background.offsetX": 70 },
		"background.offsetY": { ...boxed, "background.offsetY": -70 },
		"stroke.outer.width": { "stroke.outer.width": 0.2 },
		"stroke.outer.widthPx": { "stroke.outer.widthPx": 24 },
		"stroke.inner.widthPx": { "stroke.inner.widthPx": 24 },
		"shadow.offsetX": { "shadow.opacity": 1, "shadow.offsetX": 90 },
		"shadow.offsetY": { "shadow.opacity": 1, "shadow.offsetY": -90 },
		"shadow.blur": { "shadow.opacity": 1, "shadow.blur": 30 },
		"fit.width": { "fit.width": 200, "fit.lines": 2 },
		"transform.scaleX": { "transform.scaleX": 1.5, "transform.scaleY": 0.7 },
	};
	const plain = { fontFamily: FONT, fontSize: 4, "transform.positionX": -100, "transform.positionY": 120 };
	for (const [key, params] of Object.entries(settings)) {
		test(key, () => {
			const scene = made([{ text: "Two words here", params: { ...plain, ...params } }]);
			// It shows in what is measured, or the test would say nothing.
			expect(boundsOf(scene, 0)).not.toEqual(boundsOf(made([{ text: "Two words here", params: { ...plain, ...(key.startsWith("background") ? boxed : {}) } }]), 0));
			for (const [frame, by] of [[LARGE, 2], [TALL, 1], [SMALL_TALL, 0.5]] as const) {
				const fitted = fitToFrame(scene, frame);
				const [was, now] = [boundsOf(scene, 0), boundsOf(fitted, 0)];
				expect(fitted.template!.frame).toEqual(frame);
				// Measuring leaves two pixels around the letters, whatever the size of the frame.
				expect([key, frame, Math.abs(now.width - was.width * by) <= 5, Math.abs(now.height - was.height * by) <= 5]).toEqual([key, frame, true, true]);
			}
		});
	}

	test("with the settings its keyframes give it", () => {
		const keyframes = [["fontSize", 5, 9], ["letterSpacing", 0, 12], ["background.paddingX", 5, 40], ["background.offsetY", 0, 60]]
			.flatMap(([path, from, to]) => [{ path: String(path), time: 0, value: Number(from) }, { path: String(path), time: 2, value: Number(to) }]);
		const scene = made([{ text: "Two words here", params: { ...plain, ...boxed }, keyframes }]);
		for (const at of [0, 0.5, 0.99]) {
			const [was, now] = [boundsOf(scene, 0, at), boundsOf(fitToFrame(scene, LARGE), 0, at)];
			expect([now.width / was.width, now.height / was.height].map((ratio) => Math.abs(ratio - 2) < 0.03)).toEqual([true, true]);
		}
	});
});

test("shapes, stickers, the shake and a place in depth grow with the short side", () => {
	const scene = made([
		{ agent_id: "shape", graphic: { definitionId: "ellipse" }, size: [300, 120], params: { "transform.positionX": 100, "shake.intensity": 12, "transform.positionZ": 40 }, keyframes: [{ path: "transform.positionX", time: 0, value: 0, easing: "ease-out" }, { path: "transform.positionX", time: 2, value: 200 }] },
	]);
	const large = fitToFrame(scene, LARGE);
	expect(boundsOf(large, "shape")).toMatchObject({ width: 600, height: 240, cx: 1920 + (boundsOf(scene, "shape").cx - 960) * 2 });
	expect(clip(large, "shape").params).toMatchObject({ "shake.intensity": 24, "transform.positionZ": 80 });
	const sticker = { ...clip(scene, "shape"), type: "sticker", stickerId: "icons:lucide:star", intrinsicWidth: 640, intrinsicHeight: 200 } as unknown as TimelineElement;
	const withSticker: TScene = { ...scene, tracks: { ...scene.tracks, overlay: [{ ...scene.tracks.overlay[0], elements: [sticker] }] as never } };
	const [was, now] = [boundsOf(withSticker, "shape"), boundsOf(fitToFrame(withSticker, TALL), "shape")];
	// A sticker is drawn as wide as fits: in a tall frame that is another size, which its scale makes up for.
	expect([now.width / was.width, now.height / was.height].map((ratio) => Math.round((ratio - now.width / was.width) * 1000))).toEqual([0, 0]);
	expect(now.width).toBeLessThanOrEqual(1080);
});

test("what moves by itself goes as much further as the frame is larger, with keyframes or without", () => {
	const keyframes = [{ path: "transform.positionY", time: 0, value: 0 }, { path: "transform.positionY", time: 1, value: 50 }];
	const scene = made([{ agent_id: "shape", graphic: { definitionId: "ellipse" }, size: [300, 120], keyframes }]);
	const rules = { "transform.positionX": { kind: "sway", amount: 12, seconds: 3 }, "transform.positionY": { kind: "wiggle", amount: 8, perSecond: 2, seed: 1 }, "transform.rotate": { kind: "sway", amount: 3, seconds: 2 } };
	const given = applyAgentRules(clip(scene, "shape"), rules, "shape");
	const { animations } = clip(fitToFrame({ ...scene, tracks: { ...scene.tracks, overlay: [{ ...scene.tracks.overlay[0], elements: [given] }] as never } }, LARGE), "shape");
	const amountOf = (path: string) => (getRule({ animations, propertyPath: path }) as { amount: number }).amount;
	expect(Object.keys(rules).map(amountOf)).toEqual([24, 16, 3]);
	const placed = fitClip({ params: {}, animations: { "transform.positionX": { keys: [], rule: { kind: "sway", amount: 12, seconds: 3 } } } }, WIDE, LARGE);
	expect(getRule({ animations: placed.animations, propertyPath: "transform.positionX" })).toEqual({ kind: "sway", amount: 24, seconds: 3 });
});

test("a mask locked to the frame stays around the same part, and soft edges keep their width", () => {
	const scene = made([{ agent_id: "shape", graphic: { definitionId: "rectangle" }, size: [400, 200], params: { "transform.positionX": -500, "transform.positionY": 300 }, masks: [
		{ type: "rectangle", params: { canvasLocked: true, centerX: -500 / 1920, centerY: 300 / 1080, width: 400 / 1920, height: 200 / 1080, feather: 10 } },
	], keyframes: [{ path: "masks.rectangle.params.feather", time: 0, value: 0 }, { path: "masks.rectangle.params.feather", time: 1, value: 20 }] }]);
	for (const [frame, by] of [[LARGE, 2], [TALL, 1]] as const) {
		const fitted = fitToFrame(scene, frame);
		const element = clip(fitted, "shape") as Extract<TimelineElement, { type: "graphic" }>;
		const [mask] = element.masks!;
		const params = mask.params as unknown as Record<string, number>;
		const shape = boundsOf(fitted, "shape");
		expect([params.centerX * frame.width, params.centerY * frame.height, params.width * frame.width, params.height * frame.height].map(Math.round))
			.toEqual([shape.cx - frame.width / 2, shape.cy - frame.height / 2, shape.width, shape.height].map(Math.round));
		expect(params.feather).toBe(10 * by);
		expect(resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: `masks.${mask.id}.params.feather`, localTime: element.duration / 2, fallbackValue: 0 })).toBeCloseTo(20 * by, 3);
	}
});

test("a group stays at the edge it is near, in the frame and in one piece", () => {
	measureWith(EvenLetters);
	for (const [from, to] of [[WIDE, TALL], [TALL, WIDE]] as const) {
		for (const definition of BUILT_IN_TEMPLATES) {
			const { id } = definition;
			const { scene } = buildTemplate({ definition, frame: from, locale: "en" });
			const fitted = fitToFrame(scene, to);
			for (const element of clipList(scene.tracks)) {
				if ("hidden" in element && element.hidden) continue;
				const { name } = element, now = box(fitted, name);
				expect([id, to, name, Math.min(now.left, now.right, now.top, now.bottom) > -1]).toEqual([id, to, name, true]);
			}
		}
	}
	// Two shapes side by side, each narrower than the frame and together wider: they get smaller as one.
	const ticket = fitToFrame(buildTemplate({ definition: BUILT_IN_TEMPLATES.find(({ id }) => id === "ticket-chapter")!, frame: WIDE, locale: "en" }).scene, TALL);
	expect([box(ticket, "stub").width, box(ticket, "body").left - box(ticket, "stub").left - box(ticket, "stub").width, box(ticket, "body").width].map((size) => Math.round((size / (0.94 * 1080)) * 111))).toEqual([30, 1, 80]);
	const { scene } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: WIDE, locale: "en" });
	const [was, now] = [box(scene, "title"), box(fitToFrame(scene, TALL), "title")];
	expect([now.left - was.left, now.bottom - was.bottom].map(Math.round)).toEqual([0, 0]);
	const role = box(fitToFrame(scene, TALL), "subtitle");
	expect(Math.round(role.left - now.left)).toBe(Math.round(box(scene, "subtitle").left - was.left));
});

test("what fills the frame goes on filling it, and a shape too wide for the new frame gets smaller", () => {
	const scene = made([
		{ agent_id: "bar", graphic: { definitionId: "rectangle" }, size: [1920, 120], params: { "transform.positionY": 420 } },
		{ agent_id: "back", graphic: { definitionId: "rectangle" }, size: [1920, 1080], keyframes: [{ path: "transform.positionX", time: 0, value: -1920 }, { path: "transform.positionX", time: 0.5, value: 0 }] },
	]);
	const tall = fitToFrame(scene, TALL);
	expect(box(tall, "back")).toMatchObject({ left: 0, right: 0, top: 0, bottom: 0 });
	// It starts just outside of the frame, as it did.
	expect(boundsOf(tall, "back", 0).cx).toBeCloseTo(-540, 3);
	expect(box(tall, "bar")).toMatchObject({ left: 0, right: 0, bottom: box(scene, "bar").bottom, height: 120 });

	const wide = made([{ agent_id: "panel", graphic: { definitionId: "rectangle" }, size: [1500, 300] }, { agent_id: "words", text: "A title on it", params: { fontFamily: FONT, fontSize: 8 } }]);
	const fitted = fitToFrame(wide, TALL);
	const panel = box(fitted, "panel");
	expect(panel.left).toBeGreaterThan(25);
	expect(panel.width / panel.height).toBeCloseTo(5, 3);
	expect(box(fitted, "words").height / panel.height).toBeCloseTo(box(wide, "words").height / 300, 1);
	// The same shape of frame changes nothing but the size.
	expect(box(fitToFrame(wide, { width: 1280, height: 720 }), "panel").width).toBeCloseTo(1000, 3);
});

test("text gets a width in a narrower frame, so it wraps instead of running out of it", () => {
	const long = "A title that is as wide as the whole frame of a video";
	for (const [textAlign, x] of [["center", 0], ["left", -860], ["right", 860]] as const) {
		const scene = made([{ agent_id: "title", text: long, params: { fontFamily: FONT, fontSize: 5, textAlign, "transform.positionX": x } }]);
		const now = box(fitToFrame(scene, TALL), "title");
		expect([textAlign, now.left >= 0, now.right >= 0, now.height > box(scene, "title").height * 1.8]).toEqual([textAlign, true, true, true]);
		expect(clip(fitToFrame(scene, LARGE), "title").params["fit.width"] ?? 0).toBe(0);
	}
});

test("a clip that comes in from outside of the frame does so in the new one", () => {
	const from = (value: number) => [{ path: "transform.positionX", time: 0, value }, { path: "transform.positionX", time: 0.5, value: -600 }];
	for (const side of [-1, 1]) {
		const scene = made([{ agent_id: "card", graphic: { definitionId: "rectangle" }, size: [300, 300], keyframes: from(side * 1200) }], WIDE);
		for (const frame of [TALL, LARGE, { width: 2400, height: 1080 }]) {
			const { cx, width } = boundsOf(fitToFrame(scene, frame), "card", 0);
			expect([side, frame.width, side < 0 ? cx + width / 2 < 0 : cx - width / 2 > frame.width]).toEqual([side, frame.width, true]);
		}
	}
});

test("a clip attached to another is as far from it as it was", () => {
	const scene = made([
		{ agent_id: "dot", graphic: { definitionId: "ellipse" }, size: [60, 60], params: { "transform.positionX": -500, "transform.positionY": 100 }, attachTo: "card" },
		{ agent_id: "card", graphic: { definitionId: "rectangle" }, size: [300, 300], params: { "transform.positionX": -700 }, keyframes: [{ path: "transform.positionX", time: 0, value: -700 }, { path: "transform.positionX", time: 2, value: -300 }] },
	]);
	for (const [frame, by] of [[LARGE, 2], [TALL, 1]] as const) {
		const fitted = fitToFrame(scene, frame);
		for (const at of [0, 0.5, 0.9]) {
			const apart = (content: TScene) => boundsOf(content, "dot", at).cx - boundsOf(content, "card", at).cx;
			expect(apart(fitted)).toBeCloseTo(apart(scene) * by, 2);
		}
	}
});

test("the frame it was made for changes nothing", () => {
	const scene = made([{ text: "Words" }]);
	expect(fitToFrame(scene, { ...WIDE })).toBe(scene);
	expect((clip(scene, 0) as TextElement).params["fit.width"] ?? 0).toBe(0);
});
