import { expect, test } from "bun:test";
import { formatTimecode, TICKS_PER_SECOND as wasmTicksPerSecond } from "opencut-wasm";
import { formatProjectDuration } from "@/project/duration-label";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

test("the tick rate without the wasm is the wasm's", () => {
	expect(TICKS_PER_SECOND).toBe(wasmTicksPerSecond());
});

test("a project's length reads as the editor's timecode wrote it", () => {
	const seconds = [0, 0.4, 1, 59.99, 60, 61.5, 599, 3599.999, 3600, 3661, 5400.5, 36_000, 359_999, 360_000];
	for (const value of seconds) {
		const time = Math.round(value * TICKS_PER_SECOND);
		const format = time / TICKS_PER_SECOND >= 3600 ? "HH:MM:SS" : "MM:SS";
		expect([value, formatProjectDuration(time)]).toEqual([value, formatTimecode({ time, format }) ?? ""]);
	}
	expect([formatProjectDuration(-TICKS_PER_SECOND), formatProjectDuration(Number.NaN)]).toEqual(["00:00", ""]);
});
