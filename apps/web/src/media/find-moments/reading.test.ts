import { describe, expect, test } from "bun:test";
import { sourceTranscript } from "@/agent/packed-transcript";
import type { SourceWord } from "@/media/words";
import { rowAt, rowOfWord, rowsOf, wordLines } from "./lines";
import { foldWord, type Hit, searchIndex, searchWords } from "./search";
import { moveEnd, partOfWords, wordsInPart } from "./selection";

/** Words said one after another: each takes 0.3 s with 0.1 s after it; a number is a pause of that many seconds. */
function said(...parts: (string | number)[]): SourceWord[] {
	const words: SourceWord[] = [];
	let at = 0;
	for (const part of parts) {
		if (typeof part === "number") at += part;
		else for (const text of part.split(" ")) {
			words.push({ text, start: at, end: at + 0.3 });
			at += 0.4;
		}
	}
	return words;
}

describe("the lines of a recording (#1725)", () => {
	const speech = said("eh itu suara apa", 1, "jangan ke situ dulu lari lari lari", 14, Array.from({ length: 60 }, (_, i) => `kata${i}`).join(" "));

	test("are the lines an agent reads, with the same times", () => {
		const odd: SourceWord[] = [
			{ text: "halo", start: 0, end: 2 }, { text: "ya", start: 1, end: 1.4 }, { text: " ", start: 1.5, end: 1.6 },
			{ text: "x".repeat(200), start: 2.1, end: 2.6 }, { text: "akhir", start: 3.1, end: 3.4 },
		];
		for (const words of [speech, odd, []]) {
			const lines = wordLines(words).map((line) => [line.start, line.end]);
			expect(lines).toEqual(sourceTranscript({ id: "m", name: "m", words } as never).phrases.map(({ sourceStart, sourceEnd }) => [sourceStart, sourceEnd]));
		}
	});

	test("show a long stretch without words, and find the row at a time or with a word", () => {
		const rows = rowsOf(wordLines(speech), 100);
		expect(rows.map(({ kind }) => kind)).toEqual(["line", "line", "quiet", "line", "line", "line", "quiet"]);
		expect(rows[2]).toMatchObject({ start: speech[10].end, end: speech[11].start });
		expect(rows[6].end).toBe(100);
		expect(rowAt(rows, 0)).toBe(0);
		expect(rowAt(rows, speech[10].end + 1)).toBe(2);
		expect(rowAt(rows, 1e6)).toBe(6);
		expect(rowOfWord(rows, 5)).toBe(1);
		expect(rowsOf([], 100)).toEqual([]);
	});
});

describe("searching what was said (#1725)", () => {
	const found = (words: SourceWord[], query: string) => {
		const { exact, similar } = searchWords(searchIndex(words), query);
		const text = ({ first, last }: Hit) => words.slice(first, last + 1).map((word) => word.text).join(" ");
		return { exact: exact.map(text), similar: similar.map(text) };
	};

	test("reads past case, accents, punctuation and drawn-out letters", () => {
		expect(["Gilaaa!", "wkwkwkwk", "Café,", "..."].map(foldWord)).toEqual(["gila", "wkwk", "cafe", ""]);
		const words = said("Gilaaa, itu suara APA? wkwkwk");
		expect(found(words, "gila itu").exact).toEqual(["Gilaaa, itu"]);
		expect(found(words, "wkwk").exact).toEqual(["wkwkwk"]);
		expect(found(words, "  ")).toEqual({ exact: [], similar: [] });
	});

	test("knows the spellings of spoken Indonesian, and a word still being typed", () => {
		const words = said("aku nggak mau udah capek");
		expect(found(words, "gak mau").exact).toEqual(["nggak mau"]);
		expect(found(words, "sudah cap").exact).toEqual(["udah capek"]);
		// Only the last word may be unfinished.
		expect(found(words, "ma udah").exact).toEqual([]);
	});

	test("keeps what only looks alike apart: other spaces, or a letter off in a longer word", () => {
		const words = said("ayo ma bar sama temen lari");
		expect(found(words, "mabar")).toEqual({ exact: [], similar: ["ma bar"] });
		expect(found(words, "winda sama").exact).toEqual([]);
		expect(found(words, "sama teman")).toEqual({ exact: [], similar: ["sama temen"] });
		// In a short word everything would look alike.
		expect(found(words, "lori")).toEqual({ exact: [], similar: [] });
	});

	test("finds a word inside a stored one that holds several", () => {
		const words: SourceWord[] = [{ text: "eh itu suara apa", start: 0, end: 2 }, { text: "lari", start: 2, end: 3 }];
		expect(found(words, "apa lari").exact).toEqual(["eh itu suara apa lari"]);
	});
});

describe("choosing words (#1725)", () => {
	const words: SourceWord[] = [
		{ text: "satu", start: 0.1, end: 0.5 }, { text: "dua", start: 0.6, end: 1 }, { text: "tiga", start: 2, end: 2.4 }, { text: "empat", start: 2.4, end: 3 },
	];

	test("plays them whole with a little air, never more than half the pause beside them", () => {
		expect(partOfWords(words, { first: 1, last: 1 }, 10)).toEqual({ in: expect.closeTo(0.55, 5), out: expect.closeTo(1.25, 5) });
		expect(partOfWords(words, { first: 2, last: 2 }, 10)).toEqual({ in: expect.closeTo(1.85, 5), out: 2.4 });
		// The first and the last word of the file.
		expect(partOfWords(words, { first: 0, last: 3 }, 3.1)).toEqual({ in: expect.closeTo(0.05, 5), out: expect.closeTo(3.05, 5) });
	});

	test("the words of a part are those it was made of; an end moves by a word", () => {
		for (const range of [{ first: 0, last: 0 }, { first: 1, last: 2 }, { first: 0, last: 3 }]) {
			expect(wordsInPart(words, partOfWords(words, range, 10))).toEqual(range);
		}
		expect(wordsInPart(words, { in: 1.1, out: 1.9 })).toBeNull();
		expect(wordsInPart(words, { in: 0, out: null })).toBeNull();
		expect(moveEnd(words, { first: 1, last: 2 }, "start", -1)).toEqual({ first: 0, last: 2 });
		expect(moveEnd(words, { first: 0, last: 2 }, "start", -1)).toBeNull();
		expect(moveEnd(words, { first: 1, last: 1 }, "end", -1)).toBeNull();
	});
});
