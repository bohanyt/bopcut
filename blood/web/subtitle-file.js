// Captions somebody has as a file, .srt or .vtt: they come on the timeline at the times the file says.
import { send } from "./bridge.js";
import { post } from "./projects.js";
import { say } from "./words.js";

export const SUBTITLES = [".srt", ".vtt"];
export const isSubtitles = ({ name }) => SUBTITLES.some((ending) => name.toLowerCase().endsWith(ending));

/** Older programs write such a file in the letters of Windows, or with two bytes for each. */
export function textOf(bytes) {
	const [one, two] = bytes;
	if (one === 0xff && two === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
	if (one === 0xfe && two === 0xff) return new TextDecoder("utf-16be").decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

export async function takeSubtitles(file) {
	const text = textOf(new Uint8Array(await file.arrayBuffer()));
	if (!text.includes("-->")) throw Error(say("there are no captions in it", "tidak ada caption di dalamnya"));
	const { captions } = await post("text.import", { text });
	send({ kind: "note", text: say(`${captions} captions from ${file.name}`, `${captions} caption dari ${file.name}`) });
}
