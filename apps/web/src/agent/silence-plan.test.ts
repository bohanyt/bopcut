import { describe, expect, test } from "bun:test";
import type { TranscriptClip } from "./packed-transcript";
import { DEFAULT_SILENCE_OPTIONS, isFiller, pausesHeard, planInRange, planSilenceCuts } from "./silence-plan";
import { pausesFromLog } from "./silence-audio-server";

const clip = (id: string, start: number, end: number, words: [string, number, number][] | null, media = id): TranscriptClip => ({
	id, name: id, media, mediaId: `media-${media}`, start, end, sourceStart: start, sourceEnd: end, known: words !== null,
	phrases: (words ?? []).map(([text, from, to]) => ({ text, start: from, end: to, sourceStart: from, sourceEnd: to })),
});
const plan = (clips: TranscriptClip[], options: Partial<typeof DEFAULT_SILENCE_OPTIONS> = {}, duration = 10) =>
	planSilenceCuts({ clips, duration, fps: 30, options: { ...DEFAULT_SILENCE_OPTIONS, ...options } });
const spans = (result: ReturnType<typeof plan>) => result.cuts.map(({ start, end, kind }) => [Math.round(start * 30), Math.round(end * 30), kind]);

test("pauses of at least the minimum gap are cut on whole frames, keeping the pad around the words", () => {
	const result = plan([clip("voice", 0, 10, [["Siapa", 1, 1.5], ["yang", 1.6, 2], ["menang", 3, 3.5], ["ronde", 3.7, 4]])]);
	// Lead 0 → 0.92 s keeps 27 frames; the 1 s pause 2.0 → 3.0 keeps 2.08 → 2.92 as frames 63–87. 0.2 s pauses stay.
	expect(spans(result)).toEqual([[0, 27, "lead"], [63, 87, "gap"]]);
	expect(result.cuts[1]).toMatchObject({ after: "yang", before: "menang" });
	expect(result.ops).toEqual([{ op: "cut", start: 63 / 30, end: 87 / 30 }, { op: "cut", start: 0, end: 27 / 30 }]);
	expect(result.removed).toBe(1.7);
	expect(plan([clip("voice", 0, 10, [["a", 1, 1.5], ["b", 1.6, 2]])], { lead: false, minGap: 0.05, pad: 0 }).cuts).toHaveLength(1);
	expect(plan([clip("voice", 0, 10, [["a", 1, 1.5], ["b", 1.6, 2]])], { lead: false, minGap: 0.05 }).cuts).toHaveLength(0);
});

test("a filler word is cut with the pauses around it, even when they are short; the tail only on request", () => {
	const words: [string, number, number][] = [["jadi", 0, 0.5], ["eh,", 0.6, 0.9], ["gini", 1, 1.4]];
	const result = plan([clip("voice", 0, 10, words)]);
	expect(spans(result)).toEqual([[18, 27, "filler"]]);
	expect(result.cuts[0]).toMatchObject({ after: "jadi", before: "gini", fillers: ["eh,"] });
	expect(spans(plan([clip("voice", 0, 10, words)], { fillers: false }))).toEqual([]);
	expect(spans(plan([clip("voice", 0, 10, words)], { tail: true })).at(-1)).toEqual([45, 300, "tail"]);
});

test("a filler right against a word is cut up to that word, not stopped a pad short inside the filler", () => {
	// "Eh," ends where "ada" starts: the cut runs to 0.9 s instead of 0.82 s, so no part of "Eh" stays.
	const result = plan([clip("voice", 0, 10, [["jadi", 0, 0.5], ["Eh,", 0.6, 0.9], ["ada", 0.9, 1.4]])]);
	expect(spans(result)).toEqual([[18, 27, "filler"]]);
	// The same at the start of the timeline and at the end.
	expect(spans(plan([clip("voice", 0, 10, [["Umm,", 0.5, 0.8], ["menurutku", 0.8, 1.5]])]))).toEqual([[0, 24, "lead"]]);
	expect(spans(plan([clip("voice", 0, 3, [["oke", 1, 1.5], ["hmm", 1.5, 1.8]])], { lead: false, tail: true }, 3))).toEqual([[45, 90, "tail"]]);
});

test("a clip with sound but no stored words blocks cuts over its time unless its media is ignored", () => {
	const voice = clip("voice", 0, 10, [["satu", 1, 1.5], ["dua", 5, 5.5]]);
	const music = clip("music", 2, 3, null);
	const blocked = plan([voice, music], { lead: false });
	// The 3.5 s pause loses the music's 2–3 s span and stays cut on both sides of it.
	expect(spans(blocked)).toEqual([[48, 60, "gap"], [90, 147, "gap"]]);
	expect(blocked.skipped).toEqual([{ start: 1.58, end: 4.92, kind: "gap", clips: ["music"] }]);
	expect(blocked.unchecked).toEqual([{ clip: "music", name: "music", media: "music", start: 2, end: 3 }]);
	expect(spans(plan([voice, music], { lead: false, ignoreMedia: ["music"] }))).toEqual([[48, 147, "gap"]]);
});

test("overlapping speech from two clips counts as one, and a timeline without words gives no cuts", () => {
	const left = clip("left", 0, 10, [["halo", 1, 2]]);
	const right = clip("right", 0, 10, [["iya", 1.8, 3]]);
	expect(spans(plan([left, right], { lead: false }))).toEqual([]);
	expect(plan([], {}).ops).toEqual([]);
});

test("fillers are hesitation sounds, never real words", () => {
	for (const word of ["eh", "Ehm", "umm...", "uh", "Hmm", "erm", "emm", "ahm"]) expect(isFiller(word)).toBe(true);
	for (const word of ["em", "am", "ya", "anu", "uh-huh", "mhm", "her", "eh-eh", "hmm?ya"]) expect(isFiller(word)).toBe(false);
});

describe("with the sound's pauses, cuts stay off voice the words do not cover (#1159)", () => {
	const words: [string, number, number][] = [["Siapa", 1, 1.5], ["menang", 3, 3.5]];
	const heard = (pauses: [number, number][], media = "voice") => new Map([[`media-${media}`, pauses]]);
	const withPauses = (clips: TranscriptClip[], pauses: Map<string, [number, number][]>, options: Partial<typeof DEFAULT_SILENCE_OPTIONS> = {}) =>
		planSilenceCuts({ clips, duration: 10, fps: 30, options: { ...DEFAULT_SILENCE_OPTIONS, lead: false, ...options }, pauses });

	test("a word the recogniser missed splits the cut around it; it is listed under onVoice", () => {
		// The 1.58–2.92 gap cut holds "ya" at 2.2–2.4, which no word covers.
		const result = withPauses([clip("voice", 0, 10, words)], heard([[0, 1], [1.5, 2.2], [2.4, 3], [3.5, Infinity]]));
		expect(spans(result)).toEqual([[48, 65, "gap"], [73, 87, "gap"]]);
		expect(result.onVoice).toEqual([{ start: 1.58, end: 2.92, kind: "gap", after: "Siapa", before: "menang", voice: [[2.2, 2.4]], cuts: 2 }]);
		// Without the pauses, as before.
		expect(spans(withPauses([clip("voice", 0, 10, words)], new Map()))).toEqual([[48, 87, "gap"]]);
	});

	test("a word that starts before its recorded start keeps its start; a click inside a pause is not voice", () => {
		const late = withPauses([clip("voice", 0, 10, words)], heard([[1.5, 2.9]]));
		expect(spans(late)).toEqual([[48, 86, "gap"]]);
		expect(late.onVoice).toMatchObject([{ voice: [[2.9, 2.92]], cuts: 1 }]);
		const click = withPauses([clip("voice", 0, 10, words)], heard([[1.5, 2.0], [2.02, 3]]));
		expect(spans(click)).toEqual([[48, 87, "gap"]]);
		expect(click.onVoice).toBeUndefined();
	});

	test("a cut that is voice all through goes; a filler word in a cut is cut as planned", () => {
		const voiced = withPauses([clip("voice", 0, 10, words)], heard([]));
		expect(voiced.cuts).toEqual([]);
		expect(voiced.ops).toEqual([]);
		expect(voiced.onVoice).toMatchObject([{ kind: "gap", cuts: 0 }]);
		const filler: [string, number, number][] = [["jadi", 0, 0.5], ["eh,", 0.6, 0.9], ["gini", 1, 1.4]];
		expect(spans(withPauses([clip("voice", 0, 10, filler)], heard([[0.5, 0.6], [0.9, 1]])))).toEqual([[18, 27, "filler"]]);
		// A breath before the filler (no pause heard there) stays.
		expect(spans(withPauses([clip("voice", 0, 10, filler)], heard([[0.9, 1]])))).toEqual([[19, 27, "filler"]]);
	});

	test("the pauses are found through the clip's trim and speed; media without them is planned from its words", () => {
		// Timeline 0–5 plays source 10–20 at double speed: source 13.2–13.4 is timeline 1.6–1.7.
		const fast: TranscriptClip = { ...clip("voice", 0, 5, [["a", 0.5, 1], ["b", 2, 2.5]]), sourceStart: 10, sourceEnd: 20 };
		expect(spans(withPauses([fast], heard([[11, 13.2], [13.4, 14]])))).toEqual([[33, 47, "gap"], [52, 57, "gap"]]);
		expect(spans(withPauses([fast], heard([[11, 13.2], [13.4, 14]], "other")))).toEqual([[33, 57, "gap"]]);
		// A short word is short in the source: 80 ms of it plays in 40 ms here, and still stays.
		expect(spans(withPauses([fast], heard([[11, 13.2], [13.28, 14]])))).toEqual([[33, 47, "gap"], [51, 57, "gap"]]);
	});

	test("a recording over a loud floor has no pauses heard in its gaps, and is not checked", () => {
		const gaps = [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }, { start: 6, end: 7 }];
		expect(pausesHeard(gaps, [])).toBe(false);
		expect(pausesHeard(gaps, [[1, 2], [3, 4], [5.2, 5.9]])).toBe(true);
		expect(pausesHeard(gaps, [[1, 2]])).toBe(false);
		// A breath may split the quiet of a gap.
		expect(pausesHeard(gaps, [[1, 1.4], [1.6, 2], [3, 3.4], [3.6, 4], [5, 5.4], [5.6, 6]])).toBe(true);
		// Words back to back: the quiet in the speech decides.
		const contiguous = [{ start: 0, end: 4 }, { start: 4, end: 8 }, { start: 8, end: 10 }];
		expect(pausesHeard(contiguous, [])).toBe(false);
		expect(pausesHeard(contiguous, [[2, 2.2], [5, 5.3], [7.5, 7.7], [9, 9.4]])).toBe(true);
		expect(pausesHeard([], [])).toBe(true);
	});

	test("silencedetect's log: a pause that lasts to the end of the file has no end", () => {
		const log = "[silencedetect @ 0] silence_start: 0\n[silencedetect @ 0] silence_end: 1.2 | silence_duration: 1.2\n[silencedetect @ 0] silence_start: 8.5\n";
		expect(pausesFromLog(log)).toEqual([[0, 1.2], [8.5, Infinity]]);
		expect(pausesFromLog("silence_start: -0.01\nsilence_end: 0.4\n")).toEqual([[0, 0.4]]);
		// A video that runs on after its sound: past ffmpeg's last time (the end of the sound) nothing is heard.
		const short = "silence_start: 0.999977\nsilence_end: 2 | silence_duration: 1.000023\nsize=N/A time=00:00:02.00 bitrate=N/A speed= 600x\n";
		expect(pausesFromLog(short)).toEqual([[0.999977, 2], [2, Infinity]]);
		expect(pausesFromLog("silence_start: 3\nsize=N/A time=00:01:05.50 bitrate=N/A\n")).toEqual([[3, Infinity]]);
		expect(pausesFromLog("size=N/A time=N/A bitrate=N/A\n")).toEqual([]);
	});
});

test("a part of the timeline keeps only its cuts, the ones over its edges shortened to it on whole frames", () => {
	const plan = { fps: 30, duration: 20, settings: DEFAULT_SILENCE_OPTIONS, words: 4, removed: 3,
		cuts: [{ start: 1, end: 2, seconds: 1, kind: "gap" as const }, { start: 5.5, end: 6.5, seconds: 1, kind: "gap" as const }, { start: 9, end: 10, seconds: 1, kind: "gap" as const }],
		skipped: [{ start: 12, end: 13, kind: "gap" as const, clips: ["music"] }],
		ops: [] };
	const part = planInRange(plan as unknown as ReturnType<typeof planSilenceCuts>, 6.01, 9.5);
	expect(part.range).toEqual({ from: 181 / 30, to: 9.5 });
	expect(part.ops).toEqual([{ op: "cut", start: 9, end: 9.5 }, { op: "cut", start: 181 / 30, end: 6.5 }]);
	expect(part.removed).toBe(0.967);
	expect(part).not.toHaveProperty("skipped");
});
