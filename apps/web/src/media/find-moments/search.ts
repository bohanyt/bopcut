// Searching what was said in a recording (#1725): exact hits first, and hits that only look alike kept apart.
// Pure, so an agent's tool can search the same way.
import type { SourceWord } from "@/media/words";

/** Words `first` to `last` of the recording. */
export type Hit = { first: number; last: number };
export type SearchIndex = { plain: string[]; same: string[]; word: number[] };

/** Spellings of one word in spoken Indonesian. */
const SPELLINGS = [
	["nggak", "enggak", "engga", "ngga", "gak", "ga"],
	["udah", "sudah", "dah", "udh"],
	["aja", "saja", "aj"],
	["gue", "gua", "gw"],
	["lu", "lo", "elo", "elu"],
	["banget", "bgt"],
	["kayak", "kaya", "kyk"],
	["gimana", "bagaimana", "gmn"],
	["tapi", "tp", "tetapi"],
	["sama", "ama"],
];

/** Lower case, without accents and punctuation; a drawn-out letter or laugh counts once ("Gilaaa!" = "gila"). */
export function foldWord(text: string): string {
	return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
		.replace(/(\p{L})\1+/gu, "$1").replace(/(\p{L}{2})\1{2,}/gu, "$1$1");
}

const SAME_AS = new Map(SPELLINGS.flatMap((group) => group.map((spelling) => [foldWord(spelling), foldWord(group[0])] as const)));
const sameAs = (folded: string) => SAME_AS.get(folded) ?? folded;

/** A stored word can hold several (captions made elsewhere): each is found by itself. */
export function searchIndex(words: readonly SourceWord[]): SearchIndex {
	const index: SearchIndex = { plain: [], same: [], word: [] };
	words.forEach(({ text }, word) => {
		for (const part of text.split(/\s+/)) {
			const plain = foldWord(part);
			if (!plain) continue;
			index.plain.push(plain);
			index.same.push(sameAs(plain));
			index.word.push(word);
		}
	});
	return index;
}

/** Letters to change, add or drop to make `b` of `a`, or `limit` + 1 when it is more than `limit`. */
function changes(a: string, b: string, limit: number): number {
	if (Math.abs(a.length - b.length) > limit) return limit + 1;
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		if (Math.min(...next) > limit) return limit + 1;
		row = next;
	}
	return row[b.length];
}
/** How many letters of a searched word may differ: none in a short one, or everything would look alike. */
const mayDiffer = (length: number) => (length >= 8 ? 2 : length >= 5 ? 1 : 0);
/** Searched with other spaces ("ma bar" for "mabar") from this many letters on. */
const MIN_JOINED = 4;

/**
 * Where `query` is said. `exact`: its words in a row, the last one perhaps unfinished (as it is typed).
 * `similar`: the same letters with other spaces, or words one or two letters off; never ones in `exact`.
 */
export function searchWords(index: SearchIndex, query: string): { exact: Hit[]; similar: Hit[] } {
	const asked = query.split(/\s+/).map(foldWord).filter(Boolean);
	if (!asked.length) return { exact: [], similar: [] };
	const { plain, same, word } = index;
	const askedSame = asked.map(sameAs), joined = asked.join("");
	const near = asked.map((text) => {
		const limit = mayDiffer(text.length), known = new Map<string, boolean>();
		return (heard: string) => {
			if (limit === 0) return false;
			let alike = known.get(heard);
			if (alike === undefined) known.set(heard, alike = changes(text, heard, limit) <= limit);
			return alike;
		};
	});
	const exact: Hit[] = [], similar: Hit[] = [];
	const last = asked.length - 1;
	for (let at = 0; at < plain.length; at++) {
		let isExact = at + last < plain.length, isNear = isExact;
		for (let i = 0; i <= last && isNear; i++) {
			const fits = same[at + i] === askedSame[i] || (i === last && plain[at + i].startsWith(asked[i]));
			if (!fits) {
				isExact = false;
				isNear = near[i](plain[at + i]);
			}
		}
		if (isExact) {
			exact.push({ first: word[at], last: word[at + last] });
			continue;
		}
		if (isNear) {
			similar.push({ first: word[at], last: word[at + last] });
			continue;
		}
		if (joined.length < MIN_JOINED || !joined.startsWith(plain[at])) continue;
		let end = at, letters = plain[at];
		while (letters.length < joined.length && end + 1 < plain.length && joined.startsWith(letters + plain[end + 1])) letters += plain[++end];
		if (letters === joined) similar.push({ first: word[at], last: word[end] });
	}
	return { exact, similar };
}
