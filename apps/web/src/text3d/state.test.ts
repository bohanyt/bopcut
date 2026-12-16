import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { Box3, type Mesh, Vector3 } from "three";
import { poseModel } from "@/model3d/render";
import { isTextModel, releaseTextModels, textModel } from "@/model3d/text-model";
import type { ParamValues } from "@/params";
import { getElementParam, text3dParams } from "@/params/registry";
import { CANVAS_UNITS } from "@/space3d/units";
import { measureTextElement } from "@/text/measure-element";
import type { TextElement, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { is3dText, TEXT_3D } from "./params";
import { letterOutlines, letterShape, releaseLetterShapes } from "./shapes";
import { text3dState } from "./state";

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";
const HEIGHT = 900;
const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => {
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
	releaseLetterShapes();
});
afterAll(() => {
	releaseLetterShapes();
	releaseTextModels();
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const seconds = (value: number) => Math.round(value * TICKS_PER_SECOND) as MediaTime;
const canvas = () => createCanvas(16, 16).getContext("2d") as unknown as CanvasRenderingContext2D;
function stateOf(content: string, params: ParamValues = {}, { at = 1, animations = {} as TextElement["animations"], color = "#ffcc00" } = {}) {
	const element: TextElement = {
		id: "title", name: "Title", type: "text", startTime: seconds(0), duration: seconds(5), trimStart: seconds(0), trimEnd: seconds(0),
		params: { content, fontFamily: FONT, fontSize: 10, [TEXT_3D]: true, ...params }, animations,
	};
	const ctx = canvas();
	const layout = measureTextElement({ element, canvasHeight: HEIGHT, localTime: seconds(at), ctx });
	return { layout, state: text3dState({ params: element.params, animations, localTime: seconds(at), layout, color, canvasHeight: HEIGHT, ctx }) };
}

describe("what text in 3D shows", () => {
	test("is its letters one by one where the flat text has them, with the words they are in", () => {
		const { state: { letters }, layout } = stateOf("Hai kamu\nya");
		expect(letters.letters).toHaveLength(9);
		expect(letters.letters.map(({ word }) => word)).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2]);
		expect(letters.words).toHaveLength(3);
		// From left to right, the second line under the first, the text around its middle.
		const line = letters.letters.slice(0, 7);
		expect(line.every(({ x }, i) => i === 0 || x > line[i - 1].x)).toBe(true);
		expect(letters.letters[7].y).toBeGreaterThan(line[0].y);
		expect(letters.words[2].x).toBeCloseTo((letters.letters[7].x + letters.letters[8].middle * 2 - letters.letters[8].x) / 2, 1);
		expect(Math.abs(line[0].x + line[6].middle * 2 - line[6].x)).toBeLessThan(1);
		expect(letters.size).toBe(layout.scaledFontSize);
		// Two letters alike have one shape, each its own place.
		expect(letters.letters[1].shape).toBe(letters.letters[4].shape);
		expect(new Set(letters.letters.map(({ shape }) => shape)).size).toBe(7);
	});

	test("has the sizes as shares of the text's, its colors solid, and its keyframes", () => {
		const { state } = stateOf("Hai", { "text3d.depth": 50, "text3d.edge": 4, "text3d.edgeShape": "straight", "text3d.sideColor": "#11223380", "text3d.shine": 80, "text3d.metal": 100, rotationY: 30 }, { color: "#ff000080" });
		expect(state.letters).toMatchObject({ depth: 50, edge: 0.04, round: false, front: "#ff0000", side: "#112233", shine: 0.8, metal: 1, unit: CANVAS_UNITS / HEIGHT });
		expect(state.placement).toBe("file");
		expect(state.rotation[1]).toBeCloseTo(Math.PI / 6);
		const keys = [0, 2].map((time, i) => ({ id: `${i}`, time: seconds(time), value: i * 100, segmentToNext: "linear" as const, tangentMode: "flat" as const }));
		expect(stateOf("Hai", {}, { animations: { "text3d.depth": { keys } } as never }).state.letters.depth).toBeCloseTo(50);
		// Brighter than a model's light, so that the front has about the text's color.
		expect(stateOf("Hai").state.intensity).toBe(3.5);
	});

	test("a preset brings the letters or words in one by one, and the typewriter sets them", () => {
		const sizes = (type: string, at: number, what: "letters" | "words" = "letters") => stateOf("Halo semua", { "animation.in": type, "animation.inDuration": 1 }, { at }).state.letters[what].map(({ grow }) => grow);
		const half = sizes("letters", 0.5);
		expect(half).toHaveLength(9);
		expect([half[0], half[8]]).toEqual([1, 0]);
		expect(sizes("letters", 2)).toEqual(Array(9).fill(1));
		expect(sizes("words", 0.4, "words")[0]).toBeGreaterThan(sizes("words", 0.4, "words")[1]);
		const typed = sizes("typewriter", 0.5);
		// Half of its ten characters, one of them the space.
		expect(typed).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 0]);
	});
});

describe("the shapes of letters", () => {
	const shape = (text: string) => letterOutlines(letterShape(canvas(), { font: `bold 40px "${FONT}"`, text, spacing: 0, kerning: true }));
	test("come from the font: an O has a hole, an i two parts, a space nothing", () => {
		const areas = (text: string) => shape(text)!.outlines.length;
		expect([areas("O"), areas("i"), areas("B"), areas("L")]).toEqual([2, 2, 3, 1]);
		expect(shape(" ")).toBeUndefined();
		expect(shape("L")!.picture).toBeUndefined();
	});
	test("are the same for every size of the text, and kept", () => {
		const key = (size: number) => letterShape(canvas(), { font: `bold ${size}px "${FONT}"`, text: "R", spacing: 0, kerning: true });
		expect(key(12)).toBe(key(300));
		expect(letterOutlines(key(12))).toBe(letterOutlines(key(300))!);
	});
	test("are there for every letter of a text with more different ones than are kept", () => {
		const keys = Array.from({ length: 700 }, (_, i) => letterShape(canvas(), { font: `40px "${FONT}"`, text: "L", spacing: i / 1000, kerning: true }));
		expect(new Set(keys).size).toBe(700);
		const first = letterOutlines(keys[0])!;
		for (const key of keys) expect(letterOutlines(key)!.outlines).toHaveLength(1);
		// Let go of since, and the same again.
		expect(letterOutlines(keys[0])).not.toBe(first);
		expect(letterOutlines(keys[0])).toEqual(first);
	});
});

describe("the model of text in 3D", () => {
	const boxOf = (content: string, params: ParamValues = {}) => {
		const { state } = stateOf(content, params);
		const root = poseModel(textModel("title"), state);
		root.updateMatrixWorld(true);
		return { state, root, model: textModel("title"), size: new Box3().setFromObject(root, true).getSize(new Vector3()).divideScalar(state.letters.unit) };
	};
	test("is as high and as thick as the text, and changes with it without a new model", () => {
		const one = boxOf("H", { "text3d.depth": 40 });
		expect(isTextModel(one.model)).toBe(true);
		expect(one.size.y).toBeGreaterThan(one.state.letters.size * 0.6);
		expect(one.size.y).toBeLessThan(one.state.letters.size * 0.85);
		expect(one.size.z).toBeCloseTo(40, 1);
		const other = boxOf("HH", { "text3d.depth": 15 });
		expect(other.model).toBe(one.model);
		expect(other.size.z).toBeCloseTo(15, 1);
		expect(other.size.x).toBeGreaterThan(one.size.x * 1.8);
		expect(boxOf("H", { "text3d.depth": 40 }).size.x).toBeCloseTo(one.size.x, 3);
	});

	test("has each word and letter as a part, which its own settings move, and puts them back", () => {
		const { model } = boxOf("Hai kamu");
		expect([...model.parts.keys()].sort()).toEqual(["letter_1", "letter_2", "letter_3", "letter_4", "letter_5", "letter_6", "letter_7", "word_1", "word_2"]);
		const at = (name: string) => model.parts.get(name)!.node.getWorldPosition(new Vector3());
		const [letter, word, inWord] = [at("letter_2"), at("word_2"), at("letter_5")];
		boxOf("Hai kamu", { "part.letter_2.positionY": 50, "part.word_2.positionY": -30 });
		expect(at("letter_2").y).toBeGreaterThan(letter.y);
		expect(at("word_2").y).toBeLessThan(word.y);
		expect(inWord.y - at("letter_5").y).toBeCloseTo(word.y - at("word_2").y, 6);
		boxOf("Hai kamu");
		expect(at("letter_2").distanceTo(letter)).toBeLessThan(1e-9);
		expect(at("letter_5").distanceTo(inWord)).toBeLessThan(1e-9);
	});

	test("a letter not there yet is not drawn", () => {
		const { state } = stateOf("Hai", { "animation.in": "typewriter", "animation.inDuration": 1 }, { at: 0.4 });
		const root = poseModel(textModel("title"), state);
		const shown: boolean[] = [];
		root.traverse((part) => { if ((part as Mesh).isMesh) shown.push(part.parent!.visible); });
		expect(shown).toEqual([true, false, false]);
	});
});

test("only a text clip that is not a caption is text in 3D, and it takes these settings and keyframes; a plain text does not carry them", () => {
	const clip = (more: object) => ({ type: "text", params: { [TEXT_3D]: true }, ...more }) as unknown as TimelineElement;
	expect([is3dText(clip({})), is3dText(clip({ caption: { words: [] } })), is3dText(clip({ params: {} })), is3dText(clip({ type: "image" }))]).toEqual([true, false, false, false]);
	for (const key of ["text3d.depth", "rotationY", "cameraOrbit", "modelShading"]) expect(getElementParam({ element: clip({ params: {} }), key })?.key).toBe(key);
	expect(getElementParam({ element: clip({}), key: "modelTexture" })).toBeNull();
	expect(getElementParam({ element: clip({ caption: { words: [] } }), key: "text3d.depth" })).toBeNull();
	expect(getElementParam({ element: clip({}), key: "lightIntensity" })?.default).toBe(3.5);
	expect(text3dParams.filter(({ key }) => key !== TEXT_3D).every(({ dependencies }) => dependencies?.some(({ param }) => param === TEXT_3D))).toBe(true);
});
