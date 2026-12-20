import { describe, expect, test } from "bun:test";
import { askSplitQuestion, converts, describeRecording, lengthOf, splitChoices, type SplitQuestion, useSplitQuestion, worthAsking } from "./split-question";
import { detectSplitRecordingGroups, type SplitProbe } from "./split-recording";

const NOON = Date.UTC(2026, 0, 5, 12);
const probe = (name: string, more: Partial<SplitProbe>): SplitProbe => ({
	name, readable: true, codec: "avc", width: 1920, height: 1080, fps: 30, alpha: false, playable: true, audio: { channels: 2, sampleRate: 48000 }, duration: 100, ...more,
});
const timecode = (second: number) => [3600, 60, 1].map((unit) => String(Math.floor(second / unit) % (unit === 3600 ? 24 : 60)).padStart(2, "0")).join(":") + ":00";
const groupOf = (probes: SplitProbe[]) => detectSplitRecordingGroups(probes).groups[0];
const asks = (probes: SplitProbe[]) => worthAsking(groupOf(probes), probes);
/** Files that start at `starts` (seconds), each 100 s long, told by their timecode, creation time or last save. */
const byTimecode = (...starts: number[]) => starts.map((start, index) => probe(`take (${index}).mov`, { timecode: timecode(start) }));
const byCreation = (...starts: number[]) => starts.map((start, index) => probe(`take (${index}).mp4`, { createdAt: NOON + start * 1000 }));
const bySave = (duration: number, ...starts: number[]) => starts.map((start, index) => probe(`take ${index}.mkv`, { duration, lastModified: NOON + (start + duration) * 1000 }));

describe("whether an import stops for the question", () => {
	test("parts that follow at once, or after short breaks by the frame, are asked about", () => {
		expect(asks(byTimecode(0, 100, 200))).toBe(true);
		expect(asks(byTimecode(0, 130, 250))).toBe(true);
		expect(asks(byCreation(0, 100, 201, 330))).toBe(true);
		expect(asks(bySave(100, 0, 100, 202))).toBe(true);
	});

	test("clips filmed one after another with pauses are not", () => {
		expect(asks(byCreation(0, 120, 250, 380))).toBe(false);
		const short = byTimecode(0, 30, 60).map((each) => ({ ...each, duration: 5 }));
		expect(asks(short)).toBe(false);
	});

	test("nor are the clips of a day whose timecode only runs while the camera records", () => {
		const clips = byTimecode(0, 100, 200).map((each, index) => ({ ...each, createdAt: NOON + index * 900_000 }));
		expect(asks(clips)).toBe(false);
		// Nor takes that follow each other within a minute.
		expect(asks(byTimecode(0, 100, 200).map((each, index) => ({ ...each, createdAt: NOON + index * 120_000 })))).toBe(false);
		// Their clock agrees with their timecode: one recording.
		expect(asks(byTimecode(0, 100, 200).map((each, index) => ({ ...each, createdAt: NOON + index * 100_000 })))).toBe(true);
		// Also when the time is the one each file was finished at, and the parts are not equally long.
		const [first, second] = byTimecode(0, 20);
		expect(asks([{ ...first, duration: 20, createdAt: NOON + 20_000 }, { ...second, createdAt: NOON + 120_000 }])).toBe(true);
	});

	test("nor are short files that were only saved one after another, or with a break", () => {
		expect(asks(bySave(4, 0, 5, 10))).toBe(false);
		expect(asks(bySave(100, 0, 100, 230))).toBe(false);
	});
});

const question = (...groups: SplitProbe[][]): SplitQuestion => ({ recordings: groups.map((probes) => describeRecording(groupOf(probes), probes, probes.every(({ playable }) => playable))), others: 0 });

describe("what the question says and offers", () => {
	test("gaps known to the frame can be kept: that is chosen first, and each choice has its length", () => {
		const asked = question(byTimecode(0, 130, 230));
		expect(asked.recordings[0]).toMatchObject({ footage: 300, length: 330, gaps: 1, longestGap: 30, canKeepTime: true, outOfOrder: false, uncertain: false });
		expect(splitChoices(asked)).toEqual(["real-time", "back-to-back", "separate"]);
		expect([lengthOf(asked, "real-time"), lengthOf(asked, "back-to-back")]).toEqual([330, 300]);
		// Filling gaps converts; leaving them out does not, when the browser plays the files.
		expect([converts(asked, "real-time"), converts(asked, "back-to-back")]).toEqual([true, false]);
	});

	test("without gaps, or with gaps known to a few seconds only, there is one way to join", () => {
		expect(splitChoices(question(byTimecode(0, 100)))).toEqual(["back-to-back", "separate"]);
		const roughly = question(byCreation(0, 100, 230));
		expect(roughly.recordings[0]).toMatchObject({ gaps: 1, canKeepTime: false });
		expect(splitChoices(roughly)).toEqual(["back-to-back", "separate"]);
	});

	test("an order that is a guess starts on importing separately", () => {
		expect(splitChoices(question(bySave(100, 0, 100)))).toEqual(["separate", "back-to-back"]);
	});

	test("files the browser cannot play are converted either way, and names in another order are told", () => {
		const [first, second] = byTimecode(0, 100);
		const asked = question([{ ...first, name: "b.mov", playable: false }, { ...second, name: "a.mov", playable: false }]);
		expect(asked.recordings[0]).toMatchObject({ outOfOrder: true, playable: false });
		expect(converts(asked, "back-to-back")).toBe(true);
		// "take", "take (1)": a system's own numbering is in order.
		expect(question([{ ...first, name: "take.mov" }, { ...second, name: "take (1).mov" }]).recordings[0].outOfOrder).toBe(false);
	});
});

test("one question is open at a time; an import that ends takes its question along", async () => {
	const asked = question(byTimecode(0, 100));
	const ended = new AbortController();
	const first = askSplitQuestion(asked, new AbortController().signal);
	const second = askSplitQuestion({ ...asked, others: 3 }, ended.signal);
	await Bun.sleep(0);
	expect(useSplitQuestion.getState().asking?.question).toBe(asked);
	useSplitQuestion.getState().asking?.answer("back-to-back");
	expect(await first).toBe("back-to-back");
	await Bun.sleep(0);
	expect(useSplitQuestion.getState().asking?.question.others).toBe(3);
	ended.abort();
	expect([await second, useSplitQuestion.getState().asking]).toEqual([null, null]);
	expect(await askSplitQuestion(asked, AbortSignal.abort())).toBeNull();
});
