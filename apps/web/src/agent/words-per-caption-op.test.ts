import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import type { TextElement, TScene } from "@/timeline";
import { scene } from "@/timeline/__tests__/compound-fixtures";
import { buildSubtitleTextElement } from "@/subtitles/build-subtitle-text-element";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const canvas = { width: 1080, height: 1920 };
/** A caption whose words take 0.5 s each from `start` on. */
const caption = (id: string, text: string, start: number, more: Partial<TextElement> = {}): TextElement => {
	const words = text.split(" ").map((word, i) => ({ text: word, start: i / 2, end: (i + 1) / 2 }));
	const built = buildSubtitleTextElement({ index: 0, caption: { text, startTime: start, duration: words.length / 2, words }, canvasSize: canvas, ctx: getTextMeasurementContext() as CanvasRenderingContext2D });
	return { ...built, id, agentId: id, trimStart: 0, trimEnd: 0, ...more } as TextElement;
};
const lane = (id: string, elements: TextElement[], locked = false) => ({ id, name: id, type: "text", hidden: false, ...(locked && { locked }), elements });
const project = (): TScene[] => [scene("main", {
	overlay: [
		lane("Lines", [caption("l1", "the baker opens his shop", 0), caption("l2", "and then it rains", 2.5)]),
		lane("Names", [caption("n1", "Sari the baker of this town", 0)]),
		lane("Fixed", [caption("f1", "this one is locked for good", 6)], true),
	],
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [],
} as never)];
const run = (op: Record<string, unknown>, scenes = project()) => {
	const { results, scenes: after } = computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "words-per-caption", ...op }] as unknown as DraftOp[], canvas, fps: { numerator: 30, denominator: 1 }, ripple: true, mediaFor: () => undefined });
	const said = (track: number) => after[0].tracks.overlay[track].elements.map((each) => [each.agentId, (each as TextElement).params.content]);
	return { result: results[0] as Record<string, unknown> & { ok: boolean; error?: string }, said, after };
};

test("a track's lines become short captions, each named after the line its first word is in", () => {
	const { result, said } = run({ count: 2, track: "Lines" });
	expect(result).toEqual({ op: "words-per-caption", ok: true, from: 2, to: 5 });
	expect(said(0)).toEqual([["l1", "the baker"], ["l1-2", "opens his"], ["l1-3", "shop and"], ["l2", "then it"], ["l2-2", "rains"]]);
	expect(said(1)).toEqual([["n1", "Sari the baker of this town"]]);
});

test("named captions only, or all that are not locked; made again, no name is given twice", () => {
	expect(run({ count: 3, match: "l2" }).said(0)).toEqual([["l1", "the baker opens his shop"], ["l2", "and then it"], ["l2-2", "rains"]]);
	const all = run({ count: 3 });
	expect(all.result).toMatchObject({ ok: true, from: 3, to: 5 });
	expect(all.said(2)).toEqual([["f1", "this one is locked for good"]]);
	const again = run({ count: 1 }, all.after).after[0].tracks.overlay.flatMap((track) => track.elements.map(({ agentId }) => agentId));
	expect(new Set(again).size).toBe(again.length);
});

test("guessed word times are told", () => {
	const scenes = project(), line = scenes[0].tracks.overlay[0].elements[0] as TextElement;
	line.caption = { ...line.caption!, approximate: true };
	expect(run({ count: 3, match: "l1" }, scenes).result).toEqual({ op: "words-per-caption", match: "l1", ok: true, from: 1, to: 2, guessedTimes: 2 });
});

test("it says what is wrong", () => {
	const error = (op: Record<string, unknown>, scenes?: TScene[]) => run(op, scenes).result.error;
	expect(error({})).toContain("needs count");
	expect(error({ count: 0 })).toContain("from 1 to 20");
	expect(error({ count: 3, words: 3 })).toContain("unknown field words");
	expect(error({ count: 3, match: "l1", track: "Lines" })).toContain("not both");
	expect(error({ count: 3, track: "Title" })).toContain("no track Title");
	expect(error({ count: 3, track: "Fixed" })).toContain("a locked one stays as it is");
	expect(error({ count: 3, match: "f1" })).toContain("locked");
});
