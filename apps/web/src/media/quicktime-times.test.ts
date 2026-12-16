import { describe, expect, test } from "bun:test";
import { quickTime } from "./__tests__/quicktime-fixture";
import { readQuickTimeTimes, timecodeLabel } from "./quicktime-times";
import { detectSplitRecordingGroups, timecodeSeconds } from "./split-recording";

const made = Date.UTC(2026, 11, 13, 20, 0, 0);
const blob = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]);

describe("QuickTime times (#1622)", () => {
	test("reads the start timecode and the movie header's creation time", async () => {
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 20 * 3600 * 30, createdAt: made })))).toEqual({ timecode: "20:00:00:00", createdAt: made });
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 1800, nominal: 30, dropFrame: true })))).toEqual({ timecode: "00:01:00;02", createdAt: null });
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 107_892, dropFrame: true })))).toMatchObject({ timecode: "01:00:00;00" });
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 90 * 25 + 3, nominal: 25 })))).toMatchObject({ timecode: "00:01:30:03" });
	});

	test("finds them with the index first, 64-bit offsets and sizes, and a version 1 header", async () => {
		for (const layout of [{ indexFirst: true }, { co64: true }, { largeMedia: true }, { largeIndex: true }, { openIndex: true }, { headerVersion: 1 as const }, { indexFirst: true, co64: true, largeMedia: true, largeIndex: true }]) {
			expect(await readQuickTimeTimes(blob(quickTime({ frame: 30, createdAt: made, ...layout })))).toEqual({ timecode: "00:00:01:00", createdAt: made });
		}
	});

	test("says nothing for other files, a missing index, a counter, or an unset clock", async () => {
		const none = { timecode: null, createdAt: null };
		// WebM, random bytes, nothing.
		expect(await readQuickTimeTimes(blob(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0, 0, 0)))).toEqual(none);
		expect(await readQuickTimeTimes(blob(Uint8Array.from({ length: 64 }, (_, i) => (i * 37) % 256)))).toEqual(none);
		expect(await readQuickTimeTimes(blob(new Uint8Array(0)))).toEqual(none);
		// A recording still being written: no index yet.
		const whole = quickTime({ frame: 30, createdAt: made });
		expect(await readQuickTimeTimes(blob(whole.slice(0, whole.length - 60)))).toEqual(none);
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 30, createdAt: made, counter: true })))).toEqual({ timecode: null, createdAt: made });
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 30, createdAt: made, timecodeTrack: false })))).toEqual({ timecode: null, createdAt: made });
		// A clock never set, or set far ahead.
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 30, createdAt: Date.UTC(1980, 0, 1) })))).toEqual({ timecode: "00:00:01:00", createdAt: null });
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 30, createdAt: Date.now() + 7 * 86_400_000 })))).toEqual({ timecode: "00:00:01:00", createdAt: null });
		// More than a day of frames, or drop-frame at a rate that has none.
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 86_400 * 30 })))).toEqual(none);
		expect(await readQuickTimeTimes(blob(quickTime({ frame: 1440, nominal: 24, dropFrame: true })))).toEqual(none);
	});

	test("a file cut anywhere reads as nothing or as itself, never throws", async () => {
		for (const layout of [{}, { indexFirst: true }, { largeIndex: true, co64: true }]) {
			const whole = quickTime({ frame: 30, createdAt: made, ...layout });
			for (let length = 0; length <= whole.length; length++) {
				const times = await readQuickTimeTimes(blob(whole.slice(0, length)));
				expect([null, made]).toContain(times.createdAt);
				expect([null, "00:00:01:00"]).toContain(times.timecode);
			}
		}
	});

	test("a stopped read throws", async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(readQuickTimeTimes(blob(quickTime({ frame: 30 })), controller.signal)).rejects.toThrow();
		await expect(readQuickTimeTimes(blob(new Uint8Array(4)), controller.signal)).rejects.toThrow();
	});

	test("labels read back as the frame's time, drop-frame or not", () => {
		for (const frame of [0, 1, 1799, 1800, 1801, 17_981, 17_982, 107_892, 2_589_407]) {
			expect(timecodeSeconds(timecodeLabel(frame, 30, true), 29.97)).toBeCloseTo(frame / 29.97, 6);
			expect(timecodeSeconds(timecodeLabel(frame, 30, false), 29.97)).toBeCloseTo(frame / 29.97, 6);
		}
		for (const frame of [0, 3599, 3600, 3604, 35_964]) expect(timecodeSeconds(timecodeLabel(frame, 60, true), 59.94)).toBeCloseTo(frame / 59.94, 6);
	});

	test("two recordings with contiguous timecodes and wrong file numbers come back in timecode order", async () => {
		const files = [
			{ name: "rec_001.mov", frame: (20 * 3600 + 60) * 30 },
			{ name: "rec_002.mov", frame: 20 * 3600 * 30 },
		];
		const probes = await Promise.all(files.map(async ({ name, frame }) => ({
			name, readable: true, codec: "shq7", width: 1920, height: 1080, fps: 30, alpha: true, audio: null, duration: 60,
			...(await readQuickTimeTimes(blob(quickTime({ frame })))),
		})));
		const { groups } = detectSplitRecordingGroups(probes);
		expect(groups).toMatchObject([{ timing: "timecode", parts: [{ index: 1, start: 0 }, { index: 0, start: 60 }] }]);
	});
});
