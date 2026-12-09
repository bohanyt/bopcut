import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { benchSummary, compareWords, percentile, transcriptWords } from "./words-bench";

const REFERENCE = [
	{ text: "Halo,", start: 0, end: 0.4 },
	{ text: "semua", start: 0.4, end: 0.9 },
	{ text: "main", start: 1, end: 1.3 },
	{ text: "GTA", start: 1.3, end: 1.7 },
	{ text: "lagi", start: 1.7, end: 2 },
];

describe("comparing heard words with a reference", () => {
	test("counts substituted, missed and added words, and the time offsets of the words heard right", () => {
		const heard = [
			{ text: "halo", start: 0.05, end: 0.45 },
			{ text: "semuanya", start: 0.4, end: 0.95 },
			{ text: "main", start: 1.1, end: 1.3 },
			{ text: "lagi", start: 1.6, end: 2.2 },
			{ text: "ya", start: 2.2, end: 2.3 },
		];
		const result = compareWords(REFERENCE, heard);
		expect(result).toMatchObject({ reference: 5, substituted: 1, missed: 1, added: 1, wordErrorRate: 0.6, timed: 3 });
		expect(result.startOffsets).toEqual([0.05, 0.1, -0.1]);
		expect(result.endOffsets).toEqual([0.05, 0, 0.2]);
		expect(result.errors).toEqual([
			{ said: "semua", heard: "semuanya", at: 0.4 },
			{ said: "GTA", heard: "", at: 1.3 },
			{ said: "", heard: "ya", at: 2.2 },
		]);
	});

	test("a plain transcript gives the error rate without times; case and punctuation do not count", () => {
		const result = compareWords(transcriptWords("Halo, semua!  Main GTA lagi."), [
			{ text: "halo", start: 0, end: 0.4 }, { text: "Semua", start: 0.4, end: 0.9 }, { text: "main", start: 1, end: 1.3 },
			{ text: "GTA,", start: 1.3, end: 1.7 }, { text: "lagi", start: 1.7, end: 2 },
		]);
		expect(result).toMatchObject({ reference: 5, wordErrorRate: 0, timed: 0, errors: [] });
		expect(compareWords([], [])).toMatchObject({ wordErrorRate: 0 });
		expect(compareWords([], [{ text: "ya", start: 0, end: 1 }]).wordErrorRate).toBe(1);
	});

	test("several clips are summed: the error rate over all words, the median and 90th percentile of the offsets' sizes", () => {
		const one = compareWords(REFERENCE, REFERENCE.map((word) => ({ ...word, start: word.start + 0.1, end: word.end })));
		const two = compareWords(transcriptWords("satu dua"), [{ text: "satu", start: 0, end: 1 }]);
		expect(benchSummary([one, two])).toEqual({
			clips: 2, reference: 7, wordErrorRate: 0.1429, timed: 5,
			medianStartOffset: 0.1, medianEndOffset: 0, p90StartOffset: 0.1, p90EndOffset: 0,
		});
		expect(percentile([0.3, -0.1, 0.2, -0.5], 0.5)).toBe(0.2);
		expect(percentile([], 0.5)).toBeNull();
	});
});

describe("the benchmark script", () => {
	const dirs: string[] = [];
	afterAll(async () => { for (const dir of dirs) await rm(dir, { recursive: true, force: true }); });

	test("reads each clip's reference and heard words from a folder and prints the results", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "words-bench-"));
		dirs.push(dir);
		await writeFile(path.join(dir, "a.ref.json"), JSON.stringify(REFERENCE));
		await writeFile(path.join(dir, "a.words.json"), JSON.stringify({ words: REFERENCE.map((word) => ({ ...word, start: word.start + 0.02 })) }));
		await writeFile(path.join(dir, "b.ref.txt"), "satu dua tiga");
		await writeFile(path.join(dir, "b.words.json"), JSON.stringify([{ text: "satu", start: 0, end: 0.5 }, { text: "tiga", start: 0.5, end: 1 }]));
		await writeFile(path.join(dir, "c.words.json"), "[]");
		const run = Bun.spawnSync(["bun", path.join(import.meta.dir, "..", "..", "scripts", "words-bench.ts"), dir, "--errors"], { stdout: "pipe", stderr: "pipe", windowsHide: true });
		expect(run.exitCode).toBe(0);
		expect(run.stderr.toString()).toContain("c: no c.ref.json or c.ref.txt, left out");
		const answer = JSON.parse(run.stdout.toString());
		expect(answer.clips.map(({ name, wordErrorRate }: { name: string; wordErrorRate: number }) => `${name} ${wordErrorRate}`)).toEqual(["a 0", "b 0.3333"]);
		expect(answer.clips[1].errors).toEqual([{ said: "dua", heard: "" }]);
		expect(answer.summary).toMatchObject({ clips: 2, reference: 8, wordErrorRate: 0.125, timed: 5, medianStartOffset: 0.02 });
	});
});
