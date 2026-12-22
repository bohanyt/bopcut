import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { googleWords } from "./google-words";
import { checkSpeechKey, handleWords, hostedWordsConfig, requestHostedWords } from "./hosted-words-server";
import { speechServiceOf } from "./speech-services";

const audio = new Uint8Array([1, 2, 3]);
const signal = new AbortController().signal;
type Asked = { url: string; headers: Headers; body: BodyInit | null | undefined };
/** A service that notes what it was asked and answers in turn; the last answer repeats. */
function service(...answers: { status?: number; json: unknown }[]) {
	const asked: Asked[] = [];
	const fetchImpl = (async (url: string, init: RequestInit = {}) => {
		asked.push({ url, headers: new Headers(init.headers), body: init.body });
		const { status = 200, json } = answers[Math.min(asked.length, answers.length) - 1];
		return new Response(JSON.stringify(json), { status, headers: { "retry-after": "0.01" } });
	}) as unknown as typeof fetch;
	return { asked, fetchImpl };
}
const spoken = (words: unknown[], text = "x") => ({ candidates: [{ content: { parts: [{ audioTranscription: { text, words } }] } }] });

test("a key says whose it is by how it starts", () => {
	expect(["sk-or-v1-fake", "AIzaFake", "AQ.fake", "fake-key"].map(speechServiceOf)).toEqual(["openrouter", "google", "google", "groq"]);
});

test("each service gets its own address and model; a set endpoint stays the OpenAI-style one", () => {
	expect(hostedWordsConfig({ GROQ_API_KEY: "sk-or-v1-fake" })).toEqual({
		key: "sk-or-v1-fake", model: "openai/whisper-large-v3", endpoint: "https://openrouter.ai/api/v1/audio/transcriptions", service: "openrouter",
	});
	expect(hostedWordsConfig({ GROQ_API_KEY: "AIzaFake" })).toEqual({
		key: "AIzaFake", model: "gemini-3.5-transcribe", service: "google",
		endpoint: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-transcribe:generateContent",
	});
	expect(hostedWordsConfig({ GROQ_API_KEY: "AIzaFake", BOPENCUT_WORDS_MODEL: "gemini-other" })?.endpoint).toEndWith("/models/gemini-other:generateContent");
	expect(hostedWordsConfig({ GROQ_API_KEY: "sk-or-v1-fake", BOPENCUT_WORDS_ENDPOINT: "https://example.test/t" })).toEqual({
		key: "sk-or-v1-fake", model: "whisper-large-v3", endpoint: "https://example.test/t",
	});
});

test("a service on this computer needs no key, and says so when it is not running", async () => {
	const endpoint = "http://127.0.0.1:8000/v1/audio/transcriptions";
	const config = hostedWordsConfig({ BOPENCUT_WORDS_ENDPOINT: endpoint, BOPENCUT_WORDS_MODEL: "small", BOPENCUT_WORDS_LANGUAGE: "id" })!;
	expect(config).toEqual({ key: "", model: "small", language: "id", endpoint });
	const { asked, fetchImpl } = service({ json: { words: [{ word: " hi", start: 0.1, end: 0.4 }] } });
	expect(await requestHostedWords({ config, audio, fetchImpl, signal })).toEqual([{ text: "hi", start: 0.1, end: 0.4 }]);
	expect(asked[0].headers.has("authorization")).toBe(false);
	const refused = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
	await expect(requestHostedWords({ config, audio, fetchImpl: refused, signal })).rejects.toThrow("on this computer does not answer at http://127.0.0.1:8000. Start it");
	// Only this computer: anywhere else, no key means not set up.
	for (const elsewhere of ["https://example.test/t", "http://192.168.1.5:8000/t", "http://localhost.example.test/t", "http://127.0.0.1.example.test/t", "nonsense"]) {
		expect(hostedWordsConfig({ BOPENCUT_WORDS_ENDPOINT: elsewhere })).toBeNull();
	}
	for (const here of ["http://localhost:9/t", "http://[::1]:9/t"]) expect(hostedWordsConfig({ BOPENCUT_WORDS_ENDPOINT: here })?.key).toBe("");
});

test("OpenRouter gets the request Groq gets", async () => {
	const { asked, fetchImpl } = service({ json: { words: [{ word: " hi", start: 0.1, end: 0.4 }] } });
	const config = hostedWordsConfig({ GROQ_API_KEY: "sk-or-v1-fake" })!;
	expect(await requestHostedWords({ config, audio, prompt: "Budi.", terms: ["Budi"], fetchImpl, signal })).toEqual([{ text: "hi", start: 0.1, end: 0.4 }]);
	expect(asked[0].headers.get("authorization")).toBe("Bearer sk-or-v1-fake");
	const form = asked[0].body as FormData;
	expect([form.get("model"), form.get("prompt"), form.getAll("timestamp_granularities[]")]).toEqual(["openai/whisper-large-v3", "Budi.", ["word", "segment"]]);
});

test("Google gets the sound inline with the language and the glossary's terms, and is asked again when busy", async () => {
	const { asked, fetchImpl } = service({ status: 503, json: {} }, { json: spoken([{ word: "Halo", endOffset: "0.42s" }, { word: "Budi", startOffset: "0.500s", endOffset: "1s" }]) });
	const config = hostedWordsConfig({ GROQ_API_KEY: "AIzaFake", BOPENCUT_WORDS_LANGUAGE: "jw" })!;
	expect(await requestHostedWords({ config, audio, prompt: "not for Google", terms: ["Budi"], fetchImpl, signal }))
		.toEqual([{ text: "Halo", start: 0, end: 0.42 }, { text: "Budi", start: 0.5, end: 1 }]);
	expect(asked).toHaveLength(2);
	// The key goes in its own header, never in the address.
	expect(asked[1].headers.get("x-goog-api-key")).toBe("AIzaFake");
	expect(asked[1].headers.get("authorization")).toBeNull();
	expect(asked[1].url).not.toContain("AIzaFake");
	expect(JSON.parse(asked[1].body as string)).toEqual({
		contents: [{ parts: [{ inlineData: { mimeType: "audio/mpeg", data: "AQID" } }] }],
		generationConfig: { audioTranscriptionConfig: { wordTimestamp: true, languageCodes: ["jv"], customVocabulary: ["Budi"] } },
	});
});

test("Google's answer without speech has no words; speech without word times is no answer", () => {
	expect(googleWords({ candidates: [{ content: {} }] })).toEqual([]);
	expect(googleWords(spoken([], ""))).toEqual([]);
	expect(googleWords(spoken([]))).toBeNull();
	expect(googleWords({ candidates: [{ content: { parts: [{ text: "Halo Budi" }] } }] })).toBeNull();
	expect(googleWords({ error: {} })).toBeNull();
	expect(googleWords(null)).toBeNull();
});

test("a key is tested with its own service, and Google's 400 for a wrong key is a refusal", async () => {
	const google = hostedWordsConfig({ GROQ_API_KEY: "AIzaFake" })!;
	const wrong = service({ status: 400, json: { error: { details: [{ reason: "API_KEY_INVALID" }] } } });
	expect(await checkSpeechKey(google, { fetchImpl: wrong.fetchImpl })).toEqual({ ok: false, error: "The service refused the key." });
	expect(wrong.asked[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1");
	expect(wrong.asked[0].headers.get("x-goog-api-key")).toBe("AIzaFake");
	expect(await checkSpeechKey(google, { fetchImpl: service({ status: 400, json: {} }).fetchImpl })).toEqual({ ok: false, error: "The service answered 400." });

	// OpenRouter lists its models to anyone: it is asked about the key instead.
	const openrouter = service({ json: {} });
	expect(await checkSpeechKey(hostedWordsConfig({ GROQ_API_KEY: "sk-or-v1-fake" })!, { fetchImpl: openrouter.fetchImpl })).toEqual({ ok: true });
	expect(openrouter.asked[0].url).toBe("https://openrouter.ai/api/v1/key");
});

let data: string;
const saved = process.env.BOPENCUT_DATA;
beforeEach(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "speech-services-"));
	process.env.BOPENCUT_DATA = data;
});
afterEach(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(data, { recursive: true, force: true });
});

test("Google hears a 20-minute recording in 10-minute parts, which Groq hears at once", async () => {
	const media = path.join(data, "projects", "p1", "media");
	await mkdir(path.join(media, "_metadata"), { recursive: true });
	await writeFile(path.join(media, "talk.mp4"), "mp4");
	await writeFile(path.join(media, "_metadata", "talk.json"), JSON.stringify({ id: "talk", diskFile: "talk.mp4", fileType: "video/mp4", duration: 1200 }));
	const rangesFor = async (key: string, json: unknown) => {
		const ranges: string[] = [];
		const response = await handleWords(new Request("http://127.0.0.1/api/agent/words", { method: "POST", body: JSON.stringify({ projectId: "p1", mediaId: "talk" }) }), {
			workspace: path.join(data, "ws"), env: { GROQ_API_KEY: key }, fetchImpl: service({ json }).fetchImpl,
			encode: async (_file, _signal, _track, range) => { ranges.push(range ? `${range.start}-${range.end}` : "whole"); return { audio, silences: [] }; },
		});
		expect(response.status).toBe(200);
		return { ranges, words: (await response.json()).words };
	};
	expect(await rangesFor("AIzaFake", spoken([{ word: "hi", startOffset: "10s", endOffset: "10.4s" }]))).toEqual({
		ranges: ["0-605", "595-1200"], words: [{ text: "hi", start: 10, end: 10.4 }, { text: "hi", start: 605, end: 605.4 }],
	});
	expect((await rangesFor("fake-key", { words: [{ word: "hi", start: 10, end: 10.4 }] })).ranges).toEqual(["whole"]);
});
