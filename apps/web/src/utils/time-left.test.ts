import { expect, test } from "bun:test";
import { createTranslator } from "@/i18n/translate";
import { secondsLeftAtPace, timeLeftMessage } from "./time-left";

test("the time left follows the pace since the start, unknown at first and while the file is finished (#1614)", () => {
	// A 100 s job at 2% after 2 s.
	expect(secondsLeftAtPace({ elapsedMs: 2_000, done: 0.02, fraction: 0.02 })).toBe(98);
	// Counted from a start partway: 10% more in 5 s, from 40% to 50%.
	expect(secondsLeftAtPace({ elapsedMs: 5_000, done: 0.1, fraction: 0.5 })).toBe(25);
	expect(secondsLeftAtPace({ elapsedMs: 1_999, done: 0.5, fraction: 0.5 })).toBeNull();
	expect(secondsLeftAtPace({ elapsedMs: 10_000, done: 0.019, fraction: 0.5 })).toBeNull();
	expect(secondsLeftAtPace({ elapsedMs: 60_000, done: 0.99, fraction: 0.99 })).toBeNull();
	expect(secondsLeftAtPace({ elapsedMs: 60_000, done: 0.985, fraction: 0.985 })).toBe(1);
});

test("the time left is said in seconds up to a minute and a half, then in minutes, in both languages (#1614)", () => {
	expect(timeLeftMessage(createTranslator("en"), 45)).toBe("About 45 s left");
	expect(timeLeftMessage(createTranslator("id"), 89)).toBe("Sekitar 89 detik lagi");
	expect(timeLeftMessage(createTranslator("id"), 90)).toBe("Sekitar 2 menit lagi");
	expect(timeLeftMessage(createTranslator("en"), 200)).toBe("About 3 min left");
});
