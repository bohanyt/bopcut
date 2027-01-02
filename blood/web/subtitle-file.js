// Captions somebody has as a file, .srt or .vtt: they come on the timeline at the times the file says.
import { send } from "./bridge.js";
import { post } from "./projects.js";
import { textOf } from "./subtitle-text.js";
import { say } from "./words.js";

export const SUBTITLES = [".srt", ".vtt"];
export const isSubtitles = ({ name }) => SUBTITLES.some((ending) => name.toLowerCase().endsWith(ending));

export async function takeSubtitles(file) {
	const text = textOf(new Uint8Array(await file.arrayBuffer()));
	if (!text.includes("-->")) throw Error(say("there are no captions in it", "tidak ada caption di dalamnya"));
	const { captions } = await post("text.import", { text });
	send({ kind: "note", text: say(`${captions} captions from ${file.name}`, `${captions} caption dari ${file.name}`) });
}
