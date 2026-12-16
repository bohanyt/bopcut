import { describe, expect, mock, test } from "bun:test";
import type { DraftOp } from "./draft";
import type { AudioElement, SceneTracks, TimelineElement, TimelineTrack, TScene, VideoElement } from "@/timeline";
import { buildSeparatedAudioElement } from "@/timeline/audio-separation";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { fieldsMapOf } = await import("./stale");

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

/** 2 s of a 10 s recording, from 3 s in. */
const video = (id: string, start: number, more: Partial<VideoElement> = {}) => ({
	id: `${id}-id`, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(2),
	trimStart: T(3), trimEnd: T(5), sourceDuration: T(10), params: {}, ...more,
}) as VideoElement;
const WORDS = [{ text: "Halo,", start: 2.5, end: 2.9 }, { text: "jadi", start: 3.5, end: 3.8 }, { text: "begini", start: 4, end: 4.4 }, { text: "jadi", start: 5.5, end: 5.7 }];
const voice = { id: "voice-id", agentId: "voice", type: "audio", name: "voice", mediaId: "m-voice", sourceType: "upload", startTime: T(0), duration: T(6), trimStart: T(0), trimEnd: T(0), sourceDuration: T(6), params: {} } as unknown as AudioElement;

function scenes(more: Partial<Record<"A" | "B" | "C", Partial<VideoElement>>> = {}, audio: AudioElement[] = [voice]): TScene[] {
	const tracks: SceneTracks = {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0, more.A), video("B", 2, more.B), video("C", 4, more.C)] },
		overlay: [], audio: [{ id: "t-audio", name: "Voice", type: "audio", muted: false, elements: audio }],
	};
	return [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks }];
}
const run = (list: TScene[], ops: Record<string, unknown>[], more: Partial<Parameters<typeof computeAgentDraft>[0]> = {}) => computeAgentDraft({
	scenes: list, rootSceneId: "main", ops: ops as unknown as DraftOp[], mediaFor: () => undefined, canvas: { width: 1920, height: 1080 },
	fps: { numerator: 30, denominator: 1 }, ripple: true, wordsOf: () => WORDS, ...more,
});
const spans = (list: TScene[]) => Object.fromEntries([list[0].tracks.main, ...list[0].tracks.audio]
	.flatMap((track: TimelineTrack): TimelineElement[] => track.elements)
	.map((element) => [element.agentId ?? element.id, [s(element.startTime), s(element.duration), s(element.trimStart)]]));
const errorOf = (list: TScene[], op: Record<string, unknown>, more = {}) => {
	const out = run(list, [op], more);
	expect(spans(out.scenes)).toEqual(spans(list));
	return (out.results[0] as { error?: string }).error;
};
const B = { agentId: "B" };

describe("roll, slip and slide in a draft", () => {
	test("by seconds: what moved, by how much, and everything else as it was", () => {
		const rolled = run(scenes(), [{ op: "roll", match: B, by: 0.5 }]);
		expect(rolled.results[0]).toMatchObject({ ok: true, by: 0.5, frames: 15, elements: [{ agentId: "A" }, { agentId: "B" }] });
		expect(rolled.results[0]).not.toHaveProperty("limit");
		expect(spans(rolled.scenes)).toEqual({ A: [0, 2.5, 3], B: [2.5, 1.5, 3.5], C: [4, 2, 3], voice: [0, 6, 0] });
		expect(spans(run(scenes(), [{ op: "roll", match: B, edge: "end", by: -0.5 }]).scenes)).toEqual({ A: [0, 2, 3], B: [2, 1.5, 3], C: [3.5, 2.5, 2.5], voice: [0, 6, 0] });
		expect(spans(run(scenes(), [{ op: "slip", match: B, by: -1 }]).scenes).B).toEqual([2, 2, 2]);
		expect(spans(run(scenes(), [{ op: "slide", match: B, by: 1 }]).scenes)).toEqual({ A: [0, 3, 3], B: [3, 2, 3], C: [5, 1, 4], voice: [0, 6, 0] });
	});

	test("a slip counts seconds of the recording, at any speed", () => {
		const fast = scenes({ B: { retime: { rate: 2 }, trimEnd: T(3) } });
		expect(run(fast, [{ op: "slip", match: B, by: 1 }]).results[0]).toMatchObject({ ok: true, frames: 15 });
		expect(spans(run(fast, [{ op: "slip", match: B, by: 1 }]).scenes).B).toEqual([2, 2, 4]);
	});

	test("where the recording ends it stops, and says how far it can go", () => {
		const list = scenes({ A: { trimStart: T(7), trimEnd: T(1) } });
		expect(run(list, [{ op: "roll", match: B, by: 1.5 }]).results[0]).toMatchObject({ ok: true, by: 1, limit: "A has no more recording there", room: { earlier: 1.967, later: 1 } });
		const full = scenes({ A: { trimStart: T(8), trimEnd: T(0) } });
		expect(errorOf(full, { op: "roll", match: B, by: 0.5 })).toBe("roll: it cannot move later: A has no more recording there");
		expect(errorOf(scenes({ B: { trimStart: T(0), trimEnd: T(8) } }), { op: "slip", match: B, by: -1 })).toBe("slip: it cannot move earlier: B has no more recording there");
	});

	test("to a word: its start, its end, of the clip at the cut or of a voice-over, also a locked one", () => {
		expect(run(scenes(), [{ op: "roll", match: B, toWord: "jadi" }]).results[0]).toMatchObject({ ok: true, by: 0.5, word: { text: "jadi", start: 3.5 } });
		// The clip before the cut ends after its word.
		const after = run(scenes(), [{ op: "roll", match: B, afterWord: "begini" }]);
		expect(after.results[0]).toMatchObject({ ok: true, word: { text: "begini" } });
		expect(spans(after.scenes).A).toEqual([0, 1.4, 3]);
		expect(spans(run(scenes(), [{ op: "slip", match: B, toWord: { text: "jadi", occurrence: 2 } }]).scenes).B).toEqual([2, 2, 5.5]);
		const locked = scenes({}, [{ ...voice, locked: true }]);
		for (const kind of ["roll", "slide"]) {
			const out = run(locked, [{ op: kind, match: B, toWord: "halo", of: { agentId: "voice" } }]);
			expect([kind, out.results[0].ok, spans(out.scenes).B[0]]).toEqual([kind, true, 2.5]);
		}
		// It says only the words it plays.
		const short = scenes({}, [{ ...voice, duration: T(2.2), trimEnd: T(3.8) }]);
		expect(errorOf(short, { op: "slide", match: B, toWord: "halo", of: { agentId: "voice" } })).toBe('slide: no "halo" in the clip\'s words (voice)');
	});

	test("the separated sound goes along unless sound is false", () => {
		const A = video("A", 0, { isSourceAudioEnabled: false });
		const sound = { ...buildSeparatedAudioElement({ sourceElement: A }), id: "sound-id", agentId: "sound" } as AudioElement;
		const list = scenes({ A }, [sound]);
		expect(spans(run(list, [{ op: "roll", match: B, by: -0.5 }]).scenes).sound).toEqual([0, 1.5, 3]);
		expect(spans(run(list, [{ op: "roll", match: B, by: -0.5, sound: false }]).scenes).sound).toEqual([0, 2, 3]);
	});

	test("a transition on the cut goes with it, also when the same draft made it", () => {
		const out = run(scenes(), [{ op: "transition", match: B, type: "crossfade", duration: 0.5 }, { op: "roll", match: B, by: 0.5 }]);
		expect(out.results.map(({ ok }) => ok)).toEqual([true, true]);
		const part = out.scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements)[0];
		expect([s(part.startTime), s(part.duration), s(part.trimStart)]).toEqual([2.5, 0.5, 5.5]);
		expect(errorOf(out.scenes, { op: "slip", match: { agentId: part.agentId }, by: 0.2 })).toBe("slip: that is a transition part; match the clip it belongs to");
	});

	test("refuses a locked clip, a clip with nothing beside it and a picture, and says what to do instead", () => {
		expect(errorOf(scenes({ A: { locked: true } }), { op: "roll", match: B, by: 0.5 })).toStartWith("locked:");
		expect(errorOf(scenes({ B: { locked: true } }), { op: "slip", match: B, by: 0.5 })).toStartWith("locked:");
		expect(errorOf(scenes(), { op: "roll", match: { agentId: "A" }, by: 0.5 })).toContain("no clip ends where A starts");
		expect(errorOf(scenes(), { op: "roll", match: { agentId: "C" }, edge: "end", by: 0.5 })).toContain("no clip starts where C ends");
		expect(errorOf(scenes(), { op: "slide", match: { agentId: "C" }, by: 0.5 })).toContain("needs a clip that ends where it starts");
		expect(errorOf(scenes({ B: { type: "image", sourceDuration: undefined } as never }), { op: "slip", match: B, by: 0.5 })).toContain("no recording");
	});

	test("says what is wrong with the op itself", () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ op: "roll" }, "roll needs one of by (seconds), toWord or afterWord"],
			[{ op: "roll", by: 1, toWord: "jadi" }, "roll needs one of by (seconds), toWord or afterWord"],
			[{ op: "slip", by: 0 }, "slip: by must be a number of seconds other than 0"],
			[{ op: "slip", by: "1" }, "slip: by must be a number of seconds other than 0"],
			[{ op: "slip", by: 0.001 }, "slip: by is less than a frame (0.033 s)"],
			[{ op: "slip", by: 1, edge: "end" }, "slip has no edge"],
			[{ op: "roll", by: 1, edge: "left" }, "roll: edge must be start or end"],
			[{ op: "roll", by: 1, sound: "no" }, "roll: sound must be true or false"],
			[{ op: "roll", by: 1, frames: 3 }, "roll: unknown field frames"],
			[{ op: "slip", toWord: "jadi", of: { agentId: "voice" } }, "slip: the word is in the clip's own recording (no of)"],
			[{ op: "slide", by: 1, of: { agentId: "voice" } }, "slide: of goes with toWord or afterWord"],
			[{ op: "slide", toWord: "jadi" }, "slide: of names the clip whose word it goes to, such as the voice-over"],
			[{ op: "slide", toWord: "jadi", of: B }, "slide: the clip's own words move with it; name a clip that stays, such as the voice-over"],
			[{ op: "slide", toWord: "jadi", of: { agentId: "nobody" } }, "slide: of:"],
			[{ op: "roll", toWord: "dadah" }, 'roll: no "dadah" in the clip\'s words (B)'],
		];
		for (const [op, error] of cases) expect(errorOf(scenes(), { match: B, ...op })).toContain(error);
		expect(errorOf(scenes(), { op: "roll", match: B, toWord: "jadi" }, { wordsOf: () => undefined })).toContain("needs its media's words");
		expect(errorOf(scenes({ B: { trimStart: T(3.5), trimEnd: T(4.5) } }), { op: "roll", match: B, toWord: "jadi" })).toBe('roll: it is at "jadi" already');
	});

	test("what the person changed since the snapshot, or set by hand, is not edited over", () => {
		const base = fieldsMapOf(scenes());
		const moved = scenes({ A: { trimStart: T(2), trimEnd: T(6) } });
		expect(errorOf(moved, { op: "roll", match: B, by: 0.5 }, { base })).toContain("trimStart");
		// A clip the edit leaves alone does not count.
		expect(run(moved, [{ op: "roll", match: B, edge: "end", by: 0.5 }], { base }).results[0]).toMatchObject({ ok: true });
		// Nor do keyframes on a clip whose footage stays where it is: the one before the cut.
		const keys = { opacity: { keys: [{ id: "k", time: T(1), value: 0.5, segmentToNext: "linear", tangentMode: "auto" }] } } as never;
		expect(run(scenes({ A: { animations: keys } }), [{ op: "roll", match: B, by: 0.5 }], { base }).results[0]).toMatchObject({ ok: true });
		expect(errorOf(scenes({ B: { animations: keys } }), { op: "roll", match: B, by: 0.5 }, { base })).toContain("keyframes");
	});

	test("under keep, the timing the person set stays theirs until the op takes it", () => {
		const keep = { onConflict: "keep" } as const;
		const byHand = scenes({ A: { humanFields: ["duration", "params.opacity"] } as Partial<VideoElement> });
		expect(run(byHand, [{ op: "roll", match: B, by: 0.5 }], keep).results[0]).toMatchObject({ ok: false, kept: ["duration"] });
		const taken = run(byHand, [{ op: "roll", match: B, by: 0.5, take: ["duration"] }, { op: "roll", match: B, by: 0.1 }], keep);
		expect(taken.results.map(({ ok }) => ok)).toEqual([true, true]);
		expect(taken.scenes[0].tracks.main.elements[0].humanFields).toEqual(["params.opacity"]);
		// Changed since the snapshot counts as set by hand, and a field the edit leaves alone does not.
		const base = fieldsMapOf(scenes());
		const shorter = scenes({ A: { duration: T(1.9), trimEnd: T(5.1) }, B: { startTime: T(1.9), duration: T(2.1), trimStart: T(2.9) } });
		expect(run(shorter, [{ op: "roll", match: B, by: 0.5 }], { ...keep, base }).results[0]).toMatchObject({ ok: false, kept: ["duration", "start", "trimStart"] });
		const both = run(shorter, [{ op: "roll", match: B, by: 0.5, take: ["start", "duration", "trimStart"] }, { op: "roll", match: B, by: -0.1 }], { ...keep, base });
		expect(both.results.map(({ ok }) => ok)).toEqual([true, true]);
		const slipped = scenes({ A: { trimStart: T(2), trimEnd: T(6) } });
		expect(run(slipped, [{ op: "roll", match: B, by: 0.5 }], { ...keep, base }).results[0]).toMatchObject({ ok: true });
	});
});
