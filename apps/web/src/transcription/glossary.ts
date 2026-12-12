// A project's glossary: names, game terms and slang spellings, written once and used when words are
// heard (as a hint to the recogniser) and right after (to fix the spellings it still gets wrong).
// Pure parts, shared by the server, the Captions panel and tests.
//
// One entry per line; lines starting with # are notes:
//   Budi, GTA VI, gokil     terms: a hint for the recogniser, nothing is replaced
//   budi, bu di -> Budi     what is heard on the left becomes the right
//   *gokil, *GTA VI         a * in front marks an emphasis word: captions highlight it wherever it is said
//   bu di -> *Budi          a fix whose written side is one too
import type { SourceWord } from "@/media/words";

export const MAX_GLOSSARY_BYTES = 32 * 1024;
/** At most this many terms and fixes together. */
export const MAX_GLOSSARY_ENTRIES = 500;
/** An entry is at most this long, and what is heard at most this many words. */
export const MAX_ENTRY_LENGTH = 80;
export const MAX_HEARD_WORDS = 6;
/** The part of the recogniser's prompt the terms may take; the script gets the rest. */
export const GLOSSARY_PROMPT_CHARS = 300;

/** What is heard (as compared words: lower case, without punctuation around them) and what it becomes. */
export type GlossaryFix = { heard: string[]; written: string };
export type Glossary = {
	/** Every spelling the glossary names, for the recogniser: plain terms and the right side of fixes. */
	terms: string[];
	fixes: GlossaryFix[];
	/** Keywords (a term or a fix's right side with * in front), as compared words, longest first: captions highlight them. */
	keywords: string[][];
	/** Lines that were left out, numbered from 1, with why. */
	problems: { line: number; reason: string }[];
};

const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
/** A word as fixes compare it: lower case, punctuation around it removed ("Budi," -> "budi"). */
export const compared = (word: string) => word.replace(EDGE, "").toLowerCase();
const splitWords = (text: string) => text.trim().split(/\s+/).filter(Boolean);

export function parseGlossary(text: string | null | undefined): Glossary {
	const glossary: Glossary = { terms: [], fixes: [], keywords: [], problems: [] };
	if (!text) return glossary;
	const terms = new Set<string>();
	const fixes = new Map<string, GlossaryFix>();
	const keywords = new Map<string, string[]>();
	const addTerm = (term: string) => {
		if (![...terms].some((known) => known.toLowerCase() === term.toLowerCase())) terms.add(term);
	};
	/** Whether the term has a word to highlight (a keyword of punctuation only has none). */
	const keywordOf = (term: string) => splitWords(term).map(compared).filter(Boolean);
	/** A term without its keyword mark, whether it had one, and why it cannot be read. */
	const unmark = (term: string): { name: string; keyword: boolean; problem?: string } => {
		const name = term.replace(/^\*+\s*/, "");
		const keyword = name !== term;
		if (keyword && !name) return { name, keyword, problem: "a * needs a word after it: *gokil" };
		if (name.includes("*")) return { name, keyword, problem: "a * goes only in front of a word: *gokil" };
		if (keyword && !keywordOf(name).length) return { name, keyword, problem: "an emphasis word needs a letter or a number" };
		return { name, keyword };
	};
	const addKeyword = (term: string) => {
		const words = keywordOf(term);
		keywords.set(words.join(" "), words);
	};
	const lines = text.replace(/^﻿/, "").split(/\r?\n/);
	for (const [index, raw] of lines.entries()) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const problem = (reason: string) => glossary.problems.push({ line: index + 1, reason });
		if (terms.size + fixes.size >= MAX_GLOSSARY_ENTRIES) {
			problem(`more than ${MAX_GLOSSARY_ENTRIES} entries`);
			continue;
		}
		const arrow = /\s*(?:->|→)\s*/.exec(line);
		if (!arrow) {
			for (const term of line.split(",").map((part) => part.trim()).filter(Boolean)) {
				const { name, keyword, problem: unread } = unmark(term);
				if (unread) problem(unread);
				else if (name.length > MAX_ENTRY_LENGTH) problem(`longer than ${MAX_ENTRY_LENGTH} characters`);
				else {
					addTerm(name);
					if (keyword) addKeyword(name);
				}
			}
			continue;
		}
		const { name: written, keyword, problem: unread } = unmark(splitWords(line.slice(arrow.index + arrow[0].length)).join(" "));
		const heardText = line.slice(0, arrow.index);
		const heardList = heardText.split(",").map((part) => splitWords(part).map(compared)).filter((words) => words.length);
		if (!written || !heardList.length || /->|→/.test(written)) {
			problem("a fix needs what is heard, an arrow, and how it is written: bu di -> Budi");
			continue;
		}
		// "*gokil, bu di -> Budi" would make gokil a misheard Budi: a * marks only how a word is written.
		if (heardText.includes("*")) {
			problem("a * goes on how it is written, not on what is heard: bu di -> *Budi");
			continue;
		}
		if (unread) {
			problem(unread);
			continue;
		}
		if (written.length > MAX_ENTRY_LENGTH) {
			problem(`longer than ${MAX_ENTRY_LENGTH} characters`);
			continue;
		}
		let kept = false;
		for (const heard of heardList) {
			if (heard.some((word) => !word)) problem("what is heard has a word that is only punctuation");
			else if (heard.length > MAX_HEARD_WORDS) problem(`what is heard is more than ${MAX_HEARD_WORDS} words`);
			else {
				// The last line wins for the same heard words.
				fixes.set(heard.join(" "), { heard, written });
				kept = true;
			}
		}
		if (kept) {
			addTerm(written);
			if (keyword) addKeyword(written);
		}
	}
	glossary.terms = [...terms];
	glossary.keywords = [...keywords.values()].sort((a, b) => b.length - a.length);
	// Longer matches first: "bu di" is tried before "bu".
	glossary.fixes = [...fixes.values()].sort((a, b) => b.heard.length - a.heard.length);
	return glossary;
}

/**
 * Which of `words` are part of a keyword (compared as fixes compare words: "Gokil!" is "gokil"), longest
 * keyword first at each word, each word in at most one match.
 */
export function keywordWords({ words, keywords }: { words: readonly string[]; keywords: readonly (readonly string[])[] }): boolean[] {
	const marked = words.map(() => false);
	if (!keywords.length) return marked;
	const plain = words.map(compared);
	for (let at = 0; at < words.length;) {
		const keyword = keywords.find((parts) => parts.every((part, offset) => plain[at + offset] === part));
		if (!keyword) {
			at++;
			continue;
		}
		for (let offset = 0; offset < keyword.length; offset++) marked[at + offset] = true;
		at += keyword.length;
	}
	return marked;
}

/** The terms as a prompt for the recogniser ("Budi, GTA VI, gokil."), within `limit` characters. */
export function glossaryPrompt(terms: readonly string[], limit = GLOSSARY_PROMPT_CHARS): string | undefined {
	let prompt = "";
	for (const term of terms) {
		const next = prompt ? `${prompt}, ${term}` : term;
		if (next.length + 1 > limit) break;
		prompt = next;
	}
	return prompt ? `${prompt}.` : undefined;
}

type Replacement = { at: number; length: number; texts: string[] };

/** Where fixes apply in a list of words: each match once, left to right, longest first at each word. */
function replacements(words: readonly string[], fixes: readonly GlossaryFix[]): Replacement[] {
	if (!fixes.length) return [];
	const plain = words.map(compared);
	const found: Replacement[] = [];
	for (let at = 0; at < words.length;) {
		const fix = fixes.find(({ heard }) => heard.every((word, offset) => plain[at + offset] === word));
		if (!fix) {
			at++;
			continue;
		}
		const length = fix.heard.length;
		const before = /^[^\p{L}\p{N}]*/u.exec(words[at])![0];
		const after = /[^\p{L}\p{N}]*$/u.exec(words[at + length - 1])![0];
		const texts = splitWords(fix.written);
		texts[0] = before + texts[0];
		texts[texts.length - 1] += after;
		found.push({ at, length, texts });
		at += length;
	}
	return found;
}

/**
 * The words with the glossary's fixes applied, and how many words changed. Words keep their times; when
 * a fix joins or splits words ("bu di" -> "Budi"), the new words share the time of the ones replaced.
 */
export function fixWords(words: readonly SourceWord[], fixes: readonly GlossaryFix[]): { words: SourceWord[]; fixed: number } {
	const found = replacements(words.map(({ text }) => text), fixes);
	if (!found.length) return { words: [...words], fixed: 0 };
	const result: SourceWord[] = [];
	let fixed = 0;
	let next = 0;
	for (const { at, length, texts } of found) {
		result.push(...words.slice(next, at));
		const replaced = words.slice(at, at + length);
		if (texts.join(" ") !== replaced.map(({ text }) => text).join(" ")) fixed += length;
		if (texts.length === length) {
			result.push(...replaced.map((word, index) => ({ ...word, text: texts[index] })));
		} else {
			const start = replaced[0].start;
			const span = (replaced[length - 1].end - start) / texts.length;
			const round = (value: number) => Math.round(value * 1000) / 1000;
			texts.forEach((text, index) => result.push({ text, start: round(start + span * index), end: round(start + span * (index + 1)) }));
		}
		next = at + length;
	}
	result.push(...words.slice(next));
	return { words: result, fixed };
}

/**
 * Text with the glossary's fixes applied; the same text when nothing matched. The spaces and line breaks
 * between words stay, except inside a replaced phrase.
 */
export function fixText(text: string, fixes: readonly GlossaryFix[]): string {
	// Words at even places, the spaces around them at odd ones.
	const parts = text.split(/(\s+)/);
	const at = parts.map((part, index) => (index % 2 === 0 && part ? index : -1)).filter((index) => index >= 0);
	const found = replacements(at.map((index) => parts[index]), fixes);
	if (!found.length) return text;
	for (const { at: first, length, texts } of found.reverse()) {
		const from = at[first];
		const to = at[first + length - 1];
		parts.splice(from, to - from + 1, texts.join(" "));
	}
	return parts.join("");
}
