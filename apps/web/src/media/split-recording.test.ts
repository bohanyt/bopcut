import { describe, expect, test } from "bun:test";
import { detectSplitRecordingGroups, type SplitProbe, timecodeSeconds } from "./split-recording";

/** An NDI-style part: SpeedHQ with alpha, 1080p at 30 fps, stereo, 60 s. */
const part = (name: string, extra: Partial<SplitProbe> = {}): SplitProbe => ({
	name, readable: true, codec: "SHQ7", width: 1920, height: 1080, fps: 30, alpha: true, audio: { channels: 2, sampleRate: 48_000 }, duration: 60, ...extra,
});
/** A creation time `seconds` after 20:00:00 on 13 Dec 2026, in ms. */
const at = (seconds: number) => Date.UTC(2026, 11, 13, 20, 0, 0) + seconds * 1000;
const order = (probes: SplitProbe[], indices: number[]) => indices.map((index) => probes[index].name);

describe("split recordings (#1621)", () => {
	test("three back-to-back parts are one recording in time order, even when the file numbers disagree", () => {
		// The timecodes run c, a, b: the recorder numbered the files out of order.
		const probes = [
			part("arti (2).mov", { timecode: "20:01:00:00" }),
			part("arti (3).mov", { timecode: "20:02:00:00" }),
			part("arti (1).mov", { timecode: "20:00:00:00" }),
		];
		const { groups, separate, unreadable } = detectSplitRecordingGroups(probes);
		expect(groups).toHaveLength(1);
		expect(order(probes, groups[0].parts.map(({ index }) => index))).toEqual(["arti (1).mov", "arti (2).mov", "arti (3).mov"]);
		expect(groups[0]).toMatchObject({ duration: 180, timing: "timecode", uncertain: false });
		expect(groups[0].parts.map(({ start, gapBefore }) => [start, gapBefore])).toEqual([[0, 0], [60, 0], [120, 0]]);
		expect(separate).toEqual([]);
		expect(unreadable).toEqual([]);
	});

	test("a 10 s gap stays in the recording, and says how long it is", () => {
		const probes = [part("rec_001.mov", { createdAt: at(0) }), part("rec_002.mov", { createdAt: at(70) })];
		const { groups } = detectSplitRecordingGroups(probes);
		expect(groups).toEqual([{ parts: [{ index: 0, start: 0, gapBefore: 0 }, { index: 1, start: 70, gapBefore: 10 }], duration: 130, timing: "created", uncertain: false }]);
	});

	test("clip (1) and clip (2) an hour apart are two recordings; so is a gap past maxGap", () => {
		const hour = [part("clip (1).mov", { createdAt: at(0) }), part("clip (2).mov", { createdAt: at(3600) })];
		expect(detectSplitRecordingGroups(hour)).toEqual({ groups: [], separate: [0, 1], unreadable: [] });
		const twoMinutes = [part("a.mov", { createdAt: at(0) }), part("b.mov", { createdAt: at(180) })];
		expect(detectSplitRecordingGroups(twoMinutes).groups).toHaveLength(0);
		expect(detectSplitRecordingGroups(twoMinutes, { maxGap: 150 }).groups[0].parts[1].gapBefore).toBe(120);
	});

	test("an unreadable file is left out and named, and the rest still join", () => {
		const probes = [part("arti (1).mov", { readable: false }), part("arti (2).mov", { timecode: "10:00:00:00" }), part("arti (3).mov", { timecode: "10:01:00:00" })];
		const { groups, separate, unreadable } = detectSplitRecordingGroups(probes);
		expect(unreadable).toEqual([0]);
		expect(groups[0].parts.map(({ index }) => index)).toEqual([1, 2]);
		expect(separate).toEqual([]);
	});

	test("an overlap of up to one frame follows at once; more breaks the chain", () => {
		// Half a frame at 30 fps: the second part starts 1/60 s before the first one ends.
		const half = [part("a.mov", { timecode: "10:00:00:00", duration: 60 + 1 / 60 }), part("b.mov", { timecode: "10:01:00:00" })];
		expect(detectSplitRecordingGroups(half).groups[0].parts[1]).toEqual({ index: 1, start: 60, gapBefore: 0 });
		const two = [part("a.mov", { timecode: "10:00:00:00", duration: 60 + 2 / 30 }), part("b.mov", { timecode: "10:01:00:00" })];
		expect(detectSplitRecordingGroups(two)).toMatchObject({ groups: [], separate: [0, 1] });
	});

	test("any input order gives the same groups in the same order", () => {
		const probes = [
			part("cam (1).mov", { createdAt: at(0) }), part("cam (2).mov", { createdAt: at(60) }), part("cam (3).mov", { createdAt: at(121) }),
			part("talk_01.mp4", { codec: "avc", alpha: false, createdAt: at(0), duration: 30 }), part("talk_02.mp4", { codec: "avc", alpha: false, createdAt: at(30), duration: 30 }),
		];
		const names = (list: SplitProbe[]) => detectSplitRecordingGroups(list).groups.map((group) => order(list, group.parts.map(({ index }) => index)));
		const expected = [["cam (1).mov", "cam (2).mov", "cam (3).mov"], ["talk_01.mp4", "talk_02.mp4"]];
		expect(names(probes)).toEqual(expected);
		expect(names([probes[4], probes[2], probes[0], probes[3], probes[1]])).toEqual(expected);
		expect(names([...probes].reverse())).toEqual(expected);
	});

	test("matching formats with no time signal give no group", () => {
		const probes = [part("a (1).mov"), part("a (2).mov"), part("a (3).mov", { lastModified: at(60) })];
		expect(detectSplitRecordingGroups(probes)).toEqual({ groups: [], separate: [0, 1, 2], unreadable: [] });
	});

	test("another codec, size, frame rate, transparency or sound layout is another recording", () => {
		const first = part("x (1).mov", { createdAt: at(0) });
		for (const other of [{ codec: "SHQ2" }, { width: 1280 }, { fps: 60 }, { alpha: false }, { audio: null }, { audio: { channels: 1, sampleRate: 48_000 } }]) {
			expect(detectSplitRecordingGroups([first, part("x (2).mov", { createdAt: at(60), ...other })]).groups).toEqual([]);
		}
		// 29.97 and 30 are one frame rate.
		expect(detectSplitRecordingGroups([first, part("x (2).mov", { createdAt: at(60), fps: 29.97 })]).groups).toHaveLength(1);
	});

	test("only last-written times make an uncertain recording, ordered by when each file ended", () => {
		const probes = [part("b.mov", { lastModified: at(120) }), part("a.mov", { lastModified: at(62) })];
		const { groups } = detectSplitRecordingGroups(probes);
		expect(groups).toEqual([{ parts: [{ index: 1, start: 0, gapBefore: 0 }, { index: 0, start: 58, gapBefore: 0 }], duration: 118, timing: "modified", uncertain: true }]);
	});

	test("one file without a timecode falls back to creation times for all of its format", () => {
		const probes = [part("a.mov", { timecode: "10:00:00:00", createdAt: at(0) }), part("b.mov", { createdAt: at(60) })];
		expect(detectSplitRecordingGroups(probes).groups[0]).toMatchObject({ timing: "created", parts: [{ index: 0 }, { index: 1 }] });
	});

	test("two cameras of one model recording at once stay two recordings, by their names", () => {
		// camB_002 starts where camA_001 ends exactly, and half a second before camB_001 ends (within the clock's slack):
		// the time alone would put it after camA_001.
		const probes = [
			part("camA_001.mov", { createdAt: at(0) }), part("camB_001.mov", { createdAt: at(0.5) }),
			part("camA_002.mov", { createdAt: at(60.5) }), part("camB_002.mov", { createdAt: at(60) }),
		];
		const { groups } = detectSplitRecordingGroups(probes);
		expect(groups.map((group) => order(probes, group.parts.map(({ index }) => index)))).toEqual([["camA_001.mov", "camA_002.mov"], ["camB_001.mov", "camB_002.mov"]]);
	});

	test("a recording that runs past midnight stays in order, and one past noon is not cut there", () => {
		const probes = [part("late (2).mov", { timecode: "00:00:30:00" }), part("late (1).mov", { timecode: "23:59:30:00" })];
		expect(detectSplitRecordingGroups(probes).groups[0].parts.map(({ index }) => index)).toEqual([1, 0]);
		const noon = [part("rec (1).mov", { timecode: "11:59:30:00" }), part("rec (2).mov", { timecode: "12:00:30:00" }), part("other.mov", { timecode: "00:00:00:00" })];
		expect(detectSplitRecordingGroups(noon)).toMatchObject({ groups: [{ parts: [{ index: 0 }, { index: 1 }] }], separate: [2] });
	});

	test("timecode that starts at 00:00:00:00 in every file falls back to creation times", () => {
		const probes = [0, 60, 120].map((seconds, i) => part(`ndi (${i + 1}).mov`, { timecode: "00:00:00:00", createdAt: at(seconds) }));
		expect(detectSplitRecordingGroups(probes).groups).toMatchObject([{ timing: "created", parts: [{ index: 0 }, { index: 1 }, { index: 2 }] }]);
	});
});

describe("timecodeSeconds (#1621)", () => {
	test("reads non-drop and drop-frame timecode at its frame rate", () => {
		expect(timecodeSeconds("01:02:03:15", 30)).toBe(3723.5);
		expect(timecodeSeconds("00:00:01:12", 25)).toBe(1.48);
		// Non-drop at 29.97: the labels run 0.1% slower than the clock.
		expect(timecodeSeconds("01:00:00:00", 29.97)).toBeCloseTo(3603.604, 3);
		// Drop-frame keeps up with it: an hour of labels is an hour.
		expect(timecodeSeconds("01:00:00;00", 29.97)).toBeCloseTo(3600, 1);
		expect(timecodeSeconds("00:10:00;00", 59.94)).toBeCloseTo(600, 1);
	});

	test("refuses what does not read, and drop-frame numbers that are never written", () => {
		for (const bad of ["", "1:2:3", "24:00:00:00", "00:60:00:00", "00:00:00:30", "aa:bb:cc:dd"]) expect(timecodeSeconds(bad, 30)).toBeNull();
		expect(timecodeSeconds("00:00:00:00", 0)).toBeNull();
		expect(timecodeSeconds("00:01:00;00", 29.97)).toBeNull();
		expect(timecodeSeconds("00:01:00;03", 59.94)).toBeNull();
		// The frame after 00:00:59;29 is 00:01:00;02; every tenth minute keeps its first numbers.
		expect(timecodeSeconds("00:01:00;02", 29.97)! - timecodeSeconds("00:00:59;29", 29.97)!).toBeCloseTo(1 / 29.97, 6);
		expect(timecodeSeconds("00:10:00;00", 29.97)).not.toBeNull();
	});
});
