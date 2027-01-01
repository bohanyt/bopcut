// Writes down what is said in recordings while nobody has the editor open: the same steps as in a page
// (web/speech/speech.js), heard by the service the person gave a key for (speak.js). Without a key only a page can listen,
// with a model on this computer.
import { spawn } from "node:child_process";
import { RATE } from "../web/speech/model.js";
import { Speech } from "../web/speech/speech.js";
import { wavOf } from "../web/wav.js";
import { Refusal } from "./refusal.js";
import { wordsFor } from "./voice-http.js";

/** The sound of a file from one second to another as the service gets it: one channel, samples from -1 to 1. */
export function soundOf(path, from, until, { signal, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg" } = {}) {
	return new Promise((done, fail) => {
		const child = spawn(ffmpeg, wordsFor(path, from, until), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], signal });
		const parts = [];
		let why = "";
		child.stdout.on("data", (part) => parts.push(part));
		child.stderr.on("data", (text) => {
			if (why.length < 2000) why += text;
		});
		child.once("error", (error) => fail(signal?.aborted ? signal.reason : new Refusal("call", error.code === "ENOENT" ? "Nothing can be heard here: FFmpeg is not installed." : "FFmpeg could not be started.")));
		child.once("close", (code) => {
			if (code !== 0) return fail(new Refusal("call", /matches no streams/.test(why) ? "It has no sound." : "Its sound can't be read."));
			const bytes = Buffer.concat(parts);
			done(Float32Array.from({ length: bytes.length >> 1 }, (_, i) => bytes.readInt16LE(i * 2) / 32768));
		});
	});
}

/**
 * Hears `hear`, the list of `text.hear`. `sound(file, from, until, signal)` and `rules(name, fields)` and
 * `keep(file, words, heard)` are those of `Speech`. `told` gets how far it is, `{ part, left }`. Answers
 * `{ name, words, failed: [{ media, name, why }] }`: who listened and how many words there were.
 */
export async function listenTo({ hear, language = "", names = "" }, { speaker, sound, rules, keep, signal, told = () => {} }) {
	const { by, name } = await speaker.wordsState();
	if (!by) throw new Refusal("call", "There is no key yet.");
	const service = async () => ({
		name,
		hear: async (samples, asked) => (await speaker.hear(Buffer.from(await wavOf(samples, RATE).arrayBuffer()), asked)).segments,
	});
	const speech = new Speech({ rules, sound, keep, service });
	const tell = ({ stage, done, of, left }) => stage === "listen" && told({ part: of ? done / of : 1, ...(left !== undefined && { left }) });
	const { done, stop } = speech.listen({ hear, language, names, model: "service", told: tell });
	signal?.addEventListener("abort", stop, { once: true });
	if (signal?.aborted) stop();
	try {
		const { words, failed } = await done;
		return { name, words, failed };
	} catch (error) {
		throw error?.name === "Unheard" ? new Refusal("call", error.message) : error;
	} finally {
		signal?.removeEventListener("abort", stop);
	}
}
