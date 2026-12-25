import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { applyTightenPauses, autoSilenceLevel, findPauses, planTightenPauses, windowLevels } = await import("./tighten-pauses");
const { applyPausePlan } = await import("./apply-pause-plan");
const { cutRange } = await import("@/timeline/range-cut");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const RATE = 48_000;
const BUCKET = 128;

/** A waveform summary: loud between the given [start, end) seconds, room noise elsewhere. */
function summary(seconds: number, loud: [number, number][], noise = 0.002, voice = 0.3) {
	const amplitudes = new Float32Array(Math.ceil((seconds * RATE) / BUCKET));
	for (let i = 0; i < amplitudes.length; i++) {
		const t = (i * BUCKET) / RATE;
		amplitudes[i] = loud.some(([a, b]) => t >= a && t < b) ? voice : noise;
	}
	return { amplitudes, bucketSize: BUCKET, sampleRate: RATE };
}

const clip = (id: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, type: "audio", sourceType: "upload", mediaId: `m-${id}`, name: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0),
		sourceDuration: T(duration), params: {}, ...extra }) as unknown as TimelineElement;
const tracks = (voice: TimelineElement[], other: TimelineElement[] = []): SceneTracks => ({
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
	overlay: [{ id: "t-text", name: "Captions", type: "text", hidden: false, elements: other }],
	audio: [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: voice }],
}) as unknown as SceneTracks;

// A 5 s take: silence, a phrase, a 1 s pause, a word, a short breath, a phrase, then silence.
const TAKE = summary(5, [[0.5, 1.5], [2.5, 3.0], [3.2, 4.0]]);

describe("finding pauses from the audio level", () => {
	test("window levels follow the loudest sample, in dBFS", () => {
		const levels = windowLevels(TAKE, 0, 5);
		expect(levels.length).toBe(250);
		expect(Math.round(levels[10])).toBe(-54); // room noise at 0.2 s
		expect(Math.round(levels[50])).toBe(-10); // speech at 1.0 s
	});

	test("the pause level sits between the take's noise and its speech", () => {
		const level = autoSilenceLevel(windowLevels(TAKE, 0, 5))!;
		expect(level).toBeGreaterThan(-54);
		expect(level).toBeLessThan(-10);
		// A noisier room raises it.
		expect(autoSilenceLevel(windowLevels(summary(5, [[1, 2]], 0.02), 0, 5))).toBeGreaterThan(level);
		// Only room noise: no speech to measure from.
		expect(autoSilenceLevel(windowLevels(summary(5, []), 0, 5))).toBeNull();
	});

	test("long pauses are shortened to the kept edges; short ones stay; the take's ends keep only the edge", () => {
		const spans = findPauses({ levels: windowLevels(TAKE, 0, 5), from: 0, to: 5, silence: -30, minPause: 0.4, keep: 0.12 })
			.map(({ start, end }) => [Math.round(start * 100) / 100, Math.round(end * 100) / 100]);
		// A window touching sound counts as sound, so the kept edge never eats into a word.
		expect(spans).toEqual([[0, 0.38], [1.64, 2.38], [4.12, 5]]);
	});

	test("a click inside a pause does not split it, and a take with no sound loses nothing", () => {
		const clicked = summary(3, [[0, 0.5], [1.5, 1.52], [2.5, 3]]);
		const spans = findPauses({ levels: windowLevels(clicked, 0, 3), from: 0, to: 3, silence: -30, minPause: 0.4, keep: 0.1 });
		expect(spans.length).toBe(1);
		expect(findPauses({ levels: windowLevels(summary(3, []), 0, 3), from: 0, to: 3, silence: -30, minPause: 0.4, keep: 0.1 })).toEqual([]);
	});
});

describe("filler sounds, with a take's words", () => {
	const round = (spans: { start: number; end: number }[]) => spans.map(({ start, end }) => [Math.round(start * 100) / 100, Math.round(end * 100) / 100]);
	// "...kamu, eh, pengen...": an "eh" between two phrases, with only 0.1 s of quiet on each side.
	const tight = summary(3, [[0.5, 1.5], [1.6, 1.9], [2.0, 3.0]]);

	test("a filler is cut whole even where the quiet around it is shorter than a pause", () => {
		const levels = windowLevels(tight, 0, 3);
		const plain = findPauses({ levels, from: 0, to: 3, silence: -30, minPause: 0.4, keep: 0.12 });
		expect(round(plain).some(([start, end]) => start < 1.9 && end > 1.6)).toBe(false);
		const withFiller = findPauses({ levels, from: 0, to: 3, silence: -30, minPause: 0.4, keep: 0.12, fillers: [{ start: 1.6, end: 1.9 }] });
		const cut = round(withFiller).find(([start, end]) => start < 1.9 && end > 1.6)!;
		expect(cut[0]).toBeLessThanOrEqual(1.6);
		expect(cut[1]).toBeGreaterThanOrEqual(1.9);
		// The words around it keep every bit of their sound.
		expect(cut[0]).toBeGreaterThanOrEqual(1.5);
		expect(cut[1]).toBeLessThanOrEqual(2.0);
	});

	test("a filler inside a long pause joins it: one cut, with the usual edges next to the words", () => {
		const spaced = summary(4, [[0.5, 1.5], [2.2, 2.5], [3.0, 4.0]]);
		const spans = findPauses({ levels: windowLevels(spaced, 0, 4), from: 0, to: 4, silence: -30, minPause: 0.4, keep: 0.12, fillers: [{ start: 2.2, end: 2.5 }] });
		expect(round(spans).filter(([start]) => start > 1 && start < 3)).toEqual([[1.64, 2.88]]);
	});

	test("the plan uses the take's filler words when asked, and only the fillers", () => {
		const take = { trackId: "t-voice", elementId: "take", summary: tight,
			words: [{ text: "kamu", start: 0.5, end: 1.5 }, { text: "eh,", start: 1.6, end: 1.9 }, { text: "pengen", start: 2.0, end: 3.0 }] };
		const timeline = tracks([clip("take", 0, 3)]);
		const withFillers = planTightenPauses({ tracks: timeline, takes: [take], fps: 30, options: { minPause: 0.4, keep: 0.12, silence: -30, fillers: true } });
		const without = planTightenPauses({ tracks: timeline, takes: [take], fps: 30, options: { minPause: 0.4, keep: 0.12, silence: -30, fillers: false } });
		const inner = (plan: typeof withFillers) => plan.cuts.filter((cut) => s(cut.start) > 1 && s(cut.end) < 2.1);
		expect(inner(withFillers)).toHaveLength(1);
		expect(inner(without)).toHaveLength(0);
		// No words: as before.
		expect(planTightenPauses({ tracks: timeline, takes: [{ ...take, words: undefined }], fps: 30, options: { minPause: 0.4, keep: 0.12, silence: -30, fillers: true } }).cuts)
			.toEqual(without.cuts);
	});
});

describe("tightening a take on the timeline", () => {
	const plan = (voice: TimelineElement[], extra: Partial<Parameters<typeof planTightenPauses>[0]> = {}) => planTightenPauses({
		tracks: tracks(voice), takes: voice.map(({ id }) => ({ trackId: "t-voice", elementId: id, summary: TAKE })), fps: 30,
		options: { minPause: 0.4, keep: 0.12, silence: -30 }, ...extra,
	});

	test("cuts land on whole frames inside the clip, the latest first", () => {
		const result = plan([clip("take", 10, 5)]);
		expect(result.cuts.map(({ start, end }) => [s(start), s(end)])).toEqual([[14.133, 15], [11.667, 12.367], [10, 10.367]]);
		expect(result.removed).toBe(1.933);
		expect(result.skipped).toEqual([]);
	});

	test("the take closes up, what follows on its track moves up (a locked clip too), and other tracks stay", () => {
		let n = 0;
		const voice = [clip("take", 10, 5), clip("next", 20, 2, { locked: true })];
		const caption = clip("caption", 12, 1, { type: "text" });
		const before = tracks(voice, [caption]);
		const result = planTightenPauses({
			tracks: before, takes: [{ trackId: "t-voice", elementId: "take", summary: TAKE }], fps: 30, options: { minPause: 0.4, keep: 0.12, silence: -30 },
		});
		const after = applyTightenPauses(before, result, () => `new-${++n}`);
		const pieces = after.audio[0].elements.map((e) => [e.id, s(e.startTime), s(e.duration), s(e.trimStart)]);
		expect(pieces).toEqual([
			["take", 10, 1.3, 0.367],
			["new-2", 11.3, 1.767, 2.367],
			["next", 18.067, 2, 0],
		]);
		expect(after.audio[0].elements[2]).toMatchObject({ id: "next", locked: true });
		expect(after.overlay[0].elements[0] as TimelineElement).toBe(caption);
		// The same as the cuts made one by one on that track only.
		let manual = before;
		n = 100;
		for (const cut of result.cuts) manual = cutRange({ tracks: manual, start: cut.start, end: cut.end, newId: () => `new-${++n}`, trackIds: new Set(["t-voice"]) }).tracks;
		expect(manual.audio[0].elements.map((e) => s(e.duration))).toEqual(after.audio[0].elements.map((e) => s(e.duration)));
	});

	test("the captions of the take stay with their words; one that belongs to nothing stays where it is", () => {
		const says = (id: string, start: number, duration: number, captionOf?: string) => clip(id, start, duration, {
			type: "text", captionOf, params: { content: id }, caption: { words: [{ text: id, start: 0, end: duration }] },
		});
		// Said at 0.5 to 1.5 and 3.2 to 4 s of the take, which starts at 10 s.
		const before = tracks([clip("take", 10, 5)], [says("first", 10.5, 1, "take"), says("last", 13.2, 0.8, "take"), says("free", 16, 1)]);
		const scene = { id: "main", tracks: before };
		let after = before;
		const editor = {
			scenes: { getActiveScene: () => scene, getScenes: () => [scene] },
			command: { named: (_: string, run: () => void) => run(), execute: ({ command }: { command: { after?: SceneTracks } }) => { after = (command as unknown as { after: SceneTracks }).after; } },
		} as unknown as Parameters<typeof applyPausePlan>[0];
		const result = planTightenPauses({
			tracks: before, takes: [{ trackId: "t-voice", elementId: "take", summary: TAKE }], fps: 30, options: { minPause: 0.4, keep: 0.12, silence: -30 },
		});
		expect(applyPausePlan(editor, result)).toBe(true);
		const at = Object.fromEntries(after.overlay[0].elements.map((e) => [e.params.content, s(e.startTime)]));
		// 0.367 s cut before the first, and 0.7 s more before the last.
		expect(at).toEqual({ first: 10.133, last: 12.133, free: 16 });
	});

	test("a take whose end is off the frame grid leaves no sliver after its last word", () => {
		const take = summary(5.01, [[0.5, 1.5]]);
		const result = planTightenPauses({ tracks: tracks([clip("take", 0, 5.01)]), takes: [{ trackId: "t-voice", elementId: "take", summary: take }],
			fps: 30, options: { minPause: 0.4, keep: 0.12, silence: -30 } });
		expect(s(result.cuts[0].end)).toBe(5.01);
	});

	test("a trimmed take only looks at what it plays", () => {
		// The take starts 2.5 s into the recording: the lead silence and first phrase are not on the timeline.
		const result = plan([clip("take", 0, 2.5, { trimStart: T(2.5) })]);
		expect(result.cuts.map(({ start, end }) => [s(start), s(end)])).toEqual([[1.633, 2.5]]);
	});

	test("retimed, silent and missing takes are left alone, and say why", () => {
		const result = planTightenPauses({
			tracks: tracks([clip("fast", 0, 5, { retime: { rate: 1.5 } }), clip("quiet", 6, 3)]),
			takes: [
				{ trackId: "t-voice", elementId: "fast", summary: TAKE },
				{ trackId: "t-voice", elementId: "quiet", summary: summary(3, []) },
				{ trackId: "t-voice", elementId: "gone", summary: TAKE },
			],
			fps: 30,
		});
		expect(result.cuts).toEqual([]);
		expect(result.skipped).toEqual([
			{ elementId: "fast", reason: "retimed" },
			{ elementId: "quiet", reason: "noSound" },
			{ elementId: "gone", reason: "notFound" },
		]);
	});

	test("a locked take, or one on a locked track, is left whole; the take beside it is still cut", () => {
		const takes = (ids: string[]) => ids.map((elementId) => ({ trackId: "t-voice", elementId, summary: TAKE }));
		const locked = planTightenPauses({ tracks: tracks([clip("kept", 0, 5, { locked: true }), clip("take", 10, 5)]), takes: takes(["kept", "take"]), fps: 30 });
		expect(locked.skipped).toEqual([{ elementId: "kept", reason: "locked" }]);
		expect(locked.cuts.length).toBeGreaterThan(0);
		expect(locked.cuts.every(({ start }) => s(start) >= 10)).toBe(true);
		const lockedTrack = tracks([clip("take", 10, 5)]);
		lockedTrack.audio[0] = { ...lockedTrack.audio[0], locked: true };
		const onLockedTrack = planTightenPauses({ tracks: lockedTrack, takes: takes(["take"]), fps: 30 });
		expect(onLockedTrack.cuts).toEqual([]);
		expect(onLockedTrack.skipped).toEqual([{ elementId: "take", reason: "locked" }]);
	});
});

describe("the editor offers it", () => {
	test("on an audio clip's menu, for the selected audio clips, with a dialog mounted in the editor", async () => {
		const menu = await Bun.file(new URL("../timeline/components/clip-menu.tsx", import.meta.url)).text();
		expect(menu).toContain('pauses: element.type === "audio" && item("pauses"');
		expect(menu).toContain("useTightenPausesRequest.setState({");
		expect(menu).toContain('t("pauses.menu")');
		const page = await Bun.file(new URL("../app/editor/[project_id]/page.tsx", import.meta.url)).text();
		expect(page).toContain("<TightenPausesHost />");
		const dialog = await Bun.file(new URL("./apply-pause-plan.ts", import.meta.url)).text();
		// One Undo step, without the global ripple: only the take's own track moves.
		expect(dialog).toContain("new TracksSnapshotCommand({ before, after, ripples: false })");
	});
});
