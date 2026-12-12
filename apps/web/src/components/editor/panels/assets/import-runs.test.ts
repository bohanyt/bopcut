import { expect, test } from "bun:test";
import { ImportRuns, leftFilesOut } from "./import-runs";

test("one Cancel stops every import that runs, and the progress ends with the last one (#1431)", () => {
	const runs = new ImportRuns();
	const first = runs.start();
	const second = runs.start();
	runs.cancelAll();
	expect([first.signal.aborted, second.signal.aborted]).toEqual([true, true]);
	// The first ending leaves the second's progress up; the last one ending takes it down.
	expect(runs.finish(first)).toBe(false);
	expect(runs.finish(second)).toBe(true);
	// An import that started after a Cancel is not cancelled by it.
	const third = runs.start();
	expect(third.signal.aborted).toBe(false);
	// Ending one twice, or one already ended, changes nothing.
	expect(runs.finish(first)).toBe(false);
	expect(runs.finish(third)).toBe(true);
});

test("a cancelled import that still reported every file was not cut short (#1431)", () => {
	expect(leftFilesOut({ cancelled: true, reported: 1, total: 3 })).toBe(true);
	// Cancel pressed while the last file was saved: that file was finished, so nothing was left out.
	expect(leftFilesOut({ cancelled: true, reported: 1, total: 1 })).toBe(false);
	expect(leftFilesOut({ cancelled: false, reported: 0, total: 3 })).toBe(false);
});
