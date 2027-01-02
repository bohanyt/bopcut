// Takes the voice of a recording apart from the music or the game under it: two WAV files as long as the part that was
// asked for, which add up to it. It is worked out here (voice-apart.js), or by a program of the person's own.
//
// The setting BLOOD_SEPARATE names that program, a path or a command line with quoted parts; BOPENCUT_SEPARATE, the name
// the editor before this one gave it, counts too. It is called as
//
//   PROGRAM --in IN.wav --voice VOICE.wav --background BACKGROUND.wav
//
// and writes both files, each as long as the first. It is used each time once it is set, and needs no words.
import { copyFile, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffprobe } from "./files.js";
import { commandOf, run } from "./matte-http.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";
import { inThread } from "./thread.js";

const work = new URL("./separate-worker.js", import.meta.url);

/** The most seconds at once, and how long a program may take for them, in milliseconds. */
export const LONGEST = 10800;
const PATIENCE = 1_800_000;
/** It takes much less than the sound lasts; a slow computer may take as long. */
const OWN_PATIENCE = 14_400_000;
/** How much longer or shorter than the sound a part can be, in seconds. */
const OFF = 0.1;

export const ownSeparate = (env = process.env) => commandOf(env.BLOOD_SEPARATE || env.BOPENCUT_SEPARATE);

/** What FFmpeg is started with to write a part of a file as a WAV that is exactly so long. What is missing of it is silence. */
export function cutFor(path, to, { track = 0, from, until, channels }) {
	const long = (until - from).toFixed(6);
	return ["-v", "error", "-nostdin", "-y", "-ss", from.toFixed(6), "-t", long, ...ONLY_MEDIA, "-i", path, "-map", `0:a:${track}`, "-af", `aresample=48000:async=1:first_pts=0,apad,atrim=end_sample=${Math.round((until - from) * 48000)}`, "-ac", String(channels), "-c:a", "pcm_s16le", "-bitexact", "-map_metadata", "-1", "-f", "wav", to];
}

/**
 * Writes the two parts of seconds `from` to `until` of a file to the paths `voice` and `background`. `words` are
 * `[text, from, to]` in seconds of the file, `channels` 1 or 2. Answers `{ by }`: "command", or "words".
 */
export async function separated(path, { track = 0, from, until, channels = 2, words = [], voice, background }, { signal = new AbortController().signal, told, command = ownSeparate(), ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", patience = PATIENCE } = {}) {
	const missing = "This can't be done here: FFmpeg is not installed.";
	const cut = (to) =>
		run([ffmpeg, ...cutFor(path, to, { track, from, until, channels })], { signal, missing }).catch((error) => {
			throw error.message === missing || signal.aborted ? error : new Refusal("call", `The sound can't be read: ${error.message}`);
		});
	if (!command.length) {
		await cut(background);
		const said = words.filter(([, a, b]) => b > from && a < until).map(([text, a, b]) => [text, a - from, b - from]);
		const { how } = await inThread(work, { background, voice, words: said }, { signal, told, longest: OWN_PATIENCE, tooLong: "Taking the voice apart takes too long. Send a shorter part.", fell: "The voice can't be taken apart" });
		return { by: "words", how };
	}
	// The program gets files of its own: what it leaves half done is never in the project.
	const folder = await mkdtemp(join(tmpdir(), "separate-"));
	const [input, one, other] = ["in.wav", "voice.wav", "background.wav"].map((name) => join(folder, name));
	try {
		await cut(input);
		await run([...command, "--in", input, "--voice", one, "--background", other], { signal, patience, missing: `The program that separates a voice is not there: ${command[0]}` }).catch((error) => {
			throw signal.aborted ? error : new Refusal("call", `The program that separates a voice failed: ${error.message}`);
		});
		const long = until - from;
		for (const [made, name] of [[one, "voice"], [other, "background"]]) {
			if (!(await stat(made).catch(() => null))?.size) throw new Refusal("call", `The program that separates a voice wrote no ${name}.`);
			const known = await ffprobe(made).catch(() => null);
			if (known && known.kind !== "audio") throw new Refusal("call", `The ${name} that the program wrote is no sound.`);
			if (known && Math.abs(known.duration - long) > OFF) throw new Refusal("call", `The ${name} is ${known.duration} s long and the sound ${Math.round(long * 1000) / 1000} s, so it would not line up.`);
		}
		await take(one, voice);
		await take(other, background);
		return { by: "command" };
	} finally {
		await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
	}
}

/** Moves a file, also from one disk to another. */
async function take(from, to) {
	await rename(from, to).catch(() => copyFile(from, to));
}
