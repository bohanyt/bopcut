import { describe, expect, test } from "bun:test";
import { searchIndex, searchWords } from "@/media/find-moments/search";
import { packTranscript, sourceTranscript, type TranscriptClip } from "./packed-transcript";
import { MAX_MATCHES, packMatches } from "./transcript-find";

const bytes = (value: string) => new TextEncoder().encode(value).length;
/** A long recording: a numbered word every 0.35 s, with a pause after every 40. */
const many = Array.from({ length: 9000 }, (_, i) => ({ text: `kata${i}`, start: i * 0.35 + Math.floor(i / 40) * 1.3, end: i * 0.35 + Math.floor(i / 40) * 1.3 + 0.3 }));
const long = { id: "a", name: "siaran.mp4", duration: 4000, words: many };
const read = (from: number | undefined, to?: number) => { const clip = sourceTranscript(long); return packTranscript([clip], "source", clip.end, { from, to }); };
const said = (value: string) => value.split("\n").filter((line) => !line.startsWith("#")).flatMap((line) => line.match(/kata\d+/g) ?? []);
const next = (value: string) => { const at = value.match(/Read on with from=([\d.]+)\./); return at ? Number(at[1]) : undefined; };

describe("a part of a transcript", () => {
	test("reading on from where an answer was cut gives every word exactly once", () => {
		const words: string[] = [];
		let from: number | undefined, answers = 0;
		do {
			const answer = read(from);
			expect(bytes(answer)).toBeLessThan(19_500);
			words.push(...said(answer));
			from = next(answer);
			answers++;
		} while (from !== undefined && answers < 50);
		expect(answers).toBeGreaterThan(3);
		expect(words).toEqual(many.map(({ text }) => text));
	});

	test("a range holds the words that start in it, with their true times, and says where nothing was said", () => {
		// kata100 starts at 35 + 2.6 = 37.6; the range starts inside the word before it and ends inside kata103.
		const answer = read(37.4, 38.7);
		expect(said(answer)).toEqual(["kata100", "kata101", "kata102", "kata103"]);
		expect(answer).toContain("37.6-38.95 +0.2 #1 kata100");
		expect(answer).not.toContain("Truncated");
		const quiet = read(3990, 4000);
		expect(said(quiet)).toEqual([]);
		expect(quiet).toContain("# No known words 3990-4000");
	});

	test("on a timeline a part keeps the clips' numbers, and no one's words are lost where it was cut", () => {
		const talk = (name: string, offset: number) => many.slice(0, 2500).map((word) => ({ text: `${name}${word.text.slice(4)} and some more`, start: word.start + offset, end: word.end + offset }));
		const clips: TranscriptClip[] = [["short", "x", 0], ["A", "a", 5], ["B", "b", 5.2]].map(([name, letter, offset]) => ({
			...sourceTranscript({ id: String(name), name: `${name}.mp4`, duration: name === "short" ? 4 : 1200, words: name === "short" ? [] : talk(String(letter), Number(offset)) }),
		}));
		const heard = new Set<string>();
		let from: number | undefined, answers = 0;
		do {
			const answer = packTranscript(clips, "timeline", 1200, { from });
			if (from) expect(answer).not.toContain("short.mp4");
			expect(answer).toContain("#3 0-1200");
			for (const word of answer.match(/\b[ab]\d+\b/g) ?? []) heard.add(word);
			from = next(answer);
			answers++;
		} while (from !== undefined && answers < 50);
		expect(answers).toBeGreaterThan(2);
		expect(heard.size).toBe(5000);
	});
});

describe("finding words for an agent", () => {
	const speech = (text: string, start = 0) => text.split(" ").map((word, i) => ({ text: word, start: start + i * 0.5, end: start + i * 0.5 + 0.4 }));
	const words = [...speech("halo semua apa cerita"), ...speech("ayo mabar dulu gaes", 10), ...speech("siapa yang menang tadi", 20), ...speech("kita mulai ma bar lagi", 30), ...speech("sudah dulu ya", 40), ...speech("sampai jumpa", 50)];
	const find = (query: string, range = {}) => packMatches({ name: "siaran.mp4", words, query, end: 60, ...range });

	test("a match comes with its own seconds and the lines around it; one that only looks alike comes after", () => {
		const answer = find("Mabar!").split("\n");
		expect(answer[1]).toBe('#1 0-60 siaran.mp4 | find "Mabar!": 1 exact, 1 that only look alike');
		expect(answer.slice(2)).toEqual([
			"0-1.9 halo semua apa cerita", "> 10-11.9 ayo [10.5-10.9 mabar] dulu gaes", "20-21.9 siapa yang menang tadi",
			"# These only look alike:",
			"20-21.9 siapa yang menang tadi", "> 30-32.4 kita mulai [31-31.9 ma bar] lagi", "40-41.4 sudah dulu ya", "",
		]);
	});

	test("lines between two matches are printed once, and left-out ones are marked", () => {
		const answer = find("dulu").split("\n").slice(2, -1);
		expect(answer).toEqual(["0-1.9 halo semua apa cerita", "> 10-11.9 ayo mabar [11-11.4 dulu] gaes", "20-21.9 siapa yang menang tadi",
			"30-32.4 kita mulai ma bar lagi", "> 40-41.4 sudah [40.5-40.9 dulu] ya", "50-50.9 sampai jumpa"]);
		const far = packMatches({ name: "a", words: [...words, ...speech("x y", 60), ...speech("mabar", 70)], query: "mabar", end: 80 });
		expect(far).toContain("21.9 siapa yang menang tadi\n--\n60-60.9 x y\n> 70-70.4 [70-70.4 mabar]");
	});

	test("a part of the recording, no match, and no words are said", () => {
		expect(find("mabar", { from: 20 })).toContain('find "mabar": 0 exact, 1 that only look alike');
		expect(find("sepeda")).toContain("# No match");
		expect(packMatches({ name: "a", words: [], query: "apa", end: 10 })).toContain("# No words stored");
	});

	test("too many matches stop at the limits, and reading on finds the rest", () => {
		const spoken = many.map((word, i) => (i % 50 === 7 ? { ...word, text: "gol" } : word));
		const all = searchWords(searchIndex(spoken), "gol").exact.map(({ first }) => spoken[first].start.toFixed(2));
		const found: string[] = [];
		let from: number | undefined, answers = 0;
		do {
			const answer = packMatches({ name: "a", words: spoken, query: "gol", end: 4000, from });
			expect(bytes(answer)).toBeLessThan(19_500);
			const here = [...answer.matchAll(/\[([\d.]+)-[\d.]+ gol\]/g)].map((match) => Number(match[1]).toFixed(2));
			from = next(answer);
			// A line after the last match shown can hold the next one already.
			found.push(...here.filter((start) => from === undefined || Number(start) < from - 0.01));
			expect(here.length).toBeLessThanOrEqual(MAX_MATCHES + 2);
			answers++;
		} while (from !== undefined && answers < 50);
		expect(all.length).toBe(180);
		expect(found).toEqual(all);
	});
});
