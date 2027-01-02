// The words in a file of subtitles (.srt or .vtt) that lies beside a recording, for `media.words` with "path". Such a
// file says when a line is said and not when each word is: a word gets a share of its line by how long it is.
import { readFile, stat } from "node:fs/promises";
import { Refusal } from "./refusal.js";

export const SUBTITLES = /\.(?:srt|vtt)$/i;
const LARGEST = 8 * 1024 * 1024;
const CLOCK = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})`;
const TIMES = new RegExp(`^\\s*${CLOCK}\\s*-->\\s*${CLOCK}`);
const second = ([hours = 0, minutes, seconds, rest]) => Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(rest) / 10 ** rest.length;
const round = (x) => Math.round(x * 1000) / 1000;

/** The words of `text` as `[[word, start, end], …]` in seconds, in their order. */
export function wordsIn(text) {
	const out = [];
	for (const block of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
		const lines = block.split("\n");
		const at = lines.findIndex((line) => TIMES.test(line));
		if (at < 0) continue;
		const found = TIMES.exec(lines[at]);
		const [start, end] = [second(found.slice(1, 5)), second(found.slice(5, 9))];
		// Italics, colors, places and who speaks are no words.
		const words = lines.slice(at + 1).join(" ").replace(/<[^>]*>|\{\\[^}]*\}/g, "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
		if (!words.length || !(end > start)) continue;
		const all = words.reduce((sum, word) => sum + word.length + 2, 0);
		let from = start;
		for (const word of words) {
			const to = from + ((end - start) * (word.length + 2)) / all;
			out.push([word, round(from), round(to)]);
			from = to;
		}
	}
	return out.sort((a, b) => a[1] - b[1]);
}

/** The words of the file at `path`, which people know as `name`. */
export async function wordsOfFile(path, name) {
	if (!SUBTITLES.test(path)) throw new Refusal("call", `"${name}" is no file of subtitles: "path" is a .srt or .vtt file. Or send "words", as [["so",0.5,0.8]].`);
	if ((await stat(path)).size > LARGEST) throw new Refusal("call", `"${name}" is too large for subtitles.`);
	const words = wordsIn(await readFile(path, "utf8"));
	if (!words.length) throw new Refusal("call", `There are no lines with times in "${name}".`);
	return words;
}
