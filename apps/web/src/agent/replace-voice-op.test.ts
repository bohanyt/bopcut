import { expect, mock, test } from "bun:test";
import type { SourceWord } from "@/media/words";
import type { TScene } from "@/timeline";
import { audio, fixture, rect, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const say = (line: string, step: number): SourceWord[] => line.split(" ").map((text, i) => ({ text, start: i * step, end: (i + 0.8) * step }));
const LINE = "every morning the baker opens his little shop";
const words: Record<string, SourceWord[]> = { old: say(LINE, 0.5), new: say(LINE, 0.75), other: say("two ships pass far out at sea tonight", 0.5) };
const project = (locked = false): TScene[] => [scene("main", { ...fixture()[0].tracks,
	overlay: [{ id: "t-mark", name: "Marks", type: "graphic", hidden: false, elements: [
		{ ...rect("mark", 2, 1), agentId: "mark", ...(locked && { locked: true }) },
		// A crossfade into the second picture: it goes where that one goes.
		{ ...rect("fade", 2, 0.5), agentId: "shop~dip", transitionOf: "shop" },
	] }],
	main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: [{ ...video("baker", 0, 2), trimEnd: t(9), agentId: "baker" }, { ...video("shop", 2, 2), trimEnd: t(9), agentId: "shop" }] },
	audio: [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [{ ...audio("voice", 0, 4), mediaId: "old", agentId: "voice" }] }],
} as never)];
const run = (op: Record<string, unknown>, scenes = project()) => {
	const { results, scenes: after } = computeAgentDraft({
		scenes, rootSceneId: "main", ops: [{ op: "replace-voice", ...op }] as unknown as DraftOp[], canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: true,
		mediaFor: ({ mediaId }) => (mediaId && (words[mediaId] || mediaId === "take" || mediaId === "silent") ? { id: mediaId, type: "audio", duration: 7, name: mediaId } : undefined), wordsOf: (id) => words[id], scriptWordsOf: (id) => (id === "take" ? say(LINE, 0.75) : undefined),
	});
	return { result: results[0] as Record<string, unknown> & { ok: boolean; error?: string }, main: after[0] };
};

test("one op puts the new recording in and moves what goes with it, in a short answer", () => {
	const { result, main } = run({ match: "voice", media: ["new"] });
	expect(result).toEqual({ op: "replace-voice", match: "voice", ok: true, voice: ["voice"], seconds: [3.9, 5.85], moved: 3 });
	const [baker, shop] = main.tracks.main.elements;
	expect([baker.duration, shop.startTime]).toEqual([t(3), t(3)]);
	expect(main.tracks.overlay[0].elements.map(({ startTime }) => startTime)).toEqual([t(3), t(3)]);
	expect(main.tracks.audio[0].elements).toMatchObject([{ mediaId: "new", agentId: "voice" }]);
});

test("a take without words that the script has is used, and the answer says its times are guesses", () => {
	const { result, main } = run({ match: "voice", media: ["take"] });
	expect(result).toEqual({ op: "replace-voice", match: "voice", ok: true, voice: ["voice"], seconds: [3.9, 5.85], moved: 3, guessedWords: 1 });
	expect(main.tracks.main.elements[1].startTime).toBe(t(3));
	const before = project();
	(before[0].tracks.audio[0].elements as unknown[]).push({ ...audio("mine", 4, 7), mediaId: "take", agentId: "mine" });
	expect(run({ match: "voice", to: "mine" }, before).result).toMatchObject({ ok: true, guessedWords: 1 });
	// As the person's menu does it: the take goes where the old voice was, without the silence after its words.
	const trimmed = run({ match: "voice", to: "mine", trim: true }, before);
	expect(trimmed.result).toMatchObject({ ok: true, voice: ["mine"], guessedWords: 1 });
	expect(trimmed.main.tracks.audio[0].elements).toMatchObject([{ agentId: "mine", startTime: 0 }]);
	expect(trimmed.main.tracks.audio[0].elements[0].duration).toBeLessThan(t(6.5));
	expect(run({ match: "voice", media: ["new"], trim: true }).result.error).toContain("trim goes with to");
	// Named twice, it is said once; one that is to stay is not laid out again.
	expect(run({ match: "voice", to: ["mine", "mine"], trim: true }, before).main.tracks.audio[0].elements).toHaveLength(1);
	expect(run({ match: "voice", to: "mine", keep: ["mine"], trim: true }, before).result.error).toContain("keep and to name the same clip");
	const cut = project();
	(cut[0].tracks.audio[0].elements as unknown[]).push({ ...audio("mine", 4, 5), mediaId: "take", agentId: "mine", trimStart: t(1) });
	expect(run({ match: "voice", to: "mine", trim: true }, cut).result.error).toContain("leave trim out");
	expect(run({ match: "voice", media: ["silent"] }).result.error).toContain("has no words with their times");
});

test("guesses are told of the new voice only, not of the old one it replaces", () => {
	const before = project();
	Object.assign(before[0].tracks.audio[0].elements[0], { mediaId: "take" });
	const { result } = run({ match: "voice", media: ["new"] }, before);
	expect(result.ok).toBe(true);
	expect(result).not.toHaveProperty("guessedWords");
});

test("it says what is wrong and changes nothing then", () => {
	const error = (op: Record<string, unknown>, scenes?: TScene[]) => {
		const before = scenes ?? project();
		const { result, main } = run(op, before);
		expect(result.ok).toBe(false);
		expect(main).toEqual(before[0]);
		return result.error;
	};
	expect(error({ match: "voice" })).toContain("needs media (the new recordings) or to");
	expect(error({ match: "voice", media: ["new"], audio: "x" })).toContain("unknown field audio; it takes match, media or to, trim and keep");
	expect(error({ match: "baker", media: ["new"] })).toContain("baker is a video");
	expect(error({ match: "voice", media: ["gone"] })).toContain("gone is not a recording of this project");
	expect(error({ match: "voice", media: ["other"] })).toContain("it reads another script");
	expect(error({ match: "voice", media: ["new"] }, project(true))).toContain("locked: mark");
	// A locked clip that is to stay is no reason to stop.
	expect(run({ match: "voice", media: ["new"], keep: ["mark"] }, project(true)).result.ok).toBe(true);
});
