import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type HostedVoice, hostedVoice } from "./hosted-voice";
import { voiceTool } from "./voice";
import { handleVoiceGet, handleVoicePost, MAX_READ_ALOUD_TEXT, speechName } from "./voice-route";

let root: string;
let tts: string;
beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "voice-route-"));
	// A stand-in voice: a quarter second per word, with word times unless the text starts with "nowords".
	tts = path.join(root, "..", `${path.basename(root)}-tts.js`);
	await fs.writeFile(tts, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const text = fs.readFileSync(arg("--text-file"), "utf8");
		if (text === "fail") { console.error("voice model missing"); process.exit(3); }
		const words = text.split(/\\s+/);
		const bytes = words.length * 4000;
		const out = Buffer.alloc(44 + bytes);
		out.write("RIFF", 0); out.writeUInt32LE(36 + bytes, 4); out.write("WAVE", 8); out.write("fmt ", 12);
		out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(8000, 24);
		out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(arg("--out"), out);
		if (!text.startsWith("nowords")) fs.writeFileSync(arg("--words"), JSON.stringify(words.map((word, i) => ({ text: word, start: i / 4, end: (i + 1) / 4 }))));
	`);
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(tts, { force: true });
});

const setting = () => `"${process.execPath}" "${tts}"`;
const post = (body: unknown, configured: string | undefined = setting(), signal?: AbortSignal) =>
	handleVoicePost(new Request("http://localhost/api/agent/voice", { method: "POST", body: JSON.stringify(body), signal }), { filesRoot: root, tool: configured });

test("the editor learns whether the server can read aloud", async () => {
	expect(await handleVoiceGet(setting()).json()).toEqual({ available: true, by: "command" });
	expect(await handleVoiceGet("  ").json()).toEqual({ available: false });
	expect(await handleVoiceGet(undefined).json()).toEqual({ available: false });
});

test("a text comes back as a WAV under voice/ with its word times, and the same text replaces its file", async () => {
	const response = await post({ text: "  Siapa yang menang?  " });
	expect(response.status).toBe(200);
	const name = speechName("Siapa yang menang?");
	expect(name).toMatch(/^speech-[0-9a-f]{16}$/);
	expect(await response.json()).toEqual({
		path: `voice/${name}.wav`, duration: 0.75,
		words: [{ text: "Siapa", start: 0, end: 0.25 }, { text: "yang", start: 0.25, end: 0.5 }, { text: "menang?", start: 0.5, end: 0.75 }],
	});
	expect((await post({ text: "Siapa yang menang?" })).status).toBe(200);
	expect((await fs.readdir(path.join(root, "voice"))).sort()).toEqual([`${name}.wav`, `${name}.wav.words.json`]);
	const bare = await post({ text: "nowords satu" });
	expect(await bare.json()).toEqual({ path: `voice/${speechName("nowords satu")}.wav`, duration: 0.5 });
});

test("no text, too much text, no voice command or a failing one: an error the editor can show", async () => {
	for (const body of [{}, { text: "   " }, { text: 3 }, { text: "a".repeat(MAX_READ_ALOUD_TEXT + 1) }]) {
		const response = await post(body);
		expect(response.status).toBe(400);
		expect((await response.json()).error).toContain("Pass the text to read");
	}
	const unset = await post({ text: "Halo" }, "");
	expect(unset.status).toBe(400);
	expect((await unset.json()).error).toContain("or set BOPENCUT_TTS");
	const failed = await post({ text: "fail" });
	expect(failed.status).toBe(400);
	expect((await failed.json()).error).toContain("voice model missing");
	expect(await fs.readdir(path.join(root, "voice")).catch(() => [])).not.toContain(`${speechName("fail")}.wav`);
});

test("a cancelled request answers 499 and leaves no file", async () => {
	const cancel = new AbortController();
	cancel.abort();
	const response = await post({ text: "Halo semua" }, setting(), cancel.signal);
	expect(response.status).toBe(499);
	expect(await fs.readdir(path.join(root, "voice")).catch(() => [])).toEqual([]);
});

const google: HostedVoice = { service: "google", key: "AIza-not-a-real-key", model: "gemini-tts" };
/** Half a second of silence as a WAV: 24 kHz mono, 16 bits. */
function silence() {
	const out = Buffer.alloc(44 + 24000);
	out.write("RIFF", 0); out.writeUInt32LE(36 + 24000, 4); out.write("WAVE", 8); out.write("fmt ", 12);
	out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(24000, 24);
	out.writeUInt32LE(48000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(24000, 40);
	return out;
}
const ask = (body: unknown, tool: HostedVoice, fetchImpl: unknown, words: { text: string; start: number; end: number }[] | Error = []) =>
	handleVoicePost(new Request("http://localhost/api/agent/voice", { method: "POST", body: JSON.stringify(body) }), {
		filesRoot: root, tool, fetchImpl: fetchImpl as typeof fetch,
		listen: async () => { if (words instanceof Error) throw words; return words.length ? words : null; },
	});

test("with a Google key the text is spoken by Google, in the voice and style asked for, and listened to for its words", async () => {
	expect(await handleVoiceGet(google).json()).toEqual({ available: true, by: "google" });
	const asked: { url: string; headers: Record<string, string>; body: unknown }[] = [];
	const answer = async (url: string, init: { headers: Record<string, string>; body: string }) => {
		asked.push({ url, headers: init.headers, body: JSON.parse(init.body) });
		return Response.json({ steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: silence().toString("base64") }] }] });
	};
	const words = [{ text: "Halo", start: 0.1, end: 0.4 }];
	const response = await ask({ text: "Halo", voice: "Puck", style: " semangat " }, google, answer, words);
	const name = speechName("Halo", "Puck", "semangat");
	expect(await response.json()).toEqual({ path: `voice/${name}.wav`, duration: 0.5, words });
	expect(asked).toEqual([{
		url: "https://generativelanguage.googleapis.com/v1beta/interactions",
		headers: { "x-goog-api-key": google.key, "Content-Type": "application/json" },
		body: {
			model: "gemini-tts", store: false, response_format: { type: "audio", mime_type: "audio/wav" }, generation_config: { speech_config: [{ voice: "Puck" }] },
			input: [{ type: "user_input", content: [{ type: "text", text: "Halo", annotations: [{ type: "speech_metadata", style: "semangat" }] }] }],
		},
	}]);
	// Another voice is another file. Without word times the voice is still there, and says why.
	expect(speechName("Halo", "Kore", "semangat")).not.toBe(name);
	expect(await (await ask({ text: "Halo", voice: "Kore" }, google, answer, new Error("busy"))).json()).toMatchObject({ duration: 0.5, warnings: ["No word times: busy"] });
});

test("with an OpenRouter key the same voices come from OpenRouter", async () => {
	const asked: unknown[] = [];
	const response = await ask({ text: "Halo", style: "calm" }, { service: "openrouter", key: "sk-or-not-real", model: "google/tts" }, async (url: string, init: { headers: unknown; body: string }) => {
		asked.push(url, init.headers, JSON.parse(init.body));
		return new Response(silence());
	});
	expect(await response.json()).toMatchObject({ duration: 0.5 });
	expect(asked).toEqual(["https://openrouter.ai/api/v1/audio/speech", { Authorization: "Bearer sk-or-not-real", "Content-Type": "application/json" },
		{ model: "google/tts", input: "Halo", voice: "Kore", response_format: "wav", instructions: "calm" }]);
});

test("a refused key, an answer without sound and a wrong voice are errors that say what is wrong, and leave no file", async () => {
	const error = async (body: unknown, answer: () => Response) => (await (await ask(body, google, async () => answer())).json()).error;
	expect(await error({ text: "Halo" }, () => Response.json([{ error: { code: 400, message: "API key not valid." } }], { status: 400 }))).toBe("The voice service answered 400: API key not valid.");
	expect(await error({ text: "Halo" }, () => Response.json({ steps: [] }))).toBe("The voice service sent no sound.");
	expect(await error({ text: "Halo", voice: "../x" }, () => new Response())).toContain("one of the service's names");
	expect(await fs.readdir(path.join(root, "voice")).catch(() => [])).toEqual([]);
});

test("only a Google or OpenRouter key gives a voice, and an endpoint of the person's own none", () => {
	const service = (env: Record<string, string>) => hostedVoice(env)?.service ?? null;
	expect(service({ GROQ_API_KEY: "AIza-not-a-real-key" })).toBe("google");
	expect(service({ GROQ_API_KEY: "sk-or-not-real" })).toBe("openrouter");
	expect([service({}), service({ GROQ_API_KEY: "some-other-key" }), service({ GROQ_API_KEY: "sk-or-not-real", BOPENCUT_WORDS_ENDPOINT: "http://127.0.0.1:9/v1" })]).toEqual([null, null, null]);
	expect(hostedVoice({ GROQ_API_KEY: "AIza-not-a-real-key", BOPENCUT_VOICE_MODEL: "other-tts" })?.model).toBe("other-tts");
	// The person's own command comes first.
	expect(voiceTool({ BOPENCUT_TTS: "say", GROQ_API_KEY: "AIza-not-a-real-key" })).toBe("say");
});
