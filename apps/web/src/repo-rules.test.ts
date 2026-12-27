import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { id } from "@/i18n/id";

// Written repo rules that a test can keep instead of a reviewer's memory: the Indonesian glossary
// (docs/glossary-id.md) in the Indonesian UI text, and client code that never loads server-only code.
const repository = path.resolve(import.meta.dir, "../../..");
const source = path.join(repository, "apps", "web", "src");

/** The glossary's rows, by the section they are in: "" for the main table. */
function glossaryRows(): Map<string, [string, string][]> {
	const sections = new Map<string, [string, string][]>();
	let section = "";
	for (const line of readFileSync(path.join(repository, "docs", "glossary-id.md"), "utf8").split(/\r?\n/)) {
		const heading = /^## (.+)$/.exec(line.trim())?.[1];
		if (heading) section = heading.trim();
		const row = /^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/.exec(line.trim());
		if (!row || /^-+$/.test(row[1])) continue;
		const rows = sections.get(section) ?? [];
		rows.push([row[1], row[2]]);
		sections.set(section, rows);
	}
	// Each table's first row is its header.
	for (const rows of sections.values()) rows.shift();
	return sections;
}

/** The words a person reads: without {placeholders}, `code`, file names, paths and links. */
function shownWords(text: string): string {
	return text.replace(/\{[^}]*\}/g, " ").replace(/`[^`]*`/g, " ").replace(/\S*\w[./]\w\S*/g, " ");
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** An English word, alone or plural (a hyphen ends a word: "Track-based" uses Track). */
function usesWord(text: string, word: string): boolean {
	return new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}s?(?![\\p{L}\\p{N}])`, "iu").test(shownWords(text));
}

/** An Indonesian word, alone or with the usual affixes ("dibelah", "membelahnya"; not "sebelah"). */
function usesIndonesianWord(text: string, word: string): boolean {
	const prefix = "(?:di|me|mem|men|meng|ter|ber|pe|pem|per|ke)?";
	const suffix = "(?:kan|an|i|nya)?";
	return new RegExp(`(?<![\\p{L}\\p{N}])${prefix}${escape(word)}${suffix}(?![\\p{L}\\p{N}])`, "iu").test(shownWords(text));
}

test("the Indonesian UI uses the glossary's word where the English one was replaced", () => {
	// A row of paired words ("Undo / Redo") is one row per pair.
	const pairs = (glossaryRows().get("") ?? []).flatMap(([english, indonesian]): [string, string][] => {
		const [englishWords, indonesianWords] = [english.split(" / "), indonesian.split(" / ")];
		return englishWords.length === indonesianWords.length
			? englishWords.map((word, index) => [word, indonesianWords[index]])
			: [[english, indonesian]];
	});
	const replaced = pairs.filter(([english, indonesian]) => english.toLowerCase() !== indonesian.toLowerCase());
	expect(replaced.length).toBeGreaterThan(0);
	const found = Object.entries(id).flatMap(([key, text]) =>
		replaced.filter(([english]) => usesWord(text, english)).map(([english, indonesian]) => `${key}: "${english}" (use "${indonesian}"): ${text}`),
	);
	expect(found).toEqual([]);
});

test("the Indonesian UI leaves out the words the glossary no longer uses", () => {
	const retired = glossaryRows().get("Words not to use") ?? [];
	expect(retired.length).toBeGreaterThan(0);
	expect(["Bagi dua", "di sebelah kiri"].filter((text) => usesIndonesianWord(text, "Belah"))).toEqual([]);
	expect(["Belah", "dibelah", "membelahnya", "membelah-belah"].filter((text) => !usesIndonesianWord(text, "Belah"))).toEqual([]);
	const found = Object.entries(id).flatMap(([key, text]) =>
		retired.filter(([word]) => usesIndonesianWord(text, word)).map(([word, instead]) => `${key}: "${word}" (use "${instead}"): ${text}`),
	);
	expect(found).toEqual([]);
});

/** Every .ts and .tsx file under `dir`, tests left out. */
function codeFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) return entry.name === "node_modules" ? [] : codeFiles(full);
		return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
	});
}

// The supervised runner (retrieval/process) and the hidden browser lower the priority themselves. The others start
// no background work: Blender opened for the person, and questions about the computer.
const STARTS_TOOLS = new Set(["retrieval/process.ts", "retrieval/process-windows.ts", "agent/hidden-browser.ts", "agent/blender-server.ts", "setup/setup-server.ts"]);

test("every tool the server starts gives way to the editor (services/jobs/background)", () => {
	const found = codeFiles(source).flatMap((file) => {
		const name = path.relative(source, file).replaceAll("\\", "/");
		const text = readFileSync(file, "utf8");
		if (STARTS_TOOLS.has(name) || !text.includes("node:child_process")) return [];
		return [...text.matchAll(/(?<!inBackground\()(?<![\w.])(?:spawn|execFile)\(/g)].map(({ index }) => `${name}:${text.slice(0, index).split("\n").length}`);
	});
	expect(found).toEqual([]);
});

// Only a file's own imports are checked: a client file that imports a module which then imports Node
// code is left to the build. Name such a module *-server, or put it under a server/ folder.
const NODE_ONLY = /^(node:|bun:|(fs|fs\/promises|path|path\/posix|os|child_process|crypto|stream|stream\/web|net|http|https|zlib|worker_threads|url|util)$)/;
const SERVER_MODULE = /(^|\/)server(\/|$)|-server$/;

test("every NEXT_PUBLIC_ name the editor reads is in .env.example: the launcher ignores any other in a person's env files", () => {
	const listed = new Set(readFileSync(path.join(repository, "apps", "web", ".env.example"), "utf8").match(/^NEXT_PUBLIC_\w+/gm));
	// The build sets this one itself.
	listed.add("NEXT_PUBLIC_BOPCUT_VERSION");
	const files = readdirSync(source, { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
	const read = files.flatMap((name) => readFileSync(path.join(source, name), "utf8").match(/\bNEXT_PUBLIC_\w+/g) ?? []);
	expect(read).toContain("NEXT_PUBLIC_SITE_URL");
	expect([...new Set(read)].filter((name) => !listed.has(name))).toEqual([]);
});

test("browser code ('use client') loads no Node-only or server modules (a type import is fine)", () => {
	const found: string[] = [];
	for (const file of codeFiles(source)) {
		const text = readFileSync(file, "utf8");
		if (!/^(?:\s*\/\/[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*["']use client["']/.test(text)) continue;
		const imports = [
			...text.matchAll(/^\s*(import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm),
		].map((match) => ({ typeOnly: Boolean(match[2]), specifier: match[3] }));
		const dynamic = [...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((match) => ({ typeOnly: false, specifier: match[1] }));
		for (const { typeOnly, specifier } of [...imports, ...dynamic]) {
			if (typeOnly) continue;
			if (NODE_ONLY.test(specifier) || SERVER_MODULE.test(specifier)) found.push(`${path.relative(source, file)}: ${specifier}`);
		}
	}
	expect(found).toEqual([]);
});
