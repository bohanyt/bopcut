import { describe, expect, mock, test } from "bun:test";
import { checkAgentCaption, resolveCaptionPreset, updateAgentCaption } from "./captions";
import { mediaTimeFromSeconds, TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { buildDefaultScene } from "@/timeline/scenes";
import type { TextElement } from "@/timeline";
import type { AgentElement } from "./elements";
import { buildSceneSnapshot } from "./snapshot";
import { applyElementUpdate } from "@/timeline/update-pipeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({
	wasmCompositor: {},
}));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { buildBundleScenes } = await import("./importer");
const { computeAgentDraft } = await import("./draft");

const canvas = { width: 1280, height: 720 };
const phrase = (index = 0): AgentElement => ({
	agent_id: `caption-${index}`,
	name: "Caption",
	start: index * 3,
	duration: 3,
	caption: {
		text: "A simple phrase",
		highlight: { color: "#00ff00", scale: 1.1 },
		style: { "stroke.inner.width": 0.1, "stroke.outer.width": 0.2 },
	},
});

describe("agent captions", () => {
	test("a caption's text beside it as text, or only in its words, is taken (L080)", () => {
		const words = [{ text: "one", start: 0, end: 0.5 }, { text: "two", start: 0.5, end: 1 }];
		for (const given of [{ text: "one two", caption: { words } }, { caption: { words } }]) {
			const element = { ...phrase(), ...given } as unknown as AgentElement;
			expect(() => checkAgentCaption(element)).not.toThrow();
			const scenes = [buildDefaultScene({ name: "Main", isMain: true })];
			const { scenes: after, results } = computeAgentDraft({ scenes, rootSceneId: scenes[0].id, ops: [{ op: "add", track: { name: "Captions" }, element }] as never, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, mediaFor: () => undefined });
			expect(results[0]).toMatchObject({ ok: true });
			expect(after[0].tracks.overlay[0].elements[0]).toMatchObject({ params: { content: "one two" }, caption: { words } });
		}
	});

	test("a caption nobody gave a size comes in as a caption's, not a title's; a given one stays", () => {
		const size = (more: Partial<AgentElement>) => {
			const element = { ...phrase(), caption: { text: "A line of the script that is long" }, ...more };
			const scenes = [buildDefaultScene({ name: "Main", isMain: true })];
			const { scenes: after } = computeAgentDraft({ scenes, rootSceneId: scenes[0].id, ops: [{ op: "add", track: { name: "Captions" }, element }] as never, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, mediaFor: () => undefined });
			return after[0].tracks.overlay[0].elements[0].params.fontSize;
		};
		expect(size({})).toBe(5);
		expect(size({ caption: { text: "Big", style: { fontSize: 12 } } })).toBe(12);
		expect(size({ params: { fontSize: 9 } })).toBe(9);
		// Scaled from the size it would have had.
		expect(size({ params: { "transform.scaleX": 0.4, "transform.scaleY": 0.4 } })).toBe(15);
	});

	test("bundle builds 70 phrases on one text track with native metadata and keyframes", () => {
		const first = phrase();
		first.keyframes = [
			{ path: "shadow.opacity", time: 0, value: 0 },
			{ path: "shadow.opacity", time: 1, value: 0.8 },
		];
		const built = buildBundleScenes({
			bundle: {
				name: "Captions",
				...canvas,
				assets: [],
				main: [],
				audio: [],
				overlay: [
					{
						name: "Captions",
						type: "text",
						elements: [
							first,
							...Array.from({ length: 69 }, (_, i) => phrase(i + 1)),
						],
					},
				],
			},
			media: new Map(),
			sceneId: "main",
		});
		expect(built.tracks.overlay).toHaveLength(1);
		expect(built.tracks.overlay[0].elements).toHaveLength(70);
		const el = built.tracks.overlay[0].elements[0] as TextElement;
		expect(el.type).toBe("text");
		expect(el.caption?.words).toHaveLength(3);
		expect(el.animations?.["shadow.opacity"]).toBeDefined();
		expect(el.params["caption.activeColor"]).toBe("#00ff00");
	});
	test("draft add infers text track; set changes words/styles and snapshot reports seconds", () => {
		const scene = buildDefaultScene({ name: "Main", isMain: true });
		const added = computeAgentDraft({
			scenes: [scene],
			rootSceneId: scene.id,
			ops: [{ op: "add", track: { name: "Captions" }, element: phrase() }],
			canvas,
			mediaFor: () => undefined,
			fps: { numerator: 30, denominator: 1 },
			ripple: false,
		});
		expect(added.results[0].ok).toBe(true);
		expect(added.scenes[0].tracks.overlay[0].type).toBe("text");
		const changed = computeAgentDraft({
			scenes: added.scenes,
			rootSceneId: scene.id,
			ops: [
				{
					op: "set",
					match: { agentId: "caption-0" },
					caption: {
						text: "A new phrase",
						style: { "shadow.blur": 8 },
						words: [
							{ text: "A", start: 0, end: 0.5 },
							{ text: "new", start: 0.5, end: 2, highlight: true },
							{ text: "phrase", start: 2, end: 3 },
						],
					},
				},
			],
			canvas,
			mediaFor: () => undefined,
			fps: { numerator: 30, denominator: 1 },
			ripple: false,
		});
		expect(changed.results[0].ok).toBe(true);
		const snapshot = buildSceneSnapshot({
			scenes: changed.scenes,
			rootSceneId: scene.id,
			mediaName: new Map(),
		});
		expect(snapshot.tracks[0].elements[0].caption).toMatchObject({
			text: "A new phrase",
			approximate: false,
			words: [
				{ text: "A", start: 0, end: 0.5 },
				{ text: "new", start: 0.5, end: 2, highlight: true },
				{ text: "phrase", start: 2, end: 3 },
			],
		});
	});
	test("preset references resolve with inline override and reject unknown names", () => {
		const caption = resolveCaptionPreset(
			{ text: "Readable text", preset: "Readable", style: { fontSize: 6 } },
			[{ name: "Readable", style: { fontSize: 5, "shadow.opacity": 0.7 } }],
		);
		expect(caption.style).toEqual({ fontSize: 6, "shadow.opacity": 0.7 });
		expect(caption.preset).toBeUndefined();
		expect(() =>
			resolveCaptionPreset({ text: "Text", preset: "Missing" }, []),
		).toThrow("not found");
	});

	test("a draft duration edit keeps the full caption window and lengthening consumes the tail trim", () => {
		const scene = buildDefaultScene({ name: "Main", isMain: true });
		const element = phrase();
		element.caption!.words = [
			{ text: "A", start: 0, end: 0.5 },
			{ text: "simple", start: 0.5, end: 1.3 },
			{ text: "phrase", start: 2, end: 2.5 },
		];
		let scenes = [scene];
		const apply = (ops: Parameters<typeof computeAgentDraft>[0]["ops"]) => {
			const result = computeAgentDraft({
				scenes,
				rootSceneId: scene.id,
				ops,
				canvas,
				mediaFor: () => undefined,
				fps: { numerator: 30, denominator: 1 },
				ripple: false,
			});
			expect(result.results.every(({ ok }) => ok)).toBe(true);
			scenes = result.scenes;
			return scenes[0].tracks.overlay[0].elements[0] as TextElement;
		};
		const match = { agentId: "caption-0" };
		apply([{ op: "add", track: { name: "Captions" }, element }]);
		const shortened = apply([{ op: "set", match, duration: 1.5 }]);
		expect(shortened.trimEnd).toBe(mediaTimeFromSeconds({ seconds: 1.5 }));
		apply([{ op: "set", match, caption: { words: element.caption!.words } }]);
		const edited = apply([
			{ op: "set", match, caption: { text: "A simple ending" } },
		]);
		expect(edited.caption?.words.at(-1)).toMatchObject({
			text: "ending", start: 1.3, end: 3,
		});
		const extended = apply([{ op: "set", match, duration: 2.5 }]);
		expect(extended.trimEnd).toBe(mediaTimeFromSeconds({ seconds: 0.5 }));
		expect(extended.caption).toEqual(edited.caption);
	});
	test("ordinary text content updates reconcile caption timings through the command pipeline", () => {
		const scene = buildDefaultScene({ name: "Main", isMain: true });
		const built = buildBundleScenes({
			bundle: {
				name: "Caption",
				...canvas,
				assets: [],
				main: [],
				audio: [],
				overlay: [{ name: "Captions", type: "text", elements: [phrase()] }],
			},
			media: new Map(),
			sceneId: scene.id,
		});
		const el = built.tracks.overlay[0].elements[0] as TextElement;
		const next = applyElementUpdate({
			element: el,
			patch: { params: { content: "A revised phrase" } },
			context: { tracks: built.tracks, trackId: built.tracks.overlay[0].id },
		}) as TextElement;
		expect(next.caption?.words.map(({ text }) => text)).toEqual([
			"A",
			"revised",
			"phrase",
		]);
		expect(next.caption?.words[2]).toEqual(el.caption?.words[2]);
	});

	test("a split half keeps its words: they are checked against the whole untrimmed caption", () => {
		const built = buildBundleScenes({
			bundle: { name: "t", width: 1280, height: 720, assets: [], audio: [], main: [], overlay: [{ type: "text", name: "Captions", elements: [phrase()] }] },
			media: new Map(),
			sceneId: "main",
		});
		const whole = built.tracks.overlay[0].elements[0] as TextElement;
		const second = (n: number) => Math.round(n * TICKS_PER_SECOND) as MediaTime;
		// The left half of a 3 s caption split at 1 s: 1 s visible, 2 s trimmed off the end.
		const left = { ...whole, duration: second(1), trimEnd: second(2) };
		const words = [
			{ text: "A", start: 0, end: 0.8 },
			{ text: "simple", start: 0.8, end: 1.9 },
			{ text: "phrase", start: 1.9, end: 3 },
		];
		const updated = updateAgentCaption(left, { text: "A simple phrase", words });
		expect(updated.caption?.words.map((w) => w.end)).toEqual([0.8, 1.9, 3]);
		expect(() => updateAgentCaption(left, { text: "A simple phrase", words: [...words.slice(0, 2), { text: "phrase", start: 1.9, end: 3.5 }] })).toThrow();
		const edited = updateAgentCaption(updated, { text: "A simple ending" });
		expect(edited.caption?.words.slice(0, 2)).toEqual(words.slice(0, 2));
		expect(edited.caption?.words[2]).toMatchObject({ text: "ending", start: 1.9, end: 3 });
	});

	test("trimStart of a new caption is kept, and words without timings spread over the visible part", () => {
		const built = buildBundleScenes({
			bundle: { name: "t", width: 1280, height: 720, assets: [], audio: [], main: [], overlay: [{ type: "text", name: "Captions", elements: [{ ...phrase(), trimStart: 1, duration: 2 }] }] },
			media: new Map(),
			sceneId: "main",
		});
		const element = built.tracks.overlay[0].elements[0] as TextElement;
		expect(element.trimStart / TICKS_PER_SECOND).toBeCloseTo(1, 6);
		expect(element.caption?.words[0].start).toBeCloseTo(1, 6);
		expect(element.caption?.words.at(-1)?.end).toBeCloseTo(3, 6);
	});

	test("captions are checked without building them (the importer does this before creating a project)", () => {
		expect(() => checkAgentCaption(phrase())).not.toThrow();
		expect(() => checkAgentCaption({ ...phrase(), caption: { text: "x", preset: "Missing" } })).toThrow();
		expect(() => checkAgentCaption({ ...phrase(), caption: { text: "two words", words: [{ text: "two", start: 0, end: 1 }] } })).toThrow();
		expect(() => checkAgentCaption({ ...phrase(), caption: { text: "x", style: { fontSize: "big" } } })).toThrow();
	});
});
