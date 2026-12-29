// The voice of a clip apart from what plays under it (sound/README.md, "The voice apart"). The server does it and that
// takes a while, so it goes on beside the editor (runs.js).
import { send } from "./bridge.js";
import { post } from "./projects.js";
import { makeRuns } from "./runs.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });
let runs = null;

/** Carries out an answer with `"needs":["parts"]`: has them made, and sends the message again with them. */
export async function separateFor(got) {
	const { send: message, ...asked } = got;
	const { v: _v, do: name, mode: _m, ...fields } = message;
	runs ??= makeRuns("separate", () => say("Separate voice", "Pisahkan suara"));
	// Each clip once at a time.
	const key = `${got.media} ${got.clips[0] ?? ""}`;
	if (runs.has(key)) return note(say("This one is being separated already.", "Yang ini sedang dipisahkan."));
	const { stopped, fields: more } = await runs.work({ key, named: got.name ?? got.clips[0] ?? got.media, name, fields, asked });
	if (stopped) note(say("Stopped.", "Dihentikan."));
	if (!more) return;
	await post(name, { ...fields, parts: more.parts });
	note(say("The voice and the background are on their own tracks.", "Suara dan latarnya ada di track sendiri-sendiri."));
}
