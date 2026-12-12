import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fixText, fixWords, glossaryPrompt, keywordWords, MAX_GLOSSARY_BYTES, parseGlossary } from "./glossary";
import { glossaryFile, handleGlossaryGet, handleGlossaryPost, readGlossary } from "./glossary-server";

const GLOSSARY = [
	"# Names and terms",
	"Budi, GTA VI, gokil",
	"budi, bu di -> Budi",
	"rok star -> Rockstar",
	"gg → good game",
	"",
	"-> nothing heard",
	"heard only ->",
].join("\n");

describe("reading a glossary", () => {
	test("plain lines are terms, arrows are fixes, notes and broken lines are left out", () => {
		const glossary = parseGlossary(GLOSSARY);
		expect(glossary.terms).toEqual(["Budi", "GTA VI", "gokil", "Rockstar", "good game"]);
		// Longer heard first, so "bu di" is tried before a one-word fix could take "bu".
		expect(glossary.fixes).toEqual([
			{ heard: ["bu", "di"], written: "Budi" },
			{ heard: ["rok", "star"], written: "Rockstar" },
			{ heard: ["budi"], written: "Budi" },
			{ heard: ["gg"], written: "good game" },
		]);
		expect(glossary.problems.map(({ line }) => line)).toEqual([7, 8]);
		expect(parseGlossary(null)).toEqual({ terms: [], fixes: [], keywords: [], problems: [] });
	});

	test("a term is named once whatever its case, and the last fix for the same words wins", () => {
		const glossary = parseGlossary("Budi\nBUDI\nbudy -> Budy\nBudy -> Budi");
		expect(glossary.terms).toEqual(["Budi", "Budy"]);
		expect(glossary.fixes).toEqual([{ heard: ["budy"], written: "Budi" }]);
	});

	test("a * in front of a term or a fix's right side marks a keyword, longest first; the * is not part of the spelling", () => {
		const glossary = parseGlossary("*gokil, Budi\nbu di -> *Budi\n*GTA  VI\n*\nrok star -> *\n* Wow!");
		expect(glossary.terms).toEqual(["gokil", "Budi", "GTA  VI", "Wow!"]);
		expect(glossary.fixes).toEqual([{ heard: ["bu", "di"], written: "Budi" }]);
		expect(glossary.keywords).toEqual([["gta", "vi"], ["gokil"], ["budi"], ["wow"]]);
		expect(glossary.problems.map(({ line, reason }) => [line, reason.slice(0, 14)])).toEqual([[4, "a * needs a wo"], [5, "a fix needs wh"]]);
		expect(fixText("bu di", glossary.fixes)).toBe("Budi");
	});

	test("a * anywhere but in front of a written word leaves the line out, so a heard word is never fixed by mistake", () => {
		const glossary = parseGlossary(["*gokil, bu di -> Budi", "*bu di -> Budi", "bu di -> *Budi*", "*gokil*", "GTA *VI", "*!!!", "**wow"].join("\n"));
		expect(glossary.fixes).toEqual([]);
		expect(fixText("gokil banget", glossary.fixes)).toBe("gokil banget");
		expect(glossary.terms).toEqual(["wow"]);
		expect(glossary.keywords).toEqual([["wow"]]);
		expect(glossary.problems.map(({ line, reason }) => [line, reason.slice(0, 22)])).toEqual([
			[1, "a * goes on how it is "], [2, "a * goes on how it is "], [3, "a * goes only in front"],
			[4, "a * goes only in front"], [5, "a * goes only in front"], [6, "an emphasis word needs"],
		]);
	});

	test("keyword words are found as fixes compare words, longest keyword first, each word once", () => {
		const keywords = parseGlossary("*gta, *GTA VI, *gokil").keywords;
		expect(keywordWords({ words: ["Main", "GTA", "VI!", "gokil,", "gta", "gokilnya"], keywords })).toEqual([false, true, true, true, true, false]);
		expect(keywordWords({ words: ["gokil"], keywords: [] })).toEqual([false]);
		// "VI" belongs to "GTA VI", so "VI gokil" cannot start there.
		expect(keywordWords({ words: ["GTA", "VI", "gokil"], keywords: parseGlossary("*GTA VI, *vi gokil").keywords })).toEqual([true, true, false]);
	});

	test("overlong entries and heard phrases are left out with a reason", () => {
		const glossary = parseGlossary(`${"x".repeat(81)}\na b c d e f g -> H\nok -> ${"y".repeat(81)}\n... -> dots`);
		expect(glossary.terms).toEqual([]);
		expect(glossary.problems.map(({ line, reason }) => `${line}: ${reason}`)).toEqual([
			"1: longer than 80 characters",
			"2: what is heard is more than 6 words",
			"3: longer than 80 characters",
			"4: what is heard has a word that is only punctuation",
		]);
	});

	test("the terms make a short prompt that stops before the limit", () => {
		expect(glossaryPrompt(["Budi", "GTA VI", "gokil"])).toBe("Budi, GTA VI, gokil.");
		expect(glossaryPrompt(["Budi", "GTA VI", "gokil"], 14)).toBe("Budi, GTA VI.");
		expect(glossaryPrompt([])).toBeUndefined();
	});
});

describe("fixing what was heard", () => {
	const { fixes } = parseGlossary(GLOSSARY);

	test("words keep their times and the punctuation around them; joined words share their span", () => {
		const words = [
			{ text: "kata", start: 0, end: 0.3 },
			{ text: "(bu", start: 0.3, end: 0.5 },
			{ text: "di),", start: 0.5, end: 0.9 },
			{ text: "BUDI!", start: 1, end: 1.4 },
			{ text: "gg", start: 1.5, end: 2.1 },
			{ text: "bus", start: 2.2, end: 2.5 },
		];
		expect(fixWords(words, fixes)).toEqual({
			words: [
				{ text: "kata", start: 0, end: 0.3 },
				{ text: "(Budi),", start: 0.3, end: 0.9 },
				{ text: "Budi!", start: 1, end: 1.4 },
				{ text: "good", start: 1.5, end: 1.8 },
				{ text: "game", start: 1.8, end: 2.1 },
				{ text: "bus", start: 2.2, end: 2.5 },
			],
			fixed: 4,
		});
		// A word already written right is not counted.
		expect(fixWords([{ text: "Budi", start: 0, end: 1 }], fixes).fixed).toBe(0);
		expect(fixWords(words, [])).toEqual({ words, fixed: 0 });
	});

	test("a line of caption text is fixed the same way, and left alone when nothing matches", () => {
		expect(fixText("main bareng rok star, gg  bro", fixes)).toBe("main bareng Rockstar, good game  bro");
		// Line breaks of a caption stay where they were.
		expect(fixText(" bu\ndi\nketemu BUDI\n", fixes)).toBe(" Budi\nketemu Budi\n");
		expect(fixText("nothing  to   fix", fixes)).toBe("nothing  to   fix");
	});
});

describe("the glossary file", () => {
	const dirs: string[] = [];
	afterAll(async () => { for (const dir of dirs) await rm(dir, { recursive: true, force: true }); });
	const workspace = async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "glossary-"));
		dirs.push(dir);
		return dir;
	};
	const url = (projectId: string) => `http://127.0.0.1/api/agent/glossary?projectId=${projectId}`;

	test("is saved in the workspace, read back with what it holds, and removed when emptied", async () => {
		const dir = await workspace();
		expect(await (await handleGlossaryGet(new Request(url("p1")), dir)).json()).toEqual({ text: null, terms: 0, fixes: 0, keywords: 0, problems: [] });
		const saved = await handleGlossaryPost(new Request(url("p1"), { method: "POST", body: `${GLOSSARY}\n*gokil` }), dir);
		expect(await saved.json()).toEqual({ ok: true, terms: 5, fixes: 4, keywords: 1, problems: [
			{ line: 7, reason: expect.any(String) }, { line: 8, reason: expect.any(String) },
		] });
		expect(await readFile(glossaryFile(dir, "p1"), "utf8")).toBe(`${GLOSSARY}\n*gokil`);
		expect(await (await handleGlossaryGet(new Request(url("p1")), dir)).json()).toMatchObject({ text: `${GLOSSARY}\n*gokil`, terms: 5, fixes: 4, keywords: 1 });

		await handleGlossaryPost(new Request(url("p1"), { method: "POST", body: "  \n" }), dir);
		expect(await readGlossary(dir, "p1")).toBeNull();
	});

	test("refuses a bad project ID and a glossary over the limit", async () => {
		const dir = await workspace();
		expect((await handleGlossaryGet(new Request(url("..%2Fx")), dir)).status).toBe(400);
		expect((await handleGlossaryPost(new Request(url("../x"), { method: "POST", body: "Budi" }), dir)).status).toBe(400);
		const large = await handleGlossaryPost(new Request(url("p1"), { method: "POST", body: "x".repeat(MAX_GLOSSARY_BYTES + 1) }), dir);
		expect(large.status).toBe(413);
		expect(await readGlossary(dir, "p1")).toBeNull();
	});
});
