// A search of one recording's words for an agent (#1725): the hits the person sees in Find moments, each with a
// line before and after, so a long recording is searched without being read whole.
import { searchIndex, searchWords, type Hit } from "@/media/find-moments/search";
import { wordLines, type WordLine } from "@/media/find-moments/lines";
import type { SourceWord } from "@/media/words";
import { interval, MAX_CONTENT_BYTES, readOn, startsIn, type TranscriptRange } from "./packed-transcript";

/** At most this many matches come back at once. */
export const MAX_MATCHES = 40;

/** Words `first` to `last` of a line, with the matches on it in brackets behind their seconds. */
function lineText(words: readonly SourceWord[], line: WordLine, hits: readonly Hit[]): string {
	const marks: Hit[] = [];
	for (const hit of hits) {
		const first = Math.max(hit.first, line.first), last = Math.min(hit.last, line.last), before = marks.at(-1);
		if (last < first) continue;
		if (before && first <= before.last) before.last = Math.max(before.last, last);
		else marks.push({ first, last });
	}
	const parts: string[] = [];
	for (let at = line.first; at <= line.last; at++) {
		const word = words[at].text.replace(/\s+/g, " ").trim();
		if (!word) continue;
		const mark = marks.find(({ first, last }) => at >= first && at <= last);
		parts.push((mark?.first === at ? `[${interval(words[mark.first].start, words[mark.last].end)} ` : "") + word + (mark?.last === at ? "]" : ""));
	}
	return `${marks.length ? "> " : ""}${interval(line.start, line.end)} ${parts.join(" ")}`;
}

/** Where `query` is said in a recording, as text of a bounded size; exact matches before ones that only look alike. */
export function packMatches({ name, words: known, query, end, from = 0, to = end }: {
	name: string; words: readonly SourceWord[]; query: string; end: number;
} & TranscriptRange): string {
	const words = known.filter(({ start }) => startsIn(start, { from, to }));
	const lines = wordLines(words);
	const { exact, similar } = searchWords(searchIndex(words), query);
	const out = [
		"# source seconds | known words. \">\": a match is on this line, in brackets behind its own seconds. \"--\": lines left out.",
		`#1 ${interval(from, Math.min(to, end))} ${name} | find "${query.replace(/\s+/g, " ").trim()}": ${exact.length} exact, ${similar.length} that only look alike`,
	];
	const encoder = new TextEncoder();
	let size = encoder.encode(out.join("\n")).length + 1;
	const lineOf = (word: number) => lines.findIndex((line) => line.last >= word);
	/** Adds the first `most` of `hits`, and gives back the first one left out. */
	const add = (hits: readonly Hit[], most: number): Hit | undefined => {
		let shown = -2;
		for (const [index, hit] of hits.entries()) {
			if (index >= most) return hit;
			const until = Math.min(lines.length - 1, lineOf(hit.last) + 1);
			const block: string[] = [];
			let next = Math.max(0, lineOf(hit.first) - 1, shown + 1);
			if (next <= until && shown >= 0 && next > shown + 1) block.push("--");
			for (; next <= until; next++) block.push(lineText(words, lines[next], hits));
			const bytes = block.reduce((sum, line) => sum + encoder.encode(line).length + 1, 0);
			if (size + bytes >= MAX_CONTENT_BYTES) return hit;
			size += bytes;
			out.push(...block);
			shown = Math.max(shown, until);
		}
	};
	const left = add(exact, MAX_MATCHES);
	if (left) out.push(`# ${exact.indexOf(left)} of ${exact.length} exact matches shown. ${readOn(words[left.first].start)}`);
	else if (similar.length && exact.length < MAX_MATCHES) {
		out.push("# These only look alike:");
		const more = add(similar, MAX_MATCHES - exact.length);
		if (more) out.push(`# ${similar.indexOf(more)} of ${similar.length} that look alike shown. ${readOn(words[more.first].start)}`);
	}
	if (!exact.length && !similar.length) out.push(words.length ? "# No match, also not with another spelling or a typing mistake." : "# No words stored for this part.");
	return out.join("\n") + "\n";
}
