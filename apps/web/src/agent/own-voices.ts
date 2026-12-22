// The voices of a text-to-speech command of the person's own (#1716). `<BOPENCUT_TTS> --list-voices` may answer
// with JSON on its output: `{"voices": [{"id": "id-f1", "name": "Sari"}, "id-m1"], "speed": true}`, or the voices
// alone as an array. Only what it lists is ever passed to it, so a command that knows neither keeps working.
import { runProcess } from "@/retrieval/process";
import { commandFromSetting, type Runner } from "@/retrieval/server";
import type { OwnVoices } from "./voice-options";

/** A command that loads its model for this answer is not waited for longer. */
const LIST_TIMEOUT_MS = 30_000;
const MAX_VOICES = 500;
/** One argument of a command line: no line breaks or other control characters, and not read as an option. */
const VOICE_ID = /^(?!-)[^\p{Cc}]{1,200}$/u;

/** What the command printed as its voices, or null when that is not such an answer. */
export function parseOwnVoices(printed: string): OwnVoices | null {
	// Speech tools like to print a line about their model first.
	const from = printed.search(/^\s*[[{]/m);
	if (from < 0) return null;
	let answer: unknown;
	try {
		answer = JSON.parse(printed.slice(from));
	} catch {
		return null;
	}
	const { voices: listed = [], speed } = Array.isArray(answer) ? { voices: answer as unknown[], speed: false } : (answer as { voices?: unknown; speed?: unknown });
	if (!Array.isArray(listed)) return null;
	const voices = new Map<string, string>();
	for (const entry of listed.slice(0, MAX_VOICES)) {
		const { id, name } = typeof entry === "string" ? { id: entry, name: entry } : ((entry ?? {}) as { id?: unknown; name?: unknown });
		if (typeof id !== "string" || !VOICE_ID.test(id)) return null;
		voices.set(id, typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : id);
	}
	return { voices: [...voices].map(([id, name]) => ({ id, name })), speed: speed === true };
}

const known = new Map<string, OwnVoices>();

/** The voices the command in `setting` offers, and whether it takes a speed; none when it does not say. An answer is kept until the server stops. */
export async function ownVoices(setting: string, signal: AbortSignal, runner: Runner = runProcess): Promise<OwnVoices> {
	const before = known.get(setting);
	if (before) return before;
	const [command, ...args] = commandFromSetting(setting, "");
	const answer = await runner(command, [...args, "--list-voices"], AbortSignal.any([signal, AbortSignal.timeout(LIST_TIMEOUT_MS)]))
		.then(({ stdout }) => parseOwnVoices(stdout), () => null);
	signal.throwIfAborted();
	if (answer) known.set(setting, answer);
	return answer ?? { voices: [], speed: false };
}
