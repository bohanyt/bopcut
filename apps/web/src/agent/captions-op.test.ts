import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import type { SourceWord } from "@/media/words";
import type { TextElement, TScene } from "@/timeline";
import { audio, scene, t } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";
import type { CaptionsPrep } from "./draft-ops/captions";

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
const say = (line: string): SourceWord[] => line.split(" ").map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.4 }));
const words: Record<string, SourceWord[]> = { one: say("the baker opens his shop"), two: say("and then it rains") };
/** Two voices one after the other, a take only the script knows after them, and a song under all of it. */
const project = (): TScene[] => [scene("main", {
	overlay: [],
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	audio: [
		{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [
			{ ...audio("v1", 0, 2.5), mediaId: "one", agentId: "vo-1" }, { ...audio("v2", 3, 2), mediaId: "two", agentId: "vo-2" },
			{ ...audio("v3", 6, 2), mediaId: "take", agentId: "vo-3" },
		] },
		{ id: "t-music", name: "Music", type: "audio", muted: false, elements: [{ ...audio("song", 0, 8), mediaId: "song", agentId: "bed" }] },
	],
} as never)];
const noGlossary = { fixes: [], keywords: [] };
const run = (op: Record<string, unknown>, { scenes = project(), prep = { preset: null, glossary: noGlossary } as CaptionsPrep | string, before = [] as Record<string, unknown>[], read = undefined as SourceWord[] | undefined } = {}) => {
	const { results, scenes: after } = computeAgentDraft({
		scenes, rootSceneId: "main", ops: [...before, { op: "captions", ...op }] as unknown as DraftOp[], canvas, fps: { numerator: 30, denominator: 1 }, ripple: true, mediaFor: () => undefined,
		wordsOf: (id) => (id === "take" ? read : words[id]), scriptWordsOf: (id) => (id === "take" ? say("see you soon") : undefined), captionsOf: () => prep,
	});
	const made = after[0].tracks.overlay.flatMap((track) => track.elements as TextElement[]).sort((a, b) => a.startTime - b.startTime);
	return { result: results.at(-1) as Record<string, unknown> & { ok: boolean; error?: string }, made, after };
};

test("one op captions everything said, each caption on the voice that says it, in a short answer", () => {
	const { result, made, after } = run({ count: 3 });
	expect(result).toEqual({ op: "captions", ok: true, captions: 5, track: "Captions", preset: "Bold", seconds: [0, 7.4], guessedTimes: 1, withoutWords: ["bed"] });
	expect(made.map(({ agentId, params, startTime, captionOf }) => [agentId, params.content, startTime, captionOf])).toEqual([
		["cap-1", "the baker opens", 0, "v1"], ["cap-2", "his shop", t(1.5), "v1"], ["cap-3", "and then it", t(3), "v2"], ["cap-4", "rains", t(4.5), "v2"], ["cap-5", "see you soon", t(6), "v3"],
	]);
	// The words keep their times; only the script's are guesses.
	expect(made[1].caption?.words).toEqual([{ text: "his", start: 0, end: 0.4 }, { text: "shop", start: 0.5, end: 0.9 }]);
	expect(made.map(({ caption }) => caption?.approximate)).toEqual([false, false, false, false, true]);
	expect(after[0].tracks.overlay.map(({ name, type }) => [name, type])).toEqual([["Captions", "text"]]);
	// Where the Captions panel puts them: low in the frame, above a phone app's buttons, at the app's caption size.
	expect(made.every(({ params }) => params.fontSize === 5 && Number(params["transform.positionY"]) > canvas.height / 8)).toBe(true);
});

test("named voices only, a locked one too, on a track of its own and in the style asked for", () => {
	const scenes = project();
	(scenes[0].tracks.audio[0].elements[1] as { locked?: boolean }).locked = true;
	const { result, made, after } = run({ count: 2, match: ["vo-2"], track: "Subs", style: { color: "#ffee00" }, highlight: { color: "#ff0000" }, params: { "transform.positionY": 0 } }, { scenes });
	expect(result).toEqual({ op: "captions", match: ["vo-2"], ok: true, captions: 2, track: "Subs", seconds: [3, 4.9] });
	expect(after[0].tracks.overlay[0].name).toBe("Subs");
	expect(made.every(({ params }) => params.color === "#ffee00" && params["caption.activeColor"] === "#ff0000" && params["caption.activeEnabled"] === true && params["transform.positionY"] === 0)).toBe(true);
});

test("captions nobody chose a look for are not plain letters: a starter look is taken and named, a style of any kind is kept", () => {
	const look = (op: Record<string, unknown>) => { const { result, made } = run(op); return [result.preset, made[0].params["stroke.inner.width"], made[0].params["caption.activeColor"]]; };
	expect(look({})).toEqual(["Bold", 0.12, "#ffd60a"]);
	expect(look({ highlight: { color: "#ff0000" } })).toEqual(["Bold", 0.12, "#ff0000"]);
	expect(look({ style: {} })).toEqual([undefined, 0, "#ffff00"]);
	// The person's own default goes first.
	expect(run({}, { prep: { preset: { name: "Mine", style: { color: "#00ff00" } }, glossary: noGlossary } }).result.preset).toBe("Mine");
});

test("the project's glossary and the preset read for it are used, and a style goes on top of the preset", () => {
	const prep: CaptionsPrep = { preset: { name: "Loud", style: { color: "#00ff00", fontSize: 7 } }, glossary: { fixes: [{ heard: ["baker"], written: "Budi" }] as never, keywords: [["shop"]] } };
	const { made } = run({ match: "vo-1", style: { fontSize: 6 } }, { prep });
	expect(made.map(({ params }) => params.content)).toEqual(["the Budi opens", "his shop"]);
	expect(made[1].caption?.words.map(({ text, highlight }) => [text, !!highlight])).toEqual([["his", false], ["shop", true]]);
	expect(made[0].params).toMatchObject({ color: "#00ff00", fontSize: 6 });
	expect(run({ preset: "Loud" }, { prep: "Text preset not found: Loud" }).result.error).toContain("not found: Loud");
});

test("captions that start together get a track each, and names already used are passed over", () => {
	const scenes = project();
	const [, two] = scenes[0].tracks.audio[0].elements;
	scenes[0].tracks.audio.push({ id: "t-other", name: "Other", type: "audio", muted: false, elements: [{ ...two, id: "v4", agentId: "cap-1", startTime: t(0) }] } as never);
	const { result, made, after } = run({ count: 1, match: ["vo-1", "cap-1"] }, { scenes });
	expect(result.ok).toBe(true);
	expect(after[0].tracks.overlay.map(({ name }) => name).sort()).toEqual(["Captions", "Captions 2"]);
	expect(new Set(made.map(({ agentId }) => agentId)).size).toBe(made.length);
	expect(made.some(({ agentId }) => agentId === "cap-1")).toBe(false);
});

test("it says what is wrong, and does not caption the same words twice", () => {
	const error = (op: Record<string, unknown>, more?: Parameters<typeof run>[1]) => run(op, more).result.error;
	expect(error({ count: 0 })).toContain("from 1 to 20");
	expect(error({ words: 3 })).toContain("unknown field words");
	expect(error({ match: "bed" })).toContain("bed has no words with their times");
	// Listened to, and nobody speaks in it: the script does not make up words for it.
	expect(run({}, { read: [] }).result).toMatchObject({ ok: true, captions: 4 });
	expect(error({ match: "vo-3" }, { read: [] })).toContain("captions: ");
	expect(error({ match: "nobody" })).toContain("captions: ");
	const muted = project();
	(muted[0].tracks.audio[0] as { muted: boolean }).muted = true;
	expect(error({ match: "vo-1" }, { scenes: muted })).toContain("not heard here");
	expect(error({}, { scenes: muted })).toContain("no clip heard here has words");
	expect(error({ count: 1 }, { before: [{ op: "captions", count: 4 }] })).toContain("words-per-caption makes them shorter");
	// Captions of other words at the same time (a translation) are no reason to stop.
	const translated = { op: "add", track: { name: "English", type: "text" }, element: { agent_id: "en", name: "en", start: 0, duration: 8, caption: { text: "something else entirely" } } };
	expect(run({}, { before: [translated] }).result.ok).toBe(true);
});
