import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { cutRange, cutRangeBookmarks } = await import("@/timeline/range-cut");
const { computeAgentDraft } = await import("@/agent/draft");
const { fieldsMapOf } = await import("@/agent/stale");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const el = (id: string, type: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, agentId: id, type, name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10), sourceDuration: T(duration + 10), params: {}, ...extra }) as unknown as TimelineElement;
const tracks = (): SceneTracks => ({
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [el("A", "video", 0, 2), el("B", "video", 2, 4), el("C", "video", 6, 2)] },
	overlay: [{ id: "t-text", name: "Captions", type: "text", hidden: false, elements: [el("T", "text", 3, 1), el("D", "text", 4, 3)] }],
	audio: [{ id: "t-audio", name: "Music", type: "audio", muted: false, elements: [el("S", "audio", 0, 8)] }],
}) as unknown as SceneTracks;
let n = 0;
const newId = () => `new-${++n}`;
const spans = (elements: TimelineElement[]) => elements.map((e) => [e.id, s(e.startTime), s(e.duration), s(e.trimStart)]);

describe("cutting a range out of every track", () => {
	test("clips across the range are split, what plays inside is dropped, the rest moves up", () => {
		n = 0;
		const out = cutRange({ tracks: tracks(), start: T(3), end: T(5), newId });
		expect(spans(out.tracks.main.elements)).toEqual([["A", 0, 2, 0], ["B", 2, 1, 0], ["new-1", 3, 1, 3], ["C", 4, 2, 0]]);
		// T (3–4) is inside the range; D (4–7) starts inside and keeps its id.
		expect(spans(out.tracks.overlay[0].elements)).toEqual([["D", 3, 2, 1]]);
		expect(spans(out.tracks.audio[0].elements)).toEqual([["S", 0, 3, 0], ["new-2", 3, 3, 5]]);
		expect(out.removed.map((e) => e.id)).toEqual(["T"]);
		expect(out.trimmed.map((e) => e.id).sort()).toEqual(["B", "D", "S"]);
		expect(out.shifted.map((e) => e.id)).toEqual(["C"]);
	});

	test("notes after the range move up; notes inside it move to the cut", () => {
		const frame = T(1 / 30);
		const notes = [{ time: T(1) }, { time: T(4) }, { time: T(4.5) }, { time: T(6) }, { time: T(1), duration: T(5) }] as never;
		const moved = cutRangeBookmarks(notes, T(3), T(5), frame) as { time: number; duration?: number }[];
		// Two notes inside the cut do not share a time; a note's span follows the timeline.
		expect(moved.map((b) => s(b.time))).toEqual([1, 3, s(T(3) + frame), 4, 1]);
		expect(s(moved[4].duration!)).toBe(3);
	});
});

describe("the cut draft op", () => {
	const scenes = (): TScene[] => [{ id: "main", name: "main", isMain: true, bookmarks: [{ time: T(6), note: "x" }], createdAt: new Date(0), updatedAt: new Date(0), tracks: tracks() } as unknown as TScene];
	const run = (ops: unknown[], extra: Record<string, unknown> = {}) =>
		computeAgentDraft({ scenes: scenes(), rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...extra });

	test("reports what it removed, trimmed and moved, and keeps notes in step", () => {
		const out = run([{ op: "cut", start: 3, end: 5 }]);
		expect(out.results[0]).toMatchObject({ ok: true, removed: 1, trimmed: 3, shifted: 1 });
		expect(s(out.scenes[0].bookmarks[0].time)).toBe(4);
		expect(out.results[0].kept.length).toBe(5);
	});

	test("an invalid range fails; with basedOn, a clip the user edited is not cut away", () => {
		expect(run([{ op: "cut", start: 5, end: 3 }]).results[0]).toMatchObject({ ok: false });
		expect(run([{ op: "cut", start: -1, end: 3 }]).results[0]).toMatchObject({ ok: false });
		const edited = scenes();
		edited[0] = { ...edited[0], tracks: { ...edited[0].tracks, overlay: [{ ...edited[0].tracks.overlay[0], elements: [el("T", "text", 3, 1, { params: { content: "fixed" } }), el("D", "text", 4, 3)] }] } as never };
		const out = computeAgentDraft({ scenes: edited, rootSceneId: "main", ops: [{ op: "cut", start: 3, end: 5 }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, base: fieldsMapOf(scenes()) });
		expect(out.results[0]).toMatchObject({ ok: false, stale: true });
	});

	test("kept parts whose cut falls inside a word are warned about", () => {
		const out = run([{ op: "cut", start: 3, end: 5 }], { wordsOf: (id: string) => (id === "m-S" ? [{ text: "mid", start: 2.9, end: 3.4 }] : undefined) });
		expect(out.results[0].cutWarnings).toMatchObject([{ edge: "end", word: { text: "mid" } }]);
	});

	test("each cut warns only about the cuts it made, not one the clip already had (#1161)", () => {
		// B plays its source from 1 s, inside "long": a cut the timeline had before any op.
		const withTrim = scenes();
		withTrim[0] = { ...withTrim[0], tracks: { ...withTrim[0].tracks, main: { ...withTrim[0].tracks.main, elements: [el("A", "video", 0, 2), el("B", "video", 2, 4, { trimStart: T(1) }), el("C", "video", 6, 2)] } } } as never;
		const words = (id: string) => (id === "m-B" ? [{ text: "long", start: 0.8, end: 1.3 }, { text: "mid", start: 1.9, end: 2.2 }] : undefined);
		const out = computeAgentDraft({ scenes: withTrim, rootSceneId: "main", ops: [{ op: "cut", start: 4.5, end: 5 }, { op: "cut", start: 3, end: 3.5 }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		// The first cut (source 3.5–4) is between words; the second ends B at source 2.0, inside "mid".
		expect(out.results[0].cutWarnings).toBeUndefined();
		expect(out.results[1].cutWarnings).toEqual([{ elementId: "B", edge: "end", at: 2, word: { text: "mid", start: 1.9, end: 2.2 } }]);
		// A set that only moves the clip does not repeat its start either.
		const moved = computeAgentDraft({ scenes: withTrim, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "B" }, params: { opacity: 0.5 } }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		expect(moved.results[0]).toMatchObject({ ok: true });
		expect(moved.results[0].cutWarnings).toBeUndefined();
		// A set that moves the start into another word does warn.
		const trimmed = computeAgentDraft({ scenes: withTrim, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "B" }, trimStart: 2 }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		expect(trimmed.results[0].cutWarnings).toMatchObject([{ edge: "start", at: 2, word: { text: "mid" } }]);
		// Moving the start one tick, still inside the same word, is a new cut too (by less than shows when rounded).
		const nudged = computeAgentDraft({ scenes: withTrim, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "B" }, trimStart: 1 + 1 / TICKS_PER_SECOND }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		expect(nudged.results[0].cutWarnings).toMatchObject([{ elementId: "B", edge: "start", at: 1, word: { text: "long" } }]);
	});

	test("a cut that ends a clip where another clip of the same media already ends inside a word is still reported (#1161)", () => {
		// B2 plays the same media as B up to 2.0 s, inside "mid"; B ends inside "tail" before any op.
		const twins = scenes();
		twins[0] = { ...twins[0], tracks: { ...twins[0].tracks, main: { ...twins[0].tracks.main, elements: [el("A", "video", 0, 2), el("B", "video", 2, 4), el("B2", "video", 6, 2, { mediaId: "m-B" })] } } } as never;
		const words = (id: string) => (id === "m-B" ? [{ text: "mid", start: 1.9, end: 2.2 }, { text: "tail", start: 3.8, end: 4.2 }] : undefined);
		const out = computeAgentDraft({ scenes: twins, rootSceneId: "main", ops: [{ op: "cut", start: 4, end: 5 }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		// B now ends at 2.0 s too: this cut's. The rest of B still ends inside "tail" and B2 inside "mid", as before.
		expect(out.results[0].cutWarnings).toEqual([{ elementId: "B", edge: "end", at: 2, word: { text: "mid", start: 1.9, end: 2.2 } }]);
	});

	test("a retimed clip whose start a cut moved keeps its end, rounding aside (#1161)", () => {
		// B plays at 1.5001× from 2 s and ends inside "tail"; the cut takes one frame of its start, so its source
		// span is rounded to whole ticks.
		const retimed = scenes();
		retimed[0] = { ...retimed[0], tracks: { ...retimed[0].tracks, main: { ...retimed[0].tracks.main, elements: [el("A", "video", 0, 2), el("B", "video", 2, 4, { retime: { rate: 1.5001 } })] } } } as never;
		const words = (id: string) => (id === "m-B" ? [{ text: "tail", start: 5.9, end: 6.1 }] : undefined);
		const out = computeAgentDraft({ scenes: retimed, rootSceneId: "main", ops: [{ op: "cut", start: 1, end: 2 + 1 / 30 }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		expect(out.results[0]).toMatchObject({ ok: true });
		expect(out.results[0].cutWarnings).toBeUndefined();
	});

	test("the part after a cut through a retimed clip keeps its end, rounding of both splits aside (#1161)", () => {
		const retimed = scenes();
		retimed[0] = { ...retimed[0], tracks: { ...retimed[0].tracks, main: { ...retimed[0].tracks.main, elements: [el("B", "video", 0, 4, { retime: { rate: 1.5001 } })] } } } as never;
		const words = (id: string) => (id === "m-B" ? [{ text: "tail", start: 5.9, end: 6.1 }] : undefined);
		const out = computeAgentDraft({ scenes: retimed, rootSceneId: "main", ops: [{ op: "cut", start: 1 / 30, end: 2 / 30 }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		expect(out.results[0]).toMatchObject({ ok: true });
		expect(out.results[0].cutWarnings).toBeUndefined();
	});

	test("a new piece is compared with the clip it was split off, not another clip of its media (#1161)", () => {
		// A plays the file from 0 s on the main track; B plays it from 4 s on a video track above, from 3 s on.
		const twoTracks = scenes();
		const main = { ...twoTracks[0].tracks.main, elements: [el("A", "video", 0, 6, { mediaId: "m-X" })] };
		const overlay = [{ id: "t-video", name: "Video", type: "video", muted: false, hidden: false, elements: [el("B", "video", 3, 4, { mediaId: "m-X", trimStart: T(4) })] }];
		twoTracks[0] = { ...twoTracks[0], tracks: { ...twoTracks[0].tracks, main, overlay, audio: [] } } as never;
		const words = (id: string) => (id === "m-X" ? [{ text: "w", start: 3.9, end: 4.3 }, { text: "v", start: 4.9, end: 5.2 }] : undefined);
		const out = computeAgentDraft({ scenes: twoTracks, rootSceneId: "main", ops: [{ op: "cut", start: 2, end: 4 }] as never,
			mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, wordsOf: words });
		// A's part after the cut starts at 4 s of the file, where B started before: still this cut's. B now starts at 5 s.
		const warnings = out.results[0].cutWarnings as { elementId: string; edge: string; at: number; word: { text: string } }[];
		expect(warnings.map(({ elementId, edge, at, word }) => [elementId === "B" ? "B" : elementId === "A" ? "A" : "A's part after", edge, at, word.text]).sort())
			.toEqual([["A's part after", "start", 4, "w"], ["B", "start", 5, "v"]]);
	});
});

describe("one clip cut several times (#1160)", () => {
	const scenes = (): TScene[] => [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: tracks() } as unknown as TScene];
	const run = (ops: unknown[]) =>
		computeAgentDraft({ scenes: scenes(), rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	const pieces = (elements: TimelineElement[]) => elements.map((e) => [e.agentId, e.name, s(e.startTime), s(e.duration)]);

	test("each piece gets its own agentId and keeps the clip's name, cut from last to first", () => {
		// B plays 2–6: cut 4.5–5, then 3–3.5 (as silence-plan orders its cuts).
		const out = run([{ op: "cut", start: 4.5, end: 5 }, { op: "cut", start: 3, end: 3.5 }]);
		expect(out.results.every((r) => r.ok)).toBe(true);
		expect(pieces(out.scenes[0].tracks.main.elements)).toEqual([
			["A", "A", 0, 2], ["B", "B", 2, 1], ["B~after2", "B", 3, 1], ["B~after", "B", 4, 1], ["C", "C", 5, 2],
		]);
		// Every piece can be addressed: a later op reaches the one it names.
		const next = computeAgentDraft({ scenes: out.scenes, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "B~after2" }, params: { opacity: 0.5 } }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
		expect(next.results[0].ok).toBe(true);
	});

	test("a piece cut again numbers its own part after; agentIds used elsewhere are skipped", () => {
		const out = run([{ op: "cut", start: 3, end: 3.5 }, { op: "cut", start: 4, end: 4.5 }]);
		expect(pieces(out.scenes[0].tracks.main.elements).map(([id]) => id)).toEqual(["A", "B", "B~after", "B~after~after", "C"]);
		n = 0;
		const cut = cutRange({ tracks: tracks(), start: T(3), end: T(5), newId, takenAgentIds: ["B~after"] });
		expect(cut.tracks.main.elements.map((e) => e.agentId)).toEqual(["A", "B", "B~after2", "C"]);
		expect(cut.tracks.main.elements.map((e) => e.name)).toEqual(["A", "B", "B", "C"]);
	});

	test("set renames a clip; an empty name fails", () => {
		const out = run([{ op: "set", match: { agentId: "B" }, name: "  Intro " }, { op: "set", match: { agentId: "A" }, name: " " }]);
		expect(out.results[0].ok).toBe(true);
		expect(out.scenes[0].tracks.main.elements.find((e) => e.agentId === "B")?.name).toBe("Intro");
		expect(out.results[1]).toMatchObject({ ok: false, error: expect.stringContaining("name") });
		expect(out.scenes[0].tracks.main.elements.find((e) => e.agentId === "A")?.name).toBe("A");
	});

	test("with basedOn, a clip the person renamed since is not renamed again, also under keep", () => {
		const base = fieldsMapOf(scenes());
		const renamed = scenes();
		renamed[0] = { ...renamed[0], tracks: { ...renamed[0].tracks, main: { ...renamed[0].tracks.main, elements: renamed[0].tracks.main.elements.map((e) => e.id === "B" ? { ...e, name: "Approved" } : e) } } } as never;
		const draft = (onConflict?: string) => computeAgentDraft({ scenes: renamed, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "B" }, name: "Intro", ...(onConflict && { onConflict }) }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, base });
		for (const out of [draft(), draft("keep")]) {
			expect(out.results[0]).toMatchObject({ ok: false, stale: true });
			expect(out.scenes[0].tracks.main.elements.find((e) => e.agentId === "B")?.name).toBe("Approved");
		}
		// A name nobody changed since the snapshot is renamed.
		const fresh = computeAgentDraft({ scenes: scenes(), rootSceneId: "main", ops: [{ op: "set", match: { agentId: "B" }, name: "Intro", onConflict: "keep" }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, base });
		expect(fresh.scenes[0].tracks.main.elements.find((e) => e.agentId === "B")?.name).toBe("Intro");
	});
});

describe("range cut review fixes", () => {
	const scenes = (): TScene[] => [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: tracks() } as unknown as TScene];
	const run = (ops: unknown[], extra: Record<string, unknown> = {}) =>
		computeAgentDraft({ scenes: scenes(), rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...extra });

	test("a range shorter than a frame fails; a range is put on whole frames (start up, end down)", () => {
		expect(run([{ op: "cut", start: 0.3, end: 0.1 + 0.2 }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("shorter than a frame") });
		const out = run([{ op: "cut", start: 2.01, end: 4.99 }]);
		const { start, end } = out.results[0];
		expect(out.results[0].ok).toBe(true);
		expect(start).toBeGreaterThanOrEqual(2.01);
		expect(end).toBeLessThanOrEqual(4.99);
		expect(Math.abs(start * 30 - Math.round(start * 30))).toBeLessThan(1e-6);
		expect(Math.abs(end * 30 - Math.round(end * 30))).toBeLessThan(1e-6);
	});

	test("a clip across the whole range: the part after it gets its own agentId", () => {
		const out = run([{ op: "cut", start: 3, end: 5 }]);
		const main = out.scenes[0].tracks.main.elements;
		expect(main.filter((e) => e.agentId === "B").length).toBe(1);
		expect(main.some((e) => e.agentId === "B~after")).toBe(true);
	});

	test("with basedOn, a clip the user changed in any way (a fade) is not trimmed", () => {
		const edited = scenes();
		edited[0] = { ...edited[0], tracks: { ...edited[0].tracks, main: { ...edited[0].tracks.main, elements: [el("A", "video", 0, 2), el("B", "video", 2, 4, { params: { fadeOut: 0.5 } }), el("C", "video", 6, 2)] } } as never };
		const out = computeAgentDraft({ scenes: edited, rootSceneId: "main", ops: [{ op: "cut", start: 3, end: 5 }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, base: fieldsMapOf(scenes()) });
		expect(out.results[0]).toMatchObject({ ok: false, stale: true });
	});
});
