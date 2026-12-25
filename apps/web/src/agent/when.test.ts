import { expect, mock, test } from "bun:test";
import type { SourceWord } from "@/media/words";
import type { TimelineElement } from "@/timeline";
import { scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const say = (line: string): SourceWord[] => line.split(" ").map((word, i) => ({ text: word, start: i * 0.5, end: i * 0.5 + 0.4 }));
const WORDS = say("i looked behind the printer and my cat looked at me then she pressed it again so i paid");

/** The recording from its second 2 on, with a title and captions above it. */
const draft = (ops: DraftOp[], words: SourceWord[] | undefined = WORDS) => computeAgentDraft({
	scenes: [scene("main", {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [{ ...video("talk", 0, 8), agentId: "talk", mediaId: "rec", trimStart: t(2), sourceDuration: t(20), isSourceAudioEnabled: true } as unknown as TimelineElement] },
		overlay: [
			{ id: "t-title", name: "Titles", type: "text", hidden: false, elements: [text("title", 0, 2)] },
			{ id: "t-cap", name: "Captions", type: "text", hidden: false, elements: [text("cap", 2, 2)] },
			{ id: "t-pics", name: "Pictures", type: "video", muted: true, hidden: false, elements: [] },
		],
		audio: [],
	} as never)],
	rootSceneId: "main", ops, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	// As the editor does it: a file is loaded for the very element that was sent.
	mediaFor: (element) => ops.some((op) => op.op === "add" && op.element === element) && (typeof element.asset === "object" || element.mediaId) ? { id: "boom", type: "audio", duration: 0.7 } : undefined,
	wordsOf: () => words, mediaType: (id) => (id === "rec" ? "video" : undefined),
});
const zoom = (more: object): DraftOp => ({ op: "add", track: { name: "Zoom", type: "effect" }, element: { agent_id: "z", name: "Zoom", effect: "zoom", effectParams: { amount: 130 }, ...more } }) as unknown as DraftOp;
const seconds = (element: { startTime: number; duration: number }) => [element.startTime, element.duration].map((ticks) => Math.round((ticks / t(1)) * 1000) / 1000);

test("a clip starts as its words are said and lasts as long as they do, and a zoom leaves the captions their size (L024)", () => {
	const { scenes, results } = draft([zoom({ when: "she pressed it again" })]);
	expect(results[0]).toMatchObject({ ok: true, said: { from: 4, to: 5.9 } });
	const { overlay } = scenes[0].tracks;
	// A zoom made without an index is under the title and the captions: only the picture gets larger.
	expect(overlay.map(({ name }) => name)).toEqual(["Titles", "Captions", "Zoom", "Pictures"]);
	expect(seconds(overlay[2].elements[0])).toEqual([4, 1.9]);
	// Also when a ready-made title lies over the captions.
	const titled = draft([{ op: "template", template: "slab-hook", track: { name: "Hook" }, start: 0, fields: { title: "my cat" } }, zoom({ when: "again" })]).scenes[0].tracks.overlay;
	expect(titled.map(({ name }) => name)).toEqual(["Hook", "Titles", "Captions", "Zoom", "Pictures"]);
	// Index 0 is what is sent for "no matter where"; a number above it is a choice.
	const at = (index: number) => draft([{ ...zoom({ when: "again" }), track: { name: "Zoom", type: "effect", index } } as DraftOp]).scenes[0].tracks.overlay.map(({ name }) => name);
	expect(at(0)).toEqual(["Titles", "Captions", "Zoom", "Pictures"]);
	expect(at(1)).toEqual(["Titles", "Zoom", "Captions", "Pictures"]);
});

test("one word shows for a second, and a given length and a sound's own length stay", () => {
	const lengthOf = (ops: DraftOp[]) => { const { tracks } = draft(ops).scenes[0]; return seconds([...tracks.audio, ...tracks.overlay].flatMap((track): TimelineElement[] => track.elements).find(({ agentId }) => agentId === "z")!); };
	expect(lengthOf([zoom({ when: "again" })])).toEqual([5.5, 1]);
	expect(lengthOf([zoom({ when: "again", duration: 0.4 })])).toEqual([5.5, 0.4]);
	for (const file of [{ asset: { sfx: "boom", type: "audio", name: "Boom" } }, { mediaId: "boom" }]) {
		expect(lengthOf([{ op: "add", track: { name: "SFX", type: "audio" }, element: { agent_id: "z", name: "Boom", when: "again", ...file } } as unknown as DraftOp])).toEqual([5.5, 0.7]);
	}
});

test("words follow the cuts made before in the same draft", () => {
	const { results } = draft([{ op: "cut", start: 1, end: 2 }, zoom({ when: "she pressed" })]);
	expect(results[1]).toMatchObject({ ok: true, said: { from: 3 } });
});

test("a template takes when too", () => {
	const { results, scenes } = draft([{ op: "template", template: "slab-hook", agent_id: "hook", when: "my cat", fields: { title: "my cat" } }]);
	expect(results[0]).toMatchObject({ ok: true, said: { from: 1 } });
	expect(scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements).find(({ agentId }) => agentId === "hook")?.startTime).toBe(t(1));
});

test("what cannot be found says what is said, and words said twice are told", () => {
	const error = (ops: DraftOp[], words?: SourceWord[]) => draft(ops, words).results.at(-1)?.error;
	expect(error([zoom({ when: "a purple dinosaur" })])).toContain('"a purple dinosaur" is not said here. Said: 0.0 printer · 0.5 and');
	expect(error([zoom({ when: "again", start: 2 })])).toContain("leave start out");
	expect(error([zoom({ when: "again" })], [])).toContain("get_words first");
	expect(error([{ op: "replace", match: { agentId: "talk" }, element: { name: "x", text: "x", when: "again" } } as unknown as DraftOp])).toContain("when works on a top-level add");
	const twice = say("no no wait the cat sat then the cat ran").map((word) => ({ ...word, start: word.start + 2, end: word.end + 2 }));
	expect(draft([zoom({ when: "the cat" })], twice).results[0].warnings?.join()).toContain("said again at 3.5 s");
});
