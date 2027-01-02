// The words in a file of subtitles (.srt or .vtt) that lies beside a recording, for `media.words` with "path". Such a
// file says when a line is said and not when each word is: a word gets a share of its line by how long it is.
import { readFile, stat } from "node:fs/promises";
import { textOf } from "../web/subtitle-text.js";
import { Refusal } from "./refusal.js";

export const SUBTITLES = /\.(?:srt|vtt)$/i;
const LARGEST = 8 * 1024 * 1024;
const CLOCK = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})`;
const TIMES = new RegExp(`^\\s*${CLOCK}\\s*-->\\s*${CLOCK}`);
const second = ([hours = 0, minutes, seconds, rest]) => Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(rest) / 10 ** rest.length;
const round = (x) => Math.round(x * 1000) / 1000;

/** A time inside a line, as the captions that a video site heard by itself have them: "<00:00:01.200>". */
const INSIDE = new RegExp(`<${CLOCK}>`);
const SIGNS = { "&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&lrm;": "", "&rlm;": "", "&amp;": "&" };
/** A line without italics, colors, places and who speaks, which are no words. */
const plain = (line, isVtt) => {
	const bare = line.replace(/<[^>]*>|\{\\[^}]*\}/g, "");
	return isVtt ? bare.replace(/&(?:nbsp|lt|gt|lrm|rlm|amp);/g, (sign) => SIGNS[sign]) : bare;
};

/** The words of `text` as `[[word, start, end], …]` in seconds, in their order. */
export function wordsIn(text) {
	const out = [];
	const file = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
	const isVtt = /^\s*WEBVTT/.test(file);
	// Such captions roll: each shows the line before it once more, and a line with a space alone belongs to them.
	const rolls = INSIDE.test(file);
	let before = "";
	for (const block of file.split(rolls ? /\n\n/ : /\n[ \t]*\n/)) {
		const lines = block.split("\n");
		const at = lines.findIndex((line) => TIMES.test(line));
		if (at < 0) continue;
		const found = TIMES.exec(lines[at]);
		const [start, end] = [second(found.slice(1, 5)), second(found.slice(5, 9))];
		const shown = lines.slice(at + 1).filter((line) => plain(line, isVtt).trim());
		const own = rolls && shown.length && plain(shown[0], isVtt).trim() === before ? shown.slice(1) : shown;
		if (shown.length) before = plain(shown.at(-1), isVtt).trim();
		if (!(end > start)) continue;
		// Each part goes to the next time inside the line, and without any there is one.
		const parts = own.join(" ").split(new RegExp(`(?=<${CLOCK.replace(/\((?!\?)/g, "(?:")}>)`));
		const begins = parts.map((part) => (INSIDE.test(part) ? Math.min(end, Math.max(start, second(INSIDE.exec(part).slice(1, 5)))) : start));
		for (const [i, part] of parts.entries()) share(out, plain(part, isVtt), begins[i], begins[i + 1] ?? end);
	}
	return out.sort((a, b) => a[1] - b[1]);
}

/** Gives each word of `text` a share of the time by how long it is. */
function share(out, text, start, end) {
	const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
	if (!(end > start)) return;
	const all = words.reduce((sum, word) => sum + word.length + 2, 0);
	let from = start;
	for (const word of words) {
		const to = from + ((end - start) * (word.length + 2)) / all;
		out.push([word, round(from), round(to)]);
		from = to;
	}
}

/** The words of the file at `path`, which people know as `name`. */
export async function wordsOfFile(path, name) {
	if (!SUBTITLES.test(path)) throw new Refusal("call", `"${name}" is no file of subtitles: "path" is a .srt or .vtt file. Or send "words", as [["so",0.5,0.8]].`);
	if ((await stat(path)).size > LARGEST) throw new Refusal("call", `"${name}" is too large for subtitles.`);
	const words = wordsIn(textOf(await readFile(path)));
	if (!words.length) throw new Refusal("call", `There are no lines with times in "${name}".`);
	return words;
}
