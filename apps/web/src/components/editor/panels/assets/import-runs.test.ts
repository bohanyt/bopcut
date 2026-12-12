import { expect, test } from "bun:test";
import { ImportRuns, leftFilesOut, uploadPercent } from "./import-runs";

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

test("while a file is saved, the import's percent follows its bytes on top of the files before it (#1431)", () => {
	expect(uploadPercent({ index: 0, files: 1, sent: 0, total: 1000 })).toBe(0);
	expect(uploadPercent({ index: 0, files: 1, sent: 455, total: 1000 })).toBe(46);
	expect(uploadPercent({ index: 1, files: 4, sent: 500, total: 1000 })).toBe(38);
	expect(uploadPercent({ index: 3, files: 4, sent: 1000, total: 1000 })).toBe(100);
	// An empty file, or a count past its size, is all sent; never less than the files before it.
	expect(uploadPercent({ index: 1, files: 2, sent: 0, total: 0 })).toBe(100);
	expect(uploadPercent({ index: 0, files: 2, sent: 2000, total: 1000 })).toBe(50);
	expect(uploadPercent({ index: 1, files: 2, sent: -5, total: 1000 })).toBe(50);
});
